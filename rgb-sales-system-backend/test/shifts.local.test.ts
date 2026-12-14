import { randomUUID } from 'node:crypto';
import { describeLocal, setupDynamo } from './localDynamo';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { Actor, accountKey } from '../lambda/auth';
import { db, queryAll, table } from '../lambda/store';
import { clockIn, clockOut, editShift, Evidence, Shift, shiftsFor } from '../lambda/shifts';

const start = Date.UTC(2026, 11, 14, 7, 30);
const hour = 3600000;
const evidence: Evidence = {
  ip: '192.0.2.10', userAgent: 'Mobile test browser',
  location: { latitude: 33.7, longitude: -117.8, accuracy: 25, distanceMeters: 16, timestamp: start },
};
const out = { ip: '2001:db8::1', userAgent: 'Other test browser' };

async function actor(role: Actor['role']): Promise<Actor> {
  const email = randomUUID() + '@example.org';
  const version = randomUUID();
  await db.send(new PutCommand({
    TableName: table, Item: { ...accountKey(email), email, role, version, mustChangePassword: false },
  }));
  return { email, version, role, sessionId: randomUUID(), isRoot: false, mustChangePassword: false };
}

function correction(shift: Shift, updates: Record<string, unknown> = {}) {
  const { email, start, end, id, version } = shift;
  return { email, start, end, id, version, reason: '  Corrected time  ', ...updates };
}

describeLocal('Time cards on DynamoDB', () => {
  setupDynamo();
  let employee: Actor;
  let admin: Actor;
  let now: jest.SpyInstance;
  beforeEach(async () => {
    [employee, admin] = await Promise.all([actor('employee'), actor('admin')]);
    now = jest.spyOn(Date, 'now').mockReturnValue(start);
  });
  afterEach(() => { jest.restoreAllMocks(); });

  async function completed(at = start) {
    now.mockReturnValue(at);
    const opened = await clockIn(employee, evidence);
    now.mockReturnValue(at + hour);
    return clockOut(employee, opened.id, out);
  }

  it('timestamps both punches, keeps the current shift separate and respects half-open date ranges', async () => {
    const { email } = employee;
    const opened = await clockIn(employee, evidence);
    expect(opened).toMatchObject({ start, end: null, email, clockIn: evidence, originalStart: start });
    expect(opened).not.toHaveProperty('PK');
    expect(await shiftsFor(email, start - hour, start)).toEqual({ open: opened, shifts: [] });
    expect(await shiftsFor(email, start + 1, start + hour)).toEqual({ open: opened, shifts: [opened] });
    expect(await shiftsFor(admin.email, start, start + hour)).toEqual({ open: null, shifts: [] });
    now.mockReturnValue(start + hour);
    const closed = await clockOut(employee, opened.id, out);
    expect(closed).toMatchObject({ id: opened.id, originalEnd: start + hour, end: start + hour, clockOut: out });
    expect(closed.version).not.toBe(opened.version);
    expect(await shiftsFor(email, start + hour, start + hour + 1)).toEqual({ open: null, shifts: [] });
    expect(await shiftsFor(email, start + 1, start + 2)).toEqual({ open: null, shifts: [closed] });
    expect(await shiftsFor(email, start, start + hour)).toEqual({ open: null, shifts: [closed] });
  });

  it('retries a report when a punch commits between its reads', async () => {
    const opened = await clockIn(employee, evidence);
    now.mockReturnValue(start + hour);
    let punched = false;
    db.middlewareStack.add(next => async args => {
      const query = args.input as { KeyConditionExpression?: string };
      if (!punched && query.KeyConditionExpression?.includes('BETWEEN')) {
        punched = true;
        await clockOut(employee, opened.id, out);
      }
      return next(args);
    }, { name: 'testMidReportPunch', step: 'initialize' });
    try {
      const card = await shiftsFor(employee.email, start, start + hour);
      expect(card.open).toBeNull();
      expect(card.shifts).toMatchObject([{ end: start + hour }]);
    } finally {
      db.middlewareStack.remove('testMidReportPunch');
    }
  });

  it('allows one concurrent start and one finish, with an audit record only for successful actions', async () => {
    const attempts = await Promise.allSettled([clockIn(employee, evidence), clockIn(employee, evidence)]);
    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    await expect(clockIn(employee, evidence)).rejects.toMatchObject({ status: 409 });
    const { open } = await shiftsFor(employee.email, start, start + hour);
    now.mockReturnValue(start + hour);
    const results = await Promise.allSettled([clockOut(employee, open!.id, out), clockOut(employee, open!.id, out)]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const next = await clockIn(employee, evidence);
    await expect(clockOut(employee, open!.id, out)).rejects.toMatchObject({ status: 409 });
    await expect(clockOut(admin, next.id, out)).rejects.toMatchObject({ status: 409 });
    const events = (await queryAll('AUDIT')).filter(event => event.actor === employee.email);
    expect(events.map(event => event.action).sort()).toEqual(['time.in', 'time.in', 'time.out']);
    expect(JSON.stringify(events)).not.toContain(evidence.ip);
  });

  it('fails stale account writes atomically and rejects edits by employees', async () => {
    const expired = { ...employee, version: randomUUID() };
    await expect(clockIn(expired, evidence)).rejects.toMatchObject({ status: 409 });
    expect(await shiftsFor(employee.email, start, start + hour)).toEqual({ shifts: [], open: null });
    const shift = await clockIn(employee, evidence);
    const input = correction(shift, { start: start - hour });
    await expect(editShift(employee, input)).rejects.toMatchObject({ status: 403 });
    await expect(editShift({ ...admin, version: randomUUID() }, input)).rejects.toMatchObject({ status: 409 });
    expect(await shiftsFor(employee.email, start, start + hour)).toEqual({ shifts: [shift], open: shift });
  });

  it('moves a shift to another date while preserving evidence, original punches and an audit trail', async () => {
    const old = await completed();
    const earlier = { start: start - 25 * hour, end: start - 24 * hour };
    const edited = await editShift(admin, correction(old, {
      ...earlier, email: employee.email.toUpperCase(), clockIn: out,
    }));
    expect(edited).toMatchObject({
      ...earlier, id: old.id, clockIn: evidence, clockOut: out, originalStart: start, originalEnd: start + hour,
      lastEdit: { by: admin.email, at: start + hour, reason: 'Corrected time' },
    });
    expect(await shiftsFor(employee.email, start, start + hour)).toEqual({ shifts: [], open: null });
    expect(await shiftsFor(employee.email, earlier.start, start)).toEqual({ shifts: [edited], open: null });
    await expect(editShift(admin, correction(old, earlier))).rejects.toMatchObject({ status: 409 });
    const events = (await queryAll('AUDIT')).filter(event => event.actor === admin.email);
    expect(events).toMatchObject([{
      action: 'time.edit', target: employee.email,
      details: { id: old.id, before: { start, end: start + hour }, after: earlier, reason: 'Corrected time' },
    }]);
  });

  it('corrects an ongoing shift and can fill a missing end without fabricating a device punch', async () => {
    const shift = await clockIn(employee, evidence);
    const moved = await editShift(admin, correction(shift, { start: start - hour }));
    expect((await shiftsFor(employee.email, start, start + 1)).open).toEqual(moved);
    now.mockReturnValue(start + hour);
    const closed = await editShift(admin, correction(moved, { end: start + hour }));
    expect(closed.originalEnd).toBeNull();
    expect(closed.clockOut).toBeUndefined();
    expect((await shiftsFor(employee.email, start, start + 1)).open).toBeNull();
    await expect(editShift(admin, correction(closed, { end: null }))).rejects.toMatchObject({ status: 400 });
    await expect(clockOut(employee, shift.id, out)).rejects.toMatchObject({ status: 409 });
  });

  it('rejects invalid times, reasons, stale versions, wrong IDs and zero-length punches', async () => {
    const shift = await clockIn(employee, evidence);
    await expect(clockOut(employee, shift.id, out)).rejects.toMatchObject({ status: 409 });
    now.mockReturnValue(start + hour);
    for (const invalid of [
      { start: 'today' }, { end: NaN }, { end: start + 0.5 }, { start: -1 }, { start: start + 2 * hour },
      { end: start - 1 }, { end: start }, { end: start + hour + 1 }, { end: start + 1, reason: '   ' },
      { end: start + 1, reason: 'a'.repeat(501) }, { end: start + 1, reason: 3 }, {},
    ]) {
      await expect(editShift(admin, correction(shift, invalid))).rejects.toMatchObject({ status: 400 });
    }
    for (const invalid of [{ version: shift.version + 'x' }, { id: randomUUID() }]) {
      await expect(editShift(admin, correction(shift, { ...invalid, end: start + hour })))
        .rejects.toMatchObject({ status: 409 });
    }
  });

  it('allows adjacent shifts but rejects overlapping corrections and keeps unrelated open shifts', async () => {
    const first = await completed();
    const second = await completed(start + 2 * hour);
    const open = await clockIn(employee, evidence);
    await expect(editShift(admin, correction(first, { end: second.start + 1 }))).rejects.toMatchObject({ status: 409 });
    await expect(editShift(admin, correction(second, { start: first.start }))).rejects.toMatchObject({ status: 409 });
    await expect(editShift(admin, correction(open, { start: first.start }))).rejects.toMatchObject({ status: 409 });
    const fixed = await editShift(admin, correction(first, { end: second.start }));
    await expect(editShift(admin, correction(first, { end: second.start }))).rejects.toMatchObject({ status: 409 });
    expect(await shiftsFor(employee.email, start, start + 5 * hour)).toEqual({ shifts: [fixed, second, open], open });
  });

  it('serializes concurrent edits of different shifts on the same employee timeline', async () => {
    const first = await completed();
    const second = await completed(start + 2 * hour);
    const attempts = await Promise.allSettled([
      editShift(admin, correction(first, { end: start + 2 * hour })),
      editShift(admin, correction(second, { start: start + hour })),
    ]);
    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const { shifts } = await shiftsFor(employee.email, start, start + 4 * hour);
    expect(shifts[0].end!).toBeLessThanOrEqual(shifts[1].start);
  });
});
