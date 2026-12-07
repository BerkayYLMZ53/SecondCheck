/* global __dirname */
const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const loader = require('./helpers/loadTypeScript.cjs');

const user = 'a0000000-0000-0000-0000-000000000001';
const wrongUser = 'a0000000-0000-0000-0000-000000000002';
class TestGoogleAuth {
  async getClient() {
    return { getRequestHeaders: () => new Headers({ Authorization: 'Bearer test-google-token' }) };
  }
}
const env = {
  SECONDCHECK_SUPABASE_URL: 'https://database.example',
  SECONDCHECK_SUPABASE_ANON_KEY: 'test-anon',
  SECONDCHECK_SUPABASE_SERVICE_ROLE_KEY: 'test-service-role',
  SECONDCHECK_PLAY_SERVICE_ACCOUNT_JSON: '{}',
};

function setup(purchase) {
  const mutations = [];
  const registered = [];
  const fetch = async (url, options) => {
    if (url.endsWith('/rpc/estimate_register_purchase')) {
      assert.equal(options.headers.apikey, 'test-service-role');
      registered.push(JSON.parse(options.body));
      return Response.json(true);
    }
    assert.ok(url.startsWith('https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.secondcheck.app/'));
    assert.equal(options.headers.Authorization, 'Bearer test-google-token');
    if (options.method === 'POST') {
      mutations.push(url);
      return new Response(null, { status: 204 });
    }
    return Response.json(purchase);
  };
  const load = loader({ fetch, AbortSignal, URLSearchParams, process: { env } }, { 'google-auth-library': { GoogleAuth: TestGoogleAuth } });
  const { verifyPlayPurchase } = load(path.join(__dirname, '../server/estimateBilling.ts'));
  return { verifyPlayPurchase, registered, mutations };
}

function oneTime(state, account = user) {
  return {
    obfuscatedExternalAccountId: account,
    productLineItem: [{ productId: 'secondcheck_estimate_1', productOfferDetails: {
      quantity: 1, refundableQuantity: 1, consumptionState: 'CONSUMPTION_STATE_YET_TO_BE_CONSUMED',
    } }],
    purchaseStateContext: { purchaseState: state },
  };
}

test('pending and foreign-account purchases cannot grant or consume a credit', async () => {
  const pending = setup(oneTime('PENDING'));
  assert.equal(await pending.verifyPlayPurchase(user, 'test-token', 'credit'), false);
  assert.equal(pending.registered[0].p_eligible, false);
  assert.equal(pending.mutations.length, 0);

  const foreign = setup(oneTime('PURCHASED', wrongUser));
  await assert.rejects(foreign.verifyPlayPurchase(user, 'test-token', 'credit'), { status: 403 });
  assert.equal(foreign.registered.length, 0);
  assert.equal(foreign.mutations.length, 0);
});

test('successful one-time purchase records the receipt before acknowledging it by consumption', async () => {
  const { verifyPlayPurchase, registered, mutations } = setup(oneTime('PURCHASED'));
  assert.equal(await verifyPlayPurchase(user, 'test-token', 'credit'), true);
  assert.equal(registered[0].p_finalized, false);
  assert.match(mutations[0], /secondcheck_estimate_1\/tokens\/test-token:consume$/);
  assert.equal(registered[1].p_finalized, true);
});

test('the monthly purchase remains active after cancellation until expiry and requires Play acknowledgment', async () => {
  const payload = {
    externalAccountIdentifiers: { obfuscatedExternalAccountId: user },
    subscriptionState: 'SUBSCRIPTION_STATE_CANCELED',
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
    lineItems: [{
      productId: 'secondcheck_pro_monthly',
      expiryTime: new Date(Date.now() + 5 * 86400000).toISOString(),
      offerDetails: { basePlanId: 'monthly' },
    }],
  };
  const valid = setup(payload);
  assert.equal(await valid.verifyPlayPurchase(user, 'test-token', 'pro'), true);
  assert.equal(valid.registered[0].p_finalized, false);
  assert.match(valid.mutations[0], /secondcheck_pro_monthly\/tokens\/test-token:acknowledge$/);
  assert.equal(valid.registered[1].p_finalized, true);
  payload.lineItems[0].expiryTime = '2000-01-01T00:00:00Z';
  const expired = setup(payload);
  assert.equal(await expired.verifyPlayPurchase(user, 'test-token', 'pro'), false);
  assert.equal(expired.mutations.length, 0);
});
test('estimate endpoint authenticates users and validates input before touching quota', async () => {
  let quotaCalls = 0;
  const fetch = async (url, options) => {
    if (url.endsWith('/auth/v1/user')) {
      assert.equal(options.headers.Authorization, 'Bearer test-user-session');
      return Response.json({ id: user });
    }
    if (url.includes('/rest/v1/estimate_store_purchases?')) return Response.json([]);
    if (url.endsWith('/rpc/estimate_use_quota')) {
      quotaCalls++;
      const body = JSON.parse(options.body);
      assert.equal(body.p_user, user);
      assert.equal(body.p_result.askingPrice, 2500);
      assert.deepEqual(JSON.parse(body.p_key).slice(1), [250000, 'boxed']);
      return Response.json({ estimate: null, quota: { freeLeft: 0, paidLeft: 0, pro: false } });
    }
    assert.fail('Unexpected endpoint: ' + url);
  };
  const load = loader({ fetch, AbortSignal, URLSearchParams, process: { env } }, {
    'google-auth-library': { GoogleAuth: TestGoogleAuth },
    '@apple/app-store-server-library': {},
  });
  const api = load(path.join(__dirname, '../api/estimates.ts')).default;
  const { PRODUCTS_DATABASE } = load(path.join(__dirname, '../data/devices.ts'));
  const product = PRODUCTS_DATABASE.find((entry) => entry.fairPrice > 0);
  const body = { action: 'estimate', productId: product.id, askingPrice: 2500, condition: 'boxed' };
  const request = (input, authenticated = true) => new Request('https://secondcheck.example/api/estimates', {
    method: 'POST',
    body: JSON.stringify(input),
    headers: authenticated ? { Authorization: 'Bearer test-user-session' } : {},
  });
  assert.equal((await api.fetch(request(body, false))).status, 401);
  assert.equal((await api.fetch(request({ ...body, askingPrice: -1 }))).status, 400);
  assert.equal((await api.fetch(request({ ...body, productId: 'no-match' }))).status, 404);
  assert.equal(quotaCalls, 0);
  const limited = await api.fetch(request(body));
  assert.equal(limited.status, 402);
  assert.equal((await limited.json()).quota.freeLeft, 0);
  assert.equal(quotaCalls, 1);
});
