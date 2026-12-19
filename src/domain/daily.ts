import { localToday } from '../format/date-format';

export type TradeStatus = 'draft' | 'complete';
export interface WorkItem { id: string; buildingRaw: string; startFloorRaw: string; startFloorNormalized: string | null; endFloorRaw: string; endFloorNormalized: string | null; locationId: string | null; locationTextSnapshot: string; taskId: string | null; taskTextSnapshot: string; safetyCard?: boolean; note: string; sortOrder: number; createdAt: string; updatedAt: string; }
export type MaterialEntryType = 'normal' | 'independent';
export interface MaterialEntry { id: string; entryType?: MaterialEntryType; connectedTradeSectionId?: string | null; materialTypeId: string | null; materialTypeSnapshot: string; itemName: string; supplierId: string | null; supplierNameSnapshot: string; quantity: string; unit: string; specification: string; note: string; sortOrder: number; createdAt: string; updatedAt: string; }
export interface TradeSection { id: string; tradeTypeId: string | null; tradeNameSnapshot: string; vendorId: string | null; vendorNameSnapshot: string; workerCount: string; noWorkerCount?: boolean; safetyCardHolders?: string; workItems: WorkItem[]; materialEntries: MaterialEntry[]; status: TradeStatus; sortOrder: number; createdAt: string; updatedAt: string; }
export type SupplyType = 'concrete' | 'clsm' | 'rebar' | 'other';
export interface SupplyItem { id: string; type: SupplyType; name: string; strength: string; quantity: string; unit: string; sortOrder: number; createdAt: string; updatedAt: string; }
export interface ContactTask { id: string; content: string; sortOrder: number; createdAt: string; updatedAt: string; }
export interface ContactItem { id: string; tradeTypeId: string | null; tradeNameSnapshot: string; vendorId: string | null; vendorNameSnapshot: string; items: ContactTask[]; sortOrder: number; createdAt: string; updatedAt: string; }
export interface SpecialItem { id: string; content: string; sortOrder: number; createdAt: string; updatedAt: string; }
// 職安卡以工班（同工種所有廠商合計）為單位；職稱各自一列，未取得人數 = 職稱人數 − 已取得 − 已報名。
export interface SafetyCourseRegistration { id: string; date: string; count: string; }
export interface SafetyCardRole { id: string; jobTitleId: string | null; title: string; workerCount: string; obtained: string; registrations: SafetyCourseRegistration[]; sortOrder: number; createdAt: string; updatedAt: string; }
export interface SafetyCardGroup { id: string; tradeTypeId: string | null; tradeNameSnapshot: string; safetyRoles: SafetyCardRole[]; sortOrder: number; createdAt: string; updatedAt: string; }
export interface SharedDraftMetadata { userId: string; siteId: string; cloudId: string; reportDate: string; revision: number; }
export interface DailyReportV3 { id: 'current'; date: string; siteId: string | null; siteNameSnapshot: string; activeTab: 'engineering' | 'supplies' | 'contacts' | 'special'; tradeSections: TradeSection[]; standaloneMaterialEntries: MaterialEntry[]; supplies: SupplyItem[]; contacts: ContactItem[]; specialItems: SpecialItem[]; safetyCards?: SafetyCardGroup[]; createdAt: string; updatedAt: string; shared?: SharedDraftMetadata; }
export const DAILY_TEMPLATE_VERSION = 2;
export interface FinalizedDailyReport extends Omit<DailyReportV3, 'id'> { id: string; outputText: string; templateVersion: number; finalizedAt: string; }
export const timestamp = (): string => new Date().toISOString();
export const createDailyDraft = (siteId: string | null = null, siteNameSnapshot = '', date = localToday()): DailyReportV3 => { const now = timestamp(); return { id: 'current', date, siteId, siteNameSnapshot, activeTab: 'engineering', tradeSections: [], standaloneMaterialEntries: [], supplies: [], contacts: [], specialItems: [], createdAt: now, updatedAt: now }; };
export const createWorkItem = (sortOrder: number): WorkItem => ({ id: crypto.randomUUID(), buildingRaw: '', startFloorRaw: '', startFloorNormalized: null, endFloorRaw: '', endFloorNormalized: null, locationId: null, locationTextSnapshot: '', taskId: null, taskTextSnapshot: '', note: '', sortOrder, createdAt: timestamp(), updatedAt: timestamp() });
export const createMaterialEntry = (sortOrder: number, entryType: MaterialEntryType = 'normal'): MaterialEntry => ({ id: crypto.randomUUID(), entryType, connectedTradeSectionId: null, materialTypeId: null, materialTypeSnapshot: '', itemName: '', supplierId: null, supplierNameSnapshot: '', quantity: '', unit: '', specification: '', note: '', sortOrder, createdAt: timestamp(), updatedAt: timestamp() });
export const createTrade = (name: string, vendorName: string, sortOrder: number, tradeTypeId: string | null = null, vendorId: string | null = null): TradeSection => ({ id: crypto.randomUUID(), tradeTypeId, tradeNameSnapshot: name.trim(), vendorId, vendorNameSnapshot: vendorName.trim(), workerCount: '', workItems: [], materialEntries: [], status: 'draft', sortOrder, createdAt: timestamp(), updatedAt: timestamp() });
export const createSupply = (sortOrder: number, type: SupplyType = 'concrete'): SupplyItem => ({ id: crypto.randomUUID(), type, name: '', strength: '', quantity: '', unit: '', sortOrder, createdAt: timestamp(), updatedAt: timestamp() });
export const createContact = (sortOrder: number): ContactItem => ({ id: crypto.randomUUID(), tradeTypeId: null, tradeNameSnapshot: '', vendorId: null, vendorNameSnapshot: '', items: [], sortOrder, createdAt: timestamp(), updatedAt: timestamp() });
export const createSpecial = (sortOrder: number): SpecialItem => ({ id: crypto.randomUUID(), content: '', sortOrder, createdAt: timestamp(), updatedAt: timestamp() });
