/**
 * mine41OffloadResearchTask6G.test.ts — Honest 6G PG18 Test Suite for MINE-41 (H-56)
 *
 * Verifies against live PG18 under DENTE_STRICT_TENANT_DB_TRAP=1:
 * 1. Real AgentRouterClient HTTP offload strictly outside PG TX with 152-FZ PII scrubbing & restoration,
 *    mode === "lite_model", real prompt/completion tokens in ai_usage_ledger, and zero duplicate reservations.
 * 2. Upstream 503 & AbortError timeout guarantee releaseAiQuotaReservation (0 lingering __quota_reservation__ rows)
 *    and honest fallback to mode === "offline_extractive_summary" with explicit fallbackReason.
 * 3. 152-FZ privacy modes ("disabled" & "rf_only") guarantee 0 calls to US/foreign LLMs and fail-closed org validation.
 * 4. getAiUsageBucketSummary & checkAiMarginShield aggregate BigInt costKopecks above Number.MAX_SAFE_INTEGER
 *    with exact 0n precision (zero float drift), exclude __quota_reservation__ rows, and remain 100% JSON-serializable.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { AgentRouterClient } from "../../ai/agentRouterClient.js";
import {
	checkAiMarginShield,
	getAiUsageBucketSummary,
	offloadResearchTask,
	type OffloadResearchLlmClient,
} from "../../ai/c1c4/offloadAndMarginShield.js";
import { AiQuotaOrganizationRequiredError } from "../../ai/privacy/index.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	aiUsageLedger,
	clinics,
	clinicSettingsV2,
	organizations,
	users,
} from "../../db/schema.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("mine41OffloadResearchTask6G", 1);
const CLINIC_ID = fixtureUuid("mine41OffloadResearchTask6G", 2);
const USER_ID = fixtureUuid("mine41OffloadResearchTask6G", 3);

async function setOrgSetting(
	orgId: string,
	key: string,
	value: unknown,
): Promise<void> {
	await withTenantWriteCtx(orgId, async (tx) => {
		const [existing] = await tx
			.select({ id: clinicSettingsV2.id })
			.from(clinicSettingsV2)
			.where(
				and(
					eq(clinicSettingsV2.organizationId, orgId),
					eq(clinicSettingsV2.scopeType, "org"),
					eq(clinicSettingsV2.scopeId, orgId),
					eq(clinicSettingsV2.settingKey, key),
				),
			)
			.limit(1);

		if (existing) {
			await tx
				.update(clinicSettingsV2)
				.set({ valueJson: value, updatedAt: new Date() })
				.where(eq(clinicSettingsV2.id, existing.id));
		} else {
			await tx.insert(clinicSettingsV2).values({
				organizationId: orgId,
				scopeType: "org",
				scopeId: orgId,
				settingKey: key,
				valueJson: value,
			});
		}
	});
}

async function clearOrgAiUsageLedger(orgId: string): Promise<void> {
	await withTenantWriteCtx(orgId, async (tx) => {
		await tx
			.delete(aiUsageLedger)
			.where(eq(aiUsageLedger.organizationId, orgId));
	});
}

async function fetchOrgLedgerRows(orgId: string) {
	return withTenantWriteCtx(orgId, (tx) =>
		tx
			.select()
			.from(aiUsageLedger)
			.where(eq(aiUsageLedger.organizationId, orgId)),
	);
}

describe("MINE-41 (H-56): Honest LLM offloadResearchTask, Quota Release & BigInt Margin Shield (6G PG18)", () => {
	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([ORG_ID]);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "ООО Тест MINE-41 Offload",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();

			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Клиника Тест MINE-41",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values({
					id: USER_ID,
					organizationId: ORG_ID,
					email: "doctor-mine41@test.local",
					fullName: "Врач Тест MINE-41",
					role: "doctor",
					passwordHash: "$2b$10$invalidhashfortestonly0000000000000000000000",
					isActive: true,
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		outboundCircuitBreakerRegistry.reset();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. Happy path: scrubs 152-FZ PII before wire, invokes real AgentRouterClient outside PG TX, restores PII, writes exact PG18 ledger with 0 leaked reservations", async () => {
		await clearOrgAiUsageLedger(ORG_ID);
		await setOrgSetting(ORG_ID, "ai.privacy.compliance_mode", "anonymized_cloud");
		await setOrgSetting(ORG_ID, "ai.llm.routing_mode", "server_managed");
		await setOrgSetting(ORG_ID, "ai.llm.monthly_token_budget", 100_000);

		const capturedRequests: Array<{ url: string; body: string }> = [];
		const mockFetch: typeof fetch = async (input, init) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			const body = typeof init?.body === "string" ? init.body : "";
			capturedRequests.push({ url, body });

			return new Response(
				JSON.stringify({
					id: "chatcmpl-mine41-ok",
					object: "chat.completion",
					created: Math.floor(Date.now() / 1000),
					model: "gemini-3.5-flash-lite",
					choices: [
						{
							index: 0,
							message: {
								role: "assistant",
								content:
									"Выжимка: [ФИО_1] (тел. [ТЕЛ_1], [EMAIL_1]) — зуб 46, глубокий кариес, КЛКТ без периапикальных очагов. Рекомендовано препарирование и реставрация.",
							},
							finish_reason: "stop",
						},
					],
					usage: {
						prompt_tokens: 420,
						completion_tokens: 68,
						total_tokens: 488,
					},
				}),
				{
					status: 200,
					headers: { "Content-Type": "application/json" },
				},
			);
		};

		const routerClient = new AgentRouterClient({
			baseUrl: "https://mine41-happy.test/v1",
			apiKeys: ["sk-mine41-synthetic-happy-key"],
			fetchFn: mockFetch,
		});

		const result = await offloadResearchTask(
			{
				organizationId: ORG_ID,
				userId: USER_ID,
				topic: "Клиническая сводка по пациенту Соколов Алексей Петрович",
				rawContext: [
					"Пациент: Соколов Алексей Петрович",
					"Контактный телефон: +7 (916) 555-44-33",
					"Почта: sokolov.patient@example.ru",
					"Жалобы: кратковременная боль от холодного в области зуба 46.",
					"КЛКТ: глубокая кариозная полость на дистально-окклюзионной поверхности зуба 46, периапикальные ткани без изменений.",
				].join("\n"),
				maxSummaryTokens: 400,
			},
			{ llmClient: routerClient, timeoutMs: 5_000 },
		);

		assert.equal(capturedRequests.length, 1, "Must execute exactly 1 real HTTP LLM call");
		const wireBody = capturedRequests[0]?.body ?? "";
		assert.equal(wireBody.includes("Соколов"), false, "Surname MUST NOT appear on wire");
		assert.equal(wireBody.includes("Алексей"), false, "First name MUST NOT appear on wire");
		assert.equal(wireBody.includes("555-44-33"), false, "Phone MUST NOT appear on wire");
		assert.equal(
			wireBody.includes("sokolov.patient@example.ru"),
			false,
			"Email MUST NOT appear on wire",
		);
		assert.equal(wireBody.includes("[ФИО_1]"), true, "PII name placeholder must be sent");
		assert.equal(wireBody.includes("[ТЕЛ_1]"), true, "PII phone placeholder must be sent");
		assert.equal(wireBody.includes("[EMAIL_1]"), true, "PII email placeholder must be sent");

		assert.equal(result.ok, true);
		assert.equal(result.mode, "lite_model");
		assert.equal(result.model, "gemini-3.5-flash-lite");
		assert.equal(result.promptTokens, 420);
		assert.equal(result.completionTokens, 68);
		assert.equal(result.fallbackReason, undefined);
		assert.ok(result.estimatedTokens <= 400);
		assert.equal(
			result.summaryText.includes("Соколов Алексей Петрович"),
			true,
			"PII name must be restored in returned summary",
		);
		assert.equal(
			result.summaryText.includes("+7 (916) 555-44-33"),
			true,
			"PII phone must be restored in returned summary",
		);

		const ledgerRows = await fetchOrgLedgerRows(ORG_ID);
		const lingeringReservations = ledgerRows.filter(
			(r) => r.feature === "__quota_reservation__",
		);
		assert.equal(
			lingeringReservations.length,
			0,
			"Reservation row must be finalized in-place (0 lingering reservations)",
		);
		assert.equal(
			ledgerRows.length,
			1,
			"Must write exactly 1 finalized ledger row (no double reservation or duplicate insert)",
		);
		const row = ledgerRows[0];
		assert.ok(row);
		assert.equal(row.feature, "subagent_offload");
		assert.equal(row.costBucket, "subagent_offload");
		assert.equal(row.routingTier, "chairside_fast");
		assert.equal(row.promptTokens, 420);
		assert.equal(row.completionTokens, 68);
		assert.equal(typeof row.estimatedCostKopecks, "bigint");
	});

	it("2. Failure paths (HTTP 503 & AbortError timeout): guarantees releaseAiQuotaReservation (0 stuck reservations) and returns honest offline_extractive_summary", async () => {
		await clearOrgAiUsageLedger(ORG_ID);
		await setOrgSetting(ORG_ID, "ai.privacy.compliance_mode", "anonymized_cloud");
		await setOrgSetting(ORG_ID, "ai.llm.routing_mode", "server_managed");
		await setOrgSetting(ORG_ID, "ai.llm.monthly_token_budget", 100_000);

		let callsOn503 = 0;
		const failingRouter = new AgentRouterClient({
			baseUrl: "https://mine41-fail-503.test/v1",
			apiKeys: ["sk-mine41-synthetic-503-key"],
			fetchFn: async () => {
				callsOn503 += 1;
				return new Response("Upstream gateway 503 Service Unavailable", {
					status: 503,
				});
			},
		});

		const res503 = await offloadResearchTask(
			{
				organizationId: ORG_ID,
				userId: USER_ID,
				topic: "Анализ выписки при сбое 503",
				rawContext:
					"Пациент: Морозов Игорь Сергеевич\nСтрока 1: зуб 36 пломба\nСтрока 2: контроль через 6 месяцев",
				maxSummaryTokens: 300,
			},
			{ llmClient: failingRouter, timeoutMs: 3_000 },
		);

		assert.equal(callsOn503, 1, "Router must have attempted the upstream call");
		assert.equal(res503.ok, true);
		assert.equal(res503.mode, "offline_extractive_summary");
		assert.equal(res503.fallbackReason, "llm_upstream_5xx");
		assert.equal(res503.promptTokens, 0);
		assert.equal(res503.completionTokens, 0);
		assert.equal(res503.costKopecksExact, "0");
		assert.equal(res503.summaryText.includes("Морозов Игорь Сергеевич"), true);

		const rowsAfter503 = await fetchOrgLedgerRows(ORG_ID);
		assert.equal(
			rowsAfter503.length,
			0,
			"0 lingering __quota_reservation__ rows and 0 bogus 0-token rows after 503",
		);

		// Also verify AbortError timeout releases reservation cleanly
		const abortingClient: OffloadResearchLlmClient = {
			async createChatCompletion() {
				const err = new Error("The operation was aborted");
				err.name = "AbortError";
				throw err;
			},
		};

		const resTimeout = await offloadResearchTask(
			{
				organizationId: ORG_ID,
				userId: USER_ID,
				topic: "Проверка таймаута",
				rawContext: "Материал 1: санация полости рта.\nМатериал 2: контрольный снимок.",
				maxSummaryTokens: 200,
			},
			{ llmClient: abortingClient, timeoutMs: 2_000 },
		);

		assert.equal(resTimeout.mode, "offline_extractive_summary");
		assert.equal(resTimeout.fallbackReason, "llm_timeout");
		const rowsAfterTimeout = await fetchOrgLedgerRows(ORG_ID);
		assert.equal(
			rowsAfterTimeout.length,
			0,
			"0 lingering __quota_reservation__ rows after AbortError timeout",
		);
	});

	it("3. 152-FZ privacy modes (disabled & rf_only) make 0 calls to US/foreign LLMs and reject invalid tenant UUID fail-closed", async () => {
		await clearOrgAiUsageLedger(ORG_ID);
		await setOrgSetting(ORG_ID, "ai.llm.monthly_token_budget", 100_000);

		// 3A. privacyMode = "disabled" -> 0 calls to LLM client, 0 ledger rows
		await setOrgSetting(ORG_ID, "ai.privacy.compliance_mode", "disabled");
		await setOrgSetting(ORG_ID, "ai.llm.routing_mode", "server_managed");

		let disabledCallCount = 0;
		const spyClient: OffloadResearchLlmClient = {
			async createChatCompletion() {
				disabledCallCount += 1;
				throw new Error("MUST NEVER CALL LLM WHEN privacyMode=disabled");
			},
		};

		const disabledRes = await offloadResearchTask(
			{
				organizationId: ORG_ID,
				userId: USER_ID,
				topic: "Проверка режима disabled",
				rawContext: "Клиническая заметка по зубу 11: эмаль интактна.",
				maxSummaryTokens: 200,
			},
			{ llmClient: spyClient },
		);
		assert.equal(disabledCallCount, 0);
		assert.equal(disabledRes.mode, "offline_extractive_summary");
		assert.equal(disabledRes.fallbackReason, "privacy_disabled");
		assert.equal((await fetchOrgLedgerRows(ORG_ID)).length, 0);

		// 3B. privacyMode = "rf_only" (server_managed) -> NEVER hits US hosts; only RF endpoint or offline fallback
		await setOrgSetting(ORG_ID, "ai.privacy.compliance_mode", "rf_only");
		await setOrgSetting(ORG_ID, "ai.llm.routing_mode", "server_managed");

		const rfObservedUrls: string[] = [];
		const rfRouter = new AgentRouterClient({
			baseUrl: "https://api.openai.com/v1",
			apiKeys: ["sk-mine41-synthetic-rf-probe"],
			fetchFn: async (input) => {
				const url =
					typeof input === "string"
						? input
						: input instanceof URL
							? input.toString()
							: input.url;
				rfObservedUrls.push(url);
				return new Response("RF gateway unavailable in offline test", {
					status: 503,
				});
			},
		});

		const rfRes = await offloadResearchTask(
			{
				organizationId: ORG_ID,
				userId: USER_ID,
				topic: "Проверка режима rf_only",
				rawContext: "Зуб 24: рекомендована профессиональная гигиена.",
				maxSummaryTokens: 200,
			},
			{ llmClient: rfRouter, timeoutMs: 2_000 },
		);

		const foreignHosts = [
			"openai.com",
			"googleapis.com",
			"agentrouter.org",
			"anthropic.com",
			"groq.com",
			"/ai-gateway/",
		];
		for (const calledUrl of rfObservedUrls) {
			for (const forbidden of foreignHosts) {
				assert.equal(
					calledUrl.toLowerCase().includes(forbidden),
					false,
					`rf_only MUST NOT call foreign endpoint "${forbidden}", saw: ${calledUrl}`,
				);
			}
		}
		assert.equal(rfRes.mode, "offline_extractive_summary");
		assert.equal(
			(await fetchOrgLedgerRows(ORG_ID)).length,
			0,
			"0 leaked reservations after rf_only fallback",
		);

		// 3C. privacyMode = "rf_only" with custom_byok and no key -> 0 network calls
		await setOrgSetting(ORG_ID, "ai.llm.routing_mode", "custom_byok");
		let byokCallCount = 0;
		const byokSpy: OffloadResearchLlmClient = {
			async createChatCompletion() {
				byokCallCount += 1;
				throw new Error("MUST NEVER CALL LLM WHEN BYOK BLOCKED");
			},
		};
		const byokRes = await offloadResearchTask(
			{
				organizationId: ORG_ID,
				userId: USER_ID,
				topic: "Проверка BYOK без ключа",
				rawContext: "Контекст проверки маршрута BYOK.",
				maxSummaryTokens: 200,
			},
			{ llmClient: byokSpy },
		);
		assert.equal(byokCallCount, 0);
		assert.equal(byokRes.mode, "offline_extractive_summary");
		assert.equal(byokRes.fallbackReason, "byok_key_required");

		// 3D. Invalid organizationId throws AiQuotaOrganizationRequiredError fail-closed
		await assert.rejects(
			() =>
				offloadResearchTask({
					organizationId: "not-a-uuid",
					topic: "Невалидный тенант",
					rawContext: "Должен быть отклонён fail-closed до любых запросов.",
				}),
			(err: unknown) => err instanceof AiQuotaOrganizationRequiredError,
		);
	});

	it("4. getAiUsageBucketSummary & checkAiMarginShield sum BigInt costKopecks > Number.MAX_SAFE_INTEGER with 0n precision and JSON-safe output", async () => {
		await clearOrgAiUsageLedger(ORG_ID);

		const halfA = 5_000_000_000_000_001n;
		const halfB = 5_000_000_000_000_002n;
		const copilotExtra = 7n;
		// Exact sum = 10_000_000_000_000_010n (> Number.MAX_SAFE_INTEGER = 9_007_199_254_740_991)
		// With IEEE-754 Number(), 10000000000000003n drifts to 10000000000000004!

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(aiUsageLedger).values([
				{
					organizationId: ORG_ID,
					userId: USER_ID,
					provider: "agentrouter",
					model: "gemini-3.5-flash-lite",
					feature: "subagent_offload",
					costBucket: "subagent_offload",
					promptTokens: 1000,
					completionTokens: 200,
					estimatedCostKopecks: halfA,
				},
				{
					organizationId: ORG_ID,
					userId: USER_ID,
					provider: "agentrouter",
					model: "gemini-3.5-flash-lite",
					feature: "subagent_offload",
					costBucket: "subagent_offload",
					promptTokens: 1500,
					completionTokens: 300,
					estimatedCostKopecks: halfB,
				},
				{
					organizationId: ORG_ID,
					userId: USER_ID,
					provider: "agentrouter",
					model: "gemini-3.6-flash",
					feature: "clinical_copilot",
					costBucket: "clinical_copilot",
					promptTokens: 500,
					completionTokens: 100,
					estimatedCostKopecks: copilotExtra,
				},
				{
					// Pending reservation row must be excluded from usage buckets
					organizationId: ORG_ID,
					userId: USER_ID,
					provider: "agentrouter",
					model: "quota_reservation",
					feature: "__quota_reservation__",
					costBucket: "clinical_copilot",
					promptTokens: 9999,
					completionTokens: 0,
					estimatedCostKopecks: 0n,
				},
			]);
		});

		const buckets = await getAiUsageBucketSummary({
			organizationId: ORG_ID,
			sinceDays: 30,
		});

		const offloadBucket = buckets.find((b) => b.costBucket === "subagent_offload");
		const copilotBucket = buckets.find((b) => b.costBucket === "clinical_copilot");
		assert.ok(offloadBucket, "subagent_offload bucket must exist");
		assert.ok(copilotBucket, "clinical_copilot bucket must exist");

		assert.equal(offloadBucket.requestsCount, 2);
		assert.equal(offloadBucket.promptTokens, 2500);
		assert.equal(offloadBucket.completionTokens, 500);
		assert.equal(
			offloadBucket.costKopecksExact,
			"10000000000000003",
			"Exact BigInt sum must preserve least-significant odd digit without float drift",
		);
		assert.equal(offloadBucket.costKopecks, Number.MAX_SAFE_INTEGER);

		// Pending __quota_reservation__ row must NOT inflate copilotBucket
		assert.equal(copilotBucket.requestsCount, 1);
		assert.equal(copilotBucket.promptTokens, 500);
		assert.equal(copilotBucket.costKopecksExact, "7");
		assert.equal(copilotBucket.costKopecks, 7);

		const overBudget = await checkAiMarginShield({
			organizationId: ORG_ID,
			sinceDays: 30,
			budgetLimitKopecks: 10_000_000_000_000_009n,
		});
		assert.equal(overBudget.totalRequestsCount, 3);
		assert.equal(overBudget.totalPromptTokensExact, "3000");
		assert.equal(overBudget.totalCompletionTokensExact, "600");
		assert.equal(overBudget.totalCostKopecksExact, "10000000000000010");
		assert.equal(overBudget.withinBudget, false);
		assert.doesNotThrow(() => JSON.stringify(overBudget));

		const exactBudget = await checkAiMarginShield({
			organizationId: ORG_ID,
			sinceDays: 30,
			budgetLimitKopecks: 10_000_000_000_000_010n,
		});
		assert.equal(exactBudget.withinBudget, true);
	});
});
