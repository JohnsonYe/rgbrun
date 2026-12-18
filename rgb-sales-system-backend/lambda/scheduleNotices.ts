import { Actor, digest } from './auth';
import type { ScheduleNotice } from './scheduleEmail';
import { queueNotice } from './scheduleQueue';
import type { Slot } from './scheduleSlots';
import { auditPage, HttpError, queryAll } from './store';

export type Person = Pick<Actor, 'email' | 'name' | 'role' | 'version'>;
export const displayName = (person: Pick<Person, 'name' | 'email'>) => person.name || person.email.split('@')[0];
// Use the account revision to avoid exposing coworker email addresses or reusable login identifiers.
export const coworkerId = (person: Person) => digest('schedule:' + person.version + ':' + person.email);

export async function roster(): Promise<Person[]> {
  return (await queryAll('USER')).map(({ email, name, role, version }) => ({ email, name, role, version }));
}

const hours = ({start, end}: Slot) => ({start, end});
export function notice(actor: Actor, to: Person, kind: ScheduleNotice['kind'], slots: Slot[], other?: Slot) {
  const previous = other && hours(other);
  return queueNotice(to.email, {
    kind, actor: displayName(actor), name: displayName(to), shifts: slots.map(hours),
    ...(kind === 'updated' ? {previous} : {other: previous}),
  });
}

// Slots published before notifications have no poster field. Follow their edit history
// back to the original posting or the edit that made an assigned shift open.
export async function originalPoster(slot: Slot): Promise<string | undefined> {
  if (slot.postedBy) return slot.postedBy;
  let cursor: string | undefined;
  let version = slot.version;
  do {
    const page = await auditPage(cursor);
    for (const event of page.events) {
      if (!['schedule.create', 'schedule.edit'].includes(event.action) ||
          !event.details?.after?.some((entry: Slot) => entry.version === version)) continue;
      const prior = event.details.before;
      if (!prior || prior.email) return event.actor;
      version = prior.version;
    }
    cursor = page.cursor;
  } while (cursor);
  return undefined;
}

export async function scheduleNotices(actor: Actor, action: string, updates: Slot[], previous?: Slot, notifyOpen?: boolean) {
  const staff = await roster();
  const person = (email: string) => {
    const user = staff.find(p => p.email === email);
    if (!user) throw new HttpError(409, 'The staff list changed. Refresh and try again.');
    return user;
  };
  if (action === 'claim' && previous) {
    const poster = await originalPoster(previous);
    const owner = staff.find(p => p.email === poster);
    return owner ? [notice(actor, owner, 'claimed', updates)] : [];
  }
  const slots = [...updates].sort((a,b) => a.start - b.start);
  const next = slots[0];
  const removed = previous?.email && previous.email !== next?.email
    ? [notice(actor, person(previous.email), 'removed', [previous])] : [];
  if (!next) return removed;
  if (next.email) {
    const to = person(next.email);
    if (previous?.email !== next.email) return [...removed, notice(actor, to, 'assigned', slots)];
    if (previous.start !== next.start || previous.end !== next.end) return [notice(actor, to, 'updated', slots, previous)];
    return [];
  }
  const open = slots.filter(slot => slot.start > Date.now());
  const announce = notifyOpen ?? (previous?.email !== null);
  if (!open.length || !announce) return removed;
  return [...removed, ...staff.filter(p => p.role === 'employee').map(p => notice(actor, p, 'open', open))];
}
