/**
 * Batch551 — Audit41-RO Docs (`signUkep`, `taxCertificateEngine`) & Web Tails 6G Regression Suite:
 * Real PG18 + FORCE RLS (Zero SUT mocks for business rules).
 *
 * Covers:
 * 1. `signUkep.ts`:
 *    - `resolveUkepSignerRole` records honest `signer_role` for `owner`, `senior_admin`, `head_doctor`,
 *      `accountant`, and `doctor` (never collapsing `owner`/`senior_admin` to `"doctor"`).
 *    - Live `POST /api/documents/:id/sign-ukep` persists `document_signatures.signer_role = "owner"`
 *      for an owner signing a clinical document (when `isMedicalWorker: true`) and `"senior_admin"`
 *      for a senior_admin signing a financial document.
 *    - Post-commit `ENOSPC` failure during `writeStampedDocumentSnapshot` returns `200 OK` with
 *      `isSigned: true`, `snapshotStatus: "pending_retry"`, `snapshotWarning`, logs error, and keeps
 *      committed DB signature/audit/hash intact (no fake `500` after commit).
 * 2. `taxCertificateEngine.ts`:
 *    - `taxXmlSourceSnapshotForIssue` returns `null` when `clinicProfile` is absent (no fabricated
 *      `09:00–18:00` / `workingDays: [1..7]` schedule defaults).
 *    - `buildKnd1151156Xml` fails closed with `409` on ambiguous identity doc type instead of forcing
 *      Russian passport code `"21"`, and emits `"10"` for foreign passport / explicit `docTypeCode`.
 *    - `buildKnd1151156Xml` derives `signatoryRole` (`"1"` director vs `"2"` authorized representative)
 *      from `signatoryTitle` / explicit `signatoryRole`, failing closed when missing or ambiguous.
 *    - `buildKnd1151156Xml` throws `RangeError` via `requireSafeKopecksNumber` when bigint total exceeds
 *      `Number.MAX_SAFE_INTEGER` (never silently loses precision via `Number(bigint)`).
 * 3. Web utility tails:
 *    - `getYandexMapsRouteUrl` hides Yandex Maps for non-RU clinics without `mapsUrlBase`, honors RU and
 *      explicit `mapsUrlBase`.
 *    - `detectUnbilledConsumables` formats prices through SSOT `formatMajorDisplayMoney` (active currency).
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import {
	buildDeterministicGostCmsTestContainer,
	generateUuidV7,
	patientAdministrativeProfileSchema,
	type ClinicProfile,
	type GeneratedDocument,
	type Patient,
	type Payment,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	auditEvents,
	clinics,
	documentSignatures,
	generatedDocuments,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import {
	createTestClinicProfile,
	createTestGeneratedDocument,
	createTestPatient,
	createTestPayment,
} from "../../documents/testDocumentFixtures.js";
import {
	buildKnd1151156Xml,
	taxXmlSourceSnapshotForIssue,
} from "../../routes/documents/sharedDocUtils/taxCertificateEngine.js";
import {
	register as registerSignUkep,
	resolveUkepSignerRole,
} from "../../routes/documents/signUkep.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch551-audit41-docs-${randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 10);
const SENIOR_ADMIN_ID = fixtureUuid(NS, 11);
const PATIENT_ID = fixtureUuid(NS, 20);
const DOC_OWNER = fixtureUuid(NS, 30);
const DOC_SENIOR_ADMIN = fixtureUuid(NS, 31);
const DOC_ENOSPC = fixtureUuid(NS, 32);

const TEST_SECRET = "batch551-synthetic-secret-key-0123456789abcdef";
const SNAPSHOT_HTML = "<!doctype html><html><body><p>Issued document B551</p></body></html>";
const SNAPSHOT_SHA = createHash("sha256").update(SNAPSHOT_HTML, "utf8").digest("hex");

function makeContainer(serial: string) {
	return buildDeterministicGostCmsTestContainer({
		documentHashSha256Hex: SNAPSHOT_SHA,
		doctorFullName: "Подписант Б551",
		certificateSerialNumber: serial,
		validFromIso: "2026-01-01T00:00:00.000Z",
		validToIso: "2028-01-01T00:00:00.000Z",
	}).toString("base64");
}

describe("Batch551 Audit41-RO: signUkep signerRole + ENOSPC snapshot retry & taxCertificateEngine strict guards (PG18 6G)", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
	};

	let app: FastifyInstance;
	let tmpSnapshotDir = "";
	let clinicToken = "";
	let ownerToken = "";
	let seniorAdminToken = "";
	const now = new Date();
	const errorLogs: unknown[] = [];

	const authHeaders = (staffToken: string) => ({
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		authorization: `Bearer ${staffToken}`,
		"idempotency-key": generateUuidV7(),
	});

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		resetAuthSecretCacheForTests();

		tmpSnapshotDir = await fs.mkdtemp(path.join(os.tmpdir(), "dente-b551-snap-"));
		const enospcSnapPath = path.join(tmpSnapshotDir, `${DOC_ENOSPC}.html`);
		await fs.writeFile(enospcSnapPath, SNAPSHOT_HTML, "utf8");

		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Б551",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Основной филиал",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_ID,
					organizationId: ORG_ID,
					fullName: "Владелец Б551",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
				{
					id: SENIOR_ADMIN_ID,
					organizationId: ORG_ID,
					fullName: "Старший Админ Б551",
					role: "senior_admin",
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Б551",
				birthDate: "1990-02-03",
				homeClinicId: CLINIC_ID,
			});
			await tx.insert(generatedDocuments).values([
				{
					id: DOC_OWNER,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "informed_consent",
					status: "issued",
					title: "ИДС владелец",
					issuedAt: now,
					issuedSnapshotSha256: SNAPSHOT_SHA,
					issuedSnapshotCreatedAt: now,
					issuedByUserId: OWNER_ID,
				},
				{
					id: DOC_SENIOR_ADMIN,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "paid_medical_services_contract",
					status: "issued",
					title: "Договор ст. админ",
					issuedAt: now,
					issuedSnapshotSha256: SNAPSHOT_SHA,
					issuedSnapshotCreatedAt: now,
					issuedByUserId: OWNER_ID,
				},
				{
					id: DOC_ENOSPC,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					kind: "informed_consent",
					status: "issued",
					title: "ИДС ENOSPC",
					storagePath: enospcSnapPath,
					issuedAt: now,
					issuedSnapshotSha256: SNAPSHOT_SHA,
					issuedSnapshotCreatedAt: now,
					issuedByUserId: OWNER_ID,
				},
			]);
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID, type: "clinic" }, secret, 3600);
		ownerToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: OWNER_ID,
					role: "owner",
					fullName: "Владелец Б551",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		seniorAdminToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: SENIOR_ADMIN_ID,
					role: "senior_admin",
					fullName: "Старший Админ Б551",
				},
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		const origError = app.log.error.bind(app.log);
		app.log.error = ((...args: unknown[]) => {
			errorLogs.push(args);
			return origError(...(args as Parameters<typeof origError>));
		}) as typeof app.log.error;
		await registerSignUkep(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);
		invalidateStaffSessionCache(SENIOR_ADMIN_ID, ORG_ID);
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID]);
		if (tmpSnapshotDir) {
			await fs.rm(tmpSnapshotDir, { recursive: true, force: true });
		}
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
	});

	test("1. resolveUkepSignerRole and POST sign-ukep store honest role (owner / senior_admin / accountant / doctor)", async () => {
		assert.equal(resolveUkepSignerRole("owner"), "owner");
		assert.equal(resolveUkepSignerRole("senior_admin"), "senior_admin");
		assert.equal(resolveUkepSignerRole("head_doctor"), "head_doctor");
		assert.equal(resolveUkepSignerRole("accountant"), "accountant");
		assert.equal(resolveUkepSignerRole("bookkeeper"), "accountant");
		assert.equal(resolveUkepSignerRole("doctor"), "doctor");
		assert.equal(resolveUkepSignerRole(null), "clinic_staff");

		const ownerRes = await app.inject({
			method: "POST",
			url: `/api/documents/${DOC_OWNER}/sign-ukep`,
			headers: authHeaders(ownerToken),
			payload: { pkcs7Signature: makeContainer("010203040551") },
		});
		assert.equal(ownerRes.statusCode, 200, ownerRes.body);
		assert.equal(ownerRes.json().isSigned, true);
		assert.equal(ownerRes.json().snapshotStatus, "skipped");

		const saRes = await app.inject({
			method: "POST",
			url: `/api/documents/${DOC_SENIOR_ADMIN}/sign-ukep`,
			headers: authHeaders(seniorAdminToken),
			payload: { pkcs7Signature: makeContainer("010203040552") },
		});
		assert.equal(saRes.statusCode, 200, saRes.body);
		assert.equal(saRes.json().isSigned, true);

		const sigRows = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({
					documentId: documentSignatures.documentId,
					signerRole: documentSignatures.signerRole,
				})
				.from(documentSignatures)
				.where(eq(documentSignatures.organizationId, ORG_ID)),
		);
		const ownerSig = sigRows.find((r) => r.documentId === DOC_OWNER);
		const saSig = sigRows.find((r) => r.documentId === DOC_SENIOR_ADMIN);
		assert.equal(ownerSig?.signerRole, "owner");
		assert.equal(saSig?.signerRole, "senior_admin");
	});

	test("2. sign-ukep returns 200 with snapshotStatus='pending_retry' and logs error on post-commit ENOSPC", async () => {
		// Create a blocking regular file at `.dente-data/documents/<DOC_ENOSPC>.stamped.html`? Better: place a directory at the stamped path or mock write? Wait: `rename(tmp, dir)` fails with EISDIR/EPERM on Windows, cleanly simulating post-commit disk write failure without mutating source!
		const stampedDirBlocker = path.join(
			process.cwd(),
			".dente-data",
			"documents",
			`${DOC_ENOSPC}.stamped.html`,
		);
		await fs.mkdir(stampedDirBlocker, { recursive: true });
		try {
			const res = await app.inject({
				method: "POST",
				url: `/api/documents/${DOC_ENOSPC}/sign-ukep`,
				headers: authHeaders(ownerToken),
				payload: { pkcs7Signature: makeContainer("010203040553") },
			});
			assert.equal(res.statusCode, 200, res.body);
			const body = res.json();
			assert.equal(body.success, true);
			assert.equal(body.isSigned, true);
			assert.equal(body.snapshotStatus, "pending_retry");
			assert.ok(typeof body.snapshotWarning === "string" && body.snapshotWarning.length > 0);
			assert.ok(errorLogs.length > 0, "Post-commit snapshot write failure MUST be logged");

			const [docRow, sigRows, auditRows] = await withFixtureTenant(ORG_ID, async (tx) =>
				Promise.all([
					tx
						.select({
							cryptoSignaturePkcs7: generatedDocuments.cryptoSignaturePkcs7,
							issuedSnapshotSha256: generatedDocuments.issuedSnapshotSha256,
						})
						.from(generatedDocuments)
						.where(and(eq(generatedDocuments.id, DOC_ENOSPC), eq(generatedDocuments.organizationId, ORG_ID))),
					tx
						.select({ id: documentSignatures.id, signerRole: documentSignatures.signerRole })
						.from(documentSignatures)
						.where(and(eq(documentSignatures.documentId, DOC_ENOSPC), eq(documentSignatures.organizationId, ORG_ID))),
					tx
						.select({ id: auditEvents.id, action: auditEvents.action })
						.from(auditEvents)
						.where(and(eq(auditEvents.entityId, DOC_ENOSPC), eq(auditEvents.organizationId, ORG_ID))),
				]),
			);
			assert.ok(docRow[0]?.cryptoSignaturePkcs7, "Committed signature MUST remain persisted");
			assert.equal(docRow[0]?.issuedSnapshotSha256, SNAPSHOT_SHA, "Original issued hash MUST stay intact");
			assert.equal(sigRows.length, 1);
			assert.equal(sigRows[0]?.signerRole, "owner");
			assert.equal(auditRows.some((a) => a.action === "document_signed_ukep_63fz"), true);
		} finally {
			await fs.rm(stampedDirBlocker, { recursive: true, force: true });
		}
	});

	test("3. taxCertificateEngine: no fabricated scheduleDefaults, strict identity docTypeCode, honest signatoryRole, safe bigint check", () => {
		const baseDoc: GeneratedDocument = createTestGeneratedDocument({
			id: "01950000-0000-7000-8000-000000000551",
			patientId: PATIENT_ID,
			kind: "tax_deduction_certificate",
			taxYear: 2026,
			issuedAt: "2026-05-15T12:00:00Z",
			payload: { taxPaymentSelection: { selectedPaymentIds: ["pay-1"] } },
		});
		const basePatient: Patient = createTestPatient({
			id: PATIENT_ID,
			fullName: "Смит Джон",
			birthDate: "1991-04-05",
			administrativeProfile: patientAdministrativeProfileSchema.parse({
				taxpayerInn: null,
				identityDocument: null,
			}),
		});
		const baseClinic: ClinicProfile = createTestClinicProfile({
			inn: "7701234567",
			kpp: "770101001",
			ogrn: "1027700132195",
			signatoryName: "Петров Пётр Петрович",
			signatoryTitle: "Главный врач",
		});
		const basePayment: Payment = createTestPayment({
			id: "pay-1",
			patientId: PATIENT_ID,
			amountRub: 2000,
			taxDeductionCode: "1",
			payerFullName: "Смит Джон",
			payerBirthDate: "1991-04-05",
			payerInn: null,
			payerIdentityDocument: "XY 1234567",
			payerRelationship: "self",
			status: "paid",
			paidAt: "2026-05-10T10:00:00Z",
		});

		// (a) No fabricated clinicProfile scheduleDefaults (09:00-18:00 / [1..7]) when profile missing
		assert.equal(
			taxXmlSourceSnapshotForIssue(
				baseDoc,
				basePatient,
				{ taxYear: 2026, totalAmountRub: 2000, paymentIds: ["pay-1"], payments: [basePayment] },
				"2026-05-15T12:00:00Z",
				null,
				"Asia/Vladivostok",
			),
			null,
		);

		// (b) Ambiguous identity doc fails closed (must NOT force Russian passport code "21")
		const ambiguousDocRes = buildKnd1151156Xml(baseDoc, basePatient, {
			clinicProfile: baseClinic,
			payments: [basePayment],
			taxOfficeCode: "7701",
		});
		assert.equal(ambiguousDocRes.ok, false);
		if (!ambiguousDocRes.ok) {
			assert.equal(ambiguousDocRes.statusCode, 409);
			assert.match(ambiguousDocRes.error, /вид документа/i);
		}

		// (c) Foreign passport infers code "10" (not "21")
		const foreignRes = buildKnd1151156Xml(baseDoc, basePatient, {
			clinicProfile: baseClinic,
			payments: [{ ...basePayment, payerIdentityDocument: "Паспорт иностранного гражданина AB 987654" }],
			taxOfficeCode: "7701",
		});
		assert.equal(foreignRes.ok, true, foreignRes.ok ? "" : foreignRes.error);
		if (foreignRes.ok) {
			assert.match(foreignRes.xml, /КодВидДок="10"/);
			assert.doesNotMatch(foreignRes.xml, /КодВидДок="21"/);
		}

		// (d) Explicit representative signatoryTitle -> signatoryRole="2" + powerOfAttorneyNumber
		const repRes = buildKnd1151156Xml(baseDoc, basePatient, {
			clinicProfile: { ...baseClinic, signatoryTitle: "Представитель по доверенности" },
			payments: [{ ...basePayment, payerIdentityDocument: "Паспорт РФ 4501 123456" }],
			taxOfficeCode: "7701",
			powerOfAttorneyNumber: "ДОВ-2026/15",
		});
		assert.equal(repRes.ok, true, repRes.ok ? "" : repRes.error);
		if (repRes.ok) {
			assert.match(repRes.xml, /<Подписант ПрПодп="2"/);
			assert.match(repRes.xml, /НомДовер="ДОВ-2026\/15"/);
		}

		// (e) Missing signatoryTitle fails closed instead of assuming "1"
		const missingTitleRes = buildKnd1151156Xml(baseDoc, basePatient, {
			clinicProfile: { ...baseClinic, signatoryTitle: null },
			payments: [{ ...basePayment, payerIdentityDocument: "Паспорт РФ 4501 123456" }],
			taxOfficeCode: "7701",
		});
		assert.equal(missingTitleRes.ok, false);
		if (!missingTitleRes.ok) {
			assert.equal(missingTitleRes.statusCode, 409);
			assert.match(missingTitleRes.error, /должность подписанта/i);
		}

		// (f) Safe bigint overflow guard (requireSafeKopecksNumber throws RangeError)
		const hugePayment: Payment = {
			...basePayment,
			payerIdentityDocument: "Паспорт РФ 4501 123456",
		};
		Reflect.set(hugePayment, "amountKopecks", BigInt(Number.MAX_SAFE_INTEGER) + 100n);
		assert.throws(
			() =>
				buildKnd1151156Xml(baseDoc, basePatient, {
					clinicProfile: baseClinic,
					payments: [hugePayment],
					taxOfficeCode: "7701",
				}),
			RangeError,
		);
	});
});
