import { confirmAction } from '../../app/react-confirm';
import { isPositiveDecimal } from '../../shared/decimal';
import type { MaterialEntry } from '../../domain/daily';
import { appState } from '../../app/state';
export const materialDirty = () => Boolean(appState.materialEditor && (!appState.materialEditor.originalId ? Boolean(appState.materialEditor.value.connectedTradeSectionId) || (['materialTypeSnapshot', 'itemName', 'supplierNameSnapshot', 'quantity', 'unit', 'specification', 'note'] as const).some((key) => appState.materialEditor!.value[key]?.trim()) : JSON.stringify(appState.materialEditor.value) !== JSON.stringify(appState.daily.materialEntry(appState.materialEditor.originalId))));
export function startMaterialEditor(entryType: 'normal' | 'independent', existing?: MaterialEntry): void { const value = existing ? structuredClone(existing) : { id: `draft:${crypto.randomUUID()}`, entryType, connectedTradeSectionId: null, materialTypeId: null, materialTypeSnapshot: '', itemName: '', supplierId: null, supplierNameSnapshot: '', quantity: '', unit: '', specification: '', note: '', sortOrder: appState.daily.report.standaloneMaterialEntries.length, createdAt: '', updatedAt: '' }; appState.materialEditor = { id: value.id, originalId: existing?.id ?? null, value, errors: [] }; }
export function duplicateMaterialEditor(source: MaterialEntry): void {
  startMaterialEditor(source.entryType ?? 'normal');
  Object.assign(appState.materialEditor!.value, {
    connectedTradeSectionId: source.connectedTradeSectionId && appState.daily.trade(source.connectedTradeSectionId) ? source.connectedTradeSectionId : null,
    materialTypeId: source.materialTypeId,
    materialTypeSnapshot: source.materialTypeSnapshot,
    specification: source.specification,
    unit: source.unit,
    supplierId: source.supplierId,
    supplierNameSnapshot: source.supplierNameSnapshot,
  });
}
export async function discardMaterialEditor(): Promise<boolean> { if (materialDirty() && !await confirmAction('目前進料內容尚未儲存，是否放棄這次修改？')) return false; appState.materialEditor = null; return true; }
export function materialValidation(entry: MaterialEntry): string[] { const errors: string[] = []; if (!entry.materialTypeSnapshot.trim()) errors.push('materialTypeSnapshot:請填寫材料類型。'); if (!entry.itemName.trim()) errors.push('itemName:請填寫品名。'); if (!entry.supplierNameSnapshot.trim()) errors.push('supplierNameSnapshot:請填寫供應商。'); if (!isPositiveDecimal(entry.quantity)) errors.push('quantity:請輸入大於 0 的數量。'); if (!entry.unit.trim()) errors.push('unit:請填寫單位。'); return errors; }
