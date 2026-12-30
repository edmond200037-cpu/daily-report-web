import { listMemories, listMaterialTypes, listTemplates } from '../data/daily-repository';
import { loadPoints } from '../water-level/repository.js';

export type SettingsHomeCounts = Record<'trades' | 'locations' | 'materials' | 'templates' | 'water' | 'sites', number>;

/** 各取子頁空搜尋時實際列出的頂層列（工種頁含候選）。 */
export async function loadSettingsHomeCounts(): Promise<SettingsHomeCounts> {
  const [trades, locations, materials, templates, water, sites] = await Promise.all([
    listMemories('trades', undefined, 'all'), listMemories('locations'), listMaterialTypes(), listTemplates(), loadPoints(), listMemories('sites'),
  ]);
  return { trades: trades.length, locations: locations.length, materials: materials.length, templates: templates.length, water: water.length, sites: sites.length };
}
