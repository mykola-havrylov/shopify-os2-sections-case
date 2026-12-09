import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { listFiles, syncFiles, syncProductImages } from '../scripts/src/media.js';

/** Fake client answering each operation by its name; a handler may be a list of answers used in turn. */
function fakeClient(handlers) {
  const calls = [];
  const graphql = async (query, variables = {}) => {
    const name = /(?:query|mutation) (\w+)/.exec(query)[1];
    calls.push({ name, variables });
    const handler = handlers[name];
    assert.ok(handler, `unexpected operation ${name}`);
    return Array.isArray(handler) ? handler.shift()(variables) : handler(variables);
  };
  return { graphql, calls, find: (name) => calls.filter((call) => call.name === name) };
}

const fakeFetch = (status = 200) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(null, { status });
  };
  return { fetchImpl, calls };
};

const staged = (variables) => ({
  stagedUploadsCreate: {
    stagedTargets: variables.input.map(({ filename }) => ({
      url: `https://upload.example/${filename}`,
      resourceUrl: `https://resource.example/${filename}`,
      parameters: [{ name: 'content_type', value: 'image/jpeg' }],
    })),
    userErrors: [],
  },
});

const readImage = async (filename) => Buffer.from(filename);

const entries = [
  { filename: 'cup-white.jpg', alt: 'White cup', sku: 'CUP-WHT' },
  { filename: 'cup-blue.jpg', alt: 'Blue cup', sku: 'CUP-BLU' },
];

const productMedia = ({ media = [], variantMedia = {} } = {}) => ({
  productByIdentifier: {
    id: 'gid://p/1',
    media: { nodes: media.map((node) => ({ mediaContentType: 'IMAGE', ...node })) },
    variants: {
      nodes: [
        { id: 'gid://v/1', sku: 'CUP-WHT', media: { nodes: variantMedia['CUP-WHT'] ? [variantMedia['CUP-WHT']] : [] } },
        { id: 'gid://v/2', sku: 'CUP-BLU', media: { nodes: variantMedia['CUP-BLU'] ? [variantMedia['CUP-BLU']] : [] } },
      ],
    },
  },
});

const ready = [
  { id: 'gid://m/1', alt: 'White cup', status: 'READY' },
  { id: 'gid://m/2', alt: 'Blue cup', status: 'READY' },
];

const run = (client, options = {}) =>
  syncProductImages({ client, handle: 'tea-cup', entries, readImage, sleep: async () => {}, ...options });

describe('syncProductImages', () => {
  it('returns missing-product when the product does not exist', async () => {
    const client = fakeClient({ ProductMedia: () => ({ productByIdentifier: null }) });
    assert.deepEqual(await run(client), { status: 'missing-product' });
  });

  it('changes nothing when every image is present and linked', async () => {
    const linked = { 'CUP-WHT': { id: 'gid://m/1' }, 'CUP-BLU': { id: 'gid://m/2' } };
    const client = fakeClient({ ProductMedia: () => productMedia({ media: ready, variantMedia: linked }) });
    assert.deepEqual(await run(client), { status: 'unchanged' });
    assert.deepEqual(
      client.calls.map(({ name }) => name),
      ['ProductMedia', 'ProductMedia'],
    );
  });

  it('uploads missing images through staged targets, then links variants once media is READY', async () => {
    const fetch = fakeFetch();
    const client = fakeClient({
      ProductMedia: [
        () => productMedia({ media: [ready[0]] }),
        () => productMedia({ media: [ready[0], { id: 'gid://m/2', alt: 'Blue cup', status: 'PROCESSING' }] }),
        () => productMedia({ media: ready }),
      ],
      StagedUpload: staged,
      AttachMedia: () => ({ productUpdate: { product: { id: 'gid://p/1' }, userErrors: [] } }),
      SetVariantMedia: () => ({ productVariantsBulkUpdate: { userErrors: [] } }),
    });

    assert.deepEqual(await run(client, { fetchImpl: fetch.fetchImpl }), { status: 'uploaded' });

    assert.deepEqual(fetch.calls[0].init.headers, { content_type: 'image/jpeg' });
    assert.equal(fetch.calls[0].init.method, 'PUT');
    assert.deepEqual(client.find('AttachMedia')[0].variables.media, [
      { originalSource: 'https://resource.example/cup-blue.jpg', alt: 'Blue cup', mediaContentType: 'IMAGE' },
    ]);
    assert.deepEqual(client.find('SetVariantMedia')[0].variables.variants, [
      { id: 'gid://v/1', mediaId: 'gid://m/1' },
      { id: 'gid://v/2', mediaId: 'gid://m/2' },
    ]);
  });

  it('deletes FAILED images with a planned alt and uploads them again', async () => {
    const failed = { id: 'gid://m/9', alt: 'Blue cup', status: 'FAILED' };
    const client = fakeClient({
      ProductMedia: [() => productMedia({ media: [ready[0], failed] }), () => productMedia({ media: ready })],
      DeleteFiles: () => ({ fileDelete: { deletedFileIds: ['gid://m/9'], userErrors: [] } }),
      StagedUpload: staged,
      AttachMedia: () => ({ productUpdate: { product: { id: 'gid://p/1' }, userErrors: [] } }),
      SetVariantMedia: () => ({ productVariantsBulkUpdate: { userErrors: [] } }),
    });

    await run(client, { fetchImpl: fakeFetch().fetchImpl });
    assert.deepEqual(client.find('DeleteFiles')[0].variables, { fileIds: ['gid://m/9'] });
    assert.equal(client.find('AttachMedia')[0].variables.media[0].alt, 'Blue cup');
  });

  it('reports processing after the last attempt', async () => {
    const processing = ready.map((node) => ({ ...node, status: 'PROCESSING' }));
    const client = fakeClient({ ProductMedia: () => productMedia({ media: processing }) });
    const result = await run(client, { attempts: 2 });
    assert.equal(result.status, 'processing');
    assert.equal(client.find('ProductMedia').length, 3);
  });

  it('reports failed when Shopify could not process an image', async () => {
    const client = fakeClient({
      ProductMedia: [
        () => productMedia({ media: ready }),
        () => productMedia({ media: [ready[0], { id: 'gid://m/2', alt: 'Blue cup', status: 'FAILED' }] }),
      ],
    });
    assert.equal((await run(client)).status, 'failed');
  });

  it('throws when an upload fails', async () => {
    const client = fakeClient({ ProductMedia: () => productMedia(), StagedUpload: staged });
    await assert.rejects(run(client, { fetchImpl: fakeFetch(403).fetchImpl }), /Uploading cup-white.jpg failed/);
  });

  it('throws when a planned SKU has no variant', async () => {
    const client = fakeClient({ ProductMedia: () => productMedia({ media: ready }) });
    const extra = [...entries, { filename: 'cup-red.jpg', alt: 'White cup', sku: 'CUP-RED' }];
    await assert.rejects(run(client, { entries: extra }), /no variant with SKU CUP-RED/);
  });
});

describe('listFiles', () => {
  it('follows pagination and keys files by decoded file name', async () => {
    const file = (id, url) => ({ id, fileStatus: 'READY', image: url ? { url } : null });
    const client = fakeClient({
      Files: [
        () => ({
          files: {
            nodes: [file('f1', 'https://cdn.example/files/hero%20one.jpg?v=1'), file('f2', null)],
            pageInfo: { hasNextPage: true, endCursor: 'c1' },
          },
        }),
        () => ({
          files: {
            nodes: [file('f3', 'https://cdn.example/files/hero-two.jpg')],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        }),
      ],
    });

    const files = await listFiles(client);
    assert.deepEqual([...files.keys()], ['hero one.jpg', 'hero-two.jpg']);
    assert.deepEqual(
      client.calls.map(({ variables }) => variables.after),
      [null, 'c1'],
    );
  });
});

describe('syncFiles', () => {
  const heroes = [
    { filename: 'hero-one.jpg', alt: 'Hero one' },
    { filename: 'hero-two.jpg', alt: 'Hero two' },
  ];
  const files = (nodes) => () => ({ files: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } });

  it('uploads only files that are not READY in Content > Files', async () => {
    const client = fakeClient({
      Files: files([
        { id: 'f1', fileStatus: 'READY', image: { url: 'https://cdn.example/hero-one.jpg' } },
        { id: 'f2', fileStatus: 'FAILED', image: { url: 'https://cdn.example/hero-two.jpg' } },
      ]),
      StagedUpload: staged,
      CreateFiles: () => ({ fileCreate: { files: [{ id: 'f3' }], userErrors: [] } }),
    });

    const result = await syncFiles({ client, entries: heroes, readImage, fetchImpl: fakeFetch().fetchImpl });
    assert.deepEqual(result, [
      { filename: 'hero-one.jpg', status: 'exists' },
      { filename: 'hero-two.jpg', status: 'uploaded' },
    ]);
    assert.deepEqual(client.find('CreateFiles')[0].variables.files, [
      {
        originalSource: 'https://resource.example/hero-two.jpg',
        filename: 'hero-two.jpg',
        alt: 'Hero two',
        contentType: 'IMAGE',
        duplicateResolutionMode: 'REPLACE',
      },
    ]);
  });

  it('does not upload when every file exists', async () => {
    const client = fakeClient({
      Files: files(
        heroes.map(({ filename }) => ({ fileStatus: 'READY', image: { url: `https://cdn.example/${filename}` } })),
      ),
    });
    const result = await syncFiles({ client, entries: heroes, readImage });
    assert.deepEqual(
      result.map(({ status }) => status),
      ['exists', 'exists'],
    );
  });
});
