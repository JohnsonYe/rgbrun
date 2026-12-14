import { describeLocal, setupDynamo } from './localDynamo';
import { randomUUID } from 'node:crypto';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { accountKey, Actor } from '../lambda/auth';
import { db, table } from '../lambda/store';
import { clockIn, clockOut, editShift } from '../lambda/shifts';
import { timeReport } from '../lambda/timeReport';

const employee: Actor = {
  name: 'Sam', email: 'sam@example.org', role: 'employee', isRoot: false,
  mustChangePassword: false, version: randomUUID(), sessionId: randomUUID(),
};
const admin: Actor = { ...employee, email: 'owner@example.org', name: 'Jess', role: 'admin' };
const evidence = { ip: '192.0.2.1', userAgent: 'Test device' };
const hour = 3_600_000;

describeLocal('Pacific time reports on DynamoDB', () => {
  setupDynamo();
  afterEach(() => jest.restoreAllMocks());

  it('splits a shift across pay periods and recalculates both after correction', async () => {
    process.env.PAY_PERIOD_ANCHOR = '2026-01-05';
    for (const { name, email, role, version, mustChangePassword } of [employee, admin]) {
      const Item = { ...accountKey(email), name, email, role, version, mustChangePassword };
      await db.send(new PutCommand({ TableName: table, Item }));
    }
    const start = Date.parse('2026-01-19T06:30Z');
    const end = Date.parse('2026-01-19T09:00Z');
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
    const open = await clockIn(employee, { ...evidence, location: {
      latitude: 33.7, longitude: -117.8, accuracy: 5, timestamp: start, distanceMeters: 30,
    } });
    clock.mockReturnValue(end);
    const closed = await clockOut(employee, open.id, evidence);
    const sunday = await timeReport(employee, { date: '2026-01-18' });
    expect(sunday.people[0]).toMatchObject({ open: null, dayMs: 1.5 * hour, periodMs: 1.5 * hour });
    expect(JSON.stringify(sunday)).not.toContain(evidence.ip);

    clock.mockReturnValue(end + hour);
    const reason = 'Corrected start time';
    await editShift(admin, { id: closed.id, email: employee.email, version: closed.version,
      start: start + hour, end: end + hour / 2, reason });
    const adjusted = await timeReport(employee, { date: '2026-01-18' });
    expect(adjusted.people[0]).toMatchObject({ dayMs: hour / 2, weekMs: hour / 2, periodMs: hour / 2 });
    const monday = await timeReport(admin, { scope: 'team', date: '2026-01-19' });
    expect(monday.people.find(row => row.email === employee.email)).toMatchObject({
      dayMs: 1.5 * hour, weekMs: 1.5 * hour, periodMs: 1.5 * hour,
      shifts: [{ id: open.id, clockIn: evidence, lastEdit: { by: admin.email, reason } }],
    });
  });
});
