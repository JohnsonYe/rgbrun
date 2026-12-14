import type { Actor } from '../lambda/auth';
import { queryAll } from '../lambda/store';
import { shiftsFor } from '../lambda/shifts';
import { timeReport } from '../lambda/timeReport';

jest.mock('../lambda/store', () => ({
  ...jest.requireActual('../lambda/store'), queryAll: jest.fn(),
}));
jest.mock('../lambda/shifts', () => ({ shiftsFor: jest.fn() }));
const loadShifts = shiftsFor as jest.Mock;
const accounts = queryAll as jest.Mock;
const employee: Actor = {
  email: 'sam@example.org', name: 'Sam Lee', role: 'employee', isRoot: false,
  sessionId: 'test', version: 'test', mustChangePassword: false,
};
const admin: Actor = { ...employee, email: 'jess@example.org', name: 'Jess', role: 'admin' };
const hour = 3_600_000;
const at = Date.parse;
const evidence = {
  ip: '192.0.2.1', userAgent: 'Test device',
  location: { latitude: 33.7, longitude: -117.8, accuracy: 5, distanceMeters: 50, timestamp: 1 },
};
function shift(id: string, start: string, end?: string) {
  return {
    id, version: 'revision', email: employee.email, start: at(start), end: end ? at(end) : null,
    clockIn: evidence, ...(end && { clockOut: evidence }),
    lastEdit: { at: 1, by: admin.email, reason: 'Private note' },
  };
}

const originalAnchor = process.env.PAY_PERIOD_ANCHOR;
beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(Date, 'now').mockReturnValue(at('2026-01-19T07:30Z')); // Sunday, 23:30 Pacific
  process.env.PAY_PERIOD_ANCHOR = '2026-01-05';
  loadShifts.mockResolvedValue({ shifts: [], open: null });
});
afterEach(() => {
  jest.restoreAllMocks();
  if (originalAnchor === undefined) delete process.env.PAY_PERIOD_ANCHOR;
  else process.env.PAY_PERIOD_ANCHOR = originalAnchor;
});

test('defaults to the employee’s Pacific day and splits crossing shifts at every boundary', async () => {
  const open = shift('open', '2026-01-19T07:00Z');
  const shifts = [
    shift('two-week boundary', '2026-01-05T07:00Z', '2026-01-05T09:00Z'),
    shift('week boundary', '2026-01-12T07:00Z', '2026-01-12T10:00Z'),
    shift('day boundary', '2026-01-18T07:00Z', '2026-01-18T09:00Z'),
    shift('midday', '2026-01-18T17:30Z', '2026-01-18T19:00Z'), open,
  ];
  loadShifts.mockResolvedValue({ shifts, open });
  const report = await timeReport(employee, null);
  expect(report).toMatchObject({
    now: Date.now(), date: '2026-01-18', dayStart: at('2026-01-18T08:00Z'),
    dayEnd: at('2026-01-19T08:00Z'), weekStart: at('2026-01-12T08:00Z'),
    weekEnd: at('2026-01-19T08:00Z'), periodStart: at('2026-01-05T08:00Z'),
    periodEnd: at('2026-01-19T08:00Z'),
    people: [{ email: employee.email, name: employee.name, role: 'employee',
      dayMs: 3 * hour, weekMs: 6 * hour, periodMs: 8 * hour, open: { id: 'open', end: null } }],
  });
  expect(loadShifts).toHaveBeenCalledWith(employee.email, report.periodStart, report.periodEnd);
  expect(accounts).not.toHaveBeenCalled();
  expect(report.people[0].shifts).toHaveLength(5);
  expect(JSON.stringify(report)).not.toMatch(/clockIn|clockOut|lastEdit|sessionId|Private note|Test device/);
});

test('team reports include zero-hour admins, shift evidence and open status but never account fields', async () => {
  accounts.mockResolvedValue([admin, employee]);
  const open = shift('active', '2026-01-15T07:00Z');
  const shiftA = shift('short', '2026-01-11T06:30Z', '2026-01-11T17:00Z');
  loadShifts.mockResolvedValueOnce({ shifts: [], open: null })
    .mockResolvedValueOnce({ shifts: [shiftA, open], open });
  const report = await timeReport(admin, { scope: 'team', date: '2026-01-10' });
  expect(accounts).toHaveBeenCalledWith('USER');
  expect(report.people).toEqual([
    { name: admin.name, email: admin.email, role: 'admin', shifts: [], open: null,
      dayMs: 0, weekMs: 0, periodMs: 0 },
    { name: employee.name, email: employee.email, role: 'employee', open, shifts: [shiftA, open],
      dayMs: 1.5 * hour, weekMs: 10.5 * hour, periodMs: 107 * hour },
  ]);
});

test('admins requesting their personal card also get a minimal view', async () => {
  delete process.env.PAY_PERIOD_ANCHOR;
  const open = { ...shift('active', '2026-01-18T23:30Z'), email: admin.email };
  loadShifts.mockResolvedValue({ shifts: [], open });
  const report = await timeReport(admin, { date: '2025-12-31', scope: 'self' });
  expect(report.periodStart).toBe(at('2025-12-24T08:00Z'));
  expect(report.people).toMatchObject([{ email: admin.email, open: { id: 'active' }, periodMs: 0 }]);
  expect(JSON.stringify(report)).not.toMatch(/clockIn|lastEdit/);
  expect(accounts).not.toHaveBeenCalled();
});

test.each([
  ['2026-03-08', '2026-03-08T08:00Z', '2026-03-09T07:00Z', 23],
  ['2026-11-01', '2026-11-01T07:00Z', '2026-11-02T08:00Z', 25],
] as const)('counts elapsed hours on DST transition %s', async (date, start, end, hours) => {
  jest.spyOn(Date, 'now').mockReturnValue(at('2026-12-01T08:00Z'));
  loadShifts.mockResolvedValue({ shifts: [shift('whole day', start, end)], open: null });
  const report = await timeReport(employee, { date });
  expect(report.dayStart).toBe(at(start));
  expect(report.dayEnd).toBe(at(end));
  expect(report.people[0].dayMs).toEqual(hours * hour);
  expect(report.weekEnd - report.weekStart).toBe((6 * 24 + hours) * hour);
  expect(report.periodEnd - report.periodStart).toBe((13 * 24 + hours) * hour);
});

test('counts through the end of a past pay period and never counts future time', async () => {
  process.env.PAY_PERIOD_ANCHOR = '2026-01-11';
  const open = shift('ongoing', '2026-01-11T07:30Z');
  loadShifts.mockResolvedValue({ shifts: [open], open });
  const previous = await timeReport(employee, { date: '2026-01-10' });
  expect(previous.periodEnd).toBe(at('2026-01-11T08:00Z'));
  expect(previous.people[0].periodMs).toBe(hour / 2);
  const next = await timeReport(employee, { date: '2026-01-25' });
  expect(next.periodStart).toBe(at('2026-01-25T08:00Z'));
  expect(next.people[0]).toMatchObject({
    dayMs: 0, weekMs: 0, periodMs: 0, shifts: [], open: { id: open.id },
  });
});

test('denies employee access to other timecards', async () => {
  await expect(timeReport(employee, { scope: 'team' })).rejects.toMatchObject({ status: 403 });
  expect(accounts).not.toHaveBeenCalled();
  expect(loadShifts).not.toHaveBeenCalled();
});

test.each([{ date: '2026-02-29' }, { date: '2026-13-09' }, { date: '2026-1-1' },
  { date: '0999-05-01' }, { date: '1969-12-31' }, { date: '' }, { scope: 'all' }])('rejects invalid report filters %j', async query => {
  await expect(timeReport(admin, query)).rejects.toMatchObject({ status: 400 });
  expect(loadShifts).not.toHaveBeenCalled();
});

test('preview uses Wednesday weeks and a December 9 biweekly start', async () => {
  delete process.env.PAY_PERIOD_ANCHOR;
  const report = await timeReport(employee, { date: '2026-12-22' });
  expect(report.weekStart).toBe(at('2026-12-16T08:00Z'));
  expect(report.periodStart).toBe(at('2026-12-09T08:00Z'));
  expect(report.periodEnd).toBe(at('2026-12-23T08:00Z'));
});
