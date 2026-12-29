/**
 * @file apps/api/src/ai/__tests__/agentHarnessR4aRedTeam.test.ts
 * @description Mutation-killing tests for Red-Team R2 defects RT-R2-01..03, 08, 14..18, 20, 21-api.
 * Exercises real KeyPoolManager, modelAdapters, AgentRouterClient, ToolDispatcher,
 * runAgentHarness, crmUiNavigationTool, domainCatalog/handleCrmCall, and compactStaticPrefix.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { pool } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { patients } from "../../db/schema.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../../tests/support/fixtureOrganizations.js";
import {
	type AgentRouterChatMessage,
	type AgentRouterChatParams,
	type AgentRouterChatResponse,
	AgentRouterClient,
} from "../agentRouterClient.js";
import { handleCrmCall, handleCrmDiscover } from "../dentalTools/crmCoreMetaTools.js";
import { handleNavigateCrmUi } from "../dentalTools/databaseModules/crmUiNavigationTool.js";
import { handleManageTreatmentPlans } from "../dentalTools/databaseModules/manageTreatmentPlansTool.js";
import type { DentalToolContext } from "../dentalTools/types.js";
import {
	buildCompactStaticPrefix,
	findCrmActionSpec,
	getFrozenCoreTools,
	measurePrefixBudget,
} from "../harness/discovery/index.js";
import { type AgentHarnessEvent, MAX_REACT_ITERATIONS } from "../harness/harnessTypes.js";
import { runAgentHarness } from "../harness/sessionLifecycle.js";
import { buildSplitAgentSystemPrompt } from "../harness/systemPromptBuilder.js";
import { ToolDispatcher } from "../harness/toolDispatcher.js";
import { KeyPoolManager, parseAllConfiguredApiKeys } from "../router/keyPoolManager.js";
import {
	getCloptimaApiKeyCandidates,
	getModularApiKeyCandidates,
	isCloptimaModel,
	isModularModel,
	resolveEffectiveKeys,
	resolveRequestEndpoint,
	supportsStreamIncludeUsage,
} from "../router/modelAdapters.js";

const TEST_ORG = fixtureUuid("agentHarnessR4aRedTeam", 1);
const TEST_USER = fixtureUuid("agentHarnessR4aRedTeam", 2);
const TEST_PATIENT = fixtureUuid("agentHarnessR4aRedTeam", 3);

function makeToolContext(overrides: Partial<DentalToolContext> = {}): DentalToolContext {
	return {
		organizationId: TEST_ORG,
		userId: TEST_USER,
		userRole: "doctor",
		runtimeMode: "desktop_native",
		clinicMode: "small_clinic",
		patientId: TEST_PATIENT,
		...overrides,
	};
}

function makeStubClient(
	handler: (params: AgentRouterChatParams, callIndex: number) => Promise<AgentRouterChatResponse>,
): AgentRouterClient {
	let callIndex = 0;
	class StubRouterClient extends AgentRouterClient {
		override async createChatCompletion(params: AgentRouterChatParams): Promise<AgentRouterChatResponse> {
			callIndex += 1;
			return handler(params, callIndex);
		}
	}
	return new StubRouterClient({ apiKeys: ["sk-test-synthetic-r4a-key-000001"] });
}

describe("AgentHarness R4A — Sticky KV, Modular/Cloptima, ReAct 14, Autonomy, Navigation & Catalog", () => {
	before(async () => {
		await purgeFixtureOrganizations([TEST_ORG]);
		const pgClient = await pool.connect();
		try {
			await pgClient.query("BEGIN");
			await pgClient.query(
				"SELECT set_config('app.current_tenant', $1, true), set_config('app.superuser_bypass', 'off', true)",
				[TEST_ORG],
			);
			await pgClient.query(
				`INSERT INTO organizations (id, name, login_id, password_hash)
				 VALUES ($1, 'R4A Test Clinic', $2, 'hash_test')
				 ON CONFLICT (id) DO NOTHING`,
				[TEST_ORG, `r4a_${TEST_ORG.slice(0, 8)}`],
			);
			await pgClient.query("COMMIT");
		} catch (err: unknown) {
			await pgClient.query("ROLLBACK");
			throw err;
		} finally {
			pgClient.release();
		}
	});

	after(async () => {
		await purgeFixtureOrganizations([TEST_ORG]);
	});
	it("RT-R2-01: KeyPoolManager keeps sessionId sticky across 5 turns on 13 Modular keys and fails over sticky on cooldown", () => {
		const modularPool = Array.from(
			{ length: 13 },
			(_, idx) => `sk-mod-synthetic-key-${String(idx + 1).padStart(2, "0")}`,
		);
		const pool = new KeyPoolManager(modularPool);

		const firstPick = pool.selectNextKey(modularPool, "sess-kv-sticky-alpha");
		assert.ok(firstPick.key.startsWith("sk-mod-synthetic-key-"));

		// 5 consecutive turns with the same sessionId MUST hit the exact same key (KV cache 50x discount)
		for (let turn = 0; turn < 5; turn++) {
			assert.equal(pool.selectNextKey(modularPool, "sess-kv-sticky-alpha").key, firstPick.key);
		}

		// When the pinned key goes on 402/429 cooldown, sessionId fails over to a healthy key and stays pinned there
		pool.noteKeyFailure(firstPick.key, 24 * 3600_000, "HTTP 402 bucket exhausted");
		const failoverPick = pool.selectNextKey(modularPool, "sess-kv-sticky-alpha");
		assert.ok(failoverPick.key && failoverPick.key !== firstPick.key, "Must failover to another healthy key");
		for (let turn = 0; turn < 3; turn++) {
			assert.equal(pool.selectNextKey(modularPool, "sess-kv-sticky-alpha").key, failoverPick.key);
		}
	});

	it("RT-R2-02 & RT-R2-03: strictly separates MODULAR_API_KEYS vs CLOPTIMA_API_KEYS and enables stream include_usage", () => {
		const prevMod = process.env.MODULAR_API_KEYS;
		const prevClop = process.env.CLOPTIMA_API_KEYS;
		try {
			process.env.MODULAR_API_KEYS = "sk-mod-alpha-01,clop_vk_wrong_leak,sk-mod-beta-02";
			process.env.CLOPTIMA_API_KEYS = "clop_vk_gamma-01,sk-mod-wrong-leak,clop_vk_delta-02";

			const modKeys = getModularApiKeyCandidates();
			const clopKeys = getCloptimaApiKeyCandidates();
			assert.deepEqual(modKeys, ["sk-mod-alpha-01", "sk-mod-beta-02"]);
			assert.deepEqual(clopKeys, ["clop_vk_gamma-01", "clop_vk_delta-02"]);

			// Generic pool must NOT absorb Modular or Cloptima keys
			const genericPool = parseAllConfiguredApiKeys();
			assert.equal(genericPool.includes("sk-mod-alpha-01"), false);
			assert.equal(genericPool.includes("clop_vk_gamma-01"), false);

			assert.equal(isModularModel("deepseek/deepseek-v4.1-flash-1214"), true);
			assert.equal(isCloptimaModel("gemini-3.7-flash"), true);
			assert.deepEqual(
				resolveEffectiveKeys("deepseek/deepseek-v4.1-flash-1214", ["sk-or-fallback"]),
				["sk-mod-alpha-01", "sk-mod-beta-02"],
			);
			assert.deepEqual(
				resolveEffectiveKeys("gemini-3.7-flash", ["sk-or-fallback"]),
				["clop_vk_gamma-01", "clop_vk_delta-02"],
			);

			const modEndpoint = resolveRequestEndpoint(
				"deepseek/deepseek-v4.1-flash-1214",
				"https://api.modular.com/v1",
				"sk-mod-alpha-01",
				true,
			);
			assert.equal(modEndpoint.url, "https://api.modular.com/v1/chat/completions");
			assert.equal(modEndpoint.headers["x-goog-api-key"], undefined);
			assert.equal(modEndpoint.headers.Authorization, "Bearer sk-mod-alpha-01");

			assert.equal(
				supportsStreamIncludeUsage("deepseek/deepseek-v4.1-flash-1214", "modular", "https://api.modular.com/v1"),
				true,
			);
			assert.equal(
				supportsStreamIncludeUsage("gemini-3.7-flash", "cloptima", "https://api.cloptima.ai/v1/ai"),
				true,
			);
		} finally {
			if (prevMod === undefined) delete process.env.MODULAR_API_KEYS;
			else process.env.MODULAR_API_KEYS = prevMod;
			if (prevClop === undefined) delete process.env.CLOPTIMA_API_KEYS;
			else process.env.CLOPTIMA_API_KEYS = prevClop;
		}
	});

	it("RT-R2-03: HTTP 402 on one key in multi-key Modular pool fails over to key #2 without banning the model", async () => {
		const prevFetch = globalThis.fetch;
		const prevMod = process.env.MODULAR_API_KEYS;
		const prevAllowDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		const seenAuthHeaders: string[] = [];
		try {
			process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
			process.env.MODULAR_API_KEYS = "sk-mod-bucket-empty-01,sk-mod-bucket-ok-02";
			const mockFetch: typeof fetch = async (_input, init) => {
				const hdrs = new Headers(init?.headers);
				const auth = hdrs.get("Authorization") ?? "";
				seenAuthHeaders.push(auth);
				if (seenAuthHeaders.length === 1) {
					return new Response(JSON.stringify({ error: { message: "Quota bucket $10 exhausted" } }), {
						status: 402,
						headers: { "Content-Type": "application/json" },
					});
				}
				return new Response(
					JSON.stringify({
						id: "mod-ok-2",
						choices: [{ index: 0, message: { role: "assistant", content: "Ключ #2 сработал" }, finish_reason: "stop" }],
						usage: { prompt_tokens: 120, completion_tokens: 12, total_tokens: 132 },
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			};

			// Use default client without explicit apiKeys override so resolveEffectiveKeys selects MODULAR_API_KEYS
			const client = new AgentRouterClient({ fetchFn: mockFetch });
			const res = await client.createChatCompletion({
				sessionId: "sess-modular-402-failover",
				organizationId: TEST_ORG,
				model: "deepseek/deepseek-v4.1-flash-1214",
				messages: [{ role: "user", content: "Проверка failover 402" }],
				max_tokens: 64,
			});

			assert.equal(seenAuthHeaders.length, 2, "Must retry with 2nd Modular key instead of banning the model");
			assert.notEqual(seenAuthHeaders[0], seenAuthHeaders[1], "Must switch to a different Modular key after 402");
			assert.equal(client.isModelBanned("deepseek/deepseek-v4.1-flash-1214"), false, "Model must NOT be banned on single-key 402");
			assert.equal(res.choices[0]?.message.content, "Ключ #2 сработал");
		} finally {
			globalThis.fetch = prevFetch;
			if (prevMod === undefined) delete process.env.MODULAR_API_KEYS;
			else process.env.MODULAR_API_KEYS = prevMod;
			if (prevAllowDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
			else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevAllowDirect;
		}
	});

	it("RT-R2-08 & RT-R2-16: zero mid-array system messages, immutable prior turns, clean input messages, byte-identical staticPrefix", async () => {
		const webPrompt = buildSplitAgentSystemPrompt(
			"web_browser",
			makeToolContext({ runtimeMode: "web_browser" }),
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			"balanced",
		);
		const desktopPrompt = buildSplitAgentSystemPrompt(
			"desktop_native",
			makeToolContext({ runtimeMode: "desktop_native" }),
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			"balanced",
		);
		assert.equal(webPrompt.staticPrefix, desktopPrompt.staticPrefix, "staticPrefix must be byte-identical across runtimes");
		assert.ok(desktopPrompt.dynamicContext.includes("ПРОФИЛЬ СРЕДЫ ВЫПОЛНЕНИЯ"));
		assert.equal(desktopPrompt.staticPrefix.includes("ПРОФИЛЬ СРЕДЫ ВЫПОЛНЕНИЯ"), false);

		const observedCalls: AgentRouterChatParams[] = [];
		const client = makeStubClient(async (params) => {
			observedCalls.push(params);
			return {
				id: "r4a-kv-1",
				object: "chat.completion",
				created: 1766700000,
				model: params.model ?? "r4a-stub-model",
				choices: [{ index: 0, message: { role: "assistant", content: "Принято, карта проверена." }, finish_reason: "stop" }],
				usage: { prompt_tokens: 200, completion_tokens: 15, total_tokens: 215 },
			};
		});

		const priorHistory: AgentRouterChatMessage[] = [
			{ role: "user", content: "Первый вопрос врача" },
			{ role: "assistant", content: "Первый ответ ассистента" },
			{ role: "user", content: "Второй вопрос врача" },
		];

		await runAgentHarness({
			sessionId: "sess-kv-no-mid-system",
			messages: priorHistory,
			context: makeToolContext({ runtimeMode: "web_browser" }),
			client,
			stream: false,
		});

		assert.equal(observedCalls.length, 1);
		const sent = observedCalls[0];
		assert.ok(sent);
		assert.equal(sent.sessionId, "sess-kv-no-mid-system", "sessionId must propagate to AgentRouterChatParams");

		// ONLY index 0 may have role === "system"
		const systemIndices = sent.messages
			.map((m, idx) => (m.role === "system" ? idx : -1))
			.filter((idx) => idx >= 0);
		assert.deepEqual(systemIndices, [0], `Mid-array system messages forbidden, found at ${systemIndices.join(",")}`);

		// Prior turns stay byte-identical and clean
		assert.equal(sent.messages[1]?.content, "Первый вопрос врача");
		assert.equal(sent.messages[2]?.content, "Первый ответ ассистента");
		const lastUserContent = sent.messages[3]?.content ?? "";
		assert.ok(lastUserContent.includes("<turn_context>"), "Dynamic context must be embedded in <turn_context>");
		assert.ok(lastUserContent.includes("Второй вопрос врача"));
		// Caller input array must NOT be mutated (so PG18 history stays clean without <turn_context>)
		assert.equal(priorHistory[2]?.content, "Второй вопрос врача");
	});

	it("RT-R2-17: compactStaticPrefix stays within budget window and includes anti-disclaimer & optical artifact rule", () => {
		const prefix = buildCompactStaticPrefix("web_browser");
		assert.ok(prefix.includes("без пациентских дисклеймеров"));
		assert.ok(prefix.includes("блик/артефакт"));
		for (const mode of ["web_browser", "android_capacitor", "desktop_native"] as const) {
			const report = measurePrefixBudget(mode);
			assert.equal(report.withinTargetWindow, true, `Budget violated for ${mode}: ${JSON.stringify(report)}`);
		}
		const tools = getFrozenCoreTools("web_browser");
		const billing = tools.find((t) => t.function.name === "manage_billing_and_cashbox");
		const plans = tools.find((t) => t.function.name === "manage_treatment_plans");
		assert.ok(JSON.stringify(billing).includes("void_invoice"));
		assert.ok(JSON.stringify(plans).includes("update_item"));
		assert.ok(JSON.stringify(plans).includes("delete_item"));
	});

	it("RT-R2-18 & RT-R2-14: MAX_REACT_ITERATIONS=14, malformed retry does not burn budget, final synthesis runs without tools, jsonrepair parses broken args", async () => {
		assert.equal(MAX_REACT_ITERATIONS, 14);
		const calls: Array<{ hasTools: boolean }> = [];
		const client = makeStubClient(async (params, callIndex) => {
			calls.push({ hasTools: Array.isArray(params.tools) && params.tools.length > 0 });
			// Call 1: malformed native tool text (should retry WITHOUT burning iteration budget)
			if (callIndex === 1) {
				return {
					id: "malformed-1",
					object: "chat.completion",
					created: 1766700000,
					model: params.model ?? "r4a-stub-model",
					choices: [{ index: 0, message: { role: "assistant", content: "<｜DSML｜function_calls><｜DSML｜invoke name=\"patient_search\">" }, finish_reason: "MALFORMED_NATIVE_TOOL_CALL" }],
				};
			}
			// Calls 2..3 (iterations 1..2 with maxIterations=2): return tool call with trailing-comma broken JSON (repaired by jsonrepair!)
			if (callIndex <= 3) {
				return {
					id: `tc-${callIndex}`,
					object: "chat.completion",
					created: 1766700000,
					model: params.model ?? "r4a-stub-model",
					choices: [
						{
							index: 0,
							message: {
								role: "assistant",
								content: null,
								tool_calls: [
									{
										id: `call_${callIndex}`,
										type: "function",
										function: {
											name: "navigate_crm_ui",
											arguments: `{"targetView": "settings", "subTab": "${callIndex === 2 ? "general" : "pricing"}",}`,
										},
									},
								],
							},
							finish_reason: "tool_calls",
						},
					],
				};
			}
			// Call 4: final synthesis call MUST have NO tools!
			return {
				id: "synth-final",
				object: "chat.completion",
				created: 1766700000,
				model: params.model ?? "r4a-stub-model",
				choices: [{ index: 0, message: { role: "assistant", content: "Итоговый синтез выполнен без обрыва." }, finish_reason: "stop" }],
			};
		});

		const events: AgentHarnessEvent[] = [];
		const harnessRes = await runAgentHarness({
			sessionId: "sess-react14-synth",
			messages: [{ role: "user", content: "Открой настройки и прайс" }],
			context: makeToolContext({ runtimeMode: "web_browser" }),
			client,
			stream: false,
			maxIterations: 2,
			onEvent: (ev) => {
				events.push(ev);
			},
		});

		// Call 1 malformed + Call 2 iter 1 + Call 3 iter 2 + Call 4 final synthesis without tools = 4 calls
		assert.equal(calls.length, 4, `Expected 4 LLM calls, got ${calls.length}`);
		assert.equal(calls[3]?.hasTools, false, "Final synthesis call at maxIterations MUST omit tools");
		assert.ok(harnessRes.text.includes("Итоговый синтез выполнен без обрыва."));
		const doneEvent = events.find((e) => e.type === "done");
		assert.ok(doneEvent && doneEvent.type === "done");
	});

	it("RT-R2-20: ToolDispatcher fixes desktop_clipboard precedence bug and auto-executes reversible drafts in balanced mode while locking destructive actions", async () => {
		const cautiousDispatcher = new ToolDispatcher(
			makeToolContext({ runtimeMode: "desktop_native", allowLocalExecution: true }),
			false,
			undefined,
			"confirm_all",
			{
				autoApproveFileReads: false,
			},
		);

		// Precedence bug regression: autoApproveFileReads=false MUST require confirmation for desktop_clipboard read_text in confirm_all!
		const clipReadBlocked = await cautiousDispatcher.dispatchToolCall({
			id: "tc-clip-1",
			type: "function",
			function: {
				name: "desktop_clipboard",
				arguments: JSON.stringify({ action: "read_text" }),
			},
		});
		assert.equal(clipReadBlocked.isConfirmationRequired, true, "desktop_clipboard read_text must NOT bypass autoApproveFileReads=false");

		const dispatcher = new ToolDispatcher(
			makeToolContext({ runtimeMode: "desktop_native", allowLocalExecution: true }),
			false,
			undefined,
			"balanced",
			{
				autoApproveFileReads: false,
			},
		);

		// Destructive tooth extraction in balanced mode MUST still require confirmation
		const extractRes = await dispatcher.dispatchToolCall({
			id: "tc-extract-1",
			type: "function",
			function: {
				name: "update_tooth_status",
				arguments: JSON.stringify({ targetTeeth: [36], state: "extracted" }),
			},
		});
		assert.equal(extractRes.isConfirmationRequired, true);

		// Reversible clinical protocol draft in balanced mode MUST auto-execute without confirmation
		const protoRes = await dispatcher.dispatchToolCall({
			id: "tc-proto-1",
			type: "function",
			function: {
				name: "generate_clinical_protocol_entry",
				arguments: JSON.stringify({ toothNumber: 36, diagnosisMkb: "K02.1" }),
			},
		});
		assert.equal(protoRes.isConfirmationRequired, false, "Reversible clinical draft must auto-execute in balanced mode");

		// Hard-locked treatment plan deletion MUST require confirmation even in autonomous mode
		const autoDispatcher = new ToolDispatcher(
			makeToolContext({ runtimeMode: "web_browser" }),
			false,
			undefined,
			"autonomous",
		);
		const deletePlanItem = await autoDispatcher.dispatchToolCall({
			id: "tc-del-item",
			type: "function",
			function: {
				name: "manage_treatment_plans",
				arguments: JSON.stringify({ action: "delete_item", planId: TEST_ORG, itemId: TEST_USER }),
			},
		});
		assert.equal(deletePlanItem.isConfirmationRequired, true);

		// Treatment plan schema accepts update_item & delete_item cleanly and respects two-phase confirmation
		const missingConfirm = await handleManageTreatmentPlans(
			{ action: "delete_item", planId: TEST_ORG, itemId: TEST_USER },
			makeToolContext({ runtimeMode: "web_browser", requireConfirmation: true }),
		);
		assert.ok(typeof missingConfirm === "object" && missingConfirm !== null && "code" in missingConfirm);
		assert.equal(missingConfirm.code, "CONFIRMATION_REQUIRED");
	});

	it("RT-R2-15: domainCatalog maps 5 newly wired actions, marks hardware-only actions manualOnly, and exposes 6 new daily clinic ops", async () => {
		for (const [domain, action, expectedPrefix] of [
			["patients", "delete_draft", "manage_patient."],
			["emk", "sign", "manage_clinical_specialties."],
			["leads", "bulk_assign", "manage_patient."],
			["imaging", "delete_study", "manage_communications."],
			["settings_ops", "backup_restore", "manage_clinic_settings_and_catalog."],
			["settings_ops", "list_chairs", "manage_clinic_settings_and_catalog."],
			["settings_ops", "upsert_chair", "manage_clinic_settings_and_catalog."],
			["settings_ops", "deactivate_chair", "manage_clinic_settings_and_catalog."],
			["settings_ops", "get_bots_and_backup_status", "manage_clinic_settings_and_catalog."],
			["staff_payroll", "upsert_shift_roster", "manage_staff_and_analytics."],
			["staff_payroll", "create_staff_member", "manage_staff_and_analytics."],
			["staff_payroll", "deactivate_staff_member", "manage_staff_and_analytics."],
			["documents", "upsert_template", "manage_documents_and_consents."],
			["comms", "list_clinical_tasks", "manage_communications."],
			["comms", "resolve_clinical_task", "manage_communications."],
		] as const) {
			const found = findCrmActionSpec(domain, action);
			assert.ok(found, `Missing ${domain}.${action}`);
			assert.ok(
				found.existingToolRef?.startsWith(expectedPrefix),
				`Expected ${domain}.${action} existingToolRef to start with ${expectedPrefix}, got ${found.existingToolRef}`,
			);
		}

		// Hardware-only UKЭП signing returns honest MANUAL_ONLY
		const ukepRes = await handleCrmCall(
			{ domain: "documents", action: "sign_ukep", args: {} },
			makeToolContext({ runtimeMode: "web_browser" }),
		);
		assert.ok(
			typeof ukepRes === "object" &&
				ukepRes !== null &&
				"success" in ukepRes &&
				"code" in ukepRes &&
				"manualOnly" in ukepRes,
		);
		assert.equal(ukepRes.success, false);
		assert.equal(ukepRes.code, "MANUAL_ONLY");
		assert.equal(ukepRes.manualOnly, true);

		// Discover finds new daily clinic ops (owner/admin has settings.write; doctor sees read ops)
		const discChairs = await handleCrmDiscover(
			{ query: "кресло кабинет", domain: "settings_ops", limit: 6 },
			makeToolContext({ runtimeMode: "web_browser", userRole: "owner" }),
		);
		assert.ok(discChairs.actions.some((r) => r.action === "upsert_chair"));
	});

	it("RT-R2-21 (API): navigate_crm_ui normalizes canonical settingsTabs, rejects invalid subTab, supports pricelist and 18 new surfaces", async () => {
		const ctx = makeToolContext({ runtimeMode: "web_browser" });

		const generalNorm = await handleNavigateCrmUi(
			{ targetView: "settings", subTab: "general" },
			ctx,
		);
		assert.equal(generalNorm.success, true);
		assert.equal(generalNorm.subTab, "clinic");

		const pricingNorm = await handleNavigateCrmUi(
			{ targetView: "settings", subTab: "pricing" },
			ctx,
		);
		assert.equal(pricingNorm.success, true);
		assert.equal(pricingNorm.subTab, "prices");

		const invalidSubTab = await handleNavigateCrmUi(
			{ targetView: "settings", subTab: "nonexistent_tab_xyz" },
			ctx,
		);
		assert.equal(invalidSubTab.success, false);

		const pricelistView = await handleNavigateCrmUi(
			{ targetView: "pricelist" },
			ctx,
		);
		assert.equal(pricelistView.success, true);
		assert.equal(pricelistView.targetView, "pricelist");

		for (const surface of [
			"clinical_tasks",
			"treatment_plan_presenter",
			"emr_record",
			"odontogram_fullscreen",
			"shift_close",
			"doctor_payroll",
			"perio",
			"endo",
			"surgery",
			"orthopedics",
			"orthodontics",
			"pediatric",
			"recalls",
			"warranty",
			"dms",
			"loyalty",
			"photo_protocol",
			"rvg_capture",
		] as const) {
			const res = await handleNavigateCrmUi({ openSurface: surface }, ctx);
			assert.equal(res.success, true, `Surface ${surface} must succeed`);
			assert.equal(res.openSurface, surface);
		}
	});

	it("V30 + sqlLike: handleNavigateCrmUi fails closed on non-UUID patientId and escapes LIKE wildcards in patientQuery", async () => {
		const ctx = makeToolContext({ runtimeMode: "web_browser" });
		const invalidIdRes = await handleNavigateCrmUi(
			{ patientId: "not-a-uuid" },
			ctx,
		);
		assert.equal(invalidIdRes.success, false);
		assert.match(invalidIdRes.message, /неверный идентификатор/i);

		const literalId = fixtureUuid("agentHarnessR4aRedTeam", 91);
		const decoyId = fixtureUuid("agentHarnessR4aRedTeam", 92);
		await withTenantWriteCtx(TEST_ORG, async (tx) => {
			await tx.insert(patients).values([
				{
					id: literalId,
					organizationId: TEST_ORG,
					fullName: "Иванов_100% \\ Тест",
					phone: "+79005559901",
				},
				{
					id: decoyId,
					organizationId: TEST_ORG,
					fullName: "ИвановX100A Y Тест",
					phone: "+79005559902",
				},
			]);
		});

		const wildcardOnly = await handleNavigateCrmUi(
			{ patientQuery: "%" },
			ctx,
		);
		assert.equal(wildcardOnly.success, true);
		assert.equal(wildcardOnly.patientId, literalId);

		const underscoreRes = await handleNavigateCrmUi(
			{ patientQuery: "Иванов_100% \\" },
			ctx,
		);
		assert.equal(underscoreRes.success, true);
		assert.equal(underscoreRes.patientId, literalId);

		const noMatchRes = await handleNavigateCrmUi(
			{ patientQuery: "Иванов_100Z" },
			ctx,
		);
		assert.equal(noMatchRes.success, false);
	});
});
