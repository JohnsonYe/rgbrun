import { locationFix, punchEvidence, site } from '../lambda/location';
import { APIGatewayProxyEvent } from 'aws-lambda';

const timestamp = Date.now();
const fix = { latitude: 33.699633, longitude: -117.828669, accuracy: 12, timestamp };
const north = (meters: number) => ({ ...fix, latitude: fix.latitude + meters * 180 / Math.PI / 6371008.8 });

it('accepts precise fixes through the inclusive one-mile boundary', () => {
  expect(site.radiusMeters).toBe(1609.344);
  expect(locationFix(fix).distanceMeters).toBeCloseTo(0);
  expect(locationFix(north(1597.344)).distanceMeters).toBeCloseTo(1597.344);
  expect(() => locationFix(north(1597.345))).toThrow(/too close to the boundary/);
  expect(() => locationFix({ ...north(1600), accuracy: 200 })).toThrow(/too close to the boundary/);
  expect(() => locationFix(north(1609.345))).toThrow(/1 mile/);
  expect(() => locationFix({ ...north(2000), distanceMeters: 0 })).toThrow(/1 mile/);
});

it.each([null, {}, false, { ...fix, latitude: '33' }, { ...fix, latitude: 91 },
  { ...fix, longitude: -181 }, { ...fix, accuracy: 0 }, { ...fix, accuracy: 201 },
  { ...fix, timestamp: timestamp - 61000 }, { ...fix, timestamp: timestamp + 60000 },
  { ...fix, accuracy: NaN }])('rejects stale, malformed or imprecise device readings', bad => {
  expect(() => locationFix(bad)).toThrow();
});

it('takes network details from the gateway and ignores caller-supplied forwarding headers', () => {
  const event = { requestContext: { identity: { sourceIp: '192.0.2.1', userAgent: 'Mobile test' } },
    headers: { 'x-forwarded-for': '192.0.2.2' } } as unknown as APIGatewayProxyEvent;
  expect(punchEvidence(event)).toEqual({ ip: '192.0.2.1', userAgent: 'Mobile test' });
  expect(punchEvidence({} as APIGatewayProxyEvent)).toEqual({ ip: 'Unavailable', userAgent: 'Unavailable' });
});
