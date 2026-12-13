import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { auditWrite, db, HttpError, queryAll, saleKey, table } from './store';

type Kind = 'sales' | 'party';
type Body = Record<string, unknown>;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new HttpError(400, message);
}

function text(value: unknown, max = 2000) {
  check(typeof value === 'string' && value.length <= max, 'Invalid text field.');
  return value;
}

function date(value: unknown) {
  check(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value), 'Invalid date.');
  return value;
}

export async function readRecords(kind: Kind, from?: string, to?: string) {
  const start = Date.parse(date(from));
  const end = Date.parse(date(to || from));
  const days = (end - start) / 86400000 + 1;
  check(days >= 1 && days <= 366, 'Choose a date range of up to one year.');
  const dates = Array.from({ length: days }, (_, i) => new Date(start + i * 86400000).toISOString().slice(0, 10));
  const data = [];
  for (let i = 0; i < dates.length; i += 16) {
    const batch = dates.slice(i, i + 16).map(d => queryAll(kind.toUpperCase() + '#' + d));
    data.push(...(await Promise.all(batch)).flat());
  }
  return { data };
}

function money(input: unknown) {
  const value = typeof input === 'string' && /^\d+(\.\d{1,2})?$/.test(input) ? Number(input) : input;
  check(typeof value === 'number' && value >= 0 && value <= 1_000_000 &&
    Math.abs(Math.round(value * 100) - value * 100) < 1e-6, 'Invalid amount.');
  return value;
}

function saleFields(body: Body) {
  const { quantity, paymentType, discount = 0, salesType, gameType } = body;
  check(salesType === 'GAME' || salesType === 'DRINK', 'Invalid sale type.');
  check(paymentType === 'CARD' || paymentType === 'CASH', 'Invalid payment type.');
  check(typeof quantity === 'number' && Number.isSafeInteger(quantity) && quantity > 0, 'Invalid quantity.');
  check(typeof discount === 'number' && discount >= 0 && discount <= 100, 'Invalid discount.');
  check(salesType === 'DRINK' || gameType === 'NORMAL' || gameType === 'CHALLENGE', 'Invalid game.');
  return { type: salesType, quantity, totalAmount: money(body.totalAmount), paymentType,
    discount, gameType: salesType === 'GAME' ? gameType : '' };
}

function partyFields(body: Body) {
  const pkg = body.packageOption as Body | null;
  const { addOn30Minutes = 0, eventTime, endTime } = body;
  check(pkg && typeof pkg === 'object' && typeof pkg.name === 'string', 'Select a package.');
  check(typeof addOn30Minutes === 'number' && Number.isSafeInteger(addOn30Minutes) && addOn30Minutes >= 0,
    'Invalid extra time.');
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  check(time.test(text(eventTime)) && time.test(text(endTime)), 'Invalid time.');
  return {
    eventDate: date(body.eventDate), eventTime, endTime, addOn30Minutes, amount: money(body.amount),
    customerName: text(body.customerName, 150), phoneNumber: text(body.phoneNumber, 50),
    emailAddress: text(body.emailAddress, 254), packageOption: pkg,
  };
}

export async function createRecord(kind: Kind, email: string, body: Body) {
  const key = saleKey();
  const fields = kind === 'party' ? partyFields(body) : saleFields(body);
  const PK = kind === 'party' ? 'PARTY#' + body.eventDate : key.PK;
  const Item = { PK, SK: key.SK, ...fields, comment: text(body.comment ?? ''), createdBy: email };
  await db.send(new TransactWriteCommand({ TransactItems: [
    { Put: { TableName: table, Item, ConditionExpression: 'attribute_not_exists(PK)' } },
    auditWrite(email, kind + '.create', PK + '/' + key.SK),
  ] }));
  return { salesData: Item };
}

function editFields(kind: Kind, body: Body) {
  const comment = text(body.comment ?? '');
  if (kind === 'party') {
    const { paidDeposit, paidCompleted } = body;
    check(typeof paidDeposit === 'boolean' && typeof paidCompleted === 'boolean', 'Invalid payment status.');
    return { comment, paidDeposit, paidCompleted };
  }
  return { comment, score: text(body.score ?? '', 100) };
}

export async function updateRecord(kind: Kind, email: string, body: Body) {
  // Only allow edits to existing records of this kind. Inventory and account keys share this table.
  const { PK, SK } = body;
  check(typeof PK === 'string' && PK.startsWith(kind.toUpperCase() + '#') &&
    typeof SK === 'string' && /^(\d{10}|\d{13})$/.test(SK), 'Invalid record.');
  date(PK.split('#').slice(1).join('#'));
  const Key = { PK, SK };
  const updates = { ...editFields(kind, body), updatedBy: email };
  const fields = Object.keys(updates);
  await db.send(new TransactWriteCommand({ TransactItems: [
    { Update: {
      TableName: table, Key, ConditionExpression: 'attribute_exists(PK)',
      UpdateExpression: 'SET ' + fields.map(f => '#' + f + ' = :' + f).join(', '),
      ExpressionAttributeNames: Object.fromEntries(fields.map(f => ['#' + f, f])),
      ExpressionAttributeValues: Object.fromEntries(Object.entries(updates).map(([f, v]) => [':' + f, v])),
    } },
    auditWrite(email, kind + '.update', PK + '/' + SK, { fields }),
  ] }));
  const result = await db.send(new GetCommand({ TableName: table, Key, ConsistentRead: true }));
  return { updatedSalesData: result.Item };
}
