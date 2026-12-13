import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";

jest.mock("./pages/TodaySales", () => () => <div>Daily summary</div>);
const employee = { email: "staff@example.com", role: "employee", mustChangePassword: false };
const owner = { ...employee, email: "owner@example.com", role: "admin", isRoot: true };
const reply = (body, status = 200) => fetch.mockResolvedValueOnce({
  ok: status < 400, status, json: async () => body,
});
const click = name => fireEvent.click(screen.getByRole("button", { name }));
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  global.fetch = jest.fn();
});

test("login keeps password case and spaces and gates every route until setup", async () => {
  window.history.replaceState(null, "", "/team");
  render(<App />);
  fill("Email", "Staff@example.com");
  fill("Password", " A password ");
  reply({ message: "Try again" }, 401);
  click("Sign in");
  expect(await screen.findByRole("alert")).toHaveTextContent("Try again");
  reply({ user: { ...employee, mustChangePassword: true }, token: "first" });
  click("Sign in");
  await screen.findByLabelText("New password");
  expect(JSON.parse(fetch.mock.calls[1][1].body).password).toBe(" A password ");
  expect(screen.queryByText("Daily summary")).toBeNull();
  fill("New password", "A new passphrase");
  reply({ user: employee, token: "next" });
  click("Save password");
  await screen.findByText("Daily summary");
  expect(fetch.mock.calls[2][1].headers.Authorization).toBe("Bearer first");
  expect(screen.queryByText("Team")).toBeNull();
  click("Account");
  reply({});
  click("Sign out");
  await screen.findByLabelText("Password");
  expect(fetch.mock.calls[3][1].headers.Authorization).toBe("Bearer next");
  expect(sessionStorage.length).toBe(0);
});

test("restores admin access and confirms role changes and employee resets", async () => {
  sessionStorage.setItem("rgb-session", "test");
  window.history.replaceState(null, "", "/team");
  reply({ user: owner });
  reply({ users: [owner, employee] });
  render(<App />);
  await screen.findByText(employee.email);
  click("Add employee");
  fill("Email", "new@example.com");
  reply({ user: { ...employee, email: "new@example.com", mustChangePassword: true } });
  click("Create employee");
  await screen.findByText("new@example.com");
  expect(screen.getAllByText("Make admin")).toHaveLength(1);
  click("Make admin");
  reply({ user: { ...employee, role: "admin" } });
  click("Confirm change");
  await screen.findByText("Make employee");
  expect(screen.getAllByText("Reset password")).toHaveLength(1);
  click("Reset password");
  reply({ message: "Already changed" }, 409);
  click("Confirm reset");
  expect(await screen.findByRole("alert")).toHaveTextContent("Already changed");
  click("Cancel");
  reply({ events: [{ SK: "a", at: "2026-12-01T12:00:00Z", actor: employee.email,
    action: "sales.create", details: { items: [{ name: "Candy", quantity: 2, unitPriceCents: 99, reason: "Coupon" }] }
  }], cursor: "next" });
  fireEvent.click(screen.getByText("Activity"));
  await screen.findByText(/Coupon/);
  reply({ events: [{ SK: "b", actor: owner.email, action: "login", at: "2026-12-01T11:00:00Z" }] });
  click("Load more");
  await waitFor(() => expect(screen.queryByText("Load more")).toBeNull());
  reply({ message: "Session expired" }, 401);
  fireEvent.click(screen.getByText("Team"));
  await screen.findByLabelText("Password");
});

test("sends an admin invitation and creates the session only on acceptance", async () => {
  sessionStorage.setItem("rgb-session", "test");
  window.history.replaceState(null, "", "/team");
  reply({ user: owner });
  reply({ users: [owner] });
  const app = render(<App />);
  await screen.findByText(owner.email);
  click("Invite by email");
  fill("Email", "admin@example.org");
  fill("Role", "admin");
  reply({ email: "admin@example.org", role: "admin" });
  click("Send invitation");
  await screen.findByText(/Invitation sent/);
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({ email: "admin@example.org", role: "admin" });
  app.unmount();
  window.history.replaceState(null, "", "/#invite=example");
  render(<App />);
  expect(window.location.hash).toBe("");
  expect(sessionStorage.length).toBe(0);
  click("Show");
  expect(screen.getByLabelText("New password")).toHaveAttribute("type", "text");
  const newPassword = crypto.randomUUID();
  fill("New password", newPassword);
  reply({ user: { ...owner, isRoot: false }, token: "new" });
  click("Accept invitation");
  await screen.findByText("Team");
  expect(JSON.parse(fetch.mock.calls[3][1].body)).toEqual({ token: "example", newPassword });
  expect(fetch).toHaveBeenCalledTimes(4);
});

test("the signed-in user can edit existing bookings and create a party for another day", async () => {
  sessionStorage.setItem("rgb-session", "staff");
  window.history.replaceState(null, "", "/party-sales?fromDate=2026-12-05");
  reply({ user: employee });
  const party = { customerName: "Lee", eventDate: "2026-12-05", eventTime: "12:00",
    SK: "1234567890", PK: "PARTY#2026-12-05", amount: 149, packageOption: { name: "Game" } };
  reply({ data: [party] });
  render(<App />);
  await screen.findByText("Lee");
  click("Account");
  fireEvent.keyDown(screen.getByText("Sign out"), { key: "Escape" });
  expect(screen.queryByText("Sign out")).toBeNull();
  click("Update");
  click("Cancel");
  click("Update");
  fireEvent.click(screen.getAllByRole("checkbox")[0]);
  fireEvent.click(screen.getAllByRole("checkbox")[1]);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Paid" } });
  reply({});
  click("Done");
  await screen.findByText("Paid");
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toMatchObject({ paidDeposit: true, paidCompleted: true });
  click("Party");
  fill("Event Date", "2026-12-19");
  fill("Event Start Time", "13:00");
  fill("Package Options", "PRIVATE_GAME_10");
  fill("Additional 30-Minute Sections", "1");
  fill("Customer Name", "Chen");
  fill("Phone Number", "555-0100");
  fill("Email Address", "guest@example.org");
  reply({ salesData: party });
  reply({ data: [{ ...party, customerName: "Chen" }] });
  click("Book Party");
  await screen.findByText("Chen");
  expect(fetch.mock.calls[3][1].headers.Authorization).toBe("Bearer staff");
  expect(JSON.parse(fetch.mock.calls[3][1].body)).toMatchObject({ endTime: "14:30", amount: 199 });
  expect(fetch.mock.calls[4][0]).toMatch(/fromDate=2026-12-19/);
});
