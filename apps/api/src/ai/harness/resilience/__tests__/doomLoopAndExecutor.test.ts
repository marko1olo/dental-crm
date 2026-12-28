import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isValidUuidV7 } from "@dental/shared";
import type { AgentRouterChatMessage } from "../../../router/routerTypes.js";
import { ensureToolCallPairing } from "../deepSeekMessageSanitizer.js";
import {
	DoomLoopDetector,
	canonicalizeArgs,
	deriveToolIdempotencyKey,
} from "../doomLoopDetector.js";
import { maskOldToolObservations } from "../observationMaskingAndCompactor.js";
import {
	type ExecutableToolCall,
	executeToolCallsWithConcurrency,
} from "../parallelReadExecutor.js";

describe("canonicalizeArgs & deriveToolIdempotencyKey", () => {
	it("sorts keys deeply, distinguishes BigInt from string, and handles cycles vs shared DAG nodes", () => {
		const a = canonicalizeArgs({ z: 1, a: { c: 2, b: BigInt(123) } });
		const b = canonicalizeArgs({ a: { b: BigInt(123), c: 2 }, z: 1 });
		const c = canonicalizeArgs({ a: { b: "123", c: 2 }, z: 1 });
		assert.equal(a, b);
		assert.notEqual(a, c);

		const cyclic: Record<string, unknown> = { name: "root" };
		cyclic.self = cyclic;
		const cycOut = canonicalizeArgs(cyclic);
		assert.ok(cycOut.includes("[Circular]"));

		const shared = { code: "K02.1" };
		const dagOut = canonicalizeArgs({ first: shared, second: shared });
		assert.equal(dagOut.includes("[Circular]"), false);

		const specials = canonicalizeArgs({
			d: new Date("2026-12-22T10:00:00.000Z"),
			n: Number.NaN,
			inf: Number.POSITIVE_INFINITY,
			s: new Set([2, 1]),
			m: new Map([["k", "v"]]),
		});
		assert.ok(specials.includes("2026-12-22T10:00:00.000Z"));
		assert.ok(specials.includes("NaN"));
		assert.ok(specials.includes("Infinity"));
	});

	it("derives deterministic UUIDv7-shaped idempotency keys validated by @dental/shared", () => {
		const k1 = deriveToolIdempotencyKey("run-1", "call-1");
		const k2 = deriveToolIdempotencyKey("run-1", "call-1");
		const k3 = deriveToolIdempotencyKey("run-1", "call-2");
		assert.equal(k1, k2);
		assert.notEqual(k1, k3);
		assert.equal(isValidUuidV7(k1), true);
		assert.equal(isValidUuidV7(k3), true);
	});
});

describe("DoomLoopDetector (incl. MINE-5)", () => {
	it("warns on 2nd identical failure and breaks on 3rd (A->A->A)", () => {
		const detector = new DoomLoopDetector();
		assert.equal(detector.checkBeforeExecution({ toolName: "patient_search", args: { q: "x" } }).allowed, true);
		const o1 = detector.recordOutcome({ toolName: "patient_search", args: { q: "x" }, ok: false });
		assert.equal(o1.circuitBreak, false);
		assert.equal(o1.stuckWarning, undefined);

		const pre2 = detector.checkBeforeExecution({ toolName: "patient_search", args: { q: "x" } });
		assert.equal(pre2.allowed, true);
		assert.ok(pre2.stuckWarning);
		const o2 = detector.recordOutcome({ toolName: "patient_search", args: { q: "x" }, ok: false });
		assert.ok(o2.stuckWarning);

		const pre3 = detector.checkBeforeExecution({ toolName: "patient_search", args: { q: "x" } });
		assert.equal(pre3.allowed, false);
		assert.equal(pre3.circuitBreak, true);
		assert.equal(pre3.code, "DOOM_LOOP_BREAKER");
		assert.equal(pre3.pattern, "repeated_failure");
	});

	it("detects alternating A->B->A->B oscillation", () => {
		const detector = new DoomLoopDetector();
		detector.recordOutcome({ toolName: "tool_a", args: { id: 1 }, ok: false });
		detector.recordOutcome({ toolName: "tool_b", args: { id: 2 }, ok: false });
		detector.recordOutcome({ toolName: "tool_a", args: { id: 1 }, ok: false });

		const pre4 = detector.checkBeforeExecution({ toolName: "tool_b", args: { id: 2 } });
		assert.equal(pre4.allowed, false);
		assert.equal(pre4.circuitBreak, true);
		assert.equal(pre4.pattern, "oscillation_abab");
	});

	it("blocks duplicate mutation after ok=true in same run", () => {
		const detector = new DoomLoopDetector();
		detector.recordOutcome({
			toolName: "create_appointment",
			args: { patientId: "p-1", slot: "10:00" },
			ok: true,
			isMutation: true,
		});
		const dup = detector.checkBeforeExecution({
			toolName: "create_appointment",
			args: { slot: "10:00", patientId: "p-1" },
			isMutation: true,
		});
		assert.equal(dup.allowed, false);
		assert.equal(dup.code, "DUPLICATE_MUTATION_BLOCKED");
		assert.equal(dup.retryable, false);
	});

	it("MINE-5: does NOT trigger false doom-loop on read-after-write verification", () => {
		const detector = new DoomLoopDetector({ breakAfterRepeats: 3 });
		const sameResult = { slots: ["10:00", "11:00"] };
		detector.recordOutcome({
			toolName: "get_schedule_overview",
			args: { date: "2026-12-22" },
			ok: true,
			isReadOnly: true,
			result: sameResult,
		});
		detector.recordOutcome({
			toolName: "get_schedule_overview",
			args: { date: "2026-12-22" },
			ok: true,
			isReadOnly: true,
			result: sameResult,
		});
		// Legitimate mutation advances epoch!
		const mut = detector.recordOutcome({
			toolName: "create_appointment",
			args: { date: "2026-12-22", time: "10:00" },
			ok: true,
			isMutation: true,
		});
		assert.equal(mut.mutationEpoch, 1);

		const readAfterWrite = detector.checkBeforeExecution({
			toolName: "get_schedule_overview",
			args: { date: "2026-12-22" },
			isReadOnly: true,
		});
		assert.equal(readAfterWrite.allowed, true);
		assert.equal(readAfterWrite.circuitBreak, false);
	});

	it("trips malformed_budget after maxMalformedRetriesPerRun", () => {
		const detector = new DoomLoopDetector({ maxMalformedRetriesPerRun: 2 });
		const r1 = detector.recordOutcome({
			toolName: "crm_call",
			args: { bad: 1 },
			ok: false,
			errorCode: "MALFORMED_TOOL_ARGUMENTS",
		});
		assert.equal(r1.malformedBudgetExhausted, false);
		const r2 = detector.recordOutcome({
			toolName: "crm_call",
			args: { bad: 2 },
			ok: false,
			errorCode: "MALFORMED_TOOL_ARGUMENTS",
		});
		assert.equal(r2.malformedBudgetExhausted, true);
		assert.equal(r2.circuitBreak, true);
		assert.equal(r2.pattern, "malformed_budget");
	});
});

describe("executeToolCallsWithConcurrency (incl. MINE-3)", () => {
	it("fans out independent reads with maxConcurrency cap and preserves tool_call_id order", async () => {
		const calls: ExecutableToolCall[] = [
			{ id: "r0", name: "patient_search", args: { q: "A" }, isReadOnly: true },
			{ id: "r1", name: "get_schedule_overview", args: { d: "1" }, isReadOnly: true },
			{ id: "r2", name: "search_clinic_services_and_prices", args: { q: "B" }, isReadOnly: true },
			{ id: "r3", name: "get_patient_emr_and_odontogram", args: { p: "1" }, isReadOnly: true },
			{ id: "r4", name: "patient_search", args: { q: "C" }, isReadOnly: true },
			{ id: "r5", name: "patient_search", args: { q: "D" }, isReadOnly: true },
		];
		const delays: Record<string, number> = { r0: 60, r1: 10, r2: 20, r3: 15, r4: 10, r5: 10 };

		let active = 0;
		let peak = 0;
		const outcomes = await executeToolCallsWithConcurrency(
			calls,
			async (call) => {
				active++;
				if (active > peak) peak = active;
				await new Promise((r) => setTimeout(r, delays[call.id] ?? 10));
				active--;
				return { ok: true, id: call.id };
			},
			{ maxConcurrency: 4 },
		);

		assert.ok(peak >= 2, `expected real parallelism, got peak=${peak}`);
		assert.ok(peak <= 4, `expected peak<=4, got peak=${peak}`);
		assert.deepEqual(
			outcomes.map((o) => o.callId),
			["r0", "r1", "r2", "r3", "r4", "r5"],
		);

		// LOW_SPEC pool cap (maxConcurrency: 2)
		let lowPeak = 0;
		active = 0;
		await executeToolCallsWithConcurrency(
			calls,
			async () => {
				active++;
				if (active > lowPeak) lowPeak = active;
				await new Promise((r) => setTimeout(r, 20));
				active--;
				return { ok: true };
			},
			{ maxConcurrency: 2 },
		);
		assert.ok(lowPeak <= 2, `expected LOW_SPEC peak<=2, got ${lowPeak}`);
	});

	it("MINE-3: uses classifyCall for multiplexers and fail-safes manage_* when classifier omitted", async () => {
		const events: string[] = [];
		const muxCalls: ExecutableToolCall[] = [
			{ id: "m1", name: "crm_call", args: { domain: "patients", action: "get" }, isReadOnly: true },
			{ id: "m2", name: "crm_call", args: { domain: "billing", action: "create_invoice" }, isReadOnly: true },
			{ id: "m3", name: "crm_call", args: { domain: "schedule", action: "list" }, isReadOnly: true },
		];

		await executeToolCallsWithConcurrency(
			muxCalls,
			async (call) => {
				events.push(`start:${call.id}`);
				await new Promise((r) => setTimeout(r, 15));
				events.push(`end:${call.id}`);
				return { ok: true };
			},
			{
				classifyCall: (call) => ({
					readOnly: call.args.action === "get" || call.args.action === "list",
				}),
			},
		);
		// m2 is write so m1 must finish before m2 starts, and m2 must finish before m3 starts
		assert.ok(events.indexOf("end:m1") < events.indexOf("start:m2"));
		assert.ok(events.indexOf("end:m2") < events.indexOf("start:m3"));

		// Without classifyCall, manage_* must execute strictly sequentially
		const manageEvents: string[] = [];
		await executeToolCallsWithConcurrency(
			[
				{ id: "g1", name: "manage_patient", args: { action: "list" }, isReadOnly: true },
				{ id: "g2", name: "manage_patient", args: { action: "merge_duplicates" }, isReadOnly: true },
			],
			async (call) => {
				manageEvents.push(`start:${call.id}`);
				await new Promise((r) => setTimeout(r, 15));
				manageEvents.push(`end:${call.id}`);
				return { ok: true };
			},
		);
		assert.ok(manageEvents.indexOf("end:g1") < manageEvents.indexOf("start:g2"));
	});

	it("handles AbortSignal, circuit-break SKIPPED, and per-call TIMEOUT without dropping IDs", async () => {
		const controller = new AbortController();
		const outcomes = await executeToolCallsWithConcurrency(
			[
				{ id: "c1", name: "patient_search", args: {}, isReadOnly: true, timeoutMs: 25 },
				{ id: "c2", name: "update_tooth_status", args: {}, isReadOnly: false },
				{ id: "c3", name: "get_schedule_overview", args: {}, isReadOnly: true },
			],
			async (call) => {
				if (call.id === "c1") {
					await new Promise((r) => setTimeout(r, 120));
					return { ok: true };
				}
				if (call.id === "c2") {
					return { ok: false, code: "DOOM_LOOP_BREAKER" };
				}
				return { ok: true };
			},
			{ signal: controller.signal },
		);

		assert.deepEqual(outcomes.map((o) => o.callId), ["c1", "c2", "c3"]);
		assert.equal(outcomes[0]?.status, "timeout");
		assert.equal(outcomes[0]?.errorCode, "TIMEOUT");
		assert.equal(outcomes[1]?.errorCode, "DOOM_LOOP_BREAKER");
		assert.equal(outcomes[2]?.status, "skipped");
		assert.equal(outcomes[2]?.errorCode, "SKIPPED");

		controller.abort();
		const aborted = await executeToolCallsWithConcurrency(
			[{ id: "x1", name: "patient_search", args: {}, isReadOnly: true }],
			async () => ({ ok: true }),
			{ signal: controller.signal },
		);
		assert.equal(aborted[0]?.status, "aborted");
		assert.equal(aborted[0]?.errorCode, "ABORTED");
	});
});

describe("maskOldToolObservations (40 turns + MINE-2)", () => {
	it("masks old bulky tool outputs across 40 turns, preserves SafetyAnchor, error/taint flags, and tool_call_id pairing", () => {
		const history: AgentRouterChatMessage[] = [
			{ role: "system", content: "Клинический ассистент." },
		];

		for (let turn = 1; turn <= 40; turn++) {
			const callId = `call-${turn}`;
			history.push({ role: "user", content: `Ход ${turn}: проверь данные пациента` });
			history.push({
				role: "assistant",
				content: null,
				tool_calls: [
					{ id: callId, type: "function", function: { name: turn === 5 ? "mcp_gateway" : turn === 6 ? "crm_call" : "patient_search", arguments: "{}" } },
				],
			});

			let payload: Record<string, unknown>;
			if (turn === 1) {
				payload = {
					ok: true,
					patientId: "pat-001",
					visitId: "visit-777",
					allergies: ["пенициллин"],
					toothNumber: 36,
					totalKopecks: 1250000,
					rows: Array.from({ length: 12 }, (_, idx) => ({ id: `row-${idx}`, notes: "x".repeat(40) })),
				};
			} else if (turn === 5) {
				payload = {
					ok: true,
					tainted: true,
					tainted_labels: ["external_email"],
					body: "Очень длинный текст внешнего письма " + "а".repeat(380),
				};
			} else if (turn === 6) {
				payload = {
					ok: false,
					code: "FORBIDDEN_ROLE",
					error: "Недостаточно прав роли для возврата средств. " + "подробности ".repeat(35),
				};
			} else {
				payload = {
					ok: true,
					rows: Array.from({ length: 8 }, (_, idx) => ({ id: `id-${turn}-${idx}`, text: "данные ".repeat(15) })),
				};
			}

			history.push({
				role: "tool",
				tool_call_id: callId,
				content: JSON.stringify(payload),
			});
			history.push({ role: "assistant", content: `Принял ход ${turn}.` });
		}

		const masked = maskOldToolObservations(history, {
			keepLastTurns: 4,
			maxUnmaskedToolChars: 300,
		});

		assert.ok(masked.maskedCount >= 30);
		assert.ok(masked.tokensSaved > 0);
		assert.ok(masked.tokensAfter < masked.tokensBefore);

		// Safety anchor survives all 40 turns intact!
		assert.equal(masked.safetyAnchor.patientId, "pat-001");
		assert.equal(masked.safetyAnchor.visitId, "visit-777");
		assert.ok(masked.safetyAnchor.allergies.includes("пенициллин"));
		assert.ok(masked.safetyAnchor.fdiTeeth.includes(36));
		assert.ok(masked.safetyAnchor.kopeckAmounts.includes("totalKopecks=1250000"));
		assert.ok(masked.safetyAnchor.taintedLabels.includes("external_email"));
		assert.ok(masked.safetyAnchorBlock.includes("pat-001"));
		assert.ok(masked.safetyAnchorBlock.includes("1250000"));

		// MINE-2: masked error and tainted tool outputs preserve ok/code/tainted flags
		const turn5Tool = masked.messages.find((m) => m.tool_call_id === "call-5");
		const parsed5 = JSON.parse(turn5Tool?.content ?? "{}") as Record<string, unknown>;
		assert.equal(parsed5.masked, true);
		assert.equal(parsed5.tainted, true);
		assert.ok(String(parsed5.summary).includes("tainted=true"));

		const turn6Tool = masked.messages.find((m) => m.tool_call_id === "call-6");
		const parsed6 = JSON.parse(turn6Tool?.content ?? "{}") as Record<string, unknown>;
		assert.equal(parsed6.masked, true);
		assert.equal(parsed6.ok, false);
		assert.equal(parsed6.code, "FORBIDDEN_ROLE");
		assert.ok(String(parsed6.summary).includes("code=FORBIDDEN_ROLE"));

		// Latest 4 turns (37..40) remain completely unmasked
		const turn40Tool = masked.messages.find((m) => m.tool_call_id === "call-40");
		assert.equal(turn40Tool?.content?.includes("[masked: call="), false);

		// Tool-call ID pairing remains 100% valid
		const pairing = ensureToolCallPairing(masked.messages);
		assert.equal(pairing.stats.synthesizedMissing, 0);
		assert.equal(pairing.stats.droppedOrphans, 0);
	});

	it("extractSafetyAnchor validates FDI teeth strictly (rejects 11.5, '16abc', {toString}, 0, 99)", () => {
		const masked = maskOldToolObservations([
			{
				role: "tool",
				tool_call_id: "call-fdi",
				content: JSON.stringify({
					toothNumber: 11.5,
					activeTooth: "16abc",
					targetTeeth: [0, 99, 19, 91, "26", 46, { toString: () => "36" }],
				}),
			},
		]);
		assert.deepEqual(masked.safetyAnchor.fdiTeeth, [26, 46]);
	});
});
