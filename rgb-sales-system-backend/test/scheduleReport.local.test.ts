import { describeLocal, setupDynamo } from './localDynamo';
import { APIGatewayProxyEvent } from 'aws-lambda';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { accountKey, Actor, authenticate } from '../lambda/auth';
import { handler } from '../lambda/api';
import { db, table, queryAll } from '../lambda/store';
import { clockIn, clockOut } from '../lambda/shifts';

jest.mock('../lambda/auth', () => ({ ...jest.requireActual('../lambda/auth'), authenticate: jest.fn() }));
const person = (name: string, role: Actor['role']): Actor => ({
  name, email: name.toLowerCase() + '@example.org', role, mustChangePassword: false, sessionId: 'test', version: '1', isRoot: false,
});
const manager = person('Morgan', 'manager');
const staff = person('Sam', 'employee');
const other = person('Casey', 'employee');
const date = '2024-01-03';
async function request(actor: Actor, body?: object, first = date) {
  jest.mocked(authenticate).mockResolvedValue(actor);
  const result = await handler({ httpMethod: body ? 'POST' : 'GET', resource: '/schedule',
    queryStringParameters: { first }, body: JSON.stringify(body),
  } as unknown as APIGatewayProxyEvent);
  return { status: result.statusCode, ...JSON.parse(result.body) };
}

describeLocal('schedule and recorded punches', () => {
  setupDynamo();
  it('includes early punches crossing into the new workweek exactly once', async () => {
    for (const actor of [manager, staff]) {
      await db.send(new PutCommand({ TableName: table, Item: { ...accountKey(actor.email), ...actor } }));
    }
    const first = '2023-12-06';
    const body = { action: 'create', dates: [first], email: staff.email, start: '00:05', end: '03:00' };
    expect((await request(manager, body)).status).toBe(200);
    const start = Date.parse('2023-12-06T07:55:00Z');
    const evidence = { ip: '192.0.2.1', userAgent: 'test' };
    const now = jest.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const punch = await clockIn(staff, evidence);
      now.mockReturnValue(start + 3600000);
      await clockOut(staff, punch.id, evidence);
    } finally { now.mockRestore(); }
    expect((await request(manager, undefined, first)).actual).toMatchObject([{ date:first, start }]);
    const previous = await request(manager, undefined, '2023-11-29');
    expect(previous.actual).toEqual([]);
    expect(previous.slots).toEqual([]);
  });

  it('shows team names, restricts punch comparisons and preserves the overnight shift date', async () => {
    for (const actor of [manager, staff, other]) {
      await db.send(new PutCommand({ TableName: table, Item: { ...accountKey(actor.email), ...actor } }));
    }
    const body = { action: 'create', dates: [date], email: staff.email, start: '23:00', end: '03:00' };
    expect(await request(manager, body)).toMatchObject({ status: 200, saved: true });
    expect((await request(other, body)).status).toBe(403);
    const start = Date.parse('2024-01-04T08:01:27Z');
    const evidence = { ip: '192.0.2.1', userAgent: 'private' };
    const now = jest.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const punch = await clockIn(staff, evidence);
      expect((await request(staff)).actual).toEqual([{ date, start, end: null, name: 'Sam', mine: true }]);
      now.mockReturnValue(start + 3600000);
      await clockOut(staff, punch.id, evidence);
    } finally { now.mockRestore(); }
    const report = await request(manager);
    expect(report.actual).toEqual([{ date, start, end: start + 3600000, email: staff.email, name: 'Sam', mine: false }]);
    expect(report.staff).toHaveLength(3);
    expect(report.slots[0]).toMatchObject({ name: 'Sam', email: staff.email, open: false });
    expect(JSON.stringify(report)).not.toMatch(/192\.0|userAgent|private|sessionId/);
    const team = await request(other);
    expect(team.slots[0]).toMatchObject({ name: 'Sam', mine: false });
    expect(team.actual).toEqual([]);
    expect(JSON.stringify(team)).not.toContain('@example.org');
    expect((await request(manager, undefined, '2026-02-30')).status).toBe(400);
    expect(await queryAll('AUDIT')).toContainEqual(expect.objectContaining({ action: 'schedule.view' }));
  });
});
