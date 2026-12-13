import { createTable, deleteTable } from './localDynamoBase';

export const describeLocal = process.env.DYNAMODB_LOCAL_PORT ? describe : describe.skip;

export function setupDynamo() {
  beforeAll(createTable, 15000);
  afterAll(deleteTable);
}
