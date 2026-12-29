/**
 * visionAnalyzer.test.ts — Unit Tests for Decomposed Vision Subsystem (Mandate 8b & 8l)
 */

import { after, before, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import {
	enhanceVisioGraphImage,
	bufferToDataUrl,
} from "./vision/imagePreprocessor.js";
import {
	extractJson,
} from "./vision/visionCascadeClient.js";
import {
	PASS1_PROMPT,
	PASS2_PROMPT,
} from "./vision/visionPrompts.js";
import {
	analyzeImagingStudy,
	analyzeRadiographBuffer,
	type RadiographAnalysisResult,
} from "./visionAnalyzer.js";
import {
	AiQuotaOrganizationRequiredError,
	runWithAiPrivacyContext,
} from "./privacy/index.js";
import { withSuperuserBypass, withTenantReadCtx } from "../db/rls.js";
import { aiUsageLedger, clinicSettingsV2, organizations, users } from "../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../tests/support/fixtureOrganizations.js";

interface ToothUpdateFinding {
	code: string;
	state: string;
	visualRegionNote?: string;
}

function isToothUpdateArray(val: unknown): val is ToothUpdateFinding[] {
	return (
		Array.isArray(val) &&
		val.every(
			(item) =>
				typeof item === "object" &&
				item !== null &&
				typeof item.code === "string" &&
				typeof item.state === "string",
		)
	);
}

describe("Vision Subsystem Decomposition (Mandate 8b)", () => {
	it("1. ImagePreprocessor: Converts buffer to data URL correctly", () => {
		const sampleBuffer = Buffer.from("fake-png-data");
		const dataUrl = bufferToDataUrl(sampleBuffer, "image/png");
		assert.ok(dataUrl.startsWith("data:image/png;base64,"));
		assert.ok(dataUrl.includes(sampleBuffer.toString("base64")));
	});

	it("2. ImagePreprocessor: Gracefully falls back if sharp receives invalid buffer", async () => {
		const invalidBase64 = `data:image/png;base64,${Buffer.from("not-a-real-image").toString("base64")}`;
		const result = await enhanceVisioGraphImage(invalidBase64);
		assert.equal(result, invalidBase64);
	});

	it("3. VisionPrompts: Enforces Russian medical terminology and FDI tooth coding", () => {
		assert.ok(PASS1_PROMPT.includes("FDI"));
		assert.ok(PASS1_PROMPT.includes("грамотном русском языке"));
		assert.ok(PASS1_PROMPT.includes("Кариес"));
		assert.ok(PASS1_PROMPT.includes("Пришеечное выгорание"));
		assert.ok(PASS1_PROMPT.includes("ИЕРОГЛИФОВ"));

		assert.equal(PASS1_PROMPT.includes("diagnosisOrFinding"), false, "PASS1_PROMPT must emit visualRegionNote, not diagnosisOrFinding");
		assert.ok(PASS1_PROMPT.includes("visualRegionNote"));
		assert.equal(PASS2_PROMPT.includes("diagnosisOrFinding"), false, "PASS2_PROMPT must emit visualRegionNote, not diagnosisOrFinding");
		assert.ok(PASS2_PROMPT.includes("visualRegionNote"));
		assert.ok(PASS2_PROMPT.includes("редактор визуальных описаний"));
		assert.ok(PASS2_PROMPT.includes("summary"));
		assert.ok(PASS2_PROMPT.includes("toothUpdates"));
	});

	it("4. VisionCascadeClient: extractJson extracts JSON from markdown fences and cleans <think>", () => {
		const modelRaw = `<think>
Анализирую снимок 36 зуба...
</think>
\`\`\`json
{
  "summary": "Выявлен глубокий кариес дентина 36 зуба.",
  "toothUpdates": [
    {
      "code": "36",
      "state": "caries",
      "visualRegionNote": "Область просветления дентина"
    }
  ]
}
\`\`\``;

		const parsed = extractJson(modelRaw);
		assert.equal(parsed.summary, "Выявлен глубокий кариес дентина 36 зуба.");
		assert.ok(isToothUpdateArray(parsed.toothUpdates));
		assert.equal(parsed.toothUpdates.length, 1);
		const firstUpdate = parsed.toothUpdates[0];
		assert.ok(firstUpdate);
		assert.equal(firstUpdate.code, "36");
		assert.equal(firstUpdate.state, "caries");
	});

	it("5. VisionCascadeClient: extractJson throws descriptive error on completely non-JSON output", () => {
		assert.throws(() => {
			extractJson("Просто текст без фигурных скобок");
		}, /Не удалось извлечь JSON/);
	});
});

describe("visionAnalyzerCore explicit organizationId/userId without ALS", () => {
	const orgId = fixtureUuid("visionAnalyzerCoreExplicitCtx", 1);
	const userId = fixtureUuid("visionAnalyzerCoreExplicitCtx", 2);
	const tinyPng =
		"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

	before(async () => {
		await purgeFixtureOrganizations([orgId]);
		await withSuperuserBypass(async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: orgId, name: "Vision Explicit Context Clinic" })
				.onConflictDoNothing({ target: organizations.id });
			await tx
				.insert(users)
				.values({
					id: userId,
					organizationId: orgId,
					fullName: "Др. Контекстный Проверка",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing({ target: users.id });
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([orgId]);
	});

	it("rejects with 403 AiQuotaOrganizationRequiredError outside ALS when organizationId is missing or invalid (even without API keys)", async () => {
		const prevDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		const prevGemini = process.env.GEMINI_API_KEY;
		const prevGroq = process.env.GROQ_API_KEY;
		const prevCloptima = process.env.CLOPTIMA_API_KEY;
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
		delete process.env.GEMINI_API_KEY;
		delete process.env.GROQ_API_KEY;
		delete process.env.CLOPTIMA_API_KEY;
		try {
			await assert.rejects(
				() => analyzeImagingStudy(tinyPng, { toothCode: "36" }),
				(err: unknown) =>
					err instanceof AiQuotaOrganizationRequiredError && err.statusCode === 403,
			);
			await assert.rejects(
				() => analyzeImagingStudy(tinyPng, { organizationId: "not-a-uuid", toothCode: "36" }),
				(err: unknown) =>
					err instanceof AiQuotaOrganizationRequiredError && err.statusCode === 403,
			);
		} finally {
			if (prevDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
			else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevDirect;
			if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
			else process.env.GEMINI_API_KEY = prevGemini;
			if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
			else process.env.GROQ_API_KEY = prevGroq;
			if (prevCloptima === undefined) delete process.env.CLOPTIMA_API_KEY;
			else process.env.CLOPTIMA_API_KEY = prevCloptima;
		}
	});

	it("runs Pass 1 and Pass 2 outside ALS using explicit organizationId and userId and attributes ai_usage_ledger rows", async () => {
		const prevDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		const prevGemini = process.env.GEMINI_API_KEY;
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
		process.env.GEMINI_API_KEY = "AIza-test-explicit-ctx-key-9999";

		let callCount = 0;
		const fetchMock = mock.method(globalThis, "fetch", async () => {
			callCount += 1;
			return new Response(
				JSON.stringify({
					choices: [
						{
							message: {
								content: JSON.stringify({
									summary:
										"Выявлена зона просветления дентина дистальной поверхности зуба 36, рекомендовано очное обследование.",
									toothUpdates: [
										{
											code: "36",
											state: "caries",
											visualRegionNote: "Просветление дистального края коронки зуба 36",
											bbox: { x: 0.4, y: 0.3, width: 0.15, height: 0.2 },
										},
									],
								}),
							},
						},
					],
					usage: { prompt_tokens: 120, completion_tokens: 40 },
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});

		try {
			const res = await analyzeImagingStudy(tinyPng, {
				organizationId: orgId,
				userId,
				toothCode: "36",
			});

			assert.equal(callCount, 2, "Expected both Pass 1 and Pass 2 calls");
			assert.equal(res.toothUpdates.length, 1);
			assert.equal(res.toothUpdates[0]?.code, "36");
			assert.ok(res._meta?.pass1Model);
			assert.ok(res._meta?.pass2Model);

			const usageRows = await withTenantReadCtx(orgId, (tx) =>
				tx
					.select({
						organizationId: aiUsageLedger.organizationId,
						userId: aiUsageLedger.userId,
						feature: aiUsageLedger.feature,
					})
					.from(aiUsageLedger)
					.where(
						and(
							eq(aiUsageLedger.organizationId, orgId),
							eq(aiUsageLedger.feature, "vision_cascade"),
						),
					),
			);
			assert.equal(usageRows.length, 2, "Both Pass 1 and Pass 2 must write usage rows");
			for (const row of usageRows) {
				assert.equal(row.organizationId, orgId);
				assert.equal(row.userId, userId, "Explicit userId must propagate into Pass 1/2 slots and ledger");
			}
		} finally {
			fetchMock.mock.restore();
			if (prevDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
			else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevDirect;
			if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
			else process.env.GEMINI_API_KEY = prevGemini;
		}
	});

	it("restores masked PII tokens and strips model jargon when Pass 1 returns non-JSON fallback near 2000 chars", async () => {
		const prevDirect = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		const prevGemini = process.env.GEMINI_API_KEY;
		const prevEnvVision = process.env.GEMINI_VISION_MODEL;
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
		process.env.GEMINI_API_KEY = "AIza-test-nonjson-restore-key-9999";

		await withSuperuserBypass(async (tx) => {
			await tx
				.insert(clinicSettingsV2)
				.values({
					organizationId: orgId,
					scopeType: "org",
					scopeId: orgId,
					settingKey: "ai.privacy.mask_patient_phi",
					valueJson: true,
				})
				.onConflictDoUpdate({
					target: [
						clinicSettingsV2.organizationId,
						clinicSettingsV2.scopeType,
						clinicSettingsV2.scopeId,
						clinicSettingsV2.settingKey,
					],
					set: { valueJson: true },
				});
		});

		let outboundPrompt = "";
		const fetchMock = mock.method(globalThis, "fetch", async (_url: string | URL | Request, init?: RequestInit) => {
			outboundPrompt = typeof init?.body === "string" ? init.body : "";
			const prefix = "Выявлено просветление в области зуба 36. ".padEnd(1955, "а");
			const trailing = " Рекомендован очный осмотр и контрольный снимок.".repeat(3);
			return new Response(
				JSON.stringify({
					choices: [
						{
							message: {
								content: `${prefix} Gemini Vision для [ФИО_1].${trailing}`,
							},
						},
					],
					usage: { prompt_tokens: 90, completion_tokens: 45 },
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		});

		try {
			const res = await runWithAiPrivacyContext(
				{
					organizationId: orgId,
					userId,
					knownPiiNames: ["Иванов Сергей Петрович"],
				},
				() =>
					analyzeImagingStudy(tinyPng, {
						organizationId: orgId,
						userId,
						toothCode: "36",
						clinicalQuestion: "Пациент Иванов Сергей Петрович, проверить зуб 36",
					}),
			);

			assert.equal(outboundPrompt.includes("Иванов Сергей Петрович"), false, "Patient name must be masked before outbound call");
			assert.equal(res.toothUpdates.length, 0);
			assert.equal(res._meta?.pass2Model, null);
			assert.equal(res.summary.includes("[ФИО_1]"), false, "Raw mask token must never leak on non-JSON fallback");
			assert.equal(res.summary.includes("Gemini Vision"), false, "Model brand jargon must be sanitized on non-JSON fallback");
			assert.ok(res.summary.includes("Иванов Сергей Петрович"), "Masked token must be restored before slicing to 2000 chars");
			assert.ok(res.summary.length <= 2000);
		} finally {
			fetchMock.mock.restore();
			await withSuperuserBypass(async (tx) => {
				await tx
					.delete(clinicSettingsV2)
					.where(
						and(
							eq(clinicSettingsV2.organizationId, orgId),
							eq(clinicSettingsV2.settingKey, "ai.privacy.mask_patient_phi"),
						),
					);
			});
			if (prevDirect === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
			else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevDirect;
			if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
			else process.env.GEMINI_API_KEY = prevGemini;
			if (prevEnvVision === undefined) delete process.env.GEMINI_VISION_MODEL;
			else process.env.GEMINI_VISION_MODEL = prevEnvVision;
		}
	});
});
