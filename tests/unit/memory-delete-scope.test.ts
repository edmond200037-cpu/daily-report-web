import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createContact, createDailyDraft, createTrade, createWorkItem } from '../../src/domain/daily';
import { deleteMemory, loadDailyDraft, saveDailyDraft } from '../../src/data/daily-repository';
import { get, put } from '../../src/data/db.js';

vi.mock('../../src/config/runtime-config', () => ({ runtimeConfig: { mode: 'local' } }));

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('window', { dispatchEvent: vi.fn() });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe.each(['vendors', 'tasks'] as const)('刪除 %s 的草稿識別範圍', (kind) => {
  it.each([
    { label: '相同 ID 即使名稱已改仍刪除', linkedId: 'target', parent: 'trade-a', memoryParent: 'trade-a', text: '改名前名稱', removed: true },
    { label: '同工種無 ID 可用正規化名稱備援', linkedId: null, parent: 'trade-a', memoryParent: 'trade-a', text: '  共同名稱　', removed: true },
    { label: '同工種同名但不同 ID 保留', linkedId: 'other', parent: 'trade-a', memoryParent: 'trade-a', text: '共同名稱', removed: false },
    { label: '跨工種同名不同 ID 保留', linkedId: 'other', parent: 'trade-b', memoryParent: 'trade-a', text: '共同名稱', removed: false },
    { label: '跨工種同名無 ID 保留', linkedId: null, parent: 'trade-b', memoryParent: 'trade-a', text: '共同名稱', removed: false },
    { label: '草稿父工種不明時保留', linkedId: null, parent: null, memoryParent: 'trade-a', text: '共同名稱', removed: false },
    { label: '主檔父工種不明時保留名稱備援', linkedId: null, parent: 'trade-a', memoryParent: undefined, text: '共同名稱', removed: false },
    { label: '父工種皆不明仍不可猜測名稱備援', linkedId: null, parent: null, memoryParent: undefined, text: '共同名稱', removed: false },
  ])('$label', async ({ linkedId, parent, memoryParent, text, removed }) => {
    const store = kind === 'vendors' ? 'trade_vendors' : 'trade_tasks';
    await put(store, { id: 'target', name: '共同名稱', tradeTypeId: memoryParent });
    await put(store, { id: 'other', name: '共同名稱', tradeTypeId: 'trade-b' });
    const draft = createDailyDraft(null, '測試工地', '2026-12-11');
    const trade = createTrade('工種', kind === 'vendors' ? text : '', 0, parent, kind === 'vendors' ? linkedId : null);
    const work = createWorkItem(0);
    work.taskId = kind === 'tasks' ? linkedId : null;
    work.taskTextSnapshot = kind === 'tasks' ? text : '保留工項';
    trade.workItems = [work];
    draft.tradeSections = [trade];
    const contact = createContact(0);
    contact.tradeTypeId = parent;
    contact.vendorId = kind === 'vendors' ? linkedId : null;
    contact.vendorNameSnapshot = kind === 'vendors' ? text : '';
    contact.items = [{ id: 'contact-task', content: kind === 'tasks' ? text : '保留聯絡', sortOrder: 0, createdAt: draft.createdAt, updatedAt: draft.updatedAt }];
    draft.contacts = [contact];
    await saveDailyDraft(draft);
    const snapshot = { ...draft, id: 'snapshot', outputText: '既有定稿', templateVersion: 2, finalizedAt: draft.createdAt };
    await put('daily_reports', snapshot);

    const result = await deleteMemory(kind, 'target');

    if (kind === 'vendors') {
      expect(result?.tradeSections).toHaveLength(removed ? 0 : 1);
      expect(result?.contacts).toHaveLength(removed ? 0 : 1);
    } else {
      expect(result?.tradeSections[0].workItems).toHaveLength(removed ? 0 : 1);
      // 聯絡工項只有文字，名稱備援仍須比對父工種。
      const contactRemoved = Boolean(memoryParent && parent === memoryParent && text.trim() === '共同名稱');
      expect(result?.contacts).toHaveLength(contactRemoved ? 0 : 1);
    }
    expect(await loadDailyDraft()).toEqual(result);
    expect(await get(store, 'target')).toBeUndefined();
    expect(await get(store, 'other')).toMatchObject({ id: 'other' });
    expect(await get('daily_reports', 'snapshot')).toEqual(snapshot);
  });
});
