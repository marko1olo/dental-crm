import { AsyncLocalStorage } from "node:async_hooks";
import { sanitizeString } from "@dental/shared";
import { createApiLogger } from "./logger.js";

const logger = createApiLogger("dbTelemetry");

export const DEFAULT_SLOW_QUERY_THRESHOLD_MS = 500;
const MAX_LOGGED_SQL_CHARS = 600;

export interface SlowQueryLogEvent {
	event: "SLOW_DB_QUERY";
	durationMs: number;
	thresholdMs: number;
	correlationId: string | null;
	organizationId: string | null;
	isError: boolean;
	sql: string;
}

export interface DbTelemetryStore {
	requestId?: string | null | undefined;
	getOrganizationId?: (() => string | null | undefined) | undefined;
	incrementQueryCount: () => void;
	slowQueryThresholdMs?: number | undefined;
	onSlowQuery?: ((event: SlowQueryLogEvent) => void) | undefined;
}

export const dbTelemetryStorage = new AsyncLocalStorage<DbTelemetryStore>();

const slowQueryObservers = new Set<(event: SlowQueryLogEvent) => void>();

export function registerSlowQueryObserver(
	observer: (event: SlowQueryLogEvent) => void,
): () => void {
	slowQueryObservers.add(observer);
	return () => {
		slowQueryObservers.delete(observer);
	};
}

export function runWithDbTelemetry<T>(store: DbTelemetryStore, fn: () => T): T {
	return dbTelemetryStorage.run(store, fn);
}

export function getDbTelemetryStore(): DbTelemetryStore | undefined {
	return dbTelemetryStorage.getStore();
}

export function resolveSlowQueryThresholdMs(): number {
	const raw = process.env.DENTE_SLOW_QUERY_MS;
	if (raw === undefined || raw.trim() === "") {
		return DEFAULT_SLOW_QUERY_THRESHOLD_MS;
	}
	const parsed = Number(raw);
	return Number.isFinite(parsed) && parsed >= 0
		? parsed
		: DEFAULT_SLOW_QUERY_THRESHOLD_MS;
}

/**
 * Strips inline SQL string/numeric literals and runs 152-FZ PII redaction so
 * slow query logs never leak patient names, phones, tokens, or emails.
 */
export function redactSqlForLog(rawSql: string): string {
	const collapsed = rawSql.replace(/\s+/g, " ").trim();
	// Replace single-quoted SQL literals (handles doubled '' escapes)
	const maskedLiterals = collapsed
		.replace(/'(?:''|[^'])*'/g, "'?'")
		// Mask long unparameterized digit sequences (phones, INN, SNILS, UUID-less ids)
		.replace(/\b\d{6,}\b/g, "?");
	const sanitized = sanitizeString(maskedLiterals);
	if (sanitized.length <= MAX_LOGGED_SQL_CHARS) {
		return sanitized;
	}
	return `${sanitized.slice(0, MAX_LOGGED_SQL_CHARS)}... [truncated]`;
}

export function extractSqlTextFromQueryArgs(queryOrConfig: unknown): string {
	if (typeof queryOrConfig === "string") {
		return queryOrConfig;
	}
	if (
		typeof queryOrConfig === "object" &&
		queryOrConfig !== null &&
		"text" in queryOrConfig
	) {
		const textValue = Reflect.get(queryOrConfig, "text");
		if (typeof textValue === "string") {
			return textValue;
		}
	}
	return "[unknown sql]";
}

export function recordExecutedDbQuery(
	sqlText: string,
	durationMs: number,
	isError = false,
	explicitStore?: DbTelemetryStore | undefined,
): void {
	const store = explicitStore ?? dbTelemetryStorage.getStore();
	store?.incrementQueryCount();

	const thresholdMs = store?.slowQueryThresholdMs ?? resolveSlowQueryThresholdMs();
	if (!(durationMs > thresholdMs)) {
		return;
	}

	const event: SlowQueryLogEvent = {
		event: "SLOW_DB_QUERY",
		durationMs: Number(durationMs.toFixed(2)),
		thresholdMs,
		correlationId: store?.requestId ?? null,
		organizationId: store?.getOrganizationId?.() ?? null,
		isError,
		sql: redactSqlForLog(sqlText),
	};

	logger.warn(
		event,
		`[SLOW_DB_QUERY] ${event.durationMs}ms (> ${thresholdMs}ms): ${event.sql}`,
	);
	store?.onSlowQuery?.(event);
	for (const observer of slowQueryObservers) {
		observer(event);
	}
}
