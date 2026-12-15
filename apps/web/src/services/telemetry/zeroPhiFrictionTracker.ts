/**
 * zeroPhiFrictionTracker.ts — Тихая телеметрия точек трения первых 72 часов (W55 / H-28).
 *
 * Инварианты 152-ФЗ / 420-ФЗ и Zero-PHI:
 * - Фиксирует только структурные точки трения (долгая загрузка, обрыв порта ККТ,
 *   незавершённый первый вход, ошибки валидации форм, повторные клики, незавершённые окна).
 * - Любые случайные ФИО, телефоны, email, СНИЛС, паспорта, диагнозы и секреты вычищаются
 *   строгим скраббером ДО сохранения в хранилище и ДО экспорта в пакет диагностики.
 * - Окно наблюдения ограничено 72 часами с авто-очисткой устаревших событий.
 */

import { formatTimeInTimeZone, generateUuidV7 } from "@dental/shared";
import { sanitizePayload, sanitizeString } from "@dental/shared/logging";
import { z } from "zod";
import { safeLocalStorageGetJson, safeLocalStorageSetJson } from "../../lib/safeLocalStorage";
import { clientLogger } from "../logging/clientLogger";

export const FRICTION_WINDOW_72H_MS = 72 * 60 * 60 * 1000;
export const FRICTION_STORAGE_KEY = "dente_zero_phi_friction_72h_v1";
export const LAST_COM_SEARCH_SESSION_KEY = "dente_zero_phi_kkt_com_search_v1";
export const MAX_FRICTION_EVENTS = 150;
export const SLOW_SCREEN_THRESHOLD_MS = 2500;
export const RAGE_CLICK_THRESHOLD = 4;
export const RAGE_CLICK_WINDOW_MS = 2000;

export const frictionEventKindSchema = z.enum([
	"slow_screen_load",
	"kkt_com_disconnect",
	"incomplete_first_login",
	"form_validation_error",
	"rage_click",
	"abandoned_modal",
]);
export type FrictionEventKind = z.infer<typeof frictionEventKindSchema>;

const frictionDetailValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export type FrictionDetailValue = z.infer<typeof frictionDetailValueSchema>;

export const frictionEventRecordSchema = z.object({
	id: z.string(),
	kind: frictionEventKindSchema,
	screenKey: z.string(),
	targetKey: z.string(),
	durationMs: z.number().nonnegative().optional(),
	count: z.number().int().positive().default(1),
	occurredAtIso: z.string(),
	details: z.record(z.string(), frictionDetailValueSchema).default({}),
});
export type FrictionEventRecord = z.infer<typeof frictionEventRecordSchema>;

const frictionStoreSchema = z.object({
	version: z.literal(1),
	windowStartedAtIso: z.string(),
	events: z.array(frictionEventRecordSchema),
});
type FrictionStoreState = z.infer<typeof frictionStoreSchema>;

export interface RecordFrictionInput {
	readonly kind: FrictionEventKind;
	readonly screenKey: string;
	readonly targetKey: string;
	readonly durationMs?: number | undefined;
	readonly count?: number | undefined;
	readonly occurredAtMs?: number | undefined;
	readonly details?: Readonly<Record<string, unknown>> | undefined;
}

export interface FrictionCategorySummary {
	readonly kind: FrictionEventKind;
	readonly titleRu: string;
	readonly count: number;
	readonly lastOccurredAtIso: string;
}

export interface FrictionSummary72h {
	readonly windowStartedAtIso: string;
	readonly windowEndsAtIso: string;
	readonly isWithin72hWindow: boolean;
	readonly remainingHours: number;
	readonly totalEventsCount: number;
	readonly categories: readonly FrictionCategorySummary[];
	readonly recentEvents: readonly FrictionEventRecord[];
}

const FRICTION_CATEGORY_TITLES_RU: Readonly<Record<FrictionEventKind, string>> = {
	slow_screen_load: "Долгая загрузка экранов",
	kkt_com_disconnect: "Обрывы связи с кассой",
	incomplete_first_login: "Прерванный первый вход",
	form_validation_error: "Ошибки заполнения форм",
	rage_click: "Повторные нажатия без отклика",
	abandoned_modal: "Закрытые без сохранения окна",
};

const EXTRA_EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const EXTRA_PHONE_RE = /(?<!\d)(?:\+7|8)[\s\-()_]*\d{3}[\s\-()_]*\d{3}[\s\-()_]*\d{2}[\s\-()_]*\d{2}(?!\d)/g;
const EXTRA_INTL_PHONE_RE =
	/(?<![A-Za-z0-9.])\+(?:998|375|994|995|996|374|971|49|44|33|1)[\s\-()_]*(?:\d[\s\-()_]*){7,11}\d/g;
const EXTRA_SNILS_RE = /(?<!\d)\d{3}[-\s_]?\d{3}[-\s_]?\d{3}[-\s_]?\d{2}(?!\d)/g;
const EXTRA_PASSPORT_RE = /(?<!\d)\d{2}[\s_]?\d{2}[\s_]\d{6}(?!\d)/g;
const EXTRA_DSN_PASSWORD_RE =
	/((?:postgres(?:ql)?|mysql|redis|valkey|mongodb|amqps?|https?):\/\/[^:\s/@"']+:)([^@\s"']+)(@)/gi;
const EXTRA_SECRET_KV_RE =
	/\b(password|passwd|pwd|secret|token|apikey|api_key|encryption_key|clinictoken|stafftoken|authorization|auth_token_secret|clinic_encryption_key|sbp_webhook_secret|vault_kek_hex|pgpassword|database_url|dente_admin_secret|x-dente-admin-secret|x-api-key)\s*[:=]\s*(?:"([^"]*)"|'([^']*)'|([^\s,;'"}\]]+))/gi;
const EXTRA_FIO_RE =
	/(^|[^А-ЯЁа-яёA-Za-z0-9])[А-ЯЁ][а-яё]{1,24}(?:\s+|_)[А-ЯЁ][а-яё]{1,24}(?:(?:\s+|_)[А-ЯЁ][а-яё]{2,28})?(?=$|[^А-ЯЁа-яёA-Za-z0-9])/g;
const EXTRA_FIO_INITIALS_RE =
	/(^|[^А-ЯЁа-яёA-Za-z0-9])[А-ЯЁ][а-яё]{1,24}(?:\s+|_)[А-ЯЁ]\.(?:\s*|_)[А-ЯЁ]\.(?=$|[^А-ЯЁа-яёA-Za-z0-9])/g;
const EXTRA_FIO_UPPER_RE =
	/(^|[^А-ЯЁа-яёA-Za-z0-9])[А-ЯЁ]{2,24}(?:\s+|_)[А-ЯЁ]{2,24}(?:\s+|_)[А-ЯЁ]{2,28}(?=$|[^А-ЯЁа-яёA-Za-z0-9])/g;
const SENSITIVE_DETAIL_KEY_RE =
	/(name|fio|fullName|firstName|lastName|middleName|patient|phone|mobile|email|snils|passport|oms|polis|birth|dob|address|street|diagnosis|complaint|anamnesis|treatment|icd|mkb|token|secret|password|passwd|pwd|key|auth|cookie|credential|encrypted|dsn|database_url|pgpassword|value|rawInput)/i;

/**
 * Многоступенчатая очистка текста от любых персональных данных и секретов.
 */
export function scrubFrictionText(input: string, maxLen = 160): string {
	const sharedSanitized = sanitizeString(String(input ?? ""));
	const scrubbed = sharedSanitized
		.replace(EXTRA_DSN_PASSWORD_RE, "$1[REDACTED_SECRET]$3")
		.replace(EXTRA_SECRET_KV_RE, "$1=[REDACTED_SECRET]")
		.replace(EXTRA_EMAIL_RE, "[REDACTED_EMAIL]")
		.replace(EXTRA_PASSPORT_RE, "[REDACTED_PASSPORT]")
		.replace(EXTRA_SNILS_RE, "[REDACTED_SNILS]")
		.replace(EXTRA_PHONE_RE, "[REDACTED_PHONE]")
		.replace(EXTRA_INTL_PHONE_RE, "[REDACTED_PHONE]")
		.replace(EXTRA_FIO_INITIALS_RE, "$1[REDACTED_FIO]")
		.replace(EXTRA_FIO_UPPER_RE, "$1[REDACTED_FIO]")
		.replace(EXTRA_FIO_RE, "$1[REDACTED_FIO]")
		.trim();
	return scrubbed.length > maxLen ? `${scrubbed.slice(0, maxLen - 1)}…` : scrubbed;
}

/**
 * Санитизирует словарь деталей события трения: чувствительные ключи маскируются целиком,
 * значения остальных ключей проходят через `scrubFrictionText`.
 */
export function scrubFrictionDetails(
	details: Readonly<Record<string, unknown>> | undefined,
): Record<string, FrictionDetailValue> {
	if (!details) return {};
	const baseSanitized = sanitizePayload(details);
	const out: Record<string, FrictionDetailValue> = {};
	for (const [key, value] of Object.entries(baseSanitized)) {
		const safeKey = scrubFrictionText(key, 64);
		if (!safeKey) continue;
		if (SENSITIVE_DETAIL_KEY_RE.test(key)) {
			out[safeKey] = "[REDACTED]";
			continue;
		}
		if (value === null || typeof value === "boolean") {
			out[safeKey] = value;
		} else if (typeof value === "number") {
			out[safeKey] = Number.isFinite(value) ? value : 0;
		} else if (typeof value === "string") {
			out[safeKey] = scrubFrictionText(value, 160);
		} else {
			out[safeKey] = scrubFrictionText(String(value), 160);
		}
	}
	return out;
}

function createInitialStoreState(nowMs: number): FrictionStoreState {
	return {
		version: 1,
		windowStartedAtIso: new Date(nowMs).toISOString(),
		events: [],
	};
}

function parseStoreState(raw: unknown, nowMs: number): FrictionStoreState {
	const parsed = frictionStoreSchema.safeParse(raw);
	if (!parsed.success) {
		return createInitialStoreState(nowMs);
	}
	const cutoffMs = nowMs - FRICTION_WINDOW_72H_MS;
	const freshEvents = parsed.data.events
		.filter((ev) => {
			const ts = Date.parse(ev.occurredAtIso);
			return Number.isFinite(ts) && ts >= cutoffMs;
		})
		.slice(-MAX_FRICTION_EVENTS);
	return {
		version: 1,
		windowStartedAtIso: parsed.data.windowStartedAtIso,
		events: freshEvents,
	};
}

function readFrictionStore(nowMs = Date.now()): FrictionStoreState {
	if (typeof window === "undefined") {
		return createInitialStoreState(nowMs);
	}
	const raw = safeLocalStorageGetJson<unknown>(FRICTION_STORAGE_KEY, null);
	return parseStoreState(raw, nowMs);
}

function writeFrictionStore(state: FrictionStoreState): void {
	if (typeof window === "undefined") return;
	const ok = safeLocalStorageSetJson(FRICTION_STORAGE_KEY, state, false);
	if (!ok) {
		clientLogger.warn("[zeroPhiFrictionTracker] Failed to persist 72h friction telemetry", {
			module: "ZeroPhiFrictionTracker",
		});
	}
}

let inMemoryFallbackStore: FrictionStoreState | null = null;
const clickBurstTracker = new Map<string, number[]>();

function loadActiveStore(nowMs: number): FrictionStoreState {
	if (typeof window === "undefined") {
		inMemoryFallbackStore = parseStoreState(inMemoryFallbackStore, nowMs);
		return inMemoryFallbackStore;
	}
	return readFrictionStore(nowMs);
}

function saveActiveStore(state: FrictionStoreState): void {
	if (typeof window === "undefined") {
		inMemoryFallbackStore = state;
		return;
	}
	writeFrictionStore(state);
}

/**
 * Записывает обезличенное событие трения в кольцевой буфер первых 72 часов.
 */
export function recordFrictionEvent(input: RecordFrictionInput): FrictionEventRecord {
	const nowMs = input.occurredAtMs ?? Date.now();
	const state = loadActiveStore(nowMs);

	const cleanEvent: FrictionEventRecord = {
		id: generateUuidV7(),
		kind: input.kind,
		screenKey: scrubFrictionText(input.screenKey || "unknown_screen", 80),
		targetKey: scrubFrictionText(input.targetKey || "unknown_target", 80),
		...(typeof input.durationMs === "number" && Number.isFinite(input.durationMs)
			? { durationMs: Math.max(0, Math.round(input.durationMs)) }
			: {}),
		count: typeof input.count === "number" && input.count >= 1 ? Math.round(input.count) : 1,
		occurredAtIso: new Date(nowMs).toISOString(),
		details: scrubFrictionDetails(input.details),
	};

	const nextEvents = [...state.events, cleanEvent].slice(-MAX_FRICTION_EVENTS);
	saveActiveStore({
		version: 1,
		windowStartedAtIso: state.windowStartedAtIso,
		events: nextEvents,
	});

	return cleanEvent;
}

export function recordSlowScreenLoad(
	screenKey: string,
	durationMs: number,
	nowMs = Date.now(),
): FrictionEventRecord | null {
	if (!Number.isFinite(durationMs) || durationMs < SLOW_SCREEN_THRESHOLD_MS) {
		return null;
	}
	return recordFrictionEvent({
		kind: "slow_screen_load",
		screenKey,
		targetKey: "screen_boot",
		durationMs,
		occurredAtMs: nowMs,
		details: {
			thresholdMs: SLOW_SCREEN_THRESHOLD_MS,
		},
	});
}

export function recordKktComDisconnect(params: {
	readonly portHint?: string | undefined;
	readonly protocol?: string | undefined;
	readonly errorCode?: string | undefined;
	readonly reboundedPort?: string | undefined;
	readonly nowMs?: number | undefined;
}): FrictionEventRecord {
	return recordFrictionEvent({
		kind: "kkt_com_disconnect",
		screenKey: "cashbox_hardware",
		targetKey: params.portHint || "kkt_serial",
		occurredAtMs: params.nowMs,
		details: {
			protocol: params.protocol ?? "atol",
			errorCode: params.errorCode ?? "COM_DISCONNECTED",
			...(params.reboundedPort ? { reboundedPort: params.reboundedPort } : {}),
		},
	});
}

export function recordIncompleteFirstLogin(params: {
	readonly stageKey: string;
	readonly reasonCode?: string | undefined;
	readonly durationMs?: number | undefined;
	readonly nowMs?: number | undefined;
}): FrictionEventRecord {
	return recordFrictionEvent({
		kind: "incomplete_first_login",
		screenKey: "first_login",
		targetKey: params.stageKey,
		durationMs: params.durationMs,
		occurredAtMs: params.nowMs,
		details: {
			reasonCode: params.reasonCode ?? "abandoned",
		},
	});
}

export function recordFormValidationError(params: {
	readonly screenKey: string;
	readonly formKey: string;
	readonly fieldKey: string;
	readonly errorCode?: string | undefined;
	readonly nowMs?: number | undefined;
}): FrictionEventRecord {
	return recordFrictionEvent({
		kind: "form_validation_error",
		screenKey: params.screenKey,
		targetKey: `${params.formKey}.${params.fieldKey}`,
		occurredAtMs: params.nowMs,
		details: {
			formKey: params.formKey,
			fieldKey: params.fieldKey,
			errorCode: params.errorCode ?? "validation_error",
		},
	});
}

export function recordRageClickCandidate(
	targetKey: string,
	screenKey = "workspace",
	nowMs = Date.now(),
): FrictionEventRecord | null {
	const safeKey = `${screenKey}::${targetKey}`;
	const prev = clickBurstTracker.get(safeKey) ?? [];
	const fresh = prev.filter((ts) => nowMs - ts <= RAGE_CLICK_WINDOW_MS);
	fresh.push(nowMs);
	clickBurstTracker.set(safeKey, fresh);

	if (fresh.length >= RAGE_CLICK_THRESHOLD) {
		clickBurstTracker.set(safeKey, []);
		return recordFrictionEvent({
			kind: "rage_click",
			screenKey,
			targetKey,
			count: fresh.length,
			occurredAtMs: nowMs,
			details: {
				clicksInWindow: fresh.length,
				windowMs: RAGE_CLICK_WINDOW_MS,
			},
		});
	}
	return null;
}

export function recordAbandonedModal(params: {
	readonly screenKey: string;
	readonly modalKey: string;
	readonly openDurationMs: number;
	readonly nowMs?: number | undefined;
}): FrictionEventRecord | null {
	if (!Number.isFinite(params.openDurationMs) || params.openDurationMs < 15_000) {
		return null;
	}
	return recordFrictionEvent({
		kind: "abandoned_modal",
		screenKey: params.screenKey,
		targetKey: params.modalKey,
		durationMs: params.openDurationMs,
		occurredAtMs: params.nowMs,
	});
}

export function getFrictionEvents(nowMs = Date.now()): readonly FrictionEventRecord[] {
	return loadActiveStore(nowMs).events;
}

export function getFrictionSummary72h(nowMs = Date.now()): FrictionSummary72h {
	const store = loadActiveStore(nowMs);
	const startMs = Date.parse(store.windowStartedAtIso);
	const safeStartMs = Number.isFinite(startMs) ? startMs : nowMs;
	const endsMs = safeStartMs + FRICTION_WINDOW_72H_MS;
	const remainingMs = Math.max(0, endsMs - nowMs);

	const grouped = new Map<FrictionEventKind, { count: number; lastOccurredAtIso: string }>();
	for (const ev of store.events) {
		const cur = grouped.get(ev.kind);
		if (!cur) {
			grouped.set(ev.kind, { count: ev.count, lastOccurredAtIso: ev.occurredAtIso });
		} else {
			grouped.set(ev.kind, {
				count: cur.count + ev.count,
				lastOccurredAtIso:
					ev.occurredAtIso > cur.lastOccurredAtIso ? ev.occurredAtIso : cur.lastOccurredAtIso,
			});
		}
	}

	const categories: FrictionCategorySummary[] = Array.from(grouped.entries())
		.map(([kind, meta]) => ({
			kind,
			titleRu: FRICTION_CATEGORY_TITLES_RU[kind],
			count: meta.count,
			lastOccurredAtIso: meta.lastOccurredAtIso,
		}))
		.sort((a, b) => b.count - a.count);

	const totalEventsCount = categories.reduce((acc, c) => acc + c.count, 0);

	return {
		windowStartedAtIso: new Date(safeStartMs).toISOString(),
		windowEndsAtIso: new Date(endsMs).toISOString(),
		isWithin72hWindow: nowMs <= endsMs,
		remainingHours: Math.ceil(remainingMs / (60 * 60 * 1000)),
		totalEventsCount,
		categories,
		recentEvents: [...store.events].slice(-10).reverse(),
	};
}

export function exportScrubbedFrictionSnapshot(nowMs = Date.now()): Record<string, unknown> {
	const summary = getFrictionSummary72h(nowMs);
	return {
		format: "DENTE_ZERO_PHI_FRICTION_72H_V1",
		exportedAtIso: new Date(nowMs).toISOString(),
		windowStartedAtIso: summary.windowStartedAtIso,
		windowEndsAtIso: summary.windowEndsAtIso,
		totalEventsCount: summary.totalEventsCount,
		categories: summary.categories.map((c) => ({
			kind: c.kind,
			titleRu: c.titleRu,
			count: c.count,
			lastOccurredAtIso: c.lastOccurredAtIso,
		})),
		recentEvents: summary.recentEvents,
		piiScrubbed: true,
	};
}

export function clearFrictionEvents(nowMs = Date.now()): void {
	clickBurstTracker.clear();
	saveActiveStore(createInitialStoreState(nowMs));
}

export const comPortSearchStateSchema = z.enum([
	"found_verified",
	"found_unverified",
	"probe_failed",
	"not_found",
	"desktop_only",
	"error",
]);
export type ComPortSearchState = z.infer<typeof comPortSearchStateSchema>;

export const lastComPortSearchStatusSchema = z.object({
	state: comPortSearchStateSchema,
	port: z.string().nullable(),
	probeOk: z.boolean().nullable(),
	statusCode: z.number().int().nullable(),
	checkedPortsCount: z.number().int().nonnegative(),
	checkedPorts: z.array(z.string()).max(16),
	checkedAtIso: z.string(),
	detailText: z.string().nullable().default(null),
});
export type LastComPortSearchStatus = z.infer<typeof lastComPortSearchStatusSchema>;

let inMemoryLastComPortSearch: LastComPortSearchStatus | null = null;

function sanitizeComPortSearchStatus(input: LastComPortSearchStatus): LastComPortSearchStatus {
	const safePort = input.port ? scrubFrictionText(input.port, 32) : null;
	const safePorts = input.checkedPorts
		.slice(0, 16)
		.map((p) => scrubFrictionText(p, 32))
		.filter(Boolean);
	const safeDetail = input.detailText ? scrubFrictionText(input.detailText, 160) : null;
	return {
		state: input.state,
		port: safePort && safePort.length > 0 ? safePort : null,
		probeOk: input.probeOk,
		statusCode: input.statusCode,
		checkedPortsCount: Math.max(0, Math.round(input.checkedPortsCount)),
		checkedPorts: safePorts,
		checkedAtIso: input.checkedAtIso,
		detailText: safeDetail && safeDetail.length > 0 ? safeDetail : null,
	};
}

export function saveLastComPortSearchStatus(
	input: LastComPortSearchStatus,
): LastComPortSearchStatus {
	const sanitized = sanitizeComPortSearchStatus(input);
	inMemoryLastComPortSearch = sanitized;
	if (typeof window !== "undefined") {
		try {
			window.sessionStorage.setItem(LAST_COM_SEARCH_SESSION_KEY, JSON.stringify(sanitized));
		} catch (err: unknown) {
			clientLogger.warn("[zeroPhiFrictionTracker] Failed to write COM search status to sessionStorage", err, {
				module: "ZeroPhiFrictionTracker",
			});
		}
	}
	return sanitized;
}

export function getLastComPortSearchStatus(): LastComPortSearchStatus | null {
	if (typeof window === "undefined") {
		return inMemoryLastComPortSearch;
	}
	try {
		const raw = window.sessionStorage.getItem(LAST_COM_SEARCH_SESSION_KEY);
		if (!raw) {
			return inMemoryLastComPortSearch;
		}
		const parsedJson: unknown = JSON.parse(raw);
		const parsed = lastComPortSearchStatusSchema.safeParse(parsedJson);
		if (!parsed.success) {
			return null;
		}
		inMemoryLastComPortSearch = parsed.data;
		return parsed.data;
	} catch (err: unknown) {
		clientLogger.warn("[zeroPhiFrictionTracker] Failed to read COM search status from sessionStorage", err, {
			module: "ZeroPhiFrictionTracker",
		});
		return inMemoryLastComPortSearch;
	}
}

export function clearLastComPortSearchStatus(): void {
	inMemoryLastComPortSearch = null;
	if (typeof window !== "undefined") {
		try {
			window.sessionStorage.removeItem(LAST_COM_SEARCH_SESSION_KEY);
		} catch (err: unknown) {
			clientLogger.warn("[zeroPhiFrictionTracker] Failed to clear COM search status from sessionStorage", err, {
				module: "ZeroPhiFrictionTracker",
			});
		}
	}
}

export function formatComPortSearchStatusText(
	status: LastComPortSearchStatus,
	clinicTimezone?: string | null,
): string {
	const timeLabel = formatTimeInTimeZone(status.checkedAtIso, clinicTimezone, "ru-RU");
	const portLabel = status.port?.trim() || "";
	if (status.state === "found_verified" && portLabel) {
		const code = status.statusCode ?? 200;
		return `Найден порт ${portLabel} · тест ${code} OK · ${timeLabel}`;
	}
	if (status.state === "found_unverified" && portLabel) {
		return `Найден порт ${portLabel} · порт активен · ${timeLabel}`;
	}
	if (status.state === "probe_failed" && portLabel) {
		const reason = status.statusCode ? `код ${status.statusCode}` : "нет ответа";
		return `Порт ${portLabel} найден, но касса не отвечает (${reason}) · ${timeLabel}`;
	}
	if (status.state === "desktop_only") {
		return `Доступно в приложении для ПК · ${timeLabel}`;
	}
	if (status.state === "error") {
		return `Ошибка проверки кассы · ${timeLabel}`;
	}
	if (status.checkedPorts.length > 0) {
		return `Касса не найдена (проверено: ${status.checkedPorts.join(", ")}) · ${timeLabel}`;
	}
	if (status.checkedPortsCount > 0) {
		return `Касса не найдена (проверено портов: ${status.checkedPortsCount}) · ${timeLabel}`;
	}
	return `Касса не найдена (порты не обнаружены) · ${timeLabel}`;
}
