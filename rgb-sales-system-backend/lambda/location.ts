import type { APIGatewayProxyEvent } from 'aws-lambda';
import type { Evidence, LocationFix } from './shifts';
import { HttpError } from './store';

// US Census address match for 2439 Park Ave, Tustin, CA 92782.
export const site = {
  address: '2439 Park Ave, Tustin, CA 92782',
  latitude: 33.699633, longitude: -117.828669,
  radiusMeters: 1609.344, maxAccuracyMeters: 200, maxAgeMs: 60000,
};

const rad = (degrees: number) => degrees * Math.PI / 180;
function distance(latitude: number, longitude: number) {
  const a = Math.sin(rad(latitude - site.latitude) / 2) ** 2 +
    Math.cos(rad(site.latitude)) * Math.cos(rad(latitude)) *
    Math.sin(rad(longitude - site.longitude) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(Math.min(1, a)));
}

export function locationFix(input: unknown): LocationFix {
  const { latitude, longitude, accuracy, timestamp } = (input || {}) as Partial<LocationFix>;
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
    throw new HttpError(400, 'Check your device location before clocking in.');
  }
  const age = Date.now() - timestamp;
  if (age > site.maxAgeMs || age < -10000) throw new HttpError(400, 'Check your location again and verify the time on your device.');
  if (typeof accuracy !== 'number' || !(accuracy > 0 && accuracy <= site.maxAccuracyMeters)) {
    throw new HttpError(400, 'Location is too approximate. Enable precise location and try again.');
  }
  const distanceMeters = distance(latitude, longitude);
  if (distanceMeters > site.radiusMeters + 1e-7) throw new HttpError(403, 'Clock in within 1 mile of RGB Run.');
  if (distanceMeters + accuracy > site.radiusMeters + 1e-7) {
    throw new HttpError(403, 'Location is too close to the boundary to verify. Move closer to RGB Run and try again.');
  }
  return { latitude, longitude, accuracy, timestamp, distanceMeters };
}

export function punchEvidence(event: APIGatewayProxyEvent): Evidence {
  const identity = event.requestContext?.identity;
  return {
    ip: identity?.sourceIp || 'Unavailable',
    userAgent: identity?.userAgent?.slice(0, 300) || 'Unavailable',
  };
}
