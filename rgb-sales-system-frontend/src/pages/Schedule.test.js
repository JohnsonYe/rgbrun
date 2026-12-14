import { render, fireEvent, screen, within, waitFor } from "@testing-library/react";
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

test("manager can edit, and compare exact actual times, including outstanding punches", async () => {
  const assigned = { ...slot, email: employee.email, name:"Sam", open:false };
  api.mockResolvedValue({ ...result, slots:[assigned], actual:[
    { ...assigned, start:start + 72000, end:start + 4200000 },
    { ...assigned, start:start + 6800000, end:null },
  ] });
  render(<Schedule user={{role:"manager"}} />);
  const comparison = await screen.findByRole("region",{ name:/Scheduled vs. actual/i });
  expect(within(comparison).getByText(/:01:12/)).toBeInTheDocument();
  expect(within(comparison).getByText(/In progress/)).toBeInTheDocument();
  click(/Sam/);
  expect(screen.getByRole("dialog", {name:"Edit shift"})).toBeVisible();
  click("Close");
  click("New shift");
  click("Create shift");
  await screen.findByText("Shift created.");
  await screen.findByRole("button", {name:/Sam/});
  await waitFor(() => expect(post).toHaveBeenCalledWith("/schedule",expect.objectContaining({dates:[date]})));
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
});

test("activity shows the previous and new assignee for schedule changes", async () => {
  api.mockResolvedValue({events:[{SK:"event", at:new Date().toISOString(), actor:"manager@example.test",
    action:"schedule.claim", target:employee.email, details:{before:{...slot,email:null},after:[{...slot,email:employee.email}]}}]});
  render(<Activity />);
  await screen.findByText("Claimed shift");
  expect(screen.getByText(/Open shift/)).toBeVisible();
  expect(screen.getByText(/sam@example.org/)).toBeVisible();
});
