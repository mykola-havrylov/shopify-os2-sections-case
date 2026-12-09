import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_KB_BY_SIZE, readJpegSize, validateImage } from '../scripts/src/images.js';

const segment = (marker, payload) => {
  const header = Buffer.alloc(4);
  header[0] = 0xff;
  header[1] = marker;
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
};

const sof = (marker, width, height) => {
  const payload = Buffer.alloc(15);
  payload[0] = 8;
  payload.writeUInt16BE(height, 1);
  payload.writeUInt16BE(width, 3);
  return segment(marker, payload);
};

/** SOI, an APP0 segment, a frame header and padding up to the requested size. */
const jpeg = ({ width = 1600, height = 2000, marker = 0xc0, bytes = 0 } = {}) => {
  const parts = [Buffer.from([0xff, 0xd8]), segment(0xe0, Buffer.alloc(14)), sof(marker, width, height)];
  const body = Buffer.concat(parts);
  return Buffer.concat([body, Buffer.alloc(Math.max(0, bytes - body.length))]);
};

describe('readJpegSize', () => {
  it('reads the size from a baseline frame header after other segments', () => {
    assert.deepEqual(readJpegSize(jpeg({ width: 1600, height: 2000 })), { width: 1600, height: 2000 });
  });

  it('reads the size from a progressive frame header', () => {
    assert.deepEqual(readJpegSize(jpeg({ width: 2400, height: 1350, marker: 0xc2 })), { width: 2400, height: 1350 });
  });

  it('returns null for bytes that are not a JPEG', () => {
    assert.equal(readJpegSize(Buffer.from('\x89PNG\r\n\x1a\n0000000000')), null);
    assert.equal(readJpegSize(Buffer.from([0xff, 0xd8])), null);
  });

  it('returns null when the header is truncated before a frame header', () => {
    assert.equal(readJpegSize(jpeg().subarray(0, 24)), null);
  });

  it('returns null when a segment does not start with a marker', () => {
    const bytes = jpeg();
    bytes[2] = 0x00;
    assert.equal(readJpegSize(bytes), null);
  });
});

describe('validateImage', () => {
  const entry = { filename: 'cup.jpg', size: '1600x2000' };

  it('accepts a JPEG of the planned size within the byte limit', () => {
    assert.deepEqual(validateImage(entry, jpeg({ bytes: 100 * 1024 })), []);
  });

  it('reports a missing file', () => {
    assert.deepEqual(validateImage(entry, null), ['cup.jpg: missing']);
  });

  it('reports a file that is not a JPEG', () => {
    assert.deepEqual(validateImage(entry, Buffer.from('not an image')), ['cup.jpg: not a readable JPEG']);
  });

  it('reports a wrong pixel size', () => {
    assert.deepEqual(validateImage(entry, jpeg({ width: 1200, height: 1500 })), [
      'cup.jpg: 1200x1500, expected 1600x2000',
    ]);
  });

  it('reports a file over the byte limit for its size', () => {
    const limit = MAX_KB_BY_SIZE['1600x2000'];
    assert.deepEqual(validateImage(entry, jpeg({ bytes: (limit + 1) * 1024 })), [
      `cup.jpg: ${limit + 1} KB, the limit is ${limit} KB`,
    ]);
  });
});
