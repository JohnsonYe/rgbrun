import { scheduleContent, ScheduleNotice } from '../lambda/scheduleEmail';

const url = 'https://app.example.org/schedule?date=2026-12-16&view=team';
const first = { start: Date.parse('2026-12-16T17:00Z'), end: Date.parse('2026-12-17T01:30Z') };
const second = { start: Date.parse('2026-12-18T20:00Z'), end: Date.parse('2026-12-18T23:00Z') };
const base = { name: 'Sam 李', actor: 'Casey', shifts: [first] };

test.each<[ScheduleNotice['kind'], string]>([
  ['assigned', 'Casey assigned you'],
  ['open', 'first person to claim'],
  ['claimed', 'Casey claimed'],
  ['removed', 'no longer assigned'],
  ['updated', 'Casey changed'],
  ['requested', 'Casey asked you to cover'],
  ['accepted', 'Casey accepted'],
  ['declined', 'Casey declined'],
  ['cancelled', 'Casey withdrew'],
])('%s email includes details, recipient and link in both formats', (kind, phrase) => {
  const { Subject, Body } = scheduleContent({ ...base, kind }, url);
  expect(Subject.Data).toContain('RGB Run');
  for (const part of [Body.Text, Body.Html]) {
    expect(part.Charset).toBe('UTF-8');
    for (const words of ['Hi Sam 李,', phrase, 'Wednesday, December 16, 2026', '9:00 AM PST', '5:30 PM PST', 'Pacific time']) {
      expect(part.Data).toContain(words);
    }
  }
  expect(Body.Html.Data).toContain('href="' + url.replace('&', '&amp;') + '"');
  expect(Body.Text.Data).toContain(url);
});

test.each(['assigned', 'open'] as const)('%s batch lists every date in chronological order', kind => {
  const { Subject, Body } = scheduleContent({ ...base, kind, shifts: [second, first] }, url);
  expect(Subject.Data).toMatch(/2 .*shifts/i);
  for (const part of [Body.Text, Body.Html]) {
    expect(part.Data).toMatch(/December 16[\s\S]*December 18/);
    expect(part.Data).toContain('12:00 PM PST');
  }
});

test('overnight shifts show both dates and both Pacific offsets through daylight saving', () => {
  const night = { start: Date.parse('2026-11-01T05:00Z'), end: Date.parse('2026-11-01T11:00Z') };
  const { Body } = scheduleContent({ ...base, kind: 'assigned', shifts: [night] }, url);
  for (const { Data } of [Body.Text, Body.Html]) {
    expect(Data).toContain('Saturday, October 31, 2026');
    expect(Data).toContain('Sunday, November 1, 2026');
    expect(Data).toContain('10:00 PM PDT');
    expect(Data).toContain('3:00 AM PST');
  }
});

test.each<[ScheduleNotice['kind'], string, string]>([
  ['requested', 'You would take', 'Casey would take'],
  ['accepted', 'Casey now works', 'You now work'],
  ['declined', 'You still work', 'Casey still works'],
  ['cancelled', 'Casey still works', 'You still work'],
])('%s trade explains who works which shift', (kind, offered, reciprocal) => {
  const { Body } = scheduleContent({ ...base, kind, other: second }, url);
  for (const { Data } of [Body.Html, Body.Text]) {
    expect(Data).toMatch(new RegExp(offered + '[\\s\\S]*December 16[\\s\\S]*' + reciprocal + '[\\s\\S]*December 18'));
  }
});

test('the request deadline includes the earlier shift in a trade', () => {
  const { Body } = scheduleContent({ ...base, kind: 'requested', shifts: [second], other: first }, url);
  expect(Body.Text.Data).toContain('before either shift starts');
  expect(Body.Html.Data).toContain('Review request');
});

test('changed shifts distinguish old and new times', () => {
  const { Body } = scheduleContent({ ...base, kind: 'updated', previous: second }, url);
  expect(Body.Text.Data).toMatch(/New time.*December 16[\s\S]*Previous time.*December 18/);
});

test('names are escaped in markup and kept readable in plain text', () => {
  const name = 'Jo <img src=x>';
  const actor = 'Zoe & "Sam"';
  const { Body } = scheduleContent({ ...base, kind: 'requested', other: second, name, actor }, url);
  expect(Body.Html.Data).not.toContain('<img');
  expect(Body.Html.Data).toContain('Jo &lt;img src=x&gt;');
  expect(Body.Html.Data).toContain('Zoe &amp; &quot;Sam&quot;');
  expect(Body.Text.Data).toContain(name);
  expect(Body.Text.Data).toContain(actor);
});

test('clock-out reminders identify the original Pacific punch and explain how to correct an earlier finish', () => {
  const { Subject, Body } = scheduleContent({
    kind: 'clockOut', name: 'Sam <Lee>', actor: 'Casey & Alex', start: Date.parse('2026-12-17T01:30Z'),
    reminderId: 'private-marker',
  }, 'https://app.example.org/time');
  expect(Subject.Data).toContain('Clock-out reminder');
  for (const { Data } of [Body.Text, Body.Html]) {
    expect(Data).toContain('Wednesday, December 16, 2026');
    expect(Data).toContain('5:30 PM PST');
    expect(Data).toContain('https://app.example.org/time');
    expect(Data).toContain('Sign in');
    expect(Data).toMatch(/admin.*correct/i);
    expect(Data).not.toContain('private-marker');
  }
  expect(Body.Text.Data).toContain('Hi Sam <Lee>,');
  expect(Body.Html.Data).toContain('Sam &lt;Lee&gt;');
  expect(Body.Html.Data).toContain('Casey &amp; Alex');
});
