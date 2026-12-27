import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq, sql } from "drizzle-orm";
import { generateUuidV7 } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { dbRaw } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	aiUsageLedger,
	autopilotSequences,
	cephAnalyses,
	clinics,
	documentSignatures,
	dsdAestheticDesigns,
	generatedDocuments,
	gnathoTmjAssessments,
	labOrders,
	organizations,
	orthoActivationLogs,
	orthoTimelapseExports,
	orthoTreatmentCourses,
	patientAlignerHomeCheckins,
	patients,
	periodontogramSnapshots,
	radiologyAiFindings,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { createDenteApiApp } from "../../server.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { signToken } from "../../utils/cryptoHelper.js";

const ORG_A = "01950000-0000-7000-8000-00000000a101";
const ORG_B = "01950000-0000-7000-8000-00000000b202";
const ORG_SOLO = "01950000-0000-7000-8000-00000000c303";

const CLINIC_A = "01950000-0000-7000-8000-00000000a102";
const CLINIC_B = "01950000-0000-7000-8000-00000000b203";
const CLINIC_SOLO = "01950000-0000-7000-8000-00000000c304";

const DOC_A = "01950000-0000-7000-8000-00000000a103";
const DOC_B = "01950000-0000-7000-8000-00000000b204";
const DOC_SOLO = "01950000-0000-7000-8000-00000000c305";

const SESS_A = "01950000-0000-7000-8000-00000000a104";
const SESS_B = "01950000-0000-7000-8000-00000000b205";
const SESS_SOLO = "01950000-0000-7000-8000-00000000c306";

const PAT_A = "01950000-0000-7000-8000-00000000a105";
const PAT_B = "01950000-0000-7000-8000-00000000b206";
const PAT_SOLO = "01950000-0000-7000-8000-00000000c307";

const COURSE_A = "01950000-0000-7000-8000-00000000a106";
const SIG_ACTIVE_A = "01950000-0000-7000-8000-00000000a107";
const SIG_REVOKED_A = "01950000-0000-7000-8000-00000000a108";
const DOC_ID_A = "01950000-0000-7000-8000-00000000a109";

function isRecord(val: unknown): val is Record<string, unknown> {
	return typeof val === "object" && val !== null && !Array.isArray(val);
}

function getDataRec(payload: unknown): Record<string, unknown> {
	if (isRecord(payload) && isRecord(payload.data)) {
		return payload.data;
	}
	return isRecord(payload) ? payload : {};
}

function getDataArray(payload: unknown): Record<string, unknown>[] {
	if (isRecord(payload) && Array.isArray(payload.data)) {
		return payload.data.filter(isRecord);
	}
	return [];
}

async function cleanupFixtureOrg(orgId: string): Promise<void> {
	await withTenantWriteCtx(orgId, async (tx) => {
		await tx.delete(orthoTimelapseExports).where(eq(orthoTimelapseExports.organizationId, orgId));
		await tx.delete(gnathoTmjAssessments).where(eq(gnathoTmjAssessments.organizationId, orgId));
		await tx.delete(patientAlignerHomeCheckins).where(eq(patientAlignerHomeCheckins.organizationId, orgId));
		await tx.delete(orthoActivationLogs).where(eq(orthoActivationLogs.organizationId, orgId));
		await tx.delete(cephAnalyses).where(eq(cephAnalyses.organizationId, orgId));
		await tx.delete(dsdAestheticDesigns).where(eq(dsdAestheticDesigns.organizationId, orgId));
		await tx.delete(radiologyAiFindings).where(eq(radiologyAiFindings.organizationId, orgId));
		await tx.delete(periodontogramSnapshots).where(eq(periodontogramSnapshots.organizationId, orgId));
		await tx.delete(autopilotSequences).where(eq(autopilotSequences.organizationId, orgId));
		await tx.delete(treatmentPlanItemsNew).where(eq(treatmentPlanItemsNew.organizationId, orgId));
		await tx.delete(treatmentPlans).where(eq(treatmentPlans.organizationId, orgId));
		await tx.delete(labOrders).where(eq(labOrders.organizationId, orgId));
		await tx.delete(orthoTreatmentCourses).where(eq(orthoTreatmentCourses.organizationId, orgId));
		await tx.delete(documentSignatures).where(eq(documentSignatures.organizationId, orgId));
		await tx.delete(generatedDocuments).where(eq(generatedDocuments.organizationId, orgId));
		await tx.delete(patients).where(eq(patients.organizationId, orgId));
		await tx.delete(aiUsageLedger).where(eq(aiUsageLedger.organizationId, orgId));
		await tx.delete(users).where(eq(users.organizationId, orgId));
		await tx.delete(clinics).where(eq(clinics.organizationId, orgId));
		await tx.delete(organizations).where(eq(organizations.id, orgId));
	});
}

describe("Wave V3-A1..A4: PG18 DDL 0340, FORCE RLS, Perio/DSD/Ceph/Ortho/152.1/Gnathology", () => {
	let app: FastifyInstance;
	let tokenDocA: string;
	let tokenDocB: string;
	let tokenDocSolo: string;
	let portalTokenA: string;

	before(async () => {
		process.env.DENTE_AUTH_TOKEN_SECRET = "wave-v3-aesthetic-test-secret-0123456789abcdef";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();

		await dbRaw.execute(sql`
			DO $$ BEGIN
				IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dente_rls_tester') THEN
					CREATE ROLE dente_rls_tester NOSUPERUSER NOBYPASSRLS;
				END IF;
			END $$;
			GRANT USAGE ON SCHEMA public TO dente_rls_tester;
			GRANT ALL ON ALL TABLES IN SCHEMA public TO dente_rls_tester;
			GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO dente_rls_tester;
		`);

		for (const orgId of [ORG_A, ORG_B, ORG_SOLO]) {
			await cleanupFixtureOrg(orgId);
		}

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Эстетик Дент А",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал А",
			});
			await tx.insert(users).values({
				id: DOC_A,
				organizationId: ORG_A,
				fullName: "Д-р Ортодонт А",
				role: "head_doctor",
				passwordHash: "synthetic-hash-a",
				currentSessionId: SESS_A,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Пациент Эстетика А",
				phone: "+79991112233",
			});
			await tx.insert(orthoTreatmentCourses).values({
				id: COURSE_A,
				organizationId: ORG_A,
				patientId: PAT_A,
				doctorUserId: DOC_A,
				courseType: "aligners",
				paymentModel: "milestone_based",
				totalCoursePriceKopecks: 12_000_000n,
				plannedStepsCount: 24,
				completedStepsCount: 3,
				status: "active",
			});
			await tx.insert(generatedDocuments).values({
				id: DOC_ID_A,
				organizationId: ORG_A,
				patientId: PAT_A,
				kind: "photo_video_consent",
				status: "issued",
				title: "Согласие на фото- и видеосъёмку (ст. 152.1 ГК РФ)",
			});
			await tx.insert(documentSignatures).values([
				{
					id: SIG_ACTIVE_A,
					organizationId: ORG_A,
					documentId: DOC_ID_A,
					patientId: PAT_A,
					signerRole: "patient",
					signerName: "Пациент Эстетика А",
					documentSha256: "abc123active",
					revokedAt: null,
				},
				{
					id: SIG_REVOKED_A,
					organizationId: ORG_A,
					documentId: DOC_ID_A,
					patientId: PAT_A,
					signerRole: "patient",
					signerName: "Пациент Эстетика А",
					documentSha256: "abc123revoked",
					revokedAt: new Date("2026-03-01T12:00:00Z"),
				},
			]);
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Бета",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B,
				organizationId: ORG_B,
				name: "Филиал Бета",
			});
			await tx.insert(users).values({
				id: DOC_B,
				organizationId: ORG_B,
				fullName: "Д-р Бета",
				role: "head_doctor",
				passwordHash: "synthetic-hash-b",
				currentSessionId: SESS_B,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_B,
				organizationId: ORG_B,
				fullName: "Пациент Бета",
				phone: "+79994445566",
			});
		});

		await withTenantWriteCtx(ORG_SOLO, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO,
				name: "Соло Кабинет",
				clinicMode: "solo_doctor",
			});
			await tx.insert(clinics).values({
				id: CLINIC_SOLO,
				organizationId: ORG_SOLO,
				name: "Соло Филиал",
			});
			await tx.insert(users).values({
				id: DOC_SOLO,
				organizationId: ORG_SOLO,
				fullName: "Д-р Соло",
				role: "head_doctor",
				passwordHash: "synthetic-hash-solo",
				currentSessionId: SESS_SOLO,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_SOLO,
				organizationId: ORG_SOLO,
				fullName: "Пациент Соло",
				phone: "+79997778899",
			});
		});

		const secret = authTokenSecret();
		tokenDocA = signToken({ organizationId: ORG_A, userId: DOC_A, role: "head_doctor", sessionId: SESS_A }, secret, 3600);
		tokenDocB = signToken({ organizationId: ORG_B, userId: DOC_B, role: "head_doctor", sessionId: SESS_B }, secret, 3600);
		tokenDocSolo = signToken({ organizationId: ORG_SOLO, userId: DOC_SOLO, role: "head_doctor", sessionId: SESS_SOLO }, secret, 3600);
		portalTokenA = signToken(
			{ sub: PAT_A, organizationId: ORG_A, kind: PORTAL_TOKEN_KIND, jti: "01950000-0000-7000-8000-00000000a199" },
			secret,
			3600,
		);

		app = await createDenteApiApp({ startTelegramWorker: false, startDaemonScheduler: false });
	});

	after(async () => {
		if (app) await app.close();
		for (const orgId of [ORG_A, ORG_B, ORG_SOLO]) {
			await cleanupFixtureOrg(orgId);
		}
	});

	it("1. V3-A1 Perio: healing-timeline + schedule-spt-recall persist in PG18 & block cross-tenant", async () => {
		const missingIdem = await app.inject({
			method: "POST",
			url: `/api/periodontogram/${PAT_A}/schedule-spt-recall`,
			headers: { authorization: `Bearer ${tokenDocA}` },
			payload: { intervalMonths: 3 },
		});
		assert.equal(missingIdem.statusCode, 400, "Missing Idempotency-Key must fail closed 400");

		const resRecall = await app.inject({
			method: "POST",
			url: `/api/periodontogram/${PAT_A}/schedule-spt-recall`,
			headers: {
				authorization: `Bearer ${tokenDocA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: { intervalMonths: 3, note: "Контроль BOP через 3 мес." },
		});
		assert.equal(resRecall.statusCode, 201);
		const recallBody = getDataRec(resRecall.json());
		assert.equal(recallBody.intervalMonths, 3);
		assert.equal(typeof recallBody.sequenceId, "string");

		const resTimeline = await app.inject({
			method: "GET",
			url: `/api/periodontogram/patients/${PAT_A}/healing-timeline`,
			headers: { authorization: `Bearer ${tokenDocA}` },
		});
		assert.equal(resTimeline.statusCode, 200);
		const timeline = getDataRec(resTimeline.json());
		assert.equal(timeline.patientId, PAT_A);
		assert.ok(isRecord(timeline.deltaSummary));
		assert.equal(timeline.deltaSummary.sptIntervalMonths, 3);

		const crossTenant = await app.inject({
			method: "GET",
			url: `/api/periodontogram/patients/${PAT_A}/healing-timeline`,
			headers: { authorization: `Bearer ${tokenDocB}` },
		});
		assert.equal(crossTenant.statusCode, 404);
	});

	it("2. V3-A2 DSD 2.0 + Ceph Collage Critic (MINE-10 advisory boundary)", async () => {
		const dsdRes = await app.inject({
			method: "POST",
			url: `/api/aesthetic/dsd/patients/${PAT_A}/designs`,
			headers: {
				authorization: `Bearer ${tokenDocA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				title: "Керамические виниры E.max",
				calibrationScaleMmPerPx: 0.0825,
				interpupillaryAxisDeg: -1.5,
				toothProportionTemplate: "hollywood",
				targetVitaShade: "BL2",
				enamelTranslucency: "HT",
				innerLipShadowOpacity: 0.28,
				estimatedTotalKopecks: 21_000_000,
			},
		});
		assert.equal(dsdRes.statusCode, 201);
		const design = getDataRec(dsdRes.json());
		assert.equal(design.estimatedTotalKopecks, 21_000_000);
		assert.equal(typeof design.id, "string");

		const exportRes = await app.inject({
			method: "POST",
			url: `/api/aesthetic/dsd/patients/${PAT_A}/export-lab-plan`,
			headers: {
				authorization: `Bearer ${tokenDocA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				designId: design.id,
				unitCount: 6,
				unitPriceKopecks: 3_500_000,
			},
		});
		assert.equal(exportRes.statusCode, 201);
		const exported = getDataRec(exportRes.json());
		assert.ok(isRecord(exported.labOrder) && typeof exported.labOrder.id === "string");
		assert.ok(isRecord(exported.treatmentPlan) && exported.treatmentPlan.totalPriceKopecks === 21_000_000);

		const cephRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PAT_A}/ceph-analyses`,
			headers: {
				authorization: `Bearer ${tokenDocA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				method: "steiner",
				stage: "diagnostic",
				rulerMmPerPx: 0.125,
				landmarksJson: {
					S: { xRatio: 0.31, yRatio: 0.28 },
					N: { xRatio: 0.68, yRatio: 0.25 },
				},
				measurementsJson: { snaDeg: 81.5, snbDeg: 78.0, anbDeg: 3.5 },
			},
		});
		assert.equal(cephRes.statusCode, 201);
		const cephBody = getDataRec(cephRes.json());
		assert.ok(isRecord(cephBody.analysis) && typeof cephBody.analysis.id === "string");

		const criticRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PAT_A}/ceph-critic`,
			headers: {
				authorization: `Bearer ${tokenDocA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				analysisId: cephBody.analysis.id,
				method: "steiner",
				rulerMmPerPx: 0.125,
				landmarksJson: {
					S: { xRatio: 0.31, yRatio: 0.28 },
					N: { xRatio: 0.68, yRatio: 0.25 },
				},
			},
		});
		assert.equal(criticRes.statusCode, 200);
		const critic = getDataRec(criticRes.json());
		assert.equal(critic.criticModality, "ceph_lateral_v1");
		assert.ok(isRecord(critic.advisory));
		assert.equal(critic.advisory.requiresDoctorVerification, true);
		assert.ok(Array.isArray(critic.advisory.attentionRegions) && critic.advisory.attentionRegions.length > 0);
		assert.ok(
			typeof critic.advisory.advisoryOnlyNoticeRu === "string" &&
				critic.advisory.advisoryOnlyNoticeRu.includes("Не является диагнозом"),
		);
	});

	it("3. V3-A3 Ortho Activations (FDI & IPR warning), PWA Check-in, Swipe Inbox, & 152.1 GK RF Timelapse", async () => {
		const badFdiRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PAT_A}/activations`,
			headers: {
				authorization: `Bearer ${tokenDocA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				arch: "upper",
				tadPositionsFdi: ["99"],
			},
		});
		assert.equal(badFdiRes.statusCode, 400);

		const actRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PAT_A}/activations`,
			headers: {
				authorization: `Bearer ${tokenDocA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				courseId: COURSE_A,
				arch: "both",
				upperWireSpec: "0.016 NiTi",
				lowerWireSpec: "0.014 NiTi",
				iprPerformedJson: [{ pair: "31-41", mm: 0.6 }],
				tadPositionsFdi: ["16", "26"],
				milestoneFeeKopecks: 450_000,
			},
		});
		assert.equal(actRes.statusCode, 201);
		const actBody = getDataRec(actRes.json());
		assert.ok(isRecord(actBody.iprSafety));
		assert.equal(actBody.iprSafety.hasExcessSiteWarning, true);

		const fakePhoto = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
		const unauthPortal = await app.inject({
			method: "POST",
			url: "/api/portal/ortho/checkins",
			headers: { "idempotency-key": generateUuidV7() },
			payload: {
				alignerStep: 1,
				deviceType: "aligners",
				front: { imageDataUri: fakePhoto },
				left: { imageDataUri: fakePhoto },
				right: { imageDataUri: fakePhoto },
			},
		});
		assert.equal(unauthPortal.statusCode, 401);
		const checkinRes1 = await app.inject({
			method: "POST",
			url: "/api/portal/ortho/checkins",
			headers: {
				authorization: `Bearer ${portalTokenA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				orthoCourseId: COURSE_A,
				alignerStep: 4,
				deviceType: "aligners",
				patientPainScore: 2,
				front: { imageDataUri: fakePhoto, dHash: "0123456789abcdef", blurVariance: 145 },
				left: { imageDataUri: fakePhoto, dHash: "fedcba9876543210", blurVariance: 130 },
				right: { imageDataUri: fakePhoto, dHash: "1111222233334444", blurVariance: 120 },
			},
		});
		assert.equal(checkinRes1.statusCode, 201);
		const chk1 = getDataRec(checkinRes1.json());
		assert.equal(chk1.duplicatePhotoWarning, false);
		assert.ok(isRecord(chk1.checkin) && typeof chk1.checkin.id === "string");
		const chk1Id = chk1.checkin.id;

		const checkinRes2 = await app.inject({
			method: "POST",
			url: "/api/portal/ortho/checkins",
			headers: {
				authorization: `Bearer ${portalTokenA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				orthoCourseId: COURSE_A,
				alignerStep: 5,
				deviceType: "aligners",
				front: { imageDataUri: fakePhoto, dHash: "0123456789abcdef", blurVariance: 140 },
				left: { imageDataUri: fakePhoto, dHash: "fedcba9876543210", blurVariance: 135 },
				right: { imageDataUri: fakePhoto, dHash: "1111222233334444", blurVariance: 122 },
			},
		});
		assert.equal(checkinRes2.statusCode, 201);
		const chk2 = getDataRec(checkinRes2.json());
		assert.equal(chk2.duplicatePhotoWarning, true);
		assert.ok(isRecord(chk2.checkin) && typeof chk2.checkin.id === "string");
		const chk2Id = chk2.checkin.id;

		const inboxRes = await app.inject({
			method: "GET",
			url: "/api/orthodontics/remote-inbox?status=pending_review",
			headers: { authorization: `Bearer ${tokenDocA}` },
		});
		assert.equal(inboxRes.statusCode, 200);
		const inboxItems = getDataArray(inboxRes.json());
		const target = inboxItems.find((i) => i.id === chk2Id);
		assert.ok(target);
		assert.ok(isRecord(target.previousCheckin) && target.previousCheckin.id === chk1Id);

		const verdictRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/remote-inbox/${chk2Id}/verdict`,
			headers: {
				authorization: `Bearer ${tokenDocA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				verdict: "approved_next_stage",
				comment: "Элайнер сидит плотно, переходим на шаг 6",
				annotations: [{ angle: "front", xRatio: 0.48, yRatio: 0.52, labelRu: "Плотное прилегание" }],
			},
		});
		assert.equal(verdictRes.statusCode, 200);
		const verdictData = getDataRec(verdictRes.json());
		assert.ok(isRecord(verdictData.checkin) && verdictData.checkin.nextStageUnlocked === true);

		const noConsentRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PAT_A}/timelapse/export`,
			headers: {
				authorization: `Bearer ${tokenDocA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				courseId: COURSE_A,
				audienceScope: "clinic_portfolio_public",
				frameIds: [chk1Id, chk2Id],
			},
		});
		assert.equal(noConsentRes.statusCode, 422);

		const revokedConsentRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PAT_A}/timelapse/export`,
			headers: {
				authorization: `Bearer ${tokenDocA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				courseId: COURSE_A,
				audienceScope: "clinic_portfolio_public",
				consentSignatureId: SIG_REVOKED_A,
				frameIds: [chk1Id, chk2Id],
			},
		});
		assert.equal(revokedConsentRes.statusCode, 422);

		await assert.rejects(
			async () => {
				await withTenantWriteCtx(ORG_A, async (tx) => {
					await tx.execute(sql`
						INSERT INTO ortho_timelapse_exports (
							organization_id, patient_id, audience_scope, consent_signature_id, frame_ids_json
						) VALUES (
							${ORG_A}::uuid, ${PAT_A}::uuid, 'clinic_portfolio_public', ${SIG_REVOKED_A}::uuid, '["a","b"]'::jsonb
						)
					`);
				});
			},
			(err: unknown) => {
				const cause =
					typeof err === "object" && err !== null && "cause" in err
						? String((err as { cause?: unknown }).cause)
						: String(err);
				return cause.includes("CONSENT_152_1_GK_RF_REQUIRED_OR_REVOKED");
			},
		);

		const validTimelapseRes = await app.inject({
			method: "POST",
			url: `/api/orthodontics/${PAT_A}/timelapse/export`,
			headers: {
				authorization: `Bearer ${tokenDocA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				courseId: COURSE_A,
				audienceScope: "clinic_portfolio_public",
				consentSignatureId: SIG_ACTIVE_A,
				eyeBlurApplied: true,
				frameIds: [chk1Id, chk2Id],
			},
		});
		assert.equal(validTimelapseRes.statusCode, 201);
	});

	it("4. V3-A4 Gnathology/TMJ 8n restriction in solo_doctor & splint lab creation in small_clinic", async () => {
		const soloBlocked = await app.inject({
			method: "GET",
			url: `/api/gnathology/patients/${PAT_SOLO}/assessments`,
			headers: { authorization: `Bearer ${tokenDocSolo}` },
		});
		assert.equal(soloBlocked.statusCode, 403);

		const gnathoRes = await app.inject({
			method: "POST",
			url: `/api/gnathology/patients/${PAT_A}/assessments`,
			headers: {
				authorization: `Bearer ${tokenDocA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				vasPainScore: 6,
				maxOpeningMm: 34,
				openingTrajectory: "deviation_left",
				tmjNoisesJson: { leftClickOpening: true },
				musclePalpationJson: { masseterLeft: 3, masseterRight: 1 },
				occlusiogramContactsJson: [
					{ toothFdi: "16", cusp: "buccal", intensity: 3, isPremature: true, isBalancingInterference: false },
				],
				centricRelationNote: "Листовой калибратор + регистрат А-силиконом",
				splintType: "michigan",
				splintFeeKopecks: 2_800_000,
				createSplintLabOrder: true,
			},
		});
		assert.equal(gnathoRes.statusCode, 201);
		const gnathoData = getDataRec(gnathoRes.json());
		assert.equal(typeof gnathoData.splintLabOrderId, "string");
	});

	it("5. PG18 FORCE RLS isolation under tx-local unprivileged role (0 cross-tenant rows across all 6 tables)", async () => {
		const tables = [
			"dsd_aesthetic_designs",
			"ceph_analyses",
			"ortho_activation_logs",
			"patient_aligner_home_checkins",
			"ortho_timelapse_exports",
			"gnatho_tmj_assessments",
		] as const;

		for (const tableName of tables) {
			const visibleForOrgA = await withTxLocalRlsTesterRole(
				{ tenantId: ORG_A, selectTables: [tableName] },
				async (tx) => {
					const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
						sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
					);
					assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
					const res = await tx.execute(
						sql.raw(`SELECT count(*)::int AS cnt FROM "${tableName}"`),
					);
					const first = res.rows[0];
					return isRecord(first) && typeof first.cnt === "number" ? first.cnt : 0;
				},
			);
			assert.ok(visibleForOrgA >= 1, `${tableName} must have >=1 row in ORG_A`);

			const unscoped = await withTxLocalRlsTesterRole(
				{ tenantId: "", selectTables: [tableName] },
				async (tx) => {
					const res = await tx.execute(
						sql.raw(`SELECT count(*)::int AS cnt FROM "${tableName}" WHERE organization_id = '${ORG_A}'`),
					);
					const first = res.rows[0];
					return isRecord(first) && typeof first.cnt === "number" ? first.cnt : -1;
				},
			);
			assert.equal(unscoped, 0, `empty tenant context must see 0 ORG_A rows in ${tableName}`);

			const leakedToOrgB = await withTxLocalRlsTesterRole(
				{ tenantId: ORG_B, selectTables: [tableName] },
				async (tx) => {
					const res = await tx.execute(
						sql.raw(`SELECT count(*)::int AS cnt FROM "${tableName}" WHERE organization_id = '${ORG_A}'`),
					);
					const first = res.rows[0];
					return isRecord(first) && typeof first.cnt === "number" ? first.cnt : -1;
				},
			);
			assert.equal(leakedToOrgB, 0, `tx-local RLS role in ORG_B must see 0 ORG_A rows in ${tableName}`);
		}
	});
});
