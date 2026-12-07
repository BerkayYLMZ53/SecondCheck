/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { PGlite } = require('@electric-sql/pglite');

const user = 'a0000000-0000-0000-0000-000000000001';
const secondUser = 'a0000000-0000-0000-0000-000000000002';
const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/202612070001_estimate_billing.sql'), 'utf8');

test('server grants five monthly estimates, redeems exactly one paid credit, and leaves Pro quotas intact', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create table auth.users (id uuid primary key);
    `);
    await db.query('insert into auth.users values ($1), ($2)', [user, secondUser]);
    await db.exec(migration);
    await db.query(`insert into public.estimate_results values ($1, 'prior-month', '2000-01-01', '{}')`, [user]);
    await db.exec('set role service_role');

    const quota = async (owner = user) =>
      (await db.query('select public.estimate_billing_quota($1) as quota', [owner])).rows[0].quota;
    const estimate = async (key, result = { fair: 25_000 }, owner = user) =>
      (await db.query('select public.estimate_use_quota($1, $2, $3) as result', [owner, key, result])).rows[0].result;
    const receipt = async (token, kind, owner = user, eligible = true, finalized = true, expires = null) =>
      (await db.query('select public.estimate_register_purchase($1, $2, $3, $4, $5, $6) as registered',
        [owner, token, kind, eligible, finalized, expires])).rows[0].registered;

    assert.equal((await quota()).freeLeft, 5);
    for (let index = 1; index <= 5; index++) {
      assert.equal((await estimate('estimate-' + index)).quota.freeLeft, 5 - index);
    }
    const existing = await estimate('estimate-1', { fair: 1 });
    assert.deepEqual(existing.estimate, { fair: 25_000 });
    assert.equal(existing.quota.freeLeft, 0);
    assert.equal((await estimate('estimate-6')).estimate, null);
    assert.equal((await quota(secondUser)).freeLeft, 5);

    assert.equal(await receipt('real-credit', 'credit', user, true, false), true);
    assert.equal((await quota()).paidLeft, 0);
    assert.equal(await receipt('real-credit', 'credit'), true);
    assert.equal(await receipt('real-credit', 'credit', secondUser), false);
    assert.equal((await quota()).paidLeft, 1);
    assert.ok((await estimate('estimate-6')).estimate);
    assert.equal((await quota()).paidLeft, 0);
    assert.equal(await receipt('real-credit', 'credit'), true);
    assert.equal((await quota()).paidLeft, 0);

    await receipt('refunded-credit', 'credit');
    await receipt('refunded-credit', 'credit', user, false);
    assert.equal((await estimate('estimate-7')).estimate, null);

    const nextMonth = new Date(Date.now() + 21 * 24 * 60 * 60 * 1000).toISOString();
    assert.equal(await receipt('subscription', 'pro', secondUser, true, true, nextMonth), true);
    assert.equal((await quota(secondUser)).pro, true);
    assert.ok((await estimate('pro-estimate', undefined, secondUser)).estimate);
    assert.equal((await quota(secondUser)).freeLeft, 5);
    await receipt('subscription', 'pro', secondUser, true, true, '2000-01-01');
    assert.equal((await quota(secondUser)).pro, false);

    await db.exec('reset role; set role authenticated;');
    await assert.rejects(db.query('select public.estimate_billing_quota($1)', [user]), /permission denied/);
    await assert.rejects(db.query('select * from public.estimate_results'), /permission denied/);
    await db.exec('reset role');
    await db.query('delete from auth.users where id = $1', [user]);
    assert.equal((await db.query('select count(*)::int as count from public.estimate_store_purchases where user_id = $1', [user])).rows[0].count, 0);
  } finally {
    await db.close();
  }
});
