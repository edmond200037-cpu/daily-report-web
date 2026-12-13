import { describe, expect, it } from 'vitest';
import type { NamedMemory } from '../../src/data/daily-repository';
import { createTrade, createWorkItem } from '../../src/domain/daily';
import { normalizeName } from '../../src/format/normalization';
import { workSuggestions } from '../../src/daily/work-input';

const trade = createTrade('設備', '甲廠商', 0, 'target');
const memory = (id: string, name: string, options: Partial<NamedMemory> = {}): NamedMemory => ({
  id, name, normalizedName: normalizeName(name), status: 'candidate', usageCount: 0, finalizedUsageCount: 0,
  lastUsedAt: null, createdAt: '', updatedAt: '', tradeTypeId: 'target', ...options,
});

describe('工項建議只對符合的記憶排序', () => {
  it('同名優先用已確認項，展示仍按使用次數、時間、ID 排序並維持六筆', () => {
    const confirmed = memory('confirmed', '  配管 A ', { status: 'confirmed', usageCount: 2 });
    const tasks = [
      memory('candidate', '配管 a', { usageCount: 90 }), confirmed,
      memory('b', '配管 b', { usageCount: 9, lastUsedAt: '2026-12-10' }),
      memory('c', '配管 c', { usageCount: 9, lastUsedAt: '2026-12-12' }),
      memory('a', '配管 d', { usageCount: 9, lastUsedAt: '2026-12-12' }),
      memory('e', '配管 e', { usageCount: 1 }), memory('f', '配管 f'),
      memory('g', '配管 g'), memory('foreign', '配管其他', { tradeTypeId: 'other', usageCount: 99 }),
    ];
    const snapshot = tasks.slice();
    const result = workSuggestions(trade, tasks, ' 配管  ');
    expect(result.map((row) => row.id)).toEqual(['a', 'c', 'b', 'confirmed', 'e', 'f']);
    expect(result[3]).toBe(confirmed);
    expect(tasks).toEqual(snapshot);
  });

  it('已加入的正規化工項在新增時排除，編輯時仍可選到', () => {
    const withWork = { ...trade, workItems: [{ ...createWorkItem(0), taskTextSnapshot: '  配管 A ' }] };
    const tasks = [memory('a', '配管 a'), memory('b', '配管 b')];
    expect(workSuggestions(withWork, tasks, '配管').map(({ id }) => id)).toEqual(['b']);
    expect(workSuggestions(withWork, tasks, '配管', true).map(({ id }) => id)).toEqual(['a', 'b']);
  });

  it('稽核大型記憶清單時，不讀非本工種的名稱或非命中的排序欄位', () => {
    let unrelatedNameReads = 0;
    let unmatchedRankReads = 0;
    const foreign = Array.from({ length: 1600 }, (_, index) => {
      const row = memory('foreign-' + index, '配管', { tradeTypeId: 'other', usageCount: index });
      return Object.defineProperty(row, 'name', { get: () => { unrelatedNameReads++; return '配管'; } });
    });
    const unmatched = Array.from({ length: 80 }, (_, index) => {
      const row = memory('unmatched-' + index, '吊料', { usageCount: index });
      return Object.defineProperty(row, 'usageCount', { get: () => { unmatchedRankReads++; return index; } });
    });
    expect(workSuggestions(trade, [...foreign, ...unmatched, memory('target', '配管')], '配管'))
      .toMatchObject([{ id: 'target' }]);
    expect({ unrelatedNameReads, unmatchedRankReads }).toEqual({ unrelatedNameReads: 0, unmatchedRankReads: 0 });
  });
});
