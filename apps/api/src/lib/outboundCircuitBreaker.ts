import type { EventEmitter } from "node:events";
import {
	createApiLogger,
	redactInlineUrlSecrets,
	safeLogError,
} from "../observability/logger.js";
import { BoundedTtlMap } from "./boundedTtlMap.js";

const logger = createApiLogger("outboundCircuitBreaker");

export type CircuitBreakerState = "CLOSED" | "OPEN" | "HALF_OPEN";

export interface OutboundCircuitBreakerOptions {
	readonly failureThreshold?: number | undefined;
	readonly resetTimeoutMs?: number | undefined;
	readonly requestTimeoutMs?: number | undefined;
	readonly halfOpenMaxInFlight?: number | undefined;
	readonly tripOn429?: boolean | undefined;
}

export interface CircuitBreakerSnapshot {
	readonly key: string;
	readonly state: CircuitBreakerState;
	readonly failureCount: number;
	readonly successCount: number;
	readonly totalFailures: number;
	readonly totalShortCircuits: number;
	readonly halfOpenInFlight: number;
	readonly openedAtMs: number | null;
	readonly nextAttemptAtMs: number | null;
	readonly lastError: string | null;
	readonly lastStatusCode: number | null;
}

interface InternalCircuitEntry {
	state: CircuitBreakerState;
	failureCount: number;
	successCount: number;
	totalFailures: number;
	totalShortCircuits: number;
	halfOpenInFlight: number;
	openedAtMs: number | null;
	nextAttemptAtMs: number | null;
	lastError: string | null;
	lastStatusCode: number | null;
	failureThreshold: number;
	resetTimeoutMs: number;
}

const DEFAULT_FAILURE_THRESHOLD = 5;
const DEFAULT_RESET_TIMEOUT_MS = 30_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_HALF_OPEN_MAX_IN_FLIGHT = 1;
const CIRCUIT_ENTRY_TTL_MS = 30 * 60_000;
const CIRCUIT_MAX_KEYS = 200;

export class CircuitBreakerOpenError extends Error {
	readonly code = "CIRCUIT_BREAKER_OPEN";
	readonly statusCode = 503;
	readonly circuitKey: string;
	readonly retryAfterMs: number;

	constructor(circuitKey: string, retryAfterMs: number) {
		super(
			`Внешний сервис "${circuitKey}" временно отключён предохранителем (повтор через ${Math.max(1, Math.ceil(retryAfterMs / 1000))} сек).`,
		);
		this.name = "CircuitBreakerOpenError";
		this.circuitKey = circuitKey;
		this.retryAfterMs = Math.max(0, retryAfterMs);
	}
}

export function isCircuitBreakerOpenError(
	err: unknown,
): err is CircuitBreakerOpenError {
	return err instanceof CircuitBreakerOpenError;
}

function shouldTripStatus(status: number, tripOn429: boolean): boolean {
	if (status >= 500 && status <= 599) return true;
	if (tripOn429 && status === 429) return true;
	return false;
}

export interface CombinedAbortSignal {
	readonly signal: AbortSignal;
	readonly cleanup: () => void;
}

/**
 * Combines an optional timeout (ms) with up to two external AbortSignals.
 * Handles runtimes without `AbortSignal.any` / `AbortSignal.timeout`, skips
 * timer/listener allocation for pre-aborted signals or non-positive timeouts,
 * marks fallback timers with `.unref?.()`, and provides idempotent cleanup.
 */
export function combineAbortSignals(
	timeoutMs: number | undefined,
	externalSignal?: AbortSignal | undefined,
	extraSignal?: AbortSignal | undefined,
): CombinedAbortSignal {
	const signals: AbortSignal[] = [];
	if (externalSignal) signals.push(externalSignal);
	if (extraSignal && extraSignal !== externalSignal) signals.push(extraSignal);

	for (const sig of signals) {
		if (sig.aborted) {
			return { signal: sig, cleanup: () => {} };
		}
	}

	const hasValidTimeout =
		typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0;
	const safeTimeoutMs = hasValidTimeout ? Math.max(1, Math.floor(timeoutMs)) : 0;

	if (!hasValidTimeout) {
		if (signals.length === 0) {
			return { signal: new AbortController().signal, cleanup: () => {} };
		}
		if (signals.length === 1) {
			const only = signals[0];
			if (only) {
				return { signal: only, cleanup: () => {} };
			}
		}
	}

	if (signals.length === 0 && typeof AbortSignal.timeout === "function") {
		return {
			signal: AbortSignal.timeout(safeTimeoutMs),
			cleanup: () => {},
		};
	}

	if (
		typeof AbortSignal.any === "function" &&
		(!hasValidTimeout || typeof AbortSignal.timeout === "function")
	) {
		const nativeList = hasValidTimeout
			? [...signals, AbortSignal.timeout(safeTimeoutMs)]
			: signals;
		return {
			signal: AbortSignal.any(nativeList),
			cleanup: () => {},
		};
	}

	const controller = new AbortController();
	let cleaned = false;
	let timer: ReturnType<typeof setTimeout> | null = null;
	if (hasValidTimeout) {
		timer = setTimeout(() => {
			controller.abort(
				new DOMException("The operation timed out.", "TimeoutError"),
			);
		}, safeTimeoutMs);
		timer.unref?.();
	}

	const listeners: Array<{ sig: AbortSignal; fn: () => void }> = [];
	const cleanup = (): void => {
		if (cleaned) return;
		cleaned = true;
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
		}
		for (const { sig, fn } of listeners) {
			sig.removeEventListener("abort", fn);
		}
		listeners.length = 0;
	};

	for (const sig of signals) {
		const onAbort = (): void => {
			cleanup();
			controller.abort(sig.reason);
		};
		listeners.push({ sig, fn: onAbort });
		sig.addEventListener("abort", onAbort, { once: true });
	}

	return {
		signal: controller.signal,
		cleanup,
	};
}

export interface HttpResponseLike
	extends Pick<EventEmitter, "once" | "removeListener"> {
	readonly writableEnded?: boolean | undefined;
	readonly writableFinished?: boolean | undefined;
	readonly destroyed?: boolean | undefined;
}

export interface ResponseCloseAbortScope {
	readonly signal: AbortSignal;
	readonly cleanup: () => void;
}

function isHttpResponseCompleted(replyRaw: HttpResponseLike): boolean {
	return replyRaw.writableEnded === true && replyRaw.writableFinished !== false;
}

/**
 * Tracks premature client disconnect on an HTTP response (`reply.raw`).
 * Unlike `request.raw` `"close"` (which fires in Node 18+/24+ right after a
 * POST/PUT body finishes parsing with `request.raw.destroyed === true`),
 * `reply.raw` `"close"` fires only once the response finishes or the client
 * disconnects early (`!writableEnded || writableFinished === false`).
 */
export function createResponseCloseAbortScope(
	replyRaw: HttpResponseLike,
): ResponseCloseAbortScope {
	const controller = new AbortController();
	if (replyRaw.destroyed === true && !isHttpResponseCompleted(replyRaw)) {
		controller.abort();
		return { signal: controller.signal, cleanup: () => {} };
	}

	let cleaned = false;
	const cleanup = (): void => {
		if (cleaned) return;
		cleaned = true;
		replyRaw.removeListener("close", onClose);
		replyRaw.removeListener("finish", cleanup);
	};
	const onClose = (): void => {
		const shouldAbort = !isHttpResponseCompleted(replyRaw);
		cleanup();
		if (shouldAbort) {
			controller.abort();
		}
	};

	replyRaw.once("close", onClose);
	replyRaw.once("finish", cleanup);
	return { signal: controller.signal, cleanup };
}

export interface AttachResponseStreamAbortGuardOptions {
	readonly requestRaw?: Pick<EventEmitter, "once" | "removeListener"> | undefined;
}

/**
 * Destroys a readable response stream if the client disconnects before the
 * response finishes (`reply.raw` `"close"` or optional `request.raw` `"aborted"`),
 * and detaches all listeners idempotently once the stream ends, closes, errors,
 * or the response finishes.
 */
export function attachResponseStreamAbortGuard<
	T extends NodeJS.ReadableStream & {
		readonly destroyed?: boolean | undefined;
		readonly readableEnded?: boolean | undefined;
		destroy: () => void;
	},
>(
	replyRaw: HttpResponseLike,
	stream: T,
	options?: AttachResponseStreamAbortGuardOptions | undefined,
): { readonly stream: T; readonly cleanup: () => void } {
	const destroyStream = (): void => {
		if (!stream.destroyed && !stream.readableEnded) {
			stream.destroy();
		}
	};

	if (replyRaw.destroyed === true && !isHttpResponseCompleted(replyRaw)) {
		destroyStream();
		return { stream, cleanup: () => {} };
	}

	const requestRaw = options?.requestRaw;
	let cleaned = false;
	const cleanup = (): void => {
		if (cleaned) return;
		cleaned = true;
		replyRaw.removeListener("close", onReplyClose);
		replyRaw.removeListener("finish", cleanup);
		if (requestRaw) {
			requestRaw.removeListener("aborted", onRequestAborted);
		}
		stream.removeListener("end", cleanup);
		stream.removeListener("close", cleanup);
		stream.removeListener("error", cleanup);
	};
	const onReplyClose = (): void => {
		const shouldDestroy = !isHttpResponseCompleted(replyRaw);
		cleanup();
		if (shouldDestroy) {
			destroyStream();
		}
	};
	const onRequestAborted = (): void => {
		cleanup();
		destroyStream();
	};

	replyRaw.once("close", onReplyClose);
	replyRaw.once("finish", cleanup);
	if (requestRaw) {
		requestRaw.once("aborted", onRequestAborted);
	}
	stream.once("end", cleanup);
	stream.once("close", cleanup);
	stream.once("error", cleanup);

	return { stream, cleanup };
}

/**
 * Реестр предохранителей для всех исходящих HTTP/интеграционных адаптеров
 * (ЕГИСЗ, МДЛП, Telegram, WhatsApp, SMS, Сбербанк, MAX, ProDoctorov, LLM/STT).
 * Хранит состояние в ограниченной BoundedTtlMap без Redis/внешних демонов.
 */
export class OutboundCircuitBreakerRegistry {
	private readonly circuits = new BoundedTtlMap<string, InternalCircuitEntry>({
		maxEntries: CIRCUIT_MAX_KEYS,
		ttlMs: CIRCUIT_ENTRY_TTL_MS,
	});
	private readonly nowFn: () => number;

	constructor(nowFn: () => number = () => Date.now()) {
		this.nowFn = nowFn;
	}

	private getOrCreate(
		key: string,
		options?: OutboundCircuitBreakerOptions | undefined,
	): InternalCircuitEntry {
		const normalizedKey = key.trim() || "default";
		const existing = this.circuits.get(normalizedKey);
		if (existing) {
			if (options?.failureThreshold !== undefined) {
				existing.failureThreshold = Math.max(1, options.failureThreshold);
			}
			if (options?.resetTimeoutMs !== undefined) {
				existing.resetTimeoutMs = Math.max(50, options.resetTimeoutMs);
			}
			return existing;
		}
		const created: InternalCircuitEntry = {
			state: "CLOSED",
			failureCount: 0,
			successCount: 0,
			totalFailures: 0,
			totalShortCircuits: 0,
			halfOpenInFlight: 0,
			openedAtMs: null,
			nextAttemptAtMs: null,
			lastError: null,
			lastStatusCode: null,
			failureThreshold: Math.max(
				1,
				options?.failureThreshold ?? DEFAULT_FAILURE_THRESHOLD,
			),
			resetTimeoutMs: Math.max(
				50,
				options?.resetTimeoutMs ?? DEFAULT_RESET_TIMEOUT_MS,
			),
		};
		this.circuits.set(normalizedKey, created, CIRCUIT_ENTRY_TTL_MS);
		return created;
	}

	private acquireSlot(
		key: string,
		options?: OutboundCircuitBreakerOptions | undefined,
	): { entry: InternalCircuitEntry; isHalfOpenProbe: boolean } {
		const entry = this.getOrCreate(key, options);
		const now = this.nowFn();

		if (entry.state === "OPEN") {
			const nextAttemptAtMs = entry.nextAttemptAtMs ?? now;
			if (now < nextAttemptAtMs) {
				entry.totalShortCircuits += 1;
				throw new CircuitBreakerOpenError(key, nextAttemptAtMs - now);
			}
			entry.state = "HALF_OPEN";
			entry.halfOpenInFlight = 0;
			logger.info(
				{ circuitKey: key },
				"[OutboundCircuitBreaker] Transition OPEN -> HALF_OPEN",
			);
		}

		if (entry.state === "HALF_OPEN") {
			const maxInFlight = Math.max(
				1,
				options?.halfOpenMaxInFlight ?? DEFAULT_HALF_OPEN_MAX_IN_FLIGHT,
			);
			if (entry.halfOpenInFlight >= maxInFlight) {
				entry.totalShortCircuits += 1;
				throw new CircuitBreakerOpenError(
					key,
					Math.min(1000, entry.resetTimeoutMs),
				);
			}
			entry.halfOpenInFlight += 1;
			return { entry, isHalfOpenProbe: true };
		}

		return { entry, isHalfOpenProbe: false };
	}

	recordSuccess(
		key: string,
		statusCode: number | null = 200,
	): CircuitBreakerState {
		const entry = this.getOrCreate(key);
		const prevState = entry.state;
		entry.state = "CLOSED";
		entry.failureCount = 0;
		entry.successCount += 1;
		entry.openedAtMs = null;
		entry.nextAttemptAtMs = null;
		entry.lastError = null;
		entry.lastStatusCode = statusCode;
		this.circuits.set(key.trim() || "default", entry, CIRCUIT_ENTRY_TTL_MS);

		if (prevState !== "CLOSED") {
			logger.info(
				{ circuitKey: key, prevState },
				"[OutboundCircuitBreaker] Circuit recovered -> CLOSED",
			);
		}
		return entry.state;
	}

	private recordFailureWithTrip(
		key: string,
		reason: string,
		statusCode: number | null,
		options: OutboundCircuitBreakerOptions | undefined,
		forceOpen: boolean,
	): CircuitBreakerState {
		const entry = this.getOrCreate(key, options);
		const now = this.nowFn();
		const sanitizedReason = redactInlineUrlSecrets(safeLogError(reason).message).slice(0, 500);
		entry.failureCount += 1;
		entry.totalFailures += 1;
		entry.lastError = sanitizedReason;
		entry.lastStatusCode = statusCode;

		if (
			forceOpen ||
			entry.state === "HALF_OPEN" ||
			entry.failureCount >= entry.failureThreshold
		) {
			const prevState = entry.state;
			entry.state = "OPEN";
			entry.openedAtMs = now;
			entry.nextAttemptAtMs = now + entry.resetTimeoutMs;
			if (prevState !== "OPEN") {
				logger.warn(
					{
						circuitKey: key,
						prevState,
						failureCount: entry.failureCount,
						statusCode,
						resetTimeoutMs: entry.resetTimeoutMs,
						reason: sanitizedReason,
						forcedImmediateTrip: forceOpen,
					},
					"[OutboundCircuitBreaker] Circuit tripped -> OPEN",
				);
			}
		}

		this.circuits.set(key.trim() || "default", entry, CIRCUIT_ENTRY_TTL_MS);
		return entry.state;
	}

	recordFailure(
		key: string,
		reason: string,
		statusCode: number | null = null,
		options?: OutboundCircuitBreakerOptions | undefined,
	): CircuitBreakerState {
		return this.recordFailureWithTrip(key, reason, statusCode, options, false);
	}

	async execute<T>(
		circuitKey: string,
		operation: (signal: AbortSignal) => Promise<T>,
		options?:
			| (OutboundCircuitBreakerOptions & {
					readonly signal?: AbortSignal | undefined;
					readonly classifyResultFailure?:
						| ((result: T) => { failed: boolean; reason: string; statusCode?: number | null } | null)
						| undefined;
					readonly isImmediateTripError?:
						| ((err: unknown) => boolean)
						| undefined;
			  })
			| undefined,
	): Promise<T> {
		const { entry, isHalfOpenProbe } = this.acquireSlot(circuitKey, options);
		const timeoutMs = Math.max(
			250,
			options?.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
		);
		const { signal, cleanup } = combineAbortSignals(timeoutMs, options?.signal);

		try {
			const result = await operation(signal);
			const customFailure = options?.classifyResultFailure?.(result);
			if (customFailure?.failed) {
				this.recordFailure(
					circuitKey,
					customFailure.reason,
					customFailure.statusCode ?? null,
					options,
				);
			} else {
				this.recordSuccess(circuitKey, customFailure?.statusCode ?? null);
			}
			return result;
		} catch (err: unknown) {
			const safeErr = safeLogError(err);
			const forceOpen = options?.isImmediateTripError?.(err) === true;
			this.recordFailureWithTrip(circuitKey, safeErr.message, null, options, forceOpen);
			throw err;
		} finally {
			cleanup();
			if (isHalfOpenProbe && entry.halfOpenInFlight > 0) {
				entry.halfOpenInFlight -= 1;
			}
		}
	}

	async fetchWithCircuit(
		circuitKey: string,
		input: string | URL,
		init?: RequestInit | undefined,
		options?:
			| (OutboundCircuitBreakerOptions & {
					readonly throwOnTripStatus?: boolean | undefined;
			  })
			| undefined,
	): Promise<Response> {
		const { entry, isHalfOpenProbe } = this.acquireSlot(circuitKey, options);
		const timeoutMs = Math.max(
			250,
			options?.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
		);
		const externalSignal = init?.signal ?? undefined;
		const { signal, cleanup } = combineAbortSignals(timeoutMs, externalSignal);
		const tripOn429 = options?.tripOn429 === true;

		try {
			const response = await fetch(input, {
				...init,
				signal,
			});

			if (shouldTripStatus(response.status, tripOn429)) {
				this.recordFailure(
					circuitKey,
					`HTTP ${response.status} from ${circuitKey}`,
					response.status,
					options,
				);
				if (options?.throwOnTripStatus) {
					throw new Error(
						`Upstream ${circuitKey} returned HTTP ${response.status}`,
					);
				}
			} else {
				this.recordSuccess(circuitKey, response.status);
			}

			return response;
		} catch (err: unknown) {
			if (isCircuitBreakerOpenError(err)) {
				throw err;
			}
			const safeErr = safeLogError(err);
			this.recordFailure(circuitKey, safeErr.message, null, options);
			throw err;
		} finally {
			cleanup();
			if (isHalfOpenProbe && entry.halfOpenInFlight > 0) {
				entry.halfOpenInFlight -= 1;
			}
		}
	}

	getState(circuitKey: string): CircuitBreakerState {
		const entry = this.circuits.get(circuitKey.trim() || "default");
		if (!entry) return "CLOSED";
		if (
			entry.state === "OPEN" &&
			entry.nextAttemptAtMs !== null &&
			this.nowFn() >= entry.nextAttemptAtMs
		) {
			return "HALF_OPEN";
		}
		return entry.state;
	}

	getSnapshot(circuitKey: string): CircuitBreakerSnapshot | null {
		const normalized = circuitKey.trim() || "default";
		const entry = this.circuits.get(normalized);
		if (!entry) return null;
		return {
			key: normalized,
			state: this.getState(normalized),
			failureCount: entry.failureCount,
			successCount: entry.successCount,
			totalFailures: entry.totalFailures,
			totalShortCircuits: entry.totalShortCircuits,
			halfOpenInFlight: entry.halfOpenInFlight,
			openedAtMs: entry.openedAtMs,
			nextAttemptAtMs: entry.nextAttemptAtMs,
			lastError: entry.lastError,
			lastStatusCode: entry.lastStatusCode,
		};
	}

	getAllSnapshots(): CircuitBreakerSnapshot[] {
		const out: CircuitBreakerSnapshot[] = [];
		for (const key of this.circuits.keys()) {
			const snap = this.getSnapshot(key);
			if (snap) out.push(snap);
		}
		out.sort((a, b) => a.key.localeCompare(b.key));
		return out;
	}

	reset(circuitKey?: string | undefined): void {
		if (circuitKey) {
			this.circuits.delete(circuitKey.trim() || "default");
			return;
		}
		this.circuits.clear();
	}
}

export const outboundCircuitBreakerRegistry =
	new OutboundCircuitBreakerRegistry();
