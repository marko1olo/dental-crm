/**
 * Batch247 — 6G PG18 + FORCE RLS regression suite:
 * 1. `egiszRoutes` (`POST /api/egisz/send`, `POST /api/egisz/packages`) never picks
 *    an arbitrary `users LIMIT 1` row when doctor attribution is missing (returns 409 DoctorRequired),
 *    accepts real appointment doctor attribution, and rejects blank org.name with 409 ClinicNameRequired.
 *    `formatOutboxRowForJournal` returns `clinic.name === ""` instead of phantom clinic title.
 * 2. `vkkProtocolBuilderService` throws 409 VkkClinicNameRequired when org.name is whitespace-only,
 *    never injects phantom actor string into `speakerDoctorName` (`""` + `"не указан"` in text),
 *    and keeps real doctor quorum conflict check (`409 QUORUM_CONFLICT_SPEAKER_CANNOT_VOTE`).
 * 3. SberPOS (`voidSberPosHandler`, `sberPosTransactionHandler`, `webhookHandler`) +
 *    multi-acquiring (`refundAcquiringPaymentService`, `processAcquiringWebhookService`)
 *    auto-resolve `duplicate_payment_conflict` strictly on full confirmed refund/reversal inside PG18 TX,
 *    keep alert active on partial/pending refunds and unrelated sibling orders, preserve `payloadJson`,
 *    and enforce tenant isolation under FORCE RLS (`ORG_B` refund never touches `ORG_A`).
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	clinics,
	generatedDocuments,
	organizations,
	patientInvoices,
	patientReclamations,
	patients,
	payments,
	proactiveClinicalAlerts,
	sberbankTransactions,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { registerEgiszModularRoutes } from "../../routes/egiszModules/egiszRoutes.js";
import { formatOutboxRowForJournal } from "../../routes/egisz/outbox/outboxRowFormatter.js";
import { registerSberPosWebhookRoutes } from "../../routes/payments/sberWebhook/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	type AcquiringTxRunner,
	buildCompositeOrderId,
	processAcquiringWebhookService,
	refundAcquiringPaymentService,
} from "../../services/acquiring/acquiringGatewayService.js";
import type {
	AcquiringProviderAdapter,
	AcquiringRefundResult,
	AcquiringWebhookVerifiedEvent,
} from "../../services/acquiring/acquiringProviderAdapter.js";
import type { ResolvedClinicAcquiringContext } from "../../services/acquiring/acquiringAdapterFactory.js";
import { upsertProactiveClinicalAlertInTx } from "../../services/daemons/proactiveAlertsRepository.js";
import { assembleVkkProtocolDraftInTx } from "../../services/medlegal/vkkProtocolBuilderService.js";
import { MedLegalDomainError } from "../../services/medlegal/signingEngine/types.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch247_${crypto.randomBytes(4).toString("hex")}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_BLANK = fixtureUuid(NS, 3);
const CLINIC_A = fixtureUuid(NS, 5);
const CLINIC_B = fixtureUuid(NS, 6);

const DECOY_ADMIN_A = fixtureUuid(NS, 10);
const OWNER_A = fixtureUuid(NS, 11);
const DOCTOR_A = fixtureUuid(NS, 12);
const OWNER_B = fixtureUuid(NS, 13);
const DOCTOR_BLANK = fixtureUuid(NS, 14);

const PAT_A = fixtureUuid(NS, 20);
const PAT_B = fixtureUuid(NS, 21);
const PAT_BLANK = fixtureUuid(NS, 22);

const APPT_WITH_DOC_A = fixtureUuid(NS, 30);
const VISIT_NO_DOC_A = fixtureUuid(NS, 31);
const VISIT_WITH_APPT_DOC_A = fixtureUuid(NS, 32);
const VISIT_BLANK_SIGNED = fixtureUuid(NS, 33);
const DOC_NO_DOC_A = fixtureUuid(NS, 34);

const REC_NO_DOC_A = fixtureUuid(NS, 40);
const REC_WITH_DOC_A = fixtureUuid(NS, 41);
const REC_BLANK = fixtureUuid(NS, 42);

const INV_POS_VOID = fixtureUuid(NS, 50);
const INV_POS_TX = fixtureUuid(NS, 51);
const INV_POS_WH = fixtureUuid(NS, 52);
const INV_ACQ_SVC = fixtureUuid(NS, 53);
const INV_ACQ_WH = fixtureUuid(NS, 54);
const INV_B_RLS = fixtureUuid(NS, 55);

const SBER_POS_WEBHOOK_SECRET = "synthetic-b247-sber-pos-wh-secret";

function signSberParams(params: Record<string, string>, secret: string): string {
	const keys = Object.keys(params).sort();
	const raw = `${keys.map((k) => `${k};${params[k]}`).join(";")};`;
	return crypto.createHmac("sha256", secret).update(raw).digest("hex").toUpperCase();
}

function makePgTxRunner(organizationId: string): AcquiringTxRunner {
	return {
		runReadTx: (fn) => withTenantReadCtx(organizationId, fn),
		runWriteTx: (fn) => withTenantWriteCtx(organizationId, fn),
	};
}

function buildDupPayload(params: {
	readonly invoiceId: string;
	readonly orderId: string;
	readonly sberTxId?: string | null;
	readonly amountKopecks: string;
}): Record<string, unknown> {
	return {
		taskCode: "DUPLICATE_PAYMENT_CONFLICT",
		targetRoles: ["senior_admin", "registrar", "owner"],
		invoiceId: params.invoiceId,
		sbpTransactionId: params.orderId,
		sberTxId: params.sberTxId ?? null,
		sberTxOrderId: params.orderId,
		amountKopecks: params.amountKopecks,
		reason: "invoice_status_already_paid",
		actionKind: "open_invoice_refund",
		canCloseShiftWithoutBlocking: true,
	};
}

async function seedDupAlert(params: {
	readonly orgId: string;
	readonly patientId: string;
	readonly invoiceId: string;
	readonly orderId: string;
	readonly sberTxId?: string | null;
	readonly amountKopecks: string;
}): Promise<string> {
	const dedupeKey = `dup_sbp:${params.invoiceId}:${params.orderId}`;
	await withFixtureTenant(params.orgId, async (tx) => {
		await upsertProactiveClinicalAlertInTx(tx, {
			organizationId: params.orgId,
			alertDomain: "duplicate_payment_conflict",
			dedupeKey,
			patientId: params.patientId,
			severity: "critical",
			title: `Повторная оплата ${params.orderId}`,
			message: "Тестовый конфликт повторной оплаты Batch247.",
			payloadJson: buildDupPayload({
				invoiceId: params.invoiceId,
				orderId: params.orderId,
				sberTxId: params.sberTxId ?? null,
				amountKopecks: params.amountKopecks,
			}),
		});
	});
	return dedupeKey;
}

async function readDupAlert(orgId: string, dedupeKey: string) {
	const [row] = await withFixtureTenant(orgId, (tx) =>
		tx
			.select()
			.from(proactiveClinicalAlerts)
			.where(
				and(
					eq(proactiveClinicalAlerts.organizationId, orgId),
					eq(proactiveClinicalAlerts.alertDomain, "duplicate_payment_conflict"),
					eq(proactiveClinicalAlerts.dedupeKey, dedupeKey),
				),
			),
	);
	return row;
}

function makeFakeClinicCtx(): ResolvedClinicAcquiringContext {
	return {
		providerCode: "tbank",
		fiscalizationOwner: "acquirer_cloud_kkt",
		providerConfig: {
			providerCode: "tbank",
			terminalKey: "synthetic-term-b247",
			password: "synthetic-pass-b247",
			baseUrl: "https://acquiring-b247.example.test",
		},
	};
}

function makeStubAcquiringAdapter(params: {
	readonly refundStatus: () => AcquiringRefundResult["status"];
	readonly webhookEvent: () => AcquiringWebhookVerifiedEvent;
}): AcquiringProviderAdapter {
	return {
		providerCode: "tbank",
		createPaymentLink: async () => {
			throw new Error("not used in batch247");
		},
		checkPaymentStatus: async () => {
			throw new Error("not used in batch247");
		},
		refundPayment: async (req) => ({
			providerCode: "tbank",
			providerRefundId: `ref-${req.idempotencyKeyUuidV7}`,
			status: params.refundStatus(),
			refundKopecks: req.refundKopecks,
			fiscalReceiptTransmittedToProvider: true,
			message: "synthetic bank response",
		}),
		verifyAndParseWebhook: async () => params.webhookEvent(),
		healthProbe: async () => ({
			ok: true,
			latencyMs: 1,
			humanMessageRu: "ok",
		}),
	};
}

describe("Batch247 — EGISZ limit(1), VKK phantoms, SberPOS & Acquiring duplicate alert resolve (6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance | undefined;
	function getApp(): FastifyInstance {
		assert.ok(app, "Fastify test app must be initialized");
		return app;
	}
	let clinicOnlyHeadersA: Record<string, string> = {};
	let nonMedOwnerHeadersA: Record<string, string> = {};
	let doctorBlankHeaders: Record<string, string> = {};
	let staffHeadersB: Record<string, string> = {};

	const savedEnv = {
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		SBERBANK_POS_WEBHOOK_SECRET: process.env.SBERBANK_POS_WEBHOOK_SECRET,
		SBERBANK_WEBHOOK_SECRET: process.env.SBERBANK_WEBHOOK_SECRET,
		EGISZ_CLINIC_OID: process.env.EGISZ_CLINIC_OID,
	};

	before(async () => {
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.SBERBANK_POS_WEBHOOK_SECRET = SBER_POS_WEBHOOK_SECRET;
		process.env.SBERBANK_WEBHOOK_SECRET = SBER_POS_WEBHOOK_SECRET;
		process.env.EGISZ_CLINIC_OID = "1.2.643.5.1.13.13.12.2.77.24701";

		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_BLANK]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Тест 247",
				clinicMode: "small_clinic",
				sberPosWebhookSecret: null,
				workspaceFeatureFlags: { taxationSystem: "usn_income" },
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Тест 247",
			});
			await ensureOrganizationCashBoxes(tx, ORG_A);
			await tx.insert(users).values([
				{
					id: DECOY_ADMIN_A,
					organizationId: ORG_A,
					fullName: "Администратор Ловушка 247",
					role: "admin",
					isMedicalWorker: false,
					isActive: true,
				},
				{
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Руководитель НеМед 247",
					role: "owner",
					isMedicalWorker: false,
					isActive: true,
				},
				{
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Врач Докладчик 247",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Пациент А 247",
				birthDate: "1990-05-10",
				phone: "+79002470001",
				administrativeProfile: { snils: "112-233-445 95", gender: "male" },
			});
			await tx.insert(appointments).values({
				id: APPT_WITH_DOC_A,
				organizationId: ORG_A,
				patientId: PAT_A,
				doctorUserId: DOCTOR_A,
				startsAt: new Date("2026-12-20T09:00:00.000Z"),
				endsAt: new Date("2026-12-20T09:30:00.000Z"),
				status: "completed",
			});
			await tx.insert(visits).values([
				{
					id: VISIT_NO_DOC_A,
					organizationId: ORG_A,
					patientId: PAT_A,
					status: "signed",
					diagnosis: "K02.1",
				},
				{
					id: VISIT_WITH_APPT_DOC_A,
					organizationId: ORG_A,
					patientId: PAT_A,
					appointmentId: APPT_WITH_DOC_A,
					status: "signed",
					diagnosis: "K02.1",
				},
			]);
			await tx.insert(generatedDocuments).values({
				id: DOC_NO_DOC_A,
				organizationId: ORG_A,
				patientId: PAT_A,
				visitId: VISIT_NO_DOC_A,
				kind: "informed_consent",
				status: "issued",
				title: "Документ без врача",
			});
			await tx.insert(patientReclamations).values([
				{
					id: REC_NO_DOC_A,
					organizationId: ORG_A,
					patientId: PAT_A,
					doctorId: null,
					toothNumber: 16,
					complicationDetails: "Обращение без указания лечащего врача.",
				},
				{
					id: REC_WITH_DOC_A,
					organizationId: ORG_A,
					patientId: PAT_A,
					doctorId: DOCTOR_A,
					toothNumber: 16,
					complicationDetails: "Обращение с реальным лечащим врачом.",
				},
			]);
			await tx.insert(patientInvoices).values([
				{ id: INV_POS_VOID, organizationId: ORG_A, patientId: PAT_A, clinicId: CLINIC_A, status: "paid", totalPriceKopecks: 150_000n },
				{ id: INV_POS_TX, organizationId: ORG_A, patientId: PAT_A, clinicId: CLINIC_A, status: "paid", totalPriceKopecks: 200_000n },
				{ id: INV_POS_WH, organizationId: ORG_A, patientId: PAT_A, clinicId: CLINIC_A, status: "paid", totalPriceKopecks: 180_000n },
				{ id: INV_ACQ_SVC, organizationId: ORG_A, patientId: PAT_A, clinicId: CLINIC_A, status: "paid", totalPriceKopecks: 200_000n },
				{ id: INV_ACQ_WH, organizationId: ORG_A, patientId: PAT_A, clinicId: CLINIC_A, status: "paid", totalPriceKopecks: 200_000n },
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Б 247",
				clinicMode: "small_clinic",
				sberPosWebhookSecret: null,
				workspaceFeatureFlags: { taxationSystem: "usn_income" },
			});
			await tx.insert(clinics).values({
				id: CLINIC_B,
				organizationId: ORG_B,
				name: "Филиал Б 247",
			});
			await ensureOrganizationCashBoxes(tx, ORG_B);
			await tx.insert(users).values({
				id: OWNER_B,
				organizationId: ORG_B,
				fullName: "Руководитель Б 247",
				role: "owner",
				isMedicalWorker: false,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_B,
				organizationId: ORG_B,
				fullName: "Пациент Б 247",
				phone: "+79002470002",
			});
			await tx.insert(patientInvoices).values({
				id: INV_B_RLS,
				organizationId: ORG_B,
				patientId: PAT_B,
				clinicId: CLINIC_B,
				status: "paid",
				totalPriceKopecks: 150_000n,
			});
		});

		await withFixtureTenant(ORG_BLANK, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_BLANK,
				name: "   ",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: DOCTOR_BLANK,
				organizationId: ORG_BLANK,
				fullName: "Врач Пустая Клиника 247",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_BLANK,
				organizationId: ORG_BLANK,
				fullName: "Пациент Пустая Клиника 247",
				birthDate: "1992-03-15",
				phone: "+79002470003",
				administrativeProfile: { snils: "112-233-445 95", gender: "female" },
			});
			await tx.insert(visits).values({
				id: VISIT_BLANK_SIGNED,
				organizationId: ORG_BLANK,
				patientId: PAT_BLANK,
				status: "signed",
				diagnosis: "K02.1",
			});
			await tx.insert(visitDiaries).values({
				organizationId: ORG_BLANK,
				visitId: VISIT_BLANK_SIGNED,
				patientId: PAT_BLANK,
				doctorId: DOCTOR_BLANK,
				anamnesis: "Анамнез заполнен",
				statusLocalis: "Статус заполнен",
				treatmentDescription: "Лечение выполнено",
				diagnosisIcd10: "K02.1",
				diagnosisTooth: "16",
				isLocked: true,
				lockedAt: new Date(),
				lockedByUserId: DOCTOR_BLANK,
			});
			await tx.insert(patientReclamations).values({
				id: REC_BLANK,
				organizationId: ORG_BLANK,
				patientId: PAT_BLANK,
				doctorId: DOCTOR_BLANK,
				toothNumber: 16,
				complicationDetails: "Обращение при пустом названии клиники.",
			});
		});

		const secret = authTokenSecret();
		const sessionOwnerA = await withFixtureTenant(ORG_A, (tx) =>
			issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: OWNER_A,
					fullName: "Руководитель НеМед 247",
					role: "owner",
					isMedicalWorker: false,
				},
				tx,
			}),
		);
		const sessionDoctorBlank = await withFixtureTenant(ORG_BLANK, (tx) =>
			issueStaffSession({
				organizationId: ORG_BLANK,
				user: {
					id: DOCTOR_BLANK,
					fullName: "Врач Пустая Клиника 247",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				tx,
			}),
		);
		const sessionOwnerB = await withFixtureTenant(ORG_B, (tx) =>
			issueStaffSession({
				organizationId: ORG_B,
				user: {
					id: OWNER_B,
					fullName: "Руководитель Б 247",
					role: "owner",
					isMedicalWorker: false,
				},
				tx,
			}),
		);

		clinicOnlyHeadersA = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_A }, secret, 3600),
		};
		nonMedOwnerHeadersA = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_A }, secret, 3600),
			[STAFF_TOKEN_HEADER]: sessionOwnerA.staffToken,
		};
		doctorBlankHeaders = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_BLANK }, secret, 3600),
			[STAFF_TOKEN_HEADER]: sessionDoctorBlank.staffToken,
		};
		staffHeadersB = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_B }, secret, 3600),
			[STAFF_TOKEN_HEADER]: sessionOwnerB.staffToken,
		};

		app = createTenantTestApp();
		await registerEgiszModularRoutes(app);
		await registerSberPosWebhookRoutes(app);
		await app.ready();
	});

	after(async () => {
		for (const [key, value] of Object.entries(savedEnv)) {
			if (value === undefined) {
				delete process.env[key];
			} else {
				process.env[key] = value;
			}
		}
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_BLANK]);
	});

	it("1. egiszRoutes enforces 401 StaffAuthRequired on bare clinic token, rejects missing doctor attribution with 409 DoctorRequired (never picks users LIMIT 1), rejects blank org.name with 409 ClinicNameRequired, and outboxRowFormatter returns empty clinic name", async () => {
		// POST /api/egisz/send with bare clinic token (no staffToken) -> 401 StaffAuthRequired (Batch451 lock)
		const sendClinicRes = await getApp().inject({
			method: "POST",
			url: "/api/egisz/send",
			headers: clinicOnlyHeadersA,
			payload: { patientId: PAT_A, visitId: VISIT_NO_DOC_A },
		});
		assert.equal(sendClinicRes.statusCode, 401, sendClinicRes.body);
		assert.equal(sendClinicRes.json().error, "StaffAuthRequired");

		// POST /api/egisz/send with non-medical owner token and NO diary/appointment doctor -> 409 DoctorRequired
		const sendNonMedRes = await getApp().inject({
			method: "POST",
			url: "/api/egisz/send",
			headers: nonMedOwnerHeadersA,
			payload: { patientId: PAT_A, visitId: VISIT_NO_DOC_A },
		});
		assert.equal(sendNonMedRes.statusCode, 409, sendNonMedRes.body);
		assert.equal(sendNonMedRes.json().error, "DoctorRequired");

		// POST /api/egisz/packages with bare clinic token -> 401 StaffAuthRequired; non-medical owner -> 409 DoctorRequired
		const pkgPayload = {
			visitId: VISIT_NO_DOC_A,
			documentId: DOC_NO_DOC_A,
			documentVersion: 1,
			xmlCanonicalPayload:
				'<?xml version="1.0" encoding="UTF-8"?><ClinicalDocument xmlns="urn:hl7-org:v3"/>',
			doctorSignature: {
				signatureBase64: "MIIBagYJKoZIhvcNAQcCoIIBWzCCAVcCAQEx",
				certificateSerialNumber: "20267702471",
				certificateSubject: "Врач Тест",
				signedAt: "2026-12-20T10:00:00.000Z",
				algorithmOid: "1.2.643.7.1.1.1.1",
			},
			metadata: {
				patientSnils: "11223344595",
				clinicOid: "1.2.643.5.1.13.13.12.2.77.24701",
				docTypeNsiCode: "108",
			},
		};
		const pkgClinicRes = await getApp().inject({
			method: "POST",
			url: "/api/egisz/packages",
			headers: { ...clinicOnlyHeadersA, "idempotency-key": generateUuidV7() },
			payload: pkgPayload,
		});
		assert.equal(pkgClinicRes.statusCode, 401, pkgClinicRes.body);
		assert.equal(pkgClinicRes.json().error, "StaffAuthRequired");

		const pkgNonMedRes = await getApp().inject({
			method: "POST",
			url: "/api/egisz/packages",
			headers: { ...nonMedOwnerHeadersA, "idempotency-key": generateUuidV7() },
			payload: pkgPayload,
		});
		assert.equal(pkgNonMedRes.statusCode, 409, pkgNonMedRes.body);
		assert.equal(pkgNonMedRes.json().error, "DoctorRequired");

		// Positive: visit WITH appointment.doctorUserId passes doctor attribution check (stops later on SignedDiaryRequired)
		const sendWithApptDocRes = await getApp().inject({
			method: "POST",
			url: "/api/egisz/send",
			headers: nonMedOwnerHeadersA,
			payload: { patientId: PAT_A, visitId: VISIT_WITH_APPT_DOC_A },
		});
		assert.equal(sendWithApptDocRes.statusCode, 422, sendWithApptDocRes.body);
		assert.equal(sendWithApptDocRes.json().error, "SignedDiaryRequired");

		// Blank org.name -> 409 ClinicNameRequired
		const blankClinicRes = await getApp().inject({
			method: "POST",
			url: "/api/egisz/send",
			headers: doctorBlankHeaders,
			payload: { patientId: PAT_BLANK, visitId: VISIT_BLANK_SIGNED },
		});
		assert.equal(blankClinicRes.statusCode, 409, blankClinicRes.body);
		assert.equal(blankClinicRes.json().error, "ClinicNameRequired");

		// outboxRowFormatter returns "" instead of phantom clinic name
		const formatted = formatOutboxRowForJournal({
			id: fixtureUuid(NS, 200),
			visitId: VISIT_BLANK_SIGNED,
			documentId: null,
			patientId: PAT_BLANK,
			doctorId: DOCTOR_BLANK,
			docTypeNsiCode: "108",
			status: "ready_for_dispatch",
			attempts: 0,
			maxAttempts: 5,
			scheduledAt: new Date(),
			nextAttemptAt: new Date(),
			remdDocumentId: null,
			remdTransactionId: null,
			lastErrorClass: null,
			lastErrorMessage: null,
			doctorSignaturePkcs7: null,
			doctorCertSerial: null,
			doctorCertSubject: null,
			doctorSignedAt: null,
			moSignaturePkcs7: null,
			moCertSerial: null,
			moCertSubject: null,
			moSignedAt: null,
			payloadHashSha256: null,
			dedupeKey: null,
			createdAt: new Date(),
			updatedAt: new Date(),
			patientFullName: "Пациент Пустая Клиника 247",
			patientBirthDate: "1992-03-15",
			patientAdministrativeProfile: null,
			doctorFullName: "Врач Пустая Клиника 247",
			doctorRole: "doctor",
			doctorSnils: null,
			organizationName: "   ",
			organizationInn: null,
			organizationOgrn: null,
		});
		assert.equal(formatted.clinic.name, "");
	});

	it("2. vkkProtocolBuilderService rejects blank org.name with 409 VkkClinicNameRequired and omits phantom speakerDoctorName", async () => {
		const validMembers = [
			{ name: "Председатель Один", roleInCommission: "chair" as const },
			{ name: "Эксперт Два", roleInCommission: "member" as const },
			{ name: "Секретарь Три", roleInCommission: "secretary" as const },
		];

		await assert.rejects(
			() =>
				withFixtureTenant(ORG_BLANK, (tx) =>
					assembleVkkProtocolDraftInTx(tx, {
						organizationId: ORG_BLANK,
						reclamationId: REC_BLANK,
						body: {
							domainId: "therapy_endo",
							targetTeeth: ["16"],
							icd10Codes: ["K02.1"],
							claimedAmountKopecks: 0,
							requestedEmkExtract: false,
							issueImmediately: false,
							labFaultSuspected: false,
							patientNoShowAct: false,
							commissionMembers: validMembers,
						},
					}),
				),
			(err: unknown) =>
				err instanceof MedLegalDomainError &&
				err.statusCode === 409 &&
				err.code === "VkkClinicNameRequired",
		);

		const noSpeakerDraft = await withFixtureTenant(ORG_A, (tx) =>
			assembleVkkProtocolDraftInTx(tx, {
				organizationId: ORG_A,
				reclamationId: REC_NO_DOC_A,
				body: {
					domainId: "therapy_endo",
					targetTeeth: ["16"],
					icd10Codes: ["K02.1"],
					claimedAmountKopecks: 0,
					requestedEmkExtract: false,
					issueImmediately: false,
					labFaultSuspected: false,
					patientNoShowAct: false,
					commissionMembers: validMembers,
				},
			}),
		);
		assert.equal(noSpeakerDraft.speakerDoctorName, "");
		assert.ok(
			noSpeakerDraft.protocolText.includes("Лечащий врач-докладчик (без права голоса): не указан"),
		);
		assert.equal(
			noSpeakerDraft.protocolText.includes("Лечащий врач (докладчик без права голоса)"),
			false,
		);
		assert.equal(noSpeakerDraft.protocolText.includes("Стоматологическая клиника"), false);

		// Positive & quorum conflict still intact for real speaker doctor
		await assert.rejects(
			() =>
				withFixtureTenant(ORG_A, (tx) =>
					assembleVkkProtocolDraftInTx(tx, {
						organizationId: ORG_A,
						reclamationId: REC_WITH_DOC_A,
						body: {
							domainId: "therapy_endo",
							targetTeeth: ["16"],
							icd10Codes: ["K02.1"],
							claimedAmountKopecks: 0,
							requestedEmkExtract: false,
							issueImmediately: false,
							labFaultSuspected: false,
							patientNoShowAct: false,
							commissionMembers: [
								{ name: "Председатель Один", roleInCommission: "chair" },
								{ name: "Эксперт Два", roleInCommission: "member" },
								{ name: "Врач Докладчик 247", roleInCommission: "secretary", doctorId: DOCTOR_A },
							],
						},
					}),
				),
			(err: unknown) =>
				err instanceof MedLegalDomainError &&
				err.statusCode === 409 &&
				err.code === "QUORUM_CONFLICT_SPEAKER_CANNOT_VOTE",
		);
	});

	it("3. SberPOS void, transaction (full vs partial sberTx-only), and webhook resolve duplicate_payment_conflict and enforce FORCE RLS isolation", async () => {
		const orderVoidA = `POS-VOID-${NS.slice(-6)}`;
		const orderVoidB = orderVoidA;
		const orderTxPartial = `POS-TXP-${NS.slice(-6)}`;
		const orderTxFull = `POS-TXF-${NS.slice(-6)}`;
		const orderWh = `POS-WH-${NS.slice(-6)}`;

		const txVoidAId = fixtureUuid(NS, 100);
		const txVoidBId = fixtureUuid(NS, 101);
		const txPartialId = fixtureUuid(NS, 102);
		const txFullId = fixtureUuid(NS, 103);
		const txWhId = fixtureUuid(NS, 104);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(sberbankTransactions).values([
				{ id: txVoidAId, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_POS_VOID, orderId: orderVoidA, amountKopecks: 150_000n, status: "SETTLED" },
				{ id: txPartialId, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_POS_TX, orderId: orderTxPartial, amountKopecks: 200_000n, status: "SETTLED" },
				{ id: txFullId, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_POS_TX, orderId: orderTxFull, amountKopecks: 200_000n, status: "SETTLED" },
				{ id: txWhId, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_POS_WH, orderId: orderWh, amountKopecks: 180_000n, status: "SETTLED" },
			]);
			await tx.insert(payments).values({
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: INV_POS_VOID,
				clientMutationId: `sberpos:${orderVoidA}`,
				method: "card",
				status: "paid",
				amountKopecks: 150_000n,
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				id: txVoidBId,
				organizationId: ORG_B,
				patientId: PAT_B,
				invoiceId: INV_B_RLS,
				orderId: orderVoidB,
				amountKopecks: 150_000n,
				status: "SETTLED",
			});
			await tx.insert(payments).values({
				organizationId: ORG_B,
				patientId: PAT_B,
				invoiceId: INV_B_RLS,
				clientMutationId: `sberpos:${orderVoidB}`,
				method: "card",
				status: "paid",
				amountKopecks: 150_000n,
			});
		});

		const keyVoidA = await seedDupAlert({ orgId: ORG_A, patientId: PAT_A, invoiceId: INV_POS_VOID, orderId: orderVoidA, sberTxId: txVoidAId, amountKopecks: "150000" });
		const keyVoidB = await seedDupAlert({ orgId: ORG_B, patientId: PAT_B, invoiceId: INV_B_RLS, orderId: orderVoidB, sberTxId: txVoidBId, amountKopecks: "150000" });
		const keyTxPartial = await seedDupAlert({ orgId: ORG_A, patientId: PAT_A, invoiceId: INV_POS_TX, orderId: orderTxPartial, sberTxId: txPartialId, amountKopecks: "200000" });
		const keyTxFull = await seedDupAlert({ orgId: ORG_A, patientId: PAT_A, invoiceId: INV_POS_TX, orderId: orderTxFull, sberTxId: txFullId, amountKopecks: "200000" });
		const keyWh = await seedDupAlert({ orgId: ORG_A, patientId: PAT_A, invoiceId: INV_POS_WH, orderId: orderWh, sberTxId: txWhId, amountKopecks: "180000" });

		// A. FORCE RLS: refunding identical orderId in ORG_B resolves ORG_B alert and leaves ORG_A alert ACTIVE
		const voidBRes = await getApp().inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/void",
			headers: { ...staffHeadersB, "idempotency-key": generateUuidV7() },
			payload: { orderId: orderVoidB, reason: "Отмена в клинике Б" },
		});
		assert.equal(voidBRes.statusCode, 200, voidBRes.body);
		assert.equal((await readDupAlert(ORG_B, keyVoidB))?.status, "resolved");
		assert.equal((await readDupAlert(ORG_A, keyVoidA))?.status, "active");

		// Verify under NOSUPERUSER NOBYPASSRLS role that ORG_B cannot see ORG_A
		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_B,
				selectTables: ["proactive_clinical_alerts"],
				updateTables: ["proactive_clinical_alerts"],
			},
			async (tx) => {
				const roleCheck = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`,
				);
				assert.equal(roleCheck.rows[0]?.rolsuper, false);
				assert.equal(roleCheck.rows[0]?.rolbypassrls, false);
				const visible = await tx
					.select({ id: proactiveClinicalAlerts.id })
					.from(proactiveClinicalAlerts)
					.where(eq(proactiveClinicalAlerts.organizationId, ORG_A));
				assert.equal(visible.length, 0);
			},
		);

		// B. Void in ORG_A resolves keyVoidA and preserves payloadJson
		const voidARes = await getApp().inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/void",
			headers: { ...nonMedOwnerHeadersA, "idempotency-key": generateUuidV7() },
			payload: { orderId: orderVoidA, reason: "Отмена дубля в клинике А" },
		});
		assert.equal(voidARes.statusCode, 200, voidARes.body);
		const alertVoidA = await readDupAlert(ORG_A, keyVoidA);
		assert.equal(alertVoidA?.status, "resolved");
		assert.equal(alertVoidA?.payloadJson.taskCode, "DUPLICATE_PAYMENT_CONFLICT");
		assert.equal(alertVoidA?.payloadJson.amountKopecks, "150000");
		assert.equal(alertVoidA?.payloadJson.resolvedReason, "duplicate_payment_refunded");

		// C. sberPosTransactionHandler: partial sberTx-only refund keeps alert active; full refund resolves it
		const txPartialRes = await getApp().inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: { ...nonMedOwnerHeadersA, "idempotency-key": generateUuidV7() },
			payload: {
				operation: "refund",
				orderId: orderTxPartial,
				amountKopecks: 50_000,
				originalRrn: "123456789012",
				originalAuthCode: "123456",
				patientId: PAT_A,
				invoiceId: INV_POS_TX,
			},
		});
		assert.equal(txPartialRes.statusCode, 200, txPartialRes.body);
		assert.equal((await readDupAlert(ORG_A, keyTxPartial))?.status, "active");

		const txFullRes = await getApp().inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: { ...nonMedOwnerHeadersA, "idempotency-key": generateUuidV7() },
			payload: {
				operation: "refund",
				orderId: orderTxFull,
				amountKopecks: 200_000,
				originalRrn: "123456789013",
				originalAuthCode: "123457",
				patientId: PAT_A,
				invoiceId: INV_POS_TX,
			},
		});
		assert.equal(txFullRes.statusCode, 200, txFullRes.body);
		const alertTxFull = await readDupAlert(ORG_A, keyTxFull);
		assert.equal(alertTxFull?.status, "resolved");
		assert.equal(alertTxFull?.payloadJson.taskCode, "DUPLICATE_PAYMENT_CONFLICT");

		// D. SberPOS webhook: REFUNDED resolves keyWh with metadata preserved; repeat is idempotent
		const whParams = { orderId: orderWh, status: "REFUNDED", amount: "180000" };
		const whSig = signSberParams(whParams, SBER_POS_WEBHOOK_SECRET);
		const whRes1 = await getApp().inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { ...whParams, checksum: whSig },
		});
		assert.equal(whRes1.statusCode, 200, whRes1.body);
		const alertWh1 = await readDupAlert(ORG_A, keyWh);
		assert.equal(alertWh1?.status, "resolved");
		assert.equal(alertWh1?.payloadJson.taskCode, "DUPLICATE_PAYMENT_CONFLICT");
		const firstWhResolvedAt = alertWh1?.payloadJson.resolvedAt;

		const whRes2 = await getApp().inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { ...whParams, checksum: whSig },
		});
		assert.equal(whRes2.statusCode, 200, whRes2.body);
		assert.equal(whRes2.json().reason, "already_refunded");
		assert.equal((await readDupAlert(ORG_A, keyWh))?.payloadJson.resolvedAt, firstWhResolvedAt);
	});

	it("4. acquiringGatewayService keeps alert active on pending/partial refunds and resolves only on full confirmed refund/webhook", async () => {
		const rawSvcId = `tb-svc-${NS.slice(-6)}`;
		const compSvcId = buildCompositeOrderId("tbank", rawSvcId);
		const rawWhId = `tb-wh-${NS.slice(-6)}`;
		const compWhId = buildCompositeOrderId("tbank", rawWhId);

		const txSvcId = fixtureUuid(NS, 120);
		const txWhId = fixtureUuid(NS, 121);
		const paySvcId = fixtureUuid(NS, 122);
		const payWhId = fixtureUuid(NS, 123);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(sberbankTransactions).values([
				{ id: txSvcId, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_ACQ_SVC, orderId: compSvcId, amountKopecks: 200_000n, status: "success" },
				{ id: txWhId, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_ACQ_WH, orderId: compWhId, amountKopecks: 200_000n, status: "success" },
			]);
			await tx.insert(payments).values([
				{
					id: paySvcId,
					organizationId: ORG_A,
					patientId: PAT_A,
					invoiceId: INV_ACQ_SVC,
					clientMutationId: `acquiring:${compSvcId}`,
					method: "card",
					status: "paid",
					amountKopecks: 200_000n,
				},
				{
					id: payWhId,
					organizationId: ORG_A,
					patientId: PAT_A,
					invoiceId: INV_ACQ_WH,
					clientMutationId: `acquiring:${compWhId}`,
					method: "card",
					status: "paid",
					amountKopecks: 200_000n,
				},
			]);
		});

		const keySvc = await seedDupAlert({ orgId: ORG_A, patientId: PAT_A, invoiceId: INV_ACQ_SVC, orderId: compSvcId, sberTxId: txSvcId, amountKopecks: "200000" });
		const keyWh = await seedDupAlert({ orgId: ORG_A, patientId: PAT_A, invoiceId: INV_ACQ_WH, orderId: compWhId, sberTxId: txWhId, amountKopecks: "200000" });

		let nextRefundStatus: AcquiringRefundResult["status"] = "pending";
		let nextWebhookEvent: AcquiringWebhookVerifiedEvent = {
			providerCode: "tbank",
			providerPaymentId: rawWhId,
			eventType: "partial_refunded",
			amountKopecks: 200_000n,
			refundedKopecks: 70_000n,
			providerRefundId: "wh-ref-1",
			occurredAtIso: new Date().toISOString(),
			rawStatus: "PARTIAL_REFUNDED",
		};
		const acqDeps = {
			resolveClinicContext: async () => makeFakeClinicCtx(),
			createAdapter: () =>
				makeStubAcquiringAdapter({
					refundStatus: () => nextRefundStatus,
					webhookEvent: () => nextWebhookEvent,
				}),
		};

		// A. Partial refund (80k of 200k) with status "pending" -> alert stays active
		await refundAcquiringPaymentService(
			makePgTxRunner(ORG_A),
			{
				organizationId: ORG_A,
				provider: "tbank",
				providerPaymentId: rawSvcId,
				refundKopecks: 80_000n,
				reason: "Частичный возврат pending",
				idempotencyKeyUuidV7: generateUuidV7(),
			},
			acqDeps,
		);
		assert.equal((await readDupAlert(ORG_A, keySvc))?.status, "active");

		// B. Completing refund (120k) STILL "pending" -> alert MUST stay active!
		nextRefundStatus = "pending";
		await refundAcquiringPaymentService(
			makePgTxRunner(ORG_A),
			{
				organizationId: ORG_A,
				provider: "tbank",
				providerPaymentId: rawSvcId,
				refundKopecks: 120_000n,
				reason: "Остаток возврата pending",
				idempotencyKeyUuidV7: generateUuidV7(),
			},
			acqDeps,
		);
		assert.equal((await readDupAlert(ORG_A, keySvc))?.status, "active");

		// C. Seed a separate succeeded full-refund case -> alert resolves ONLY when succeeded & full
		const rawSvcOkId = `tb-svcok-${NS.slice(-6)}`;
		const compSvcOkId = buildCompositeOrderId("tbank", rawSvcOkId);
		const txSvcOkId = fixtureUuid(NS, 124);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				id: txSvcOkId,
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: INV_ACQ_SVC,
				orderId: compSvcOkId,
				amountKopecks: 200_000n,
				status: "success",
			});
			await tx.insert(payments).values({
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: INV_ACQ_SVC,
				clientMutationId: `acquiring:${compSvcOkId}`,
				method: "card",
				status: "paid",
				amountKopecks: 200_000n,
			});
		});
		const keySvcOk = await seedDupAlert({ orgId: ORG_A, patientId: PAT_A, invoiceId: INV_ACQ_SVC, orderId: compSvcOkId, sberTxId: txSvcOkId, amountKopecks: "200000" });

		// Partial succeeded refund (75k) -> stays active
		nextRefundStatus = "succeeded";
		await refundAcquiringPaymentService(
			makePgTxRunner(ORG_A),
			{
				organizationId: ORG_A,
				provider: "tbank",
				providerPaymentId: rawSvcOkId,
				refundKopecks: 75_000n,
				reason: "Частичный подтверждённый",
				idempotencyKeyUuidV7: generateUuidV7(),
			},
			acqDeps,
		);
		assert.equal((await readDupAlert(ORG_A, keySvcOk))?.status, "active");

		// Completing succeeded refund (125k) -> resolves keySvcOk with payloadJson preserved!
		await refundAcquiringPaymentService(
			makePgTxRunner(ORG_A),
			{
				organizationId: ORG_A,
				provider: "tbank",
				providerPaymentId: rawSvcOkId,
				refundKopecks: 125_000n,
				reason: "Остаток подтверждённый",
				idempotencyKeyUuidV7: generateUuidV7(),
			},
			acqDeps,
		);
		const alertSvcOk = await readDupAlert(ORG_A, keySvcOk);
		assert.equal(alertSvcOk?.status, "resolved");
		assert.equal(alertSvcOk?.payloadJson.taskCode, "DUPLICATE_PAYMENT_CONFLICT");
		assert.equal(alertSvcOk?.payloadJson.amountKopecks, "200000");

		// D. processAcquiringWebhookService: partial_refunded (70k) keeps active; final 130k resolves
		const whDeps = {
			...acqDeps,
			resolveOrganizationIdOverride: async () => ORG_A,
		};
		const whPartialRes = await processAcquiringWebhookService(
			makePgTxRunner,
			{
				provider: "tbank",
				rawBodyBuffer: Buffer.from(JSON.stringify({ PaymentId: rawWhId, Status: "PARTIAL_REFUNDED" })),
				parsedBody: { PaymentId: rawWhId, Status: "PARTIAL_REFUNDED" },
				headers: {},
				sourceIp: "127.0.0.1",
			},
			whDeps,
		);
		assert.equal(whPartialRes.statusCode, 200);
		assert.equal((await readDupAlert(ORG_A, keyWh))?.status, "active");

		nextWebhookEvent = {
			providerCode: "tbank",
			providerPaymentId: rawWhId,
			eventType: "partial_refunded",
			amountKopecks: 200_000n,
			refundedKopecks: 130_000n,
			providerRefundId: "wh-ref-2",
			occurredAtIso: new Date().toISOString(),
			rawStatus: "PARTIAL_REFUNDED",
		};
		const whFullRes = await processAcquiringWebhookService(
			makePgTxRunner,
			{
				provider: "tbank",
				rawBodyBuffer: Buffer.from(JSON.stringify({ PaymentId: rawWhId, Status: "PARTIAL_REFUNDED", step: 2 })),
				parsedBody: { PaymentId: rawWhId, Status: "PARTIAL_REFUNDED", step: 2 },
				headers: {},
				sourceIp: "127.0.0.1",
			},
			whDeps,
		);
		assert.equal(whFullRes.statusCode, 200);
		const alertWh = await readDupAlert(ORG_A, keyWh);
		assert.equal(alertWh?.status, "resolved");
		assert.equal(alertWh?.payloadJson.taskCode, "DUPLICATE_PAYMENT_CONFLICT");
		assert.equal(alertWh?.payloadJson.resolvedReason, "duplicate_payment_refunded");
		const firstAcqWhResolvedAt = alertWh?.payloadJson.resolvedAt;

		const whRepeatRes = await processAcquiringWebhookService(
			makePgTxRunner,
			{
				provider: "tbank",
				rawBodyBuffer: Buffer.from(JSON.stringify({ PaymentId: rawWhId, Status: "PARTIAL_REFUNDED", step: 2 })),
				parsedBody: { PaymentId: rawWhId, Status: "PARTIAL_REFUNDED", step: 2 },
				headers: {},
				sourceIp: "127.0.0.1",
			},
			whDeps,
		);
		assert.equal(whRepeatRes.statusCode, 200);
		assert.equal(whRepeatRes.body.reason, "already_refunded");
		assert.equal((await readDupAlert(ORG_A, keyWh))?.payloadJson.resolvedAt, firstAcqWhResolvedAt);
	});
});
