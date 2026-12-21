import { fileURLToPath } from 'node:url';

// Existing templates are also used by the single-image CLI and external previews.
export function templatePath(name) {
  return fileURLToPath(new URL(`../../templates/html/${name}.html`, import.meta.url));
}

const groupOrder = new Intl.Collator('en', { numeric: true });

export function groupKeys(data) {
  return Object.keys(data?.preset?.data ?? {})
    .filter(key => /^GPV\d+\.\d+$/i.test(key))
    .sort(groupOrder.compare);
}

export function groupRenderer({ id, template, suffix }) {
  const htmlPath = templatePath(template);
  return {
    id,
    plan(data) {
      return groupKeys(data).map(gpvKey => {
        const stem = gpvKey.replace(/^GPV(\d+)\.(\d+)$/i, 'gpv-$1-$2');
        return { htmlPath, file: `${stem}${suffix}.png`, gpvKey };
      });
    },
  };
}
