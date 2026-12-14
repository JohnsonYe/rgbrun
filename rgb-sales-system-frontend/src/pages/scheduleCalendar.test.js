import { timeRange, isoDay, addDays, clockValue, weekStart, formatDate } from "./scheduleCalendar";

test("Pacific dates, Wednesday weeks and leap days are independent of the browser zone", () => {
  const instant = Date.parse("2027-01-01T06:05Z");
  expect(isoDay(instant)).toBe("2026-12-31");
  expect(clockValue(instant)).toBe("22:05");
  expect(weekStart("2027-01-05")).toBe("2026-12-30");
  expect(weekStart("2027-01-06")).toBe("2027-01-06");
  expect(addDays("2028-02-28",1)).toBe("2028-02-29");
  expect(formatDate("2028-02-29", {weekday:"long"})).toBe("Tuesday");
});

test("shows the clock-in date when an early punch belongs to the next day", () => {
  const entry = {date:"2026-12-16", start:Date.parse("2026-12-16T07:55:00Z"), end:Date.parse("2026-12-16T12:00:00Z")};
  expect(timeRange(entry, true)).toMatch(/Dec 15.*11:55:00 PM PST.*4:00:00 AM PST.*Dec 16/);
});
