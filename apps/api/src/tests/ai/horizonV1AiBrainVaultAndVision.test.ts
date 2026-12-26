/**
 * horizonV1AiBrainVaultAndVision.test.ts — 6Г доказательная сюита Horizon-V1:
 * 1. 152-ФЗ AiPrivacyFirewall (известные имена, YYYY-MM-DD, обратимое восстановление в SSE/ReAct harness)
 * 2. Prompt Splitting & Dynamic Tool Subset Routing (0 схем на приветствие, узкий домен для клиники)
 * 3. BYOK KeyRing Vault (0 plaintext в doctor_preferences + авто-миграция легаси)
 * 4. SSRF Cloud vs On-Prem (ollama/whisper_local разрешены в on_prem, metadata 169.254.169.254 заблокирована всегда)
 * 5. Vision Upgrade (Llama 4 Scout, Gemini-first, normalized bbox/zoneBox, PG18 imaging_annotations + radiology_ai_findings)
 * 6. РФ/Локальные протокольные адаптеры (YandexGPT, GigaChat OAuth 2.0, Ollama) + ClinicalModelRouter complexity
 * 7. Integer costKopecks в dictationParser (0 float costRub)
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it, mock } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { and, eq, inArray } from "drizzle-orm";
import {
	AiPrivacySession,
	runWithAiPrivacyContext,
} from "../../ai/privacy/index.js";
import {
	AgentRouterClient,
	agentRouterClient,
	validateSsrfSafeAiBaseUrl,
} from "../../ai/agentRouterClient.js";
import type { AgentRouterChatParams } from "../../ai/router/routerTypes.js";
import { routeClinicalTask } from "../../ai/clinicalModelRouter.js";
import {
	getDentalTools,
	selectRelevantDentalTools,
} from "../../ai/dentalTools.js";
import { buildSplitAgentSystemPrompt } from "../../ai/harness/systemPromptBuilder.js";
import { runAgentHarness } from "../../ai/harness/sessionLifecycle.js";
import {
	GROQ_VISION_MODEL,
	normalizeVisionBox,
	sanitizeVisionClinicalText,
} from "../../ai/vision/visionTypes.js";
import { analyzeImagingStudy } from "../../ai/visionAnalyzer.js";
import { callLlmJson } from "../../ai/treatmentPlan/neuralCommentaryCascade.js";
import { parseDictationLocally } from "../../ai/dictationParser/parserEngine.js";
import {
	saveImagingAiAnnotationsForStudy,
	saveRadiologyAiFindingsForStudy,
} from "../../db/imagingMeasurementsQuery.js";
import { withSuperuserBypass, withTenantReadCtx } from "../../db/rls.js";
import {
	clinicEncryptedSecrets,
	doctorPreferences,
	imagingAnnotations,
	imagingStudies,
	organizations,
	patients,
	radiologyAiFindings,
	users,
} from "../../db/schema.js";
import { toPlainRecord } from "../../lib/safeHttpJson.js";
import { registerAgentRoutes } from "../../routes/agentRoutes.js";
import {
	COPILOT_BYOK_SECRET_KEY,
	migrateLegacyCopilotByokToVault,
	resolveCopilotByokKeyFromVault,
} from "../../routes/agent/copilotByokVault.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import {
	getProviderKeyPoolSummary,
	selectProviderKey,
} from "../../speech/keyPool.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { isSealedGatewayUrl } from "../../ai/sealedGatewayTransport.js";

describe("Horizon-V1: Clinical AI Privacy, BYOK Vault, On-Prem SSRF, RF Adapters & Vision", () => {
	const orgId = fixtureUuid("horizonV1AiBrainVaultAndVision", 1);
	const doctorId = fixtureUuid("horizonV1AiBrainVaultAndVision", 2);
	const patientId = fixtureUuid("horizonV1AiBrainVaultAndVision", 3);
	const studyId = fixtureUuid("horizonV1AiBrainVaultAndVision", 4);

	let server: FastifyInstance;
	let clinicToken: string;
	let staffToken: string;

	before(async () => {
		await purgeFixtureOrganizations([orgId]);
		await withSuperuserBypass(async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: orgId,
					name: "Horizon V1 AI Test Clinic",
				})
				.onConflictDoNothing({ target: organizations.id });

			await tx
				.insert(users)
				.values({
					id: doctorId,
					organizationId: orgId,
					fullName: "Др. Тестовый Ординатор",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing({ target: users.id });

			await tx
				.insert(patients)
				.values({
					id: patientId,
					organizationId: orgId,
					fullName: "Анна Ли",
					birthDate: "1991-04-12",
					phone: "+7 (999) 111-22-33",
				})
				.onConflictDoNothing({ target: patients.id });

			await tx
				.insert(imagingStudies)
				.values({
					id: studyId,
					organizationId: orgId,
					patientId,
					doctorId,
					kind: "periapical",
					title: "Прицельный снимок 36",
					toothCode: "36",
					capturedAt: new Date(),
					sourceKind: "manual_upload",
					sourceName: "test-rvg.png",
				})
				.onConflictDoNothing({ target: imagingStudies.id });
		});

		server = Fastify({ logger: false });
		await server.register(registerAgentRoutes);
		await server.ready();

		clinicToken = signToken(
			{ organizationId: orgId, role: "clinic" },
			authTokenSecret(),
			3600,
		);
		staffToken = signToken(
			{ organizationId: orgId, userId: doctorId, role: "doctor" },
			authTokenSecret(),
			3600,
		);
	});

	after(async () => {
		mock.restoreAll();
		await server.close();
		await purgeFixtureOrganizations([orgId]);
	});

	it("1. Reversible 152-ФЗ scrubbing for known/short patient names, YYYY-MM-DD DOB & SSE split restoration", async () => {
		const session = new AiPrivacySession("anonymized_cloud", true);
		session.registerKnownNames(["Анна Ли", "Тимур Ким"]);

		const outbound = session.sanitizeText(
			"Пациент Анна Ли (д.р. 1991-04-12), приём 2026-12-25, сопровождает Тимур Ким, тел. +7 (999) 111-22-33, СНИЛС 123-456-789 01.",
		);
		assert.equal(outbound.includes("Анна Ли"), false);
		assert.equal(outbound.includes("Тимур Ким"), false);
		assert.equal(outbound.includes("1991-04-12"), false);
		assert.equal(outbound.includes("2026-12-25"), true);
		assert.equal(outbound.includes("999"), false);
		assert.equal(outbound.includes("123-456-789"), false);
		assert.ok(outbound.includes("[ФИО_1]"));

		const restored = session.restoreText(outbound);
		assert.ok(restored.includes("Анна Ли"));
		assert.ok(restored.includes("Тимур Ким"));
		assert.ok(restored.includes("1991-04-12"));
		assert.ok(restored.includes("123-456-789 01"));

		// Verify runAgentHarness scrubs outbound messages, splits system prompt, selects subset tools, and restores split SSE tags
		const capturedRequests: AgentRouterChatParams[] = [];
		const testClient = new AgentRouterClient({ apiKeys: ["test-harness-key"] });
		mock.method(
			testClient,
			"createChatCompletion",
			async (p: AgentRouterChatParams) => {
				capturedRequests.push(p);
				return {
					id: "resp-1",
					object: "chat.completion",
					created: Date.now(),
					model: p.model ?? "gemini-3.6-flash",
					choices: [
						{
							index: 0,
							message: {
								role: "assistant" as const,
								content: "Для [ФИО_1] назначена терапия.",
							},
							finish_reason: "stop",
						},
					],
				};
			},
		);
		mock.method(
			testClient,
			"createStreamingChatCompletion",
			async (
				p: AgentRouterChatParams,
				callbacks?: { onChunk?: (c: string) => void },
			) => {
				capturedRequests.push(p);
				callbacks?.onChunk?.("Пациент [ФИО_");
				callbacks?.onChunk?.("1] осмотрен.");
				return {
					id: "resp-stream-1",
					object: "chat.completion",
					created: Date.now(),
					model: p.model ?? "gemini-3.6-flash",
					choices: [
						{
							index: 0,
							message: {
								role: "assistant" as const,
								content: "Пациент [ФИО_1] осмотрен.",
							},
							finish_reason: "stop",
						},
					],
				};
			},
		);

		const emittedTokens: string[] = [];
		let doneText = "";
		const harnessRes = await runWithAiPrivacyContext(
			{
				organizationId: orgId,
				userId: doctorId,
				feature: "agent_copilot",
				privacyMode: "anonymized_cloud",
			},
			() =>
				runAgentHarness({
					messages: [
						{
							role: "user",
							content: "Рассчитай анестезию для Анна Ли (зуб 36).",
						},
					],
					context: {
						organizationId: orgId,
						doctorId,
						patientId,
						activeTooth: 36,
						runtimeMode: "web_browser",
					},
					knownPiiNames: ["Анна Ли"],
					maskPhiData: true,
					client: testClient,
					stream: true,
					onEvent: (ev) => {
						if (ev.type === "token") emittedTokens.push(ev.text);
						if (ev.type === "done") doneText = ev.text;
					},
				}),
		);

		assert.equal(capturedRequests.length, 1);
		const sent = capturedRequests[0];
		assert.ok(sent);
		assert.equal(sent.organizationId, orgId);
		assert.equal(sent.userId, doctorId);
		assert.equal(sent.feature, "agent_copilot");
		assert.deepEqual(sent.knownPiiNames, ["Анна Ли"]);

		// Prompt Cache Lock (RT-R2-16): 1 frozen static system message + dynamic context inside <turn_context> of last user turn
		const systemMessages = sent.messages.filter((m) => m.role === "system");
		assert.equal(systemMessages.length, 1);
		assert.equal(
			systemMessages[0]?.content?.includes(patientId) ?? false,
			false,
		);
		const lastUserMsg = [...sent.messages].reverse().find((m) => m.role === "user");
		assert.ok(lastUserMsg?.content?.includes("<turn_context>"));
		assert.ok(lastUserMsg?.content?.includes(patientId));

		// Outbound user prompt must NEVER contain raw patient name
		const outboundJoined = sent.messages.map((m) => m.content ?? "").join("\n");
		assert.equal(outboundJoined.includes("Анна Ли"), false);
		assert.ok(outboundJoined.includes("[ФИО_1]"));

		// Dynamic Tool Subset Routing shrinks schemas compared to full catalog
		const fullWebTools = getDentalTools("web_browser");
		assert.ok((sent.tools?.length ?? 0) > 0);
		assert.ok((sent.tools?.length ?? 999) < fullWebTools.length);

		// Restored output in split SSE chunks & done & return value
		assert.equal(emittedTokens.join(""), "Пациент Анна Ли осмотрен.");
		assert.equal(doneText, "Пациент Анна Ли осмотрен.");
		assert.equal(harnessRes.text, "Пациент Анна Ли осмотрен.");

		// Simple greeting receives 0 tool schemas
		const greetingTools = selectRelevantDentalTools("web_browser", [
			{ role: "user", content: "Привет!" },
		]);
		assert.equal(greetingTools.length, 0);

		const splitPrompt = buildSplitAgentSystemPrompt("web_browser", {
			organizationId: orgId,
			patientId,
			activeTooth: 36,
		});
		assert.equal(splitPrompt.staticPrefix.includes(patientId), false);
		assert.ok(splitPrompt.dynamicContext.includes(patientId));
	});

	it("2. BYOK KeyRing Vault stores zero plaintext in doctor_preferences and migrates legacy keys", async () => {
		const secretByok = "sk-horizon-v1-secret-vault-987654";

		const putRes = await server.inject({
			method: "PUT",
			url: "/api/agent/settings",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: {
				settings: {
					modelRoutingMode: "custom_byok",
					byokProvider: "openai",
					byokApiKey: secretByok,
					byokModel: "gpt-4o-mini",
				},
			},
		});
		assert.equal(putRes.statusCode, 200, putRes.body);
		const putBody = putRes.json();
		assert.equal(putBody.settings?.hasByokApiKey, true);
		assert.equal(typeof putBody.settings?.apiKeyMasked, "string");
		assert.ok(String(putBody.settings?.apiKeyMasked).endsWith(secretByok.slice(-4)));
		assert.equal(String(putBody.settings?.apiKeyMasked).includes(secretByok), false);
		assert.equal("byokApiKey" in (putBody.settings ?? {}), false);

		// Verify DB: doctor_preferences JSONB has NO plaintext key, while clinic_encrypted_secrets holds encrypted KeyRing ciphertext
		await withTenantReadCtx(orgId, async (tx) => {
			const [pref] = await tx
				.select()
				.from(doctorPreferences)
				.where(
					and(
						eq(doctorPreferences.organizationId, orgId),
						eq(doctorPreferences.doctorId, doctorId),
					),
				)
				.limit(1);
			assert.ok(pref);
			const copilotSettings = toPlainRecord(
				toPlainRecord(pref.preferences).copilotSettings,
			);
			assert.equal("byokApiKey" in copilotSettings, false);
			assert.equal(copilotSettings.hasByokApiKey, true);

			const [secretRow] = await tx
				.select()
				.from(clinicEncryptedSecrets)
				.where(
					and(
						eq(clinicEncryptedSecrets.organizationId, orgId),
						eq(clinicEncryptedSecrets.scopeId, doctorId),
						eq(clinicEncryptedSecrets.secretKey, COPILOT_BYOK_SECRET_KEY),
					),
				)
				.limit(1);
			assert.ok(secretRow);
			assert.ok(secretRow.encryptedPayload.startsWith("v1:"));
			assert.equal(secretRow.encryptedPayload.includes(secretByok), false);

			const resolved = await resolveCopilotByokKeyFromVault({
				organizationId: orgId,
				userId: doctorId,
				tx,
			});
			assert.equal(resolved?.plaintext, secretByok);
		});

		// Verify GET never leaks plaintext
		const getRes = await server.inject({
			method: "GET",
			url: "/api/agent/settings",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
		});
		assert.equal(getRes.statusCode, 200);
		assert.equal(getRes.body.includes(secretByok), false);
		assert.equal(getRes.json().settings?.hasByokApiKey, true);

		// Legacy auto-migration check
		const legacyKey = "sk-legacy-jsonb-migration-5555";
		await withSuperuserBypass(async (tx) => {
			await tx
				.delete(clinicEncryptedSecrets)
				.where(
					and(
						eq(clinicEncryptedSecrets.organizationId, orgId),
						eq(clinicEncryptedSecrets.secretKey, COPILOT_BYOK_SECRET_KEY),
					),
				);
			await tx
				.update(doctorPreferences)
				.set({
					preferences: {
						copilotSettings: {
							byokProvider: "openai",
							byokApiKey: legacyKey,
						},
					},
				})
				.where(
					and(
						eq(doctorPreferences.organizationId, orgId),
						eq(doctorPreferences.doctorId, doctorId),
					),
				);
		});

		await migrateLegacyCopilotByokToVault({
			organizationId: orgId,
			userId: doctorId,
			legacyApiKey: legacyKey,
		});

		await withTenantReadCtx(orgId, async (tx) => {
			const [pref] = await tx
				.select()
				.from(doctorPreferences)
				.where(
					and(
						eq(doctorPreferences.organizationId, orgId),
						eq(doctorPreferences.doctorId, doctorId),
					),
				)
				.limit(1);
			const copilotSettings = toPlainRecord(
				toPlainRecord(pref?.preferences).copilotSettings,
			);
			assert.equal("byokApiKey" in copilotSettings, false);
			const migrated = await resolveCopilotByokKeyFromVault({
				organizationId: orgId,
				userId: doctorId,
				tx,
			});
			assert.equal(migrated?.plaintext, legacyKey);
		});
	});

	it("3. SSRF validation enforces cloud vs on-prem separation and always blocks cloud metadata", async () => {
		const prevDesktop = process.env.IS_DESKTOP_EXE;
		const prevMode = process.env.DENTE_DEPLOYMENT_MODE;
		try {
			process.env.IS_DESKTOP_EXE = "false";
			process.env.DENTE_DEPLOYMENT_MODE = "cloud";

			const cloudLocalOllama = await validateSsrfSafeAiBaseUrl(
				"http://127.0.0.1:11434/v1",
				{ provider: "ollama" },
			);
			assert.equal(cloudLocalOllama.valid, false);

			process.env.DENTE_DEPLOYMENT_MODE = "on_prem";

			const onPremOllama = await validateSsrfSafeAiBaseUrl(
				"http://127.0.0.1:11434/v1",
				{ provider: "ollama" },
			);
			assert.equal(onPremOllama.valid, true);

			const onPremWhisper = await validateSsrfSafeAiBaseUrl(
				"http://192.168.1.50:8178/inference",
				{ provider: "whisper_local" },
			);
			assert.equal(onPremWhisper.valid, true);

			const blockedPgPort = await validateSsrfSafeAiBaseUrl(
				"http://127.0.0.1:5432/",
				{ provider: "ollama" },
			);
			assert.equal(blockedPgPort.valid, false);

			const blockedCustomProvider = await validateSsrfSafeAiBaseUrl(
				"http://127.0.0.1:11434/v1",
				{ provider: "custom" },
			);
			assert.equal(blockedCustomProvider.valid, false);

			const blockedMetadataV4 = await validateSsrfSafeAiBaseUrl(
				"http://169.254.169.254/latest/meta-data/",
				{ provider: "ollama" },
			);
			assert.equal(blockedMetadataV4.valid, false);

			const blockedMetadataV6 = await validateSsrfSafeAiBaseUrl(
				"http://[fd00:ec2::254]/latest/meta-data/",
				{ provider: "ollama" },
			);
			assert.equal(blockedMetadataV6.valid, false);
		} finally {
			if (prevDesktop === undefined) delete process.env.IS_DESKTOP_EXE;
			else process.env.IS_DESKTOP_EXE = prevDesktop;
			if (prevMode === undefined) delete process.env.DENTE_DEPLOYMENT_MODE;
			else process.env.DENTE_DEPLOYMENT_MODE = prevMode;
		}
	});

	it("4. Vision disables dead Llama 4 Scout default, keeps Gemini-first order, normalized 0..1 bbox & PG18 findings persistence", async () => {
		assert.equal(GROQ_VISION_MODEL, "");

		assert.deepEqual(
			normalizeVisionBox([250, 400, 500, 600]),
			{ x: 0.4, y: 0.25, width: 0.2, height: 0.25 },
		);
		assert.deepEqual(
			normalizeVisionBox({ x1: 0.1, y1: 0.2, x2: 0.4, y2: 0.6 }),
			{ x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
		);

		const cleaned = sanitizeVisionClinicalText(
			"Vision Gemini <50мс: periapical очаг у зуба 36, возможен overhang.",
		);
		assert.equal(cleaned.includes("<50"), false);
		assert.equal(cleaned.toLowerCase().includes("gemini"), false);
		assert.ok(cleaned.includes("периапикальный"));
		assert.ok(cleaned.includes("нависающий край"));

		// Verify analyzeImagingStudy calls Gemini before Groq when Gemini key is available
		const prevGemini = process.env.GEMINI_API_KEY;
		const prevGroq = process.env.GROQ_API_KEY;
		const prevDirectFallback = process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		process.env.GEMINI_API_KEY = "AIza-test-gemini-vision-key-1234";
		process.env.GROQ_API_KEY = "gsk_test_groq_vision_key_5678";
		delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;

		const calledUrls: string[] = [];
		const fetchMock = mock.method(
			globalThis,
			"fetch",
			async (input: string | URL | Request) => {
				const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				calledUrls.push(url);
				return new Response(
					JSON.stringify({
						choices: [
							{
								message: {
									content: JSON.stringify({
										summary:
											"Выявлен кариес дентина дистальной поверхности 36 зуба с неровным краем реставрации.",
										toothUpdates: [
											{
												code: "36",
												state: "caries",
												visualRegionNote: "Область просветления дентина дистальной поверхности",
												bbox: { x: 0.42, y: 0.35, width: 0.14, height: 0.22 },
											},
										],
									}),
								},
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		);

		try {
			const tinyPng =
				"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
			// Default mode (ROT-069): outbound Vision routes via Sealed cloud-relay, NOT direct googleapis.com
			const analysis = await runWithAiPrivacyContext(
				{
					organizationId: orgId,
					userId: doctorId,
					feature: "vision_radiograph_analysis",
					privacyMode: "anonymized_cloud",
				},
				() => analyzeImagingStudy(tinyPng, { toothCode: "36" }),
			);
			assert.ok(calledUrls[0], "Vision call must issue an outbound HTTP request");
			assert.equal(isSealedGatewayUrl(calledUrls[0]), true, `Expected sealed relay URL, got ${calledUrls[0]}`);
			assert.equal(calledUrls[0].includes("generativelanguage.googleapis.com"), false);
			assert.equal(analysis.toothUpdates[0]?.visualRegionNote, "Область просветления дентина дистальной поверхности");
			assert.equal("diagnosisOrFinding" in (analysis.toothUpdates[0] ?? {}), false);
			assert.equal(analysis.attentionZones?.length, 1);
			assert.deepEqual(analysis.attentionZones?.[0]?.box, {
				x: 0.42,
				y: 0.35,
				width: 0.14,
				height: 0.22,
			});

			// Direct fallback opt-in (DENTE_AI_ALLOW_DIRECT_FALLBACK=1): calls Gemini before Groq
			const geminiAvailable =
				getProviderKeyPoolSummary("google_speech").availableKeyCount > 0 ||
				Boolean(selectProviderKey("google_speech", new Set()));
			assert.equal(geminiAvailable, true);
			calledUrls.length = 0;
			process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = "1";
			await runWithAiPrivacyContext(
				{
					organizationId: orgId,
					userId: doctorId,
					feature: "vision_radiograph_analysis",
					privacyMode: "anonymized_cloud",
				},
				() => analyzeImagingStudy(tinyPng, { toothCode: "36" }),
			);
			assert.ok(
				calledUrls[0]?.includes("generativelanguage.googleapis.com"),
				`Expected direct Gemini URL when DENTE_AI_ALLOW_DIRECT_FALLBACK=1, got ${calledUrls[0]}`,
			);
		} finally {
			fetchMock.mock.restore();
			if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
			else process.env.GEMINI_API_KEY = prevGemini;
			if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
			else process.env.GROQ_API_KEY = prevGroq;
			if (prevDirectFallback === undefined) delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
			else process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK = prevDirectFallback;
		}

		// Verify DB persistence into imaging_annotations & radiology_ai_findings
		const savedAnnotations = await saveImagingAiAnnotationsForStudy(
			orgId,
			studyId,
			patientId,
			[
				{
					code: "36",
					state: "caries",
					visualRegionNote: "Область просветления дентина 36 зуба",
					bbox: { x: 0.42, y: 0.35, width: 0.14, height: 0.22 },
				},
			],
		);
		assert.equal(savedAnnotations.length, 1);
		assert.deepEqual(savedAnnotations[0]?.coordinates.bbox, {
			x: 0.42,
			y: 0.35,
			width: 0.14,
			height: 0.22,
		});

		await saveRadiologyAiFindingsForStudy({
			organizationId: orgId,
			studyId,
			patientId,
			summary: "Кариес 36 зуба",
			toothUpdates: [
				{
					code: "36",
					state: "caries",
					visualRegionNote: "Область внимания 36 зуба",
					bbox: { x: 0.42, y: 0.35, width: 0.14, height: 0.22 },
				},
			],
			attentionZones: [
				{
					toothCode: "36",
					state: "caries",
					label: "Кариес 36 зуба",
					box: { x: 0.42, y: 0.35, width: 0.14, height: 0.22 },
				},
			],
		});

		await withTenantReadCtx(orgId, async (tx) => {
			const [finding] = await tx
				.select()
				.from(radiologyAiFindings)
				.where(
					and(
						eq(radiologyAiFindings.organizationId, orgId),
						eq(radiologyAiFindings.imagingStudyId, studyId),
					),
				)
				.limit(1);
			assert.ok(finding);
			const fj = toPlainRecord(finding.findingsJson);
			assert.ok(Array.isArray(fj.attentionZones));
			assert.equal(fj.attentionZones.length, 1);
		});
	});

	it("5. ClinicalModelRouter drops >300 chars heuristic & dev-jargon; RF adapters (YandexGPT, GigaChat OAuth, Ollama) work end-to-end", async () => {
		const longCasualPrompt =
			"Коллега, подскажи пожалуйста, как лучше организовать комфортное приветствие нового пациента на первичном осмотре, чтобы он чувствовал себя спокойно в кресле и без лишней тревоги перед началом профилактической беседы? ".repeat(
				2,
			);
		assert.ok(longCasualPrompt.length > 350);

		const casualRoute = routeClinicalTask({
			messages: [{ role: "user", content: longCasualPrompt }],
			privacyMode: "anonymized_cloud",
		});
		assert.equal(casualRoute.tier, "chairside_fast");
		assert.equal(casualRoute.rationale.includes("<300"), false);

		const multiToothRoute = routeClinicalTask({
			messages: [
				{
					role: "user",
					content: "У пациента жалобы на зубы 36 и 46, проверь кариес.",
				},
			],
			privacyMode: "anonymized_cloud",
		});
		assert.equal(multiToothRoute.tier, "clinical_reasoning");

		// Test YandexGPT, GigaChat OAuth, and Ollama adapters via agentRouterClient
		const fetchCalls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
		const adapterMock = mock.method(
			globalThis,
			"fetch",
			async (input: string | URL | Request, init?: RequestInit) => {
				const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				const headers =
					init?.headers && typeof init.headers === "object" && !Array.isArray(init.headers)
						? Object.fromEntries(
								Object.entries(init.headers).map(([k, v]) => [k, String(v)]),
							)
						: {};
				const bodyStr = typeof init?.body === "string" ? init.body : "";
				fetchCalls.push({ url, headers, body: bodyStr });

				if (url.includes("foundationModels/v1/completion")) {
					return new Response(
						JSON.stringify({
							result: {
								alternatives: [
									{
										message: {
											role: "assistant",
											text: JSON.stringify({
												chairsideCommentary: {
													patientFriendlySummary: "ЯндексГПТ ответ для Анна Ли",
												},
											}),
										},
										status: "ALTERNATIVE_STATUS_FINAL",
									},
								],
								usage: {
									inputTextTokens: "120",
									completionTokens: "40",
									totalTokens: "160",
								},
							},
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}

				if (url.includes("/api/v2/oauth")) {
					return new Response(
						JSON.stringify({
							access_token: "giga-oauth-token-abc",
							expires_at: Date.now() + 600_000,
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}

				if (url.includes("gigachat.devices.sberbank.ru")) {
					return new Response(
						JSON.stringify({
							choices: [
								{
									index: 0,
									message: {
										role: "assistant",
										content: null,
										function_call: {
											name: "update_tooth_status",
											arguments: { toothCode: "36", status: "caries" },
										},
									},
									finish_reason: "function_call",
								},
							],
							usage: { prompt_tokens: 90, completion_tokens: 20, total_tokens: 110 },
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}

				return new Response(
					JSON.stringify({
						id: "ollama-1",
						model: "llama3.1:8b",
						choices: [
							{
								index: 0,
								message: { role: "assistant", content: "Локальная модель готова." },
								finish_reason: "stop",
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		);

		try {
			// 1. YandexGPT + reversible PII restoration through callLlmJson in rf_only mode
			const prevFolder = process.env.YANDEX_FOLDER_ID;
			process.env.YANDEX_FOLDER_ID = "b1g-test-folder";
			try {
				const yandexResult = await runWithAiPrivacyContext(
					{
						organizationId: orgId,
						userId: doctorId,
						feature: "treatment_plan_commentary",
						privacyMode: "rf_only",
					},
					() =>
						callLlmJson(
							"Промпт",
							"Пациент: Анна Ли",
							{
								provider: "yandexgpt",
								model: "yandexgpt",
								baseUrl: "https://llm.api.cloud.yandex.net/foundationModels/v1",
							},
							"AQVN-test-yandex-key",
							["Анна Ли"],
						),
				);
				assert.equal(
					yandexResult.chairsideCommentary?.patientFriendlySummary,
					"ЯндексГПТ ответ для Анна Ли",
				);
				const yandexReq = fetchCalls.find((c) =>
					c.url.includes("foundationModels/v1/completion"),
				);
				assert.ok(yandexReq);
				assert.equal(yandexReq.headers["x-folder-id"], "b1g-test-folder");
				assert.ok(yandexReq.body.includes("Анна Ли"));
			} finally {
				if (prevFolder === undefined) delete process.env.YANDEX_FOLDER_ID;
				else process.env.YANDEX_FOLDER_ID = prevFolder;
			}

			// 2. GigaChat OAuth 2.0 + function_call normalization
			const gigaResp = await runWithAiPrivacyContext(
				{
					organizationId: orgId,
					userId: doctorId,
					feature: "agent_copilot",
					privacyMode: "rf_only",
				},
				() =>
					agentRouterClient.createChatCompletion({
						provider: "gigachat",
						model: "GigaChat-Pro",
						apiKey: "Z2lnYS1iYXNpYy1hdXRo",
						messages: [{ role: "user", content: "Обнови зуб 36" }],
						tools: [
							{
								type: "function",
								function: {
									name: "update_tooth_status",
									description: "Обновить зуб",
									parameters: { type: "object", properties: {} },
								},
							},
						],
					}),
			);
			assert.ok(fetchCalls.some((c) => c.url.includes("/api/v2/oauth")));
			assert.equal(
				gigaResp.choices[0]?.message?.tool_calls?.[0]?.function.name,
				"update_tooth_status",
			);

			// 3. Keyless Ollama in on-prem mode
			const prevDeploy = process.env.DENTE_DEPLOYMENT_MODE;
			process.env.DENTE_DEPLOYMENT_MODE = "on_prem";
			try {
				const ollamaResp = await runWithAiPrivacyContext(
					{
						organizationId: orgId,
						userId: doctorId,
						feature: "agent_copilot",
						privacyMode: "rf_only",
					},
					() =>
						agentRouterClient.createChatCompletion({
							provider: "ollama",
							model: "llama3.1:8b",
							baseUrl: "http://127.0.0.1:11434/v1",
							messages: [{ role: "user", content: "Проверка локальной модели" }],
						}),
				);
				assert.equal(
					ollamaResp.choices[0]?.message?.content,
					"Локальная модель готова.",
				);
			} finally {
				if (prevDeploy === undefined) delete process.env.DENTE_DEPLOYMENT_MODE;
				else process.env.DENTE_DEPLOYMENT_MODE = prevDeploy;
			}
		} finally {
			adapterMock.mock.restore();
		}
	});

	it("6. Dictation parser stores integer costKopecks instead of float costRub", () => {
		const parsed = parseDictationLocally(
			"Лечение зуба 36 кариес дентина стоимость 4500.50 руб",
			"visit",
		);
		assert.ok(parsed);
		assert.equal(parsed.action, "update_tooth");
		const payload = toPlainRecord(parsed.payload);
		const emkUpdates = toPlainRecord(payload.emkUpdates);
		assert.equal(emkUpdates.costKopecks, 450050);
		assert.equal("costRub" in emkUpdates, false);
	});
});
