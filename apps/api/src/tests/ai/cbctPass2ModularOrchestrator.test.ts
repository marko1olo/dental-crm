import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import {
	CBCT_AUGMENTATION_LABELS_RU,
	CBCT_MODULAR_SCHEMA_VERSION,
	CBCT_MODULE_LABELS_RU,
	CBCT_SITE_QUALITY_LABELS_RU,
	CLINIC_MATERIAL_STACK_SETTING_KEY,
	DETERMINISTIC_APICAL_RESERVE_MM,
	DETERMINISTIC_CORTICAL_WALL_RESERVE_MM,
	DETERMINISTIC_INTER_IMPLANT_CLEARANCE_MM,
	DETERMINISTIC_ROOT_CLEARANCE_MM,
	containsForbiddenCommercialBrand,
	containsForbiddenPriceLiteral,
	type ImplantSiteLocalBasis,
	type OpgMultimodalBatchRequestV1,
	type VoxelGridVolume3D,
} from "@dental/shared";
import {
	PASS2_OPTIONAL_MODULE_IDS,
	buildCbctPass2Prompt,
	orchestrateCbctPass2ModularDraft,
} from "../../ai/vision/cbctPass2ModularOrchestrator.js";
import { runOpgMultimodalBatchAnalysis } from "../../ai/vision/opgMultimodalBatchService.js";
import { buildDeidentifiedOpgPrompt } from "../../ai/vision/opgPassAPromptAndSanity.js";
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

const STD_BASIS: ImplantSiteLocalBasis = {
	tangent: { x: 1, y: 0, z: 0 },
	buccalNormal: { x: 0, y: 1, z: 0 },
	upVector: { x: 0, y: 0, z: 1 },
};

function makeSyntheticBoneVolume(params?: {
	readonly zMinMm?: number;
	readonly zMaxMm?: number;
	readonly halfWidthMm?: number;
}): VoxelGridVolume3D {
	const dims: [number, number, number] = [25, 25, 31];
	const spacingMm: [number, number, number] = [1, 1, 1];
	const originMm: [number, number, number] = [-12, -12, -16];
	const zMin = params?.zMinMm ?? -14;
	const zMax = params?.zMaxMm ?? 2;
	const halfW = params?.halfWidthMm ?? 5.0;
	const data = new Int16Array(dims[0] * dims[1] * dims[2]).fill(-1000);
	for (let k = 0; k < dims[2]; k += 1) {
		const z = originMm[2] + k * spacingMm[2];
		if (z < zMin || z > zMax) continue;
		for (let j = 0; j < dims[1]; j += 1) {
			const y = originMm[1] + j * spacingMm[1];
			if (Math.abs(y) > halfW) continue;
			const hu = Math.abs(y) >= halfW - 1.0 ? 960 : 510;
			for (let i = 0; i < dims[0]; i += 1) {
				data[k * dims[0] * dims[1] + j * dims[0] + i] = hu;
			}
		}
	}
	return { data, dimensions: dims, spacingMm, originMm };
}

function makeStandardFrames(
	overrides?: Partial<Record<number, { coordRefFrame?: OpgMultimodalBatchRequestV1["coordRefFrame"] }>>,
): OpgMultimodalBatchRequestV1["frames"] {
	const defs = [
		{ viewId: "V1_CORE" as const, jawFocus: "both" as const, centerZMm: 0 },
		{ viewId: "V4_MAXILLA_OPT" as const, jawFocus: "maxilla" as const, centerZMm: 8 },
		{ viewId: "V5_MANDIBLE_OPT" as const, jawFocus: "mandible" as const, centerZMm: -8 },
		{ viewId: "V3_AXIAL_ZSTACK" as const, jawFocus: "maxilla" as const, centerZMm: 6 },
	];
	return defs.map((def, idx) => ({
		viewId: def.viewId,
		labelRu: def.viewId,
		jawFocus: def.jawFocus,
		troughThicknessMm: 14,
		centerZMm: def.centerZMm,
		offsetMm: 0,
		widthPx: 640,
		heightPx: 320,
		mmPerPx: 0.25,
		gridSpec: { xMin: 0 as const, xMax: 1000 as const, yMin: 0 as const, yMax: 1000 as const, cols: 10, rows: 10 },
		imageBase64: TINY_PNG_BASE64,
		...(overrides?.[idx]?.coordRefFrame !== undefined
			? { coordRefFrame: overrides[idx].coordRefFrame }
			: {}),
	}));
}

function makeBaseRequest(overrides?: Partial<OpgMultimodalBatchRequestV1>): OpgMultimodalBatchRequestV1 {
	return {
		frames: makeStandardFrames(),
		jawTopologyHint: "full_both_jaws",
		isEdentulousHint: false,
		pixelSpacingMm: 0.25,
		includePass2ModularDraft: true,
		...overrides,
	};
}

function makePass1Teeth() {
	return [
		{
			fdiCode: 16,
			jaw: "maxilla" as const,
			presenceStatus: "present" as const,
			confidence: 0.91,
			xNorm: 240,
			yNorm: 390,
			viewId: "V1_CORE" as const,
			findingsRu: [],
			needsHighResSlicer: false,
		},
		{
			fdiCode: 26,
			jaw: "maxilla" as const,
			presenceStatus: "missing" as const,
			confidence: 0.89,
			xNorm: 740,
			yNorm: 390,
			viewId: "V1_CORE" as const,
			findingsRu: [],
			needsHighResSlicer: true,
		},
		{
			fdiCode: 38,
			jaw: "mandible" as const,
			presenceStatus: "impacted" as const,
			confidence: 0.87,
			xNorm: 820,
			yNorm: 640,
			viewId: "V1_CORE" as const,
			findingsRu: [],
			needsHighResSlicer: true,
		},
	];
}

describe("cbctPass2ModularOrchestrator — Pass 2 production wiring & fail-closed contracts", () => {
	const ORG_EMPTY = randomUUID();
	const ORG_STACK = randomUUID();
	const ORG_FOREIGN = randomUUID();
	const CLINIC_STACK = randomUUID();
	const CLINIC_FOREIGN = randomUUID();
	const DOCTOR_EMPTY = randomUUID();
	const DOCTOR_STACK = randomUUID();
	const STUDY_EMPTY = randomUUID();
	const STUDY_STACK = randomUUID();

	let app: FastifyInstance;
	let emptyDoctorHeaders: Record<string, string>;

	function mutHeaders(): Record<string, string> {
		return {
			...emptyDoctorHeaders,
			"x-idempotency-key": randomUUID(),
		};
	}

	before(async () => {
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT set_config('app.superuser_bypass', 'on', true)`);
			await client.query(
				`INSERT INTO organizations (id, name, inn, clinic_mode)
				 VALUES
				   ($1, 'Тест Пасс2 Пустой', '7707009101', 'solo_doctor'),
				   ($2, 'Тест Пасс2 Стек', '7707009102', 'small_clinic'),
				   ($3, 'Тест Пасс2 Чужой', '7707009103', 'small_clinic')
				 ON CONFLICT (id) DO NOTHING`,
				[ORG_EMPTY, ORG_STACK, ORG_FOREIGN],
			);
			await client.query(
				`INSERT INTO clinics (id, organization_id, name, timezone)
				 VALUES
				   ($1, $3, 'Филиал Основной', 'Europe/Moscow'),
				   ($2, $4, 'Чужой филиал', 'Europe/Moscow')
				 ON CONFLICT (id) DO NOTHING`,
				[CLINIC_STACK, CLINIC_FOREIGN, ORG_STACK, ORG_FOREIGN],
			);
			await client.query(
				`INSERT INTO users (id, organization_id, email, full_name, role, phone, password_hash, is_active)
				 VALUES
				   ($1, $3, $5, 'Врач Тест Пустой', 'doctor', '+79160009101', 'hash_unused', true),
				   ($2, $4, $6, 'Врач Тест Стек', 'doctor', '+79160009102', 'hash_unused', true)
				 ON CONFLICT (id) DO NOTHING`,
				[
					DOCTOR_EMPTY,
					DOCTOR_STACK,
					ORG_EMPTY,
					ORG_STACK,
					`doc_${DOCTOR_EMPTY}@test.local`,
					`doc_${DOCTOR_STACK}@test.local`,
				],
			);
			await client.query(
				`INSERT INTO imaging_studies (id, organization_id, kind, title, captured_at, source_kind, source_name, modality, status)
				 VALUES
				   ($1, $3, 'cbct', 'КЛКТ Пасс2 Пустой', now(), 'dicom_file', 'Scanner Empty', 'CT', 'available'),
				   ($2, $4, 'cbct', 'КЛКТ Пасс2 Стек', now(), 'dicom_file', 'Scanner Stack', 'CT', 'available')
				 ON CONFLICT (id) DO NOTHING`,
				[STUDY_EMPTY, STUDY_STACK, ORG_EMPTY, ORG_STACK],
			);
			await client.query(
				`INSERT INTO clinic_settings_v2 (organization_id, scope_type, scope_id, setting_key, value_json, value_version)
				 VALUES ($1, 'org', $1, $2, $3::jsonb, 1)
				 ON CONFLICT (organization_id, scope_type, scope_id, setting_key) DO UPDATE SET value_json = EXCLUDED.value_json`,
				[
					ORG_STACK,
					CLINIC_MATERIAL_STACK_SETTING_KEY,
					JSON.stringify({
						implants: { optimum: "Система серия Б" },
						boneGraft: "Гранулированный остеоматериал",
						ceramicsLab: "Прессованная керамика",
						sutures: "Мононить рассасывающаяся",
					}),
				],
			);
			await client.query(
				`INSERT INTO clinic_settings_v2 (organization_id, scope_type, scope_id, setting_key, value_json, value_version)
				 VALUES ($1, 'branch', $2, $3, $4::jsonb, 1)
				 ON CONFLICT (organization_id, scope_type, scope_id, setting_key) DO UPDATE SET value_json = EXCLUDED.value_json`,
				[
					ORG_FOREIGN,
					CLINIC_FOREIGN,
					CLINIC_MATERIAL_STACK_SETTING_KEY,
					JSON.stringify({
						implants: { premium: "Чужая система" },
					}),
				],
			);
			await client.query("COMMIT");
		} finally {
			client.release();
		}

		const secret = authTokenSecret();
		const clinicToken = signToken({ organizationId: ORG_EMPTY, role: "clinic" }, secret, 3600);
		const staffToken = signToken(
			{ organizationId: ORG_EMPTY, userId: DOCTOR_EMPTY, role: "doctor", clinicalRole: "doctor" },
			secret,
			3600,
		);
		emptyDoctorHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			authorization: `Bearer ${staffToken}`,
		};

		app = Fastify({ logger: { level: "error" } });
		await app.register(idempotencyPlugin);
		await app.register(registerCbctInitialScoutRoutes, {
			opgDeps: {
				privacyModeOverride: "anonymized_cloud",
				bypassOutboundGateForDi: true,
				externalVisionCall: async () => ({
					rawJsonText: JSON.stringify({
						echoBanners: { leftBanner: "PATIENT RIGHT", rightBanner: "PATIENT LEFT" },
						selfCheckNoContradictions: true,
						detectedTeeth: [
							{
								fdiCode: 16,
								jaw: "maxilla",
								presenceStatus: "present",
								confidence: 0.9,
								xNorm: 240,
								yNorm: 390,
								viewId: "V1_CORE",
								coordRefFrame: "full_opg",
							},
						],
						edentulousZones: [{ zoneFdiRange: "26", panelId: "V4_MAXILLA_OPT", coordRefFrame: "jaw_zoom_maxilla" }],
						edentulousZonesRu: [],
						clinicalSummaryRu: "Разбор серии выполнен.",
						requiresDoctor3dMeasurement: true,
					}),
					provider: "custom_cloud",
					model: "custom-vision",
					promptTokens: 320,
					completionTokens: 90,
					isLocal: false,
				}),
			},
		});
		await app.ready();
	});

	after(async () => {
		await app?.close();
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT set_config('app.superuser_bypass', 'on', true)`);
			for (const orgId of [ORG_EMPTY, ORG_STACK, ORG_FOREIGN]) {
				await client.query(`DELETE FROM radiology_ai_findings WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM ai_usage_ledger WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM clinic_settings_v2 WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM imaging_studies WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM sync_tombstones WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM clinics WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM users WHERE organization_id = $1`, [orgId]);
				await client.query(`DELETE FROM organizations WHERE id = $1`, [orgId]);
			}
			await client.query("COMMIT");
		} finally {
			client.release();
		}
	});

	it("1. End-to-end HTTP route preserves includePass2ModularDraft, pass2Modules, coordRefFrame & persists unmeasurable draft to PG18", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/imaging/cbct/opg-multimodal-batch",
			headers: mutHeaders(),
			payload: {
				studyId: STUDY_EMPTY,
				frames: makeStandardFrames({ 1: { coordRefFrame: "jaw_zoom_maxilla" } }),
				jawTopologyHint: "full_both_jaws",
				isEdentulousHint: false,
				pixelSpacingMm: 0.25,
				coordRefFrame: "full_opg",
				includePass2ModularDraft: true,
				pass2Modules: [...PASS2_OPTIONAL_MODULE_IDS],
				patientAgeYears: 34,
			},
		});

		assert.equal(res.statusCode, 200, res.body);
		const body = res.json();
		assert.equal(body.requiresDoctor3dMeasurement, true);
		assert.ok(body.modularDraft, "HTTP route must not strip includePass2ModularDraft");
		assert.equal(body.modularDraft.schemaVersion, CBCT_MODULAR_SCHEMA_VERSION);
		assert.equal(body.modularDraft.advisoryOnly, true);
		assert.equal(body.modularDraft.requiresDoctor3dMeasurement, true);
		assert.equal(body.modularDraft.hasDeterministic3dVolume, false);
		assert.equal(body.coordRefFrameByViewId.V4_MAXILLA_OPT, "jaw_zoom_maxilla");
		assert.equal(body.modularDraft.coordRefFrameByViewId.V4_MAXILLA_OPT, "jaw_zoom_maxilla");

		const site26 = body.modularDraft.bundle.implantPlanningDraft.sites.find(
			(s: { targetFdi: number }) => s.targetFdi === 26,
		);
		assert.ok(site26, "Zone 26 must be represented in implantPlanningDraft");
		assert.equal(site26.siteQuality, "unmeasurable");
		assert.equal(site26.measurementSource, "unmeasured");
		assert.equal(site26.estimatedBoneHeightMm, null);
		assert.equal(site26.estimatedBoneWidthMm, null);
		assert.equal(site26.safetyMarginToStructureMm, null);
		assert.equal(site26.proposedTiltDeg, null);
		assert.equal(body.modularDraft.uiLabelsRu.siteQualityByFdi["26"], CBCT_SITE_QUALITY_LABELS_RU.unmeasurable);
		assert.equal(body.modularDraft.uiLabelsRu.modules.implant_planning_draft, CBCT_MODULE_LABELS_RU.implant_planning_draft);
		assert.equal(body.modularDraft.uiLabelsRu.augmentationByFdi["26"], CBCT_AUGMENTATION_LABELS_RU.none);
		assert.equal(body.modularDraft.materialStackContext.hasConfiguredStack, false);
		assert.deepEqual(body.modularDraft.materialStackContext.configuredCategories, []);
		assert.equal(body.modularDraft.materialStackContext.noteRu, null);
		assert.equal(JSON.stringify(body.modularDraft).includes("D2"), false);

		for (const draft of body.modularDraft.serviceIntentDrafts) {
			assert.equal(draft.priceKopecks, null, "Never fabricate prices in Pass 2 draft");
			assert.equal(draft.clinicMaterialSlotHint, null);
		}

		const findingId = body.findingId as string;
		const [saved] = await withTenantReadCtx(ORG_EMPTY, async (tx) =>
			tx.select().from(radiologyAiFindings).where(eq(radiologyAiFindings.id, findingId)),
		);
		const storedJson = saved?.findingsJson as { modularDraft?: { advisoryOnly?: boolean; hasDeterministic3dVolume?: boolean } } | null;
		assert.equal(storedJson?.modularDraft?.advisoryOnly, true);
		assert.equal(storedJson?.modularDraft?.hasDeterministic3dVolume, false);
	});

	it("2. Deterministic 3D VoxelGridVolume3D calculates SSOT reserves (2.0/1.0/1.5/3.0 mm) without D2 & handles zero-reserve height safely", () => {
		const vol = makeSyntheticBoneVolume({ zMinMm: -14, zMaxMm: 2, halfWidthMm: 5.0 });
		const draft = orchestrateCbctPass2ModularDraft({
			request: makeBaseRequest(),
			pass1: { detectedTeeth: makePass1Teeth() },
			volume3D: vol,
			implantSiteGeometries: {
				26: {
					jaw: "mandible",
					siteCenterMm: { x: 0, y: 0, z: 0 },
					basis: STD_BASIS,
					iacOrSinusBoundaryMm: { x: 0, y: 0, z: -12 }, // 12 - 2.0 = 10.0 mm
					adjacentRootPointsMm: [{ x: 7.0, y: 0, z: 0 }], // 7.0 - 2.0 - 1.5 = 3.5 mm
					adjacentImplantsMm: [{ centerMm: { x: -8.0, y: 0, z: 0 }, diameterMm: 4.0 }], // 8.0 - 2.0 - 2.0 = 4.0 mm
					supportingCrossSections: ["CS#11"],
				},
				46: {
					jaw: "mandible",
					siteCenterMm: { x: 0, y: 0, z: 0 },
					basis: STD_BASIS,
					iacOrSinusBoundaryMm: { x: 0, y: 0, z: -1.5 }, // avail = 0 mm -> must not violate Zod .positive()!
				},
			},
		});

		assert.equal(draft.hasDeterministic3dVolume, true);
		assert.deepEqual(draft.safetyReservesMm, {
			apicalReserveMm: DETERMINISTIC_APICAL_RESERVE_MM,
			corticalWallReserveMm: DETERMINISTIC_CORTICAL_WALL_RESERVE_MM,
			rootClearanceMm: DETERMINISTIC_ROOT_CLEARANCE_MM,
			interImplantClearanceMm: DETERMINISTIC_INTER_IMPLANT_CLEARANCE_MM,
		});

		const eval26 = draft.implantSiteEvaluations.find((e) => e.targetFdi === 26);
		const site26 = draft.bundle.implantPlanningDraft?.sites.find((s) => s.targetFdi === 26);
		assert.equal(eval26?.measurementSource, "deterministic_3d_dicom_only");
		assert.equal(eval26?.availableHeightMm, 10.0);
		// 1 mm voxel trilinear ramp from 960 HU (y=+-5) to -1000 HU (y=+-6) crosses 300 HU near +-5.33 mm;
		// at 0.25 mm probe step raw extent is 5.25 * 2 = 10.5 mm -> 10.5 - 2 * 1.0 = 8.5 mm available.
		assert.equal(eval26?.rawBuccolingualWidthMm, 10.5);
		assert.equal(eval26?.availableBuccolingualWidthMm, 8.5);
		assert.equal(eval26?.minRootClearanceMm, 3.5);
		assert.equal(eval26?.minInterImplantClearanceMm, 4.0);
		assert.equal(eval26?.siteQuality, "sufficient");
		assert.equal(site26?.measurementSource, "deterministic_3d_dicom_only");
		assert.equal(site26?.estimatedBoneHeightMm, 10.0);
		assert.equal(site26?.safetyMarginToStructureMm, 2.0);
		assert.deepEqual(site26?.supportingCrossSections, ["CS#11"]);

		const eval46 = draft.implantSiteEvaluations.find((e) => e.targetFdi === 46);
		const site46 = draft.bundle.implantPlanningDraft?.sites.find((s) => s.targetFdi === 46);
		assert.equal(eval46?.availableHeightMm, 0);
		assert.equal(eval46?.siteQuality, "deficient");
		assert.equal(site46?.estimatedBoneHeightMm, null);
		assert.ok(draft.reviewNotesRu.some((n) => n.includes("46") && n.includes("нулевой")));
		assert.equal(JSON.stringify(draft).includes("D2"), false);
	});

	it("3. Fail-closed rejects VLM mm/angles AND ignores VLM claiming deterministic_3d_dicom_only without server volume3D", () => {
		const leakedMmDraft = orchestrateCbctPass2ModularDraft({
			request: makeBaseRequest(),
			pass1: { detectedTeeth: makePass1Teeth() },
			rawPass2Modules: {
				implantPlanningDraft: {
					moduleId: "implant_planning_draft",
					schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
					requiresDoctor3dMeasurement: true,
					advisoryOnly: true,
					sites: [
						{
							targetFdi: 26,
							siteQuality: "unmeasurable",
							measurementSource: "unmeasured",
							estimatedBoneHeightMm: 11.4,
							estimatedBoneWidthMm: 6.3,
							proposedTiltDeg: 8,
							augmentationConsideration: "none",
						},
					],
				},
			},
		});
		assert.equal(leakedMmDraft.needsDoctorReview, true);
		const site26a = leakedMmDraft.bundle.implantPlanningDraft?.sites.find((s) => s.targetFdi === 26);
		assert.equal(site26a?.measurementSource, "unmeasured");
		assert.equal(site26a?.siteQuality, "unmeasurable");
		assert.equal(site26a?.estimatedBoneHeightMm, null);
		assert.equal(site26a?.estimatedBoneWidthMm, null);
		assert.equal(site26a?.proposedTiltDeg, null);
		assert.ok(leakedMmDraft.reviewNotesRu.some((n) => n.includes("отклонены")));

		const spoofedSourceDraft = orchestrateCbctPass2ModularDraft({
			request: makeBaseRequest(),
			pass1: { detectedTeeth: makePass1Teeth() },
			rawPass2Modules: {
				implantPlanningDraft: {
					moduleId: "implant_planning_draft",
					schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
					requiresDoctor3dMeasurement: true,
					advisoryOnly: true,
					sites: [
						{
							targetFdi: 26,
							siteQuality: "sufficient",
							measurementSource: "deterministic_3d_dicom_only",
							estimatedBoneHeightMm: 12.0,
							estimatedBoneWidthMm: 7.0,
							augmentationConsideration: "none",
						},
					],
				},
			},
		});
		assert.equal(spoofedSourceDraft.needsDoctorReview, true);
		const site26b = spoofedSourceDraft.bundle.implantPlanningDraft?.sites.find((s) => s.targetFdi === 26);
		assert.equal(site26b?.measurementSource, "unmeasured");
		assert.equal(site26b?.siteQuality, "unmeasurable");
		assert.equal(site26b?.estimatedBoneHeightMm, null);
		assert.ok(spoofedSourceDraft.reviewNotesRu.some((n) => n.includes("проигнорирован")));
	});

	it("4. Rulebook rejects preservation∩extraction, crown without support, implant<5.0mm without augmentation; inserts cs3d_targeted_measurement when height===null; checks mixed dentition", () => {
		const conflictDraft = orchestrateCbctPass2ModularDraft({
			request: makeBaseRequest(),
			patientAgeYears: 32,
			pass1: {
				detectedTeeth: [
					...makePass1Teeth(),
					{
						fdiCode: 55,
						jaw: "maxilla",
						presenceStatus: "present",
						confidence: 0.7,
						xNorm: 310,
						yNorm: 400,
						viewId: "V1_CORE",
						findingsRu: [],
						needsHighResSlicer: false,
					},
				],
			},
			rawPass2Modules: {
				treatmentPlanDraft: {
					moduleId: "treatment_plan_draft",
					schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
					requiresDoctor3dMeasurement: true,
					advisoryOnly: true,
					stages: [
						{
							stageOrder: 1,
							stageCode: "urgent_sanation",
							serviceIntents: [
								{
									intentCode: "caries_restoration",
									targetFdi: [16, 55],
									tierHint: "all",
									scenarioBranch: "default",
									clinicalCheckBeforeTreatmentRu: "Проверить полость при очном осмотре.",
								},
								{
									intentCode: "tooth_extraction",
									targetFdi: [16],
									tierHint: "all",
									scenarioBranch: "default",
									clinicalCheckBeforeTreatmentRu: "Оценить прогноз корня.",
								},
							],
						},
						{
							stageOrder: 2,
							stageCode: "endo_and_surgery",
							serviceIntents: [
								{
									intentCode: "implant_placement",
									targetFdi: [26],
									tierHint: "optimum",
									scenarioBranch: "extraction_and_implant",
									clinicalCheckBeforeTreatmentRu: "Уточнить объём кости перед операцией.",
								},
							],
						},
						{
							stageOrder: 4,
							stageCode: "prosthetics_and_maintenance",
							serviceIntents: [
								{
									intentCode: "prosthetic_crown",
									targetFdi: [26],
									tierHint: "optimum",
									scenarioBranch: "default",
									clinicalCheckBeforeTreatmentRu: "Проверить опору перед коронкой.",
								},
							],
						},
					],
				},
			},
		});

		assert.equal(conflictDraft.pathwayValidation.valid, false);
		assert.equal(conflictDraft.needsDoctorReview, true);
		const codes = new Set(conflictDraft.pathwayValidation.issues.map((i) => i.code));
		assert.ok(codes.has("MUTUAL_EXCLUSION_CONFLICT"));
		assert.ok(codes.has("CROWN_WITHOUT_IMPLANT_OR_BRIDGE"));
		assert.ok(codes.has("IMPLANT_HEIGHT_UNMEASURED"));
		assert.ok(codes.has("DECIDUOUS_TOOTH_IN_ADULT"));
		assert.ok(
			conflictDraft.serviceIntentDrafts.some(
				(d) =>
					d.intentCode === "cs3d_targeted_measurement" &&
					d.stageOrder === 1 &&
					d.targetFdi.includes(26),
			),
			"Unmeasured implant height must automatically insert Stage 1 cs3d_targeted_measurement",
		);

		// Thin real 3D bone (raw 5.5 - 2.0 = 3.5 mm < 5.0 mm) without augmentation fails rulebook
		const thinBoneDraft = orchestrateCbctPass2ModularDraft({
			request: makeBaseRequest(),
			pass1: { detectedTeeth: makePass1Teeth() },
			volume3D: makeSyntheticBoneVolume({ zMinMm: -2, zMaxMm: 8, halfWidthMm: 4.5 }),
			implantSiteGeometries: {
				26: {
					jaw: "maxilla",
					siteCenterMm: { x: 0, y: 0, z: 0 },
					basis: STD_BASIS,
					iacOrSinusBoundaryMm: { x: 0, y: 0, z: 5.5 },
				},
			},
			rawPass2Modules: {
				treatmentPlanDraft: {
					moduleId: "treatment_plan_draft",
					schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
					requiresDoctor3dMeasurement: true,
					advisoryOnly: true,
					stages: [
						{
							stageOrder: 2,
							stageCode: "endo_and_surgery",
							serviceIntents: [
								{
									intentCode: "implant_placement",
									targetFdi: [26],
									tierHint: "optimum",
									scenarioBranch: "default",
									clinicalCheckBeforeTreatmentRu: "Проверить близость пазухи на срезах.",
								},
							],
						},
					],
				},
			},
		});
		assert.equal(thinBoneDraft.pathwayValidation.valid, false);
		assert.ok(
			thinBoneDraft.pathwayValidation.issues.some(
				(i) => i.code === "IMPLANT_THIN_BONE_NO_AUGMENTATION",
			),
		);

		// Separate scenario branches are permitted without MUTUAL_EXCLUSION_CONFLICT
		const branchedDraft = orchestrateCbctPass2ModularDraft({
			request: makeBaseRequest(),
			pass1: { detectedTeeth: makePass1Teeth() },
			rawPass2Modules: {
				treatmentPlanDraft: {
					moduleId: "treatment_plan_draft",
					schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
					requiresDoctor3dMeasurement: true,
					advisoryOnly: true,
					stages: [
						{
							stageOrder: 1,
							stageCode: "urgent_sanation",
							serviceIntents: [
								{
									intentCode: "caries_restoration",
									targetFdi: [16],
									tierHint: "all",
									scenarioBranch: "tooth_preservation",
									clinicalCheckBeforeTreatmentRu: "Оценить сохранность стенок зуба.",
								},
								{
									intentCode: "tooth_extraction",
									targetFdi: [16],
									tierHint: "all",
									scenarioBranch: "extraction_and_implant",
									clinicalCheckBeforeTreatmentRu: "Согласовать альтернативу с пациентом.",
								},
							],
						},
					],
				},
			},
		});
		assert.equal(branchedDraft.pathwayValidation.valid, true);
		assert.ok(
			branchedDraft.pathwayValidation.issues.some((i) => i.code === "CROSS_BRANCH_NOTICE"),
		);
	});

	it("5. Blocks commercial brands, price literals & invalid FDI 39 in raw treatmentPlanDraft", () => {
		const badPlans = [
			{
				label: "brand",
				note: "Установка системы Straumann с костным материалом.",
				fdi: 26,
			},
			{
				label: "price",
				note: "Ориентировочная стоимость 45 000 ₽ после заживления.",
				fdi: 26,
			},
			{
				label: "invalid_fdi",
				note: "Проверить соседний зуб перед лечением.",
				fdi: 39,
			},
		];

		for (const item of badPlans) {
			const result = orchestrateCbctPass2ModularDraft({
				request: makeBaseRequest(),
				pass1: { detectedTeeth: makePass1Teeth() },
				rawPass2Modules: {
					treatmentPlanDraft: {
						moduleId: "treatment_plan_draft",
						schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
						requiresDoctor3dMeasurement: true,
						advisoryOnly: true,
						stages: [
							{
								stageOrder: 2,
								stageCode: "endo_and_surgery",
								serviceIntents: [
									{
										intentCode: "implant_placement",
										targetFdi: [item.fdi],
										tierHint: "optimum",
										clinicalCheckBeforeTreatmentRu: item.note,
									},
								],
							},
						],
					},
				},
			});
			assert.equal(result.needsDoctorReview, true, item.label);
			assert.ok(
				result.reviewNotesRu.some((n) => n.includes("отклонён")),
				`${item.label}: expected rejection note`,
			);
			const serialized = JSON.stringify(result.bundle.treatmentPlanDraft);
			assert.equal(containsForbiddenCommercialBrand(serialized), false, `${item.label}: zero brand leak`);
			assert.equal(containsForbiddenPriceLiteral(serialized), false, `${item.label}: zero price leak`);
		}
	});

	it("6. Integrates PG18 ClinicMaterialStack (fail-closed cross-org clinicId, zero brand leak into treatmentPlanDraft, pass2ExternalCall usage ledger)", async () => {
		const res = await runOpgMultimodalBatchAnalysis(
			{
				organizationId: ORG_STACK,
				doctorId: DOCTOR_STACK,
				request: makeBaseRequest({
					studyId: STUDY_STACK,
					clinicId: CLINIC_FOREIGN, // Must be ignored fail-closed; ORG_STACK org values apply!
					frames: makeStandardFrames({ 1: { coordRefFrame: "jaw_zoom_maxilla" } }),
				}),
			},
			{
				privacyModeOverride: "anonymized_cloud",
				bypassOutboundGateForDi: true,
				externalVisionCall: async () => ({
					rawJsonText: JSON.stringify({
						echoBanners: { leftBanner: "PATIENT RIGHT", rightBanner: "PATIENT LEFT" },
						selfCheckNoContradictions: true,
						detectedTeeth: makePass1Teeth(),
						edentulousZones: [],
						edentulousZonesRu: [],
						clinicalSummaryRu: "Серия со стеком материалов клиники.",
					}),
					provider: "custom_cloud",
					model: "custom-pass1",
					promptTokens: 310,
					completionTokens: 90,
					isLocal: false,
				}),
				pass2ExternalCall: async (p2Input) => {
					assert.ok(p2Input.prompt.includes("Canonical pathway rules"));
					assert.ok(p2Input.prompt.includes("jaw_zoom_maxilla"));
					assert.equal(p2Input.prompt.includes("Чужая система"), false);
					return {
						rawJsonText: JSON.stringify({
							treatmentPlanDraft: {
								moduleId: "treatment_plan_draft",
								schemaVersion: CBCT_MODULAR_SCHEMA_VERSION,
								requiresDoctor3dMeasurement: true,
								advisoryOnly: true,
								stages: [
									{
										stageOrder: 2,
										stageCode: "endo_and_surgery",
										serviceIntents: [
											{
												intentCode: "gbr_bone_augmentation",
												targetFdi: [26],
												tierHint: "optimum",
												clinicalCheckBeforeTreatmentRu: "Оценить ширину гребня на прицельных 3D-срезах.",
											},
											{
												intentCode: "implant_placement",
												targetFdi: [26],
												tierHint: "optimum",
												clinicalCheckBeforeTreatmentRu: "Проверить запас до дна пазухи на 3D-срезах.",
											},
										],
									},
									{
										stageOrder: 4,
										stageCode: "prosthetics_and_maintenance",
										serviceIntents: [
											{
												intentCode: "prosthetic_crown",
												targetFdi: [26],
												tierHint: "optimum",
												clinicalCheckBeforeTreatmentRu: "После остеоинтеграции выполнить протезирование.",
											},
										],
									},
								],
							},
						}),
						provider: "custom_cloud",
						model: "custom-pass2",
						promptTokens: 420,
						completionTokens: 130,
						isLocal: false,
					};
				},
			},
		);

		assert.ok(res.modularDraft);
		assert.equal(res.modularDraft.materialStackContext.hasConfiguredStack, true);
		assert.equal(res.modularDraft.materialStackContext.primarySource, "org");
		assert.ok(res.modularDraft.materialStackContext.configuredCategories.includes("implants_optimum"));
		assert.ok(res.modularDraft.materialStackContext.configuredCategories.includes("boneGraft"));
		assert.ok(res.modularDraft.materialStackContext.configuredCategories.includes("ceramicsLab"));
		assert.equal(
			res.modularDraft.materialStackContext.configuredCategories.includes("implants_premium"),
			false,
			"Foreign branch premium implant tier must not leak across orgs",
		);

		const graftIntent = res.modularDraft.serviceIntentDrafts.find(
			(d) => d.intentCode === "gbr_bone_augmentation",
		);
		const implantIntent = res.modularDraft.serviceIntentDrafts.find(
			(d) => d.intentCode === "implant_placement",
		);
		const crownIntent = res.modularDraft.serviceIntentDrafts.find(
			(d) => d.intentCode === "prosthetic_crown",
		);
		assert.equal(graftIntent?.clinicMaterialSlotHint, "boneGraft");
		assert.equal(implantIntent?.clinicMaterialSlotHint, "implants");
		assert.equal(crownIntent?.clinicMaterialSlotHint, "ceramicsLab");
		assert.equal(graftIntent?.priceKopecks, null);
		assert.equal(implantIntent?.priceKopecks, null);
		assert.equal(crownIntent?.priceKopecks, null);

		const serializedBundle = JSON.stringify(res.modularDraft.bundle);
		assert.equal(serializedBundle.includes("Система серия Б"), false);
		assert.equal(serializedBundle.includes("Чужая система"), false);

		const ledger = await withTenantReadCtx(ORG_STACK, async (tx) =>
			tx
				.select()
				.from(aiUsageLedger)
				.where(eq(aiUsageLedger.feature, "opg_multimodal_pass2_modular")),
		);
		assert.ok(ledger.some((row) => row.promptTokens === 420 && row.completionTokens === 130));
	});

	it("7. coordRefFrame mixing triggers review warning, and Pass A / Pass 2 prompts avoid 'exact' values, 1.2/3.4 dummies, models & brands", async () => {
		const req = makeBaseRequest({
			frames: makeStandardFrames({ 1: { coordRefFrame: "jaw_zoom_maxilla" } }),
		});
		const pass1Prompt = buildDeidentifiedOpgPrompt(req);
		const pass2Prompt = buildCbctPass2Prompt({
			request: req,
			pass1: { detectedTeeth: makePass1Teeth() },
		});

		for (const p of [pass1Prompt, pass2Prompt]) {
			assert.equal(/"exact"/i.test(p), false, "Must never include \"exact\" JSON example value");
			assert.equal(/\b(?:1\.2|3\.4)\b/.test(p), false, "Must never include copyable 1.2/3.4 dummy numbers");
			assert.equal(/\b(?:gemini|deepseek|gpt|claude|qwen|llama|whisper)\b/i.test(p), false);
			assert.equal(containsForbiddenCommercialBrand(p), false);
			assert.equal(containsForbiddenPriceLiteral(p), false);
		}
		assert.ok(pass1Prompt.includes("ref=jaw_zoom_maxilla"));
		assert.ok(pass1Prompt.includes("coordRefFrame"));
		assert.ok(pass1Prompt.includes("regional_tile_right_posterior"));
		assert.ok(pass1Prompt.includes("regional_tile_anterior"));
		assert.ok(pass1Prompt.includes("regional_tile_left_posterior"));
		assert.ok(pass1Prompt.includes("crestal_bone_axial"));
		assert.ok(pass2Prompt.includes("Canonical pathway rules"));
		assert.ok(pass2Prompt.includes("intercalated_gap"));
		assert.ok(pass2Prompt.includes("P0 -> P1 -> P2 -> P3"));
		assert.ok(pass2Prompt.includes("caries"));
		assert.ok(pass2Prompt.includes("periapical lesions"));
		assert.ok(pass2Prompt.includes("periodontal bone loss"));
		assert.ok(pass2Prompt.includes("NEVER let incidental sinus findings overshadow P0/P1"));

		const regionalDraft = orchestrateCbctPass2ModularDraft({
			request: makeBaseRequest({
				frames: makeStandardFrames({
					1: { coordRefFrame: "regional_tile_right_posterior" },
					2: { coordRefFrame: "regional_tile_anterior" },
					3: { coordRefFrame: "crestal_bone_axial" },
				}),
			}),
			pass1: {
				detectedTeeth: makePass1Teeth(),
				coordRefFramesByTooth: [
					{ fdiCode: 16, panelId: "TILE_1", coordRefFrame: "regional_tile_left_posterior" },
					{ fdiCode: 26, panelId: "TILE_1", coordRefFrame: "full_opg" },
				],
			},
		});
		assert.deepEqual(
			regionalDraft.clinicalPriorityHierarchy.map((p) => p.level),
			["P0", "P1", "P2", "P3"],
		);
		assert.equal(regionalDraft.coordRefFrameByViewId.V4_MAXILLA_OPT, "regional_tile_right_posterior");
		assert.equal(regionalDraft.coordRefFrameByViewId.V5_MANDIBLE_OPT, "regional_tile_anterior");
		assert.equal(regionalDraft.coordRefFrameByViewId.V3_AXIAL_ZSTACK, "crestal_bone_axial");
		assert.equal(regionalDraft.needsDoctorReview, true);
		assert.ok(
			regionalDraft.coordRefFrameWarningsRu.some((w) => w.includes("TILE_1")),
			"Mixing regional_tile_left_posterior and full_opg on one panel must warn",
		);
		assert.ok(regionalDraft.draftCareSteps.length >= 2);
		assert.equal(regionalDraft.draftCareSteps[0]?.reviewPriority, "P0");
		assert.equal(regionalDraft.draftCareSteps[0]?.priceKopecks, null);

		const mixedRes = await runOpgMultimodalBatchAnalysis(
			{
				organizationId: ORG_EMPTY,
				doctorId: DOCTOR_EMPTY,
				request: req,
			},
			{
				privacyModeOverride: "anonymized_cloud",
				bypassOutboundGateForDi: true,
				externalVisionCall: async () => ({
					rawJsonText: JSON.stringify({
						echoBanners: { leftBanner: "PATIENT RIGHT", rightBanner: "PATIENT LEFT" },
						detectedTeeth: [
							{
								fdiCode: 16,
								jaw: "maxilla",
								presenceStatus: "present",
								confidence: 0.9,
								xNorm: 240,
								yNorm: 390,
								viewId: "V1_CORE",
								panelId: "SHARED_PANEL",
								coordRefFrame: "full_opg",
							},
							{
								fdiCode: 26,
								jaw: "maxilla",
								presenceStatus: "present",
								confidence: 0.9,
								xNorm: 740,
								yNorm: 510,
								viewId: "V4_MAXILLA_OPT",
								panelId: "SHARED_PANEL",
								coordRefFrame: "jaw_zoom_maxilla",
							},
						],
						edentulousZones: [],
						edentulousZonesRu: [],
						clinicalSummaryRu: "Тест смешения систем координат.",
					}),
					provider: "custom_cloud",
					model: "custom-vision",
					promptTokens: 280,
					completionTokens: 80,
					isLocal: false,
				}),
			},
		);

		assert.equal(mixedRes.needsDoctorReview, true);
		assert.equal(mixedRes.modularDraft?.needsDoctorReview, true);
		assert.ok(
			(mixedRes.modularDraft?.coordRefFrameWarningsRu.length ?? 0) >= 1,
			"Mixing full_opg and jaw_zoom_maxilla on one panel must emit a warning",
		);
	});
});
