/**
 * neon10AiCopilotVoiceHardening6G.test.ts — Honest 6G PG18 & Security Test Suite (Neon-10)
 *
 * Verifies:
 * 1. Full live uiContext + clinicTimezone + clinicMode + allergies reach dynamicContext
 *    while staticPrefix stays 100% byte-identical (KV Prefix Byte-Lock).
 * 2. Multi-step autonomous ReAct chain via runAgentHarness against real PG18:
 *    patient_search -> get_patient_emr_and_odontogram -> get_schedule_overview
 *    -> get_patient_billing_and_debts -> get_clinic_operations_snapshot -> navigate_crm_ui.
 * 3. Two-phase confirmation guard + real PG18 mutations for update_appointment_status_or_reschedule
 *    and create_clinic_follow_up_task (strict tenant isolation).
 * 4. Fail-closed runtimeMode isolation: DESKTOP_DENIED_RESPONSE code, desktop tools blocked in
 *    web_browser/android_capacitor, and desktop_stdio MCP rejected with 403 DESKTOP_DENIED.
 * 5. executeCommandWithTimeout caps runaway stdout cleanly at 512 KB.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import {
	AgentRouterClient,
	type AgentRouterChatParams,
	type AgentRouterChatResponse,
	type AgentRouterStreamCallbacks,
} from "../ai/agentRouterClient.js";
import { callMcpServerTool, discoverMcpServerCapabilities, McpSecurityError } from "../ai/c1c4/mcpClientPool.js";
import { executeDentalTool, type DentalToolContext } from "../ai/dentalTools.js";
import { DESKTOP_DENIED_RESPONSE } from "../ai/dentalTools/desktopModules/desktopSecurity.js";
import { executeCommandWithTimeout } from "../ai/dentalTools/desktopModules/processExecutionHelper.js";
import { runAgentHarness } from "../ai/agentHarness.js";
import { buildSplitAgentSystemPrompt } from "../ai/harness/systemPromptBuilder.js";
import { ToolDispatcher } from "../ai/harness/toolDispatcher.js";
import { withTenantWriteCtx } from "../db/rls.js";
import {
	appointments,
	chairs,
	clinics,
	communicationTasks,
	inventoryItems,
	labOrders,
	organizations,
	patientInvoices,
	patients,
	payments,
	users,
} from "../db/schema.js";
import { isPlainRecord } from "../lib/safeHttpJson.js";
import { fixtureUuid, purgeFixtureOrganizations } from "./support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("neon10AiCopilotVoice6G", 1);
const CLINIC_ID = fixtureUuid("neon10AiCopilotVoice6G", 2);
const DOCTOR_ID = fixtureUuid("neon10AiCopilotVoice6G", 3);
const CHAIR_ID = fixtureUuid("neon10AiCopilotVoice6G", 4);
const PATIENT_ID = fixtureUuid("neon10AiCopilotVoice6G", 5);
const APPOINTMENT_ID = fixtureUuid("neon10AiCopilotVoice6G", 6);
const INVOICE_ID = fixtureUuid("neon10AiCopilotVoice6G", 7);
const PAYMENT_ID = fixtureUuid("neon10AiCopilotVoice6G", 8);
const LAB_ORDER_ID = fixtureUuid("neon10AiCopilotVoice6G", 9);
const INV_ITEM_ID = fixtureUuid("neon10AiCopilotVoice6G", 10);

class ScriptedAgentRouterClient extends AgentRouterClient {
	private step = 0;
	public readonly capturedParams: AgentRouterChatParams[] = [];

	constructor(private readonly responses: readonly AgentRouterChatResponse[]) {
		super({ apiKeys: ["synthetic-test-key"], baseUrl: "http://127.0.0.1:9" });
	}

	override async createChatCompletion(
		params: AgentRouterChatParams,
	): Promise<AgentRouterChatResponse> {
		this.capturedParams.push(params);
		const current = this.responses[this.step];
		this.step += 1;
		if (!current) {
			return {
				id: `scripted-end-${this.step}`,
				object: "chat.completion",
				created: 1766386800,
				model: "synthetic-llm",
				choices: [
					{
						index: 0,
						message: { role: "assistant", content: "Цепочка выполнена." },
						finish_reason: "stop",
					},
				],
			};
		}
		return current;
	}

	override async createStreamingChatCompletion(
		params: AgentRouterChatParams,
		callbacks: AgentRouterStreamCallbacks,
	): Promise<AgentRouterChatResponse> {
		const res = await this.createChatCompletion(params);
		const text = res.choices[0]?.message.content;
		if (typeof text === "string" && text.length > 0) {
			callbacks.onChunk?.(text);
		}
		return res;
	}
}

describe("Neon-10: AI Copilot Full Context, Multi-Step ReAct CRM Chain, Tri-Env & Hardening (6G PG18)", () => {
	const todayIso = "2026-12-22";

	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([ORG_ID]);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "ООО Тест Neon-10 Клиника",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Тест Neon-10",
				timezone: "Europe/Samara",
			});
			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Д-р Смирнов Алексей",
				role: "doctor",
				specialties: ["therapist"],
				isActive: true,
			});
			await tx.insert(chairs).values({
				id: CHAIR_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				name: "Кабинет 1",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Ковалёв Сергей Петрович",
				phone: "+79001112233",
				birthDate: "1988-05-14",
			});
			await tx.insert(appointments).values({
				id: APPOINTMENT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorUserId: DOCTOR_ID,
				chairId: CHAIR_ID,
				startsAt: new Date("2026-12-22T07:00:00.000Z"),
				endsAt: new Date("2026-12-22T08:00:00.000Z"),
				status: "planned",
				reason: "Контрольный осмотр зуба 36",
			});
			await tx.insert(patientInvoices).values({
				id: INVOICE_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				status: "issued",
				totalPriceKopecks: 1500000n,
			});
			await tx.insert(payments).values({
				id: PAYMENT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				invoiceId: INVOICE_ID,
				amountKopecks: 500000n,
				method: "card",
				status: "paid",
			});
			await tx.insert(labOrders).values({
				id: LAB_ORDER_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				laboratoryName: "ТестЛаб",
				orderNumber: "LAB-N10-001",
				secureToken: "tok-n10-lab-001",
				toothFdi: "36",
				material: "Циркониевая коронка",
				status: "in_progress",
				labCostKopecks: 800000n,
			});
			await tx.insert(inventoryItems).values({
				id: INV_ITEM_ID,
				organizationId: ORG_ID,
				name: "Композит A2 (тест)",
				category: "therapy",
				currentQty: "1",
				minQty: "5",
				unit: "шт",
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. builds split prompt with full uiContext while keeping staticPrefix byte-identical", () => {
		const basePrompt = buildSplitAgentSystemPrompt("web_browser", {
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			userRole: "doctor",
			clinicMode: "solo_doctor",
			clinicTimezone: "Europe/Samara",
			uiContext: {
				view: "Odontogram",
				viewLabel: "Одонтограмма",
				todayDateKey: todayIso,
				patientBirthDate: "1988-05-14",
				activeDoctor: "Д-р Смирнов Алексей",
				toothFormula: { "36": "caries", "16": "filling" },
				diagnosesByTooth: { "36": "K02.1 Кариес дентина" },
				clinicalEmkContext: {
					complaints: "Боль от холодного в 36",
					diagnosis: "K02.1",
					treatmentPlan: "Пломбирование",
				},
				todayScheduleSummary: "Сегодня (2026-12-22): 1 запись.",
			},
			patientAllergies: ["Пенициллин"],
		});

		const otherScreenPrompt = buildSplitAgentSystemPrompt("web_browser", {
			organizationId: ORG_ID,
			userRole: "senior_admin",
			clinicMode: "small_clinic",
			clinicTimezone: "Asia/Almaty",
			uiContext: {
				view: "Finance",
				viewLabel: "Финансы",
				todayDateKey: "2026-12-23",
			},
		});

		assert.equal(basePrompt.staticPrefix, otherScreenPrompt.staticPrefix);
		assert.ok(basePrompt.staticPrefix.includes("patient_search"));
		assert.ok(basePrompt.staticPrefix.includes("get_schedule_overview"));
		assert.ok(basePrompt.staticPrefix.includes("get_patient_billing_and_debts"));
		assert.ok(basePrompt.staticPrefix.includes("navigate_crm_ui"));

		assert.ok(basePrompt.dynamicContext.includes("Одонтограмма (Odontogram)"));
		assert.ok(basePrompt.dynamicContext.includes("Europe/Samara"));
		assert.ok(basePrompt.dynamicContext.includes("соло-врач"));
		assert.ok(basePrompt.dynamicContext.includes("1988-05-14"));
		assert.ok(basePrompt.dynamicContext.includes("36:caries"));
		assert.ok(basePrompt.dynamicContext.includes("Боль от холодного в 36"));
		assert.ok(basePrompt.dynamicContext.includes("Сегодня (2026-12-22): 1 запись."));
		assert.ok(basePrompt.dynamicContext.includes("Пенициллин"));
	});

	it("2. executes a real multi-step ReAct chain across PG18 read tools + live UI navigation", async () => {
		const scriptedClient = new ScriptedAgentRouterClient([
			{
				id: "r1",
				object: "chat.completion",
				created: 1766386800,
				model: "synthetic-llm",
				choices: [
					{
						index: 0,
						message: {
							role: "assistant",
							content: null,
							tool_calls: [
								{
									id: "tc-search",
									type: "function",
									function: {
										name: "patient_search",
										arguments: JSON.stringify({ query: "Ковалёв" }),
									},
								},
							],
						},
						finish_reason: "tool_calls",
					},
				],
			},
			{
				id: "r2",
				object: "chat.completion",
				created: 1766386800,
				model: "synthetic-llm",
				choices: [
					{
						index: 0,
						message: {
							role: "assistant",
							content: null,
							tool_calls: [
								{
									id: "tc-emk",
									type: "function",
									function: {
										name: "get_patient_emr_and_odontogram",
										arguments: JSON.stringify({ patientId: PATIENT_ID }),
									},
								},
								{
									id: "tc-sched",
									type: "function",
									function: {
										name: "get_schedule_overview",
										arguments: JSON.stringify({ date: todayIso, daysAhead: 1 }),
									},
								},
							],
						},
						finish_reason: "tool_calls",
					},
				],
			},
			{
				id: "r3",
				object: "chat.completion",
				created: 1766386800,
				model: "synthetic-llm",
				choices: [
					{
						index: 0,
						message: {
							role: "assistant",
							content: null,
							tool_calls: [
								{
									id: "tc-bill",
									type: "function",
									function: {
										name: "get_patient_billing_and_debts",
										arguments: JSON.stringify({ patientId: PATIENT_ID }),
									},
								},
								{
									id: "tc-ops",
									type: "function",
									function: {
										name: "get_clinic_operations_snapshot",
										arguments: JSON.stringify({}),
									},
								},
							],
						},
						finish_reason: "tool_calls",
					},
				],
			},
			{
				id: "r4",
				object: "chat.completion",
				created: 1766386800,
				model: "synthetic-llm",
				choices: [
					{
						index: 0,
						message: {
							role: "assistant",
							content: null,
							tool_calls: [
								{
									id: "tc-nav",
									type: "function",
									function: {
										name: "navigate_crm_ui",
										arguments: JSON.stringify({
											targetView: "finance",
											patientQuery: "Ковалёв",
											openSurface: "cashbox",
										}),
									},
								},
							],
						},
						finish_reason: "tool_calls",
					},
				],
			},
			{
				id: "r5",
				object: "chat.completion",
				created: 1766386800,
				model: "synthetic-llm",
				choices: [
					{
						index: 0,
						message: {
							role: "assistant",
							content: "Карта Ковалёва найдена, долг 10 000 ₽, открыта касса.",
						},
						finish_reason: "stop",
					},
				],
			},
		]);

		const events: string[] = [];
		const harnessRes = await runAgentHarness({
			messages: [{ role: "user", content: "Найди Ковалёва, проверь карту, расписание, долг и сводку клиники, затем открой кассу" }],
			context: {
				organizationId: ORG_ID,
				userId: DOCTOR_ID,
				doctorId: DOCTOR_ID,
				userRole: "owner",
				clinicMode: "small_clinic",
				clinicTimezone: "Europe/Samara",
				runtimeMode: "web_browser",
			},
			runtimeMode: "web_browser",
			interactionMode: "agent",
			trustLevel: "balanced",
			client: scriptedClient,
			maxIterations: 6,
			onEvent: (ev) => {
				events.push(ev.type);
			},
		});

		assert.ok(harnessRes.toolCalls.length >= 6);
		const billingCall = harnessRes.toolCalls.find((tc) => tc.tool === "get_patient_billing_and_debts");
		assert.ok(billingCall && isPlainRecord(billingCall.result));
		assert.equal(billingCall.result.balanceDueKopecks, "1000000");

		const opsCall = harnessRes.toolCalls.find((tc) => tc.tool === "get_clinic_operations_snapshot");
		assert.ok(opsCall && isPlainRecord(opsCall.result));
		assert.ok(Array.isArray(opsCall.result.labOrders) && opsCall.result.labOrders.length >= 1);
		assert.ok(Array.isArray(opsCall.result.lowStockItems) && opsCall.result.lowStockItems.length >= 1);

		const emkCall = harnessRes.toolCalls.find((tc) => tc.tool === "get_patient_emr_and_odontogram");
		assert.ok(emkCall && isPlainRecord(emkCall.result));
		assert.ok(Array.isArray(emkCall.result.openInvoices) && emkCall.result.openInvoices.length >= 1);

		const navCall = harnessRes.toolCalls.find((tc) => tc.tool === "navigate_crm_ui");
		assert.ok(navCall && isPlainRecord(navCall.result));
		assert.equal(navCall.result.uiAction, "navigate_crm_ui");
		assert.equal(navCall.result.targetView, "finance");
		assert.equal(navCall.result.patientId, PATIENT_ID);
		assert.equal(navCall.result.openSurface, "cashbox");
		assert.ok(events.includes("tool_start") && events.includes("tool_end") && events.includes("done"));

		// Mandate 8n: non-solo doctor in team clinic MUST be denied patient billing
		const doctorBillingDenied = await executeDentalTool(
			"get_patient_billing_and_debts",
			{ patientId: PATIENT_ID },
			{
				organizationId: ORG_ID,
				userId: DOCTOR_ID,
				doctorId: DOCTOR_ID,
				userRole: "doctor",
				clinicMode: "small_clinic",
				runtimeMode: "web_browser",
			},
		);
		assert.ok(isPlainRecord(doctorBillingDenied));
		assert.equal(doctorBillingDenied.success, false);
		assert.equal(doctorBillingDenied.code, "FORBIDDEN_ROLE");
	});

	it("3. enforces 2-phase guard and writes real PG18 mutations for appointment update and follow-up task", async () => {
		const noRoleCtx: DentalToolContext = {
			organizationId: ORG_ID,
			userId: DOCTOR_ID,
			doctorId: DOCTOR_ID,
			patientId: PATIENT_ID,
			runtimeMode: "web_browser",
			requireConfirmation: true,
		};
		const apptNoRole = await executeDentalTool(
			"update_appointment_status_or_reschedule",
			{ appointmentId: APPOINTMENT_ID, status: "confirmed", confirmed: true },
			noRoleCtx,
		);
		assert.ok(isPlainRecord(apptNoRole));
		assert.equal(apptNoRole.success, false);
		assert.equal(apptNoRole.code, "FORBIDDEN_ROLE");

		const ctx: DentalToolContext = {
			organizationId: ORG_ID,
			userId: DOCTOR_ID,
			doctorId: DOCTOR_ID,
			userRole: "doctor",
			clinicMode: "small_clinic",
			patientId: PATIENT_ID,
			runtimeMode: "web_browser",
			requireConfirmation: true,
		};

		const apptGuard = await executeDentalTool(
			"update_appointment_status_or_reschedule",
			{ appointmentId: APPOINTMENT_ID, status: "confirmed", confirmed: false },
			ctx,
		);
		assert.ok(isPlainRecord(apptGuard));
		assert.equal(apptGuard.success, false);
		assert.equal(apptGuard.status, "confirmation_required");

		const apptUpdated = await executeDentalTool(
			"update_appointment_status_or_reschedule",
			{ appointmentId: APPOINTMENT_ID, status: "confirmed", comment: "Подтверждено ассистентом", confirmed: true },
			ctx,
		);
		assert.ok(isPlainRecord(apptUpdated));
		assert.equal(apptUpdated.success, true);
		assert.equal(apptUpdated.status, "confirmed");

		const [dbAppt] = await withTenantWriteCtx(ORG_ID, (tx) =>
			tx
				.select({ status: appointments.status, comment: appointments.comment })
				.from(appointments)
				.where(and(eq(appointments.id, APPOINTMENT_ID), eq(appointments.organizationId, ORG_ID)))
				.limit(1),
		);
		assert.equal(dbAppt?.status, "confirmed");
		assert.equal(dbAppt?.comment, "Подтверждено ассистентом");

		// Non-solo doctor in team clinic lacks communications.write (fail-closed)
		const docTaskDenied = await executeDentalTool(
			"create_clinic_follow_up_task",
			{
				title: "Контрольный звонок после осмотра",
				body: "Уточнить самочувствие через 24 часа",
				channel: "phone",
				intent: "recall",
				confirmed: true,
			},
			ctx,
		);
		assert.ok(isPlainRecord(docTaskDenied));
		assert.equal(docTaskDenied.success, false);
		assert.equal(docTaskDenied.code, "FORBIDDEN_ROLE");

		const staffTaskCtx: DentalToolContext = {
			...ctx,
			userRole: "owner",
		};
		const taskGuard = await executeDentalTool(
			"create_clinic_follow_up_task",
			{
				title: "Контрольный звонок после осмотра",
				body: "Уточнить самочувствие через 24 часа",
				channel: "phone",
				intent: "recall",
				confirmed: false,
			},
			staffTaskCtx,
		);
		assert.ok(isPlainRecord(taskGuard));
		assert.equal(taskGuard.success, false);
		assert.equal(taskGuard.status, "confirmation_required");

		const taskCreated = await executeDentalTool(
			"create_clinic_follow_up_task",
			{
				title: "Контрольный звонок после осмотра",
				body: "Уточнить самочувствие через 24 часа",
				channel: "phone",
				intent: "recall",
				confirmed: true,
			},
			staffTaskCtx,
		);
		assert.ok(isPlainRecord(taskCreated));
		assert.equal(taskCreated.success, true);
		const createdTaskId = typeof taskCreated.taskId === "string" ? taskCreated.taskId : "";
		assert.ok(createdTaskId.length > 0);

		const [dbTask] = await withTenantWriteCtx(ORG_ID, (tx) =>
			tx
				.select({ id: communicationTasks.id, title: communicationTasks.title })
				.from(communicationTasks)
				.where(and(eq(communicationTasks.id, createdTaskId), eq(communicationTasks.organizationId, ORG_ID)))
				.limit(1),
		);
		assert.equal(dbTask?.title, "Контрольный звонок после осмотра");
	});

	it("4. blocks desktop tools and desktop_stdio MCP fail-closed in web_browser and android_capacitor", async () => {
		assert.equal(DESKTOP_DENIED_RESPONSE.code, "DESKTOP_DENIED");
		assert.equal(DESKTOP_DENIED_RESPONSE.availableInWeb, false);
		assert.equal(DESKTOP_DENIED_RESPONSE.availableInAndroid, false);

		for (const mode of ["web_browser", "android_capacitor"] as const) {
			const dispatcher = new ToolDispatcher(
				{ organizationId: ORG_ID, userId: DOCTOR_ID, runtimeMode: mode },
				false,
				undefined,
				"autonomous",
			);
			const res = await dispatcher.dispatchToolCall({
				id: `deny-${mode}`,
				type: "function",
				function: {
					name: "run_workstation_command",
					arguments: JSON.stringify({ commandLine: "echo hi" }),
				},
			});
			assert.ok(isPlainRecord(res.result));
			assert.equal(res.result.success, false);
			assert.equal(res.result.code, "DESKTOP_DENIED");

			const mcpSpec = {
				organizationId: ORG_ID,
				slug: "local-test-mcp",
				transportType: "desktop_stdio" as const,
				workstationId: "ws-1",
				endpointUrl: null,
				command: "node",
				args: ["-e", "process.exit(0)"],
				envSecretKeys: [],
				allowedEgressHosts: [],
				binarySha256: null,
				isPrivateLanAllowed: false,
				runtimeMode: mode,
			};

			await assert.rejects(
				() => discoverMcpServerCapabilities(mcpSpec),
				(err: unknown) =>
					err instanceof McpSecurityError && err.statusCode === 403 && err.code === "DESKTOP_DENIED",
			);
			await assert.rejects(
				() => callMcpServerTool(mcpSpec, "ping", {}),
				(err: unknown) =>
					err instanceof McpSecurityError && err.statusCode === 403 && err.code === "DESKTOP_DENIED",
			);
		}
	});

	it("5. caps runaway stdout output at 512 KB in executeCommandWithTimeout", async () => {
		const cmd = 'node -e "process.stdout.write(\'A\'.repeat(700000))"';
		const outcome = await executeCommandWithTimeout(cmd, process.cwd(), 5000);
		assert.equal(outcome.status, "completed");
		assert.equal(outcome.success, true);
		assert.ok(outcome.stdout.length <= 512 * 1024, `expected <= 524288, got ${outcome.stdout.length}`);
	});
});
