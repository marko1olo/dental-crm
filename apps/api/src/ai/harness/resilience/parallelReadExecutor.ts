/**
 * @file apps/api/src/ai/harness/resilience/parallelReadExecutor.ts
 * @description Bounded-concurrency executor that batches independent read-only tool calls
 * while strictly serializing mutations, `HARD_LOCK` actions, and conflicting `entityKey`s.
 *
 * Open-source reference:
 * - Bounded concurrency & wave barrier design inspired by `sindresorhus/p-limit` (MIT License)
 *   and `anomalyco/opencode` (MIT License) parallel read fan-out requirements (08S §11.1–11.2).
 *
 * MINE-3 invariants:
 * - Multiplexers (`crm_call`, `mcp_gateway`, `manage_*`) mix reads and writes inside `args.action`,
 *   so callers supply `classifyCall(call)` instead of trusting tool name alone. Without a classifier,
 *   multiplexers fail-safe to serialized execution.
 * - `maxConcurrency` is configurable (default 4, range 1..8) so `.low-spec-mode` / PG Pool `max: 5`
 *   callers can cap fan-out to `2`.
 * - Output array ALWAYS matches the exact input order and `tool_call_id`s (filling `ABORTED`/`SKIPPED`
 *   on cancel or circuit break) with zero unhandled rejections.
 */

import type { ToolErrorCode } from "./argumentRepairAndValidator.js";

export interface ExecutableToolCall {
	readonly id: string;
	readonly name: string;
	readonly args: Record<string, unknown>;
	readonly isReadOnly?: boolean | undefined;
	readonly isHardLocked?: boolean | undefined;
	readonly entityKey?: string | undefined;
	readonly timeoutMs?: number | undefined;
}

export interface ToolCallClassification {
	readonly readOnly: boolean;
	readonly hardLocked?: boolean | undefined;
	readonly entityKey?: string | undefined;
}

export interface ToolCallExecutionOutcome {
	readonly callId: string;
	readonly name: string;
	readonly status: "completed" | "failed" | "aborted" | "skipped" | "timeout";
	readonly ok: boolean;
	readonly result: unknown;
	readonly durationMs: number;
	readonly errorCode?: ToolErrorCode | undefined;
}

export interface ParallelExecutorOptions {
	/** Maximum simultaneous read-only executions (1..8, default: 4; pass 2 for LOW_SPEC PG pools). */
	readonly maxConcurrency?: number | undefined;
	/** Alias for `maxConcurrency` (kept for ergonomics; `maxConcurrency` takes precedence). */
	readonly concurrency?: number | undefined;
	/** Optional external abort signal to cancel pending/in-flight calls cleanly. */
	readonly signal?: AbortSignal | undefined;
	/** Per-call timeout in milliseconds (default: 15_000). */
	readonly defaultTimeoutMs?: number | undefined;
	/** Dynamic classifier inspecting tool name AND args (mandatory for multiplexers). */
	readonly classifyCall?: ((call: ExecutableToolCall) => ToolCallClassification) | undefined;
	/** When true (default), skip subsequent waves after a circuit-breaker outcome. */
	readonly stopOnCircuitBreak?: boolean | undefined;
	/** Hook to detect whether an outcome tripped the doom-loop breaker. */
	readonly isCircuitBroken?: ((outcome: ToolCallExecutionOutcome, call: ExecutableToolCall) => boolean) | undefined;
}

interface IndexedCall {
	readonly index: number;
	readonly call: ExecutableToolCall;
	readonly classification: ToolCallClassification;
}

interface ExecutionWave {
	readonly parallel: boolean;
	readonly items: IndexedCall[];
}

const DEFAULT_MAX_CONCURRENCY = 4;
const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY_CEIL = 8;
const DEFAULT_CALL_TIMEOUT_MS = 15_000;

function isMultiplexerToolName(name: string): boolean {
	const normalized = name.trim().toLowerCase();
	return (
		normalized === "crm_call" ||
		normalized === "mcp_gateway" ||
		normalized.startsWith("manage_")
	);
}

function resolveClassification(
	call: ExecutableToolCall,
	classifyCall?: (call: ExecutableToolCall) => ToolCallClassification,
): ToolCallClassification {
	if (classifyCall) {
		return classifyCall(call);
	}
	// MINE-3 fail-safe: without an action-level classifier, treat multiplexers as non-read-only
	if (isMultiplexerToolName(call.name)) {
		return {
			readOnly: false,
			hardLocked: call.isHardLocked,
			entityKey: call.entityKey,
		};
	}
	return {
		readOnly: call.isReadOnly === true,
		hardLocked: call.isHardLocked,
		entityKey: call.entityKey,
	};
}

function buildExecutionWaves(indexedCalls: readonly IndexedCall[]): ExecutionWave[] {
	const waves: ExecutionWave[] = [];
	let currentParallel: IndexedCall[] = [];
	let currentEntityKeys = new Set<string>();

	const flushParallel = (): void => {
		if (currentParallel.length > 0) {
			waves.push({ parallel: true, items: currentParallel });
			currentParallel = [];
			currentEntityKeys = new Set<string>();
		}
	};

	for (const item of indexedCalls) {
		const isSafeRead = item.classification.readOnly && item.classification.hardLocked !== true;
		const key = item.classification.entityKey?.trim();

		if (!isSafeRead) {
			flushParallel();
			waves.push({ parallel: false, items: [item] });
			continue;
		}

		// Conflicting entityKey inside the same parallel batch closes the previous wave
		if (key && currentEntityKeys.has(key)) {
			flushParallel();
		}

		currentParallel.push(item);
		if (key) {
			currentEntityKeys.add(key);
		}
	}

	flushParallel();
	return waves;
}

function buildSyntheticOutcome(
	call: ExecutableToolCall,
	status: "aborted" | "skipped",
): ToolCallExecutionOutcome {
	const code: ToolErrorCode = status === "aborted" ? "ABORTED" : "SKIPPED";
	const message =
		status === "aborted"
			? "Вызов инструмента прерван до завершения."
			: "Вызов инструмента пропущен после остановки предыдущего шага.";
	return {
		callId: call.id,
		name: call.name,
		status,
		ok: false,
		result: {
			ok: false,
			code,
			retryable: false,
			error: message,
		},
		durationMs: 0,
		errorCode: code,
	};
}

const KNOWN_TOOL_ERROR_CODES: ReadonlySet<string> = new Set<string>([
	"UNKNOWN_TOOL",
	"MALFORMED_TOOL_ARGUMENTS",
	"INVALID_TOOL_ARGS",
	"FORBIDDEN_ROLE",
	"DESKTOP_DENIED",
	"TAINT_LOCKED",
	"BUDGET_EXCEEDED",
	"DUPLICATE_MUTATION_BLOCKED",
	"DOOM_LOOP_BREAKER",
	"ABORTED",
	"SKIPPED",
	"HOOK_BLOCKED",
	"CONFLICT",
	"NOT_FOUND",
	"VALIDATION_FAILED",
	"TIMEOUT",
	"UPSTREAM_UNAVAILABLE",
	"MALFORMED_NATIVE_TOOL_CALL",
	"TOOL_EXECUTION_FAILED",
]);

function asKnownToolErrorCode(value: unknown): ToolErrorCode {
	if (typeof value === "string" && KNOWN_TOOL_ERROR_CODES.has(value)) {
		return value as ToolErrorCode;
	}
	return "TOOL_EXECUTION_FAILED";
}

function inferOutcomeError(result: unknown): { readonly ok: boolean; readonly errorCode?: ToolErrorCode | undefined } {
	if (result && typeof result === "object" && !Array.isArray(result)) {
		const okVal = Reflect.get(result, "ok");
		const successVal = Reflect.get(result, "success");
		const codeVal = Reflect.get(result, "code");
		const statusVal = Reflect.get(result, "status");
		const failed = okVal === false || successVal === false || statusVal === "failed";
		if (failed) {
			return { ok: false, errorCode: asKnownToolErrorCode(codeVal) };
		}
	}
	return { ok: true };
}

async function runSingleWithTimeoutAndAbort(
	call: ExecutableToolCall,
	executor: (call: ExecutableToolCall, signal: AbortSignal) => Promise<unknown>,
	externalSignal: AbortSignal | undefined,
	defaultTimeoutMs: number,
): Promise<ToolCallExecutionOutcome> {
	if (externalSignal?.aborted) {
		return buildSyntheticOutcome(call, "aborted");
	}

	const timeoutMs = Math.max(10, call.timeoutMs ?? defaultTimeoutMs);
	const localController = new AbortController();
	let timedOut = false;
	const startedAt = Date.now();

	const onExternalAbort = (): void => {
		localController.abort(externalSignal?.reason);
	};

	if (externalSignal) {
		externalSignal.addEventListener("abort", onExternalAbort, { once: true });
	}

	const timer = setTimeout(() => {
		timedOut = true;
		localController.abort(new Error(`Tool '${call.name}' timed out after ${timeoutMs}ms`));
	}, timeoutMs);
	if (typeof timer.unref === "function") {
		timer.unref();
	}

	try {
		const result = await new Promise<unknown>((resolve, reject) => {
			const onLocalAbort = (): void => {
				reject(localController.signal.reason ?? new Error("Aborted"));
			};
			if (localController.signal.aborted) {
				onLocalAbort();
				return;
			}
			localController.signal.addEventListener("abort", onLocalAbort, { once: true });
			Promise.resolve()
				.then(() => executor(call, localController.signal))
				.then(
					(val) => {
						localController.signal.removeEventListener("abort", onLocalAbort);
						resolve(val);
					},
					(err: unknown) => {
						localController.signal.removeEventListener("abort", onLocalAbort);
						reject(err);
					},
				);
		});

		const durationMs = Math.max(0, Date.now() - startedAt);
		const inferred = inferOutcomeError(result);
		return {
			callId: call.id,
			name: call.name,
			status: inferred.ok ? "completed" : "failed",
			ok: inferred.ok,
			result,
			durationMs,
			...(inferred.errorCode !== undefined ? { errorCode: inferred.errorCode } : {}),
		};
	} catch (err: unknown) {
		const durationMs = Math.max(0, Date.now() - startedAt);
		if (timedOut) {
			return {
				callId: call.id,
				name: call.name,
				status: "timeout",
				ok: false,
				result: {
					ok: false,
					code: "TIMEOUT",
					retryable: true,
					error: `Инструмент «${call.name}» не успел ответить за ${timeoutMs} мс.`,
				},
				durationMs,
				errorCode: "TIMEOUT",
			};
		}
		if (externalSignal?.aborted || localController.signal.aborted) {
			return {
				...buildSyntheticOutcome(call, "aborted"),
				durationMs,
			};
		}
		const message = err instanceof Error ? err.message : String(err);
		return {
			callId: call.id,
			name: call.name,
			status: "failed",
			ok: false,
			result: {
				ok: false,
				code: "TOOL_EXECUTION_FAILED",
				retryable: true,
				error: message,
			},
			durationMs,
			errorCode: "TOOL_EXECUTION_FAILED",
		};
	} finally {
		clearTimeout(timer);
		if (externalSignal) {
			externalSignal.removeEventListener("abort", onExternalAbort);
		}
	}
}

/**
 * Executes a batch of tool calls with bounded read-only parallelism and strict mutation serialization.
 * Guarantees 1-to-1 ordered `tool_call_id` responses even under timeouts, failures, aborts, or circuit breaks.
 */
export async function executeToolCallsWithConcurrency(
	calls: readonly ExecutableToolCall[],
	executor: (call: ExecutableToolCall, signal: AbortSignal) => Promise<unknown>,
	options: ParallelExecutorOptions = {},
): Promise<ToolCallExecutionOutcome[]> {
	if (calls.length === 0) {
		return [];
	}

	const rawLimit = options.maxConcurrency ?? options.concurrency ?? DEFAULT_MAX_CONCURRENCY;
	const maxConcurrency = Math.min(MAX_CONCURRENCY_CEIL, Math.max(MIN_CONCURRENCY, Math.floor(rawLimit)));
	const defaultTimeoutMs = Math.max(10, options.defaultTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS);
	const stopOnCircuitBreak = options.stopOnCircuitBreak ?? true;

	const indexedCalls: IndexedCall[] = calls.map((call, index) => ({
		index,
		call,
		classification: resolveClassification(call, options.classifyCall),
	}));

	const waves = buildExecutionWaves(indexedCalls);
	const outcomes: Array<ToolCallExecutionOutcome | undefined> = Array.from(
		{ length: calls.length },
		() => undefined,
	);
	let circuitBroken = false;

	const checkBreak = (outcome: ToolCallExecutionOutcome, call: ExecutableToolCall): boolean => {
		if (options.isCircuitBroken) {
			return options.isCircuitBroken(outcome, call);
		}
		return outcome.errorCode === "DOOM_LOOP_BREAKER";
	};

	for (const wave of waves) {
		if (options.signal?.aborted) {
			for (const item of wave.items) {
				outcomes[item.index] = buildSyntheticOutcome(item.call, "aborted");
			}
			continue;
		}
		if (circuitBroken && stopOnCircuitBreak) {
			for (const item of wave.items) {
				outcomes[item.index] = buildSyntheticOutcome(item.call, "skipped");
			}
			continue;
		}

		if (!wave.parallel || wave.items.length === 1 || maxConcurrency === 1) {
			for (const item of wave.items) {
				if (options.signal?.aborted) {
					outcomes[item.index] = buildSyntheticOutcome(item.call, "aborted");
					continue;
				}
				if (circuitBroken && stopOnCircuitBreak) {
					outcomes[item.index] = buildSyntheticOutcome(item.call, "skipped");
					continue;
				}
				const outcome = await runSingleWithTimeoutAndAbort(
					item.call,
					executor,
					options.signal,
					defaultTimeoutMs,
				);
				outcomes[item.index] = outcome;
				if (checkBreak(outcome, item.call)) {
					circuitBroken = true;
				}
			}
			continue;
		}

		// Bounded concurrency worker pool for independent read-only wave
		let nextCursor = 0;
		const workerCount = Math.min(maxConcurrency, wave.items.length);

		const runWorker = async (): Promise<void> => {
			while (true) {
				const cursor = nextCursor;
				if (cursor >= wave.items.length) break;
				nextCursor++;

				const item = wave.items[cursor];
				if (!item) continue;

				if (options.signal?.aborted) {
					outcomes[item.index] = buildSyntheticOutcome(item.call, "aborted");
					continue;
				}
				if (circuitBroken && stopOnCircuitBreak) {
					outcomes[item.index] = buildSyntheticOutcome(item.call, "skipped");
					continue;
				}

				const outcome = await runSingleWithTimeoutAndAbort(
					item.call,
					executor,
					options.signal,
					defaultTimeoutMs,
				);
				outcomes[item.index] = outcome;
				if (checkBreak(outcome, item.call)) {
					circuitBroken = true;
				}
			}
		};

		await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
	}

	// Final invariant guarantee: every input call has an outcome strictly in original order
	return calls.map((call, idx) => outcomes[idx] ?? buildSyntheticOutcome(call, "skipped"));
}
