import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const renderStateFile = 'render-state.json';

export function diffImageName(file) {
  return file.replace(/\.png$/i, '-diff.png');
}

export function expectedImages(data) {
  const groups = Object.keys(data?.preset?.data ?? {}).filter(key => /^GPV\d+\.\d+$/i.test(key));
  if (!groups.length) return [];
  const daily = ['gpv-all-today.png', 'gpv-all-tomorrow.png'];
  const variants = ['', '-emergency', '-week', '-summary', '-diff', '-emergency-diff'];
  return [
    ...groups.flatMap(key => variants.map(variant => key.replace(/^GPV(\d+)\.(\d+)$/i, `gpv-$1-$2${variant}.png`))),
    ...daily, ...daily.map(diffImageName),
  ];
}

async function hasCompleteImages(dir, files) {
  const results = await Promise.all(files.map(async file => {
    try {
      const info = await stat(path.join(dir, file));
      return info.isFile() && info.size > 0;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return false;
    }
  }));
  return files.length > 0 && results.every(Boolean);
}

export async function needsRender(dir, contentHash, files, diffHash) {
  try {
    const state = JSON.parse(await readFile(path.join(dir, renderStateFile), 'utf8'));
    if (state?.contentHash !== contentHash || state?.diffHash !== diffHash) return true;
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return true;
    throw error;
  }
  return !(await hasCompleteImages(dir, files));
}

export async function stampRender(dir, contentHash, files, diffHash) {
  if (!(await hasCompleteImages(dir, files))) throw new Error(`Incomplete render in ${dir}`);
  await writeFile(path.join(dir, renderStateFile), JSON.stringify({ contentHash, diffHash }) + '\n');
}
