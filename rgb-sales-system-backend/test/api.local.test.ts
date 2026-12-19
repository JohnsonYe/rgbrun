import { describeLocal, setupDynamo } from './localDynamo';
import { APIGatewayProxyEvent } from 'aws-lambda';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { handler } from '../lambda/api';
import { db, table, queryAll, saleKey } from '../lambda/store';
import { authenticate } from '../lambda/auth';

jest.mock('../lambda/auth', () => ({
  ...jest.requireActual('../lambda/auth'), authenticate: jest.fn(),
}));
const actor = {
  email: 'staff@example.com', role: 'employee' as const, mustChangePassword: false,
  isRoot: false, version: 'v', sessionId: 'hidden',
};
const auth = jest.mocked(authenticate);
const today = () => saleKey().PK.split('#')[1];
async function request(route: string, data: object = {}, fromDate = today()) {
  const [httpMethod, resource] = route.split(' ');
  const result = await handler({
    httpMethod, resource, body: JSON.stringify(data), queryStringParameters: { fromDate },
  } as unknown as APIGatewayProxyEvent);
  return { status: result.statusCode, ...JSON.parse(result.body) };
}

describeLocal('Sales API', () => {
  setupDynamo();
  beforeEach(() => { auth.mockResolvedValue(actor); });

  it.each(['GET /schedule', 'POST /schedule', 'GET /time', 'POST /time', 'PUT /time', 'GET /sales', 'POST /sales', 'PUT /sales', 'GET /party', 'POST /party', 'PUT /party',
    'GET /inventory', 'POST /inventory', 'PUT /inventory', 'DELETE /inventory',
    'GET /users', 'POST /users', 'POST /invite', 'GET /audit'])('blocks pending staff on %s', async route => {
    auth.mockResolvedValue({ ...actor, mustChangePassword: true });
    expect((await request(route)).status).toBe(403);
  });

  it.each(['PUT /time', 'POST /inventory', 'PUT /inventory', 'DELETE /inventory', 'GET /users', 'POST /users', 'POST /invite', 'GET /audit'])(
    'blocks employees on %s', async route => { expect((await request(route)).status).toBe(403); });

  it.each(['PUT /time', 'GET /users', 'POST /users', 'POST /invite', 'GET /audit'])(
    'blocks managers on %s', async route => {
      auth.mockResolvedValue({ ...actor, role: 'manager' });
      expect((await request(route)).status).toBe(403);
    });

  it('lets a manager create, update and remove stock with their identity in the audit log', async () => {
    auth.mockResolvedValue({ ...actor, role: 'manager' });
    const { item } = await request('POST /inventory', { name: 'Tea', category: 'DRINK', stock: 3, priceCents: 250 });
    expect(item).toMatchObject({ name: 'Tea', stock: 3, category: 'DRINK' });
    const { category, ...legacy } = item;
    expect((await request('PUT /inventory', legacy)).status).toBe(409);
    const updated = await request('PUT /inventory', { ...item, stock: 6 });
    expect(updated.item).toMatchObject({ stock: 6, category: 'DRINK' });
    expect(await request('DELETE /inventory', updated.item)).toMatchObject({ id: item.id });
    expect(await queryAll('AUDIT')).toContainEqual(expect.objectContaining({
      actor: actor.email, action: 'inventory.delete', target: item.id,
    }));
  });

  it('records an employee checkout and denies stale inventory changes', async () => {
    auth.mockResolvedValue({ ...actor, role: 'admin' });
    const payload = { name: 'Chocolate', stock: 2, priceCents: 175 };
    const { item } = await request('POST /inventory', payload);
    auth.mockResolvedValue(actor);
    expect((await request('GET /inventory')).items).toContainEqual(item);
    const body = { salesType: 'SNACK', checkoutId: '787d3108-a150-4a28-b055-83afa5266f08',
      paymentType: 'CASH', items: [{ id: item.id, quantity: 2, unitPriceCents: 175 }] };
    expect((await request('POST /sales', body)).salesData).toMatchObject({ totalAmount: 3.5, createdBy: actor.email });
    auth.mockResolvedValue({ ...actor, role: 'admin' });
    expect((await request('PUT /inventory', item)).status).toBe(409);
    expect((await request('GET /inventory')).items).toContainEqual({ ...item, version: 2, stock: 0 });
  });

  it('records drinks with stock and a per-line price override, ignoring client totals', async () => {
    auth.mockResolvedValue({ ...actor, role: 'manager' });
    const { item } = await request('POST /inventory', { name: 'Water', category: 'DRINK', stock: 3, priceCents: 100 });
    auth.mockResolvedValue(actor);
    const line = { id: item.id, quantity: 2, unitPriceCents: 75, category: 'DRINK' };
    const body = { salesType: 'INVENTORY', checkoutId: 'ccfd3108-a150-4a28-b055-83afa5266f09',
      paymentType: 'CARD', totalAmount: 0, createdBy: 'fake' };
    expect((await request('POST /sales', { ...body, items: [line] })).status).toBe(400);
    const { salesData } = await request('POST /sales', { ...body, items: [{ ...line, reason: 'Staff' }] });
    expect(salesData).toMatchObject({ type: 'DRINK', totalAmount: 1.5, createdBy: actor.email,
      items: [{ ...line, priceCents: 100, reason: 'Staff' }] });
    expect((await request('GET /inventory')).items).toContainEqual({ ...item, version: 2, stock: 1 });
  });

  it.each(['GAME', 'DRINK'])('rejects legacy %s checkouts but retains historical sale edits', async type => {
    const sale = { gameType: type === 'GAME' ? 'NORMAL' : '', paymentType: 'CASH',
      quantity: 2, totalAmount: 39.98, discount: 0, comment: '' };
    expect((await request('POST /sales', { ...sale, salesType: type })).status).toBe(400);
    const salesData = { ...saleKey(), ...sale, type };
    await db.send(new PutCommand({ TableName: table, Item: salesData }));
    const edit = await request('PUT /sales', { ...salesData, totalAmount: 0, score: '50', comment: 'Nice!' });
    expect(edit.updatedSalesData).toMatchObject({ totalAmount: 39.98, score: '50', updatedBy: actor.email });
    expect((await request('GET /sales')).data).toContainEqual(edit.updatedSalesData);
    expect((await request('GET /sales', {}, '2026-02-30')).status).toBe(400);
    expect((await request('PUT /sales', { PK: 'USER', SK: '1234567890' })).status).toBe(400);
    auth.mockResolvedValue({ ...actor, role: 'admin' });
    expect((await request('GET /audit')).events).toContainEqual(expect.objectContaining({
      actor: actor.email, action: 'sales.update', target: salesData.PK + '/' + salesData.SK,
    }));
  });

  it('keeps party bookings and payments separate from sales', async () => {
    const party = { eventDate: today(), eventTime: '14:00', endTime: '15:00', customerName: 'Jo',
      phoneNumber: '1234567890', emailAddress: 'jo@example.org', amount: '149', addOn30Minutes: 0,
      packageOption: { name: 'Game' }, comment: '' };
    const { salesData } = await request('POST /party', party);
    expect(salesData).toMatchObject({ createdBy: actor.email, amount: 149 });
    expect((await request('PUT /sales', salesData)).status).toBe(400);
    const edit = await request('PUT /party', { ...salesData, paidDeposit: true, paidCompleted: false });
    expect(edit.updatedSalesData.paidDeposit).toBe(true);
    expect((await request('GET /party')).data).toContainEqual(edit.updatedSalesData);
  });
});
