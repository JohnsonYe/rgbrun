import { randomUUID } from 'node:crypto';
import { describeLocal, setupDynamo } from './localDynamo';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { accountKey, Actor } from '../lambda/auth';
import { changeSchedule, slotsBetween, Slot } from '../lambda/scheduleStore';
import { db, queryAll, table } from '../lambda/store';

async function staff(role: Actor['role']): Promise<Actor> {
  const email = randomUUID() + '@example.org';
  const version = randomUUID();
  await db.send(new PutCommand({
    TableName: table, Item: { ...accountKey(email), email, version, role, mustChangePassword: false },
  }));
  return { email, version, role, isRoot: false, mustChangePassword: false, sessionId: randomUUID() };
}

const create = (date: string, email: string | null = null) =>
  ({ action: 'create', dates: [date], start: '09:00', end: '17:00', email });
const change = (action: string, { id, version }: Slot) => ({ action, id, version });
const on = (date: string) => slotsBetween(date, date);

describeLocal('Schedule writes on DynamoDB', () => {
  setupDynamo();
  let manager: Actor;
  let admin: Actor;
  let worker: Actor;
  let other: Actor;

  beforeEach(async () => {
    [manager, admin, worker, other] = await Promise.all([
      staff('manager'), staff('admin'), staff('employee'), staff('employee'),
    ]);
  });

  it('copies Pacific hours to selected dates, moves one slot, then removes it with an audit trail', async () => {
    const dates = ['2098-01-05', '2098-07-10'];
    await changeSchedule(manager, { ...create(dates[0], worker.email.toUpperCase()), dates });
    const [winter, summer] = await slotsBetween(dates[0], dates[1]);
    expect(winter).toMatchObject({ start: Date.parse('2098-01-05T17:00Z'), email: worker.email });
    expect(summer).toMatchObject({ start: Date.parse('2098-07-10T16:00Z'), email: worker.email });
    expect(await on(dates[1])).toEqual([summer]);
    await changeSchedule(admin, { ...create('2098-07-11', other.email), ...change('edit', summer) });
    expect(await on(dates[1])).toEqual([]);
    const [moved] = await on('2098-07-11');
    expect(moved.email).toBe(other.email);
    await expect(changeSchedule(manager, change('delete', summer))).rejects.toMatchObject({ status: 409 });
    await changeSchedule(manager, change('delete', moved));
    expect(await on(moved.date)).toEqual([]);
    const events = (await queryAll('AUDIT')).filter(row => [manager.email, admin.email].includes(row.actor));
    expect(events.map(row => row.action).sort()).toEqual(['schedule.create', 'schedule.delete', 'schedule.edit']);
  });

  it('allows only one of two employees to claim the same open slot and ignores spoofed assignments', async () => {
    const date = '2099-01-01';
    await changeSchedule(admin, create(date));
    const [slot] = await on(date);
    const claim = { ...change('claim', slot), email: manager.email, start: '11:30' };
    const attempts = await Promise.allSettled([changeSchedule(worker, claim), changeSchedule(other, claim)]);
    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const [claimed] = await on(date);
    expect([worker.email, other.email]).toContain(claimed.email);
    expect(claimed.start).toBe(slot.start);
    expect(claimed.version).not.toBe(slot.version);
    await expect(changeSchedule(worker, change('claim', claimed))).rejects.toMatchObject({ status: 409 });
    await expect(changeSchedule(manager, change('delete', slot))).rejects.toMatchObject({ status: 409 });
    const events = (await queryAll('AUDIT')).filter(row => row.actor === claimed.email);
    expect(events).toMatchObject([{ action: 'schedule.claim' }]);
  });

  it('rejects employee management, expired slots and invalid claims', async () => {
    const date = '2020-01-01';
    await changeSchedule(manager, create(date));
    const [slot] = await on(date);
    for (const action of ['create', 'edit', 'delete']) {
      await expect(changeSchedule(worker, { ...create(date), ...change(action, slot) }))
        .rejects.toMatchObject({ status: 403 });
    }
    await expect(changeSchedule(worker, change('claim', slot))).rejects.toMatchObject({ status: 409 });
    await expect(changeSchedule(worker, { action: 'claim', id: 'STATE' })).rejects.toMatchObject({ status: 400 });
    await expect(changeSchedule({ ...worker, mustChangePassword: true }, change('claim', slot)))
      .rejects.toMatchObject({ status: 403 });
  });

  it('keeps a copy atomic when any date overlaps, including both sides of midnight, and allows adjacent hours', async () => {
    const night = { ...create('2099-02-01', worker.email), start: '22:00', end: '01:00' };
    await changeSchedule(manager, night);
    const early = { ...create('2099-02-02', worker.email), start: '00:30', end: '02:00' };
    await expect(changeSchedule(manager, { ...early, dates: ['2099-02-02', '2099-02-03', '2099-02-05'] }))
      .rejects.toMatchObject({ status: 409 });
    expect(await slotsBetween('2099-02-02', '2099-02-05')).toHaveLength(0);
    await changeSchedule(manager, { ...early, start: '01:00' });
    const [overnight] = await on('2099-02-01');
    await expect(changeSchedule(manager, { ...night, end: '01:01', ...change('edit', overnight) }))
      .rejects.toMatchObject({ status: 409 });
    await changeSchedule(manager, { ...night, ...change('edit', overnight), end: '00:59' });
    expect((await on('2099-02-01'))[0].version).not.toBe(overnight.version);
  });

  it('prevents a double booking when one person claims two overlapping open shifts concurrently', async () => {
    const date = '2099-03-03';
    await changeSchedule(manager, create(date));
    await changeSchedule(manager, { ...create(date), start: '10:00' });
    const slots = await on(date);
    const attempts = await Promise.allSettled(slots.map(slot => changeSchedule(worker, change('claim', slot))));
    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const after = await on(date);
    const available = after.find(slot => !slot.email)!;
    await expect(changeSchedule(worker, change('claim', available))).rejects.toMatchObject({ status: 409 });
    await changeSchedule(other, change('claim', available));
  });

  it('accepts an assignment on the first supported date and rejects editing it onto multiple dates', async () => {
    const date = '1970-01-01';
    await changeSchedule(manager, create(date, worker.email));
    const [slot] = await on(date);
    await expect(changeSchedule(manager, {
      ...create(date), ...change('edit', slot), dates: [date, '1970-01-02'],
    })).rejects.toMatchObject({ status: 400 });
    expect(await on(date)).toEqual([slot]);
  });

  it('validates inputs, assignees and actor versions before committing any dates', async () => {
    const date = '2099-04-01';
    for (const invalid of [
      { action: 'clone' }, { dates: [] }, { dates: null }, { dates: [date, date] },
      { dates: [date, 'bad'] }, { dates: Array(32).fill(date) }, { email: 123 }, { start: '25:30' },
    ]) {
      await expect(changeSchedule(manager, { ...create(date), ...invalid })).rejects.toMatchObject({ status: 400 });
    }
    await expect(changeSchedule(manager, create(date, 'pending@example.org'))).rejects.toMatchObject({ status: 409 });
    await expect(changeSchedule({ ...manager, version: 'stale' }, create(date))).rejects.toMatchObject({ status: 409 });
    expect(await on(date)).toHaveLength(0);
  });
});
