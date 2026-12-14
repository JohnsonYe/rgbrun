import { Actor, canManageStaffing } from './auth';
import { addDays } from './scheduleDates';
import { Slot, slotsBetween } from './scheduleStore';
import { shiftsFor } from './shifts';
import { HttpError, queryAll } from './store';
import { calendarDate, midnight, pacificDate } from './timeReport';

type Person = Pick<Actor, 'name' | 'email' | 'role'>;

function displayName(person: Person) {
  return person.name || person.email.split('@')[0];
}

async function attendance(person: Person, actor: Actor, slots: Slot[], first: string, last: string) {
  const { email } = person;
  const mine = email === actor.email;
  const from = midnight(calendarDate(first));
  const until = midnight(calendarDate(addDays(last, 2)));
  if (from > Date.now()) return [];
  const { shifts } = await shiftsFor(email, from, until);
  const assigned = slots.filter(slot => slot.email === email);
  return shifts.flatMap(({ start, end }) => {
    // Use the first overlapping shift near clock-in, including early starts across midnight.
    // A forgotten clock-out must not keep moving an old punch onto later schedules.
    const punched = pacificDate.format(start);
    const active = assigned.find(slot => slot.end > start && slot.start < (end ?? Date.now()) &&
      slot.date <= addDays(punched, 1));
    const date = active?.date ?? punched;
    if (date < first || date > last) return [];
    // Wait for both the Pacific workday and any scheduled overnight hours to finish.
    const missingAt = end === null
      ? Math.max(midnight(calendarDate(addDays(date, 1))), active?.end ?? 0)
      : undefined;
    return [{ slotId: active?.id, date, start, end, missingAt, mine, name: displayName(person),
      email: canManageStaffing(actor.role) ? email : undefined }];
  });
}

export async function scheduleReport(actor: Actor, first: string | undefined) {
  if (!first || first < '1970-01-01' || first > '9999-12-22') {
    throw new HttpError(400, 'Select a valid week.');
  }
  const last = addDays(first, 6);
  const previous = first === '1970-01-01' ? first : addDays(first, -1);
  const [slots, users] = await Promise.all([slotsBetween(previous, addDays(last, 1)), queryAll('USER')]);
  const manage = canManageStaffing(actor.role);
  const staff: Person[] = users.map(({ email, name, role }) => ({ email, name, role }));
  const names = new Map(staff.map(person => [person.email, displayName(person)]));
  const people = manage ? staff : [actor];
  const periods = await Promise.all(people.map(person => attendance(person, actor, slots, first, last)));
  return {
    first, now: Date.now(), staff: manage ? staff : undefined, actual: periods.flat(),
    slots: slots.filter(slot => slot.date >= first && slot.date <= last).map(({ email, ...slot }) => ({
      ...slot, name: email ? names.get(email) || 'Staff member' : 'Open shift',
      mine: email === actor.email, open: email === null, email: manage ? email : undefined,
    })),
  };
}
