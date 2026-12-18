import type { Role } from './auth';

export const INVITE_HOURS = 24;

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const utf8 = (Data: string) => ({ Charset: 'UTF-8', Data });

export function invitationContent(name: string, email: string, role: Role, url: string) {
  const roleLabel = role[0].toUpperCase() + role.slice(1);
  return staffEmail({
    subject: 'You’re invited to join RGB Run', title: 'Join the RGB Run team',
    preview: `Your ${roleLabel} invitation expires in ${INVITE_HOURS} hours.`,
    name, intro: 'You’ve been invited to join the RGB Run team. Set a password to start using the staff app.',
    details: [{ label: 'Sign-in email', value: email }, { label: 'Role', value: roleLabel }],
    action: 'Accept invitation', url,
    note: `This link expires in ${INVITE_HOURS} hours and can only be used once.`,
    footer: 'If you weren’t expecting this invitation, you can ignore this email.',
  });
}

type StaffEmail = {
  subject: string; title: string; preview: string;
  name: string; intro: string; details: { label: string; value: string }[];
  action: string; url: string; note: string; footer: string;
};

export function staffEmail(message: StaffEmail) {
  const { subject, title, preview, name, intro, details, action, url, note, footer } = message;
  const greeting = `Hi ${name},`;
  const text = [
    greeting, intro, details.map(({ label, value }) => label + '\n' + value).join('\n\n'),
    `${action}\n${url}`, note, footer,
  ].join('\n\n');
  const rows = details.map(({ label, value }) => `
    <tr><td style="padding:12px 16px;border-bottom:1px solid #e1e8f2;overflow-wrap:anywhere">
      <div style="color:#445770">${escapeHtml(label)}</div>
      <strong style="color:#152238;word-break:break-word">${escapeHtml(value)}</strong>
    </td></tr>`).join('');

  // Keep layout and styles inline for email clients that strip external stylesheets.
  const html = `<!doctype html>
<html lang="en"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;background:#f1f5fb;color:#152238;font:16px/1.55 Arial,sans-serif">
  <div style="display:none;max-height:0;overflow:hidden">${escapeHtml(preview)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f1f5fb">
    <tr><td align="center" style="padding:32px 12px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff"
        style="max-width:540px;border:1px solid #d9e1ed;border-radius:16px;overflow:hidden">
        <tr><td bgcolor="#101d3b" style="padding:22px 6%;color:#ffffff;font:bold 22px Arial,sans-serif">
          <span aria-hidden="true" style="letter-spacing:-2px"><span style="color:#ff5776">▰</span><span style="color:#2fdfae">▰</span><span style="color:#5b96ff">▰</span></span>&nbsp; RGB Run
        </td></tr>
        <tr><td style="padding:30px 6%;font:16px/1.55 Arial,sans-serif;color:#152238">
          <h1 style="margin:0 0 20px;font-size:26px;line-height:1.2">${escapeHtml(title)}</h1>
          <p style="margin:0 0 8px;overflow-wrap:anywhere">${escapeHtml(greeting)}</p>
          <p style="margin:0 0 22px;overflow-wrap:anywhere">${escapeHtml(intro)}</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f4f7fb"
            style="border-radius:10px;font:15px/1.5 Arial,sans-serif">
            ${rows}
          </table>
          <p style="margin:24px 0 14px">
            <a href="${escapeHtml(url)}" style="display:inline-block;background:#1255cb;border:14px solid #1255cb;border-left-width:24px;border-right-width:24px;border-radius:9px;color:#ffffff;text-decoration:none;font:bold 16px/20px Arial,sans-serif">${escapeHtml(action)}</a>
          </p>
          <p style="margin:0;color:#52647b;font-size:14px">${escapeHtml(note)}</p>
        </td></tr>
        <tr><td style="border-top:1px solid #e1e8f2;padding:18px 6%;color:#52647b;font:13px/1.5 Arial,sans-serif">${escapeHtml(footer)}</td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
  return {
    Subject: utf8(subject),
    Body: { Text: utf8(text), Html: utf8(html) },
  };
}
