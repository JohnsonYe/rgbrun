import { describeLocal, setupDynamo } from './localDynamo';
import { createSnackSale, listInventory, manageInventory } from '../lambda/inventory';
import { queryAll } from '../lambda/store';

describeLocal('inventory transactions against DynamoDB Local', () => {
  setupDynamo();

  test('only one cashier can sell the last item and a stale edit cannot restore it', async () => {
    const admin = 'manager@example.com';
    const { item } = await manageInventory(admin, 'POST', { name: 'Popcorn', stock: 1, priceCents: 125 });
    const { item: other } = await manageInventory(admin, 'POST', { name: 'Chips', stock: 5, priceCents: 100 });
    const body = {
      checkoutId: '853673b6-3338-40a6-8e27-25cb31659a66', salesType: 'SNACK', paymentType: 'CARD', items: [
        { id: item!.id, quantity: 1, unitPriceCents: 99, reason: 'Staff discount' },
        { id: other!.id, quantity: 2, unitPriceCents: 100 },
      ],
    };

    const attempts = await Promise.allSettled([
      createSnackSale('a@example.com', body),
      createSnackSale('b@example.com', body),
    ]);
    const winners = attempts.filter(result => result.status === 'fulfilled');
    expect(winners).toHaveLength(1);
    if (winners[0].status !== 'fulfilled') throw new Error('Expected a sale');
    const { salesData } = winners[0].value;
    expect(salesData.totalAmount).toBe(2.99);
    expect(await queryAll(salesData.PK)).toEqual([salesData]);

    const checkouts = (await queryAll('AUDIT')).filter(event => event.action === 'sales.create');
    expect(checkouts).toEqual([expect.objectContaining({
      actor: salesData.createdBy, target: salesData.PK + '/' + salesData.SK,
      details: expect.objectContaining({ items: salesData.items, totalCents: 299 }),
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
    await manageInventory(admin, 'PUT', { ...other, stock: 8, version: 2 });
    await manageInventory(admin, 'DELETE', { ...item, version: 2 });
    expect((await listInventory()).items).toEqual([{ ...other, stock: 8, version: 3 }]);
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
    const sale = await createSnackSale(email, body);
    expect(await createSnackSale(email, body)).toEqual(sale);
    await expect(createSnackSale(email, { ...body, paymentType: 'CASH' })).rejects.toMatchObject({ status: 409 });
    expect(await queryAll(sale.salesData.PK)).toEqual([sale.salesData]);
    expect((await queryAll('AUDIT')).filter(e => e.action === 'sales.create')).toHaveLength(1);
  });
});
