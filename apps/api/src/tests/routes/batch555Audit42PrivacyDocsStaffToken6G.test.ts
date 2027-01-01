/**
 * Batch555 — Audit42-RO Privacy, Security, Family Integrity, Docs & StaffToken 6G Regression Suite.
 * Real PostgreSQL 18 + FORCE RLS (zero SUT mocks for business rules).
 */

import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { staffProfileExtendedSchema } from "../../../../../packages/shared/src/security/staffValidation.js";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	auditEvents,
	clinics,
	familyGroups,
	generatedDocuments,
	migrationBundles,
	migrationBundleSources,
	migrationRuns,
	migrationSourceMerges,
	migrationStagingRecords,
	organizations,
	patientConsents,
	patientRelationships,
	patients,
	payments,
	pepAgreements,
	serviceCatalogItems,
	users,
} from "../../db/schema.js";
import { queryPatientDuplicateCandidates } from "../../db/patientsQueryModules/patientMergeAndArchiveQuery.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { requireExecutiveAccess } from "../../routes/analytics/executiveAccessGuard.js";
import { register as registerAuditFacts } from "../../routes/documents/auditFacts.js";
import { register as registerDocumentHtml } from "../../routes/documents/html.js";
import { register as registerDocumentIssue } from "../../routes/documents/issue.js";
import { register as registerNdflCalculator } from "../../routes/documents/ndflCalculator.js";
import { register as registerDocumentPdf } from "../../routes/documents/pdf.js";
import { PORTAL_ALLOWED_DOC_KINDS } from "../../routes/documents/query.js";
import { register as registerDocumentSignature } from "../../routes/documents/signature.js";
import { register as registerStatutoryForms } from "../../routes/documents/statutoryForms.js";
import { register as registerTaxXml } from "../../routes/documents/taxXml.js";
import { registerHardwareRoutes } from "../../routes/hardware.js";
import { registerPatientRelationshipsRoutes } from "../../routes/patientRelationships.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { registerClinicalWorkloadReportsRoutes } from "../../routes/reports/clinicalWorkloadReportsRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { invalidateRoleMatrixCache } from "../../security/permissions.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	normalizeRuPhoneE164,
	runDualSourceMerge,
} from "../../services/migration/m7/dualSourceMergeService.js";
import { renderStandalonePdnConsentA4 } from "../../services/documents/statutoryLegalFormsService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch555-audit42-${randomUUID()}`;
const ORG_RU = fixtureUuid(NS, 1);
const ORG_ONE_CHAIR = fixtureUuid(NS, 2);
const ORG_KZ = fixtureUuid(NS, 3);
const ORG_SOLO = fixtureUuid(NS, 4);
const ALL_ORGS = [ORG_RU, ORG_ONE_CHAIR, ORG_KZ, ORG_SOLO] as const;

const CLINIC_RU = fixtureUuid(NS, 10);
const CLINIC_ONE_CHAIR = fixtureUuid(NS, 11);
const CLINIC_KZ = fixtureUuid(NS, 12);
const CLINIC_SOLO = fixtureUuid(NS, 13);

const OWNER_RU = fixtureUuid(NS, 20);
const DIRECTOR_RU = fixtureUuid(NS, 21);
const DOCTOR_RU = fixtureUuid(NS, 22);
const ACCOUNTANT_RU = fixtureUuid(NS, 23);
const DOCTOR_ONE_CHAIR = fixtureUuid(NS, 24);
const OWNER_KZ = fixtureUuid(NS, 25);
const DOCTOR_SOLO = fixtureUuid(NS, 26);

const PAT_ADULT_RU = fixtureUuid(NS, 30);
const PAT_MINOR_RU = fixtureUuid(NS, 31);
const PAT_ADULT2_RU = fixtureUuid(NS, 32);
const PAT_ARCHIVED_RU = fixtureUuid(NS, 33);
const PAT_YO_RU = fixtureUuid(NS, 34);
const PAT_KZ = fixtureUuid(NS, 35);
const PAT_MERGE_MINOR = fixtureUuid(NS, 36);
const PAT_MERGE_UNICODE = fixtureUuid(NS, 37);

const SVC_RU = fixtureUuid(NS, 40);
const SVC_KZ = fixtureUuid(NS, 41);

const DOC_DRAFT_PORTAL = fixtureUuid(NS, 50);
const DOC_ISSUED_NO_SNAP = fixtureUuid(NS, 51);
const DOC_ISSUED_ALLOWED = fixtureUuid(NS, 52);
const DOC_ISSUED_LOG_FORBIDDEN = fixtureUuid(NS, 53);
const DOC_ARCHIVED = fixtureUuid(NS, 54);
const DOC_SIGN_CANVAS = fixtureUuid(NS, 55);
const DOC_SIGN_ENOSPC = fixtureUuid(NS, 56);
const DOC_TAX_ISSUE_APP = fixtureUuid(NS, 57);
const DOC_TAX_ISSUE_CERT = fixtureUuid(NS, 58);

const PAY_TAX_RU = fixtureUuid(NS, 60);
const BUNDLE_PRIMARY = fixtureUuid(NS, 70);
const BUNDLE_SECONDARY = fixtureUuid(NS, 71);
const RUN_SECONDARY = fixtureUuid(NS, 72);
const STAGING_ADULT = fixtureUuid(NS, 73);
const STAGING_UNICODE = fixtureUuid(NS, 74);
const STAGING_EMPTY = fixtureUuid(NS, 75);

const TEST_SECRET = "batch555-synthetic-secret-key-0123456789abcdef";
const ALLOWED_HTML = "<!doctype html><html><body><p>Issued consent B555</p></body></html>";
const ALLOWED_SHA = createHash("sha256").update(ALLOWED_HTML, "utf8").digest("hex");

function calendarDateYearsAgo(yearsAgo: number, dayOffset = 0): string {
	const d = new Date();
	d.setUTCFullYear(d.getUTCFullYear() - yearsAgo);
	d.setUTCDate(d.getUTCDate() + dayOffset);
	return d.toISOString().slice(0, 10);
}

describe("Batch555 Audit42-RO: Privacy, Family Guards, Docs, StaffToken & E/Yo (PG18 6G)", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	let app: FastifyInstance;
	let clinicTokenRu = "";
	let clinicTokenOneChair = "";
	let clinicTokenKz = "";
	let clinicTokenSolo = "";
	let ownerTokenRu = "";
	let directorTokenRu = "";
	let doctorTokenRu = "";
	let accountantTokenRu = "";
	let doctorTokenOneChair = "";
	let ownerTokenKz = "";
	let doctorTokenSolo = "";
	let portalTokenAdultRu = "";
	let tmpDocDir = "";
	let prevCwd = "";
	const errorLogs: unknown[] = [];

	const headers = (clinicToken: string, staffToken: string, withIdem = false) => ({
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		authorization: `Bearer ${staffToken}`,
		...(withIdem ? { "idempotency-key": generateUuidV7() } : {}),
	});

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		for (const orgId of ALL_ORGS) invalidateRoleMatrixCache(orgId);
		await purgeFixtureOrganizations([...ALL_ORGS]);

		// Redirect .dente-data/documents to an isolated tmpdir so ENOSPC snapshot test can place a directory at stamped path
		prevCwd = process.cwd();
		tmpDocDir = await fs.mkdtemp(path.join(os.tmpdir(), "dente-b555-docs-"));
		const snapDir = path.join(tmpDocDir, ".dente-data", "documents");
		await fs.mkdir(snapDir, { recursive: true });
		await fs.writeFile(path.join(snapDir, `${DOC_ISSUED_ALLOWED}.html`), ALLOWED_HTML, "utf8");
		// Place a directory at `${DOC_SIGN_ENOSPC}.stamped.html` so atomic rename fails with EISDIR/EPERM
		await fs.mkdir(path.join(snapDir, `${DOC_SIGN_ENOSPC}.stamped.html`), { recursive: true });
		process.chdir(tmpDocDir);

		const now = new Date();
		const adultBirth = calendarDateYearsAgo(35);
		const minorBirth = calendarDateYearsAgo(17, 15);
		const childBirth = calendarDateYearsAgo(10);

		await withFixtureTenant(ORG_RU, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_RU,
				name: "Клиника Б555 RU",
				clinicMode: "small_clinic",
				countryCode: "RU",
				inn: "7707083893",
				ogrn: "1027700132195",
				legalAddress: "г. Москва, ул. Тестовая, 1",
				medicalLicenseNumber: "Л041-01137-77/00555555",
			});
			await tx.insert(clinics).values({
				id: CLINIC_RU,
				organizationId: ORG_RU,
				name: "Филиал RU",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(users).values([
				{ id: OWNER_RU, organizationId: ORG_RU, fullName: "Владелец RU", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
				{ id: DIRECTOR_RU, organizationId: ORG_RU, fullName: "Директор RU", role: "director", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: DOCTOR_RU, organizationId: ORG_RU, fullName: "Врач RU", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
				{ id: ACCOUNTANT_RU, organizationId: ORG_RU, fullName: "Бухгалтер RU", role: "accountant", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
			]);
			await tx.insert(patients).values([
				{ id: PAT_ADULT_RU, organizationId: ORG_RU, fullName: "Взрослый Пациент Б555", birthDate: adultBirth, phone: "+79161112233", status: "active" },
				{ id: PAT_MINOR_RU, organizationId: ORG_RU, fullName: "Подросток Пограничный Б555", birthDate: minorBirth, phone: "+79161112244", status: "active" },
				{ id: PAT_ADULT2_RU, organizationId: ORG_RU, fullName: "Второй Взрослый Б555", birthDate: adultBirth, phone: "+79161112255", status: "active" },
				{ id: PAT_ARCHIVED_RU, organizationId: ORG_RU, fullName: "Архивный Пациент Б555", birthDate: adultBirth, phone: "+79161112266", status: "archived" },
				{ id: PAT_YO_RU, organizationId: ORG_RU, fullName: "Пётр", birthDate: "1991-04-12", phone: "+79165556677", status: "active" },
				{ id: PAT_MERGE_MINOR, organizationId: ORG_RU, fullName: "Сидоров Иван", birthDate: childBirth, phone: "+79039998877", status: "active" },
				{ id: PAT_MERGE_UNICODE, organizationId: ORG_RU, fullName: "Қасымов Нұрлан", birthDate: "1988-05-05", phone: "+77015554433", status: "active" },
			]);
			await tx.insert(serviceCatalogItems).values({
				id: SVC_RU,
				organizationId: ORG_RU,
				code: "B555-SVC-RU",
				title: "Услуга RU Б555",
				priceKopecks: 200_000n,
				basePriceKopecks: 200_000n,
			});
			await tx.insert(generatedDocuments).values([
				{
					id: DOC_DRAFT_PORTAL,
					organizationId: ORG_RU,
					patientId: PAT_ADULT_RU,
					kind: "informed_consent",
					status: "draft",
					title: "Черновик ИДС",
				},
				{
					id: DOC_ISSUED_NO_SNAP,
					organizationId: ORG_RU,
					patientId: PAT_ADULT_RU,
					kind: "informed_consent",
					status: "issued",
					title: "Выданный документ без снимка",
					issuedAt: now,
				},
				{
					id: DOC_ISSUED_ALLOWED,
					organizationId: ORG_RU,
					patientId: PAT_ADULT_RU,
					kind: "informed_consent",
					status: "issued",
					title: "Выданное ИДС со снимком",
					issuedAt: now,
					issuedSnapshotSha256: ALLOWED_SHA,
					issuedSnapshotCreatedAt: now,
				},
				{
					id: DOC_ISSUED_LOG_FORBIDDEN,
					organizationId: ORG_RU,
					patientId: PAT_ADULT_RU,
					kind: "anesthesia_consent_log",
					status: "issued",
					title: "Внутренний журнал анестезии",
					issuedAt: now,
					issuedSnapshotSha256: ALLOWED_SHA,
					issuedSnapshotCreatedAt: now,
				},
				{
					id: DOC_ARCHIVED,
					organizationId: ORG_RU,
					patientId: PAT_ARCHIVED_RU,
					kind: "paid_medical_services_contract",
					status: "issued",
					title: "Договор архивного пациента",
					issuedAt: now,
				},
				{
					id: DOC_SIGN_CANVAS,
					organizationId: ORG_RU,
					patientId: PAT_ADULT_RU,
					kind: "informed_consent",
					status: "draft",
					title: "ИДС планшет Б555",
				},
				{
					id: DOC_SIGN_ENOSPC,
					organizationId: ORG_RU,
					patientId: PAT_ADULT_RU,
					kind: "informed_consent",
					status: "issued",
					title: "ИДС ENOSPC Б555",
					issuedAt: now,
					issuedSnapshotSha256: ALLOWED_SHA,
					issuedSnapshotCreatedAt: now,
				},
				{
					id: DOC_TAX_ISSUE_APP,
					organizationId: ORG_RU,
					patientId: PAT_ADULT_RU,
					kind: "tax_deduction_application",
					status: "draft",
					taxYear: 2026,
					taxPayerInn: "770123456789",
					title: "Заявление НДФЛ Б555",
					payloadJson: JSON.stringify({
						taxDeductionApplication: {
							requestedTaxYear: 2026,
							requestedForm: "knd_1151156",
							taxpayerFullName: "Взрослый Пациент Б555",
							taxpayerInn: "770123456789",
							taxpayerBirthDate: adultBirth,
							taxpayerIdentityDocument: "4501 123456",
							relationshipToPatient: "self",
							selectedPaymentIds: [PAY_TAX_RU],
							deliveryChannel: "pdf",
							contactForReadyDocument: "+79161112233",
							requestedAt: "2026-06-01",
							duplicateWarningAccepted: true,
						},
					}),
				},
				{
					id: DOC_TAX_ISSUE_CERT,
					organizationId: ORG_RU,
					patientId: PAT_ADULT_RU,
					kind: "tax_deduction_certificate",
					status: "draft",
					taxYear: 2026,
					taxPayerInn: "770123456789",
					title: "Справка НДФЛ Б555",
					payloadJson: JSON.stringify({
						taxPaymentSelection: {
							selectedPaymentIds: [PAY_TAX_RU],
						},
					}),
				},
			]);
			await tx.insert(payments).values({
				id: PAY_TAX_RU,
				organizationId: ORG_RU,
				patientId: PAT_ADULT_RU,
				amountKopecks: 500_000n,
				method: "card",
				status: "paid",
				paidAt: new Date("2026-05-15T10:00:00.000Z"),
				fiscalReceiptNumber: "FD-B555-1",
				clientMutationId: generateUuidV7(),
			});
			await tx.insert(migrationBundles).values([
				{ id: BUNDLE_PRIMARY, organizationId: ORG_RU, title: "Primary B555", connectorKind: "file_bundle", status: "ready_for_commit" },
				{ id: BUNDLE_SECONDARY, organizationId: ORG_RU, title: "Secondary B555", connectorKind: "file_bundle", status: "ready_for_commit" },
			]);
			await tx.insert(migrationRuns).values({
				id: RUN_SECONDARY,
				organizationId: ORG_RU,
				bundleId: BUNDLE_SECONDARY,
				sourceName: "b555.csv",
				sourceKind: "delimited",
				status: "completed",
			});
			await tx.insert(migrationBundleSources).values({
				organizationId: ORG_RU,
				bundleId: BUNDLE_SECONDARY,
				runId: RUN_SECONDARY,
				sourceKey: "crm-patients",
				sourceKind: "table",
				detectedEntityKind: "patients",
			});
			await tx.insert(migrationStagingRecords).values([
				{
					id: STAGING_ADULT,
					organizationId: ORG_RU,
					runId: RUN_SECONDARY,
					entityKind: "patient",
					sourceRowNumber: 1,
					rawHash: "b555-hash-1",
					rawJson: { fullName: "Сидорова Мария", birthDate: "1982-03-10", phone: "+79039998877" },
				},
				{
					id: STAGING_UNICODE,
					organizationId: ORG_RU,
					runId: RUN_SECONDARY,
					entityKind: "patient",
					sourceRowNumber: 2,
					rawHash: "b555-hash-2",
					rawJson: { fullName: "Қасымов Нұрлан", birthDate: "1988-05-05", email: "nurlan@kz.test" },
				},
				{
					id: STAGING_EMPTY,
					organizationId: ORG_RU,
					runId: RUN_SECONDARY,
					entityKind: "patient",
					sourceRowNumber: 3,
					rawHash: "b555-hash-3",
					rawJson: { phone: "+79990001122" },
				},
			]);
		});

		await withFixtureTenant(ORG_ONE_CHAIR, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ONE_CHAIR,
				name: "Клиника One Chair Б555",
				clinicMode: "one_chair",
				countryCode: "RU",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ONE_CHAIR,
				organizationId: ORG_ONE_CHAIR,
				name: "One Chair филиал",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: DOCTOR_ONE_CHAIR,
				organizationId: ORG_ONE_CHAIR,
				fullName: "Наёмный Врач One Chair",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_KZ, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_KZ,
				name: "Клиника KZ Б555",
				clinicMode: "small_clinic",
				countryCode: "KZ",
				currencyCode: "KZT",
			});
			await tx.insert(clinics).values({
				id: CLINIC_KZ,
				organizationId: ORG_KZ,
				name: "Алматы филиал",
				timezone: "Asia/Almaty",
			});
			await tx.insert(users).values({
				id: OWNER_KZ,
				organizationId: ORG_KZ,
				fullName: "Владелец KZ",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_KZ,
				organizationId: ORG_KZ,
				fullName: "Әбенова Әлия",
				birthDate: "1990-02-02",
				phone: "+77011234567",
				status: "active",
			});
			await tx.insert(serviceCatalogItems).values({
				id: SVC_KZ,
				organizationId: ORG_KZ,
				code: "B555-SVC-KZ",
				title: "Услуга KZ Б555",
				priceKopecks: 150_000n,
				basePriceKopecks: 150_000n,
			});
		});

		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO,
				name: "Соло Практика Б555",
				clinicMode: "solo_doctor",
				countryCode: "RU",
			});
			await tx.insert(clinics).values({
				id: CLINIC_SOLO,
				organizationId: ORG_SOLO,
				name: "Соло Кабинет",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: DOCTOR_SOLO,
				organizationId: ORG_SOLO,
				fullName: "Соло Врач Б555",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
		});

		const secret = authTokenSecret();
		clinicTokenRu = signToken({ organizationId: ORG_RU, clinicId: CLINIC_RU, type: "clinic" }, secret, 3600);
		clinicTokenOneChair = signToken({ organizationId: ORG_ONE_CHAIR, clinicId: CLINIC_ONE_CHAIR, type: "clinic" }, secret, 3600);
		clinicTokenKz = signToken({ organizationId: ORG_KZ, clinicId: CLINIC_KZ, type: "clinic" }, secret, 3600);
		clinicTokenSolo = signToken({ organizationId: ORG_SOLO, clinicId: CLINIC_SOLO, type: "clinic" }, secret, 3600);

		ownerTokenRu = (await issueStaffSession({ organizationId: ORG_RU, user: { id: OWNER_RU, fullName: "Владелец RU", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true } })).staffToken;
		directorTokenRu = (await issueStaffSession({ organizationId: ORG_RU, user: { id: DIRECTOR_RU, fullName: "Директор RU", role: "director", isMedicalWorker: false, canSignMedicalRecords: false } })).staffToken;
		doctorTokenRu = (await issueStaffSession({ organizationId: ORG_RU, user: { id: DOCTOR_RU, fullName: "Врач RU", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true } })).staffToken;
		accountantTokenRu = (await issueStaffSession({ organizationId: ORG_RU, user: { id: ACCOUNTANT_RU, fullName: "Бухгалтер RU", role: "accountant", isMedicalWorker: false, canSignMedicalRecords: false } })).staffToken;
		doctorTokenOneChair = (await issueStaffSession({ organizationId: ORG_ONE_CHAIR, user: { id: DOCTOR_ONE_CHAIR, fullName: "Наёмный Врач One Chair", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true } })).staffToken;
		ownerTokenKz = (await issueStaffSession({ organizationId: ORG_KZ, user: { id: OWNER_KZ, fullName: "Владелец KZ", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true } })).staffToken;
		doctorTokenSolo = (await issueStaffSession({ organizationId: ORG_SOLO, user: { id: DOCTOR_SOLO, fullName: "Соло Врач Б555", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true } })).staffToken;
		portalTokenAdultRu = signToken(
			{ sub: PAT_ADULT_RU, organizationId: ORG_RU, kind: PORTAL_TOKEN_KIND },
			secret,
			3600,
		);

		app = await createIdempotentTenantTestApp();
		app.addHook("onRequest", async (req) => {
			const origError = req.log.error.bind(req.log);
			req.log.error = ((...args: unknown[]) => {
				errorLogs.push(args);
				return origError(...(args as [unknown]));
			}) as typeof req.log.error;
		});
		app.get("/test-exec", async (req, reply) => {
			const ok = await requireExecutiveAccess(req, reply);
			if (!ok) return;
			return reply.send({ ok: true, organizationId: ok });
		});
		await registerPatientRelationshipsRoutes(app);
		await registerStatutoryForms(app);
		await registerDocumentHtml(app);
		await registerDocumentPdf(app);
		await registerDocumentIssue(app);
		await registerDocumentSignature(app);
		await registerTaxXml(app);
		await registerNdflCalculator(app);
		await registerAuditFacts(app);
		await registerClinicalWorkloadReportsRoutes(app);
		await registerHardwareRoutes(app);
		await app.ready();
	});

	after(async () => {
		try {
			await app?.close();
			if (prevCwd) process.chdir(prevCwd);
			if (tmpDocDir) await fs.rm(tmpDocDir, { recursive: true, force: true });
			for (const uid of [OWNER_RU, DIRECTOR_RU, DOCTOR_RU, ACCOUNTANT_RU]) invalidateStaffSessionCache(uid, ORG_RU);
			invalidateStaffSessionCache(DOCTOR_ONE_CHAIR, ORG_ONE_CHAIR);
			invalidateStaffSessionCache(OWNER_KZ, ORG_KZ);
			invalidateStaffSessionCache(DOCTOR_SOLO, ORG_SOLO);
			for (const orgId of ALL_ORGS) invalidateRoleMatrixCache(orgId);
			await purgeFixtureOrganizations([...ALL_ORGS]);
		} finally {
			for (const [k, v] of Object.entries(savedEnv)) {
				if (v === undefined) Reflect.deleteProperty(process.env, k);
				else process.env[k] = v;
			}
			resetAuthSecretCacheForTests();
		}
	});

	test("1. executiveAccessGuard: one_chair hired doctor -> 403, solo_doctor -> 200, director honors overrides", async () => {
		const oneChairRes = await app.inject({
			method: "GET",
			url: "/test-exec",
			headers: headers(clinicTokenOneChair, doctorTokenOneChair),
		});
		assert.equal(oneChairRes.statusCode, 403, oneChairRes.body);

		const soloRes = await app.inject({
			method: "GET",
			url: "/test-exec",
			headers: headers(clinicTokenSolo, doctorTokenSolo),
		});
		assert.equal(soloRes.statusCode, 200, soloRes.body);

		const directorOk = await app.inject({
			method: "GET",
			url: "/test-exec",
			headers: headers(clinicTokenRu, directorTokenRu),
		});
		assert.equal(directorOk.statusCode, 200, directorOk.body);

		await withTenantWriteCtx(ORG_RU, async (tx) => {
			await tx
				.update(organizations)
				.set({ workspaceFeatureFlags: { roleMatrixOverrides: { director: { "analytics.pnl": false } } } })
				.where(eq(organizations.id, ORG_RU));
		});
		invalidateRoleMatrixCache(ORG_RU);
		const directorRevoked = await app.inject({
			method: "GET",
			url: "/test-exec",
			headers: headers(clinicTokenRu, directorTokenRu),
		});
		assert.equal(directorRevoked.statusCode, 403, directorRevoked.body);

		await withTenantWriteCtx(ORG_RU, async (tx) => {
			await tx
				.update(organizations)
				.set({ workspaceFeatureFlags: {} })
				.where(eq(organizations.id, ORG_RU));
		});
		invalidateRoleMatrixCache(ORG_RU);
	});

	test("2. dualSourceMergeService: phone E.164, Unicode tokens, no minor head/payer/rep, no phantom patient name, survivorship upsert", async () => {
		assert.equal(normalizeRuPhoneE164("9165551234", null), null);
		assert.equal(normalizeRuPhoneE164("9165551234", "US"), "+19165551234");
		assert.equal(normalizeRuPhoneE164("9165551234", "RU"), "+79165551234");

		const summary = await runDualSourceMerge({
			organizationId: ORG_RU,
			primaryBundleId: BUNDLE_PRIMARY,
			actorUserId: OWNER_RU,
			input: {
				secondaryBundleId: BUNDLE_SECONDARY,
				secondarySourceType: "secondary_crm",
				autoLinkFamilyThresholdBirthYearDiff: 18,
			},
		});
		assert.equal(summary.familyCollisionGuardedCount, 1);
		assert.equal(summary.matchedFuzzyNameBirthdateCount, 1);
		assert.equal(summary.status, "completed_with_warnings");

		await withTenantReadCtx(ORG_RU, async (tx) => {
			const rels = await tx
				.select()
				.from(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, ORG_RU),
						eq(patientRelationships.patientId, PAT_MERGE_MINOR),
					),
				);
			assert.equal(rels.length, 1);
			assert.equal(rels[0]?.isLegalRepresentative, false);
			assert.equal(rels[0]?.isPrimaryPayer, false);
			assert.equal(rels[0]?.canSpendFamilyWallet, false);

			const groups = await tx
				.select()
				.from(familyGroups)
				.where(eq(familyGroups.organizationId, ORG_RU));
			assert.equal(groups.length, 1);
			assert.equal(groups[0]?.headPatientId, null, "Minor MUST NOT become family group headPatientId");

			const [unicodePat] = await tx
				.select({ email: patients.email })
				.from(patients)
				.where(eq(patients.id, PAT_MERGE_UNICODE));
			assert.equal(unicodePat?.email, "nurlan@kz.test");

			const phantomRows = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, ORG_RU),
						eq(patients.fullName, "Пациент без имени"),
					),
				);
			assert.equal(phantomRows.length, 0);

			const [mergeRow] = await tx
				.select()
				.from(migrationSourceMerges)
				.where(eq(migrationSourceMerges.organizationId, ORG_RU));
			assert.ok(mergeRow?.survivorshipPolicyJson);
			assert.equal(mergeRow?.createdByUserId, OWNER_RU);
		});
	});

	test("3. patientRelationships: default canSpendFamilyWallet=false, minor 422, PATCH audit reason, DELETE head protection", async () => {
		// Minor cannot be assigned payer/rep/consent signer
		const minorPost = await app.inject({
			method: "POST",
			url: `/api/patients/${PAT_MINOR_RU}/relationships`,
			headers: headers(clinicTokenRu, ownerTokenRu, true),
			payload: {
				relatedPatientId: PAT_ADULT_RU,
				relationshipType: "parent",
				isPrimaryPayer: true,
			},
		});
		assert.equal(minorPost.statusCode, 422, minorPost.body);
		assert.equal(minorPost.json<{ error: string }>().error, "MinorCannotHoldLegalOrPayerRights");

		// Close relative without explicit canSpendFamilyWallet defaults to FALSE
		const okPost = await app.inject({
			method: "POST",
			url: `/api/patients/${PAT_ADULT_RU}/relationships`,
			headers: headers(clinicTokenRu, ownerTokenRu, true),
			payload: {
				relatedPatientId: PAT_ADULT2_RU,
				relationshipType: "spouse",
			},
		});
		assert.equal(okPost.statusCode, 201, okPost.body);
		const relId = okPost.json<{ relationship: { id: string; canSpendFamilyWallet: boolean; isPrimaryPayer: boolean } }>().relationship.id;
		assert.equal(okPost.json<{ relationship: { canSpendFamilyWallet: boolean } }>().relationship.canSpendFamilyWallet, false);
		assert.equal(okPost.json<{ relationship: { isPrimaryPayer: boolean } }>().relationship.isPrimaryPayer, false);

		// PATCH logs isPrimaryPayer, spendLimitKopecks, relationshipType and does not leak isPrimaryPayer -> canSpendFamilyWallet
		const patchRes = await app.inject({
			method: "PATCH",
			url: `/api/patients/${PAT_ADULT_RU}/relationships/${relId}`,
			headers: headers(clinicTokenRu, ownerTokenRu, true),
			payload: {
				relationshipType: "guardian",
				isPrimaryPayer: true,
				spendLimitKopecks: 150_000,
			},
		});
		assert.equal(patchRes.statusCode, 200, patchRes.body);
		assert.equal(patchRes.json<{ relationship: { canSpendFamilyWallet: boolean } }>().relationship.canSpendFamilyWallet, false);

		await withTenantReadCtx(ORG_RU, async (tx) => {
			const [evt] = await tx
				.select({ reason: auditEvents.reason })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_RU),
						eq(auditEvents.entityId, relId),
						eq(auditEvents.action, "relationship_updated"),
					),
				);
			assert.ok(evt?.reason?.includes("тип=guardian"));
			assert.ok(evt?.reason?.includes("плательщик=true"));
			assert.ok(evt?.reason?.includes("лимитКоп=150000"));
		});

		// Protect familyGroups.headPatientId from losing last link while other members remain
		const grpId = fixtureUuid(NS, 88);
		await withTenantWriteCtx(ORG_RU, async (tx) => {
			await tx.insert(familyGroups).values({
				id: grpId,
				organizationId: ORG_RU,
				name: "Protected Group",
				headPatientId: PAT_ADULT_RU,
				primaryPatientId: PAT_ADULT_RU,
			});
			await tx
				.update(patients)
				.set({ familyGroupId: grpId })
				.where(and(eq(patients.organizationId, ORG_RU), sql`${patients.id} IN (${PAT_ADULT_RU}, ${PAT_ADULT2_RU})`));
		});

		const blockedDelete = await app.inject({
			method: "DELETE",
			url: `/api/patients/${PAT_ADULT_RU}/relationships/${relId}`,
			headers: headers(clinicTokenRu, ownerTokenRu, true),
		});
		assert.equal(blockedDelete.statusCode, 409, blockedDelete.body);
		assert.equal(blockedDelete.json<{ error: string }>().error, "FamilyGroupHeadProtected");
	});

	test("4. patientMergeAndArchiveQuery е/ё SQL wildcard fix & staffValidation commissionPct null default", async () => {
		const candidates = await withTenantReadCtx(ORG_RU, (tx) =>
			queryPatientDuplicateCandidates(
				ORG_RU,
				{ fullName: "Петр" },
				tx,
			),
		);
		assert.ok(
			candidates.some((c) => c.id === PAT_YO_RU),
			"Search for 'Петр' MUST match 'Пётр' in live PostgreSQL 18 (both stems contain ё/е)",
		);

		const parsedStaff = staffProfileExtendedSchema.parse({
			id: generateUuidV7(),
			organizationId: ORG_RU,
			fullName: "Тест Врач",
			role: "doctor",
		});
		assert.equal(parsedStaff.commissionPct, null);
	});

	test("5. statutoryForms: persists 420-FZ flags & EGISZ reason, isolates serviceCatalogItemId, blocks non-RU", async () => {
		const kzPdn = await app.inject({
			method: "GET",
			url: `/api/documents/statutory/pdn-consent/${PAT_KZ}`,
			headers: headers(clinicTokenKz, ownerTokenKz),
		});
		assert.equal(kzPdn.statusCode, 422, kzPdn.body);

		// Default GET preview MUST NOT pre-check biometric photo consent (420-FZ) or messenger opt-in
		const defaultPdnPreview = await app.inject({
			method: "GET",
			url: `/api/documents/statutory/pdn-consent/${PAT_ADULT_RU}`,
			headers: headers(clinicTokenRu, ownerTokenRu),
		});
		assert.equal(defaultPdnPreview.statusCode, 200, defaultPdnPreview.body);
		const defaultPdnJson = defaultPdnPreview.json<{
			allowMessengerNotifications: boolean;
			allowClinicalPhotoBiometrics: boolean;
		}>();
		assert.equal(defaultPdnJson.allowMessengerNotifications, false);
		assert.equal(defaultPdnJson.allowClinicalPhotoBiometrics, false);

		const crossTenantCode = await app.inject({
			method: "PUT",
			url: "/api/documents/cis-fiscal-codes",
			headers: headers(clinicTokenRu, ownerTokenRu, true),
			payload: {
				serviceCatalogItemId: SVC_KZ,
				countryCode: "RU",
				fiscalCode: "A16.07.001",
				taxDeductionCode: "1",
			},
		});
		assert.equal(crossTenantCode.statusCode, 404, crossTenantCode.body);

		const nonRuDeduction = await app.inject({
			method: "PUT",
			url: "/api/documents/cis-fiscal-codes",
			headers: headers(clinicTokenKz, ownerTokenKz, true),
			payload: {
				serviceCatalogItemId: SVC_KZ,
				countryCode: "KZ",
				fiscalCode: "KZ-001",
				taxDeductionCode: "1",
			},
		});
		assert.equal(nonRuDeduction.statusCode, 422, nonRuDeduction.body);

		// Direct renderStandalonePdnConsentA4 default MUST NOT pre-check biometrics (420-FZ)
		const directPdnDoc = renderStandalonePdnConsentA4(
			{
				name: "Клиника Б555",
				inn: "7707083893",
				ogrn: "1027700132195",
				address: "Москва",
				licenseNumber: "Л041",
				phone: "+79161112233",
			},
			{
				fullName: "Тест Пациент",
				birthDate: "1990-01-01",
				passport: "—",
				address: "—",
				phone: "—",
				snils: "не предоставлен",
			},
		);
		assert.equal(directPdnDoc.allowClinicalPhotoBiometrics, false);
		assert.equal(directPdnDoc.allowMessengerNotifications, false);

		const pdnPost = await app.inject({
			method: "POST",
			url: `/api/documents/statutory/pdn-consent/${PAT_ADULT_RU}`,
			headers: headers(clinicTokenRu, ownerTokenRu, true),
			payload: {
				allowMessengerNotifications: true,
				allowClinicalPhotoBiometrics: false,
			},
		});
		assert.equal(pdnPost.statusCode, 201, pdnPost.body);
		const pdnBody = pdnPost.json<{ consent: { documentId: string; allowMessengerNotifications: boolean; allowClinicalPhotoBiometrics: boolean } }>();
		assert.equal(pdnBody.consent.allowMessengerNotifications, true);
		assert.equal(pdnBody.consent.allowClinicalPhotoBiometrics, false);

		// Newly created 420-FZ form MUST NOT self-brick GET /html or GET /pdf with 409
		const pdnHtmlRes = await app.inject({
			method: "GET",
			url: `/api/documents/${pdnBody.consent.documentId}/html`,
			headers: headers(clinicTokenRu, ownerTokenRu),
		});
		assert.equal(pdnHtmlRes.statusCode, 200, pdnHtmlRes.body);
		const pdnPdfRes = await app.inject({
			method: "GET",
			url: `/api/documents/${pdnBody.consent.documentId}/pdf`,
			headers: headers(clinicTokenRu, ownerTokenRu),
		});
		assert.notEqual(pdnPdfRes.statusCode, 409, `Statutory PDn PDF must NOT return 409: ${pdnPdfRes.body}`);

		const egiszPost = await app.inject({
			method: "POST",
			url: `/api/documents/statutory/egisz-refusal/${PAT_ADULT_RU}`,
			headers: headers(clinicTokenRu, ownerTokenRu, true),
			payload: {
				reason: "other",
				customNote: "Личная просьба пациента Б555",
			},
		});
		assert.equal(egiszPost.statusCode, 201, egiszPost.body);
		const egiszBody = egiszPost.json<{ refusal: { documentId: string } }>();
		const egiszPdfRes = await app.inject({
			method: "GET",
			url: `/api/documents/${egiszBody.refusal.documentId}/pdf`,
			headers: headers(clinicTokenRu, ownerTokenRu),
		});
		assert.notEqual(egiszPdfRes.statusCode, 409, `Statutory EGISZ PDF must NOT return 409: ${egiszPdfRes.body}`);

		await withTenantReadCtx(ORG_RU, async (tx) => {
			const consents = await tx
				.select()
				.from(patientConsents)
				.where(
					and(
						eq(patientConsents.organizationId, ORG_RU),
						eq(patientConsents.patientId, PAT_ADULT_RU),
					),
				);
			assert.ok(consents.some((c) => c.kind === "personal_data_processing_420fz" && c.documentId === pdnBody.consent.documentId));

			const [pat] = await tx
				.select({ administrativeProfile: patients.administrativeProfile })
				.from(patients)
				.where(eq(patients.id, PAT_ADULT_RU));
			const sigs = (pat?.administrativeProfile as { consentSignatures?: Record<string, Record<string, unknown>> } | null)?.consentSignatures;
			assert.equal(sigs?.personal_data_processing_420fz?.allowClinicalPhotoBiometrics, false);
			assert.equal(sigs?.personal_data_processing_420fz?.allowMessengerNotifications, true);
			assert.equal(sigs?.egisz_opt_out?.reason, "other");
			assert.equal(sigs?.egisz_opt_out?.customNote, "Личная просьба пациента Б555");
		});
	});

	test("6. documents: portal blocks drafts & internal logs, PDF blocks missing issued snapshot, signature honest tablet_canvas & ENOSPC retry, auditFacts archived 403", async () => {
		assert.equal(PORTAL_ALLOWED_DOC_KINDS.has("anesthesia_consent_log"), false);
		assert.equal(PORTAL_ALLOWED_DOC_KINDS.has("payment_refund_correction_request"), false);
		assert.equal(PORTAL_ALLOWED_DOC_KINDS.has("patient_intake_questionnaire"), false);

		const portalHeaders = { authorization: `Bearer ${portalTokenAdultRu}` };
		assert.equal((await app.inject({ method: "GET", url: `/api/documents/${DOC_DRAFT_PORTAL}/html`, headers: portalHeaders })).statusCode, 404);
		assert.equal((await app.inject({ method: "GET", url: `/api/documents/${DOC_DRAFT_PORTAL}/pdf`, headers: portalHeaders })).statusCode, 404);
		assert.equal((await app.inject({ method: "GET", url: `/api/documents/${DOC_ISSUED_LOG_FORBIDDEN}/html`, headers: portalHeaders })).statusCode, 404);
		assert.equal((await app.inject({ method: "GET", url: `/api/documents/${DOC_ISSUED_ALLOWED}/html`, headers: portalHeaders })).statusCode, 200);

		const missingSnapPdf = await app.inject({
			method: "GET",
			url: `/api/documents/${DOC_ISSUED_NO_SNAP}/pdf`,
			headers: headers(clinicTokenRu, ownerTokenRu),
		});
		assert.equal(missingSnapPdf.statusCode, 409, missingSnapPdf.body);

		const archivedAuditFacts = await app.inject({
			method: "GET",
			url: `/api/documents/${DOC_ARCHIVED}/audit-facts`,
			headers: headers(clinicTokenRu, accountantTokenRu),
		});
		assert.equal(archivedAuditFacts.statusCode, 403, archivedAuditFacts.body);

		// B558 contract: GET /audit-facts hydrates taxXmlStatus="unavailable" + warning on issued tax certificate without snapshot
		const DOC_ISSUED_TAX_NO_SNAP = fixtureUuid(NS, 59);
		await withTenantWriteCtx(ORG_RU, async (tx) => {
			await tx.insert(generatedDocuments).values({
				id: DOC_ISSUED_TAX_NO_SNAP,
				organizationId: ORG_RU,
				patientId: PAT_ADULT_RU,
				kind: "tax_deduction_certificate",
				status: "issued",
				title: "Выданная справка НДФЛ без XML-снимка",
				issuedAt: new Date(),
			});
		});
		const taxFactsRes = await app.inject({
			method: "GET",
			url: `/api/documents/${DOC_ISSUED_TAX_NO_SNAP}/audit-facts`,
			headers: headers(clinicTokenRu, ownerTokenRu),
		});
		assert.equal(taxFactsRes.statusCode, 200, taxFactsRes.body);
		const taxFactsJson = taxFactsRes.json<{ taxXmlStatus?: string; taxXmlWarning?: string }>();
		assert.equal(taxFactsJson.taxXmlStatus, "unavailable");
		assert.ok(taxFactsJson.taxXmlWarning && taxFactsJson.taxXmlWarning.length > 0);

		// tablet_canvas without OTP does not silently create pep_agreements
		const canvasSign = await app.inject({
			method: "POST",
			url: `/api/documents/${DOC_SIGN_CANVAS}/signature`,
			headers: headers(clinicTokenRu, doctorTokenRu, true),
			payload: {
				mode: "tablet_canvas",
				signatureSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><path d="M5 20 L80 20"/></svg>`,
			},
		});
		assert.equal(canvasSign.statusCode, 200, canvasSign.body);
		assert.ok(canvasSign.json<{ signedAt: string }>().signedAt.includes("T"));
		await withTenantReadCtx(ORG_RU, async (tx) => {
			const agRows = await tx
				.select()
				.from(pepAgreements)
				.where(eq(pepAgreements.organizationId, ORG_RU));
			assert.equal(agRows.length, 0);
		});

		// Post-commit snapshot write failure returns 200 with pending_retry instead of fake 500
		const enospcRes = await app.inject({
			method: "POST",
			url: `/api/documents/${DOC_SIGN_ENOSPC}/signature`,
			headers: headers(clinicTokenRu, doctorTokenRu, true),
			payload: {
				mode: "tablet_canvas",
				signatureSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><path d="M10 15 L90 25"/></svg>`,
			},
		});
		assert.equal(enospcRes.statusCode, 200, enospcRes.body);
		assert.equal(enospcRes.json<{ snapshotStatus: string }>().snapshotStatus, "pending_retry");
		assert.ok(enospcRes.json<{ snapshotWarning?: string }>().snapshotWarning);
		assert.ok(errorLogs.length >= 1, "Expected req.log.error on post-commit snapshot failure");
	});

	test("7. clinicalWorkload/hardware require staffToken & NDFL preview logs auditMedicalAccessFromRequest", async () => {
		const bareClinic = { [CLINIC_TOKEN_HEADER]: clinicTokenRu };
		for (const url of [
			"/api/reports/chairs",
			"/api/reports/appointments",
			"/api/reports/reminder-effect",
			"/api/reports/patient-flow",
			"/api/reports/schedule-load",
			"/api/hardware/devices?scope=configured",
			"/api/hardware/devices/probe-tcp?ip=192.168.1.10&port=9100",
			"/api/hardware/sensor-status",
		]) {
			const res = await app.inject({ method: "GET", url, headers: bareClinic });
			assert.equal(res.statusCode, 401, `${url} must reject bare clinicToken with 401, got ${res.statusCode}: ${res.body}`);
		}

		// Audit medical access logged on NDFL preview
		const previewRes = await app.inject({
			method: "GET",
			url: `/api/documents/tax-deduction/preview/${PAT_ADULT_RU}?year=2026`,
			headers: headers(clinicTokenRu, ownerTokenRu),
		});
		assert.equal(previewRes.statusCode, 200, previewRes.body);
		await withTenantReadCtx(ORG_RU, async (tx) => {
			const auditRows = await tx
				.select({ action: auditEvents.action })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_RU),
						eq(auditEvents.entityId, PAT_ADULT_RU),
						eq(auditEvents.action, "VIEW_NDFL_TAX_PREVIEW"),
					),
				);
			assert.ok(auditRows.length >= 1, "Expected VIEW_NDFL_TAX_PREVIEW audit event");
		});
	});
});
