import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { COLLECTIONS } from '../scripts/src/catalog.js';
import { checkProduct, verifyStore } from '../scripts/src/verify.js';

const product = {
  handle: 'tea-cup',
  productType: 'Mug',
  tags: ['new'],
  status: 'ACTIVE',
  published: true,
  variants: [
    { sku: 'CUP-WHT', price: '24.00' },
    { sku: 'CUP-BLU', price: '26.00' },
  ],
};

const entries = [
  { kind: 'product', handle: 'tea-cup', filename: 'cup-white.jpg', alt: 'White cup', sku: 'CUP-WHT' },
  { kind: 'product', handle: 'tea-cup', filename: 'cup-blue.jpg', alt: 'Blue cup', sku: 'CUP-BLU' },
];

const variant = (sku, price, alt, overrides = {}) => ({
  sku,
  price,
  availableForSale: true,
  media: { nodes: [{ alt, status: 'READY' }] },
  ...overrides,
});

const found = (overrides = {}) => ({
  id: 'gid://p/1',
  status: 'ACTIVE',
  publishedOnPublication: true,
  media: {
    nodes: [
      { alt: 'White cup', status: 'READY', mediaContentType: 'IMAGE' },
      { alt: 'Blue cup', status: 'READY', mediaContentType: 'IMAGE' },
    ],
  },
  variants: { nodes: [variant('CUP-WHT', '24.0', 'White cup'), variant('CUP-BLU', '26', 'Blue cup')] },
  ...overrides,
});

describe('checkProduct', () => {
  it('finds no problems when the store matches', () => {
    assert.deepEqual(checkProduct(product, entries, found()), []);
  });

  it('reports a missing product', () => {
    assert.deepEqual(checkProduct(product, entries, null), ['missing in the store']);
  });

  it('reports status, publication, variants, prices, availability, images and image count', () => {
    const problems = checkProduct(
      product,
      entries,
      found({
        status: 'DRAFT',
        publishedOnPublication: false,
        media: { nodes: [{ alt: 'White cup', status: 'READY', mediaContentType: 'IMAGE' }] },
        variants: {
          nodes: [
            variant('CUP-WHT', '25.00', 'White cup', { availableForSale: false }),
            variant('CUP-BLU', '26.00', 'White cup'),
            variant('CUP-RED', '26.00', 'Red cup'),
          ],
        },
      }),
    );

    assert.deepEqual(problems, [
      'status DRAFT, expected ACTIVE',
      'not published to the Online Store',
      'variants CUP-WHT, CUP-BLU, CUP-RED, expected CUP-WHT, CUP-BLU',
      'CUP-WHT: price 25.00',
      'CUP-WHT: not available for sale',
      'CUP-BLU: variant image is not "cup-blue.jpg"',
      '1 images, expected 2',
    ]);
  });

  it('reports a variant image that is not READY', () => {
    const nodes = [
      variant('CUP-WHT', '24.00', 'White cup'),
      variant('CUP-BLU', '26.00', 'Blue cup', { media: { nodes: [{ alt: 'Blue cup', status: 'PROCESSING' }] } }),
    ];
    assert.deepEqual(checkProduct(product, entries, found({ variants: { nodes } })), [
      'CUP-BLU: image status PROCESSING',
    ]);
  });
});

describe('verifyStore', () => {
  const hero = { kind: 'hero', filename: 'hero.jpg' };
  const products = [product];

  const fakeClient = ({ count = 1, collections = {}, files = [] } = {}) => ({
    graphql: async (query, variables) => {
      const name = /(?:query|mutation) (\w+)/.exec(query)[1];
      if (name === 'ProductCheck') return { productByIdentifier: found() };
      if (name === 'ProductsCount') return { productsCount: { count } };
      if (name === 'CollectionCheck') {
        const handles = collections[variables.handle] ?? [];
        return {
          collectionByIdentifier:
            collections[variables.handle] === null
              ? null
              : {
                  id: 'gid://c/1',
                  publishedOnPublication: true,
                  products: { nodes: handles.map((handle) => ({ handle })) },
                },
        };
      }
      if (name === 'Files') return { files: { nodes: files, pageInfo: { hasNextPage: false, endCursor: null } } };
      throw new Error(`unexpected operation ${name}`);
    },
  });

  const matching = { mugs: ['tea-cup'], bowls: [], plates: [], vases: [], 'new-arrivals': ['tea-cup'] };
  const heroFile = { fileStatus: 'READY', image: { url: 'https://cdn.example/hero.jpg' } };

  it('is ok when products, collections and files match', async () => {
    const { rows, ok } = await verifyStore({
      client: fakeClient({ collections: matching, files: [heroFile] }),
      products,
      plan: [...entries, hero],
      publicationId: 'gid://pub/1',
    });

    assert.equal(ok, true);
    assert.equal(rows.filter(({ kind }) => kind === 'collection').length, COLLECTIONS.length);
    assert.deepEqual(rows.at(-1), { kind: 'file', name: 'hero.jpg', problems: [] });
  });

  it('reports the product count, collection members, a missing collection and a missing file', async () => {
    const { rows, ok } = await verifyStore({
      client: fakeClient({ count: 3, collections: { ...matching, mugs: ['other'], vases: null } }),
      products,
      plan: [...entries, hero],
      publicationId: 'gid://pub/1',
    });
    const problems = Object.fromEntries(rows.map(({ name, problems }) => [name, problems]));

    assert.equal(ok, false);
    assert.deepEqual(problems.products, ['3 products in the store, expected 1']);
    assert.deepEqual(problems.mugs, ['contains other; expected tea-cup']);
    assert.deepEqual(problems.vases, ['missing in the store']);
    assert.deepEqual(problems['hero.jpg'], ['status missing']);
  });
});
