/**
 * Batch417 — P1 Backend Regression Suite (Real PG18, FORCE RLS, zero mocks of SUT):
 * 1. SanPiN month autofill: advisory lock + date dedup + draft-only (no fake passed/134/2.15) + Vladivostok TZ + Promise.all race.
 * 2. SanPiN shift autofill: returns accurate insertedDates / skippedDates for retroactiveSaveAction.
 * 3. signUkep: rejects bare clinicToken without staffToken (401), extracts real DER CN, rejects empty subject (400 MissingCertificateSubject).
 * 4. signingAndEvidenceRoutes send-otp: uses organizations.name instead of hardcoded "DENTE".
 * 5. Lab FSM + Warranty Remakes: blocks blind draft->completed (409), permits expressMode with audit event, UUIDv7 + 2nd remake "-РЕМ-2".
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	buildDeterministicGostCmsTestContainer,
	createDemonstrationGostCmsSignature,
	extractGostCmsMetadata,
	isValidUuidV7,
} from "@dental/shared";
import {
	communicationOutbox,
	clinics,
	dentalLabPartners,
	generatedDocuments,
	labOrderEvents,
	labOrders,
	organizations,
	patients,
	sterilizationLogs,
	users,
} from "../../db/schema.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { registerDocumentRoutes } from "../../routes/documents.js";
import { registerLabRoutes } from "../../routes/lab/index.js";
import { isPermittedLabStatusTransition } from "../../routes/lab/ordersCrudModules/labOrderStatusTransitions.js";
import { registerSigningAndEvidenceRoutes } from "../../routes/medlegal/signingAndEvidenceRoutes.js";
import { executeMonthAutofillTransaction } from "../../routes/sanpin/shiftAutofillModules/handlers/executeMonthAutofillTransaction.js";
import { executeShiftAutofillTransaction } from "../../routes/sanpin/shiftAutofillModules/handlers/executeShiftAutofillTransaction.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch417SanpinUkepWhiteLabelLabFsm6G-${randomUUID()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_NO_NAME = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 11);
const OWNER_A = fixtureUuid(NS, 21);
const DOCTOR_A = fixtureUuid(NS, 22);
const PATIENT_A = fixtureUuid(NS, 31);
const LAB_PARTNER_A = fixtureUuid(NS, 41);
const DOC_UKEP_CN = fixtureUuid(NS, 51);
const DOC_UKEP_EMPTY_CN = fixtureUuid(NS, 52);
const DOC_FOR_PACKET = fixtureUuid(NS, 53);
const DOC_UKEP_CLINIC_ONLY = fixtureUuid(NS, 54);
const SNAPSHOT_SHA = "b".repeat(64);

function buildRawDerWithoutCn(hashHex: string): string {
	// Replace all occurrences of "CN=" (issuer + subject) with "OU=" of identical byte length
	const base = buildDeterministicGostCmsTestContainer({
		documentHashSha256Hex: hashHex,
		doctorFullName: "EMPTY_SUBJECT_SLOT",
		certificateSerialNumber: "010203040506",
		validFromIso: "2026-01-01T00:00:00.000Z",
		validToIso: "2028-01-01T00:00:00.000Z",
	});
	const needle = Buffer.from("CN=", "utf8");
	const replacement = Buffer.from("OU=", "utf8");
	let count = 0;
	let pos = 0;
	while (pos < base.length) {
		const idx = base.indexOf(needle, pos);
		if (idx === -1) break;
		replacement.copy(base, idx);
		count += 1;
		pos = idx + needle.length;
	}
	assert.ok(count >= 2, `Fixture must contain issuer+subject CN= markers before mutation, found ${count}`);
	return base.toString("base64");
}

describe("Batch417: SanPiN Draft/Dedup + UKЭП + White-label SMS + Lab FSM/Remakes (6G PG18)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let clinicTokenA = "";
	let staffTokenOwnerA = "";
	let staffTokenDoctorA = "";
	let savedDevHeaderOrg: string | undefined;
	let savedUnguardedReads: string | undefined;
	let savedUnguardedMutations: string | undefined;

	before(async () => {
		savedDevHeaderOrg = process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		savedUnguardedReads = process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		savedUnguardedMutations = process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";

		await purgeFixtureOrganizations([ORG_A, ORG_NO_NAME]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Белая Лилия",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Владивосток",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(users).values([
				{
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Владелец Тестовой Клиники",
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Доктор Соколов Артём",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Пациентка Белова Анна",
				phone: "+79161112233",
				homeClinicId: CLINIC_A,
			});
			await tx.insert(dentalLabPartners).values({
				id: LAB_PARTNER_A,
				organizationId: ORG_A,
				name: "ЗТЛ Мастер",
				defaultSlaDays: 5,
				anonymizePatientFio: true,
				status: "active",
			});
			const now = new Date();
			await tx.insert(generatedDocuments).values([
				{
					id: DOC_UKEP_CN,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					kind: "medical_intervention_refusal",
					status: "issued",
					title: "Отказ от вмешательства (CN test)",
					issuedAt: now,
					issuedSnapshotSha256: SNAPSHOT_SHA,
					issuedSnapshotCreatedAt: now,
					issuedByUserId: DOCTOR_A,
				},
				{
					id: DOC_UKEP_EMPTY_CN,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					kind: "medical_intervention_refusal",
					status: "issued",
					title: "Отказ от вмешательства (Empty CN test)",
					issuedAt: now,
					issuedSnapshotSha256: SNAPSHOT_SHA,
					issuedSnapshotCreatedAt: now,
					issuedByUserId: DOCTOR_A,
				},
				{
					id: DOC_UKEP_CLINIC_ONLY,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					kind: "paid_medical_services_contract",
					status: "issued",
					title: "Договор (clinic token check)",
					issuedAt: now,
					issuedSnapshotSha256: SNAPSHOT_SHA,
					issuedSnapshotCreatedAt: now,
					issuedByUserId: OWNER_A,
				},
				{
					id: DOC_FOR_PACKET,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					kind: "paid_medical_services_contract",
					status: "issued",
					title: "Договор для пакета ПЭП",
					issuedAt: now,
					issuedSnapshotSha256: SNAPSHOT_SHA,
					issuedSnapshotCreatedAt: now,
					issuedByUserId: OWNER_A,
				},
			]);
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A, role: "clinic" }, secret, 3600);
		staffTokenOwnerA = (
			await issueStaffSession({
				organizationId: ORG_A,
				sessionId: fixtureUuid(NS, 90),
				user: { id: OWNER_A, fullName: "Владелец Тестовой Клиники", role: "owner" },
			})
		).staffToken;
		staffTokenDoctorA = (
			await issueStaffSession({
				organizationId: ORG_A,
				sessionId: fixtureUuid(NS, 91),
				user: {
					id: DOCTOR_A,
					fullName: "Доктор Соколов Артём",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		await registerDocumentRoutes(app);
		await registerLabRoutes(app);
		await registerSigningAndEvidenceRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_NO_NAME]);
		if (savedDevHeaderOrg === undefined) delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		else process.env.DENTE_DEV_ALLOW_HEADER_ORG = savedDevHeaderOrg;
		if (savedUnguardedReads === undefined) delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		else process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = savedUnguardedReads;
		if (savedUnguardedMutations === undefined) delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		else process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = savedUnguardedMutations;
	});

	test("1. Month autofill creates draft-only logs (no fake passed/134/2.15), deduplicates repeats and concurrent races", async () => {
		const [race1, race2] = await Promise.all([
			withTenantWriteCtx(ORG_A, (tx) =>
				executeMonthAutofillTransaction(tx, {
					organizationId: ORG_A,
					body: { year: 2026, month: 8 },
					operatorId: DOCTOR_A,
				}),
			),
			withTenantWriteCtx(ORG_A, (tx) =>
				executeMonthAutofillTransaction(tx, {
					organizationId: ORG_A,
					body: { year: 2026, month: 8 },
					operatorId: DOCTOR_A,
				}),
			),
		]);

		const totalInserted = race1.insertedSterilCount + race2.insertedSterilCount;
		const workingDays = race1.workingDaysCount;
		assert.ok(workingDays >= 20);
		// Batch483 (29e1e6f7be) dropped phantom 09:30/14:30 double defaults: without clinic templates, generate 1 blank draft row/working day.
		assert.equal(
			totalInserted,
			workingDays,
			"Concurrent month autofill must NOT double-insert sterilization logs",
		);
		const skippedSum = race1.skippedExistingDaysCount + race2.skippedExistingDaysCount;
		assert.equal(skippedSum, workingDays, "Losing race call must report all working days skipped");

		// Explicit repeat call must insert 0 rows
		const repeat = await withTenantWriteCtx(ORG_A, (tx) =>
			executeMonthAutofillTransaction(tx, {
				organizationId: ORG_A,
				body: { year: 2026, month: 8 },
				operatorId: DOCTOR_A,
			}),
		);
		assert.equal(repeat.insertedSterilCount, 0);
		assert.equal(repeat.skippedExistingDaysCount, workingDays);
		assert.equal(repeat.insertedDates.length, 0);
		assert.equal(repeat.skippedDates.length, workingDays);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const rows = await tx
				.select()
				.from(sterilizationLogs)
				.where(eq(sterilizationLogs.organizationId, ORG_A));
			assert.equal(rows.length, workingDays);
			for (const row of rows) {
				assert.equal(row.status, "draft", "Month autofill must create draft rows, not fake passed");
				assert.equal(row.passedIndicator, false);
				assert.equal(row.temperatureCelsius, null);
				assert.equal(row.pressureBar, null);
				assert.equal(row.durationMin, null);
				assert.equal(row.packagingType, null);
			}
		});
	});

	test("2. Shift autofill batchDays returns exact insertedDates and skippedDates", async () => {
		const res1 = await withTenantWriteCtx(ORG_A, (tx) =>
			executeShiftAutofillTransaction(tx, {
				organizationId: ORG_A,
				body: {
					batchDays: [
						{ date: "2026-09-10", isWorkingDay: true, autoclaveCyclesCount: 1 },
						{ date: "2026-09-11", isWorkingDay: true, autoclaveCyclesCount: 1 },
					],
				},
				operatorId: DOCTOR_A,
				todayStr: "2026-09-10",
			}),
		);
		assert.deepEqual(res1.insertedDates.sort(), ["2026-09-10", "2026-09-11"]);
		assert.deepEqual(res1.skippedDates, []);

		const res2 = await withTenantWriteCtx(ORG_A, (tx) =>
			executeShiftAutofillTransaction(tx, {
				organizationId: ORG_A,
				body: {
					batchDays: [
						{ date: "2026-09-11", isWorkingDay: true, autoclaveCyclesCount: 1 },
						{ date: "2026-09-12", isWorkingDay: true, autoclaveCyclesCount: 1 },
					],
				},
				operatorId: DOCTOR_A,
				todayStr: "2026-09-11",
			}),
		);
		assert.deepEqual(res2.insertedDates, ["2026-09-12"]);
		assert.deepEqual(res2.skippedDates, ["2026-09-11"]);
	});

	test("3. signUkep rejects bare clinicToken, extracts DER CN, and rejects missing subject (400 MissingCertificateSubject)", async () => {
		const validSig = createDemonstrationGostCmsSignature({
			documentId: DOC_UKEP_CN,
			documentKind: "medical_intervention_refusal",
			documentHashHex: SNAPSHOT_SHA,
			doctorFullName: "Соколов Артём Сергеевич",
		}).signatureBase64;

		// 3a. Bare clinic token without staff token -> 401
		const bareClinicRes = await app.inject({
			method: "POST",
			url: `/api/documents/${DOC_UKEP_CLINIC_ONLY}/sign-ukep`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				"idempotency-key": randomUUID(),
			},
			payload: { pkcs7Signature: validSig, certificateSubject: "Владелец Тестовой Клиники" },
		});
		assert.equal(
			bareClinicRes.statusCode,
			401,
			`Bare clinicToken without staffToken must be rejected with 401, got ${bareClinicRes.statusCode}: ${bareClinicRes.body}`,
		);

		// 3b. extractGostCmsMetadata returns real CN from DER
		const meta = extractGostCmsMetadata(Buffer.from(validSig, "base64"));
		assert.equal(meta.certificateSubject, "Соколов Артём Сергеевич");

		// 3c. Missing certificateSubject in request body uses DER CN, NOT "Врач-стоматолог"
		const okRes = await app.inject({
			method: "POST",
			url: `/api/documents/${DOC_UKEP_CN}/sign-ukep`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: staffTokenDoctorA,
				"idempotency-key": randomUUID(),
			},
			payload: { pkcs7Signature: validSig },
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		await withTenantReadCtx(ORG_A, async (tx) => {
			const [doc] = await tx
				.select({ subject: generatedDocuments.doctorCertSubject })
				.from(generatedDocuments)
				.where(eq(generatedDocuments.id, DOC_UKEP_CN));
			assert.equal(doc?.subject, "Соколов Артём Сергеевич");
		});

		// 3d. DER container with NO CN and no body certificateSubject -> 400 MissingCertificateSubject
		const noCnSig = buildRawDerWithoutCn(SNAPSHOT_SHA);
		const missingCnRes = await app.inject({
			method: "POST",
			url: `/api/documents/${DOC_UKEP_EMPTY_CN}/sign-ukep`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: staffTokenDoctorA,
				"idempotency-key": randomUUID(),
			},
			payload: { pkcs7Signature: noCnSig },
		});
		assert.equal(missingCnRes.statusCode, 400, missingCnRes.body);
		assert.equal(missingCnRes.json<{ error: string }>().error, "MissingCertificateSubject");
	});

	test("4. signing-packets send-otp uses organizations.name instead of hardcoded DENTE", async () => {
		const createPacketRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/signing-packets",
			headers: {
				authorization: `Bearer ${staffTokenOwnerA}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				patientId: PATIENT_A,
				channel: "sms_link",
				documentIds: [DOC_FOR_PACKET],
			},
		});
		assert.equal(createPacketRes.statusCode, 201, createPacketRes.body);
		const createdPacket = createPacketRes.json<{ publicToken: string; packet: { id: string } }>();

		const otpRes = await app.inject({
			method: "POST",
			url: `/api/public/signing-packets/${createdPacket.publicToken}/send-otp`,
			payload: {},
		});
		assert.equal(otpRes.statusCode, 200, otpRes.body);
		const otpData = otpRes.json<{ outboxId: string }>();

		await withTenantReadCtx(ORG_A, async (tx) => {
			const [row] = await tx
				.select({ body: communicationOutbox.body })
				.from(communicationOutbox)
				.where(and(eq(communicationOutbox.organizationId, ORG_A), eq(communicationOutbox.id, otpData.outboxId)));
			assert.ok(row?.body.includes("Клиника Белая Лилия"), `SMS must contain org name, got: ${row?.body}`);
			assert.equal(row?.body.includes("DENTE"), false, "SMS must NOT contain hardcoded DENTE");
		});
	});

	test("5. Lab FSM blocks blind draft->completed, allows expressMode with event note, and allows 2nd warranty remake (-РЕМ-2, UUIDv7)", async () => {
		assert.equal(isPermittedLabStatusTransition("draft", "completed"), false);
		assert.equal(isPermittedLabStatusTransition("draft", "completed", { expressMode: true }), true);
		assert.equal(isPermittedLabStatusTransition("draft", "sent"), true);

		// Create draft order
		const draftRes = await app.inject({
			method: "POST",
			url: "/api/lab/orders",
			headers: {
				authorization: `Bearer ${staffTokenDoctorA}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				patientId: PATIENT_A,
				doctorId: DOCTOR_A,
				toothFdi: "16",
				material: "ZrO2",
				priceKopecks: 3_000_000,
				labCostKopecks: 1_000_000,
				orderNumber: "ЗТЛ-417-01",
			},
		});
		assert.equal(draftRes.statusCode, 201, draftRes.body);
		const draftOrderId = draftRes.json<{ id: string }>().id;

		// Blind jump draft -> completed WITHOUT expressMode -> 409
		const blockedJump = await app.inject({
			method: "PATCH",
			url: `/api/lab/orders/${draftOrderId}`,
			headers: {
				authorization: `Bearer ${staffTokenDoctorA}`,
				"idempotency-key": randomUUID(),
			},
			payload: { status: "completed" },
		});
		assert.equal(blockedJump.statusCode, 409, blockedJump.body);

		// Explicit expressMode: true -> 200 + event note logged
		const expressJump = await app.inject({
			method: "PATCH",
			url: `/api/lab/orders/${draftOrderId}`,
			headers: {
				authorization: `Bearer ${staffTokenDoctorA}`,
				"idempotency-key": randomUUID(),
			},
			payload: { status: "completed", expressMode: true, notes: "Срочная сдача коронки" },
		});
		assert.equal(expressJump.statusCode, 200, expressJump.body);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const events = await tx
				.select({ notes: labOrderEvents.notes })
				.from(labOrderEvents)
				.where(and(eq(labOrderEvents.organizationId, ORG_A), eq(labOrderEvents.labOrderId, draftOrderId)))
				.orderBy(asc(labOrderEvents.createdAt));
			assert.ok(
				events.some((e) => e.notes?.includes("Экспресс-закрытие из черновика")),
				`Expected express mode event note, got: ${JSON.stringify(events)}`,
			);
		});

		// 1st warranty remake -> -РЕМ-1 with UUIDv7
		const remake1Res = await app.inject({
			method: "PATCH",
			url: `/api/lab/orders/${draftOrderId}`,
			headers: {
				authorization: `Bearer ${staffTokenDoctorA}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				stage: "warranty_rework",
				isWarranty: true,
				warrantyLiabilityType: "lab_defect",
				remakeReason: "Первая рекламация",
			},
		});
		assert.equal(remake1Res.statusCode, 200, remake1Res.body);
		const remake1 = remake1Res.json<{ satelliteOrder: { id: string; orderNumber: string } }>().satelliteOrder;
		assert.ok(isValidUuidV7(remake1.id), `Expected UUIDv7 for satellite order id, got ${remake1.id}`);
		assert.equal(remake1.orderNumber, "ЗТЛ-417-01-РЕМ-1");

		// 2nd warranty remake -> distinct satellite with -РЕМ-2 and UUIDv7
		const remake2Res = await app.inject({
			method: "PATCH",
			url: `/api/lab/orders/${draftOrderId}`,
			headers: {
				authorization: `Bearer ${staffTokenDoctorA}`,
				"idempotency-key": randomUUID(),
			},
			payload: {
				stage: "warranty_rework",
				isWarranty: true,
				warrantyLiabilityType: "clinic_warranty",
				remakeReason: "Вторая рекламация",
			},
		});
		assert.equal(remake2Res.statusCode, 200, remake2Res.body);
		const remake2 = remake2Res.json<{ satelliteOrder: { id: string; orderNumber: string } }>().satelliteOrder;
		assert.notEqual(remake2.id, remake1.id, "2nd warranty remake must create a new satellite");
		assert.ok(isValidUuidV7(remake2.id), `Expected UUIDv7 for 2nd satellite id, got ${remake2.id}`);
		assert.equal(remake2.orderNumber, "ЗТЛ-417-01-РЕМ-2");
	});
});
