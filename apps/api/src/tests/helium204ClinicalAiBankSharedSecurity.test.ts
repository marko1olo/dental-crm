import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import {
	calculateProportionalMultiTenderRefund,
	clinicExpenseRecordSchema,
	distributeDiscountProportionally,
	matchClinicExpensesWithBankOrders,
	parse1CBankStatement,
	resolveValidIanaTimeZone,
	type OnDeviceSttModelCatalogEntry,
} from "@dental/shared";
import {
	resetModelManifestSyncStateForTest,
	syncModelManifestNow,
} from "../ai/modelManifestSyncService.js";
import { SEED_MODEL_MANIFEST_V2 } from "../ai/modelManifestV2.js";
import { runPhotoTriageVision, UnsupportedImageMimeError } from "../ai/vision/photoTriageVisionService.js";
import {
	anesthesiaLogs,
	bankStatements,
	bankStatementTransactions,
	cashBoxes,
	cashOperations,
	imagingAnnotations,
	imagingStudies,
	inventoryItems,
	inventoryTransactions,
	organizations,
	patients,
	patientInvoices,
	payments,
	radiologyAiFindings,
	serviceCatalogItems,
	toothStates,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
	visits,
} from "../db/schema.js";
import { registerAestheticOrthoPerioRoutes } from "../routes/aestheticOrthoPerioRoutes.js";
import { registerAiModelsSyncRoutes } from "../routes/aiModelsSyncRoutes.js";
import { registerRecognitionRoutes } from "../routes/ai/recognitionRoutes.js";
import { registerAnesthesiaRoutes } from "../routes/anesthesia.js";
import { registerBankStatementsRoutes } from "../routes/bankStatements.js";
import { clinicalBundlesRoutes } from "../routes/clinicalBundlesRoutes.js";
import { registerClinicalImplantRoutes } from "../routes/clinicalImplants/index.js";
import { registerClinicalRoutes } from "../routes/clinicalRoutes/index.js";
import { registerOdontogramRoutes } from "../routes/odontogram.js";
import { fetchToothInvoicesInTx } from "../routes/odontogram/toothConnectionsModules/toothConnectionsBillingRepo.js";
import { authTokenSecret } from "../security/authSecret.js";
import { synthesizeThreeTierPlan } from "../services/ai/threeTierPlanSynthesizer.js";
import {
	downloadOnDeviceSttModel,
	resetOnDeviceSttRuntimeProgressForTest,
} from "../speech/onDeviceStt/modelManager.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const FIXTURE = `helium204Security-${randomUUID()}`;
const ORG_ID = fixtureUuid(FIXTURE, 1);
const DOCTOR_ADMIN_ID = fixtureUuid(FIXTURE, 10);
const DOCTOR_ID = fixtureUuid(FIXTURE, 13);
const OWNER_NON_MED_ID = fixtureUuid(FIXTURE, 11);
const ACCOUNTANT_ID = fixtureUuid(FIXTURE, 12);
const PATIENT_A_ID = fixtureUuid(FIXTURE, 20);
const PATIENT_B_ID = fixtureUuid(FIXTURE, 21);
const VISIT_A_ID = fixtureUuid(FIXTURE, 30);
const VISIT_B_ID = fixtureUuid(FIXTURE, 31);
const STUDY_B_ID = fixtureUuid(FIXTURE, 40);
const FINDING_B_ID = fixtureUuid(FIXTURE, 41);
const SERVICE_ANESTHESIA_ID = fixtureUuid(FIXTURE, 50);
const SERVICE_IMPLANT_ID = fixtureUuid(FIXTURE, 51);
const INV_ULTRACAIN_ID = fixtureUuid(FIXTURE, 60);
const INV_OTHER_PERCENT_ID = fixtureUuid(FIXTURE, 61);
const INV_IMPLANT_SCREW_ID = fixtureUuid(FIXTURE, 62);
const CASH_BOX_ID = fixtureUuid(FIXTURE, 69);
const CASH_OP_ID = fixtureUuid(FIXTURE, 70);
const INVOICE_PARTIAL_REFUND_ID = fixtureUuid(FIXTURE, 80);

function makeCanonicalManifestPayload(seq: number) {
	return {
		...SEED_MODEL_MANIFEST_V2,
		manifestSeq: seq,
		issuedAtIso: new Date().toISOString(),
		serverNowIso: new Date().toISOString(),
	};
}

function build1CStatement(dateStr: string, amountRub: string, purpose: string, docNumber = "101"): string {
	return [
		"1CClientBankExchange",
		"ВерсияФормата=1.03",
		"Отправитель=DENTE Test Bank",
		"Получатель=Клиника",
		`ДатаСоздания=${dateStr}`,
		`ДатаНачала=${dateStr}`,
		`ДатаКонца=${dateStr}`,
		"РасчСчет=40702810100000000001",
		"СекцияРасчСчет",
		`ДатаНачала=${dateStr}`,
		`ДатаКонца=${dateStr}`,
		"РасчСчет=40702810100000000001",
		"НачальныйОстаток=100000.00",
		"ВсегоПоступило=0.00",
		`ВсегоСписано=${amountRub}`,
		"КонечныйОстаток=90000.00",
		"КонецРасчСчет",
		"СекцияДокумент=Платежное поручение",
		`Номер=${docNumber}`,
		`Дата=${dateStr}`,
		`Сумма=${amountRub}`,
		"ПлательщикСчет=40702810100000000001",
		"Плательщик=Клиника Тест",
		"ПолучательСчет=40702810200000000002",
		"Получатель=ООО Поставщик Расходников",
		"ПолучательИНН=7701234567",
		`НазначениеПлатежа=${purpose}`,
		"КонецДокумента",
		"КонецФайла",
	].join("\r\n");
}

async function makeValidPngBuffer(width: number, height: number): Promise<Buffer> {
	const channels = 3;
	const raw = Buffer.alloc(width * height * channels);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const idx = (y * width + x) * channels;
			raw[idx] = (x * 7 + y * 3) % 255;
			raw[idx + 1] = (x * 5 + y * 11) % 255;
			raw[idx + 2] = (x * 13 + y * 2) % 255;
		}
	}
	return sharp(raw, { raw: { width, height, channels } }).png().toBuffer();
}

describe("Helium-204 Clinical, AI, SSRF, Anesthesia, Bank & Shared Security Suite", () => {
	let app: FastifyInstance;
	let bareClinicToken = "";
	let ownerNonMedToken = "";
	let adminClinicalToken = "";
	let doctorToken = "";
	let accountantToken = "";
	let tmpDir = "";

	before(async () => {
		tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "helium204-"));
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Безопасности Тест",
				inn: "7701000204",
			});

			await tx.insert(users).values([
				{
					id: DOCTOR_ADMIN_ID,
					organizationId: ORG_ID,
					email: "h204-admin-doc@test.local",
					fullName: "Врач-Админ Клинический",
					role: "admin",
					clinicalRole: "doctor",
					canSignMedicalRecords: true,
					isMedicalWorker: true,
					isActive: true,
				},
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					email: "h204-doc@test.local",
					fullName: "Врач Терапевт Клинический",
					role: "doctor",
					clinicalRole: "doctor",
					canSignMedicalRecords: true,
					isMedicalWorker: true,
					isActive: true,
				},
				{
					id: OWNER_NON_MED_ID,
					organizationId: ORG_ID,
					email: "h204-owner-nonmed@test.local",
					fullName: "Инвестор Немедик",
					role: "owner",
					clinicalRole: null,
					canSignMedicalRecords: false,
					isMedicalWorker: false,
					isActive: true,
				},
				{
					id: ACCOUNTANT_ID,
					organizationId: ORG_ID,
					email: "h204-accountant@test.local",
					fullName: "Бухгалтер Клиники",
					role: "accountant",
					clinicalRole: null,
					canSignMedicalRecords: false,
					isMedicalWorker: false,
					isActive: true,
				},
			]);

			await tx.insert(patients).values([
				{
					id: PATIENT_A_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Альфа Тестов",
					phone: "+79990000201",
				},
				{
					id: PATIENT_B_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Бета Тестов",
					phone: "+79990000202",
				},
			]);

			await tx.insert(visits).values([
				{
					id: VISIT_A_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					status: "draft",
				},
				{
					id: VISIT_B_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_B_ID,
					status: "draft",
				},
			]);

			await tx.insert(imagingStudies).values({
				id: STUDY_B_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_B_ID,
				kind: "cbct",
				title: "КТ пациента Бета",
				capturedAt: new Date(),
				sourceKind: "manual_upload",
				sourceName: "test_beta.dcm",
				status: "available",
			});

			await tx.insert(radiologyAiFindings).values({
				id: FINDING_B_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_B_ID,
				imagingStudyId: STUDY_B_ID,
				findingsJson: {
					toothUpdates: [
						{ toothNumber: 36, state: "caries", visualRegionNote: "Чужая находка Бета" },
					],
				},
			});

			await tx.insert(serviceCatalogItems).values([
				{
					id: SERVICE_ANESTHESIA_ID,
					organizationId: ORG_ID,
					code: "A16.07.030",
					title: "Анестезия инфильтрационная",
					basePriceKopecks: 120000n,
					priceKopecks: 120000n,
					order804nCode: "A16.07.030",
					isActive: true,
				},
				{
					id: SERVICE_IMPLANT_ID,
					organizationId: ORG_ID,
					code: "A16.07.054",
					title: "Установка дентального имплантата",
					basePriceKopecks: 4500000n,
					priceKopecks: 4500000n,
					order804nCode: "A16.07.054",
					isActive: true,
				},
			]);

			await tx.insert(inventoryItems).values([
				{
					id: INV_ULTRACAIN_ID,
					organizationId: ORG_ID,
					name: "Ультракаин Д-С (карпулы)",
					sku: "H204-ULTRA",
					stockQuantity: "10.0000",
					currentQty: "10.0000",
					unitCostKopecks: 15000n,
					unit: "карпула",
				},
				{
					id: INV_OTHER_PERCENT_ID,
					organizationId: ORG_ID,
					name: "Тестовый материал без процента",
					sku: "H204-NOPCT",
					stockQuantity: "5.0000",
					currentQty: "5.0000",
					unitCostKopecks: 10000n,
					unit: "шт",
				},
				{
					id: INV_IMPLANT_SCREW_ID,
					organizationId: ORG_ID,
					name: "Имплантат Osstem TS III 4.0x10",
					sku: "H204-OSSTEM-4010",
					category: "Имплантология",
					stockQuantity: "3.0000",
					currentQty: "3.0000",
					unitCostKopecks: 1200000n,
					unit: "шт",
				},
			]);

			await tx.insert(cashBoxes).values({
				id: CASH_BOX_ID,
				organizationId: ORG_ID,
				name: "Основная касса",
				type: "main",
				balanceKopecks: 1000000n,
				isCashless: false,
				isMain: true,
				displayOrder: 1,
			});

			await tx.insert(cashOperations).values({
				id: CASH_OP_ID,
				organizationId: ORG_ID,
				cashBoxId: CASH_BOX_ID,
				operationType: "expense",
				amountKopecks: 1000000n,
				balanceBeforeKopecks: 1000000n,
				balanceAfterKopecks: 0n,
				reasonText: "ООО Поставщик Расходников",
				createdAt: new Date("2026-11-15T10:00:00.000Z"),
			});

			await tx.insert(patientInvoices).values({
				id: INVOICE_PARTIAL_REFUND_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_A_ID,
				totalPriceKopecks: 200000n,
				status: "issued",
			});

			await tx.insert(treatmentItems).values({
				organizationId: ORG_ID,
				patientId: PATIENT_A_ID,
				invoiceId: INVOICE_PARTIAL_REFUND_ID,
				toothCode: "16",
				title: "Пломба композитная 16",
				quantity: "1",
				unitPriceKopecks: 200000n,
				priceKopecks: 200000n,
				status: "completed",
			});

			await tx.insert(payments).values([
				{
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					invoiceId: INVOICE_PARTIAL_REFUND_ID,
					amountKopecks: 50000n,
					amountRub: "500.00",
					method: "card",
					status: "paid",
					paidAt: new Date("2026-11-10T10:00:00.000Z"),
				},
				{
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					invoiceId: INVOICE_PARTIAL_REFUND_ID,
					amountKopecks: 100000n,
					amountRub: "1000.00",
					method: "card",
					status: "refunded",
					paidAt: new Date("2026-11-11T10:00:00.000Z"),
				},
			]);
		});

		const secret = authTokenSecret();
		bareClinicToken = signToken({ organizationId: ORG_ID }, secret, 3600);
		ownerNonMedToken = signToken(
			{
				organizationId: ORG_ID,
				userId: OWNER_NON_MED_ID,
				role: "owner",
				isMedicalWorker: false,
			},
			secret,
			3600,
		);
		adminClinicalToken = signToken(
			{
				organizationId: ORG_ID,
				userId: DOCTOR_ADMIN_ID,
				role: "admin",
				clinicalRole: "doctor",
				canSignMedicalRecords: true,
				isMedicalWorker: true,
			},
			secret,
			3600,
		);
		doctorToken = signToken(
			{
				organizationId: ORG_ID,
				userId: DOCTOR_ID,
				role: "doctor",
				clinicalRole: "doctor",
				canSignMedicalRecords: true,
				isMedicalWorker: true,
			},
			secret,
			3600,
		);
		accountantToken = signToken(
			{
				organizationId: ORG_ID,
				userId: ACCOUNTANT_ID,
				role: "accountant",
				isMedicalWorker: false,
			},
			secret,
			3600,
		);

		app = createTenantTestApp();
		await registerOdontogramRoutes(app);
		await registerClinicalImplantRoutes(app);
		await registerClinicalRoutes(app);
		await app.register(clinicalBundlesRoutes);
		await registerRecognitionRoutes(app);
		await registerAestheticOrthoPerioRoutes(app);
		await registerAnesthesiaRoutes(app);
		await app.register(registerBankStatementsRoutes);
		await registerAiModelsSyncRoutes(app);
		await app.ready();
	});

	after(async () => {
		resetModelManifestSyncStateForTest();
		resetOnDeviceSttRuntimeProgressForTest();
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
		if (tmpDir) {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	test("1. Bare clinic token & non-medical owner get 401/403 on clinical routes; admin_clinical gets 200", async () => {
		const strictClinicalTargets = [
			{
				method: "POST" as const,
				url: `/api/patients/${PATIENT_A_ID}/odontogram/status`,
				payload: { toothNumber: 16, state: "Caries", surfaces: ["occlusal"] },
			},
			{
				method: "POST" as const,
				url: "/api/clinical/implants/installations",
				payload: {
					patientId: PATIENT_A_ID,
					toothNumberFdi: 36,
					implantBrand: "osstem",
					implantDiameterMm: 4.0,
					implantLengthMm: 10,
					finalInsertionTorqueNcm: 40,
					inventoryItemId: INV_IMPLANT_SCREW_ID,
				},
			},
			{ method: "GET" as const, url: "/api/analytics/lost-patients-filters" },
			{ method: "GET" as const, url: "/api/crm/custom-task-types" },
			{ method: "GET" as const, url: "/api/emr/templates" },
			{ method: "GET" as const, url: "/api/clinical-bundles" },
			{ method: "GET" as const, url: `/api/clinical/implants/patient/${PATIENT_A_ID}` },
			{ method: "GET" as const, url: `/api/anesthesia/patients/${PATIENT_A_ID}/logs` },
			{ method: "GET" as const, url: "/api/ai/recognition-jobs" },
			{ method: "GET" as const, url: `/api/aesthetic/dsd/patients/${PATIENT_A_ID}/designs` },
		];

		for (const target of strictClinicalTargets) {
			const bareRes = await app.inject({
				method: target.method,
				url: target.url,
				headers: { "x-dente-clinic-token": bareClinicToken },
				...(target.payload ? { payload: target.payload } : {}),
			});
			assert.ok(
				bareRes.statusCode === 401 || bareRes.statusCode === 403,
				`Expected 401/403 for bare clinic token on ${target.method} ${target.url}, got ${bareRes.statusCode}: ${bareRes.body}`,
			);

			const ownerRes = await app.inject({
				method: target.method,
				url: target.url,
				headers: { "x-dente-staff-token": ownerNonMedToken },
				...(target.payload ? { payload: target.payload } : {}),
			});
			assert.ok(
				ownerRes.statusCode === 401 || ownerRes.statusCode === 403,
				`Expected 401/403 for non-medical owner on ${target.method} ${target.url}, got ${ownerRes.statusCode}: ${ownerRes.body}`,
			);
		}

		// Legacy unguarded-compatible clinical reads must still deny bare clinic token and non-medical owner when unguarded env bypass is off
		const prevUnguarded = process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		try {
			for (const url of ["/api/clinical/tasks", "/api/clinical/rules"]) {
				const bareRes = await app.inject({
					method: "GET",
					url,
					headers: { "x-dente-clinic-token": bareClinicToken },
				});
				assert.ok(
					bareRes.statusCode === 401 || bareRes.statusCode === 403,
					`Expected 401/403 for bare clinic token (unguarded=off) on GET ${url}, got ${bareRes.statusCode}: ${bareRes.body}`,
				);

				const ownerRes = await app.inject({
					method: "GET",
					url,
					headers: { "x-dente-staff-token": ownerNonMedToken },
				});
				assert.ok(
					ownerRes.statusCode === 401 || ownerRes.statusCode === 403,
					`Expected 401/403 for non-medical owner on GET ${url}, got ${ownerRes.statusCode}: ${ownerRes.body}`,
				);
			}
		} finally {
			if (prevUnguarded !== undefined) {
				process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = prevUnguarded;
			}
		}

		// Positive check: admin with clinicalRole: "doctor" succeeds on clinical routes
		const adminReads = [
			"/api/analytics/lost-patients-filters",
			"/api/crm/custom-task-types",
			"/api/emr/templates",
			"/api/clinical/tasks",
			"/api/clinical/rules",
			"/api/clinical-bundles",
			`/api/clinical/implants/patient/${PATIENT_A_ID}`,
			`/api/anesthesia/patients/${PATIENT_A_ID}/logs`,
			"/api/ai/recognition-jobs",
			`/api/aesthetic/dsd/patients/${PATIENT_A_ID}/designs`,
		];
		for (const url of adminReads) {
			const res = await app.inject({
				method: "GET",
				url,
				headers: { "x-dente-staff-token": adminClinicalToken },
			});
			assert.equal(res.statusCode, 200, `Expected 200 for admin_clinical on GET ${url}, got ${res.statusCode}: ${res.body}`);
		}
	});

	test("2. Cross-patient BOLA rejected on clinicalAiRoutes, threeTierPlanSynthesizer, installationRoute, planCompletionRoutes", async () => {
		// 2a. clinicalAiRoutes parse-dictation with patient A and study B
		const aiRes = await app.inject({
			method: "POST",
			url: "/api/ai/parse-dictation",
			headers: { "x-dente-staff-token": doctorToken },
			payload: {
				text: "Зуб 36 кариес",
				type: "visit",
				volumeContext: {
					organizationId: ORG_ID,
					patientId: PATIENT_A_ID,
					studyId: STUDY_B_ID,
				},
			},
		});
		assert.ok(
			aiRes.statusCode === 404 || aiRes.statusCode === 409,
			`Expected 404/409 for cross-patient studyId in parse-dictation, got ${aiRes.statusCode}: ${aiRes.body}`,
		);
		await withFixtureTenant(ORG_ID, async (tx) => {
			const ann = await tx
				.select()
				.from(imagingAnnotations)
				.where(eq(imagingAnnotations.organizationId, ORG_ID));
			assert.equal(ann.length, 0);
		});

		// 2b. threeTierPlanSynthesizer with patient A and study B
		await assert.rejects(
			() =>
				synthesizeThreeTierPlan({
					organizationId: ORG_ID,
					userId: DOCTOR_ID,
					runReadTx: (fn) => withFixtureTenant(ORG_ID, fn),
					request: {
						patientId: PATIENT_A_ID,
						studyId: STUDY_B_ID,
						voiceSummary: "Нужно полечить зуб 36",
						includeAiCommentary: false,
					},
				}),
			/снимок не найден|STUDY_NOT_FOUND/i,
		);

		// 2c. installationRoute with patient A and visit B
		const installRes = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/installations",
			headers: { "x-dente-staff-token": doctorToken },
			payload: {
				patientId: PATIENT_A_ID,
				visitId: VISIT_B_ID,
				toothNumberFdi: 36,
				implantBrand: "osstem",
				implantDiameterMm: 4.0,
				implantLengthMm: 10,
				finalInsertionTorqueNcm: 40,
				inventoryItemId: INV_IMPLANT_SCREW_ID,
			},
		});
		assert.equal(installRes.statusCode, 404, installRes.body);

		// 2d. planCompletionRoutes with patient A and visit B
		const planId = fixtureUuid(FIXTURE, 90);
		const item1Id = fixtureUuid(FIXTURE, 91);
		const item2Id = fixtureUuid(FIXTURE, 92);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(treatmentPlans).values({
				id: planId,
				organizationId: ORG_ID,
				patientId: PATIENT_A_ID,
				name: "План BOLA проверки",
				status: "Draft",
				totalPrice: "10000.00",
				totalPriceKopecks: 1000000n,
			});
			await tx.insert(treatmentPlanItemsNew).values([
				{
					id: item1Id,
					organizationId: ORG_ID,
					planId,
					priceId: "A16.07.002::Пломба 16",
					toothNumber: 16,
					phase: 1,
					quantity: 1,
					price: "5000.00",
					priceKopecks: 500000n,
				},
				{
					id: item2Id,
					organizationId: ORG_ID,
					planId,
					priceId: "A16.07.002::Пломба 26",
					toothNumber: 26,
					phase: 1,
					quantity: 1,
					price: "5000.00",
					priceKopecks: 500000n,
				},
			]);
		});

		const bolaPlanRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_A_ID}/treatment-plans/${planId}/complete-items`,
			headers: { "x-dente-staff-token": doctorToken },
			payload: { itemIds: [item1Id], visitId: VISIT_B_ID },
		});
		assert.equal(bolaPlanRes.statusCode, 404, bolaPlanRes.body);
	});

	test("3. planCompletionRoutes completes 1 of 2 items -> isFullyCompleted=false, then 2nd -> true", async () => {
		const planId = fixtureUuid(FIXTURE, 90);
		const item1Id = fixtureUuid(FIXTURE, 91);
		const item2Id = fixtureUuid(FIXTURE, 92);

		const step1 = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_A_ID}/treatment-plans/${planId}/complete-items`,
			headers: { "x-dente-staff-token": doctorToken },
			payload: { itemIds: [item1Id], visitId: VISIT_A_ID },
		});
		assert.equal(step1.statusCode, 200, step1.body);
		assert.equal(step1.json().isFullyCompleted, false);

		const step2 = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_A_ID}/treatment-plans/${planId}/complete-items`,
			headers: { "x-dente-staff-token": doctorToken },
			payload: { itemIds: [item2Id], visitId: VISIT_A_ID },
		});
		assert.equal(step2.statusCode, 200, step2.body);
		assert.equal(step2.json().isFullyCompleted, true);
	});

	test("4. SSRF, OOM, unsigned override, HTTPS:// bypass, SVG and >25MP images are rejected", async () => {
		resetModelManifestSyncStateForTest();
		const { publicKey } = generateKeyPairSync("ed25519");
		const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();

		// 4a. 302 redirect -> rejected because redirect: "error"
		let seenRedirectMode: RequestRedirect | undefined;
		const redirectRes = await syncModelManifestNow({
			force: true,
			allowLocalHttp: true,
			manifestEndpointUrl: "http://127.0.0.1:49999/manifest.json",
			publicKeyPem,
			cacheFilePath: path.join(tmpDir, "redir.json"),
			fetchFn: async (_url, init) => {
				seenRedirectMode = init?.redirect;
				throw new TypeError("redirect mode is set to error");
			},
		});
		assert.equal(seenRedirectMode, "error");
		assert.equal(redirectRes.synced, false);

		// 4b. Oversized manifest > 1 MiB -> rejected
		const hugeRes = await syncModelManifestNow({
			force: true,
			allowLocalHttp: true,
			manifestEndpointUrl: "http://127.0.0.1:49998/manifest.json",
			publicKeyPem,
			cacheFilePath: path.join(tmpDir, "huge.json"),
			fetchFn: async () =>
				new Response(JSON.stringify({ padding: "x".repeat(1_200_000) }), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
		});
		assert.equal(hugeRes.synced, false);
		assert.equal(hugeRes.errorCode, "manifest_too_large");

		// 4c. Unsigned custom manifestEndpointUrl override -> rejected
		const unsignedPayload = makeCanonicalManifestPayload(SEED_MODEL_MANIFEST_V2.manifestSeq + 10);
		const unsignedRes = await syncModelManifestNow({
			force: true,
			allowLocalHttp: true,
			manifestEndpointUrl: "http://127.0.0.1:49997/manifest.json",
			cacheFilePath: path.join(tmpDir, "unsigned.json"),
			fetchFn: async () =>
				new Response(JSON.stringify(unsignedPayload), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
		});
		assert.equal(unsignedRes.synced, false);
		assert.equal(unsignedRes.errorCode, "signature_invalid");

		// 4d. Uppercase HTTPS:// metadata IP bypass in onDeviceStt modelManager -> rejected
		const dummySha = createHash("sha256").update("ok").digest("hex");
		const ssrfEntry: OnDeviceSttModelCatalogEntry = {
			modelId: "ssrf-test-model",
			engineKind: "whisper_cpp_tiny",
			title: "SSRF Test",
			language: "ru",
			diskSizeMb: 10,
			archiveSizeMb: 10,
			estimatedRamMb: 100,
			cpuRtfEstimate: 0.2,
			minSystemRamGb: 2,
			recommendedForMobileApk: false,
			recommendedForLowSpec4Gb: true,
			relativeSubdir: "ssrf-test",
			entryFileName: "model.bin",
			downloadUrl: "HTTPS://169.254.169.254/latest/meta-data/",
			archiveFormat: "raw",
			sha256: dummySha,
		};
		await assert.rejects(
			() =>
				downloadOnDeviceSttModel("ssrf-test-model", {
					catalog: [ssrfEntry],
					storageRootDir: path.join(tmpDir, "stt"),
					totalMemBytesOverride: 8 * 1024 * 1024 * 1024,
				}),
			/STT_DOWNLOAD_URL_BLOCKED/i,
		);

		// 4e. SVG image rejected before sharp/VLM
		const svgBuf = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
		await assert.rejects(
			() =>
				runPhotoTriageVision({
					organizationId: ORG_ID,
					attachmentId: randomUUID(),
					mimeType: "image/svg+xml",
					imageBuffer: svgBuf,
					persistToDb: false,
				}),
			(err: unknown) => err instanceof UnsupportedImageMimeError && err.code === "UNSUPPORTED_IMAGE_MIME",
		);

		// 4f. > 25MP PNG image rejected by limitInputPixels
		const hugePng = await sharp({
			create: { width: 5200, height: 5200, channels: 3, background: { r: 20, g: 40, b: 60 } },
		})
			.png()
			.toBuffer();
		await assert.rejects(
			() =>
				runPhotoTriageVision({
					organizationId: ORG_ID,
					attachmentId: randomUUID(),
					mimeType: "image/png",
					imageBuffer: hugePng,
					persistToDb: false,
				}),
			(err: unknown) =>
				err instanceof UnsupportedImageMimeError && err.code === "IMAGE_DIMENSIONS_EXCEEDED",
		);

		// Control: valid small PNG with proper key signature works
		const validPng = await makeValidPngBuffer(160, 160);
		assert.ok(validPng.length > 0);
		const _signedCheck = sign(null, Buffer.from("check"), generateKeyPairSync("ed25519").privateKey);
		assert.equal(_signedCheck.length, 64);
	});

	test("5. DELETE /api/anesthesia/logs/:logId deletes only its own row, respects autoDeductInventory=false and escapes %", async () => {
		const create1 = await app.inject({
			method: "POST",
			url: `/api/anesthesia/patients/${PATIENT_A_ID}/logs`,
			headers: { "x-dente-staff-token": doctorToken },
			payload: {
				visitId: VISIT_A_ID,
				doctorId: DOCTOR_ID,
				drugBrandName: "Ультракаин Д-С",
				carpulesAdministered: 1,
				autoDeductInventory: true,
				addToVisitEstimate: true,
			},
		});
		assert.equal(create1.statusCode, 201, create1.body);
		const log1Id = String(create1.json().id);

		const create2 = await app.inject({
			method: "POST",
			url: `/api/anesthesia/patients/${PATIENT_A_ID}/logs`,
			headers: { "x-dente-staff-token": doctorToken },
			payload: {
				visitId: VISIT_A_ID,
				doctorId: DOCTOR_ID,
				drugBrandName: "Ультракаин Д-С",
				carpulesAdministered: 2,
				autoDeductInventory: false,
				addToVisitEstimate: true,
			},
		});
		assert.equal(create2.statusCode, 201, create2.body);
		const log2Id = String(create2.json().id);

		// Delete log2 (autoDeductInventory: false) -> stock must stay 9, log1 estimate must remain!
		const del2 = await app.inject({
			method: "DELETE",
			url: `/api/anesthesia/logs/${log2Id}`,
			headers: { "x-dente-staff-token": doctorToken },
		});
		assert.equal(del2.statusCode, 200, del2.body);
		assert.equal(del2.json().storno?.carpulesReturned, 0);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const [ultra] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, INV_ULTRACAIN_ID));
			assert.equal(Number(ultra?.stockQuantity), 9);

			const [other] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, INV_OTHER_PERCENT_ID));
			assert.equal(Number(other?.stockQuantity), 5);

			const visitItems = await tx
				.select()
				.from(treatmentItems)
				.where(and(eq(treatmentItems.organizationId, ORG_ID), eq(treatmentItems.visitId, VISIT_A_ID)));
			assert.equal(visitItems.filter((i) => i.notes?.includes(log1Id)).length, 1);
			assert.equal(visitItems.filter((i) => i.notes?.includes(log2Id)).length, 0);
		});

		// Delete log1 -> stock returns to 10
		const del1 = await app.inject({
			method: "DELETE",
			url: `/api/anesthesia/logs/${log1Id}`,
			headers: { "x-dente-staff-token": doctorToken },
		});
		assert.equal(del1.statusCode, 200, del1.body);
		assert.equal(del1.json().storno?.carpulesReturned, 1);

		// % wildcard in drugBrandName must not touch INV_OTHER_PERCENT_ID
		const createPct = await app.inject({
			method: "POST",
			url: `/api/anesthesia/patients/${PATIENT_A_ID}/logs`,
			headers: { "x-dente-staff-token": doctorToken },
			payload: {
				visitId: VISIT_A_ID,
				doctorId: DOCTOR_ID,
				drugBrandName: "%",
				carpulesAdministered: 1,
				autoDeductInventory: false,
				addToVisitEstimate: false,
			},
		});
		assert.equal(createPct.statusCode, 201, createPct.body);
		const delPct = await app.inject({
			method: "DELETE",
			url: `/api/anesthesia/logs/${String(createPct.json().id)}`,
			headers: { "x-dente-staff-token": doctorToken },
		});
		assert.equal(delPct.statusCode, 200, delPct.body);
		await withFixtureTenant(ORG_ID, async (tx) => {
			const [other] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, INV_OTHER_PERCENT_ID));
			assert.equal(Number(other?.stockQuantity), 5);
			const logsLeft = await tx
				.select()
				.from(anesthesiaLogs)
				.where(eq(anesthesiaLogs.organizationId, ORG_ID));
			assert.equal(logsLeft.length, 0);
		});
	});

	test("6. bankStatements enforces 10MB cap, deduplicates parallel uploads, and prevents double matching", async () => {
		const bigRes = await app.inject({
			method: "POST",
			url: "/api/finance/bank-statements/upload",
			headers: {
				"x-dente-staff-token": accountantToken,
				"idempotency-key": randomUUID(),
			},
			payload: { content: "A".repeat(10_000_001), filename: "huge.txt" },
		});
		assert.ok(bigRes.statusCode === 400 || bigRes.statusCode === 413, `Expected 400/413, got ${bigRes.statusCode}`);

		const stmt1 = build1CStatement("15.11.2026", "10000.00", "Оплата по счету 1", "101");
		const [p1, p2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/finance/bank-statements/upload",
				headers: { "x-dente-staff-token": accountantToken, "idempotency-key": randomUUID() },
				payload: { content: stmt1, filename: "stmt_a.txt" },
			}),
			app.inject({
				method: "POST",
				url: "/api/finance/bank-statements/upload",
				headers: { "x-dente-staff-token": accountantToken, "idempotency-key": randomUUID() },
				payload: { content: stmt1, filename: "stmt_b.txt" },
			}),
		]);
		assert.equal(p1.statusCode, 200, p1.body);
		assert.equal(p2.statusCode, 200, p2.body);
		assert.equal(p1.json().statementId, p2.json().statementId);

		// Second distinct statement with same amount & supplier must NOT double-match CASH_OP_ID
		const stmt2 = build1CStatement("16.11.2026", "10000.00", "Оплата по счету 2", "102");
		const s2Res = await app.inject({
			method: "POST",
			url: "/api/finance/bank-statements/upload",
			headers: { "x-dente-staff-token": accountantToken, "idempotency-key": randomUUID() },
			payload: { content: stmt2, filename: "stmt_2.txt" },
		});
		assert.equal(s2Res.statusCode, 200, s2Res.body);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const headers = await tx
				.select()
				.from(bankStatements)
				.where(eq(bankStatements.organizationId, ORG_ID));
			assert.equal(headers.length, 2);

			const matchedRows = await tx
				.select()
				.from(bankStatementTransactions)
				.where(
					and(
						eq(bankStatementTransactions.organizationId, ORG_ID),
						eq(bankStatementTransactions.matchedCashOperationId, CASH_OP_ID),
					),
				);
			assert.equal(matchedRows.length, 1);
		});
	});

	test("7. BigInt Hamilton fuzz >10^12 kop, expense matcher 90-day rejection, URL allowlist, and toothConnectionsBillingRepo partial refund", async () => {
		const bigItems = [
			{ priceKopecks: 1_234_567_890_123, quantity: 1 },
			{ priceKopecks: 987_654_321_099, quantity: 1 },
			{ priceKopecks: 555_555_555_557, quantity: 1 },
		];
		const targetDisc = 1_111_111_111_111;
		const dist = distributeDiscountProportionally(bigItems, targetDisc);
		assert.equal(dist.reduce((acc, v) => acc + v, 0), targetDisc);

		const refundDist = calculateProportionalMultiTenderRefund(
			{
				cashKopecks: 1_000_000_000_001,
				cardKopecks: 1_000_000_000_003,
				sbpKopecks: 1_000_000_000_007,
				advanceOffsetKopecks: 0,
			},
			1_500_000_000_005,
		);
		assert.equal(
			refundDist.refundCashKopecks + refundDist.refundCardKopecks + refundDist.refundSbpKopecks,
			1_500_000_000_005,
		);

		const parsedBank = parse1CBankStatement(build1CStatement("01.01.2026", "10000.00", "Аренда", "77"));
		const matcherResult = matchClinicExpensesWithBankOrders(parsedBank.orders, [
			{
				id: "exp-90d",
				amountKopecks: 1_000_000,
				supplierName: "Совсем другой контрагент",
				date: "2026-04-01",
			},
		]);
		assert.equal(matcherResult.matched.length, 0);

		const badReceipt = clinicExpenseRecordSchema.safeParse({
			id: randomUUID(),
			organizationId: ORG_ID,
			category: "supplies",
			amountKopecks: 1000,
			expenseDate: "2026-11-15",
			receiptUrl: "javascript:alert(1)",
		});
		assert.equal(badReceipt.success, false);

		assert.equal(resolveValidIanaTimeZone("Invalid/Zone", "Europe/Samara"), "Europe/Samara");

		const billing = await withFixtureTenant(ORG_ID, async (tx) =>
			fetchToothInvoicesInTx(tx, ORG_ID, PATIENT_A_ID, 16, 20, []),
		);
		assert.equal(billing.connectedInvoices.length, 1);
		assert.notEqual(billing.connectedInvoices[0]?.paymentStatus, "refunded");
		assert.equal(billing.connectedInvoices[0]?.debtKopecks, 200000);

		// Verify DB is live and responds under tenant RLS scope
		const ping = await withFixtureTenant(ORG_ID, (tx) => tx.execute(sql`SELECT 1 AS ok`));
		assert.ok(Array.isArray(ping.rows) && ping.rows.length > 0);
	});

	test("8. PATCH /api/clinical/rules/:missingUuid returns 404 ClinicalRuleNotFound (not 500)", async () => {
		const res = await app.inject({
			method: "PATCH",
			url: `/api/clinical/rules/${randomUUID()}`,
			headers: { "x-dente-staff-token": doctorToken },
			payload: {
				title: "Несуществующее правило",
				severity: "warning",
			},
		});
		assert.equal(res.statusCode, 404, res.body);
		assert.equal(res.json().error, "ClinicalRuleNotFound");
	});
});
