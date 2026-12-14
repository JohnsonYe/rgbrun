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
  const permissions = template.findResources('AWS::Lambda::Permission');
  expect(JSON.stringify(permissions)).not.toContain('test-invoke-stage');
  expect(Object.keys(permissions)).toHaveLength(Object.keys(methods).length);
  for (const PathPart of ['sales', 'party', 'login', 'password', 'logout', 'me', 'users', 'invite', 'accept', 'inventory', 'audit', 'time', 'schedule']) {
    template.hasResourceProperties('AWS::ApiGateway::Resource', { PathPart });
  }
});
