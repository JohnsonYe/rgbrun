import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { authenticate, canManageStaffing, changePassword, listUsers, login, logout, manageUser, publicUser } from './auth';
import { clockIn, clockOut, editShift, remindToClockOut } from './shifts';
import { locationFix, punchEvidence, site } from './location';
import { scheduleReport } from './scheduleReport';
import { changeSchedule } from './scheduleStore';
import { timeReport } from './timeReport';
import { invite, acceptInvite } from './invites';
import { createInventorySale, listInventory, manageInventory } from './inventory';
import { createParty, readRecords, updateRecord } from './records';
import { auditPage, auditWrite, db, HttpError } from './store';

function parseBody(raw: string | null): Record<string, unknown> {
  if (raw && Buffer.byteLength(raw) > 64000) throw new HttpError(413, 'Request too large.');
  try {
    const value = JSON.parse(raw || '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw new HttpError(400, 'Expected a JSON object.');
}

async function route(event: APIGatewayProxyEvent) {
  const { resource, httpMethod: method, queryStringParameters: query } = event;
  const path = method + ' ' + resource;
  const body = parseBody(event.body);
  if (path === 'POST /login') return login(body);
  if (path === 'POST /accept') return acceptInvite(body);
  const actor = await authenticate(event);
  const { email } = actor;
  if (path === 'POST /logout') return logout(actor);
  if (path === 'POST /password') return changePassword(actor, body);
  if (path === 'GET /me') return { user: publicUser(actor) };
  if (actor.mustChangePassword) throw new HttpError(403, 'Set your password first.');

  if (path === 'GET /schedule') {
    const report = await scheduleReport(actor, query?.first);
    return auditedRead(email, 'schedule', report, report.first);
  }
  if (path === 'POST /schedule') return changeSchedule(actor, body);
  if (path === 'GET /time') {
    const report = await timeReport(actor, query);
    return auditedRead(email, 'time', { ...report, site }, query?.scope === 'team' ? 'Team' : email);
  }
  if (path === 'POST /time') {
    if (body.action === 'remind') return remindToClockOut(actor, body);
    const evidence = punchEvidence(event);
    if (body.action === 'in') await clockIn(actor, { ...evidence, location: locationFix(body.location) });
    else if (body.action === 'out') await clockOut(actor, body.id, evidence);
    else throw new HttpError(400, 'Choose clock in or clock out.');
    return { saved: true };
  }
  if (resource === '/sales' || resource === '/party') {
    const kind = resource === '/sales' ? 'sales' : 'party';
    if (method === 'POST') {
      return kind === 'sales' ? createInventorySale(email, body) : createParty(email, body);
    }
    if (method === 'PUT') return updateRecord(kind, email, body);
    if (method === 'GET') {
      const data = await readRecords(kind, query?.fromDate, query?.toDate);
      return auditedRead(email, kind, data, [query?.fromDate, query?.toDate].filter(Boolean).join(' – '));
    }
  }
  if (path === 'GET /inventory') return auditedRead(email, 'inventory', await listInventory());
  if (resource === '/inventory' && ['POST', 'PUT', 'DELETE'].includes(method)) {
    if (!canManageStaffing(actor.role)) throw new HttpError(403, 'Manager or admin access required.');
    return manageInventory(email, method, body);
  }
  if (actor.role !== 'admin') throw new HttpError(403, 'Admin access required.');
  if (path === 'PUT /time') {
    await editShift(actor, body);
    return { saved: true };
  }
  if (path === 'POST /invite') return invite(actor, body);
  if (path === 'GET /users') return auditedRead(email, 'users', await listUsers());
  if (path === 'POST /users') return manageUser(actor, body);
  if (path === 'GET /audit') return auditedRead(email, 'audit', await auditPage(query?.cursor));
  throw new HttpError(404, 'Unknown route.');
}

async function auditedRead(email: string, resource: string, result: object, target = resource) {
  await db.send(new PutCommand(auditWrite(email, resource + '.view', target).Put));
  return result;
}

function response(statusCode: number, data: unknown) {
  return { statusCode, headers: {
    'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
  }, body: JSON.stringify(data) };
}

export async function handler(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  try {
    const created = event.httpMethod === 'POST' && ['/sales', '/party', '/inventory'].includes(event.resource);
    return response(created ? 201 : 200, await route(event));
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { message: error.message });
    if (error instanceof Error && error.name === 'TransactionCanceledException') {
      return response(409, { message: 'Record changed. Refresh and try again.' });
    }
    console.error('API request failed', event.resource, event.requestContext?.requestId, (error as Error)?.name);
    return response(500, { message: 'Unable to complete the request. Try again.' });
  }
}
