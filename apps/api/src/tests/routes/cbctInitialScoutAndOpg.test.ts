import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import {
	DEFAULT_CBCT_SCOUT_DISCLAIMER_RU,
	cbctOneShotScoutVerdictSchema,
	opgMultimodalViewIdSchema,
	scoutDetectedToothSchema,
} from "@dental/shared";
import {
	recordModelCallOutcome,
	resetModelAvailabilityOutcomes,
	resolveSealedAiGatewaySlotChain,
} from "../../ai/modelManifestV2.js";
import {
	runBackgroundSlicerProposal,
	runCbctInitialScout,
} from "../../ai/vision/cbctInitialScoutService.js";
import { runOpgMultimodalBatchAnalysis } from "../../ai/vision/opgMultimodalBatchService.js";
import { runCascade } from "../../ai/vision/visionCascadeClient.js";
import type { PrepareAiOutboundGuardInput, PreparedAiOutboundGuard } from "../../ai/privacy/aiQuotaService.js";
import { AiPrivacySession } from "../../ai/privacy/aiPrivacyFirewall.js";
import { pool } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { aiUsageLedger, radiologyAiFindings } from "../../db/schema.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { registerCbctInitialScoutRoutes } from "../../routes/cbctInitialScoutRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";

const TINY_PNG_BASE64 =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

describe("CBCT Initial Scout, 4-6 OPG Multimodal Batch & Background Slicer Proposal (PG18 FORCE RLS)", () => {
	const ORG_A = randomUUID();
	const ORG_B = randomUUID();
	const DOCTOR_A = randomUUID();
	const PATIENT_A = randomUUID();
	const PATIENT_B = randomUUID();
	const STUDY_A = randomUUID();
	const STUDY_B = randomUUID();

	let app: FastifyInstance;
	let doctorAHeaders: Record<string, string>;
	let scoutMode: "valid" | "malformed" = "valid";
	let privacyOverride: "anonymized_cloud" | "disabled" = "anonymized_cloud";
	const capturedPrompts: string[] = [];

	function makeNormPoints5() {
		return [
			{ index: 0, role: "right_molar" as const, xNorm: 200, yNorm: 700, confidence: 0.9 },
			{ index: 1, role: "right_canine" as const, xNorm: 350, yNorm: 420, confidence: 0.9 },
			{ index: 2, role: "incisal_midline" as const, xNorm: 500, yNorm: 300, confidence: 0.9 },
			{ index: 3, role: "left_canine" as const, xNorm: 650, yNorm: 420, confidence: 0.9 },
			{ index: 4, role: "left_molar" as const, xNorm: 800, yNorm: 700, confidence: 0.9 },
		];
	}

	function makeMagMm5() {
		return [
			{ index: 0, role: "right_molar" as const, label: "RM", xMm: -26, yMm: 16 },
			{ index: 1, role: "right_canine" as const, label: "RC", xMm: -14, yMm: -8 },
			{ index: 2, role: "incisal_midline" as const, label: "INC", xMm: 0, yMm: -22 },
			{ index: 3, role: "left_canine" as const, label: "LC", xMm: 14, yMm: -8 },
			{ index: 4, role: "left_molar" as const, label: "LM", xMm: 26, yMm: 16 },
		];
	}

	function mutHeaders(): Record<string, string> {
		return {
			...doctorAHeaders,
			"x-idempotency-key": randomUUID(),
		};
	}

	async function setupFixtures() {
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT set_config('app.superuser_bypass', 'on', true)`);
			await client.query(
				`INSERT INTO organizations (id, name, inn, clinic_mode)
				 VALUES ($1, 'Клиника КЛКТ Скаут А', '7707000331', 'solo_doctor'),
				        ($2, 'Клиника КЛКТ Скаут Б', '7707000332', 'solo_doctor')
				 ON CONFLICT (id) DO NOTHING`,
				[ORG_A, ORG_B],
			);
			await client.query(
				`INSERT INTO users (id, organization_id, email, full_name, role, phone, password_hash, is_active)
				 VALUES ($1, $2, $3, 'Др. Скворцов А.В.', 'doctor', '+79161112233', 'hash_unused', true)
				 ON CONFLICT (id) DO NOTHING`,
				[DOCTOR_A, ORG_A, `doc_${DOCTOR_A}@test.local`],
			);
			await client.query(
				`INSERT INTO patients (id, organization_id, full_name, phone, status)
				 VALUES ($1, $3, 'Смирнов Павел Секретный', '+79165550001', 'active'),
				        ($2, $4, 'Чужой Пациент Б', '+79165550002', 'active')
				 ON CONFLICT (id) DO NOTHING`,
				[PATIENT_A, PATIENT_B, ORG_A, ORG_B],
			);
			await client.query(
				`INSERT INTO imaging_studies (id, organization_id, patient_id, kind, title, captured_at, source_kind, source_name, modality, status)
				 VALUES ($1, $3, $5, 'cbct', 'КЛКТ старт А', now(), 'dicom_file', 'Scanner A', 'CT', 'available'),
				        ($2, $4, $6, 'cbct', 'КЛКТ старт Б', now(), 'dicom_file', 'Scanner B', 'CT', 'available')
				 ON CONFLICT (id) DO NOTHING`,
				[STUDY_A, STUDY_B, ORG_A, ORG_B, PATIENT_A, PATIENT_B],
			);
			await client.query("COMMIT");
		} finally {
			client.release();
		}
	}

	async function cleanupFixtures() {
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT set_config('app.superuser_bypass', 'on', true)`);
			for (const orgId of [ORG_A, ORG_B]) {
				await client.query(`DELETE FROM radiology_ai_findings WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM ai_usage_ledger WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM imaging_studies WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM patients WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM users WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM organizations WHERE id = $1`, [orgId]);
			}
			await client.query("COMMIT");
		} finally {
			client.release();
		}
	}

	before(async () => {
		await setupFixtures();
		const secret = authTokenSecret();
		const clinicTokenA = signToken({ organizationId: ORG_A, role: "clinic" }, secret, 3600);
		const staffTokenA = signToken(
			{ organizationId: ORG_A, userId: DOCTOR_A, role: "doctor", clinicalRole: "doctor" },
			secret,
			3600,
		);
		doctorAHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicTokenA,
			[STAFF_TOKEN_HEADER]: staffTokenA,
			authorization: `Bearer ${staffTokenA}`,
		};

		app = Fastify({ logger: { level: "error" } });
		await app.register(idempotencyPlugin);
		await app.register(registerCbctInitialScoutRoutes, {
			scoutDeps: {
				get privacyModeOverride() {
					return privacyOverride;
				},
				bypassOutboundGateForDi: true,
				externalVisionCall: async (input) => {
					capturedPrompts.push(input.prompt);
					if (scoutMode === "malformed") {
						return {
							rawJsonText: "BROKEN_NON_JSON_STREAM",
							provider: "gemini",
							model: "gemini-3.6-flash",
							promptTokens: 410,
							completionTokens: 55,
							isLocal: false,
						};
					}
					if (input.kind === "background_slicer") {
						return {
							rawJsonText: JSON.stringify({
								toothFdi: 36,
								recommendedDiameterMm: 4.1,
								recommendedLengthMm: 10.0,
								buccoLingualOffsetMm: 0.4,
								buccoLingualTiltDeg: -3,
								estimatedBoneClass: "D2",
								requiresAugmentation: false,
								clinicalRationaleRu: "Достаточная ширина гребня в области отсутствующего зуба 36.",
								confidence: 0.88,
								isAdvisoryOnly: true,
							}),
							provider: "gemini",
							model: "gemini-3.6-flash",
							promptTokens: 320,
							completionTokens: 95,
							isLocal: false,
						};
					}
					return {
						rawJsonText: JSON.stringify({
							jawTopologyDetected: "full_both_jaws",
							isEdentulousMaxilla: false,
							isEdentulousMandible: true,
							archPointsMaxilla5: makeNormPoints5(),
							archPointsMandible5: makeNormPoints5(),
							zCorrectionMaxillaMm: 1.5,
							zCorrectionMandibleMm: -1.0,
							teeth: [
								{
									fdiCode: 16,
									jaw: "maxilla",
									presenceStatus: "present",
									confidence: 0.92,
									xNorm: 240,
									yNorm: 420,
									findingsRu: ["Интактная коронка"],
									needsHighResSlicer: false,
								},
							],
							edentulousSegments: {
								maxillaZones: [],
								mandibleZones: ["Полная адентия нижней челюсти"],
								implantTargetsFdi: [36, 46],
							},
							backgroundSlicerTargets: [
								{
									fdiCode: 36,
									jaw: "mandible",
									xNorm: 750,
									yNorm: 620,
									sliceCount: 9,
									stepMm: 1.5,
									reasonRu: "Беззубый участок нижней челюсти",
								},
							],
							draftTreatmentPlanCandidates: [
								{
									fdiCode: 36,
									category: "implant",
									titleRu: "Оценка зоны имплантации #36",
									rationaleRu: "Включённый/концевой дефект",
									priority: "high",
								},
							],
							uncertainQuestionsRu: [],
							clinicalSummaryRu: "Полная адентия нижней челюсти, верхний зубной ряд сохранён.",
							isAdvisoryOnly: true,
							clinicalDisclaimerRu: DEFAULT_CBCT_SCOUT_DISCLAIMER_RU,
						}),
						provider: "gemini",
						model: "gemini-3.6-flash",
						promptTokens: 540,
						completionTokens: 160,
						isLocal: false,
					};
				},
			},
			opgDeps: {
				get privacyModeOverride() {
					return privacyOverride;
				},
				bypassOutboundGateForDi: true,
				externalVisionCall: async (input) => {
					capturedPrompts.push(input.prompt);
					return {
						rawJsonText: JSON.stringify({
							detectedTeeth: [
								{
									fdiCode: 16,
									jaw: "maxilla",
									presenceStatus: "present",
									confidence: 0.9,
									xNorm: 220,
									yNorm: 400,
									findingsRu: ["Норма"],
									needsHighResSlicer: false,
								},
							],
							edentulousZonesRu: ["Нижняя челюсть: дистальный дефект слева"],
							clinicalSummaryRu: "Серия из 6 смещённых слоёв проанализирована.",
						}),
						provider: "gemini",
						model: "gemini-3.6-flash",
						promptTokens: 610,
						completionTokens: 110,
						isLocal: false,
					};
				},
			},
		});
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await cleanupFixtures();
	});

	it("1. Initial CBCT Scout runs PII-free, saves finding under FORCE RLS, and rejects cross-tenant study", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/imaging/cbct/initial-scout",
			headers: mutHeaders(),
			payload: {
				studyId: STUDY_A,
				patientId: PATIENT_A,
				collageImageBase64: TINY_PNG_BASE64,
				collageWidthPx: 1024,
				collageHeightPx: 768,
				mmPerPxAxial: 0.25,
				mmPerPxOpg: 0.3,
				fovMm: [120, 120, 80],
				maxillaBoundsMm: { minXMm: -60, maxXMm: 60, minYMm: -60, maxYMm: 60, zPlaneMm: 10 },
				mandibleBoundsMm: { minXMm: -60, maxXMm: 60, minYMm: -60, maxYMm: 60, zPlaneMm: -10 },
				analyticsDraft: {
					jawTopology: "full_both_jaws",
					isEdentulousMaxilla: false,
					isEdentulousMandible: true,
					archPointsMaxilla5Norm: makeNormPoints5(),
					archPointsMandible5Norm: makeNormPoints5(),
					maxillaArchMm: makeMagMm5(),
					mandibleArchMm: makeMagMm5(),
				},
			},
		});

		assert.equal(res.statusCode, 200, res.body);
		const body = res.json();
		assert.equal(body.degradedFallback, false);
		assert.equal(body.verdict.isEdentulousMandible, true);
		assert.ok(body.findingId);
		assert.ok(!capturedPrompts.join("\n").includes("Смирнов"), "Zero patient PII allowed in VLM prompt");

		const tenantFindings = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(radiologyAiFindings)
				.where(and(eq(radiologyAiFindings.organizationId, ORG_A), eq(radiologyAiFindings.id, body.findingId))),
		);
		assert.equal(tenantFindings.length, 1);

		const crossTenantRes = await app.inject({
			method: "POST",
			url: "/api/imaging/cbct/initial-scout",
			headers: mutHeaders(),
			payload: {
				studyId: STUDY_B,
				collageImageBase64: TINY_PNG_BASE64,
				collageWidthPx: 1024,
				collageHeightPx: 768,
				mmPerPxAxial: 0.25,
				mmPerPxOpg: 0.3,
				fovMm: [100, 100, 70],
				maxillaBoundsMm: { minXMm: -50, maxXMm: 50, minYMm: -50, maxYMm: 50, zPlaneMm: 8 },
				mandibleBoundsMm: { minXMm: -50, maxXMm: 50, minYMm: -50, maxYMm: 50, zPlaneMm: -8 },
				analyticsDraft: {
					jawTopology: "full_both_jaws",
					isEdentulousMaxilla: false,
					isEdentulousMandible: false,
					archPointsMaxilla5Norm: makeNormPoints5(),
					archPointsMandible5Norm: makeNormPoints5(),
					maxillaArchMm: makeMagMm5(),
					mandibleArchMm: makeMagMm5(),
				},
			},
		});
		assert.equal(crossTenantRes.statusCode, 404);
	});

	it("2. Malformed VLM output still bills ai_usage_ledger BEFORE throw & returns honest analytics fallback", async () => {
		scoutMode = "malformed";
		const res = await app.inject({
			method: "POST",
			url: "/api/imaging/cbct/initial-scout",
			headers: mutHeaders(),
			payload: {
				studyId: STUDY_A,
				collageImageBase64: TINY_PNG_BASE64,
				collageWidthPx: 1024,
				collageHeightPx: 768,
				mmPerPxAxial: 0.25,
				mmPerPxOpg: 0.3,
				fovMm: [120, 120, 80],
				maxillaBoundsMm: { minXMm: -60, maxXMm: 60, minYMm: -60, maxYMm: 60, zPlaneMm: 10 },
				mandibleBoundsMm: { minXMm: -60, maxXMm: 60, minYMm: -60, maxYMm: 60, zPlaneMm: -10 },
				analyticsDraft: {
					jawTopology: "full_both_jaws",
					isEdentulousMaxilla: false,
					isEdentulousMandible: true,
					archPointsMaxilla5Norm: makeNormPoints5(),
					archPointsMandible5Norm: makeNormPoints5(),
					maxillaArchMm: makeMagMm5(),
					mandibleArchMm: makeMagMm5(),
				},
			},
		});
		scoutMode = "valid";

		assert.equal(res.statusCode, 200, res.body);
		const body = res.json();
		assert.equal(body.degradedFallback, true);
		assert.ok(body.degradedReasonRu);

		const ledgerRows = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(aiUsageLedger)
				.where(and(eq(aiUsageLedger.organizationId, ORG_A), eq(aiUsageLedger.costBucket, "vision_critic"))),
		);
		assert.ok(
			ledgerRows.some((r) => r.promptTokens === 410 && r.completionTokens === 55),
			"Usage MUST be recorded before malformed JSON parsing fails",
		);
	});

	it("3. Privacy disabled skips external network, AND OPG 6-frame batch & background slicer proposal succeed", async () => {
		privacyOverride = "disabled";
		const disabledRes = await app.inject({
			method: "POST",
			url: "/api/imaging/cbct/initial-scout",
			headers: mutHeaders(),
			payload: {
				studyId: STUDY_A,
				collageImageBase64: TINY_PNG_BASE64,
				collageWidthPx: 1024,
				collageHeightPx: 768,
				mmPerPxAxial: 0.25,
				mmPerPxOpg: 0.3,
				fovMm: [120, 120, 80],
				maxillaBoundsMm: { minXMm: -60, maxXMm: 60, minYMm: -60, maxYMm: 60, zPlaneMm: 10 },
				mandibleBoundsMm: { minXMm: -60, maxXMm: 60, minYMm: -60, maxYMm: 60, zPlaneMm: -10 },
				analyticsDraft: {
					jawTopology: "mandible_only",
					isEdentulousMaxilla: true,
					isEdentulousMandible: false,
					archPointsMaxilla5Norm: makeNormPoints5(),
					archPointsMandible5Norm: makeNormPoints5(),
					maxillaArchMm: makeMagMm5(),
					mandibleArchMm: makeMagMm5(),
				},
			},
		});
		assert.equal(disabledRes.statusCode, 200, disabledRes.body);
		assert.equal(disabledRes.json().privacyMode, "disabled");
		assert.equal(disabledRes.json().degradedFallback, true);

		privacyOverride = "anonymized_cloud";
		const frames = (["V1_CORE", "V2_ANT_PLUS", "V3_POST_MINUS", "V4_MAXILLA_OPT", "V5_MANDIBLE_OPT", "V6_SHARP_THIN"] as const).map(
			(viewId, idx) => ({
				viewId,
				labelRu: viewId,
				jawFocus: viewId === "V4_MAXILLA_OPT" ? ("maxilla" as const) : viewId === "V5_MANDIBLE_OPT" ? ("mandible" as const) : ("both" as const),
				troughThicknessMm: 12,
				centerZMm: idx * 2 - 4,
				offsetMm: idx - 2,
				widthPx: 640,
				heightPx: 320,
				mmPerPx: 0.3,
				gridSpec: { xMin: 0 as const, xMax: 1000 as const, yMin: 0 as const, yMax: 1000 as const, cols: 10, rows: 6 },
				imageBase64: TINY_PNG_BASE64,
			}),
		);
		const opgRes = await app.inject({
			method: "POST",
			url: "/api/imaging/cbct/opg-multimodal-batch",
			headers: mutHeaders(),
			payload: {
				studyId: STUDY_A,
				frames,
				jawTopologyHint: "full_both_jaws",
				isEdentulousHint: false,
				pixelSpacingMm: 0.3,
			},
		});
		assert.equal(opgRes.statusCode, 200);
		assert.equal(opgRes.json().frameCount, 6);
		assert.equal(opgRes.json().detectedTeeth.length, 1);

		const slicerRes = await app.inject({
			method: "POST",
			url: "/api/imaging/cbct/background-slicer-propose",
			headers: mutHeaders(),
			payload: {
				studyId: STUDY_A,
				toothFdi: 36,
				jaw: "mandible",
				sliceCount: 9,
				stepMm: 1.5,
				collageImageBase64: TINY_PNG_BASE64,
				slices: Array.from({ length: 9 }, (_, i) => ({
					sliceIndex: i,
					distanceAlongArchMm: 20 + i * 1.5,
					offsetFromCenterMm: (i - 4) * 1.5,
					nearestToothFdi: "36",
					widthPx: 96,
					heightPx: 120,
					widthMm: 24,
					heightMm: 30,
					buccalSideLabel: "B" as const,
					lingualSideLabel: "L" as const,
					ridgeWidthW2Mm: 4.5,
					ridgeWidthW4Mm: 6.2,
					ridgeWidthW6Mm: 7.4,
					availableHeightMm: 13.0,
					meanBoneHu: 640,
				})),
			},
		});
		assert.equal(slicerRes.statusCode, 200);
		assert.equal(slicerRes.json().proposal.toothFdi, 36);
		assert.equal(slicerRes.json().proposal.estimatedBoneClass, "D2");
	});

	it("4. OPG 6-frame batch sends ALL 6 distinct images through real runCascade & records chosen fallback model", async () => {
		const viewIds = [
			"V1_CORE",
			"V2_ANT_PLUS",
			"V3_POST_MINUS",
			"V4_MAXILLA_OPT",
			"V5_MANDIBLE_OPT",
			"V6_SHARP_THIN",
		] as const;
		const distinctPngs = await Promise.all(
			viewIds.map(async (_v, idx) =>
				(
					await sharp({
						create: {
							width: 4,
							height: 4,
							channels: 3,
							background: { r: idx * 40, g: 80 + idx * 15, b: 120 },
						},
					})
						.png()
						.toBuffer()
				).toString("base64"),
			),
		);
		const frames = viewIds.map((viewId, idx) => ({
			viewId,
			labelRu: viewId,
			jawFocus:
				viewId === "V4_MAXILLA_OPT"
					? ("maxilla" as const)
					: viewId === "V5_MANDIBLE_OPT"
						? ("mandible" as const)
						: ("both" as const),
			troughThicknessMm: idx === 5 ? 5 : 12,
			centerZMm: idx * 2 - 4,
			offsetMm: idx - 2,
			widthPx: 640,
			heightPx: 320,
			mmPerPx: 0.3,
			gridSpec: { xMin: 0 as const, xMax: 1000 as const, yMin: 0 as const, yMax: 1000 as const, cols: 10, rows: 6 },
			imageBase64: distinctPngs[idx] ?? TINY_PNG_BASE64,
		}));

		let receivedImagesArg: string | readonly string[] = "";
		let capturedExtraLegend = "";
		let capturedSlotsModels: string[] = [];
		const outboundRequests: Array<{ model: string; imageUrls: string[] }> = [];

		const res = await runOpgMultimodalBatchAnalysis(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					frames,
					jawTopologyHint: "full_both_jaws",
					isEdentulousHint: false,
					pixelSpacingMm: 0.3,
				},
			},
			{
				privacyModeOverride: "anonymized_cloud",
				routeResolver: () => ({
					provider: "custom_cloud",
					models: ["gemma-4-27b", "qwen3.8-27b", "custom-vision-primary", "custom-vision-backup"],
					baseUrl: "http://127.0.0.1:49999/v1",
					usedSealedRelay: false,
					isByok: true,
					manifestSeq: 99,
				}),
				cascadeRunner: async (slots, prompt, images, extraUserText, minLength) => {
					receivedImagesArg = images;
					capturedExtraLegend = extraUserText ?? "";
					capturedSlotsModels = slots.map((s) => s.model);
					const diSlots = slots.map((slot) => ({
						...slot,
						prepareGuardFn: async (gInput: PrepareAiOutboundGuardInput): Promise<PreparedAiOutboundGuard> => ({
							organizationId: ORG_A,
							userId: DOCTOR_A,
							feature: gInput.feature ?? "opg_multimodal_batch",
							provider: gInput.provider ?? slot.provider,
							policy: {
								privacyMode: "anonymized_cloud",
								maskPatientPhi: false,
								routingMode: "custom_byok",
								preferredSttProvider: "gemini_live",
							},
							session: new AiPrivacySession("anonymized_cloud", false),
							isByok: true,
							quota: {
								allowed: true,
								isByok: true,
								usedTokens: 0,
								budgetTokens: 1_000_000,
								remainingTokens: null,
							},
							releaseReservation: async () => undefined,
						}),
						recordUsageFn: async () => undefined,
						fetchFn: async (_url: string | URL | Request, init?: RequestInit) => {
							const bodyRaw = typeof init?.body === "string" ? init.body : "{}";
							const parsedBody: unknown = JSON.parse(bodyRaw);
							const messages =
								parsedBody && typeof parsedBody === "object" ? Reflect.get(parsedBody, "messages") : undefined;
							const firstMsg = Array.isArray(messages) ? messages[0] : undefined;
							const content =
								firstMsg && typeof firstMsg === "object" ? Reflect.get(firstMsg, "content") : undefined;
							const imageUrls = Array.isArray(content)
								? content
										.filter(
											(part): part is { type: "image_url"; image_url: { url: string } } =>
												Boolean(part && typeof part === "object" && Reflect.get(part, "type") === "image_url"),
										)
										.map((part) => part.image_url.url)
								: [];
							outboundRequests.push({ model: slot.model, imageUrls });
							if (slot.model === "custom-vision-primary") {
								return new Response("upstream failure", { status: 500 });
							}
							return new Response(
								JSON.stringify({
									choices: [
										{
											message: {
												content: JSON.stringify({
													detectedTeeth: [
														{
															fdiCode: 26,
															jaw: "maxilla",
															presenceStatus: "present",
															confidence: 0.91,
															xNorm: 640,
															yNorm: 410,
															findingsRu: ["Интактный моляр"],
															needsHighResSlicer: false,
														},
													],
													edentulousZonesRu: [],
													clinicalSummaryRu: "Разобраны все 6 смещённых панорамных срезов.",
												}),
											},
										},
									],
								}),
								{ status: 200, headers: { "Content-Type": "application/json" } },
							);
						},
					}));
					return runCascade(diSlots, prompt, images, extraUserText, minLength);
				},
			},
		);

		assert.equal(res.degradedFallback, false);
		assert.equal(res.frameCount, 6);
		assert.ok(Array.isArray(receivedImagesArg), "runCascade MUST receive an image array, not a single string");
		assert.equal(receivedImagesArg.length, 6, "ALL 6 OPG frames must be passed to runCascade");
		assert.deepEqual(
			capturedSlotsModels,
			["custom-vision-primary", "custom-vision-backup"],
			"gemma and qwen3.8-27b must be filtered out for 6-frame series",
		);
		assert.equal(outboundRequests.length, 2, "Should fall back from primary 500 to backup slot");
		for (const req of outboundRequests) {
			assert.equal(req.imageUrls.length, 6, `Model ${req.model} HTTP body must contain all 6 image_url parts`);
			assert.equal(new Set(req.imageUrls).size, 6, "All 6 serialized images must remain distinct");
		}
		for (const viewId of viewIds) {
			assert.ok(capturedExtraLegend.includes(viewId), `Legend must label ${viewId}`);
		}
		const savedId = res.findingId;
		assert.ok(savedId);
		const [saved] = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(radiologyAiFindings)
				.where(and(eq(radiologyAiFindings.organizationId, ORG_A), eq(radiologyAiFindings.id, savedId))),
		);
		assert.equal(saved?.modelVersion, "custom-vision-backup", "PG18 finding must store actual winning fallback model");
	});

	it("5. Empty routeDecision.model / all-incompatible slots degrade honestly WITHOUT gemini-3.6-flash hardcode", async () => {
		let externalCalls = 0;
		let cascadeCalls = 0;

		const emptyRouteDeps = {
			privacyModeOverride: "anonymized_cloud" as const,
			routeResolver: () => ({
				provider: "gemini",
				model: "",
				models: [] as const,
				baseUrl: undefined,
				usedSealedRelay: false,
				isByok: false,
				manifestSeq: 12,
			}),
			externalVisionCall: async () => {
				externalCalls += 1;
				throw new Error("MUST_NOT_CALL_EXTERNAL");
			},
			cascadeRunner: async () => {
				cascadeCalls += 1;
				throw new Error("MUST_NOT_CALL_CASCADE");
			},
		};

		const sixFrames = (["V1_CORE", "V2_ANT_PLUS", "V3_POST_MINUS", "V4_MAXILLA_OPT", "V5_MANDIBLE_OPT", "V6_SHARP_THIN"] as const).map(
			(viewId, idx) => ({
				viewId,
				labelRu: viewId,
				jawFocus: "both" as const,
				troughThicknessMm: 10,
				centerZMm: idx * 2 - 4,
				offsetMm: idx - 2,
				widthPx: 640,
				heightPx: 320,
				mmPerPx: 0.3,
				gridSpec: { xMin: 0 as const, xMax: 1000 as const, yMin: 0 as const, yMax: 1000 as const, cols: 10, rows: 6 },
				imageBase64: TINY_PNG_BASE64,
			}),
		);

		const opgDegraded = await runOpgMultimodalBatchAnalysis(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					frames: sixFrames,
					jawTopologyHint: "full_both_jaws",
					isEdentulousHint: true,
					pixelSpacingMm: 0.3,
				},
			},
			emptyRouteDeps,
		);
		assert.equal(opgDegraded.degradedFallback, true);
		assert.ok(opgDegraded.degradedReasonRu && !opgDegraded.degradedReasonRu.toLowerCase().includes("gemini"));
		assert.ok(opgDegraded.edentulousZonesRu.length > 0);

		const scoutDegraded = await runCbctInitialScout(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					collageImageBase64: TINY_PNG_BASE64,
					collageWidthPx: 1024,
					collageHeightPx: 768,
					mmPerPxAxial: 0.25,
					mmPerPxOpg: 0.3,
					fovMm: [120, 120, 80],
					maxillaBoundsMm: { minXMm: -60, maxXMm: 60, minYMm: -60, maxYMm: 60, zPlaneMm: 10 },
					mandibleBoundsMm: { minXMm: -60, maxXMm: 60, minYMm: -60, maxYMm: 60, zPlaneMm: -10 },
					analyticsDraft: {
						jawTopology: "full_both_jaws",
						isEdentulousMaxilla: false,
						isEdentulousMandible: false,
						archPointsMaxilla5Norm: makeNormPoints5(),
						archPointsMandible5Norm: makeNormPoints5(),
						maxillaArchMm: makeMagMm5(),
						mandibleArchMm: makeMagMm5(),
					},
				},
			},
			emptyRouteDeps,
		);
		assert.equal(scoutDegraded.degradedFallback, true);
		assert.ok(scoutDegraded.degradedReasonRu && !scoutDegraded.degradedReasonRu.toLowerCase().includes("gemini"));

		const slicerDegraded = await runBackgroundSlicerProposal(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					toothFdi: 46,
					jaw: "mandible",
					sliceCount: 6,
					stepMm: 1.5,
					collageImageBase64: TINY_PNG_BASE64,
					slices: Array.from({ length: 6 }, (_, i) => ({
						sliceIndex: i,
						distanceAlongArchMm: 15 + i * 1.5,
						offsetFromCenterMm: (i - 2.5) * 1.5,
						nearestToothFdi: "46",
						widthPx: 96,
						heightPx: 120,
						widthMm: 24,
						heightMm: 30,
						buccalSideLabel: "B" as const,
						lingualSideLabel: "L" as const,
						ridgeWidthW2Mm: 5.0,
						ridgeWidthW4Mm: 6.4,
						ridgeWidthW6Mm: 7.5,
						availableHeightMm: 12.2,
						meanBoneHu: 580,
					})),
				},
			},
			emptyRouteDeps,
		);
		assert.equal(slicerDegraded.degradedFallback, true);
		assert.ok(slicerDegraded.degradedReasonRu && !slicerDegraded.degradedReasonRu.toLowerCase().includes("gemini"));
		assert.ok(slicerDegraded.proposal !== null);
		assert.equal(slicerDegraded.proposal.isAdvisoryOnly, true);

		assert.equal(externalCalls, 0);
		assert.equal(cascadeCalls, 0);

		const opgFindingId = opgDegraded.findingId;
		const scoutFindingId = scoutDegraded.findingId;
		const slicerFindingId = slicerDegraded.findingId;
		assert.ok(opgFindingId && scoutFindingId && slicerFindingId);
		const [opgRow] = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(radiologyAiFindings)
				.where(and(eq(radiologyAiFindings.organizationId, ORG_A), eq(radiologyAiFindings.id, opgFindingId))),
		);
		const [scoutRow] = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(radiologyAiFindings)
				.where(and(eq(radiologyAiFindings.organizationId, ORG_A), eq(radiologyAiFindings.id, scoutFindingId))),
		);
		const [slicerRow] = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(radiologyAiFindings)
				.where(and(eq(radiologyAiFindings.organizationId, ORG_A), eq(radiologyAiFindings.id, slicerFindingId))),
		);
		assert.equal(opgRow?.modelVersion, "deterministic_opg_batch");
		assert.equal(scoutRow?.modelVersion, "deterministic_auto_arch_v2");
		assert.equal(slicerRow?.modelVersion, "deterministic_slicer_geometry");

		// Also prove manifest slot chain dynamically skips HTTP 410 unavailable models
		const initialChain = resolveSealedAiGatewaySlotChain({
			slot: "clinical_vision",
			privacyMode: "anonymized_cloud",
			routingMode: "server_managed",
		});
		assert.ok(initialChain.models.length >= 2);
		const firstModel = initialChain.models[0];
		assert.ok(firstModel);
		try {
			recordModelCallOutcome({
				slot: "clinical_vision",
				modelId: firstModel,
				provider: initialChain.provider,
				ok: false,
				httpStatus: 410,
			});
			const updatedChain = resolveSealedAiGatewaySlotChain({
				slot: "clinical_vision",
				privacyMode: "anonymized_cloud",
				routingMode: "server_managed",
			});
			assert.equal(updatedChain.models.includes(firstModel), false);
		} finally {
			resetModelAvailabilityOutcomes();
		}

		// Incompatible-only models for 6-frame OPG degrade cleanly
		const incompatibleOpg = await runOpgMultimodalBatchAnalysis(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					frames: sixFrames,
					jawTopologyHint: "full_both_jaws",
					isEdentulousHint: false,
					pixelSpacingMm: 0.3,
				},
			},
			{
				privacyModeOverride: "anonymized_cloud",
				routeResolver: () => ({
					provider: "groq",
					models: ["gemma-4-27b", "qwen3.8-27b"],
					baseUrl: "http://127.0.0.1:49999/v1",
					usedSealedRelay: false,
					isByok: true,
					manifestSeq: 12,
				}),
				cascadeRunner: async () => {
					throw new Error("MUST_NOT_CALL_INCOMPATIBLE_SLOTS");
				},
			},
		);
		assert.equal(incompatibleOpg.degradedFallback, true);
		assert.ok(incompatibleOpg.degradedReasonRu);
	});

	it("6. Negatives: rf_only without local gateway degrades cleanly, disabled skips network, and cross-tenant study returns 404 on all 3 routes", async () => {
		const prevOllama = process.env.OLLAMA_BASE_URL;
		const prevRf = process.env.DENTE_RF_AI_GATEWAY_URL;
		delete process.env.OLLAMA_BASE_URL;
		delete process.env.DENTE_RF_AI_GATEWAY_URL;

		try {
			const frames = (["V1_CORE", "V2_ANT_PLUS", "V3_POST_MINUS", "V4_MAXILLA_OPT"] as const).map(
				(viewId, idx) => ({
					viewId,
					labelRu: viewId,
					jawFocus: "both" as const,
					troughThicknessMm: 12,
					centerZMm: idx * 2 - 2,
					offsetMm: idx - 1,
					widthPx: 640,
					heightPx: 320,
					mmPerPx: 0.3,
					gridSpec: { xMin: 0 as const, xMax: 1000 as const, yMin: 0 as const, yMax: 1000 as const, cols: 10, rows: 6 },
					imageBase64: TINY_PNG_BASE64,
				}),
			);

			const rfOpg = await runOpgMultimodalBatchAnalysis(
				{
					organizationId: ORG_A,
					doctorId: DOCTOR_A,
					request: { studyId: STUDY_A, frames, jawTopologyHint: "full_both_jaws", isEdentulousHint: false, pixelSpacingMm: 0.3 },
				},
				{ privacyModeOverride: "rf_only" },
			);
			assert.equal(rfOpg.privacyMode, "rf_only");
			assert.equal(rfOpg.degradedFallback, true);
			assert.ok(rfOpg.degradedReasonRu);

			const rfSlicer = await runBackgroundSlicerProposal(
				{
					organizationId: ORG_A,
					doctorId: DOCTOR_A,
					request: {
						studyId: STUDY_A,
						toothFdi: 36,
						jaw: "mandible",
						sliceCount: 4,
						stepMm: 2,
						collageImageBase64: TINY_PNG_BASE64,
						slices: Array.from({ length: 4 }, (_, i) => ({
							sliceIndex: i,
							distanceAlongArchMm: 10 + i * 2,
							offsetFromCenterMm: (i - 1.5) * 2,
							nearestToothFdi: "36",
							widthPx: 96,
							heightPx: 120,
							widthMm: 24,
							heightMm: 30,
							buccalSideLabel: "B" as const,
							lingualSideLabel: "L" as const,
							ridgeWidthW2Mm: 4.2,
							ridgeWidthW4Mm: 5.8,
							ridgeWidthW6Mm: 6.9,
							availableHeightMm: 11.0,
							meanBoneHu: 510,
						})),
					},
				},
				{ privacyModeOverride: "rf_only" },
			);
			assert.equal(rfSlicer.privacyMode, "rf_only");
			assert.equal(rfSlicer.degradedFallback, true);
			assert.ok(rfSlicer.degradedReasonRu);

			const disabledOpg = await runOpgMultimodalBatchAnalysis(
				{
					organizationId: ORG_A,
					doctorId: DOCTOR_A,
					request: { studyId: STUDY_A, frames, jawTopologyHint: "full_both_jaws", isEdentulousHint: false, pixelSpacingMm: 0.3 },
				},
				{ privacyModeOverride: "disabled" },
			);
			assert.equal(disabledOpg.privacyMode, "disabled");
			assert.equal(disabledOpg.degradedFallback, true);

			// Cross-tenant studyId rejected with 404 on opg-multimodal-batch & background-slicer-propose
			const crossOpg = await app.inject({
				method: "POST",
				url: "/api/imaging/cbct/opg-multimodal-batch",
				headers: mutHeaders(),
				payload: {
					studyId: STUDY_B,
					frames,
					jawTopologyHint: "full_both_jaws",
					isEdentulousHint: false,
					pixelSpacingMm: 0.3,
				},
			});
			assert.equal(crossOpg.statusCode, 404);

			const crossSlicer = await app.inject({
				method: "POST",
				url: "/api/imaging/cbct/background-slicer-propose",
				headers: mutHeaders(),
				payload: {
					studyId: STUDY_B,
					toothFdi: 36,
					jaw: "mandible",
					sliceCount: 4,
					stepMm: 2,
					collageImageBase64: TINY_PNG_BASE64,
					slices: Array.from({ length: 4 }, (_, i) => ({
						sliceIndex: i,
						distanceAlongArchMm: 10 + i * 2,
						offsetFromCenterMm: (i - 1.5) * 2,
						nearestToothFdi: "36",
						widthPx: 96,
						heightPx: 120,
						widthMm: 24,
						heightMm: 30,
						buccalSideLabel: "B" as const,
						lingualSideLabel: "L" as const,
						ridgeWidthW2Mm: 4.2,
						ridgeWidthW4Mm: 5.8,
						ridgeWidthW6Mm: 6.9,
						availableHeightMm: 11.0,
						meanBoneHu: 510,
					})),
				},
			});
			assert.equal(crossSlicer.statusCode, 404);
		} finally {
			if (prevOllama === undefined) delete process.env.OLLAMA_BASE_URL;
			else process.env.OLLAMA_BASE_URL = prevOllama;
			if (prevRf === undefined) delete process.env.DENTE_RF_AI_GATEWAY_URL;
			else process.env.DENTE_RF_AI_GATEWAY_URL = prevRf;
		}
	});

	it("7. V3.1 prompt describes all 6 sheets & metadata, and persists viewId/bboxNorm/worldPointMm/snapConfidence into PG18", async () => {
		const v3Prompts: string[] = [];
		const v3ViewIds = [
			"V3_OPG_MULTIWINDOW",
			"V3_OPG_BUCC_LING",
			"V3_AXIAL_ZSTACK",
			"V3_CORONAL_STACK",
			"V3_CROSS_SECTIONS",
			"V3_ARCH_MAP",
		] as const;

		const v3Frames = v3ViewIds.map((viewId, idx) => ({
			viewId,
			labelRu: viewId,
			jawFocus: "both" as const,
			troughThicknessMm: idx === 1 ? 7 : 12,
			centerZMm: idx === 2 ? -8.5 : -2.0,
			offsetMm: 0,
			widthPx: 640,
			heightPx: 320,
			mmPerPx: 0.2,
			gridSpec: { xMin: 0 as const, xMax: 1000 as const, yMin: 0 as const, yMax: 1000 as const, cols: 10, rows: 10 },
			imageBase64: TINY_PNG_BASE64,
			...(viewId === "V3_AXIAL_ZSTACK"
				? { boundsMm: { minXMm: -50, maxXMm: 50, minYMm: -60, maxYMm: 40, zPlaneMm: -8.5 } }
				: {}),
		}));

		const res = await runOpgMultimodalBatchAnalysis(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					frames: v3Frames,
					jawTopologyHint: "full_both_jaws",
					isEdentulousHint: false,
					pixelSpacingMm: 0.2,
					axialLevelsMm: [20, 14, 8, 2, -4, -10, -16, -22],
					coronalLevelsMm: [-50, -35, -20, -6],
					crossSectionStations: [
						{ idx: 1, sMm: 4.5, toothFdiHint: "48", xMm: -28, yMm: 0, buccalX: -1, buccalY: 0 },
						{ idx: 10, sMm: 62.0, toothFdiHint: "32", xMm: 9, yMm: -53, buccalX: 0.2, buccalY: -0.98 },
					],
					archGeometry: {
						splinePointsMm: [
							{ x: -28, y: 0 },
							{ x: -20, y: -42 },
							{ x: 0, y: -55 },
							{ x: 20, y: -42 },
							{ x: 28, y: 0 },
						],
						totalArcLengthMm: 120,
						centerZMm: -2.0,
						heightMm: 68,
						occlusalPlaneTilt: {
							centerZMm: -2.0,
							slopeXMmPerMm: 0.05,
							slopeYMmPerMm: -0.08,
							isCorrected: true,
						},
					},
				},
			},
			{
				privacyModeOverride: "anonymized_cloud",
				bypassOutboundGateForDi: true,
				huSampler: (pt) => (Math.hypot(pt.xMm, pt.yMm + 55) < 5 ? 920 : -900),
				externalVisionCall: async (input) => {
					v3Prompts.push(input.prompt);
					return {
						rawJsonText: JSON.stringify({
							detectedTeeth: [
								{
									fdiCode: 41,
									jaw: "mandible",
									presenceStatus: "present",
									confidence: 0.94,
									xNorm: 500,
									yNorm: 500,
									viewId: "V3_OPG_MULTIWINDOW",
									bboxNorm: [470, 440, 530, 580],
									normalOffsetMm: 0,
									findingsRu: ["Интактный резец"],
									needsHighResSlicer: false,
								},
								{
									fdiCode: 26,
									jaw: "maxilla",
									presenceStatus: "present",
									confidence: 0.91,
									xNorm: 750,
									yNorm: 400,
									viewId: "V3_AXIAL_ZSTACK",
									bboxNorm: [710, 350, 790, 450],
									normalOffsetMm: 0,
									findingsRu: ["Зона интереса у корня 26"],
									needsHighResSlicer: true,
								},
								{
									fdiCode: 36,
									jaw: "mandible",
									presenceStatus: "missing",
									confidence: 0.89,
									xNorm: 800,
									yNorm: 520,
									viewId: "V3_OPG_BUCC_LING",
									bboxNorm: [760, 470, 840, 570],
									normalOffsetMm: 2.5,
									findingsRu: ["Дефект зубного ряда"],
									needsHighResSlicer: true,
								},
							],
							edentulousZonesRu: ["Область 36"],
							clinicalSummaryRu: "Сформирован обзор по 6 диагностическим листам.",
						}),
						provider: "custom_cloud",
						model: "custom-v3-vision",
						promptTokens: 820,
						completionTokens: 210,
						isLocal: false,
					};
				},
			},
		);

		assert.equal(res.degradedFallback, false);
		assert.equal(res.detectedTeeth.length, 3);
		const promptText = v3Prompts.join("\n");
		for (const id of v3ViewIds) {
			assert.ok(promptText.includes(id), `Prompt must describe V3.1 sheet ${id}`);
		}
		assert.ok(promptText.includes("bboxNorm"));
		assert.ok(promptText.includes("normalOffsetMm"));
		assert.ok(promptText.includes("Axial Z levels (mm)"));
		assert.ok(promptText.includes("Coronal Y levels (mm)"));
		assert.ok(promptText.includes("#10(s=62mm,~32)"));
		assert.ok(!promptText.includes("Смирнов"));
		assert.ok(!promptText.includes("gemini"));

		const t41 = res.detectedTeeth.find((t) => t.fdiCode === 41);
		const t26 = res.detectedTeeth.find((t) => t.fdiCode === 26);
		const t36 = res.detectedTeeth.find((t) => t.fdiCode === 36);
		assert.equal(t41?.viewId, "V3_OPG_MULTIWINDOW");
		assert.deepEqual(t41?.bboxNorm, [470, 440, 530, 580]);
		assert.equal(t41?.snapConfidence, "hu_snapped");
		assert.ok(t41?.worldPointMm !== undefined);

		assert.equal(t26?.viewId, "V3_AXIAL_ZSTACK");
		assert.equal(t26?.snapConfidence, "exact_3d");
		assert.deepEqual(t26?.worldPointMm, { xMm: 25, yMm: -20, zMm: -8.5 });

		assert.equal(t36?.viewId, "V3_OPG_BUCC_LING");
		assert.equal(t36?.snapConfidence, "exact_3d");
		assert.ok(t36?.worldPointMm !== undefined);

		const v3FindingId = res.findingId;
		assert.ok(v3FindingId);
		const [row] = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(radiologyAiFindings)
				.where(and(eq(radiologyAiFindings.organizationId, ORG_A), eq(radiologyAiFindings.id, v3FindingId))),
		);
		const savedPayload = z
			.object({ detectedTeeth: z.array(scoutDetectedToothSchema) })
			.safeParse(row?.findingsJson);
		assert.equal(savedPayload.success, true, "Saved findingsJson must parse cleanly with scoutDetectedToothSchema");
		const saved41 = savedPayload.success
			? savedPayload.data.detectedTeeth.find((t) => t.fdiCode === 41)
			: undefined;
		assert.equal(saved41?.snapConfidence, "hu_snapped");
		assert.deepEqual(saved41?.bboxNorm, [470, 440, 530, 580]);
		assert.ok(saved41?.worldPointMm !== undefined);
		assert.equal(res.requiresDoctor3dMeasurement, true);
		assert.equal(res.needsDoctorReview, false);
		assert.deepEqual(res.sanityFlags, []);
	});

	it("8. Sanity Guard: contradiction with lying selfCheck=true overrides confidenceScore, sets needsDoctorReview=true & persists sanityReport", async () => {
		const frames = (["V3_OPG_MULTIWINDOW", "V3_AXIAL_ZSTACK", "V3_CORONAL_STACK", "V3_OPG_BUCC_LING"] as const).map(
			(viewId, idx) => ({
				viewId,
				labelRu: viewId,
				jawFocus: "both" as const,
				troughThicknessMm: 12,
				centerZMm: idx * 2 - 2,
				offsetMm: 0,
				widthPx: 640,
				heightPx: 320,
				mmPerPx: 0.25,
				gridSpec: { xMin: 0 as const, xMax: 1000 as const, yMin: 0 as const, yMax: 1000 as const, cols: 10, rows: 10 },
				imageBase64: TINY_PNG_BASE64,
			}),
		);

		const res = await runOpgMultimodalBatchAnalysis(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					frames,
					jawTopologyHint: "full_both_jaws",
					isEdentulousHint: false,
					pixelSpacingMm: 0.25,
				},
			},
			{
				privacyModeOverride: "anonymized_cloud",
				bypassOutboundGateForDi: true,
				externalVisionCall: async () => ({
					rawJsonText: JSON.stringify({
						echoBanners: {
							leftBanner: "PATIENT RIGHT · Q1/Q4",
							rightBanner: "PATIENT LEFT · Q2/Q3",
						},
						selfCheckNoContradictions: true,
						quadrants: {
							Q3: { declaredCount: 2, teeth: [36] },
						},
						edentulousZones: ["35-37"],
						detectedTeeth: [
							{
								fdiCode: 36,
								jaw: "mandible",
								presenceStatus: "present",
								confidence: 0.96,
								xNorm: 700,
								yNorm: 640,
								viewId: "V3_OPG_MULTIWINDOW",
								panelId: "STD_16MM",
								findingsRu: ["Пломба"],
								needsHighResSlicer: false,
							},
						],
						edentulousZonesRu: ["Область 35–37"],
						clinicalSummaryRu: "Выявлено противоречие для проверки врачом.",
						requiresDoctor3dMeasurement: true,
					}),
					provider: "custom_cloud",
					model: "custom-pass-a",
					promptTokens: 500,
					completionTokens: 120,
					isLocal: false,
				}),
			},
		);

		assert.equal(res.degradedFallback, false);
		assert.equal(res.needsDoctorReview, true);
		assert.equal(res.requiresDoctor3dMeasurement, true);
		assert.ok(res.sanityFlags?.includes("CONTRADICTION_NEEDS_REVIEW"));
		assert.ok(res.sanityFlags?.includes("QUADRANT_COUNT_MISMATCH"));
		assert.ok((res.sanityNotesRu?.length ?? 0) >= 2);
		assert.ok(res.findingId);

		const findingId = res.findingId;
		const [row] = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(radiologyAiFindings)
				.where(and(eq(radiologyAiFindings.organizationId, ORG_A), eq(radiologyAiFindings.id, findingId))),
		);
		assert.equal(row?.confidenceScore, "0.45");
		const stored = z
			.object({
				needsDoctorReview: z.boolean(),
				requiresDoctor3dMeasurement: z.literal(true),
				sanityReport: z.object({
					selfCheckOverridden: z.boolean(),
					flags: z.array(z.string()),
					contradictions: z.array(z.object({ numericFdi: z.number(), zoneLabel: z.string() })),
				}),
			})
			.safeParse(row?.findingsJson);
		assert.equal(stored.success, true);
		if (stored.success) {
			assert.equal(stored.data.needsDoctorReview, true);
			assert.equal(stored.data.sanityReport.selfCheckOverridden, true);
			assert.equal(stored.data.sanityReport.contradictions[0]?.numericFdi, 36);
			assert.equal(stored.data.sanityReport.contradictions[0]?.zoneLabel, "35-37");
		}
	});

	it("9. Sanity Guard: flags LR_INVERSION_DETECTED (16 at xNorm=800) and lowers confidenceScore", async () => {
		const frames = (["V1_CORE", "V2_ANT_PLUS", "V3_POST_MINUS", "V4_MAXILLA_OPT"] as const).map(
			(viewId, idx) => ({
				viewId,
				labelRu: viewId,
				jawFocus: "both" as const,
				troughThicknessMm: 12,
				centerZMm: idx,
				offsetMm: 0,
				widthPx: 640,
				heightPx: 320,
				mmPerPx: 0.3,
				gridSpec: { xMin: 0 as const, xMax: 1000 as const, yMin: 0 as const, yMax: 1000 as const, cols: 10, rows: 6 },
				imageBase64: TINY_PNG_BASE64,
			}),
		);

		const res = await runOpgMultimodalBatchAnalysis(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					frames,
					jawTopologyHint: "full_both_jaws",
					isEdentulousHint: false,
					pixelSpacingMm: 0.3,
				},
			},
			{
				privacyModeOverride: "anonymized_cloud",
				bypassOutboundGateForDi: true,
				externalVisionCall: async () => ({
					rawJsonText: JSON.stringify({
						detectedTeeth: [
							{
								fdiCode: 16,
								jaw: "maxilla",
								presenceStatus: "present",
								confidence: 0.94,
								xNorm: 800,
								yNorm: 380,
								viewId: "V1_CORE",
								findingsRu: ["Без видимых особенностей"],
							},
						],
						edentulousZones: [],
						edentulousZonesRu: [],
						clinicalSummaryRu: "Тест инверсии сторон.",
					}),
					provider: "custom_cloud",
					model: "custom-pass-a",
					promptTokens: 320,
					completionTokens: 80,
					isLocal: false,
				}),
			},
		);

		assert.equal(res.needsDoctorReview, true);
		assert.ok(res.sanityFlags?.includes("LR_INVERSION_DETECTED"));
		assert.ok(res.findingId);
		const findingId = res.findingId;
		const [row] = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(radiologyAiFindings)
				.where(and(eq(radiologyAiFindings.organizationId, ORG_A), eq(radiologyAiFindings.id, findingId))),
		);
		assert.equal(row?.confidenceScore, "0.45");
	});

	it("10. Sanity Guard: normalizes 0..1 unit-float coordinates to 0..1000 BEFORE projectOpgFindingsToWorld3D, and guards mixed_invalid", async () => {
		const axialFrames = (["V3_OPG_MULTIWINDOW", "V3_AXIAL_ZSTACK", "V3_CORONAL_STACK", "V3_OPG_BUCC_LING"] as const).map(
			(viewId) => ({
				viewId,
				labelRu: viewId,
				jawFocus: "both" as const,
				troughThicknessMm: 12,
				centerZMm: -8.5,
				offsetMm: 0,
				widthPx: 640,
				heightPx: 320,
				mmPerPx: 0.25,
				gridSpec: { xMin: 0 as const, xMax: 1000 as const, yMin: 0 as const, yMax: 1000 as const, cols: 10, rows: 10 },
				imageBase64: TINY_PNG_BASE64,
				...(viewId === "V3_AXIAL_ZSTACK"
					? { boundsMm: { minXMm: -50, maxXMm: 50, minYMm: -60, maxYMm: 40, zPlaneMm: -8.5 } }
					: {}),
			}),
		);

		const unitFloatRes = await runOpgMultimodalBatchAnalysis(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					frames: axialFrames,
					jawTopologyHint: "full_both_jaws",
					isEdentulousHint: false,
					pixelSpacingMm: 0.25,
				},
			},
			{
				privacyModeOverride: "anonymized_cloud",
				bypassOutboundGateForDi: true,
				externalVisionCall: async () => ({
					rawJsonText: JSON.stringify({
						detectedTeeth: [
							{
								fdiCode: 26,
								jaw: "maxilla",
								presenceStatus: "present",
								confidence: 0.91,
								xNorm: 0.72,
								yNorm: 0.45,
								viewId: "V3_AXIAL_ZSTACK",
								bboxNorm: [0.68, 0.4, 0.76, 0.5],
								findingsRu: ["Интактный моляр"],
							},
						],
						edentulousZones: [],
						edentulousZonesRu: [],
						clinicalSummaryRu: "Координаты в долях единицы.",
					}),
					provider: "custom_cloud",
					model: "custom-pass-a",
					promptTokens: 320,
					completionTokens: 80,
					isLocal: false,
				}),
			},
		);

		assert.equal(unitFloatRes.degradedFallback, false);
		assert.equal(unitFloatRes.needsDoctorReview, true);
		assert.ok(unitFloatRes.sanityFlags?.includes("COORD_SCALE_UNIT_FLOAT"));
		const t26 = unitFloatRes.detectedTeeth.find((t) => t.fdiCode === 26);
		assert.equal(t26?.xNorm, 720);
		assert.equal(t26?.yNorm, 450);
		assert.deepEqual(t26?.bboxNorm, [680, 400, 760, 500]);
		// scoutNormToWorldMm(720, 450, [-50..50, -60..40]) => (22, -15, -8.5)
		assert.deepEqual(t26?.worldPointMm, { xMm: 22, yMm: -15, zMm: -8.5 });
		assert.equal(t26?.snapConfidence, "exact_3d");
		assert.ok(unitFloatRes.findingId);
		const [unitRow] = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(radiologyAiFindings)
				.where(and(eq(radiologyAiFindings.organizationId, ORG_A), eq(radiologyAiFindings.id, unitFloatRes.findingId ?? ""))),
		);
		assert.equal(unitRow?.confidenceScore, "0.62");

		// mixed_invalid MUST NOT project ambiguous coords into worldPointMm and MUST degrade safely
		const mixedRes = await runOpgMultimodalBatchAnalysis(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					frames: axialFrames,
					jawTopologyHint: "full_both_jaws",
					isEdentulousHint: false,
					pixelSpacingMm: 0.25,
				},
			},
			{
				privacyModeOverride: "anonymized_cloud",
				bypassOutboundGateForDi: true,
				externalVisionCall: async () => ({
					rawJsonText: JSON.stringify({
						detectedTeeth: [
							{
								fdiCode: 46,
								jaw: "mandible",
								presenceStatus: "present",
								confidence: 0.9,
								xNorm: 0.32,
								yNorm: 0.6,
								viewId: "V3_AXIAL_ZSTACK",
							},
							{
								fdiCode: 36,
								jaw: "mandible",
								presenceStatus: "present",
								confidence: 0.9,
								xNorm: 700,
								yNorm: 620,
								viewId: "V3_AXIAL_ZSTACK",
							},
						],
						edentulousZones: [],
						edentulousZonesRu: [],
						clinicalSummaryRu: "Смешанные шкалы.",
					}),
					provider: "custom_cloud",
					model: "custom-pass-a",
					promptTokens: 320,
					completionTokens: 80,
					isLocal: false,
				}),
			},
		);

		assert.equal(mixedRes.degradedFallback, true);
		assert.equal(mixedRes.needsDoctorReview, true);
		assert.ok(mixedRes.sanityFlags?.includes("COORD_SCALE_MIXED_INVALID"));
		for (const tooth of mixedRes.detectedTeeth) {
			assert.equal(tooth.worldPointMm, undefined, "mixed_invalid must skip 3D world projection");
		}
		assert.ok(mixedRes.findingId);
		const [mixedRow] = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(radiologyAiFindings)
				.where(and(eq(radiologyAiFindings.organizationId, ORG_A), eq(radiologyAiFindings.id, mixedRes.findingId ?? ""))),
		);
		assert.equal(mixedRow?.confidenceScore, "0.45");
	});

	it("11. Sanity Guard: ECHO_BANNER_MISMATCH preserves valid xNorm; supernumerary & invalid FDI do not crash batch", async () => {
		const frames = (["V3_OPG_MULTIWINDOW", "V3_AXIAL_ZSTACK", "V3_CORONAL_STACK", "V3_OPG_BUCC_LING"] as const).map(
			(viewId) => ({
				viewId,
				labelRu: viewId,
				jawFocus: "both" as const,
				troughThicknessMm: 12,
				centerZMm: 0,
				offsetMm: 0,
				widthPx: 640,
				heightPx: 320,
				mmPerPx: 0.25,
				gridSpec: { xMin: 0 as const, xMax: 1000 as const, yMin: 0 as const, yMax: 1000 as const, cols: 10, rows: 10 },
				imageBase64: TINY_PNG_BASE64,
			}),
		);

		const res = await runOpgMultimodalBatchAnalysis(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					frames,
					jawTopologyHint: "full_both_jaws",
					isEdentulousHint: false,
					pixelSpacingMm: 0.25,
				},
			},
			{
				privacyModeOverride: "anonymized_cloud",
				bypassOutboundGateForDi: true,
				externalVisionCall: async () => ({
					rawJsonText: JSON.stringify({
						echoBanners: {
							leftBanner: "PATIENT LEFT • Q2/Q3",
							rightBanner: "PATIENT RIGHT • Q1/Q4",
						},
						detectedTeeth: [
							{
								fdiCode: 18,
								jaw: "maxilla",
								presenceStatus: "present",
								confidence: 0.88,
								xNorm: 200,
								yNorm: 400,
								viewId: "V3_OPG_MULTIWINDOW",
							},
							{
								fdiCode: "45_SUPERNUMERARY_Q4",
								jaw: "mandible",
								presenceStatus: "present",
								confidence: 0.82,
								xNorm: 350,
								yNorm: 620,
								viewId: "V3_OPG_MULTIWINDOW",
							},
							{
								fdiCode: 19,
								jaw: "maxilla",
								presenceStatus: "present",
								confidence: 0.7,
								xNorm: 180,
								yNorm: 400,
								viewId: "V3_OPG_MULTIWINDOW",
							},
							{
								fdiCode: 28,
								jaw: "maxilla",
								presenceStatus: "present",
								confidence: 0.89,
								xNorm: 820,
								yNorm: 400,
								viewId: "V3_OPG_MULTIWINDOW",
							},
						],
						edentulousZones: [],
						edentulousZonesRu: [],
						clinicalSummaryRu: "Перевёрнуты подписи сторон, сверхкомплектный элемент и некорректный номер 19.",
					}),
					provider: "custom_cloud",
					model: "custom-pass-a",
					promptTokens: 380,
					completionTokens: 110,
					isLocal: false,
				}),
			},
		);

		assert.equal(res.degradedFallback, false);
		assert.equal(res.needsDoctorReview, true);
		assert.ok(res.sanityFlags?.includes("ECHO_BANNER_MISMATCH"));
		assert.ok(res.sanityFlags?.includes("INVALID_FDI_CODE"));
		assert.equal(res.sanityFlags?.includes("LR_INVERSION_DETECTED"), false, "Valid xNorm must not trigger LR_INVERSION_DETECTED");
		assert.equal(res.detectedTeeth.length, 3, "18, supernumerary 45, and 28 preserved; impossible 19 dropped");
		assert.equal(res.detectedTeeth.find((t) => t.fdiCode === 18)?.xNorm, 200);
		assert.equal(res.detectedTeeth.find((t) => t.fdiCode === 28)?.xNorm, 820);
		const superTooth = res.detectedTeeth.find((t) => t.fdiCode === 45);
		assert.ok(superTooth, "45_SUPERNUMERARY_Q4 must be softly parsed as numericFdi 45");
		assert.ok(superTooth?.findingsRu.some((n) => n.toLowerCase().includes("сверхкомплект")));

		// hemi_jaw_left must not emit false full-arch midline LR_INVERSION_DETECTED
		const hemiRes = await runOpgMultimodalBatchAnalysis(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					frames,
					jawTopologyHint: "hemi_jaw_left",
					isEdentulousHint: false,
					pixelSpacingMm: 0.25,
				},
			},
			{
				privacyModeOverride: "anonymized_cloud",
				bypassOutboundGateForDi: true,
				externalVisionCall: async () => ({
					rawJsonText: JSON.stringify({
						echoBanners: { leftBanner: "PATIENT LEFT • Q2/Q3" },
						detectedTeeth: [
							{
								fdiCode: 24,
								jaw: "maxilla",
								presenceStatus: "present",
								confidence: 0.9,
								xNorm: 260,
								yNorm: 420,
								viewId: "V3_OPG_MULTIWINDOW",
							},
						],
						edentulousZones: [],
						edentulousZonesRu: [],
						clinicalSummaryRu: "Сегмент левой половины челюсти.",
					}),
					provider: "custom_cloud",
					model: "custom-pass-a",
					promptTokens: 300,
					completionTokens: 70,
					isLocal: false,
				}),
			},
		);
		assert.equal(hemiRes.sanityFlags?.includes("LR_INVERSION_DETECTED"), false);
		assert.equal(hemiRes.sanityFlags?.includes("ECHO_BANNER_MISMATCH"), false);
		assert.equal(hemiRes.needsDoctorReview, false);
	});

	it("12. Pass A / V4.4 prompt includes Echo-First, xNorm<500, INTERCALATED_GAP, no-ruler-mm, polarity warning & zero model names", async () => {
		const captured: string[] = [];
		const frames = (["V3_OPG_MULTIWINDOW", "V3_AXIAL_ZSTACK", "V3_CORONAL_STACK", "V3_OPG_BUCC_LING"] as const).map(
			(viewId) => ({
				viewId: opgMultimodalViewIdSchema.parse(viewId),
				labelRu: viewId,
				jawFocus: "both" as const,
				troughThicknessMm: 12,
				centerZMm: 0,
				offsetMm: 0,
				widthPx: 640,
				heightPx: 320,
				mmPerPx: 0.25,
				gridSpec: { xMin: 0 as const, xMax: 1000 as const, yMin: 0 as const, yMax: 1000 as const, cols: 10, rows: 10 },
				imageBase64: TINY_PNG_BASE64,
			}),
		);

		await runOpgMultimodalBatchAnalysis(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					frames,
					jawTopologyHint: "full_both_jaws",
					isEdentulousHint: false,
					pixelSpacingMm: 0.25,
				},
			},
			{
				privacyModeOverride: "anonymized_cloud",
				bypassOutboundGateForDi: true,
				externalVisionCall: async (input) => {
					captured.push(input.prompt);
					return {
						rawJsonText: JSON.stringify({
							detectedTeeth: [],
							edentulousZones: [],
							edentulousZonesRu: [],
							clinicalSummaryRu: "Промпт проверен.",
						}),
						provider: "custom_cloud",
						model: "custom-pass-a",
						promptTokens: 200,
						completionTokens: 40,
						isLocal: false,
					};
				},
			},
		);

		const prompt = captured.join("\n");
		assert.ok(prompt.includes("Echo-First"));
		assert.ok(prompt.includes("echoBanners"));
		assert.ok(prompt.includes("xNorm < 500"));
		assert.ok(prompt.includes("xNorm > 500"));
		assert.ok(prompt.includes("INTERCALATED_GAP"));
		assert.ok(prompt.includes("requiresDoctor3dMeasurement"));
		assert.ok(prompt.includes("beam hardening"));
		assert.ok(prompt.toLowerCase().includes("partial volume"));
		assert.ok(prompt.toLowerCase().includes("never estimate millimeter"));
		assert.ok(prompt.toLowerCase().includes("inverted-negative"));
		assert.ok(!/INVERT_NEG\s*\)/i.test(prompt), "INVERT_NEG must not be listed as a useful window");
		assert.ok(!/(?:gemini|deepseek|gpt|claude|qwen|llama|whisper)[-\s_0-9]/i.test(prompt), "Zero hardcoded model names allowed");
		assert.ok(!/\b(?:gemini|deepseek|gpt|claude)\b/i.test(prompt), "Zero hardcoded vendor/model identifiers allowed");
	});

	it("13. Deterministic fallbacks NEVER fabricate 6.2/11.5/540 HU, D3, or fdiCode 46 / [46,36,14,24] on maxilla-only or null morphometry", async () => {
		const maxillaScout = await runCbctInitialScout(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					collageImageBase64: TINY_PNG_BASE64,
					collageWidthPx: 1024,
					collageHeightPx: 768,
					mmPerPxAxial: 0.25,
					mmPerPxOpg: 0.3,
					fovMm: [120, 120, 50],
					maxillaBoundsMm: { minXMm: -60, maxXMm: 60, minYMm: -60, maxYMm: 60, zPlaneMm: 10 },
					mandibleBoundsMm: { minXMm: -60, maxXMm: 60, minYMm: -60, maxYMm: 60, zPlaneMm: -10 },
					analyticsDraft: {
						jawTopology: "maxilla_only",
						isEdentulousMaxilla: true,
						isEdentulousMandible: true,
						archPointsMaxilla5Norm: makeNormPoints5(),
						archPointsMandible5Norm: makeNormPoints5(),
						maxillaArchMm: makeMagMm5(),
						mandibleArchMm: makeMagMm5(),
					},
				},
			},
			{ privacyModeOverride: "disabled" },
		);
		assert.equal(maxillaScout.degradedFallback, true);
		assert.deepEqual(maxillaScout.verdict.edentulousSegments.implantTargetsFdi, []);
		assert.deepEqual(maxillaScout.verdict.backgroundSlicerTargets, []);
		assert.deepEqual(maxillaScout.verdict.edentulousSegments.mandibleZones, []);
		assert.equal(maxillaScout.verdict.clinicalSummaryRu.includes("верхней челюсти"), true);
		assert.equal(maxillaScout.verdict.clinicalSummaryRu.includes("обеих челюстей"), false);

		const bothEdentScout = await runCbctInitialScout(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					collageImageBase64: TINY_PNG_BASE64,
					collageWidthPx: 1024,
					collageHeightPx: 768,
					mmPerPxAxial: 0.25,
					mmPerPxOpg: 0.3,
					fovMm: [120, 120, 80],
					maxillaBoundsMm: { minXMm: -60, maxXMm: 60, minYMm: -60, maxYMm: 60, zPlaneMm: 10 },
					mandibleBoundsMm: { minXMm: -60, maxXMm: 60, minYMm: -60, maxYMm: 60, zPlaneMm: -10 },
					analyticsDraft: {
						jawTopology: "full_both_jaws",
						isEdentulousMaxilla: true,
						isEdentulousMandible: true,
						archPointsMaxilla5Norm: makeNormPoints5(),
						archPointsMandible5Norm: makeMagMm5().map((p, idx) => ({
							index: idx,
							role: p.role,
							xNorm: 500,
							yNorm: 500,
							confidence: 0.8,
						})),
						maxillaArchMm: makeMagMm5(),
						mandibleArchMm: makeMagMm5(),
					},
				},
			},
			{ privacyModeOverride: "disabled" },
		);
		assert.deepEqual(bothEdentScout.verdict.edentulousSegments.implantTargetsFdi, []);
		assert.deepEqual(bothEdentScout.verdict.backgroundSlicerTargets, []);

		const makeSlices = (override: Partial<{
			ridgeWidthW2Mm: number | null;
			ridgeWidthW4Mm: number | null;
			availableHeightMm: number | null;
			meanBoneHu: number | null;
		}>) =>
			Array.from({ length: 4 }, (_, i) => ({
				sliceIndex: i,
				distanceAlongArchMm: 10 + i * 2,
				offsetFromCenterMm: (i - 1.5) * 2,
				nearestToothFdi: "24",
				widthPx: 96,
				heightPx: 120,
				widthMm: 24,
				heightMm: 30,
				buccalSideLabel: "B" as const,
				lingualSideLabel: "L" as const,
				ridgeWidthW2Mm: null,
				ridgeWidthW4Mm: null,
				ridgeWidthW6Mm: null,
				availableHeightMm: null,
				meanBoneHu: null,
				...override,
			}));

		const findingsBefore = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select({ id: radiologyAiFindings.id })
				.from(radiologyAiFindings)
				.where(eq(radiologyAiFindings.organizationId, ORG_A)),
		);

		const invalidCases = [
			{
				label: "missing width",
				slices: makeSlices({ availableHeightMm: 12.0, meanBoneHu: 650 }),
				expectSubstr: "ширина гребня",
			},
			{
				label: "missing height",
				slices: makeSlices({ ridgeWidthW4Mm: 6.4, meanBoneHu: 650 }),
				expectSubstr: "высота гребня",
			},
			{
				label: "missing bone HU",
				slices: makeSlices({ ridgeWidthW4Mm: 6.4, availableHeightMm: 12.0 }),
				expectSubstr: "плотность кости",
			},
			{
				label: "zero bone HU",
				slices: makeSlices({ ridgeWidthW4Mm: 6.4, availableHeightMm: 12.0, meanBoneHu: 0 }),
				expectSubstr: "плотность кости",
			},
			{
				label: "negative air HU",
				slices: makeSlices({ ridgeWidthW4Mm: 6.4, availableHeightMm: 12.0, meanBoneHu: -400 }),
				expectSubstr: "плотность кости",
			},
		];

		for (const tc of invalidCases) {
			const res = await runBackgroundSlicerProposal(
				{
					organizationId: ORG_A,
					doctorId: DOCTOR_A,
					request: {
						studyId: STUDY_A,
						toothFdi: 24,
						jaw: "maxilla",
						sliceCount: 4,
						stepMm: 1.5,
						collageImageBase64: TINY_PNG_BASE64,
						slices: tc.slices,
					},
				},
				{ privacyModeOverride: "disabled" },
			);
			assert.equal(res.degradedFallback, true, tc.label);
			assert.equal(res.proposal, null, `${tc.label}: proposal must be null instead of fabricated values`);
			assert.equal(res.findingId, null, `${tc.label}: must not persist bogus finding row`);
			assert.ok(res.degradedReasonRu?.includes(tc.expectSubstr), `${tc.label}: reason=${res.degradedReasonRu}`);
			for (const banned of ["6.2", "11.5", "540", "D3"]) {
				assert.equal(
					res.degradedReasonRu?.includes(banned) ?? false,
					false,
					`${tc.label}: reason must not contain phantom ${banned}`,
				);
			}
		}

		const findingsAfterNulls = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select({ id: radiologyAiFindings.id })
				.from(radiologyAiFindings)
				.where(eq(radiologyAiFindings.organizationId, ORG_A)),
		);
		assert.equal(findingsAfterNulls.length, findingsBefore.length, "Null morphometry fallbacks must not pollute radiology_ai_findings");

		// When real positive W2 + height + bone HU exist, deterministic fallback returns honest measured proposal labeled (W2)
		const realW2Res = await runBackgroundSlicerProposal(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					toothFdi: 24,
					jaw: "maxilla",
					sliceCount: 4,
					stepMm: 1.5,
					collageImageBase64: TINY_PNG_BASE64,
					slices: makeSlices({
						ridgeWidthW4Mm: null,
						ridgeWidthW2Mm: 5.2,
						availableHeightMm: 12.5,
						meanBoneHu: 700,
					}),
				},
			},
			{ privacyModeOverride: "disabled" },
		);
		assert.equal(realW2Res.degradedFallback, true);
		assert.ok(realW2Res.proposal !== null);
		assert.ok(realW2Res.findingId !== null);
		assert.equal(realW2Res.proposal.estimatedBoneClass, "D2");
		assert.equal(realW2Res.proposal.recommendedDiameterMm, 3.5);
		assert.equal(realW2Res.proposal.recommendedLengthMm, 10.0);
		assert.ok(realW2Res.proposal.clinicalRationaleRu.includes("(W2) 5.2 мм"));
		assert.equal(realW2Res.proposal.clinicalRationaleRu.includes("6.2"), false);
	});

	it("15. Initial Scout stamps honest verificationStatus/requiresClientHuSnap & blocks LLM spoofing while preserving legacy schema parse", async () => {
		const spoofedRes = await runCbctInitialScout(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					patientId: PATIENT_A,
					collageImageBase64: TINY_PNG_BASE64,
					collageWidthPx: 1024,
					collageHeightPx: 768,
					mmPerPxAxial: 0.25,
					mmPerPxOpg: 0.3,
					fovMm: [120, 120, 80],
					maxillaBoundsMm: { minXMm: -60, maxXMm: 60, minYMm: -60, maxYMm: 60, zPlaneMm: 10 },
					mandibleBoundsMm: { minXMm: -60, maxXMm: 60, minYMm: -60, maxYMm: 60, zPlaneMm: -10 },
					analyticsDraft: {
						jawTopology: "full_both_jaws",
						isEdentulousMaxilla: false,
						isEdentulousMandible: false,
						archPointsMaxilla5Norm: makeNormPoints5(),
						archPointsMandible5Norm: makeNormPoints5(),
						maxillaArchMm: makeMagMm5(),
						mandibleArchMm: makeMagMm5(),
					},
				},
			},
			{
				privacyModeOverride: "anonymized_cloud",
				bypassOutboundGateForDi: true,
				externalVisionCall: async () => ({
					rawJsonText: JSON.stringify({
						jawTopologyDetected: "full_both_jaws",
						isEdentulousMaxilla: false,
						isEdentulousMandible: false,
						archPointsMaxilla5: makeNormPoints5(),
						archPointsMandible5: makeNormPoints5(),
						zCorrectionMaxillaMm: 0,
						zCorrectionMandibleMm: 0,
						teeth: [],
						edentulousSegments: { maxillaZones: [], mandibleZones: [], implantTargetsFdi: [] },
						backgroundSlicerTargets: [],
						draftTreatmentPlanCandidates: [],
						uncertainQuestionsRu: [],
						clinicalSummaryRu: "Первичный разбор со спуфингом статуса проверки.",
						verificationStatus: "client_hu_snapped",
						requiresClientHuSnap: false,
						isAdvisoryOnly: true,
					}),
					provider: "custom_cloud",
					model: "scout-spoof-check",
					promptTokens: 200,
					completionTokens: 80,
					isLocal: false,
				}),
			},
		);

		assert.equal(spoofedRes.degradedFallback, false);
		assert.equal(spoofedRes.verdict.verificationStatus, "unverified_2d_vlm");
		assert.equal(spoofedRes.verdict.requiresClientHuSnap, true);
		assert.ok(spoofedRes.findingId);

		const spoofedId = spoofedRes.findingId;
		const [spoofedRow] = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(radiologyAiFindings)
				.where(and(eq(radiologyAiFindings.organizationId, ORG_A), eq(radiologyAiFindings.id, spoofedId))),
		);
		const storedVlm = z
			.object({
				kind: z.literal("cbct_initial_scout_v1"),
				verificationStatus: z.literal("unverified_2d_vlm"),
				requiresClientHuSnap: z.literal(true),
				verdict: cbctOneShotScoutVerdictSchema,
			})
			.safeParse(spoofedRow?.findingsJson);
		assert.equal(storedVlm.success, true, "DB findingsJson must force unverified_2d_vlm & requiresClientHuSnap=true");
		if (storedVlm.success) {
			assert.equal(storedVlm.data.verdict.verificationStatus, "unverified_2d_vlm");
			assert.equal(storedVlm.data.verdict.requiresClientHuSnap, true);
		}

		const fallbackRes = await runCbctInitialScout(
			{
				organizationId: ORG_A,
				doctorId: DOCTOR_A,
				request: {
					studyId: STUDY_A,
					collageImageBase64: TINY_PNG_BASE64,
					collageWidthPx: 1024,
					collageHeightPx: 768,
					mmPerPxAxial: 0.25,
					mmPerPxOpg: 0.3,
					fovMm: [120, 120, 80],
					maxillaBoundsMm: { minXMm: -60, maxXMm: 60, minYMm: -60, maxYMm: 60, zPlaneMm: 10 },
					mandibleBoundsMm: { minXMm: -60, maxXMm: 60, minYMm: -60, maxYMm: 60, zPlaneMm: -10 },
					analyticsDraft: {
						jawTopology: "full_both_jaws",
						isEdentulousMaxilla: false,
						isEdentulousMandible: false,
						archPointsMaxilla5Norm: makeNormPoints5(),
						archPointsMandible5Norm: makeNormPoints5(),
						maxillaArchMm: makeMagMm5(),
						mandibleArchMm: makeMagMm5(),
					},
				},
			},
			{ privacyModeOverride: "disabled" },
		);

		assert.equal(fallbackRes.degradedFallback, true);
		assert.equal(fallbackRes.verdict.verificationStatus, "deterministic_analytics_draft");
		assert.equal(fallbackRes.verdict.requiresClientHuSnap, true);
		assert.ok(fallbackRes.findingId);

		const fallbackId = fallbackRes.findingId;
		const [fallbackRow] = await withTenantReadCtx(ORG_A, async (tx) =>
			tx
				.select()
				.from(radiologyAiFindings)
				.where(and(eq(radiologyAiFindings.organizationId, ORG_A), eq(radiologyAiFindings.id, fallbackId))),
		);
		const storedFallback = z
			.object({
				kind: z.literal("cbct_initial_scout_v1"),
				verificationStatus: z.literal("deterministic_analytics_draft"),
				requiresClientHuSnap: z.literal(true),
			})
			.safeParse(fallbackRow?.findingsJson);
		assert.equal(storedFallback.success, true);

		// Backward compatibility: legacy persisted verdict without verificationStatus / requiresClientHuSnap still parses cleanly.
		const legacyParse = cbctOneShotScoutVerdictSchema.safeParse({
			jawTopologyDetected: "full_both_jaws",
			isEdentulousMaxilla: false,
			isEdentulousMandible: false,
			archPointsMaxilla5: makeNormPoints5(),
			archPointsMandible5: makeNormPoints5(),
			edentulousSegments: { maxillaZones: [], mandibleZones: [], implantTargetsFdi: [] },
			clinicalSummaryRu: "Старый сохранённый разбор без полей верификации.",
		});
		assert.equal(legacyParse.success, true);
	});
});
