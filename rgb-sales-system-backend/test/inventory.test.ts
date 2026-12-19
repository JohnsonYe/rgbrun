import { createInventorySale, listInventory, manageInventory } from '../lambda/inventory';
import { db, HttpError, queryAll, table } from '../lambda/store';

jest.mock('../lambda/store', () => ({
  ...jest.requireActual('../lambda/store'),
  db: { send: jest.fn() },
  queryAll: jest.fn(),
}));

const email = 'cashier@example.com';
const snack = {
  id: '13b76f2a-3470-4521-af61-30b4acda3f10',
  name: 'Corn chips', priceCents: 155, stock: 3, version: 1,
};
const line = { id: snack.id, quantity: 2, unitPriceCents: 155 };
const sale = { checkoutId: 'd67774ee-648c-4f8c-943a-41385d975b06', items: [line], paymentType: 'CASH', salesType: 'SNACK' };
const send = db.send as jest.Mock;
beforeEach(() => jest.clearAllMocks());

describe('inventory', () => {
  test('lists item fields without returning storage keys', async () => {
    (queryAll as jest.Mock).mockResolvedValue([{ ...snack, PK: 'INVENTORY', SK: snack.id }]);
    expect(await listInventory()).toEqual({ items: [{ ...snack, category: 'SNACK' }] });
  });

  test('a new item gets a fresh ID and version, with its audit written atomically', async () => {
    const { item } = await manageInventory(email, 'POST', { ...snack, name: '  Chips ', version: 9 });
    expect(item).toEqual({ ...snack, id: expect.any(String), version: 1, name: 'Chips', category: 'SNACK' });
    expect(item?.id).not.toBe(snack.id);
    const [write, audit] = send.mock.calls[0][0].input.TransactItems;
    expect(write.Put).toMatchObject({
      TableName: table, Item: { ...item, SK: item?.id }, ConditionExpression: 'attribute_not_exists(PK)',
    });
    expect(audit.Put.Item).toBeDefined();
  });

  test.each([
    { category: 'GAME' }, { category: null }, { category: ['DRINK'] }, { name: '   ' }, { name: 'x'.repeat(101) }, { stock: -1 }, { stock: 1.2 }, { stock: 1_000_000 },
    { priceCents: '100' }, { priceCents: 1.1 }, { priceCents: -1 }, { priceCents: 1_000_000 },
  ])('rejects invalid catalog fields %j', async (patch) => {
    await expect(manageInventory(email, 'POST', { ...snack, ...patch })).rejects.toThrow(HttpError);
    expect(send).not.toHaveBeenCalled();
  });

  test.each([{ id: '' }, { id: [] }, { version: '1' }, { version: 0 }])(
    'rejects stale or ambiguous item references %j', async (patch) => {
      await expect(manageInventory(email, 'DELETE', { ...snack, ...patch })).rejects.toThrow(HttpError);
      expect(send).not.toHaveBeenCalled();
    });

  test('conditions updates and deletes on the version the admin saw', async () => {
    const { item } = await manageInventory(email, 'PUT', { ...snack, category: 'DRINK', stock: 0 });
    expect(item).toEqual({ ...snack, category: 'DRINK', stock: 0, version: 2 });
    await manageInventory(email, 'DELETE', snack);
    expect(send.mock.calls[0][0].input.TransactItems[0].Put.ExpressionAttributeValues).toEqual({ ':version': 1 });
    expect(send.mock.calls[1][0].input.TransactItems[0].Delete.ExpressionAttributeValues).toEqual({ ':version': 1 });
  });
});

describe('inventory checkout', () => {
  test.each([
    { salesType: 'GAME' }, { salesType: 'DRINK' }, { checkoutId: null }, { items: [] }, { items: null }, { items: [null] }, { items: [line, line] },
    { items: Array(51).fill(line) }, { paymentType: 'CRYPTO' }, { comment: 'x'.repeat(1001) },
    ...[{ id: null }, { category: 'MIXED' }, { category: null }, { quantity: 0 }, { quantity: 1.25 }, { quantity: -1 },
      { unitPriceCents: -1 }, { unitPriceCents: '10' }, { reason: ['sale'] }, { reason: 'x'.repeat(501) },
    ].map(patch => ({ items: [{ ...line, ...patch }] })),
  ])('rejects invalid cart %# before reading stock', async (patch) => {
    await expect(createInventorySale(email, { ...sale, ...patch })).rejects.toThrow(HttpError);
    expect(send).not.toHaveBeenCalled();
  });

  test.each([undefined, '', '   '])('a price override requires a reason (%p)', async reason => {
    send.mockResolvedValueOnce({ Responses: [{ Item: snack }] });
    await expect(createInventorySale(email, {
      ...sale, items: [{ ...line, unitPriceCents: 99, reason }],
    })).rejects.toThrow(/reason/i);
    expect(send).toHaveBeenCalledTimes(1);
  });

  test.each([undefined, { ...snack, stock: 1 }])('rejects missing or insufficient stock', async item => {
    send.mockResolvedValueOnce({ Responses: [{ Item: item }] });
    await expect(createInventorySale(email, sale)).rejects.toThrow(HttpError);
    expect(send).toHaveBeenCalledTimes(1);
  });

  test.each([{ name: 'Original name' }, { priceCents: 200 }, { category: 'DRINK' }])(
    'prompts to reload when the selected item changed %j', async patch => {
      send.mockResolvedValueOnce({ Responses: [{ Item: snack }] });
      await expect(createInventorySale(email, { ...sale, items: [{ ...line, ...patch }] }))
        .rejects.toMatchObject({ status: 409 });
      expect(send).toHaveBeenCalledTimes(1);
    });

  test('recalculates quantity and totals and records each original price and override', async () => {
    const candy = { ...snack, id: '12345678-abcd-4b2a-9012-123456789abc', name: 'Candy', priceCents: 120 };
    send.mockResolvedValueOnce({ Responses: [{ Item: snack }, { Item: candy }] });
    const { salesData } = await createInventorySale(email, {
      ...sale,
      createdBy: 'spoof@example.com', totalAmount: 0, quantity: 0,
      items: [line, { id: candy.id, quantity: 3, unitPriceCents: 99, reason: ' Bundle ' }],
    });
    expect(salesData).toMatchObject({
      createdBy: email, quantity: 5, totalAmount: 6.07, type: 'SNACK',
      items: [
        { ...line, name: snack.name, priceCents: 155, category: 'SNACK' },
        { id: candy.id, quantity: 3, unitPriceCents: 99, reason: 'Bundle', name: candy.name, priceCents: 120 },
      ],
    });
    const writes = send.mock.calls[1][0].input.TransactItems;
    expect(writes.filter((write: any) => write.Update)).toHaveLength(2);
    expect(writes.filter((write: any) => write.Put)).toHaveLength(3);
  });
});
