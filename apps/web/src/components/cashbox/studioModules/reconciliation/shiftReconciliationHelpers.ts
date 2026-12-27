/**
 * shiftReconciliationHelpers.ts — Typed DTO parsers, strict input validators, and RBAC helpers
 * for CashRegisterShiftReconciliationPanel (Mandates 8n, 8be, 8bi, 8bm).
 */

import { formatShortEntityCode } from "@dental/shared";
import { isPlainRecord } from "../../../../lib/apiResponseHandler.js";
import { getCachedActiveStaffUser } from "../../../../services/offline/offlineStorage.js";
import { extractCachedStaffRole } from "../../../../native/workstation/workstationStandbyAndLeaseClient.js";
import { parseStrictKopecksBigInt } from "../../../../utils/strictNumberParsing.js";

const CASHBOX_RECONCILIATION_BLOCKED_ROLES: ReadonlySet<string> = new Set([
	"doctor",
	"assistant",
	"nurse",
	"senior_nurse",
	"dental_technician",
	"lab_technician",
	"call_center_operator",
	"marketer",
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const YEAR_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isValidUuidString(raw: string): boolean {
	return UUID_RE.test(raw.trim());
}

export function isValidYearMonthString(raw: string): boolean {
	return YEAR_MONTH_RE.test(raw.trim());
}

/**
 * Mandate 8n: Cashbox shift reconciliation & accounting adjustments are available to
 * owner, admin, accountant, manager, senior_admin, administrator, registrar, head_doctor, system_admin
 * (and solo_doctor owner), and strictly hidden (0px) for non-solo clinical roles ("doctor", etc.).
 */
export function canAccessCashboxReconciliation(params: {
	readonly userRole?: string | null | undefined;
	readonly clinicMode?: string | null | undefined;
}): boolean {
	const rawRole = params.userRole !== undefined
		? params.userRole
		: extractCachedStaffRole(getCachedActiveStaffUser());
	const normalizedRole = (rawRole ?? "").trim().toLowerCase();
	if (params.userRole !== undefined && normalizedRole === "doctor" && params.clinicMode !== "solo_doctor") {
		return false;
	}
	if (params.clinicMode === "solo_doctor") {
		return true;
	}
	if (!normalizedRole) {
		return true;
	}
	return !CASHBOX_RECONCILIATION_BLOCKED_ROLES.has(normalizedRole);
}

export interface CashShiftOptionItem {
	readonly id: string;
	readonly shiftNumber: number;
	readonly status: string;
	readonly openedAt: string;
	readonly cashBoxId?: string | undefined;
}

export interface AcquiringReconciliationSummary {
	readonly id: string;
	readonly provider: string;
	readonly reconciliationDate: string;
	readonly crmCardTotalKopecks: bigint;
	readonly terminalTotalKopecks: bigint;
	readonly deltaKopecks: bigint;
	readonly matchedCount: number;
	readonly unmatchedTerminalCount: number;
	readonly unmatchedCrmCount: number;
	readonly status: string;
	readonly createdAt: string;
}

export interface AcquiringReconciliationItemDto {
	readonly id: string;
	readonly reconciliationId: string;
	readonly matchStatus: string;
	readonly externalRrn: string | null;
	readonly externalTransactionId: string | null;
	readonly crmAmountKopecks: bigint | null;
	readonly terminalAmountKopecks: bigint | null;
	readonly resolutionNote: string | null;
	readonly resolvedAt: string | null;
}

export interface AccountingAdjustmentNoteDto {
	readonly id: string;
	readonly noteNumber: string;
	readonly noteKind: "debit_note" | "credit_note";
	readonly targetClosedPeriodYm: string;
	readonly postingOpenPeriodYm: string;
	readonly referenceEntityType: string;
	readonly referenceEntityId: string;
	readonly signedDeltaKopecks: bigint;
	readonly reason: string;
	readonly createdAt: string;
}

function readStr(rec: Record<string, unknown>, key: string): string | null {
	const val = rec[key];
	return typeof val === "string" && val.trim().length > 0 ? val.trim() : null;
}

function readNum(rec: Record<string, unknown>, key: string): number {
	const val = rec[key];
	if (typeof val === "number" && Number.isFinite(val)) return val;
	if (typeof val === "string" && /^-?\d+$/.test(val.trim())) return Number(val.trim());
	return 0;
}

function readBigIntOrNull(rec: Record<string, unknown>, key: string): bigint | null {
	const val = rec[key];
	if (typeof val === "bigint" || typeof val === "number" || typeof val === "string") {
		return parseStrictKopecksBigInt(val);
	}
	return null;
}

export function parseCashShiftOptions(unwrapped: unknown): CashShiftOptionItem[] {
	const rawList = Array.isArray(unwrapped)
		? unwrapped
		: isPlainRecord(unwrapped) && Array.isArray(unwrapped.shifts)
			? unwrapped.shifts
			: isPlainRecord(unwrapped) && Array.isArray(unwrapped.items)
				? unwrapped.items
				: [];

	const items: CashShiftOptionItem[] = [];
	for (const entry of rawList) {
		if (!isPlainRecord(entry)) continue;
		const id = readStr(entry, "id");
		if (!id) continue;
		const cashBoxId = readStr(entry, "cashBoxId") ?? undefined;
		items.push({
			id,
			shiftNumber: readNum(entry, "shiftNumber"),
			status: readStr(entry, "status") ?? "open",
			openedAt: readStr(entry, "openedAt") ?? "",
			...(cashBoxId ? { cashBoxId } : {}),
		});
	}
	return items;
}

export function parseAcquiringReconciliationsPayload(raw: Record<string, unknown>): {
	readonly reconciliations: AcquiringReconciliationSummary[];
	readonly items: AcquiringReconciliationItemDto[];
} {
	const rawRecs = Array.isArray(raw.reconciliations) ? raw.reconciliations : [];
	const rawItems = Array.isArray(raw.items) ? raw.items : [];

	const reconciliations: AcquiringReconciliationSummary[] = [];
	for (const entry of rawRecs) {
		if (!isPlainRecord(entry)) continue;
		const id = readStr(entry, "id");
		if (!id) continue;
		reconciliations.push({
			id,
			provider: readStr(entry, "provider") ?? "other",
			reconciliationDate: readStr(entry, "reconciliationDate") ?? "",
			crmCardTotalKopecks: readBigIntOrNull(entry, "crmCardTotalKopecks") ?? 0n,
			terminalTotalKopecks: readBigIntOrNull(entry, "terminalTotalKopecks") ?? 0n,
			deltaKopecks: readBigIntOrNull(entry, "deltaKopecks") ?? 0n,
			matchedCount: readNum(entry, "matchedCount"),
			unmatchedTerminalCount: readNum(entry, "unmatchedTerminalCount"),
			unmatchedCrmCount: readNum(entry, "unmatchedCrmCount"),
			status: readStr(entry, "status") ?? "matched",
			createdAt: readStr(entry, "createdAt") ?? "",
		});
	}

	const items: AcquiringReconciliationItemDto[] = [];
	for (const entry of rawItems) {
		if (!isPlainRecord(entry)) continue;
		const id = readStr(entry, "id");
		const reconciliationId = readStr(entry, "reconciliationId");
		if (!id || !reconciliationId) continue;
		items.push({
			id,
			reconciliationId,
			matchStatus: readStr(entry, "matchStatus") ?? "matched",
			externalRrn: readStr(entry, "externalRrn"),
			externalTransactionId: readStr(entry, "externalTransactionId"),
			crmAmountKopecks: readBigIntOrNull(entry, "crmAmountKopecks"),
			terminalAmountKopecks: readBigIntOrNull(entry, "terminalAmountKopecks"),
			resolutionNote: readStr(entry, "resolutionNote"),
			resolvedAt: readStr(entry, "resolvedAt"),
		});
	}

	return { reconciliations, items };
}

export function parseAccountingAdjustmentNotesPayload(
	raw: Record<string, unknown>,
): AccountingAdjustmentNoteDto[] {
	const rawNotes = Array.isArray(raw.notes)
		? raw.notes
		: Array.isArray(raw.items)
			? raw.items
			: [];

	const rawEntries: Array<{
		readonly id: string;
		readonly explicitNoteNumber: string | null;
		readonly fallback8: string;
		readonly fallback12: string;
		readonly entry: Record<string, unknown>;
	}> = [];
	const fallback8Counts = new Map<string, number>();
	const fallback12Counts = new Map<string, number>();

	for (const entry of rawNotes) {
		if (!isPlainRecord(entry)) continue;
		const id = readStr(entry, "id");
		if (!id) continue;
		const explicitNoteNumber = readStr(entry, "noteNumber");
		const fallback8 = formatShortEntityCode(id, 8);
		const fallback12 = formatShortEntityCode(id, 12);
		if (!explicitNoteNumber) {
			fallback8Counts.set(fallback8, (fallback8Counts.get(fallback8) ?? 0) + 1);
			fallback12Counts.set(fallback12, (fallback12Counts.get(fallback12) ?? 0) + 1);
		}
		rawEntries.push({ id, explicitNoteNumber, fallback8, fallback12, entry });
	}

	const notes: AccountingAdjustmentNoteDto[] = [];
	for (const { id, explicitNoteNumber, fallback8, fallback12, entry } of rawEntries) {
		const kindRaw = readStr(entry, "noteKind");
		const resolvedNoteNumber =
			explicitNoteNumber ??
			((fallback8Counts.get(fallback8) ?? 0) <= 1
				? fallback8
				: (fallback12Counts.get(fallback12) ?? 0) <= 1
					? fallback12
					: id);
		notes.push({
			id,
			noteNumber: resolvedNoteNumber,
			noteKind: kindRaw === "credit_note" ? "credit_note" : "debit_note",
			targetClosedPeriodYm: readStr(entry, "targetClosedPeriodYm") ?? "",
			postingOpenPeriodYm: readStr(entry, "postingOpenPeriodYm") ?? "",
			referenceEntityType: readStr(entry, "referenceEntityType") ?? "payment",
			referenceEntityId: readStr(entry, "referenceEntityId") ?? "",
			signedDeltaKopecks: readBigIntOrNull(entry, "signedDeltaKopecks") ?? 0n,
			reason: readStr(entry, "reason") ?? "",
			createdAt: readStr(entry, "createdAt") ?? "",
		});
	}
	return notes;
}

export function formatAcquiringProviderLabel(provider: string): string {
	switch (provider) {
		case "sberbank":
			return "Сбербанк";
		case "tbank":
			return "Т-Банк";
		case "sbp":
			return "СБП";
		case "manual_csv":
			return "Выгрузка файла";
		default:
			return "Терминал";
	}
}

export function formatAcquiringMatchStatusLabel(status: string): {
	readonly label: string;
	readonly tone: "success" | "warning" | "danger" | "neutral";
} {
	switch (status) {
		case "matched":
			return { label: "Совпадает", tone: "success" };
		case "terminal_only_unrecorded_in_crm":
			return { label: "Есть на терминале, нет в программе", tone: "warning" };
		case "crm_only_missing_on_terminal":
			return { label: "Есть в программе, нет на терминале", tone: "warning" };
		case "amount_mismatch":
			return { label: "Расхождение суммы", tone: "danger" };
		default:
			return { label: "Требует проверки", tone: "neutral" };
	}
}

export function formatReferenceEntityTypeLabel(entityType: string): string {
	switch (entityType) {
		case "payment":
			return "Платёж";
		case "invoice":
			return "Счёт";
		case "lab_settlement_act":
			return "Акт лаборатории";
		case "payroll_statement":
			return "Зарплатная ведомость";
		case "dms_registry":
			return "Реестр ДМС";
		case "expense":
			return "Расход";
		default:
			return entityType;
	}
}

export function computeDefaultPeriods(todayDateKey: string): {
	readonly closedYm: string;
	readonly openYm: string;
} {
	const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(todayDateKey.trim());
	if (!match) {
		return { closedYm: "2026-01", openYm: "2026-02" };
	}
	const year = Number(match[1]);
	const month = Number(match[2]);
	const openYm = `${year}-${String(month).padStart(2, "0")}`;
	const prevYear = month === 1 ? year - 1 : year;
	const prevMonth = month === 1 ? 12 : month - 1;
	const closedYm = `${prevYear}-${String(prevMonth).padStart(2, "0")}`;
	return { closedYm, openYm };
}
