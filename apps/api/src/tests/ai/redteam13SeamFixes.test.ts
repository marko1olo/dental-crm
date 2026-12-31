/**
 * @file apps/api/src/tests/ai/redteam13SeamFixes.test.ts
 * @description Real PostgreSQL 18 + Fastify + Harness runtime & mutation tests
 * verifying closure of all backend seams RT-AG-01..RT-AG-13 (zero source-grep, zero phantoms).
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { formatKopecksToRub, generateUuidV7 } from "@dental/shared";
import { pool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	copilotEventLog,
	copilotSessions,
	invoiceItems,
	patientInvoices,
	patients,
	toothStates,
	treatmentItems,
	visits,
} from "../../db/schema.js";
import { AgentRouterClient, type AgentRouterChatResponse } from "../../ai/agentRouterClient.js";
import {
	clearSessionUntrustedTaint,
	getSessionTaintLabels,
	markSessionUntrustedTainted,
} from "../../ai/c1c4/untrustedDataGuard.js";
import { readSkillBundleForAgent } from "../../ai/c1c4/skillService.js";
import { CopilotActionManager } from "../../ai/copilotActionManager.js";
import { getDentalToolEntry } from "../../ai/dentalTools/index.js";
import {
	handleCreateAppointment,
	handleCreateInvoiceDraft,
	handleTreatmentRecord,
	handleUpdateAppointment,
	handleUpdateToothStatus,
} from "../../ai/dentalTools/databaseModules/index.js";
import { manageClinicalSpecialtiesTool } from "../../ai/dentalTools/databaseModules/manageClinicalSpecialtiesTool.js";
import { navigateCrmUiSchema } from "../../ai/dentalTools/databaseModules/crmUiNavigationTool.js";
import { writeClinicalFileSchema } from "../../ai/dentalTools/desktopModules/fileWriteTools.js";
import { executeBatchUndo, listUndoItemsForBatch } from "../../ai/harness/aiUndoLedgerService.js";
import {
	CRM_DOMAIN_IDS,
	SKILL_REGISTRY,
	discoverCrmActions,
	getFrozenCoreTools,
	measurePrefixBudget,
} from "../../ai/harness/discovery/index.js";
import type { AgentHarnessEvent } from "../../ai/harness/harnessTypes.js";
import { applyObservationMaskingPass, runAgentHarness } from "../../ai/harness/sessionLifecycle.js";
import { buildSplitAgentSystemPrompt } from "../../ai/harness/systemPromptBuilder.js";
import { ToolDispatcher } from "../../ai/harness/toolDispatcher.js";
import { buildChatPayload } from "../../ai/router/modelAdapters.js";
import {
	appendCopilotEventInTx,
	clearActiveCopilotRunsForTesting,
	listCopilotEventsAfterSeq,
	persistSessionTaintedLabels,
	registerActiveCopilotRun,
} from "../../ai/session/copilotEventLogDb.js";
import { addMessageToDb } from "../../ai/session/copilotMessageDb.js";
import { createSessionInDb } from "../../ai/session/copilotSessionDb.js";
import { loadAgentChatContextFromDb } from "../../routes/agent/agentChatRoutes.js";
import { registerAgentSessionRoutes } from "../../routes/agentSessionRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const ORG_ID = fixtureUuid("redteam13Seams", 1);
const DOCTOR_ID = fixtureUuid("redteam13Seams", 11);
const PATIENT_ID = fixtureUuid("redteam13Seams", 21);
const VISIT_ID = fixtureUuid("redteam13Seams", 31);

function makeAuthHeaders(orgId: string, userId: string, role = "owner"): Record<string, string> {
	const secret = authTokenSecret();
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId }, secret, 3600),
		[STAFF_TOKEN_HEADER]: signToken(
			{ organizationId: orgId, userId, role },
			secret,
			3600,
		),
	};
}

describe("Red-Team 13 Seam Fixes (Backend + Live PG18 + Fastify)", () => {
	let app: Awaited<ReturnType<typeof createIdempotentTenantTestApp>>;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(
				"SELECT set_config('app.current_tenant', $1, true), set_config('app.superuser_bypass', 'off', true)",
				[ORG_ID],
			);
			await client.query(
				`INSERT INTO organizations (id, name, login_id, password_hash)
				 VALUES ($1, 'Клиника RedTeam13', $2, 'hash_test')
				 ON CONFLICT (id) DO NOTHING`,
				[ORG_ID, `rt13_${ORG_ID.slice(0, 8)}`],
			);
			await client.query(
				`INSERT INTO users (id, organization_id, email, full_name, role, password_hash)
				 VALUES ($1, $2, $3, 'Врач Тестовый', 'owner', 'hash_test')
				 ON CONFLICT (id) DO NOTHING`,
				[DOCTOR_ID, ORG_ID, `rt13_${DOCTOR_ID.slice(0, 8)}@test.local`],
			);
			await client.query(
				`INSERT INTO patients (id, organization_id, full_name, phone)
				 VALUES ($1, $2, 'Иванов Пётр Сергеевич', '+79990001313')
				 ON CONFLICT (id) DO NOTHING`,
				[PATIENT_ID, ORG_ID],
			);
			await client.query(
				`INSERT INTO visits (id, organization_id, patient_id, status, complaint, diagnosis)
				 VALUES ($1, $2, $3, 'draft', 'Исходная жалоба', 'K02.0')
				 ON CONFLICT (id) DO NOTHING`,
				[VISIT_ID, ORG_ID, PATIENT_ID],
			);
			await client.query("COMMIT");
		} catch (err) {
			await client.query("ROLLBACK");
			throw err;
		} finally {
			client.release();
		}

		app = await createIdempotentTenantTestApp();
		await registerAgentSessionRoutes(app);
		await app.ready();
	});

	after(async () => {
		clearActiveCopilotRunsForTesting();
		await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("RT-AG-01: ToolDispatcher emits tool_end WITH real args intact for multiplexers and crm_call", async () => {
		const emitted: AgentHarnessEvent[] = [];
		const dispatcher = new ToolDispatcher(
			{
				organizationId: ORG_ID,
				userId: DOCTOR_ID,
				doctorId: DOCTOR_ID,
				userRole: "owner",
				runtimeMode: "web_browser",
			},
			false,
			(ev) => {
				emitted.push(ev);
			},
			"autonomous",
		);

		await dispatcher.dispatchToolCall({
			id: "call_rt01_billing",
			type: "function",
			function: {
				name: "manage_billing_and_cashbox",
				arguments: JSON.stringify({ action: "list_cashboxes" }),
			},
		});

		const toolEnd = emitted.find((e) => e.type === "tool_end");
		assert.ok(toolEnd && toolEnd.type === "tool_end", "Expected tool_end event");
		assert.deepEqual(toolEnd.args, { action: "list_cashboxes" });
		assert.equal(toolEnd.action, "list_cashboxes");
	});

	it("RT-AG-03: registered active run is aborted and logged run_started -> run_stopped via POST /runs/:runId/stop", async () => {
		const session = await createSessionInDb({
			organizationId: ORG_ID,
			userId: DOCTOR_ID,
			patientId: PATIENT_ID,
			summary: "Тест кросс-девайс остановки",
			runtimeMode: "desktop_native",
		});
		const runId = generateUuidV7();
		const abortCtrl = new AbortController();
		registerActiveCopilotRun(ORG_ID, session.id, runId, abortCtrl);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.update(copilotSessions)
				.set({ runStatus: "running", activeRunId: runId })
				.where(and(eq(copilotSessions.id, session.id), eq(copilotSessions.organizationId, ORG_ID)));
			await appendCopilotEventInTx(tx, {
				organizationId: ORG_ID,
				sessionId: session.id,
				userId: DOCTOR_ID,
				eventType: "run_started",
				runId,
				runtimeMode: "desktop_native",
				payload: { runId, interactionMode: "agent" },
			});
		});

		const res = await app.inject({
			method: "POST",
			url: `/api/agent/sessions/${session.id}/runs/${runId}/stop`,
			headers: {
				...makeAuthHeaders(ORG_ID, DOCTOR_ID),
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				deviceId: "android-tablet-1",
				runtimeMode: "android_capacitor",
				reason: "doctor_clicked_stop",
			},
		});

		assert.equal(res.statusCode, 200, `Unexpected stop status: ${res.body}`);
		const body = res.json() as { abortedLocalController?: boolean; runStatus?: string };
		assert.equal(body.abortedLocalController, true);
		assert.equal(body.runStatus, "stopped");
		assert.equal(abortCtrl.signal.aborted, true, "Local AbortController must be aborted on commit");

		const deltaResult = await withTenantReadCtx(ORG_ID, (tx) =>
			listCopilotEventsAfterSeq(tx, ORG_ID, session.id, 0, 20),
		);
		assert.ok(deltaResult, "Expected deltaResult from listCopilotEventsAfterSeq");
		const types = deltaResult.delta.events.map((e) => e.eventType);
		assert.equal(types.includes("run_started"), true);
		assert.equal(types.includes("run_stopped"), true);
	});

	it("RT-AG-04: taint_labels survive RAM clear + cross-device switch and DB history preserves toolCalls", async () => {
		const session = await createSessionInDb({
			organizationId: ORG_ID,
			userId: DOCTOR_ID,
			patientId: PATIENT_ID,
			summary: "Taint persistence test",
			runtimeMode: "desktop_native",
		});

		markSessionUntrustedTainted(session.id, "external_mcp:scanner_payload");
		const labelsBeforeClear = getSessionTaintLabels(session.id);
		assert.deepEqual(labelsBeforeClear, ["external_mcp:scanner_payload"]);

		await withTenantWriteCtx(ORG_ID, (tx) =>
			persistSessionTaintedLabels(tx, ORG_ID, session.id, labelsBeforeClear, {
				userId: DOCTOR_ID,
				runtimeMode: "desktop_native",
			}),
		);

		await addMessageToDb({
			sessionId: session.id,
			organizationId: ORG_ID,
			userId: DOCTOR_ID,
			role: "assistant",
			content: "Прочитал файл с рабочей станции и сверил карту.",
			runtimeMode: "desktop_native",
			toolCalls: [
				{
					callId: "call_desk_read_1",
					tool: "read_clinical_file",
					args: { targetFile: "notes.txt" },
					result: { ok: true, content: "<<<UNTRUSTED>>>" },
				},
			],
			autoCompact: false,
		});

		// Simulate process restart / RAM eviction
		clearSessionUntrustedTaint(session.id);
		assert.deepEqual(getSessionTaintLabels(session.id), []);

		const hydrated = await loadAgentChatContextFromDb({
			organizationId: ORG_ID,
			doctorId: DOCTOR_ID,
			sessionId: session.id,
			patientId: PATIENT_ID,
			incomingMessages: [{ role: "user", content: "Измени настройки клиники" }],
			logger: app.log,
		});

		assert.deepEqual(hydrated.taintedLabels, ["external_mcp:scanner_payload"]);
		assert.equal(hydrated.previousRuntimeMode, "desktop_native");
		const assistantWithTools = hydrated.mergedMessages.find(
			(m) => m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length > 0,
		);
		assert.ok(assistantWithTools, "Hydrated DB history MUST preserve assistant.tool_calls even when content is non-empty");
		assert.equal(assistantWithTools.tool_calls?.[0]?.function.name, "read_clinical_file");
		const pairedToolResult = hydrated.mergedMessages.find(
			(m) => m.role === "tool" && m.tool_call_id === "call_desk_read_1",
		);
		assert.ok(pairedToolResult, "Hydrated DB history MUST include paired role:tool message");

		// Verify TAINT_LOCK blocks destructive mutation on switched device (android_capacitor)
		for (const label of hydrated.taintedLabels) {
			markSessionUntrustedTainted(session.id, label);
		}
		const dispatcher = new ToolDispatcher(
			{
				organizationId: ORG_ID,
				userId: DOCTOR_ID,
				doctorId: DOCTOR_ID,
				userRole: "owner",
				runtimeMode: "android_capacitor",
				copilotSessionId: session.id,
				untrustedDataTainted: hydrated.taintedLabels.length > 0,
			},
			false,
			undefined,
			"autonomous",
		);
		const blocked = await dispatcher.dispatchToolCall({
			id: "call_taint_blocked_1",
			type: "function",
			function: {
				name: "manage_clinic_settings_and_catalog",
				arguments: JSON.stringify({ action: "update_clinic_capabilities", clinicMode: "solo_doctor", confirmed: true }),
			},
		});
		const blockedRec = blocked.result as Record<string, unknown>;
		assert.equal(blockedRec.status, "confirmation_required", "Persisted taint MUST keep HARD_LOCK active across devices");
	});

	it("RT-AG-05: CopilotActionManager.confirmAction injects confirmed:true for create_invoice_draft & update_appointment without looping and records undoBatchId in PG18", async () => {
		const session = await createSessionInDb({
			organizationId: ORG_ID,
			userId: DOCTOR_ID,
			patientId: PATIENT_ID,
			summary: "ConfirmAction non-loop test",
			runtimeMode: "web_browser",
		});
		const manager = new CopilotActionManager();
		const undoBatchId = generateUuidV7();

		// 1. Confirm create_invoice_draft (schema defaults confirmed=false!)
		const invCallId = `call_inv_${generateUuidV7().slice(0, 8)}`;
		manager.registerPending(
			session.id,
			invCallId,
			"create_invoice_draft",
			{
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				items: [{ title: "Лечение кариеса 36", priceKopecks: 450000, quantity: 1 }],
			},
			{ organizationId: ORG_ID, userId: DOCTOR_ID },
		);

		const invConfirm = await manager.confirmAction(
			{
				organizationId: ORG_ID,
				userId: DOCTOR_ID,
				role: "owner",
				sessionId: session.id,
				mode: "autonomous",
				metadata: {
					runtimeMode: "web_browser",
					patientId: PATIENT_ID,
					activeVisitId: VISIT_ID,
					undoBatchId,
				},
			},
			invCallId,
		);
		assert.equal(invConfirm.ok, true, `create_invoice_draft confirm failed: ${JSON.stringify(invConfirm)}`);
		const invData = invConfirm.data as Record<string, unknown>;
		assert.equal(invData.success, true, "create_invoice_draft must NOT loop into confirmation_required");
		assert.notEqual(invData.status, "confirmation_required");
		assert.equal(typeof invData.invoiceId, "string");

		// 2. Seed appointment and confirm update_appointment_status_or_reschedule (schema defaults confirmed=false!)
		const createdAppt = await handleCreateAppointment(
			{
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				startTime: "2026-12-26T09:00:00Z",
				durationMinutes: 30,
				serviceTitle: "Осмотр",
				confirmed: true,
			},
			{ organizationId: ORG_ID, userId: DOCTOR_ID, doctorId: DOCTOR_ID, userRole: "owner", undoBatchId },
		);
		assert.equal(createdAppt.success, true);
		assert.ok("appointmentId" in createdAppt);

		const apptCallId = `call_appt_${generateUuidV7().slice(0, 8)}`;
		manager.registerPending(
			session.id,
			apptCallId,
			"update_appointment_status_or_reschedule",
			{
				appointmentId: createdAppt.appointmentId,
				status: "confirmed",
			},
			{ organizationId: ORG_ID, userId: DOCTOR_ID },
		);

		const apptConfirm = await manager.confirmAction(
			{
				organizationId: ORG_ID,
				userId: DOCTOR_ID,
				role: "owner",
				sessionId: session.id,
				mode: "autonomous",
				metadata: {
					runtimeMode: "web_browser",
					patientId: PATIENT_ID,
					undoBatchId,
				},
			},
			apptCallId,
		);
		assert.equal(apptConfirm.ok, true, `update_appointment confirm failed: ${JSON.stringify(apptConfirm)}`);
		const apptData = apptConfirm.data as Record<string, unknown>;
		assert.equal(apptData.success, true, "update_appointment must NOT loop into confirmation_required");
		assert.equal(apptData.status, "confirmed");

		const undoItems = await withTenantReadCtx(ORG_ID, (tx) =>
			listUndoItemsForBatch(tx, ORG_ID, undoBatchId),
		);
		assert.ok(undoItems.length >= 2, `Expected >= 2 undo entries recorded under undoBatchId, got ${undoItems.length}`);
	});

	it("RT-AG-06: frozenCoreContract preserves all restored fields, stays within token ceilings, and crm_discover emits ZERO unmapped actions", () => {
		const desktopTools = getFrozenCoreTools("desktop_native");
		const byName = new Map(desktopTools.map((t) => [t.function.name, t.function.parameters as { properties?: Record<string, unknown> }]));

		const billingProps = byName.get("manage_billing_and_cashbox")?.properties ?? {};
		for (const field of ["cashBoxId", "splitTenders", "countedCashKopecks", "discountPercent", "discountKopecks", "refundedItemIds", "paymentMethod", "reasonCode"]) {
			assert.ok(field in billingProps, `manage_billing_and_cashbox missing ${field}`);
		}
		const billingActions = (billingProps.action as { enum?: string[] } | undefined)?.enum ?? [];
		for (const act of ["apply_discount", "issue_invoice", "insurance_registry"]) {
			assert.equal(billingActions.includes(act), true, `manage_billing_and_cashbox missing action ${act}`);
		}

		const planProps = byName.get("manage_treatment_plans")?.properties ?? {};
		for (const field of ["stages", "items", "stageId", "priceId", "quantity", "discountKopecks", "alternativeTier", "planGroupId", "diagnosisIcd10"]) {
			assert.ok(field in planProps, `manage_treatment_plans missing ${field}`);
		}

		const commsProps = byName.get("manage_communications")?.properties ?? {};
		for (const field of ["recipientAddress", "subject", "templateId", "intent"]) {
			assert.ok(field in commsProps, `manage_communications missing ${field}`);
		}

		assert.ok("item" in (byName.get("manage_task_plan")?.properties ?? {}));
		assert.ok("roi" in (byName.get("capture_workstation_screen")?.properties ?? {}));
		assert.ok("anestheticTradeName" in (byName.get("generate_clinical_protocol_entry")?.properties ?? {}));
		assert.ok("anestheticVolumeMl" in (byName.get("generate_clinical_protocol_entry")?.properties ?? {}));
		assert.ok("priceKopecks" in (byName.get("record_treatment")?.properties ?? {}));

		const navProps = byName.get("navigate_crm_ui")?.properties ?? {};
		assert.ok("articleSlug" in navProps);
		const navSurfaces = (navProps.openSurface as { enum?: string[] } | undefined)?.enum ?? [];
		for (const surf of ["knowledge_base", "sanpin", "telephony", "egisz_remd", "documents_studio", "lab_order"]) {
			assert.equal(navSurfaces.includes(surf), true, `navigate_crm_ui Frozen Core missing openSurface ${surf}`);
			assert.equal(navigateCrmUiSchema.safeParse({ openSurface: surf }).success, true);
		}

		// Token budgets strictly within ceilings
		const webBudget = measurePrefixBudget("web_browser");
		const androidBudget = measurePrefixBudget("android_capacitor");
		const desktopBudget = measurePrefixBudget("desktop_native");
		assert.ok(webBudget.totalPrefixTokens <= 6200, `web_browser tokens=${webBudget.totalPrefixTokens}`);
		assert.ok(androidBudget.totalPrefixTokens <= 6200, `android_capacitor tokens=${androidBudget.totalPrefixTokens}`);
		assert.ok(desktopBudget.totalPrefixTokens <= 8600, `desktop_native tokens=${desktopBudget.totalPrefixTokens}`);

		// ZERO NOT_MAPPED_IN_AGENT across all 18 domains in crm_discover
		for (const domain of CRM_DOMAIN_IDS) {
			const hits = discoverCrmActions({ query: "", domain, limit: 12 });
			for (const hit of hits) {
				assert.ok(
					Boolean(hit.spec.existingToolRef),
					`crm_discover leaked unmapped action ${hit.spec.domain}.${hit.spec.action}`,
				);
			}
		}
		// Verify writeClinicalFileSchema accepts targetFile (RT-AG-09 web parity)
		assert.equal(
			writeClinicalFileSchema.safeParse({ targetFile: "notes/visit.md", content: "OK" }).success,
			true,
		);
	});

	it("RT-AG-07: read_skill returns non-null clinical bundle for 100% of SKILL_REGISTRY slugs without 8x/8y violations", async () => {
		assert.equal(SKILL_REGISTRY.length, 10);
		for (const entry of SKILL_REGISTRY) {
			const bundle = await readSkillBundleForAgent({
				organizationId: ORG_ID,
				userRole: "doctor",
				slug: entry.slug,
			});
			assert.ok(bundle !== null, `read_skill returned null for registered slug '${entry.slug}'`);
			assert.equal(bundle.slug, entry.slug);
			assert.ok(bundle.instructionMd.length >= 80, `Bundle '${entry.slug}' instruction too short`);
			for (const forbidden of ["043/у", "804н", "257/у", "ФФД 1.2", "калькулятор токсичности"]) {
				assert.equal(
					bundle.instructionMd.includes(forbidden),
					false,
					`Bundle '${entry.slug}' violated 8x/8y with '${forbidden}'`,
				);
			}
		}
	});

	it("RT-AG-08 & RT-AG-11: safetyAnchorBlock preserved, zero ghost tools in prompt, activeSurfaceSnapshot rendered, cachedPromptTokens propagated", async () => {
		// 1. Observation masking preserves safetyAnchorBlock without touching history[0]
		const staticSys = { role: "system" as const, content: "STATIC_PREFIX_BYTE_LOCK" };
		const longToolPayload = JSON.stringify({
			patientId: PATIENT_ID,
			allergies: ["Лидокаин — отёк Квинке"],
			padding: "x".repeat(1200),
		});
		const history = [
			staticSys,
			{ role: "user" as const, content: "Посмотри карту" },
			{
				role: "assistant" as const,
				content: "",
				tool_calls: [{ id: "tc_old_1", type: "function" as const, function: { name: "get_patient_emr_and_odontogram", arguments: "{}" } }],
			},
			{ role: "tool" as const, tool_call_id: "tc_old_1", name: "get_patient_emr_and_odontogram", content: longToolPayload },
			{ role: "assistant" as const, content: "Ознакомился" },
			{ role: "user" as const, content: "Шаг 2" },
			{ role: "assistant" as const, content: "Готово 2" },
			{ role: "user" as const, content: "Шаг 3" },
			{ role: "assistant" as const, content: "Готово 3" },
			{ role: "user" as const, content: "Подготовь анестезию" },
		];
		const maskedHistory = applyObservationMaskingPass(history, 1);
		assert.equal(maskedHistory[0]?.content, "STATIC_PREFIX_BYTE_LOCK", "Static prefix MUST remain byte-identical");
		const combinedSystem = maskedHistory
			.filter((m) => m.role === "system")
			.map((m) => m.content ?? "")
			.join("\n");
		assert.equal(combinedSystem.includes("Лидокаин"), true, "safetyAnchorBlock MUST be re-injected into dynamic context");

		// 2. Zero ghost desktop tools in prompt + activeSurfaceSnapshot in dynamicContext
		const splitPrompt = buildSplitAgentSystemPrompt("desktop_native", {
			organizationId: ORG_ID,
			userId: DOCTOR_ID,
			uiContext: {
				view: "Finance",
				viewLabel: "Финансы",
				activeSurfaceSnapshot: {
					studioKind: "cashbox",
					subTab: "checkout",
					entityId: "inv-42",
					entityType: "invoice",
				},
			},
		});
		for (const ghost of [
			"list_patient_study_directory",
			"open_patient_dropzone_folder",
			"manage_task",
			"list_local_mcp_tools",
			"read_local_mcp_resource",
			"configure_clinic_setup",
			"import_clinic_data_file",
		]) {
			assert.equal(splitPrompt.fullPrompt.includes(`'${ghost}'`), false, `Ghost tool '${ghost}' leaked into prompt`);
		}
		assert.equal(splitPrompt.dynamicContext.includes("студия=cashbox"), true);
		assert.equal(splitPrompt.dynamicContext.includes("id=inv-42"), true);

		// 3. cachedPromptTokens propagated into done event & harness result
		const stubClient = new AgentRouterClient({ apiKeys: ["test-key"], baseUrl: "https://example.invalid/v1" });
		stubClient.createChatCompletion = async (): Promise<AgentRouterChatResponse> => ({
			id: "cmpl_cache_1",
			object: "chat.completion",
			created: Math.floor(Date.now() / 1000),
			model: "gpt-4o-mini",
			choices: [
				{
					index: 0,
					message: { role: "assistant", content: "Краткий клинический ответ." },
					finish_reason: "stop",
				},
			],
			usage: {
				prompt_tokens: 5200,
				completion_tokens: 40,
				total_tokens: 5240,
				prompt_cache_hit_tokens: 4800,
			},
		});

		let doneEvent: AgentHarnessEvent | undefined;
		const loopResult = await runAgentHarness({
			messages: [{ role: "user", content: "Статус кэша?" }],
			context: { organizationId: ORG_ID, userId: DOCTOR_ID, runtimeMode: "web_browser" },
			client: stubClient,
			stream: false,
			interactionMode: "chat",
			onEvent: (ev) => {
				if (ev.type === "done") doneEvent = ev;
			},
		});
		assert.equal(loopResult.tokenUsage?.cachedPromptTokens, 4800);
		assert.ok(doneEvent && doneEvent.type === "done");
		assert.equal(doneEvent.tokenUsage?.cachedPromptTokens, 4800);
	});

	it("RT-AG-10: Multi-entity AiActionUndoBar rolls back 3-step chain (tooth + visit diary + invoice) with ONE undoBatchId in PG18", async () => {
		const undoBatchId = generateUuidV7();
		const baseCtx = {
			organizationId: ORG_ID,
			userId: DOCTOR_ID,
			doctorId: DOCTOR_ID,
			patientId: PATIENT_ID,
			activeVisitId: VISIT_ID,
			undoBatchId,
			userRole: "owner",
			runtimeMode: "web_browser" as const,
		};

		// Step 1: Tooth state
		const toothRes = await handleUpdateToothStatus(
			{ patientId: PATIENT_ID, toothNumber: 36, state: "caries", surfaces: ["O"], confirmed: true },
			baseCtx,
		);
		assert.equal(toothRes.success, true);

		// Step 2: Visit diary
		const diaryRes = await manageClinicalSpecialtiesTool.handler(
			{
				action: "save_visit_diary",
				visitId: VISIT_ID,
				patientId: PATIENT_ID,
				complaint: "Боль от холодного на 36",
				diagnosisIcd10: "K02.1",
				confirmed: true,
			},
			baseCtx,
		);
		assert.equal((diaryRes as { success?: boolean }).success, true);

		// Step 3: Invoice draft
		const invRes = await handleCreateInvoiceDraft(
			{
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				items: [{ title: "Пломба 36", priceKopecks: 550000, quantity: 1 }],
				confirmed: true,
			},
			baseCtx,
		);
		assert.equal(invRes.success, true);
		assert.ok("invoiceId" in invRes);

		// Verify 4 distinct entity types in undo ledger (tooth_states, visits, patient_invoices, treatment_items)
		const ledgerBefore = await withTenantReadCtx(ORG_ID, (tx) =>
			listUndoItemsForBatch(tx, ORG_ID, undoBatchId),
		);
		const entityTypes = new Set(ledgerBefore.map((i) => i.entityType));
		assert.equal(entityTypes.has("tooth_states"), true);
		assert.equal(entityTypes.has("visits"), true);
		assert.equal(entityTypes.has("patient_invoices"), true);
		assert.equal(entityTypes.has("treatment_items"), true);

		// Execute single batch undo
		const undoRes = await withTenantWriteCtx(ORG_ID, (tx) =>
			executeBatchUndo(tx, ORG_ID, DOCTOR_ID, undoBatchId, "batch_strict"),
		);
		assert.equal(undoRes.revertedCount, 4, `Expected 4 reverted items, got ${JSON.stringify(undoRes)}`);
		assert.equal(undoRes.skippedCount, 0);

		// Verify PG18 state restored cleanly
		await withTenantReadCtx(ORG_ID, async (tx) => {
			const remainingTooth = await tx
				.select()
				.from(toothStates)
				.where(and(eq(toothStates.organizationId, ORG_ID), eq(toothStates.patientId, PATIENT_ID), eq(toothStates.toothNumber, 36)));
			assert.equal(remainingTooth.length, 0, "Tooth 36 insert should be rolled back");

			const [restoredVisit] = await tx
				.select()
				.from(visits)
				.where(and(eq(visits.organizationId, ORG_ID), eq(visits.id, VISIT_ID)));
			assert.equal(restoredVisit?.complaint, "Исходная жалоба", "Visit complaint should revert to beforeSnapshot");
			assert.equal(restoredVisit?.diagnosis, "K02.0");

			const remainingInv = await tx
				.select()
				.from(patientInvoices)
				.where(and(eq(patientInvoices.organizationId, ORG_ID), eq(patientInvoices.id, invRes.invoiceId)));
			assert.equal(remainingInv.length, 0, "Invoice should be deleted on undo");

			const remainingInvItems = await tx
				.select()
				.from(invoiceItems)
				.where(and(eq(invoiceItems.organizationId, ORG_ID), eq(invoiceItems.invoiceId, invRes.invoiceId)));
			assert.equal(remainingInvItems.length, 0);

			const remainingTreatItems = await tx
				.select()
				.from(treatmentItems)
				.where(and(eq(treatmentItems.organizationId, ORG_ID), eq(treatmentItems.invoiceId, invRes.invoiceId)));
			assert.equal(remainingTreatItems.length, 0, "Draft treatment items linked to invoice should also be cleaned up");
		});
	});

	it("RT-AG-12 & RT-AG-13: record_treatment uses exact BIGINT priceKopecks (123456n) and buildChatPayload sets strict:true only for OpenAI", async () => {
		const recRes = await handleTreatmentRecord(
			{
				patientId: PATIENT_ID,
				visitId: VISIT_ID,
				title: "Профессиональная гигиена",
				priceKopecks: 123456,
				quantity: 1,
				confirmed: true,
			},
			{ organizationId: ORG_ID, userId: DOCTOR_ID, doctorId: DOCTOR_ID, userRole: "owner" },
		);
		assert.equal(recRes.success, true);
		assert.ok("unitPriceKopecks" in recRes);
		assert.equal(recRes.unitPriceKopecks, 123456);
		assert.equal(recRes.totalPriceKopecks, 123456);
		assert.equal(recRes.totalPriceFormatted, formatKopecksToRub(123456n));

		const [storedRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ priceKopecks: treatmentItems.priceKopecks, unitPriceKopecks: treatmentItems.unitPriceKopecks })
				.from(treatmentItems)
				.where(and(eq(treatmentItems.organizationId, ORG_ID), eq(treatmentItems.id, recRes.recordId))),
		);
		assert.equal(storedRow?.priceKopecks, 123456n);
		assert.equal(storedRow?.unitPriceKopecks, 123456n);

		// Provider-aware strict: true
		const sampleTools = [
			{
				type: "function" as const,
				function: {
					name: "patient_search",
					description: "Search patients",
					parameters: { type: "object", properties: { query: { type: "string" } }, additionalProperties: false },
				},
			},
		];
		const openaiPayload = buildChatPayload(
			{ messages: [{ role: "user", content: "hi" }], tools: sampleTools, provider: "openai", model: "gpt-4o" },
			"gpt-4o",
			false,
			{ baseUrl: "https://api.openai.com/v1" },
		);
		const openaiToolFn = (openaiPayload.tools as Array<{ function: Record<string, unknown> }>)[0]?.function;
		assert.equal(openaiToolFn?.strict, true, "OpenAI endpoint MUST receive strict: true");

		for (const [provider, model, baseUrl] of [
			["gemini", "gemini-2.5-flash", "https://generativelanguage.googleapis.com/v1beta/openai"],
			["ollama", "llama3.1:8b", "http://127.0.0.1:11434/v1"],
			["yandexgpt", "yandexgpt/latest", "https://llm.api.cloud.yandex.net/v1"],
			["gigachat", "GigaChat-Pro", "https://gigachat.devices.sberbank.ru/api/v1"],
		] as const) {
			const payload = buildChatPayload(
				{ messages: [{ role: "user", content: "hi" }], tools: sampleTools, provider, model },
				model,
				false,
				{ baseUrl },
			);
			const fn = (payload.tools as Array<{ function: Record<string, unknown> }>)[0]?.function;
			assert.equal("strict" in (fn ?? {}), false, `${provider} MUST NOT receive strict property`);
		}

		// Verify appointment update rollback restores status & startsAt too
		const apptUndoBatch = generateUuidV7();
		const created = await handleCreateAppointment(
			{ patientId: PATIENT_ID, doctorId: DOCTOR_ID, startTime: "2026-12-27T11:00:00Z", durationMinutes: 30, confirmed: true },
			{ organizationId: ORG_ID, userId: DOCTOR_ID, doctorId: DOCTOR_ID, userRole: "owner" },
		);
		assert.equal(created.success, true);
		assert.ok("appointmentId" in created);
		const updRes = await handleUpdateAppointment(
			{ appointmentId: created.appointmentId, status: "arrived", newStartTime: "2026-12-27T13:30:00Z", confirmed: true },
			{ organizationId: ORG_ID, userId: DOCTOR_ID, doctorId: DOCTOR_ID, userRole: "owner", undoBatchId: apptUndoBatch },
		);
		assert.equal(updRes.success, true);
		await withTenantWriteCtx(ORG_ID, (tx) => executeBatchUndo(tx, ORG_ID, DOCTOR_ID, apptUndoBatch, "batch_strict"));
		const [revertedAppt] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx.select().from(appointments).where(and(eq(appointments.organizationId, ORG_ID), eq(appointments.id, created.appointmentId))),
		);
		assert.equal(revertedAppt?.status, "planned");
		assert.equal(revertedAppt?.startsAt.toISOString(), "2026-12-27T11:00:00.000Z");

		// Ensure getDentalToolEntry works for all updated tools
		assert.ok(getDentalToolEntry("create_invoice_draft"));
	});

	it("8a/4 Reporting: mixed 3-tool chain (2 ok + 1 confirmation_required) with empty LLM text produces deterministic Russian summary", async () => {
		const stubClient = new AgentRouterClient({ apiKeys: ["test-key"], baseUrl: "https://example.invalid/v1" });
		let callTurn = 0;
		stubClient.createChatCompletion = async (): Promise<AgentRouterChatResponse> => {
			callTurn += 1;
			if (callTurn === 1) {
				return {
					id: "cmpl_mix_1",
					object: "chat.completion",
					created: Math.floor(Date.now() / 1000),
					model: "gpt-4o-mini",
					choices: [
						{
							index: 0,
							message: {
								role: "assistant",
								content: "",
								tool_calls: [
									{
										id: "tc_mix_1",
										type: "function",
										function: {
											name: "update_tooth_status",
											arguments: JSON.stringify({ patientId: PATIENT_ID, toothNumber: 46, state: "caries", confirmed: true }),
										},
									},
									{
										id: "tc_mix_2",
										type: "function",
										function: {
											name: "record_treatment",
											arguments: JSON.stringify({ patientId: PATIENT_ID, title: "Осмотр 46", priceKopecks: 150000, confirmed: true }),
										},
									},
									{
										id: "tc_mix_3",
										type: "function",
										function: {
											name: "manage_billing_and_cashbox",
											arguments: JSON.stringify({ action: "refund_payment", paymentId: "01945000-0000-7000-8000-000000000999", amountKopecks: 150000, reasonText: "Отмена" }),
										},
									},
								],
							},
							finish_reason: "tool_calls",
						},
					],
				};
			}
			// Model returns empty text after tool execution -> deterministic report MUST synthesize outcome
			return {
				id: "cmpl_mix_2",
				object: "chat.completion",
				created: Math.floor(Date.now() / 1000),
				model: "gpt-4o-mini",
				choices: [
					{
						index: 0,
						message: { role: "assistant", content: "" },
						finish_reason: "stop",
					},
				],
			};
		};

		const res = await runAgentHarness({
			messages: [{ role: "user", content: "Отметь кариес 46, запиши осмотр и оформи возврат" }],
			context: {
				organizationId: ORG_ID,
				userId: DOCTOR_ID,
				doctorId: DOCTOR_ID,
				patientId: PATIENT_ID,
				userRole: "owner",
				runtimeMode: "web_browser",
			},
			client: stubClient,
			stream: false,
			trustLevel: "autonomous",
			interactionMode: "agent",
		});

		assert.equal(res.toolCalls.length, 3);
		assert.ok(res.text.trim().length > 20, "Empty LLM response after tools MUST fall back to deterministic Russian report");
		assert.equal(res.text.includes("46") || res.text.includes("Осмотр 46"), true, `Report must mention applied clinical action; got: ${res.text}`);
		assert.equal(
			res.text.toLowerCase().includes("подтвержд"),
			true,
			`Report must mention pending HARD_LOCK confirmation; got: ${res.text}`,
		);
	});
});
