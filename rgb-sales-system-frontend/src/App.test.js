import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

test("managers can manage inventory and see the schedule without admin tools", async () => {
  sessionStorage.setItem("rgb-session", "manager");
  window.history.replaceState(null, "", "/inventory/");
  reply({ user: { ...employee, role: "manager" } });
  reply({ items: [] });
  render(<App />);
  await screen.findByRole("heading", { name: "Snack inventory" });
  expect(screen.getByRole("link", { name: "Schedule" })).toHaveAttribute("href", "/schedule");
  expect(screen.queryByRole("link", { name: "Team" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Activity" })).toBeNull();
  click("Account");
  expect(screen.getByText("Manager")).toBeVisible();
});

test("admins can change an employee to manager and invite another manager", async () => {
  sessionStorage.setItem("rgb-session", "test");
  window.history.replaceState(null, "", "/team");
  reply({ user: owner });
  reply({ users: [owner, employee] });
  render(<App />);
  await screen.findByText(employee.email);
  click("Make manager");
  reply({ user: { ...employee, role: "manager" } });
  click("Confirm change");
  await screen.findByRole("cell", { name: "Manager" });
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({
    action: "role", email: employee.email, role: "manager",
  });
  expect(screen.queryByText("Reset password")).toBeNull();
  click("Invite by email");
  const invite = { name: "Jamie Lee", email: "jamie@example.org", role: "manager" };
  fill("Full name", invite.name);
  fill("Email", invite.email);
  fill("Role", invite.role);
  reply(invite);
  click("Send invitation");
  await screen.findByText(invite.email);
  expect(JSON.parse(fetch.mock.calls[3][1].body)).toEqual(invite);
});

test("restores admin access and confirms role changes and employee resets", async () => {
  sessionStorage.setItem("rgb-session", "test");
  window.history.replaceState(null, "", "/team");
  reply({ user: owner });
  reply({ users: [owner, employee] });
  render(<App />);
  await screen.findByText(employee.email);
  expect(screen.getAllByText(employee.email)).toHaveLength(1);
  click("Add employee");
  expect(screen.getByLabelText("Full name")).toBeRequired();
  expect(screen.getByLabelText("Full name")).toHaveAttribute("maxlength", "100");
  fill("Email", "new@example.com");
  fill("Full name", "   ");
  click("Create employee");
  expect(screen.getByLabelText("Full name")).toBeInvalid();
  expect(fetch).toHaveBeenCalledTimes(2);
  fill("Full name", "  李 Jiā  ");
  reply({ user: { ...employee, name: "李 Jiā", email: "new@example.com", mustChangePassword: true } });
  click("Create employee");
  await screen.findByText("new@example.com");
  expect(screen.getByRole("row", { name: /李 Jiā/ })).toHaveTextContent("new@example.com");
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({
    action: "create", name: "李 Jiā", email: "new@example.com",
  });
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
  const { unmount } = render(<App />);
  await screen.findByText(owner.email);
  click("Invite by email");
  expect(screen.getByText(/expires in 24 hours/)).toBeVisible();
  fill("Email", "admin@example.org");
  click("Send invitation");
  expect(screen.getByLabelText("Full name")).toBeInvalid();
  expect(fetch).toHaveBeenCalledTimes(2);
  fill("Full name", "  Zoë García  ");
  fill("Role", "admin");
  reply({ email: "admin@example.org", name: "Zoë García", role: "admin" });
  click("Send invitation");
  expect(await screen.findByText(/Invitation sent/)).toHaveTextContent("expires in 24 hours");
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({
    email: "admin@example.org", name: "Zoë García", role: "admin",
  });
  const row = screen.getByRole("row", { name: /Zoë García/ });
  expect(row).toHaveTextContent("Invited");
  expect(row).toHaveTextContent("admin@example.org");
  expect(within(row).getByRole("button", { name: "Make employee" })).toBeVisible();
  expect(within(row).queryByText("Reset password")).toBeNull();
  unmount();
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

test("team reload, resending and employee creation keep one row per email", async () => {
  sessionStorage.setItem("rgb-session", "test");
  window.history.replaceState(null, "", "/team");
  const invite = { email: employee.email, name: "李", role: "employee" };
  reply({ user: owner });
  reply({ users: [owner], invitations: [invite, { ...invite, email: owner.email }] });
  render(<App />);
  const row = await screen.findByRole("row", { name: /李/ });
  expect(row).toHaveTextContent("Invited");
  expect(within(row).getByRole("button", { name: "Make admin" })).toBeVisible();
  expect(within(row).queryByText("Reset password")).toBeNull();
  expect(screen.getAllByText(owner.email)).toHaveLength(1);
  click("Invite by email");
  fill("Email", "Staff@example.com");
  fill("Full name", "李 Chen");
  reply({ ...invite, name: "李 Chen" });
  click("Send invitation");
  expect(await screen.findByText("李 Chen")).toBeVisible();
  expect(screen.getAllByText(employee.email)).toHaveLength(1);
  click("Add employee");
  fill("Email", employee.email);
  fill("Full name", "李 Chen");
  reply({ user: { ...employee, name: "李 Chen", mustChangePassword: true } });
  click("Create employee");
  await screen.findByText("Password required");
  expect(screen.queryByText("Invited")).toBeNull();
  expect(screen.getAllByText(employee.email)).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Reset password" })).toBeVisible();
});

test("changing a pending role confirms replacement and keeps the old role on a failed send", async () => {
  sessionStorage.setItem("rgb-session", "test");
  window.history.replaceState(null, "", "/team");
  const invite = { name: "Sam Li", email: employee.email, role: "employee" };
  reply({ user: owner });
  reply({ users: [owner], invitations: [invite] });
  render(<App />);
  await screen.findByText(invite.name);
  click("Make admin");
  expect(screen.getByRole("dialog")).toHaveTextContent(/previous link/i);
  click("Cancel");
  expect(fetch).toHaveBeenCalledTimes(2);
  click("Make admin");
  reply({ message: "Send failed" }, 502);
  click("Send new invitation");
  expect(await screen.findByRole("alert")).toHaveTextContent("Send failed");
  expect(screen.getByRole("row", { name: /Sam Li/ })).toHaveTextContent("Employee");
  reply({ ...invite, role: "admin" });
  click("Send new invitation");
  await screen.findByText("Make employee");
  expect(fetch.mock.calls[3][0]).toMatch(/\/invite$/);
  expect(JSON.parse(fetch.mock.calls[3][1].body)).toEqual({ ...invite, role: "admin" });
  expect(screen.getByRole("row", { name: /Sam Li/ })).toHaveTextContent("Invited");
  expect(screen.getAllByText(invite.email)).toHaveLength(1);
  click("Make employee");
  reply(invite);
  click("Send new invitation");
  await screen.findByText("Make admin");
  expect(JSON.parse(fetch.mock.calls[4][1].body)).toEqual(invite);
});

test.each(["focus", "visibilitychange"])("Team enables promotion after password setup on %s", async event => {
  sessionStorage.setItem("rgb-session", "test");
  window.history.replaceState(null, "", "/team");
  reply({ user: owner });
  reply({ users: [owner, { ...employee, mustChangePassword: true }] });
  render(<App />);
  await screen.findByText(/before promotion/i);
  expect(screen.queryByText("Make admin")).toBeNull();
  reply({ users: [owner, employee] });
  if (event === "focus") fireEvent.focus(window);
  else fireEvent(document, new Event("visibilitychange"));
  await screen.findByText("Make admin");
  click("Make admin");
  reply({ user: { ...employee, role: "admin" } });
  click("Confirm change");
  await screen.findByText("Make employee");
  expect(fetch.mock.calls[3][0]).toMatch(/\/users$/);
  expect(JSON.parse(fetch.mock.calls[3][1].body)).toEqual({
    action: "role", email: employee.email, role: "admin",
  });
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
