/**
 * batch168ByokProviderSchema6G.test.ts
 *
 * 6G regression & mutation-killing suite for Batch168 (A):
 * - PUT /api/agent/settings (provider & byokProvider) and POST /api/agent/validate-key
 *   accept dynamic manifest provider IDs (qwen, openrouter, yandexgpt, gigachat, custom, future_ai)
 *   and reject empty, whitespace-only, traversal, double-dot, spaces, SQL quotes, UPPER, >64 chars, non-strings.
 * - Reuses live SSOT `getSettingDefinition("ai.llm.provider").schema` (`AI_PROVIDER_ID_SCHEMA`).
 * - Enforces auth (401) and required idempotency header (400) on PUT /api/agent/settings.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { getSettingDefinition } from "@dental/shared";
import { doctorPreferences, organizations, users } from "../../db/schema.js";
import { registerAgentRoutes } from "../../routes/agentRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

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

describe("Batch168 — Dynamic AI Provider ID Schema on Agent Settings & Validate-Key (6G)", () => {
	let server: FastifyInstance;
	const orgId = fixtureUuid("batch168-byok-provider", 1);
	const userId = fixtureUuid("batch168-byok-provider", 2);
	let clinicToken: string;
	let staffToken: string;

	before(async () => {
		await purgeFixtureOrganizations([orgId]);
		await withFixtureTenant(orgId, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: orgId, name: "Клиника Тест Batch168 BYOK" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: userId,
					organizationId: orgId,
					fullName: "Врач Тест Провайдеров",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		server = Fastify({ logger: false });
		await server.register(registerAgentRoutes);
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
			await tx.delete(doctorPreferences).where(eq(doctorPreferences.organizationId, orgId));
		});
		await purgeFixtureOrganizations([orgId]);
		await server.close();
	});

	it("1. SSOT ai.llm.provider schema agrees with accepted and rejected provider IDs", () => {
		const def = getSettingDefinition("ai.llm.provider");
		assert.ok(def, "ai.llm.provider must exist in shared settings registry");

		for (const valid of VALID_DYNAMIC_PROVIDERS) {
			const res = def.schema.safeParse(valid);
			assert.equal(res.success, true, `Expected SSOT schema to accept ${String(valid)}`);
			assert.equal(res.data, valid.trim());
		}

		for (const invalid of INVALID_PROVIDER_IDS) {
			assert.equal(
				def.schema.safeParse(invalid).success,
				false,
				`Expected SSOT schema to reject ${String(invalid)}`,
			);
		}
	});

	it("2. PUT /api/agent/settings accepts dynamic provider and byokProvider values and persists trimmed IDs", async () => {
		for (const rawProvider of VALID_DYNAMIC_PROVIDERS) {
			const expected = rawProvider.trim();
			const putRes = await server.inject({
				method: "PUT",
				url: "/api/agent/settings",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
				},
				payload: {
					settings: {
						modelRoutingMode: "custom_byok",
						provider: rawProvider,
						byokProvider: rawProvider,
						byokModel: "acme/future-model-1",
					},
				},
			});
			assert.equal(
				putRes.statusCode,
				200,
				`Expected 200 for provider="${rawProvider}", got ${putRes.statusCode}: ${putRes.body}`,
			);
			const body = putRes.json();
			assert.equal(body.ok, true);
			assert.equal(body.settings?.provider, expected);
			assert.equal(body.settings?.byokProvider, expected);
		}

		const getRes = await server.inject({
			method: "GET",
			url: "/api/agent/settings",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
		});
		assert.equal(getRes.statusCode, 200);
		assert.equal(getRes.json().settings?.byokProvider, "qwen");
	});

	it("3. PUT /api/agent/settings rejects traversal, spaces, quotes, UPPER, >64 chars, empty, and non-strings", async () => {
		for (const invalid of INVALID_PROVIDER_IDS) {
			for (const field of ["byokProvider", "provider"] as const) {
				const res = await server.inject({
					method: "PUT",
					url: "/api/agent/settings",
					headers: {
						[CLINIC_TOKEN_HEADER]: clinicToken,
						[STAFF_TOKEN_HEADER]: staffToken,
						"content-type": "application/json",
						"idempotency-key": randomUUID(),
					},
					payload: {
						settings: {
							[field]: invalid,
						},
					},
				});
				assert.equal(
					res.statusCode,
					400,
					`Expected 400 for ${field}=${JSON.stringify(invalid)}, got ${res.statusCode}: ${res.body}`,
				);
			}
		}
	});

	it("4. POST /api/agent/validate-key accepts dynamic provider IDs (failing only on empty apiKey) and rejects invalid IDs", async () => {
		for (const valid of VALID_DYNAMIC_PROVIDERS) {
			const res = await server.inject({
				method: "POST",
				url: "/api/agent/validate-key",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"content-type": "application/json",
				},
				payload: {
					provider: valid,
					apiKey: "",
				},
			});
			assert.equal(res.statusCode, 400, `Expected 400 missing key for provider="${valid}"`);
			assert.equal(
				res.json().message,
				"API-ключ обязателен для выбранного провайдера",
				`Provider "${valid}" must pass schema validation before apiKey check`,
			);
		}

		for (const invalid of INVALID_PROVIDER_IDS) {
			const res = await server.inject({
				method: "POST",
				url: "/api/agent/validate-key",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"content-type": "application/json",
				},
				payload: {
					provider: invalid,
					apiKey: "sk-synthetic-test",
				},
			});
			assert.equal(res.statusCode, 400, `Expected 400 invalid provider for ${JSON.stringify(invalid)}`);
			assert.equal(
				res.json().message,
				"Некорректные параметры валидации API-ключа",
				`Invalid provider ${JSON.stringify(invalid)} must be rejected at schema boundary`,
			);
		}
	});

	it("5. Auth (401) and required idempotency-key (400) remain enforced on PUT /api/agent/settings", async () => {
		const unauthRes = await server.inject({
			method: "PUT",
			url: "/api/agent/settings",
			headers: {
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
			},
			payload: { settings: { byokProvider: "qwen" } },
		});
		assert.equal(unauthRes.statusCode, 401);

		const noIdemRes = await server.inject({
			method: "PUT",
			url: "/api/agent/settings",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
				"content-type": "application/json",
			},
			payload: { settings: { byokProvider: "qwen" } },
		});
		assert.equal(noIdemRes.statusCode, 400);
	});
});
