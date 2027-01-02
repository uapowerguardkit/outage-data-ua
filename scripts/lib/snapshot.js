import { isDeepStrictEqual } from 'node:util';

function scheduleContent(snapshot) {
  if (snapshot == null) return null;
  // Exclude only run bookkeeping and derived hashes. Source update times are displayed.
  const { lastUpdated, lastUpdateStatus, meta, ...content } = snapshot;
  const { contentHash, attentionHash, ...metadata } = meta ?? {};
  return { ...content, meta: metadata };
}

export function hasScheduleChanges(previous, data) {
  return !isDeepStrictEqual(scheduleContent(previous), scheduleContent(data));
}
