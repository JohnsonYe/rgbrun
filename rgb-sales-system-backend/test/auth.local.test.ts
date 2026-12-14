import { createHash, randomUUID } from 'node:crypto';
import { setupDynamo, describeLocal } from './localDynamo';
import { GetCommand, ScanCommand, DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { db, queryAll, table } from '../lambda/store';
import { authenticate, changePassword, listUsers, login, logout, manageUser, publicUser } from '../lambda/auth';

process.env.ROOT_EMAIL_HASH = createHash('sha256').update('root@example.org').digest('hex');

const bootstrap = randomUUID();
const mockSecret = jest.fn().mockResolvedValue({ SecretString: bootstrap });
jest.mock('@aws-sdk/client-secrets-manager', () => ({
  SecretsManagerClient: class { send = mockSecret; },
  GetSecretValueCommand: class {},
}));

const root = 'root@example.org';
const employee = 'employee@example.com';
const temporary = randomUUID();
const password = ' A' + randomUUID() + ' ';
const session = (token: string) =>
  authenticate({ headers: { authorization: 'Bearer ' + token } });

describeLocal('Accounts on DynamoDB', () => {
  setupDynamo();
  beforeEach(async () => {
    const { Items = [] } = await db.send(new ScanCommand({ TableName: table, ConsistentRead: true }));
    await Promise.all(Items.map(({ PK, SK }) =>
      db.send(new DeleteCommand({ TableName: table, Key: { PK, SK } }))));
    mockSecret.mockClear();
    process.env.EMPLOYEE_INITIAL_PASSWORD = temporary;
    process.env.ROOT_SECRET_ARN = 'test-secret';
  });

  afterEach(() => { jest.restoreAllMocks(); });

  async function initialize() {
    const first = await login({ email: root.toUpperCase(), password: bootstrap });
    expect(first.user).toEqual({ email: root, role: 'admin', isRoot: true, mustChangePassword: true });
    const result = await changePassword(await session(first.token), { newPassword: password });
    expect(result.user.mustChangePassword).toBe(false);
    await expect(session(first.token)).rejects.toMatchObject({ status: 401 });
    await expect(login({ email: root, password: bootstrap })).rejects.toMatchObject({ status: 401 });
    return session(result.token);
  }

  it('uses the bootstrap secret once and never exposes credentials or stores raw session tokens', async () => {
    await expect(login({ email: root, password: randomUUID() })).rejects.toMatchObject({ status: 401 });
    const actor = await initialize();
    expect(mockSecret).toHaveBeenCalledTimes(2);
    const { token, user } = await login({ email: root, password });
    const loggedIn = await session(token);
    expect(loggedIn.sessionId).not.toBe(token);
    expect(publicUser(actor)).toEqual(user);
    expect(await listUsers()).toEqual({ users: [user], invitations: [] });
    const { Item } = await db.send(new GetCommand({ TableName: table, Key: { PK: 'USER', SK: root } }));
    expect(JSON.stringify(Item)).not.toContain(password);
    await expect(changePassword(actor, { newPassword: randomUUID() })).rejects.toMatchObject({ status: 403 });
    await logout(loggedIn);
    await expect(session(token)).rejects.toMatchObject({ status: 401 });
  });

  it('protects root, normalizes emails, enforces setup before promotion and invalidates old sessions', async () => {
    const owner = await initialize();
    await manageUser(owner, { action: 'create', name: '  Sam Lee  ', email: '  ' + employee.toUpperCase(), role: 'admin' });
    await expect(manageUser(owner, { action: 'create', name: '  Sam Lee  ', email: employee })).rejects.toMatchObject({ status: 409 });
    const first = await login({ email: employee, password: temporary });
    const pending = await session(first.token);
    expect(first.user).toEqual({ name: 'Sam Lee', email: employee, role: 'employee', isRoot: false, mustChangePassword: true });
    const promote = { action: 'role', email: employee, role: 'admin' };
    await expect(manageUser(owner, promote)).rejects.toMatchObject({ status: 409 });
    await expect(changePassword(pending, { newPassword: temporary })).rejects.toMatchObject({ status: 400 });
    const second = await changePassword(pending, { newPassword: password });
    await expect(session(first.token)).rejects.toMatchObject({ status: 401 });
    for (const wrong of [password.trim(), password.toLowerCase(), temporary]) {
      await expect(login({ email: employee, password: wrong })).rejects.toMatchObject({ status: 401 });
    }
    await expect(manageUser(await session(second.token), promote)).rejects.toMatchObject({ status: 403 });
    const manager = await manageUser(owner, { ...promote, role: 'manager' });
    expect(manager.user.role).toBe('manager');
    await expect(session(second.token)).rejects.toMatchObject({ status: 401 });
    const managerLogin = await login({ email: employee, password });
    await expect(manageUser(await session(managerLogin.token), { ...promote, email: 'other@example.com' }))
      .rejects.toMatchObject({ status: 403 });
    await manageUser(owner, promote);
    await expect(session(managerLogin.token)).rejects.toMatchObject({ status: 401 });
    const adminLogin = await login({ email: employee, password });
    const admin = await session(adminLogin.token);
    expect(admin).toMatchObject({ name: 'Sam Lee', role: 'admin' });
    await expect(manageUser(owner, { action: 'reset', email: employee })).rejects.toMatchObject({ status: 403 });
    await expect(manageUser(admin, { action: 'role', email: root.toUpperCase(), role: 'employee' }))
      .rejects.toMatchObject({ status: 403 });
    await expect(manageUser(admin, { action: 'reset', email: root })).rejects.toMatchObject({ status: 403 });
    await manageUser(owner, { ...promote, role: 'employee' });
    await expect(session(adminLogin.token)).rejects.toMatchObject({ status: 401 });
    const beforeReset = await login({ email: employee, password });
    await manageUser(owner, { action: 'reset', email: employee });
    await expect(session(beforeReset.token)).rejects.toMatchObject({ status: 401 });
    await expect(login({ email: employee, password })).rejects.toMatchObject({ status: 401 });
    expect((await login({ email: employee, password: temporary })).user)
      .toMatchObject({ mustChangePassword: true, name: 'Sam Lee' });
    const events = await queryAll('AUDIT');
    expect(events).toContainEqual(expect.objectContaining({ actor: root, action: 'user.reset', target: employee }));
    expect(JSON.stringify(events)).not.toContain(temporary);
  }, 15000);

  it('sets the new password only once even for concurrent setup requests', async () => {
    const first = await login({ email: root, password: bootstrap });
    const pending = await session(first.token);
    const attempts = await Promise.allSettled([
      changePassword(pending, { newPassword: password }),
      changePassword(pending, { newPassword: password + '!' }),
    ]);
    expect(attempts.filter(a => a.status === 'fulfilled')).toHaveLength(1);
  });

  it('rejects expired sessions even before DynamoDB deletes the record', async () => {
    const start = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
    const { token } = await login({ email: root, password: bootstrap });
    const lifetime = 12 * 60 * 60 * 1000;
    clock.mockReturnValue(start + lifetime - 1000);
    await expect(session(token)).resolves.toMatchObject({ email: root });
    clock.mockReturnValue(start + lifetime);
    await expect(session(token)).rejects.toMatchObject({ status: 401 });
    expect(await queryAll('SESSION')).toHaveLength(1);
  });

  it('throttles repeated attempts under the same normalized email', async () => {
    const start = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
    for (let i = 0; i < 10; i++) {
      await expect(login({ email: employee, password })).rejects.toMatchObject({ status: 401 });
    }
    await expect(login({ email: employee.toUpperCase(), password })).rejects.toMatchObject({ status: 429 });
    clock.mockReturnValue(start + 300000);
    await expect(login({ email: employee, password })).rejects.toMatchObject({ status: 401 });
  });
});
