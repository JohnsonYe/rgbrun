import { fireEvent, render, screen, within } from "@testing-library/react";
import { api, post } from "../api";
import Schedule from "./Schedule";
import { isoDay } from "./scheduleCalendar";

jest.mock("../api", () => ({ api:jest.fn(), post:jest.fn() }));
const user = { role:"employee", name:"Sam" };
const slot = { id:"a", version:"1", date:"2030-01-02", mine:true, name:"Sam",
  start:Date.parse("2030-01-02T17:00Z"), end:Date.parse("2030-01-03T01:00Z") };
const other = { ...slot, id:"b", version:"2", mine:false, name:"Ari", coworkerId:"ari", date:"2030-01-09",
  start:Date.parse("2030-01-09T17:00Z"), end:Date.parse("2030-01-10T01:00Z") };
const report = { actual:[], now:slot.start - 60000, slots:[slot], coworkers:[{id:"ari",name:"Ari"}], requests:[] };
const request = { id:"r1", incoming:true, name:"Ari", shift:other, other:slot };
const button = name => screen.getByRole("button",{name});
const click = name => fireEvent.click(button(name));
const change = (label,value) => fireEvent.change(screen.getByLabelText(label),{ target:{value} });

beforeEach(() => {
  window.history.replaceState(null,"","/schedule?date=2030-01-02");
  jest.resetAllMocks();
  api.mockResolvedValue(report);
  post.mockResolvedValue({saved:true});
});
afterEach(() => window.history.replaceState(null,"","/"));

async function openForm() {
  render(<Schedule user={user}/>);
  fireEvent.click(await screen.findByRole("button",{name:/Request a change/}));
  expect(button("Send request")).toBeDisabled();
  change("Coworker","ari");
}

test("employee can request one-way coverage for a future assigned shift", async () => {
  await openForm();
  expect(screen.getByRole("radio",{name:"Find coverage"})).toBeChecked();
  click("Send request");
  await screen.findByText("Request sent. Your shift stays yours until it’s accepted.");
  expect(post).toHaveBeenCalledWith("/schedule",{ action:"request", id:"a", version:"1", coworkerId:"ari" });
  await screen.findByText("Sam");
});

test("trade chooser fetches other weeks and sends the chosen coworker's shift version", async () => {
  await openForm();
  fireEvent.click(screen.getByRole("radio",{name:"Trade shifts"}));
  expect(button("Send request")).toBeDisabled();
  api.mockResolvedValueOnce({...report,slots:[other, {...other,id:"c",coworkerId:"not-ari"}]});
  change("Week of",other.date);
  await screen.findByRole("option",{name:/Jan 9/});
  expect(api).toHaveBeenLastCalledWith("/schedule?first=2030-01-09",expect.anything());
  change("Week of","2030-01-10");
  change("Shift to trade for","b");
  click("Send request");
  await screen.findByText("Request sent. Your shift stays yours until it’s accepted.");
  expect(post).toHaveBeenCalledWith("/schedule",{ action:"request", id:"a", version:"1", coworkerId:"ari",
    other:{id:"b",version:"2"} });
  await screen.findByText("Sam");
});

test("trade chooser does not submit a stale selection if the next week fails to load", async () => {
  api.mockResolvedValueOnce({...report,slots:[slot,{...other,date:slot.date}]}).mockRejectedValueOnce(new Error("Offline"));
  await openForm();
  fireEvent.click(screen.getByRole("radio",{name:"Trade shifts"}));
  change("Shift to trade for","b");
  expect(button("Send request")).toBeEnabled();
  change("Week of",other.date);
  expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
  expect(button("Send request")).toBeDisabled();
  click("Cancel");
  expect(post).not.toHaveBeenCalled();
});

test.each([["Accept","accept"],["Decline","decline"],["Cancel request","cancel"]])(
  "email opens pending requests across weeks for %s", async (label,action) => {
    window.history.replaceState(null,"","/schedule?date=2030-01-02&requests=1");
    api.mockResolvedValueOnce({...report,requests:[{...request,incoming:action!=="cancel"}]});
    render(<Schedule user={user}/>);
    const dialog = within(await screen.findByRole("dialog",{name:"Shift requests"}));
    expect(dialog.getByText(/Jan 9/)).toBeVisible();
    expect(dialog.getByText(/Jan 2/)).toBeVisible();
    if (action === "accept") api.mockResolvedValueOnce({...report,slots:[{...other,name:"Sam",mine:true}]});
    click(label);
    expect(post).toHaveBeenCalledWith("/schedule",{action,requestId:"r1"});
    await screen.findByRole("button",{name:"Requests (0)"});
    await screen.findByText("Sam");
    expect(screen.getByLabelText("Go to date")).toHaveValue(action === "accept" ? other.date : slot.date);
    expect(screen.queryByRole("dialog")).toBeNull();
  }
);

test("a conflict dismisses the request and refreshes the list", async () => {
  api.mockResolvedValueOnce({...report,requests:[{...request,other:undefined}]});
  post.mockRejectedValueOnce(new Error("Shift changed."));
  render(<Schedule user={user}/>);
  await screen.findByRole("button",{name:"Requests (1)"});
  click("Requests (1)");
  click("Accept");
  expect(await screen.findByRole("alert")).toHaveTextContent("Shift changed.");
  await screen.findByRole("button",{name:"Requests (0)"});
  await screen.findByText("Sam");
  click("Requests (0)");
  expect(screen.getByText(/No pending requests/)).toBeVisible();
});

test("open shift link selects the correct week and hides assigned slots", async () => {
  window.history.replaceState(null,"","/schedule?date=2030-01-02&open=1");
  render(<Schedule user={user}/>);
  expect(await screen.findByRole("button",{name:"Open shifts"})).toHaveAttribute("aria-pressed","true");
  expect(api).toHaveBeenCalledWith("/schedule?first=2030-01-02",expect.anything());
  expect(screen.queryByText("Sam")).toBeNull();
});

test("invalid email link falls back to today and past shifts stay read only", async () => {
  window.history.replaceState(null,"","/schedule?date=2030-02-31");
  api.mockResolvedValueOnce({...report,now:slot.start,slots:[{...slot, date:isoDay(Date.now())}]});
  render(<Schedule user={user}/>);
  await screen.findByText("Sam");
  expect(screen.getByLabelText("Go to date")).toHaveValue(isoDay(Date.now()));
  expect(screen.queryByRole("button",{name:/Request a change/})).toBeNull();
});

test("a pending request goes to the inbox instead of allowing a second request", async () => {
  api.mockResolvedValueOnce({...report,requests:[{...request,shift:slot,incoming:false,other:undefined}]});
  render(<Schedule user={user}/>);
  await screen.findByText("Request pending");
  click(/Request pending/);
  expect(button("Cancel request")).toBeVisible();
  expect(screen.queryByText("Send request")).toBeNull();
  click("Close");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("employees without peers get a clear fallback", async () => {
  api.mockResolvedValueOnce({...report,coworkers:[]});
  render(<Schedule user={user}/>);
  await screen.findByText("Request a change");
  click(/Request a change/);
  expect(screen.getByText(/No coworkers/)).toBeVisible();
  click("Close");
});
