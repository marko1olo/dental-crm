import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { and, desc, eq, sql } from "drizzle-orm";
import yauzl from "yauzl";
import { buildDeterministicGostCmsTestContainer } from "@dental/shared";
import {
	computeAuditEventEntryHash,
	verifyAuditHashChain,
} from "../../db/auditHashChain.js";
import { db } from "../../db/client.js";
import {
	auditEvents,
	communicationOutbox,
	documentSignatures,
	generatedDocuments,
	judicialDossierExports,
	medicalRecordCopyRequests,
	organizations,
	orthoTreatmentCourses,
	orthodonticHandoverActs,
	patientReclamations,
	patientRelationships,
	patients,
	payments,
	pepAgreements,
	portalOtpCodes,
	signingPackets,
	users,
	visitDiaries,
	visitDiaryRevisions,
	visitLegalEvidenceSnapshots,
	visits,
	warrantyCertificates,
	warrantyCheckupCycles,
	warrantyClaims,
} from "../../db/schema.js";
import { register as registerDocumentPdfRoutes } from "../../routes/documents/pdf.js";
import { registerMedLegalRoutes } from "../../routes/medlegal/index.js";
import { registerPatientRecallRoutes } from "../../routes/patientRecall/index.js";
import { registerPatientReclamationRoutes } from "../../routes/patients/reclamationRoutes.js";
import { registerWarrantyRoutes } from "../../routes/warranty/index.js";
import { executeDiaryReviseTx } from "../../routes/diary/revisions/diaryReviseTransaction.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	freezeDocumentPdfOffTx,
	renderAndSaveStampedPdfOffTx,
	resolveMedlegalPdfPath,
} from "../../services/medlegal/signingEngine/frozenPdfService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { evaluateVisitClinicalEvidenceInTx } from "../../services/medlegal/clinicalEvidenceScorer.js";

const FIXTURE = "waveL2L3SigningEngineAndMedLegal";
const ORG_A = fixtureUuid(FIXTURE, 1);
const ORG_B = fixtureUuid(FIXTURE, 2);
const DOCTOR_A = fixtureUuid(FIXTURE, 3);
const DOCTOR_REWORK_A = fixtureUuid(FIXTURE, 4);
const DOCTOR_TERMINATED_A = fixtureUuid(FIXTURE, 5);
const DOCTOR_B = fixtureUuid(FIXTURE, 6);
const PATIENT_ADULT_A = fixtureUuid(FIXTURE, 7);
const PATIENT_MINOR_14_A = fixtureUuid(FIXTURE, 8);
const PATIENT_MINOR_16_A = fixtureUuid(FIXTURE, 9);
const PATIENT_REP_A = fixtureUuid(FIXTURE, 10);
const PATIENT_B = fixtureUuid(FIXTURE, 11);
const VISIT_ADULT_A = fixtureUuid(FIXTURE, 12);
const VISIT_REFUSAL_A = fixtureUuid(FIXTURE, 13);
const DOC_FROZEN_A = fixtureUuid(FIXTURE, 14);
const DOC_IDS_A = fixtureUuid(FIXTURE, 15);
const DOC_CONTRACT_A = fixtureUuid(FIXTURE, 16);
const DOC_REFUSAL_A = fixtureUuid(FIXTURE, 17);
const DIARY_A = fixtureUuid(FIXTURE, 18);
const ORTHO_COURSE_A = fixtureUuid(FIXTURE, 19);
const PAYMENT_A = fixtureUuid(FIXTURE, 20);

function buildValidMinimalPdfBytes(label: string): Buffer {
	const safe = label.replace(/[()\\]/g, "_");
	const stream = `BT /F1 12 Tf 72 720 Td (${safe}) Tj ET`;
	const body = `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >> endobj\n4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`;
	return Buffer.from(body, "utf8");
}

function readZipEntryNames(zipPath: string): Promise<string[]> {
	return new Promise((resolve, reject) => {
		yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
			if (err || !zipfile) {
				reject(err ?? new Error("Failed to open zip"));
				return;
			}
			const names: string[] = [];
			zipfile.readEntry();
			zipfile.on("entry", (entry) => {
				names.push(entry.fileName);
				zipfile.readEntry();
			});
			zipfile.on("end", () => resolve(names));
			zipfile.on("error", reject);
		});
	});
}

describe("Horizon L2+L3: SigningEngine, Frozen PDF-A, Revision Chain, Evidence Scorer, Dual Warranty, Claims, Ortho Act, EMK Copy & Judicial Vault (PG18)", () => {
	let app: FastifyInstance;
	let staffHeadersA: Record<string, string>;
	let staffHeadersB: Record<string, string>;
	let tempVaultDir: string;
	let prevVaultEnv: string | undefined;

	before(async () => {
		tempVaultDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-l2l3-vault-"));
		prevVaultEnv = process.env.DENTE_MEDLEGAL_VAULT_DIR;
		process.env.DENTE_MEDLEGAL_VAULT_DIR = tempVaultDir;

		try {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);

			const now = new Date();
			const birthAdult = "1990-05-15";
			const birth14 = `${now.getUTCFullYear() - 14}-01-10`;
			const birth16 = `${now.getUTCFullYear() - 16}-01-10`;

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_A, name: "ООО «МедПраво Щит А»" })
					.onConflictDoNothing();

				await tx
					.insert(users)
					.values([
						{
							id: DOCTOR_A,
							organizationId: ORG_A,
							role: "doctor",
							fullName: "Докторов Алексей Иванович",
							isActive: true,
						},
						{
							id: DOCTOR_REWORK_A,
							organizationId: ORG_A,
							role: "doctor",
							fullName: "Переделкова Ольга Петровна",
							isActive: true,
						},
						{
							id: DOCTOR_TERMINATED_A,
							organizationId: ORG_A,
							role: "doctor",
							fullName: "Уволенный Сергей Николаевич",
							isActive: false,
						},
					])
					.onConflictDoNothing();

				await tx
					.insert(patients)
					.values([
						{
							id: PATIENT_ADULT_A,
							organizationId: ORG_A,
							fullName: "Взрослова Елена Павловна",
							birthDate: birthAdult,
							phone: "+79991112233",
							status: "active",
						},
						{
							id: PATIENT_MINOR_14_A,
							organizationId: ORG_A,
							fullName: "Малышев Пётр Сергеевич",
							birthDate: birth14,
							phone: "+79991112244",
							status: "active",
						},
						{
							id: PATIENT_MINOR_16_A,
							organizationId: ORG_A,
							fullName: "Подросткова Анна Дмитриевна",
							birthDate: birth16,
							phone: "+79991112255",
							status: "active",
						},
						{
							id: PATIENT_REP_A,
							organizationId: ORG_A,
							fullName: "Малышева Светлана Юрьевна",
							birthDate: "1985-03-20",
							phone: "+79991112266",
							status: "active",
						},
					])
					.onConflictDoNothing();

				await tx.insert(patientRelationships).values([
					{
						organizationId: ORG_A,
						patientId: PATIENT_MINOR_14_A,
						relatedPatientId: PATIENT_REP_A,
						relationshipType: "parent",
						isLegalRepresentative: true,
					},
					{
						organizationId: ORG_A,
						patientId: PATIENT_MINOR_16_A,
						relatedPatientId: PATIENT_REP_A,
						relationshipType: "parent",
						isLegalRepresentative: true,
					},
				]);

				await tx.insert(visits).values([
					{
						id: VISIT_ADULT_A,
						organizationId: ORG_A,
						patientId: PATIENT_ADULT_A,
						status: "draft",
						diagnosis: "K04.0 Пульпит",
						treatmentPlan: "Эндодонтическое лечение 16 зуба",
					},
					{
						id: VISIT_REFUSAL_A,
						organizationId: ORG_A,
						patientId: PATIENT_ADULT_A,
						status: "draft",
						diagnosis: "K02.1 Кариес дентина",
					},
				]);

				await tx.insert(generatedDocuments).values([
					{
						id: DOC_FROZEN_A,
						organizationId: ORG_A,
						patientId: PATIENT_ADULT_A,
						visitId: VISIT_ADULT_A,
						kind: "informed_consent",
						status: "issued",
						title: "ИДС на эндодонтическое лечение",
						issuedAt: now,
						issuedSnapshotSha256: "1".repeat(64),
						signatureAttestation: {
							mode: "simple_electronic_signature",
							signedAt: now.toISOString(),
							recipientFullName: "Взрослова Елена Павловна",
							recipientRole: "пациент",
							staffFullName: "Докторов Алексей Иванович",
							staffRole: "врач",
							identityChecked: true,
							documentOpenedAndChecked: true,
							recipientSigned: true,
							clinicRepresentativeSigned: true,
						},
					},
					{
						id: DOC_IDS_A,
						organizationId: ORG_A,
						patientId: PATIENT_MINOR_16_A,
						kind: "informed_consent",
						status: "issued",
						title: "ИДС подростка 16 лет",
						issuedAt: now,
						issuedSnapshotSha256: "2".repeat(64),
					},
					{
						id: DOC_CONTRACT_A,
						organizationId: ORG_A,
						patientId: PATIENT_MINOR_16_A,
						kind: "paid_medical_services_contract",
						status: "issued",
						title: "Договор платных медицинских услуг",
						issuedAt: now,
						issuedSnapshotSha256: "3".repeat(64),
					},
					{
						id: DOC_REFUSAL_A,
						organizationId: ORG_A,
						patientId: PATIENT_ADULT_A,
						visitId: VISIT_REFUSAL_A,
						kind: "medical_intervention_refusal",
						status: "issued",
						title: "Отказ от медицинского вмешательства",
						issuedAt: now,
						issuedSnapshotSha256: "4".repeat(64),
					},
				]);

				await tx.insert(payments).values({
					id: PAYMENT_A,
					organizationId: ORG_A,
					patientId: PATIENT_ADULT_A,
					visitId: VISIT_ADULT_A,
					amountKopecks: 1_500_000n,
					method: "card",
					status: "paid",
				});

				await tx.insert(orthoTreatmentCourses).values({
					id: ORTHO_COURSE_A,
					organizationId: ORG_A,
					patientId: PATIENT_ADULT_A,
					doctorUserId: DOCTOR_A,
					courseType: "metal_braces",
					paymentModel: "installment_monthly",
					totalCoursePriceKopecks: 18_000_000n,
					totalPaidKopecks: 10_000_000n,
					orthodontistAdvancePaidKopecks: 2_500_000n,
					plannedStepsCount: 12,
					completedStepsCount: 4,
				});
			});

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_B, name: "ООО «Клиника Б»" })
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values({
						id: DOCTOR_B,
						organizationId: ORG_B,
						role: "doctor",
						fullName: "Врач Б",
						isActive: true,
					})
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values({
						id: PATIENT_B,
						organizationId: ORG_B,
						fullName: "Пациент Б",
						phone: "+79997778899",
						status: "active",
					})
					.onConflictDoNothing();
			});

			const secret = authTokenSecret();
			const tokenA = signToken(
				{
					userId: DOCTOR_A,
					organizationId: ORG_A,
					role: "owner",
					email: "owner-l2l3-a@dente.local",
				},
				secret,
				3600,
			);
			const tokenB = signToken(
				{
					userId: DOCTOR_B,
					organizationId: ORG_B,
					role: "owner",
					email: "owner-l2l3-b@dente.local",
				},
				secret,
				3600,
			);
			staffHeadersA = { authorization: `Bearer ${tokenA}` };
			staffHeadersB = { authorization: `Bearer ${tokenB}` };

			app = await createTenantTestApp();
			await app.register(registerDocumentPdfRoutes);
			await app.register(registerMedLegalRoutes);
			await app.register(registerWarrantyRoutes);
			await app.register(registerPatientRecallRoutes);
			await app.register(registerPatientReclamationRoutes);
			await app.ready();
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				throw new Error("PostgreSQL 18 must be reachable for L2+L3 suite");
			}
			throw err;
		}
	});

	after(async () => {
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		if (prevVaultEnv === undefined) {
			delete process.env.DENTE_MEDLEGAL_VAULT_DIR;
		} else {
			process.env.DENTE_MEDLEGAL_VAULT_DIR = prevVaultEnv;
		}
		await fsp.rm(tempVaultDir, { recursive: true, force: true });
	});

	it("1. SigningEngine + Age Scissors (<15, 15-17, 18+) + Public SigningPacket + Typed portal_otp_codes + SigningEvidenceEnvelope", async () => {
		// 1) Minor < 15 cannot create signing packet as patient; must be legal_representative
		const minorDocId = randomUUID();
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(generatedDocuments).values({
				id: minorDocId,
				organizationId: ORG_A,
				patientId: PATIENT_MINOR_14_A,
				kind: "minor_legal_representative_consent",
				status: "issued",
				title: "ИДС законного представителя",
				issuedAt: new Date(),
				issuedSnapshotSha256: "5".repeat(64),
			});
		});

		const badMinorRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/signing-packets",
			headers: { ...staffHeadersA, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_MINOR_14_A,
				channel: "sms_link",
				documentIds: [minorDocId],
				signerRole: "patient",
			},
		});
		assert.equal(badMinorRes.statusCode, 422, badMinorRes.body);
		assert.equal(badMinorRes.json().error, "MinorUnder15RequiresRepresentative");

		// 2) Minor 15..17 CAN sign informed_consent as patient, CANNOT sign paid_medical_services_contract as patient
		const teenConsentRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/signing-packets",
			headers: { ...staffHeadersA, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_MINOR_16_A,
				channel: "sms_link",
				documentIds: [DOC_IDS_A],
				signerRole: "patient",
			},
		});
		assert.equal(teenConsentRes.statusCode, 201, teenConsentRes.body);
		assert.equal(teenConsentRes.json().packet.signerAgeRegime, "minor_15_to_17");

		const teenContractFailRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/signing-packets",
			headers: { ...staffHeadersA, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_MINOR_16_A,
				channel: "sms_link",
				documentIds: [DOC_CONTRACT_A],
				signerRole: "patient",
			},
		});
		assert.equal(teenContractFailRes.statusCode, 422, teenContractFailRes.body);
		assert.equal(
			teenContractFailRes.json().error,
			"Minor15To17ContractRequiresRepresentative",
		);

		// 3) Adult packet lifecycle + Superseding old packet on same visit
		const pkt1Res = await app.inject({
			method: "POST",
			url: "/api/medlegal/signing-packets",
			headers: { ...staffHeadersA, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_ADULT_A,
				visitId: VISIT_ADULT_A,
				channel: "sms_link",
				documentIds: [DOC_FROZEN_A],
				signerRole: "patient",
			},
		});
		assert.equal(pkt1Res.statusCode, 201, pkt1Res.body);
		const pkt1Id = pkt1Res.json().packet.id as string;

		const pkt2Res = await app.inject({
			method: "POST",
			url: "/api/medlegal/signing-packets",
			headers: { ...staffHeadersA, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_ADULT_A,
				visitId: VISIT_ADULT_A,
				channel: "sms_link",
				documentIds: [DOC_FROZEN_A],
				signerRole: "patient",
			},
		});
		assert.equal(pkt2Res.statusCode, 201, pkt2Res.body);
		const pkt2Id = pkt2Res.json().packet.id as string;
		const publicToken = pkt2Res.json().publicToken as string;

		await withFixtureTenant(ORG_A, async (tx) => {
			const [oldPkt] = await tx
				.select()
				.from(signingPackets)
				.where(eq(signingPackets.id, pkt1Id));
			assert.equal(oldPkt?.status, "superseded");
			assert.equal(oldPkt?.supersededByPacketId, pkt2Id);
		});

		// Public GET is read-only & resolves via public_route_index
		const pubGet = await app.inject({
			method: "GET",
			url: `/api/public/signing-packets/${publicToken}`,
		});
		assert.equal(pubGet.statusCode, 200, pubGet.body);
		assert.equal(pubGet.json().packet.id, pkt2Id);

		// Public send-otp writes typed columns in portal_otp_codes (deliveryErrorClass remains null)
		const otpSend = await app.inject({
			method: "POST",
			url: `/api/public/signing-packets/${publicToken}/send-otp`,
			payload: { channel: "sms" },
		});
		assert.equal(otpSend.statusCode, 200, otpSend.body);
		const outboxId = otpSend.json().outboxId as string;

		let otpCode = "";
		await withFixtureTenant(ORG_A, async (tx) => {
			const [outboxRow] = await tx
				.select()
				.from(communicationOutbox)
				.where(eq(communicationOutbox.id, outboxId));
			assert.ok(outboxRow);
			const m = outboxRow.body.match(/(\d{6})/);
			assert.ok(m?.[1]);
			otpCode = m[1];

			const [otpRow] = await tx
				.select()
				.from(portalOtpCodes)
				.where(eq(portalOtpCodes.outboxMessageId, outboxId));
			assert.ok(otpRow);
			assert.equal(otpRow.targetEntityType, "signing_packet");
			assert.equal(otpRow.targetEntityId, pkt2Id);
			assert.equal(otpRow.purpose, "pep_sign_packet");
			assert.equal(otpRow.deliveryErrorClass, null);
		});

		const signRes = await app.inject({
			method: "POST",
			url: `/api/public/signing-packets/${publicToken}/sign`,
			payload: {
				otpCode,
				acceptPepAgreement: true,
			},
		});
		assert.equal(signRes.statusCode, 200, signRes.body);
		assert.equal(signRes.json().success, true);
		assert.ok(signRes.json().pepAgreementId);

		await withFixtureTenant(ORG_A, async (tx) => {
			const [sig] = await tx
				.select()
				.from(documentSignatures)
				.where(
					and(
						eq(documentSignatures.organizationId, ORG_A),
						eq(documentSignatures.documentId, DOC_FROZEN_A),
					),
				)
				.orderBy(desc(documentSignatures.createdAt))
				.limit(1);
			assert.ok(sig);
			assert.equal(sig.legalSignatureClass, "pep_63fz_sms");
			assert.equal(sig.verificationLevel, "verified_sms_otp");
			assert.equal(sig.pepAgreementId, signRes.json().pepAgreementId);
			assert.equal(sig.smsOutboxId, outboxId);
			assert.ok(sig.auditEventId);
			assert.ok(sig.smsDeliveryReceiptJson);
		});
	});

	it("2. Frozen PDF-A Off-TX: identical SHA-256 on repeat GET, separate stamped_pdf_path, and 409 tamper detection", async () => {
		const rawPdf = buildValidMinimalPdfBytes("DENTE FROZEN ORIGINAL");
		const frozen = await freezeDocumentPdfOffTx({
			organizationId: ORG_A,
			documentId: DOC_FROZEN_A,
			html: "<html><body>Frozen</body></html>",
			pdfBuffer: rawPdf,
		});

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(generatedDocuments)
				.set({
					frozenPdfPath: frozen.frozenPdfPath,
					frozenPdfSha256: frozen.frozenPdfSha256,
					frozenPdfSizeBytes: BigInt(frozen.frozenPdfSizeBytes),
				})
				.where(eq(generatedDocuments.id, DOC_FROZEN_A));
		});

		const get1 = await app.inject({
			method: "GET",
			url: `/api/documents/${DOC_FROZEN_A}/pdf`,
			headers: staffHeadersA,
		});
		assert.equal(get1.statusCode, 200, get1.body);
		const sha1 = createHash("sha256").update(get1.rawPayload).digest("hex");

		const get2 = await app.inject({
			method: "GET",
			url: `/api/documents/${DOC_FROZEN_A}/pdf`,
			headers: staffHeadersA,
		});
		assert.equal(get2.statusCode, 200);
		const sha2 = createHash("sha256").update(get2.rawPayload).digest("hex");
		assert.equal(sha1, frozen.frozenPdfSha256);
		assert.equal(sha2, sha1);

		// Render separate stamped PDF copy without touching frozen.pdf
		const stamped = await renderAndSaveStampedPdfOffTx({
			organizationId: ORG_A,
			documentId: DOC_FROZEN_A,
			baseHtml: "<html><body>Stamped</body></html>",
			frozenPdfPath: frozen.frozenPdfPath,
			frozenPdfSha256: frozen.frozenPdfSha256,
			signerName: "Взрослова Елена Павловна",
			signerRole: "patient",
			legalSignatureClass: "pep_63fz_sms",
			signedAtIso: new Date().toISOString(),
			pdfBuffer: buildValidMinimalPdfBytes("DENTE STAMPED COPY"),
		});
		assert.notEqual(stamped.stampedPdfPath, frozen.frozenPdfPath);
		assert.notEqual(stamped.stampedPdfSha256, frozen.frozenPdfSha256);

		// Verify stamped PDF query routes (?stamped=1, ?variant=stamped) and strict 400 rejection on invalid query
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(generatedDocuments)
				.set({
					stampedPdfPath: stamped.stampedPdfPath,
					stampedPdfSha256: stamped.stampedPdfSha256,
				})
				.where(eq(generatedDocuments.id, DOC_FROZEN_A));
		});

		const stampedGet1 = await app.inject({
			method: "GET",
			url: `/api/documents/${DOC_FROZEN_A}/pdf?stamped=1`,
			headers: staffHeadersA,
		});
		assert.equal(stampedGet1.statusCode, 200, stampedGet1.body);
		assert.equal(
			createHash("sha256").update(stampedGet1.rawPayload).digest("hex"),
			stamped.stampedPdfSha256,
		);

		const stampedGet2 = await app.inject({
			method: "GET",
			url: `/api/documents/${DOC_FROZEN_A}/pdf?variant=stamped`,
			headers: staffHeadersA,
		});
		assert.equal(stampedGet2.statusCode, 200, stampedGet2.body);
		assert.equal(
			createHash("sha256").update(stampedGet2.rawPayload).digest("hex"),
			stamped.stampedPdfSha256,
		);

		const invalidQueryRes = await app.inject({
			method: "GET",
			url: `/api/documents/${DOC_FROZEN_A}/pdf?stamped=invalid`,
			headers: staffHeadersA,
		});
		assert.equal(invalidQueryRes.statusCode, 400, invalidQueryRes.body);

		const unknownQueryKeyRes = await app.inject({
			method: "GET",
			url: `/api/documents/${DOC_FROZEN_A}/pdf?unexpectedField=1`,
			headers: staffHeadersA,
		});
		assert.equal(unknownQueryKeyRes.statusCode, 400, unknownQueryKeyRes.body);

		// Verify frozen.pdf on disk was untouched
		const absFrozen = resolveMedlegalPdfPath(frozen.frozenPdfPath);
		const diskFrozenBytes = await fsp.readFile(absFrozen);
		assert.equal(
			createHash("sha256").update(diskFrozenBytes).digest("hex"),
			frozen.frozenPdfSha256,
		);

		// Mutation interrogation (6Г): corrupt frozen.pdf -> must fail closed 409 FrozenPdfIntegrityMismatch
		await fsp.writeFile(absFrozen, Buffer.from("TAMPERED", "utf8"));
		const tamperedGet = await app.inject({
			method: "GET",
			url: `/api/documents/${DOC_FROZEN_A}/pdf`,
			headers: staffHeadersA,
		});
		assert.equal(tamperedGet.statusCode, 409, tamperedGet.body);

		// Restore clean frozen.pdf for judicial dossier test
		await fsp.writeFile(absFrozen, rawPdf);
	});

	it("3. Diary Revision Crypto Chain: preserves previous UKEP PKCS#7 & links prev_revision_chain_hash", async () => {
		const ukepCms1 = buildDeterministicGostCmsTestContainer({
			documentHashSha256Hex: "a".repeat(64),
			doctorFullName: "Докторов Алексей Иванович",
			certificateSerialNumber: "7700AA11BB22",
			validFromIso: "2026-01-01T00:00:00.000Z",
			validToIso: new Date(Date.now() + 365 * 86_400_000).toISOString(),
		}).toString("base64");

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(visitDiaries).values({
				id: DIARY_A,
				organizationId: ORG_A,
				visitId: VISIT_ADULT_A,
				patientId: PATIENT_ADULT_A,
				doctorId: DOCTOR_A,
				complaint: "Боль от холодного",
				anamnesis: "3 дня",
				statusLocalis: "Зуб 16 кариозная полость",
				diagnosisIcd10: "K04.0",
				treatmentDescription: "Анестезия, экстирпация",
				diaryHash: "a".repeat(64),
				cryptoSignaturePkcs7: ukepCms1,
				isLocked: true,
				lockedAt: new Date("2026-12-01T10:00:00.000Z"),
				version: 1,
			});
		});

		const rev1 = await withFixtureTenant(ORG_A, (tx) =>
			executeDiaryReviseTx({
				id: DIARY_A,
				orgId: ORG_A,
				userId: DOCTOR_A,
				role: "owner",
				body: {
					complaint: "Уточнённая жалоба 1",
					revisionReason: "Уточнение анамнеза",
				},
				tx,
			}),
		);
		assert.equal(rev1.kind, "ok");

		// Re-sign v2 with another UKEP and revise again
		const ukepCms2 = buildDeterministicGostCmsTestContainer({
			documentHashSha256Hex: "b".repeat(64),
			doctorFullName: "Докторов Алексей Иванович",
			certificateSerialNumber: "8800CC33DD44",
			validFromIso: "2026-01-01T00:00:00.000Z",
			validToIso: new Date(Date.now() + 365 * 86_400_000).toISOString(),
		}).toString("base64");
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(visitDiaries)
				.set({ cryptoSignaturePkcs7: ukepCms2 })
				.where(eq(visitDiaries.id, DIARY_A));
		});

		const rev2 = await withFixtureTenant(ORG_A, (tx) =>
			executeDiaryReviseTx({
				id: DIARY_A,
				orgId: ORG_A,
				userId: DOCTOR_A,
				role: "owner",
				body: {
					complaint: "Уточнённая жалоба 2",
					revisionReason: "Повторная корректировка",
				},
				tx,
			}),
		);
		assert.equal(rev2.kind, "ok");

		await withFixtureTenant(ORG_A, async (tx) => {
			const revisions = await tx
				.select()
				.from(visitDiaryRevisions)
				.where(eq(visitDiaryRevisions.diaryId, DIARY_A))
				.orderBy(visitDiaryRevisions.previousVersion);

			assert.equal(revisions.length, 2);
			const [r1, r2] = revisions;
			assert.ok(r1 && r2);
			assert.equal(r1.previousCryptoSignaturePkcs7, ukepCms1);
			assert.equal(r1.previousCertSerial, "7700AA11BB22");
			assert.equal(r1.prevRevisionChainHash, null);
			assert.match(r1.revisionChainHash ?? "", /^[0-9a-f]{64}$/);

			assert.equal(r2.previousCryptoSignaturePkcs7, ukepCms2);
			assert.equal(r2.prevRevisionChainHash, r1.revisionChainHash);
			assert.notEqual(r2.revisionChainHash, r1.revisionChainHash);
		});
	});

	it("4. ClinicalEvidenceScorer + Daily Digest + Refusal Override (ctaDisabled === false)", async () => {
		const scoreRes = await app.inject({
			method: "GET",
			url: `/api/medlegal/visits/${VISIT_ADULT_A}/evidence-score`,
			headers: staffHeadersA,
		});
		assert.equal(scoreRes.statusCode, 200, scoreRes.body);
		const scoreBody = scoreRes.json();
		assert.equal(scoreBody.ctaDisabled, false);
		assert.equal(scoreBody.profile, "endodontics");
		assert.ok(scoreBody.scorePercent < 100);

		const digestRes = await app.inject({
			method: "GET",
			url: "/api/medlegal/digest/daily?thresholdPercent=100",
			headers: staffHeadersA,
		});
		assert.equal(digestRes.statusCode, 200, digestRes.body);
		assert.ok(
			digestRes
				.json()
				.incompleteVisits.some(
					(v: { visitId: string }) => v.visitId === VISIT_ADULT_A,
				),
		);

		const refusalScoreRes = await app.inject({
			method: "GET",
			url: `/api/medlegal/visits/${VISIT_REFUSAL_A}/evidence-score`,
			headers: staffHeadersA,
		});
		assert.equal(refusalScoreRes.statusCode, 200, refusalScoreRes.body);
		assert.equal(refusalScoreRes.json().refusalOverrideApplied, true);
		assert.equal(refusalScoreRes.json().scorePercent, 100);
		assert.equal(refusalScoreRes.json().ctaDisabled, false);
	});

	it("5. Dual-Contour Warranty (<2 vs >=2 service SMS receipts + multi-tenant certNumber) + B3 Claims (art. 137 TK)", async () => {
		const sharedCertNum = `DUAL-CERT-${Date.now()}`;
		const certARes = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: staffHeadersA,
			payload: {
				certificateNumber: sharedCertNum,
				patientId: PATIENT_ADULT_A,
				visitId: VISIT_ADULT_A,
				warrantyMonths: 24,
				serviceLifeMonths: 60,
				status: "active",
				integritySha256: "6".repeat(64),
				items: [{ name: "Коронка ZrO2", tooth: "16" }],
			},
		});
		assert.equal(certARes.statusCode, 201, certARes.body);
		const certAId = certARes.json().certificate.id as string;

		const certBRes = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: staffHeadersB,
			payload: {
				certificateNumber: sharedCertNum,
				patientId: PATIENT_B,
				warrantyMonths: 12,
				serviceLifeMonths: 36,
				status: "active",
				integritySha256: "7".repeat(64),
				items: [{ name: "Пломба", tooth: "26" }],
			},
		});
		assert.equal(certBRes.statusCode, 201, certBRes.body);

		const cyclesRes = await app.inject({
			method: "GET",
			url: `/api/warranty/certificates/${certAId}/cycles`,
			headers: staffHeadersA,
		});
		assert.equal(cyclesRes.statusCode, 200, cyclesRes.body);
		const cycleId = cyclesRes.json().cycles[0].id as string;

		// Move cycle windowEndDate to the past so miss evaluation checks notice receipts
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(warrantyCheckupCycles)
				.set({
					windowStartDate: new Date("2025-01-01T00:00:00.000Z"),
					windowEndDate: new Date("2025-02-01T00:00:00.000Z"),
				})
				.where(eq(warrantyCheckupCycles.id, cycleId));
		});

		// Send both T-14d and T-7d notices via cycle route & inviteRoutes in the same month
		const n1 = await app.inject({
			method: "POST",
			url: `/api/warranty/cycles/${cycleId}/send-notice`,
			headers: staffHeadersA,
			payload: { noticeStage: "notice_1_t14d", channel: "sms" },
		});
		assert.equal(n1.statusCode, 200, n1.body);
		const outbox1 = n1.json().outboxId as string;

		const n2 = await app.inject({
			method: "POST",
			url: "/api/recalls/invite",
			headers: staffHeadersA,
			payload: {
				patientId: PATIENT_ADULT_A,
				channel: "sms",
				body: "Повторное приглашение на плановый профосмотр по гарантии (T-7 дней).",
				warrantyCycleId: cycleId,
				noticeStage: "notice_2_t7d",
			},
		});
		assert.equal(n2.statusCode, 200, n2.body);
		assert.equal(n2.json().duplicate, false);
		const outbox2 = n2.json().outboxId as string;

		// Mark ONLY 1 notice as delivered -> evaluate-miss MUST NOT suspend extended warranty
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(communicationOutbox)
				.set({ status: "delivered", deliveredAt: new Date() })
				.where(eq(communicationOutbox.id, outbox1));
		});

		const eval1 = await app.inject({
			method: "POST",
			url: `/api/warranty/cycles/${cycleId}/evaluate-miss`,
			headers: staffHeadersA,
			payload: {},
		});
		assert.equal(eval1.statusCode, 200, eval1.body);
		assert.equal(eval1.json().suspended, false);
		assert.equal(eval1.json().deliveredNoticesCount, 1);

		// Mark 2nd notice as delivered -> evaluate-miss transitions extendedStatus to extended_suspended_checkup_missed (NEVER voided!)
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(communicationOutbox)
				.set({ status: "delivered", deliveredAt: new Date() })
				.where(eq(communicationOutbox.id, outbox2));
		});

		const eval2 = await app.inject({
			method: "POST",
			url: `/api/warranty/cycles/${cycleId}/evaluate-miss`,
			headers: staffHeadersA,
			payload: {},
		});
		assert.equal(eval2.statusCode, 200, eval2.body);
		assert.equal(eval2.json().suspended, true);
		assert.equal(eval2.json().deliveredNoticesCount, 2);
		assert.equal(
			eval2.json().certificate.extendedStatus,
			"extended_suspended_checkup_missed",
		);
		assert.equal(eval2.json().certificate.status, "active");

		// Warranty Claim: active doctor -> B3 clawback adjustment created; terminated doctor -> blocked by art. 137 TK RF
		const claimActive = await app.inject({
			method: "POST",
			url: "/api/warranty/claims",
			headers: { ...staffHeadersA, "idempotency-key": randomUUID() },
			payload: {
				certificateId: certAId,
				patientId: PATIENT_ADULT_A,
				visitId: VISIT_ADULT_A,
				toothNumberFdi: 16,
				defectDescription: "Скол облицовки коронки в течение гарантии",
				responsibility: "original_doctor_fault",
				originalDoctorId: DOCTOR_A,
				reworkDoctorId: DOCTOR_REWORK_A,
				materialLossKopecks: 120_000,
				clawbackCandidateKopecks: 200_000,
				applyClawback: true,
			},
		});
		assert.equal(claimActive.statusCode, 201, claimActive.body);
		assert.ok(claimActive.json().claim.payrollClawbackAdjustmentId);
		assert.equal(claimActive.json().claim.clawbackAmountKopecks, 200_000);

		const claimTerminated = await app.inject({
			method: "POST",
			url: "/api/warranty/claims",
			headers: { ...staffHeadersA, "idempotency-key": randomUUID() },
			payload: {
				certificateId: certAId,
				patientId: PATIENT_ADULT_A,
				defectDescription: "Гарантийный случай уволенного врача",
				responsibility: "original_doctor_fault",
				originalDoctorId: DOCTOR_TERMINATED_A,
				reworkDoctorId: DOCTOR_REWORK_A,
				clawbackCandidateKopecks: 150_000,
				applyClawback: true,
			},
		});
		assert.equal(claimTerminated.statusCode, 201, claimTerminated.body);
		assert.equal(
			claimTerminated.json().claim.payrollClawbackAdjustmentId,
			null,
		);
		assert.equal(claimTerminated.json().claim.clawbackAmountKopecks, 0);
	});

	it("6. 10-Day ZoZPP Reclamations (VKK + Formal Response), Ortho Handover Act (*Kopecks), EMK Copy Request & Streaming Judicial Vault (<32MB + verifyAuditHashChain)", async () => {
		// 1) 10-day reclamation lifecycle
		const recCreate = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ADULT_A}/reclamations`,
			headers: staffHeadersA,
			payload: {
				complicationDetails: "Жалоба на завышение прикуса после установки коронки",
				proposedAction: "Коррекция окклюзии",
			},
		});
		assert.equal(recCreate.statusCode, 201, recCreate.body);
		const reclamationId = recCreate.json().id as string;
		assert.ok(recCreate.json().zozppDeadlineAt);

		const vkkRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/vkk-invitation`,
			headers: staffHeadersA,
			payload: {
				commissionDateIso: "2026-12-10T10:00:00+04:00",
				locationText: "Кабинет главного врача №1",
				sendChannel: "sms",
			},
		});
		assert.equal(vkkRes.statusCode, 200, vkkRes.body);
		assert.ok(vkkRes.json().document.id);

		const formalRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${reclamationId}/formal-response`,
			headers: staffHeadersA,
			payload: {
				decision: "partially_satisfied",
				responseText:
					"По результатам осмотра ВКК клиника проводит бесплатную коррекцию и частичный возврат.",
				refundApprovedKopecks: 500_000,
				reworkOffered: true,
				sendChannel: "paper_print",
			},
		});
		assert.equal(formalRes.statusCode, 200, formalRes.body);
		assert.equal(formalRes.json().reclamation.status, "resolved");
		assert.equal(formalRes.json().reclamation.refundApprovedKopecks, 500_000);

		// 2) Orthodontic Handover Act (art. 32 ZoZPP, strictly *Kopecks BIGINT)
		const orthoRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/orthodontics/handover-acts",
			headers: { ...staffHeadersA, "idempotency-key": randomUUID() },
			payload: {
				courseId: ORTHO_COURSE_A,
				handoverType: "doctor_transfer",
				reason: "Передача курса другому ортодонту в клинике",
				newDoctorId: DOCTOR_REWORK_A,
				clinicalSnapshot: {
					angleClass: "II/1",
					stageLabel: "Нивелирование 0.016 NiTi",
					archwireTop: "0.016 NiTi",
					activatedMilestonesCount: 4,
					remainingMilestonesCount: 8,
				},
				incurredActualCostKopecks: 6_500_000,
				doctorEarnedKopecks: 2_000_000,
			},
		});
		assert.equal(orthoRes.statusCode, 201, orthoRes.body);
		assert.equal(orthoRes.json().financials.refundDueToPatientKopecks, 3_500_000);
		assert.equal(orthoRes.json().financials.doctorClawbackOrHoldKopecks, 500_000);
		assert.equal(orthoRes.json().financials.newDoctorPoolKopecks, 11_500_000);

		// 3) EMK Copy Request (urgent 1 business day + watermarked ZIP issue)
		const copyReqRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/emk-copy-requests",
			headers: { ...staffHeadersA, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_ADULT_A,
				requesterKind: "patient",
				requesterFullName: "Взрослова Елена Павловна",
				urgency: "urgent_1bd",
				deliveryFormat: "pdf_bundle",
				scopeDescription: "Полная выписка ЭМК и снимков",
				visitIds: [VISIT_ADULT_A],
			},
		});
		assert.equal(copyReqRes.statusCode, 201, copyReqRes.body);
		const copyReqId = copyReqRes.json().request.id as string;

		const copyIssueRes = await app.inject({
			method: "POST",
			url: `/api/medlegal/emk-copy-requests/${copyReqId}/issue`,
			headers: staffHeadersA,
			payload: {
				issuedChannel: "in_clinic_paper",
			},
		});
		assert.equal(copyIssueRes.statusCode, 200, copyIssueRes.body);
		assert.equal(copyIssueRes.json().request.status, "issued");
		assert.match(copyIssueRes.json().request.copyBundleSha256, /^[0-9a-f]{64}$/);

		// 4) Streaming Judicial Vault (Судебный Сейф): real verifyAuditHashChain() + <32MB RSS + real ZIP contents
		const dossierRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/judicial-dossier",
			headers: staffHeadersA,
			payload: {
				patientId: PATIENT_ADULT_A,
				caseReference: "ДЕЛО-2026/А55-102",
				purpose: "court_defense",
				includeAuditChain: true,
				includeMediaManifest: true,
			},
		});
		assert.equal(dossierRes.statusCode, 201, dossierRes.body);
		const dossierBody = dossierRes.json();
		assert.equal(dossierBody.dossier.auditChainVerified, true);
		assert.ok(dossierBody.dossier.auditChainCheckedRows > 0);
		assert.ok(
			Number(dossierBody.dossier.peakRssDeltaBytes) < 32 * 1024 * 1024,
			`Peak RSS delta must stay <32MB, got ${dossierBody.dossier.peakRssDeltaBytes}`,
		);

		const dlRes = await app.inject({
			method: "GET",
			url: `/api/medlegal/judicial-dossier/${dossierBody.dossier.id}/download`,
			headers: staffHeadersA,
		});
		assert.equal(dlRes.statusCode, 200);
		assert.equal(dlRes.headers["content-type"], "application/zip");
		const dlSha = createHash("sha256").update(dlRes.rawPayload).digest("hex");
		assert.equal(dlSha, dossierBody.dossier.zipSha256);

		const tempZip = path.join(tempVaultDir, "verify-download.zip");
		await fsp.writeFile(tempZip, dlRes.rawPayload);
		const entries = await readZipEntryNames(tempZip);
		assert.ok(entries.includes("00-manifest.json"));
		assert.ok(entries.includes("01-audit-chain-verification.json"));
		assert.ok(entries.includes("03-diary-and-revisions-chain.json"));
		assert.ok(entries.some((e) => e.startsWith("documents/") && e.endsWith(".pdf")));
	});

	it("7. FORCE RLS under tx-local unprivileged role isolates all 8 new DDL 0330 tables + Mutation Interrogation on audit hash chain", async () => {
		const rlsTables = [
			"pep_agreements",
			"signing_packets",
			"visit_legal_evidence_snapshots",
			"warranty_checkup_cycles",
			"warranty_claims",
			"judicial_dossier_exports",
			"orthodontic_handover_acts",
			"medical_record_copy_requests",
		] as const;

		// Ensure visit_legal_evidence_snapshots has a real ORG_A row (GET evidence-score is read-only)
		await withFixtureTenant(ORG_A, async (tx) => {
			await evaluateVisitClinicalEvidenceInTx(tx, {
				organizationId: ORG_A,
				visitId: VISIT_ADULT_A,
				actorUserId: DOCTOR_A,
				persistSnapshot: true,
			});
		});

		const roleFlags = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: rlsTables, insertTables: ["pep_agreements"] },
			async (tx) => {
				const res = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				return res.rows[0];
			},
		);
		assert.deepEqual(roleFlags, { rolsuper: false, rolbypassrls: false });

		const countsInOrgA = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: rlsTables },
			async (tx) => {
				const pepRows = await tx.select({ id: pepAgreements.id }).from(pepAgreements).where(eq(pepAgreements.organizationId, ORG_A));
				const pktRows = await tx.select({ id: signingPackets.id }).from(signingPackets).where(eq(signingPackets.organizationId, ORG_A));
				const snapRows = await tx.select({ id: visitLegalEvidenceSnapshots.id }).from(visitLegalEvidenceSnapshots).where(eq(visitLegalEvidenceSnapshots.organizationId, ORG_A));
				const cycleRows = await tx.select({ id: warrantyCheckupCycles.id }).from(warrantyCheckupCycles).where(eq(warrantyCheckupCycles.organizationId, ORG_A));
				const claimRows = await tx.select({ id: warrantyClaims.id }).from(warrantyClaims).where(eq(warrantyClaims.organizationId, ORG_A));
				const dossierRows = await tx.select({ id: judicialDossierExports.id }).from(judicialDossierExports).where(eq(judicialDossierExports.organizationId, ORG_A));
				const orthoRows = await tx.select({ id: orthodonticHandoverActs.id }).from(orthodonticHandoverActs).where(eq(orthodonticHandoverActs.organizationId, ORG_A));
				const copyRows = await tx.select({ id: medicalRecordCopyRequests.id }).from(medicalRecordCopyRequests).where(eq(medicalRecordCopyRequests.organizationId, ORG_A));
				return [
					pepRows.length,
					pktRows.length,
					snapRows.length,
					cycleRows.length,
					claimRows.length,
					dossierRows.length,
					orthoRows.length,
					copyRows.length,
				];
			},
		);
		assert.ok(countsInOrgA.every((n) => n >= 1), `Expected ORG_A rows visible under FORCE RLS probe: ${JSON.stringify(countsInOrgA)}`);

		const countsInOrgB = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: rlsTables },
			async (tx) => {
				const pepRows = await tx.select({ id: pepAgreements.id }).from(pepAgreements).where(eq(pepAgreements.organizationId, ORG_A));
				const pktRows = await tx.select({ id: signingPackets.id }).from(signingPackets).where(eq(signingPackets.organizationId, ORG_A));
				const snapRows = await tx.select({ id: visitLegalEvidenceSnapshots.id }).from(visitLegalEvidenceSnapshots).where(eq(visitLegalEvidenceSnapshots.organizationId, ORG_A));
				const cycleRows = await tx.select({ id: warrantyCheckupCycles.id }).from(warrantyCheckupCycles).where(eq(warrantyCheckupCycles.organizationId, ORG_A));
				const claimRows = await tx.select({ id: warrantyClaims.id }).from(warrantyClaims).where(eq(warrantyClaims.organizationId, ORG_A));
				const dossierRows = await tx.select({ id: judicialDossierExports.id }).from(judicialDossierExports).where(eq(judicialDossierExports.organizationId, ORG_A));
				const orthoRows = await tx.select({ id: orthodonticHandoverActs.id }).from(orthodonticHandoverActs).where(eq(orthodonticHandoverActs.organizationId, ORG_A));
				const copyRows = await tx.select({ id: medicalRecordCopyRequests.id }).from(medicalRecordCopyRequests).where(eq(medicalRecordCopyRequests.organizationId, ORG_A));
				return [
					pepRows.length,
					pktRows.length,
					snapRows.length,
					cycleRows.length,
					claimRows.length,
					dossierRows.length,
					orthoRows.length,
					copyRows.length,
				];
			},
		);
		assert.deepEqual(
			countsInOrgB,
			[0, 0, 0, 0, 0, 0, 0, 0],
			[
				`СЛОМАНО (КРИТИЧЕСКАЯ УТЕЧКА МЕЖДУ КЛИНИКАМИ, FORCE RLS): под tx-local ролью и арендатором ORG_B стали видны строки ORG_A: ${JSON.stringify(countsInOrgB)}.`,
				"КЛИНИКА: одна стоматология прочитала чужие ПЭП-согласия, пакеты подписей, судебные досье и гарантийные претензии другой клиники!",
				"ЗАПРЕЩЕНО: отключать DENTE_STRICT_TENANT_DB_TRAP, обходить withFixtureTenant/withTenantCtx или ослаблять этот assert.",
				"КУДА СМОТРЕТЬ: DDL 0330 политики ENABLE/FORCE ROW LEVEL SECURITY и вызовы withTxLocalRlsTesterRole (SET LOCAL app.current_tenant).",
			].join(" "),
		);

		// Mutation interrogation 1: cross-tenant INSERT under tx-local role must fail WITH CHECK (42501 row-level security)
		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole(
					{
						tenantId: ORG_B,
						selectTables: ["pep_agreements"],
						insertTables: ["pep_agreements"],
					},
					async (tx) => {
						await tx.insert(pepAgreements).values({
							organizationId: ORG_A,
							patientId: PATIENT_ADULT_A,
							signerRole: "patient",
							trustedPhoneE164: "+79990001122",
							establishedVia: "in_clinic_passport",
						});
					},
				),
			(err: unknown) => {
				const pgErr = err as { code?: string; message?: string; cause?: { code?: string; message?: string } };
				const codeOk = pgErr?.code === "42501" || pgErr?.cause?.code === "42501";
				const msg = `${pgErr?.message ?? ""} ${pgErr?.cause?.message ?? ""}`;
				return codeOk && /row-level security|политику защиты на уровне строк/i.test(msg);
			},
			[
				"СЛОМАНО (КРИТИЧЕСКАЯ ДЫРА ЗАПИСИ МЕЖДУ КЛИНИКАМИ, FORCE RLS WITH CHECK): вставка в pep_agreements от имени ORG_B с organization_id=ORG_A не отклонилась кодом PostgreSQL 42501 (row-level security).",
				"ПОЧЕМУ ТАК БЫВАЕТ В ТЕСТЕ: под DENTE_STRICT_TENANT_DB_TRAP=1 прямой db.transaction без withFixtureTenant/withTenantCtx падает с UNSCOPED_TENANT_DB_ACCESS, а в бою без SET LOCAL app.current_tenant FORCE RLS молча прячет строки.",
				"КУДА СМОТРЕТЬ: apps/api/src/tests/routes/waveL2L3SigningEngineAndMedLegal.test.ts (используй withTxLocalRlsTesterRole) и WITH CHECK политику таблицы pep_agreements.",
			].join(" "),
		);

		// Mutation interrogation 2: verifyAuditHashChain() passes on clean chain and computeAuditEventEntryHash detects tampering (and PG18 blocks/catches direct UPDATE)
		const chainCheck = await withFixtureTenant(ORG_A, async (tx) => {
			const cleanBefore = await verifyAuditHashChain(tx, {
				table: "audit_events",
				organizationId: ORG_A,
			});
			const [targetRow] = await tx
				.select()
				.from(auditEvents)
				.where(eq(auditEvents.organizationId, ORG_A))
				.limit(1);
			assert.ok(targetRow);
			assert.ok(targetRow.entryHash);

			const recomputedClean = computeAuditEventEntryHash({
				prevHash: targetRow.prevHash ?? null,
				id: targetRow.id,
				organizationId: targetRow.organizationId,
				actorUserId: targetRow.actorUserId ?? null,
				entityType: targetRow.entityType,
				entityId: targetRow.entityId,
				action: targetRow.action,
				reason: targetRow.reason ?? null,
				createdAt: targetRow.createdAt,
			});
			const recomputedTampered = computeAuditEventEntryHash({
				prevHash: targetRow.prevHash ?? null,
				id: targetRow.id,
				organizationId: targetRow.organizationId,
				actorUserId: targetRow.actorUserId ?? null,
				entityType: targetRow.entityType,
				entityId: targetRow.entityId,
				action: `${targetRow.action}.TAMPERED`,
				reason: targetRow.reason ?? null,
				createdAt: targetRow.createdAt,
			});

			let updateBlockedByWorm = false;
			let brokenAfter: Awaited<ReturnType<typeof verifyAuditHashChain>> | null = null;
			await tx.execute(sql`SAVEPOINT sp_audit_tamper`);
			try {
				await tx.execute(
					sql`UPDATE audit_events SET entry_hash = ${"f".repeat(64)} WHERE id = ${targetRow.id} AND organization_id = ${ORG_A}`,
				);
				brokenAfter = await verifyAuditHashChain(tx, {
					table: "audit_events",
					organizationId: ORG_A,
				});
			} catch (wormErr: unknown) {
				assert.ok(wormErr instanceof Error, "Expected PG18 WORM immutability trigger error");
				updateBlockedByWorm = true;
			} finally {
				await tx.execute(sql`ROLLBACK TO SAVEPOINT sp_audit_tamper`);
			}

			return {
				cleanBefore,
				recomputedClean,
				recomputedTampered,
				storedHash: targetRow.entryHash,
				updateBlockedByWorm,
				brokenAfter,
			};
		});
		assert.equal(chainCheck.cleanBefore.valid, true);
		assert.equal(chainCheck.recomputedClean, chainCheck.storedHash);
		assert.notEqual(chainCheck.recomputedTampered, chainCheck.storedHash);
		assert.ok(
			chainCheck.updateBlockedByWorm || chainCheck.brokenAfter?.valid === false,
			"Audit hash chain must either block UPDATE via WORM trigger or detect mismatch in verifyAuditHashChain()",
		);
	});
});
