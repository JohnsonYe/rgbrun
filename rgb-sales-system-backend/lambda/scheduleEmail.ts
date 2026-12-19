import { staffEmail } from './invitationEmail';

type ShiftTime = { start: number; end: number };

export type ScheduleNotice = {
  kind: 'assigned' | 'open' | 'claimed' | 'removed' | 'updated' | 'requested' | 'accepted' | 'declined' | 'cancelled';
  name: string;
  actor: string;
  shifts: ShiftTime[];
  other?: ShiftTime;
  previous?: ShiftTime;
};

export type MailNotice = ScheduleNotice | {
  kind: 'clockOut';
  name: string;
  actor: string;
  start: number;
  reminderId: string;
};

const timeZone = 'America/Los_Angeles';
const day = new Intl.DateTimeFormat('en-US', { timeZone, dateStyle: 'full' });
const shortDate = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' });
const clock = new Intl.DateTimeFormat('en-US', {
  timeZone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});

function detail({ start, end }: ShiftTime, who?: string) {
  const date = day.format(start);
  const until = date === day.format(end) ? '' : day.format(end) + ', ';
  return {
    label: who ? who + ' · ' + date : date,
    value: clock.format(start) + ' – ' + until + clock.format(end),
  };
}

function wording({ kind, actor, shifts, other }: ScheduleNotice) {
  const count = shifts.length;
  const request = other ? 'swap' : 'coverage';
  switch (kind) {
    case 'assigned': return {
      title: count === 1 ? 'New shift assigned' : `${count} new shifts assigned`,
      intro: `${actor} assigned you ${count === 1 ? 'a shift' : count + ' shifts'} at RGB Run.`,
    };
    case 'open': return {
      title: count === 1 ? 'Open shift available' : `${count} open shifts available`,
      intro: `${actor} posted ${count === 1 ? 'an open shift' : 'open shifts'}. Pick a time that works for you. Each shift goes to the first person to claim it.`,
      action: 'View open shifts',
    };
    case 'claimed': return {
      title: 'Open shift claimed', intro: `${actor} claimed the shift you posted. It’s now on their schedule.`,
    };
    case 'removed': return {
      title: 'Shift removed', intro: `${actor} updated the schedule. You’re no longer assigned to this shift.`,
    };
    case 'updated': return {
      title: 'Shift time changed', intro: `${actor} changed the hours for your shift.`, label: 'New time',
    };
    case 'requested': return {
      title: other ? 'Shift swap request' : 'Shift coverage request',
      intro: other ? `${actor} asked to swap shifts with you.` : `${actor} asked you to cover a shift.`,
      action: 'Review request', label: 'You would take', second: `${actor} would take`,
      note: `Sign in to accept or decline before ${other ? 'either' : 'the'} shift starts. The schedule changes only if you accept.`,
    };
    case 'accepted': return {
      title: other ? 'Shift swap accepted' : 'Your shift is covered',
      intro: `${actor} accepted your ${request} request. The schedule has been updated.`,
      label: `${actor} now works`, second: 'You now work',
    };
    case 'declined': return {
      title: 'Request declined', intro: `${actor} declined your ${request} request. Your schedule hasn’t changed.`,
      label: 'You still work', second: `${actor} still works`,
    };
    case 'cancelled': return {
      title: 'Request withdrawn', intro: `${actor} withdrew the ${request} request. Your schedule hasn’t changed.`,
      label: `${actor} still works`, second: 'You still work',
    };
  }
}

export function scheduleContent(notice: MailNotice, url: string) {
  if (notice.kind === 'clockOut') {
    return staffEmail({
      name: notice.name, title: 'Clock-out reminder', subject: 'RGB Run · Clock-out reminder',
      preview: 'Please check your time clock at RGB Run.',
      intro: notice.actor + ' noticed you’re still clocked in. Sign in to clock out when you finish work.',
      details: [{ label: 'Clocked in', value: day.format(notice.start) + ' at ' + clock.format(notice.start) }],
      action: 'Open time clock', url,
      note: 'If you finished earlier, ask an admin to correct your clock-out time. If you already clocked out, you can ignore this reminder.',
      footer: 'RGB Run · Tustin, CA · Times are shown in Pacific time.',
    });
  }
  const { title, intro, action, note, label, second } = wording(notice);
  const shifts = [...notice.shifts].sort((a, b) => a.start - b.start);
  const details = [
    ...shifts.map(shift => detail(shift, label)),
    ...(notice.other ? [detail(notice.other, second)] : []),
    ...(notice.previous ? [detail(notice.previous, 'Previous time')] : []),
  ];
  return staffEmail({
    name: notice.name, title, intro, details, url,
    subject: `RGB Run · ${title} · ${shortDate.format(shifts[0].start)}`,
    preview: intro, action: action ?? 'View schedule',
    note: note ?? 'Sign in to see the latest schedule.',
    footer: 'RGB Run · Tustin, CA · All shifts are shown in Pacific time.',
  });
}
