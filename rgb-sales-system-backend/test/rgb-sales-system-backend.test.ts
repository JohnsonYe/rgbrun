import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { RgbSalesSystemBackendStack } from '../lib/rgb-sales-system-backend-stack';

test('one authenticated entry point serves both old and new routes with managed root bootstrap', () => {
  const template = Template.fromStack(new RgbSalesSystemBackendStack(new App(), 'Test'));
  template.hasResourceProperties('AWS::Lambda::Function', { Handler: 'index.handler' });
  template.hasResourceProperties('AWS::DynamoDB::Table', {
    TableName: 'SalesTable', TimeToLiveSpecification: { AttributeName: 'expiresAt', Enabled: true },
  });
  template.resourceCountIs('AWS::SecretsManager::Secret', 1);
  const methods = template.findResources('AWS::ApiGateway::Method', { Properties: { Integration: { Type: 'AWS_PROXY' } } });
  const permissions = template.findResources('AWS::Lambda::Permission', {
    Properties: { Principal: 'apigateway.amazonaws.com' },
  });
  template.hasResourceProperties('AWS::Events::Rule', { ScheduleExpression: 'rate(1 minute)' });
  template.hasResourceProperties('AWS::Lambda::Permission', { Principal: 'events.amazonaws.com' });
  template.resourceCountIs('AWS::Lambda::Function', 2);
  const policies = template.findResources('AWS::IAM::Policy');
  const delivery = Object.entries(policies).find(([id]) => id.startsWith('ScheduleDelivery'));
  expect(delivery?.[1].Properties.PolicyDocument.Statement).toContainEqual(expect.objectContaining({
    Action: 'dynamodb:PutItem', Condition: { 'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': ['AUDIT'] } },
  }));
  const reads = delivery?.[1].Properties.PolicyDocument.Statement.filter(
    (statement: { Action: string | string[] }) => statement.Action.includes('dynamodb:GetItem'));
  expect(reads).toEqual([expect.objectContaining({
    Effect: 'Allow', Action: 'dynamodb:GetItem',
    Condition: {
      'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['SHIFT#*'] },
      'ForAllValues:StringEquals': { 'dynamodb:Attributes': ['PK', 'SK', 'reminderId'] },
      'ForAnyValue:StringEquals': { 'dynamodb:Attributes': ['reminderId'] },
      Null: { 'dynamodb:LeadingKeys': 'false', 'dynamodb:Attributes': 'false' },
    },
  })]);
  expect(JSON.stringify(delivery)).toContain('SCHEDULE_MAIL');
  expect(JSON.stringify(delivery)).toContain('ses:FromAddress');
  expect(JSON.stringify(delivery)).not.toContain('secretsmanager');
  expect(JSON.stringify(permissions)).not.toContain('test-invoke-stage');
  expect(Object.keys(permissions)).toHaveLength(Object.keys(methods).length);
  for (const PathPart of ['sales', 'party', 'login', 'password', 'logout', 'me', 'users', 'invite', 'accept', 'inventory', 'audit', 'time', 'schedule']) {
    template.hasResourceProperties('AWS::ApiGateway::Resource', { PathPart });
  }
});
