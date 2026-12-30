/**
 * apps/api/src/migration/connectors/cloudApi/rateLimiter.ts
 *
 * Token Bucket Rate Limiter + exponential backoff retry on HTTP 429/503
 * with AbortSignal support and zero-secret logging for Cloud API & 1C OData connectors.
 */

import { combineAbortSignals } from "../../../lib/outboundCircuitBreaker.js";
import {
	createApiLogger,
	safeLogError,
	sanitizeUrlCredentials,
} from "../../../observability/logger.js";

const logger = createApiLogger("migrationCloudRateLimiter");

export interface TokenBucketOptions {
	readonly capacity: number;
	readonly refillPerSecond: number;
	readonly nowFn?: (() => number) | undefined;
	readonly sleepFn?: ((ms: number, signal?: AbortSignal | undefined) => Promise<void>) | undefined;
}

export async function abortableSleep(
	ms: number,
	signal?: AbortSignal | undefined,
): Promise<void> {
	if (ms <= 0) return;
	if (signal?.aborted) {
		throw signal.reason ?? new Error("Операция прервана (AbortSignal).");
	}
	await new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		if (typeof timer.unref === "function") timer.unref();
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal?.reason ?? new Error("Операция прервана (AbortSignal)."));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

export class TokenBucketRateLimiter {
	private tokens: number;
	private lastRefillMs: number;
	private readonly capacity: number;
	private readonly refillPerSecond: number;
	private readonly nowFn: () => number;
	private readonly sleepFn: (
		ms: number,
		signal?: AbortSignal | undefined,
	) => Promise<void>;
	private queueTail: Promise<void> = Promise.resolve();

	constructor(options: TokenBucketOptions) {
		this.capacity = Math.max(1, options.capacity);
		this.refillPerSecond = Math.max(0.1, options.refillPerSecond);
		this.nowFn = options.nowFn ?? (() => Date.now());
		this.sleepFn = options.sleepFn ?? abortableSleep;
		this.tokens = this.capacity;
		this.lastRefillMs = this.nowFn();
	}

	private refill(): void {
		const now = this.nowFn();
		const elapsedSec = Math.max(0, (now - this.lastRefillMs) / 1000);
		if (elapsedSec > 0) {
			this.tokens = Math.min(
				this.capacity,
				this.tokens + elapsedSec * this.refillPerSecond,
			);
			this.lastRefillMs = now;
		}
	}

	async acquire(signal?: AbortSignal | undefined): Promise<void> {
		const task = this.queueTail.then(async () => {
			for (;;) {
				if (signal?.aborted) {
					throw signal.reason ?? new Error("Операция прервана (AbortSignal).");
				}
				this.refill();
				if (this.tokens >= 1) {
					this.tokens -= 1;
					return;
				}
				const waitMs = Math.ceil(((1 - this.tokens) / this.refillPerSecond) * 1000);
				await this.sleepFn(Math.max(5, waitMs), signal);
			}
		});
		this.queueTail = task.catch((err: unknown) => {
			// Keep serialization queue healthy even if one caller aborts
			logger.debug(
				{ err: safeLogError(err) },
				"[TokenBucket] Acquire rejected",
			);
		});
		return task;
	}
}

export interface RateLimitedFetchOptions {
	readonly url: string;
	readonly init?: RequestInit | undefined;
	readonly limiter: TokenBucketRateLimiter;
	readonly signal?: AbortSignal | undefined;
	readonly fetchImpl?: typeof fetch | undefined;
	readonly maxRetries?: number | undefined;
	readonly baseBackoffMs?: number | undefined;
	readonly maxBackoffMs?: number | undefined;
	readonly requestTimeoutMs?: number | undefined;
	readonly sleepFn?: ((ms: number, signal?: AbortSignal | undefined) => Promise<void>) | undefined;
}

function parseRetryAfterMs(headerVal: string | null): number | null {
	if (!headerVal) return null;
	const trimmed = headerVal.trim();
	const seconds = Number(trimmed);
	if (Number.isFinite(seconds) && seconds >= 0) {
		return Math.round(seconds * 1000);
	}
	const dateMs = Date.parse(trimmed);
	if (Number.isFinite(dateMs)) {
		return Math.max(0, dateMs - Date.now());
	}
	return null;
}

export async function fetchWithRateLimitAndRetry(
	options: RateLimitedFetchOptions,
): Promise<Response> {
	const fetchFn = options.fetchImpl ?? fetch;
	const sleepFn = options.sleepFn ?? abortableSleep;
	const maxRetries = Math.max(0, options.maxRetries ?? 4);
	const baseBackoffMs = Math.max(5, options.baseBackoffMs ?? 250);
	const maxBackoffMs = Math.max(baseBackoffMs, options.maxBackoffMs ?? 15_000);
	const requestTimeoutMs = Math.max(500, options.requestTimeoutMs ?? 20_000);
	const safeUrl = sanitizeUrlCredentials(options.url);

	for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
		await options.limiter.acquire(options.signal);
		const { signal: combinedSignal, cleanup: cleanupAbort } = combineAbortSignals(
			requestTimeoutMs,
			options.signal,
		);

		let response: Response;
		try {
			try {
				response = await fetchFn(options.url, {
					...(options.init ?? {}),
					signal: combinedSignal,
				});
			} finally {
				cleanupAbort();
			}
		} catch (err: unknown) {
			if (options.signal?.aborted) throw err;
			if (attempt >= maxRetries) {
				logger.warn(
					{ url: safeUrl, attempt, err: safeLogError(err) },
					"[CloudApi] Fetch failed after retries",
				);
				throw err;
			}
			const delayMs = Math.min(maxBackoffMs, baseBackoffMs * 2 ** attempt);
			await sleepFn(delayMs, options.signal);
			continue;
		}

		if (response.status === 429 || response.status === 503) {
			if (attempt >= maxRetries) {
				return response;
			}
			const retryAfter = parseRetryAfterMs(response.headers.get("retry-after"));
			const backoffMs = Math.min(maxBackoffMs, baseBackoffMs * 2 ** attempt);
			const waitMs =
				retryAfter !== null
					? Math.min(maxBackoffMs, Math.max(retryAfter, baseBackoffMs))
					: backoffMs;
			logger.warn(
				{ url: safeUrl, status: response.status, attempt, waitMs },
				"[CloudApi] Rate limited or unavailable; backing off",
			);
			await response.body?.cancel().catch((cancelErr: unknown) => {
				logger.debug(
					{ err: safeLogError(cancelErr) },
					"[CloudApi] Failed to cancel retry response body",
				);
			});
			await sleepFn(waitMs, options.signal);
			continue;
		}

		return response;
	}

	throw new Error(`Превышен лимит повторов для ${safeUrl}`);
}
