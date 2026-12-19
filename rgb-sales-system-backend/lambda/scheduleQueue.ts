import { randomUUID } from 'node:crypto';
import type { MailNotice } from './scheduleEmail';
import { table } from './store';

export const reminderWindowMs = 15 * 60_000;
export const mailPartition = 'SCHEDULE_MAIL';

// Include this write in the originating transaction, one message per recipient.
export function queueNotice(email: string, notice: MailNotice) {
  const now = Date.now();
  const Item = {
    PK: mailPartition, SK: new Date(now).toISOString() + '#' + randomUUID(),
    email, notice, attempts: 0, leaseUntil: 0, deliverBy: now + (notice.kind === 'clockOut' ? reminderWindowMs : 86400000),
    // Let the worker record expiry before DynamoDB removes abandoned rows.
    expiresAt: Math.floor(now / 1000) + 7 * 86400,
  };
  return { Put: { TableName: table, Item } };
}
