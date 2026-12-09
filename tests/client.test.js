import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { API_VERSION, ShopifyClientError, createClient, loadConfig } from '../scripts/src/client.js';

const SHOP = 'demo-store.myshopify.com';
const SECRET = 'test-secret-value';

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'X-Shopify-API-Version': API_VERSION, ...headers },
  });

const tokenResponse = (token, expiresIn = 86399) => json(200, { access_token: token, expires_in: expiresIn });
const dataResponse = (data = { shop: { name: 'Demo' } }) => json(200, { data });
const throttledResponse = (cost) =>
  json(200, {
    errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }],
    ...(cost && { extensions: { cost } }),
  });

/** Fake fetch with a response queue per endpoint; records every call. */
function fakeShopify({ tokens = [], graphql = [] }) {
  const calls = [];
  const queues = { token: [...tokens], graphql: [...graphql] };
  const fetchImpl = async (url, init) => {
    const kind = url.endsWith('/admin/oauth/access_token') ? 'token' : 'graphql';
    calls.push({ kind, url, init });
    const next = queues[kind].shift();
    assert.ok(next, `unexpected extra ${kind} request`);
    return typeof next === 'function' ? next() : next;
  };
  return { fetchImpl, calls, count: (kind) => calls.filter((call) => call.kind === kind).length };
}

const makeClient = (fake, { now = () => 0, sleep = async () => {} } = {}) =>
  createClient({ shop: SHOP, clientId: 'client-id', clientSecret: SECRET, fetch: fake.fetchImpl, now, sleep });

describe('loadConfig', () => {
  const env = { SHOPIFY_CLIENT_ID: 'id', SHOPIFY_CLIENT_SECRET: SECRET, SHOPIFY_SHOP: ' Demo-Store.myshopify.com ' };

  it('returns the normalized shop domain and credentials', () => {
    assert.deepEqual(loadConfig(env), { shop: SHOP, clientId: 'id', clientSecret: SECRET });
  });

  it('lists every missing variable', () => {
    assert.throws(() => loadConfig({ SHOPIFY_SHOP: SHOP }), {
      name: 'ShopifyClientError',
      message: /Missing environment variables: SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET/,
    });
  });

  for (const shop of ['https://demo-store.myshopify.com', 'demo-store.myshopify.com/admin', 'demo-store.com']) {
    it(`rejects "${shop}" as a shop domain`, () => {
      assert.throws(() => loadConfig({ ...env, SHOPIFY_SHOP: shop }), /must be a "<name>.myshopify.com" domain/);
    });
  }
});

describe('createClient token handling', () => {
  it('requests a token with the client credentials grant and sends it with the pinned API version', async () => {
    const fake = fakeShopify({ tokens: [tokenResponse('token-1')], graphql: [dataResponse()] });
    assert.deepEqual(await makeClient(fake).graphql('{ shop { name } }'), { shop: { name: 'Demo' } });

    const [token, request] = fake.calls;
    assert.equal(token.url, `https://${SHOP}/admin/oauth/access_token`);
    assert.equal(token.init.body.get('grant_type'), 'client_credentials');
    assert.equal(request.url, `https://${SHOP}/admin/api/${API_VERSION}/graphql.json`);
    assert.equal(request.init.headers['X-Shopify-Access-Token'], 'token-1');
  });

  it('reuses the cached token until shortly before it expires', async () => {
    let time = 0;
    const fake = fakeShopify({
      tokens: [tokenResponse('token-1', 120), tokenResponse('token-2', 120)],
      graphql: [dataResponse(), dataResponse(), dataResponse()],
    });
    const client = makeClient(fake, { now: () => time });

    await client.graphql('{ a }');
    time = 59_000;
    await client.graphql('{ b }');
    assert.equal(fake.count('token'), 1);

    time = 60_000;
    await client.graphql('{ c }');
    assert.equal(fake.count('token'), 2);
    assert.equal(fake.calls.at(-1).init.headers['X-Shopify-Access-Token'], 'token-2');
  });

  it('shares one token request between concurrent calls', async () => {
    const fake = fakeShopify({ tokens: [tokenResponse('token-1')], graphql: [dataResponse(), dataResponse()] });
    const client = makeClient(fake);
    await Promise.all([client.graphql('{ a }'), client.graphql('{ b }')]);
    assert.equal(fake.count('token'), 1);
  });

  it('refreshes the token once on 401 and retries the request', async () => {
    const fake = fakeShopify({
      tokens: [tokenResponse('token-1'), tokenResponse('token-2')],
      graphql: [json(401, { errors: 'Invalid' }), dataResponse()],
    });
    assert.deepEqual(await makeClient(fake).graphql('{ shop { name } }'), { shop: { name: 'Demo' } });
    assert.equal(fake.calls.at(-1).init.headers['X-Shopify-Access-Token'], 'token-2');
  });

  it('fails on a second 401 after the refresh', async () => {
    const fake = fakeShopify({
      tokens: [tokenResponse('token-1'), tokenResponse('token-2')],
      graphql: [json(401, {}), json(401, {})],
    });
    await assert.rejects(makeClient(fake).graphql('{ a }'), { status: 401, message: /HTTP 401 after one refresh/ });
    assert.equal(fake.count('graphql'), 2);
  });

  it('reports a failed token request without the client secret', async () => {
    const fake = fakeShopify({ tokens: [new Response('bad credentials', { status: 400 })] });
    await assert.rejects(makeClient(fake).graphql('{ a }'), (error) => {
      assert.ok(error instanceof ShopifyClientError);
      assert.equal(error.status, 400);
      assert.match(error.message, /Token request failed with HTTP 400/);
      assert.doesNotMatch(error.message, new RegExp(SECRET));
      return true;
    });
  });

  it('rejects a token response without access_token or expires_in', async () => {
    const fake = fakeShopify({ tokens: [json(200, { access_token: 'token-1' })] });
    await assert.rejects(makeClient(fake).graphql('{ a }'), /missing access_token or expires_in/);
  });
});

describe('createClient responses', () => {
  it('fails when Shopify serves a different API version', async () => {
    const fake = fakeShopify({
      tokens: [tokenResponse('token-1')],
      graphql: [json(200, { data: {} }, { 'X-Shopify-API-Version': '2025-01' })],
    });
    await assert.rejects(makeClient(fake).graphql('{ a }'), new RegExp(`Requested Admin API ${API_VERSION}.*2025-01`));
  });

  it('fails on an HTTP error with the response text', async () => {
    const fake = fakeShopify({ tokens: [tokenResponse('token-1')], graphql: [json(500, { error: 'boom' })] });
    await assert.rejects(makeClient(fake).graphql('{ a }'), { status: 500, message: /HTTP 500: .*boom/ });
  });

  it('fails on GraphQL errors that are not throttling', async () => {
    const errors = [{ message: 'Field "x" does not exist' }];
    const fake = fakeShopify({ tokens: [tokenResponse('token-1')], graphql: [json(200, { errors })] });
    await assert.rejects(makeClient(fake).graphql('{ x }'), { errors, message: /GraphQL errors/ });
  });
});

describe('createClient throttling', () => {
  const cost = (requested, available, restoreRate) => ({
    requestedQueryCost: requested,
    throttleStatus: { maximumAvailable: 2000, currentlyAvailable: available, restoreRate },
  });

  it('waits until the cost bucket can afford the query, then retries', async () => {
    const waits = [];
    const fake = fakeShopify({
      tokens: [tokenResponse('token-1')],
      graphql: [throttledResponse(cost(1000, 400, 100)), dataResponse()],
    });
    const client = makeClient(fake, { sleep: async (ms) => waits.push(ms) });

    assert.deepEqual(await client.graphql('{ a }'), { shop: { name: 'Demo' } });
    assert.deepEqual(waits, [6000]);
  });

  it('waits at least 250ms, and 1s when the cost data is missing', async () => {
    const waits = [];
    const fake = fakeShopify({
      tokens: [tokenResponse('token-1')],
      graphql: [throttledResponse(cost(101, 100, 100)), throttledResponse(), dataResponse()],
    });
    await makeClient(fake, { sleep: async (ms) => waits.push(ms) }).graphql('{ a }');
    assert.deepEqual(waits, [250, 1000]);
  });

  it('gives up after three retries', async () => {
    const waits = [];
    const fake = fakeShopify({
      tokens: [tokenResponse('token-1')],
      graphql: Array.from({ length: 4 }, () => () => throttledResponse()),
    });
    await assert.rejects(makeClient(fake, { sleep: async (ms) => waits.push(ms) }).graphql('{ a }'), {
      throttled: true,
      message: /still failed after 3 retries/,
    });
    assert.equal(waits.length, 3);
    assert.equal(fake.count('graphql'), 4);
  });
});
