import { APIGatewayProxyEvent } from 'aws-lambda';
import { handler } from '../lambda/api';
import { authenticate } from '../lambda/auth';
import { clockIn, clockOut, editShift } from '../lambda/shifts';
import { timeReport } from '../lambda/timeReport';
import { db } from '../lambda/store';
jest.mock('../lambda/auth', () => ({ ...jest.requireActual('../lambda/auth'), authenticate: jest.fn() }));
jest.mock('../lambda/shifts', () => ({ clockIn: jest.fn(), clockOut: jest.fn(), editShift: jest.fn() }));
jest.mock('../lambda/timeReport', () => ({ timeReport: jest.fn() }));

const actor = { email: 'sam@example.test', role: 'employee' as const, mustChangePassword: false,
  isRoot: false, version: 'v', sessionId: 'test' };
async function request(method: string, body: object = {}, scope = 'self') {
  const response = await handler({ httpMethod: method, resource: '/time', queryStringParameters: { scope },
    requestContext: { identity: { sourceIp: '192.0.2.3', userAgent: 'Test' } }, body: JSON.stringify(body),
  } as unknown as APIGatewayProxyEvent);
  return { code: response.statusCode, data: JSON.parse(response.body) };
}
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(authenticate).mockResolvedValue(actor);
});

it('guards the write before creating a shift and uses session identity', async () => {
  const location = { latitude: 33.699633, longitude: -117.828669, accuracy: 9, timestamp: Date.now() };
  expect((await request('POST', { action: 'in', location: { ...location, latitude: 34 } })).code).toBe(403);
  expect((await request('POST', { action: 'in' })).code).toBe(400);
  expect((await request('POST', { action: 'bad' })).code).toBe(400);
  expect(clockIn).not.toHaveBeenCalled();
  expect((await request('POST', { action: 'in', location, email: 'other@example.test', start: 1 })).code).toBe(200);
  expect(clockIn).toHaveBeenCalledWith(actor, { ip: '192.0.2.3', userAgent: 'Test', location: { ...location, distanceMeters: 0 } });
});
it('allows clock-out regardless of location and restricts changes to admins', async () => {
  expect((await request('POST', { action: 'out', id: 'a' })).code).toBe(200);
  expect(clockOut).toHaveBeenCalledWith(actor, 'a', { ip: '192.0.2.3', userAgent: 'Test' });
  expect((await request('PUT')).code).toBe(403);
  expect(editShift).not.toHaveBeenCalled();
  jest.mocked(authenticate).mockResolvedValue({ ...actor, role: 'admin' });
  expect((await request('PUT', { id: 'a' })).code).toBe(200);
  expect(editShift).toHaveBeenCalledWith(expect.objectContaining({ role: 'admin' }), { id: 'a' });
});
it('includes the site config and audits report access without collecting failed readings', async () => {
  const send = jest.spyOn(db, 'send').mockResolvedValue({} as never);
  try {
    const result = await request('GET');
    expect(result.data.site.radiusMeters).toBe(1609.344);
    expect(timeReport).toHaveBeenCalledWith(actor, { scope: 'self' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].input).toMatchObject({Item: {actor: actor.email, action: 'time.view'}});
  } finally { send.mockRestore(); }
});
