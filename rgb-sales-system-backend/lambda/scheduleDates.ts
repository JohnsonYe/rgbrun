import { HttpError } from './store';
import { calendarDate, pacificDate } from './timeReport';

export function addDays(date: string, days: number) {
  return new Date(calendarDate(date) + days * 86400000).toISOString().slice(0, 10);
}

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

// Round-trip both Pacific offsets so we never silently shift a missing or repeated hour.
function instant(date: string, value: string) {
  const candidates = [7, 8].map(offset => Date.parse(date + 'T' + value + ':00-0' + offset + ':00'))
    .filter(ms => pacificDate.format(ms) === date && clock.format(ms) === value);
  if (candidates.length !== 1) {
    throw new HttpError(400, 'Choose a time outside the daylight saving change on ' + date + '.');
  }
  return candidates[0];
}

function validClock(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function slotTimes(date: unknown, start: unknown, end: unknown) {
  if (typeof date !== 'string' || date < '1970-01-01' || date > '9999-12-30') {
    throw new HttpError(400, 'Choose a valid shift date.');
  }
  calendarDate(date);
  if (!validClock(start) || !validClock(end) || start === end) {
    throw new HttpError(400, 'Choose different start and end times in HH:mm format.');
  }
  return { date, start: instant(date, start), end: instant(end < start ? addDays(date, 1) : date, end) };
}
