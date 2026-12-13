import { randomBytes } from 'node:crypto';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import {
  accountKey, Actor, Body, credentials, digest, emailOf, now, requireVersion, isRoot,
  saveAccount, startSession, transact, validatePassword,
} from './auth';
import { auditWrite, db, HttpError, table } from './store';

const inviteKey = (email: string) => ({ PK: 'INVITE', SK: email });
const tokenKey = (hash: string) => ({ PK: 'INVITE_TOKEN', SK: hash });
const invalid = () => new HttpError(400, 'Invitation invalid or expired. Ask an admin to send a new one.');

function invitationMessage(email: string, role: string, token: string) {
  const { INVITE_FROM, APP_URL } = process.env;
  const url = APP_URL && URL.canParse(APP_URL) ? new URL(APP_URL) : null;
  if (!INVITE_FROM || url?.protocol !== 'https:' || url.username || url.password || url.hash || url.search) {
    throw new HttpError(503, 'Email invitations are not configured. Contact your administrator.');
  }
  url.hash = 'invite=' + token;
  const text = [
    'You have been invited to RGB Run Sales as an ' + role + '.',
    'Set your password using this link within 48 hours:',
    url.href,
    'Only use the link if you expected this invitation. Do not forward this email.',
  ].join('\n\n');
  return new SendEmailCommand({
    FromEmailAddress: INVITE_FROM, Destination: { ToAddresses: [email] },
    Content: { Simple: {
      Subject: { Data: 'Set up your RGB Run Sales account' },
      Body: { Text: { Data: text } },
    } },
  });
}

export async function invite(actor: Actor, { email: input, role }: Body) {
  const email = emailOf(input);
  if (actor.role !== 'admin' || actor.mustChangePassword || isRoot(email) || email === actor.email) {
    throw new HttpError(403, 'You cannot invite this account.');
  }
  if (role !== 'admin' && role !== 'employee') throw new HttpError(400, 'Choose admin or employee.');
  const token = randomBytes(32).toString('base64url');
  const message = invitationMessage(email, role, token);
  const tokenHash = digest(token);
  const expiresAt = now() + 48 * 3600;
  const canInvite = [
    requireVersion(actor),
    { ConditionCheck: { TableName: table, Key: accountKey(email), ConditionExpression: 'attribute_not_exists(PK)' } },
  ];
  // Leave any previously delivered link active until SES accepts its replacement.
  await transact([
    ...canInvite,
    { Put: { TableName: table, Item: { ...tokenKey(tokenHash), email, expiresAt } } },
  ]);
  try {
    await new SESv2Client().send(message);
  } catch (error) {
    console.error('Unable to send invitation', (error as Error)?.name);
    // Invalidate just this send, even if another admin has since re-invited the address.
    await transact([
      { Delete: { TableName: table, Key: tokenKey(tokenHash) } },
      auditWrite(actor.email, 'invite.failed', email),
    ]);
    throw new HttpError(502, 'Could not send the invitation. Check the email address and try again.');
  }
  await transact([
    ...canInvite,
    { Put: { TableName: table, Item: { ...inviteKey(email), tokenHash, role, expiresAt } } },
    auditWrite(actor.email, 'user.invite', email, { role }),
  ]);
  return { email, role };
}

async function read(key: { PK: string; SK: string }) {
  const { Item } = await db.send(new GetCommand({ TableName: table, Key: key, ConsistentRead: true }));
  if (!Item || !(Item.expiresAt > now())) throw invalid();
  return Item;
}

export async function acceptInvite({ token, newPassword }: Body) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw invalid();
  validatePassword(newPassword);
  const tokenHash = digest(token);
  const { email } = await read(tokenKey(tokenHash));
  const current = await read(inviteKey(email));
  if (isRoot(email) || current.tokenHash !== tokenHash) throw invalid();
  const account = { email, role: current.role, mustChangePassword: false, ...await credentials(newPassword) };
  return startSession(account, 'invite.accept', [
    saveAccount(account),
    { Delete: {
      TableName: table, Key: inviteKey(email),
      ConditionExpression: 'tokenHash = :hash AND expiresAt > :now',
      ExpressionAttributeValues: { ':hash': tokenHash, ':now': now() },
    } },
    { Delete: { TableName: table, Key: tokenKey(tokenHash), ConditionExpression: 'attribute_exists(PK)' } },
  ]);
}
