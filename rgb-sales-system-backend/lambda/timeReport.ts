import type { Actor } from './auth';
import { Shift, shiftsFor } from './shifts';
import { HttpError, queryAll } from './store';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const timeZone = 'America/Los_Angeles';
export const pacificDate = new Intl.DateTimeFormat('en-CA', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
});
const pacificHour = new Intl.DateTimeFormat('en-US', {
  timeZone, hour: '2-digit', hourCycle: 'h23',
});

// Use UTC dates only as calendar labels. Elapsed time uses the actual Pacific boundaries below.
export function calendarDate(date: string) {
  const value = Date.parse(date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(value) || value < 0 ||
      !new Date(value).toISOString().startsWith(date)) {
    throw new HttpError(400, 'Choose a valid date from 1970 onward in YYYY-MM-DD format.');
  }
  return value;
}

export function midnight(day: number) {
  // At 08:00 UTC it is 00:00 PST or 01:00 PDT, including on clock-change days.
  const reference = day + 8 * HOUR;
  return reference - Number(pacificHour.format(reference)) * HOUR;
}

function boundaries(date: string) {
  const day = calendarDate(date);
  const anchor = calendarDate(process.env.PAY_PERIOD_ANCHOR || '2026-12-09');
  const week = anchor + Math.floor((day - anchor) / (7 * DAY)) * 7 * DAY;
  const period = anchor + Math.floor((day - anchor) / (14 * DAY)) * 14 * DAY;
  return {
    dayStart: midnight(day), dayEnd: midnight(day + DAY),
    weekStart: midnight(week), weekEnd: midnight(week + 7 * DAY),
    periodStart: midnight(period), periodEnd: midnight(period + 14 * DAY),
  };
}

function personalShift({ id, email, start, end, version }: Shift) {
  return { id, email, start, end, version };
}

type Staff = Pick<Actor, 'name' | 'email' | 'role'>;

async function timecard({ name, email, role }: Staff, range: ReturnType<typeof boundaries>, now: number, team: boolean) {
  const { shifts: records, open, remindAfter } = await shiftsFor(email, Math.max(0, range.periodStart), range.periodEnd);
  // A current open shift has no known end, but that does not put it on a future timecard.
  const shifts = range.periodStart > now ? [] : records;
  const total = (from: number, to: number) => shifts.reduce((sum, { start, end }) => {
    const elapsed = Math.min(end ?? now, now, to) - Math.max(start, from);
    return sum + Math.max(0, elapsed);
  }, 0);
  return {
    name, email, role,
    open: !open ? null : team ? { ...open, remindAfter } : personalShift(open),
    shifts: team ? shifts : shifts.map(personalShift),
    dayMs: total(range.dayStart, range.dayEnd),
    weekMs: total(range.weekStart, range.weekEnd),
    periodMs: total(range.periodStart, range.periodEnd),
  };
}

export async function timeReport(actor: Actor, query?: Record<string, string | undefined> | null) {
  const scope = query?.scope ?? 'self';
  if (scope !== 'self' && scope !== 'team') throw new HttpError(400, 'Choose self or team.');
  const team = scope === 'team';
  if (team && actor.role !== 'admin') throw new HttpError(403, 'Admin access required.');

  const now = Date.now();
  const date = query?.date ?? pacificDate.format(now);
  const range = boundaries(date);
  const staff = team ? await queryAll('USER') as Staff[] : [actor];
  const people = await Promise.all(staff.map(person => timecard(person, range, now, team)));
  return { now, date, ...range, people };
}
