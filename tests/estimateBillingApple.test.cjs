/* global __dirname */
const assert = require('node:assert/strict');
const { Buffer } = require('node:buffer');
const path = require('node:path');
const { test } = require('node:test');
const loader = require('./helpers/loadTypeScript.cjs');

const owner = 'a0000000-0000-0000-0000-000000000001';
const other = 'a0000000-0000-0000-0000-000000000002';
const env = {
  SECONDCHECK_SUPABASE_URL: 'https://database.example',
  SECONDCHECK_SUPABASE_ANON_KEY: 'test-anon',
  SECONDCHECK_SUPABASE_SERVICE_ROLE_KEY: 'test-service',
  SECONDCHECK_APPLE_ENVIRONMENT: 'Sandbox',
  SECONDCHECK_APPLE_KEY_ID: 'test-key-id',
  SECONDCHECK_APPLE_ISSUER_ID: 'test-issuer',
  SECONDCHECK_APPLE_PRIVATE_KEY: 'test-key',
  SECONDCHECK_APPLE_ROOT_CA_BASE64: 'dGVzdA==',
};
const type = { CONSUMABLE: 'Consumable', AUTO_RENEWABLE_SUBSCRIPTION: 'Auto-Renewable Subscription' };
const status = { ACTIVE: 1, EXPIRED: 2, BILLING_RETRY: 3, BILLING_GRACE_PERIOD: 4, REVOKED: 5 };
const transactionId = '100000001';
const renewalId = '100000002';

function fixture({ transactions, membership, renewal, invalidJws = false, configuredEnv = env }) {
  const mutations = [];
  const fetch = async (url, options) => {
    if (url.endsWith('/auth/v1/admin/users/' + owner)) return Response.json({ id: owner });
    assert.ok(url.endsWith('/rpc/estimate_register_purchase'));
    mutations.push(JSON.parse(options.body));
    return Response.json(true);
  };
  class APIException extends Error {
    constructor(httpStatusCode) { super('App Store API error'); this.httpStatusCode = httpStatusCode; }
  }
  class VerificationException extends Error {
    constructor(verificationStatus) { super('JWS verification error'); this.status = verificationStatus; }
  }
  class AppleClient {
    constructor(_key, _keyId, _issuer, bundleId, environment) {
      assert.equal(bundleId, 'com.secondcheck.app');
      assert.equal(environment, 'Sandbox');
    }
    async getTransactionInfo(id) {
      if (!transactions[id]) throw new APIException(404);
      return { signedTransactionInfo: id };
    }
    async getAllSubscriptionStatuses(id) {
      assert.equal(id, transactionId);
      return { data: [{ lastTransactions: [{
        originalTransactionId: transactionId, status: membership,
        signedTransactionInfo: renewalId, signedRenewalInfo: 'signed-renewal',
      }] }] };
    }
  }
  class Verifier {
    constructor(certificates, onlineChecks, environment, bundleId) {
      assert.equal(certificates[0].toString(), 'test');
      assert.equal(onlineChecks, true);
      assert.equal(environment, 'Sandbox');
      assert.equal(bundleId, 'com.secondcheck.app');
    }
    async verifyAndDecodeTransaction(payload) {
      return structuredClone(transactions[payload]);
    }
    async verifyAndDecodeRenewalInfo() {
      return structuredClone(renewal);
    }
    async verifyAndDecodeNotification() {
      if (invalidJws) throw new VerificationException('invalid');
      return { data: { signedTransactionInfo: transactionId } };
    }
  }

  const load = loader({ fetch, process: { env: configuredEnv }, Buffer, AbortSignal, URLSearchParams }, {
    'google-auth-library': {},
    '@apple/app-store-server-library': {
      APIException, AppStoreServerAPIClient: AppleClient,
      Environment: { PRODUCTION: 'Production', SANDBOX: 'Sandbox' },
      SignedDataVerifier: Verifier, Status: status, Type: type, VerificationException,
      VerificationStatus: { RETRYABLE_VERIFICATION_FAILURE: 'retry' },
    },
  });
  return {
    mutations,
    apple: load(path.join(__dirname, '../server/estimateAppleBilling.ts')),
    notify: load(path.join(__dirname, '../api/app-store-notifications.ts')).default,
  };
}

function credit(changes = {}) {
  return { [transactionId]: {
    transactionId, appAccountToken: owner.toUpperCase(), quantity: 1,
    productId: 'secondcheck_estimate_1', type: type.CONSUMABLE, ...changes,
  } };
}

test('the iOS consumable uses a single namespaced entitlement and preserves purchase ownership', async () => {
  const { apple, mutations } = fixture({ transactions: credit() });
  await assert.rejects(apple.verifyApplePurchase(other, transactionId, 'credit'), { status: 403 });
  await assert.rejects(apple.verifyApplePurchase(owner, transactionId, 'pro'), { status: 409 });
  assert.equal(mutations.length, 0);
  assert.equal(await apple.verifyApplePurchase(owner, transactionId, 'credit'), true);
  assert.equal(await apple.verifyApplePurchase(owner, transactionId, 'credit'), true);
  assert.equal(mutations[0].p_token, 'appstore:Sandbox:' + transactionId);
  assert.equal(mutations[0].p_finalized, true);
  assert.equal(mutations[1].p_token, mutations[0].p_token);
});

test('the iOS monthly entitlement follows the verified original purchase, renewals, and the grace period', async () => {
  const purchase = {
    originalTransactionId: transactionId, productId: 'secondcheck_pro_monthly',
    type: type.AUTO_RENEWABLE_SUBSCRIPTION, expiresDate: Date.now() - 1000,
  };
  const transactions = {
    [transactionId]: { ...purchase, transactionId, appAccountToken: owner },
    [renewalId]: { ...purchase, transactionId: renewalId },
  };
  const grace = fixture({ transactions, membership: status.BILLING_GRACE_PERIOD,
    renewal: { originalTransactionId: transactionId, gracePeriodExpiresDate: Date.now() + 100000 } });
  assert.equal(await grace.apple.verifyApplePurchase(owner, renewalId, 'pro'), true);
  assert.equal(grace.mutations[0].p_token, 'appstore:Sandbox:' + transactionId);
  assert.ok(Date.parse(grace.mutations[0].p_expires_at) > Date.now());

  const expired = fixture({ transactions, membership: status.EXPIRED });
  assert.equal(await expired.apple.verifyApplePurchase(owner, renewalId, 'pro'), false);
  assert.equal(expired.mutations[0].p_eligible, false);
  await assert.rejects(expired.apple.refreshApplePurchase(owner, 'appstore:Production:' + transactionId, 'pro'), { status: 503 });
});

test('App Store refund notifications require a verified JWS and remove the refunded right', async () => {
  const refunded = credit({ revocationDate: Date.now() });
  const request = () => new Request('https://example.test/api/app-store-notifications', {
    method: 'POST', body: JSON.stringify({ signedPayload: 'signed-notification' }),
  });
  const invalid = fixture({ transactions: refunded, invalidJws: true });
  assert.equal((await invalid.notify.fetch(request())).status, 400);
  assert.equal(invalid.mutations.length, 0);
  const valid = fixture({ transactions: refunded });
  assert.equal((await valid.notify.fetch(request())).status, 204);
  assert.equal(valid.mutations[0].p_eligible, false);
  assert.equal(valid.mutations[0].p_token, 'appstore:Sandbox:' + transactionId);
});
