const { expect } = require("@playwright/test");
const { randomUUID } = require("node:crypto");
const { test } = require("./localApi");

const root = "root@example.org";
const employee = "cashier@example.org";
const click = (page, name) => page.getByRole("button", { name, exact: true }).click();

async function signIn(page, email, password) {
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await click(page, "Sign in");
}

async function setPassword(page, password) {
  await page.getByLabel("New password", { exact: true }).fill(password);
  await expect(page.getByRole("link", { name: "Today" })).toBeHidden();
  await click(page, "Save password");
  await expect(page.getByRole("link", { name: "Today" })).toBeVisible();
}

async function signOut(page) {
  await click(page, "Account");
  await click(page, "Sign out");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
}

async function openTeam(page, rootInitial, rootPassword) {
  await page.goto("/");
  await signIn(page, root.toUpperCase(), rootInitial);
  await setPassword(page, rootPassword);
  await page.getByRole("link", { name: "Team" }).click();
}

async function enterStaffDetails(page, name, email) {
  const fullName = page.getByLabel("Full name", { exact: true });
  await expect(fullName).toHaveJSProperty("required", true);
  await fullName.fill(name);
  await page.getByLabel("Email", { exact: true }).fill(email);
}

async function addEmployee(page, rootInitial, rootPassword) {
  await openTeam(page, rootInitial, rootPassword);
  await click(page, "Add employee");
  await enterStaffDetails(page, "Casey Reed", employee);
  await click(page, "Create employee");
  await expect(page.getByRole("row").filter({ hasText: employee })).toContainText("Casey Reed");
}

test.describe("Touch checkout", () => {
  test.use({ hasTouch: true, isMobile: true });
  test("a staff sale records one mixed order, the override, seller and both stock changes", async ({ page, credentials }) => {
    const { rootInitial, employeeInitial } = credentials;
    const rootPassword = randomUUID();
    await test.step("Set up an employee and inventory as root", async () => {
      await addEmployee(page, rootInitial, rootPassword);
      await page.getByRole("link", { name: "Inventory" }).click();
      await click(page, "Add item");
      const category = page.getByRole("combobox", { name: "Category" });
      await expect(category).toHaveValue("SNACK");
      await page.getByLabel("Item name").fill("Crackers");
      await page.getByLabel("Unit price ($)").fill("2.25");
      await page.getByLabel("In stock").fill("5");
      await click(page, "Save item");
      await expect(page.getByRole("button", { name: "Edit Crackers" })).toBeVisible();
      await click(page, "Add item");
      await category.selectOption("DRINK");
      await page.getByLabel("Item name").fill("Iced tea");
      await page.getByLabel("Unit price ($)").fill("1.50");
      await page.getByLabel("In stock").fill("7");
      await click(page, "Save item");
      await expect(page.getByRole("button", { name: "Edit Iced tea" })).toBeVisible();
      await signOut(page);
    });

    await test.step("Complete first sign-in on mobile and sell two packs and three drinks", async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await signIn(page, employee.toUpperCase(), employeeInitial);
      await setPassword(page, randomUUID());
      await expect(page.getByRole("link", { name: /Inventory|Team|Activity/ })).toHaveCount(0);
      await click(page, "Sale");
      const search = page.getByRole("combobox", { name: "Search items" });
      await search.waitFor();
      const drinks = page.getByRole("button", { name: "Drinks", exact: true });
      await drinks.click();
      await expect(drinks).toHaveAttribute("aria-pressed", "true");
      await click(page, "All items");
      await search.tap();
      await expect(page.getByRole("button", { name: "Games" })).toHaveCount(0);
      await expect(page.getByRole("option")).toHaveCount(2);
      await search.press("Escape");
      await expect(page.getByRole("listbox")).toBeHidden();
      await expect(page.getByRole("dialog")).toBeVisible();
      await click(page, "Snacks");
      await search.click();
      await expect(page.getByRole("option")).toHaveCount(1);
      await search.fill("cRaC");
      await page.getByRole("option", { name: /Crackers/ }).tap();
      await page.getByLabel("Quantity for Crackers").fill("2");
      await page.getByLabel("Unit price ($) for Crackers").fill("1.75");
      await drinks.tap();
      await search.fill("TEA");
      await expect(page.getByRole("option", { name: /Iced tea/ })).toBeVisible();
      await search.press("ArrowDown");
      await search.press("Enter");
      await page.getByLabel("Quantity for Iced tea").fill("3");
      await click(page, "Cash");
      await click(page, "Record sale · $8.00");
      const reason = page.getByLabel("Reason for override for Crackers");
      await expect(reason).toBeFocused();
      await reason.fill("Birthday coupon");
      await click(page, "Record sale · $8.00");
      await expect(page.getByRole("dialog")).toBeHidden();
      const sale = page.getByRole("row").filter({ hasText: "Crackers" });
      await expect(sale).toContainText("Birthday coupon");
      await expect(sale).toContainText(employee);
      await expect(sale).toContainText("Iced tea");
      await expect(sale).toContainText("$8.00");
      await signOut(page);
    });

    await test.step("Verify the stock and audit record as root", async () => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await signIn(page, root, rootPassword);
      await page.getByRole("link", { name: "Inventory" }).click();
      await click(page, "Edit Crackers");
      await expect(page.getByLabel("In stock")).toHaveValue("3");
      await expect(page.getByLabel("Unit price ($)")).toHaveValue("2.25");
      await page.keyboard.press("Escape");
      await click(page, "Edit Iced tea");
      await expect(page.getByRole("combobox", { name: "Category" })).toHaveValue("DRINK");
      await expect(page.getByLabel("In stock")).toHaveValue("4");
      await expect(page.getByLabel("Unit price ($)")).toHaveValue("1.50");
      await page.keyboard.press("Escape");
      await page.getByRole("link", { name: "Activity" }).click();
      const audit = page.getByRole("row").filter({ hasText: "Birthday coupon" });
      await expect(audit).toContainText(employee);
    });
  });
});

test("role changes and password resets require staff to sign back in", async ({ page, context, credentials }) => {
  await addEmployee(page, credentials.rootInitial, randomUUID());
  const cashier = await context.newPage();
  const password = randomUUID();
  await cashier.goto("/");
  await signIn(cashier, employee, credentials.employeeInitial);
  await setPassword(cashier, password);

  await page.reload();
  await click(page, "Make admin");
  await click(page, "Confirm change");
  await expect(page.getByRole("button", { name: "Make employee" })).toBeVisible();
  await cashier.reload();
  await signIn(cashier, employee, password);
  await expect(cashier.getByRole("link", { name: "Inventory" })).toBeVisible();

  await click(page, "Make employee");
  await click(page, "Confirm change");
  await click(page, "Reset password");
  await click(page, "Confirm reset");
  await expect(page.getByRole("dialog")).toBeHidden();
  await cashier.reload();
  await signIn(cashier, employee, credentials.employeeInitial);
  await setPassword(cashier, randomUUID());
  await expect(cashier.getByRole("link", { name: "Inventory" })).toBeHidden();
});

test("a pending employee receives a new invitation and joins as an admin", async ({ page, context, credentials }) => {
  await openTeam(page, credentials.rootInitial, randomUUID());
  await click(page, "Invite by email");
  const address = "lead@example.org";
  const name = "Morgan Lee";
  await enterStaffDetails(page, name, address);
  await page.getByLabel("Role", { exact: true }).selectOption("employee");
  await click(page, "Send invitation");
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(credentials.messages).toHaveLength(1);
  expect(credentials.messages[0].Content.Simple.Body.Text.Data).toContain("Employee");
  const member = page.getByRole("row").filter({ hasText: address });
  await expect(member).toContainText("Invited");
  await expect(member.getByRole("button", { name: "Make admin" })).toBeVisible();
  await click(member, "Make admin");
  await click(page, "Send new invitation");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(member.getByRole("cell", { name: "Admin", exact: true })).toBeVisible();
  expect(credentials.messages).toHaveLength(2);
  const message = credentials.messages[1];
  expect(message.Destination.ToAddresses).toEqual([address]);
  const { Text, Html } = message.Content.Simple.Body;
  for (const body of [Text?.Data, Html?.Data]) {
    expect(body).toContain(name);
    expect(body).toContain(address);
    expect(body).toContain("Admin");
    expect(body).toContain("24 hours");
  }
  const link = Text.Data.match(/https:\/\/sales\.example\.com\/(#invite=[a-zA-Z0-9_-]{43})/);
  expect(link).toBeTruthy();
  expect(Html.Data).toContain(link[0]);
  expect(credentials.messages[0].Content.Simple.Body.Text.Data).not.toContain(link[0]);
  const lead = await context.newPage();
  await lead.goto("/" + link[1]);
  await lead.getByLabel("New password", { exact: true }).fill(randomUUID());
  await expect(lead).not.toHaveURL(/#invite=/);
  await click(lead, "Accept invitation");
  await expect(lead.getByRole("link", { name: "Inventory" })).toBeVisible();
  await lead.getByRole("link", { name: "Team" }).click();
  await expect(lead.getByRole("button", { name: "Add employee" })).toBeVisible();
  await expect(lead.getByRole("row").filter({ hasText: address })).toContainText(name);
  // Headless Chromium keeps every tab focused, even when switching pages.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(member).toContainText("Active");
  await expect(member.getByRole("button", { name: "Make employee" })).toBeVisible();
});

// Exercise the email link after replacing only its origin with the isolated app.
async function scheduleLink(credentials, recipient, date) {
  const before = credentials.messages.length;
  await credentials.deliverScheduleMail();
  const notices = credentials.messages.slice(before);
  expect(notices).toHaveLength(1);
  const [message] = notices;
  expect(message.Destination.ToAddresses).toEqual([recipient]);
  const { Text, Html } = message.Content.Simple.Body;
  const link = Text.Data.match(/https:\/\/sales\.example\.com\/schedule\?[^\s]+/);
  expect(link).toBeTruthy();
  const url = new URL(link[0]);
  expect(url.searchParams.get("date")).toBe(date);
  expect(Html.Data).toContain(url.href.replaceAll("&", "&amp;"));
  return url.pathname + url.search;
}

test("a manager publishes an open shift and sees the employee who claimed it", async ({ page, context, credentials }) => {
  const manager = await context.newPage();
  const cashier = await context.newPage();
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" })
    .format(Date.now() + 14 * 86400000);
  const openShift = tab => tab.getByRole("button", { name: /Open shift\b/i });

  await test.step("Invite a manager and create an employee", async () => {
    await addEmployee(page, credentials.rootInitial, randomUUID());
    await click(page, "Invite by email");
    await enterStaffDetails(page, "Morgan Lee", "manager@example.org");
    await page.getByLabel("Role", { exact: true }).selectOption("manager");
    await click(page, "Send invitation");
    await expect(page.getByRole("dialog")).toBeHidden();
    const message = credentials.messages[0].Content.Simple.Body.Text.Data;
    expect(message).toContain("Manager");
    const link = message.match(/https:\/\/sales\.example\.com\/(#invite=[a-zA-Z0-9_-]{43})/);
    expect(link).toBeTruthy();
    await manager.goto("/" + link[1]);
    await manager.getByLabel("New password", { exact: true }).fill(randomUUID());
    await click(manager, "Accept invitation");
  });

  await test.step("Access inventory and schedule an open shift as manager", async () => {
    await manager.getByRole("link", { name: "Inventory" }).click();
    await expect(manager.getByRole("button", { name: "Add item" })).toBeVisible();
    await expect(manager.getByRole("link", { name: /Team|Activity/ })).toHaveCount(0);
    await manager.getByRole("link", { name: "Schedule" }).click();
    await click(manager, "New shift");
    const editor = manager.getByRole("dialog", { name: "New shift" });
    await editor.getByLabel("Date", { exact: true }).fill(date);
    await editor.getByLabel("Start time").fill("10:00");
    await editor.getByLabel("End time").fill("16:00");
    await expect(editor.getByRole("checkbox", { name: /Email all employees/ })).toBeChecked();
    await click(editor, "Create shift");
    await expect(openShift(manager)).toBeVisible();
  });

  await test.step("Claim the shift as an employee on mobile", async () => {
    await cashier.setViewportSize({ width: 390, height: 844 });
    const link = await scheduleLink(credentials, employee, date);
    await cashier.goto(link);
    await signIn(cashier, employee, credentials.employeeInitial);
    await setPassword(cashier, randomUUID());
    await expect(cashier.getByRole("button", { name: "Open shifts" })).toHaveAttribute("aria-pressed", "true");
    await expect(openShift(cashier)).toBeVisible();
    await expect(cashier.getByRole("button", { name: "New shift" })).toHaveCount(0);
    await openShift(cashier).click();
    await expect(cashier.getByRole("button", { name: /Edit shift|Delete shift|Copy shift/ })).toHaveCount(0);
    await cashier.getByRole("button", { name: /I[’']ll work this shift/i }).click();
    await expect(cashier.getByRole("dialog")).toBeHidden();
    await expect(openShift(cashier)).toHaveCount(0);
  });

  await test.step("Verify the saved assignment from the manager's calendar", async () => {
    await manager.goto(await scheduleLink(credentials, "manager@example.org", date));
    await manager.getByRole("button", { name: /Casey Reed/ }).click();
    const editor = manager.getByRole("dialog", { name: "Edit shift" });
    await expect(editor.getByLabel("Assign to")).toHaveValue(employee);
    await expect(editor.getByLabel("Start time")).toHaveValue("10:00");
    await expect(editor.getByLabel("End time")).toHaveValue("16:00");
  });
});

test("coworkers arrange coverage and then trade two shifts through email links", async ({ page, context, credentials }) => {
  const colleague = "alex@example.org";
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" })
    .format(Date.now() + 14 * 86400000);
  const cashier = await context.newPage();
  const alex = await context.newPage();

  await test.step("Schedule Casey and make sure only Casey gets the assignment", async () => {
    await addEmployee(page, credentials.rootInitial, randomUUID());
    await click(page, "Add employee");
    await enterStaffDetails(page, "Alex Kim", colleague);
    await click(page, "Create employee");
    await expect(page.getByRole("row").filter({ hasText: colleague })).toContainText("Alex Kim");
    for (const [tab, address] of [[cashier, employee], [alex, colleague]]) {
      await tab.goto("/");
      await signIn(tab, address, credentials.employeeInitial);
      await setPassword(tab, randomUUID());
    }
    await page.getByRole("link", { name: "Schedule" }).click();
    await click(page, "New shift");
    const editor = page.getByRole("dialog", { name: "New shift" });
    await editor.getByLabel("Date", { exact: true }).fill(date);
    await editor.getByLabel("Assign to").selectOption(employee);
    await click(editor, "Create shift");
    await expect(page.getByRole("button", { name: /Casey Reed/ })).toBeVisible();
    await cashier.goto(await scheduleLink(credentials, employee, date));
  });

  await test.step("Casey asks Alex for coverage and retains the shift while waiting", async () => {
    await cashier.getByRole("button", { name: /Request a change/ }).click();
    const request = cashier.getByRole("dialog", { name: "Request a shift change" });
    await expect(request.getByRole("radio", { name: /Find coverage/ })).toBeChecked();
    await request.getByRole("combobox", { name: "Coworker" }).selectOption({ label: "Alex Kim" });
    await click(request, "Send request");
    await expect(request).toBeHidden();
    await expect(cashier.getByRole("button", { name: "Requests (1)" })).toBeVisible();
    await click(page, "Refresh schedule");
    await expect(page.getByRole("button", { name: /Casey Reed/ })).toBeVisible();
  });

  await test.step("Alex follows the request email on mobile and accepts", async () => {
    await alex.setViewportSize({ width: 390, height: 844 });
    await alex.goto(await scheduleLink(credentials, colleague, date));
    const inbox = alex.getByRole("dialog", { name: "Shift requests" });
    await expect(inbox).toContainText("Casey Reed");
    await click(inbox, "Accept");
    await expect(inbox).toBeHidden();
    await expect(alex.getByRole("button", { name: /Request a change/ })).toBeVisible();
    await cashier.goto(await scheduleLink(credentials, employee, date));
    await expect(cashier.getByText("Alex Kim", { exact: true })).toBeVisible();
    await expect(cashier.getByRole("button", { name: /Request a change/ })).toHaveCount(0);
    await click(page, "Refresh schedule");
    await page.getByRole("button", { name: /Alex Kim/ }).click();
    await expect(page.getByLabel("Assign to")).toHaveValue(colleague);
  });

  await test.step("Casey trades a second shift for the one Alex now works", async () => {
    await click(page, "Close");
    await click(page, "New shift");
    const editor = page.getByRole("dialog", { name: "New shift" });
    await editor.getByLabel("Date", { exact: true }).fill(date);
    await editor.getByLabel("Assign to").selectOption(employee);
    await editor.getByLabel("Start time").fill("17:00");
    await editor.getByLabel("End time").fill("20:00");
    await click(editor, "Create shift");
    await expect(editor).toBeHidden();
    await cashier.goto(await scheduleLink(credentials, employee, date));
    await cashier.getByRole("button", { name: /Request a change/ }).click();
    const form = cashier.getByRole("dialog", {name:"Request a shift change"});
    await form.getByRole("radio", {name:"Trade shifts"}).check();
    await form.getByLabel("Coworker").selectOption({label:"Alex Kim"});
    await form.getByLabel("Shift to trade for").selectOption({index:1});
    await click(form, "Send request");
    await expect(form).toBeHidden();
    await alex.goto(await scheduleLink(credentials, colleague, date));
    const inbox = alex.getByRole("dialog", {name:"Shift requests"});
    await expect(inbox).toContainText("Casey Reed takes");
    await click(inbox, "Accept");
    await expect(inbox).toBeHidden();
    await expect(alex.getByRole("button", {name:/Request a change/})).toContainText("5:00 PM");
    await cashier.goto(await scheduleLink(credentials, employee, date));
    await expect(cashier.getByRole("button", {name:/Request a change/})).toContainText("9:00 AM");
  });
});
