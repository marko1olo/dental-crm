import assert from "node:assert";
import { after, afterEach, before, beforeEach, describe, mock, test } from "node:test";
import { runWithAiPrivacyContext } from "../../ai/privacy/index.js";
import { buildVisitDraftFromTranscript } from "../../ai/visitDraft.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { organizations } from "../../db/schema.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

const VD_TEST_ORG_ID = fixtureUuid("visitDraftAiErrorsTest", 1);

describe("buildVisitDraftFromTranscript AI Errors", () => {
	const originalEnv = { ...process.env };

	before(async () => {
		await purgeFixtureOrganizations([VD_TEST_ORG_ID]);
		await withTenantWriteCtx(VD_TEST_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: VD_TEST_ORG_ID,
					name: "Visit Draft Test Clinic",
				})
				.onConflictDoNothing({ target: organizations.id });
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([VD_TEST_ORG_ID]);
	});

	beforeEach(() => {
		outboundCircuitBreakerRegistry.reset();
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
	});

	afterEach(() => {
		outboundCircuitBreakerRegistry.reset();
		for (const key of Object.keys(process.env)) {
			if (!(key in originalEnv)) delete process.env[key];
		}
		for (const [k, v] of Object.entries(originalEnv)) {
			if (v !== undefined) process.env[k] = v;
		}
		mock.restoreAll();
	});

	const withOrg = <T>(
		fn: () => Promise<T>,
		privacyMode: "anonymized_cloud" | "rf_only" = "anonymized_cloud",
	): Promise<T> =>
		runWithAiPrivacyContext(
			{
				organizationId: VD_TEST_ORG_ID,
				feature: "visit_draft",
				privacyMode,
			},
			fn,
		);

	test("falls back to rule-based parser when AI returns empty/non-string content", async () => {
		process.env.DENTAL_AI_NEURAL_DRAFT = "1";
		process.env.DENTAL_SPEECH_POLISH_PROVIDER = "custom";
		process.env.DENTAL_SPEECH_POLISH_BASE_URL = "http://localhost:9999/dummy";
		process.env.DENTAL_SPEECH_POLISH_API_KEY = "test-key";
		process.env.DENTAL_SPEECH_POLISH_MODEL = "test-model";

		mock.method(globalThis, "fetch", async () => {
			return new Response(
				JSON.stringify({
					choices: [{ message: { content: null } }],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		});

		const transcript = "Жалобы пациента на острую боль в области 36 зуба.";
		const result = await withOrg(() => buildVisitDraftFromTranscript(transcript, "universal"));

		assert.ok(result.warnings);
		assert.ok(
			result.warnings.some((w) =>
				w.includes("ИИ-генерация черновика не выполнена"),
			),
		);
		assert.strictEqual(
			result.complaint,
			"пациента на острую боль в области 36 зуба",
		);
	});

	test("falls back to rule-based parser when AI returns invalid JSON", async () => {
		process.env.DENTAL_AI_NEURAL_DRAFT = "1";
		process.env.DENTAL_SPEECH_POLISH_PROVIDER = "custom";
		process.env.DENTAL_SPEECH_POLISH_BASE_URL = "http://localhost:9999/dummy";
		process.env.DENTAL_SPEECH_POLISH_API_KEY = "test-key";
		process.env.DENTAL_SPEECH_POLISH_MODEL = "test-model";

		mock.method(globalThis, "fetch", async () => {
			return new Response(
				JSON.stringify({
					choices: [{ message: { content: "This is not JSON" } }],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		});

		const transcript = "Жалобы пациента на острую боль в области 36 зуба.";
		const result = await withOrg(() => buildVisitDraftFromTranscript(transcript, "universal"));

		assert.ok(result.warnings);
		assert.ok(
			result.warnings.some((w) =>
				w.includes("ИИ-генерация черновика не выполнена"),
			),
		);
		assert.strictEqual(
			result.complaint,
			"пациента на острую боль в области 36 зуба",
		);
	});

	test("falls back to rule-based parser on fetch network error", async () => {
		process.env.DENTAL_AI_NEURAL_DRAFT = "1";
		process.env.DENTAL_SPEECH_POLISH_PROVIDER = "custom";
		process.env.DENTAL_SPEECH_POLISH_BASE_URL = "http://localhost:9999/dummy";
		process.env.DENTAL_SPEECH_POLISH_API_KEY = "test-key";
		process.env.DENTAL_SPEECH_POLISH_MODEL = "test-model";

		mock.method(globalThis, "fetch", async () => {
			throw new Error("fetch failed");
		});

		const transcript = "Жалобы пациента на острую боль в области 36 зуба.";
		const result = await withOrg(() => buildVisitDraftFromTranscript(transcript, "universal"));

		assert.ok(result.warnings);
		assert.ok(
			result.warnings.some((w) =>
				w.includes("ИИ-генерация черновика не выполнена"),
			),
		);
		assert.strictEqual(
			result.complaint,
			"пациента на острую боль в области 36 зуба",
		);
	});

	test("falls back to rule-based parser when AI returns invalid JSON even inside curly braces", async () => {
		process.env.DENTAL_AI_NEURAL_DRAFT = "1";
		process.env.DENTAL_SPEECH_POLISH_PROVIDER = "custom";
		process.env.DENTAL_SPEECH_POLISH_BASE_URL = "http://localhost:9999/dummy";
		process.env.DENTAL_SPEECH_POLISH_API_KEY = "test-key";
		process.env.DENTAL_SPEECH_POLISH_MODEL = "test-model";

		mock.method(globalThis, "fetch", async () => {
			return new Response(
				JSON.stringify({
					choices: [
						{
							message: {
								content: "Here is the response: { invalid-json: no quotes }",
							},
						},
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		});

		const transcript = "Жалобы пациента на острую боль в области 36 зуба.";
		const result = await withOrg(() => buildVisitDraftFromTranscript(transcript, "universal"));

		assert.ok(result.warnings);
		assert.ok(
			result.warnings.some((w) =>
				w.includes(
					"ИИ-генерация черновика не выполнена, применен локальный разбор",
				),
			),
		);
		assert.strictEqual(
			result.complaint,
			"пациента на острую боль в области 36 зуба",
		);
	});

	test("successfully parses JSON wrapped in markdown using fallback regex", async () => {
		process.env.DENTAL_AI_NEURAL_DRAFT = "1";
		process.env.DENTAL_SPEECH_POLISH_PROVIDER = "custom";
		process.env.DENTAL_SPEECH_POLISH_BASE_URL = "http://localhost:9999/dummy";
		process.env.DENTAL_SPEECH_POLISH_API_KEY = "test-key";
		process.env.DENTAL_SPEECH_POLISH_MODEL = "test-model";

		mock.method(globalThis, "fetch", async () => {
			return new Response(
				JSON.stringify({
					choices: [
						{
							message: {
								content:
									'```json\n{ "complaint": "Острая боль от ИИ", "objectiveStatus": "Всё плохо" }\n```',
							},
						},
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		});

		const transcript = "Жалобы пациента на острую боль в области 36 зуба.";
		const result = await withOrg(() => buildVisitDraftFromTranscript(transcript, "universal"));

		assert.strictEqual(result.complaint, "Острая боль от ИИ");
		assert.strictEqual(result.objectiveStatus, "Всё плохо");
		assert.ok(result.warnings.some((w) => w.includes("сформирован ИИ")));
	});
});
