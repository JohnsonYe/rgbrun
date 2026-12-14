import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import TimeClock from "./TimeClock";
import { api, post } from "../api";

jest.mock("../api", () => ({ api: jest.fn(), post: jest.fn() }));
const staff = { email: "lee@example.test", name: "Lee Kim", role: "employee" };
const site = { address: "2439 Park Ave, Tustin, CA 92782", latitude: 33.699633, longitude: -117.828669,
  maxAgeMs: 60000, radiusMeters: 1609.344, maxAccuracyMeters: 200 };
const now = Date.parse("2026-01-06T20:00:00Z");
const dayStart = now - 12 * 3600000, weekStart = dayStart - 86400000;
const shift = { id: "first", start: now - 2 * 3600000, end: now - 1800000, version: "1", email: staff.email };
const person = { ...staff, shifts: [shift], open: null, dayMs: 5400000, weekMs: 5400000, periodMs: 5400000 };
const report = { site, now, date: "2026-01-06", dayStart, dayEnd: dayStart + 86400000,
  weekStart, weekEnd: weekStart + 7 * 86400000, periodStart: weekStart, periodEnd: weekStart + 14 * 86400000,
  people: [person] };
const button = name => screen.getByRole("button", { name });
const click = name => fireEvent.click(button(name));
const locate = jest.fn();
const near = success => success({ coords: { ...site, accuracy: 12 }, timestamp: Date.now() });

beforeEach(() => {
  jest.resetAllMocks();
  api.mockResolvedValue(report);
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: locate } });
});
afterEach(() => { jest.useRealTimers(); });

test("employee opts in, can retry denied or approximate checks, and must still be nearby on submit", async () => {
  render(<TimeClock user={staff} />);
  await screen.findByText("Check location");
  expect(locate).not.toHaveBeenCalled();
  expect(button("Clock in")).toBeDisabled();
  expect(screen.queryByText("Team hours")).toBeNull();
  expect(screen.queryByText("View details")).toBeNull();
  locate.mockImplementationOnce((ok, fail) => fail({ code: 1 }));
  click("Check location");
  await screen.findByText(/allow location/i);
  locate.mockImplementationOnce(ok => ok({ coords: { ...site, accuracy: 500 }, timestamp: Date.now() }));
  click("Check again");
  await screen.findByText(/precise location/i);
  expect(button("Clock in")).toBeDisabled();
  locate.mockImplementationOnce(near);
  click("Check again");
  await waitFor(() => expect(button("Clock in")).toBeEnabled());
  locate.mockImplementationOnce(ok => ok({ coords: { ...site, latitude: 34, accuracy: 10 }, timestamp: Date.now() }));
  click("Clock in");
  await screen.findByText(/outside the 1-mile radius/i);
  expect(post).not.toHaveBeenCalled();
});

test("stale checks expire and server failures can be retried without losing the timecard", async () => {
  render(<TimeClock user={staff} />);
  await screen.findByText("Check location");
  jest.useFakeTimers();
  locate.mockImplementation(near);
  await act(async () => { click("Check location"); });
  expect(button("Clock in")).toBeEnabled();
  act(() => jest.advanceTimersByTime(61000));
  expect(button("Clock in")).toBeDisabled();
  await act(async () => { click("Check again"); });
  post.mockRejectedValueOnce(new Error("Unable to save"));
  await act(async () => { click("Clock in"); });
  expect(post).toHaveBeenCalledWith("/time", { action: "in", location: expect.objectContaining({ accuracy: 12 }) });
  expect(screen.getByText("Unable to save")).toBeVisible();
});

test("clock-out never requires location, even when geolocation is unavailable", async () => {
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: undefined });
  api.mockResolvedValueOnce({ ...report, people: [{ ...person, open: { ...shift, end: null } }] });
  render(<TimeClock user={staff} />);
  await screen.findByText("Clock out");
  click("Clock out");
  await screen.findByText("Check location");
  expect(post).toHaveBeenCalledWith("/time", { action: "out", id: shift.id });
  click("Check location");
  await screen.findByText(/location is unavailable/i);
  expect(button("Clock in")).toBeDisabled();
});

test("admin can review totals and return from an individual timecard", async () => {
  api.mockRejectedValueOnce(new Error("Offline"));
  render(<TimeClock user={{ ...staff, role: "admin" }} />);
  await screen.findByText("Offline");
  click("Retry");
  await screen.findByText("Check location");
  click("Team hours");
  const member = await screen.findByRole("button", { name: /Lee Kim/ });
  expect(api.mock.calls.at(-1)[0]).toContain("scope=team");
  expect(within(member.closest("tr")).getAllByText("1h 30m")).toHaveLength(3);
  fireEvent.click(member);
  expect(button("View details")).toBeVisible();
  click("All staff");
  expect(screen.getByRole("button", { name: /Lee Kim/ })).toBeVisible();
  fireEvent.change(screen.getByLabelText("Work date"), {target: {value: "2026-01-04"}});
  await waitFor(() => expect(api.mock.calls.at(-1)[0]).toContain("date=2026-01-04"));
});

test("a reading that straddles the boundary does not enable clock-in", async () => {
  render(<TimeClock user={staff} />);
  await screen.findByText("Check location");
  locate.mockImplementationOnce(done => done({
    coords: { ...site, latitude: site.latitude + 0.014, accuracy: 100 }, timestamp: Date.now(),
  }));
  click("Check location");
  await screen.findByText(/too close to the boundary/i);
  expect(button("Clock in")).toBeDisabled();
});

test("leaving the time clock while checking a punch cancels that punch", async () => {
  const { unmount } = render(<TimeClock user={staff} />);
  await screen.findByText("Check location");
  locate.mockImplementationOnce(near);
  click("Check location");
  await waitFor(() => expect(button("Clock in")).toBeEnabled());
  let finish;
  locate.mockImplementationOnce(done => { finish = done; });
  click("Clock in");
  unmount();
  await act(async () => { near(finish); });
  expect(post).not.toHaveBeenCalled();
});
