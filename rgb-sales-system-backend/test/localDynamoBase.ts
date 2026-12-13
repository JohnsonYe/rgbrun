import { randomUUID } from 'node:crypto';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';

// Import this module before the handlers so each suite gets an isolated local table.
const port = process.env.DYNAMODB_LOCAL_PORT;
const table = `SalesTest-${randomUUID()}`;
const endpoint = `http://127.0.0.1:${port}`;

if (port) {
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('DYNAMODB_LOCAL_PORT must be a local port number');
  }
  Object.assign(process.env, {
    AWS_REGION: 'us-west-1',
    AWS_ACCESS_KEY_ID: 'local',
    AWS_SECRET_ACCESS_KEY: 'local',
    AWS_ENDPOINT_URL_DYNAMODB: endpoint,
    TABLE_NAME: table,
  });
}

const db = new DynamoDBClient({ endpoint: port ? endpoint : undefined });

export async function createTable() {
  if (!port) throw new Error('Set DYNAMODB_LOCAL_PORT to run a local integration test.');
  await db.send(new CreateTableCommand({
    TableName: table,
    BillingMode: 'PAY_PER_REQUEST',
    KeySchema: [
      { AttributeName: 'PK', KeyType: 'HASH' },
      { AttributeName: 'SK', KeyType: 'RANGE' },
    ],
    AttributeDefinitions: [
      { AttributeName: 'PK', AttributeType: 'S' },
      { AttributeName: 'SK', AttributeType: 'S' },
    ],
  }));
}

export async function deleteTable() {
  if (!port) throw new Error('Set DYNAMODB_LOCAL_PORT to run a local integration test.');
  await db.send(new DeleteTableCommand({ TableName: table }));
  db.destroy();
}
