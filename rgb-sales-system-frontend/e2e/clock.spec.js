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

  await test.step("Review the saved network and device evidence, then correct both times", async () => {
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
  });
});
