import { addDays, slotTimes } from '../lambda/scheduleDates';

it('keeps the same Pacific wall times across seasons and overnight', () => {
  expect(slotTimes('2026-12-31','18:00','01:30')).toEqual({
    date: '2026-12-31', start: Date.parse('2027-01-01T02:00Z'), end: Date.parse('2027-01-01T09:30Z'),
  });
  expect(slotTimes('2026-07-01','09:00','17:00').start).toBe(Date.parse('2026-07-01T16:00Z'));
  expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
});

it.each([
  ['2026-02-29','12:00','13:00'],['2026-03-08','02:15','05:30'],['2026-11-01','01:30','08:00'],
  ['2026-03-09','12:00','12:00'],['2026-03-09','12:60','24:15'],['2026-03-09',null,'12:00'],
])('rejects invalid or ambiguous times on %s at %s', (day,start,end) => {
  expect(() => slotTimes(day,start,end)).toThrow();
});
