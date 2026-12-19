import { randomUUID } from 'node:crypto';
import { GetCommand, QueryCommand, QueryCommandInput } from '@aws-sdk/lib-dynamodb';
import { Actor, Body, canManageStaffing, emailOf, getAccount, requireVersion, transact } from './auth';
import { displayName } from './scheduleNotices';
import { queueNotice, reminderWindowMs } from './scheduleQueue';
import { auditWrite, db, HttpError, table } from './store';

export type LocationFix = {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: number;
  distanceMeters: number;
};
export type Evidence = { ip: string; userAgent: string; location?: LocationFix };
export type Shift = {
  id: string;
  email: string;
  start: number;
  end: number | null;
  originalStart: number;
  originalEnd: number | null;
  version: string;
  clockIn: Evidence;
  clockOut?: Evidence;
  lastEdit?: { by: string; at: number; reason: string };
};
type Timeline = { version?: string; open: Shift | null; remindAfter?: number };

const partition = (email: string) => 'SHIFT#' + email;
const sortKey = (start: number) => String(start).padStart(16, '0');
// The version identifies the old sort key when an administrator changes a start time.
const versionFor = (start: number) => sortKey(start) + ':' + randomUUID();
const conflict = () => new HttpError(409, 'This time card changed. Refresh and try again.');

async function timeline(email: string): Promise<Timeline> {
  const { Item } = await db.send(new GetCommand({
    TableName: table, Key: { PK: partition(email), SK: 'STATE' }, ConsistentRead: true,
  }));
  return { version: Item?.version, open: Item?.open ?? null, remindAfter: Item?.remindAfter };
}

// The preceding shift is the only one that can carry over into a reporting period.
// For corrections, fetch two neighbors since one of them might be the shift being moved.
async function preceding(email: string, before: number | null, limit: number) {
  const { Items = [] } = await db.send(new QueryCommand({
    TableName: table, ConsistentRead: true, ScanIndexForward: false, Limit: limit,
    KeyConditionExpression: 'PK = :pk AND SK < :before',
    ExpressionAttributeValues: { ':pk': partition(email), ':before': before === null ? 'STATE' : sortKey(before) },
  }));
  return Items.map(row => row.shift as Shift);
}

async function within(email: string, from: number, to: number) {
  const shifts: Shift[] = [];
  let cursor: QueryCommandInput['ExclusiveStartKey'];
  do {
    const page = await db.send(new QueryCommand({
      TableName: table, ConsistentRead: true, ExclusiveStartKey: cursor,
      KeyConditionExpression: 'PK = :pk AND SK BETWEEN :from AND :last',
      ExpressionAttributeValues: { ':pk': partition(email), ':from': sortKey(from), ':last': sortKey(to - 1) },
    }));
    shifts.push(...(page.Items ?? []).map(row => row.shift as Shift));
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  return shifts;
}

export async function shiftsFor(email: string, from: number, to: number) {
  // A punch or correction can commit between queries. Retry once rather
  // than counting a moved shift twice or displaying an already closed shift.
  let state = await timeline(email);
  if (to <= 0) return { shifts: [], open: state.open };
  const first = Math.max(0, from);
  for (let attempt = 0; attempt < 2; attempt++) {
    const [[prior], current] = await Promise.all([preceding(email, first, 1), within(email, first, to)]);
    const latest = await timeline(email);
    if (latest.version === state.version) {
      const overlaps = prior && (prior.end === null || prior.end > first);
      return { shifts: overlaps ? [prior, ...current] : current, open: latest.open, remindAfter: latest.remindAfter };
    }
    state = latest;
  }
  throw conflict();
}

// Every write checks the same per-person revision. This also protects against
// concurrent edits to *different* shifts that would overlap once both committed.
async function save(actor: Actor, state: Timeline, shift: Shift, action: string, old?: Shift) {
  const { email, id, start, end, version } = shift;
  const PK = partition(email);
  const open = end === null ? shift : state.open?.id === id ? null : state.open;
  const guard = state.version ? {
    ConditionExpression: '#v = :v',
    ExpressionAttributeNames: { '#v': 'version' },
    ExpressionAttributeValues: { ':v': state.version },
  } : { ConditionExpression: 'attribute_not_exists(PK)' };
  const details = action === 'time.edit' && old
    ? { id, before: { start: old.start, end: old.end }, after: { start, end }, reason: shift.lastEdit?.reason }
    : { id, start, end };
  try {
    await transact([
      requireVersion(actor),
      // Keep the cooldown while this shift stays open. Only a correction to
      // this punch invalidates the queued email with its old clock-in time.
      state.open && open ? { Update: {
        TableName: table, Key: { PK, SK: 'STATE' }, ...guard,
        UpdateExpression: 'SET #v = :next, #open = :open' + (state.open.id === id ? ' REMOVE reminderId' : ''),
        ExpressionAttributeNames: { '#v': 'version', '#open': 'open' },
        ExpressionAttributeValues: { ':v': state.version, ':next': version, ':open': open },
      } } : { Put: { TableName: table, Item: { PK, SK: 'STATE', open, version }, ...guard } },
      { Put: { TableName: table, Item: { PK, SK: sortKey(start), shift } } },
      ...(old && start !== old.start
        ? [{ Delete: { TableName: table, Key: { PK, SK: sortKey(old.start) } } }] : []),
      auditWrite(actor.email, action, email, details),
    ]);
  } catch (error) {
    if (error instanceof HttpError && error.status === 409) throw conflict();
    throw error;
  }
  return shift;
}

async function checkOverlap(shift: Shift) {
  const previous = await preceding(shift.email, shift.end, 2);
  if (previous.some(s => s.id !== shift.id && (s.end === null || s.end > shift.start))) {
    throw new HttpError(409, 'This time overlaps another shift.');
  }
}

export async function clockIn(actor: Actor, evidence: Evidence): Promise<Shift> {
  const state = await timeline(actor.email);
  if (state.open) throw new HttpError(409, 'You are already clocked in.');
  const start = Date.now();
  const shift: Shift = {
    email: actor.email, id: randomUUID(), version: versionFor(start),
    start, end: null, originalStart: start, originalEnd: null, clockIn: evidence,
  };
  await checkOverlap(shift);
  return save(actor, state, shift, 'time.in');
}

export async function clockOut(actor: Actor, id: unknown, evidence: Evidence): Promise<Shift> {
  const state = await timeline(actor.email);
  const old = state.open;
  if (!old || old.id !== id) throw conflict();
  const end = Date.now();
  if (end <= old.start) throw new HttpError(409, 'Clock-out must be after clock-in.');
  return save(actor, state, {
    ...old, end, originalEnd: end, clockOut: evidence, version: versionFor(old.start),
  }, 'time.out');
}

export async function remindToClockOut(actor: Actor, body: Body) {
  if (!canManageStaffing(actor.role) || actor.mustChangePassword) {
    throw new HttpError(403, 'Manager or admin access required.');
  }
  const email = emailOf(body.email);
  if (email === actor.email) throw new HttpError(400, 'Select another staff member.');
  const [{ open, remindAfter }, recipient] = await Promise.all([timeline(email), getAccount(email)]);
  if (!recipient || !open || open.id !== body.id || open.end !== null) throw conflict();
  const now = Date.now();
  if (remindAfter && remindAfter > now) throw new HttpError(429, 'A reminder was queued recently. Refresh to see when you can send another.');
  const reminderId = randomUUID();
  const next = now + reminderWindowMs;
  const notice = queueNotice(email, {
    kind: 'clockOut', name: displayName(recipient), actor: displayName(actor), start: open.start, reminderId,
  });
  try {
    await transact([
      requireVersion(actor), requireVersion(recipient),
      { Update: {
        TableName: table, Key: { PK: partition(email), SK: 'STATE' },
        UpdateExpression: 'SET reminderId = :id, remindAfter = :next',
        ConditionExpression: '#open.#version = :version AND (attribute_not_exists(remindAfter) OR remindAfter <= :now)',
        ExpressionAttributeNames: { '#open': 'open', '#version': 'version' },
        ExpressionAttributeValues: { ':version': open.version, ':now': now, ':id': reminderId, ':next': next },
      } },
      notice, auditWrite(actor.email, 'time.remind', email, { id: open.id, start: open.start }),
    ]);
  } catch (error) {
    if (error instanceof HttpError && error.status === 409) {
      throw new HttpError(409, 'The shift changed or another reminder was queued. Refresh and try again.');
    }
    throw error;
  }
  return { remindAfter: next };
}

function time(input: unknown, now: number): number {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 0 || input > now) {
    throw new HttpError(400, 'Enter a valid time that is not in the future.');
  }
  return input;
}

async function shiftToEdit(email: string, id: unknown, version: unknown): Promise<Shift> {
  if (typeof version !== 'string' || !/^\d{16}:[a-f0-9-]{36}$/.test(version)) throw conflict();
  const { Item } = await db.send(new GetCommand({
    TableName: table, Key: { PK: partition(email), SK: version.slice(0, 16) }, ConsistentRead: true,
  }));
  if (!Item || Item.shift.id !== id || Item.shift.version !== version) throw conflict();
  return Item.shift;
}

export async function editShift(actor: Actor, body: Body): Promise<Shift> {
  if (actor.role !== 'admin' || actor.mustChangePassword) throw new HttpError(403, 'Admin access required.');
  const email = emailOf(body.email);
  const at = Date.now();
  const start = time(body.start, at);
  const end = body.end === null ? null : time(body.end, at);
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason || reason.length > 500) throw new HttpError(400, 'Enter a reason of up to 500 characters.');
  if (end !== null && end <= start) throw new HttpError(400, 'Clock-out must be after clock-in.');
  const state = await timeline(email);
  const old = await shiftToEdit(email, body.id, body.version);
  if (old.end !== null && end === null) throw new HttpError(400, 'A completed shift needs a clock-out time.');
  if (start === old.start && end === old.end) throw new HttpError(400, 'Change a time before saving.');
  const shift = { ...old, start, end, version: versionFor(start), lastEdit: { by: actor.email, at, reason } };
  await checkOverlap(shift);
  return save(actor, state, shift, 'time.edit', old);
}
