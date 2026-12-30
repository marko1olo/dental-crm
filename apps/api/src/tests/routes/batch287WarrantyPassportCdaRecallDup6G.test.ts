/**
 * Batch287 6G PG18 Regression Suite:
 * 1. egisz/visitCdaExport: uses resolveVisitClinicContactInTx (appointment.chairId -> chairs.clinicId, deterministic createdAt ASC, id ASC).
 * 2. lab/pipelineModules/warrantyPassportIssueHandler + warrantyPassportHandler + labOrderMarkInstalledDb:
 *    - onConflictDoUpdate enforces setWhere: eq(warrantyCertificates.patientId, ...)
 *    - cross-patient conflict throws WarrantyCertificateConflictError -> 409 CertificateNumberConflict (ROT-058 safe)
 *    - GET warranty-passport never leaks foreign patient's certificateId
 *    - Promise.all race between 2 patients on same certificateNumber -> strictly [200, 409]
 * 3. Phantom defaults removed:
 *    - createCertificateRoute / readCertificateRoutes / labOrderMarkInstalledDb / warrantyPassportHandler
 *      store null for absent/whitespace material, shade, cementationProtocol, and preserve explicit values verbatim.
 * 4. createCertificateRoute idempotent patient_recalls / warranty_checkup_cycles:
 *    - repeated update for the same patient updates active recall & scheduled cycle window (count === 1)
 *    - concurrent updates keep count === 1
 *    - completed recall is never overwritten or duplicated (count === 1)
 * 5. receiptKktSender hardware_offline fallback message is clean Russian clinical copy.
 */

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	buildFiscalReceiptPayloadSignature,
	createFiscalCompositeIdempotencyKey,
	type CreateFiscalReceiptPayloadOutput,
} from "@dental/shared";
import {
	appointments,
	chairs,
	clinics,
	fiscalReceiptQueue,
	labItems,
	labOrders,
	organizations,
	patientRecalls,
	patients,
	users,
	visitDiaries,
	visits,
	warrantyCertificates,
	warrantyCheckupCycles,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { registerEgiszModularRoutes } from "../../routes/egiszModules/egiszRoutes.js";
import {
	bufferPendingFiscalReceipt,
	checkExistingIdempotentReceipt,
	finalizeKktPrintAndBuffer,
} from "../../routes/fiscal/receiptRoutes/receiptKktSender.js";
import { registerLabPaymentRoutes } from "../../routes/lab/paymentModules/labOrderPaymentRoutes.js";
import { buildWarrantyPassportSnapshotInTx } from "../../routes/lab/pipelineModules/warrantyPassportHandler.js";
import { registerLabPipelineRoutes } from "../../routes/lab/pipelineRoutes.js";
import { registerWarrantyRoutes } from "../../routes/warranty/index.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { FiscalReceiptFactory } from "../../services/kkt/FiscalReceiptFactory.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch287_${randomBytes(4).toString("hex")}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_1 = fixtureUuid(NS, 10);
const CLINIC_2 = fixtureUuid(NS, 11);
const CHAIR_2 = fixtureUuid(NS, 12);
const CLINIC_B = fixtureUuid(NS, 13);

const DOCTOR_A = fixtureUuid(NS, 20);
const DOCTOR_B = fixtureUuid(NS, 21);

const PATIENT_A1 = fixtureUuid(NS, 30);
const PATIENT_A2 = fixtureUuid(NS, 31);
const PATIENT_B = fixtureUuid(NS, 32);

const APPT_BRANCH_2 = fixtureUuid(NS, 40);
const VISIT_NO_APPT = fixtureUuid(NS, 41);
const VISIT_BRANCH_2 = fixtureUuid(NS, 42);

const LAB_SHARED_P1 = fixtureUuid(NS, 50);
const LAB_SHARED_P2 = fixtureUuid(NS, 51);
const LAB_OWN_P2 = fixtureUuid(NS, 52);
const LAB_RACE_P1 = fixtureUuid(NS, 53);
const LAB_RACE_P2 = fixtureUuid(NS, 54);
const LAB_READ_EMPTY = fixtureUuid(NS, 55);
const LAB_READ_EMPTY_WITH_ITEMS = fixtureUuid(NS, 56);
const LAB_READ_FILLED = fixtureUuid(NS, 57);
const LAB_MARK_OK_NO_ITEMS = fixtureUuid(NS, 58);
const LAB_MARK_OK_WITH_ITEMS = fixtureUuid(NS, 59);
const LAB_MARK_CONFLICT_P2 = fixtureUuid(NS, 60);

const TEST_SECRET = "batch287-test-secret-key-32chars!".padEnd(48, "z");
const EXPECTED_KKT_OFFLINE_MSG =
	"Касса не отвечает или закончилась чековая лента — чек поставлен в очередь";

function makeBaseReceiptPayload(): Omit<CreateFiscalReceiptPayloadOutput, "clientMutationId"> {
	return {
		patientId: PATIENT_A1,
		operationType: "income",
		taxationSystem: "usn_income",
		customerContact: "+79000000287",
		cashierFullName: "Кассир Б287",
		totalKopecks: 200000,
		cashKopecks: 200000,
		electronicCardKopecks: 0,
		sbpKopecks: 0,
		prepaidKopecks: 0,
		isCorrection: false,
		addendumConfirmed: false,
		items: [
			{
				name: "Осмотр",
				priceKopecks: 200000,
				quantity: 1,
				amountKopecks: 200000,
				subject: "service",
				method: "full_payment",
				vatRate: "vat_none",
				measure: "piece",
				isUpsell: false,
				requiresAddendum: false,
				addendumConfirmed: false,
			},
		],
	};
}

function makeCompositeMutationId(
	payloadWithoutKey: Omit<CreateFiscalReceiptPayloadOutput, "clientMutationId">,
): string {
	return createFiscalCompositeIdempotencyKey(
		randomUUID(),
		buildFiscalReceiptPayloadSignature(payloadWithoutKey),
	);
}

describe("Batch287 CDA branch, Warranty passport conflict/nulls, Recall dedup, KKT RU copy (PG18 + FORCE RLS)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		EGISZ_CLINIC_OID: process.env.EGISZ_CLINIC_OID,
	};

	let app: FastifyInstance;
	let clinicTokenA = "";
	let doctorStaffTokenA = "";
	let clinicTokenB = "";
	let doctorStaffTokenB = "";

	function authHeaders(
		clinicToken: string,
		staffToken: string,
		extra: Record<string, string> = {},
	) {
		return {
			"content-type": "application/json",
			"idempotency-key": randomUUID(),
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			...extra,
		};
	}

	function captureWsBroadcasts() {
		const events: Array<{ organizationId: string; message: object }> = [];
		const original = wsBroker.broadcastToOrganization.bind(wsBroker);
		wsBroker.broadcastToOrganization = (organizationId, message, branchId) => {
			events.push({ organizationId, message });
			original(organizationId, message, branchId);
		};
		return {
			events,
			restore: () => {
				wsBroker.broadcastToOrganization = original;
			},
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.EGISZ_CLINIC_OID = "1.2.643.5.1.13.13.12.2.77099287";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Б287 Два Филиала",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values([
				{
					id: CLINIC_1,
					organizationId: ORG_A,
					name: "Филиал Основной Б287",
					address: "г. Самара, ул. Основная Б287, д. 10",
					phone: "+78462870001",
					timezone: "Europe/Samara",
					createdAt: new Date("2026-01-01T08:00:00Z"),
				},
				{
					id: CLINIC_2,
					organizationId: ORG_A,
					name: "Филиал Второй Б287",
					address: "г. Самара, ул. Вторая Б287, д. 25",
					phone: "+78462870002",
					timezone: "Europe/Samara",
					createdAt: new Date("2026-02-01T08:00:00Z"),
				},
			]);
			await tx.insert(chairs).values({
				id: CHAIR_2,
				organizationId: ORG_A,
				clinicId: CLINIC_2,
				name: "Кресло Б287 Филиал 2",
				isActive: true,
			});
			await ensureOrganizationCashBoxes(tx, ORG_A);
			await tx.insert(users).values({
				id: DOCTOR_A,
				organizationId: ORG_A,
				fullName: "Врач Тестовый Б287",
				role: "doctor",
				snils: "112-233-445 95",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values([
				{
					id: PATIENT_A1,
					organizationId: ORG_A,
					fullName: "Пациентов Иван Петрович",
					birthDate: "1988-04-12",
					administrativeProfile: { snils: "112-233-445 95", gender: "male" },
				},
				{
					id: PATIENT_A2,
					organizationId: ORG_A,
					fullName: "Соколова Анна Сергеевна",
					birthDate: "1992-07-19",
					administrativeProfile: { snils: "112-233-445 95", gender: "female" },
				},
			]);
			await tx.insert(appointments).values({
				id: APPT_BRANCH_2,
				organizationId: ORG_A,
				patientId: PATIENT_A1,
				doctorUserId: DOCTOR_A,
				chairId: CHAIR_2,
				startsAt: new Date("2026-12-22T10:00:00Z"),
				endsAt: new Date("2026-12-22T10:30:00Z"),
				status: "completed",
			});
			await tx.insert(visits).values([
				{
					id: VISIT_NO_APPT,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					status: "signed",
					diagnosis: "K02.1",
				},
				{
					id: VISIT_BRANCH_2,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					appointmentId: APPT_BRANCH_2,
					status: "signed",
					diagnosis: "K02.1",
				},
			]);
			await tx.insert(visitDiaries).values([
				{
					visitId: VISIT_NO_APPT,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					doctorId: DOCTOR_A,
					anamnesis: "Жалобы на чувствительность",
					statusLocalis: "Кариозная полость зуба 16",
					treatmentDescription: "Пломбирование зуба 16",
					diagnosisIcd10: "K02.1",
					diagnosisTooth: "16",
					isLocked: true,
					lockedAt: new Date("2026-12-22T09:00:00Z"),
					lockedByUserId: DOCTOR_A,
				},
				{
					visitId: VISIT_BRANCH_2,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					doctorId: DOCTOR_A,
					anamnesis: "Жалобы на боль от холодного",
					statusLocalis: "Кариозная полость зуба 26",
					treatmentDescription: "Пломбирование зуба 26",
					diagnosisIcd10: "K02.1",
					diagnosisTooth: "26",
					isLocked: true,
					lockedAt: new Date("2026-12-22T10:30:00Z"),
					lockedByUserId: DOCTOR_A,
				},
			]);

			const completedDate = new Date("2026-12-20T12:00:00Z");
			await tx.insert(labOrders).values([
				{
					id: LAB_SHARED_P1,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2026-B287SH",
					secureToken: `tok-${LAB_SHARED_P1}`,
					toothFdi: "16",
					material: "ZrO2",
					colorVita: "A2",
					status: "completed",
					isLockedInstalled: true,
					completedAt: completedDate,
				},
				{
					id: LAB_SHARED_P2,
					organizationId: ORG_A,
					patientId: PATIENT_A2,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2026-B287SH",
					secureToken: `tok-${LAB_SHARED_P2}`,
					toothFdi: "26",
					material: "E.max",
					colorVita: "A1",
					status: "completed",
					isLockedInstalled: true,
					completedAt: completedDate,
				},
				{
					id: LAB_OWN_P2,
					organizationId: ORG_A,
					patientId: PATIENT_A2,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2026-B287OWN",
					secureToken: `tok-${LAB_OWN_P2}`,
					toothFdi: "36",
					material: "ZrO2",
					colorVita: "B1",
					status: "completed",
					isLockedInstalled: true,
					completedAt: completedDate,
				},
				{
					id: LAB_RACE_P1,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2026-B287RC",
					secureToken: `tok-${LAB_RACE_P1}`,
					toothFdi: "14",
					material: "ZrO2",
					colorVita: "A2",
					status: "completed",
					isLockedInstalled: true,
					completedAt: completedDate,
				},
				{
					id: LAB_RACE_P2,
					organizationId: ORG_A,
					patientId: PATIENT_A2,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2026-B287RC",
					secureToken: `tok-${LAB_RACE_P2}`,
					toothFdi: "24",
					material: "ZrO2",
					colorVita: "A3",
					status: "completed",
					isLockedInstalled: true,
					completedAt: completedDate,
				},
				{
					id: LAB_READ_EMPTY,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2026-B287RE",
					secureToken: `tok-${LAB_READ_EMPTY}`,
					toothFdi: "15",
					material: null,
					colorVita: null,
					status: "completed",
					completedAt: completedDate,
				},
				{
					id: LAB_READ_EMPTY_WITH_ITEMS,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2026-B287RI",
					secureToken: `tok-${LAB_READ_EMPTY_WITH_ITEMS}`,
					toothFdi: "25",
					material: null,
					colorVita: null,
					status: "completed",
					completedAt: completedDate,
				},
				{
					id: LAB_READ_FILLED,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2026-B287RF",
					secureToken: `tok-${LAB_READ_FILLED}`,
					toothFdi: "35",
					material: "Диоксид циркония Multi-Layer",
					colorVita: "B1",
					status: "completed",
					completedAt: completedDate,
				},
				{
					id: LAB_MARK_OK_NO_ITEMS,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2026-B287MN",
					secureToken: `tok-${LAB_MARK_OK_NO_ITEMS}`,
					toothFdi: "46",
					material: "ZrO2",
					colorVita: "A2",
					status: "ready_in_clinic",
				},
				{
					id: LAB_MARK_OK_WITH_ITEMS,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2026-B287MI",
					secureToken: `tok-${LAB_MARK_OK_WITH_ITEMS}`,
					toothFdi: "47",
					material: "E.max",
					colorVita: "A1",
					status: "ready_in_clinic",
				},
				{
					id: LAB_MARK_CONFLICT_P2,
					organizationId: ORG_A,
					patientId: PATIENT_A2,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2026-B287MN",
					secureToken: `tok-${LAB_MARK_CONFLICT_P2}`,
					toothFdi: "37",
					material: "ZrO2",
					colorVita: "A3",
					status: "ready_in_clinic",
				},
			]);

			await tx.insert(labItems).values([
				{
					organizationId: ORG_A,
					labOrderId: LAB_READ_EMPTY_WITH_ITEMS,
					toothFdi: 25,
					restorationType: "crown_monolithic",
					material: "   ",
					shadeFinal: "  ",
				},
				{
					organizationId: ORG_A,
					labOrderId: LAB_MARK_OK_WITH_ITEMS,
					toothFdi: 47,
					restorationType: "crown_monolithic",
					material: "E.max",
					shadeFinal: "A1",
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Чужая Клиника Б287",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B,
				organizationId: ORG_B,
				name: "Чужой Филиал Б287",
				address: "г. Казань, ул. Чужая, д. 9",
				phone: "+78432870009",
			});
			await tx.insert(users).values({
				id: DOCTOR_B,
				organizationId: ORG_B,
				fullName: "Чужой Врач Б287",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_B,
				organizationId: ORG_B,
				fullName: "Чужой Пациент Б287",
			});
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A, clinicId: CLINIC_1, type: "clinic" }, secret, 3600);
		clinicTokenB = signToken({ organizationId: ORG_B, clinicId: CLINIC_B, type: "clinic" }, secret, 3600);
		doctorStaffTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: DOCTOR_A,
					fullName: "Врач Тестовый Б287",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				ttlSeconds: 3600,
			})
		).staffToken;
		doctorStaffTokenB = (
			await issueStaffSession({
				organizationId: ORG_B,
				user: {
					id: DOCTOR_B,
					fullName: "Чужой Врач Б287",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				ttlSeconds: 3600,
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		await registerEgiszModularRoutes(app);
		await registerLabPipelineRoutes(app);
		await registerLabPaymentRoutes(app);
		await app.register(registerWarrantyRoutes);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache();
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
	});

	it("1. visitCdaExport resolves branch clinic from appointment.chairId and falls back deterministically by createdAt ASC, id ASC", async () => {
		const resFallback = await app.inject({
			method: "GET",
			url: `/api/egisz/visits/${VISIT_NO_APPT}/cda`,
			headers: authHeaders(clinicTokenA, doctorStaffTokenA),
		});
		assert.equal(resFallback.statusCode, 200, resFallback.body);
		assert.ok(resFallback.body.includes("г. Самара, ул. Основная Б287, д. 10"), "Expected primary clinic address");
		assert.ok(resFallback.body.includes("+78462870001"), "Expected primary clinic phone");

		const resBranch2 = await app.inject({
			method: "GET",
			url: `/api/egisz/visits/${VISIT_BRANCH_2}/cda`,
			headers: authHeaders(clinicTokenA, doctorStaffTokenA),
		});
		assert.equal(resBranch2.statusCode, 200, resBranch2.body);
		assert.ok(resBranch2.body.includes("г. Самара, ул. Вторая Б287, д. 25"), "Expected branch 2 address");
		assert.ok(resBranch2.body.includes("+78462870002"), "Expected branch 2 phone");
		assert.equal(resBranch2.body.includes("ул. Основная Б287"), false, "Must not pick primary branch when appointment belongs to branch 2");

		// Cross-tenant visit CDA request is rejected
		const resForeign = await app.inject({
			method: "GET",
			url: `/api/egisz/visits/${VISIT_BRANCH_2}/cda`,
			headers: authHeaders(clinicTokenB, doctorStaffTokenB),
		});
		assert.equal(resForeign.statusCode, 404, resForeign.body);
	});

	it("2. warrantyPassportIssueHandler enforces setWhere patientId (409 via throw, ROT-058 safe), GET hides foreign certId, and Promise.all race returns [200, 409]", async () => {
		const p1IssueRes = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_SHARED_P1}/warranty-passport`,
			headers: authHeaders(clinicTokenA, doctorStaffTokenA),
			payload: {},
		});
		assert.equal(p1IssueRes.statusCode, 200, p1IssueRes.body);
		const p1Issue = p1IssueRes.json<{
			hasCertificate: boolean;
			certificateId: string;
			certificateNumber: string;
		}>();
		assert.equal(p1Issue.hasCertificate, true);
		assert.ok(p1Issue.certificateId);

		// Verify GET for patient 2 with identical certificateNumber does NOT leak patient 1's certificateId
		const p2GetRes = await app.inject({
			method: "GET",
			url: `/api/lab/orders/${LAB_SHARED_P2}/warranty-passport`,
			headers: authHeaders(clinicTokenA, doctorStaffTokenA),
		});
		assert.equal(p2GetRes.statusCode, 200, p2GetRes.body);
		const p2Get = p2GetRes.json<{ hasCertificate: boolean; certificateId: string | null }>();
		assert.equal(p2Get.hasCertificate, false);
		assert.equal(p2Get.certificateId, null);

		// Verify POST for patient 2 throws 409 CertificateNumberConflict without overwriting patient 1's row
		const conflictKey = randomUUID();
		const p2IssueRes = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_SHARED_P2}/warranty-passport`,
			headers: authHeaders(clinicTokenA, doctorStaffTokenA, {
				"idempotency-key": conflictKey,
			}),
			payload: {},
		});
		assert.equal(p2IssueRes.statusCode, 409, p2IssueRes.body);
		assert.equal(p2IssueRes.json<{ error?: string }>().error, "CertificateNumberConflict");

		await withFixtureTenant(ORG_A, async (tx) => {
			const [stored] = await tx
				.select()
				.from(warrantyCertificates)
				.where(eq(warrantyCertificates.id, p1Issue.certificateId));
			assert.ok(stored);
			assert.equal(stored.patientId, PATIENT_A1);
			assert.equal(stored.certificateNumber, p1Issue.certificateNumber);
			assert.ok(Array.isArray(stored.itemsJson));
			assert.equal(Reflect.get(stored.itemsJson[0] ?? {}, "cementationProtocol"), null);
		});

		// ROT-058: thrown 409 must not poison conflictKey
		const retryRes = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_OWN_P2}/warranty-passport`,
			headers: authHeaders(clinicTokenA, doctorStaffTokenA, {
				"idempotency-key": conflictKey,
			}),
			payload: {},
		});
		assert.equal(retryRes.statusCode, 200, `ROT-058 retry failed: ${retryRes.body}`);

		// Promise.all race between two different patients with identical orderNumber
		const [race1, race2] = await Promise.all([
			app.inject({
				method: "POST",
				url: `/api/lab/orders/${LAB_RACE_P1}/warranty-passport`,
				headers: authHeaders(clinicTokenA, doctorStaffTokenA),
				payload: {},
			}),
			app.inject({
				method: "POST",
				url: `/api/lab/orders/${LAB_RACE_P2}/warranty-passport`,
				headers: authHeaders(clinicTokenA, doctorStaffTokenA),
				payload: {},
			}),
		]);
		const statuses = [race1.statusCode, race2.statusCode].sort((a, b) => a - b);
		assert.deepEqual(statuses, [200, 409], `Expected [200, 409], got [${race1.statusCode}, ${race2.statusCode}]`);
		const winnerPatientId = race1.statusCode === 200 ? PATIENT_A1 : PATIENT_A2;
		const loserRes = race1.statusCode === 409 ? race1 : race2;
		assert.equal(loserRes.json<{ error?: string }>().error, "CertificateNumberConflict");

		const raceCertNum = `WP-${ORG_A.replace(/-/g, "").slice(0, 6).toUpperCase()}-ЛО-2026-B287RC`;
		await withFixtureTenant(ORG_A, async (tx) => {
			const rows = await tx
				.select()
				.from(warrantyCertificates)
				.where(
					and(
						eq(warrantyCertificates.organizationId, ORG_A),
						eq(warrantyCertificates.certificateNumber, raceCertNum),
					),
				);
			assert.equal(rows.length, 1);
			assert.equal(rows[0]?.patientId, winnerPatientId);
		});
	});

	it("3. Phantom defaults removed (null when absent/whitespace, trimmed verbatim when explicit) across create, read, passport, and mark-installed", async () => {
		// 3a. createCertificateRoute: omitted, whitespace-only, explicit JSON null, and explicit values
		const createRes = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: authHeaders(clinicTokenA, doctorStaffTokenA),
			payload: {
				certificateNumber: "WAR-B287-NULLS-01",
				patientId: PATIENT_A1,
				warrantyMonths: 24,
				serviceLifeMonths: 60,
				status: "active",
				integritySha256: "d".repeat(64),
				items: [
					{ name: "Коронка из диоксида циркония", toothNumber: 16, category: "orthopedics" },
					{
						name: "Пломба светоотверждаемая",
						toothNumber: 26,
						category: "therapy",
						material: "   ",
						shade: "  ",
						cementationProtocol: "   ",
					},
					{
						name: "Винир",
						toothNumber: 11,
						category: "orthopedics",
						material: null,
						shade: null,
						cementationProtocol: null,
					},
					{
						name: "Коронка E.max",
						toothNumber: 21,
						category: "orthopedics",
						material: "  E.max Press  ",
						shade: "  A2  ",
						cementationProtocol: "  Variolink Esthetic DC  ",
					},
				],
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const itemsJson = createRes.json<{ certificate: { itemsJson: Array<Record<string, unknown>> } }>().certificate.itemsJson;
		for (const idx of [0, 1, 2]) {
			const item = itemsJson[idx];
			assert.ok(item);
			assert.equal(item.material, null, `item[${idx}].material`);
			assert.equal(item.materialName, null, `item[${idx}].materialName`);
			assert.equal(item.color, null, `item[${idx}].color`);
			assert.equal(item.shade, null, `item[${idx}].shade`);
			assert.equal(item.vitaShade, null, `item[${idx}].vitaShade`);
			assert.equal(item.cementationProtocol, null, `item[${idx}].cementationProtocol`);
		}
		assert.equal(itemsJson[3]?.material, "E.max Press");
		assert.equal(itemsJson[3]?.materialName, "E.max Press");
		assert.equal(itemsJson[3]?.shade, "A2");
		assert.equal(itemsJson[3]?.vitaShade, "A2");
		assert.equal(itemsJson[3]?.cementationProtocol, "Variolink Esthetic DC");

		// 3b. readCertificateRoutes public fallback (no items, whitespace items, explicit values)
		const emptyRead = await app.inject({ method: "GET", url: `/api/public/warranty/${LAB_READ_EMPTY}` });
		assert.equal(emptyRead.statusCode, 200, emptyRead.body);
		const emptyReadItem = emptyRead.json<{ certificate: { items: Array<Record<string, unknown>> } }>().certificate.items[0];
		assert.equal(emptyReadItem?.materialName, null);
		assert.equal(emptyReadItem?.vitaShade, null);

		const wsRead = await app.inject({ method: "GET", url: `/api/public/warranty/${LAB_READ_EMPTY_WITH_ITEMS}` });
		assert.equal(wsRead.statusCode, 200, wsRead.body);
		const wsReadItem = wsRead.json<{ certificate: { items: Array<Record<string, unknown>> } }>().certificate.items[0];
		assert.equal(wsReadItem?.materialName, null);
		assert.equal(wsReadItem?.vitaShade, null);

		const filledRead = await app.inject({ method: "GET", url: `/api/public/warranty/${LAB_READ_FILLED}` });
		assert.equal(filledRead.statusCode, 200, filledRead.body);
		const filledReadItem = filledRead.json<{ certificate: { items: Array<Record<string, unknown>> } }>().certificate.items[0];
		assert.equal(filledReadItem?.materialName, "Диоксид циркония Multi-Layer");
		assert.equal(filledReadItem?.vitaShade, "B1");

		// 3c. warrantyPassportHandler snapshot (both empty items & lab_items)
		await withFixtureTenant(ORG_A, async (tx) => {
			const snapNoItems = await buildWarrantyPassportSnapshotInTx(tx, ORG_A, LAB_READ_EMPTY);
			assert.equal(snapNoItems.kind, "ok");
			assert.equal(snapNoItems.itemsPayload[0]?.cementationProtocol, null);

			const snapWithItems = await buildWarrantyPassportSnapshotInTx(tx, ORG_A, LAB_READ_EMPTY_WITH_ITEMS);
			assert.equal(snapWithItems.kind, "ok");
			assert.equal(snapWithItems.itemsPayload[0]?.cementationProtocol, null);
		});

		// 3d. labOrderMarkInstalledDb: cementationProtocol is null + setWhere prevents cross-patient overwrite & rolls back lock
		const markNoItemsRes = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_MARK_OK_NO_ITEMS}/mark-installed`,
			headers: authHeaders(clinicTokenA, doctorStaffTokenA),
			payload: {},
		});
		assert.equal(markNoItemsRes.statusCode, 200, markNoItemsRes.body);

		const markWithItemsRes = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_MARK_OK_WITH_ITEMS}/mark-installed`,
			headers: authHeaders(clinicTokenA, doctorStaffTokenA),
			payload: {},
		});
		assert.equal(markWithItemsRes.statusCode, 200, markWithItemsRes.body);

		const conflictMarkRes = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_MARK_CONFLICT_P2}/mark-installed`,
			headers: authHeaders(clinicTokenA, doctorStaffTokenA),
			payload: {},
		});
		assert.equal(conflictMarkRes.statusCode, 409, conflictMarkRes.body);
		assert.equal(conflictMarkRes.json<{ error?: string }>().error, "CertificateNumberConflict");

		const orgHash = ORG_A.replace(/-/g, "").slice(0, 6).toUpperCase();
		await withFixtureTenant(ORG_A, async (tx) => {
			for (const ordNum of ["ЛО-2026-B287MN", "ЛО-2026-B287MI"]) {
				const [cert] = await tx
					.select()
					.from(warrantyCertificates)
					.where(
						and(
							eq(warrantyCertificates.organizationId, ORG_A),
							eq(warrantyCertificates.certificateNumber, `WP-${orgHash}-${ordNum}`),
						),
					);
				assert.ok(cert);
				assert.equal(cert.patientId, PATIENT_A1);
				assert.ok(Array.isArray(cert.itemsJson));
				assert.equal(Reflect.get(cert.itemsJson[0] ?? {}, "cementationProtocol"), null);
			}
			// Conflict rollback: LAB_MARK_CONFLICT_P2 must remain unlocked
			const [orderP2] = await tx
				.select({ isLockedInstalled: labOrders.isLockedInstalled })
				.from(labOrders)
				.where(eq(labOrders.id, LAB_MARK_CONFLICT_P2));
			assert.equal(orderP2?.isLockedInstalled, false);
		});
	});

	it("4. Repeated warranty certificate updates for same patient deduplicate patient_recalls and preserve completed recalls", async () => {
		const certNumber = "WAR-B287-RECALL-DEDUP";
		const recallDate1 = "2027-06-01T09:00:00.000Z";
		const recallDate2 = "2027-07-15T09:00:00.000Z";
		const recallDate3 = "2027-09-01T09:00:00.000Z";

		const firstRes = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: authHeaders(clinicTokenA, doctorStaffTokenA),
			payload: {
				certificateNumber: certNumber,
				patientId: PATIENT_A2,
				warrantyMonths: 24,
				serviceLifeMonths: 60,
				status: "active",
				nextRecallDate: recallDate1,
				integritySha256: "e".repeat(64),
				items: [{ name: "Пломба зуба 36", toothNumber: 36, category: "therapy" }],
			},
		});
		assert.equal(firstRes.statusCode, 201, firstRes.body);
		const certId = firstRes.json<{ certificate: { id: string }; recall: { id: string } }>().certificate.id;
		const recallId = firstRes.json<{ recall: { id: string } }>().recall.id;

		// Sequential update + concurrent Promise.all updates for the same patient
		const secondRes = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: authHeaders(clinicTokenA, doctorStaffTokenA),
			payload: {
				certificateNumber: certNumber,
				patientId: PATIENT_A2,
				warrantyMonths: 36,
				serviceLifeMonths: 72,
				status: "active",
				nextRecallDate: recallDate2,
				integritySha256: "f".repeat(64),
				items: [{ name: "Пломба зуба 36 (обновлено)", toothNumber: 36, category: "therapy" }],
			},
		});
		assert.equal(secondRes.statusCode, 201, secondRes.body);
		assert.equal(secondRes.json<{ recall: { id: string } }>().recall.id, recallId);

		const [par1, par2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/warranty/certificates",
				headers: authHeaders(clinicTokenA, doctorStaffTokenA),
				payload: {
					certificateNumber: certNumber,
					patientId: PATIENT_A2,
					warrantyMonths: 36,
					serviceLifeMonths: 72,
					status: "active",
					nextRecallDate: recallDate2,
					integritySha256: "f".repeat(64),
					items: [{ name: "Пломба зуба 36 (параллель 1)", toothNumber: 36, category: "therapy" }],
				},
			}),
			app.inject({
				method: "POST",
				url: "/api/warranty/certificates",
				headers: authHeaders(clinicTokenA, doctorStaffTokenA),
				payload: {
					certificateNumber: certNumber,
					patientId: PATIENT_A2,
					warrantyMonths: 36,
					serviceLifeMonths: 72,
					status: "active",
					nextRecallDate: recallDate2,
					integritySha256: "f".repeat(64),
					items: [{ name: "Пломба зуба 36 (параллель 2)", toothNumber: 36, category: "therapy" }],
				},
			}),
		]);
		assert.equal(par1.statusCode, 201);
		assert.equal(par2.statusCode, 201);

		await withFixtureTenant(ORG_A, async (tx) => {
			const recalls = await tx
				.select()
				.from(patientRecalls)
				.where(
					and(
						eq(patientRecalls.organizationId, ORG_A),
						eq(patientRecalls.patientId, PATIENT_A2),
						eq(patientRecalls.warrantyCertificateId, certId),
					),
				);
			assert.equal(recalls.length, 1, "Must keep exactly 1 recall across repeated & concurrent updates");
			assert.equal(recalls[0]?.dueDate.toISOString(), recallDate2);

			const cycles = await tx
				.select()
				.from(warrantyCheckupCycles)
				.where(
					and(
						eq(warrantyCheckupCycles.organizationId, ORG_A),
						eq(warrantyCheckupCycles.warrantyCertificateId, certId),
					),
				);
			assert.equal(cycles.length, 1, "Must keep exactly 1 checkup cycle");
			const expectedStart = new Date(new Date(recallDate2).getTime() - 14 * 24 * 3600_000).toISOString();
			assert.equal(cycles[0]?.windowStartDate.toISOString(), expectedStart, "Scheduled cycle window must sync with updated recall date");
		});

		// Mark recall completed -> repeated update must NOT overwrite it or insert a duplicate
		const completedAt = new Date("2027-07-14T11:00:00.000Z");
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(patientRecalls)
				.set({ status: "completed", completedAt, updatedAt: completedAt })
				.where(eq(patientRecalls.id, recallId));
		});

		const ws = captureWsBroadcasts();
		let afterCompletedRes;
		try {
			afterCompletedRes = await app.inject({
				method: "POST",
				url: "/api/warranty/certificates",
				headers: authHeaders(clinicTokenA, doctorStaffTokenA),
				payload: {
					certificateNumber: certNumber,
					patientId: PATIENT_A2,
					warrantyMonths: 48,
					serviceLifeMonths: 84,
					status: "active",
					nextRecallDate: recallDate3,
					integritySha256: "9".repeat(64),
					items: [{ name: "Пломба зуба 36 (после осмотра)", toothNumber: 36, category: "therapy" }],
				},
			});
		} finally {
			ws.restore();
		}
		assert.equal(afterCompletedRes.statusCode, 201, afterCompletedRes.body);
		assert.equal(afterCompletedRes.json<{ recall: unknown }>().recall, null);
		assert.equal(ws.events.length, 0, "Must not broadcast pending recall update when recall is already completed");

		await withFixtureTenant(ORG_A, async (tx) => {
			const recalls = await tx
				.select()
				.from(patientRecalls)
				.where(
					and(
						eq(patientRecalls.organizationId, ORG_A),
						eq(patientRecalls.patientId, PATIENT_A2),
						eq(patientRecalls.warrantyCertificateId, certId),
					),
				);
			assert.equal(recalls.length, 1);
			assert.equal(recalls[0]?.status, "completed");
			assert.equal(recalls[0]?.completedAt?.toISOString(), completedAt.toISOString());
			assert.equal(recalls[0]?.dueDate.toISOString(), recallDate2);
		});

		// FORCE RLS verification for ORG_B
		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_B,
				selectTables: ["warranty_certificates", "patient_recalls", "warranty_checkup_cycles"],
			},
			async (tx) => {
				assert.equal(
					(await tx.select({ id: warrantyCertificates.id }).from(warrantyCertificates).where(eq(warrantyCertificates.organizationId, ORG_A))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: patientRecalls.id }).from(patientRecalls).where(eq(patientRecalls.organizationId, ORG_A))).length,
					0,
				);
				assert.equal(
					(await tx.select({ id: warrantyCheckupCycles.id }).from(warrantyCheckupCycles).where(eq(warrantyCheckupCycles.organizationId, ORG_A))).length,
					0,
				);
			},
		);
	});

	it("5. receiptKktSender hardware_offline fallback returns Russian clinical copy on initial call and replay", async () => {
		const basePayload = makeBaseReceiptPayload();
		const mutFallback = makeCompositeMutationId(basePayload);
		const payloadFallback: CreateFiscalReceiptPayloadOutput = {
			...basePayload,
			clientMutationId: mutFallback,
		};
		const compiledFallback = FiscalReceiptFactory.buildFfd12Receipt(payloadFallback);

		await withFixtureTenant(ORG_A, async (tx) => {
			const queueRow = await bufferPendingFiscalReceipt(tx, ORG_A, payloadFallback, compiledFallback);
			const first = await finalizeKktPrintAndBuffer(
				tx,
				ORG_A,
				queueRow.id,
				payloadFallback,
				compiledFallback,
				{
					status: "hardware_offline",
					errorMessage: undefined,
					ofdVerificationUrl: undefined,
					receiptIssuedAt: "2026-12-30T11:00:00.000Z",
				},
				{ timeZone: "Europe/Samara" },
			);
			const replay = await checkExistingIdempotentReceipt(tx, ORG_A, mutFallback, payloadFallback);
			assert.equal(first.hardwareWarning, EXPECTED_KKT_OFFLINE_MSG);
			assert.equal(String(first.hardwareWarning).includes("KKT hardware offline"), false);
			assert.equal(replay.isReplayed, true);
			assert.equal(replay.responseData?.hardwareWarning, EXPECTED_KKT_OFFLINE_MSG);

			const [stored] = await tx
				.select({ lastError: fiscalReceiptQueue.lastError })
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.id, queueRow.id));
			assert.equal(stored?.lastError, EXPECTED_KKT_OFFLINE_MSG);
		});

		// Explicit driver errorMessage is preserved verbatim
		const mutExplicit = makeCompositeMutationId(basePayload);
		const payloadExplicit: CreateFiscalReceiptPayloadOutput = {
			...basePayload,
			clientMutationId: mutExplicit,
		};
		const compiledExplicit = FiscalReceiptFactory.buildFfd12Receipt(payloadExplicit);
		await withFixtureTenant(ORG_A, async (tx) => {
			const queueRow = await bufferPendingFiscalReceipt(tx, ORG_A, payloadExplicit, compiledExplicit);
			const first = await finalizeKktPrintAndBuffer(
				tx,
				ORG_A,
				queueRow.id,
				payloadExplicit,
				compiledExplicit,
				{
					status: "hardware_offline",
					errorMessage: "Ошибка связи с фискальным накопителем",
					ofdVerificationUrl: "",
					receiptIssuedAt: "2026-12-30T11:05:00.000Z",
				},
				{ timeZone: "Europe/Samara" },
			);
			assert.equal(first.hardwareWarning, "Ошибка связи с фискальным накопителем");
		});
	});
});
