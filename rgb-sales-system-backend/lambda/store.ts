import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand, QueryCommandInput } from '@aws-sdk/lib-dynamodb';

export const table = process.env.TABLE_NAME || 'SalesTable';
export const db = DynamoDBDocumentClient.from(new DynamoDBClient({
  endpoint: process.env.AWS_ENDPOINT_URL_DYNAMODB,
}), { marshallOptions: { removeUndefinedValues: true } });

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function saleKey() {
  const now = new Date();
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return { PK: 'SALES#' + date, SK: String(now.getTime()) };
}

export function auditWrite(actor: string, action: string, target: string, details?: Record<string, unknown>) {
  const at = new Date().toISOString();
  const Item = { PK: 'AUDIT', SK: at + '#' + randomUUID(), at, actor, action, target, details };
  return { Put: { TableName: table, Item } };
}

function partition(pk: string) {
  return { TableName: table, KeyConditionExpression: 'PK = :pk',
    ExpressionAttributeValues: { ':pk': pk }, ConsistentRead: true };
}

export async function queryAll(pk: string) {
  const items: Record<string, any>[] = [];
  let cursor: QueryCommandInput['ExclusiveStartKey'];
  do {
    const page = await db.send(new QueryCommand({ ...partition(pk), ExclusiveStartKey: cursor }));
    items.push(...(page.Items || []));
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  return items;
}

export async function auditPage(cursor?: string) {
  if (cursor && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z#[a-f0-9-]{36}$/.test(cursor)) {
    throw new HttpError(400, 'Invalid activity cursor.');
  }
  const page = await db.send(new QueryCommand({
    ...partition('AUDIT'), Limit: 50, ScanIndexForward: false,
    ExclusiveStartKey: cursor ? { PK: 'AUDIT', SK: cursor } : undefined,
  }));
  return { events: page.Items || [], cursor: page.LastEvaluatedKey?.SK };
}
