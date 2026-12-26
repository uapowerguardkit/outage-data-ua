import { imageSize } from './labels.js';

const currentKey = 'pw_gpv_image_today';
const nextKey = 'pw_gpv_image_tomorrow';

export async function fetchSchedule({ url, request }) {
  const target = new URL(url);
  for (const key of [currentKey, nextKey]) target.searchParams.append('option_key[]', key);
  const { status, body } = await request(target.href);
  if (status !== 200) throw new Error('Image index request failed');
  let entries;
  try {
    entries = JSON.parse(body)?.['hydra:member'];
  } catch {
    throw new Error('Invalid image index');
  }
  if (!Array.isArray(entries)) throw new Error('Missing image index');

  async function download(key) {
    const matches = entries.filter(entry => entry?.option_key === key);
    if (key === nextKey && (!matches.length || (matches.length === 1 && matches[0].value === ''))) return undefined;
    if (matches.length !== 1) throw new Error('Missing or duplicate image entry');
    const { value, date } = matches[0];
    if (key === currentKey && value === '') return { pending: true };
    if (typeof value !== 'string' || !/^\/media\/\d{4}\/\d{2}\/[a-z0-9_-]+\.png$/i.test(value)) {
      throw new Error('Unexpected image path');
    }
    const stamp = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\+00:00|Z)$/.exec(date);
    if (!stamp) throw new Error('Missing image revision date');
    const image = await request(value, { encoding: 'base64', png: imageSize });
    if (image.status !== 200 || !image.body) throw new Error('Image request failed');
    return { revised: stamp[1], png: image.body };
  }

  const [today, tomorrow] = await Promise.all([download(currentKey), download(nextKey).catch(() => null)]);
  return { ok: true, html: JSON.stringify({ today, tomorrow }) };
}
