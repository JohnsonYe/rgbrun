import type { Role } from './auth';

export const INVITE_HOURS = 24;

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const utf8 = (Data: string) => ({ Charset: 'UTF-8', Data });

export function invitationContent(name: string, email: string, role: Role, url: string) {
  const roleLabel = role[0].toUpperCase() + role.slice(1);
  const greeting = `Hi ${name},`;
  const intro = 'You’ve been invited to join the RGB Run team. Set a password to start using the staff app.';
  const expiry = `This link expires in ${INVITE_HOURS} hours and can only be used once.`;
  const footer = 'If you weren’t expecting this invitation, you can ignore this email.';
  const text = [
    greeting, intro, `Sign-in email: ${email}\nRole: ${roleLabel}`,
    `Accept invitation\n${url}`, expiry, footer,
  ].join('\n\n');

  // Keep layout and styles inline for email clients that strip external stylesheets.
  const html = `<!doctype html>
<html lang="en"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Join the RGB Run team</title>
</head>
<body style="margin:0;background:#f1f5fb;color:#152238;font:16px/1.55 Arial,sans-serif">
  <div style="display:none;max-height:0;overflow:hidden">Your ${roleLabel} invitation expires in ${INVITE_HOURS} hours.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f1f5fb">
    <tr><td align="center" style="padding:32px 12px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff"
        style="max-width:540px;border:1px solid #d9e1ed;border-radius:16px;overflow:hidden">
        <tr><td bgcolor="#101d3b" style="padding:22px 6%;color:#ffffff;font:bold 22px Arial,sans-serif">
          <span aria-hidden="true" style="letter-spacing:-2px"><span style="color:#ff5776">▰</span><span style="color:#2fdfae">▰</span><span style="color:#5b96ff">▰</span></span>&nbsp; RGB Run
        </td></tr>
        <tr><td style="padding:30px 6%;font:16px/1.55 Arial,sans-serif;color:#152238">
          <h1 style="margin:0 0 20px;font-size:26px;line-height:1.2">Join the RGB Run team</h1>
          <p style="margin:0 0 8px;overflow-wrap:anywhere">${escapeHtml(greeting)}</p>
          <p style="margin:0 0 22px">${intro}</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f4f7fb"
            style="border-radius:10px;font:15px/1.5 Arial,sans-serif">
            <tr><td style="padding:16px 18px 2px;color:#52647b">Sign-in email</td></tr>
            <tr><td style="padding:0 18px 12px;font-weight:bold;word-break:break-all">${escapeHtml(email)}</td></tr>
            <tr><td style="padding:0 18px 2px;color:#52647b">Role</td></tr>
            <tr><td style="padding:0 18px 16px;font-weight:bold">${roleLabel}</td></tr>
          </table>
          <p style="margin:24px 0 14px">
            <a href="${escapeHtml(url)}" style="display:inline-block;background:#1255cb;border:14px solid #1255cb;border-left-width:24px;border-right-width:24px;border-radius:9px;color:#ffffff;text-decoration:none;font:bold 16px/20px Arial,sans-serif">Accept invitation</a>
          </p>
          <p style="margin:0;color:#52647b;font-size:14px">${expiry}</p>
        </td></tr>
        <tr><td style="border-top:1px solid #e1e8f2;padding:18px 6%;color:#52647b;font:13px/1.5 Arial,sans-serif">${footer}</td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
  return {
    Subject: utf8('You’re invited to join RGB Run'),
    Body: { Text: utf8(text), Html: utf8(html) },
  };
}
