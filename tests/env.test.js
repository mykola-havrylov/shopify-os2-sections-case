import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { loadEnv } from '../scripts/src/env.js';

const KEY = 'OS2_SECTIONS_TEST_VALUE';

describe('loadEnv', () => {
  let dir;

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'os2-env-'));
  });

  after(async () => {
    delete process.env[KEY];
    await rm(dir, { recursive: true, force: true });
  });

  it('loads variables from the given file', async () => {
    const path = join(dir, 'test.env');
    await writeFile(path, `${KEY}=from-file\n`);
    loadEnv(path);
    assert.equal(process.env[KEY], 'from-file');
  });

  it('ignores a missing file', () => {
    assert.doesNotThrow(() => loadEnv(join(dir, 'missing.env')));
  });

  it('rethrows other errors', () => {
    assert.throws(
      () => loadEnv(dir),
      (error) => error.code !== 'ENOENT',
    );
  });
});
