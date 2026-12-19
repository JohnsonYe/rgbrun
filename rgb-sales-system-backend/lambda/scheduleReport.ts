import { Actor, canManageStaffing } from './auth';
import { addDays } from './scheduleDates';
import { Slot, slotsBetween } from './scheduleSlots';
import { coworkerId, displayName, Person, roster } from './scheduleNotices';
import { requestList } from './scheduleRequests';
import { shiftsFor } from './shifts';
import { HttpError } from './store';
import { calendarDate, midnight, pacificDate } from './timeReport';

async function attendance(person: Person, actor: Actor, slots: Slot[], first: string, last: string) {
  const { email } = person;
  const mine = email === actor.email;
  const manage = canManageStaffing(actor.role);
  const from = midnight(calendarDate(first));
  const until = midnight(calendarDate(addDays(last, 2)));
  if (from > Date.now()) return [];
  const { shifts, remindAfter } = await shiftsFor(email, from, until);
  const assigned = slots.filter(slot => slot.email === email);
  return shifts.flatMap(({ id, start, end }) => {
    // Use the first overlapping shift near clock-in, including early starts across midnight.
    // A forgotten clock-out must not keep moving an old punch onto later schedules.
    const punched = pacificDate.format(start);
    const active = assigned.find(slot => slot.end > start && slot.start < (end ?? Date.now()) &&
      slot.date <= addDays(punched, 1));
    const date = active?.date ?? punched;
    const canRemind = manage && !mine && end === null;
    // Keep older open punches on their original date, visible above the current calendar.
    const carriedOver = date < first && canRemind && pacificDate.format(Date.now()) <= last;
    if (date > last || (date < first && !carriedOver)) return [];
    // Wait for both the Pacific workday and any scheduled overnight hours to finish.
    const missingAt = end === null
      ? Math.max(midnight(calendarDate(addDays(date, 1))), active?.end ?? 0)
      : undefined;
    return [{ slotId: active?.id, date, start, end, missingAt, mine, name: displayName(person),
      email: manage ? email : undefined,
      ...(canRemind && { id, remindAfter }) }];
  });
}

export async function scheduleReport(actor: Actor, first: string | undefined) {
  if (!first || first < '1970-01-01' || first > '9999-12-22') {
    throw new HttpError(400, 'Select a valid week.');
  }
  const last = addDays(first, 6);
  const previous = first === '1970-01-01' ? first : addDays(first, -1);
  const [slots, staff] = await Promise.all([slotsBetween(previous, addDays(last, 1)), roster()]);
  const manage = canManageStaffing(actor.role);
  const peers = manage ? [] : staff.filter(p => p.role === 'employee' && p.email !== actor.email);
  const peerIds = new Map(peers.map(person => [person.email, coworkerId(person)]));
  const names = new Map(staff.map(person => [person.email, displayName(person)]));
  const people = manage ? staff : [actor];
  const periods = await Promise.all(people.map(person => attendance(person, actor, slots, first, last)));
  return {
    first, now: Date.now(), actual: periods.flat(),
    staff: manage ? staff.map(({email, name, role}) => ({email, name, role})) : undefined,
    coworkers: peers.map(p => ({id:peerIds.get(p.email), name:displayName(p)})),
    requests: await requestList(actor, staff),
    slots: slots.filter(slot => slot.date >= first && slot.date <= last).map(({ email, postedBy, ...slot }) => ({
      coworkerId: email ? peerIds.get(email) : undefined,
      ...slot, name: email ? names.get(email) || 'Staff member' : 'Open shift',
      mine: email === actor.email, open: email === null, email: manage ? email : undefined,
    })),
  };
}
