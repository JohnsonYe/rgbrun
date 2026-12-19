import { randomUUID } from 'node:crypto';
import { APIGatewayProxyEvent } from 'aws-lambda';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { describeLocal, setupDynamo } from './localDynamo';
import { handler } from '../lambda/api';
import { Actor, accountKey, authenticate } from '../lambda/auth';
import { clockIn, clockOut, editShift } from '../lambda/shifts';
import { db, queryAll, table } from '../lambda/store';
import { timeReport } from '../lambda/timeReport';
import { scheduleReport } from '../lambda/scheduleReport';

jest.mock('../lambda/auth', () => ({ ...jest.requireActual('../lambda/auth'), authenticate: jest.fn() }));
const start = Date.parse('2026-12-16T18:00:00Z');
const evidence = { ip:'192.0.2.1', userAgent:'private device' };

async function account(name: string, role: Actor['role']): Promise<Actor> {
  const email = randomUUID() + '@example.org';
  const user = { name, email, role, mustChangePassword:false, version:randomUUID() };
  await db.send(new PutCommand({ TableName:table, Item:{ ...accountKey(email), ...user } }));
  return { ...user, isRoot:false, sessionId:'test' };
}

async function remind(actor: Actor, email: string, id: string) {
  jest.mocked(authenticate).mockResolvedValueOnce(actor);
  const response = await handler({ httpMethod:'POST', resource:'/time',
    body:JSON.stringify({ action:'remind', email, id, actor:'forged', start:1, name:'forged' }),
    requestContext:{ identity:evidence },
  } as unknown as APIGatewayProxyEvent);
  return { status:response.statusCode, ...JSON.parse(response.body) };
}

describeLocal('Clock-out reminders', () => {
  setupDynamo();
  let staff: Actor;
  let manager: Actor;
  let admin: Actor;
  let now: jest.SpyInstance;
  beforeEach(async () => {
    [staff, manager, admin] = await Promise.all([
      account('Alex', 'employee'), account('Taylor', 'manager'), account('Jordan', 'admin'),
    ]);
    now = jest.spyOn(Date, 'now').mockReturnValue(start);
  });
  afterEach(() => jest.restoreAllMocks());

  const notices = async () => (await queryAll('SCHEDULE_MAIL')).filter(row => row.email === staff.email);
  const state = async () => (await queryAll('SHIFT#' + staff.email)).find(row => row.SK === 'STATE');

  it('queues and audits the actual open punch without changing hours or exposing evidence', async () => {
    const punch = await clockIn(staff, evidence);
    now.mockReturnValue(start + 60000);
    const res = await remind(manager, staff.email.toUpperCase(), punch.id);
    expect(res).toEqual({ status:200, remindAfter:start + 16 * 60000 });
    const { reminderId, open } = (await state())!;
    expect(reminderId).toEqual(expect.any(String));
    expect(open).toEqual(punch);
    const queued = await notices();
    expect(queued).toHaveLength(1);
    expect(queued[0].notice).toEqual({ kind:'clockOut', actor:'Taylor', name:'Alex', start, reminderId });
    const events = (await queryAll('AUDIT')).filter(row => row.target === staff.email && row.action === 'time.remind');
    expect(events).toMatchObject([{ actor:manager.email, details:{ id:punch.id, start } }]);
    expect(JSON.stringify([events, queued])).not.toMatch(/private device|192\.0\.2|forged/);
    const calendar = await scheduleReport(manager, '2026-12-16');
    expect(calendar.actual).toContainEqual(expect.objectContaining({ email:staff.email, id:punch.id, remindAfter:res.remindAfter }));
    expect(JSON.stringify(calendar)).not.toMatch(/private device|192\.0\.2|reminderId/);
    const team = await timeReport(admin, { scope:'team' });
    expect(team.people.find(p => p.email === staff.email)).toMatchObject({ dayMs:60000, open:{id:punch.id, remindAfter:res.remindAfter} });
    expect(JSON.stringify(await timeReport(staff))).not.toContain('remindAfter');
    expect(JSON.stringify(await scheduleReport(staff, '2026-12-16'))).not.toContain('remindAfter');
    await expect(timeReport(manager, { scope:'team' })).rejects.toMatchObject({status:403});
  });

  it('rejects unauthorized, self, malformed, nonexistent, closed, stale and superseded reminders', async () => {
    const punch = await clockIn(staff, evidence);
    expect((await remind(staff, manager.email, punch.id)).status).toBe(403);
    expect((await remind(manager, manager.email, punch.id)).status).toBe(400);
    expect((await remind({ ...admin, mustChangePassword:true }, staff.email, punch.id)).status).toBe(403);
    expect((await remind(admin, 'bad', punch.id)).status).toBe(400);
    expect((await remind(admin, 'absent@example.org', punch.id)).status).toBe(409);
    expect((await remind({ ...manager, version:'expired' }, staff.email, punch.id)).status).toBe(409);
    now.mockReturnValue(start + 10000);
    await clockOut(staff, punch.id, evidence);
    expect((await remind(manager, staff.email, punch.id)).status).toBe(409);
    await clockIn(staff, evidence);
    expect((await remind(admin, staff.email, punch.id)).status).toBe(409);
    expect(await notices()).toEqual([]);
    expect(await state()).not.toHaveProperty('reminderId');
  });

  it('keeps earlier open punches visible to managers in the current week only', async () => {
    const punch = await clockIn(staff, evidence);
    now.mockReturnValue(start + 14 * 86400000);
    const current = '2026-12-30';
    expect((await scheduleReport(manager, current)).actual).toContainEqual(expect.objectContaining({
      id:punch.id, email:staff.email, start, date:'2026-12-16', end:null,
    }));
    expect((await scheduleReport(manager, '2026-12-23')).actual).not.toContainEqual(expect.objectContaining({ id:punch.id }));
    expect((await scheduleReport(staff, current)).actual).toEqual([]);
    await clockOut(staff, punch.id, evidence);
    expect((await scheduleReport(manager, current)).actual).not.toContainEqual(expect.objectContaining({ email:staff.email }));
  });

  it('allows a single reminder across supervisors, then invalidates obsolete emails on clock-out', async () => {
    const punch = await clockIn(staff, evidence);
    const attempts = await Promise.all([manager,admin].map(actor => remind(actor, staff.email, punch.id)));
    // A later read can observe the cooldown before the second transaction starts.
    expect(attempts.filter(x => x.status === 200)).toHaveLength(1);
    expect([409, 429]).toContain(attempts.find(x => x.status !== 200)?.status);
    expect(await notices()).toHaveLength(1);
    const first = (await state())?.reminderId;
    now.mockReturnValue(start + 15 * 60000 - 1);
    expect((await remind(admin, staff.email, punch.id)).status).toBe(429);
    now.mockReturnValue(start + 15 * 60000);
    expect((await remind(admin, staff.email, punch.id)).status).toBe(200);
    expect((await state())?.reminderId).not.toBe(first);
    await clockOut(staff, punch.id, evidence);
    expect(await state()).not.toHaveProperty('reminderId');
    const next = await clockIn(staff, evidence);
    expect((await remind(manager, staff.email, next.id)).status).toBe(200);
  });

  it('retains reminders on unrelated corrections and cancels them if the punch is corrected', async () => {
    const old = await clockIn(staff, evidence);
    now.mockReturnValue(start + 30000);
    const done = await clockOut(staff, old.id, evidence);
    const next = await clockIn(staff, evidence);
    expect((await remind(admin, staff.email, next.id)).status).toBe(200);
    const marker = (await state())?.reminderId;
    await editShift(admin, { ...done, start:start - 60000, reason:'Earlier start' });
    expect((await state())?.reminderId).toBe(marker);
    now.mockReturnValue(start + 120000);
    const corrected = await editShift(admin, { ...next, start:start + 40000, reason:'Later start' });
    expect(await state()).not.toHaveProperty('reminderId');
    expect((await remind(manager, staff.email, next.id)).status).toBe(429);
    now.mockReturnValue(start + 16 * 60000);
    expect((await remind(manager, staff.email, next.id)).status).toBe(200);
    await editShift(admin, { ...corrected, end:start + 90000, reason:'Forgot to clock out' });
    expect(await state()).not.toHaveProperty('reminderId');
  });
});
