import { describeLocal, setupDynamo } from './localDynamo';
import { APIGatewayProxyEvent } from 'aws-lambda';
import { handler } from '../lambda/api';
import { queryAll, saleKey } from '../lambda/store';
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
    const { item } = await request('POST /inventory', { name: 'Tea', stock: 3, priceCents: 250 });
    expect(item).toMatchObject({ name: 'Tea', stock: 3 });
    const updated = await request('PUT /inventory', { ...item, stock: 6 });
    expect(updated.item.stock).toBe(6);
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
    expect((await request('GET /inventory')).items[0].stock).toBe(0);
  });

  it('attributes sales and edits to the session and keeps the original amount', async () => {
    const sale = { salesType: 'GAME', gameType: 'NORMAL', paymentType: 'CASH',
      quantity: 2, totalAmount: 39.98, discount: 0, comment: '', createdBy: 'fake' };
    const { salesData } = await request('POST /sales', sale);
    expect(salesData.createdBy).toBe(actor.email);
    const edit = await request('PUT /sales', { ...salesData, totalAmount: 0, score: '50', comment: 'Nice!' });
    expect(edit.updatedSalesData).toMatchObject({ totalAmount: 39.98, score: '50', updatedBy: actor.email });
    expect((await request('GET /sales')).data).toContainEqual(edit.updatedSalesData);
    expect((await request('GET /sales', {}, '2026-02-30')).status).toBe(400);
    expect((await request('PUT /sales', { PK: 'USER', SK: '1234567890' })).status).toBe(400);
    expect((await request('POST /sales', { ...sale, quantity: -1 })).status).toBe(400);
    expect((await request('POST /sales', { ...sale, salesType: 'DRINK', gameType: '' })).status).toBe(201);
    const log = await queryAll('AUDIT');
    expect(log).toEqual(expect.arrayContaining([expect.objectContaining({ actor: actor.email, action: 'sales.update' })]));
    auth.mockResolvedValue({ ...actor, role: 'admin' });
    expect((await request('GET /audit')).events.length).toBeGreaterThanOrEqual(3);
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
