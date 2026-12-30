/**
 * batch177ByokKeyLeakAndChatSchema6G.test.ts
 *
 * 6G regression & mutation-killing suite for Batch177:
 * 1. P0 BYOK key leak guard in `validateUniversalApiKeyLive` (`modelAdapters.ts`):
 *    - `openrouter` defaults to `https://openrouter.ai/api/v1` and normalizes bare `https://openrouter.ai`.
 *    - Unknown/future providers (`qwen`, `future_ai`, `custom`) WITHOUT explicit `customBaseUrl`
 *      (or with whitespace-only `customBaseUrl`) NEVER fall back to `https://api.openai.com/v1`
 *      and execute 0 `fetch` calls.
 *    - Explicit `customBaseUrl` works for future OpenAI-compatible providers without sending OpenAI's default model.
 *    - Explicit `openai` continues defaulting to `https://api.openai.com/v1`.
 * 2. `routeClinicalTask` (`clinicalModelRouter.ts`):
 *    - `custom_byok` with `byokProvider: "openrouter"` resolves `https://openrouter.ai/api/v1`
 *      and normalizes bare `https://openrouter.ai`.
 * 3. `POST /api/agent/chat` & `agentChatBodySchema` (`agentChatRoutes.ts`):
 *    - Uses `AI_PROVIDER_ID_SCHEMA.optional()` — accepts `qwen`, `openrouter`, `yandexgpt`, `future_ai`
 *      (trimming surrounding spaces) and rejects `../`, `UPPER`, spaces, SQL quotes, empty, >64 chars, non-strings.
 *    - Real Fastify HTTP boundary returns 400 for invalid `byokProvider` and 401 when unauthenticated.
 * 4. WCAG-safe `#0f766e` (no `#0d9488`) in the 4 `packages/shared/src/` renderers & presets:
 *    - `renderOrthodonticPresentationHtml`, `renderDigitalSignatureStampHtml` (`simple`),
 *      `generatePaperVerifiedSignatureSvg`, and `CALL_OUTCOME_PRESETS.booked`.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { organizations, users } from "../../db/schema.js";
import { routeClinicalTask } from "../../ai/clinicalModelRouter.js";
import { validateUniversalApiKeyLive } from "../../ai/router/modelAdapters.js";
import {
	agentChatBodySchema,
	registerAgentChatRoutes,
} from "../../routes/agent/agentChatRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createEmptyOrthodonticSession } from "../../../../../packages/shared/src/diagnostics/photoProtocol/beforeAfterComparator.js";
import { renderOrthodonticPresentationHtml } from "../../../../../packages/shared/src/diagnostics/photoProtocol/photoPresentationExporter.js";
import { renderDigitalSignatureStampHtml } from "../../../../../packages/shared/src/crypto/visualSignatureStamp.js";
import { generatePaperVerifiedSignatureSvg } from "../../../../../packages/shared/src/clinical/informedConsentEngine.js";
import { CALL_OUTCOME_PRESETS } from "../../../../../packages/shared/src/telephony/outcomeTypes.js";

const VALID_DYNAMIC_PROVIDERS = [
	"qwen",
	"openrouter",
	"yandexgpt",
	"gigachat",
	"custom",
	"future_ai",
	"provider.v2-beta_1",
	"  qwen  ",
] as const;

const INVALID_PROVIDER_IDS: readonly unknown[] = [
	"",
	"   ",
	"../",
	"../evil",
	"foo..bar",
	".leadingdot",
	"has space",
	"openai' OR 1=1--",
	'bad"quote',
	"UPPER",
	"OpenAI",
	"a".repeat(65),
	123,
	null,
];

function createOkChatFetch(captured: { urls: string[]; bodies: string[] }): typeof fetch {
	return async (url, init) => {
		captured.urls.push(String(url));
		captured.bodies.push(typeof init?.body === "string" ? init.body : "");
		return new Response(
			JSON.stringify({ choices: [{ message: { content: "pong" } }] }),
			{ status: 200, headers: { "Content-Type": "application/json" } },
		);
	};
}

describe("Batch177 — BYOK Key Leak Guard, Agent Chat Schema & Shared Teal (6G)", () => {
	let server: FastifyInstance;
	const orgId = fixtureUuid("batch177-byok-chat", 1);
	const userId = fixtureUuid("batch177-byok-chat", 2);
	let clinicToken: string;
	let staffToken: string;

	before(async () => {
		await purgeFixtureOrganizations([orgId]);
		await withFixtureTenant(orgId, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: orgId, name: "Клиника Тест Batch177" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: userId,
					organizationId: orgId,
					fullName: "Врач Тест Batch177",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		server = Fastify({ logger: false });
		await server.register(registerAgentChatRoutes);
		await server.ready();

		clinicToken = signToken({ organizationId: orgId, role: "clinic" }, authTokenSecret(), 3600);
		staffToken = signToken(
			{ organizationId: orgId, userId, role: "doctor" },
			authTokenSecret(),
			3600,
		);
	});

	after(async () => {
		await withFixtureTenant(orgId, async (tx) => {
			await tx.delete(users).where(eq(users.id, userId));
		});
		await purgeFixtureOrganizations([orgId]);
		await server.close();
	});

	it("1. validateUniversalApiKeyLive refuses unknown/future providers without baseUrl (0 fetch calls, no OpenAI leak)", async () => {
		for (const prov of ["qwen", "future_ai", "custom", "vendor_2030"] as const) {
			for (const baseUrl of [undefined, "", "   "] as const) {
				const captured = { urls: [] as string[], bodies: [] as string[] };
				const res = await validateUniversalApiKeyLive(
					prov,
					"sk-secret-do-not-leak-to-openai",
					undefined,
					baseUrl,
					createOkChatFetch(captured),
				);
				assert.equal(res.valid, false, `Expected failure for provider="${prov}" baseUrl=${JSON.stringify(baseUrl)}`);
				assert.equal(res.baseUrl, "");
				assert.equal(res.provider, prov);
				assert.equal(
					res.error,
					"Укажите адрес сервера (Base URL) для выбранного провайдера",
				);
				assert.equal(
					captured.urls.length,
					0,
					`Zero outbound HTTP requests allowed for provider="${prov}" without baseUrl`,
				);
			}
		}
	});

	it("2. validateUniversalApiKeyLive preserves OpenRouter default/normalization, OpenAI default, and explicit future baseUrl", async () => {
		const orDefault = { urls: [] as string[], bodies: [] as string[] };
		const orDefaultRes = await validateUniversalApiKeyLive(
			"openrouter",
			"sk-or-synthetic-1",
			undefined,
			undefined,
			createOkChatFetch(orDefault),
		);
		assert.equal(orDefaultRes.valid, true);
		assert.equal(orDefaultRes.baseUrl, "https://openrouter.ai/api/v1");
		assert.deepEqual(orDefault.urls, ["https://openrouter.ai/api/v1/chat/completions"]);

		const orBare = { urls: [] as string[], bodies: [] as string[] };
		const orBareRes = await validateUniversalApiKeyLive(
			"openrouter",
			"sk-or-synthetic-2",
			"qwen/qwen-synthetic",
			"https://openrouter.ai/",
			createOkChatFetch(orBare),
		);
		assert.equal(orBareRes.valid, true);
		assert.equal(orBareRes.baseUrl, "https://openrouter.ai/api/v1");
		assert.deepEqual(orBare.urls, ["https://openrouter.ai/api/v1/chat/completions"]);

		const openaiCap = { urls: [] as string[], bodies: [] as string[] };
		const openaiRes = await validateUniversalApiKeyLive(
			"openai",
			"sk-openai-synthetic-1",
			"gpt-4o-mini",
			undefined,
			createOkChatFetch(openaiCap),
		);
		assert.equal(openaiRes.valid, true);
		assert.equal(openaiRes.baseUrl, "https://api.openai.com/v1");
		assert.deepEqual(openaiCap.urls, ["https://api.openai.com/v1/chat/completions"]);

		const futureCap = { urls: [] as string[], bodies: [] as string[] };
		const futureRes = await validateUniversalApiKeyLive(
			"future_ai",
			"sk-future-synthetic-1",
			undefined,
			"https://api.future-llm.example/v1",
			createOkChatFetch(futureCap),
		);
		assert.equal(futureRes.valid, true);
		assert.equal(futureRes.baseUrl, "https://api.future-llm.example/v1");
		assert.deepEqual(futureCap.urls, ["https://api.future-llm.example/v1/chat/completions"]);
		const sentPayload: unknown = JSON.parse(futureCap.bodies[0] ?? "{}");
		const sentModel =
			sentPayload && typeof sentPayload === "object"
				? Reflect.get(sentPayload, "model")
				: undefined;
		assert.equal(sentModel, "", "Unknown provider with customBaseUrl must not silently borrow OpenAI's default model");
	});

	it("3. routeClinicalTask resolves openrouter BYOK default baseUrl and normalizes bare origin", () => {
		const resDefault = routeClinicalTask({
			messages: [{ role: "user", content: "Привет" }],
			modelRoutingMode: "custom_byok",
			byokProvider: "openrouter",
			byokApiKey: "sk-or-route-synthetic",
		});
		assert.equal(resDefault.provider, "openrouter");
		assert.equal(resDefault.baseUrl, "https://openrouter.ai/api/v1");

		const resBare = routeClinicalTask({
			messages: [{ role: "user", content: "Привет" }],
			modelRoutingMode: "custom_byok",
			byokProvider: "openrouter",
			byokApiKey: "sk-or-route-synthetic",
			byokBaseUrl: "https://openrouter.ai/",
		});
		assert.equal(resBare.provider, "openrouter");
		assert.equal(resBare.baseUrl, "https://openrouter.ai/api/v1");
	});

	it("4. agentChatBodySchema and POST /api/agent/chat enforce AI_PROVIDER_ID_SCHEMA on byokProvider", async () => {
		for (const rawProvider of VALID_DYNAMIC_PROVIDERS) {
			const parsed = agentChatBodySchema.safeParse({
				messages: [{ role: "user", content: "Привет" }],
				byokProvider: rawProvider,
			});
			assert.equal(parsed.success, true, `Expected schema to accept "${rawProvider}"`);
			if (parsed.success) {
				assert.equal(parsed.data.byokProvider, rawProvider.trim());
			}
		}

		const omitted = agentChatBodySchema.safeParse({
			messages: [{ role: "user", content: "Привет" }],
		});
		assert.equal(omitted.success, true);

		for (const invalid of INVALID_PROVIDER_IDS) {
			const parsed = agentChatBodySchema.safeParse({
				messages: [{ role: "user", content: "Привет" }],
				byokProvider: invalid,
			});
			assert.equal(parsed.success, false, `Expected schema to reject ${JSON.stringify(invalid)}`);

			const httpRes = await server.inject({
				method: "POST",
				url: "/api/agent/chat",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"content-type": "application/json",
				},
				payload: {
					messages: [{ role: "user", content: "Привет" }],
					byokProvider: invalid,
				},
			});
			assert.equal(
				httpRes.statusCode,
				400,
				`Expected HTTP 400 for byokProvider=${JSON.stringify(invalid)}, got ${httpRes.statusCode}`,
			);
			const body = httpRes.json();
			assert.equal(body.error, "ValidationError");
			assert.equal(body.message, "Некорректное тело запроса для агента");
		}

		const unauthRes = await server.inject({
			method: "POST",
			url: "/api/agent/chat",
			headers: { "content-type": "application/json" },
			payload: {
				messages: [{ role: "user", content: "Привет" }],
				byokProvider: "qwen",
			},
		});
		assert.equal(unauthRes.statusCode, 401);
	});

	it("5. Shared HTML/SVG exporters and call outcome presets emit WCAG-safe #0f766e without #0d9488", () => {
		const session = createEmptyOrthodonticSession({
			id: "photo-b177-1",
			patientId: "pat-b177-1",
			patientName: "Тестовый Пациент",
			doctorName: "Тестовый Врач",
			clinicName: "Тестовая Клиника",
			stage: "pre_treatment",
			sessionDate: "2026-12-30",
		});
		const presentationHtml = renderOrthodonticPresentationHtml(session);
		assert.equal(presentationHtml.includes("--teal: #0f766e;"), true);
		assert.equal(presentationHtml.includes("#0d9488"), false);

		const simpleStampHtml = renderDigitalSignatureStampHtml({
			signatureType: "simple",
			certificateSubject: "Врач Тест",
		});
		assert.equal(simpleStampHtml.includes("#0f766e"), true);
		assert.equal(simpleStampHtml.includes("#0d9488"), false);

		const paperSvg = generatePaperVerifiedSignatureSvg({
			patientFullName: "Пациент Тест",
			integrityHash: "abcdef0123456789abcd",
		});
		assert.equal(paperSvg.includes("#0f766e"), true);
		assert.equal(paperSvg.includes("#0d9488"), false);

		assert.equal(CALL_OUTCOME_PRESETS.booked.color, "#0f766e");
		assert.notEqual(CALL_OUTCOME_PRESETS.booked.color, "#0d9488");
	});
});
