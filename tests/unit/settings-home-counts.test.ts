import { beforeEach, describe, expect, it, vi } from 'vitest';

const repo = vi.hoisted(() => ({ listMemories: vi.fn(), listMaterialTypes: vi.fn(), listTemplates: vi.fn(), loadPoints: vi.fn() }));
vi.mock('../../src/data/daily-repository', () => ({ listMemories: repo.listMemories, listMaterialTypes: repo.listMaterialTypes, listTemplates: repo.listTemplates }));
vi.mock('../../src/water-level/repository.js', () => ({ loadPoints: repo.loadPoints }));
import { loadSettingsHomeCounts } from '../../src/app/settings-home-counts';

const rows = (length: number) => Array.from({ length }, (_, i) => ({ id: String(i), status: i ? 'confirmed' : 'candidate' }));

describe('設定首頁計數', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const sizes: Record<string, number> = { trades: 1, locations: 2, sites: 6 };
    repo.listMemories.mockImplementation(async (kind: string) => rows(sizes[kind]));
    repo.listMaterialTypes.mockResolvedValue(rows(3));
    repo.listTemplates.mockResolvedValue(rows(4));
    repo.loadPoints.mockResolvedValue(rows(5));
  });
  it('取各清單頂層列數，工種含候選', async () => {
    expect(await loadSettingsHomeCounts()).toEqual({ trades: 1, locations: 2, materials: 3, templates: 4, water: 5, sites: 6 });
    expect(repo.listMemories.mock.calls).toEqual([['trades', undefined, 'all'], ['locations'], ['sites']]);
    expect(repo.listMaterialTypes.mock.calls).toEqual([[]]);
  });
  it('空資料回真實的 0，再次載入讀到新值', async () => {
    repo.listTemplates.mockResolvedValueOnce([]);
    expect((await loadSettingsHomeCounts()).templates).toBe(0);
    expect((await loadSettingsHomeCounts()).templates).toBe(4);
  });
  it('讀取失敗就拒絕，不給假零', async () => {
    repo.loadPoints.mockRejectedValue(new Error('讀取失敗'));
    await expect(loadSettingsHomeCounts()).rejects.toThrow('讀取失敗');
  });
});
