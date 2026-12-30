/**
 * Batch273 6G PG18 Regression Suite:
 * 1. egiszRoutes:
 *    - GET /api/integrations/egisz-blank-permissions never picks arbitrary/inactive/non-medical/receptionist `users LIMIT 1`;
 *      returns [] with 0 inserts when no eligible active doctor exists; picks head_doctor > doctor > clinical owner deterministically.
 *    - resolveVisitClinicContactInTx prefers appointment.chairId -> chairs.clinicId and falls back deterministically to createdAt ASC, id ASC.
 * 2. warranty/createCertificateRoute:
 *    - Same certificateNumber on same patient updates in place (201).
 *    - Same certificateNumber on DIFFERENT patient in same org throws 409 CertificateNumberConflict, preserves original row,
 *      fires 0 recalls/cycles/WS broadcasts, and does NOT poison idempotency_keys (ROT-058).
 * 3. dicomweb/modules/dicomwebRegistration:
 *    - 403/503 messages no longer mention obsolete admin secret; clearly instruct clinical staff login.
 *    - Non-clinical role gets clean 403 PermissionDenied; active doctor passes auth (200).
 * 4. fiscal/receiptRoutes/receiptKktSender:
 *    - First call (`finalizeKktPrintAndBuffer`) and replay (`checkExistingIdempotentReceipt`) agree on
 *      `ofdVerificationUrl` (`""` when empty) and `hardwareWarning` (`string | null`, never `undefined`).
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
	egiszBlankPermissions,
	fiscalReceiptQueue,
	organizations,
	patientRecalls,
	patients,
	users,
	visits,
	warrantyCertificates,
	warrantyCheckupCycles,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { registerDicomwebRoutes } from "../../routes/dicomweb/modules/dicomwebRegistration.js";
import {
	registerEgiszModularRoutes,
	resolveVisitClinicContactInTx,
} from "../../routes/egiszModules/egiszRoutes.js";
import { buildWarrantyZeroActPayload } from "../../routes/fiscal/receiptRoutes/receiptFfdValidator.js";
import {
	bufferPendingFiscalReceipt,
	checkExistingIdempotentReceipt,
	finalizeKktPrintAndBuffer,
} from "../../routes/fiscal/receiptRoutes/receiptKktSender.js";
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
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch273_${randomBytes(4).toString("hex")}`;
const ORG_EMPTY_DOCS = fixtureUuid(NS, 1);
const ORG_MIXED = fixtureUuid(NS, 2);
const ORG_B = fixtureUuid(NS, 3);

const CLINIC_1 = fixtureUuid(NS, 10);
const CLINIC_2 = fixtureUuid(NS, 11);
const CHAIR_2 = fixtureUuid(NS, 12);
const CLINIC_B = fixtureUuid(NS, 13);

const EMPTY_OWNER_NON_MED = fixtureUuid(NS, 20);
const EMPTY_RECEPTIONIST = fixtureUuid(NS, 21);
const EMPTY_INACTIVE_DOCTOR = fixtureUuid(NS, 22);
const EMPTY_DOCTOR_NON_MED = fixtureUuid(NS, 23);

const MIXED_RECEPTIONIST = fixtureUuid(NS, 30);
const MIXED_INACTIVE_DOCTOR = fixtureUuid(NS, 31);
const MIXED_OWNER_NON_MED = fixtureUuid(NS, 32);
const MIXED_DOCTOR = fixtureUuid(NS, 33);
const MIXED_HEAD_DOCTOR = fixtureUuid(NS, 34);
const MIXED_MARKETER = fixtureUuid(NS, 35);

const PATIENT_A1 = fixtureUuid(NS, 40);
const PATIENT_A2 = fixtureUuid(NS, 41);
const PATIENT_B = fixtureUuid(NS, 42);

const APPT_BRANCH_2 = fixtureUuid(NS, 50);
const VISIT_NO_APPT = fixtureUuid(NS, 51);
const VISIT_BRANCH_2 = fixtureUuid(NS, 52);

const TEST_SECRET = "batch273-test-secret-key-32chars!".padEnd(48, "k");

function makeReceiptPayload(mutationId: string): CreateFiscalReceiptPayloadOutput {
	return {
		patientId: PATIENT_A1,
		operationType: "income",
		taxationSystem: "usn_income",
		customerContact: "+79000000273",
		cashierFullName: "Тестовый Кассир",
		totalKopecks: 150000,
		cashKopecks: 150000,
		electronicCardKopecks: 0,
		sbpKopecks: 0,
		prepaidKopecks: 0,
		clientMutationId: mutationId,
		isCorrection: false,
		addendumConfirmed: false,
		items: [
			{
				name: "Консультация",
				priceKopecks: 150000,
				quantity: 1,
				amountKopecks: 150000,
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

function makeCompositeMutationId(payloadWithoutKey: Omit<CreateFiscalReceiptPayloadOutput, "clientMutationId">): string {
	const sig = buildFiscalReceiptPayloadSignature(payloadWithoutKey);
	return createFiscalCompositeIdempotencyKey(randomUUID(), sig);
}

describe("Batch273 EGISZ limit(1), Warranty onConflict, DICOM message, KKT empty contract (PG18 + FORCE RLS)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};

	let app: FastifyInstance;
	let clinicTokenEmpty = "";
	let ownerEmptyStaffToken = "";
	let clinicTokenMixed = "";
	let doctorMixedStaffToken = "";
	let headDoctorMixedStaffToken = "";
	let marketerMixedStaffToken = "";
	let clinicTokenB = "";
	let sharedCertId = "";

	function headers(clinicToken: string, staffToken?: string, extra: Record<string, string> = {}) {
		return {
			"content-type": "application/json",
			"idempotency-key": randomUUID(),
			[CLINIC_TOKEN_HEADER]: clinicToken,
			...(staffToken ? { [STAFF_TOKEN_HEADER]: staffToken } : {}),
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
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_EMPTY_DOCS, ORG_MIXED, ORG_B]);

		// Org with ZERO eligible active clinical doctors (only non-med owner, receptionist with default isMedicalWorker=true, inactive doc, non-med doc)
		await withFixtureTenant(ORG_EMPTY_DOCS, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_EMPTY_DOCS,
				name: "Клиника Без Врачей Б273",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values([
				{
					id: EMPTY_OWNER_NON_MED,
					organizationId: ORG_EMPTY_DOCS,
					fullName: "Владелец Без Меддопуска",
					role: "owner",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
					isActive: true,
					createdAt: new Date("2026-01-01T08:00:00Z"),
				},
				{
					id: EMPTY_RECEPTIONIST,
					organizationId: ORG_EMPTY_DOCS,
					fullName: "Регистратор С Дефолтом",
					role: "receptionist",
					isMedicalWorker: true,
					canSignMedicalRecords: false,
					isActive: true,
					createdAt: new Date("2026-01-01T09:00:00Z"),
				},
				{
					id: EMPTY_INACTIVE_DOCTOR,
					organizationId: ORG_EMPTY_DOCS,
					fullName: "Уволенный Врач",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: false,
					createdAt: new Date("2026-01-01T10:00:00Z"),
				},
				{
					id: EMPTY_DOCTOR_NON_MED,
					organizationId: ORG_EMPTY_DOCS,
					fullName: "Немедик С Ролью Врача",
					role: "doctor",
					isMedicalWorker: false,
					canSignMedicalRecords: true,
					isActive: true,
					createdAt: new Date("2026-01-01T11:00:00Z"),
				},
			]);
		});

		// Org with 2 branches and mixed staff
		await withFixtureTenant(ORG_MIXED, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MIXED,
				name: "Клиника Два Филиала Б273",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values([
				{
					id: CLINIC_1,
					organizationId: ORG_MIXED,
					name: "Первый Филиал Б273",
					address: "г. Самара, ул. Первая, д. 1",
					phone: "+78460000001",
					timezone: "Europe/Samara",
					createdAt: new Date("2026-01-01T08:00:00Z"),
				},
				{
					id: CLINIC_2,
					organizationId: ORG_MIXED,
					name: "Второй Филиал Б273",
					address: "г. Самара, ул. Вторая, д. 2",
					phone: "+78460000002",
					timezone: "Europe/Samara",
					createdAt: new Date("2026-02-01T08:00:00Z"),
				},
			]);
			await tx.insert(chairs).values({
				id: CHAIR_2,
				organizationId: ORG_MIXED,
				clinicId: CLINIC_2,
				name: "Кресло Филиала 2",
				isActive: true,
			});
			await ensureOrganizationCashBoxes(tx, ORG_MIXED);
			await tx.insert(users).values([
				{
					id: MIXED_RECEPTIONIST,
					organizationId: ORG_MIXED,
					fullName: "Регистратор Смешанный",
					role: "receptionist",
					isMedicalWorker: true,
					canSignMedicalRecords: false,
					isActive: true,
					createdAt: new Date("2026-01-01T07:00:00Z"),
				},
				{
					id: MIXED_INACTIVE_DOCTOR,
					organizationId: ORG_MIXED,
					fullName: "Уволенный Врач Смешанный",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: false,
					createdAt: new Date("2026-01-01T08:00:00Z"),
				},
				{
					id: MIXED_OWNER_NON_MED,
					organizationId: ORG_MIXED,
					fullName: "Немедик Владелец",
					role: "owner",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
					isActive: true,
					createdAt: new Date("2026-01-01T09:00:00Z"),
				},
				{
					id: MIXED_DOCTOR,
					organizationId: ORG_MIXED,
					fullName: "Обычный Врач Б273",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
					createdAt: new Date("2026-01-01T10:00:00Z"),
				},
				{
					id: MIXED_HEAD_DOCTOR,
					organizationId: ORG_MIXED,
					fullName: "Главный Врач Б273",
					role: "head_doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
					createdAt: new Date("2026-03-01T10:00:00Z"),
				},
				{
					id: MIXED_MARKETER,
					organizationId: ORG_MIXED,
					fullName: "Маркетолог Б273",
					role: "marketer",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
					isActive: true,
					createdAt: new Date("2026-01-01T12:00:00Z"),
				},
			]);
			await tx.insert(patients).values([
				{ id: PATIENT_A1, organizationId: ORG_MIXED, fullName: "Пациент Первый Б273" },
				{ id: PATIENT_A2, organizationId: ORG_MIXED, fullName: "Пациент Второй Б273" },
			]);
			await tx.insert(appointments).values({
				id: APPT_BRANCH_2,
				organizationId: ORG_MIXED,
				patientId: PATIENT_A1,
				doctorUserId: MIXED_DOCTOR,
				chairId: CHAIR_2,
				startsAt: new Date("2026-12-20T09:00:00Z"),
				endsAt: new Date("2026-12-20T09:30:00Z"),
				status: "completed",
			});
			await tx.insert(visits).values([
				{ id: VISIT_NO_APPT, organizationId: ORG_MIXED, patientId: PATIENT_A1, status: "draft" },
				{
					id: VISIT_BRANCH_2,
					organizationId: ORG_MIXED,
					patientId: PATIENT_A1,
					appointmentId: APPT_BRANCH_2,
					status: "draft",
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Чужая Клиника Б273",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B,
				organizationId: ORG_B,
				name: "Чужой Филиал Б273",
				address: "г. Казань, ул. Чужая, д. 9",
				phone: "+78430000009",
			});
			await tx.insert(patients).values({
				id: PATIENT_B,
				organizationId: ORG_B,
				fullName: "Чужой Пациент Б273",
			});
		});

		const secret = authTokenSecret();
		clinicTokenEmpty = signToken({ organizationId: ORG_EMPTY_DOCS, type: "clinic" }, secret, 3600);
		clinicTokenMixed = signToken({ organizationId: ORG_MIXED, clinicId: CLINIC_1, type: "clinic" }, secret, 3600);
		clinicTokenB = signToken({ organizationId: ORG_B, clinicId: CLINIC_B, type: "clinic" }, secret, 3600);

		ownerEmptyStaffToken = (
			await issueStaffSession({
				organizationId: ORG_EMPTY_DOCS,
				user: {
					id: EMPTY_OWNER_NON_MED,
					fullName: "Владелец Без Меддопуска",
					role: "owner",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				},
				ttlSeconds: 3600,
			})
		).staffToken;
		doctorMixedStaffToken = (
			await issueStaffSession({
				organizationId: ORG_MIXED,
				user: {
					id: MIXED_DOCTOR,
					fullName: "Обычный Врач Б273",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				ttlSeconds: 3600,
			})
		).staffToken;
		headDoctorMixedStaffToken = (
			await issueStaffSession({
				organizationId: ORG_MIXED,
				user: {
					id: MIXED_HEAD_DOCTOR,
					fullName: "Главный Врач Б273",
					role: "head_doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				ttlSeconds: 3600,
			})
		).staffToken;
		marketerMixedStaffToken = (
			await issueStaffSession({
				organizationId: ORG_MIXED,
				user: {
					id: MIXED_MARKETER,
					fullName: "Маркетолог Б273",
					role: "marketer",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				},
				ttlSeconds: 3600,
			})
		).staffToken;

		app = createTenantTestApp();
		await registerEgiszModularRoutes(app);
		await app.register(registerWarrantyRoutes);
		await registerDicomwebRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache();
		await app?.close();
		await purgeFixtureOrganizations([ORG_EMPTY_DOCS, ORG_MIXED, ORG_B]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
	});

	it("1. EGISZ blank permissions returns [] with 0 inserts when no active clinical doctor exists, and seeds head_doctor when mixed staff exist", async () => {
		const emptyRes = await app.inject({
			method: "GET",
			url: "/api/integrations/egisz-blank-permissions",
			headers: headers(clinicTokenEmpty, ownerEmptyStaffToken),
		});
		assert.equal(emptyRes.statusCode, 200, emptyRes.body);
		assert.deepEqual(emptyRes.json(), []);

		await withFixtureTenant(ORG_EMPTY_DOCS, async (tx) => {
			const seeded = await tx
				.select({ id: egiszBlankPermissions.id })
				.from(egiszBlankPermissions)
				.where(eq(egiszBlankPermissions.organizationId, ORG_EMPTY_DOCS));
			assert.equal(seeded.length, 0, "Must not seed defaults against receptionist/inactive/non-med users");
		});

		const mixedRes = await app.inject({
			method: "GET",
			url: "/api/integrations/egisz-blank-permissions",
			headers: headers(clinicTokenMixed),
		});
		assert.equal(mixedRes.statusCode, 200, mixedRes.body);
		const mixedRows = mixedRes.json<Array<{ id: string }>>();
		assert.equal(mixedRows.length, 5);

		await withFixtureTenant(ORG_MIXED, async (tx) => {
			const dbRows = await tx
				.select({ doctorId: egiszBlankPermissions.doctorId })
				.from(egiszBlankPermissions)
				.where(eq(egiszBlankPermissions.organizationId, ORG_MIXED));
			assert.equal(dbRows.length, 5);
			for (const r of dbRows) {
				assert.equal(
					r.doctorId,
					MIXED_HEAD_DOCTOR,
					`Expected head_doctor attribution, got ${r.doctorId}`,
				);
			}
		});

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["egisz_blank_permissions"] },
			async (tx) => {
				const leaked = await tx
					.select({ id: egiszBlankPermissions.id })
					.from(egiszBlankPermissions)
					.where(eq(egiszBlankPermissions.organizationId, ORG_MIXED));
				assert.equal(leaked.length, 0);
			},
		);
	});

	it("2. resolveVisitClinicContactInTx prefers appointment branch clinic and falls back deterministically by createdAt ASC, id ASC", async () => {
		await withFixtureTenant(ORG_MIXED, async (tx) => {
			const fallbackClinic = await resolveVisitClinicContactInTx(tx, ORG_MIXED, null);
			assert.deepEqual(fallbackClinic, {
				address: "г. Самара, ул. Первая, д. 1",
				phone: "+78460000001",
			});

			const branchClinic = await resolveVisitClinicContactInTx(tx, ORG_MIXED, APPT_BRANCH_2);
			assert.deepEqual(branchClinic, {
				address: "г. Самара, ул. Вторая, д. 2",
				phone: "+78460000002",
			});

			// Foreign org appointment must never leak into ORG_MIXED
			const crossOrgClinic = await resolveVisitClinicContactInTx(tx, ORG_B, APPT_BRANCH_2);
			assert.deepEqual(crossOrgClinic, {
				address: "г. Казань, ул. Чужая, д. 9",
				phone: "+78430000009",
			});
		});

		// Verify ORG_EMPTY_DOCS has no clinic row and returns undefined cleanly
		await withFixtureTenant(ORG_EMPTY_DOCS, async (tx) => {
			assert.equal(await resolveVisitClinicContactInTx(tx, ORG_EMPTY_DOCS, null), undefined);
		});
	});

	it("3. Warranty onConflictDoUpdate protects existing certificate belonging to another patient in same org (409 via throw, ROT-058 safe) while allowing same-patient update", async () => {
		const certNumber = "WAR-B273-SHARED-01";
		const createRes = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: headers(clinicTokenMixed, doctorMixedStaffToken),
			payload: {
				certificateNumber: certNumber,
				patientId: PATIENT_A1,
				visitId: VISIT_NO_APPT,
				warrantyMonths: 24,
				serviceLifeMonths: 60,
				status: "active",
				items: [{ name: "Пломба 1.6", toothNumber: 16, category: "therapy" }],
				integritySha256: "1".repeat(64),
				notes: "Исходная запись пациента 1",
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		sharedCertId = createRes.json<{ certificate: { id: string } }>().certificate.id;

		const conflictIdempotencyKey = randomUUID();
		const ws = captureWsBroadcasts();
		try {
			const conflictRes = await app.inject({
				method: "POST",
				url: "/api/warranty/certificates",
				headers: headers(clinicTokenMixed, headDoctorMixedStaffToken, {
					"idempotency-key": conflictIdempotencyKey,
				}),
				payload: {
					certificateNumber: certNumber,
					patientId: PATIENT_A2,
					warrantyMonths: 12,
					serviceLifeMonths: 24,
					status: "voided",
					items: [{ name: "Попытка перезаписи", toothNumber: 26, category: "therapy" }],
					integritySha256: "2".repeat(64),
					notes: "Чужой пациент перезаписал!",
				},
			});
			assert.equal(conflictRes.statusCode, 409, conflictRes.body);
			assert.equal(conflictRes.json<{ error?: string }>().error, "CertificateNumberConflict");
		} finally {
			ws.restore();
		}

		assert.equal(ws.events.length, 0, "No WS recall event may fire on 409 conflict");

		// Original PATIENT_A1 certificate must be untouched; PATIENT_A2 has 0 recalls/cycles
		await withFixtureTenant(ORG_MIXED, async (tx) => {
			const [stored] = await tx
				.select()
				.from(warrantyCertificates)
				.where(
					and(
						eq(warrantyCertificates.organizationId, ORG_MIXED),
						eq(warrantyCertificates.id, sharedCertId),
					),
				);
			assert.ok(stored);
			assert.equal(stored.patientId, PATIENT_A1);
			assert.equal(stored.status, "active");
			assert.equal(stored.warrantyMonths, 24);
			assert.equal(stored.integritySha256, "1".repeat(64));
			assert.equal(stored.notes, "Исходная запись пациента 1");

			const p2Recalls = await tx
				.select({ id: patientRecalls.id })
				.from(patientRecalls)
				.where(
					and(
						eq(patientRecalls.organizationId, ORG_MIXED),
						eq(patientRecalls.patientId, PATIENT_A2),
					),
				);
			assert.equal(p2Recalls.length, 0);

			const p2Cycles = await tx
				.select({ id: warrantyCheckupCycles.id })
				.from(warrantyCheckupCycles)
				.where(
					and(
						eq(warrantyCheckupCycles.organizationId, ORG_MIXED),
						eq(warrantyCheckupCycles.patientId, PATIENT_A2),
					),
				);
			assert.equal(p2Cycles.length, 0);
		});

		// ROT-058: reusing the idempotency key from the thrown 409 must NOT replay a cached 409
		const retryRes = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: headers(clinicTokenMixed, headDoctorMixedStaffToken, {
				"idempotency-key": conflictIdempotencyKey,
			}),
			payload: {
				certificateNumber: "WAR-B273-OWN-P2-01",
				patientId: PATIENT_A2,
				warrantyMonths: 18,
				serviceLifeMonths: 48,
				status: "active",
				items: [{ name: "Пломба 2.6", toothNumber: 26, category: "therapy" }],
				integritySha256: "3".repeat(64),
			},
		});
		assert.equal(retryRes.statusCode, 201, `ROT-058 failed: ${retryRes.body}`);

		// Same patient update MUST succeed and preserve patientId
		const samePatientRes = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: headers(clinicTokenMixed, doctorMixedStaffToken),
			payload: {
				certificateNumber: certNumber,
				patientId: PATIENT_A1,
				warrantyMonths: 36,
				serviceLifeMonths: 72,
				status: "active",
				items: [{ name: "Пломба 1.6 обновлённая", toothNumber: 16, category: "therapy" }],
				integritySha256: "4".repeat(64),
				notes: "Обновлено для того же пациента",
			},
		});
		assert.equal(samePatientRes.statusCode, 201, samePatientRes.body);
		const updated = samePatientRes.json<{ certificate: { id: string; patientId: string; warrantyMonths: number; notes: string | null } }>().certificate;
		assert.equal(updated.id, sharedCertId);
		assert.equal(updated.patientId, PATIENT_A1);
		assert.equal(updated.warrantyMonths, 36);
		assert.equal(updated.notes, "Обновлено для того же пациента");

		// RLS check: ORG_B sees 0 certificates from ORG_MIXED
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["warranty_certificates"] },
			async (tx) => {
				const leaked = await tx
					.select({ id: warrantyCertificates.id })
					.from(warrantyCertificates)
					.where(eq(warrantyCertificates.organizationId, ORG_MIXED));
				assert.equal(leaked.length, 0);
			},
		);
		assert.ok(clinicTokenB);
	});

	it("3b. Warranty concurrent Promise.all from 2 patients on same certificateNumber yields exactly [201, 409] and keeps winner intact", async () => {
		const raceCertNumber = "WAR-B273-RACE-01";
		const key1 = randomUUID();
		const key2 = randomUUID();
		const ws = captureWsBroadcasts();
		let res1;
		let res2;
		try {
			[res1, res2] = await Promise.all([
				app.inject({
					method: "POST",
					url: "/api/warranty/certificates",
					headers: headers(clinicTokenMixed, doctorMixedStaffToken, { "idempotency-key": key1 }),
					payload: {
						certificateNumber: raceCertNumber,
						patientId: PATIENT_A1,
						warrantyMonths: 24,
						serviceLifeMonths: 60,
						status: "active",
						items: [{ name: "Коронка пациента 1", toothNumber: 16, category: "orthopedics" }],
						integritySha256: "a".repeat(64),
						notes: "Гонка: пациент 1",
					},
				}),
				app.inject({
					method: "POST",
					url: "/api/warranty/certificates",
					headers: headers(clinicTokenMixed, headDoctorMixedStaffToken, { "idempotency-key": key2 }),
					payload: {
						certificateNumber: raceCertNumber,
						patientId: PATIENT_A2,
						warrantyMonths: 12,
						serviceLifeMonths: 36,
						status: "conditional",
						items: [{ name: "Коронка пациента 2", toothNumber: 26, category: "orthopedics" }],
						integritySha256: "b".repeat(64),
						notes: "Гонка: пациент 2",
					},
				}),
			]);
		} finally {
			ws.restore();
		}

		const outcomes = [
			{ res: res1, patientId: PATIENT_A1, key: key1, notes: "Гонка: пациент 1", sha: "a".repeat(64), months: 24, status: "active" },
			{ res: res2, patientId: PATIENT_A2, key: key2, notes: "Гонка: пациент 2", sha: "b".repeat(64), months: 12, status: "conditional" },
		];
		assert.deepEqual(
			outcomes.map((o) => o.res.statusCode).sort((a, b) => a - b),
			[201, 409],
			`Expected [201, 409], got [${res1.statusCode}, ${res2.statusCode}]`,
		);
		const winner = outcomes.find((o) => o.res.statusCode === 201);
		const loser = outcomes.find((o) => o.res.statusCode === 409);
		assert.ok(winner && loser);
		assert.equal(loser.res.json<{ error?: string }>().error, "CertificateNumberConflict");
		assert.equal(ws.events.length, 1, "Only winning request may emit WS recall broadcast");

		await withFixtureTenant(ORG_MIXED, async (tx) => {
			const rows = await tx
				.select()
				.from(warrantyCertificates)
				.where(
					and(
						eq(warrantyCertificates.organizationId, ORG_MIXED),
						eq(warrantyCertificates.certificateNumber, raceCertNumber),
					),
				);
			assert.equal(rows.length, 1);
			assert.equal(rows[0]?.patientId, winner.patientId);
			assert.equal(rows[0]?.status, winner.status);
			assert.equal(rows[0]?.warrantyMonths, winner.months);
			assert.equal(rows[0]?.integritySha256, winner.sha);
			assert.equal(rows[0]?.notes, winner.notes);

			const loserRaceRecalls = await tx
				.select({ reason: patientRecalls.reason })
				.from(patientRecalls)
				.where(
					and(
						eq(patientRecalls.organizationId, ORG_MIXED),
						eq(patientRecalls.patientId, loser.patientId),
					),
				);
			assert.equal(
				loserRaceRecalls.some((r) => r.reason.includes(raceCertNumber)),
				false,
				"Loser must not persist any recall for the conflicted certificate",
			);
		});

		// ROT-058: loser's Idempotency-Key must not be poisoned by the thrown 409
		const retryLoserRes = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: headers(clinicTokenMixed, headDoctorMixedStaffToken, { "idempotency-key": loser.key }),
			payload: {
				certificateNumber: "WAR-B273-RACE-RETRY",
				patientId: loser.patientId,
				warrantyMonths: 18,
				serviceLifeMonths: 48,
				status: "active",
				items: [{ name: "Пломба после гонки", toothNumber: 26, category: "therapy" }],
				integritySha256: "c".repeat(64),
			},
		});
		assert.equal(retryLoserRes.statusCode, 201, `ROT-058 retry after race failed: ${retryLoserRes.body}`);
	});

	it("4. DICOMweb 503/403/PermissionDenied messages match real clinical staff login contract (no obsolete admin secret text)", async () => {
		// 503: no admin secret configured, unguarded reads off
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		const res503 = await app.inject({
			method: "GET",
			url: "/api/dicomweb/studies",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenMixed },
		});
		assert.equal(res503.statusCode, 503, res503.body);
		const body503 = res503.json<{ error: string; message: string }>();
		assert.equal(body503.error, "ClinicalReadSecretMissing");
		assert.equal(body503.message.includes("секрет администратора"), false);
		assert.equal(body503.message.includes("staff_token"), false);
		assert.match(body503.message, /личный вход/i);
		assert.match(body503.message, /клинической ролью/i);

		// 403: admin secret configured, clinic_token only
		process.env.DENTE_CLINICAL_ADMIN_SECRET = "b273-synthetic-admin-secret-value";
		try {
			const res403 = await app.inject({
				method: "GET",
				url: "/api/dicomweb/studies",
				headers: { [CLINIC_TOKEN_HEADER]: clinicTokenMixed },
			});
			assert.equal(res403.statusCode, 403, res403.body);
			const body403 = res403.json<{ error: string; message: string }>();
			assert.equal(body403.error, "ClinicalReadSecretRequired");
			assert.equal(body403.message.includes("секрет администратора"), false);
			assert.equal(body403.message.includes("staff_token"), false);
			assert.match(body403.message, /личный вход/i);
			assert.match(body403.message, /клинической ролью/i);
		} finally {
			Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		}

		// 403 PermissionDenied for non-clinical staff role
		const resMarketer = await app.inject({
			method: "GET",
			url: "/api/dicomweb/studies",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenMixed,
				[STAFF_TOKEN_HEADER]: marketerMixedStaffToken,
			},
		});
		assert.equal(resMarketer.statusCode, 403, resMarketer.body);
		const bodyMarketer = resMarketer.json<{ error: string; message: string }>();
		assert.equal(bodyMarketer.error, "PermissionDenied");
		assert.match(bodyMarketer.message, /клиническому персоналу/i);
		assert.equal(bodyMarketer.message.includes("разрешен"), false);

		// 200 for active doctor
		const resDoctor = await app.inject({
			method: "GET",
			url: "/api/dicomweb/studies",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenMixed,
				[STAFF_TOKEN_HEADER]: doctorMixedStaffToken,
			},
		});
		assert.equal(resDoctor.statusCode, 200, resDoctor.body);
	});

	it("5. receiptKktSender keeps ofdVerificationUrl (\"\") and hardwareWarning (string | null) identical between first call and replay", async () => {
		const basePayload: Omit<CreateFiscalReceiptPayloadOutput, "clientMutationId"> = {
			patientId: PATIENT_A1,
			operationType: "income",
			taxationSystem: "usn_income",
			customerContact: "+79000000273",
			cashierFullName: "Тестовый Кассир",
			totalKopecks: 150000,
			cashKopecks: 150000,
			electronicCardKopecks: 0,
			sbpKopecks: 0,
			prepaidKopecks: 0,
			isCorrection: false,
			addendumConfirmed: false,
			items: [
				{
					name: "Консультация",
					priceKopecks: 150000,
					quantity: 1,
					amountKopecks: 150000,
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

		// Case A: emulator without FN -> ofdVerificationUrl: "" on both first call and replay, hardwareWarning: null
		const mutNoFn = makeCompositeMutationId(basePayload);
		const payloadNoFn = makeReceiptPayload(mutNoFn);
		const compiledNoFn = FiscalReceiptFactory.buildFfd12Receipt(payloadNoFn);

		await withFixtureTenant(ORG_MIXED, async (tx) => {
			const queueRow = await bufferPendingFiscalReceipt(tx, ORG_MIXED, payloadNoFn, compiledNoFn);
			const first = await finalizeKktPrintAndBuffer(
				tx,
				ORG_MIXED,
				queueRow.id,
				payloadNoFn,
				compiledNoFn,
				{
					status: "printed",
					fnSerial: "",
					fiscalDocumentNumber: "1001",
					fiscalSign: "1234567890",
					ofdVerificationUrl: "",
					receiptIssuedAt: "2026-12-30T10:00:00.000Z",
				},
				{ timeZone: "Europe/Samara" },
			);
			const replay = await checkExistingIdempotentReceipt(tx, ORG_MIXED, mutNoFn, payloadNoFn);
			assert.equal(first.ofdVerificationUrl, "");
			assert.equal(first.hardwareWarning, null);
			assert.equal(replay.isReplayed, true);
			assert.equal(replay.responseData?.ofdVerificationUrl, "");
			assert.equal(replay.responseData?.hardwareWarning, null);
		});

		// Case B: hardware_offline with undefined ofdVerificationUrl & errorMessage -> "" and fallback string on BOTH calls
		const mutOffline = makeCompositeMutationId(basePayload);
		const payloadOffline = makeReceiptPayload(mutOffline);
		const compiledOffline = FiscalReceiptFactory.buildFfd12Receipt(payloadOffline);

		await withFixtureTenant(ORG_MIXED, async (tx) => {
			const queueRow = await bufferPendingFiscalReceipt(tx, ORG_MIXED, payloadOffline, compiledOffline);
			const first = await finalizeKktPrintAndBuffer(
				tx,
				ORG_MIXED,
				queueRow.id,
				payloadOffline,
				compiledOffline,
				{
					status: "hardware_offline",
					ofdVerificationUrl: undefined,
					errorMessage: undefined,
					receiptIssuedAt: "2026-12-30T10:05:00.000Z",
				},
				{ timeZone: "Europe/Samara" },
			);
			const replay = await checkExistingIdempotentReceipt(tx, ORG_MIXED, mutOffline, payloadOffline);
			assert.equal(first.ofdVerificationUrl, "");
			assert.equal(first.hardwareWarning, "Касса не отвечает или закончилась чековая лента — чек поставлен в очередь");
			assert.equal(replay.isReplayed, true);
			assert.equal(replay.responseData?.ofdVerificationUrl, "");
			assert.equal(replay.responseData?.hardwareWarning, "Касса не отвечает или закончилась чековая лента — чек поставлен в очередь");
		});

		// Case C: printed receipt with real OFD URL -> exact URL preserved on BOTH calls
		const mutOk = makeCompositeMutationId(basePayload);
		const payloadOk = makeReceiptPayload(mutOk);
		const compiledOk = FiscalReceiptFactory.buildFfd12Receipt(payloadOk);
		const expectedOfd = "https://ofd.test/check?fn=0000000000000001&fd=1002&fpd=9999999999";

		await withFixtureTenant(ORG_MIXED, async (tx) => {
			const queueRow = await bufferPendingFiscalReceipt(tx, ORG_MIXED, payloadOk, compiledOk);
			const first = await finalizeKktPrintAndBuffer(
				tx,
				ORG_MIXED,
				queueRow.id,
				payloadOk,
				compiledOk,
				{
					status: "printed",
					fnSerial: "0000000000000001",
					fiscalDocumentNumber: "1002",
					fiscalSign: "9999999999",
					ofdVerificationUrl: expectedOfd,
					receiptIssuedAt: "2026-12-30T10:10:00.000Z",
				},
				{ timeZone: "Europe/Samara" },
			);
			const replay = await checkExistingIdempotentReceipt(tx, ORG_MIXED, mutOk, payloadOk);
			assert.equal(first.ofdVerificationUrl, expectedOfd);
			assert.equal(first.hardwareWarning, null);
			assert.equal(replay.isReplayed, true);
			assert.equal(replay.responseData?.ofdVerificationUrl, expectedOfd);
			assert.equal(replay.responseData?.hardwareWarning, null);

			const [storedQueue] = await tx
				.select({ payloadJson: fiscalReceiptQueue.payloadJson })
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.id, queueRow.id));
			assert.equal(Reflect.get(storedQueue?.payloadJson ?? {}, "ofdVerificationUrl"), expectedOfd);
		});

		// Case D: warranty zero-act replay keeps ofdVerificationUrl "" and hardwareWarning null
		const firstBaseItem = basePayload.items[0];
		assert.ok(firstBaseItem);
		const zeroBase: Omit<CreateFiscalReceiptPayloadOutput, "clientMutationId"> = {
			...basePayload,
			totalKopecks: 0,
			cashKopecks: 0,
			items: [{ ...firstBaseItem, priceKopecks: 0, amountKopecks: 0 }],
		};
		const mutZero = makeCompositeMutationId(zeroBase);
		const payloadZero: CreateFiscalReceiptPayloadOutput = { ...zeroBase, clientMutationId: mutZero };
		const { payloadToStore: zeroPayload } = buildWarrantyZeroActPayload(
			payloadZero,
			new Date("2026-12-30T10:15:00.000Z"),
			"Europe/Samara",
		);
		await withFixtureTenant(ORG_MIXED, async (tx) => {
			await tx.insert(fiscalReceiptQueue).values({
				organizationId: ORG_MIXED,
				receiptType: "warranty_act",
				status: "printed",
				payloadJson: zeroPayload,
				lastError: null,
				retryCount: 0,
				printedAt: new Date("2026-12-30T10:15:00.000Z"),
			});
			const replayZero = await checkExistingIdempotentReceipt(tx, ORG_MIXED, mutZero, payloadZero);
			assert.equal(replayZero.isReplayed, true);
			assert.equal(replayZero.responseData?.isWarrantyZeroAct, true);
			assert.equal(replayZero.responseData?.ofdVerificationUrl, "");
			assert.equal(replayZero.responseData?.hardwareWarning, null);
		});
	});
});
