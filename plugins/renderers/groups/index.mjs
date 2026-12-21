import { groupKeys, templatePath } from '../shared.mjs';

const htmlPath = templatePath('groups-template');

export const groups = {
  id: 'groups',
  plan(data) {
    if (!groupKeys(data).length) return [];
    return [
      { htmlPath, file: 'gpv-all-today.png' },
      { htmlPath, file: 'gpv-all-tomorrow.png', dayArg: 'tomorrow' },
    ];
  },
};
