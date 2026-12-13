import { possibleDuplicateTradeIds } from '../daily/carry-forward';
import { HStack } from '@astryxdesign/core/HStack';
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { mountContent, unmountContent } from './react-content';
import { createReorderable } from '@astryxdesign/core';
import { createSwipe } from '@astryxdesign/core/Swipe';
import { useToast } from '@astryxdesign/core/Toast';
import { VStack } from '@astryxdesign/core/VStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { ToggleButton, ToggleButtonGroup } from '@astryxdesign/core/ToggleButton';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { effectiveSafetyCardWorkIds, safetyCardIssue } from '../daily/safety-card-formatter';
import { TextArea } from '@astryxdesign/core/TextArea';
import {
  Typeahead,
  type SearchSource,
  type SearchableItem,
} from '@astryxdesign/core/Typeahead';
import { Selector } from '@astryxdesign/core/Selector';
import { DateInput } from '@astryxdesign/core/DateInput';
import { SuggestInput } from './react-suggest-input';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Dialog } from '@astryxdesign/core/Dialog';
import { BottomSheet } from '@astryxdesign/core/BottomSheet';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { onDailyAddRequest, scrollToDailySection } from '../daily/add-bar';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { List, ListItem } from '@astryxdesign/core/List';
import { appState } from './state';
import { useAppVersion, notifyReact } from './react-store';
import { isReadOnlySite } from './sync-runtime';
import { finishTrade, saveContact, saveMaterial, scrollAndFocus } from '../daily/views/daily-events';
import {
  commitInputMemories,
  persistEntryDraft,
  showEntrySaveError,
} from '../daily/views/daily-entry';
import {
  subscribeWorkDrafts,
  workDraft,
  setWorkDraft,
  workSuggestions,
  clearWorkItemDetails,
} from '../daily/work-input';
import { splitWorkInput } from '../daily/input-workflow';
import { dailySyncLabel } from '../daily/views/daily-view';
import { previewTradeEntry, previewMaterialEntry, previewContactEntry } from '../daily/entry-preview';
import { canRestoreDetails, snapshotDetails, workDetailFields, workUndoScope } from '../daily/work-detail-undo';
import { applyLocationMemory, normalizeBuilding, normalizeFloor } from '../daily/floor';
import { discardMaterialEditor, duplicateMaterialEditor, materialDirty, startMaterialEditor } from '../daily/views/material-view';
import { discardContactEditor, startContactEntry } from '../daily/views/contact-view';
import {
  appendContactTask,
  updateContactTaskText,
  contactTaskParts,
  editContactEntry,
} from '../daily/entry-workflow';
import { recentTradeVendor } from '../daily/trade-picker';
import type { DailyDeleteUndo } from '../daily/daily-controller';
import type { TradeSection, WorkItem } from '../domain/daily';

const locked = () =>
  isReadOnlySite() || appState.dateSwitching || appState.workspaceSwitching;
const source = (rows: { id: string; name: string; status?: 'candidate' | 'confirmed' }[]): SearchSource => ({
  search: (query) => {
    const result: SearchableItem[] = rows
      .filter((row) => (row.status ?? 'confirmed') === 'confirmed' && row.name.includes(query))
      .map((row) => ({ id: row.id, label: row.name }));
    if (query.trim() && !result.some((row) => row.label === query.trim()))
      result.push({ id: 'create', label: query.trim() });
    return result;
  },
  bootstrap: () => [],
});
const CREATE_PREFIX = '加入「';
const selected = (text: string) => (text ? { id: text, label: text } : null);
function change(mutator: () => void) {
  if (locked()) return;
  mutator();
  notifyReact();
}
async function save() {
  try {
    await appState.daily.flush();
  } catch (error) {
    showEntrySaveError(error);
  }
  notifyReact();
}

// Swallows a pointer tap (not drag, long press or keyboard) on a reorder handle so Astryx's tap-to-reorder never starts.
function interceptHandleTap(root: HTMLElement, onTap?: (handle: HTMLElement) => void) {
  let down: { x: number; y: number; t: number } | null = null;
  const handleOf = (event: Event) =>
    (event.target as Element | null)?.closest<HTMLElement>('[data-astryx-list-reorder]') ?? null;
  const onDown = (event: PointerEvent) => {
    down = handleOf(event) ? { x: event.clientX, y: event.clientY, t: event.timeStamp } : null;
  };
  const onClick = (event: MouseEvent) => {
    const handle = handleOf(event);
    const start = down;
    down = null;
    if (!handle || !start || event.detail === 0 || handle.getAttribute('aria-disabled') === 'true') return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8 || event.timeStamp - start.t > 300) return;
    event.preventDefault();
    event.stopPropagation();
    onTap?.(handle);
  };
  root.addEventListener('pointerdown', onDown, true);
  root.addEventListener('click', onClick, true);
  return () => {
    root.removeEventListener('pointerdown', onDown, true);
    root.removeEventListener('click', onClick, true);
  };
}

function WorkEditor({ trade, work }: { trade: TradeSection; work: WorkItem }) {
  const [details, setDetails] = useState(false);
  const showToast = useToast();
  const edit = (mutator: () => void) =>
    change(() => appState.daily.updateTradeOutputData(trade.id, mutator));
  const locations = useMemo(
    () => source(appState.dailyLocations),
    [appState.dailyLocations],
  );
  const rowRef = useRef<HTMLElement | null>(null);
  // A pointer tap toggles details; keyboard (detail 0), drags and long holds stay with Astryx's reorder.
  useEffect(() => {
    const li = rowRef.current?.closest('li');
    if (!li) return;
    // List exposes no handle size prop. Keep its native gesture/keyboard
    // control, but give it a full touch target even when its hit band is clamped.
    const handle = li.querySelector<HTMLElement>('[data-astryx-list-reorder]');
    if (handle) {
      handle.style.minWidth = 'var(--spacing-12)';
      handle.style.minHeight = 'var(--spacing-12)';
      // Reserve the handle only beside the task input, leaving details full width.
      handle.style.position = 'absolute';
      // Undo List's negative hit-area margin and center the 12-unit handle on the 11-unit input.
      handle.style.marginBlock = '0';
      handle.style.insetBlockStart = 'calc(var(--spacing-2) + (var(--spacing-11) - var(--spacing-12)) / 2)';
      handle.style.insetInlineEnd = '0';
    }
    return interceptHandleTap(li, () => setDetails((open) => !open));
  }, []);
  return (
    <VStack gap={2} data-work={work.id} ref={rowRef}>
      <HStack gap={1} vAlign="center" style={{ paddingInlineEnd: 'calc(var(--spacing-12) + var(--spacing-2))' }}>
        <TextInput
          label="工項"
          isLabelHidden
          data-inline-work={work.id}
          value={work.taskTextSnapshot}
          size="lg"
          width="100%"
          isDisabled={locked()}
          onChange={(value) =>
            edit(() => {
              work.taskTextSnapshot = value;
              work.taskId = null;
            })
          }
        />
      </HStack>
      {details && (
        <VStack gap={2} data-work-details>
          <Grid columns={3} gap={2} data-work-floor-layout>
            <TextInput
              label="棟"
              size="lg"
              width="100%"
              placeholder="如 A"
              value={work.buildingRaw}
              isDisabled={locked()}
              onChange={(value) => edit(() => { work.buildingRaw = value; })}
              onBlur={() => {
                const value = normalizeBuilding(work.buildingRaw);
                if (value !== work.buildingRaw) edit(() => { work.buildingRaw = value; });
              }}
            />
            <TextInput
              label="起始樓層"
              size="lg"
              width="100%"
              inputMode="text"
              autoCapitalize="characters"
              hasAutoCorrect={false}
              hasSpellCheck={false}
              isDisabled={locked()}
              value={work.startFloorRaw}
              onChange={(value) =>
                edit(() => {
                  work.startFloorRaw = value;
                  work.startFloorNormalized = normalizeFloor(value);
                })
              }
              onBlur={() => {
                const value = normalizeFloor(work.startFloorRaw);
                if (value !== null && value !== work.startFloorRaw)
                  edit(() => {
                    work.startFloorRaw = value;
                  });
              }}
            />
            <TextInput
              label="結束樓層"
              size="lg"
              width="100%"
              inputMode="text"
              autoCapitalize="characters"
              hasAutoCorrect={false}
              hasSpellCheck={false}
              isDisabled={locked()}
              value={work.endFloorRaw}
              onChange={(value) =>
                edit(() => {
                  work.endFloorRaw = value;
                  work.endFloorNormalized = normalizeFloor(value);
                })
              }
              onBlur={() => {
                const value = normalizeFloor(work.endFloorRaw);
                if (value !== null && value !== work.endFloorRaw)
                  edit(() => {
                    work.endFloorRaw = value;
                  });
              }}
            />
          </Grid>
          <SuggestInput
            label="位置"
            searchSource={locations}
            value={work.locationTextSnapshot}
            isDisabled={locked()}
            onChange={(text) =>
              edit(() => {
                work.locationTextSnapshot = text;
                work.locationId = null;
              })
            }
            onPick={(item) =>
              edit(() => {
                work.locationTextSnapshot = item.label;
                applyLocationMemory(
                  work,
                  appState.dailyLocations.find((row) => row.id === item.id),
                );
              })
            }
          />
          <TextArea
            label="備註"
            size="lg"
            rows={2}
            isDisabled={locked()}
            ref={(element) => {
              element?.style.setProperty('field-sizing', 'content');
              element?.style.setProperty('min-height', 'calc(2lh + var(--spacing-2))');
            }}
            value={work.note}
            onChange={(value) =>
              edit(() => {
                work.note = value;
              })
            }
          />
          <Grid columns={2} gap={1} data-work-detail-actions>
            <Button
              label="完成，返回工項"
              size="lg"
              style={{ paddingInline: 'var(--spacing-1)' }}
              onClick={() => setDetails(false)}
            />
            <Button
              label="移除位置與備註"
              size="lg"
              style={{ paddingInline: 'var(--spacing-1)' }}
              onClick={() => {
                const before = snapshotDetails(work);
                const scope = workUndoScope(appState.daily.report);
                edit(() => clearWorkItemDetails(work));
                const undo = { scope, tradeId: trade.id, workId: work.id, before, cleared: snapshotDetails(work) };
                const dismiss = showToast({
                  body: '已移除位置與備註',
                  autoHideDuration: 6000,
                  endContent: (
                    <Button
                      label="復原"
                      size="lg"
                      onClick={() => {
                        if (locked() || !canRestoreDetails(undo, appState.daily.report)) return;
                        const current = appState.daily.trade(trade.id)?.workItems.find((row) => row.id === work.id);
                        if (!current) return;
                        edit(() => {
                          for (const key of workDetailFields)
                            current[key] = before[key] as never;
                        });
                        dismiss();
                      }}
                    />
                  ),
                });
              }}
            />
          </Grid>
        </VStack>
      )}

    </VStack>
  );
}

function EntryPreview({ text, emptyMessage = '填寫必要欄位後，這裡會顯示這筆的輸出文字。' }: { text: string; emptyMessage?: string }) {
  const [isOpen, setIsOpen] = useState(true);
  const contentId = useId();
  const firstLine = isOpen ? '' : (text || emptyMessage).split(/\r?\n/, 1)[0];
  return (
    <VStack gap={2} as="section" aria-label="輸出預覽" data-entry-preview="" style={{ maxHeight: '30dvh', overflowY: 'auto', minHeight: 0 }}>
      <Heading level={3} aria-label="輸出預覽" style={{ minWidth: 0 }}>
        <Button label="輸出預覽" variant="ghost" size="lg" width="100%"
          aria-expanded={isOpen} aria-controls={contentId}
          onClick={() => setIsOpen((open) => !open)}
          style={{ minHeight: 'var(--spacing-12)', justifyContent: 'space-between', textAlign: 'start' }}
          // Switch direction without a rotation transition: intermediate rotated
          // bounds must not overflow the preview's vertical scroll container.
          endContent={<Icon icon="chevronDown" style={{ transform: isOpen ? 'rotate(180deg)' : undefined }} />}
        >
          {isOpen ? '輸出預覽' : `輸出預覽 ${firstLine}`}
        </Button>
      </Heading>
      <VStack id={contentId} hidden={!isOpen} gap={0} style={{ minWidth: 0, display: isOpen ? undefined : 'none' }}>
        {text ? <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'inherit' }}>{text}</pre> : <Text>{emptyMessage}</Text>}
      </VStack>
    </VStack>
  );
}

// Only this footer preview subscribes: typing never notifies DailyInputs or
// changes Typeahead's key, focus, cursor or composition lifecycle.
function TradeEntryPreview({ trade }: { trade: TradeSection }) {
  const getSnapshot = () => workDraft(trade.id);
  const query = useSyncExternalStore(subscribeWorkDrafts, getSnapshot, getSnapshot);
  return <EntryPreview text={previewTradeEntry(appState.daily.report, trade.id, query)} />;
}

function TradeEditor({ trade }: { trade: TradeSection }) {
  const showToast = useToast();
  const removeWork = (workId: string) => {
    if (locked()) return;
    const restore = appState.daily.removeWorkItemForUndo(trade.id, workId);
    if (!restore) return;
    notifyReact();
    void save();
    const dismiss = showToast({
      body: '已刪除工項',
      autoHideDuration: 6000,
      endContent: (
        <Button
          label="復原"
          size="lg"
          onClick={() => {
            if (locked()) return;
            restore();
            dismiss();
            void save();
          }}
        />
      ),
    });
  };
  const swipe = createSwipe({
    trailing: [
      {
        id: 'delete',
        label: '刪除',
        variant: 'destructive',
        isDisabled: locked(),
        onActivate: ({ itemKey }) => removeWork(String(itemKey)),
      },
    ],
  });
  const [epoch, setEpoch] = useState(0);
  const [seed, setSeed] = useState(() =>
    selected(workDraft(trade.id)),
  );
  const composing = useRef(false);
  const composerInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!seed) return;
    // Resume the retained remainder through Typeahead's own token edit action.
    // No DOM value writes or replacement input: its engine keeps owning IME.
    queueMicrotask(() => {
      const input = composerInput.current;
      if (!input?.isConnected || composing.current) return;
      const previous = document.activeElement;
      input.click();
      input.setSelectionRange(input.value.length, input.value.length);
      // The first resume runs as the sheet opens: give focus back so the field being fixed keeps it.
      if (epoch === 0) {
        if (previous instanceof HTMLElement && previous !== document.body) previous.focus({ preventScroll: true });
        else input.blur();
      }
    });
  }, [epoch, seed]);
  const reorderable = createReorderable({
    onReorder: ({ key, to }) => {
      if (locked()) return;
      const from = trade.workItems.findIndex((row) => row.id === key);
      if (from < 0 || from === to) return;
      const before = trade.workItems.map((row) => row.id);
      appState.daily.reorderWorkItems(trade.id, from, to);
      notifyReact();
      void appState.daily.flush().catch((error) => {
        // Keep any text typed while IndexedDB was saving. Only restore the order.
        const current = appState.daily.trade(trade.id);
        if (current) {
          const rank = new Map(before.map((id, index) => [id, index]));
          current.workItems.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
          current.workItems.forEach((row, index) => row.sortOrder = index);
        }
        showEntrySaveError(error);
        notifyReact();
        alert('工項排序儲存失敗，已恢復原順序。');
      });
    },
    isReorderable: () => !locked(),
  });
  const setDraft = (value: string) => {
    setWorkDraft(trade.id, value);
    persistEntryDraft();
  };
  const add = (value: string) => {
    if (locked()) return;
    for (const name of splitWorkInput(value, true).committed)
      appState.daily.addWorkItem(
        trade.id,
        name,
        appState.dailyTasks.find(
          (row) => row.name === name && row.tradeTypeId === trade.tradeTypeId,
        )?.id ?? null,
      );
    setDraft('');
    setSeed(null);
    setEpoch((count) => count + 1);
    notifyReact();
    void commitInputMemories(false).catch(showEntrySaveError);
  };
  const queryChanged = (value: string) => {
    const parts = splitWorkInput(value);
    if (composing.current || !parts.committed.length) {
      setDraft(value);
      return;
    }
    if (locked()) return;
    for (const name of parts.committed)
      appState.daily.addWorkItem(trade.id, name);
    setDraft(parts.remainder);
    setSeed(selected(parts.remainder));
    // Typeahead owns its query; start the next input session only after the
    // committed delimiter has been consumed (never during composition).
    setEpoch((count) => count + 1);
    notifyReact();
    void commitInputMemories(false).catch(showEntrySaveError);
  };
  const choices = useMemo<SearchSource>(
    () => ({
      // The typed text, when it matches no suggestion, is offered as an explicit add row (no keyboard Enter needed on a phone).
      search: (text) =>
        (source(workSuggestions(trade, appState.dailyTasks, text)).search(text) as SearchableItem[]).map((row) =>
          row.id === 'create' ? { ...row, label: `${CREATE_PREFIX}${row.label}」` } : row),
      bootstrap: () => [],
    }),
    [trade],
  );
  const edit = (mutator: () => void) =>
    change(() => appState.daily.updateTradeOutputData(trade.id, mutator));
  const safetyCardWorks = trade.workItems.filter((work) => work.taskTextSnapshot.trim());
  const safetyCardIds = effectiveSafetyCardWorkIds(trade);
  const safetyCardTasks = [...new Set(safetyCardIds.map((id) => trade.workItems.find((work) => work.id === id)!.taskTextSnapshot.trim()).filter(Boolean))].join('、');
  const safetyIssue = safetyCardIssue(trade);
  const safetyCardMissing = !trade.safetyCardHolders?.trim();
  const safetyCardSummary = safetyCardMissing
    ? '職安卡 未調查'
    : `職安卡 ${trade.safetyCardHolders}/${trade.workerCount}${safetyCardTasks ? `・${safetyCardTasks}` : ''}`;
  return (
    <VStack
      gap={3}
      data-trade-editor={trade.id}
      onCompositionStart={() => {
        composing.current = true;
        appState.entryComposing = true;
      }}
      onCompositionEnd={(event) => {
        composing.current = false;
        appState.entryComposing = false;
        if ((event.target as HTMLElement).closest('.daily-work-composer'))
          queryChanged((event.target as HTMLInputElement).value);
      }}
    >
      <Grid columns={3} gap={2}>
        <TextInput
          label="工種"
          size="lg"
          data-daily-field="tradeNameSnapshot"
          value={trade.tradeNameSnapshot}
          isDisabled={locked()}
          onChange={(value) =>
            edit(() => {
              trade.tradeNameSnapshot = value;
              trade.tradeTypeId =
                appState.dailyTrades.find((row) => row.name === value)?.id ??
                null;
            })
          }
        />
        <TextInput
          label="廠商"
          size="lg"
          data-daily-field="vendorNameSnapshot"
          value={trade.vendorNameSnapshot}
          isDisabled={locked()}
          onChange={(value) =>
            change(() => {
              appState.daily.changeVendor(
                trade.id,
                value,
                appState.dailyVendors.find(
                  (row) =>
                    row.name === value && row.tradeTypeId === trade.tradeTypeId,
                )?.id ?? null,
              );
              if (!value)
                appState.daily.updateTradeOutputData(trade.id, () => {
                  trade.vendorNameSnapshot = '';
                  trade.vendorId = null;
                });
            })
          }
        />
        <TextInput
          label="人數"
          size="lg"
          inputMode="decimal"
          data-daily-field="workerCount"
          value={trade.workerCount}
          isDisabled={locked()}
          onChange={(value) =>
            edit(() => {
              trade.workerCount = value;
            })
          }
        />
      </Grid>
      <Collapsible
        trigger={
          <Text
            color={safetyCardMissing ? 'accent' : undefined}
            weight={safetyCardMissing ? 'bold' : undefined}
            style={{ minHeight: 'var(--spacing-12)', display: 'flex', alignItems: 'center', gap: 'var(--spacing-1)' }}
          >
            {safetyCardMissing && <Icon icon="warning" />}
            {safetyCardSummary}
          </Text>
        }
        isOpen={appState.safetyCardExpandedTradeId === trade.id}
        onOpenChange={(isOpen) => {
          appState.safetyCardExpandedTradeId = isOpen ? trade.id : null;
          notifyReact();
        }}
      >
        <VStack gap={2}>
          <TextInput
            label="職安卡取得人數"
            description="空白＝未調查"
            size="lg"
            inputMode="numeric"
            data-daily-field="safetyCardHolders"
            value={trade.safetyCardHolders ?? ''}
            isDisabled={locked()}
            onChange={(value) => change(() => appState.daily.updateSafetyCardHolders(trade.id, value))}
          />
          {safetyCardWorks.length > 1 && (
            <VStack gap={1}>
              <Text>列入：</Text>
              <ToggleButtonGroup
                label="列入職安卡的工項"
                type="multiple"
                size="lg"
                value={safetyCardIds}
                isDisabled={locked()}
                style={{ flexWrap: 'wrap', minWidth: 0, gap: 'var(--spacing-2)' }}
                onChange={(values) => change(() => {
                  for (const work of trade.workItems) {
                    const value = values.includes(work.id);
                    if (value !== (work.safetyCard === true))
                      appState.daily.updateWorkItemSafetyCard(trade.id, work.id, value);
                  }
                })}
              >
                {safetyCardWorks.map((work) => (
                  <ToggleButton
                    key={work.id}
                    value={work.id}
                    label={work.taskTextSnapshot.trim()}
                    size="lg"
                    style={{ maxWidth: '100%', minHeight: 'var(--spacing-12)', whiteSpace: 'normal', overflowWrap: 'anywhere' }}
                  />
                ))}
              </ToggleButtonGroup>
            </VStack>
          )}
        </VStack>
      </Collapsible>
      {safetyIssue?.kind === 'invalid' && <Text>{safetyIssue.message}</Text>}
      <Typeahead
        key={epoch}
        ref={composerInput}
        label="搜尋或輸入下一個工項"
        containerClassName="daily-work-composer"
        size="lg"
        searchSource={choices}
        value={seed}
        debounceMs={0}
        hasAutoFocus={epoch > 0}
        isDisabled={locked()}
        onChangeQuery={queryChanged}
        onChange={(item) => {
          if (item) add(item.id === 'create' ? item.label.slice(CREATE_PREFIX.length, -1) : item.label);
        }}
        onKeyDown={(event) => {
          // Enter without a highlighted suggestion commits the typed text
          // (pre-React behaviour); a highlighted one is picked by Typeahead.
          const input = event.target;
          if (
            !(input instanceof HTMLInputElement) ||
            event.key !== 'Enter' ||
            event.nativeEvent.isComposing ||
            event.keyCode === 229 ||
            composing.current ||
            input.getAttribute('aria-activedescendant')
          )
            return;
          event.preventDefault();
          add(input.value);
        }}
        emptySearchText="輸入工項後加入"
      />
      <List edge="flush" hasDividers reorderable={reorderable}>
        {trade.workItems.map((work) => (
          <ListItem
            key={work.id}
            itemKey={work.id}
            swipe={swipe}
            isDisabled={locked()}
            label={<WorkEditor trade={trade} work={work} />}
          />
        ))}
      </List>
      {!!appState.daily.linkedMaterialEntries(trade.id).length && (
        <Text>
          已連接 {appState.daily.linkedMaterialEntries(trade.id).length} 筆進料
        </Text>
      )}
    </VStack>
  );
}

function MaterialEditor({ connection }: { connection: ReactNode }) {
  const editor = appState.materialEditor!;
  const value = editor.value;
  // The note stays folded until asked for, unless the entry already has one.
  const [noteOpen, setNoteOpen] = useState(Boolean(value.note));
  const [autoFocusField] = useState(value.materialTypeSnapshot ? 'itemName' : 'materialTypeSnapshot');
  const fields = [
    ['materialTypeSnapshot', '材料類型'],
    ['itemName', '品名'],
    ['specification', '規格'],
    ['supplierNameSnapshot', '供應商'],
    ['quantity', '數量'],
    ['unit', '單位'],
  ] as const;
  return (
    <VStack gap={3} data-material-editor={editor.id}>
      <Grid columns={{ minWidth: 1, max: 2 }} gap={2}>
      {fields.map(([field, label]) =>
        field === 'quantity' ? (
          <TextInput
            key={field}
            label={label}
            size="lg"
            data-material-field={field}
            value={value[field]}
            inputMode={field === 'quantity' ? 'decimal' : 'text'}
            isDisabled={locked()}
            onChange={(text) => {
              value[field] = text;
              notifyReact();
            }}
          />
        ) : (
          <SuggestInput
            key={field}
            label={label}
            searchSource={source(
              field === 'materialTypeSnapshot'
                ? appState.materialTypes
                : appState.materialMemory
                    .filter(
                      (row) =>
                        row.fieldType ===
                          (field === 'supplierNameSnapshot'
                            ? 'supplier'
                            : field) &&
                        (field === 'unit' || field === 'supplierNameSnapshot' || !value.materialTypeId || row.materialTypeId === value.materialTypeId),
                    )
                    .map((row) => ({ id: row.id, name: row.value })),
            )}
            value={value[field]}
            hasAutoFocus={field === autoFocusField && !editor.originalId}
            isDisabled={locked()}
            onChange={(text) => {
              value[field] = text;
              if (field === 'materialTypeSnapshot') value.materialTypeId = appState.materialTypes.find((row) => row.name.trim() === text.trim())?.id ?? null;
              notifyReact();
            }}
            onPick={(item) => {
              value[field] = item.label;
              if (field === 'materialTypeSnapshot') {
                const type = appState.materialTypes.find((row) => row.name === value[field]);
                value.materialTypeId = type?.id ?? null;
                value.unit = type?.recentUnit ?? '';
                value.supplierNameSnapshot = type?.recentSupplierName ?? '';
              }
              if (field === 'itemName' && value.materialTypeId) {
                const type = appState.materialTypes.find((row) => row.id === value.materialTypeId);
                const specification = appState.materialMemory.filter((row) => row.materialTypeId === value.materialTypeId && row.fieldType === 'specification').sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))[0];
                if (!value.specification) value.specification = specification?.value ?? '';
                if (!value.unit) value.unit = type?.recentUnit ?? '';
                if (!value.supplierNameSnapshot) value.supplierNameSnapshot = type?.recentSupplierName ?? '';
              }
              notifyReact();
            }}
          />
        ),
      )}
      </Grid>
      {connection}
      {noteOpen ? (
        <TextArea
          label="進料備註"
          size="lg"
          value={value.note}
          onChange={(text) => {
            value.note = text;
            notifyReact();
          }}
          isDisabled={locked()}
        />
      ) : (
        <Button label="＋加備註" size="lg" variant="ghost" onClick={() => setNoteOpen(true)} />
      )}
      {editor.errors.map((error) => (
        <Text key={error}>{error.slice(error.indexOf(':') + 1)}</Text>
      ))}
    </VStack>
  );
}

function ContactEditor() {
  const editor = appState.contactEditor!;
  const [epoch, setEpoch] = useState(0);
  const reorderable = createReorderable({
    onReorder: ({ key, to }) => {
      if (locked()) return;
      const before = structuredClone(editor.value.items);
      const from = editor.value.items.findIndex((item) => item.id === key);
      const [item] = editor.value.items.splice(from, 1);
      editor.value.items.splice(to, 0, item);
      editor.value.items.forEach((row, index) => {
        row.sortOrder = index;
      });
      if (!persistEntryDraft()) editor.value.items = before;
      notifyReact();
    },
    isReorderable: () => !locked(),
  });
  const add = (value = editor.taskQuery) => {
    if (locked()) return;
    appendContactTask(editor, value);
    persistEntryDraft();
    setEpoch((count) => count + 1);
    notifyReact();
  };
  return (
    <VStack gap={3}>
      <Text>{editor.value.tradeNameSnapshot}</Text>
      <SuggestInput
        label="聯絡廠商"
        id="contact-vendor"
        searchSource={source(
          appState.dailyVendors.filter(
            (row) => row.tradeTypeId === editor.value.tradeTypeId,
          ),
        )}
        value={editor.value.vendorNameSnapshot}
        isDisabled={locked()}
        onChange={(text) => {
          editor.value.vendorNameSnapshot = text;
          editor.vendorQuery = text;
          persistEntryDraft();
          notifyReact();
        }}
        onPick={(item) => {
          editor.value.vendorNameSnapshot = item.label;
          editor.value.vendorId =
            appState.dailyVendors.find((row) => row.id === item.id)?.id ??
            null;
          persistEntryDraft();
          notifyReact();
        }}
      />
      <DateInput
        label="聯絡預定日期"
        size="lg"
        presentation="native"
        value={(editor.plannedDate || null) as never}
        isDisabled={locked()}
        onChange={(date) => {
          editor.plannedDate = date ?? '';
          editor.plannedDateChanged = true;
          persistEntryDraft();
          notifyReact();
        }}
      />
      <Typeahead
        key={epoch}
        label="聯絡工項"
        size="lg"
        searchSource={source(
          appState.dailyTasks.filter(
            (row) => row.tradeTypeId === editor.value.tradeTypeId,
          ),
        )}
        value={null}
        isDisabled={locked()}
        onChangeQuery={(text) => {
          editor.taskQuery = text;
          persistEntryDraft();
        }}
        onChange={(item) => {
          if (item) add(item.label);
        }}
      />
      <TextInput
        label="數量／規格"
        size="lg"
        value={editor.taskDetails ?? ''}
        onChange={(text) => {
          editor.taskDetails = text;
          persistEntryDraft();
          notifyReact();
        }}
        isDisabled={locked()}
      />
      <Button
        label="加入聯絡工項"
        data-daily-action="contact-add-task"
        size="lg"
        onClick={() => add()}
        isDisabled={locked()}
      />
      <List hasDividers reorderable={reorderable}>
        {editor.value.items.map((item) => (
          <ListItem
            key={item.id}
            itemKey={item.id}
            label={
              <TextInput
                label="聯絡內容"
                size="lg"
                value={
                  contactTaskParts(item.content, appState.daily.report.date)
                    .text
                }
                onChange={(text) => {
                  updateContactTaskText(
                    editor,
                    item.id,
                    text,
                    appState.daily.report.date,
                  );
                  persistEntryDraft();
                  notifyReact();
                }}
              />
            }
            endContent={
              <Button
                label="刪除此聯絡工項"
                size="lg"
                onClick={() => {
                  editor.value.items = editor.value.items.filter(
                    (row) => row.id !== item.id,
                  );
                  persistEntryDraft();
                  notifyReact();
                }}
              />
            }
          />
        ))}
      </List>
      {editor.errors.map((error) => (
        <Text key={error}>{error}</Text>
      ))}
    </VStack>
  );
}

/** Editors live in a bottom sheet so a long form never pushes the lists out of view; the actions stay pinned below it. */
function EditorSheet({ label, isOpen, onClose, footer, children }: { label: string; isOpen: boolean; onClose: () => void; footer: ReactNode; children: ReactNode }) {
  return (
    <BottomSheet label={label} isOpen={isOpen} onOpenChange={(open) => { if (!open) onClose(); }} purpose="info" height="tall" padding={0}>
      <Layout height="fill" content={<LayoutContent padding={4} label={label}>{children}</LayoutContent>}
        footer={<LayoutFooter hasDivider padding={4} label={`${label}操作`}>
          {appState.dailySaveState === 'conflict' && <Text as="p" role="alert">{dailySyncLabel()}</Text>}
          {footer}
        </LayoutFooter>} />
    </BottomSheet>
  );
}

function ReadOnlyDailyEntries() {
  const [expanded, setExpanded] = useState<string | null>(null);
  const report = appState.daily.report;
  const groups = [
    { key: 'trade', label: '施工紀錄', rows: report.tradeSections.map((trade) => ({ id: trade.id, label: `${trade.tradeNameSnapshot}｜${trade.vendorNameSnapshot || '待填廠商'}`, preview: () => previewTradeEntry(report, trade.id) })) },
    { key: 'material', label: '進料', rows: report.standaloneMaterialEntries.map((entry) => ({ id: entry.id, label: `${entry.materialTypeSnapshot} ${entry.itemName} ${entry.quantity} ${entry.unit} ${entry.supplierNameSnapshot}`, preview: () => previewMaterialEntry(report, entry) || '獨立進料尚未連接工種，不會輸出到日報。' })) },
    { key: 'contact', label: '聯絡事項', rows: report.contacts.map((contact) => ({ id: contact.id, label: `${contact.tradeNameSnapshot}｜${contact.vendorNameSnapshot}`, preview: () => previewContactEntry(report, editContactEntry(contact, report.date)) })) },
    { key: 'special', label: '特殊事項', rows: report.specialItems.map((item) => ({ id: item.id, label: item.content.trim() || '（尚未填寫）', preview: () => item.content })) },
  ];
  return <VStack gap={6} padding={4}>{groups.map((group) => <VStack key={group.key} gap={3} as="section" aria-label={group.label} data-daily-section={group.key}>
    <Heading level={2}>{group.label}</Heading>
    <List hasDividers>{group.rows.map((row) => {
      const key = `${group.key}:${row.id}`;
      return <ListItem key={row.id} label={<Button label={row.label} size="lg" variant="ghost" aria-expanded={expanded === key} onClick={() => setExpanded(expanded === key ? null : key)} />}
        description={expanded === key ? <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: 'inherit' }}>{row.preview()}</pre> : undefined} />;
    })}</List>
  </VStack>)}</VStack>;
}

export function DailyInputs() {
  useAppVersion();
  const [specialId, setSpecialId] = useState<string | null>(null);
  const [picker, setPicker] = useState<'trade' | 'contact' | null>(null);
  const [materialMenuId, setMaterialMenuId] = useState<string | null>(null);
  const materialMenuAnchorRef = useRef<((el: HTMLElement | null) => void) | null>(null);
  const [confirmation, setConfirmation] = useState<{
    text: string;
    run: () => void;
  } | null>(null);
  const showToast = useToast();
  const report = appState.daily.report;
  const editingTrade = report.tradeSections.find((trade) => trade.id === appState.daily.expandedId);
  const specialOpenId = appState.justAddedEntry?.kind === 'special' ? appState.justAddedEntry.id : specialId;
  const editingSpecial = report.specialItems.find((item) => item.id === specialOpenId);
  // Sheet visibility is derived from existing state; closing never marks the report dirty.
  const closeTrade = () => { if (!appState.daily.expandedId) return; appState.daily.expandedId = null; notifyReact(); };
  const closeSpecial = () => { appState.justAddedEntry = null; setSpecialId(null); notifyReact(); };
  const cancelMaterial = async () => {
    if (!appState.materialEditor || !(await discardMaterialEditor())) return;
    notifyReact();
  };
  const cancelContact = async () => {
    if (!appState.contactEditor || !(await discardContactEditor())) return;
    persistEntryDraft();
    notifyReact();
  };
  const rootRef = useRef<HTMLElement | null>(null);
  // Only material handle taps open actions; drags, long holds and keyboard stay with Astryx.
  useEffect(() => {
    const cleanups = [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-daily-section]') ?? [])].map((el) => interceptHandleTap(el,
      el.dataset.dailySection === 'material' ? (handle) => {
        if (locked()) return;
        const id = handle.closest<HTMLElement>('[data-material]')?.dataset.material;
        if (!id) return;
        materialMenuAnchorRef.current?.(handle);
        setMaterialMenuId(id);
      } : undefined));
    return () => cleanups.forEach((fn) => fn());
  }, []);
  const duplicateMaterialFromMenu = async () => {
    const id = materialMenuId;
    setMaterialMenuId(null);
    if (locked() || !id) return;
    // Let the menu release focus before the editor focuses its item-name field.
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    if (materialDirty() && !(await discardMaterialEditor())) return;
    if (locked()) return;
    const source = appState.daily.materialEntry(id);
    if (source) duplicateMaterialEditor(source);
    notifyReact();
  };
  useEffect(() => onDailyAddRequest((section) => {
    if (locked()) return;
    scrollToDailySection(section);
    appState.justAddedEntry = null;
    if (section === 'trade') setPicker('trade');
    else if (section === 'contact') { if (!appState.contactEditor) setPicker('contact'); }
    else if (section === 'material') {
      if (!appState.materialEditor) { startMaterialEditor('normal'); notifyReact(); }
    } else change(() => {
      appState.daily.addSpecial();
      appState.justAddedEntry = { kind: 'special', id: appState.daily.report.specialItems.at(-1)!.id };
    });
  }), []);
  const remove = async (
    kind: 'trade' | 'material' | 'contact' | 'special',
    id: string,
  ) => {
    if (locked()) return;
    const undo: DailyDeleteUndo | undefined =
      kind === 'trade'
        ? appState.daily.deleteTradeForUndo(id)
        : kind === 'material'
          ? appState.daily.deleteMaterialForUndo(id)
          : kind === 'contact'
            ? appState.daily.deleteContactForUndo(id)
            : appState.daily.deleteSpecialForUndo(id);
    if (!undo) return;
    notifyReact();
    try {
      await appState.daily.flush();
    } catch (error) {
      appState.daily.restoreDeletedItem(undo);
      showEntrySaveError(error);
      notifyReact();
      return;
    }
    const dismiss = showToast({
      body: '已刪除，6 秒內可復原',
      autoHideDuration: 6000,
      endContent: (
        <Button
          label="復原"
          size="lg"
          onClick={() => {
            if (locked()) return;
            appState.daily.restoreDeletedItem(undo);
            dismiss();
            void save();
          }}
        />
      ),
    });
  };
  const swipe = (kind: 'trade' | 'material' | 'contact' | 'special') =>
    createSwipe({
      trailing: [
        {
          id: 'delete',
          label: '刪除',
          variant: 'destructive',
          onActivate: ({ itemKey }) => {
            void remove(kind, String(itemKey));
          },
        },
      ],
    });
  const reorder = (kind: 'trade' | 'material' | 'contact' | 'special') =>
    createReorderable({
      isReorderable: () => !locked(),
      onReorder: ({ key, to }) => {
        if (locked()) return;
        const list =
          kind === 'trade'
            ? report.tradeSections
            : kind === 'material'
              ? report.standaloneMaterialEntries
              : kind === 'contact'
                ? report.contacts
                : report.specialItems;
        const from = list.findIndex((item) => item.id === key);
        if (from < 0 || from === to) return;
        const before = structuredClone(list);
        if (kind === 'trade') appState.daily.reorderTrades(from, to);
        else
          appState.daily.update(() => {
            const [item] = list.splice(from, 1);
            list.splice(to, 0, item as never);
            list.forEach((row, index) => {
              row.sortOrder = index;
            });
          });
        notifyReact();
        void appState.daily.flush().catch((error) => {
          list.splice(0, list.length, ...(before as never[]));
          showEntrySaveError(error);
          notifyReact();
        });
      },
    });
  const materialConnection = (entry: NonNullable<typeof appState.materialEditor>['value']) => (<Selector
                    label="連接工種"
                    size="lg"
                    value={entry.connectedTradeSectionId ?? ''}
                    options={[
                      { value: '', label: '不連接' },
                      ...report.tradeSections.map((trade) => ({
                        value: trade.id,
                        label: `${trade.tradeNameSnapshot}｜${trade.vendorNameSnapshot}`,
                      })),
                    ]}
                    isDisabled={locked()}
                    onChange={(value) => {
                      if (!appState.materialEditor?.originalId) {
                        if (locked()) return;
                        entry.entryType = value ? 'independent' : 'normal';
                        entry.connectedTradeSectionId = value || null;
                        notifyReact();
                        return;
                      }
                      const run = () => {
                        if (locked()) return;
                        if (value)
                          appState.daily.connectMaterial(value, entry.id);
                        else appState.daily.disconnectMaterial(entry.id);
                        const connected = appState.daily.materialEntry(entry.id);
                        if (connected) {
                          entry.entryType = connected.entryType;
                          entry.connectedTradeSectionId = connected.connectedTradeSectionId;
                        }
                        notifyReact();
                        void save();
                      };
                      if (
                        entry.connectedTradeSectionId &&
                        value &&
                        value !== entry.connectedTradeSectionId
                      )
                        setConfirmation({
                          text: `改接「${entry.itemName || entry.materialTypeSnapshot}」？\n\n${appState.daily.trade(entry.connectedTradeSectionId)?.tradeNameSnapshot ?? '原工種'} → ${appState.daily.trade(value)?.tradeNameSnapshot ?? '新工種'}\n\n兩個工種都會退回草稿。`,
                          run,
                        });
                      else run();
                    }}
                  />);
  if (isReadOnlySite()) return <ReadOnlyDailyEntries />;
  // Report arrays are mutated in place: compute these once per render, rather
  // than memoizing by identity or rescanning them in each list row.
  const duplicateTradeIds = possibleDuplicateTradeIds(report);
  const tradesById = new Map<string, TradeSection>();
  for (const trade of report.tradeSections) {
    if (!tradesById.has(trade.id)) tradesById.set(trade.id, trade);
  }
  return (
    <VStack
      ref={rootRef}
      gap={6}
      padding={4}
      onClick={(event) => event.stopPropagation()}
      onInput={(event) => event.stopPropagation()}
      onChange={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {appState.entrySaveError && (
        <Text role="alert">{appState.entrySaveError}</Text>
      )}
      <VStack gap={3} as="section" className="daily-section" aria-label="施工紀錄" data-daily-section="trade">
        <Heading level={2}>施工紀錄</Heading>
        <List hasDividers reorderable={reorder('trade')}>
          {report.tradeSections.map((trade) => {
            const works = trade.workItems.filter((work) => work.taskTextSnapshot.trim());
            return <ListItem key={trade.id} itemKey={trade.id} data-trade={trade.id}
              data-daily-action="toggle-trade" swipe={swipe('trade')} isDisabled={locked()}
              onClick={() => { appState.daily.expandedId = trade.id; notifyReact(); }}
              label={`${trade.tradeNameSnapshot}｜${trade.vendorNameSnapshot || '待填廠商'}`}
              description={`${duplicateTradeIds.has(trade.id) ? '可能重複 · ' : ''}${trade.status === 'complete' ? '資料齊全' : '未完成'} · ${trade.workerCount ? `${trade.workerCount} 人` : '人數未填'} · ${works[0]?.taskTextSnapshot || '尚未填工項'}${works.length > 1 ? `・另 ${works.length - 1} 項` : ''}`} />;
          })}
        </List>
      </VStack>
      <VStack gap={3} as="section" className="daily-section" aria-label="進料" data-daily-section="material">
        <Heading level={2}>進料</Heading>
        <List hasDividers reorderable={reorder('material')}>
          {report.standaloneMaterialEntries.map((entry) => {
            const trade = entry.connectedTradeSectionId ? tradesById.get(entry.connectedTradeSectionId) : null;
            return <ListItem key={entry.id} itemKey={entry.id} data-material={entry.id} swipe={swipe('material')}
              label={`${entry.materialTypeSnapshot} ${entry.itemName} ${entry.quantity} ${entry.unit} ${entry.supplierNameSnapshot}`}
              description={trade ? `已連接：${trade.tradeNameSnapshot}｜${trade.vendorNameSnapshot}` : '未連接'}
              isDisabled={locked()} onClick={() => { startMaterialEditor(entry.entryType ?? 'normal', entry); notifyReact(); }} />;
          })}
        </List>
        <DropdownMenu
          isMenuOpen={Boolean(materialMenuId && !locked() && appState.daily.materialEntry(materialMenuId))}
          onOpenChange={(open) => { if (!open) setMaterialMenuId(null); }}
          placement="start"
          renderTrigger={({ ref }) => {
            materialMenuAnchorRef.current = ref;
            return null;
          }}
          items={[{
            label: <Text style={{ minHeight: 'var(--spacing-11)', display: 'flex', alignItems: 'center' }}>複製此進料</Text>,
            isDisabled: locked(), onClick: () => { void duplicateMaterialFromMenu(); },
          }]}
        />
      </VStack>
      <VStack gap={3} as="section" className="daily-section" aria-label="聯絡事項" data-daily-section="contact">
        <Heading level={2}>聯絡事項</Heading>
        <List hasDividers reorderable={reorder('contact')}>
          {report.contacts.map((contact) => <ListItem key={contact.id} itemKey={contact.id} data-contact-card={contact.id}
            swipe={swipe('contact')} label={`${contact.tradeNameSnapshot}｜${contact.vendorNameSnapshot}`}
            description={contact.items.map((item) => item.content).join('；')} isDisabled={locked()}
            onClick={() => {
              const run = () => { appState.contactEditor = editContactEntry(contact, report.date); persistEntryDraft(); notifyReact(); };
              if (appState.contactEditor) setConfirmation({ text: '目前聯絡事項尚未儲存，是否放棄這次修改？', run }); else run();
            }} />)}
        </List>
      </VStack>
      <VStack gap={3} as="section" className="daily-section" aria-label="特殊事項" data-daily-section="special">
        <Heading level={2}>特殊事項</Heading>
        <List hasDividers reorderable={reorder('special')}>
          {report.specialItems.map((item) => (
            <ListItem key={item.id} itemKey={item.id} data-special={item.id} swipe={swipe('special')} isDisabled={locked()}
              label={item.content.trim() || '（尚未填寫）'} onClick={() => setSpecialId(item.id)} />
          ))}
        </List>
      </VStack>
      <EditorSheet label="施工紀錄" isOpen={Boolean(editingTrade)} onClose={closeTrade}
        footer={editingTrade && <VStack gap={3}>
          <TradeEntryPreview trade={editingTrade} />
          <Grid columns={2} gap={2}>
          <Button label="完成施工紀錄" data-daily-action="finish-entry" variant="primary" size="lg" isDisabled={locked()}
            clickAction={() => finishTrade(editingTrade.id)} />
          <Button label="關閉" size="lg" onClick={closeTrade} />
        </Grid></VStack>}>
        {editingTrade && <VStack gap={4}>
          <TradeEditor key={editingTrade.id} trade={editingTrade} />
        </VStack>}
      </EditorSheet>
      <EditorSheet label="進料" isOpen={Boolean(appState.materialEditor)} onClose={cancelMaterial}
        footer={<VStack gap={3}>
          {appState.materialEditor && <EntryPreview text={previewMaterialEntry(report, appState.materialEditor.value)}
            emptyMessage={appState.materialEditor.value.entryType === 'independent' && !appState.materialEditor.value.connectedTradeSectionId
              ? '獨立進料尚未連接工種，不會輸出到日報。' : undefined} />}
          <Grid columns={2} gap={2}>
          <Button label="儲存進料" data-daily-action="save-material" variant="primary" size="lg" isDisabled={locked()}
            clickAction={() => saveMaterial()} />
          <Button label="取消進料輸入" size="lg" clickAction={cancelMaterial} />
        </Grid></VStack>}>
        {appState.materialEditor && <VStack gap={4}>
          <MaterialEditor key={appState.materialEditor.id} connection={materialConnection(appState.materialEditor.value)} />
          {appState.materialEditor.originalId && <Button label="刪除進料" size="lg" variant="destructive" isDisabled={locked()} onClick={() => {
            const id = appState.materialEditor?.originalId;
            if (id) { appState.materialEditor = null; void remove('material', id); }
          }} />}
        </VStack>}
      </EditorSheet>
      <EditorSheet label="聯絡事項" isOpen={Boolean(appState.contactEditor)} onClose={cancelContact}
        footer={<VStack gap={3}>
          {appState.contactEditor && <EntryPreview text={previewContactEntry(report, appState.contactEditor)} />}
          <Grid columns={2} gap={2}>
          <Button label="完成聯絡事項" data-daily-action="save-contact" variant="primary" size="lg" isDisabled={locked()}
            clickAction={() => saveContact()} />
          <Button label="取消聯絡輸入" size="lg" clickAction={cancelContact} />
        </Grid></VStack>}>
        {appState.contactEditor && <VStack gap={4}>
          <ContactEditor key={appState.contactEditor.id} />
          {appState.contactEditor.originalId && <Button label="刪除聯絡事項" size="lg" variant="destructive" isDisabled={locked()} onClick={() => {
            const id = appState.contactEditor?.originalId;
            if (id) { appState.contactEditor = null; persistEntryDraft(); void remove('contact', id); }
          }} />}
        </VStack>}
      </EditorSheet>
      <EditorSheet label="特殊事項" isOpen={Boolean(editingSpecial)} onClose={closeSpecial}
        footer={editingSpecial && <Grid columns={2} gap={2}>
          <Button label="完成特殊事項" data-daily-action="toggle-special" variant="primary" size="lg" onClick={closeSpecial} />
          {appState.justAddedEntry?.kind === 'special' && appState.justAddedEntry.id === editingSpecial.id
            ? <Button label="取消新增" data-daily-action="cancel-new-entry" size="lg" onClick={() => {
              appState.justAddedEntry = null;
              void remove('special', editingSpecial.id);
            }} />
            : <Button label="關閉" size="lg" onClick={closeSpecial} />}
        </Grid>}>
        {editingSpecial && <VStack gap={4} data-special-editor={editingSpecial.id}>
          <TextArea
            label="特殊事項內容"
            size="lg"
            hasAutoFocus
            value={editingSpecial.content}
            onChange={(text) => change(() => appState.daily.update(() => { editingSpecial.content = text; }))}
            isDisabled={locked()}
          />
          <Button label="刪除特殊事項" size="lg" variant="destructive" isDisabled={locked()} onClick={() => {
            appState.justAddedEntry = null;
            void remove('special', editingSpecial.id);
          }} />
        </VStack>}
      </EditorSheet>
      <Dialog
        isOpen={picker !== null}
        onOpenChange={(open) => {
          if (!open) setPicker(null);
        }}
        padding={4}
      >
        <VStack gap={3}>
          <Heading level={2}>選擇工種</Heading>
          <Typeahead
            label="選擇工種"
            size="lg"
            searchSource={source(appState.dailyTrades)}
            value={null}
            isDisabled={locked()}
            onChange={(item) => {
              if (!item || locked()) return;
              const memory = appState.dailyTrades.find(
                (row) => row.id === item.id,
              );
              const vendor = memory
                ? recentTradeVendor(appState.dailyVendors, memory.id)
                : undefined;
              let next = '#contact-vendor';
              if (picker === 'contact')
                startContactEntry(
                  item.label,
                  vendor?.name ?? '',
                  memory?.id ?? null,
                  vendor?.id ?? null,
                );
              else {
                const created = appState.daily.addTradeEntry(
                  item.label,
                  memory?.id ?? null,
                  vendor,
                );
                next = `[data-trade-editor="${CSS.escape(created.id)}"] [data-daily-field="${created.vendorNameSnapshot ? 'workerCount' : 'vendorNameSnapshot'}"]`;
                void save();
              }
              setPicker(null);
              notifyReact();
              // Pre-React flow: jump to the next field after the Dialog
              // has returned focus to its trigger.
              setTimeout(() => scrollAndFocus(next), 0);
            }}
          />
          <Button
            label="取消選擇工種"
            size="lg"
            onClick={() => setPicker(null)}
          />
        </VStack>
      </Dialog>
      {confirmation && (
        <AlertDialog
          isOpen={true}
          onOpenChange={(open) => {
            if (!open) setConfirmation(null);
          }}
          title="確認操作"
          description={confirmation?.text ?? ''}
          actionLabel="確認"
          cancelLabel="取消"
          onAction={() => {
            confirmation?.run();
            setConfirmation(null);
          }}
        />
      )}
    </VStack>
  );
}

export function mountDailyInputs() {
  mountContent(<DailyInputs />);
}
export function unmountDailyInputs() {
  unmountContent();
}
