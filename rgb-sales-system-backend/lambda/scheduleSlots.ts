import { randomUUID } from 'node:crypto';
import { GetCommand, QueryCommand, QueryCommandInput } from '@aws-sdk/lib-dynamodb';
import { Body, emailOf } from './auth';
import { addDays, slotTimes } from './scheduleDates';
import { db, HttpError, table } from './store';

export type Slot = {
  id: string;
  version: string;
  date: string;
  start: number;
  end: number;
  email: string | null;
  postedBy?: string;
};

export const key = (id: string) => ({ PK: 'SCHEDULE', SK: id });
export const conflict = () => new HttpError(409, 'The schedule or staff list changed. Refresh and try again.');

export async function slotsBetween(first: string, last: string): Promise<Slot[]> {
  const slots: Slot[] = [];
  let cursor: QueryCommandInput['ExclusiveStartKey'];
  do {
    const page = await db.send(new QueryCommand({
      TableName: table, ConsistentRead: true, ExclusiveStartKey: cursor,
      KeyConditionExpression: 'PK = :pk AND SK BETWEEN :first AND :last',
      ExpressionAttributeValues: { ':pk': 'SCHEDULE', ':first': first + '#', ':last': last + '#~' },
    }));
    slots.push(...(page.Items ?? []).map(item => item.slot as Slot));
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  return slots.sort((a, b) => a.start - b.start);
}

export async function currentSlot({ id, version }: Body): Promise<Slot> {
  if (typeof id !== 'string' || !/^\d{4}-\d{2}-\d{2}#[\da-f-]{36}$/.test(id) || typeof version !== 'string') {
    throw new HttpError(400, 'Choose a shift to update.');
  }
  const { Item } = await db.send(new GetCommand({ TableName: table, Key: key(id), ConsistentRead: true }));
  if (!Item || Item.slot.version !== version) throw conflict();
  return Item.slot;
}

export function plannedSlots(body: Body, previous?: Slot): Slot[] {
  const { dates, start, end } = body;
  if (!Array.isArray(dates) || !dates.length || dates.length > 31 || new Set(dates).size !== dates.length) {
    throw new HttpError(400, 'Choose between 1 and 31 distinct dates.');
  }
  if (previous && dates.length !== 1) throw new HttpError(400, 'Edit one shift at a time.');
  const email = body.email === null ? null : emailOf(body.email);
  return dates.map(date => {
    const times = slotTimes(date, start, end);
    const id = previous?.date === times.date ? previous.id : times.date + '#' + randomUUID();
    return { ...times, id, email, version: randomUUID() };
  });
}

export async function checkOverlap(updates: Slot[], previous?: Slot) {
  // An overnight slot can intersect one that starts on either adjacent date.
  const ranges: { first: string; last: string }[] = [];
  for (const date of updates.map(slot => slot.date).sort()) {
    const first = addDays(date, -1);
    const last = addDays(date, 1);
    const previousRange = ranges[ranges.length - 1];
    if (previousRange && first <= previousRange.last) {
      ranges[ranges.length - 1] = { first: previousRange.first, last };
    } else {
      ranges.push({ first, last });
    }
  }
  const existing = (await Promise.all(ranges.map(range => slotsBetween(range.first, range.last)))).flat();
  for (const slot of updates) {
    if (existing.some(other => other.id !== previous?.id && other.email === slot.email &&
        other.start < slot.end && slot.start < other.end)) {
      throw new HttpError(409, 'This person already has a shift during those hours.');
    }
  }
}

export async function revisionGuard() {
  // Check one revision for the entire transaction, including writes to different
  // slots which could otherwise double-book a person after the overlap check.
  const Key = key('STATE');
  const { Item } = await db.send(new GetCommand({ TableName: table, Key, ConsistentRead: true }));
  const guard = Item ? {
    ConditionExpression: '#version = :version',
    ExpressionAttributeNames: { '#version': 'version' },
    ExpressionAttributeValues: { ':version': Item.version },
  } : { ConditionExpression: 'attribute_not_exists(PK)' };
  return { Put: { TableName: table, Item: { ...Key, version: randomUUID() }, ...guard } };
}
