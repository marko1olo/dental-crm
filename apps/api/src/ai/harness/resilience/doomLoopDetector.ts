/**
 * @file apps/api/src/ai/harness/resilience/doomLoopDetector.ts
 * @description Sliding-window Doom-Loop Detector v2, cycle/BigInt-safe canonical serializer,
 * duplicate mutation guard, and deterministic RFC 9562 UUIDv7-shaped tool idempotency key generator.
 *
 * Open-source & SSOT references:
 * - Loop & oscillation (`A->A->A`, `A->B->A->B`) detection inspired by `anomalyco/opencode`
 *   (MIT License, `doom_loop` issues #59339/#47759), `cline/cline` (Apache-2.0, repeated tool-call
 *   circuit breaker), and `aaif-goose/goose` (Apache-2.0).
 * - Reuses `sha256Hex` from `@dental/shared` (`packages/shared/src/sync/hashing.ts`).
 * - Note on `canonicalizeArgs` vs `canonicalJsonStringify` (`packages/shared/src/sync/hashing.ts`):
 *   the shared helper lacks cycle detection (`WeakSet`) and tags `BigInt` via `String(value)` which
 *   collides with strings; `canonicalizeArgs` handles both safely without modifying `packages/shared/**`.
 */

import { parseStrictInteger, sha256Hex } from "@dental/shared";
import { BoundedTtlMap } from "../../../lib/boundedTtlMap.js";
import type { ToolErrorCode } from "./argumentRepairAndValidator.js";

export interface DoomLoopDetectorOptions {
	readonly windowSize?: number | undefined;
	readonly warnAfterFailures?: number | undefined;
	readonly breakAfterRepeats?: number | undefined;
	readonly maxMalformedRetriesPerRun?: number | undefined;
	readonly maxMutationKeys?: number | undefined;
}

export type DoomLoopPattern =
	| "none"
	| "duplicate_mutation"
	| "repeated_failure"
	| "repeated_readonly"
	| "oscillation_abab"
	| "malformed_budget";

export interface DoomLoopDecision {
	readonly allowed: boolean;
	readonly circuitBreak: boolean;
	readonly code?: ToolErrorCode | undefined;
	readonly pattern: DoomLoopPattern;
	readonly loopKey: string;
	readonly argsDigest: string;
	readonly repeatsInWindow: number;
	readonly retryable: boolean;
	readonly stuckWarning?: string | undefined;
	readonly reason?: string | undefined;
}

export interface DoomLoopOutcomeStatus {
	readonly loopKey: string;
	readonly circuitBreak: boolean;
	readonly pattern: DoomLoopPattern;
	readonly repeatsInWindow: number;
	readonly stuckWarning?: string | undefined;
	readonly malformedRetries: number;
	readonly malformedBudgetExhausted: boolean;
	readonly mutationEpoch: number;
}

export interface DoomLoopStats {
	readonly windowEntries: number;
	readonly mutationEpoch: number;
	readonly succeededMutationsCount: number;
	readonly malformedRetries: number;
	readonly breaksTriggered: number;
}

interface LoopWindowEntry {
	readonly loopKey: string;
	readonly toolName: string;
	readonly ok: boolean;
	readonly isReadOnly: boolean;
	readonly isMutation: boolean;
	readonly resultDigest: string;
	readonly epoch: number;
}

const DEFAULT_WINDOW_SIZE = 8;
const DEFAULT_WARN_AFTER_FAILURES = 2;
const DEFAULT_BREAK_AFTER_REPEATS = 3;
const DEFAULT_MAX_MALFORMED_RETRIES = 2;
const DEFAULT_MAX_MUTATION_KEYS = 128;
const MAX_CANONICAL_DEPTH = 32;

function canonicalizeInternal(
	value: unknown,
	ancestors: WeakSet<object>,
	depth: number,
): string {
	if (value === null || value === undefined) {
		return "null";
	}
	if (depth > MAX_CANONICAL_DEPTH) {
		return JSON.stringify("[MaxDepth]");
	}

	const kind = typeof value;
	if (kind === "boolean") {
		return value ? "true" : "false";
	}
	if (kind === "number") {
		if (Number.isNaN(value)) return '{"$number":"NaN"}';
		if (!Number.isFinite(value)) {
			return value === Infinity
				? '{"$number":"Infinity"}'
				: '{"$number":"-Infinity"}';
		}
		return Object.is(value, -0) ? "0" : JSON.stringify(value);
	}
	if (kind === "bigint") {
		return `{"$bigint":${JSON.stringify(String(value))}}`;
	}
	if (kind === "string") {
		return JSON.stringify(value);
	}
	if (kind === "symbol") {
		return `{"$symbol":${JSON.stringify(String(value))}}`;
	}
	if (kind === "function") {
		return '"[Function]"';
	}

	// Non-null object (typeof === "object" && value !== null already guaranteed above)
	if (typeof value !== "object") {
		return JSON.stringify(String(value));
	}
	const obj = value;
	if (ancestors.has(obj)) {
		return '"[Circular]"';
	}

	if (obj instanceof Date) {
		const iso = Number.isNaN(obj.getTime()) ? "InvalidDate" : obj.toISOString();
		return `{"$date":${JSON.stringify(iso)}}`;
	}
	if (obj instanceof RegExp) {
		return `{"$regexp":${JSON.stringify(obj.toString())}}`;
	}
	if (obj instanceof Error) {
		return `{"$error":${JSON.stringify(obj.name)},"message":${JSON.stringify(obj.message)}}`;
	}

	ancestors.add(obj);
	try {
		if (Array.isArray(obj)) {
			const items = obj.map((item) => canonicalizeInternal(item, ancestors, depth + 1));
			return `[${items.join(",")}]`;
		}
		if (obj instanceof Set) {
			const items = Array.from(obj)
				.map((item) => canonicalizeInternal(item, ancestors, depth + 1))
				.sort();
			return `{"$set":[${items.join(",")}]}`;
		}
		if (obj instanceof Map) {
			const entries = Array.from(obj.entries())
				.map(
					([k, v]) =>
						`[${canonicalizeInternal(k, ancestors, depth + 1)},${canonicalizeInternal(v, ancestors, depth + 1)}]`,
				)
				.sort();
			return `{"$map":[${entries.join(",")}]}`;
		}

		const keys = Object.keys(obj).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
		const parts: string[] = [];
		for (const key of keys) {
			const propVal: unknown = Reflect.get(obj, key);
			if (propVal === undefined) continue;
			parts.push(
				`${JSON.stringify(key)}:${canonicalizeInternal(propVal, ancestors, depth + 1)}`,
			);
		}
		return `{${parts.join(",")}}`;
	} finally {
		ancestors.delete(obj);
	}
}

/**
 * Produces a deterministic canonical JSON representation with sorted object keys,
 * circular-reference protection (supporting shared DAG nodes), and tagged `BigInt`/special numbers.
 */
export function canonicalizeArgs(value: unknown): string {
	return canonicalizeInternal(value, new WeakSet<object>(), 0);
}

/**
 * Computes a compact 16-hex-character SHA-256 digest of any tool argument or result payload.
 */
export function computeArgsDigest(value: unknown): string {
	return sha256Hex(canonicalizeArgs(value)).slice(0, 16);
}

/**
 * Derives a deterministic RFC 9562 UUIDv7-shaped idempotency key from `(runId, toolCallId)`.
 * Uses SHA-256 over a namespaced input, sets version nibble `7` and variant bits `10xx`,
 * so the output passes both `isValidUuid` and `isValidUuidV7` from `@dental/shared`.
 */
export function deriveToolIdempotencyKey(runId: string, toolCallId: string): string {
	const digestHex = sha256Hex(`dente-tool-idem-v1:${runId.trim()}:${toolCallId.trim()}`);
	const part1 = digestHex.slice(0, 8);
	const part2 = digestHex.slice(8, 12);
	const part3 = `7${digestHex.slice(13, 16)}`;
	const variantNibbleRaw = parseStrictInteger(digestHex.slice(16, 17), 16);
	if (variantNibbleRaw === null) {
		throw new Error(`Unexpected non-hex SHA-256 variant nibble: ${digestHex.slice(16, 17)}`);
	}
	const variantNibble = (variantNibbleRaw & 0x3) | 0x8;
	const part4 = `${variantNibble.toString(16)}${digestHex.slice(17, 20)}`;
	const part5 = digestHex.slice(20, 32);
	return `${part1}-${part2}-${part3}-${part4}-${part5}`;
}

/**
 * Tracks tool invocations in a sliding window to detect repeated failures, redundant read loops,
 * alternating `A->B->A->B` oscillations, and duplicate successful mutations within one run.
 *
 * MINE-5 invariant — each successful mutation advances `mutationEpoch`, so a legitimate
 * read-after-write verification (e.g. `get_schedule -> create_appointment -> get_schedule`)
 * is never misclassified as a doom loop.
 */
export class DoomLoopDetector {
	private readonly windowSize: number;
	private readonly warnAfterFailures: number;
	private readonly breakAfterRepeats: number;
	private readonly maxMalformedRetriesPerRun: number;
	private readonly window: LoopWindowEntry[] = [];
	private readonly succeededMutationKeys: BoundedTtlMap<string, true>;
	private mutationEpoch = 0;
	private malformedRetries = 0;
	private breaksTriggered = 0;

	constructor(options: DoomLoopDetectorOptions = {}) {
		this.windowSize = Math.max(4, options.windowSize ?? DEFAULT_WINDOW_SIZE);
		this.warnAfterFailures = Math.max(1, options.warnAfterFailures ?? DEFAULT_WARN_AFTER_FAILURES);
		this.breakAfterRepeats = Math.max(2, options.breakAfterRepeats ?? DEFAULT_BREAK_AFTER_REPEATS);
		this.maxMalformedRetriesPerRun = Math.max(
			1,
			options.maxMalformedRetriesPerRun ?? DEFAULT_MAX_MALFORMED_RETRIES,
		);
		this.succeededMutationKeys = new BoundedTtlMap<string, true>({
			maxEntries: Math.max(8, options.maxMutationKeys ?? DEFAULT_MAX_MUTATION_KEYS),
		});
	}

	public buildLoopKey(toolName: string, args: unknown): {
		readonly loopKey: string;
		readonly argsDigest: string;
	} {
		const normalizedName = toolName.trim().toLowerCase();
		const argsDigest = computeArgsDigest(args);
		return {
			loopKey: `${normalizedName}::${argsDigest}`,
			argsDigest,
		};
	}

	private detectOscillation(nextLoopKey: string, isReadOnly: boolean): boolean {
		const len = this.window.length;
		if (len < 3) return false;
		const e1 = this.window[len - 3];
		const e2 = this.window[len - 2];
		const e3 = this.window[len - 1];
		if (!e1 || !e2 || !e3) return false;
		if (e1.loopKey !== e3.loopKey) return false;
		if (e2.loopKey !== nextLoopKey) return false;
		if (e1.loopKey === e2.loopKey) return false;

		// Only break if the cycle belongs to the current mutation epoch OR involves failures
		const hasFailureInCycle = !e1.ok || !e2.ok || !e3.ok;
		if (hasFailureInCycle) return true;

		if (
			isReadOnly &&
			e1.isReadOnly &&
			e2.isReadOnly &&
			e3.isReadOnly &&
			e1.epoch === this.mutationEpoch &&
			e2.epoch === this.mutationEpoch &&
			e3.epoch === this.mutationEpoch &&
			e1.resultDigest === e3.resultDigest
		) {
			return true;
		}
		return false;
	}

	/**
	 * Checks whether a planned tool call may execute or must warn / circuit-break.
	 */
	public checkBeforeExecution(params: {
		readonly toolName: string;
		readonly args: unknown;
		readonly isMutation?: boolean | undefined;
		readonly isReadOnly?: boolean | undefined;
	}): DoomLoopDecision {
		const isMutation = params.isMutation === true;
		const isReadOnly = params.isReadOnly === true && !isMutation;
		const { loopKey, argsDigest } = this.buildLoopKey(params.toolName, params.args);

		if (isMutation && this.succeededMutationKeys.has(loopKey)) {
			return {
				allowed: false,
				circuitBreak: false,
				code: "DUPLICATE_MUTATION_BLOCKED",
				pattern: "duplicate_mutation",
				loopKey,
				argsDigest,
				repeatsInWindow: 1,
				retryable: false,
				reason: `Изменение «${params.toolName}» с этими параметрами уже прошло успешно в текущем ходе.`,
			};
		}

		// Count identical failed attempts in the rolling window
		const failedCount = this.window.filter(
			(entry) => entry.loopKey === loopKey && !entry.ok,
		).length;

		if (failedCount + 1 >= this.breakAfterRepeats && failedCount >= this.breakAfterRepeats - 1) {
			this.breaksTriggered++;
			return {
				allowed: false,
				circuitBreak: true,
				code: "DOOM_LOOP_BREAKER",
				pattern: "repeated_failure",
				loopKey,
				argsDigest,
				repeatsInWindow: failedCount + 1,
				retryable: false,
				reason: `Остановили повторные попытки «${params.toolName}»: сбой повторился ${failedCount + 1} раза подряд. Измени подход или уточни данные у врача.`,
			};
		}

		// Check alternating A -> B -> A -> B oscillation
		if (this.detectOscillation(loopKey, isReadOnly)) {
			this.breaksTriggered++;
			return {
				allowed: false,
				circuitBreak: true,
				code: "DOOM_LOOP_BREAKER",
				pattern: "oscillation_abab",
				loopKey,
				argsDigest,
				repeatsInWindow: 4,
				retryable: false,
				reason: `Обнаружен замкнутый цикл чередующихся вызовов с «${params.toolName}». Выбери другую стратегию или объясни врачу причину остановки.`,
			};
		}

		// Count identical read-only results strictly inside the current mutationEpoch (MINE-5)
		if (isReadOnly) {
			const sameEpochReads = this.window.filter(
				(entry) =>
					entry.loopKey === loopKey &&
					entry.isReadOnly &&
					entry.ok &&
					entry.epoch === this.mutationEpoch,
			);
			const resultDigestCounts = new Map<string, number>();
			let maxSameResult = 0;
			for (const entry of sameEpochReads) {
				const nextCount = (resultDigestCounts.get(entry.resultDigest) ?? 0) + 1;
				resultDigestCounts.set(entry.resultDigest, nextCount);
				if (nextCount > maxSameResult) {
					maxSameResult = nextCount;
				}
			}
			if (maxSameResult + 1 >= this.breakAfterRepeats) {
				this.breaksTriggered++;
				return {
					allowed: false,
					circuitBreak: true,
					code: "DOOM_LOOP_BREAKER",
					pattern: "repeated_readonly",
					loopKey,
					argsDigest,
					repeatsInWindow: maxSameResult + 1,
					retryable: false,
					reason: `Чтение «${params.toolName}» с теми же параметрами уже вернуло одинаковый ответ ${maxSameResult} раза без изменений между вызовами. Используй полученные данные.`,
				};
			}
		}

		const stuckWarning =
			failedCount >= this.warnAfterFailures - 1 && failedCount > 0
				? `Повторный вызов «${params.toolName}» уже падал (${failedCount} раз). Если ошибка повторится, цепочка остановится.`
				: undefined;

		return {
			allowed: true,
			circuitBreak: false,
			pattern: "none",
			loopKey,
			argsDigest,
			repeatsInWindow: failedCount,
			retryable: true,
			...(stuckWarning !== undefined ? { stuckWarning } : {}),
		};
	}

	/**
	 * Records the outcome of a tool call into the sliding window and updates mutation epoch / retry counters.
	 */
	public recordOutcome(params: {
		readonly toolName: string;
		readonly args: unknown;
		readonly ok: boolean;
		readonly result?: unknown;
		readonly isMutation?: boolean | undefined;
		readonly isReadOnly?: boolean | undefined;
		readonly errorCode?: string | undefined;
	}): DoomLoopOutcomeStatus {
		const isMutation = params.isMutation === true;
		const isReadOnly = params.isReadOnly === true && !isMutation;
		const { loopKey } = this.buildLoopKey(params.toolName, params.args);
		const resultDigest = computeArgsDigest(params.result ?? null);

		this.window.push({
			loopKey,
			toolName: params.toolName.trim().toLowerCase(),
			ok: params.ok,
			isReadOnly,
			isMutation,
			resultDigest,
			epoch: this.mutationEpoch,
		});
		if (this.window.length > this.windowSize) {
			this.window.splice(0, this.window.length - this.windowSize);
		}

		if (params.ok && isMutation) {
			this.succeededMutationKeys.set(loopKey, true);
			// MINE-5: advance epoch so subsequent read-after-write checks are not blocked
			this.mutationEpoch++;
		}

		if (!params.ok && params.errorCode === "MALFORMED_TOOL_ARGUMENTS") {
			this.malformedRetries++;
		}

		const failedCount = this.window.filter(
			(entry) => entry.loopKey === loopKey && !entry.ok,
		).length;

		let pattern: DoomLoopPattern = "none";
		let circuitBreak = false;
		let stuckWarning: string | undefined = undefined;

		if (this.malformedRetries >= this.maxMalformedRetriesPerRun && !params.ok && params.errorCode === "MALFORMED_TOOL_ARGUMENTS") {
			pattern = "malformed_budget";
			circuitBreak = true;
			this.breaksTriggered++;
			stuckWarning = `Превышен лимит исправлений некорректных аргументов (${this.malformedRetries}). Останови повторы и попроси уточнить запрос.`;
		} else if (!params.ok && failedCount >= this.breakAfterRepeats) {
			pattern = "repeated_failure";
			circuitBreak = true;
			this.breaksTriggered++;
			stuckWarning = `Повторный сбой «${params.toolName}» (${failedCount} раза). Схема заблокирована — выбери другой способ.`;
		} else if (!params.ok && failedCount >= this.warnAfterFailures) {
			stuckWarning = `Инструмент «${params.toolName}» завершился сбоем ${failedCount} раза с этими же параметрами. Смени стратегию, не повторяй идентичный вызов.`;
		} else if (params.ok && isReadOnly) {
			const sameReads = this.window.filter(
				(entry) =>
					entry.loopKey === loopKey &&
					entry.isReadOnly &&
					entry.ok &&
					entry.epoch === this.mutationEpoch &&
					entry.resultDigest === resultDigest,
			).length;
			if (sameReads >= this.breakAfterRepeats) {
				pattern = "repeated_readonly";
				circuitBreak = true;
				this.breaksTriggered++;
				stuckWarning = `Повторное чтение «${params.toolName}» даёт тот же результат (${sameReads} раза). Переходи к ответу врачу.`;
			}
		}

		return {
			loopKey,
			circuitBreak,
			pattern,
			repeatsInWindow: params.ok ? 0 : failedCount,
			...(stuckWarning !== undefined ? { stuckWarning } : {}),
			malformedRetries: this.malformedRetries,
			malformedBudgetExhausted: this.malformedRetries >= this.maxMalformedRetriesPerRun,
			mutationEpoch: this.mutationEpoch,
		};
	}

	public getStats(): DoomLoopStats {
		return {
			windowEntries: this.window.length,
			mutationEpoch: this.mutationEpoch,
			succeededMutationsCount: this.succeededMutationKeys.size,
			malformedRetries: this.malformedRetries,
			breaksTriggered: this.breaksTriggered,
		};
	}

	public reset(): void {
		this.window.length = 0;
		this.succeededMutationKeys.clear();
		this.mutationEpoch = 0;
		this.malformedRetries = 0;
		this.breaksTriggered = 0;
	}
}
