import { describeLocal, setupDynamo } from './localDynamo';
import { createInventorySale, listInventory, manageInventory } from '../lambda/inventory';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { db, table, queryAll } from '../lambda/store';

describeLocal('inventory transactions against DynamoDB Local', () => {
  setupDynamo();

  test('only one cashier can sell the last item and a stale edit cannot restore it', async () => {
    const admin = 'manager@example.com';
    const { item } = await manageInventory(admin, 'POST', { name: 'Tea', category: 'DRINK', stock: 1, priceCents: 125 });
    // Existing inventory has no stored category and must still be sellable as snacks.
    const legacy = { id: '9e3673b6-3338-40a6-8e27-25cb31659a66', name: 'Chips', stock: 5, priceCents: 100, version: 1 };
    await db.send(new PutCommand({ TableName: table, Item: { ...legacy, PK: 'INVENTORY', SK: legacy.id } }));
    const other = { ...legacy, category: 'SNACK' };
    const body = {
      checkoutId: '853673b6-3338-40a6-8e27-25cb31659a66', salesType: 'INVENTORY', paymentType: 'CARD', items: [
        { id: item!.id, category: 'DRINK', quantity: 1, unitPriceCents: 99, reason: 'Staff discount' },
        { id: other.id, category: 'SNACK', quantity: 2, unitPriceCents: 100 },
      ],
    };

    const attempts = await Promise.allSettled([
      createInventorySale('a@example.com', body),
      createInventorySale('b@example.com', body),
    ]);
    const winners = attempts.filter(result => result.status === 'fulfilled');
    expect(winners).toHaveLength(1);
    if (winners[0].status !== 'fulfilled') throw new Error('Expected a sale');
    const { salesData } = winners[0].value;
    expect(salesData).toMatchObject({ totalAmount: 2.99, type: 'MIXED', quantity: 3,
      items: [{ category: 'DRINK' }, { category: 'SNACK' }] });
    expect(await queryAll(salesData.PK)).toEqual([salesData]);

    const checkouts = (await queryAll('AUDIT')).filter(event => event.action === 'sales.create');
    expect(checkouts).toEqual([expect.objectContaining({
      actor: salesData.createdBy, target: salesData.PK + '/' + salesData.SK,
      details: expect.objectContaining({ items: salesData.items, totalCents: 299, type: 'MIXED' }),
    })]);

    const { items } = await listInventory();
    expect(items).toEqual(expect.arrayContaining([
      { ...item, stock: 0, version: 2 }, { ...other, stock: 3, version: 2 },
    ]));
    await expect(manageInventory(admin, 'PUT', { ...item, stock: 5 })).rejects.toMatchObject({
      name: 'TransactionCanceledException',
    });
    await expect(manageInventory(admin, 'DELETE', { ...item })).rejects.toMatchObject({
      name: 'TransactionCanceledException',
    });
    await manageInventory(admin, 'PUT', { ...other, category: 'DRINK', stock: 8, version: 2 });
    await manageInventory(admin, 'DELETE', { ...item, version: 2 });
    expect((await listInventory()).items).toEqual([{ ...other, category: 'DRINK', stock: 8, version: 3 }]);
    expect(await queryAll(salesData.PK)).toEqual([salesData]);
  });
});

describeLocal('checkout retries', () => {
  setupDynamo();
  test('a retry after a lost response returns the same receipt, even when stock ran out', async () => {
    const email = 'staff@example.com';
    const { item } = await manageInventory(email, 'POST', { name: 'Corn', priceCents: 99, stock: 1 });
    const body = {
      checkoutId: '882906b2-a3b5-4030-ac84-0910d33ca101', salesType: 'SNACK', paymentType: 'CARD',
      items: [{ id: item!.id, quantity: 1, unitPriceCents: 99 }],
    };
    const sale = await createInventorySale(email, body);
    expect(await createInventorySale(email, body)).toEqual(sale);
    await expect(createInventorySale(email, { ...body, paymentType: 'CASH' })).rejects.toMatchObject({ status: 409 });
    expect(await queryAll(sale.salesData.PK)).toEqual([sale.salesData]);
    expect((await queryAll('AUDIT')).filter(e => e.action === 'sales.create')).toHaveLength(1);
  });

  test.each([
    { from: 'DRINK', to: 'SNACK' },
    { from: 'SNACK', to: 'DRINK' },
  ])('cancels the sale when a $from is reclassified as a $to between read and write', async ({ from, to }) => {
    const email = 'staff@example.com';
    const { item } = await manageInventory(email, 'POST', { name: 'Juice', category: from, priceCents: 199, stock: 2 });
    const changed = await manageInventory(email, 'PUT', { ...item, category: to });
    const body = {
      checkoutId: '882906b2-a3b5-4030-ac84-0910d33ca102', salesType: 'INVENTORY', paymentType: 'CASH',
      items: [{ id: item!.id, quantity: 1, category: from, unitPriceCents: 199 }],
    };
    // Replay the earlier read, then send the actual conditional write to DynamoDB.
    const send = jest.spyOn(db, 'send').mockResolvedValueOnce({ Responses: [{ Item: item }, {}] } as never);
    try {
      await expect(createInventorySale(email, body)).rejects.toMatchObject({ name: 'TransactionCanceledException' });
    } finally {
      send.mockRestore();
    }
    expect((await listInventory()).items).toContainEqual(changed.item);
    expect(await queryAll('CHECKOUT#' + email)).not.toContainEqual(expect.objectContaining({ SK: body.checkoutId }));
  });
});
