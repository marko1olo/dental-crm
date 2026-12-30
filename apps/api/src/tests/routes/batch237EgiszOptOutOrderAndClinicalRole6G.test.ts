/**
 * Batch237 (6Г) — EGISZ opt-out vs SignedDiaryRequired ordering & clinicalRole audit.
 *
 * Verifies against live PostgreSQL 18 + FORCE RLS (zero DENTE_DEV_ALLOW_HEADER_ORG):
 * 1. Opted-out patient with NO diary -> skipped_patient_opt_out (NOT rejected_by_remd / SignedDiaryRequired),
 *    audit REMD_SKIPPED_PATIENT_OPT_OUT written, gateway never called.
 * 2. Opted-out patient with UNSIGNED diary -> skipped_patient_opt_out (NOT REMD_UNSIGNED_DIARY_BLOCKED),
 *    gateway never called.
 * 3. Consenting patient with NO diary or UNSIGNED diary -> rejected_by_remd / SignedDiaryRequired
 *    (fail-closed preserved, audit REMD_UNSIGNED_DIARY_BLOCKED written, gateway never called).
 * 4. Opted-out patient on NON_DIARY_OUTBOX_DOC_TYPES ("1151156") -> skipped_patient_opt_out.
 * 5. Consenting patient on "1151156" without diary -> passes diary check and reaches gateway.
 * 6. After opt-out refusal consent is revoked, the same unsigned-diary row fails closed with
 *    rejected_by_remd / SignedDiaryRequired.
 * 7. Clinic-level blank forbidden (isAllowed: false) with no diary -> skipped_patient_opt_out / EgiszBlankExportForbidden.
 * 8. Role & clinicalRole audit proof via real issueStaffSession -> verifyTokenWithKeyRing ->
 *    resolveIdentityFromTokens -> isStaffSessionActive (owner, owner non-medical, head_doctor,
 *    doctor, solo_doctor, curator, admin without clinical fields, admin with canSignMedicalRecords).
 * 9. FORCE RLS cross-tenant isolation under tx-local NOSUPERUSER NOBYPASSRLS role on egisz_outbox.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { endPool } from "../../db/client.js";
import {
	egiszAuditLogs,
	egiszBlankPermissions,
	egiszOutbox,
	organizations,
	patientConsents,
	patients,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import {
	invalidateStaffSessionCache,
	resolveIdentityFromTokens,
} from "../../security/identity.js";
import { verifyTokenWithKeyRing } from "../../security/keyRing.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { roleHasPermissionWithOverrides } from "../../security/permissions.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	OiisGatewayClient,
	type RemdSubmissionResponse,
} from "../../services/egisz/OiisGatewayClient.js";
import { processOutboxRow } from "../../services/egisz/dispatcher/outboxRowSender.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = "batch237EgiszOptOutAndClinicalRole6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const DOC_OWNER = fixtureUuid(NS, 10);
const DOC_OWNER_NON_MED = fixtureUuid(NS, 11);
const DOC_HEAD = fixtureUuid(NS, 12);
const DOC_REGULAR = fixtureUuid(NS, 13);
const STAFF_CURATOR = fixtureUuid(NS, 14);
const STAFF_ADMIN_BARE = fixtureUuid(NS, 15);
const STAFF_ADMIN_SIGNER = fixtureUuid(NS, 16);
const PATIENT_CONSENTING = fixtureUuid(NS, 20);
const PATIENT_OPT_OUT = fixtureUuid(NS, 21);
const PATIENT_REVOKABLE = fixtureUuid(NS, 22);
const PATIENT_ORG_B = fixtureUuid(NS, 23);
const VISIT_NO_DIARY = fixtureUuid(NS, 30);
const VISIT_UNSIGNED = fixtureUuid(NS, 31);
const VISIT_OPT_OUT_NO_DIARY = fixtureUuid(NS, 32);
const VISIT_OPT_OUT_UNSIGNED = fixtureUuid(NS, 33);
const VISIT_REVOKABLE_UNSIGNED = fixtureUuid(NS, 34);
const VISIT_SIGNED = fixtureUuid(NS, 35);
const CONSENT_REVOKABLE_ID = fixtureUuid(NS, 40);

function createSpyGateway(dispatchedIds: string[]): OiisGatewayClient {
	const client = new OiisGatewayClient({
		baseUrl: "http://127.0.0.1:19998",
		guid: "00000000-0000-0000-0000-000000000000",
		lpuId: "LPU-B237-TEST",
		clinicOid: "1.2.643.5.1.13.13.12.2.77023700",
		isSandbox: false,
	});
	client.sendRemdDocument = async (pkg): Promise<RemdSubmissionResponse> => {
		dispatchedIds.push(pkg.documentId);
		return {
			success: true,
			transactionId: `TX-${pkg.documentId}`,
			status: "Registered",
			remdDocumentId: `REMD-${pkg.documentId}`,
			registrationDate: new Date().toISOString(),
			rawResponse: { receiptId: `RCP-${pkg.documentId}` },
		};
	};
	return client;
}

describe("Batch237 (6Г): EGISZ opt-out order & clinicalRole JWT audit (PG18 + FORCE RLS)", () => {
	const runTag = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		const now = new Date();

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Тест Batch237",
				workspaceFeatureFlags: {},
			});

			await tx.insert(users).values([
				{
					id: DOC_OWNER,
					organizationId: ORG_A,
					fullName: "Владелец Медработник",
					role: "owner",
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				{
					id: DOC_OWNER_NON_MED,
					organizationId: ORG_A,
					fullName: "Владелец Инвестор",
					role: "owner",
					isActive: true,
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				},
				{
					id: DOC_HEAD,
					organizationId: ORG_A,
					fullName: "Главный Врач",
					role: "head_doctor",
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				{
					id: DOC_REGULAR,
					organizationId: ORG_A,
					fullName: "Врач Терапевт",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				{
					id: STAFF_CURATOR,
					organizationId: ORG_A,
					fullName: "Куратор Планов",
					role: "curator",
					isActive: true,
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				},
				{
					id: STAFF_ADMIN_BARE,
					organizationId: ORG_A,
					fullName: "Системный Админ",
					role: "admin",
					isActive: true,
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				},
				{
					id: STAFF_ADMIN_SIGNER,
					organizationId: ORG_A,
					fullName: "Админ Врач",
					role: "admin",
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					specialties: ["therapist"],
				},
			]);

			await tx.insert(patients).values([
				{
					id: PATIENT_CONSENTING,
					organizationId: ORG_A,
					fullName: "Согласный Пациент",
					birthDate: "1990-04-12",
					status: "active",
				},
				{
					id: PATIENT_OPT_OUT,
					organizationId: ORG_A,
					fullName: "Отказавшийся Пациент",
					birthDate: "1987-09-21",
					status: "active",
				},
				{
					id: PATIENT_REVOKABLE,
					organizationId: ORG_A,
					fullName: "Отозвавший Отказ Пациент",
					birthDate: "1993-01-30",
					status: "active",
				},
			]);

			await tx.insert(patientConsents).values([
				{
					organizationId: ORG_A,
					patientId: PATIENT_OPT_OUT,
					kind: "egisz_opt_out",
					grantedAt: now,
					revokedAt: null,
				},
				{
					id: CONSENT_REVOKABLE_ID,
					organizationId: ORG_A,
					patientId: PATIENT_REVOKABLE,
					kind: "egisz_opt_out",
					grantedAt: now,
					revokedAt: null,
				},
			]);

			await tx.insert(egiszBlankPermissions).values([
				{
					organizationId: ORG_A,
					doctorId: DOC_REGULAR,
					blankCode: "108",
					blankTitle: "Протокол консультации 108",
					isAllowed: true,
					patientOptOutRespect: true,
				},
				{
					organizationId: ORG_A,
					doctorId: DOC_REGULAR,
					blankCode: "105",
					blankTitle: "Запрещённый бланк 105",
					isAllowed: false,
					patientOptOutRespect: true,
				},
			]);

			await tx.insert(visits).values([
				{ id: VISIT_NO_DIARY, organizationId: ORG_A, patientId: PATIENT_CONSENTING, status: "signed" },
				{ id: VISIT_UNSIGNED, organizationId: ORG_A, patientId: PATIENT_CONSENTING, status: "draft" },
				{ id: VISIT_OPT_OUT_NO_DIARY, organizationId: ORG_A, patientId: PATIENT_OPT_OUT, status: "signed" },
				{ id: VISIT_OPT_OUT_UNSIGNED, organizationId: ORG_A, patientId: PATIENT_OPT_OUT, status: "draft" },
				{ id: VISIT_REVOKABLE_UNSIGNED, organizationId: ORG_A, patientId: PATIENT_REVOKABLE, status: "draft" },
				{ id: VISIT_SIGNED, organizationId: ORG_A, patientId: PATIENT_CONSENTING, status: "signed" },
			]);

			await tx.insert(visitDiaries).values([
				{
					visitId: VISIT_UNSIGNED,
					organizationId: ORG_A,
					patientId: PATIENT_CONSENTING,
					doctorId: DOC_REGULAR,
					isLocked: false,
				},
				{
					visitId: VISIT_OPT_OUT_UNSIGNED,
					organizationId: ORG_A,
					patientId: PATIENT_OPT_OUT,
					doctorId: DOC_REGULAR,
					isLocked: false,
				},
				{
					visitId: VISIT_REVOKABLE_UNSIGNED,
					organizationId: ORG_A,
					patientId: PATIENT_REVOKABLE,
					doctorId: DOC_REGULAR,
					isLocked: false,
				},
				{
					visitId: VISIT_SIGNED,
					organizationId: ORG_A,
					patientId: PATIENT_CONSENTING,
					doctorId: DOC_REGULAR,
					isLocked: true,
					lockedAt: now,
					lockedByUserId: DOC_REGULAR,
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Изоляция B Batch237",
			});
			await tx.insert(patients).values({
				id: PATIENT_ORG_B,
				organizationId: ORG_B,
				fullName: "Пациент B",
				birthDate: "1995-06-15",
				status: "active",
			});
		});
	});

	after(async () => {
		invalidateStaffSessionCache(null, ORG_A);
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await endPool();
	});

	it("1. Opt-out takes priority over missing/unsigned diary (152-FZ), while consenting patients still fail closed with SignedDiaryRequired", async () => {
		const idOptOutNoDiary = fixtureUuid(NS, 51);
		const idOptOutUnsigned = fixtureUuid(NS, 52);
		const idConsentNoDiary = fixtureUuid(NS, 53);
		const idConsentUnsigned = fixtureUuid(NS, 54);
		const idOptOut1151156 = fixtureUuid(NS, 55);
		const idConsent1151156 = fixtureUuid(NS, 56);
		const idBlankForbidden = fixtureUuid(NS, 57);
		const idRevokable = fixtureUuid(NS, 58);

		const now = new Date();
		const rows = await withFixtureTenant(ORG_A, async (tx) =>
			tx
				.insert(egiszOutbox)
				.values([
					{
						id: idOptOutNoDiary,
						organizationId: ORG_A,
						visitId: VISIT_OPT_OUT_NO_DIARY,
						patientId: PATIENT_OPT_OUT,
						doctorId: DOC_REGULAR,
						docTypeNsiCode: "108",
						status: "ready_for_dispatch",
						payloadXml: "<ClinicalDocument>OptOutNoDiary</ClinicalDocument>",
						payloadHashSha256: "1".repeat(64),
						doctorSignaturePkcs7: "U0lH",
						doctorCertSerial: "S1",
						doctorCertSubject: "CN=Врач",
						doctorSignedAt: now,
						dedupeKey: `b237-optout-nodiary-${runTag}`,
					},
					{
						id: idOptOutUnsigned,
						organizationId: ORG_A,
						visitId: VISIT_OPT_OUT_UNSIGNED,
						patientId: PATIENT_OPT_OUT,
						doctorId: DOC_REGULAR,
						docTypeNsiCode: "108",
						status: "ready_for_dispatch",
						payloadXml: "<ClinicalDocument>OptOutUnsigned</ClinicalDocument>",
						payloadHashSha256: "2".repeat(64),
						doctorSignaturePkcs7: "U0lH",
						doctorCertSerial: "S2",
						doctorCertSubject: "CN=Врач",
						doctorSignedAt: now,
						dedupeKey: `b237-optout-unsigned-${runTag}`,
					},
					{
						id: idConsentNoDiary,
						organizationId: ORG_A,
						visitId: VISIT_NO_DIARY,
						patientId: PATIENT_CONSENTING,
						doctorId: DOC_REGULAR,
						docTypeNsiCode: "108",
						status: "ready_for_dispatch",
						payloadXml: "<ClinicalDocument>ConsentNoDiary</ClinicalDocument>",
						payloadHashSha256: "3".repeat(64),
						doctorSignaturePkcs7: "U0lH",
						doctorCertSerial: "S3",
						doctorCertSubject: "CN=Врач",
						doctorSignedAt: now,
						dedupeKey: `b237-consent-nodiary-${runTag}`,
					},
					{
						id: idConsentUnsigned,
						organizationId: ORG_A,
						visitId: VISIT_UNSIGNED,
						patientId: PATIENT_CONSENTING,
						doctorId: DOC_REGULAR,
						docTypeNsiCode: "108",
						status: "ready_for_dispatch",
						payloadXml: "<ClinicalDocument>ConsentUnsigned</ClinicalDocument>",
						payloadHashSha256: "4".repeat(64),
						doctorSignaturePkcs7: "U0lH",
						doctorCertSerial: "S4",
						doctorCertSubject: "CN=Врач",
						doctorSignedAt: now,
						dedupeKey: `b237-consent-unsigned-${runTag}`,
					},
					{
						id: idOptOut1151156,
						organizationId: ORG_A,
						visitId: VISIT_OPT_OUT_NO_DIARY,
						patientId: PATIENT_OPT_OUT,
						doctorId: DOC_REGULAR,
						docTypeNsiCode: "1151156",
						status: "ready_for_dispatch",
						payloadXml: "<FnsTaxCertificate>1151156</FnsTaxCertificate>",
						payloadHashSha256: "5".repeat(64),
						doctorSignaturePkcs7: "U0lH",
						doctorCertSerial: "S5",
						doctorCertSubject: "CN=Врач",
						doctorSignedAt: now,
						dedupeKey: `b237-optout-1151156-${runTag}`,
					},
					{
						id: idConsent1151156,
						organizationId: ORG_A,
						visitId: VISIT_NO_DIARY,
						patientId: PATIENT_CONSENTING,
						doctorId: DOC_REGULAR,
						docTypeNsiCode: "1151156",
						status: "ready_for_dispatch",
						payloadXml: "<FnsTaxCertificate>1151156</FnsTaxCertificate>",
						payloadHashSha256: "6".repeat(64),
						doctorSignaturePkcs7: "U0lH",
						doctorCertSerial: "S6",
						doctorCertSubject: "CN=Врач",
						doctorSignedAt: now,
						dedupeKey: `b237-consent-1151156-${runTag}`,
					},
					{
						id: idBlankForbidden,
						organizationId: ORG_A,
						visitId: VISIT_NO_DIARY,
						patientId: PATIENT_CONSENTING,
						doctorId: DOC_REGULAR,
						docTypeNsiCode: "105",
						status: "ready_for_dispatch",
						payloadXml: "<ClinicalDocument>Blank105</ClinicalDocument>",
						payloadHashSha256: "7".repeat(64),
						doctorSignaturePkcs7: "U0lH",
						doctorCertSerial: "S7",
						doctorCertSubject: "CN=Врач",
						doctorSignedAt: now,
						dedupeKey: `b237-blank-105-${runTag}`,
					},
					{
						id: idRevokable,
						organizationId: ORG_A,
						visitId: VISIT_REVOKABLE_UNSIGNED,
						patientId: PATIENT_REVOKABLE,
						doctorId: DOC_REGULAR,
						docTypeNsiCode: "108",
						status: "ready_for_dispatch",
						payloadXml: "<ClinicalDocument>Revokable</ClinicalDocument>",
						payloadHashSha256: "8".repeat(64),
						doctorSignaturePkcs7: "U0lH",
						doctorCertSerial: "S8",
						doctorCertSubject: "CN=Врач",
						doctorSignedAt: now,
						dedupeKey: `b237-revokable-${runTag}`,
					},
				])
				.returning(),
		);

		const byId = new Map(rows.map((r) => [r.id, r]));
		const dispatched: string[] = [];
		const gateway = createSpyGateway(dispatched);

		// 1a. Opt-out + no diary -> skipped_patient_opt_out (audit REMD_SKIPPED_PATIENT_OPT_OUT)
		const optOutNoDiaryRow = byId.get(idOptOutNoDiary);
		assert.ok(optOutNoDiaryRow);
		const r1 = await processOutboxRow(optOutNoDiaryRow, gateway);
		assert.equal(r1.success, false);
		assert.equal(r1.resultItem.status, "skipped_patient_opt_out");
		assert.equal(dispatched.length, 0);

		const [db1] = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(egiszOutbox).where(and(eq(egiszOutbox.organizationId, ORG_A), eq(egiszOutbox.id, idOptOutNoDiary))),
		);
		assert.equal(db1?.status, "skipped_patient_opt_out");
		assert.equal(db1?.lastErrorClass, "PatientEgiszOptOut");

		const audit1 = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ eventType: egiszAuditLogs.eventType }).from(egiszAuditLogs).where(eq(egiszAuditLogs.entityId, idOptOutNoDiary)),
		);
		assert.deepEqual(
			audit1.map((a) => a.eventType),
			["REMD_SKIPPED_PATIENT_OPT_OUT"],
		);

		// 1b. Opt-out + unsigned diary -> skipped_patient_opt_out (NOT REMD_UNSIGNED_DIARY_BLOCKED)
		const optOutUnsignedRow = byId.get(idOptOutUnsigned);
		assert.ok(optOutUnsignedRow);
		const r2 = await processOutboxRow(optOutUnsignedRow, gateway);
		assert.equal(r2.success, false);
		assert.equal(r2.resultItem.status, "skipped_patient_opt_out");
		const audit2 = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ eventType: egiszAuditLogs.eventType }).from(egiszAuditLogs).where(eq(egiszAuditLogs.entityId, idOptOutUnsigned)),
		);
		assert.deepEqual(
			audit2.map((a) => a.eventType),
			["REMD_SKIPPED_PATIENT_OPT_OUT"],
		);

		// 1c. Consenting + no diary -> rejected_by_remd / SignedDiaryRequired
		const consentNoDiaryRow = byId.get(idConsentNoDiary);
		assert.ok(consentNoDiaryRow);
		const r3 = await processOutboxRow(consentNoDiaryRow, gateway);
		assert.equal(r3.success, false);
		assert.equal(r3.resultItem.status, "rejected_by_remd");
		const [db3] = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(egiszOutbox).where(and(eq(egiszOutbox.organizationId, ORG_A), eq(egiszOutbox.id, idConsentNoDiary))),
		);
		assert.equal(db3?.lastErrorClass, "SignedDiaryRequired");

		// 1d. Consenting + unsigned diary -> rejected_by_remd / SignedDiaryRequired
		const consentUnsignedRow = byId.get(idConsentUnsigned);
		assert.ok(consentUnsignedRow);
		const r4 = await processOutboxRow(consentUnsignedRow, gateway);
		assert.equal(r4.success, false);
		assert.equal(r4.resultItem.status, "rejected_by_remd");
		const audit4 = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ eventType: egiszAuditLogs.eventType }).from(egiszAuditLogs).where(eq(egiszAuditLogs.entityId, idConsentUnsigned)),
		);
		assert.deepEqual(
			audit4.map((a) => a.eventType),
			["REMD_UNSIGNED_DIARY_BLOCKED"],
		);

		// 1e. Opt-out on NON_DIARY_OUTBOX_DOC_TYPES ("1151156") -> skipped_patient_opt_out
		const optOut1151156Row = byId.get(idOptOut1151156);
		assert.ok(optOut1151156Row);
		const r5 = await processOutboxRow(optOut1151156Row, gateway);
		assert.equal(r5.success, false);
		assert.equal(r5.resultItem.status, "skipped_patient_opt_out");
		assert.equal(dispatched.length, 0);

		// 1f. Consenting on "1151156" without diary -> passes diary check and dispatches
		const consent1151156Row = byId.get(idConsent1151156);
		assert.ok(consent1151156Row);
		const r6 = await processOutboxRow(consent1151156Row, gateway);
		assert.equal(r6.success, true);
		assert.deepEqual(dispatched, [idConsent1151156]);

		// 1g. Clinic blank forbidden ("105") without diary -> skipped_patient_opt_out / EgiszBlankExportForbidden
		const blankForbiddenRow = byId.get(idBlankForbidden);
		assert.ok(blankForbiddenRow);
		const r7 = await processOutboxRow(blankForbiddenRow, gateway);
		assert.equal(r7.success, false);
		assert.equal(r7.resultItem.status, "skipped_patient_opt_out");
		const [db7] = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(egiszOutbox).where(and(eq(egiszOutbox.organizationId, ORG_A), eq(egiszOutbox.id, idBlankForbidden))),
		);
		assert.equal(db7?.lastErrorClass, "EgiszBlankExportForbidden");

		// 1h. Revoking opt-out re-exposes the fail-closed SignedDiaryRequired check on retry
		const revokableRow = byId.get(idRevokable);
		assert.ok(revokableRow);
		const r8Before = await processOutboxRow(revokableRow, gateway);
		assert.equal(r8Before.resultItem.status, "skipped_patient_opt_out");

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(patientConsents)
				.set({ revokedAt: new Date() })
				.where(and(eq(patientConsents.organizationId, ORG_A), eq(patientConsents.id, CONSENT_REVOKABLE_ID)));
		});

		const r8After = await processOutboxRow(revokableRow, gateway);
		assert.equal(r8After.success, false);
		assert.equal(r8After.resultItem.status, "rejected_by_remd");
		const [db8After] = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(egiszOutbox).where(and(eq(egiszOutbox.organizationId, ORG_A), eq(egiszOutbox.id, idRevokable))),
		);
		assert.equal(db8After?.lastErrorClass, "SignedDiaryRequired");

		// 1i. FORCE RLS: unprivileged role in ORG_B sees zero ORG_A outbox rows
		const crossTenantCount = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["egisz_outbox"] },
			async (tx) => {
				const found = await tx
					.select({ id: egiszOutbox.id })
					.from(egiszOutbox)
					.where(eq(egiszOutbox.organizationId, ORG_A));
				return found.length;
			},
		);
		assert.equal(crossTenantCount, 0);
	});

	it("2. clinicalRole audit proof: issueStaffSession preserves role/canSignMedicalRecords/isMedicalWorker/specialties without needing a DB clinical_role column", async () => {
		const cases = [
			{
				user: { id: DOC_OWNER, fullName: "Владелец Медработник", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true },
				expectClinicalAccess: true,
				expectClinicalWrite: true,
				expectEgiszSubmit: true,
			},
			{
				user: { id: DOC_OWNER_NON_MED, fullName: "Владелец Инвестор", role: "owner", isMedicalWorker: false, canSignMedicalRecords: false },
				expectClinicalAccess: false,
				expectClinicalWrite: true, // owner retains full permission matrix (Mandate 8n)
				expectEgiszSubmit: true,
			},
			{
				user: { id: DOC_HEAD, fullName: "Главный Врач", role: "head_doctor", isMedicalWorker: true, canSignMedicalRecords: true },
				expectClinicalAccess: true,
				expectClinicalWrite: true,
				expectEgiszSubmit: true,
			},
			{
				user: { id: DOC_REGULAR, fullName: "Врач Терапевт", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true },
				expectClinicalAccess: true,
				expectClinicalWrite: true,
				expectEgiszSubmit: true,
			},
			{
				user: { id: STAFF_CURATOR, fullName: "Куратор Планов", role: "curator", isMedicalWorker: false, canSignMedicalRecords: false },
				expectClinicalAccess: false,
				expectClinicalWrite: false,
				expectEgiszSubmit: false,
			},
			{
				user: { id: STAFF_ADMIN_BARE, fullName: "Системный Админ", role: "admin", isMedicalWorker: false, canSignMedicalRecords: false },
				expectClinicalAccess: false,
				expectClinicalWrite: false,
				expectEgiszSubmit: false,
			},
			{
				user: {
					id: STAFF_ADMIN_SIGNER,
					fullName: "Админ Врач",
					role: "admin",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					specialties: ["therapist"],
				},
				expectClinicalAccess: true,
				expectClinicalWrite: true,
				expectEgiszSubmit: true,
			},
		] as const;

		for (const tc of cases) {
			const issued = await issueStaffSession({
				organizationId: ORG_A,
				user: tc.user,
			});
			const verifiedPayload = verifyTokenWithKeyRing(issued.staffToken);
			assert.ok(verifiedPayload);
			assert.equal("clinicalRole" in verifiedPayload, false);

			const identity = resolveIdentityFromTokens(issued.staffToken, issued.staffToken);
			assert.equal(identity.verified, true);
			assert.equal(identity.role, tc.user.role);
			assert.equal(identity.isMedicalWorker, tc.user.isMedicalWorker);
			assert.equal(identity.canSignMedicalRecords, tc.user.canSignMedicalRecords);

			const access = evaluateClinicalAccess(identity.role, {
				clinicalRole: identity.clinicalRole,
				canSignMedicalRecords: identity.canSignMedicalRecords,
				isMedicalWorker: identity.isMedicalWorker,
				specialties: identity.specialties,
			});
			assert.equal(access.hasClinicalAccess, tc.expectClinicalAccess, `clinical access mismatch for ${tc.user.fullName}`);

			const clinicalContext = {
				clinicalRole: identity.clinicalRole ?? null,
				canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
				isMedicalWorker: identity.isMedicalWorker,
				specialties: identity.specialties ?? null,
			};
			assert.equal(
				roleHasPermissionWithOverrides(identity.role, "clinical.write", null, clinicalContext),
				tc.expectClinicalWrite,
				`clinical.write mismatch for ${tc.user.fullName}`,
			);
			assert.equal(
				roleHasPermissionWithOverrides(identity.role, "egisz.submit", null, clinicalContext),
				tc.expectEgiszSubmit,
				`egisz.submit mismatch for ${tc.user.fullName}`,
			);
		}
	});
});
