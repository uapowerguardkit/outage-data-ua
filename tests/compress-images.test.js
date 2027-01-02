import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/compress-images.sh', import.meta.url));

test('compression skips only size and quality rejections, propagating real failures', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'compression-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const images = path.join(dir, 'new images');
  await mkdir(images);
  await writeFile(path.join(images, 'one image.png'), 'original');
  await writeFile(path.join(images, 'render-state.json'), '{}');
  const log = path.join(dir, 'input');
  const stub = '#!/bin/bash\nprintf "%s" "${!#}" > "$LOG"\nexit "$RESULT"\n';
  await writeFile(path.join(dir, 'pngquant'), stub, { mode: 0o700 });
  const run = result => execFileSync('bash', [script, images], {
    env: { PATH: dir + path.delimiter + process.env.PATH, LOG: log, RESULT: String(result) },
    stdio: 'pipe',
  });
  for (const status of [0, 98, 99]) {
    run(status);
    assert.equal(await readFile(log, 'utf8'), path.join(images, 'one image.png'));
  }
  assert.throws(() => run(1));
});
