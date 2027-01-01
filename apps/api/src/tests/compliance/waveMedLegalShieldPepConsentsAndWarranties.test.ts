import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { and, desc, eq, sql } from "drizzle-orm";
import {
	auditEvents,
	communicationOutbox,
	documentSignatures,
	generatedDocuments,
	organizations,
	patientConsents,
	patientRecalls,
	patients,
	portalOtpCodes,
	treatmentPlans,
	users,
	warrantyCertificates,
	warrantyCheckupCycles,
} from "../../db/schema.js";
import {
	completedWorksAct,
	paidMedicalServicesContract,
} from "../../documents/templates/contractAndActTemplates.js";
import {
	marketingCommunicationsConsent,
	personalDataDisseminationConsent,
} from "../../documents/templates/consentModules/index.js";
import { treatmentCostEstimate } from "../../documents/templates/financialTemplates.js";
import {
	createTestClinicProfile,
	createTestGeneratedDocument,
	createTestPatient,
} from "../../documents/testDocumentFixtures.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { registerConsentRoutes } from "../../routes/consents/index.js";
import { register as registerSignatureRoute } from "../../routes/documents/signature.js";
import { registerPatientRecallRoutes } from "../../routes/patientRecall/index.js";
import { verifyOtpCode } from "../../routes/treatmentPlan/pep/pepOtpService.js";
import { treatmentPlanRoutes } from "../../routes/treatmentPlanRoutes.js";
import { registerWarrantyRoutes } from "../../routes/warranty/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE = "waveMedLegalShield6G";
const ORG_A_ID = fixtureUuid(FIXTURE, 1);
const ORG_B_ID = fixtureUuid(FIXTURE, 2);
const DOCTOR_A_ID = fixtureUuid(FIXTURE, 3);
const DOCTOR_B_ID = fixtureUuid(FIXTURE, 4);
const PATIENT_A_ID = fixtureUuid(FIXTURE, 5);
const PATIENT_B_ID = fixtureUuid(FIXTURE, 6);
const DOC_A1_ID = fixtureUuid(FIXTURE, 7);
const DOC_A2_ID = fixtureUuid(FIXTURE, 8);
const DOC_A3_ID = fixtureUuid(FIXTURE, 9);
const PATIENT_A_CONSENT_ID = fixtureUuid(FIXTURE, 10);
const ADMIN_A_ID = fixtureUuid(FIXTURE, 11);

function extractOtpCodeFromSmsBody(body: string): string {
	const match = body.match(/(\d{6})/);
	assert.ok(match && match[1], `SMS body must contain 6-digit OTP code, got: ${body}`);
	return match[1];
}

describe("RF MedLegal Shield: PEP SMS, Consents, Recall, Warranty & Statutory Templates (6Г PG18)", () => {
	let dbReady = true;
	let app: FastifyInstance;
	let staffHeadersA: Record<string, string>;
	let adminHeadersA: Record<string, string>;
	let staffHeadersB: Record<string, string>;
	const prevPublicAppOrigin = process.env.PUBLIC_APP_ORIGIN;

	before(async () => {
		process.env.PUBLIC_APP_ORIGIN = "https://clinic.example.ru";
		try {
			await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

			await withFixtureTenant(ORG_A_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_A_ID, name: "ООО «Стоматология Щит А»" })
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values([
						{
							id: DOCTOR_A_ID,
							organizationId: ORG_A_ID,
							role: "doctor",
							fullName: "Д-р Щитов А.А.",
							isActive: true,
						},
						{
							id: ADMIN_A_ID,
							organizationId: ORG_A_ID,
							role: "admin",
							fullName: "Администратор А.А.",
							isActive: true,
						},
					])
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values([
						{
							id: PATIENT_A_ID,
							organizationId: ORG_A_ID,
							fullName: "Пациентов Иван Сергеевич",
							phone: "+79995550101",
							status: "active",
						},
						{
							id: PATIENT_A_CONSENT_ID,
							organizationId: ORG_A_ID,
							fullName: "Согласиев Олег Викторович",
							phone: "+79995550303",
							status: "active",
						},
					])
					.onConflictDoNothing();
				await tx
					.insert(generatedDocuments)
					.values([
						{
							id: DOC_A1_ID,
							organizationId: ORG_A_ID,
							patientId: PATIENT_A_ID,
							kind: "treatment_plan",
							status: "draft",
							title: "План лечения № 101",
						},
						{
							id: DOC_A2_ID,
							organizationId: ORG_A_ID,
							patientId: PATIENT_A_ID,
							kind: "treatment_plan",
							status: "draft",
							title: "План лечения № 102",
						},
						{
							id: DOC_A3_ID,
							organizationId: ORG_A_ID,
							patientId: PATIENT_A_ID,
							kind: "completed_works_act",
							status: "draft",
							title: "Акт выполненных работ № 103",
						},
					])
					.onConflictDoNothing();
			});

			await withFixtureTenant(ORG_B_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_B_ID, name: "ООО «Стоматология Щит Б»" })
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values({
						id: DOCTOR_B_ID,
						organizationId: ORG_B_ID,
						role: "doctor",
						fullName: "Д-р Чужой Б.Б.",
						isActive: true,
					})
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values({
						id: PATIENT_B_ID,
						organizationId: ORG_B_ID,
						fullName: "Соседов Петр Олегович",
						phone: "+79995550202",
						status: "active",
					})
					.onConflictDoNothing();
			});

			const tokenA = signToken(
				{ organizationId: ORG_A_ID, userId: DOCTOR_A_ID, role: "doctor", type: "staff" },
				authTokenSecret(),
				3600,
			);
			const adminTokenA = signToken(
				{ organizationId: ORG_A_ID, userId: ADMIN_A_ID, role: "admin", type: "staff" },
				authTokenSecret(),
				3600,
			);
			const tokenB = signToken(
				{ organizationId: ORG_B_ID, userId: DOCTOR_B_ID, role: "doctor", type: "staff" },
				authTokenSecret(),
				3600,
			);
			staffHeadersA = {
				authorization: `Bearer ${tokenA}`,
				"x-dente-staff-token": tokenA,
				"content-type": "application/json",
			};
			adminHeadersA = {
				authorization: `Bearer ${adminTokenA}`,
				"x-dente-staff-token": adminTokenA,
				"content-type": "application/json",
			};
			staffHeadersB = {
				authorization: `Bearer ${tokenB}`,
				"x-dente-staff-token": tokenB,
				"content-type": "application/json",
			};

			app = createTenantTestApp();
			await registerSignatureRoute(app);
			await app.register(treatmentPlanRoutes);
			await registerConsentRoutes(app);
			await app.register(registerPatientRecallRoutes);
			await app.register(registerWarrantyRoutes);
			await app.ready();
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				throw new Error("PostgreSQL 18 must be reachable for MedLegal Shield 6Г suite");
			}
			throw err;
		}
	});

	after(async () => {
		if (prevPublicAppOrigin === undefined) delete process.env.PUBLIC_APP_ORIGIN;
		else process.env.PUBLIC_APP_ORIGIN = prevPublicAppOrigin;
		if (app) {
			await app.close();
		}
		if (dbReady) {
			await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		}
	});

	it("1. Documents PEP SMS: enqueues real SMS in communication_outbox, avoids double-burn on /verify -> /:id/signature, enforces doc binding & anti-replay", async () => {
		assert.equal(dbReady, true);

		// 1) Send OTP bound to DOC_A1_ID
		const sendRes = await app.inject({
			method: "POST",
			url: "/api/documents/pep-sms/send",
			headers: staffHeadersA,
			payload: {
				patientId: PATIENT_A_ID,
				phone: "+79995550101",
				documentId: DOC_A1_ID,
			},
		});
		assert.equal(sendRes.statusCode, 200, sendRes.body);
		const sendBody = sendRes.json();
		assert.equal(sendBody.success, true);
		assert.equal(sendBody.smsSent, true);
		assert.equal("devCode" in sendBody, false);

		// Verify communication_outbox received a real SMS row
		const [outboxRow] = await withFixtureTenant(ORG_A_ID, async (tx) =>
			tx
				.select()
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_A_ID),
						eq(communicationOutbox.patientId, PATIENT_A_ID),
					),
				)
				.orderBy(desc(communicationOutbox.createdAt))
				.limit(1),
		);
		assert.ok(outboxRow, "PEP SMS must insert a real row into communication_outbox");
		assert.equal(outboxRow.channel, "sms");
		assert.equal(outboxRow.intent, "transactional_reply");
		assert.equal(outboxRow.scope, "service");
		assert.equal(outboxRow.status, "queued");
		assert.equal(outboxRow.recipientAddress, "+79995550101");
		const otpCode = extractOtpCodeFromSmsBody(outboxRow.body);

		// 2) Document binding check: using DOC_A1_ID's OTP against DOC_A2_ID must fail
		const wrongDocVerifyRes = await app.inject({
			method: "POST",
			url: "/api/documents/pep-sms/verify",
			headers: staffHeadersA,
			payload: {
				patientId: PATIENT_A_ID,
				documentId: DOC_A2_ID,
				code: otpCode,
			},
		});
		assert.equal(wrongDocVerifyRes.statusCode, 400);
		assert.equal(wrongDocVerifyRes.json().error, "OtpWrongDocument");

		// 3) Verify OTP on /pep-sms/verify (does NOT burn consumedAt)
		const verifyRes = await app.inject({
			method: "POST",
			url: "/api/documents/pep-sms/verify",
			headers: staffHeadersA,
			payload: {
				patientId: PATIENT_A_ID,
				documentId: DOC_A1_ID,
				code: otpCode,
			},
		});
		assert.equal(verifyRes.statusCode, 200, verifyRes.body);
		assert.equal(verifyRes.json().verified, true);

		// Second call to /pep-sms/verify cannot re-verify an already verified OTP
		const reVerifyRes = await app.inject({
			method: "POST",
			url: "/api/documents/pep-sms/verify",
			headers: staffHeadersA,
			payload: {
				patientId: PATIENT_A_ID,
				documentId: DOC_A1_ID,
				code: otpCode,
			},
		});
		assert.equal(reVerifyRes.statusCode, 400);

		// 4) Subsequent POST /:id/signature (mode: "pep_sms", WITHOUT signatureSvg) succeeds using verified OTP!
		const signRes = await app.inject({
			method: "POST",
			url: `/api/documents/${DOC_A1_ID}/signature`,
			headers: staffHeadersA,
			payload: {
				mode: "pep_sms",
				pepCode: otpCode,
				signingChannelOrigin: "patient_sms_link",
			},
		});
		assert.equal(signRes.statusCode, 200, signRes.body);
		assert.equal(signRes.json().status, "issued");

		const sigRows = await withFixtureTenant(ORG_A_ID, async (tx) =>
			tx
				.select()
				.from(documentSignatures)
				.where(
					and(
						eq(documentSignatures.organizationId, ORG_A_ID),
						eq(documentSignatures.documentId, DOC_A1_ID),
					),
				),
		);
		assert.equal(sigRows.length, 1, "Draft PEP signing must insert exactly one document_signatures row");
		const [sigRow] = sigRows;
		assert.ok(sigRow);
		assert.equal(sigRow.signatureType, "pep_sms");
		assert.equal(sigRow.legalSignatureClass, "pep_63fz_sms");
		assert.equal(sigRow.verificationLevel, "verified_sms_otp");
		assert.ok(sigRow.pepCodeHash);
		assert.ok(sigRow.smsOutboxId);
		assert.ok(sigRow.auditEventId);

		const [auditRow] = await withFixtureTenant(ORG_A_ID, async (tx) =>
			tx
				.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_A_ID),
						eq(auditEvents.entityId, DOC_A1_ID),
						eq(auditEvents.action, "document_signed_pep_63fz"),
					),
				)
				.limit(1),
		);
		assert.ok(auditRow && auditRow.reason);
		const parsedAuditReason: unknown = JSON.parse(auditRow.reason);
		assert.ok(isPlainRecord(parsedAuditReason), "auditReason must be a JSON object");
		assert.equal(parsedAuditReason.signingChannelOrigin, "patient_sms_link");
		assert.equal(typeof parsedAuditReason.hasPepAgreement, "boolean");

		// 5) Anti-replay: using the same OTP on DOC_A2_ID must fail
		const replayRes = await app.inject({
			method: "POST",
			url: `/api/documents/${DOC_A2_ID}/signature`,
			headers: staffHeadersA,
			payload: {
				mode: "pep_sms",
				pepCode: otpCode,
			},
		});
		assert.equal(replayRes.statusCode, 400);
	});

	it("2. Documents & Treatment Plan PEP: enforces 5-attempt 429 lockout, saves phone in portal_otp_codes, and isolates tenants under dente_rls_tester", async () => {
		assert.equal(dbReady, true);

		// Create treatment plan for ORG_A
		const planRes = await app.inject({
			method: "POST",
			url: "/api/treatment-plans",
			headers: staffHeadersA,
			payload: {
				patientId: PATIENT_A_ID,
				name: "Комплексный план ПЭП",
				totalPriceRub: 32000,
			},
		});
		assert.equal(planRes.statusCode, 201, planRes.body);
		const planJson: unknown = planRes.json();
		assert.ok(isPlainRecord(planJson) && isPlainRecord(planJson.treatmentPlan));
		const planId = planJson.treatmentPlan.id;
		assert.equal(typeof planId, "string");

		// Request OTP for treatment plan
		const reqOtpRes = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${planId}/sign-pep`,
			headers: staffHeadersA,
			payload: {
				action: "request_code",
				method: "sms",
				phone: "+7 (999) 555-01-01",
			},
		});
		assert.equal(reqOtpRes.statusCode, 200, reqOtpRes.body);

		// Confirm phone is persisted cleanly in portal_otp_codes (no longer NULL)
		const [otpRow] = await withFixtureTenant(ORG_A_ID, async (tx) =>
			tx
				.select()
				.from(portalOtpCodes)
				.where(
					and(
						eq(portalOtpCodes.organizationId, ORG_A_ID),
						eq(portalOtpCodes.patientId, PATIENT_A_ID),
					),
				)
				.orderBy(desc(portalOtpCodes.createdAt))
				.limit(1),
		);
		assert.ok(otpRow);
		assert.equal(otpRow.phone, "+79995550101");
		assert.equal(otpRow.consumedAt, null);

		// Verify 4 wrong attempts -> 400, 5th wrong attempt -> 429 OtpAttemptsExceeded
		for (let i = 1; i <= 4; i++) {
			const badRes = await app.inject({
				method: "POST",
				url: `/api/treatment-plans/${planId}/sign-pep`,
				headers: staffHeadersA,
				payload: {
					action: "confirm",
					method: "sms",
					code: `00000${i}`,
				},
			});
			assert.equal(badRes.statusCode, 400, `Attempt ${i} should be 400`);
		}

		const fifthBadRes = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${planId}/sign-pep`,
			headers: staffHeadersA,
			payload: {
				action: "confirm",
				method: "sms",
				code: "000005",
			},
		});
		assert.equal(fifthBadRes.statusCode, 429, fifthBadRes.body);
		assert.equal(fifthBadRes.json().error, "OtpAttemptsExceeded");

		// Backward-compatible verifyOtpCode returns false when context missing or exhausted
		assert.equal(await verifyOtpCode(planId, "000000", ORG_A_ID, PATIENT_A_ID), false);
		assert.equal(await verifyOtpCode(planId, "123456"), false);

		// Cross-tenant RLS probe under unprivileged role dente_rls_tester
		const [crossSignRes, rlsCountForOrgB] = await Promise.all([
			app.inject({
				method: "POST",
				url: `/api/documents/${DOC_A3_ID}/signature`,
				headers: staffHeadersB,
				payload: {
					signatureSvg: "<svg><path d='M0 0'/></svg>",
					mode: "simple_electronic_signature",
				},
			}),
			withTxLocalRlsTesterRole(
				{ tenantId: ORG_B_ID, selectTables: ["portal_otp_codes", "communication_outbox"] },
				async (tx) => {
					const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
						sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
					);
					assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
					const leakedOtps = await tx
						.select({ id: portalOtpCodes.id })
						.from(portalOtpCodes)
						.where(eq(portalOtpCodes.patientId, PATIENT_A_ID));
					return leakedOtps.length;
				},
			),
		]);
		assert.equal(crossSignRes.statusCode, 404);
		assert.equal(rlsCountForOrgB, 0, "tx-local RLS role in ORG_B must see 0 OTP rows of ORG_A");
		const unscopedOtpCount = await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: ["portal_otp_codes"] },
			async (tx) =>
				(
					await tx
						.select({ id: portalOtpCodes.id })
						.from(portalOtpCodes)
						.where(eq(portalOtpCodes.patientId, PATIENT_A_ID))
				).length,
		);
		assert.equal(unscopedOtpCount, 0, "empty tenant context must see 0 OTP rows under FORCE RLS");
	});

	it("3. Consents RF Channels & Real Integrity Hash: RF share links (SMS/VK/TG/MAX), public send-otp, verified vs advisory signing", async () => {
		assert.equal(dbReady, true);

		// 1) VK share link includes custom title in token & omits wa.me
		const vkShareRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_A_CONSENT_ID}/consents/share-link`,
			headers: staffHeadersA,
			payload: {
				kind: "marketing_communications_consent",
				title: "Согласие на рекламные рассылки (156-ФЗ)",
				channel: "vk",
				phone: "+79995550303",
			},
		});
		assert.equal(vkShareRes.statusCode, 200, vkShareRes.body);
		const vkShare = vkShareRes.json();
		assert.equal(vkShare.recommendedChannel, "vk");
		assert.ok(vkShare.recommendedShareUrl.includes("vk.com/share.php"));
		assert.ok(vkShare.telegramUrl.includes("t.me/share/url"));
		assert.ok(vkShare.maxUrl.includes("max.ru/"));
		assert.equal("whatsappUrl" in vkShare, false);

		// share-info reads title back from token
		const infoRes = await app.inject({
			method: "GET",
			url: `/api/public/consents/share-info?token=${encodeURIComponent(vkShare.token)}`,
		});
		assert.equal(infoRes.statusCode, 200);
		assert.equal(infoRes.json().title, "Согласие на рекламные рассылки (156-ФЗ)");

		// 2) Public sign WITHOUT pepCode -> non-blocking 201 + canonical statutory text hash
		const signNoOtpRes = await app.inject({
			method: "POST",
			url: "/api/public/consents/sign",
			headers: { "content-type": "application/json" },
			payload: {
				token: vkShare.token,
				signatureType: "patient_portal",
			},
		});
		assert.equal(signNoOtpRes.statusCode, 201, signNoOtpRes.body);
		const signNoOtpBody = signNoOtpRes.json();
		assert.equal(signNoOtpBody.verificationLevel, "qr_link_advisory");
		assert.match(signNoOtpBody.integrityHash, /^[0-9a-f]{64}$/);

		// Hash must depend on statutory consent text: different consent kind -> different SHA-256
		const pdnShareRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_A_CONSENT_ID}/consents/share-link`,
			headers: staffHeadersA,
			payload: {
				kind: "personal_data_dissemination_consent",
				title: "Согласие на распространение ПДн (ст. 10.1 152-ФЗ)",
				channel: "max",
				phone: "+79995550303",
			},
		});
		assert.equal(pdnShareRes.statusCode, 200, pdnShareRes.body);
		const pdnShareJson: unknown = pdnShareRes.json();
		assert.ok(isPlainRecord(pdnShareJson) && typeof pdnShareJson.token === "string");
		const pdnToken = pdnShareJson.token;

		// 3) Send public consent OTP and verify 30s cooldown on immediate resend
		const sendPublicOtpRes = await app.inject({
			method: "POST",
			url: "/api/public/consents/send-otp",
			headers: { "content-type": "application/json" },
			payload: { token: pdnToken },
		});
		assert.equal(sendPublicOtpRes.statusCode, 200, sendPublicOtpRes.body);
		assert.equal(sendPublicOtpRes.json().smsSent, true);

		const resendPublicOtpRes = await app.inject({
			method: "POST",
			url: "/api/public/consents/send-otp",
			headers: { "content-type": "application/json" },
			payload: { token: pdnToken },
		});
		assert.equal(resendPublicOtpRes.statusCode, 429, resendPublicOtpRes.body);

		const [consentOtpSms] = await withFixtureTenant(ORG_A_ID, async (tx) =>
			tx
				.select()
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_A_ID),
						eq(communicationOutbox.patientId, PATIENT_A_CONSENT_ID),
					),
				)
				.orderBy(desc(communicationOutbox.createdAt))
				.limit(1),
		);
		assert.ok(consentOtpSms);
		const consentOtp = extractOtpCodeFromSmsBody(consentOtpSms.body);

		// Invalid OTP fails cleanly
		const badPublicSign = await app.inject({
			method: "POST",
			url: "/api/public/consents/sign",
			headers: { "content-type": "application/json" },
			payload: {
				token: pdnToken,
				pepCode: "000000",
			},
		});
		assert.equal(badPublicSign.statusCode, 400);

		// Valid OTP succeeds with pep_sms_verified & distinct real-text integrityHash
		const okPublicSign = await app.inject({
			method: "POST",
			url: "/api/public/consents/sign",
			headers: { "content-type": "application/json" },
			payload: {
				token: pdnToken,
				pepCode: consentOtp,
				signatureType: "sms_otp",
			},
		});
		assert.equal(okPublicSign.statusCode, 201, okPublicSign.body);
		const okBody = okPublicSign.json();
		assert.equal(okBody.verificationLevel, "pep_sms_verified");
		assert.match(okBody.integrityHash, /^[0-9a-f]{64}$/);
		assert.notEqual(okBody.integrityHash, signNoOtpBody.integrityHash);
	});

	it("4. Warranty & Patient Recall: zero fabricated CAD/CAM lab on fillings/crowns, explicit lab preserved & trimmed, cross-tenant isolation, and service-scoped recalls", async () => {
		assert.equal(dbReady, true);

		// 1) Simple dental filling warranty MUST NOT inject CAD/CAM lab or adhesive cementation
		const fillingCertNumber = `WAR-FILL-${Date.now()}`;
		const fillingRes = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: staffHeadersA,
			payload: {
				certificateNumber: fillingCertNumber,
				patientId: PATIENT_A_ID,
				warrantyMonths: 12,
				serviceLifeMonths: 36,
				status: "active",
				integritySha256: "a".repeat(64),
				items: [
					{
						name: "Пломба светоотверждаемая, зуб 36",
						tooth: "36",
						material: "Filtek Z550",
					},
				],
			},
		});
		assert.equal(fillingRes.statusCode, 201, fillingRes.body);
		const fillingBody = fillingRes.json();
		assert.equal(fillingBody.certificate.itemsJson[0].category, "therapy");
		assert.equal(fillingBody.certificate.itemsJson[0].laboratoryName, null);
		assert.equal(fillingBody.certificate.itemsJson[0].cementationProtocol, null);
		assert.equal(fillingBody.recall.cohortType, "clinical_warranty");

		// 2) Cross-tenant certificateNumber is isolated per organization (DDL 0330 UNIQUE(organization_id, certificate_number))
		const conflictRes = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: staffHeadersB,
			payload: {
				certificateNumber: fillingCertNumber,
				patientId: PATIENT_B_ID,
				warrantyMonths: 12,
				serviceLifeMonths: 36,
				status: "active",
				integritySha256: "b".repeat(64),
				items: [{ name: "Пломба", tooth: "16" }],
			},
		});
		assert.equal(conflictRes.statusCode, 201, conflictRes.body);
		assert.equal(conflictRes.json().certificate.organizationId, ORG_B_ID);
		assert.equal(conflictRes.json().certificate.certificateNumber, fillingCertNumber);

		// 3) Orthopedic crown without explicit laboratoryName MUST stay null (no fabricated CAD/CAM default, 8bi / 2b56e06fab)
		const crownRes = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: staffHeadersA,
			payload: {
				certificateNumber: `WAR-CROWN-${Date.now()}`,
				patientId: PATIENT_A_ID,
				warrantyMonths: 60,
				serviceLifeMonths: 120,
				status: "active",
				integritySha256: "c".repeat(64),
				items: [{ name: "Коронка из диоксида циркония, зуб 16", tooth: "16" }],
			},
		});
		assert.equal(crownRes.statusCode, 201, crownRes.body);
		const crownCertId = crownRes.json().certificate.id;
		const crownItem = crownRes.json().certificate.itemsJson[0];
		assert.equal(crownItem.category, "orthopedics");
		assert.equal(crownItem.laboratoryName, null);

		// 3b) Explicit laboratoryName is preserved and trimmed; whitespace-only becomes null
		const explicitLabRes = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: staffHeadersA,
			payload: {
				certificateNumber: `WAR-CROWN-LAB-${Date.now()}`,
				patientId: PATIENT_A_ID,
				warrantyMonths: 60,
				serviceLifeMonths: 120,
				status: "active",
				integritySha256: "d".repeat(64),
				items: [
					{
						name: "Коронка из диоксида циркония, зуб 26",
						tooth: "26",
						laboratoryName: "  Лаборатория Тест  ",
					},
				],
			},
		});
		assert.equal(explicitLabRes.statusCode, 201, explicitLabRes.body);
		const explicitLabItem = explicitLabRes.json().certificate.itemsJson[0];
		assert.equal(explicitLabItem.category, "orthopedics");
		assert.equal(explicitLabItem.laboratoryName, "Лаборатория Тест");

		const whitespaceLabRes = await app.inject({
			method: "POST",
			url: "/api/warranty/certificates",
			headers: staffHeadersA,
			payload: {
				certificateNumber: `WAR-CROWN-WS-${Date.now()}`,
				patientId: PATIENT_A_ID,
				warrantyMonths: 60,
				serviceLifeMonths: 120,
				status: "active",
				integritySha256: "e".repeat(64),
				items: [
					{
						name: "Коронка из диоксида циркония, зуб 46",
						tooth: "46",
						laboratoryName: "   ",
					},
				],
			},
		});
		assert.equal(whitespaceLabRes.statusCode, 201, whitespaceLabRes.body);
		const whitespaceLabItem = whitespaceLabRes.json().certificate.itemsJson[0];
		assert.equal(whitespaceLabItem.category, "orthopedics");
		assert.equal(whitespaceLabItem.laboratoryName, null);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A_ID, selectTables: ["warranty_certificates"] },
			async (tx) => {
				const [persistedCrown] = await tx
					.select({ itemsJson: warrantyCertificates.itemsJson })
					.from(warrantyCertificates)
					.where(
						and(
							eq(warrantyCertificates.id, crownCertId),
							eq(warrantyCertificates.organizationId, ORG_A_ID),
						),
					);
				assert.ok(persistedCrown && Array.isArray(persistedCrown.itemsJson));
				const persistedItem: unknown = persistedCrown.itemsJson[0];
				assert.ok(isPlainRecord(persistedItem));
				assert.equal(persistedItem.laboratoryName, null);
			},
		);
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B_ID, selectTables: ["warranty_certificates"] },
			async (tx) => {
				const leaked = await tx
					.select({ id: warrantyCertificates.id })
					.from(warrantyCertificates)
					.where(eq(warrantyCertificates.id, crownCertId));
				assert.equal(leaked.length, 0);
			},
		);

		// 4) Ordinary recall invitation without verified warranty cycle requires marketing consent (152-FZ / 38-FZ)
		await withFixtureTenant(ORG_A_ID, async (tx) => {
			await tx
				.insert(patientConsents)
				.values({
					organizationId: ORG_A_ID,
					patientId: PATIENT_A_ID,
					kind: "marketing_communications_consent",
					grantedAt: new Date("2026-01-01T00:00:00Z"),
					revokedAt: new Date("2026-02-01T00:00:00Z"),
				})
				.onConflictDoNothing();
		});

		const blockedInviteRes = await app.inject({
			method: "POST",
			url: "/api/recalls/invite",
			headers: adminHeadersA,
			payload: {
				patientId: PATIENT_A_ID,
				channel: "sms",
				body: "Напоминаем о плановом профилактическом осмотре через 6 месяцев.",
			},
		});
		assert.equal(blockedInviteRes.statusCode, 400, blockedInviteRes.body);

		// Verified warranty checkup cycle recall DOES succeed with scope: "service" even without marketing consent
		const [warrantyCycle] = await withFixtureTenant(ORG_A_ID, async (tx) =>
			tx
				.select({ id: warrantyCheckupCycles.id })
				.from(warrantyCheckupCycles)
				.where(
					and(
						eq(warrantyCheckupCycles.organizationId, ORG_A_ID),
						eq(warrantyCheckupCycles.patientId, PATIENT_A_ID),
					),
				)
				.limit(1),
		);
		assert.ok(warrantyCycle, "Expected warranty checkup cycle created by certificate issuance");

		const inviteRes = await app.inject({
			method: "POST",
			url: "/api/recalls/invite",
			headers: adminHeadersA,
			payload: {
				patientId: PATIENT_A_ID,
				channel: "sms",
				body: "Напоминаем о бесплатном гарантийном контрольном осмотре через 6 месяцев.",
				warrantyCycleId: warrantyCycle.id,
				noticeStage: "notice_1_t14d",
			},
		});
		assert.equal(inviteRes.statusCode, 200, inviteRes.body);

		const [recallOutbox] = await withFixtureTenant(ORG_A_ID, async (tx) =>
			tx
				.select()
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_A_ID),
						eq(communicationOutbox.patientId, PATIENT_A_ID),
						eq(communicationOutbox.intent, "recall"),
					),
				)
				.orderBy(desc(communicationOutbox.createdAt))
				.limit(1),
		);
		assert.ok(recallOutbox);
		assert.equal(recallOutbox.scope, "service");
	});

	it("5. Statutory Contracts & Consents Templates: PP RF 659 (retro-736), 63-FZ PEP p.7.4, ZoZPP p.5.3, 156-FZ/10.1-152-FZ blanks", () => {
		const patient = createTestPatient({
			id: PATIENT_A_ID,
			organizationId: ORG_A_ID,
			fullName: "Тестов Алексей Петрович",
			phone: "+79991112233",
		});
		const context = {
			clinicProfile: createTestClinicProfile({
				legalName: "ООО «Стоматология Эталон»",
				inn: "7701234560",
			}),
		};

		const contract2026Late = createTestGeneratedDocument({
			kind: "paid_medical_services_contract",
			issuedAt: "2026-09-15T10:00:00.000Z",
		});
		const html659 = paidMedicalServicesContract(contract2026Late, context);
		assert.ok(html659.includes("30.05.2026 № 659"), "Post-01.09.2026 contract must cite PP RF 659");
		assert.equal(html659.includes("последние 4 цифры"), false);
		assert.equal(html659.includes("графический росчерк"), false);
		assert.ok(html659.includes("ст. 5, 6, 9, 10 ФЗ № 63-ФЗ"));
		assert.ok(html659.includes("ч. 7 ст. 20 ФЗ № 323-ФЗ"));

		const contractWithStructuredPayload = createTestGeneratedDocument({
			kind: "paid_medical_services_contract",
			issuedAt: "2026-09-20T10:00:00.000Z",
			payload: {
				paidMedicalServicesContract: {
					contractNumber: "Д-2026/09",
					contractDate: "2026-09-20",
					customerFullName: patient.fullName,
					plannedCareReason: "Санация полости рта",
					serviceScopeSummary: "Терапевтическое лечение",
					freeCareAvailabilityNotice: "Уведомление о госгарантиях",
					serviceStart: "2026-09-20",
					serviceEndOrCondition: "по завершении плана",
					estimatedTotalRub: 18500,
					paymentTerms: "по факту этапов",
					priceChangeRules: "по соглашению сторон",
					refusalAndRefundTerms: "по ст. 32 ЗоЗПП",
					warrantyAndClaimsTerms: "согласно Положению о гарантии",
					medicalRecommendationWarning: "соблюдать гигиену",
					doctorFullName: "Д-р Щитов А.А.",
					signedAt: "2026-09-20",
					patientReceivedClinicInfo: true,
					patientReceivedPriceAndServiceList: true,
					patientUnderstandsPaidBasis: true,
					changesRequireWrittenAgreement: true,
				},
			},
		});
		const structuredHtml = paidMedicalServicesContract(contractWithStructuredPayload, context);
		assert.ok(structuredHtml.includes("30.05.2026 № 659"));
		assert.ok(structuredHtml.includes("Двухуровневая гарантия"));
		assert.ok(structuredHtml.includes("ст. 16, п. 6 ст. 29"));
		assert.ok(structuredHtml.includes("соблюдать конфиденциальность"));
		assert.equal(structuredHtml.includes("последних 4 цифр"), false);

		const retroContract = createTestGeneratedDocument({
			kind: "paid_medical_services_contract",
			issuedAt: "2026-05-10T10:00:00.000Z",
		});
		const retroHtml = paidMedicalServicesContract(retroContract, context);
		assert.ok(retroHtml.includes("11.05.2023 № 736"));
		assert.ok(retroHtml.includes("30.05.2026 № 659"));

		const estimateHtml = treatmentCostEstimate(contract2026Late, context);
		assert.ok(estimateHtml.includes("30.05.2026 № 659"));

		// W6 regression: structured treatmentCostEstimate must NOT fabricate A16.07.001
		const structuredEstimateHtml = treatmentCostEstimate(
			createTestGeneratedDocument({
				kind: "treatment_cost_estimate",
				issuedAt: "2026-09-25T10:00:00.000Z",
				payload: {
					treatmentCostEstimate: {
						estimateNumber: "СМ-2026/09",
						estimateDate: "2026-09-25",
						patientOrPayerFullName: "Тестов Иван Иванович",
						treatmentBasis: "Консультация",
						estimateValidUntil: "2026-10-25",
						responsibleDoctorFullName: "Д-р Щитов А.А.",
						signedAt: "2026-09-25",
						paymentMilestoneNotes: "По этапам",
						priceChangeRules: "По доп. соглашению",
						excludedItems: [],
						serviceLines: [
							{
								serviceName: "Установка имплантата",
								quantity: 1,
								unitPriceRub: 35000,
								discountRub: 0,
								totalRub: 35000,
								toothOrArea: "36",
							},
						],
						totalAmountRub: 35000,
						patientUnderstandsPreliminaryEstimate: true,
						serviceScopeMatchesTreatmentPlan: true,
						estimateDoesNotReplaceContractOrFiscalReceipt: true,
						changesRequireUpdatedEstimate: true,
					},
				},
			}),
			context,
		);
		assert.equal(structuredEstimateHtml.includes("A16.07.001"), false);
		assert.ok(structuredEstimateHtml.includes(">—</td>"));

		const actHtml = completedWorksAct(
			createTestGeneratedDocument({
				kind: "completed_works_act",
				payload: {
					completedWorksAct: {
						actNumber: "А-2026/09",
						actDate: "2026-09-25",
						contractNumber: "Д-2026/09",
						linkedContractDocumentId: DOC_A1_ID,
						servicePeriodStart: "2026-09-20",
						servicePeriodEnd: "2026-09-25",
						doctorFullName: "Д-р Щитов А.А.",
						acceptedServicesSummary: "Лечение кариеса",
						totalByActRub: 8500,
						paidRub: 8500,
						fiscalReceiptNumbers: ["ФД-1001"],
						linkedToSignedContract: true,
						finalServiceScopeConfirmed: true,
						fiscalReceiptsVerified: true,
						patientAcceptedWorks: true,
					},
				},
			}),
			context,
		);
		assert.ok(actHtml.includes("30.05.2026 № 659"));

		const mktHtml = marketingCommunicationsConsent(contract2026Late, patient);
		assert.ok(mktHtml.includes("156-ФЗ"));
		assert.ok(mktHtml.includes("38-ФЗ"));
		assert.ok(mktHtml.includes("добровольным и необязательным"));

		const dissemHtml = personalDataDisseminationConsent(contract2026Late, patient);
		assert.ok(dissemHtml.includes("ст. 10.1 ФЗ № 152-ФЗ"));
		assert.ok(dissemHtml.includes("ч. 9 ст. 10.1"));
	});
});
