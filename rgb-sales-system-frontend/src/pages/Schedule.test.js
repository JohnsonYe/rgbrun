import { act, render, fireEvent, screen, within, waitFor } from "@testing-library/react";
import { api, post } from "../api";
import Schedule from "./Schedule";
import Activity from "./Activity";
import { isoDay, weekStart, addDays } from "./scheduleCalendar";

jest.mock("../api", () => ({ api: jest.fn(), post: jest.fn() }));
const employee = { role: "employee", email: "sam@example.org", name: "Sam" };
const date = isoDay(Date.now());
const first = weekStart(date);
const start = Date.parse(date + "T17:00:00Z");
const slot = { id:"slot", version:"1", date, start, end:start + 3600000, name:"Open shift", open:true };
const result = { now:start - 60000, first, actual:[], slots:[slot], staff:[employee] };
const click = name => fireEvent.click(screen.getByRole("button", {name}));

beforeEach(() => {
  jest.resetAllMocks();
  api.mockResolvedValue(result);
  post.mockResolvedValue({saved:true});
});

test("employee can claim a listed shift, with no schedule editor", async () => {
  render(<Schedule user={employee} />);
  fireEvent.click(await screen.findByRole("button", { name: /Open shift / }));
  expect(screen.queryByRole("button", { name: "New shift" })).toBeNull();
  api.mockResolvedValue({ ...result, slots: [{ ...slot, open:false, mine:true, name:"Sam" }] });
  click("I’ll work this shift");
  await screen.findByText("Shift added to your schedule.");
  await screen.findByText("You");
  expect(post).toHaveBeenCalledWith("/schedule", { action:"claim", id:"slot", version:"1" });
  click("Open shifts");
  expect(screen.queryByText("Sam")).toBeNull();
  click("My shifts");
  expect(screen.getByText("You")).toBeInTheDocument();
});

test("a lost claim shows the conflict and reloads the week", async () => {
  render(<Schedule user={employee} />);
  fireEvent.click(await screen.findByRole("button", {name:/Open shift /}));
  post.mockRejectedValue(new Error("Already taken."));
  api.mockResolvedValue({...result, slots:[]});
  click("I’ll work this shift");
  expect(await screen.findByRole("alert")).toHaveTextContent("Already taken.");
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
});

test("manager sees actual times and late and missing warnings on the editable shift", async () => {
  const assigned = { ...slot, email: employee.email, name:"Sam", open:false };
  api.mockResolvedValue({ ...result, now:start + 86400000, slots:[assigned], actual:[
    { slotId:slot.id, date, start:start + 72000, end:start + 1200000 },
    { slotId:slot.id, date, start:start + 1800000, end:null, missingAt:start + 72000000 },
  ] });
  render(<Schedule user={{role:"manager"}} />);
  const card = within(await screen.findByRole("button", {name:/Sam/}));
  expect(screen.queryByText(/Scheduled vs. actual/i)).toBeNull();
  expect(card.getByText("Actual")).toBeVisible();
  expect(card.getByText(/:01:12/)).toBeVisible();
  expect(card.getByText("Late")).toBeVisible();
  expect(card.getByText("Missing clock-out")).toBeVisible();
  expect(card.queryByText(/In progress/)).toBeNull();
  click(/Sam/);
  expect(screen.getByRole("dialog", {name:"Edit shift"})).toBeVisible();
  click("Close");
  click("New shift");
  click("Create shift");
  await screen.findByText("Shift created.");
  await screen.findByRole("button", {name:/Sam/});
  await waitFor(() => expect(post).toHaveBeenCalledWith("/schedule",expect.objectContaining({dates:[date]})));
});

test("on-time split punches show in progress only on their shift, without a false late warning", async () => {
  const assigned = {...slot, mine:true, open:false, name:"Sam"};
  api.mockResolvedValue({...result, now:start + 3000000, slots:[assigned,
    {...assigned, id:"later", start:start + 7200000, end:start + 10800000}], actual:[
    {slotId:slot.id, date, start, end:start + 1000000, mine:true},
    {slotId:slot.id, date, start:start + 2000000, end:null, missingAt:start + 72000000, mine:true},
  ]});
  render(<Schedule user={employee} />);
  expect(await screen.findByText(/In progress/)).toBeVisible();
  expect(screen.getAllByText("Actual")).toHaveLength(1);
  expect(screen.queryByText(/Late|Missing clock-out/)).toBeNull();
});

test("unmatched work gets a read-only card with a missed punch warning", async () => {
  api.mockResolvedValue({...result, slots:[], now:start + 86400000,
    actual:[{date, start, end:null, missingAt:start + 72000000, name:"Sam", mine:true}]});
  render(<Schedule user={{role:"admin"}} />);
  expect(await screen.findByText("Unscheduled")).toBeVisible();
  expect(screen.getByText("Missing clock-out")).toBeVisible();
  expect(screen.queryByRole("button",{name:/Sam/})).toBeNull();
});

test("overnight punches stay active until the scheduled end even after midnight", async () => {
  const night = Date.parse(date + "T22:00:00-08:00");
  const end = night + 5 * 3600000;
  const report = {...result, now:end - 60000, slots:[{...slot, open:false, name:"Sam", start:night, end}],
    actual:[{slotId:slot.id, date, start:night, end:null, missingAt:end}]};
  jest.useFakeTimers();
  try {
    api.mockResolvedValue(report);
    render(<Schedule user={{role:"manager"}} />);
    expect(await screen.findByText(/In progress/)).toBeVisible();
    api.mockResolvedValue({...report, now:end});
    await act(async () => { jest.advanceTimersByTime(60000); });
    expect(screen.getByText("Missing clock-out")).toBeVisible();
    expect(screen.queryByText("Late")).toBeNull();
  } finally { jest.useRealTimers(); }
});

test("week navigation, errors and retry", async () => {
  api.mockRejectedValueOnce(new Error("Offline"));
  render(<Schedule user={employee} />);
  await screen.findByText("Offline");
  click("Retry");
  await screen.findByRole("button", {name:/Open shift /});
  click("Next week");
  expect(api).toHaveBeenLastCalledWith("/schedule?first=" + addDays(first,7),expect.anything());
  click("Previous week");
  expect(api).toHaveBeenLastCalledWith("/schedule?first=" + first,expect.anything());
  await screen.findByRole("button", {name:/Open shift /});
});

test("activity shows the previous and new assignee for schedule changes", async () => {
  api.mockResolvedValue({events:[{SK:"event", at:new Date().toISOString(), actor:"manager@example.test",
    action:"schedule.claim", target:employee.email, details:{before:{...slot,email:null},after:[{...slot,email:employee.email}]}}]});
  render(<Activity />);
  await screen.findByText("Claimed shift");
  expect(screen.getByText(/Open shift/)).toBeVisible();
  expect(screen.getByText(/sam@example.org/)).toBeVisible();
});
