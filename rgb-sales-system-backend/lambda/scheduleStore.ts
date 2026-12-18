import { randomUUID } from 'node:crypto';
import { accountKey, Actor, Body, canManageStaffing, requireVersion, transact } from './auth';
import { originalPoster, scheduleNotices } from './scheduleNotices';
import { changeRequest } from './scheduleRequests';
import { checkOverlap, conflict, currentSlot, key, plannedSlots, revisionGuard, Slot } from './scheduleSlots';
import { auditWrite, HttpError, table } from './store';

export { Slot, slotsBetween } from './scheduleSlots';

async function writeSchedule(actor: Actor, action: string, guard: Awaited<ReturnType<typeof revisionGuard>>,
  updates: Slot[], previous?: Slot, notifyOpen?: boolean) {
  const email = updates[0]?.email;
  if (email) await checkOverlap(updates, previous);
  const checkAssignee = email && email !== actor.email ? [{ ConditionCheck: {
    TableName: table, Key: accountKey(email), ConditionExpression: 'attribute_exists(PK)',
  } }] : [];
  const removeOld = previous && previous.id !== updates[0]?.id
    ? [{ Delete: { TableName: table, Key: key(previous.id) } }] : [];
  const mail = await scheduleNotices(actor, action, updates, previous, notifyOpen);
  if (action === 'claim' && updates[0].start <= Date.now()) {
    throw new HttpError(409, 'This shift has already started.');
  }
  const writes = [
    requireVersion(actor), guard, ...checkAssignee, ...removeOld, ...mail,
    ...updates.map(slot => ({ Put: { TableName: table, Item: { ...key(slot.id), slot } } })),
    auditWrite(actor.email, 'schedule.' + action, email ?? previous?.email ?? 'Open shift',
      { before: previous, after: updates }),
  ];
  if (writes.length > 100) throw new HttpError(400, 'Too many notifications for one update. Choose fewer dates or disable open shift emails.');
  try {
    await transact(writes);
  } catch (error) {
    if (error instanceof HttpError && error.status === 409) throw conflict();
    throw error;
  }
  return { saved: true };
}

export async function changeSchedule(actor: Actor, body: Body) {
  const { action, notifyOpen } = body;
  if (actor.mustChangePassword) throw new HttpError(403, 'Set your password first.');
  if (action === 'request' || action === 'accept' || action === 'decline' || action === 'cancel') {
    return changeRequest(actor, action, body);
  }
  if (action !== 'claim' && !canManageStaffing(actor.role)) {
    throw new HttpError(403, 'Schedule editing requires manager or admin access.');
  }
  if (notifyOpen !== undefined && typeof notifyOpen !== 'boolean') throw new HttpError(400, 'Choose whether to email employees.');
  const guard = await revisionGuard();
  if (action !== 'create' && action !== 'claim' && action !== 'edit' && action !== 'delete') {
    throw new HttpError(400, 'Choose a schedule action.');
  }
  const previous = action === 'create' ? undefined : await currentSlot(body);
  if (action === 'delete') return writeSchedule(actor, action, guard, [], previous);
  if (action === 'claim') {
    if (previous?.email !== null) throw new HttpError(409, 'This shift has already been taken.');
    const claimed = { ...previous, email: actor.email, version: randomUUID() };
    return writeSchedule(actor, action, guard, [claimed], previous);
  }
  const slots = plannedSlots(body, previous);
  // Saving unchanged hours must not invalidate pending requests for that shift.
  if (previous && slots[0].email === previous.email && slots[0].start === previous.start && slots[0].end === previous.end) {
    return writeSchedule(actor, action, guard, [previous], previous, notifyOpen);
  }
  const postedBy = previous?.email === null && !slots[0].email ? await originalPoster(previous) : actor.email;
  const updates = slots.map(slot => slot.email ? slot : { ...slot, postedBy: postedBy ?? actor.email });
  return writeSchedule(actor, action, guard, updates, previous, notifyOpen);
}
