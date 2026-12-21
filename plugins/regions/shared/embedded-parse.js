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

function parseObject(text) {
  try {
    return JSON.parse(text);
  } catch {
    // Accept comments, single quotes and unquoted keys without executing page code.
    return require('json5').parse(text);
  }
}

// Text of the «Шановні клієнти!» window (`.m-attention__text`) as plain text, one line per paragraph or line break.
// Returns null when the page has no such block or it is empty.
function extractAttention(html) {
  const idx = html.indexOf('class="m-attention__text"');
  if (idx === -1) return null;
  const start = html.indexOf('>', idx) + 1;
  // Find the matching </div>, counting nested divs
  const divRe = /<\/?div\b[^>]*>/gi;
  divRe.lastIndex = start;
  let depth = 1;
  let end = -1;
  let m;
  while ((m = divRe.exec(html))) {
    depth += m[0][1] === '/' ? -1 : 1;
    if (depth === 0) { end = m.index; break; }
  }
  if (end === -1) return null;
  const text = html.slice(start, end)
    .replace(/<br\s*\/?>|<\/p>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .split('\n')
    .map(line => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  return text || null;
}

module.exports = function parse(html, schedule) {
  const rawFact = extractObject(html, 'fact');
  const fact = parseObject(rawFact);
  let rawPreset = '';
  let preset = null;
  try {
    rawPreset = extractObject(html, 'preset');
    preset = parseObject(rawPreset);
  } catch (error) {
    // The weekly schedule is optional. A malformed literal still contributes
    // its original bytes to the legacy hash if it was extracted successfully.
    if (rawPreset) console.warn(`[WARN] Invalid preset: ${error.message}`);
  }
  return schedule.fromEmbedded({ fact, preset, rawFact, rawPreset, attention: extractAttention(html) });
};
