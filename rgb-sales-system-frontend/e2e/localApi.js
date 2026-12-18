const { test: base } = require("@playwright/test");
const { randomUUID, createHash } = require("node:crypto");
const { createRequire } = require("node:module");
const { mock } = require("node:test");
const { createTable, deleteTable } = require("../../rgb-sales-system-backend/test/localDynamoBase.ts");

// Send every API call through the same Lambda entry point, with an isolated
// DynamoDB Local table. Keep the browser and AWS clients on loopback.
async function credentials({ context, baseURL }, use) {
  if (!process.env.DYNAMODB_LOCAL_PORT) throw new Error("Start DynamoDB Local and set DYNAMODB_LOCAL_PORT.");
  const rootInitial = randomUUID();
  const employeeInitial = randomUUID();
  const backend = createRequire(require.resolve("../../rgb-sales-system-backend/package.json"));
  const { SecretsManagerClient } = backend("@aws-sdk/client-secrets-manager");
  const { SESv2Client } = backend("@aws-sdk/client-sesv2");
  process.env.ROOT_EMAIL_HASH = createHash("sha256").update("root@example.org").digest("hex");
  process.env.EMPLOYEE_INITIAL_PASSWORD = employeeInitial;
  process.env.INVITE_FROM = "team@example.org";
  process.env.APP_URL = "https://sales.example.com/";
  process.env.AWS_ENDPOINT_URL = process.env.AWS_ENDPOINT_URL_DYNAMODB;
  const { handler } = backend("./lambda/api.js");
  await createTable();
  const secret = mock.method(SecretsManagerClient.prototype, "send", async () => ({ SecretString: rootInitial }));

  const messages = [];
  const email = mock.method(SESv2Client.prototype, "send", async ({ input }) => {
    messages.push(input);
    return { MessageId: randomUUID() };
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const result = await handler({
      httpMethod: request.method(),
      resource: url.pathname.slice("/api".length),
      queryStringParameters: Object.fromEntries(url.searchParams),
      requestContext: { identity: { sourceIp: "127.0.0.1", userAgent: request.headers()["user-agent"] } },
      headers: request.headers(),
      body: request.postData(),
    });
    return route.fulfill({ status: result.statusCode, body: result.body, headers: result.headers });
  });
  try {
    const deliverScheduleMail = () => backend("./lambda/scheduleDelivery.js").handler();
    await use({ rootInitial, employeeInitial, messages, deliverScheduleMail });
  } finally {
    await context.unrouteAll({ behavior: "wait" });
    secret.mock.restore();
    email.mock.restore();
    await deleteTable();
  }
}

module.exports = { test: base.extend({ credentials }) };
