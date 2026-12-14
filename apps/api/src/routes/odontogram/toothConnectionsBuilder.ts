import {
	formatKopecksRu,
	LAB_ORDER_STATUS_LABELS_RU,
	LAB_WORK_TYPE_LABELS_RU,
} from "@dental/shared";
import { and, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import { type TenantDb, withTenantReadCtx } from "../../db/rls.js";
import {
	imagingStudies,
	invoiceItems,
	labItems,
	labOrders,
	patientImplantInstallations,
	patientInvoices,
	payments,
	serviceCatalogItems,
	toothStateHistory,
	toothStates,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
	visitDiaries,
	visitDiaryRevisions,
	visits,
	warrantyCertificates,
	xrayScans,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { fetchToothPeriodontalEvents } from "../periodontogram/index.js";
import { splitStoredPriceId } from "./planHelpers.js";
import { UUID_SHAPE } from "./types.js";

const toothConnectionsLog = createApiLogger("toothConnectionsBuilder");

const canalDataSchema = z
	.object({
		canalName: z.string().optional(),
		workingLengthMm: z.union([z.number(), z.string()]).optional(),
	})
	.passthrough();

const parsedToothNotesSchema = z
	.object({
		canals: z.array(canalDataSchema).optional(),
		isExternalWork: z.boolean().optional(),
		externalWork: z.boolean().optional(),
	})
	.passthrough();

export type ToothHistoryEventType =
	| "diary"
	| "diary_revision"
	| "plan"
	| "treatment_procedure"
	| "state_change"
	| "radiology_scan"
	| "periodontogram"
	| "invoice"
	| "lab_order"
	| "warranty";

export interface ToothTimelineLinks {
	visitId?: string | null | undefined;
	planId?: string | null | undefined;
	invoiceId?: string | null | undefined;
	labOrderId?: string | null | undefined;
	studyId?: string | null | undefined;
	certificateId?: string | null | undefined;
}

export interface ToothHistoryTimelineEvent {
	type: ToothHistoryEventType;
	date: Date | string;
	description: string;
	authorId: string;
	visitId?: string | null | undefined;
	isVoided?: boolean | undefined;
	studyId?: string | null | undefined;
	previewUrl?: string | null | undefined;
	scanType?: string | null | undefined;
	amountKopecks?: number | null | undefined;
	statusLabel?: string | null | undefined;
	links?: ToothTimelineLinks | undefined;
}

export interface ToothConnectionDiary {
	diaryId: string;
	visitId: string;
	dateIso: string;
	diagnosisIcd10: string | null;
	treatmentDescription: string | null;
	doctorName: string;
	isVoided: boolean;
}

export interface ToothConnectionPlanItem {
	planId: string;
	itemId: string;
	planName: string;
	serviceTitle: string;
	phase: number;
	quantity: number;
	priceKopecks: number;
	status: string;
	statusRu: string;
	createdAtIso: string;
}

export type ToothInvoicePaymentStatus = "paid" | "partial" | "debt" | "refunded";
export type ToothInvoicePaymentStatusRu = "Оплачен" | "Частично" | "Долг" | "Возврат";

export interface ToothConnectionInvoiceItem {
	name: string;
	quantity: number;
	totalKopecks: number;
}

export interface ToothConnectionInvoice {
	invoiceId: string;
	invoiceNumber: string;
	status: string;
	paymentStatus: ToothInvoicePaymentStatus;
	paymentStatusRu: ToothInvoicePaymentStatusRu;
	totalKopecks: number;
	totalKopecksStr: string;
	toothItemsTotalKopecks: number;
	paidKopecks: number;
	paidKopecksStr: string;
	debtKopecks: number;
	debtKopecksStr: string;
	refundedKopecks: number;
	visitId: string | null;
	planId: string | null;
	issuedAtIso: string | null;
	paidAtIso: string | null;
	createdAtIso: string;
	items: ToothConnectionInvoiceItem[];
}

export interface ToothConnectionLabOrder {
	labOrderId: string;
	orderNumber: string;
	workType: string;
	material: string;
	colorVita: string | null;
	status: string;
	statusRu: string;
	laboratoryName: string | null;
	dueDateIso: string | null;
	createdAtIso: string;
	priceKopecks: number;
	isWarranty: boolean;
}

export interface ToothConnectionScan {
	studyId: string;
	source: "imaging_study" | "xray_scan";
	title: string;
	modality: string;
	modalityRu: string;
	previewUrl: string;
	capturedAtIso: string;
	visitId: string | null;
	aiSummary: string | null;
}

export interface ToothWarrantyCertificateSummary {
	certificateId: string;
	certificateNumber: string;
	source: "certificate" | "implant_passport";
	status: string;
	statusRu: string;
	warrantyMonths: number;
	serviceLifeMonths: number;
	issuedAtIso: string;
	expiresAtIso: string;
	nextRecallDateIso: string | null;
	isPrognosticNoWarranty: boolean;
}

export interface ToothConnectionWarranty {
	isExternalWork: boolean;
	hasActiveWarranty: boolean;
	status:
		| "active"
		| "conditional"
		| "expired"
		| "voided"
		| "prognostic_none"
		| "external_no_warranty"
		| "none";
	statusRu: string;
	certificateNumber: string | null;
	expiresAtIso: string | null;
	warrantyMonths: number | null;
	certificates: ToothWarrantyCertificateSummary[];
}

export interface ToothConnectionPeriodontal {
	snapshotId: string;
	dateIso: string;
	description: string;
	authorId: string;
}

export interface ToothConnectionLinks {
	latestVisitId: string | null;
	latestPlanId: string | null;
	latestInvoiceId: string | null;
	latestLabOrderId: string | null;
	latestStudyId: string | null;
	latestCertificateId: string | null;
}

export interface ToothConnectionsResult {
	patientId: string;
	toothNumber: number;
	toothState: {
		state: string;
		stateRu: string;
		surfaces: string[];
		isExternalWork: boolean;
		updatedAtIso: string | null;
	};
	summary: {
		eventsCount: number;
		visitsCount: number;
		plansCount: number;
		invoicesCount: number;
		totalInvoicedKopecks: number;
		totalPaidKopecks: number;
		totalDebtKopecks: number;
		labOrdersCount: number;
		scansCount: number;
		hasActiveWarranty: boolean;
		isExternalWork: boolean;
	};
	events: ToothHistoryTimelineEvent[];
	pagination: {
		total: number;
		limit: number;
		offset: number;
		hasMore: boolean;
	};
	connections: {
		diaries: ToothConnectionDiary[];
		plans: ToothConnectionPlanItem[];
		invoices: ToothConnectionInvoice[];
		labOrders: ToothConnectionLabOrder[];
		scans: ToothConnectionScan[];
		warranty: ToothConnectionWarranty;
		periodontal: ToothConnectionPeriodontal[];
	};
	links: ToothConnectionLinks;
}

export interface ToothTimelineQueryOptions {
	limit?: number | undefined;
	offset?: number | undefined;
}

/**
 * Checks if a compound tooth string (e.g. "16, 17", "16-18", "1.6", "зуб 16") contains a specific FDI tooth number.
 */
export function isToothReferenced(
	diagnosisToothStr: string | null | undefined,
	targetTooth: number,
): boolean {
	if (!diagnosisToothStr || typeof diagnosisToothStr !== "string") return false;
	const trimmed = diagnosisToothStr.trim();
	if (!trimmed) return false;

	if (trimmed === String(targetTooth)) return true;

	const regex = new RegExp(`(?:^|[^0-9])${targetTooth}(?:[^0-9]|$)`);
	if (regex.test(trimmed)) return true;

	const rangeRegex = /(\d{1,2})\s*[-–—]\s*(\d{1,2})/g;
	let match: RegExpExecArray | null = null;
	while ((match = rangeRegex.exec(trimmed)) !== null) {
		const startStr = match[1];
		const endStr = match[2];
		if (startStr && endStr) {
			const start = Number.parseInt(startStr, 10);
			const end = Number.parseInt(endStr, 10);
			if (!Number.isNaN(start) && !Number.isNaN(end) && start <= end) {
				if (targetTooth >= start && targetTooth <= end) {
					return true;
				}
			}
		}
	}

	return false;
}

const TOOTH_STATE_LABELS: Record<string, string> = {
	caries: "кариес",
	pulpitis: "пульпит",
	periodontitis: "периодонтит",
	filled: "пломба / пролечен",
	done: "пломба / пролечен",
	crown: "коронка",
	planned_crown: "планируется коронка",
	temporary_crown: "временная коронка",
	missing: "отсутствует",
	healthy: "здоров",
	idle: "здоров",
	root_canal_treated: "депульпирован / каналы",
	treatment: "депульпирован / каналы",
	implant: "имплантат",
	planned_implant: "план. имплантат",
	root: "корень",
	retained: "ретинированный",
	impacted: "ретинированный",
	extracted: "удален",
	veneer: "винир",
	inlay: "вкладка",
	onlay: "вкладка / накладка",
	bridge: "мостовидный протез",
	bridge_abutment: "опора моста",
	wedge: "клиновидный дефект",
	attrition: "стираемость",
	calculus: "зубной камень",
	crack: "трещина",
	fracture: "перелом / скол",
	resorption: "резорбция",
	defective_restoration: "дефектная реставрация",
	gingivitis: "гингивит",
	recession: "рецессия десны",
	bleeding: "кровоточивость",
	pocket: "пародонтальный карман",
	mobility: "подвижность",
	mobility_i: "подвижность I ст.",
	mobility_ii: "подвижность II ст.",
	mobility_iii: "подвижность III ст.",
	mobility_iv: "подвижность IV ст.",
	furcation_i: "фуркация I",
	furcation_ii: "фуркация II",
	furcation_iii: "фуркация III",
};

export function formatToothStateLabel(state: string | null | undefined): string {
	if (!state) return "";
	const s = state.trim();
	if (s.includes("+")) {
		return s
			.split("+")
			.map((part) => {
				const trimmed = part.trim();
				return TOOTH_STATE_LABELS[trimmed.toLowerCase()] ?? trimmed;
			})
			.join(" + ");
	}
	return TOOTH_STATE_LABELS[s.toLowerCase()] ?? s;
}

export function formatToothStateTransition(
	previousState: string | null | undefined,
	newState: string,
	reason: string | null | undefined,
): string {
	const prevLabel = previousState ? formatToothStateLabel(previousState) : null;
	const newLabel = formatToothStateLabel(newState);
	const reasonSuffix = reason ? ` (${reason})` : "";
	if (prevLabel && prevLabel !== newLabel) {
		return `Статус зуба: ${prevLabel} → ${newLabel}${reasonSuffix}`;
	}
	return `Статус зуба: ${newLabel}${reasonSuffix}`;
}

const PROCEDURE_STATUS_LABELS_RU: Record<string, string> = {
	completed: "Выполнена",
	done: "Выполнена",
	proposed: "Запланирована",
	planned: "Запланирована",
	approved: "Утверждена",
	in_progress: "В процессе",
	cancelled: "Отменена",
	canceled: "Отменена",
	voided: "Отменена",
	draft: "Черновик",
};

export function formatProcedureStatusRu(status: string | null | undefined): string {
	if (!status) return "Запланирована";
	const normalized = status.trim().toLowerCase();
	return PROCEDURE_STATUS_LABELS_RU[normalized] ?? "Запланирована";
}

const PLAN_STATUS_LABELS_RU: Record<string, string> = {
	draft: "Черновик",
	active: "Активный",
	approved: "Утверждён",
	completed: "Завершён",
	rejected: "Отклонён",
};

export function formatPlanStatusRu(status: string | null | undefined): string {
	if (!status) return "В работе";
	return PLAN_STATUS_LABELS_RU[status.trim().toLowerCase()] ?? "В работе";
}

function isOpaqueMachineIdentifier(value: string): boolean {
	const trimmed = value.trim();
	if (UUID_SHAPE.test(trimmed)) return true;
	if (/^[0-9a-f]{24,}$/i.test(trimmed)) return true;
	if (/^(?:srv|svc|price|item|service)[-_][0-9a-z_-]{6,}$/i.test(trimmed) && !/[а-яё]/i.test(trimmed)) {
		return true;
	}
	return false;
}

export function resolvePlanItemServiceTitle(params: {
	itemName: string | null | undefined;
	catalogTitle: string | null | undefined;
	priceId: string | null | undefined;
}): string {
	const directItemName = params.itemName?.trim();
	if (directItemName && !isOpaqueMachineIdentifier(directItemName)) {
		return directItemName;
	}

	const catalogTitle = params.catalogTitle?.trim();
	if (catalogTitle && !isOpaqueMachineIdentifier(catalogTitle)) {
		return catalogTitle;
	}

	const rawPriceId = params.priceId?.trim() ?? "";
	if (rawPriceId.includes("::")) {
		const { name: legacyName } = splitStoredPriceId(rawPriceId);
		const trimmedLegacy = legacyName.trim();
		if (trimmedLegacy && !isOpaqueMachineIdentifier(trimmedLegacy)) {
			return trimmedLegacy;
		}
	}

	if (rawPriceId && /[а-яё]/i.test(rawPriceId) && !isOpaqueMachineIdentifier(rawPriceId)) {
		return rawPriceId;
	}

	return "Услуга по плану лечения";
}

const LAB_MATERIAL_LABELS_RU: Record<string, string> = {
	zirconia: "Диоксид циркония",
	zirconia_multilayer_gradient: "Многослойный диоксид циркония",
	emax: "Пресс-керамика E-Max",
	e_max: "Пресс-керамика E-Max",
	pfm: "Металлокерамика",
	metal_ceramic: "Металлокерамика",
	pmma: "Временная пластмасса PMMA",
	acrylic: "Акрил",
	co_cr: "Кобальт-хром (Co-Cr)",
	titanium: "Титан",
	gold: "Золотой сплав",
	composite: "Композитный материал",
};

function formatLabMaterialRu(material: string | null | undefined): string {
	const trimmed = material?.trim();
	if (!trimmed) return "Материал не указан";
	const mapped = LAB_MATERIAL_LABELS_RU[trimmed.toLowerCase()];
	if (mapped) return mapped;
	if (/[а-яё]/i.test(trimmed)) return trimmed;
	return trimmed;
}

const LAB_WORK_TYPE_MAP = new Map<string, string>(Object.entries(LAB_WORK_TYPE_LABELS_RU));
const LAB_STATUS_MAP = new Map<string, string>(Object.entries(LAB_ORDER_STATUS_LABELS_RU));

function formatLabWorkTypeRu(workType: string | null | undefined): string {
	const trimmed = workType?.trim();
	if (!trimmed) return "Ортопедическая конструкция";
	const direct = LAB_WORK_TYPE_MAP.get(trimmed);
	if (direct) return direct;
	const lower = trimmed.toLowerCase();
	if (lower.includes("crown")) return "Коронка";
	if (lower.includes("bridge")) return "Мостовидный протез";
	if (lower.includes("veneer")) return "Винир";
	if (lower.includes("inlay") || lower.includes("onlay")) return "Вкладка / Накладка";
	if (lower.includes("implant")) return "Протезирование на имплантате";
	if (/[а-яё]/i.test(trimmed)) return trimmed;
	return "Ортопедическая конструкция";
}

function formatLabStatusRu(status: string | null | undefined): string {
	const trimmed = status?.trim().toLowerCase() ?? "draft";
	return LAB_STATUS_MAP.get(trimmed) ?? "В работе";
}

function formatModalityRu(modality: string | null | undefined, kind: string | null | undefined): string {
	const raw = (modality || kind || "").trim().toLowerCase();
	if (raw.includes("cbct") || raw.includes("ct") || raw.includes("3d") || raw.includes("клкт")) {
		return "3D КТ (КЛКТ)";
	}
	if (raw.includes("optg") || raw.includes("opg") || raw.includes("panoram")) {
		return "Панорамный снимок ОПТГ";
	}
	if (raw.includes("photo") || raw.includes("intraoral")) {
		return "Фотопротокол";
	}
	return "Прицельный снимок RVG";
}

function buildSqlToothMatch(column: AnyPgColumn, toothNum: number): SQL<unknown> {
	const toothStr = String(toothNum);
	const boundaryRegex = `(^|[^0-9])${toothNum}([^0-9]|$)`;
	return sql`(${column} IS NOT NULL AND (${column} = ${toothStr} OR ${column} ~ ${boundaryRegex} OR ${column} ~ '[-–—]'))`;
}

function extractClinicalRecord(value: unknown): Record<string, unknown> | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		out[k] = v;
	}
	return out;
}

export function extractExternalWorkFlag(
	clinicalData: unknown,
	notes: string | null | undefined,
): boolean {
	const clin = extractClinicalRecord(clinicalData);
	if (clin && (clin.isExternalWork === true || clin.externalWork === true)) {
		return true;
	}
	if (notes && notes.trim().startsWith("{") && notes.trim().endsWith("}")) {
		try {
			const parsedJson: unknown = JSON.parse(notes);
			const parsed = parsedToothNotesSchema.safeParse(parsedJson);
			if (parsed.success && (parsed.data.isExternalWork === true || parsed.data.externalWork === true)) {
				return true;
			}
		} catch (err: unknown) {
			toothConnectionsLog.warn(
				{ err: safeLogError(err) },
				"[toothConnections] Не удалось разобрать JSON заметок зуба при проверке isExternalWork",
			);
		}
	}
	return false;
}

function normalizeSurfacesArray(surfaces: unknown): string[] {
	if (!Array.isArray(surfaces)) return [];
	return surfaces.filter((s): s is string => typeof s === "string" && s.trim().length > 0);
}

function toIsoStringSafe(value: Date | string | null | undefined): string {
	if (!value) return new Date(0).toISOString();
	if (value instanceof Date) return value.toISOString();
	const ts = Date.parse(value);
	return Number.isFinite(ts) ? new Date(ts).toISOString() : new Date(0).toISOString();
}

function resolveWarrantyItemToothMatch(itemsJson: unknown, toothNum: number): boolean {
	if (!Array.isArray(itemsJson)) return false;
	for (const entry of itemsJson) {
		if (!entry || typeof entry !== "object") continue;
		const toothVal =
			Reflect.get(entry, "toothNumber") ??
			Reflect.get(entry, "tooth") ??
			Reflect.get(entry, "toothFdi");
		if (typeof toothVal === "number" && toothVal === toothNum) return true;
		if (typeof toothVal === "string" && isToothReferenced(toothVal, toothNum)) return true;
	}
	return false;
}

export async function fetchToothConnectionsAndTimeline(
	orgId: string,
	patientId: string,
	toothNum: number,
	log?: FastifyBaseLogger,
	tx?: TenantDb,
	options?: ToothTimelineQueryOptions,
): Promise<ToothConnectionsResult> {
	const limit = Math.min(200, Math.max(1, Math.trunc(options?.limit ?? 50)));
	const offset = Math.max(0, Math.trunc(options?.offset ?? 0));
	const sqlScanLimit = Math.min(500, Math.max(150, offset + limit * 3));

	const run = async (txDb: TenantDb): Promise<ToothConnectionsResult> => {
		const events: ToothHistoryTimelineEvent[] = [];
		const activeLog = log ?? toothConnectionsLog;

		// 0. Current tooth state (including isExternalWork flag)
		const [currentStateRow] = await txDb
			.select()
			.from(toothStates)
			.where(
				and(
					eq(toothStates.organizationId, orgId),
					eq(toothStates.patientId, patientId),
					eq(toothStates.toothNumber, toothNum),
				),
			)
			.orderBy(desc(toothStates.updatedAt))
			.limit(1);

		const isExternalWork = currentStateRow
			? extractExternalWorkFlag(currentStateRow.clinicalData, currentStateRow.notes)
			: false;
		const currentStateRaw = currentStateRow?.state ?? "Healthy";
		const currentStateRu = formatToothStateLabel(currentStateRaw) || "здоров";
		const currentSurfaces = normalizeSurfacesArray(currentStateRow?.surfaces);

		// 1. Visit Diaries — SQL-level tooth filtering + ordering
		const diariesWithVisits = await txDb
			.select({
				diaryId: visitDiaries.id,
				visitId: visitDiaries.visitId,
				diagnosisTooth: visitDiaries.diagnosisTooth,
				diagnosisIcd10: visitDiaries.diagnosisIcd10,
				treatmentDescription: visitDiaries.treatmentDescription,
				anamnesis: visitDiaries.anamnesis,
				statusLocalis: visitDiaries.statusLocalis,
				version: visitDiaries.version,
				createdAt: visitDiaries.createdAt,
				updatedAt: visitDiaries.updatedAt,
				doctorId: visitDiaries.doctorId,
				doctorFullName: users.fullName,
				visitStatus: visits.status,
			})
			.from(visitDiaries)
			.leftJoin(visits, eq(visits.id, visitDiaries.visitId))
			.leftJoin(users, eq(users.id, visitDiaries.doctorId))
			.where(
				and(
					eq(visitDiaries.patientId, patientId),
					eq(visitDiaries.organizationId, orgId),
					buildSqlToothMatch(visitDiaries.diagnosisTooth, toothNum),
				),
			)
			.orderBy(desc(visitDiaries.createdAt))
			.limit(sqlScanLimit);

		const matchingDiaries = diariesWithVisits.filter((d) =>
			isToothReferenced(d.diagnosisTooth, toothNum),
		);

		const connectedDiaries: ToothConnectionDiary[] = [];
		const matchedDiaryIds: string[] = [];
		for (const d of matchingDiaries) {
			matchedDiaryIds.push(d.diaryId);
			const isVoided = d.visitStatus === "voided";
			const prefix = isVoided ? "[АННУЛИРОВАННЫЙ ВИЗИТ] " : "";
			const doctorName = d.doctorFullName?.trim() || "Врач клиники";
			const descParts: string[] = [];

			if (d.diagnosisIcd10) {
				descParts.push(`Диагноз: ${d.diagnosisIcd10}`);
			}
			if (d.statusLocalis) {
				descParts.push(`Status localis: ${d.statusLocalis}`);
			}
			if (d.treatmentDescription) {
				descParts.push(`Лечение: ${d.treatmentDescription}`);
			} else if (d.anamnesis) {
				descParts.push(`Анамнез: ${d.anamnesis}`);
			}

			connectedDiaries.push({
				diaryId: d.diaryId,
				visitId: d.visitId,
				dateIso: toIsoStringSafe(d.createdAt),
				diagnosisIcd10: d.diagnosisIcd10 ?? null,
				treatmentDescription: d.treatmentDescription ?? null,
				doctorName,
				isVoided,
			});

			events.push({
				type: "diary",
				date: d.createdAt,
				description: `${prefix}${descParts.join(" | ") || "Запись осмотра зуба"} (Версия ${d.version || 1})`,
				authorId: doctorName,
				visitId: d.visitId,
				isVoided,
				links: { visitId: d.visitId },
			});
		}

		// 2. Diary Revisions (Audit trail)
		if (matchedDiaryIds.length > 0) {
			const revisions = await txDb
				.select({
					id: visitDiaryRevisions.id,
					diaryId: visitDiaryRevisions.diaryId,
					revisedAt: visitDiaryRevisions.revisedAt,
					revisionReason: visitDiaryRevisions.revisionReason,
					previousDiagnosisTooth: visitDiaryRevisions.previousDiagnosisTooth,
					previousTreatmentDescription: visitDiaryRevisions.previousTreatmentDescription,
					authorName: users.fullName,
				})
				.from(visitDiaryRevisions)
				.leftJoin(users, eq(users.id, visitDiaryRevisions.revisedByUserId))
				.where(
					and(
						eq(visitDiaryRevisions.organizationId, orgId),
						inArray(visitDiaryRevisions.diaryId, matchedDiaryIds),
					),
				)
				.orderBy(desc(visitDiaryRevisions.revisedAt))
				.limit(sqlScanLimit);

			for (const rev of revisions) {
				if (isToothReferenced(rev.previousDiagnosisTooth, toothNum)) {
					const matchingDiary = connectedDiaries.find((d) => d.diaryId === rev.diaryId);
					events.push({
						type: "diary_revision",
						date: rev.revisedAt,
						description: `Ревизия записи: ${rev.revisionReason || "Корректировка дневника"} (ранее: ${rev.previousTreatmentDescription || "нет данных"})`,
						authorId: rev.authorName?.trim() || "Администратор",
						visitId: matchingDiary?.visitId ?? null,
						links: matchingDiary?.visitId ? { visitId: matchingDiary.visitId } : undefined,
					});
				}
			}
		}

		// 3. Treatment Plan Items — LEFT JOIN serviceCatalogItems to resolve human Russian name
		const rawPlanItems = await txDb
			.select({
				planId: treatmentPlans.id,
				planName: treatmentPlans.name,
				planStatus: treatmentPlans.status,
				createdAt: treatmentPlans.createdAt,
				itemId: treatmentPlanItemsNew.id,
				itemName: treatmentPlanItemsNew.name,
				priceId: treatmentPlanItemsNew.priceId,
				phase: treatmentPlanItemsNew.phase,
				quantity: treatmentPlanItemsNew.quantity,
				priceKopecks: treatmentPlanItemsNew.priceKopecks,
				catalogTitle: serviceCatalogItems.title,
				doctorName: users.fullName,
			})
			.from(treatmentPlanItemsNew)
			.innerJoin(treatmentPlans, eq(treatmentPlans.id, treatmentPlanItemsNew.planId))
			.leftJoin(
				serviceCatalogItems,
				and(
					eq(serviceCatalogItems.organizationId, orgId),
					or(
						eq(
							sql`${serviceCatalogItems.id}::text`,
							sql`split_part(${treatmentPlanItemsNew.priceId}, '::', 1)`,
						),
						eq(
							serviceCatalogItems.code,
							sql`split_part(${treatmentPlanItemsNew.priceId}, '::', 1)`,
						),
					),
				),
			)
			.leftJoin(users, eq(users.id, treatmentPlanItemsNew.doctorId))
			.where(
				and(
					eq(treatmentPlans.patientId, patientId),
					eq(treatmentPlans.organizationId, orgId),
					eq(treatmentPlanItemsNew.toothNumber, toothNum),
				),
			)
			.orderBy(desc(treatmentPlans.createdAt))
			.limit(sqlScanLimit);

		const seenPlanItemIds = new Set<string>();
		const connectedPlans: ToothConnectionPlanItem[] = [];
		for (const p of rawPlanItems) {
			if (seenPlanItemIds.has(p.itemId)) continue;
			seenPlanItemIds.add(p.itemId);

			const serviceTitle = resolvePlanItemServiceTitle({
				itemName: p.itemName,
				catalogTitle: p.catalogTitle,
				priceId: p.priceId,
			});
			const statusRu = formatPlanStatusRu(p.planStatus);
			const priceKopecks = Number(p.priceKopecks ?? 0);

			connectedPlans.push({
				planId: p.planId,
				itemId: p.itemId,
				planName: p.planName,
				serviceTitle,
				phase: p.phase,
				quantity: p.quantity,
				priceKopecks,
				status: p.planStatus,
				statusRu,
				createdAtIso: toIsoStringSafe(p.createdAt),
			});

			events.push({
				type: "plan",
				date: p.createdAt,
				description: `План лечения «${p.planName}»: ${serviceTitle} (Этап ${p.phase}, кол-во: ${p.quantity}, статус: ${statusRu})`,
				authorId: p.doctorName?.trim() || "План лечения",
				amountKopecks: priceKopecks,
				statusLabel: statusRu,
				links: { planId: p.planId },
			});
		}

		// 4. Clinical Procedures (treatment_items) — Russian status labels
		const procedures = await txDb
			.select({
				id: treatmentItems.id,
				title: treatmentItems.title,
				status: treatmentItems.status,
				visitId: treatmentItems.visitId,
				invoiceId: treatmentItems.invoiceId,
				treatmentPlanId: treatmentItems.treatmentPlanId,
				toothCode: treatmentItems.toothCode,
				priceKopecks: treatmentItems.priceKopecks,
				visitSignedAt: visits.signedAt,
				visitCreatedAt: visits.createdAt,
				doctorName: users.fullName,
			})
			.from(treatmentItems)
			.leftJoin(visits, eq(visits.id, treatmentItems.visitId))
			.leftJoin(users, eq(users.id, treatmentItems.plannedDoctorUserId))
			.where(
				and(
					eq(treatmentItems.organizationId, orgId),
					eq(treatmentItems.patientId, patientId),
					buildSqlToothMatch(treatmentItems.toothCode, toothNum),
				),
			)
			.limit(sqlScanLimit);

		for (const proc of procedures) {
			if (!isToothReferenced(proc.toothCode, toothNum)) continue;
			const eventDate = proc.visitSignedAt || proc.visitCreatedAt || new Date();
			const statusRu = formatProcedureStatusRu(proc.status);
			const actionPrefix =
				proc.status === "completed" ? "Выполненная процедура" : "Клиническая процедура";

			events.push({
				type: "treatment_procedure",
				date: eventDate,
				description: `${actionPrefix}: ${proc.title} (${statusRu})`,
				authorId: proc.doctorName?.trim() || "Клинический протокол",
				visitId: proc.visitId,
				amountKopecks: Number(proc.priceKopecks ?? 0),
				statusLabel: statusRu,
				links: {
					visitId: proc.visitId,
					planId: proc.treatmentPlanId,
					invoiceId: proc.invoiceId,
				},
			});
		}

		// 5. Append-only Tooth State History (with Russian fallback if no history rows)
		const historyRows = await txDb
			.select({
				previousState: toothStateHistory.previousState,
				newState: toothStateHistory.newState,
				changedAt: toothStateHistory.changedAt,
				authorName: users.fullName,
				reason: toothStateHistory.reason,
				visitId: toothStateHistory.visitId,
			})
			.from(toothStateHistory)
			.leftJoin(users, eq(users.id, toothStateHistory.changedByUserId))
			.where(
				and(
					eq(toothStateHistory.organizationId, orgId),
					eq(toothStateHistory.patientId, patientId),
					eq(toothStateHistory.toothNumber, toothNum),
				),
			)
			.orderBy(desc(toothStateHistory.changedAt))
			.limit(sqlScanLimit);

		if (historyRows.length > 0) {
			for (const row of historyRows) {
				events.push({
					type: "state_change",
					date: row.changedAt,
					description: formatToothStateTransition(
						row.previousState,
						row.newState,
						row.reason,
					),
					authorId: row.authorName?.trim() || "Не указан",
					visitId: row.visitId ?? null,
					links: row.visitId ? { visitId: row.visitId } : undefined,
				});
			}
		} else if (currentStateRow) {
			let endoDetail = "";
			if (currentStateRow.notes) {
				try {
					const rawJson: unknown = JSON.parse(currentStateRow.notes);
					const parsed = parsedToothNotesSchema.safeParse(rawJson);
					if (
						parsed.success &&
						Array.isArray(parsed.data.canals) &&
						parsed.data.canals.length > 0
					) {
						const canalSummaries = parsed.data.canals
							.map((c) => `${c.canalName ?? "Канал"}: ${c.workingLengthMm ?? "—"} мм`)
							.join(", ");
						endoDetail = ` (Каналы: ${canalSummaries})`;
					}
				} catch (err: unknown) {
					activeLog.warn(
						{ err: safeLogError(err), patientId, toothNum },
						"[toothHistory] Не удалось разобрать JSON-заметки состояния зуба",
					);
				}
			}
			const externalSuffix = isExternalWork ? ", работа другого врача" : "";
			events.push({
				type: "state_change",
				date: currentStateRow.updatedAt || new Date(),
				description: `Текущий статус: ${currentStateRu}${endoDetail}${externalSuffix}`,
				authorId: "Не указан",
			});
		}

		// 6. Radiology Studies & X-Ray Scans — SQL-level tooth filtering
		const connectedScans: ToothConnectionScan[] = [];
		const studies = await txDb
			.select({
				id: imagingStudies.id,
				title: imagingStudies.title,
				kind: imagingStudies.kind,
				modality: imagingStudies.modality,
				toothCode: imagingStudies.toothCode,
				capturedAt: imagingStudies.capturedAt,
				createdAt: imagingStudies.createdAt,
				visitId: imagingStudies.visitId,
				sourceName: imagingStudies.sourceName,
				aiSummary: imagingStudies.aiSummary,
			})
			.from(imagingStudies)
			.where(
				and(
					eq(imagingStudies.organizationId, orgId),
					eq(imagingStudies.patientId, patientId),
					buildSqlToothMatch(imagingStudies.toothCode, toothNum),
				),
			)
			.orderBy(desc(imagingStudies.capturedAt), desc(imagingStudies.createdAt))
			.limit(sqlScanLimit);

		for (const s of studies) {
			if (!isToothReferenced(s.toothCode, toothNum)) continue;
			const modalityRu = formatModalityRu(s.modality, s.kind);
			const previewUrl = `/api/imaging/studies/${s.id}/file`;
			const summaryPart = s.aiSummary ? ` (${s.aiSummary})` : "";
			const capturedDate = s.capturedAt || s.createdAt;

			connectedScans.push({
				studyId: s.id,
				source: "imaging_study",
				title: s.title,
				modality: s.modality || s.kind || "rvg",
				modalityRu,
				previewUrl,
				capturedAtIso: toIsoStringSafe(capturedDate),
				visitId: s.visitId ?? null,
				aiSummary: s.aiSummary ?? null,
			});

			events.push({
				type: "radiology_scan",
				date: capturedDate,
				description: `${modalityRu}: ${s.title}${summaryPart}`,
				authorId: s.sourceName || "Рентген-кабинет",
				visitId: s.visitId,
				studyId: s.id,
				previewUrl,
				scanType: s.kind,
				links: { studyId: s.id, visitId: s.visitId },
			});
		}

		const scans = await txDb
			.select({
				id: xrayScans.id,
				toothCode: xrayScans.toothCode,
				capturedAt: xrayScans.capturedAt,
				createdAt: xrayScans.createdAt,
				visitId: xrayScans.visitId,
				originalFilename: xrayScans.originalFilename,
				aiSummary: xrayScans.aiSummary,
				kind: xrayScans.kind,
				fileUrl: xrayScans.fileUrl,
			})
			.from(xrayScans)
			.where(
				and(
					eq(xrayScans.organizationId, orgId),
					eq(xrayScans.patientId, patientId),
					buildSqlToothMatch(xrayScans.toothCode, toothNum),
				),
			)
			.orderBy(desc(xrayScans.capturedAt), desc(xrayScans.createdAt))
			.limit(sqlScanLimit);

		for (const scan of scans) {
			if (!isToothReferenced(scan.toothCode, toothNum)) continue;
			const modalityRu = formatModalityRu(scan.kind, scan.kind);
			const previewUrl = scan.fileUrl || `/api/imaging/studies/${scan.id}/file`;
			const title = scan.originalFilename || `Прицельный снимок зуба ${toothNum}`;
			const summaryPart = scan.aiSummary ? ` (${scan.aiSummary})` : "";
			const capturedDate = scan.capturedAt || scan.createdAt;

			connectedScans.push({
				studyId: scan.id,
				source: "xray_scan",
				title,
				modality: scan.kind || "periapical",
				modalityRu,
				previewUrl,
				capturedAtIso: toIsoStringSafe(capturedDate),
				visitId: scan.visitId ?? null,
				aiSummary: scan.aiSummary ?? null,
			});

			events.push({
				type: "radiology_scan",
				date: capturedDate,
				description: `${modalityRu}: ${title}${summaryPart}`,
				authorId: "Визиограф RVG",
				visitId: scan.visitId,
				studyId: scan.id,
				previewUrl,
				scanType: scan.kind,
				links: { studyId: scan.id, visitId: scan.visitId },
			});
		}

		// 7. Periodontogram events
		const perioEvents = await fetchToothPeriodontalEvents(
			orgId,
			patientId,
			toothNum,
			log,
			txDb,
		);
		const connectedPerio: ToothConnectionPeriodontal[] = [];
		for (const pe of perioEvents) {
			events.push({
				...pe,
				links: pe.studyId ? { studyId: pe.studyId } : undefined,
			});
			if (pe.studyId) {
				connectedPerio.push({
					snapshotId: pe.studyId,
					dateIso: toIsoStringSafe(pe.date),
					description: pe.description,
					authorId: pe.authorId,
				});
			}
		}

		// 8. Invoices & Payments by tooth (via invoice_items.tooth_code OR treatment_items.invoice_id)
		const toothBoundaryRegex = `(^|[^0-9])${toothNum}([^0-9]|$)`;
		const toothStr = String(toothNum);
		const matchedInvoices = await txDb
			.select({
				id: patientInvoices.id,
				visitId: patientInvoices.visitId,
				treatmentPlanId: patientInvoices.treatmentPlanId,
				totalPriceKopecks: patientInvoices.totalPriceKopecks,
				status: patientInvoices.status,
				issuedAt: patientInvoices.issuedAt,
				paidAt: patientInvoices.paidAt,
				createdAt: patientInvoices.createdAt,
			})
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.organizationId, orgId),
					eq(patientInvoices.patientId, patientId),
					sql`(
						EXISTS (
							SELECT 1 FROM invoice_items ii
							WHERE ii.invoice_id = ${patientInvoices.id}
							  AND ii.organization_id = ${orgId}
							  AND ii.tooth_code IS NOT NULL
							  AND (ii.tooth_code = ${toothStr} OR ii.tooth_code ~ ${toothBoundaryRegex} OR ii.tooth_code ~ '[-–—]')
						)
						OR EXISTS (
							SELECT 1 FROM treatment_items ti
							WHERE ti.invoice_id = ${patientInvoices.id}
							  AND ti.organization_id = ${orgId}
							  AND ti.patient_id = ${patientId}
							  AND ti.tooth_code IS NOT NULL
							  AND (ti.tooth_code = ${toothStr} OR ti.tooth_code ~ ${toothBoundaryRegex} OR ti.tooth_code ~ '[-–—]')
						)
					)`,
				),
			)
			.orderBy(desc(patientInvoices.createdAt))
			.limit(sqlScanLimit);

		const connectedInvoices: ToothConnectionInvoice[] = [];
		let totalInvoicedKopecks = 0;
		let totalPaidKopecks = 0;
		let totalDebtKopecks = 0;

		if (matchedInvoices.length > 0) {
			const matchedInvIds = matchedInvoices.map((inv) => inv.id);
			const [invItemRows, paymentRows] = await Promise.all([
				txDb
					.select({
						invoiceId: invoiceItems.invoiceId,
						name: invoiceItems.name,
						quantity: invoiceItems.quantity,
						totalPriceKopecks: invoiceItems.totalPriceKopecks,
						toothCode: invoiceItems.toothCode,
					})
					.from(invoiceItems)
					.where(
						and(
							eq(invoiceItems.organizationId, orgId),
							inArray(invoiceItems.invoiceId, matchedInvIds),
						),
					),
				txDb
					.select({
						invoiceId: payments.invoiceId,
						amountKopecks: payments.amountKopecks,
						status: payments.status,
						paidAt: payments.paidAt,
					})
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, orgId),
							eq(payments.patientId, patientId),
							inArray(payments.invoiceId, matchedInvIds),
						),
					),
			]);

			const itemsByInvoice = new Map<string, typeof invItemRows>();
			for (const it of invItemRows) {
				const list = itemsByInvoice.get(it.invoiceId) ?? [];
				list.push(it);
				itemsByInvoice.set(it.invoiceId, list);
			}

			const paymentsByInvoice = new Map<string, typeof paymentRows>();
			for (const p of paymentRows) {
				if (!p.invoiceId) continue;
				const list = paymentsByInvoice.get(p.invoiceId) ?? [];
				list.push(p);
				paymentsByInvoice.set(p.invoiceId, list);
			}

			for (const inv of matchedInvoices) {
				const allInvItems = itemsByInvoice.get(inv.id) ?? [];
				const toothSpecificItems = allInvItems.filter(
					(it) => it.toothCode !== null && isToothReferenced(it.toothCode, toothNum),
				);
				// Also consider treatment_items referencing this tooth if invoice_items had null toothCode
				const hasToothTreatmentLink = procedures.some(
					(pr) => pr.invoiceId === inv.id && isToothReferenced(pr.toothCode, toothNum),
				);
				if (allInvItems.length > 0 && toothSpecificItems.length === 0 && !hasToothTreatmentLink) {
					continue;
				}

				const invPayments = paymentsByInvoice.get(inv.id) ?? [];
				let paidKopecks = 0;
				let refundedKopecks = 0;
				for (const pay of invPayments) {
					const amt = Number(pay.amountKopecks ?? 0);
					if (pay.status === "paid" && amt > 0) {
						paidKopecks += amt;
					} else if (pay.status === "refunded") {
						refundedKopecks += Math.abs(amt);
					} else if (pay.status === "paid" && amt < 0) {
						refundedKopecks += Math.abs(amt);
					}
				}

				const invoiceTotalKopecks = Number(inv.totalPriceKopecks ?? 0);
				const toothItemsTotalKopecks =
					toothSpecificItems.length > 0
						? toothSpecificItems.reduce((acc, it) => acc + Number(it.totalPriceKopecks ?? 0), 0)
						: invoiceTotalKopecks;

				let paymentStatus: ToothInvoicePaymentStatus = "debt";
				let paymentStatusRu: ToothInvoicePaymentStatusRu = "Долг";
				let debtKopecks = Math.max(0, invoiceTotalKopecks - paidKopecks);

				if (inv.status === "refunded" || (refundedKopecks > 0 && paidKopecks <= refundedKopecks)) {
					paymentStatus = "refunded";
					paymentStatusRu = "Возврат";
					debtKopecks = 0;
				} else if (inv.status === "paid" || (invoiceTotalKopecks > 0 && paidKopecks >= invoiceTotalKopecks)) {
					paymentStatus = "paid";
					paymentStatusRu = "Оплачен";
					paidKopecks = Math.max(paidKopecks, invoiceTotalKopecks);
					debtKopecks = 0;
				} else if (paidKopecks > 0) {
					paymentStatus = "partial";
					paymentStatusRu = "Частично";
				}

				const invoiceNumber = `СЧ-${inv.id.slice(0, 8).toUpperCase()}`;
				const relevantItems = toothSpecificItems.length > 0 ? toothSpecificItems : allInvItems;
				const mappedItems: ToothConnectionInvoiceItem[] = relevantItems.map((it) => ({
					name: it.name,
					quantity: Number(it.quantity ?? 1) || 1,
					totalKopecks: Number(it.totalPriceKopecks ?? 0),
				}));

				if (paymentStatus !== "refunded") {
					totalInvoicedKopecks += invoiceTotalKopecks;
				}
				totalPaidKopecks += paidKopecks;
				totalDebtKopecks += debtKopecks;

				connectedInvoices.push({
					invoiceId: inv.id,
					invoiceNumber,
					status: inv.status,
					paymentStatus,
					paymentStatusRu,
					totalKopecks: invoiceTotalKopecks,
					totalKopecksStr: String(invoiceTotalKopecks),
					toothItemsTotalKopecks,
					paidKopecks,
					paidKopecksStr: String(paidKopecks),
					debtKopecks,
					debtKopecksStr: String(debtKopecks),
					refundedKopecks,
					visitId: inv.visitId ?? null,
					planId: inv.treatmentPlanId ?? null,
					issuedAtIso: inv.issuedAt ? inv.issuedAt.toISOString() : null,
					paidAtIso: inv.paidAt ? inv.paidAt.toISOString() : null,
					createdAtIso: inv.createdAt.toISOString(),
					items: mappedItems,
				});

				const itemsTitleSummary =
					mappedItems.length > 0
						? mappedItems.map((i) => i.name).slice(0, 2).join(", ")
						: "Стоматологические услуги";
				const debtPart = debtKopecks > 0 ? `, долг ${formatKopecksRu(debtKopecks)}` : "";
				events.push({
					type: "invoice",
					date: inv.paidAt || inv.issuedAt || inv.createdAt,
					description: `Счёт ${invoiceNumber}: ${itemsTitleSummary} — ${paymentStatusRu} (${formatKopecksRu(invoiceTotalKopecks)}${debtPart})`,
					authorId: "Касса клиники",
					visitId: inv.visitId ?? null,
					amountKopecks: invoiceTotalKopecks,
					statusLabel: paymentStatusRu,
					links: {
						invoiceId: inv.id,
						visitId: inv.visitId ?? null,
						planId: inv.treatmentPlanId ?? null,
					},
				});
			}
		}

		// 9. Dental Laboratory Orders (lab_orders + lab_items)
		const matchedLabOrderRows = await txDb
			.select({
				id: labOrders.id,
				orderNumber: labOrders.orderNumber,
				toothFdi: labOrders.toothFdi,
				material: labOrders.material,
				colorVita: labOrders.colorVita,
				status: labOrders.status,
				dueDate: labOrders.dueDate,
				laboratoryName: labOrders.laboratoryName,
				doctorName: labOrders.doctorName,
				treatmentPlanId: labOrders.treatmentPlanId,
				priceKopecks: labOrders.priceKopecks,
				isWarranty: labOrders.isWarranty,
				createdAt: labOrders.createdAt,
			})
			.from(labOrders)
			.where(
				and(
					eq(labOrders.organizationId, orgId),
					eq(labOrders.patientId, patientId),
					sql`(
						(${labOrders.toothFdi} IS NOT NULL AND (${labOrders.toothFdi} = ${toothStr} OR ${labOrders.toothFdi} ~ ${toothBoundaryRegex} OR ${labOrders.toothFdi} ~ '[-–—]'))
						OR EXISTS (
							SELECT 1 FROM lab_items li
							WHERE li.lab_order_id = ${labOrders.id}
							  AND li.organization_id = ${orgId}
							  AND li.tooth_fdi = ${toothNum}
						)
					)`,
				),
			)
			.orderBy(desc(labOrders.createdAt))
			.limit(sqlScanLimit);

		const connectedLabOrders: ToothConnectionLabOrder[] = [];
		if (matchedLabOrderRows.length > 0) {
			const orderIds = matchedLabOrderRows.map((o) => o.id);
			const labItemRows = await txDb
				.select({
					labOrderId: labItems.labOrderId,
					toothFdi: labItems.toothFdi,
					restorationType: labItems.restorationType,
					material: labItems.material,
					shadeFinal: labItems.shadeFinal,
					priceKopecks: labItems.priceKopecks,
				})
				.from(labItems)
				.where(
					and(
						eq(labItems.organizationId, orgId),
						inArray(labItems.labOrderId, orderIds),
					),
				);

			const itemsByOrder = new Map<string, typeof labItemRows>();
			for (const li of labItemRows) {
				const list = itemsByOrder.get(li.labOrderId) ?? [];
				list.push(li);
				itemsByOrder.set(li.labOrderId, list);
			}

			for (const ord of matchedLabOrderRows) {
				const ordItems = itemsByOrder.get(ord.id) ?? [];
				const toothItem = ordItems.find((li) => li.toothFdi === toothNum) ?? ordItems[0];
				const matchesTooth =
					ordItems.some((li) => li.toothFdi === toothNum) ||
					isToothReferenced(ord.toothFdi, toothNum);
				if (!matchesTooth) continue;

				const orderNumber = ord.orderNumber?.trim() || `ЗТЛ-${ord.id.slice(0, 6).toUpperCase()}`;
				const workType = formatLabWorkTypeRu(toothItem?.restorationType);
				const material = formatLabMaterialRu(toothItem?.material || ord.material);
				const colorVita = toothItem?.shadeFinal || ord.colorVita || null;
				const statusRu = formatLabStatusRu(ord.status);
				const priceKopecks = Number(toothItem?.priceKopecks ?? ord.priceKopecks ?? 0);

				connectedLabOrders.push({
					labOrderId: ord.id,
					orderNumber,
					workType,
					material,
					colorVita,
					status: ord.status,
					statusRu,
					laboratoryName: ord.laboratoryName ?? null,
					dueDateIso: ord.dueDate ? ord.dueDate.toISOString() : null,
					createdAtIso: ord.createdAt.toISOString(),
					priceKopecks,
					isWarranty: Boolean(ord.isWarranty),
				});

				const shadeSuffix = colorVita ? `, оттенок ${colorVita}` : "";
				events.push({
					type: "lab_order",
					date: ord.dueDate || ord.createdAt,
					description: `Наряд ЗТЛ ${orderNumber}: ${workType} (${material}${shadeSuffix}) — ${statusRu}`,
					authorId: ord.laboratoryName?.trim() || ord.doctorName?.trim() || "Зуботехническая лаборатория",
					amountKopecks: priceKopecks,
					statusLabel: statusRu,
					links: {
						labOrderId: ord.id,
						planId: ord.treatmentPlanId ?? null,
					},
				});
			}
		}

		// 10. Warranties (warranty_certificates JSONB filter + patient_implant_installations + isExternalWork exclusion)
		const [certRows, implantRows] = await Promise.all([
			txDb
				.select({
					id: warrantyCertificates.id,
					certificateNumber: warrantyCertificates.certificateNumber,
					status: warrantyCertificates.status,
					isPrognosticNoWarranty: warrantyCertificates.isPrognosticNoWarranty,
					itemsJson: warrantyCertificates.itemsJson,
					warrantyMonths: warrantyCertificates.warrantyMonths,
					serviceLifeMonths: warrantyCertificates.serviceLifeMonths,
					issuedAt: warrantyCertificates.issuedAt,
					expiresAt: warrantyCertificates.expiresAt,
					nextRecallDate: warrantyCertificates.nextRecallDate,
					visitId: warrantyCertificates.visitId,
				})
				.from(warrantyCertificates)
				.where(
					and(
						eq(warrantyCertificates.organizationId, orgId),
						eq(warrantyCertificates.patientId, patientId),
						sql`jsonb_typeof(${warrantyCertificates.itemsJson}) = 'array'`,
						sql`EXISTS (
							SELECT 1 FROM jsonb_array_elements(${warrantyCertificates.itemsJson}) AS elem
							WHERE COALESCE(elem->>'toothNumber', elem->>'tooth', elem->>'toothFdi', '') = ${toothStr}
							   OR COALESCE(elem->>'toothNumber', elem->>'tooth', elem->>'toothFdi', '') ~ ${toothBoundaryRegex}
							   OR COALESCE(elem->>'toothNumber', elem->>'tooth', elem->>'toothFdi', '') ~ '[-–—]'
						)`,
					),
				)
				.orderBy(desc(warrantyCertificates.issuedAt))
				.limit(sqlScanLimit),
			txDb
				.select({
					id: patientImplantInstallations.id,
					toothNumberFdi: patientImplantInstallations.toothNumberFdi,
					implantBrand: patientImplantInstallations.implantBrand,
					implantDiameterMm: patientImplantInstallations.implantDiameterMm,
					implantLengthMm: patientImplantInstallations.implantLengthMm,
					installedAt: patientImplantInstallations.installedAt,
					visitId: patientImplantInstallations.visitId,
				})
				.from(patientImplantInstallations)
				.where(
					and(
						eq(patientImplantInstallations.organizationId, orgId),
						eq(patientImplantInstallations.patientId, patientId),
						eq(patientImplantInstallations.toothNumberFdi, toothNum),
						eq(patientImplantInstallations.isArchived, false),
					),
				)
				.orderBy(desc(patientImplantInstallations.installedAt))
				.limit(20),
		]);

		const nowMs = Date.now();
		const certSummaries: ToothWarrantyCertificateSummary[] = [];

		for (const cert of certRows) {
			if (!resolveWarrantyItemToothMatch(cert.itemsJson, toothNum)) continue;
			const isExpired = cert.expiresAt.getTime() < nowMs;
			const resolvedStatus =
				cert.isPrognosticNoWarranty
					? "prognostic_none"
					: cert.status === "voided"
						? "voided"
						: isExpired
							? "expired"
							: cert.status === "conditional"
								? "conditional"
								: "active";
			const statusRu =
				resolvedStatus === "prognostic_none"
					? "Без гарантии (прогностическое лечение)"
					: resolvedStatus === "voided"
						? "Аннулирована"
						: resolvedStatus === "expired"
							? "Истекла"
							: resolvedStatus === "conditional"
								? "Условная гарантия"
								: "Действует";

			certSummaries.push({
				certificateId: cert.id,
				certificateNumber: cert.certificateNumber,
				source: "certificate",
				status: resolvedStatus,
				statusRu,
				warrantyMonths: cert.warrantyMonths,
				serviceLifeMonths: cert.serviceLifeMonths,
				issuedAtIso: cert.issuedAt.toISOString(),
				expiresAtIso: cert.expiresAt.toISOString(),
				nextRecallDateIso: cert.nextRecallDate ? cert.nextRecallDate.toISOString() : null,
				isPrognosticNoWarranty: cert.isPrognosticNoWarranty,
			});

			if (!isExternalWork) {
				events.push({
					type: "warranty",
					date: cert.issuedAt,
					description: `Гарантийный сертификат ${cert.certificateNumber}: ${statusRu} (${cert.warrantyMonths} мес.)`,
					authorId: "Гарантийный реестр",
					visitId: cert.visitId ?? null,
					statusLabel: statusRu,
					links: {
						certificateId: cert.id,
						visitId: cert.visitId ?? null,
					},
				});
			}
		}

		for (const imp of implantRows) {
			const passportNumber = `IMP-PASSPORT-${imp.toothNumberFdi}-${imp.id.slice(0, 8).toUpperCase()}`;
			const expiresAt = new Date(imp.installedAt.getTime());
			expiresAt.setFullYear(expiresAt.getFullYear() + 10);
			const isExpired = expiresAt.getTime() < nowMs;
			const status = isExpired ? "expired" : "active";
			const statusRu = isExpired ? "Истекла" : "Действует (паспорт имплантата)";

			certSummaries.push({
				certificateId: imp.id,
				certificateNumber: passportNumber,
				source: "implant_passport",
				status,
				statusRu,
				warrantyMonths: 120,
				serviceLifeMonths: 240,
				issuedAtIso: imp.installedAt.toISOString(),
				expiresAtIso: expiresAt.toISOString(),
				nextRecallDateIso: null,
				isPrognosticNoWarranty: false,
			});

			if (!isExternalWork) {
				events.push({
					type: "warranty",
					date: imp.installedAt,
					description: `Паспорт имплантата ${passportNumber} (${imp.implantBrand} Ø${imp.implantDiameterMm}×${imp.implantLengthMm} мм): ${statusRu}`,
					authorId: "Имплантология",
					visitId: imp.visitId ?? null,
					statusLabel: statusRu,
					links: {
						certificateId: imp.id,
						visitId: imp.visitId ?? null,
					},
				});
			}
		}

		let warrantySummary: ToothConnectionWarranty;
		if (isExternalWork) {
			warrantySummary = {
				isExternalWork: true,
				hasActiveWarranty: false,
				status: "external_no_warranty",
				statusRu: "Работа другого врача (без гарантии клиники)",
				certificateNumber: null,
				expiresAtIso: null,
				warrantyMonths: null,
				certificates: [],
			};
		} else {
			const primaryActive =
				certSummaries.find((c) => c.status === "active" || c.status === "conditional") ??
				certSummaries[0];
			if (!primaryActive) {
				warrantySummary = {
					isExternalWork: false,
					hasActiveWarranty: false,
					status: "none",
					statusRu: "Сертификат не оформлен",
					certificateNumber: null,
					expiresAtIso: null,
					warrantyMonths: null,
					certificates: [],
				};
			} else {
				const isActive =
					primaryActive.status === "active" || primaryActive.status === "conditional";
				const typedStatus: ToothConnectionWarranty["status"] =
					primaryActive.status === "active" ||
					primaryActive.status === "conditional" ||
					primaryActive.status === "expired" ||
					primaryActive.status === "voided" ||
					primaryActive.status === "prognostic_none"
						? primaryActive.status
						: "none";
				warrantySummary = {
					isExternalWork: false,
					hasActiveWarranty: isActive,
					status: typedStatus,
					statusRu: primaryActive.statusRu,
					certificateNumber: primaryActive.certificateNumber,
					expiresAtIso: primaryActive.expiresAtIso,
					warrantyMonths: primaryActive.warrantyMonths,
					certificates: certSummaries,
				};
			}
		}

		// Sort chronologically descending (newest first)
		events.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

		const total = events.length;
		const pagedEvents = events.slice(offset, offset + limit);
		const hasMore = offset + pagedEvents.length < total;

		const links: ToothConnectionLinks = {
			latestVisitId:
				connectedDiaries.find((d) => !d.isVoided)?.visitId ??
				connectedDiaries[0]?.visitId ??
				procedures.find((p) => Boolean(p.visitId))?.visitId ??
				null,
			latestPlanId: connectedPlans[0]?.planId ?? null,
			latestInvoiceId: connectedInvoices[0]?.invoiceId ?? null,
			latestLabOrderId: connectedLabOrders[0]?.labOrderId ?? null,
			latestStudyId: connectedScans[0]?.studyId ?? null,
			latestCertificateId: warrantySummary.certificates[0]?.certificateId ?? null,
		};

		return {
			patientId,
			toothNumber: toothNum,
			toothState: {
				state: currentStateRaw,
				stateRu: currentStateRu,
				surfaces: currentSurfaces,
				isExternalWork,
				updatedAtIso: currentStateRow?.updatedAt
					? currentStateRow.updatedAt.toISOString()
					: null,
			},
			summary: {
				eventsCount: total,
				visitsCount: connectedDiaries.filter((d) => !d.isVoided).length,
				plansCount: connectedPlans.length,
				invoicesCount: connectedInvoices.length,
				totalInvoicedKopecks,
				totalPaidKopecks,
				totalDebtKopecks,
				labOrdersCount: connectedLabOrders.length,
				scansCount: connectedScans.length,
				hasActiveWarranty: warrantySummary.hasActiveWarranty,
				isExternalWork,
			},
			events: pagedEvents,
			pagination: {
				total,
				limit,
				offset,
				hasMore,
			},
			connections: {
				diaries: connectedDiaries,
				plans: connectedPlans,
				invoices: connectedInvoices,
				labOrders: connectedLabOrders,
				scans: connectedScans,
				warranty: warrantySummary,
				periodontal: connectedPerio,
			},
			links,
		};
	};

	return tx ? run(tx) : withTenantReadCtx(orgId, run);
}
