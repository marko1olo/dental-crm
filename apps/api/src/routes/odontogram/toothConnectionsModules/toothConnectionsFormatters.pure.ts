import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { splitStoredPriceId } from "../planHelpers.js";
import { UUID_SHAPE } from "../types.js";

const toothConnectionsFormatLog = createApiLogger("toothConnectionsBuilder");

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
			toothConnectionsFormatLog.warn(
				{ err: safeLogError(err) },
				"[toothConnections] Не удалось разобрать JSON заметок зуба при проверке isExternalWork",
			);
		}
	}
	return false;
}

export function formatEndoCanalsDetail(
	notes: string | null | undefined,
	patientId: string,
	toothNum: number,
	activeLog: FastifyBaseLogger,
): string {
	if (!notes) return "";
	try {
		const rawJson: unknown = JSON.parse(notes);
		const parsed = parsedToothNotesSchema.safeParse(rawJson);
		if (
			parsed.success &&
			Array.isArray(parsed.data.canals) &&
			parsed.data.canals.length > 0
		) {
			const canalSummaries = parsed.data.canals
				.map((c) => `${c.canalName ?? "Канал"}: ${c.workingLengthMm ?? "—"} мм`)
				.join(", ");
			return ` (Каналы: ${canalSummaries})`;
		}
	} catch (err: unknown) {
		activeLog.warn(
			{ err: safeLogError(err), patientId, toothNum },
			"[toothHistory] Не удалось разобрать JSON-заметки состояния зуба",
		);
	}
	return "";
}

export function normalizeSurfacesArray(surfaces: unknown): string[] {
	if (!Array.isArray(surfaces)) return [];
	return surfaces.filter((s): s is string => typeof s === "string" && s.trim().length > 0);
}

export function toIsoStringSafe(value: Date | string | null | undefined): string {
	if (!value) return new Date(0).toISOString();
	if (value instanceof Date) return value.toISOString();
	const ts = Date.parse(value);
	return Number.isFinite(ts) ? new Date(ts).toISOString() : new Date(0).toISOString();
}
