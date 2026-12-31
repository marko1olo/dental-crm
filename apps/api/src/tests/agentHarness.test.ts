/**
 * agentHarness.test.ts — Comprehensive Integration & Red Team Test Suite
 * for Autonomous Clinical Dental Agent ReAct Harness & Fastify Routes.
 *
 * Verifies:
 * 1. Full ReAct Loop: tool calling (check_somatic_risks_and_contraindications) -> execution -> final answer
 * 2. Infinite Loop Guard: hard termination at maxIterations with safe clinical summary
 * 3. SSE Event Emission: reasoning, tool_start, tool_end, token, done sequence
 * 4. Resilient Error Handling & Secret Scrubbing: 402/429 maskApiKey protection
 * 5. RuntimeMode Differentiation: web_browser vs desktop_native workstation tools
 * 6. Fastify Endpoints: GET /api/agent/tools & POST /api/agent/chat (SSE + JSON)
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import Fastify from "fastify";
import { organizations, users } from "../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import {
	runAgentHarness,
	buildAgentSystemPrompt,
	type AgentHarnessEvent,
} from "../ai/agentHarness.js";
import {
	dentalToolsRegistry,
	getDentalTools,
	executeDentalTool,
} from "../ai/dentalTools.js";
import {
	AgentRouterClient,
	type AgentRouterChatParams,
	type AgentRouterChatResponse,
} from "../ai/agentRouterClient.js";
import { registerAgentRoutes } from "../routes/agentRoutes.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { signToken } from "../utils/cryptoHelper.js";

describe("Autonomous Dental Agent ReAct Harness & Routes", () => {
	const testOrgId = fixtureUuid("agentHarnessRoutes", 1);
	const testDoctorId = fixtureUuid("agentHarnessRoutes", 2);
	let validClinicToken: string;
	let validStaffToken: string;

	before(async () => {
		await purgeFixtureOrganizations([testOrgId]);
		await withFixtureTenant(testOrgId, async (tx) => {
			await tx.insert(organizations).values({
				id: testOrgId,
				name: "Клиника Агент-Харнесс",
			});
			await tx.insert(users).values({
				id: testDoctorId,
				organizationId: testOrgId,
				fullName: "Доктор Агент Х.Х.",
				role: "doctor",
				isActive: true,
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([testOrgId]);
	});

	beforeEach(() => {
		validClinicToken = signToken(
			{
				organizationId: testOrgId,
				role: "clinic",
			},
			authTokenSecret(),
			3600,
		);
		validStaffToken = signToken(
			{
				organizationId: testOrgId,
				userId: testDoctorId,
				role: "doctor",
			},
			authTokenSecret(),
			3600,
		);
	});

	// ─── 1. RUNTIMEMODE & DENTAL TOOLS TESTS ───────────────────────────────────

	it("1. Dental tools reflect runtimeMode and exclude 8y-removed calculators/somatic screeners", () => {
		const webTools = getDentalTools("web_browser");
		const desktopTools = getDentalTools("desktop_native");
		const expectedWebCount = dentalToolsRegistry.filter((e) => e.supportedModes.includes("web_browser")).length;
		const expectedDesktopCount = dentalToolsRegistry.filter((e) => e.supportedModes.includes("desktop_native")).length;

		assert.equal(webTools.length, expectedWebCount);
		assert.equal(desktopTools.length, expectedDesktopCount);
		assert.ok(webTools.length >= 41, "web_browser must expose all clinical + CRM tools");
		assert.ok(desktopTools.length > webTools.length, "desktop_native must expose workstation tools beyond web_browser");

		const webToolNames = webTools.map((t) => t.function.name);
		assert.ok(!webToolNames.includes("calculate_anesthesia"), "8y: calculate_anesthesia removed");
		assert.ok(!webToolNames.includes("check_somatic_risks_and_contraindications"), "8y: check_somatic_risks_and_contraindications removed");
		assert.ok(webToolNames.includes("record_treatment"));
		assert.ok(webToolNames.includes("get_available_slots"));
		assert.ok(webToolNames.includes("generate_clinical_protocol_entry"));
		assert.ok(!webToolNames.includes("open_patient_dropzone_folder"));
		assert.ok(!webToolNames.includes("launch_workstation_app"));

		const desktopToolNames = desktopTools.map((t) => t.function.name);
		assert.ok(desktopToolNames.includes("open_patient_dropzone_folder"));
		assert.ok(desktopToolNames.includes("launch_workstation_app"));
		assert.ok(desktopToolNames.includes("capture_workstation_screen"));
	});

	it("2. Hardware workstation tools reject direct execution in web_browser runtime", async () => {
		const webRes = (await executeDentalTool(
			"open_patient_dropzone_folder",
			{ patientId: "11111111-2222-3333-4444-555555555555" },
			{ organizationId: testOrgId, runtimeMode: "web_browser" },
		)) as { success: boolean; availableInWeb: boolean; error: string };

		assert.equal(webRes.success, false);
		assert.equal(webRes.availableInWeb, false);
		assert.match(webRes.error, /локальной станции врача/);

		const prevExe = process.env.IS_DESKTOP_EXE;
		process.env.IS_DESKTOP_EXE = "true";
		try {
			const nativeRes = (await executeDentalTool(
				"open_patient_dropzone_folder",
				{ patientId: "11111111-2222-3333-4444-555555555555" },
				{ organizationId: testOrgId, runtimeMode: "desktop_native" },
			)) as { success: boolean; dropzonePath: string };

			assert.equal(nativeRes.success, true);
			assert.ok(nativeRes.dropzonePath.length > 0);
		} finally {
			if (prevExe !== undefined) process.env.IS_DESKTOP_EXE = prevExe;
			else delete process.env.IS_DESKTOP_EXE;
		}
	});

	it("3. generate_clinical_protocol_entry succeeds while 8y-removed somatic screener returns TOOL_NOT_FOUND", async () => {
		const removedRes = (await executeDentalTool(
			"check_somatic_risks_and_contraindications",
			{
				conditions: [],
				medications: [],
				allergies: [],
				plannedIntervention: "routine_therapy",
			},
			{ organizationId: testOrgId },
		)) as { success: boolean; code: string };

		assert.equal(removedRes.success, false);
		assert.equal(removedRes.code, "TOOL_NOT_FOUND");

		const protocolRes = (await executeDentalTool(
			"generate_clinical_protocol_entry",
			{
				toothNumber: 36,
				diagnosisMkb: "K02.1",
				complaints: "Кратковременные боли от сладкого",
			},
			{ organizationId: testOrgId },
		)) as { toothNumber: number; diagnosisMkb: string; fullProtocolText: string };

		assert.equal(protocolRes.toothNumber, 36);
		assert.equal(protocolRes.diagnosisMkb, "K02.1");
		assert.ok(protocolRes.fullProtocolText.includes("Медицинская карта приёма"));
		assert.ok(protocolRes.fullProtocolText.includes("Зуб: 36"));
	});

	it("4. System prompt adapts directives according to runtimeMode", () => {
		const webPrompt = buildAgentSystemPrompt("web_browser");
		const desktopPrompt = buildAgentSystemPrompt("desktop_native");

		assert.match(webPrompt, /WEB_BROWSER/);
		assert.match(desktopPrompt, /DESKTOP_NATIVE/);
		assert.match(desktopPrompt, /search_workstation_files/);
		assert.match(desktopPrompt, /desktop_system_status/);
	});

	// ─── 2. REACT HARNESS LOOP TESTS ──────────────────────────────────────────

	it("5. runAgentHarness executes complete ReAct turn: tool calling -> execution -> final answer", async () => {
		let callCount = 0;
		const events: AgentHarnessEvent[] = [];

		// Controlled Mock Client simulating DeepSeek Tool Calling turn
		const mockClient = {
			createChatCompletion: async (params: AgentRouterChatParams): Promise<AgentRouterChatResponse> => {
				callCount++;
				if (callCount === 1) {
					// Turn 1: Model decides to call generate_clinical_protocol_entry
					return {
						id: "test-call-1",
						object: "chat.completion",
						created: 1728000000,
						model: "deepseek-v4-flash",
						choices: [
							{
								index: 0,
								message: {
									role: "assistant",
									content: null,
									reasoning_content: "Оформляем протокол приёма по зубу 36.",
									tool_calls: [
										{
											id: "call_protocol_123",
											type: "function",
											function: {
												name: "generate_clinical_protocol_entry",
												arguments: JSON.stringify({
													toothNumber: 36,
													diagnosisMkb: "K02.1",
													complaints: "Кратковременные боли от сладкого",
												}),
											},
										},
									],
								},
								finish_reason: "tool_calls",
							},
						],
					};
				}

				// Turn 2: Model receives tool output and synthesizes final answer
				return {
					id: "test-call-2",
					object: "chat.completion",
					created: 1728000001,
					model: "deepseek-v4-flash",
					choices: [
						{
							index: 0,
							message: {
								role: "assistant",
								content: "Протокол приёма по зубу 36 сформирован.",
								tool_calls: undefined,
							},
							finish_reason: "stop",
						},
					],
				};
			},
		} as unknown as AgentRouterClient;

		const result = await runAgentHarness({
			messages: [{ role: "user", content: "Сформируй протокол по зубу 36" }],
			context: { organizationId: testOrgId },
			client: mockClient,
			onEvent: (ev) => {
				events.push(ev);
			},
		});

		assert.equal(callCount, 2, "Must perform 2 calls to model");
		assert.equal(result.iterations, 2);
		assert.equal(result.toolCalls.length, 1);
		assert.equal(result.toolCalls[0]?.tool, "generate_clinical_protocol_entry");
		assert.equal((result.toolCalls[0]?.result as { diagnosisMkb?: string })?.diagnosisMkb, "K02.1");
		assert.match(result.text, /Протокол приёма по зубу 36/);

		// Verify event sequence: reasoning -> tool_start -> tool_end -> token -> done
		const eventTypes = events.map((e) => e.type);
		assert.ok(eventTypes.includes("reasoning"));
		assert.ok(eventTypes.includes("tool_start"));
		assert.ok(eventTypes.includes("tool_end"));
		assert.ok(eventTypes.includes("token"));
		assert.ok(eventTypes.includes("done"));
	});

	it("6. ReAct loop terminates safely when maxIterations limit is reached", async () => {
		const teeth = [36, 37, 46, 47, 16];
		let loopStep = 0;
		// Distinct valid tool calls bypass DoomLoopDetector so maxIterations is exercised directly
		const loopingClient = {
			createChatCompletion: async (): Promise<AgentRouterChatResponse> => {
				const toothNumber = teeth[loopStep] ?? 16;
				const callId = `call_inf_${loopStep}`;
				loopStep++;
				return {
					id: `loop-call-${loopStep}`,
					object: "chat.completion",
					created: 1728000000,
					model: "deepseek-v4-flash",
					choices: [
						{
							index: 0,
							message: {
								role: "assistant",
								content: null,
								tool_calls: [
									{
										id: callId,
										type: "function",
										function: {
											name: "generate_clinical_protocol_entry",
											arguments: JSON.stringify({
												toothNumber,
												diagnosisMkb: "K02.1",
												complaints: `Жалобы на кратковременные боли от сладкого в зубе ${toothNumber}`,
											}),
										},
									},
								],
							},
							finish_reason: "tool_calls",
						},
					],
				};
			},
		} as unknown as AgentRouterClient;

		const result = await runAgentHarness({
			messages: [{ role: "user", content: "Зацикленный запрос" }],
			context: { organizationId: testOrgId },
			client: loopingClient,
			maxIterations: 4, // Custom tight bound
		});

		assert.equal(result.iterations, 4, "Must stop strictly at maxIterations");
		assert.equal(result.toolCalls.length, 4);
		assert.match(result.text, /Достигнут лимит шагов \(4 из 4\)/);
	});

	it("7. Network/API errors mask sensitive credentials and emit error event", async () => {
		const rawKey = "sk-6osQfoRXkSyFDuySQOAotuSU74uh75f4gGj69e2zqaVytT3u";
		const failingClient = {
			createChatCompletion: async () => {
				throw new Error(`Connection to AgentRouter failed with key ${rawKey}`);
			},
		} as unknown as AgentRouterClient;

		const capturedEvents: AgentHarnessEvent[] = [];

		await assert.rejects(
			async () => {
				await runAgentHarness({
					messages: [{ role: "user", content: "Тестовая ошибка" }],
					context: { organizationId: testOrgId },
					client: failingClient,
					onEvent: (ev) => {
						capturedEvents.push(ev);
					},
				});
			},
			(err: Error) => {
				// Secret must be masked!
				assert.ok(!err.message.includes(rawKey), "Raw API key must NOT leak in error message");
				assert.ok(err.message.includes("sk-***tT3u") || err.message.includes("agentrouter...ytT3u"), "Masked key should be present");
				return true;
			},
		);

		const errorEvent = capturedEvents.find((e) => e.type === "error");
		assert.ok(errorEvent);
		assert.ok(!errorEvent.error.includes(rawKey));
	});

	// ─── 3. FASTIFY ROUTES ENDPOINT TESTS ─────────────────────────────────────

	it("8. GET /api/agent/tools requires clinic auth and returns tool schemas", async () => {
		const app = Fastify();
		await app.register(registerAgentRoutes);
		await app.ready();

		// Unauthenticated request -> 401
		const unauthRes = await app.inject({
			method: "GET",
			url: "/api/agent/tools",
		});
		assert.equal(unauthRes.statusCode, 401);

		// Authenticated request (web_browser)
		const authRes = await app.inject({
			method: "GET",
			url: "/api/agent/tools",
			headers: {
				[CLINIC_TOKEN_HEADER]: validClinicToken,
			},
		});

		assert.equal(authRes.statusCode, 200);
		const json = authRes.json();
		const expectedWebCount = getDentalTools("web_browser").length;
		const expectedDesktopCount = getDentalTools("desktop_native").length;
		assert.equal(json.count, expectedWebCount);
		assert.equal(json.runtimeMode, "web_browser");

		// Spoofed x-agent-runtime: desktop_native WITHOUT IS_DESKTOP_EXE/WORKSTATION_MODE must stay web_browser (P0-1)
		const prevDesktopExe = process.env.IS_DESKTOP_EXE;
		const prevWorkstation = process.env.WORKSTATION_MODE;
		const prevAttestSecret = process.env.DENTE_DESKTOP_ATTESTATION_SECRET;
		delete process.env.IS_DESKTOP_EXE;
		delete process.env.WORKSTATION_MODE;
		delete process.env.DENTE_DESKTOP_ATTESTATION_SECRET;
		try {
			const spoofRes = await app.inject({
				method: "GET",
				url: "/api/agent/tools",
				headers: {
					[CLINIC_TOKEN_HEADER]: validClinicToken,
					"x-agent-runtime": "desktop_native",
				},
			});
			assert.equal(spoofRes.statusCode, 200);
			const spoofJson = spoofRes.json();
			assert.equal(spoofJson.runtimeMode, "web_browser");
			assert.equal(spoofJson.count, expectedWebCount);

			// IS_DESKTOP_EXE without DENTE_DESKTOP_ATTESTATION_SECRET must fail closed to web_browser (Batch435)
			process.env.IS_DESKTOP_EXE = "true";
			const unattestedRes = await app.inject({
				method: "GET",
				url: "/api/agent/tools",
				remoteAddress: "127.0.0.1",
				headers: {
					[CLINIC_TOKEN_HEADER]: validClinicToken,
					"x-agent-runtime": "desktop_native",
				},
			});
			assert.equal(unattestedRes.statusCode, 200);
			const unattestedJson = unattestedRes.json();
			assert.equal(unattestedJson.runtimeMode, "web_browser");
			assert.equal(unattestedJson.count, expectedWebCount);

			// Trusted workstation flag + valid loopback attestation secret enables desktop_native
			const testSecret = "agent-harness-test-attest-secret-012345";
			process.env.DENTE_DESKTOP_ATTESTATION_SECRET = testSecret;
			const nativeRes = await app.inject({
				method: "GET",
				url: "/api/agent/tools",
				remoteAddress: "127.0.0.1",
				headers: {
					[CLINIC_TOKEN_HEADER]: validClinicToken,
					"x-agent-runtime": "desktop_native",
					"x-dente-loopback-attest": testSecret,
				},
			});

			assert.equal(nativeRes.statusCode, 200);
			const nativeJson = nativeRes.json();
			assert.equal(nativeJson.count, expectedDesktopCount);
			assert.ok(nativeJson.count > json.count);
			assert.equal(nativeJson.runtimeMode, "desktop_native");
		} finally {
			if (prevDesktopExe !== undefined) process.env.IS_DESKTOP_EXE = prevDesktopExe;
			else delete process.env.IS_DESKTOP_EXE;
			if (prevWorkstation !== undefined) process.env.WORKSTATION_MODE = prevWorkstation;
			else delete process.env.WORKSTATION_MODE;
			if (prevAttestSecret !== undefined) process.env.DENTE_DESKTOP_ATTESTATION_SECRET = prevAttestSecret;
			else delete process.env.DENTE_DESKTOP_ATTESTATION_SECRET;
		}

		await app.close();
	});

	it("9. POST /api/agent/chat validates request body structure (rejects empty messages)", async () => {
		const app = Fastify();
		await app.register(registerAgentRoutes);
		await app.ready();

		const res = await app.inject({
			method: "POST",
			url: "/api/agent/chat",
			headers: {
				[CLINIC_TOKEN_HEADER]: validClinicToken,
				"Content-Type": "application/json",
			},
			payload: {
				messages: [],
			},
		});

		assert.equal(res.statusCode, 400);
		const json = res.json();
		assert.equal(json.error, "ValidationError");

		await app.close();
	});

	it("10. POST /api/agent/chat stream mode sets SSE headers and streams events", async () => {
		const app = Fastify();
		await app.register(registerAgentRoutes);
		await app.ready();

		// Test SSE request
		const res = await app.inject({
			method: "POST",
			url: "/api/agent/chat",
			headers: {
				[CLINIC_TOKEN_HEADER]: validClinicToken,
				"Content-Type": "application/json",
			},
			payload: {
				messages: [{ role: "user", content: "Привет, какой сегодня день?" }],
				stream: true,
			},
		});

		assert.equal(res.statusCode, 200);
		assert.match(res.headers["content-type"] || "", /text\/event-stream/);
		// Output body contains event: data chunks
		assert.ok(res.body.length > 0);

		await app.close();
	});

	it("11. runAgentHarness sanitizes output: strips reasoning, AI fluff and transforms bureaucratic codes (Mandates 8x, 8ba, T.A.R.S.)", async () => {
		const fluffClient = {
			createChatCompletion: async () => ({
				id: "chatcmpl-fluff",
				object: "chat.completion",
				created: Date.now(),
				model: "gemini-3.6-flash",
				choices: [
					{
						index: 0,
						message: {
							role: "assistant",
							content: "<think>Внутренние рассуждения модели...</think>Конечно! Рад помочь! Согласно форме 043/у и номенклатуре 804н данные внесены, чек проведен по 54-ФЗ.",
						},
						finish_reason: "stop",
					},
				],
			}),
		} as unknown as AgentRouterClient;

		const result = await runAgentHarness({
			messages: [{ role: "user", content: "Оформи приём" }],
			context: { organizationId: testOrgId },
			client: fluffClient,
		});

		assert.ok(!result.text.includes("<think>"), "Must strip thinking tags");
		assert.ok(!result.text.includes("Конечно!"), "Must eliminate AI fluff");
		assert.ok(!result.text.includes("Рад помочь!"), "Must eliminate AI fluff");
		assert.ok(!result.text.includes("043/у"), "Must replace Soviet code 043/у");
		assert.ok(!result.text.includes("804н"), "Must replace bureaucratic code 804н");
		assert.ok(!result.text.includes("54-ФЗ"), "Must replace bureaucratic code 54-ФЗ");
		assert.ok(result.text.includes("Медицинская карта приёма"), "Must use clean clinical terms");
		assert.ok(result.text.includes("Прейскурант услуг"), "Must use clean clinical terms");
		assert.ok(result.text.includes("Касса"), "Must use clean clinical terms");
	});

	it("12. POST /api/agent/chat auto-generates sessionId when omitted & /api/agent/action accepts nullish patientId/visitId", async () => {
		const app = Fastify();
		await app.register(registerAgentRoutes);
		await app.ready();

		const jsonChatRes = await app.inject({
			method: "POST",
			url: "/api/agent/chat",
			headers: {
				[CLINIC_TOKEN_HEADER]: validClinicToken,
				"Content-Type": "application/json",
			},
			payload: {
				messages: [{ role: "user", content: "Какой статус расписания?" }],
				stream: false,
				fallbackToDeterministicAgent: true,
			},
		});
		assert.equal(jsonChatRes.statusCode, 200);
		const chatBody = jsonChatRes.json() as { sessionId?: string };
		assert.match(
			chatBody.sessionId ?? "",
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
			"JSON /api/agent/chat must return auto-generated UUID sessionId",
		);

		const sseRes = await app.inject({
			method: "POST",
			url: "/api/agent/chat",
			headers: {
				[CLINIC_TOKEN_HEADER]: validClinicToken,
				"Content-Type": "application/json",
			},
			payload: {
				messages: [{ role: "user", content: "Краткий статус" }],
				stream: true,
				fallbackToDeterministicAgent: true,
			},
		});
		assert.equal(sseRes.statusCode, 200);
		assert.match(sseRes.body, /"sessionId":"[0-9a-f-]{36}"/i, "SSE events must include auto-generated sessionId");

		const actionRes = await app.inject({
			method: "POST",
			url: "/api/agent/action",
			headers: {
				[CLINIC_TOKEN_HEADER]: validClinicToken,
				"Content-Type": "application/json",
			},
			payload: {
				tool: "patient_search",
				args: { query: "Иванов" },
				patientId: null,
				visitId: null,
			},
		});
		assert.notEqual(actionRes.statusCode, 400, "patientId: null and visitId: null must be accepted by .nullish()");

		await app.close();
	});

	it("13. /api/agent/action enforces 403 ConfirmationRequired without confirmed=true and /api/agent/settings validates custom provider + SSRF", async () => {
		const app = Fastify();
		await app.register(registerAgentRoutes);
		await app.ready();

		const unconfirmedActionRes = await app.inject({
			method: "POST",
			url: "/api/agent/action",
			headers: {
				[CLINIC_TOKEN_HEADER]: validClinicToken,
				[STAFF_TOKEN_HEADER]: validStaffToken,
				"Content-Type": "application/json",
			},
			payload: {
				toolName: "update_tooth_status",
				args: { patientId: "01945000-0000-7000-8000-000000000001", toothNumber: 16, status: "caries" },
			},
		});
		assert.equal(unconfirmedActionRes.statusCode, 403);
		assert.equal((unconfirmedActionRes.json() as { error?: string }).error, "ConfirmationRequired");

		const confirmedActionRes = await app.inject({
			method: "POST",
			url: "/api/agent/action",
			headers: {
				[CLINIC_TOKEN_HEADER]: validClinicToken,
				[STAFF_TOKEN_HEADER]: validStaffToken,
				"Content-Type": "application/json",
			},
			payload: {
				toolName: "update_tooth_status",
				args: { patientId: "01945000-0000-7000-8000-000000000001", toothNumber: 16, status: "caries" },
				confirmed: true,
			},
		});
		assert.notEqual(confirmedActionRes.statusCode, 403, "confirmed=true must pass confirmation gate");

		const ssrfRes = await app.inject({
			method: "PUT",
			url: "/api/agent/settings",
			headers: {
				[CLINIC_TOKEN_HEADER]: validClinicToken,
				[STAFF_TOKEN_HEADER]: validStaffToken,
				"Content-Type": "application/json",
				"Idempotency-Key": randomUUID(),
			},
			payload: {
				settings: {
					byokProvider: "custom",
					byokBaseUrl: "http://127.0.0.1:8080/v1",
					pinnedThreadIds: ["01945000-0000-7000-8000-000000000111"],
				},
			},
		});
		assert.equal(ssrfRes.statusCode, 400, "byokProvider=custom & pinnedThreadIds pass Zod, SSRF URL fails with 400");

		await app.close();
	});

	it("14. P0-1 & P0-3: blocks desktop_native tool execution via header/body spoof without IS_DESKTOP_EXE and accepts chairside payload", async () => {
		const prevExe = process.env.IS_DESKTOP_EXE;
		const prevWs = process.env.WORKSTATION_MODE;
		delete process.env.IS_DESKTOP_EXE;
		delete process.env.WORKSTATION_MODE;

		const app = Fastify();
		await app.register(registerAgentRoutes);
		await app.ready();

		try {
			const spoofedDesktopAction = await app.inject({
				method: "POST",
				url: "/api/agent/action",
				headers: {
					[CLINIC_TOKEN_HEADER]: validClinicToken,
					[STAFF_TOKEN_HEADER]: validStaffToken,
					"x-agent-runtime": "desktop_native",
					"Content-Type": "application/json",
					"Idempotency-Key": randomUUID(),
				},
				payload: {
					toolName: "capture_workstation_screen",
					args: { roi: "full" },
					runtimeMode: "desktop_native",
					confirmed: true,
				},
			});
			assert.equal(spoofedDesktopAction.statusCode, 403, "Spoofed desktop_native must return 403 without IS_DESKTOP_EXE");

			const chairsideChatRes = await app.inject({
				method: "POST",
				url: "/api/agent/chat",
				headers: {
					[CLINIC_TOKEN_HEADER]: validClinicToken,
					[STAFF_TOKEN_HEADER]: validStaffToken,
					"Content-Type": "application/json",
					"Idempotency-Key": randomUUID(),
				},
				payload: {
					messages: [{ role: "user", content: "Составь краткий план по зубу 36" }],
					patientId: "01945000-0000-7000-8000-000000000001",
					activeTooth: 36,
					allergies: ["Лидокаин"],
					somaticHistory: "ИБС",
					stream: false,
					fallbackToDeterministicAgent: true,
				},
			});
			assert.equal(chairsideChatRes.statusCode, 200, "Chairside JSON payload with activeTooth must pass .strict()");
			const body = chairsideChatRes.json() as { text?: string; runtimeMode?: string };
			assert.equal(typeof body.text, "string");
			assert.ok((body.text?.length ?? 0) > 0);
			assert.equal(body.runtimeMode, "web_browser");
		} finally {
			if (prevExe !== undefined) process.env.IS_DESKTOP_EXE = prevExe;
			else delete process.env.IS_DESKTOP_EXE;
			if (prevWs !== undefined) process.env.WORKSTATION_MODE = prevWs;
			else delete process.env.WORKSTATION_MODE;
			await app.close();
		}
	});
});
