import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  collectionSource,
  ensureCollection,
  findOnlineStorePublication,
  productSetInput,
  publish,
  saveProduct,
} from '../scripts/src/store.js';

/** Fake client answering each operation by its name; records every call. */
function fakeClient(handlers) {
  const calls = [];
  const graphql = async (query, variables = {}) => {
    const name = /(?:query|mutation) (\w+)/.exec(query)[1];
    calls.push({ name, variables });
    assert.ok(handlers[name], `unexpected operation ${name}`);
    return handlers[name](variables);
  };
  return { graphql, calls, names: () => calls.map(({ name }) => name) };
}

const product = {
  handle: 'tea-cup',
  title: 'Tea cup',
  descriptionHtml: '<p>A cup.</p>',
  vendor: 'Studio',
  productType: 'Mug',
  tags: ['new'],
  status: 'ACTIVE',
  published: true,
  seo: { title: 'Tea cup', description: 'A cup for tea.' },
  optionName: 'Glaze',
  variants: [
    {
      optionValue: 'White',
      sku: 'CUP-WHT',
      price: '24.00',
      taxable: true,
      tracked: false,
      requiresShipping: true,
      grams: 300,
    },
    {
      optionValue: 'Blue',
      sku: 'CUP-BLU',
      price: '26.00',
      taxable: true,
      tracked: false,
      requiresShipping: true,
      grams: 310,
    },
  ],
};

describe('productSetInput', () => {
  it('builds one option with every value and one positioned variant per row', () => {
    const input = productSetInput(product);

    assert.equal(input.handle, 'tea-cup');
    assert.deepEqual(input.productOptions, [
      { name: 'Glaze', position: 1, values: [{ name: 'White' }, { name: 'Blue' }] },
    ]);
    assert.deepEqual(input.variants[1], {
      position: 2,
      optionValues: [{ optionName: 'Glaze', name: 'Blue' }],
      sku: 'CUP-BLU',
      price: '26.00',
      taxable: true,
      inventoryPolicy: 'DENY',
      inventoryItem: {
        tracked: false,
        requiresShipping: true,
        measurement: { weight: { value: 310, unit: 'GRAMS' } },
      },
    });
    assert.equal('published' in input, false);
  });
});

describe('collectionSource', () => {
  it('matches the product type for TYPE collections', () => {
    const { source } = collectionSource({ title: 'Mugs', column: 'TYPE', condition: 'Mug' });
    assert.equal(source.targetType, 'PRODUCTS');
    assert.deepEqual(source.inclusion, {
      matchType: 'ALL',
      conditions: [{ productType: { relation: 'EQUALS', values: ['Mug'], matchType: 'ANY' } }],
    });
  });

  it('matches the tag for TAG collections', () => {
    const { source } = collectionSource({ title: 'New arrivals', column: 'TAG', condition: 'new' });
    assert.deepEqual(source.inclusion.conditions, [
      { productTag: { relation: 'TAGGED_WITH', values: ['new'], matchType: 'ANY' } },
    ]);
  });
});

describe('findOnlineStorePublication', () => {
  it('finds the publication by its catalog title', async () => {
    const client = fakeClient({
      Publications: () => ({
        publications: {
          nodes: [
            { id: 'gid://pub/1', catalog: { title: 'Channel Catalog 1 for Point of Sale' } },
            { id: 'gid://pub/2', catalog: null },
            { id: 'gid://pub/3', catalog: { title: 'Channel Catalog 3 for Online Store' } },
          ],
        },
      }),
    });
    assert.equal(await findOnlineStorePublication(client), 'gid://pub/3');
  });

  it('throws when there is no Online Store publication', async () => {
    const client = fakeClient({ Publications: () => ({ publications: { nodes: [] } }) });
    await assert.rejects(findOnlineStorePublication(client), /No "Online Store" publication found/);
  });
});

describe('publish', () => {
  it('does not publish again when already published', async () => {
    const client = fakeClient({ IsPublished: () => ({ node: { publishedOnPublication: true } }) });
    assert.equal(await publish(client, 'gid://p/1', 'gid://pub/1'), false);
    assert.deepEqual(client.names(), ['IsPublished']);
  });

  it('publishes and throws on user errors', async () => {
    const client = fakeClient({
      IsPublished: () => ({ node: { publishedOnPublication: false } }),
      Publish: () => ({ publishablePublish: { userErrors: [{ field: ['id'], message: 'not found' }] } }),
    });
    await assert.rejects(publish(client, 'gid://p/1', 'gid://pub/1'), /Publishing gid:\/\/p\/1 failed: id: not found/);
  });
});

describe('saveProduct', () => {
  const handlers = (existing) => ({
    ProductByHandle: () => ({ productByIdentifier: existing ? { id: 'gid://p/1' } : null }),
    SaveProduct: () => ({ productSet: { product: { id: 'gid://p/1', handle: 'tea-cup' }, userErrors: [] } }),
    IsPublished: () => ({ node: { publishedOnPublication: false } }),
    Publish: () => ({ publishablePublish: { userErrors: [] } }),
  });

  it('creates a product keyed by handle and publishes it', async () => {
    const client = fakeClient(handlers(false));
    assert.deepEqual(await saveProduct(client, product, 'gid://pub/1'), {
      id: 'gid://p/1',
      status: 'created',
      published: true,
    });
    assert.deepEqual(client.calls[1].variables.identifier, { handle: 'tea-cup' });
  });

  it('reports an update and skips publishing an unpublished product', async () => {
    const client = fakeClient(handlers(true));
    const result = await saveProduct(client, { ...product, published: false }, 'gid://pub/1');
    assert.deepEqual(result, { id: 'gid://p/1', status: 'updated', published: false });
    assert.deepEqual(client.names(), ['ProductByHandle', 'SaveProduct']);
  });
});

describe('ensureCollection', () => {
  const collection = { handle: 'mugs', title: 'Mugs', column: 'TYPE', condition: 'Mug', description: 'Mugs.' };
  const published = {
    IsPublished: () => ({ node: { publishedOnPublication: true } }),
  };

  it('keeps an existing collection', async () => {
    const client = fakeClient({
      CollectionByHandle: () => ({ collectionByIdentifier: { id: 'gid://c/1' } }),
      ...published,
    });
    assert.deepEqual(await ensureCollection(client, collection, 'gid://pub/1'), {
      id: 'gid://c/1',
      status: 'exists',
      published: false,
    });
    assert.deepEqual(client.names(), ['CollectionByHandle', 'IsPublished']);
  });

  it('creates a missing collection with its conditions source', async () => {
    const client = fakeClient({
      CollectionByHandle: () => ({ collectionByIdentifier: null }),
      CreateCollection: () => ({ collectionCreate: { collection: { id: 'gid://c/2' }, userErrors: [] } }),
      ...published,
    });
    const result = await ensureCollection(client, collection, 'gid://pub/1');
    const input = client.calls[1].variables.collection;

    assert.equal(result.status, 'created');
    assert.equal(input.descriptionHtml, '<p>Mugs.</p>');
    assert.deepEqual(input.sources, [collectionSource(collection)]);
  });
});
