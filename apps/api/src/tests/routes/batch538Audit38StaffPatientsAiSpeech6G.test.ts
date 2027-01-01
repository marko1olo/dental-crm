/**
 * Batch538 — Audit38-RO Major fixes verification (6G):
 * 1. Staff (`staffMutationRoutes.ts`):
 *    - Concurrent deactivation of 2 active owners -> strictly 1 succeeds (200) and 1 gets 409 LastOwnerProtected
 *    - Updating `doctorCommissions` preserves historical inactive commission rows (no bulk overwrite)
 *    - Creating commission with only `materialCostDeductionPct` (no existing active rate) -> 400 CommissionRateRequired
 *    - Changing `role` recalculates `isMedicalWorker` (`doctor -> admin` = false, `admin -> doctor` = true)
 * 2. Patients (`patients/helpers.ts` + `crudRoutes.ts`):
 *    - International E.164 (`+998/+49/+971`) preserved without slicing to last 10 digits
 *    - `8 -> 7` local conversion applies ONLY when `countryCode === "RU"`
 *    - `normalizePatientNameForDuplicate` handles locale and homoglyphs consistently
 * 3. AI Harness (`ai/harness/*`):
 *    - `systemPromptBuilder.ts` uses `DEFAULT_CLINIC_TIMEZONE` (zero hardcoded `Europe/Moscow`)
 *    - `compactStaticPrefix.ts` exports `IMPLICIT_CACHE_FLOOR_TOKENS` and `meetsImplicitCacheFloor` (no Gemini4 constant name)
 *    - `frozenCoreContract.ts` derives domain enum directly from `CRM_DOMAIN_IDS`
 *    - `deepSeekMessageSanitizer.ts` reads `reasoningField` / `requiresReasoningRoundTrip` from `modelManifestV2` (behavioral fallback without vendor heuristics)
 *    - `turnPreparation.ts` switchNotice hides raw internal model IDs from doctor UI
 *    - `redactPreviewPii` masks `+998`, `+49`, `+971`, `+7`, and local `8...` phones
 *    - `sessionInit.ts` `/compact` and `toolClassificationAndReporting.ts` respect `responseLocale`
 * 4. Speech (`speech/*`):
 *    - `whisperCascade.ts` aborts immediately on `AbortSignal` without looping remaining providers & records real `model` in `recordAiUsage`
 *    - `geminiLiveStt.ts` ignores `handleMessage` after `close()` (no phantom WS reconnect) & validates via `parseBidiServerMessage`
 *    - `geminiLiveStt.ts` reconnects with backoff on transient `sealed_gateway` failures
 *    - `geminiBatchTranscribe.ts` emits explicit warning when falling back from corrupted/truncated JSON
 *    - `assemblyAiClient.ts` calls `timer.unref()` in `waitBetweenPolls`
 *    - `providers.ts` `getSpeechProviders()` computes statuses dynamically from key pool & sealed gateway
 *    - `clinicalTtsRouter.ts` honors `clinicLocale` when `lang` is omitted
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { after, before, describe, it } from "node:test";
import { and, asc, eq } from "drizzle-orm";
import {
	fixtureUuid,
	withFixtureTenant,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";
import {
	aiUsageLedger,
	doctorCommissions,
	organizations,
	users,
} from "../../db/schema.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { registerStaffMutationRoutes } from "../../routes/staff/staffMutationRoutes.js";
import {
	normalizePatientNameForDuplicate,
	normalizePatientPhoneForDuplicate,
} from "../../routes/patients/helpers.js";
import { buildAgentDynamicContext } from "../../ai/harness/systemPromptBuilder.js";
import {
	CRM_DOMAIN_IDS,
	IMPLICIT_CACHE_FLOOR_TOKENS,
	getFrozenCoreTools,
	measurePrefixBudget,
} from "../../ai/harness/discovery/index.js";
import {
	applyModelManifestV2,
	getActiveModelManifestV2,
	resetModelManifestV2Cache,
} from "../../ai/modelManifestV2.js";
import { sanitizeMessagesForProvider } from "../../ai/harness/resilience/deepSeekMessageSanitizer.js";
import { redactPreviewPii } from "../../ai/harness/resilience/argumentRepairAndValidator.js";
import { runAgentHarness } from "../../ai/harness/sessionLifecycle.js";
import { buildDeterministicActionReport } from "../../ai/harness/sessionLifecycle/toolClassificationAndReporting.js";
import { AgentRouterClient } from "../../ai/agentRouterClient.js";
import type { AgentHarnessEvent } from "../../ai/harness/harnessTypes.js";
import { transcribeWhisperCascade } from "../../speech/whisperCascade.js";
import {
	GeminiLiveSession,
	parseGeminiLiveServerMessage,
} from "../../speech/geminiLiveStt.js";
import { transcribeGeminiBatch } from "../../speech/geminiBatchTranscribe.js";
import { waitBetweenPolls } from "../../speech/gateway/assemblyAiClient.js";
import { getSpeechProviders } from "../../speech/providers.js";
import { synthesizeClinicalSpeech, createZeroPhiTtsCache } from "../../speech/tts/clinicalTtsRouter.js";
import { resetProviderKeyCooldowns } from "../../speech/keyPool.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import type { AgentRouterChatMessage } from "../../ai/router/routerTypes.js";

const RUN_SCOPE = `batch538-${Date.now()}-${randomBytes(4).toString("hex")}`;
const ORG_ID = fixtureUuid(`${RUN_SCOPE}-org`, 1);
const OWNER_1_ID = fixtureUuid(`${RUN_SCOPE}-owner`, 1);
const OWNER_2_ID = fixtureUuid(`${RUN_SCOPE}-owner`, 2);
const DOCTOR_COMM_ID = fixtureUuid(`${RUN_SCOPE}-doc`, 1);
const DOCTOR_NO_COMM_ID = fixtureUuid(`${RUN_SCOPE}-doc`, 2);
const DOCTOR_ROLE_ID = fixtureUuid(`${RUN_SCOPE}-doc`, 3);

class FakeWs extends EventEmitter {
	static readonly OPEN = 1;
	static readonly CLOSED = 3;
	readyState = 1;
	sent: string[] = [];
	url: string;
	constructor(url: string) {
		super();
		this.url = url;
		process.nextTick(() => {
			if (this.readyState === 1) this.emit("open");
		});
	}
	send(data: string): void {
		this.sent.push(data);
	}
	close(code = 1000, reason = "closed"): void {
		this.readyState = 3;
		this.emit("close", code, Buffer.from(reason));
	}
}

async function makeHeaders(user: typeof users.$inferSelect): Promise<Record<string, string>> {
	const issued = await withTenantWriteCtx(ORG_ID, () =>
		issueStaffSession({
			organizationId: ORG_ID,
			user,
			request: { ip: "127.0.0.1", headers: {} } as Parameters<
				typeof issueStaffSession
			>[0]["request"],
		}),
	);
	return {
		"x-dente-staff-token": issued.staffToken,
	};
}

describe("Batch538 — Audit38-RO Major fixes (Staff, Patients E.164, AI Harness Timeless, Speech)", () => {
	let app: FastifyInstance;
	let owner1Headers: Record<string, string>;
	let owner2Headers: Record<string, string>;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		const seeded = await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Batch538 Test Clinic",
				countryCode: "UZ",
				defaultLocale: "ru",
			});
			const [owner1] = await tx
				.insert(users)
				.values({
					id: OWNER_1_ID,
					organizationId: ORG_ID,
					fullName: "Владелец Первый",
					role: "owner",
					isActive: true,
					isMedicalWorker: true,
				})
				.returning();
			const [owner2] = await tx
				.insert(users)
				.values({
					id: OWNER_2_ID,
					organizationId: ORG_ID,
					fullName: "Владелец Второй",
					role: "owner",
					isActive: true,
					isMedicalWorker: true,
				})
				.returning();
			await tx.insert(users).values([
				{
					id: DOCTOR_COMM_ID,
					organizationId: ORG_ID,
					fullName: "Врач Со Ставкой",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
				},
				{
					id: DOCTOR_NO_COMM_ID,
					organizationId: ORG_ID,
					fullName: "Врач Без Ставки",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
				},
				{
					id: DOCTOR_ROLE_ID,
					organizationId: ORG_ID,
					fullName: "Сотрудник Смены Роли",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
				},
			]);
			// Historical inactive rate + current active rate (doctorId only on historical to verify OR match too)
			await tx.insert(doctorCommissions).values([
				{
					organizationId: ORG_ID,
					userId: DOCTOR_COMM_ID,
					doctorId: DOCTOR_COMM_ID,
					commissionPct: "25.00",
					commissionPercent: "25.00",
					materialCostDeductionPct: "5.00",
					labCostDeductionPct: "0.00",
					isActive: false,
					effectiveFrom: new Date("2025-01-01T00:00:00.000Z"),
				},
				{
					organizationId: ORG_ID,
					userId: DOCTOR_COMM_ID,
					doctorId: DOCTOR_COMM_ID,
					commissionPct: "35.00",
					commissionPercent: "35.00",
					materialCostDeductionPct: "10.00",
					labCostDeductionPct: "2.00",
					isActive: true,
					effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
				},
			]);
			return { owner1, owner2 };
		});
		assert.ok(seeded.owner1 && seeded.owner2);
		owner1Headers = await makeHeaders(seeded.owner1);
		owner2Headers = await makeHeaders(seeded.owner2);

		app = createTenantTestApp();
		await registerStaffMutationRoutes(app);
		await app.ready();
	});

	after(async () => {
		resetModelManifestV2Cache();
		await app.close();
		try {
			await purgeFixtureOrganizations([ORG_ID]);
		} catch (cleanupErr) {
			// audit_events is append-only; delete non-audit fixture rows if purge refuses
			console.warn("[batch538] purgeFixtureOrganizations kept audit-bearing org:", cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr));
		}
	});

	it("1. staffMutationRoutes: concurrent owner deactivation leaves strictly 1 active owner", async () => {
		const [resA, resB] = await Promise.all([
			app.inject({
				method: "PUT",
				url: `/api/staff/${OWNER_2_ID}/profile`,
				headers: owner1Headers,
				payload: { active: false },
			}),
			app.inject({
				method: "PUT",
				url: `/api/staff/${OWNER_1_ID}/profile`,
				headers: owner2Headers,
				payload: { active: false },
			}),
		]);

		const statuses = [resA.statusCode, resB.statusCode].sort((a, b) => a - b);
		// Winner returns 200; loser is serialized by advisory lock / FOR NO KEY UPDATE and gets either 409 LastOwnerProtected or 401 invalid_session (already revoked by winner).
		assert.equal(statuses[0], 200, `Expected one 200, got A=${resA.statusCode}:${resA.body} B=${resB.statusCode}:${resB.body}`);
		assert.ok(
			statuses[1] === 409 || statuses[1] === 401,
			`Expected loser 409 or 401, got A=${resA.statusCode}:${resA.body} B=${resB.statusCode}:${resB.body}`,
		);
		const loserRes = resA.statusCode === 200 ? resB : resA;
		if (loserRes.statusCode === 409) {
			assert.equal(loserRes.json<{ error: string }>().error, "LastOwnerProtected");
		} else {
			assert.equal(loserRes.json<{ error: string }>().error, "invalid_session");
		}

		const activeOwners = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: users.id })
				.from(users)
				.where(
					and(
						eq(users.organizationId, ORG_ID),
						eq(users.role, "owner"),
						eq(users.isActive, true),
					),
				),
		);
		assert.equal(activeOwners.length, 1, "Clinic must retain exactly 1 active owner");

		// Restore surviving owner headers for subsequent tests
		const survivorId = activeOwners[0]?.id;
		assert.ok(survivorId);
		const [survivorUser] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx.select().from(users).where(eq(users.id, survivorId)).limit(1),
		);
		assert.ok(survivorUser);
		owner1Headers = await makeHeaders(survivorUser);
	});

	it("2. staffMutationRoutes: commission update preserves closed history, rejects missing commissionPct, and recalculates isMedicalWorker", async () => {
		// Reject creating brand-new commission with only materialCostDeductionPct
		const rejectRes = await app.inject({
			method: "PUT",
			url: `/api/staff/${DOCTOR_NO_COMM_ID}/profile`,
			headers: owner1Headers,
			payload: { materialCostDeductionPct: 12 },
		});
		assert.equal(rejectRes.statusCode, 400, rejectRes.body);
		assert.equal(rejectRes.json<{ error: string }>().error, "CommissionRateRequired");

		const noCommRows = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(doctorCommissions)
				.where(eq(doctorCommissions.userId, DOCTOR_NO_COMM_ID)),
		);
		assert.equal(noCommRows.length, 0, "Must never insert silent 0.00 commission row");

		// Update only materialCostDeductionPct on doctor WITH active 35% rate -> preserves 25% history & keeps 35% active
		const updateCommRes = await app.inject({
			method: "PUT",
			url: `/api/staff/${DOCTOR_COMM_ID}/profile`,
			headers: owner1Headers,
			payload: { materialCostDeductionPct: 15 },
		});
		assert.equal(updateCommRes.statusCode, 200, updateCommRes.body);

		const commRows = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(doctorCommissions)
				.where(eq(doctorCommissions.userId, DOCTOR_COMM_ID))
				.orderBy(asc(doctorCommissions.effectiveFrom)),
		);
		assert.equal(commRows.length, 3, "Historical 25% + deactivated 35% + new active 35% row");
		assert.equal(Number(commRows[0]?.commissionPct), 25);
		assert.equal(commRows[0]?.isActive, false);
		assert.equal(Number(commRows[1]?.commissionPct), 35);
		assert.equal(commRows[1]?.isActive, false);
		assert.equal(Number(commRows[2]?.commissionPct), 35);
		assert.equal(Number(commRows[2]?.materialCostDeductionPct), 15);
		assert.equal(commRows[2]?.isActive, true);

		// Role change doctor -> admin sets isMedicalWorker = false; admin -> doctor restores true
		const demoteRes = await app.inject({
			method: "PUT",
			url: `/api/staff/${DOCTOR_ROLE_ID}/profile`,
			headers: owner1Headers,
			payload: { role: "administrator" },
		});
		assert.equal(demoteRes.statusCode, 200, demoteRes.body);
		const [afterAdmin] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ isMedicalWorker: users.isMedicalWorker })
				.from(users)
				.where(eq(users.id, DOCTOR_ROLE_ID))
				.limit(1),
		);
		assert.equal(afterAdmin?.isMedicalWorker, false);

		const promoteRes = await app.inject({
			method: "PUT",
			url: `/api/staff/${DOCTOR_ROLE_ID}/profile`,
			headers: owner1Headers,
			payload: { role: "doctor" },
		});
		assert.equal(promoteRes.statusCode, 200, promoteRes.body);
		const [afterDoctor] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ isMedicalWorker: users.isMedicalWorker })
				.from(users)
				.where(eq(users.id, DOCTOR_ROLE_ID))
				.limit(1),
		);
		assert.equal(afterDoctor?.isMedicalWorker, true);
	});

	it("3. patients helpers: international E.164 normalization & RU-only 8->7 conversion", () => {
		assert.equal(normalizePatientPhoneForDuplicate("+998 90 123-45-67", "UZ"), "998901234567");
		assert.equal(normalizePatientPhoneForDuplicate("+49 30 12345678", "DE"), "493012345678");
		assert.equal(normalizePatientPhoneForDuplicate("+971 50 123 4567", "AE"), "971501234567");
		assert.notEqual(
			normalizePatientPhoneForDuplicate("+998 90 123 45 67", "RU"),
			normalizePatientPhoneForDuplicate("+49 90 123 45 67", "RU"),
		);
		// Local 8 -> 7 ONLY when countryCode === "RU"
		assert.equal(normalizePatientPhoneForDuplicate("8 (916) 123-45-67", "RU"), "79161234567");
		assert.equal(normalizePatientPhoneForDuplicate("8 (916) 123-45-67", "UZ"), "89161234567");
		assert.equal(normalizePatientPhoneForDuplicate("00998901234567", "UZ"), "998901234567");
		assert.equal(normalizePatientPhoneForDuplicate("9161234567", "RU"), "79161234567");
		assert.equal(normalizePatientPhoneForDuplicate("9161234567", "DE"), "9161234567");

		// Homoglyph + ё + token-sort consistency
		assert.equal(
			normalizePatientNameForDuplicate("Cемёнов Ивaн"),
			normalizePatientNameForDuplicate("Иван Семенов"),
		);
	});

	it("4. AI harness timelessness: manifest reasoning capability, CRM_DOMAIN_IDS SSOT, redactPreviewPii E.164, switchNotice without model ID, locale-aware report", async () => {
		// systemPromptBuilder fallback uses DEFAULT_CLINIC_TIMEZONE
		const dyn = buildAgentDynamicContext("web_browser", {
			organizationId: ORG_ID,
			uiContext: { todayDateKey: "2027-01-01" },
		});
		assert.ok(dyn.includes(DEFAULT_CLINIC_TIMEZONE));

		// compactStaticPrefix generic naming
		const budget = measurePrefixBudget("web_browser");
		assert.ok(budget.totalPrefixTokens >= IMPLICIT_CACHE_FLOOR_TOKENS);
		assert.equal(budget.meetsImplicitCacheFloor, true);

		// frozenCoreContract shares exact CRM_DOMAIN_IDS enum
		const crmDiscoverTool = getFrozenCoreTools("web_browser").find(
			(t) => t.function.name === "crm_discover",
		);
		const props = crmDiscoverTool?.function.parameters.properties as Record<
			string,
			{ enum?: string[] }
		>;
		assert.deepEqual(props.domain?.enum, [...CRM_DOMAIN_IDS]);

		// deepSeekMessageSanitizer honors explicit capabilities / behavioral fallback without vendor-name heuristics
		const sampleMsgs: AgentRouterChatMessage[] = [
			{ role: "user", content: "Проверь" },
			{
				role: "assistant",
				content: null,
				tool_calls: [
					{ id: "tc1", type: "function", function: { name: "patient_search", arguments: "{}" } },
				],
			},
			{ role: "tool", tool_call_id: "tc1", content: "{}" },
		];
		const manifestCapOn = sanitizeMessagesForProvider(sampleMsgs, {
			provider: "acme",
			model: "acme-future-thinker",
			reasoningField: "reasoning_content",
		});
		assert.equal(manifestCapOn.reasoningFilledCount, 1);

		const behavioralMsgs: AgentRouterChatMessage[] = [
			{ role: "user", content: "Проверь" },
			{
				role: "assistant",
				content: null,
				reasoning_content: "думаю",
				tool_calls: [
					{ id: "tc1", type: "function", function: { name: "patient_search", arguments: "{}" } },
				],
			},
			{ role: "tool", tool_call_id: "tc1", content: "{}" },
			{
				role: "assistant",
				content: null,
				tool_calls: [
					{ id: "tc2", type: "function", function: { name: "patient_search", arguments: "{}" } },
				],
			},
			{ role: "tool", tool_call_id: "tc2", content: "{}" },
		];
		const behavioralOn = sanitizeMessagesForProvider(behavioralMsgs, {
			provider: "future-vendor",
			model: "future-model-v9",
		});
		assert.equal(behavioralOn.reasoningFilledCount, 1);

		// Name with "deepseek" without manifest flag and without prior reasoning_content must NOT auto-fill
		const unknownDeepseek = sanitizeMessagesForProvider(sampleMsgs, {
			provider: "custom",
			model: "deepseek-future-no-think",
		});
		assert.equal(unknownDeepseek.reasoningFilledCount, 0);

		// applyModelManifestV2 sanity check (strict schema accepts valid manifest with forbidsTemperature)
		const baseManifest = getActiveModelManifestV2();
		applyModelManifestV2({
			...baseManifest,
			manifestSeq: baseManifest.manifestSeq + 1,
			modelCapabilities: {
				...(baseManifest.modelCapabilities ?? {}),
				"acme-future-thinker": { forbidsTemperature: true },
			},
		});
		resetModelManifestV2Cache();

		// redactPreviewPii masks international E.164 & Russian local numbers
		assert.equal(redactPreviewPii("Tel +998 90 123-45-67 ok"), "Tel [телефон] ok");
		assert.equal(redactPreviewPii("Tel +49 30 12345678 ok"), "Tel [телефон] ok");
		assert.equal(redactPreviewPii("Tel +971 50 123 4567 ok"), "Tel [телефон] ok");
		assert.equal(redactPreviewPii("Tel +7 (916) 123-45-67 ok"), "Tel [телефон] ok");
		assert.equal(redactPreviewPii("Tel 8(916)123-45-67 ok"), "Tel [телефон] ok");

		// Locale-aware deterministic action report (en-US uses MM/DD/YYYY vs ru-RU DD.MM.YYYY)
		const enReport = buildDeterministicActionReport(
			[
				{
					tool: "create_appointment",
					args: {},
					result: { startTime: "2027-03-19T10:00:00.000Z" },
				},
			],
			{ reason: "empty_text", clinicTimezone: "UTC", locale: "en-US" },
		);
		const ruReport = buildDeterministicActionReport(
			[
				{
					tool: "create_appointment",
					args: {},
					result: { startTime: "2027-03-19T10:00:00.000Z" },
				},
			],
			{ reason: "empty_text", clinicTimezone: "UTC", locale: "ru-RU" },
		);
		assert.ok(enReport.includes("03/19/2027"), `Expected en-US date in: ${enReport}`);
		assert.ok(ruReport.includes("19.03.2027"), `Expected ru-RU date in: ${ruReport}`);

		// turnPreparation switchNotice hides raw internal model IDs
		const emitted: AgentHarnessEvent[] = [];
		const mockClient = new AgentRouterClient({ apiKeys: ["synthetic-key"] });
		let callCount = 0;
		mockClient.createChatCompletion = async () => {
			callCount += 1;
			if (callCount === 1) {
				return {
					id: "r1",
					object: "chat.completion",
					created: 1,
					model: "model-alpha-internal",
					choices: [
						{
							index: 0,
							message: {
								role: "assistant",
								content: null,
								tool_calls: [
									{
										id: "c1",
										type: "function",
										function: {
											name: "patient_search",
											arguments: JSON.stringify({ query: "Тест" }),
										},
									},
								],
							},
							finish_reason: "tool_calls",
						},
					],
				};
			}
			return {
				id: "r2",
				object: "chat.completion",
				created: 1,
				model: "model-beta-internal",
				choices: [
					{
						index: 0,
						message: { role: "assistant", content: "Готово." },
						finish_reason: "stop",
					},
				],
			};
		};
		await runAgentHarness({
			messages: [{ role: "user", content: "Найди пациента Тест" }],
			context: { organizationId: ORG_ID, userRole: "owner" },
			modelRoutingMode: "custom_byok",
			byokProvider: "openai",
			byokApiKey: "synthetic-key",
			byokModel: "model-alpha-internal",
			stream: false,
			client: mockClient,
			onEvent: (ev) => emitted.push(ev),
		});
		const switchNotices = emitted.filter(
			(e) => e.type === "reasoning" && e.text.includes("резервная модель"),
		);
		for (const ev of switchNotices) {
			if (ev.type === "reasoning") {
				assert.equal(ev.text.includes("model-alpha-internal"), false);
				assert.equal(ev.text.includes("model-beta-internal"), false);
			}
		}
	});

	it("5. speech: whisperCascade aborts immediately on AbortSignal and logs real model in recordAiUsage", async () => {
		const origFetch = globalThis.fetch;
		const prevGroq = process.env.GROQ_API_KEY;
		const prevOpenAi = process.env.OPENAI_API_KEY;
		const prevDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		const prevGw = process.env.DENTE_AI_GATEWAY_URL;
		const prevGwTok = process.env.DENTE_AI_GATEWAY_TOKEN;
		const prevGemini = process.env.GEMINI_API_KEY;
		resetProviderKeyCooldowns();
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
		process.env.GROQ_API_KEY = "synthetic-groq-key-123456";
		process.env.OPENAI_API_KEY = "synthetic-openai-key-123456";
		process.env.GEMINI_API_KEY = "synthetic-gemini-key-123456";
		delete process.env.DENTE_AI_GATEWAY_URL;
		delete process.env.DENTE_AI_GATEWAY_TOKEN;

		try {
			// A) Abort cancels immediately without hitting subsequent provider
			const controller = new AbortController();
			const fetchCalls: string[] = [];
			globalThis.fetch = async (input, init) => {
				fetchCalls.push(String(input));
				controller.abort();
				if (init?.signal?.aborted) {
					const abortErr = new Error("Aborted");
					abortErr.name = "AbortError";
					throw abortErr;
				}
				return new Response(JSON.stringify({ text: "late" }), { status: 200 });
			};
			await assert.rejects(
				() =>
					transcribeWhisperCascade({
						audio: Buffer.from("RIFF0000WAVEfmt "),
						preferredProviders: ["groq_whisper", "openai_transcribe", "local_whisper"],
						signal: controller.signal,
					}),
				(err: unknown) => err instanceof Error && err.name === "AbortError",
			);
			assert.equal(fetchCalls.length, 1, "Must stop immediately on abort without trying OpenAI/local");

			// B) recordAiUsage stores actual Gemini model name (not literal "gemini_batch")
			globalThis.fetch = async () =>
				new Response(
					JSON.stringify({
						candidates: [
							{
								content: {
									parts: [
										{
											text: JSON.stringify({
												text: "Зуб 36 кариес",
												language: "ru",
												segments: [],
											}),
										},
									],
								},
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			const okRes = await transcribeWhisperCascade({
				audio: Buffer.from("RIFF0000WAVEfmt "),
				preferredProviders: ["gemini_batch"],
				organizationId: ORG_ID,
			});
			assert.equal(okRes.provider, "gemini_batch");
			const [usageRow] = await withTenantReadCtx(ORG_ID, (tx) =>
				tx
					.select({ provider: aiUsageLedger.provider, model: aiUsageLedger.model })
					.from(aiUsageLedger)
					.where(
						and(
							eq(aiUsageLedger.organizationId, ORG_ID),
							eq(aiUsageLedger.feature, "speech_whisper_cascade"),
						),
					)
					.limit(1),
			);
			assert.ok(usageRow, "Expected ai_usage_ledger row");
			assert.equal(usageRow.provider, "gemini_batch");
			assert.notEqual(
				usageRow.model,
				"gemini_batch",
				"recordAiUsage must record real Gemini model ID, not provider alias",
			);
		} finally {
			globalThis.fetch = origFetch;
			if (prevGroq !== undefined) process.env.GROQ_API_KEY = prevGroq;
			else delete process.env.GROQ_API_KEY;
			if (prevOpenAi !== undefined) process.env.OPENAI_API_KEY = prevOpenAi;
			else delete process.env.OPENAI_API_KEY;
			if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
			else delete process.env.GEMINI_API_KEY;
			if (prevDirect !== undefined) process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevDirect;
			else delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
			if (prevGw !== undefined) process.env.DENTE_AI_GATEWAY_URL = prevGw;
			else delete process.env.DENTE_AI_GATEWAY_URL;
			if (prevGwTok !== undefined) process.env.DENTE_AI_GATEWAY_TOKEN = prevGwTok;
			else delete process.env.DENTE_AI_GATEWAY_TOKEN;
		}
	});

	it("6. speech: geminiLiveStt blocks closed handleMessage, uses Zod, reconnects on sealed gateway, batch fallback warns, assemblyAi timer unref, providers dynamic, tts honors clinicLocale", async () => {
		// Zod parser rejects malformed error payloads
		assert.equal(parseGeminiLiveServerMessage(JSON.stringify({ error: { code: "bad", message: 123 } })), null);

		// Closed session ignores late 404 handleMessage and does not reopen WS
		const createdSockets: FakeWs[] = [];
		const closedSession = new GeminiLiveSession({
			apiKey: "synthetic-key",
			wsFactory: (url) => {
				const s = new FakeWs(url);
				createdSockets.push(s);
				return s;
			},
		});
		await closedSession.connect();
		const firstSock = createdSockets[0];
		assert.ok(firstSock);
		closedSession.close();
		firstSock.emit("message", JSON.stringify({ error: { code: 404, message: "not found" } }));
		await new Promise((r) => setTimeout(r, 20));
		assert.equal(createdSockets.length, 1, "Closed session must never initiate reconnect");

		// Sealed gateway reconnects with backoff on transient 1006 close
		const prevGw = process.env.DENTE_AI_GATEWAY_URL;
		const prevGwTok = process.env.DENTE_AI_GATEWAY_TOKEN;
		const prevDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		process.env.DENTE_AI_GATEWAY_URL = "https://relay.example.test/ai-gateway/v1";
		process.env.DENTE_AI_GATEWAY_TOKEN = "synthetic-gw-token";
		delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		try {
			const gwSockets: FakeWs[] = [];
			const gwSession = new GeminiLiveSession({
				sealedGatewayReconnectBaseMs: 5,
				maxRetryAttempts: 2,
				wsFactory: (url) => {
					const s = new FakeWs(url);
					gwSockets.push(s);
					return s;
				},
			});
			let sawReconnecting = false;
			gwSession.on("reconnecting", (evt: { mode?: string }) => {
				if (evt.mode === "sealed_gateway") sawReconnecting = true;
			});
			await gwSession.connect();
			assert.equal(gwSockets.length, 1);
			gwSockets[0]?.close(1006, "network drop");
			await new Promise((r) => setTimeout(r, 30));
			assert.equal(sawReconnecting, true, "Expected sealed_gateway reconnect event");
			assert.equal(gwSockets.length, 2, "Expected second WS created on transient drop");
			gwSession.close();
		} finally {
			if (prevGw !== undefined) process.env.DENTE_AI_GATEWAY_URL = prevGw;
			else delete process.env.DENTE_AI_GATEWAY_URL;
			if (prevGwTok !== undefined) process.env.DENTE_AI_GATEWAY_TOKEN = prevGwTok;
			else delete process.env.DENTE_AI_GATEWAY_TOKEN;
			if (prevDirect !== undefined) process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevDirect;
			else delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		}

		// geminiBatchTranscribe emits explicit warning on truncated JSON fallback
		const origFetch = globalThis.fetch;
		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({
					candidates: [
						{
							content: {
								parts: [{ text: "{\"text\": \"обрезанный ответ" }],
							},
						},
					],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		try {
			const batchRes = await transcribeGeminiBatch({
				audio: Buffer.from("RIFF0000WAVEfmt "),
				apiKey: "synthetic-batch-key",
				skipOutboundGuard: true,
			});
			assert.ok(
				batchRes.warnings.some((w) => w.includes("обрезан") || w.includes("повреждён")),
				`Expected truncation warning, got: ${JSON.stringify(batchRes.warnings)}`,
			);
		} finally {
			globalThis.fetch = origFetch;
		}

		// waitBetweenPolls calls timer.unref()
		const realSetTimeout = globalThis.setTimeout;
		let unrefCalled = false;
		globalThis.setTimeout = ((fn: () => void, ms?: number) => {
			const handle = realSetTimeout(fn, ms);
			const origUnref = handle.unref.bind(handle);
			handle.unref = () => {
				unrefCalled = true;
				return origUnref();
			};
			return handle;
		}) as typeof globalThis.setTimeout;
		try {
			await waitBetweenPolls(5);
			assert.equal(unrefCalled, true, "waitBetweenPolls must call timer.unref()");
		} finally {
			globalThis.setTimeout = realSetTimeout;
		}

		// getSpeechProviders computes statuses live from key pool / sealed gateway
		const prevGroq = process.env.GROQ_API_KEY;
		const prevGroqKeys = process.env.GROQ_API_KEYS;
		const prevGwTokenLive = process.env.DENTE_AI_GATEWAY_TOKEN;
		const prevSealedTokenLive = process.env.DENTE_SEALED_GATEWAY_TOKEN;
		delete process.env.DENTE_AI_GATEWAY_TOKEN;
		delete process.env.DENTE_SEALED_GATEWAY_TOKEN;
		delete process.env.GROQ_API_KEYS;
		process.env.GROQ_API_KEY = "synthetic-groq-live";
		try {
			const listWithKey = getSpeechProviders();
			const groqWithKey = listWithKey.find((p) => p.id === "groq_whisper");
			assert.equal(groqWithKey?.status, "usable_without_key");
			delete process.env.GROQ_API_KEY;
			const listWithoutKey = getSpeechProviders();
			const groqWithoutKey = listWithoutKey.find((p) => p.id === "groq_whisper");
			assert.equal(groqWithoutKey?.status, "needs_server_key");
		} finally {
			if (prevGroq !== undefined) process.env.GROQ_API_KEY = prevGroq;
			else delete process.env.GROQ_API_KEY;
			if (prevGroqKeys !== undefined) process.env.GROQ_API_KEYS = prevGroqKeys;
			else delete process.env.GROQ_API_KEYS;
			if (prevGwTokenLive !== undefined) process.env.DENTE_AI_GATEWAY_TOKEN = prevGwTokenLive;
			else delete process.env.DENTE_AI_GATEWAY_TOKEN;
			if (prevSealedTokenLive !== undefined) process.env.DENTE_SEALED_GATEWAY_TOKEN = prevSealedTokenLive;
			else delete process.env.DENTE_SEALED_GATEWAY_TOKEN;
		}

		// clinicalTtsRouter uses clinicLocale instead of hardcoded ru-RU or host locale when lang omitted
		let capturedLang = "";
		const localAudio = Buffer.alloc(64, 1);
		const ttsRes = await synthesizeClinicalSpeech(
			{
				text: "Тестовая реплика",
				clinicLocale: "kk-KZ",
				privacyMode: "rf_only",
			},
			{
				cache: createZeroPhiTtsCache(),
				localSynthesizer: async ({ lang }) => {
					capturedLang = lang;
					return localAudio;
				},
			},
		);
		assert.equal(ttsRes.kind, "audio");
		assert.equal(capturedLang, "kk-KZ");
	});
});
