import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LambdaIntegration, RestApi } from 'aws-cdk-lib/aws-apigateway';
import { AttributeType, BillingMode, Table } from 'aws-cdk-lib/aws-dynamodb';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';

export class RgbSalesSystemBackendStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const sales = new Table(this, 'SalesTable', {
      tableName: 'SalesTable',
      partitionKey: { name: 'PK', type: AttributeType.STRING },
      sortKey: { name: 'SK', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'expiresAt',
    });
    const root = new Secret(this, 'RootBootstrap', {
      generateSecretString: { passwordLength: 32, excludePunctuation: true },
    });
    const initialPassword = new cdk.CfnParameter(this, 'EmployeeInitialPassword', {
      type: 'String', noEcho: true, minLength: 12, maxLength: 128,
      description: 'Temporary password used only when creating or resetting employees.',
    });
    const inviteFrom = new cdk.CfnParameter(this, 'InviteFrom', {
      type: 'String', description: 'Verified Amazon SES sender email address.',
      allowedPattern: '[^@ ]+@[^@ ]+[.][^@ ]+',
    });
    const appUrl = new cdk.CfnParameter(this, 'AppUrl', {
      type: 'String', description: 'HTTPS address of the staff app, including its base path.',
      allowedPattern: 'https://[^?# ]+',
    });
    const payPeriodAnchor = new cdk.CfnParameter(this, 'PayPeriodAnchor', {
      type: 'String', default: '2026-12-09', allowedPattern: '[0-9]{4}-[0-9]{2}-[0-9]{2}',
      description: 'First day of any two-week pay period in Pacific time.',
    });
    const handler = new NodejsFunction(this, 'SalesHandler', {
      entry: 'lambda/api.ts',
      runtime: Runtime.NODEJS_22_X,
      bundling: { bundleAwsSDK: true, minify: true },
      memorySize: 512,
      timeout: cdk.Duration.seconds(20),
      environment: {
        TABLE_NAME: sales.tableName,
        PAY_PERIOD_ANCHOR: payPeriodAnchor.valueAsString,
        INVITE_FROM: inviteFrom.valueAsString,
        APP_URL: appUrl.valueAsString,
        ROOT_SECRET_ARN: root.secretArn,
        EMPLOYEE_INITIAL_PASSWORD: initialPassword.valueAsString,
      },
    });
    const delivery = new NodejsFunction(this, 'ScheduleDelivery', {
      entry: 'lambda/scheduleDelivery.ts',
      runtime: Runtime.NODEJS_22_X,
      bundling: { bundleAwsSDK: true, minify: true },
      timeout: cdk.Duration.seconds(50),
      memorySize: 256,
      environment: { TABLE_NAME: sales.tableName, INVITE_FROM: inviteFrom.valueAsString, APP_URL: appUrl.valueAsString },
    });
    delivery.addToRolePolicy(new PolicyStatement({
      actions: ['dynamodb:Query', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem'],
      resources: [sales.tableArn],
      conditions: { 'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': ['SCHEDULE_MAIL'] } },
    }));
    // DynamoDB requires primary keys in the allowlist. Require an explicit
    // reminderId projection so the worker cannot read the rest of a timecard.
    delivery.addToRolePolicy(new PolicyStatement({
      actions: ['dynamodb:GetItem'],
      resources: [sales.tableArn],
      conditions: {
        'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['SHIFT#*'] },
        'ForAllValues:StringEquals': { 'dynamodb:Attributes': ['PK', 'SK', 'reminderId'] },
        'ForAnyValue:StringEquals': { 'dynamodb:Attributes': ['reminderId'] },
        Null: { 'dynamodb:LeadingKeys': 'false', 'dynamodb:Attributes': 'false' },
      },
    }));
    delivery.addToRolePolicy(new PolicyStatement({
      actions: ['dynamodb:PutItem'],
      resources: [sales.tableArn],
      conditions: { 'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': ['AUDIT'] } },
    }));
    new Rule(this, 'DeliverScheduleNotices', {
      schedule: Schedule.rate(cdk.Duration.minutes(1)),
      targets: [new LambdaFunction(delivery)],
    });
    const sendEmail = new PolicyStatement({
      actions: ['ses:SendEmail'],
      resources: [this.formatArn({ service: 'ses', resource: 'identity', resourceName: '*' })],
      conditions: { StringEquals: { 'ses:FromAddress': inviteFrom.valueAsString } },
    });
    handler.addToRolePolicy(sendEmail);
    delivery.addToRolePolicy(sendEmail);
    root.grantRead(handler);
    sales.grantReadWriteData(handler);
    new cdk.CfnOutput(this, 'RootBootstrapSecretArn', { value: root.secretArn });

    const api = new RestApi(this, 'SalesApi', {
      restApiName: 'SalesApi',
      description: 'API Gateway for sales operations',
      deployOptions: { stageName: 'prod', throttlingRateLimit: 30, throttlingBurstLimit: 60 },
    });
    // API Gateway controls the verb and resource. Every request goes through the same role gate.
    // Keep per-method production grants. Console test grants would exceed Lambda's 20 KB policy limit.
    const integration = new LambdaIntegration(handler, { allowTestInvoke: false });
    const routes = {
      schedule: ['GET', 'POST'],
      time: ['GET', 'POST', 'PUT'],
      sales: ['GET', 'POST', 'PUT'], party: ['GET', 'POST', 'PUT'],
      login: ['POST'], password: ['POST'], logout: ['POST'], me: ['GET'],
      invite: ['POST'], accept: ['POST'], users: ['GET', 'POST'], audit: ['GET'], inventory: ['GET', 'POST', 'PUT', 'DELETE'],
    };
    for (const [path, methods] of Object.entries(routes)) {
      const resource = api.root.addResource(path);
      for (const method of methods) resource.addMethod(method, integration);
      resource.addCorsPreflight({
        allowOrigins: ['*'], allowMethods: [...methods, 'OPTIONS'],
        allowHeaders: ['Content-Type', 'Authorization'],
      });
    }
  }
}
