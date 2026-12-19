import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { api, post } from "../api";
import Activity from "./Activity";
import Schedule from "./Schedule";
import TimeClock from "./TimeClock";
import { isoDay, weekStart } from "./scheduleCalendar";

jest.mock("../api", () => ({ api: jest.fn(), post: jest.fn() }));
const admin = { role: "admin", email: "owner@example.test" };
const staff = { name: "Lee Kim", email: "lee@example.test", role: "employee" };
const date = isoDay(Date.now());
const start = Date.parse(date + "T18:00:00Z");
const now = start + 3600000;
const open = { ...staff, id: "punch", date, start, end: null, mine: false };
const slot = { ...staff, id: "shift", date, start, end: now, open: false };
const week = { first: weekStart(date), now, slots: [slot], actual: [{ ...open, slotId: slot.id }], staff: [staff] };
const remind = "Remind to clock out";
const click = name => fireEvent.click(screen.getByRole("button", { name }));
const remindAfter = now + 60000;

beforeEach(() => {
  jest.resetAllMocks();
  api.mockResolvedValue(week);
  post.mockResolvedValue({ remindAfter });
});

test("a manager confirms the recipient and clock-in before queueing a single reminder", async () => {
  render(<Schedule user={{ ...admin, role: "manager" }} />);
  fireEvent.click(await screen.findByRole("button", { name: remind }));
  const dialog = screen.getByRole("dialog", { name: "Send clock-out reminder?" });
  expect(dialog).toHaveTextContent(staff.name);
  expect(dialog).toHaveTextContent(staff.email);
  expect(dialog).toHaveTextContent(/(10|11):00 AM P[DS]T/);
  expect(dialog).toHaveTextContent(/won’t change.*hours/i);
  fireEvent.focus(window);
  expect(api).toHaveBeenCalledTimes(1);
  click("Cancel");
  expect(post).not.toHaveBeenCalled();
  click(remind);
  click("Send reminder");
  expect(screen.getByRole("button", { name: /Sending/ })).toBeDisabled();
  expect(await screen.findByText(/Reminder queued for Lee Kim/)).toBeVisible();
  expect(post).toHaveBeenCalledWith("/time", { action: "remind", email: staff.email, id: open.id });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button", { name: /Remind again at/ })).toBeDisabled();
  click(/Lee Kim/);
  expect(screen.getByRole("dialog", { name: "Edit shift" })).toBeVisible();
});

test("admin can remind unscheduled staff, never self or someone already clocked out", async () => {
  api.mockResolvedValue({ ...week, slots: [], actual: [
    open, { ...open, ...admin, mine: true, id: "self" }, { ...open, id: "closed", start: start - 60000, end: start }
  ] });
  post.mockRejectedValue(new Error("This shift has already ended."));
  render(<Schedule user={admin} />);
  fireEvent.click(await screen.findByRole("button", { name: remind }));
  click("Send reminder");
  expect(await screen.findByRole("alert")).toHaveTextContent("already ended");
  expect(screen.queryByText(/Reminder queued/)).toBeNull();
});

test("a missing display name falls back to the recipient email", async () => {
  api.mockResolvedValue({ ...week, actual: [{ ...open, name: "" }], slots: [] });
  render(<Schedule user={admin} />);
  const button = await screen.findByRole("button", { name: remind });
  expect(button).toHaveAccessibleDescription("For " + staff.email);
  fireEvent.click(button);
  expect(screen.getByRole("dialog")).toHaveTextContent(staff.email);
  click("Send reminder");
  await screen.findByText("Reminder queued for " + staff.email + ".");
});

test("employees have no schedule reminder controls", async () => {
  render(<Schedule user={staff} />);
  await screen.findByText(staff.name);
  expect(screen.queryByRole("button", { name: remind })).toBeNull();
});

test("the server deadline persists on reload and expires on the schedule", async () => {
  jest.useFakeTimers();
  try {
    api.mockResolvedValueOnce({ ...week, actual: [{ ...open, remindAfter }] })
      .mockResolvedValue({ ...week, now: remindAfter });
    render(<Schedule user={admin} />);
    expect(await screen.findByRole("button", { name: /Remind again at/ })).toBeDisabled();
    await act(async () => { jest.advanceTimersByTime(60000); });
    expect(screen.getByRole("button", { name: remind })).toBeEnabled();
  } finally {
    jest.useRealTimers();
  }
});

test("team hours and the individual timecard share the same open punch and cooldown", async () => {
  const person = { ...staff, open, shifts: [open], dayMs: 0, weekMs: 0, periodMs: 0 };
  const report = { now, date, dayStart: start, dayEnd: now + 3600000, weekStart: start, weekEnd: now,
    periodStart: start, periodEnd: now, people: [person, { ...person, ...admin, name: "Owner" }] };
  api.mockResolvedValueOnce({ ...report, people: [] }).mockResolvedValue(report);
  render(<TimeClock user={admin} />);
  click("Team hours");
  const table = within(await screen.findByRole("table", { name: "Staff hours" }));
  fireEvent.click(table.getByRole("button", { name: remind }));
  expect(screen.getByRole("dialog")).toHaveTextContent(staff.email);
  click("Cancel");
  click(/Lee Kim/);
  click(remind);
  click("Send reminder");
  await screen.findByText(/Reminder queued for Lee Kim/);
  expect(screen.getByRole("button", { name: /Remind again at/ })).toBeDisabled();
  click("All staff");
  expect(screen.getByRole("button", { name: /Remind again at/ })).toBeDisabled();
  expect(post).toHaveBeenCalledWith("/time", { action: "remind", email: staff.email, id: open.id });
});

test("activity identifies queued and failed email reminders and the recipient", async () => {
  api.mockResolvedValue({ events: ["time.remind", "time.reminder.failed"].map(action => ({
    action, SK: action, actor: admin.email, target: staff.email, at: start
  })) });
  render(<Activity />);
  await screen.findByText("Queued clock-out reminder");
  expect(screen.getByText("Clock-out reminder failed")).toBeVisible();
  expect(screen.getAllByText(staff.email)).toHaveLength(2);
});

test("a manager can remind someone still clocked in from a previous week", async () => {
  const earlier = start - 7 * 86400000;
  api.mockResolvedValue({ ...week, slots: [], actual: [{ ...open, date: isoDay(earlier), start: earlier }] });
  render(<Schedule user={{ ...admin, role: "manager" }} />);
  await screen.findByText(/Still clocked in since/);
  expect(screen.queryByText("Unscheduled")).toBeNull();
  click("My shifts");
  expect(screen.queryByText(remind)).toBeNull();
  click("Team");
  click(remind);
  click("Send reminder");
  expect(await screen.findByRole("button", { name: /Remind again at/ })).toBeDisabled();
});
