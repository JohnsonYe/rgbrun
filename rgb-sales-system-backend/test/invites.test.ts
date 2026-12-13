import { createHash, randomUUID } from 'node:crypto';
import { Actor } from '../lambda/auth';
import { acceptInvite, invite } from '../lambda/invites';

process.env.ROOT_EMAIL_HASH = createHash('sha256').update('root@example.org').digest('hex');

const actor: Actor = {
  email: 'owner@example.com', role: 'admin', mustChangePassword: false,
  isRoot: false, version: '1', sessionId: 'test',
};
const input = { email: 'staff@example.com', role: 'admin' };

it('limits invitations to active admins and protects the root identity', async () => {
  await expect(invite({ ...actor, role: 'employee' }, input)).rejects.toMatchObject({ status: 403 });
  await expect(invite({ ...actor, mustChangePassword: true }, input)).rejects.toMatchObject({ status: 403 });
  await expect(invite(actor, { ...input, email: 'ROOT@example.org' })).rejects.toMatchObject({ status: 403 });
  await expect(invite(actor, { ...input, role: 'root' })).rejects.toMatchObject({ status: 400 });
});

it.each(['', 'invalid', 'http://sales.example.com', 'https://user@example.com/'])(
  'rejects unsafe or incomplete delivery configuration %p', async url => {
    process.env.APP_URL = url;
    process.env.INVITE_FROM = 'sender@example.com';
    await expect(invite(actor, input)).rejects.toMatchObject({ status: 503 });
  });

it.each(['', 'short', null, 'a'.repeat(44)])('rejects malformed invitations', async token => {
  await expect(acceptInvite({ token, newPassword: randomUUID() })).rejects.toMatchObject({ status: 400 });
});
