/**
 * Batch564 — Audit44-RO fixes verification (6G + PG18 FORCE RLS):
 * 1. ROT-AUDIT44-01 [Critical]: `domainToolGuards.isSoloDoctorMode` strictly isolates `solo_doctor`
 *    from `one_chair` — hired `doctor` in `one_chair` is denied `analytics.pnl`, `settings.write`,
 *    `finance.write` via `crm_discover`, `crm_call`, and `crm_call_batch`.
 * 2. ROT-AUDIT44-05 [Major]:
 *    - `copilotEventLogDb.persistSessionTaintedLabels` ignores soft-deleted (`deletedAt != null`)
 *      sessions and detects element-level overflow replacement on legacy 64-label rows without sentinel.
 *    - `handleCrmCallBatch` caps concurrency at `MAX_CRM_CALL_BATCH_CONCURRENCY = 2` while preserving
 *      exact input index order across 6 calls.
 *    - `HARD_LOCK_MULTIPLEXER_ACTIONS` + multiplexers + `domainCatalog` require explicit confirmation
 *      even under `trustLevel: "autonomous"` for `link_family`, `link_plan_invoice`, `apply_bundle`,
 *      `upsert_template` (comms & docs), `upsert_shift_roster`, and `upsert_chair`.
 * 3. ROT-AUDIT44-10 [Major/Minor]:
 *    - `systemPromptBuilder.buildAgentDynamicContext` emits all 32 permanent teeth without silent
 *      `.slice(0, 16)` truncation and emits explicit overflow markers beyond `MAX_INLINE_*`.
 *    - `streamCompletionAndFinalize.finalizeWithoutToolCalls` emits a separator token on streaming
 *      `finish_reason === "length"` retry when pass 1 ended without trailing whitespace.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { dbRaw } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { organizations } from "../../db/schema/auth.js";
import { copilotEventLog, copilotSessions } from "../../db/schema/copilot.js";
import {
	checkCashboxStaffAllowed,
	checkExecutivePnlPermission,
	checkToolPermission,
	isNonSoloDoctorRole,
	isSoloDoctorMode,
} from "../../ai/dentalTools/databaseModules/domainToolGuards.js";
import {
	MAX_CRM_CALL_BATCH_CONCURRENCY,
	handleCrmCall,
	handleCrmCallBatch,
	handleCrmDiscover,
	isHardLockedCrmCallArgs,
	setCrmMetaToolEntryResolver,
	setCrmMetaToolExecutor,
} from "../../ai/dentalTools/crmCoreMetaTools.js";
import {
	executeDentalTool,
	getDentalToolEntry,
	isHardLockedDentalTool,
} from "../../ai/dentalTools/index.js";
import type { DentalToolContext } from "../../ai/dentalTools/types.js";
import {
	HARD_LOCK_MULTIPLEXER_ACTIONS,
	ToolDispatcher,
	isHardLockedMultiplexerAction,
} from "../../ai/harness/toolDispatcher.js";
import {
	MAX_PERSISTED_TAINT_LABELS,
	TAINT_OVERFLOW_LOCK_LABEL,
	persistSessionTaintedLabels,
} from "../../ai/session/copilotEventLogDb.js";
import {
	MAX_INLINE_DIAGNOSES_ENTRIES,
	MAX_INLINE_TOOTH_FORMULA_ENTRIES,
	buildAgentDynamicContext,
} from "../../ai/harness/systemPromptBuilder.js";
import { finalizeWithoutToolCalls } from "../../ai/harness/sessionLifecycle/streamCompletionAndFinalize.js";
import type { HarnessLoopState } from "../../ai/harness/sessionLifecycle/sessionInit.js";
import type { AgentHarnessEvent } from "../../ai/harness/harnessTypes.js";
import { agentRouterClient } from "../../ai/agentRouterClient.js";
import { DoomLoopDetector } from "../../ai/harness/resilience/index.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";

const NS = "batch564-audit44-ai-taint-dicom";
const ORG_ONE_CHAIR_ID = fixtureUuid(NS, 1);
const ORG_SOLO_ID = fixtureUuid(NS, 2);
const USER_DOC_ID = fixtureUuid(NS, 10);
const SESSION_DELETED_ID = fixtureUuid(NS, 20);
const SESSION_LEGACY_64_ID = fixtureUuid(NS, 21);
const PATIENT_ID = fixtureUuid(NS, 30);

function makeDoctorCtx(
	organizationId: string,
	clinicMode: DentalToolContext["clinicMode"],
): DentalToolContext {
	return {
		organizationId,
		userId: USER_DOC_ID,
		doctorId: USER_DOC_ID,
		userRole: "doctor",
		clinicMode,
		runtimeMode: "web_browser",
	};
}

function makeStubHarnessState(events: AgentHarnessEvent[]): HarnessLoopState {
	const context = makeDoctorCtx(ORG_SOLO_ID, "solo_doctor");
	const dispatcher = new ToolDispatcher(context, false, undefined, "balanced");
	return {
		params: {
			messages: [{ role: "user", content: "Составь план лечения" }],
			context,
		},
		runtimeMode: "web_browser",
		interactionMode: "agent",
		client: agentRouterClient,
		maxIterations: 4,
		signal: undefined,
		effectiveUndoBatchId: fixtureUuid(NS, 90),
		effectiveClinicTimezone: "UTC",
		effectiveToolContext: context,
		privacySession: null,
		effectiveMessages: [{ role: "user", content: "Составь план лечения" }],
		leadingSystemCount: 1,
		initialRoutingModel: undefined,
		frozenToolsTokenOverhead: 0,
		emitHarnessEvent: (ev) => {
			events.push(ev);
		},
		lastUserUtterance: "Составь план лечения",
		shouldRunDecisionsWorkflows: false,
		activePrivacyMode: undefined,
		availableDomainsForSuggestion: [],
		toolDispatcher: dispatcher,
		doomDetector: new DoomLoopDetector(),
		recordedToolCalls: [],
		recordedStepOutcomes: [],
		seenConfirmationCalls: new Set(),
		budgetSkippedModels: new Set(),
		activePlan: undefined,
		history: [],
		hasCompacted: false,
		lastCompactionTier: undefined,
		currentSummary: "",
		cumulativePromptTokens: 0,
		cumulativeCompletionTokens: 0,
		cumulativeCachedPromptTokens: 0,
		sawProviderCacheTelemetry: false,
		lastTurnPromptTokens: 0,
		lastRecordedUsage: undefined,
		latestLlmTurnSummary: null,
		iteration: 1,
		previousRoutingModel: null,
		frozenRunTools: undefined,
		domainHintInjected: false,
		suggestedCrmDomains: undefined,
		finalResponseText: "",
		malformedNativeRetried: false,
		lengthRetried: false,
		overflowRetried: false,
		budgetFailoverCount: 0,
		finishReasonFallback: null,
	};
}

describe("Batch564 — Audit44 AI one_chair, taint persistence, batch concurrency & HARD_LOCK (6G)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ONE_CHAIR_ID, ORG_SOLO_ID]);
		await withFixtureTenant(ORG_ONE_CHAIR_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ONE_CHAIR_ID,
					name: "B564 One Chair Clinic",
					slug: `b564-one-chair-${Date.now()}`,
					clinicMode: "one_chair",
				})
				.onConflictDoNothing();
		});
		await withFixtureTenant(ORG_SOLO_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_SOLO_ID,
					name: "B564 Solo Doctor Clinic",
					slug: `b564-solo-${Date.now()}`,
					clinicMode: "solo_doctor",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		setCrmMetaToolExecutor(executeDentalTool);
		setCrmMetaToolEntryResolver(getDentalToolEntry);
		await purgeFixtureOrganizations([ORG_ONE_CHAIR_ID, ORG_SOLO_ID]);
	});

	it("1. ROT-AUDIT44-01: hired doctor in one_chair is blocked from analytics.pnl, settings.write & finance.write across crm_discover/crm_call/crm_call_batch", async () => {
		const oneChairCtx = makeDoctorCtx(ORG_ONE_CHAIR_ID, "one_chair");
		const soloCtx = makeDoctorCtx(ORG_SOLO_ID, "solo_doctor");
		const soloCasedCtx = makeDoctorCtx(ORG_SOLO_ID, " SOLO_DOCTOR ");

		assert.equal(isSoloDoctorMode(oneChairCtx), false);
		assert.equal(isSoloDoctorMode(soloCtx), true);
		assert.equal(isSoloDoctorMode(soloCasedCtx), true);
		assert.equal(isNonSoloDoctorRole(oneChairCtx), true);
		assert.equal(isNonSoloDoctorRole(soloCtx), false);
		assert.equal(checkCashboxStaffAllowed(oneChairCtx, "Оплата")?.code, "FORBIDDEN_ROLE");
		assert.equal(checkExecutivePnlPermission(oneChairCtx)?.code, "FORBIDDEN_ROLE");
		assert.equal(
			checkToolPermission(oneChairCtx, "settings.write", { allowSoloDoctorOverride: true })?.code,
			"FORBIDDEN_ROLE",
		);

		let execCalls = 0;
		setCrmMetaToolExecutor(async (toolName) => {
			execCalls += 1;
			return { success: true, ok: true, toolName };
		});

		const pnlDenied = await handleCrmCall(
			{ domain: "analytics", action: "get_executive_kpi_pnl", args: {} },
			oneChairCtx,
		);
		assert.ok(isPlainRecord(pnlDenied));
		assert.equal(pnlDenied.code, "FORBIDDEN_ROLE");

		const settingsDenied = await handleCrmCall(
			{ domain: "settings_ops", action: "upsert_chair", args: { name: "Кабинет 2" }, confirmed: true },
			oneChairCtx,
		);
		assert.ok(isPlainRecord(settingsDenied));
		assert.equal(settingsDenied.code, "FORBIDDEN_ROLE");

		const financeDenied = await handleCrmCall(
			{ domain: "cashbox", action: "open_shift", args: {}, confirmed: true },
			oneChairCtx,
		);
		assert.ok(isPlainRecord(financeDenied));
		assert.equal(financeDenied.code, "FORBIDDEN_ROLE");
		assert.equal(execCalls, 0, "Denied one_chair doctor calls must never reach tool executor");

		// Positive control: solo_doctor cashbox.open_shift passes early RBAC check
		const soloCashboxAllowed = await handleCrmCall(
			{ domain: "cashbox", action: "open_shift", args: {}, confirmed: true },
			soloCtx,
		);
		assert.ok(isPlainRecord(soloCashboxAllowed));
		assert.equal(soloCashboxAllowed.ok, true);
		assert.equal(execCalls, 1);
		execCalls = 0;

		const discoverOneChair = await handleCrmDiscover(
			{ query: "прибыль pnl", domain: "analytics", limit: 12 },
			oneChairCtx,
		);
		assert.equal(
			discoverOneChair.actions.some((a) => a.action === "get_executive_kpi_pnl"),
			false,
			"crm_discover must hide analytics.pnl from hired doctor in one_chair",
		);

		const batchDenied = await handleCrmCallBatch(
			{ calls: [{ domain: "analytics", action: "get_executive_kpi_pnl", args: {} }] },
			oneChairCtx,
		);
		assert.equal(batchDenied.succeededCount, 0);
		assert.equal(batchDenied.failedCount, 1);
		assert.equal(batchDenied.results[0]?.code, "FORBIDDEN_ROLE");
		assert.equal(execCalls, 0);

		// Positive control: true solo_doctor retains operational access
		const discoverSolo = await handleCrmDiscover(
			{ query: "прибыль pnl", domain: "analytics", limit: 12 },
			soloCtx,
		);
		assert.equal(
			discoverSolo.actions.some((a) => a.action === "get_executive_kpi_pnl"),
			true,
			"True solo_doctor must keep access to own practice P&L discovery",
		);
	});

	it("2. ROT-AUDIT44-05 (PG18 FORCE RLS): persistSessionTaintedLabels blocks soft-deleted sessions & upgrades legacy 64-label rows without sentinel", async () => {
		// Legacy row with 64 unique labels and NO TAINT_OVERFLOW_LOCK_LABEL sentinel (unsorted)
		const legacy64Labels = Array.from(
			{ length: MAX_PERSISTED_TAINT_LABELS },
			(_, idx) => `legacy_src_${String(MAX_PERSISTED_TAINT_LABELS - idx).padStart(3, "0")}`,
		);
		assert.equal(legacy64Labels.length, 64);
		assert.equal(legacy64Labels.includes(TAINT_OVERFLOW_LOCK_LABEL), false);

		await withTenantWriteCtx(ORG_SOLO_ID, async (tx) => {
			await tx.insert(copilotSessions).values([
				{
					id: SESSION_DELETED_ID,
					organizationId: ORG_SOLO_ID,
					title: "Soft-deleted taint test",
					deletedAt: new Date("2026-12-01T10:00:00.000Z"),
					taintedLabels: ["existing_label"],
				},
				{
					id: SESSION_LEGACY_64_ID,
					organizationId: ORG_SOLO_ID,
					title: "Legacy 64-label overflow test",
					taintedLabels: legacy64Labels,
				},
			]);
		});

		const suffix = `${process.pid}_${Math.random().toString(16).slice(2, 10)}`;
		const roleIdent = sql.identifier(`dente_b564_rls_${suffix}`);
		class RlsDone extends Error {}
		try {
			await dbRaw.transaction(async (tx) => {
				await tx.execute(sql`CREATE ROLE ${roleIdent} NOLOGIN NOSUPERUSER NOBYPASSRLS`);
				await tx.execute(sql`GRANT USAGE ON SCHEMA public TO ${roleIdent}`);
				await tx.execute(sql`GRANT SELECT, UPDATE ON TABLE copilot_sessions TO ${roleIdent}`);
				await tx.execute(sql`GRANT SELECT, INSERT ON TABLE copilot_event_log, sync_change_log TO ${roleIdent}`);
				await tx.execute(sql`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${roleIdent}`);
				await tx.execute(sql`SELECT set_config('app.current_tenant', ${ORG_SOLO_ID}, true)`);
				await tx.execute(sql`SELECT set_config('app.superuser_bypass', 'off', true)`);
				await tx.execute(sql`SET LOCAL ROLE ${roleIdent}`);

				const roleRes = await tx.execute(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				const roleRow = roleRes.rows[0];
				assert.ok(roleRow && isPlainRecord(roleRow));
				assert.equal(roleRow.rolsuper, false, "RLS test role must be NOSUPERUSER");
				assert.equal(roleRow.rolbypassrls, false, "RLS test role must be NOBYPASSRLS");

				// Case A: soft-deleted session must NOT accept new taint labels or session_meta events
				const deletedResult = await persistSessionTaintedLabels(
					tx,
					ORG_SOLO_ID,
					SESSION_DELETED_ID,
					["injected_after_delete"],
					{ deviceId: "b564-dev" },
				);
				assert.deepEqual(deletedResult, []);

				const [deletedRow] = await tx
					.select({ taintedLabels: copilotSessions.taintedLabels })
					.from(copilotSessions)
					.where(and(eq(copilotSessions.id, SESSION_DELETED_ID), eq(copilotSessions.organizationId, ORG_SOLO_ID)))
					.limit(1);
				const deletedEvents = await tx
					.select({ id: copilotEventLog.id })
					.from(copilotEventLog)
					.where(
						and(
							eq(copilotEventLog.sessionId, SESSION_DELETED_ID),
							eq(copilotEventLog.organizationId, ORG_SOLO_ID),
						),
					);
				assert.deepEqual(deletedRow?.taintedLabels, ["existing_label"]);
				assert.equal(deletedEvents.length, 0);

				// Case B: legacy 64-label row without sentinel must be updated (same length 64 -> element-wise diff!)
				const upgraded = await persistSessionTaintedLabels(
					tx,
					ORG_SOLO_ID,
					SESSION_LEGACY_64_ID,
					["extra_label_65"],
					{ deviceId: "b564-dev" },
				);
				assert.equal(upgraded.length, MAX_PERSISTED_TAINT_LABELS);
				assert.equal(upgraded.includes(TAINT_OVERFLOW_LOCK_LABEL), true);

				const [upgradedRow] = await tx
					.select({ taintedLabels: copilotSessions.taintedLabels })
					.from(copilotSessions)
					.where(and(eq(copilotSessions.id, SESSION_LEGACY_64_ID), eq(copilotSessions.organizationId, ORG_SOLO_ID)))
					.limit(1);
				const upgradedEvents = await tx
					.select({ id: copilotEventLog.id })
					.from(copilotEventLog)
					.where(
						and(
							eq(copilotEventLog.sessionId, SESSION_LEGACY_64_ID),
							eq(copilotEventLog.organizationId, ORG_SOLO_ID),
						),
					);
				assert.equal(upgradedRow?.taintedLabels.includes(TAINT_OVERFLOW_LOCK_LABEL), true);
				assert.equal(upgradedEvents.length, 1);

				// Case C: repeating on already locked sorted 64-label row is a no-op (0 extra events)
				const secondUpgrade = await persistSessionTaintedLabels(
					tx,
					ORG_SOLO_ID,
					SESSION_LEGACY_64_ID,
					["extra_label_66"],
					{ deviceId: "b564-dev" },
				);
				assert.deepEqual(secondUpgrade, upgraded);
				const repeatEvents = await tx
					.select({ id: copilotEventLog.id })
					.from(copilotEventLog)
					.where(
						and(
							eq(copilotEventLog.sessionId, SESSION_LEGACY_64_ID),
							eq(copilotEventLog.organizationId, ORG_SOLO_ID),
						),
					);
				assert.equal(repeatEvents.length, 1, "Idempotent repeat must not emit a duplicate session_meta event");

				throw new RlsDone("rollback_temp_role");
			});
		} catch (err) {
			if (!(err instanceof RlsDone)) {
				throw err;
			}
		}
	});

	it("3. ROT-AUDIT44-05: handleCrmCallBatch caps in-flight concurrency <= 2 and preserves exact input ordering", async () => {
		assert.equal(MAX_CRM_CALL_BATCH_CONCURRENCY, 2);
		let inFlight = 0;
		let maxInFlight = 0;
		const delaysMs = [35, 5, 30, 5, 25, 5];

		setCrmMetaToolExecutor(async (_toolName, rawArgs) => {
			inFlight += 1;
			maxInFlight = Math.max(maxInFlight, inFlight);
			const callIdx = isPlainRecord(rawArgs) && typeof rawArgs.query === "string"
				? Number(rawArgs.query)
				: 0;
			const delay = delaysMs[callIdx] ?? 5;
			await new Promise((resolve) => setTimeout(resolve, delay));
			inFlight -= 1;
			return { success: true, ok: true, marker: `call-${callIdx}` };
		});

		const calls = delaysMs.map((_, idx) => ({
			domain: "patients" as const,
			action: "find_duplicates",
			args: { query: String(idx) },
		}));
		const out = await handleCrmCallBatch({ calls }, makeDoctorCtx(ORG_SOLO_ID, "solo_doctor"));
		assert.equal(out.totalCount, 6);
		assert.equal(out.succeededCount, 6);
		assert.equal(out.failedCount, 0);
		assert.ok(maxInFlight <= MAX_CRM_CALL_BATCH_CONCURRENCY, `Expected maxInFlight <= 2, got ${maxInFlight}`);
		assert.equal(maxInFlight >= 1, true);
		for (let i = 0; i < calls.length; i += 1) {
			const entry = out.results[i];
			assert.equal(entry?.index, i);
			assert.ok(entry && "result" in entry && isPlainRecord(entry.result));
			assert.equal(entry.result.marker, `call-${i}`, "Output order must strictly match input order");
		}

		// Partial failure + AbortSignal stop without crashing entire batch
		const abortCtrl = new AbortController();
		setCrmMetaToolExecutor(async (_toolName, rawArgs) => {
			const q = isPlainRecord(rawArgs) && typeof rawArgs.query === "string" ? rawArgs.query : "";
			if (q === "fail") {
				throw new Error("boom read");
			}
			return { success: true, ok: true, marker: q };
		});
		const partialOut = await handleCrmCallBatch(
			{
				calls: [
					{ domain: "patients", action: "find_duplicates", args: { query: "ok-1" } },
					{ domain: "patients", action: "find_duplicates", args: { query: "fail" } },
					{ domain: "patients", action: "find_duplicates", args: { query: "ok-2" } },
				],
			},
			makeDoctorCtx(ORG_SOLO_ID, "solo_doctor"),
		);
		assert.equal(partialOut.succeededCount, 2);
		assert.equal(partialOut.failedCount, 1);
		assert.equal(partialOut.results[1]?.code, "TOOL_EXECUTION_FAILED");

		abortCtrl.abort();
		const abortedOut = await handleCrmCallBatch(
			{ calls: [{ domain: "patients", action: "find_duplicates", args: { query: "never" } }] },
			{ ...makeDoctorCtx(ORG_SOLO_ID, "solo_doctor"), signal: abortCtrl.signal },
		);
		assert.equal(abortedOut.succeededCount, 0);
		assert.equal(abortedOut.results[0]?.code, "ABORTED");
	});

	it("4. ROT-AUDIT44-05: HARD_LOCK blocks link_family, link_plan_invoice, apply_bundle, upsert_template, upsert_shift_roster & upsert_chair even in autonomous mode", async () => {
		const cases: ReadonlyArray<{
			readonly tool: string;
			readonly action: string;
			readonly domain: "patients" | "plans" | "documents" | "comms" | "staff_payroll" | "settings_ops";
			readonly args: Record<string, unknown>;
		}> = [
			{
				tool: "manage_patient",
				action: "link_family",
				domain: "patients",
				args: { action: "link_family", patientId: PATIENT_ID, relatedPatientId: USER_DOC_ID },
			},
			{
				tool: "manage_treatment_plans",
				action: "link_plan_invoice",
				domain: "plans",
				args: { action: "link_plan_invoice", planId: PATIENT_ID, invoiceId: USER_DOC_ID },
			},
			{
				tool: "manage_treatment_plans",
				action: "apply_bundle",
				domain: "plans",
				args: { action: "apply_bundle", bundleId: "implant_turnkey", planId: PATIENT_ID },
			},
			{
				tool: "manage_documents_and_consents",
				action: "upsert_template",
				domain: "documents",
				args: { action: "upsert_template", name: "Шаблон", contentHtml: "<p>Тест</p>" },
			},
			{
				tool: "manage_communications",
				action: "upsert_template",
				domain: "comms",
				args: { action: "upsert_template", title: "Напоминание", channel: "sms", body: "Ждём вас" },
			},
			{
				tool: "manage_staff_and_analytics",
				action: "upsert_shift_roster",
				domain: "staff_payroll",
				args: {
					action: "upsert_shift_roster",
					doctorId: USER_DOC_ID,
					dateIso: "2027-01-10",
					startTime: "09:00",
					endTime: "18:00",
				},
			},
			{
				tool: "manage_clinic_settings_and_catalog",
				action: "upsert_chair",
				domain: "settings_ops",
				args: { action: "upsert_chair", name: "Кабинет 3" },
			},
		];

		const autonomousDispatcher = new ToolDispatcher(
			{ ...makeDoctorCtx(ORG_SOLO_ID, "solo_doctor"), userRole: "owner", clinicMode: "small_clinic" },
			false,
			undefined,
			"autonomous",
		);

		for (const item of cases) {
			assert.equal(
				HARD_LOCK_MULTIPLEXER_ACTIONS[item.tool]?.has(item.action),
				true,
				`${item.tool}.${item.action} missing in HARD_LOCK_MULTIPLEXER_ACTIONS`,
			);
			assert.equal(isHardLockedMultiplexerAction(item.tool, item.args), true);
			assert.equal(isHardLockedDentalTool(item.tool, item.args), true);
			assert.equal(
				isHardLockedCrmCallArgs({ domain: item.domain, action: item.action, args: item.args }),
				true,
				`crm_call ${item.domain}.${item.action} must be HARD_LOCK`,
			);

			const dispatchRes = await autonomousDispatcher.dispatchToolCall({
				id: `call-${item.tool}-${item.action}`,
				type: "function",
				function: {
					name: item.tool,
					arguments: JSON.stringify({ ...item.args, confirmed: true }),
				},
			});
			assert.equal(
				dispatchRes.isConfirmationRequired,
				true,
				`Autonomous mode must still require confirmation for ${item.tool}.${item.action}`,
			);
		}
	});

	it("5. ROT-AUDIT44-10: systemPromptBuilder preserves all 32 permanent teeth and marks overflow explicitly beyond inline limits", () => {
		const teeth32 = [
			18, 17, 16, 15, 14, 13, 12, 11,
			21, 22, 23, 24, 25, 26, 27, 28,
			38, 37, 36, 35, 34, 33, 32, 31,
			41, 42, 43, 44, 45, 46, 47, 48,
		];
		const formula32: Record<string, string> = {};
		const diags32: Record<string, string> = {};
		for (const num of teeth32) {
			formula32[String(num)] = num % 2 === 0 ? "caries" : "crown";
			diags32[String(num)] = `K02.${num % 9}`;
		}

		const prompt32 = buildAgentDynamicContext("web_browser", {
			organizationId: ORG_SOLO_ID,
			patientId: PATIENT_ID,
			uiContext: {
				toothFormula: formula32,
				diagnosesByTooth: diags32,
			},
		});
		for (const num of teeth32) {
			assert.ok(prompt32.includes(`${num}:`), `Tooth ${num} must not be silently truncated`);
			assert.ok(prompt32.includes(`${num}=K02.`), `Diagnosis for tooth ${num} must not be truncated`);
		}
		assert.equal(prompt32.includes("запроси get_patient_emr_and_odontogram"), false);

		const formulaOverflow: Record<string, string> = {};
		for (let i = 0; i < MAX_INLINE_TOOTH_FORMULA_ENTRIES + 3; i += 1) {
			formulaOverflow[String(100 + i)] = "caries";
		}
		const diagOverflow: Record<string, string> = {};
		for (let i = 0; i < MAX_INLINE_DIAGNOSES_ENTRIES + 4; i += 1) {
			diagOverflow[String(200 + i)] = "K02.1";
		}
		const overflowPrompt = buildAgentDynamicContext("web_browser", {
			organizationId: ORG_SOLO_ID,
			patientId: PATIENT_ID,
			uiContext: {
				toothFormula: formulaOverflow,
				diagnosesByTooth: diagOverflow,
			},
		});
		assert.ok(overflowPrompt.includes("...и ещё 3 зубов (запроси get_patient_emr_and_odontogram)"));
		assert.ok(overflowPrompt.includes("...и ещё 4 диагнозов (запроси get_patient_emr_and_odontogram)"));
	});

	it("6. ROT-AUDIT44-10: finalizeWithoutToolCalls emits separator token on streaming length retry when text lacks trailing whitespace", () => {
		const emittedMid: AgentHarnessEvent[] = [];
		const stateMid = makeStubHarnessState(emittedMid);
		const outMid = finalizeWithoutToolCalls(stateMid, {
			content: "План лечения зуба 36 включает",
			rawFinishReason: "length",
			dsmlLeakCheck: { leaked: false, cleanPrefix: "" },
			isMalformedNativeTool: false,
			turnExtractedSummary: null,
			streamEmittedTokens: true,
		});
		assert.equal(outMid.kind, "retry");
		assert.equal(stateMid.lengthRetried, true);
		assert.deepEqual(emittedMid, [{ type: "token", text: " " }]);

		const emittedSentence: AgentHarnessEvent[] = [];
		const stateSentence = makeStubHarnessState(emittedSentence);
		const outSentence = finalizeWithoutToolCalls(stateSentence, {
			content: "Диагноз подтверждён.",
			rawFinishReason: "length",
			dsmlLeakCheck: { leaked: false, cleanPrefix: "" },
			isMalformedNativeTool: false,
			turnExtractedSummary: null,
			streamEmittedTokens: true,
		});
		assert.equal(outSentence.kind, "retry");
		assert.deepEqual(emittedSentence, [{ type: "token", text: "\n\n" }]);

		const emittedWs: AgentHarnessEvent[] = [];
		const stateWs = makeStubHarnessState(emittedWs);
		finalizeWithoutToolCalls(stateWs, {
			content: "Продолжение: ",
			rawFinishReason: "length",
			dsmlLeakCheck: { leaked: false, cleanPrefix: "" },
			isMalformedNativeTool: false,
			turnExtractedSummary: null,
			streamEmittedTokens: true,
		});
		assert.deepEqual(emittedWs, []);

		const emittedNonStream: AgentHarnessEvent[] = [];
		const stateNonStream = makeStubHarnessState(emittedNonStream);
		finalizeWithoutToolCalls(stateNonStream, {
			content: "Текст без стрима",
			rawFinishReason: "length",
			dsmlLeakCheck: { leaked: false, cleanPrefix: "" },
			isMalformedNativeTool: false,
			turnExtractedSummary: null,
			streamEmittedTokens: false,
		});
		assert.deepEqual(emittedNonStream, []);
	});
});
