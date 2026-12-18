import { randomUUID } from 'node:crypto';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { Actor, Body, requireVersion, transact } from './auth';
import { coworkerId, displayName, notice, Person, roster } from './scheduleNotices';
import { checkOverlap, conflict, currentSlot, key, revisionGuard, Slot } from './scheduleSlots';
import { auditWrite, db, HttpError, queryAll, table } from './store';

type Change = { id: string; from: string; to: string; shift: Slot; other?: Slot };
type Action = 'request' | 'accept' | 'decline' | 'cancel';
const partition = 'SHIFT_REQUEST';
const summary = ({id, date, start, end}: Slot) => ({id, date, start, end});
const deadline = ({shift, other}: Change) => Math.min(shift.start, other?.start ?? Infinity);
const denied = () => new HttpError(403, 'This shift request is not yours to change.');

async function active(change: Change) {
  if (deadline(change) <= Date.now()) return false;
  try {
    await currentSlot(change.shift);
    if (change.other) await currentSlot(change.other);
    return true;
  } catch (error) {
    if (error instanceof HttpError && error.status === 409) return false;
    throw error;
  }
}

// An edit or another successful trade invalidates the original slot versions.
// Expired rows may remain in DynamoDB until its TTL cleanup runs.
async function pending(actor: Actor, staff: Person[]) {
  const employees = new Set(staff.filter(p => p.role === 'employee').map(p => p.email));
  const relevant: Change[] = (await queryAll(partition)).map(item => item.change).filter(
    r => (actor.email === r.from || actor.email === r.to) && employees.has(r.from) && employees.has(r.to));
  const valid = await Promise.all(relevant.map(active));
  return relevant.filter((_, i) => valid[i]).sort((a, b) => deadline(a) - deadline(b));
}

export async function requestList(actor: Actor, staff: Person[]) {
  if (actor.role !== 'employee') return [];
  return (await pending(actor, staff)).map(({id, from, to, shift, other}) => {
    const incoming = actor.email === to;
    const peer = staff.find(p => p.email === (incoming ? from : to))!;
    return {id, incoming, name:displayName(peer), shift:summary(shift), other:other && summary(other)};
  });
}

async function propose(actor: Actor, body: Body, staff: Person[]): Promise<Change> {
  const shift = await currentSlot(body);
  if (shift.email !== actor.email) throw denied();
  const to = staff.find(p => p.role === 'employee' && p.email !== actor.email && coworkerId(p) === body.coworkerId);
  if (!to) throw new HttpError(400, 'Choose another employee.');
  const requests = await pending(actor, staff);
  if (requests.some(r => r.shift.id === shift.id)) throw new HttpError(409, 'You already requested a change for this shift.');
  if (body.other !== undefined && (!body.other || typeof body.other !== 'object' || Array.isArray(body.other))) {
    throw new HttpError(400, 'Choose a shift to trade.');
  }
  const other = body.other === undefined ? undefined : await currentSlot(body.other as Body);
  if (other && other.email !== to.email) throw denied();
  return { id:randomUUID(), from:actor.email, to:to.email, shift, other };
}

async function replacements({ shift, other, from, to }: Change) {
  const offered = { ...shift, email:to, version:randomUUID() };
  await checkOverlap([offered], other);
  if (!other) return [offered];
  const returned = { ...other, email:from, version:randomUUID() };
  await checkOverlap([returned], shift);
  return [offered, returned];
}

async function findRequest(requestId: unknown, actor: Actor, action: Action) {
  if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) {
    throw new HttpError(400, 'Choose a shift request.');
  }
  const { Item } = await db.send(new GetCommand({
    TableName: table, Key: { PK: partition, SK: requestId }, ConsistentRead: true,
  }));
  const change: Change | undefined = Item?.change;
  if (!change) throw conflict();
  if (actor.email !== (action === 'cancel' ? change.from : change.to)) throw denied();
  if (!await active(change)) throw conflict();
  return change;
}

export async function changeRequest(actor: Actor, action: Action, body: Body) {
  if (actor.role !== 'employee') throw denied();
  const guard = await revisionGuard();
  const staff = await roster();
  const change = action === 'request' ? await propose(actor, body, staff)
    : await findRequest(body.requestId, actor, action);
  const recipient = action === 'request' || action === 'cancel' ? change.to : change.from;
  const peer = staff.find(p => p.email === recipient && p.role === 'employee');
  if (!peer) throw conflict();
  const updates = action === 'accept' || action === 'request' ? await replacements(change) : [];
  const Key = {PK:partition, SK:change.id};
  const expiresAt = Math.floor(deadline(change) / 1000);
  const requestWrite = action === 'request'
    ? {Put:{TableName:table, Item:{...Key, change, expiresAt}, ConditionExpression:'attribute_not_exists(PK)'}}
    : {Delete:{TableName:table, Key, ConditionExpression:'attribute_exists(PK)'}};
  const kind = {request:'requested', accept:'accepted', decline:'declined', cancel:'cancelled'} as const;
  const after = action === 'accept' ? updates : [];
  if (deadline(change) <= Date.now()) throw new HttpError(409, 'This shift has already started.');
  await transact([
    guard, requireVersion(actor), requireVersion(peer), requestWrite,
    ...after.map(slot => ({Put:{TableName:table, Item:{...key(slot.id), slot}}})),
    notice(actor, peer, kind[action], [change.shift], change.other),
    auditWrite(actor.email, 'schedule.' + action, peer.email, {
      requestId:change.id, offered:change.shift, other:change.other, after:after.length ? after : undefined,
    }),
  ]);
  return {saved:true};
}
