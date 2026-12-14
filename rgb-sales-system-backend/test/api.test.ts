import { APIGatewayProxyEvent } from 'aws-lambda';
import { handler } from '../lambda/api';

const request = (path: string, body: string | null = null) => {
  const [httpMethod, resource] = path.split(' ');
  return handler({ httpMethod, resource, headers: {}, body } as APIGatewayProxyEvent);
};

it.each(['GET /time', 'POST /time', 'PUT /time', 'GET /sales', 'POST /sales', 'PUT /sales', 'GET /party', 'POST /party', 'PUT /party',
  'GET /inventory', 'POST /inventory', 'PUT /inventory', 'DELETE /inventory',
  'GET /users', 'POST /users', 'GET /audit', 'POST /invite', 'GET /me', 'POST /password', 'POST /logout'])(
  'requires a session for %s', async route => {
    expect(await request(route)).toMatchObject({ statusCode: 401, headers: { 'Cache-Control': 'no-store' } });
  });

it.each(['[{}]', 'null', '1', 'bad json'])('rejects malformed input %s', async body => {
  expect((await request('POST /login', body)).statusCode).toBe(400);
});

it('limits the request body before parsing', async () => {
  expect((await request('POST /login', 'x'.repeat(64001))).statusCode).toBe(413);
});
