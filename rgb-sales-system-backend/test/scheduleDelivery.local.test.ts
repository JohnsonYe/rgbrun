import { describeLocal, setupDynamo } from './localDynamo';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { db, queryAll } from '../lambda/store';
import { queueNotice } from '../lambda/scheduleQueue';
import { handler } from '../lambda/scheduleDelivery';

const mockSend = jest.fn();
jest.mock('@aws-sdk/client-sesv2', () => ({
  ...jest.requireActual('@aws-sdk/client-sesv2'),
  SESv2Client: class { send = mockSend; },
}));

const email = 'alex@example.org';
const start = Date.parse('2099-03-04T03:00:00Z');
const notice = {
  kind: 'assigned' as const, actor: 'Morgan', name: 'Alex', shifts: [{ start, end: start + 7200000 }],
};
const outbox = () => queryAll('SCHEDULE_MAIL');
const enqueue = (recipient = email) => db.send(new PutCommand(queueNotice(recipient, notice).Put));

describeLocal('schedule mail delivery', () => {
  setupDynamo();
  beforeEach(() => {
    process.env.APP_URL = 'https://sales.example.org/rgb/';
    process.env.INVITE_FROM = 'team@example.org';
    mockSend.mockResolvedValue({ MessageId: 'test-id' });
  });
  afterEach(() => {
    mockSend.mockReset();
    jest.restoreAllMocks();
  });

  it.each([
    ['assigned', ''], ['open', '&open=1'], ['requested', '&requests=1'],
  ] as const)('delivers %s once with a Pacific date and the correct view', async (kind, suffix) => {
    await db.send(new PutCommand(queueNotice(email, { ...notice, kind }).Put));
    await Promise.all([handler(), handler()]);
    await handler();
    expect(mockSend).toHaveBeenCalledTimes(1);
    const message = mockSend.mock.calls[0][0].input;
    expect(message.FromEmailAddress).toBe('team@example.org');
    expect(message.Destination).toEqual({ ToAddresses: [email] });
    const url = 'https://sales.example.org/rgb/schedule?date=2099-03-03' + suffix;
    expect(message.Content.Simple.Body.Text.Data).toContain(url);
    expect(message.Content.Simple.Body.Html.Data).toContain(url.replace('&', '&amp;'));
    expect(await outbox()).toEqual([]);
  });

  it('retries only the failed address after its lease and keeps details out of logs', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const now = Date.now();
    const time = jest.spyOn(Date, 'now').mockReturnValue(now);
    mockSend.mockRejectedValueOnce(new Error('Invalid address ' + email));
    await enqueue();
    await enqueue('casey@example.org');
    await handler();
    await handler();
    expect(mockSend).toHaveBeenCalledTimes(2);
    const [failed] = await outbox();
    expect(failed.email).toEqual(mockSend.mock.calls[0][0].input.Destination.ToAddresses[0]);
    expect(JSON.stringify(log.mock.calls)).not.toContain(email);
    time.mockReturnValue(now + 61000);
    await handler();
    expect(mockSend).toHaveBeenCalledTimes(3);
    expect(mockSend.mock.calls[2][0].input.Destination.ToAddresses).toEqual([failed.email]);
    expect(await outbox()).toEqual([]);
  });

  it('prevents a later removal from overtaking a failed assignment for the same person', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const now = Date.now();
    const time = jest.spyOn(Date, 'now').mockReturnValue(now);
    mockSend.mockRejectedValueOnce(new Error('Rate limit'));
    await enqueue();
    time.mockReturnValue(now + 100);
    await db.send(new PutCommand(queueNotice(email, { ...notice, kind: 'removed' }).Put));
    await handler();
    await handler();
    expect(mockSend).toHaveBeenCalledTimes(1);
    time.mockReturnValue(now + 61000);
    await handler();
    expect(mockSend).toHaveBeenCalledTimes(3);
    expect(mockSend.mock.calls[2][0].input.Content.Simple.Body.Text.Data).toContain('no longer assigned');
    expect(await outbox()).toEqual([]);
  });

  it('stops after five failed attempts, without a link to an untrusted origin', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const now = Date.now();
    const time = jest.spyOn(Date, 'now');
    process.env.APP_URL = 'http://unsafe.example.org/';
    await enqueue();
    for (let minute = 0; minute < 6; minute++) {
      time.mockReturnValue(now + minute * 61000);
      await handler();
    }
    expect(mockSend).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(5);
    expect(await outbox()).toEqual([]);
  });

  it('records one private Activity entry after the last SES failure, including concurrent retries', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const recipient = 'failure@example.org';
    const failures = async () => (await queryAll('AUDIT')).filter(row => row.target === recipient);
    const now = Date.now();
    const time = jest.spyOn(Date, 'now').mockReturnValue(now);
    mockSend.mockRejectedValue(new Error('Sensitive provider response'));
    await enqueue(recipient);
    for (let minute = 0; minute < 4; minute++) {
      time.mockReturnValue(now + minute * 61000);
      await handler();
    }
    expect(await failures()).toEqual([]);
    time.mockReturnValue(now + 4 * 61000);
    await Promise.all([handler(), handler()]);
    time.mockReturnValue(now + 5 * 61000);
    await handler();
    expect(mockSend).toHaveBeenCalledTimes(5);
    expect(await outbox()).toEqual([]);
    const events = await failures();
    expect(events).toMatchObject([{
      actor: 'Schedule mailer', action: 'schedule.email.failed', target: recipient,
    }]);
    expect(events[0].details).toEqual({ kind: 'assigned' });
    expect(JSON.stringify(events)).not.toContain('Sensitive provider response');
  });

  it('audits stale notices without contacting SES, before storage cleanup', async () => {
    const recipient = 'expired@example.org';
    await enqueue(recipient);
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 86400000);
    await handler();
    expect(mockSend).not.toHaveBeenCalled();
    expect(await outbox()).toEqual([]);
    expect((await queryAll('AUDIT')).filter(row => row.target === recipient)).toMatchObject([{
      actor: 'Schedule mailer', action: 'schedule.email.failed', details: { kind: 'assigned' },
    }]);
  });
});
