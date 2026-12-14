import { randomUUID } from 'node:crypto';
import { describeLocal, setupDynamo } from './localDynamo';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { Actor, authenticate, listUsers, login, manageUser } from '../lambda/auth';
import { acceptInvite, invite } from '../lambda/invites';
import { db, queryAll, table } from '../lambda/store';

const mockSend = jest.fn();
jest.mock('@aws-sdk/client-sesv2', () => ({
  ...jest.requireActual('@aws-sdk/client-sesv2'),
  SESv2Client: class { send = mockSend; },
}));

const owner: Actor = {
  email: 'owner@example.com', role: 'admin', mustChangePassword: false,
  isRoot: false, version: 'v1', sessionId: 'test',
};
const name = 'Zoë 李';
const newPassword = randomUUID();
const lastMessage = () => mockSend.mock.calls[mockSend.mock.calls.length - 1][0].input;
const lastToken = () => lastMessage().Content.Simple.Body.Text.Data.match(/#invite=([A-Za-z0-9_-]{43})/)[1];

describeLocal('Staff invitations', () => {
  setupDynamo();
  beforeAll(async () => {
    process.env.EMPLOYEE_INITIAL_PASSWORD = randomUUID();
    process.env.APP_URL = 'https://sales.example.com/rgbrun/';
    process.env.INVITE_FROM = 'noreply@example.com';
    await db.send(new PutCommand({ TableName: table, Item: { PK: 'USER', SK: owner.email, ...owner } }));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    mockSend.mockReset();
  });

  it.each([
    ['admin', 'Admin'], ['manager', 'Manager'], ['employee', 'Employee'],
  ])('invites and activates a %s without temporary access', async (role, label) => {
    const email = role + '@example.com';
    const result = await invite(owner, { name: '  ' + name + '  ', email: email.toUpperCase(), role });
    expect(result).toEqual({ name, email, role });
    expect(await listUsers()).toMatchObject({ invitations: [{ name, email, role }] });
    const token = lastToken();
    expect(lastMessage()).toMatchObject({
      Destination: { ToAddresses: [email] }, FromEmailAddress: process.env.INVITE_FROM,
    });
    const { Html, Text } = lastMessage().Content.Simple.Body;
    const url = process.env.APP_URL + '#invite=' + token;
    for (const part of [Html, Text]) {
      expect(part.Charset).toBe('UTF-8');
      expect(part.Data).toContain(name);
      expect(part.Data).toContain(email);
      expect(part.Data).toContain(label);
      expect(part.Data).toContain('24 hours');
      expect(part.Data).toContain(url);
    }
    expect(Html.Data).toContain('href="' + url + '"');
    expect(JSON.stringify(await queryAll('INVITE'))).not.toContain(token);
    expect(JSON.stringify(await queryAll('INVITE_TOKEN'))).not.toContain(token);
    await expect(login({ email, password: process.env.EMPLOYEE_INITIAL_PASSWORD })).rejects.toMatchObject({ status: 401 });
    for (const password of [process.env.EMPLOYEE_INITIAL_PASSWORD, 'short']) {
      await expect(acceptInvite({ token, newPassword: password })).rejects.toMatchObject({ status: 400 });
    }
    const resultLogin = await acceptInvite({ token, newPassword, name: 'Ignored', role: 'admin', email: owner.email });
    expect(await listUsers()).toMatchObject({ invitations: [] });
    expect((await listUsers()).users).toContainEqual(resultLogin.user);
    expect(resultLogin.user).toEqual({ name, email, role, mustChangePassword: false, isRoot: false });
    const actor = await authenticate({ headers: { Authorization: 'Bearer ' + resultLogin.token } });
    expect(actor).toMatchObject(resultLogin.user);
    expect((await login({ email, password: newPassword })).user).toEqual(resultLogin.user);
    await expect(acceptInvite({ token, newPassword })).rejects.toMatchObject({ status: 400 });
    await expect(invite(owner, { name, email, role })).rejects.toMatchObject({ status: 409 });
    expect(mockSend).toHaveBeenCalledTimes(1);
    const events = await queryAll('AUDIT');
    expect(events).toContainEqual(expect.objectContaining({ actor: owner.email, action: 'user.invite', target: email }));
    expect(events).toContainEqual(expect.objectContaining({ actor: email, action: 'invite.accept', target: email }));
    expect(JSON.stringify(events)).not.toContain(token);
  });

  it('invalidates previous links on resend and accepts only once under concurrent submissions', async () => {
    const email = 'new@example.com';
    await invite(owner, { name, email, role: 'admin' });
    const previous = lastToken();
    await invite(owner, { name, email: email.toUpperCase(), role: 'employee' });
    const token = lastToken();
    await expect(acceptInvite({ token: previous, newPassword })).rejects.toMatchObject({ status: 400 });
    const results = await Promise.allSettled([
      acceptInvite({ token, newPassword }), acceptInvite({ token, newPassword }),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect((await login({ email, password: newPassword })).user.role).toBe('employee');
  });

  it('escapes personalized HTML while keeping the plain text readable', async () => {
    const fullName = "Jo <Lee> & O'Neil";
    await invite(owner, { name: fullName, email: 'jo&lee@example.com', role: 'admin' });
    const { Html, Text } = lastMessage().Content.Simple.Body;
    expect(Html.Data).toContain('Jo &lt;Lee&gt; &amp; O&#39;Neil');
    expect(Html.Data).toContain('jo&amp;lee@example.com');
    expect(Text.Data).toContain(fullName);
    expect(Html.Data).not.toContain(fullName);
  });

  it('accepts an invitation just before the deadline', async () => {
    const start = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
    await invite(owner, { name, email: 'valid@example.com', role: 'employee' });
    clock.mockReturnValue(start + 24 * 3600000 - 1000);
    expect((await acceptInvite({ token: lastToken(), newPassword })).user).toMatchObject({ name });
  });

  it('rejects links exactly 24 hours after issue, before physical cleanup', async () => {
    const start = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
    await invite(owner, { name, email: 'expired@example.com', role: 'employee' });
    clock.mockReturnValue(start + 24 * 3600000);
    expect(await listUsers()).toMatchObject({ invitations: expect.not.arrayContaining([expect.objectContaining({ email: 'expired@example.com' })]) });
    await expect(acceptInvite({ token: lastToken(), newPassword })).rejects.toMatchObject({ status: 400 });
  });

  it('keeps an employee account created while a link was outstanding', async () => {
    const email = 'fallback@example.com';
    await invite(owner, { name, email, role: 'admin' });
    await manageUser(owner, { action: 'create', name, email });
    await expect(acceptInvite({ token: lastToken(), newPassword })).rejects.toMatchObject({ status: 409 });
    expect(await listUsers()).toMatchObject({ invitations: expect.not.arrayContaining([expect.objectContaining({ email })]) });
    const result = await login({ email, password: process.env.EMPLOYEE_INITIAL_PASSWORD });
    expect(result.user).toMatchObject({ role: 'employee', mustChangePassword: true });
  });

  it('keeps the last delivered link usable when the resend fails', async () => {
    const input = { name, email: 'resend@example.com', role: 'employee' };
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await invite(owner, input);
    const original = lastToken();
    mockSend.mockRejectedValueOnce(new Error('Offline'));
    await expect(invite(owner, { ...input, role: 'admin' })).rejects.toMatchObject({ status: 502 });
    await expect(acceptInvite({ token: lastToken(), newPassword })).rejects.toMatchObject({ status: 400 });
    expect((await acceptInvite({ token: original, newPassword })).user.role).toBe('employee');
  });

  it('reports delivery failure without leaking the link and allows retry', async () => {
    const input = { name, email: 'delivery@example.com', role: 'employee' };
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockSend.mockRejectedValueOnce(new Error('SES rejected this address'));
    await expect(invite(owner, input)).rejects.toMatchObject({ status: 502 });
    expect(log).toHaveBeenCalledWith('Unable to send invitation', 'Error');
    await expect(acceptInvite({ token: lastToken(), newPassword })).rejects.toMatchObject({ status: 400 });
    await expect(invite(owner, input)).resolves.toEqual(input);
  });
});
