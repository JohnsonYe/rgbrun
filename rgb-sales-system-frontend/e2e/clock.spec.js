const { expect } = require("@playwright/test");
const { randomUUID } = require("node:crypto");
const { test } = require("./localApi");

const employee = "clock@example.org";
const worksite = { latitude: 33.699633, longitude: -117.828669, accuracy: 8 };
const away = { ...worksite, latitude: worksite.latitude + 0.1 };
const button = (page, name) => page.getByRole("button", { name, exact: true });

async function firstSignIn(page, email, initial) {
  await page.goto("/");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(initial);
  await button(page, "Sign in").click();
  await page.getByLabel("New password", { exact: true }).fill(randomUUID());
  await button(page, "Save password").click();
  await expect(page.getByRole("link", { name: "Today" })).toBeVisible();
}

test("mobile clock-in checks location, clock-out works away, and an admin can correct hours", async ({
  page: admin, context, credentials,
}) => {
  await firstSignIn(admin, "root@example.org", credentials.rootInitial);
  await admin.getByRole("link", { name: "Team", exact: true }).click();
  await button(admin, "Add employee").click();
  await admin.getByLabel("Full name").fill("Casey Reed");
  await admin.getByLabel("Email", { exact: true }).fill(employee);
  await button(admin, "Create employee").click();
  await expect(admin.getByRole("dialog")).toBeHidden();

  const staff = await context.newPage();
  await staff.setViewportSize({ width: 390, height: 844 });
  await firstSignIn(staff, employee, credentials.employeeInitial);
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation(away);

  await test.step("Require a nearby location only for clock-in", async () => {
    await staff.getByRole("link", { name: "Time clock" }).click();
    await expect(button(staff, "Team hours")).toHaveCount(0);
    const clockIn = button(staff, "Clock in");
    await expect(clockIn).toBeDisabled();
    await button(staff, "Check location").click();
    await expect(staff.getByText(/outside the 1-mile radius/i)).toBeVisible();
    await expect(clockIn).toBeDisabled();
    await context.setGeolocation(worksite);
    await button(staff, "Check again").click();
    await expect(clockIn).toBeEnabled();
    await clockIn.click();
    await expect(button(staff, "Clock out")).toBeVisible();
    await context.setGeolocation(away);
    await staff.reload();
    await button(staff, "Clock out").click();
    await expect(clockIn).toBeDisabled();
    await expect(button(staff, "View details")).toHaveCount(0);
  });

  const correctedDay = await test.step("Review the saved network and device evidence, then correct both times", async () => {
    await admin.getByRole("link", { name: "Time clock" }).click();
    await button(admin, "Team hours").click();
    await admin.getByRole("button", { name: /Casey Reed/ }).click();
    await button(admin, "View details").click();
    const dialog = admin.getByRole("dialog");
    await dialog.getByText("Device and location", { exact: true }).click();
    await expect(dialog).toContainText("127.0.0.1");
    await expect(dialog).toContainText("Accuracy");
    await expect(dialog).toContainText("Distance");

    // Use the previous Pacific date so both corrected times are always in the past.
    const start = dialog.getByLabel("Clock in", { exact: true });
    const originalDate = (await start.inputValue()).split("T")[0];
    const day = new Date(Date.parse(originalDate) - 86_400_000).toISOString().slice(0, 10);
    await start.fill(day + "T08:00");
    await dialog.getByLabel("Clock out", { exact: true }).fill(day + "T10:30");
    await dialog.getByLabel("Reason for change").fill("Corrected from the signed timecard");
    await button(dialog, "Save changes").click();
    await expect(dialog).toBeHidden();

    const report = staff.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === "/api/time" && url.searchParams.get("date") === day;
    });
    await staff.getByLabel("Work date").fill(day);
    const { people } = await (await report).json();
    const total = 150 * 60_000;
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({ email: employee, dayMs: total, weekMs: total, periodMs: total });
    await expect(staff.getByRole("main")).toContainText("2h 30m");
    return day;
  });

  await test.step("Compare the corrected punches with Casey’s scheduled shift", async () => {
    await admin.getByRole("link", { name: "Schedule" }).click();
    await button(admin, "New shift").click();
    const editor = admin.getByRole("dialog", { name: "New shift" });
    await editor.getByLabel("Date", { exact: true }).fill(correctedDay);
    await editor.getByLabel("Start time").fill("07:30");
    await editor.getByLabel("End time").fill("11:00");
    await editor.getByLabel("Assign to").selectOption(employee);
    await button(editor, "Create shift").click();
    await expect(editor).toBeHidden();

    await staff.getByRole("link", { name: "Schedule" }).click();
    await staff.getByLabel("Go to date").fill(correctedDay);
    for (const viewer of [admin, staff]) {
      const card = viewer.locator(".shift-card").filter({ hasText: "Casey Reed" });
      await expect(card).toContainText(/7:30\s*AM.*11:00\s*AM/);
      await expect(card).toContainText("Late");
      await expect(card).toContainText("Actual");
      await expect(card).toContainText(/8:00:00\s*AM.*10:30:00\s*AM/);
    }
    await expect(admin.getByRole("button", { name: /Casey Reed/ })).toBeVisible();
    await expect(staff.getByRole("button", { name: /Casey Reed|New shift/ })).toHaveCount(0);
  });
});

test("a manager emails a clock-out reminder and the employee reviews the open punch", async ({
  page: admin, context, credentials,
}) => {
  await firstSignIn(admin, "root@example.org", credentials.rootInitial);
  await admin.getByRole("link", { name: "Team", exact: true }).click();
  await button(admin, "Add employee").click();
  await admin.getByLabel("Full name").fill("Casey Reed");
  await admin.getByLabel("Email", { exact: true }).fill(employee);
  await button(admin, "Create employee").click();
  await expect(admin.getByRole("dialog")).toBeHidden();

  await button(admin, "Invite by email").click();
  await admin.getByLabel("Full name").fill("Morgan Lee");
  await admin.getByLabel("Email", { exact: true }).fill("manager@example.org");
  await admin.getByLabel("Role", { exact: true }).selectOption("manager");
  await button(admin, "Send invitation").click();
  await expect(admin.getByRole("dialog")).toBeHidden();
  const manager = await context.newPage();
  await manager.setViewportSize({ width: 390, height: 844 });
  const invite = credentials.messages[0].Content.Simple.Body.Text.Data.match(/#invite=[a-zA-Z0-9_-]+/);
  await manager.goto("/" + invite[0]);
  await manager.getByLabel("New password", { exact: true }).fill(randomUUID());
  await button(manager, "Accept invitation").click();

  const staff = await context.newPage();
  await firstSignIn(staff, employee, credentials.employeeInitial);
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation(worksite);
  await staff.getByRole("link", { name: "Time clock" }).click();
  await button(staff, "Check location").click();
  await button(staff, "Clock in").click();
  await expect(button(staff, "Clock out")).toBeVisible();

  await manager.getByRole("link", { name: "Schedule" }).click();
  const remind = button(manager, "Remind to clock out");
  await remind.click();
  const dialog = manager.getByRole("dialog", { name: "Send clock-out reminder?" });
  await expect(dialog).toContainText("Casey Reed");
  await expect(dialog).toContainText(employee);
  await button(manager, "Send reminder").click();
  await expect(manager.getByText(/Reminder queued for Casey Reed/)).toBeVisible();
  await admin.getByRole("link", { name: "Time clock" }).click();
  await button(admin, "Team hours").click();
  await expect(admin.getByRole("button", { name: /Remind again at/ })).toBeDisabled();

  await credentials.deliverScheduleMail();
  expect(credentials.messages).toHaveLength(2);
  const reminder = credentials.messages[1];
  expect(reminder.Destination.ToAddresses).toEqual([employee]);
  const { Text, Html } = reminder.Content.Simple.Body;
  for (const body of [Text.Data, Html.Data]) {
    expect(body).toContain("Morgan Lee");
    expect(body).toContain("Casey Reed");
    expect(body).toContain("https://sales.example.com/time");
    expect(body).not.toContain("127.0.0.1");
  }
  await staff.goto(new URL(Text.Data.match(/https:\/\/sales\.example\.com\/time/)[0]).pathname);
  await expect(button(staff, "Clock out")).toBeVisible();
  await button(staff, "Clock out").click();
  await expect(button(staff, "Check location")).toBeVisible();
  await button(manager, "Refresh schedule").click();
  await expect(manager.getByText("Unscheduled")).toBeVisible();
  await expect(manager.getByRole("button", { name: /Remind/ })).toHaveCount(0);
});
