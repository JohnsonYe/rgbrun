import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { APIGatewayProxyEvent } from 'aws-lambda';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { GetCommand, TransactWriteCommand, TransactWriteCommandInput, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { auditWrite, db, HttpError, queryAll, table } from './store';

// Match the normalized owner without publishing their address in this public repository.
export function isRoot(email: string) {
  return digest(email) === (process.env.ROOT_EMAIL_HASH ?? '3dfc503304f7ed271cd0280f92dab7142de751e5e42b9fae2343dd430e1434e8');
}

export type Body = Record<string, unknown>;
export type Role = 'admin' | 'manager' | 'employee';

export function canManageStaffing(role: Role) {
  return role === 'admin' || role === 'manager';
}

export function staffRole(input: unknown): Role {
  if (input === 'admin' || input === 'manager' || input === 'employee') return input;
  throw new HttpError(400, 'Choose admin, manager or employee.');
}

type Account = {
  name?: string;
  email: string;
  role: Role;
  mustChangePassword: boolean;
  version: string;
  salt: string;
  passwordHash: string;
};
export type Actor = Omit<Account, 'salt' | 'passwordHash'> & { isRoot: boolean; sessionId: string };
type Writes = NonNullable<TransactWriteCommandInput['TransactItems']>;

export const accountKey = (email: string) => ({ PK: 'USER', SK: email });
const sessionKey = (sessionId: string) => ({ PK: 'SESSION', SK: sessionId });
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const now = () => Math.floor(Date.now() / 1000);
const expired = () => new HttpError(401, 'Session expired. Please sign in again.');
const invalidLogin = () => new HttpError(401, 'Incorrect email or password.');

export function publicUser({ name, email, role, mustChangePassword }: Pick<Account, 'name' | 'email' | 'role' | 'mustChangePassword'>) {
  return { name, email, role, mustChangePassword, isRoot: isRoot(email) };
}

export function staffName(input: unknown) {
  const name = typeof input === 'string' ? input.trim() : '';
  if (!name || name.length > 100 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)) {
    throw new HttpError(400, 'Enter a full name of up to 100 characters on one line.');
  }
  return name;
}

export function emailOf(input: unknown) {
  const email = typeof input === 'string' ? input.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new HttpError(400, 'Enter a valid email address.');
  }
  return email;
}

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key));
  });
}

export async function credentials(password: string) {
  const salt = randomBytes(16).toString('hex');
  const passwordHash = (await derive(password, salt)).toString('hex');
  return { version: randomUUID(), salt, passwordHash };
}

async function matches(account: Account, password: string) {
  return timingSafeEqual(await derive(password, account.salt), Buffer.from(account.passwordHash, 'hex'));
}

export async function getAccount(email: string) {
  const result = await db.send(new GetCommand({ TableName: table, Key: accountKey(email), ConsistentRead: true }));
  return result.Item as Account | undefined;
}

export function saveAccount(account: Account, version?: string) {
  return { Put: {
    TableName: table, Item: { ...accountKey(account.email), ...account },
    ...(version ? {
      ConditionExpression: '#v = :v',
      ExpressionAttributeNames: { '#v': 'version' },
      ExpressionAttributeValues: { ':v': version },
    } : { ConditionExpression: 'attribute_not_exists(PK)' }),
  } };
}

export function requireVersion({ email, version }: Pick<Account, 'email' | 'version'>) {
  return { ConditionCheck: {
    TableName: table, Key: accountKey(email), ConditionExpression: '#v = :v',
    ExpressionAttributeNames: { '#v': 'version' },
    ExpressionAttributeValues: { ':v': version },
  } };
}

export async function transact(TransactItems: Writes) {
  try {
    await db.send(new TransactWriteCommand({ TransactItems }));
  } catch (error) {
    if (error instanceof Error && error.name === 'TransactionCanceledException') {
      throw new HttpError(409, 'Account already exists or has changed. Please refresh and try again.');
    }
    throw error;
  }
}

export async function startSession(account: Account, action: string, writes: Writes) {
  const token = randomBytes(32).toString('base64url');
  const { email, version } = account;
  const item = { ...sessionKey(digest(token)), email, version, expiresAt: now() + 12 * 3600 };
  await transact([...writes, { Put: { TableName: table, Item: item } }, auditWrite(email, action, email)]);
  return { token, user: publicUser(account) };
}

// Count attempts atomically across Lambda instances. TTL removes old window records.
async function throttle(email: string) {
  const window = Math.floor(now() / 300);
  try {
    await db.send(new UpdateCommand({
      TableName: table,
      Key: { PK: 'LOGIN_LIMIT', SK: window + '#' + digest(email) },
      UpdateExpression: 'SET expiresAt = :expires ADD attempts :one',
      ConditionExpression: 'attribute_not_exists(attempts) OR attempts < :limit',
      ExpressionAttributeValues: { ':expires': (window + 1) * 300, ':one': 1, ':limit': 10 },
    }));
  } catch (error) {
    if (error instanceof Error && error.name === 'ConditionalCheckFailedException') {
      throw new HttpError(429, 'Too many sign-in attempts. Try again in five minutes.');
    }
    throw error;
  }
}

async function bootstrapRoot(email: string, password: string) {
  const { SecretString } = await new SecretsManagerClient().send(
    new GetSecretValueCommand({ SecretId: process.env.ROOT_SECRET_ARN }));
  if (!SecretString || !timingSafeEqual(Buffer.from(digest(SecretString)), Buffer.from(digest(password)))) {
    throw invalidLogin();
  }
  const root: Account = {
    email, role: 'admin', mustChangePassword: true, ...await credentials(password),
  };
  return startSession(root, 'login', [saveAccount(root)]);
}

export async function login({ email: input, password }: Body) {
  const email = emailOf(input);
  if (typeof password !== 'string' || !password || password.length > 128) {
    throw new HttpError(400, 'Enter your password.');
  }
  await throttle(email);
  const account = await getAccount(email);
  if (!account && isRoot(email)) return bootstrapRoot(email, password);
  if (!account || !await matches(account, password)) throw invalidLogin();
  return startSession(account, 'login', [requireVersion(account)]);
}

export async function authenticate({ headers }: Pick<APIGatewayProxyEvent, 'headers'>): Promise<Actor> {
  const header = Object.entries(headers ?? {}).find(([key]) => key.toLowerCase() === 'authorization')?.[1];
  const token = header?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i)?.[1];
  if (!token) throw expired();
  const sessionId = digest(token);
  const { Item } = await db.send(new GetCommand({
    TableName: table, Key: sessionKey(sessionId), ConsistentRead: true,
  }));
  if (!Item || !(Item.expiresAt > now())) throw expired();
  const account = await getAccount(Item.email);
  if (!account || account.version !== Item.version) throw expired();
  return { ...publicUser(account), version: account.version, sessionId };
}

export function validatePassword(newPassword: unknown): asserts newPassword is string {
  if (typeof newPassword !== 'string' || newPassword.length < 12 || newPassword.length > 128 ||
      !newPassword.trim() || newPassword === process.env.EMPLOYEE_INITIAL_PASSWORD) {
    throw new HttpError(400, 'Choose a new password with 12 to 128 characters, different from the initial password.');
  }
}

export async function changePassword(actor: Actor, { newPassword }: Body) {
  if (!actor.mustChangePassword) throw new HttpError(403, 'Password setup is already complete.');
  validatePassword(newPassword);
  const account = await getAccount(actor.email);
  if (!account || account.version !== actor.version) throw expired();
  if (await matches(account, newPassword)) throw new HttpError(400, 'Choose a different password.');
  const updated = { ...account, mustChangePassword: false, ...await credentials(newPassword) };
  return startSession(updated, 'password.change', [saveAccount(updated, actor.version)]);
}

export async function logout(actor: Actor) {
  await transact([
    { Delete: { TableName: table, Key: sessionKey(actor.sessionId) } },
    auditWrite(actor.email, 'logout', actor.email),
  ]);
  return { message: 'Signed out.' };
}

export async function listUsers() {
  const [accounts, pending] = await Promise.all([queryAll('USER'), queryAll('INVITE')]);
  const users = (accounts as Account[]).map(publicUser);
  const registered = new Set(users.map(user => user.email));
  const invitations = pending
    .filter(item => item.name && item.expiresAt > now() && !registered.has(item.SK))
    .map(({ name, SK, role }) => ({ name, email: SK, role }));
  return { users, invitations };
}

async function initialCredentials() {
  const password = process.env.EMPLOYEE_INITIAL_PASSWORD;
  if (!password || password.length > 128) throw new Error('Employee initial password is not configured.');
  return credentials(password);
}

export async function manageUser(actor: Actor, { action, email: input, role, name }: Body) {
  const email = emailOf(input);
  if (actor.role !== 'admin' || actor.mustChangePassword || isRoot(email) || actor.email === email) {
    throw new HttpError(403, 'You cannot change this account.');
  }
  if (action !== 'create' && action !== 'role' && action !== 'reset') {
    throw new HttpError(400, 'Choose a valid account action.');
  }
  const nextRole = action === 'role' ? staffRole(role) : undefined;
  const newName = action === 'create' ? staffName(name) : undefined;
  const existing = await getAccount(email);
  if (action === 'create' && existing) throw new HttpError(409, 'That email is already registered.');
  if (action !== 'create' && !existing) throw new HttpError(404, 'Account not found.');
  if (action === 'reset' && existing?.role !== 'employee') {
    throw new HttpError(403, 'Only employee passwords can be reset.');
  }
  if (action === 'role' && existing?.mustChangePassword) {
    throw new HttpError(409, 'The employee needs to finish password setup first.');
  }
  const account: Account = nextRole && existing
    ? { ...existing, role: nextRole, version: randomUUID() }
    : { email, name: newName ?? existing?.name, role: 'employee', mustChangePassword: true, ...await initialCredentials() };
  await transact([
    requireVersion(actor), saveAccount(account, existing?.version),
    auditWrite(actor.email, 'user.' + action, email, { role: account.role }),
  ]);
  return { user: publicUser(account) };
}
