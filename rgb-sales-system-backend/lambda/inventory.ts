import { randomUUID, createHash } from 'node:crypto';
import { TransactGetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ISales, SnackLine } from './dao/salesTableDao';
import { PaymentType, SalesType } from './enum/salesEnum';
import { auditWrite, db, HttpError, queryAll, saleKey, table } from './store';

const inventoryKey = (id: string) => ({ PK: 'INVENTORY', SK: id });
type Body = Record<string, unknown>;

function itemId(value: unknown) {
  if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/.test(value)) {
    throw new HttpError(400, 'Select an inventory item.');
  }
  return value;
}

function integer(value: unknown, label: string, min = 0, max = 999999) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new HttpError(400, `${label} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

function text(value: unknown, max: number) {
  if (typeof value !== 'string' || value.length > max) {
    throw new HttpError(400, `Enter text up to ${max} characters.`);
  }
  return value.trim();
}

export async function listInventory() {
  const rows = await queryAll('INVENTORY');
  const items = rows.map(({ id, name, priceCents, stock, version }) => ({ id, name, priceCents, stock, version }));
  return { items: items.sort((a, b) => a.name.localeCompare(b.name)) };
}

// Every sale also increments version, preventing a stale stock count from undoing checkout.
export async function manageInventory(email: string, method: string, body: Body) {
  const creating = method === 'POST';
  const id = creating ? randomUUID() : itemId(body.id);
  const version = creating ? 0 : integer(body.version, 'Version', 1, Number.MAX_SAFE_INTEGER - 1);
  const condition = {
    ConditionExpression: '#v = :version',
    ExpressionAttributeNames: { '#v': 'version' },
    ExpressionAttributeValues: { ':version': version },
  };
  if (method === 'DELETE') {
    await db.send(new TransactWriteCommand({ TransactItems: [
      { Delete: { TableName: table, Key: inventoryKey(id), ...condition } },
      auditWrite(email, 'inventory.delete', id, { version }),
    ] }));
    return { id };
  }

  const name = text(body.name, 100);
  if (!name) throw new HttpError(400, 'Enter an item name.');
  const item = {
    id, name, version: version + 1,
    priceCents: integer(body.priceCents, 'Price in cents'),
    stock: integer(body.stock, 'Stock'),
  };
  await db.send(new TransactWriteCommand({ TransactItems: [
    { Put: {
      TableName: table, Item: { ...inventoryKey(id), ...item },
      ...(creating ? { ConditionExpression: 'attribute_not_exists(PK)' } : condition),
    } },
    auditWrite(email, creating ? 'inventory.create' : 'inventory.update', id, item),
  ] }));
  return { item };
}

function parseLines(items: unknown) {
  if (!Array.isArray(items) || !items.length || items.length > 50) {
    throw new HttpError(400, 'Select between 1 and 50 snacks.');
  }
  const lines = items.map(item => ({
    id: itemId(item?.id),
    quantity: integer(item.quantity, 'Quantity', 1),
    unitPriceCents: integer(item.unitPriceCents, 'Price in cents'),
    reason: text(item.reason ?? '', 500),
    name: item.name,
    priceCents: item.priceCents,
  }));
  if (new Set(lines.map(line => line.id)).size !== lines.length) {
    throw new HttpError(400, 'Select each snack once and adjust the quantity.');
  }
  return lines;
}

function priceLines(lines: ReturnType<typeof parseLines>, records: { Item?: Body }[]): SnackLine[] {
  return lines.map(({ id, quantity, unitPriceCents, reason, name, priceCents }, index) => {
    const item = records[index]?.Item;
    if (!item || typeof item.stock !== 'number' || typeof item.name !== 'string' ||
        typeof item.priceCents !== 'number' || item.stock < quantity ||
        (name !== undefined && name !== item.name) ||
        (priceCents !== undefined && priceCents !== item.priceCents)) {
      throw new HttpError(409, 'Inventory changed. Reopen the sale to refresh prices and stock.');
    }
    const override = item.priceCents !== unitPriceCents;
    if (override && !reason) throw new HttpError(400, 'Enter a reason for each price override.');
    return {
      id, name: item.name, quantity, priceCents: item.priceCents, unitPriceCents,
      ...(override && { reason }),
    };
  });
}

function deductStock(line: SnackLine) {
  return { Update: {
    TableName: table, Key: inventoryKey(line.id),
    UpdateExpression: 'SET #stock = #stock - :qty, #v = #v + :one',
    ConditionExpression: '#stock >= :qty AND priceCents = :price AND #name = :name',
    ExpressionAttributeNames: { '#stock': 'stock', '#v': 'version', '#name': 'name' },
    ExpressionAttributeValues: {
      ':qty': line.quantity, ':one': 1, ':price': line.priceCents, ':name': line.name,
    },
  } };
}

export async function createSnackSale(email: string, body: Body) {
  const { paymentType } = body;
  if (paymentType !== PaymentType.CARD && paymentType !== PaymentType.CASH) {
    throw new HttpError(400, 'Choose cash or card.');
  }
  const comment = text(body.comment ?? '', 1000);
  const lines = parseLines(body.items);
  const checkoutId = itemId(body.checkoutId);
  const receipt = { PK: 'CHECKOUT#' + email, SK: checkoutId };
  const fingerprint = createHash('sha256').update(JSON.stringify({ paymentType, comment, lines })).digest('hex');
  const { Responses = [] } = await db.send(new TransactGetCommand({
    TransactItems: [...lines.map(line => inventoryKey(line.id)), receipt]
      .map(Key => ({ Get: { TableName: table, Key } })),
  }));
  // Read the receipt before checking stock. The first attempt may have sold the last unit.
  const prior = Responses[lines.length]?.Item;
  if (prior) {
    if (prior.fingerprint !== fingerprint) throw new HttpError(409, 'This sale was already recorded. Check Today.');
    return { salesData: prior.salesData as ISales };
  }
  const items = priceLines(lines, Responses);
  const totalCents = items.reduce((sum, line) => sum + line.quantity * line.unitPriceCents, 0);
  const salesData: ISales = {
    ...saleKey(), type: SalesType.SNACK, paymentType, createdBy: email, items, comment,
    quantity: items.reduce((sum, line) => sum + line.quantity, 0),
    gameType: items.map(item => item.name).join(', '),
    totalAmount: totalCents / 100, discount: 0,
  };
  await db.send(new TransactWriteCommand({ TransactItems: [
    ...items.map(deductStock),
    { Put: {
      TableName: table, ConditionExpression: 'attribute_not_exists(PK)',
      Item: { ...receipt, fingerprint, salesData, expiresAt: Math.floor(Date.now() / 1000) + 86400 },
    } },
    { Put: { TableName: table, Item: salesData, ConditionExpression: 'attribute_not_exists(PK)' } },
    auditWrite(email, 'sales.create', salesData.PK + '/' + salesData.SK, {
      type: SalesType.SNACK, items, totalCents, paymentType,
    }),
  ] }));
  return { salesData };
}
