/**
 * Разбор ответа сервера для истории зуба и связей.
 *
 * Все входящие события проходят строгую проверку полей без слепых кастов.
 * Неизвестные типы событий сохраняются с `kind: null`, чтобы факт лечения не терялся.
 */

import { isPlainRecord } from "../../lib/apiResponseHandler";
import type {
	ToothTimelineEventDto,
	ToothTimelineLinks,
} from "../../services/odontogramApiClient";
import { logger } from "../../utils/logger";

/** Вид события истории. `null` — сервер прислал вид, которого мы не знаем. */
export type ToothHistoryEventKind =
	| "diary"
	| "plan"
	| "state_change"
	| "treatment_procedure"
	| "diary_revision"
	| "radiology_scan"
	| "periodontogram"
	| "invoice"
	| "lab_order"
	| "warranty";

export interface ToothHistoryEvent {
	/**
	 * Вид события, либо null для незнакомого вида.
	 */
	readonly kind: ToothHistoryEventKind | null;
	/** Дата события как её прислал сервер, либо null — если она нечитаема. */
	readonly dateIso: string | null;
	/** Описание события, либо null — сервер прислал пустое. */
	readonly description: string | null;
	/** Автор как его прислал сервер: идентификатор, ФИО или служебное слово. */
	readonly author: string | null;
	/** Идентификатор визита (если привязан) */
	readonly visitId?: string | null | undefined;
	readonly studyId?: string | null | undefined;
	readonly previewUrl?: string | null | undefined;
	readonly amountKopecks?: number | null | undefined;
	readonly statusLabel?: string | null | undefined;
	readonly links?: ToothTimelineLinks | undefined;
}

const KNOWN_KIND_MAP: Record<ToothHistoryEventKind, ToothHistoryEventKind> = {
	diary: "diary",
	plan: "plan",
	state_change: "state_change",
	treatment_procedure: "treatment_procedure",
	diary_revision: "diary_revision",
	radiology_scan: "radiology_scan",
	periodontogram: "periodontogram",
	invoice: "invoice",
	lab_order: "lab_order",
	warranty: "warranty",
};

function parseToothHistoryEventKind(value: string | null): ToothHistoryEventKind | null {
	if (value === null || !Object.hasOwn(KNOWN_KIND_MAP, value)) return null;
	for (const kind of Object.values(KNOWN_KIND_MAP)) {
		if (kind === value) return kind;
	}
	return null;
}

/** Непустая строка или null. Пробелы значением не считаются. */
function trimmedOrNull(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	return trimmed === "" ? null : trimmed;
}

function parseLinksObject(rawLinks: unknown): ToothTimelineLinks | undefined {
	if (!isPlainRecord(rawLinks)) return undefined;
	const visitId = trimmedOrNull(rawLinks.visitId);
	const planId = trimmedOrNull(rawLinks.planId);
	const invoiceId = trimmedOrNull(rawLinks.invoiceId);
	const labOrderId = trimmedOrNull(rawLinks.labOrderId);
	const studyId = trimmedOrNull(rawLinks.studyId);
	const certificateId = trimmedOrNull(rawLinks.certificateId);
	if (!visitId && !planId && !invoiceId && !labOrderId && !studyId && !certificateId) {
		return undefined;
	}
	return {
		...(visitId ? { visitId } : {}),
		...(planId ? { planId } : {}),
		...(invoiceId ? { invoiceId } : {}),
		...(labOrderId ? { labOrderId } : {}),
		...(studyId ? { studyId } : {}),
		...(certificateId ? { certificateId } : {}),
	};
}

/**
 * Одно событие из ответа сервера.
 */
export function toothHistoryEventFromServer(
	raw: unknown,
): ToothHistoryEvent | null {
	if (!isPlainRecord(raw)) return null;
	const row = raw;

	const rawType = trimmedOrNull(row.type);
	const kind: ToothHistoryEventKind | null = parseToothHistoryEventKind(rawType);

	const rawDate = trimmedOrNull(row.date);
	const dateIso =
		rawDate !== null && Number.isFinite(Date.parse(rawDate)) ? rawDate : null;

	const description = trimmedOrNull(row.description);
	if (dateIso === null && description === null) return null;

	const amountKopecks =
		typeof row.amountKopecks === "number" && Number.isFinite(row.amountKopecks)
			? row.amountKopecks
			: null;
	const statusLabel = trimmedOrNull(row.statusLabel);
	const links = parseLinksObject(row.links);

	return {
		kind,
		dateIso,
		description,
		author: trimmedOrNull(row.authorId),
		visitId: trimmedOrNull(row.visitId) ?? links?.visitId ?? null,
		studyId: trimmedOrNull(row.studyId) ?? links?.studyId ?? null,
		previewUrl: trimmedOrNull(row.previewUrl),
		...(amountKopecks !== null ? { amountKopecks } : {}),
		...(statusLabel ? { statusLabel } : {}),
		...(links ? { links } : {}),
	};
}

/**
 * Преобразует DTO события из типизированного `odontogramApiClient` в модель `ToothHistoryEvent`.
 */
export function mapToothTimelineDtoToEvent(
	dto: ToothTimelineEventDto,
): ToothHistoryEvent | null {
	return toothHistoryEventFromServer(dto);
}

/**
 * Строка «кто это сделал» для одной записи истории.
 */
export function toothHistoryAuthorLabel(author: string | null): string {
	if (author === null) return "Автор не указан";
	if (author === "Не указан") return "Автор не указан";
	if (author.toLowerCase() === "system") return "Записано программой";

	const looksLikeId =
		/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
			author,
		) || /^[0-9a-f]{24,}$/i.test(author);
	if (looksLikeId) return "Автор: имя в записи не сохранено";
	return `Автор: ${author}`;
}

export function toothHistoryEventsFromResponseBody(
	rawBody: string,
): ToothHistoryEvent[] | null {
	const trimmed = rawBody.trim();
	if (trimmed === "") return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(trimmed);
	} catch (err: unknown) {
		logger.warn("[toothHistoryEvents] Failed to parse tooth history JSON:", err);
		return null;
	}
	if (!isPlainRecord(parsed)) return null;
	const events = parsed.events;
	if (!Array.isArray(events)) return null;
	return events
		.map(toothHistoryEventFromServer)
		.filter((event): event is ToothHistoryEvent => event !== null);
}

/**
 * Объединение истории локуса при сменном прикусе (например, молочный 85 ➔ постоянный 45).
 */
export function mergeLocusHistoryEvents(
	currentToothEvents: readonly ToothHistoryEvent[],
	predecessorToothEvents: readonly ToothHistoryEvent[],
	predecessorToothNumber: number,
): ToothHistoryEvent[] {
	const mappedPredecessor: ToothHistoryEvent[] = predecessorToothEvents.map(
		(evt) => ({
			kind: evt.kind,
			dateIso: evt.dateIso,
			description: evt.description
				? `[Молочный зуб #${predecessorToothNumber}] ${evt.description}`
				: `[Молочный зуб #${predecessorToothNumber}] Запись в карте`,
			author: evt.author,
			visitId: evt.visitId ?? null,
			...(evt.links ? { links: evt.links } : {}),
		}),
	);

	const combined = [...currentToothEvents, ...mappedPredecessor];

	return combined.sort((a, b) => {
		if (!a.dateIso && !b.dateIso) return 0;
		if (!a.dateIso) return 1;
		if (!b.dateIso) return -1;
		return Date.parse(b.dateIso) - Date.parse(a.dateIso);
	});
}
