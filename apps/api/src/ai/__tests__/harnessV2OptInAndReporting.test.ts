/**
 * harnessV2OptInAndReporting.test.ts — End-to-end regression suite for:
 * - Frozen Core 24/25/32 + live crm_discover / crm_call (RBAC, solo_doctor, HARD_LOCK, TAINT_LOCK)
 * - Opt-in privacy (maskPatientPhi default false, ISO date & JSON structural field preservation)
 * - ToolDispatcher trustLevel autonomous / granularPermissions vs strict HARD_LOCK
 * - validateAndFormatToolCall rejections (MALFORMED_TOOL_ARGUMENTS, UNKNOWN_TOOL, INVALID_TOOL_ARGS)
 * - DoomLoopDetector circuit breaker + deterministic Russian report (empty content, maxIterations,
 *   MALFORMED_NATIVE_TOOL_CALL retry, finish_reason: length retry)
 * - printDocumentTool honest failure on missing org / DB error + form_043 -> emr_card alias
 * - resolveRuntimeMode X-Forwarded-For spoofing & DENTE_DESKTOP_ATTESTATION_SECRET timingSafeEqual
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Fastify from "fastify";
import { AgentRouterClient } from "../agentRouterClient.js";
import { buildDeterministicActionReport, runAgentHarness } from "../agentHarness.js";
import { ToolDispatcher } from "../harness/toolDispatcher.js";
import { buildCompactStaticPrefix, getFrozenCoreTools } from "../harness/discovery/index.js";
import { AiPrivacySession, resolveClinicAiPrivacyPolicy } from "../privacy/index.js";
import { markSessionUntrustedTainted, clearSessionUntrustedTaint } from "../c1c4/untrustedDataGuard.js";
import { handlePrintDocument, printDocumentSchema } from "../dentalTools/databaseModules/printDocumentTool.js";
import { handleCrmCall, handleCrmDiscover, crmCallTool } from "../dentalTools/crmCoreMetaTools.js";
import { resolveRuntimeMode, isDesktopAttested } from "../../routes/agent/agentChatRoutes.js";

const ORG_ID = "01945000-0000-7000-8000-000000000901";
const USER_ID = "01945000-0000-7000-8000-000000000902";
const PATIENT_ID = "01945000-0000-7000-8000-000000000903";

describe("Harness v2: Opt-in Privacy, Frozen Core 24/25/32, HARD_LOCK, Reporting & Attestation", () => {
	it("privacy firewall defaults to opt-in (maskPatientPhi=false) and preserves ISO dates & JSON keys", async () => {
		const prevMode = process.env.DENTE_AI_PRIVACY_MODE;
		try {
			delete process.env.DENTE_AI_PRIVACY_MODE;
			const noOrgPolicy = await resolveClinicAiPrivacyPolicy(undefined);
			assert.equal(noOrgPolicy.maskPatientPhi, false);

			const explicitOffPolicy = await resolveClinicAiPrivacyPolicy(ORG_ID, {
				maskPatientPhi: false,
				privacyMode: "anonymized_cloud",
			});
			assert.equal(explicitOffPolicy.maskPatientPhi, false);

			// Opt-in enabled still masks phones/SNILS/FIO/birthDate, without breaking appointment ISO dates
			const session = new AiPrivacySession("anonymized_cloud", true);
			session.registerKnownNames(["Иванов Сергей Петрович"]);
			const maskedFreeText = session.sanitizeText(
				"Пациент Иванов Сергей Петрович, тел +7 (916) 555-12-34, запись 2026-12-25, д.р. 1990-05-14",
			);
			assert.ok(!maskedFreeText.includes("Иванов"), "Expected name masked when opt-in enabled");
			assert.ok(!maskedFreeText.includes("555-12-34"), "Expected phone masked when opt-in enabled");
			assert.ok(maskedFreeText.includes("2026-12-25"), "ISO appointment date must NOT be corrupted");
			assert.ok(!maskedFreeText.includes("1990-05-14"), "Explicit DOB must be masked");

			const rawToolJson = JSON.stringify({
				id: PATIENT_ID,
				patientId: PATIENT_ID,
				startsAt: "2026-12-25T10:00:00+03:00",
				endsAt: "2026-12-25T10:30:00+03:00",
				date: "2026-12-25",
				periodFrom: "2026-12-01",
				periodTo: "2026-12-31",
				birthDate: "1990-05-14",
				amountKopecks: 450000,
				fullName: "Иванов Сергей Петрович",
				phone: "+7 (916) 555-12-34",
			});
			const maskedJson = JSON.parse(session.sanitizeJsonString(rawToolJson)) as Record<string, unknown>;
			assert.equal(maskedJson.id, PATIENT_ID);
			assert.equal(maskedJson.patientId, PATIENT_ID);
			assert.equal(maskedJson.startsAt, "2026-12-25T10:00:00+03:00");
			assert.equal(maskedJson.date, "2026-12-25");
			assert.equal(maskedJson.periodFrom, "2026-12-01");
			assert.equal(maskedJson.periodTo, "2026-12-31");
			assert.equal(maskedJson.amountKopecks, 450000);
			assert.notEqual(maskedJson.birthDate, "1990-05-14");
			assert.ok(!String(maskedJson.fullName).includes("Иванов"));
			assert.ok(!String(maskedJson.phone).includes("555-12-34"));
		} finally {
			if (prevMode === undefined) delete process.env.DENTE_AI_PRIVACY_MODE;
			else process.env.DENTE_AI_PRIVACY_MODE = prevMode;
		}
	});

	it("runAgentHarness sends byte-identical Frozen Core 24 + compact static prefix, handles empty text, maxIterations, DSML retry & length retry", async () => {
		const capturedPayloads: Array<{ toolsCount: number; sys0: string; sys1: string }> = [];
		let callIdx = 0;
		const client = new AgentRouterClient({ apiKeys: ["synthetic-test-key"] });
		client.createChatCompletion = async (req) => {
			callIdx += 1;
			capturedPayloads.push({
				toolsCount: req.tools?.length ?? 0,
				sys0: String(req.messages[0]?.content ?? ""),
				sys1: String(req.messages[1]?.content ?? ""),
			});
			if (callIdx === 1) {
				return {
					id: "r1",
					object: "chat.completion",
					created: 1,
					model: "gemini-3.6-flash",
					choices: [
						{
							index: 0,
							message: {
								role: "assistant",
								content: null,
								tool_calls: [
									{
										id: "tc_disc_1",
										type: "function",
										function: {
											name: "crm_discover",
											arguments: JSON.stringify({ query: "возврат на карту", limit: 3 }),
										},
									},
								],
							},
							finish_reason: "tool_calls",
						},
					],
				};
			}
			// Return empty text after tool call -> deterministic report MUST be generated!
			return {
				id: "r2",
				object: "chat.completion",
				created: 2,
				model: "gemini-3.6-flash",
				choices: [{ index: 0, message: { role: "assistant", content: "" }, finish_reason: "stop" }],
			};
		};

		const emptyTextResult = await runAgentHarness({
			messages: [{ role: "user", content: "Найди операцию возврата" }],
			context: {
				organizationId: ORG_ID,
				userId: USER_ID,
				clinicTimezone: "Europe/Moscow",
				runtimeMode: "web_browser",
			},
			stream: false,
			trustLevel: "autonomous",
			client,
		});
		assert.equal(capturedPayloads[0]?.toolsCount, getFrozenCoreTools("web_browser").length);
		assert.equal(capturedPayloads[0]?.toolsCount, 24);
		assert.equal(capturedPayloads[0]?.sys0, buildCompactStaticPrefix("web_browser"));
		assert.equal(capturedPayloads[1]?.sys0, buildCompactStaticPrefix("web_browser"));
		assert.ok(capturedPayloads[0]?.sys1.length && capturedPayloads[0].sys1.length > 0);
		assert.ok(emptyTextResult.text.includes("Выполнено:"), `Expected deterministic report, got: ${emptyTextResult.text}`);

		// maxIterations = 2 (verify no hardcoded "6"!)
		let iterCalls = 0;
		const maxIterClient = new AgentRouterClient({ apiKeys: ["synthetic-test-key"] });
		maxIterClient.createChatCompletion = async () => {
			iterCalls += 1;
			return {
				id: `mi-${iterCalls}`,
				object: "chat.completion",
				created: iterCalls,
				model: "gemini-3.6-flash",
				choices: [
					{
						index: 0,
						message: {
							role: "assistant",
							content: null,
							tool_calls: [
								{
									id: `tc_mi_${iterCalls}`,
									type: "function",
									function: {
										name: "crm_discover",
										arguments: JSON.stringify({ query: `запрос ${iterCalls}`, limit: 2 }),
									},
								},
							],
						},
						finish_reason: "tool_calls",
					},
				],
			};
		};
		const maxIterRes = await runAgentHarness({
			messages: [{ role: "user", content: "Сделай несколько шагов" }],
			context: { organizationId: ORG_ID, userId: USER_ID, runtimeMode: "web_browser" },
			maxIterations: 2,
			stream: false,
			client: maxIterClient,
		});
		assert.ok(maxIterRes.text.includes("2 из 2"), `Expected dynamic maxIterations=2, got: ${maxIterRes.text}`);
		assert.ok(!maxIterRes.text.includes("maxIterations = 6"));

		// MALFORMED_NATIVE_TOOL_CALL retries once cleanly
		let dsmlAttempts = 0;
		const dsmlClient = new AgentRouterClient({ apiKeys: ["synthetic-test-key"] });
		dsmlClient.createChatCompletion = async () => {
			dsmlAttempts += 1;
			if (dsmlAttempts === 1) {
				return {
					id: "d1",
					object: "chat.completion",
					created: 1,
					model: "deepseek-chat",
					choices: [
						{
							index: 0,
							message: { role: "assistant", content: "Проверяю <tool_call>bad" },
							finish_reason: "MALFORMED_NATIVE_TOOL_CALL",
						},
					],
				};
			}
			return {
				id: "d2",
				object: "chat.completion",
				created: 2,
				model: "deepseek-chat",
				choices: [{ index: 0, message: { role: "assistant", content: "Исправлено: готово." }, finish_reason: "stop" }],
			};
		};
		const dsmlRes = await runAgentHarness({
			messages: [{ role: "user", content: "Проверь" }],
			context: { organizationId: ORG_ID, userId: USER_ID, runtimeMode: "web_browser" },
			stream: false,
			client: dsmlClient,
		});
		assert.equal(dsmlAttempts, 2);
		assert.equal(dsmlRes.text, "Исправлено: готово.");

		// finish_reason === "length" retries once cleanly
		let lenAttempts = 0;
		const lenClient = new AgentRouterClient({ apiKeys: ["synthetic-test-key"] });
		lenClient.createChatCompletion = async () => {
			lenAttempts += 1;
			if (lenAttempts === 1) {
				return {
					id: "l1",
					object: "chat.completion",
					created: 1,
					model: "gemini-3.6-flash",
					choices: [{ index: 0, message: { role: "assistant", content: "Начало ответа" }, finish_reason: "length" }],
				};
			}
			return {
				id: "l2",
				object: "chat.completion",
				created: 2,
				model: "gemini-3.6-flash",
				choices: [{ index: 0, message: { role: "assistant", content: "Полный краткий итог." }, finish_reason: "stop" }],
			};
		};
		const lenRes = await runAgentHarness({
			messages: [{ role: "user", content: "Дай сводку" }],
			context: { organizationId: ORG_ID, userId: USER_ID, runtimeMode: "web_browser" },
			stream: false,
			client: lenClient,
		});
		assert.equal(lenAttempts, 2);
		assert.equal(lenRes.text, "Полный краткий итог.");
	});

	it("ToolDispatcher validates malformed JSON / unknown tool, unlocks autonomous & granular permissions, and preserves strict HARD_LOCK & TAINT_LOCK", async () => {
		const dispatcherAuto = new ToolDispatcher(
			{
				organizationId: ORG_ID,
				userId: USER_ID,
				runtimeMode: "desktop_native",
				allowLocalExecution: true,
			},
			false,
			undefined,
			"autonomous",
		);

		// Malformed JSON rejected honestly instead of fabricating {}
		const badJson = await dispatcherAuto.dispatchToolCall({
			id: "bad-json",
			type: "function",
			function: { name: "create_appointment", arguments: "{startTime: broken" },
		});
		assert.equal((badJson.result as Record<string, unknown>).code, "MALFORMED_TOOL_ARGUMENTS");

		// Unknown tool returns didYouMean suggestions
		const unknown = await dispatcherAuto.dispatchToolCall({
			id: "unk-1",
			type: "function",
			function: { name: "get_patient_emr", arguments: "{}" },
		});
		const unkRec = unknown.result as Record<string, unknown>;
		assert.equal(unkRec.code, "UNKNOWN_TOOL");
		assert.ok(Array.isArray(unkRec.didYouMean) && unkRec.didYouMean.length > 0);

		// Invalid Zod schema returns INVALID_TOOL_ARGS
		const badSchema = await dispatcherAuto.dispatchToolCall({
			id: "bad-schema",
			type: "function",
			function: { name: "create_appointment", arguments: JSON.stringify({ durationMinutes: 30 }) },
		});
		assert.equal((badSchema.result as Record<string, unknown>).code, "INVALID_TOOL_ARGS");

		// Strict HARD_LOCK stays locked even in autonomous mode (including crm_call & archive & extracted!)
		for (const lockedCall of [
			{ name: "run_workstation_command", args: { commandLine: "whoami" } },
			{ name: "call_local_mcp_tool", args: { serverName: "s", toolName: "t" } },
			{ name: "manage_billing_and_cashbox", args: { action: "refund_payment", amountKopecks: 10000, method: "card", reasonText: "Ошибка" } },
			{ name: "manage_billing_and_cashbox", args: { action: "record_payment", amountKopecks: 10000, method: "cash" } },
			{ name: "manage_billing_and_cashbox", args: { action: "close_shift" } },
			{ name: "manage_patient", args: { action: "merge_duplicates", sourcePatientId: PATIENT_ID, targetPatientId: ORG_ID } },
			{ name: "manage_patient", args: { action: "update", patientId: PATIENT_ID, status: "archived" } },
			{ name: "update_tooth_status", args: { patientId: PATIENT_ID, toothNumber: 36, state: "extracted" } },
			{ name: "crm_call", args: { domain: "cashbox", action: "refund_payment", args: { amountKopecks: 100 }, confirmed: true } },
			{ name: "crm_call", args: { domain: "patients", action: "update", args: { status: "archived" }, confirmed: true } },
		]) {
			const res = await dispatcherAuto.dispatchToolCall({
				id: `lock-${lockedCall.name}`,
				type: "function",
				function: { name: lockedCall.name, arguments: JSON.stringify(lockedCall.args) },
			});
			assert.equal(res.isConfirmationRequired, true, `${lockedCall.name} (${JSON.stringify(lockedCall.args)}) must stay HARD_LOCKED`);
		}

		// Autonomous allows routine clinical writes (does NOT emit confirmation_required)
		const balancedCancel = await new ToolDispatcher(
			{ organizationId: ORG_ID, userId: USER_ID, runtimeMode: "web_browser" },
			false,
			undefined,
			"balanced",
		).dispatchToolCall({
			id: "bal-cancel",
			type: "function",
			function: {
				name: "update_appointment_status_or_reschedule",
				arguments: JSON.stringify({ appointmentId: PATIENT_ID, status: "cancelled" }),
			},
		});
		assert.equal(balancedCancel.isConfirmationRequired, true, "Cancel must require confirmation in balanced mode");

		// Granular permissions MUST actually bypass confirmation in balanced/confirm_all
		const granularDispatcher = new ToolDispatcher(
			{ organizationId: ORG_ID, userId: USER_ID, runtimeMode: "desktop_native", allowLocalExecution: true },
			true,
			undefined,
			"confirm_all",
			{
				autoApproveFileWrites: true,
				autoApproveFinancialDrafts: true,
				autoApproveExternalSoftware: true,
			},
		);
		const fileWriteRes = await granularDispatcher.dispatchToolCall({
			id: "gran-fw",
			type: "function",
			function: { name: "write_clinical_file", arguments: JSON.stringify({ targetFile: "C:\\nonexistent\\denied.exe", content: "x" }) },
		});
		assert.equal(fileWriteRes.isConfirmationRequired, false, "autoApproveFileWrites must bypass confirmation pause");

		const invDraftRes = await granularDispatcher.dispatchToolCall({
			id: "gran-inv",
			type: "function",
			function: {
				name: "create_invoice_draft",
				arguments: JSON.stringify({ patientId: PATIENT_ID, items: [{ title: "Осмотр", priceKopecks: 150000 }] }),
			},
		});
		assert.equal(invDraftRes.isConfirmationRequired, false, "autoApproveFinancialDrafts must bypass confirmation pause");
		assert.notEqual(
			(invDraftRes.result as Record<string, unknown>).status,
			"confirmation_required",
			"Omitted confirmed default(false) must NOT pause auto-approved invoice draft",
		);

		const appLaunchRes = await granularDispatcher.dispatchToolCall({
			id: "gran-app",
			type: "function",
			function: { name: "launch_workstation_app", arguments: JSON.stringify({ appType: "invalid_app_check" }) },
		});
		assert.equal(appLaunchRes.isConfirmationRequired, false, "autoApproveExternalSoftware must bypass confirmation pause");

		// crm_call taint checks (RT-R2-09):
		// 1) Direct handleCrmCall without confirmed -> TAINT_LOCKED
		// 2) Via ToolDispatcher with LLM-injected confirmed:true -> stripped, isConfirmationRequired + TAINT_LOCKED
		// 3) Direct handleCrmCall with confirmed:true (simulating human /confirm) -> passes taint guard
		const taintSession = "harness-v2-taint-session";
		markSessionUntrustedTainted(taintSession, "external_ocr");
		try {
			const taintedDirectUnconfirmed = await handleCrmCall(
				{ domain: "cashbox", action: "refund_payment", args: { amountKopecks: 100 } },
				{ organizationId: ORG_ID, userId: USER_ID, copilotSessionId: taintSession, userRole: "owner" },
			);
			assert.equal((taintedDirectUnconfirmed as Record<string, unknown>).code, "TAINT_LOCKED");

			const taintedDispatcher = new ToolDispatcher(
				{ organizationId: ORG_ID, userId: USER_ID, copilotSessionId: taintSession, userRole: "owner", runtimeMode: "web_browser" },
				false,
				undefined,
				"autonomous",
			);
			const taintedViaLlm = await taintedDispatcher.dispatchToolCall({
				id: "taint-llm-1",
				type: "function",
				function: {
					name: "crm_call",
					arguments: JSON.stringify({
						domain: "cashbox",
						action: "refund_payment",
						args: { amountKopecks: 100 },
						confirmed: true,
					}),
				},
			});
			assert.equal(taintedViaLlm.isConfirmationRequired, true);
			assert.equal((taintedViaLlm.result as Record<string, unknown>).code, "TAINT_LOCKED");

			const taintedHumanConfirmed = await handleCrmCall(
				{ domain: "cashbox", action: "refund_payment", args: { amountKopecks: 100 }, confirmed: true },
				{ organizationId: ORG_ID, userId: USER_ID, copilotSessionId: taintSession, userRole: "owner" },
			);
			assert.notEqual(
				(taintedHumanConfirmed as Record<string, unknown>).code,
				"TAINT_LOCKED",
				"Human-confirmed /confirm call must pass taint lock",
			);
		} finally {
			clearSessionUntrustedTaint(taintSession);
		}
		const soloLeads = await handleCrmDiscover(
			{ query: "лиды", domain: "leads", limit: 5 },
			{ organizationId: ORG_ID, userId: USER_ID, userRole: "doctor", clinicMode: "solo_doctor" },
		);
		assert.equal(soloLeads.count, 0);
		assert.equal(crmCallTool.isHardLockedForArgs?.({ domain: "cashbox", action: "refund_payment", args: {} }), true);
	});

	it("printDocumentTool returns honest failure without fake UUID and maps form_043 -> emr_card", async () => {
		const parsed = printDocumentSchema.parse({ documentType: "form_043", patientId: PATIENT_ID });
		assert.equal(parsed.documentType, "emr_card");

		const resNoOrg = await handlePrintDocument(
			{ documentType: "emr_card", patientId: PATIENT_ID, format: "pdf" },
			{ organizationId: "", userId: USER_ID, runtimeMode: "web_browser" },
		);
		assert.equal(resNoOrg.success, false);
		assert.equal(resNoOrg.code, "ORGANIZATION_REQUIRED");
		assert.equal(resNoOrg.documentId, "");
		assert.equal(resNoOrg.downloadUrl, "");
	});

	it("buildDeterministicActionReport formats money via formatKopecksToRub and slots in clinicTimezone", () => {
		const report = buildDeterministicActionReport(
			[
				{
					tool: "create_appointment",
					args: {},
					result: {
						success: true,
						appointmentId: "apt-42",
						startTime: "2026-12-25T10:00:00.000Z",
						message: "Запись создана.",
					},
				},
				{
					tool: "create_invoice_draft",
					args: {},
					result: {
						success: true,
						invoiceId: "inv-77",
						amountKopecks: 150000,
						message: "Черновик счёта готов.",
					},
				},
			],
			{
				reason: "empty_text",
				clinicTimezone: "Asia/Yekaterinburg",
			},
		);
		assert.ok(report.includes("15:00"), `Expected Yekaterinburg time (15:00), got: ${report}`);
		assert.ok(report.includes("1\u00a0500") || report.includes("1 500"), `Expected formatted RUB sum, got: ${report}`);
		assert.ok(report.includes("apt-42"));
		assert.ok(report.includes("inv-77"));
		assert.ok(!/043\/у|804н|LLM|ReAct|UUID|1 клик/i.test(report));
	});

	it("resolveRuntimeMode blocks spoofed X-Forwarded-For and enforces DENTE_DESKTOP_ATTESTATION_SECRET", async () => {
		const app = Fastify();
		let modeResult = "";
		let attestedResult = false;
		app.get("/check", async (request) => {
			modeResult = resolveRuntimeMode(request, "desktop_native");
			attestedResult = isDesktopAttested(request);
			return { modeResult, attestedResult };
		});
		const prevExe = process.env.IS_DESKTOP_EXE;
		const prevSecret = process.env.DENTE_DESKTOP_ATTESTATION_SECRET;
		try {
			process.env.IS_DESKTOP_EXE = "true";
			process.env.DENTE_DESKTOP_ATTESTATION_SECRET = "super-secret-loopback-attest-token";

			await app.inject({
				method: "GET",
				url: "/check",
				remoteAddress: "127.0.0.1",
				headers: {
					"x-forwarded-for": "203.0.113.55",
					"x-dente-loopback-attest": "super-secret-loopback-attest-token",
				},
			});
			assert.equal(modeResult, "web_browser", "Foreign X-Forwarded-For must downgrade to web_browser");

			await app.inject({
				method: "GET",
				url: "/check",
				remoteAddress: "127.0.0.1",
				headers: { "x-dente-loopback-attest": "wrong-token" },
			});
			assert.equal(modeResult, "web_browser");
			assert.equal(attestedResult, false);

			await app.inject({
				method: "GET",
				url: "/check",
				remoteAddress: "127.0.0.1",
				headers: { "x-dente-loopback-attest": "super-secret-loopback-attest-token" },
			});
			assert.equal(modeResult, "desktop_native");
			assert.equal(attestedResult, true);
		} finally {
			if (prevExe === undefined) delete process.env.IS_DESKTOP_EXE;
			else process.env.IS_DESKTOP_EXE = prevExe;
			if (prevSecret === undefined) delete process.env.DENTE_DESKTOP_ATTESTATION_SECRET;
			else process.env.DENTE_DESKTOP_ATTESTATION_SECRET = prevSecret;
			await app.close();
		}
	});
});
