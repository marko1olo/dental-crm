import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { pool } from "../../db/client.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { registerRadiology3dRoutes } from "../../routes/radiology3dRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";

const TINY_PNG_BASE64 =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

async function inspectExportedStlOnDisk(orderDir: string) {
	const stlFiles = fs.readdirSync(orderDir).filter((f) => f.endsWith(".stl"));
	if (stlFiles.length !== 1 || !stlFiles[0]) {
		return { count: stlFiles.length, header: "" };
	}
	const buf = await fs.promises.readFile(path.join(orderDir, stlFiles[0]));
	return {
		count: stlFiles.length,
		header: new TextDecoder().decode(buf.subarray(0, 80)),
	};
}

describe("Wave V3-3D Digital Dentistry API & PG18 FORCE RLS", () => {
	const ORG_A = randomUUID();
	const ORG_B = randomUUID();
	const DOCTOR_A = randomUUID();
	const DOCTOR_B = randomUUID();
	const PATIENT_A = randomUUID();
	const PATIENT_B = randomUUID();
	const STUDY_A = randomUUID();
	const STUDY_B = randomUUID();
	const PARTNER_A = randomUUID();
	const CAD_ROOT = path.join(os.tmpdir(), `dente-v33d-cad-${randomUUID()}`);

	let app: FastifyInstance;
	let doctorAHeaders: Record<string, string>;
	let doctorBHeaders: Record<string, string>;
	let privacyOverride: "anonymized_cloud" | "disabled" = "anonymized_cloud";

	function mutHeaders(base: Record<string, string>): Record<string, string> {
		return {
			...base,
			"idempotency-key": randomUUID(),
		};
	}

	async function setupFixtures() {
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(
				`SELECT set_config('app.superuser_bypass', 'on', true)`,
			);
			await client.query(
				`INSERT INTO organizations (id, name, inn, clinic_mode)
				 VALUES ($1, 'Клиника 3D А', '7707335001', 'solo_doctor'),
				        ($2, 'Клиника 3D Б', '7707335002', 'solo_doctor')
				 ON CONFLICT (id) DO NOTHING`,
				[ORG_A, ORG_B],
			);
			await client.query(
				`INSERT INTO users (id, organization_id, email, full_name, role, phone, password_hash, is_active)
				 VALUES ($1, $3, $5, 'Др. Ветров С.А.', 'doctor', '+79160000335', 'hash', true),
				        ($2, $4, $6, 'Др. Чужой Б.Б.', 'doctor', '+79160000336', 'hash', true)
				 ON CONFLICT (id) DO NOTHING`,
				[
					DOCTOR_A,
					DOCTOR_B,
					ORG_A,
					ORG_B,
					`doc_${DOCTOR_A}@v33d.local`,
					`doc_${DOCTOR_B}@v33d.local`,
				],
			);
			await client.query(
				`INSERT INTO patients (id, organization_id, full_name, phone, status)
				 VALUES ($1, $3, 'Пациент А Секретный', '+79167770001', 'active'),
				        ($2, $4, 'Пациент Б Изолированный', '+79167770002', 'active')
				 ON CONFLICT (id) DO NOTHING`,
				[PATIENT_A, PATIENT_B, ORG_A, ORG_B],
			);
			await client.query(
				`INSERT INTO imaging_studies (id, organization_id, patient_id, kind, title, captured_at, source_kind, source_name, modality, status)
				 VALUES ($1, $3, $5, 'cbct', 'КЛКТ 3D А', now(), 'dicom_file', 'CBCT A', 'CT', 'available'),
				        ($2, $4, $6, 'cbct', 'КЛКТ 3D Б', now(), 'dicom_file', 'CBCT B', 'CT', 'available')
				 ON CONFLICT (id) DO NOTHING`,
				[STUDY_A, STUDY_B, ORG_A, ORG_B, PATIENT_A, PATIENT_B],
			);
			await client.query(
				`INSERT INTO dental_lab_partners (id, organization_id, name, contact_email, status)
				 VALUES ($1, $2, 'Цифровая ЗТЛ Альфа', 'lab@v33d.local', 'active')
				 ON CONFLICT (id) DO NOTHING`,
				[PARTNER_A, ORG_A],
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
			await client.query(
				`SELECT set_config('app.superuser_bypass', 'on', true)`,
			);
			await client.query(`DELETE FROM cbct_surgical_guide_exports WHERE organization_id IN ($1, $2)`, [ORG_A, ORG_B]);
			await client.query(`DELETE FROM cbct_sinus_gbr_assessments WHERE organization_id IN ($1, $2)`, [ORG_A, ORG_B]);
			await client.query(`DELETE FROM cbct_multi_implant_plans WHERE organization_id IN ($1, $2)`, [ORG_A, ORG_B]);
			await client.query(`DELETE FROM cbct_stl_registrations WHERE organization_id IN ($1, $2)`, [ORG_A, ORG_B]);
			await client.query(`DELETE FROM radiology_ai_findings WHERE organization_id IN ($1, $2)`, [ORG_A, ORG_B]);
			await client.query(`DELETE FROM ai_usage_ledger WHERE organization_id IN ($1, $2)`, [ORG_A, ORG_B]);
			await client.query(`DELETE FROM lab_order_revisions WHERE organization_id IN ($1, $2)`, [ORG_A, ORG_B]);
			await client.query(`DELETE FROM lab_orders WHERE organization_id IN ($1, $2)`, [ORG_A, ORG_B]);
			await client.query(`DELETE FROM dental_lab_partners WHERE organization_id IN ($1, $2)`, [ORG_A, ORG_B]);
			await client.query(`DELETE FROM imaging_studies WHERE organization_id IN ($1, $2)`, [ORG_A, ORG_B]);
			await client.query(`DELETE FROM patients WHERE organization_id IN ($1, $2)`, [ORG_A, ORG_B]);
			// Note: audit_events is append-only (RSB.7), so users referenced by audit_events cannot be deleted
			await client.query(`UPDATE users SET is_active = false WHERE organization_id IN ($1, $2)`, [ORG_A, ORG_B]);
			await client.query("COMMIT");
		} finally {
			client.release();
		}
		fs.rmSync(CAD_ROOT, { recursive: true, force: true });
	}

	before(async () => {
		await setupFixtures();
		const secret = authTokenSecret();
		const tokenA = signToken(
			{ organizationId: ORG_A, role: "clinic" },
			secret,
			3600,
		);
		const staffA = signToken(
			{ userId: DOCTOR_A, organizationId: ORG_A, role: "doctor", clinicalRole: "doctor" },
			secret,
			3600,
		);
		doctorAHeaders = {
			[CLINIC_TOKEN_HEADER]: tokenA,
			[STAFF_TOKEN_HEADER]: staffA,
			authorization: `Bearer ${staffA}`,
		};

		const tokenB = signToken(
			{ organizationId: ORG_B, role: "clinic" },
			secret,
			3600,
		);
		const staffB = signToken(
			{ userId: DOCTOR_B, organizationId: ORG_B, role: "doctor", clinicalRole: "doctor" },
			secret,
			3600,
		);
		doctorBHeaders = {
			[CLINIC_TOKEN_HEADER]: tokenB,
			[STAFF_TOKEN_HEADER]: staffB,
			authorization: `Bearer ${staffB}`,
		};

		app = Fastify();
		await app.register(idempotencyPlugin);
		await registerRadiology3dRoutes(app, {
			labBridgeDeps: { cadStorageRootDir: CAD_ROOT },
			criticDeps: {
				bypassOutboundGateForDi: true,
				get privacyModeOverride() {
					return privacyOverride;
				},
				externalVisionCall: async (ctx) => ({
					rawJsonText: JSON.stringify({
						overallStatus: ctx.kind === "cbct_endo" ? "attention" : "clear",
						summaryRu: `Навигационный разбор (${ctx.kind}) завершён успешно.`,
						observations: [
							{
								regionLabel: "Контрольная зона",
								severity: "info",
								findingRu: "Анатомические ориентиры прослеживаются чётко.",
								confidencePct: 88,
							},
						],
						nextChecksRu: ["Проверьте прилегание на 2D срезах."],
						uncertainQuestionsRu: [],
					}),
					provider: "gemini",
					model: "gemini-3.6-flash",
					promptTokens: 420,
					completionTokens: 180,
					isLocal: false,
				}),
			},
		});
		await app.ready();
	});

	after(async () => {
		await app.close();
		await cleanupFixtures();
	});

	it("rejects unauthenticated requests with 401 and cross-tenant study access with 404", async () => {
		const unauth = await app.inject({
			method: "GET",
			url: `/api/imaging/cbct/${STUDY_A}/digital-plan`,
		});
		assert.equal(unauth.statusCode, 401);

		const crossTenant = await app.inject({
			method: "GET",
			url: `/api/imaging/cbct/${STUDY_A}/digital-plan`,
			headers: doctorBHeaders,
		});
		assert.equal(crossTenant.statusCode, 404);
	});

	it("persists STL registration, recomputes All-on-4 biomechanics & Sinus GBR and reads via digital-plan", async () => {
		const stlRes = await app.inject({
			method: "PUT",
			url: "/api/imaging/cbct/stl-registration",
			headers: mutHeaders(doctorAHeaders),
			payload: {
				imagingStudyId: STUDY_A,
				jaw: "mandible",
				scanFormat: "stl",
				scanSha256: "a".repeat(64),
				scrubbedHeader: true,
				rigidMatrix4x4: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1.5, -0.8, 0.4, 1],
				rmsErrorMm: 0.34,
				p95ErrorMm: 0.68,
				correspondenceRatio: 0.91,
				landmarkCount: 3,
				registrationMode: "three_point_kabsch_icp",
			},
		});
		assert.equal(stlRes.statusCode, 200);
		const stlBody = stlRes.json() as { id: string; jaw: string };
		assert.equal(stlBody.jaw, "mandible");

		const planRes = await app.inject({
			method: "PUT",
			url: `/api/imaging/cbct/${STUDY_A}/multi-implant-plan`,
			headers: mutHeaders(doctorAHeaders),
			payload: {
				stlRegistrationId: stlBody.id,
				protocolType: "all_on_4",
				jaw: "mandible",
				cantileverPolicy: "standard",
				estimatedProstheticCostKopecks: 24500000,
				implants: [
					{
						id: "f1",
						toothFdi: 45,
						brand: "Osstem",
						diameterMm: 4.0,
						lengthMm: 15,
						platformMm: [-20, 22, 10],
						apexMm: [-13, 16, -2],
						mucosaThicknessMm: 2.2,
					},
					{
						id: "f2",
						toothFdi: 42,
						brand: "Osstem",
						diameterMm: 3.5,
						lengthMm: 11.5,
						platformMm: [-7, 8, 10],
						apexMm: [-7, 8, -1.5],
					},
					{
						id: "f3",
						toothFdi: 32,
						brand: "Osstem",
						diameterMm: 3.5,
						lengthMm: 11.5,
						platformMm: [7, 8, 10],
						apexMm: [7, 8, -1.5],
					},
					{
						id: "f4",
						toothFdi: 35,
						brand: "Osstem",
						diameterMm: 4.0,
						lengthMm: 15,
						platformMm: [20, 22, 10],
						apexMm: [13, 16, -2],
					},
				],
			},
		});
		assert.equal(planRes.statusCode, 200);
		const planBody = planRes.json() as {
			plan: { id: string; estimatedProstheticCostKopecks: number };
			biomechanics: { apSpreadMm: number };
		};
		assert.ok(planBody.biomechanics.apSpreadMm > 13.5);
		assert.equal(planBody.plan.estimatedProstheticCostKopecks, 24500000);

		const sinusRes = await app.inject({
			method: "POST",
			url: "/api/imaging/cbct/sinus-gbr-assess",
			headers: mutHeaders(doctorAHeaders),
			payload: {
				imagingStudyId: STUDY_A,
				side: "left",
				targetToothFdi: 26,
				procedureType: "lateral_sinus_lift",
				residualBoneHeightMm: 3.8,
				plannedLiftHeightMm: 9.0,
				schneiderianMembraneMm: 1.4,
				membraneStatus: "normal",
				septaDetected: true,
				septaCount: 1,
				psaArteryDetected: true,
				psaDiameterMm: 1.2,
				psaHeightFromCrestMm: 15.5,
				estimatedGraftVolumeCm3: 1.45,
				recommendedMaterialVolumeCm3: 1.67,
			},
		});
		assert.equal(sinusRes.statusCode, 200);

		const getPlan = await app.inject({
			method: "GET",
			url: `/api/imaging/cbct/${STUDY_A}/digital-plan`,
			headers: doctorAHeaders,
		});
		assert.equal(getPlan.statusCode, 200);
		const summary = getPlan.json() as {
			stlRegistrations: unknown[];
			multiImplantPlan: { id: string } | null;
			sinusGbrAssessments: unknown[];
		};
		assert.equal(summary.stlRegistrations.length, 1);
		assert.equal(summary.multiImplantPlan?.id, planBody.plan.id);
		assert.equal(summary.sinusGbrAssessments.length, 1);
	});

	it("validates invalid FDI teeth (e.g. 99) and runs Endo/Sinus/Multi-Implant critics + disabled fallback", async () => {
		const badFdi = await app.inject({
			method: "POST",
			url: "/api/imaging/cbct/endo-critic",
			headers: mutHeaders(doctorAHeaders),
			payload: {
				imagingStudyId: STUDY_A,
				toothFdi: 99,
				collageImageBase64: TINY_PNG_BASE64.repeat(4),
			},
		});
		assert.equal(badFdi.statusCode, 400);

		privacyOverride = "anonymized_cloud";
		const endoOk = await app.inject({
			method: "POST",
			url: "/api/imaging/cbct/endo-critic",
			headers: mutHeaders(doctorAHeaders),
			payload: {
				imagingStudyId: STUDY_A,
				toothFdi: 26,
				rootLabel: "MB",
				beamHardeningFlag: true,
				collageImageBase64: TINY_PNG_BASE64.repeat(4),
			},
		});
		assert.equal(endoOk.statusCode, 200, `endoOk failed: ${endoOk.body}`);
		const endoBody = endoOk.json() as {
			isAdvisoryOnly: boolean;
			degradedFallback: boolean;
			findingId: string;
		};
		assert.equal(endoBody.isAdvisoryOnly, true);
		assert.equal(endoBody.degradedFallback, false);
		assert.ok(endoBody.findingId);

		privacyOverride = "disabled";
		const multiFallback = await app.inject({
			method: "POST",
			url: "/api/imaging/cbct/multi-implant-critic",
			headers: mutHeaders(doctorAHeaders),
			payload: {
				imagingStudyId: STUDY_A,
				protocolType: "all_on_4",
				jaw: "mandible",
				collageImageBase64: TINY_PNG_BASE64.repeat(4),
				apSpreadMm: 14,
				maxCantileverMm: 12,
				maxDivergenceDeg: 28,
				hasCollisionRisk: false,
				implantCount: 4,
			},
		});
		assert.equal(multiFallback.statusCode, 200);
		assert.equal((multiFallback.json() as { degradedFallback: boolean }).degradedFallback, true);
		privacyOverride = "anonymized_cloud";
	});

	it("exports 152-FZ scrubbed DENTE-GUIDE-v1 to lab partner with idempotency replay & no patient PII", async () => {
		const idempKey = randomUUID();
		const payload = {
			labPartnerId: PARTNER_A,
			sleeveSystem: "DENTE-SLEEVE-5.0",
			guideFeeKopecks: 1250000,
			implants: [
				{
					id: "g1",
					toothFdi: 36,
					brand: "Osstem",
					diameterMm: 4.0,
					lengthMm: 10,
					platformMm: [22, 24, 10],
					apexMm: [22, 24, 0],
					sleeveOffsetMm: 9,
					sleeveOuterDiameterMm: 5,
					sleeveHeightMm: 4.5,
				},
			],
		};

		const first = await app.inject({
			method: "POST",
			url: `/api/imaging/cbct/${STUDY_A}/surgical-guide/send-to-lab`,
			headers: {
				...doctorAHeaders,
				"idempotency-key": idempKey,
			},
			payload,
		});
		assert.equal(first.statusCode, 201, `sendToLab failed: ${first.body}`);
		const firstBody = first.json() as {
			idempotentReplay: boolean;
			labOrderId: string;
			cadSha256: string;
			exportRecord: {
				id: string;
				scrubbedPiiVerified: boolean;
				bundleFormat: string;
			};
		};
		assert.equal(firstBody.idempotentReplay, false);
		assert.equal(firstBody.exportRecord.scrubbedPiiVerified, true);
		assert.equal(firstBody.exportRecord.bundleFormat, "DENTE-GUIDE-v1");
		assert.ok(firstBody.labOrderId);

		// Verify saved STL file on disk has 0 patient PII in 80-byte header
		const diskStl = await inspectExportedStlOnDisk(
			path.join(CAD_ROOT, ORG_A, firstBody.labOrderId),
		);
		assert.equal(diskStl.count, 1);
		assert.equal(diskStl.header.includes("DENTE-GUIDE-V1-ANONYMIZED"), true);
		assert.equal(diskStl.header.includes("Секретный"), false);

		// Idempotent replay via idempotencyPlugin (201 cached) or domain key check (200) must NOT create a duplicate export
		const replay = await app.inject({
			method: "POST",
			url: `/api/imaging/cbct/${STUDY_A}/surgical-guide/send-to-lab`,
			headers: {
				...doctorAHeaders,
				"idempotency-key": idempKey,
			},
			payload,
		});
		assert.ok(
			replay.statusCode === 200 || replay.statusCode === 201,
			`Unexpected replay status ${replay.statusCode}`,
		);
		const replayBody = replay.json() as {
			labOrderId: string;
			exportRecord: { id: string };
		};
		assert.equal(replayBody.exportRecord.id, firstBody.exportRecord.id);
		assert.equal(replayBody.labOrderId, firstBody.labOrderId);
	});
});
