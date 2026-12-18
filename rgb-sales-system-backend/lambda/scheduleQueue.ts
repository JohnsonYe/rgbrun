import { randomUUID } from 'node:crypto';
import type { ScheduleNotice } from './scheduleEmail';
import { table } from './store';

export const mailPartition = 'SCHEDULE_MAIL';

// Include this write in the schedule transaction, one message per recipient.
export function queueNotice(email: string, notice: ScheduleNotice) {
  const now = Date.now();
  const Item = {
    PK: mailPartition, SK: new Date(now).toISOString() + '#' + randomUUID(),
    email, notice, attempts: 0, leaseUntil: 0, deliverBy: now + 86400000,
    // Let the worker record expiry before DynamoDB removes abandoned rows.
    expiresAt: Math.floor(now / 1000) + 7 * 86400,
  };
  return { Put: { TableName: table, Item } };
}
