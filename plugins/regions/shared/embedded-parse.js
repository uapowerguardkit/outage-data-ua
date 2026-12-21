// Keep the exact source text for hashing. Braces inside string values or JSON5
// comments are part of the value, not the end of the embedded object.
function extractObject(html, key) {
  const marker = `DisconSchedule.${key} =`;
  const index = html.indexOf(marker);
  if (index < 0) throw new Error(`Marker \`${marker}\` not found`);
  let start = index + marker.length;
  while (/\s/.test(html[start])) start++;
  if (html[start] !== '{' && html[start] !== '[') {
    throw new Error(`Expected '{' or '[' after \`${marker}\``);
  }

  let depth = 0;
  let quote = null;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '/' && html[i + 1] === '/') {
      while (i < html.length && !/[\r\n]/.test(html[i])) i++;
    } else if (ch === '/' && html[i + 1] === '*') {
      const end = html.indexOf('*/', i + 2);
      if (end < 0) break;
      i = end + 1;
    } else if (ch === '{' || ch === '[') {
      depth++;
    } else if (ch === '}' || ch === ']') {
      if (--depth === 0) return html.slice(start, i + 1);
    }
  }
  throw new Error(`Unbalanced braces while extracting ${key} object`);
}

export default function parse(html, schedule) {
  const rawFact = extractObject(html, 'fact');
  const fact = schedule.parseLiteral(rawFact);
  let rawPreset = '';
  let preset = null;
  try {
    rawPreset = extractObject(html, 'preset');
    preset = schedule.parseLiteral(rawPreset);
  } catch {
    // The weekly schedule is optional. A malformed literal still contributes
    // its original bytes to the legacy hash if it was extracted successfully.
    if (rawPreset) console.warn('[WARN] Invalid weekly schedule');
  }
  const attention = schedule.textFromBlock(html, 'm-attention__text');
  return schedule.fromEmbedded({ fact, preset, rawFact, rawPreset, attention });
}
