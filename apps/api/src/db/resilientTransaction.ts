/**
 * resilientTransaction.ts — PostgreSQL Connection Resiliency & Deadlock Auto-Retry Engine.
 *
 * Catches transient and concurrency PostgreSQL failures:
 *   - 40001: serialization_failure
 *   - 40P01: deadlock_detected
 *   - 08006: connection_failure
 *   - 57P01: admin_shutdown
 *
 * Automatically retries transactions up to 3 times with exponential backoff:
 *   - Attempt 1 failure -> 50ms + jitter
 *   - Attempt 2 failure -> 150ms + jitter
 *   - Attempt 3 failure -> 450ms + jitter
 *
 * Guarantees that tenant context (`SET LOCAL app.current_tenant`) is cleanly
 * preserved, set on each checked-out pooled connection across retries, and scoped
 * strictly to the transaction.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import { db, dbRaw, transactionStorage, type TenantDb, type TenantTransaction } from "./client.js";

export type { TenantDb, TenantTransaction };

/**
 * Transient PostgreSQL error codes eligible for automatic transaction retry.
 */
export const RETRYABLE_PG_CODES = new Set<string>([
	"40001", // serialization_failure
	"40P01", // deadlock_detected
	"55P03", // lock_not_available
	"08006", // connection_failure
	"57P01", // admin_shutdown
]);

/**
 * AsyncLocalStorage holding the ambient tenant ID across async call boundaries.
 */
export const currentTenantStorage = new AsyncLocalStorage<string | null>();

/**
 * AsyncLocalStorage holding the ambient clinic / branch ID across async call boundaries.
 */
export const currentClinicStorage = new AsyncLocalStorage<string | null>();

export interface ResilientTransactionOptions {
	/** Maximum number of retry attempts after initial failure. Defaults to 3. */
	maxRetries?: number;
	/** Initial backoff in milliseconds. Defaults to 50ms. */
	initialBackoffMs?: number;
	/** Exponential backoff factor. Defaults to 3 (50ms -> 150ms -> 450ms). */
	backoffFactor?: number;
	/** Maximum randomized jitter in milliseconds added to delay. Defaults to 25ms. */
	jitterMs?: number;
	/** Explicit tenant ID for RLS isolation. Preserved across all retry attempts. */
	tenantId?: string | null;
	/** Explicit clinic / branch ID for branch-level isolation and auditing. Preserved across all retry attempts. */
	clinicId?: string | null;
	/** Transaction isolation level. */
	isolationLevel?: "read committed" | "repeatable read" | "serializable";
	/** Callback invoked prior to each retry sleep. */
	onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
	/** Custom predicate to treat additional domain or network errors as retryable. */
	isRetryable?: (error: unknown) => boolean;
	/** Optional structured logger. */
	logger?: {
		info(...args: unknown[]): void;
		warn(...args: unknown[]): void;
		error(...args: unknown[]): void;
	};
}

interface PgErrorLike {
	code?: unknown;
	message?: unknown;
	cause?: { code?: unknown };
	originalError?: { code?: unknown };
	driverError?: { code?: unknown };
}

function isPgErrorLike(value: unknown): value is PgErrorLike {
	return typeof value === "object" && value !== null;
}

/**
 * Extracts standard PostgreSQL error code from an error or driver error hierarchy.
 */
export function getPgErrorCode(error: unknown): string | undefined {
	if (!isPgErrorLike(error)) return undefined;
	const err = error;
	const code =
		typeof err.code === "string"
			? err.code
			: typeof err.cause?.code === "string"
				? err.cause.code
				: typeof err.originalError?.code === "string"
					? err.originalError.code
					: typeof err.driverError?.code === "string"
						? err.driverError.code
						: undefined;
	return code;
}

/**
 * Determines whether a thrown database error represents a transient failure
 * suitable for automatic retry.
 */
export function isRetryablePgError(error: unknown): boolean {
	if (!error) return false;
	const code = getPgErrorCode(error);
	if (typeof code === "string" && RETRYABLE_PG_CODES.has(code)) {
		return true;
	}

	const err = isPgErrorLike(error) ? error : null;
	const message = typeof err?.message === "string" ? err.message.toLowerCase() : "";
	const errCode = typeof err?.code === "string" ? err.code : undefined;

	if (
		message.includes("deadlock detected") ||
		message.includes("could not serialize access") ||
		message.includes("serialization failure") ||
		message.includes("lock timeout") ||
		message.includes("canceling statement due to lock timeout") ||
		message.includes("lock not available") ||
		message.includes("connection terminated") ||
		message.includes("admin shutdown") ||
		message.includes("terminating connection due to administrator command") ||
		message.includes("server closed the connection unexpectedly") ||
		errCode === "ECONNRESET" ||
		errCode === "ECONNREFUSED" ||
		errCode === "EPIPE" ||
		errCode === "ETIMEDOUT"
	) {
		return true;
	}

	return false;
}

function calculateDelay(
	attempt: number,
	initialBackoffMs: number,
	backoffFactor: number,
	jitterMs: number,
): number {
	const base = initialBackoffMs * Math.pow(backoffFactor, attempt);
	const jitter = jitterMs > 0 ? randomInt(0, jitterMs) : 0;
	return base + jitter;
}

const sleep = (ms: number): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Wraps a transaction callback with automatic retries on serialization failures,
 * deadlocks, and connection failures.
 *
 * Supports both signatures:
 *   withResilientTransaction(db, fn, options)
 *   withResilientTransaction(fn, options)
 */
export async function withResilientTransaction<T>(
	dbOrFn: TenantDb | ((tx: TenantDb) => Promise<T>),
	fnOrOptions?: ((tx: TenantDb) => Promise<T>) | ResilientTransactionOptions,
	maybeOptions?: ResilientTransactionOptions,
): Promise<T> {
	let targetDb: TenantDb;
	let fn: (tx: TenantDb) => Promise<T>;
	let options: ResilientTransactionOptions;

	const ambientTx = transactionStorage.getStore();

	if (typeof dbOrFn === "function") {
		targetDb = ambientTx ?? dbRaw;
		fn = dbOrFn;
		options = (fnOrOptions as ResilientTransactionOptions) ?? {};
	} else {
		targetDb =
			(dbOrFn === dbRaw || (dbOrFn as unknown) === db) && ambientTx
				? ambientTx
				: dbOrFn;
		fn = fnOrOptions as (tx: TenantDb) => Promise<T>;
		options = maybeOptions ?? {};
	}

	const maxRetries = options.maxRetries ?? 3;
	const initialBackoffMs = options.initialBackoffMs ?? 50;
	const backoffFactor = options.backoffFactor ?? 3;
	const jitterMs = options.jitterMs ?? 25;
	const effectiveTenantId =
		options.tenantId !== undefined
			? options.tenantId
			: (currentTenantStorage.getStore() ?? null);
	const effectiveClinicId =
		options.clinicId !== undefined
			? options.clinicId
			: (currentClinicStorage.getStore() ?? null);

	const isNestedTx = targetDb !== dbRaw && (targetDb as unknown) !== db;
	const effectiveMaxRetries = isNestedTx ? 0 : maxRetries;
	const txConfig =
		!isNestedTx && options.isolationLevel
			? { isolationLevel: options.isolationLevel }
			: undefined;

	let lastError: unknown;

	for (let attempt = 0; attempt <= effectiveMaxRetries; attempt++) {
		try {
			// Execute inside transaction (reusing connection via savepoint if nested)
			const txResult = await targetDb.transaction(
				async (tx) => {
					if (effectiveTenantId) {
						// Guaranteed tenant context: set_config with is_local=true cleanly
						// scopes the tenant to this transaction, preserving isolation.
						// Sets both app.current_tenant and app.current_organization_id for unified RLS policy compatibility.
						await tx.execute(
							sql`SELECT set_config('app.current_tenant', ${effectiveTenantId}, true), set_config('app.current_organization_id', ${effectiveTenantId}, true), set_config('app.superuser_bypass', 'off', true)`,
						);
					}
					if (effectiveClinicId) {
						// Guaranteed branch / clinic context: set_config with is_local=true cleanly
						// scopes the branch to this transaction, preserving branch-level isolation.
						await tx.execute(
							sql`SELECT set_config('app.current_clinic', ${effectiveClinicId}, true)`,
						);
					}

					// Bind transaction to transactionStorage for proxy queries
					return await transactionStorage.run(tx, () =>
						fn(tx),
					);
				},
				txConfig,
			);

			return txResult;
		} catch (error: unknown) {
			lastError = error;

			const isRetryable =
				options.isRetryable?.(error) ?? isRetryablePgError(error);

			if (!isRetryable || attempt >= effectiveMaxRetries) {
				throw error;
			}

			const delayMs = calculateDelay(
				attempt,
				initialBackoffMs,
				backoffFactor,
				jitterMs,
			);

			const code = getPgErrorCode(error) ?? "TRANSIENT_ERROR";
			options.logger?.warn?.(
				{
					attempt: attempt + 1,
					maxRetries,
					delayMs,
					pgErrorCode: code,
					tenantId: effectiveTenantId,
					clinicId: effectiveClinicId,
					error: error instanceof Error ? error.message : String(error),
				},
				`[ResilientTransaction] Transient PG error ${code}. Retrying in ${delayMs}ms (attempt ${attempt + 1}/${maxRetries})...`,
			);

			options.onRetry?.(error, attempt + 1, delayMs);

			await sleep(delayMs);
		}
	}

	throw lastError;
}

/**
 * Runs an asynchronous block with ambient tenant context populated in currentTenantStorage.
 */
export async function withResilientTenantContext<T>(
	tenantId: string | null,
	fn: () => Promise<T>,
): Promise<T> {
	return currentTenantStorage.run(tenantId, fn);
}

/**
 * Runs an asynchronous block with ambient clinic/branch context populated in currentClinicStorage.
 */
export async function withResilientClinicContext<T>(
	clinicId: string | null,
	fn: () => Promise<T>,
): Promise<T> {
	return currentClinicStorage.run(clinicId, fn);
}

export const resilientTransaction = withResilientTransaction;

