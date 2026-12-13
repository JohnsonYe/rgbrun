import { randomBytes } from 'node:crypto';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import {
  accountKey, Actor, Body, credentials, digest, emailOf, now, requireVersion, isRoot,
  saveAccount, staffName, startSession, transact, validatePassword,
} from './auth';
import { auditWrite, db, HttpError, table } from './store';
import { invitationContent, INVITE_HOURS } from './invitationEmail';

const inviteKey = (email: string) => ({ PK: 'INVITE', SK: email });
const tokenKey = (hash: string) => ({ PK: 'INVITE_TOKEN', SK: hash });
const invalid = () => new HttpError(400, 'Invitation invalid or expired. Ask an admin to send a new one.');

function invitationMessage(name: string, email: string, role: 'admin' | 'employee', token: string) {
  const { INVITE_FROM, APP_URL } = process.env;
  const url = APP_URL && URL.canParse(APP_URL) ? new URL(APP_URL) : null;
  if (!INVITE_FROM || url?.protocol !== 'https:' || url.username || url.password || url.hash || url.search) {
    throw new HttpError(503, 'Email invitations are not configured. Contact your administrator.');
  }
  url.hash = 'invite=' + token;
  return new SendEmailCommand({
    FromEmailAddress: INVITE_FROM, Destination: { ToAddresses: [email] },
    Content: { Simple: invitationContent(name, email, role, url.href) },
  });
}

export async function invite(actor: Actor, { email: input, role, name: fullName }: Body) {
  const email = emailOf(input);
  if (actor.role !== 'admin' || actor.mustChangePassword || isRoot(email) || email === actor.email) {
    throw new HttpError(403, 'You cannot invite this account.');
  }
  if (role !== 'admin' && role !== 'employee') throw new HttpError(400, 'Choose admin or employee.');
  const name = staffName(fullName);
  const token = randomBytes(32).toString('base64url');
  const message = invitationMessage(name, email, role, token);
  const tokenHash = digest(token);
  const expiresAt = now() + INVITE_HOURS * 3600;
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
    { Put: { TableName: table, Item: { ...inviteKey(email), tokenHash, name, role, expiresAt } } },
    auditWrite(actor.email, 'user.invite', email, { role }),
  ]);
  return { name, email, role };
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
  if (isRoot(email) || !current.name || current.tokenHash !== tokenHash) throw invalid();
  const account = {
    email, name: current.name, role: current.role, mustChangePassword: false, ...await credentials(newPassword),
  };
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
