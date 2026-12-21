import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonIfPresent, scheduleDates, scheduleDiffPath } from '../../../scripts/lib/schedule-diff.mjs';

export function diffImageName(file) {
  return file.replace(/\.png$/i, '-diff.png');
}

function diffInputs(data, { gpvKey, dayArg }, changes) {
  const [today, tomorrow] = scheduleDates(data.fact);
  if (gpvKey) return [changes?.[today]?.[gpvKey], changes?.[tomorrow]?.[gpvKey]];
  return [changes?.[dayArg === 'tomorrow' ? tomorrow : today]];
}

export async function prepareDiff({ jsonPath, data, gpvKey, dayArg }) {
  const file = scheduleDiffPath(path.dirname(jsonPath), path.basename(jsonPath, '.json'));
  const changes = await readJsonIfPresent(file);
  if (!diffInputs(data, { gpvKey, dayArg }, changes).some(Boolean)) return null;
  return {
    globals: { __SCHEDULE_DIFF__: changes },
    script: fileURLToPath(new URL('./draw.js', import.meta.url)),
    style: fileURLToPath(new URL('./draw.css', import.meta.url)),
    query: { diff: '1' },
  };
}

export function diff({ targets }) {
  return {
    id: 'diff',
    targets,
    inputs: diffInputs,
    variant(job) {
      return { file: diffImageName(job.file), prepare: prepareDiff };
    },
  };
}
