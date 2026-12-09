import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { COLLECTIONS, expectedMembers, loadProducts, parseCsv, productsFromRows } from '../scripts/src/catalog.js';

const productRow = (overrides = {}) => ({
  'URL handle': 'tea-cup',
  Title: 'Tea cup',
  Description: '<p>A cup.</p>',
  Vendor: 'Studio',
  Type: 'Mug',
  Tags: 'new, stoneware,',
  Status: 'active',
  'Published on online store': 'TRUE',
  'SEO title': 'Tea cup',
  'SEO description': 'A cup for tea.',
  'Option1 name': 'Glaze',
  'Option1 value': 'White',
  SKU: 'CUP-WHT',
  Price: '24.00',
  'Charge tax': 'TRUE',
  'Inventory tracker': '',
  'Requires shipping': 'true',
  'Weight value (grams)': '300',
  ...overrides,
});

const variantRow = (overrides = {}) =>
  productRow({
    Title: '',
    Description: '',
    Vendor: '',
    Type: '',
    Tags: '',
    Status: '',
    'Published on online store': '',
    'SEO title': '',
    'SEO description': '',
    'Option1 name': '',
    ...overrides,
  });

describe('parseCsv', () => {
  it('maps records to header names', () => {
    assert.deepEqual(parseCsv('a,b\n1,2\n3,4\n'), [
      { a: '1', b: '2' },
      { a: '3', b: '4' },
    ]);
  });

  it('keeps commas, doubled quotes and newlines inside quoted fields', () => {
    const rows = parseCsv('name,text\nx,"one, two"\ny,"say ""hi"""\nz,"line 1\nline 2"');
    assert.deepEqual(
      rows.map(({ text }) => text),
      ['one, two', 'say "hi"', 'line 1\nline 2'],
    );
  });

  it('accepts CRLF line endings and a file without a trailing newline', () => {
    assert.deepEqual(parseCsv('a,b\r\n1,2\r\n3,4'), [
      { a: '1', b: '2' },
      { a: '3', b: '4' },
    ]);
  });

  it('skips blank lines', () => {
    assert.deepEqual(parseCsv('a,b\n\n1,2\n,\n'), [{ a: '1', b: '2' }]);
  });

  it('keeps empty fields', () => {
    assert.deepEqual(parseCsv('a,b,c\n1,,3'), [{ a: '1', b: '', c: '3' }]);
  });

  it('throws when a record has a different number of fields than the header', () => {
    assert.throws(() => parseCsv('a,b\n1,2,3'), /CSV row has 3 fields, the header has 2/);
  });
});

describe('productsFromRows', () => {
  it('builds a product from its first row and a variant from every row', () => {
    const [product] = productsFromRows([
      productRow(),
      variantRow({ 'Option1 value': 'Blue', SKU: 'CUP-BLU', 'Charge tax': 'false', 'Inventory tracker': 'shopify' }),
    ]);

    assert.equal(product.handle, 'tea-cup');
    assert.equal(product.productType, 'Mug');
    assert.deepEqual(product.tags, ['new', 'stoneware']);
    assert.equal(product.status, 'ACTIVE');
    assert.equal(product.published, true);
    assert.deepEqual(product.seo, { title: 'Tea cup', description: 'A cup for tea.' });
    assert.equal(product.optionName, 'Glaze');
    assert.deepEqual(product.variants, [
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
        price: '24.00',
        taxable: false,
        tracked: true,
        requiresShipping: true,
        grams: 300,
      },
    ]);
  });

  it('starts a new product on every row with a title', () => {
    const products = productsFromRows([productRow(), productRow({ 'URL handle': 'bowl', Title: 'Bowl', SKU: 'B-1' })]);
    assert.deepEqual(
      products.map(({ handle, variants }) => [handle, variants.length]),
      [
        ['tea-cup', 1],
        ['bowl', 1],
      ],
    );
  });

  it('reads "Published on online store" as a boolean', () => {
    const [product] = productsFromRows([productRow({ 'Published on online store': 'FALSE' })]);
    assert.equal(product.published, false);
  });

  it('throws on a row without a handle', () => {
    assert.throws(() => productsFromRows([productRow({ 'URL handle': '' })]), /no URL handle/);
  });

  it('throws on a variant row that does not follow its product row', () => {
    assert.throws(() => productsFromRows([variantRow()]), /Variant row for "tea-cup" does not follow its product row/);
    assert.throws(
      () => productsFromRows([productRow(), variantRow({ 'URL handle': 'bowl' })]),
      /Variant row for "bowl"/,
    );
  });
});

describe('expectedMembers', () => {
  const products = [
    { handle: 'cup', productType: 'Mug', tags: ['new'] },
    { handle: 'bowl', productType: 'Bowl', tags: [] },
    { handle: 'big-mug', productType: 'Mug', tags: [] },
  ];

  it('matches TYPE collections by product type', () => {
    const mugs = COLLECTIONS.find(({ handle }) => handle === 'mugs');
    assert.deepEqual(expectedMembers(mugs, products), ['cup', 'big-mug']);
  });

  it('matches TAG collections by tag', () => {
    const newArrivals = COLLECTIONS.find(({ handle }) => handle === 'new-arrivals');
    assert.deepEqual(expectedMembers(newArrivals, products), ['cup']);
  });
});

describe('data/products.csv', () => {
  it('parses into products with unique handles and SKUs, and every collection has members', async () => {
    const products = await loadProducts();
    const handles = products.map(({ handle }) => handle);
    const skus = products.flatMap(({ variants }) => variants.map(({ sku }) => sku));

    assert.equal(products.length, 14);
    assert.equal(new Set(handles).size, handles.length);
    assert.equal(new Set(skus).size, skus.length);
    for (const collection of COLLECTIONS) {
      assert.ok(expectedMembers(collection, products).length > 0, `${collection.handle} has no products`);
    }
  });
});
