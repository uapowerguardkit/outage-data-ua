import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { renderPlan } from './render-plan.mjs';

export const renderStateFile = 'render-state.json';

export function expectedImages(data) {
  return renderPlan(data).files;
}

export async function missingImages(dir, files) {
  const results = await Promise.all(files.map(async file => {
    try {
      const info = await stat(path.join(dir, file));
      return info.isFile() && info.size > 0;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return false;
    }
  }));
  return new Set(files.filter((_, index) => !results[index]));
}

export async function matchesState(dir, contentHash, diffHash) {
  try {
    const state = JSON.parse(await readFile(path.join(dir, renderStateFile), 'utf8'));
    return state?.contentHash === contentHash && state?.diffHash === diffHash;
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return false;
    throw error;
  }
}

export async function needsRender(dir, contentHash, files, diffHash) {
  if (!files.length || !await matchesState(dir, contentHash, diffHash)) return true;
  return (await missingImages(dir, files)).size > 0;
}

export async function stampRender(dir, contentHash, files, diffHash) {
  if (!files.length || (await missingImages(dir, files)).size) throw new Error(`Incomplete render in ${dir}`);
  await writeFile(path.join(dir, renderStateFile), JSON.stringify({ contentHash, diffHash }) + '\n');
}
