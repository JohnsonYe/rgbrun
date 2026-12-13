import { randomUUID } from 'node:crypto';
import { authenticate, changePassword, login, manageUser } from '../lambda/auth';
import { db } from '../lambda/store';

const actor = {
  email: 'owner@example.com', role: 'admin' as const, isRoot: false,
  mustChangePassword: false, version: '1', sessionId: 'test',
};

describe('account input validation', () => {
  const send = jest.spyOn(db, 'send');
  afterEach(() => jest.clearAllMocks());

  it.each(['', 'Basic wrong', 'Bearer short', 'Bearer ' + 'a'.repeat(44)])(
    'rejects malformed bearer headers: %s', async authorization => {
      await expect(authenticate({ headers: { authorization } }))
        .rejects.toMatchObject({ status: 401 });
      expect(send).not.toHaveBeenCalled();
    });

  it.each([null, {}, 'a b@example.com', 'no-domain@', 'a@@b.com', 'a'.repeat(250) + '@host.com'])(
    'rejects invalid email %p', async email => {
      await expect(login({ email, password: randomUUID() })).rejects.toMatchObject({ status: 400 });
      expect(send).not.toHaveBeenCalled();
    });

  it.each([null, {}, '', 'a'.repeat(129)])(
    'rejects invalid login password %p', async password => {
      await expect(login({ email: actor.email, password })).rejects.toMatchObject({ status: 400 });
      expect(send).not.toHaveBeenCalled();
    });

  it.each([null, {}, '', ' ', 'short', 'a'.repeat(129)])(
    'rejects invalid new password %p', async newPassword => {
      await expect(changePassword({ ...actor, mustChangePassword: true }, { newPassword }))
        .rejects.toMatchObject({ status: 400 });
      expect(send).not.toHaveBeenCalled();
    });

  it.each([{ action: 'delete' }, { action: 'role', role: 'root' }])(
    'rejects unknown management actions and roles', async input => {
      await expect(manageUser(actor, { email: 'employee@example.com', ...input }))
        .rejects.toMatchObject({ status: 400 });
      expect(send).not.toHaveBeenCalled();
    });
});
