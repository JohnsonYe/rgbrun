import { setTimeout as pause } from 'node:timers/promises';
import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { DeleteCommand, GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { scheduleContent, MailNotice } from './scheduleEmail';
import { mailPartition, queueNotice } from './scheduleQueue';
import { auditWrite, db, table } from './store';
import { pacificDate } from './timeReport';

type Message = ReturnType<typeof queueNotice>['Put']['Item'];
const maxAttempts = 5;

function noticeLink(notice: MailNotice) {
  const base = new URL(process.env.APP_URL || '');
  if (base.protocol !== 'https:' || base.username || base.password || base.hash || base.search) {
    throw new Error('Invalid schedule URL');
  }
  if (notice.kind === 'clockOut') {
    base.pathname = base.pathname.replace(/\/?$/, '/time');
    return base.href;
  }
  base.pathname = base.pathname.replace(/\/?$/, '/schedule');
  base.searchParams.set('date', pacificDate.format(notice.shifts[0].start));
  if (notice.kind === 'requested') base.searchParams.set('requests', '1');
  if (notice.kind === 'open') base.searchParams.set('open', '1');
  return base.href;
}

// A scheduled invocation can be redelivered. Each message gets a lease longer
// than the worker timeout, and a stale query cannot claim a deleted message.
async function reserve({ PK, SK, attempts }: Message) {
  const now = Date.now();
  try {
    await db.send(new UpdateCommand({
      TableName: table, Key: { PK, SK },
      ConditionExpression: 'attempts = :expected AND leaseUntil <= :now',
      UpdateExpression: 'SET leaseUntil = :until, attempts = :next',
      ExpressionAttributeValues: { ':expected': attempts, ':now': now, ':until': now + 60000, ':next': attempts + 1 },
    }));
    return true;
  } catch (error) {
    if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return false;
    throw error;
  }
}

async function recordFailure({ PK, SK, attempts, notice, email }: Message) {
  const action = notice.kind === 'clockOut' ? 'time.reminder.failed' : 'schedule.email.failed';
  // Record the failed delivery and remove it together, even on a retry.
  await db.send(new TransactWriteCommand({ TransactItems: [
    { Delete: {
      TableName: table, Key: { PK, SK },
      ConditionExpression: 'attempts = :reserved',
      ExpressionAttributeValues: { ':reserved': attempts + 1 },
    } },
    auditWrite('Schedule mailer', action, email, { kind: notice.kind }),
  ] }));
  return true;
}

// The marker is cleared on clock-out and replaced on the next reminder.
// Check only this field, immediately before every delivery attempt.
async function isCurrent(email: string, notice: MailNotice) {
  if (notice.kind !== 'clockOut') return true;
  const { Item } = await db.send(new GetCommand({
    TableName: table, Key: { PK: 'SHIFT#' + email, SK: 'STATE' },
    ConsistentRead: true, ProjectionExpression: 'reminderId',
  }));
  return !!notice.reminderId && Item?.reminderId === notice.reminderId;
}

async function deliver(client: SESv2Client, row: Message) {
  const { SK, PK, email, notice, attempts, deliverBy } = row;
  try {
    if (await isCurrent(email, notice)) {
      if (deliverBy <= Date.now() || attempts >= maxAttempts) return recordFailure(row);
      await client.send(new SendEmailCommand({
        FromEmailAddress: process.env.INVITE_FROM, Destination: { ToAddresses: [email] },
        Content: { Simple: scheduleContent(notice, noticeLink(notice)) },
      }), { abortSignal: AbortSignal.timeout(5000) });
    }
  } catch (error) {
    const retry = attempts + 1 < maxAttempts;
    console.error('Schedule email failed', SK, (error as Error)?.name, retry ? 'will retry' : 'attempts exhausted');
    return retry ? false : recordFailure(row);
  }
  // SES and DynamoDB cannot commit atomically. If cleanup fails after a
  // successful send, a later invocation may deliver that message again.
  await db.send(new DeleteCommand({ TableName: table, Key: { PK, SK } }));
  return true;
}

export async function handler() {
  const started = Date.now();
  const { Items = [] } = await db.send(new QueryCommand({
    TableName: table, KeyConditionExpression: 'PK = :pk',
    ExpressionAttributeValues: { ':pk': mailPartition }, Limit: 20, ConsistentRead: true,
  }));
  if (!Items.length) return;
  const client = new SESv2Client({ maxAttempts: 1 });
  // Never send a later reassignment ahead of an earlier message awaiting retry.
  const deferred = new Set<string>();
  let sent = false;
  for (const row of Items as Message[]) {
    if (Date.now() - started >= 36000) break;
    if (deferred.has(row.email)) continue;
    if (row.leaseUntil > Date.now() || !await reserve(row)) {
      deferred.add(row.email);
      continue;
    }
    if (sent) await pause(1000);
    if (!await deliver(client, row)) deferred.add(row.email);
    sent = true;
  }
}
