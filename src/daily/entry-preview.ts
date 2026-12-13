import type { DailyReportV3, MaterialEntry, WorkItem } from '../domain/daily';
import { formatDailyReport } from './daily-formatter';
import { materialForReport, contactForReport, appendContactTask, applyContactPlannedDate, type ContactEditorDraft } from './entry-workflow';
import { splitWorkInput } from './input-workflow';

function emptyPreview(report: DailyReportV3): DailyReportV3 {
  return {
    ...report, siteNameSnapshot: '', tradeSections: [], standaloneMaterialEntries: [],
    supplies: [], contacts: [], specialItems: [],
  };
}

/** Preview the same work text committed by the input's Add action, without saving it. */
export function previewTradeEntry(report: DailyReportV3, tradeId: string, pendingWorkText = ''): string {
  const trade = report.tradeSections.find((entry) => entry.id === tradeId);
  if (!trade) return '';
  const pending = splitWorkInput(pendingWorkText, true).committed.map((text, index): WorkItem => ({
    id: `preview-work-${index}`, buildingRaw: '', startFloorRaw: '', startFloorNormalized: null,
    endFloorRaw: '', endFloorNormalized: null, locationId: null, locationTextSnapshot: '',
    taskId: null, taskTextSnapshot: text, note: '', sortOrder: trade.workItems.length + index,
    createdAt: '', updatedAt: '',
  }));
  return formatDailyReport({
    ...emptyPreview(report),
    tradeSections: [{ ...trade, status: 'complete', workItems: [...trade.workItems, ...pending] }],
    standaloneMaterialEntries: report.standaloneMaterialEntries.filter((entry) =>
      entry.entryType === 'independent' && entry.connectedTradeSectionId === tradeId),
  });
}

export function previewMaterialEntry(report: DailyReportV3, entry: MaterialEntry): string {
  const preview = emptyPreview(report);
  if (entry.entryType === 'independent') {
    const trade = report.tradeSections.find((trade) => trade.id === entry.connectedTradeSectionId);
    if (!trade) return '';
    preview.tradeSections = [{ ...trade, status: 'complete' }];
  }
  preview.standaloneMaterialEntries = [materialForReport(report, entry)];
  return formatDailyReport(preview);
}

export function previewContactEntry(report: DailyReportV3, editor: ContactEditorDraft): string {
  const draft = structuredClone(editor);
  appendContactTask(draft);
  applyContactPlannedDate(draft);
  const output = formatDailyReport({ ...emptyPreview(report), contacts: [contactForReport(draft.value)] });
  // A single contact has exactly one block heading and starts with the first list marker.
  return output.replace(/^-----------\n聯絡事項：\n1\./, '');
}
