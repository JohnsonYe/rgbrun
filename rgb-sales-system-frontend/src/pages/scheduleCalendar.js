const timeZone = "America/Los_Angeles";
const pacific = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
const clock = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const displayClock = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" });

export const isoDay = ms => pacific.format(ms);
export const clockValue = ms => clock.format(ms);
export const formatDate = (date, options) => new Date(date).toLocaleDateString("en-US", { ...options, timeZone: "UTC" });

// ISO dates represent calendar labels. Only punches and scheduled times are instants.
export function addDays(date, count) {
  return new Date(Date.parse(date) + count * 86400000).toISOString().slice(0, 10);
}

export function weekStart(date) {
  const wednesday = 3;
  return addDays(date, -((new Date(date).getUTCDay() - wednesday + 7) % 7));
}

const punchClock = new Intl.DateTimeFormat("en-US", {
  timeZone, hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName:"short",
});

export function timeRange({ date, start, end }, exact = false, missing = false) {
  const formatter = exact ? punchClock : displayClock;
  const day = isoDay(start);
  const label = { month: "short", day: "numeric" };
  const prefix = date && date !== day ? formatDate(day, label) + " · " : "";
  if (end == null && missing) return prefix + formatter.format(start);
  const finish = end == null ? "In progress" : formatter.format(end);
  const next = end != null && isoDay(end) !== day ? " (" + formatDate(isoDay(end), label) + ")" : "";
  return prefix + formatter.format(start) + " – " + finish + next;
}
