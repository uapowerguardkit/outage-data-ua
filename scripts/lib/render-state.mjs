import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { renderPlan } from './render-plan.mjs';

export const renderStateFile = 'render-state.json';

export function expectedImages(data) {
  return renderPlan(data).files;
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
