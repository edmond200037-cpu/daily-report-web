import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { SearchSource } from '@astryxdesign/core/Typeahead';
import { renderToStaticMarkup } from 'react-dom/server';
import { dailyMarkup } from './helpers/react-daily';
import { appState } from '../../src/app/state';
import { DailyInputs } from '../../src/app/react-daily-inputs';
import { createContact } from '../../src/domain/daily';
import { editContactEntry } from '../../src/daily/entry-workflow';
import type { NamedMemory } from '../../src/data/daily-repository';

const sources = vi.hoisted(() => new Map<string, SearchSource>());
vi.mock('@astryxdesign/core/Typeahead', () => ({
  Typeahead: ({ label, searchSource }: { label: string; searchSource: SearchSource }) => {
    sources.set(label, searchSource); return null;
  },
}));
vi.mock('../../src/app/react-suggest-input', () => ({
  SuggestInput: ({ label, searchSource }: { label: string; searchSource: SearchSource }) => {
    sources.set(label, searchSource); return null;
  },
}));
vi.mock('@astryxdesign/core/Dialog', () => ({ Dialog: ({ children }: { children: ReactNode }) => children }));
vi.mock('@astryxdesign/core/BottomSheet', () => ({
  BottomSheet: ({ isOpen, children }: { isOpen: boolean; children: ReactNode }) => isOpen ? children : null,
}));

const memory = (id: string, status?: NamedMemory['status'], usageCount = 0): NamedMemory => ({
  id, name: `記憶${id}`, normalizedName: `記憶${id}`, tradeTypeId: 'parent', status: status ?? 'confirmed',
  usageCount, finalizedUsageCount: 0, lastUsedAt: null, createdAt: '', updatedAt: '',
});
function render(rows: NamedMemory[]) {
  sources.clear();
  dailyMarkup(() => {
    appState.dailyTrades = rows;
    appState.dailyVendors = rows;
    appState.dailyTasks = rows;
    const contact = { ...createContact(0), tradeTypeId: 'parent', vendorId: 'candidate1', vendorNameSnapshot: '記憶candidate1' };
    appState.contactEditor = editContactEntry(contact, appState.daily.report.date);
  });
  return renderToStaticMarkup(<DailyInputs />);
}

describe('一般建議的記憶狀態邊界', () => {
  it.each(['選擇工種', '聯絡廠商', '聯絡工項'])('%s 排除套用一到三次候選，保留正式、人工確認及舊主檔', async (label) => {
    const rows = [1, 2, 3].map((count) => memory(`candidate${count}`, 'candidate', count));
    const legacy = memory('legacy');
    delete (legacy as Partial<NamedMemory>).status;
    rows.push(memory('fourth', 'confirmed', 4), memory('manual', 'confirmed', 1), legacy);
    const before = structuredClone(rows);
    render(rows);
    expect(await sources.get(label)!.search('記憶')).toEqual([
      { id: 'fourth', label: '記憶fourth' }, { id: 'manual', label: '記憶manual' },
      { id: 'legacy', label: '記憶legacy' }, { id: 'create', label: '記憶' },
    ]);
    expect(await sources.get(label)!.search('記憶candidate1')).toEqual([{ id: 'create', label: '記憶candidate1' }]);
    expect(rows).toEqual(before);
    expect(appState.contactEditor!.value.vendorId).toBe('candidate1');
    expect(appState.contactEditor!.value.vendorNameSnapshot).toBe('記憶candidate1');
  });

  it('千筆工種先排除候選，確認後重新提供建議且全部快取仍保留', async () => {
    const rows = Array.from({ length: 1000 }, (_, index) => memory(String(index).padStart(4, '0'), index < 500 ? 'candidate' : 'confirmed'));
    render(rows);
    const items = await sources.get('選擇工種')!.search('記憶');
    expect(items[0]).toEqual({ id: '0500', label: '記憶0500' });
    expect(items).toHaveLength(501);
    expect(appState.dailyTrades).toHaveLength(1000);
    rows[0].status = 'confirmed';
    render(rows);
    expect((await sources.get('選擇工種')!.search('記憶'))[0]).toEqual({ id: '0000', label: '記憶0000' });
  });
});
