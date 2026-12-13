import { appState } from './state';
export const clearPwaUpdateTimeout = () => { if (appState.pwaUpdateTimeout !== undefined) { window.clearTimeout(appState.pwaUpdateTimeout); appState.pwaUpdateTimeout = undefined; } };
export { normalizeName as normalizeSearch } from '../format/normalization';

export const preStyle = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'inherit' } as const;
