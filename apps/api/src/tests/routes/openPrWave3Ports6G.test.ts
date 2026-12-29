import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import {
	auditEvents,
	clinics,
	communicationTemplates,
	organizations,
	patientCommunicationConsents,
	patients,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import {
	getActivePriceFreezeToken,
	issuePriceFreezeToken,
	setPlanDiscountMode,
} from "../../db/priceFreezeTokensQuery.js";
import {
	applyRebookingPeriodBounds,
	matchRebookingCandidates,
	type RebookingCandidateInput,
	type RebookingVisitInput,
} from "../../routes/analytics/utils.js";
import { registerMessengerBridgeRoutes } from "../../routes/communicationRoutes/messengerBridgeRoutes.js";
import { resolveLegalSignatureClass } from "../../routes/documents/pdf.js";
import { registerTemplateRenderAndPreviewRoutes } from "../../routes/documentTemplatesModules/templateRenderAndPreviewRoutes.js";
import { registerPlanPriceFreezeRoutes } from "../../routes/odontogram/planPriceFreezeRoutes.js";
import { treatmentPlanRoutes } from "../../routes/treatmentPlanRoutes.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { sendViaMessengerBridgeService } from "../../services/communications/bridges/messengerBridgeService.js";
import type { ResolvedClinicMessengerBridgeContext } from "../../services/communications/bridges/messengerBridgeFactory.js";
import { createInvoiceForApprovedPlan } from "../../routes/treatmentPlan/handlers/mutations/planApprovedInvoiceService.js";
import { MedLegalDomainError } from "../../services/medlegal/signingEngine/index.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { authTokenSecret } from "../../security/authSecret.js";

const NS = `openPrWave3Ports6G-${crypto.randomUUID().slice(0, 8)}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 10);
const ADMIN_ID = fixtureUuid(NS, 11);
const DOCTOR_ID = fixtureUuid(NS, 12);
const PATIENT_NO_CONSENT = fixtureUuid(NS, 20);
const PATIENT_GRANTED = fixtureUuid(NS, 21);
const PATIENT_CLINICAL = fixtureUuid(NS, 22);
const VISIT_CLINICAL = fixtureUuid(NS, 30);
const TPL_MARKETING_GENERAL = fixtureUuid(NS, 40);
const TPL_SERVICE_APPT = fixtureUuid(NS, 41);

describe("Open PR Wave 3 + Messenger Bridge Scope Regression Suite (PG18)", () => {
	let app: Awaited<ReturnType<typeof createIdempotentTenantTestApp>>;
	let clinicToken = "";
	let ownerToken = "";
	let nonClinicalAdminToken = "";
	let doctorToken = "";
	let adapterCalls = 0;

	const stubResolveContext = async (): Promise<ResolvedClinicMessengerBridgeContext> => ({
		providerCode: "wazzup24",
		clinicTimezone: "Europe/Moscow",
		rfMessengersOnly: false,
		quietHoursStartHour: 21,
		quietHoursEndHour: 9,
		providerConfig: {
			providerCode: "wazzup24",
			apiKey: "synthetic-wazzup-key",
			channelId: "ch-wave3",
		},
	});

	const stubCreateAdapter = () => ({
		providerCode: "wazzup24" as const,
		supportedChannels: ["whatsapp", "telegram", "viber", "vk"] as const,
		sendText: async () => {
			adapterCalls += 1;
			return {
				ok: true as const,
				providerCode: "wazzup24" as const,
				providerMessageId: `msg-${adapterCalls}`,
				crmMessageId: generateUuidV7(),
				deduplicated: false,
				rawStatus: "sent",
			};
		},
		sendMedia: async () => {
			adapterCalls += 1;
			return {
				ok: true as const,
				providerCode: "wazzup24" as const,
				providerMessageId: `media-${adapterCalls}`,
				crmMessageId: generateUuidV7(),
				deduplicated: false,
				rawStatus: "sent",
			};
		},
		verifyWebhookSignature: () => ({ valid: true }),
		parseInboundWebhook: () => ({
			isHandshakeTest: false,
			inboundMessages: [],
			statusReceipts: [],
		}),
		mapDeliveryStatus: () => "delivered" as const,
		healthProbe: async () => ({
			ok: true,
			providerCode: "wazzup24" as const,
			latencyMs: 5,
			humanMessageRu: "OK",
		}),
	});

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Волна 3",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Волна 3",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_ID,
					organizationId: ORG_ID,
					fullName: "Владелец Волна 3",
					role: "owner",
					isActive: true,
				},
				{
					id: ADMIN_ID,
					organizationId: ORG_ID,
					fullName: "Системный Админ",
					role: "admin",
					isActive: true,
				},
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Тестовый",
					role: "doctor",
					isActive: true,
				},
			]);
			await tx.insert(patients).values([
				{
					id: PATIENT_NO_CONSENT,
					organizationId: ORG_ID,
					fullName: "Без Согласия Мост",
					phone: "+79991110001",
				},
				{
					id: PATIENT_GRANTED,
					organizationId: ORG_ID,
					fullName: "С Согласием Мост",
					phone: "+79991110002",
				},
				{
					id: PATIENT_CLINICAL,
					organizationId: ORG_ID,
					fullName: "Секретный Пациент",
					phone: "+79991110003",
					notes: "Тяжёлый анамнез в заметках",
					administrativeProfile: sql`${JSON.stringify({
						somaticStatus: "САХАРНЫЙ_ДИАБЕТ_СЕКРЕТ",
						allergyStatus: "ЛИДОКАИН_АЛЛЕРГИЯ_СЕКРЕТ",
						drugIntolerance: "ПЕНИЦИЛЛИН_СЕКРЕТ",
					})}::jsonb`,
				},
			]);
			await tx.insert(visits).values({
				id: VISIT_CLINICAL,
				organizationId: ORG_ID,
				patientId: PATIENT_CLINICAL,
				status: "draft",
				complaint: "ЖАЛОБА_СЕКРЕТ",
				anamnesis: "АНАМНЕЗ_СЕКРЕТ",
				objectiveStatus: "ОБЪЕКТИВНО_СЕКРЕТ",
				diagnosis: "ОСТРЫЙ_ПУЛЬПИТ_K04_СЕКРЕТ",
				treatmentPlan: "ЭНДОДОНТИЯ_СЕКРЕТ",
				draftAutosave: {
					dentalFormula: { "16": { status: "caries" } },
				},
			});
			await tx.insert(patientCommunicationConsents).values([
				{
					organizationId: ORG_ID,
					patientId: PATIENT_GRANTED,
					channel: "whatsapp",
					scope: "marketing",
					state: "granted",
					source: "paper_form",
					evidence: "Заявление W3",
				},
				{
					organizationId: ORG_ID,
					patientId: PATIENT_NO_CONSENT,
					channel: "whatsapp",
					scope: "service",
					state: "granted",
					source: "paper_form",
					evidence: "Только сервисные сообщения",
				},
			]);
			await tx.insert(communicationTemplates).values([
				{
					id: TPL_MARKETING_GENERAL,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					title: "Акция отбеливание",
					channel: "whatsapp",
					intent: "general",
					audienceRole: "administrator",
					body: "Скидка 15% на гигиену.",
					variablesJson: "[]",
					isActive: true,
				},
				{
					id: TPL_SERVICE_APPT,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					title: "Подтверждение визита",
					channel: "whatsapp",
					intent: "appointment_confirmation",
					audienceRole: "administrator",
					body: "Ждём вас на приём завтра.",
					variablesJson: "[]",
					isActive: true,
				},
			]);
		});

		clinicToken = signToken(
			{ organizationId: ORG_ID, role: "clinic" },
			authTokenSecret(),
		);
		ownerToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: OWNER_ID, fullName: "Владелец Волна 3", role: "owner" },
			})
		).staffToken;
		nonClinicalAdminToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: ADMIN_ID, fullName: "Системный Админ", role: "admin" },
			})
		).staffToken;
		doctorToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: DOCTOR_ID, fullName: "Врач Тестовый", role: "doctor" },
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		await registerMessengerBridgeRoutes(app, {
			resolveContext: stubResolveContext,
			createAdapter: stubCreateAdapter,
		});
		await registerTemplateRenderAndPreviewRoutes(app);
		await registerPlanPriceFreezeRoutes(app);
		await app.register(treatmentPlanRoutes);
		await app.ready();
	});

	after(async () => {
		await app.close();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("MessengerBridge (#822 tail): blocks spoofed scope=service without service intent or with marketing template (422 + audit), allows granted marketing & true service", async () => {
		adapterCalls = 0;

		// 1. Even with service consent granted, spoofed scope=service + no intent MUST escalate to marketing -> 422
		const spoofNoIntent = await app.inject({
			method: "POST",
			url: "/api/communications/bridges/wazzup24/send",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": ownerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_NO_CONSENT,
				recipient: "+79991110001",
				channel: "whatsapp",
				text: "Только сегодня скидка!",
				scope: "service",
			},
		});
		assert.equal(spoofNoIntent.statusCode, 422, spoofNoIntent.body);
		assert.equal(spoofNoIntent.json().error, "MarketingConsentRequired");
		assert.equal(adapterCalls, 0, "External adapter MUST NOT be called when blocked");

		// 2. Spoofed scope=service + intent=appointment_confirmation with marketing template (intent=general) -> 422
		const spoofTemplate = await app.inject({
			method: "POST",
			url: "/api/communications/bridges/wazzup24/send",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": ownerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_NO_CONSENT,
				recipient: "+79991110001",
				channel: "whatsapp",
				text: "Специальное предложение!",
				scope: "service",
				intent: "appointment_confirmation",
				templateId: TPL_MARKETING_GENERAL,
			},
		});
		assert.equal(spoofTemplate.statusCode, 422, spoofTemplate.body);
		assert.equal(spoofTemplate.json().error, "MarketingConsentRequired");
		assert.equal(adapterCalls, 0);

		// 3. Forged transactional_reply -> 400
		const forgedReply = await app.inject({
			method: "POST",
			url: "/api/communications/bridges/wazzup24/send",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": ownerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_NO_CONSENT,
				recipient: "+79991110001",
				channel: "whatsapp",
				text: "Подмена системного ответа",
				scope: "service",
				intent: "transactional_reply",
			},
		});
		assert.equal(forgedReply.statusCode, 400, forgedReply.body);
		assert.equal(forgedReply.json().error, "INVALID_INTENT");

		// 4. Bulk flag forces marketing even with service intent
		const bulkSpoof = await app.inject({
			method: "POST",
			url: "/api/communications/bridges/wazzup24/send",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": ownerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_NO_CONSENT,
				recipient: "+79991110001",
				channel: "whatsapp",
				text: "Массовая рассылка",
				scope: "service",
				intent: "appointment_confirmation",
				isCampaignOrBulk: true,
			},
		});
		assert.equal(bulkSpoof.statusCode, 422, bulkSpoof.body);
		assert.equal(bulkSpoof.json().error, "MarketingConsentRequired");
		assert.equal(adapterCalls, 0);

		// Verify audit trail persisted
		const auditRows = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ action: auditEvents.action })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.entityType, "communication_bridge"),
						eq(auditEvents.entityId, PATIENT_NO_CONSENT),
						eq(auditEvents.action, "MARKETING_ENQUEUE_BLOCKED"),
					),
				),
		);
		assert.ok(auditRows.length >= 3, "Expected >=3 MARKETING_ENQUEUE_BLOCKED audit rows");

		// 5. Granted marketing passes and echoes escalated scope="marketing"
		const okMarketing = await app.inject({
			method: "POST",
			url: "/api/communications/bridges/wazzup24/send",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": ownerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_GRANTED,
				recipient: "+79991110002",
				channel: "whatsapp",
				text: "Новое предложение клиники.",
				scope: "service",
				intent: "general",
			},
		});
		assert.equal(okMarketing.statusCode, 201, okMarketing.body);
		assert.equal(okMarketing.json().scope, "marketing");
		assert.equal(adapterCalls, 1);

		// 6. Genuine service send with service template passes without marketing consent
		const okService = await app.inject({
			method: "POST",
			url: "/api/communications/bridges/wazzup24/send",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": ownerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_NO_CONSENT,
				recipient: "+79991110001",
				channel: "whatsapp",
				text: "Напоминаем о записи завтра в 10:00.",
				scope: "service",
				templateId: TPL_SERVICE_APPT,
			},
		});
		assert.equal(okService.statusCode, 201, okService.body);
		assert.equal(okService.json().scope, "service");
		assert.equal(adapterCalls, 2);

		// 7. Direct service call without scope defaults to marketing -> 422
		const directRes = await sendViaMessengerBridgeService(
			{
				runReadTx: (fn) => withFixtureTenant(ORG_ID, fn),
				runWriteTx: (fn) => withFixtureTenant(ORG_ID, fn),
			},
			{
				organizationId: ORG_ID,
				provider: "wazzup24",
				channel: "whatsapp",
				patientId: PATIENT_NO_CONSENT,
				recipientPhoneOrId: "+79991110001",
				text: "Прямой вызов без интента",
			},
			{ resolveContext: stubResolveContext, createAdapter: stubCreateAdapter },
		);
		assert.equal(directRes.ok, false);
		if (!directRes.ok) {
			assert.equal(directRes.statusCode, 422);
			assert.equal(directRes.errorCode, "MarketingConsentRequired");
		}

		// 8. Marketing send WITHOUT patientId (null/omitted) MUST NOT bypass consent (422 + org audit)
		const noPatientMarketing = await app.inject({
			method: "POST",
			url: "/api/communications/bridges/wazzup24/send",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": ownerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: null,
				recipient: "+79991110099",
				channel: "whatsapp",
				text: "Акция без привязки к карте пациента!",
				scope: "service",
			},
		});
		assert.equal(noPatientMarketing.statusCode, 422, noPatientMarketing.body);
		assert.equal(noPatientMarketing.json().error, "MarketingConsentRequired");
		assert.equal(adapterCalls, 2);

		const noPatientAudit = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ action: auditEvents.action })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.entityType, "communication_bridge"),
						eq(auditEvents.entityId, ORG_ID),
						eq(auditEvents.action, "MARKETING_ENQUEUE_BLOCKED"),
					),
				),
		);
		assert.ok(noPatientAudit.length >= 1, "Expected MARKETING_ENQUEUE_BLOCKED audit for unlinked marketing send");

		// 9. Bulk flag WITHOUT patientId also blocked even with service intent
		const noPatientBulk = await app.inject({
			method: "POST",
			url: "/api/communications/bridges/wazzup24/send",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": ownerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				recipient: "+79991110099",
				channel: "whatsapp",
				text: "Массовая рассылка без patientId",
				scope: "service",
				intent: "appointment_confirmation",
				isCampaignOrBulk: true,
			},
		});
		assert.equal(noPatientBulk.statusCode, 422, noPatientBulk.body);
		assert.equal(noPatientBulk.json().error, "MarketingConsentRequired");
		assert.equal(adapterCalls, 2);

		// 10. Genuine direct service send WITHOUT patientId passes
		const noPatientService = await app.inject({
			method: "POST",
			url: "/api/communications/bridges/wazzup24/send",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": ownerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: null,
				recipient: "+79991110099",
				channel: "whatsapp",
				text: "Подтверждаем ваш визит завтра в 11:00.",
				scope: "service",
				intent: "appointment_confirmation",
			},
		});
		assert.equal(noPatientService.statusCode, 201, noPatientService.body);
		assert.equal(noPatientService.json().scope, "service");
		assert.equal(adapterCalls, 3);
	});

	it("PR #783: template render strips clinical PHI for non-clinical admin, preserves for doctor; resolveLegalSignatureClass fails loud (422)", async () => {
		const adminRes = await app.inject({
			method: "POST",
			url: "/api/document-templates/informed_consent/render",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": nonClinicalAdminToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_CLINICAL,
				visitId: VISIT_CLINICAL,
				clinicalExamination: {
					diagnosis: "BODY_DIAG_SECRET",
					complaints: "BODY_COMPLAINT_SECRET",
				},
				dentalFormula: { "11": { status: "missing" } },
				overrides: {
					patient: {
						somaticStatus: "OVERRIDE_SOMATIC_SECRET",
						allergyStatus: "OVERRIDE_ALLERGY_SECRET",
						drugIntolerance: "OVERRIDE_DRUG_SECRET",
					},
					clinicalExamination: {
						diagnosis: "OVERRIDE_DIAG_SECRET",
					},
				},
			},
		});
		assert.equal(adminRes.statusCode, 200, adminRes.body);
		const adminBody = adminRes.body;
		for (const secret of [
			"САХАРНЫЙ_ДИАБЕТ_СЕКРЕТ",
			"ЛИДОКАИН_АЛЛЕРГИЯ_СЕКРЕТ",
			"ПЕНИЦИЛЛИН_СЕКРЕТ",
			"ОСТРЫЙ_ПУЛЬПИТ_K04_СЕКРЕТ",
			"BODY_DIAG_SECRET",
			"BODY_COMPLAINT_SECRET",
			"OVERRIDE_DIAG_SECRET",
		]) {
			assert.equal(
				adminBody.includes(secret),
				false,
				`Non-clinical admin response leaked PHI token: ${secret}`,
			);
		}

		// Doctor keeps clinical context from visit
		const docRes = await app.inject({
			method: "POST",
			url: "/api/document-templates/informed_consent/render",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_CLINICAL,
				visitId: VISIT_CLINICAL,
			},
		});
		assert.equal(docRes.statusCode, 200, docRes.body);
		const docVars = docRes.json().appliedVariables as Record<string, string>;
		assert.ok(
			Object.values(docVars).some((v) => v.includes("ОСТРЫЙ_ПУЛЬПИТ_K04_СЕКРЕТ")),
			"Doctor must still receive visit diagnosis variables",
		);

		// resolveLegalSignatureClass accepts all 7 known classes and rejects unknown/null with 422
		assert.equal(resolveLegalSignatureClass("pep_esia_10fz"), "pep_esia_10fz");
		assert.equal(resolveLegalSignatureClass("une_63fz_crypto"), "une_63fz_crypto");
		assert.equal(resolveLegalSignatureClass("touch_vector_advisory"), "touch_vector_advisory");
		assert.throws(
			() => resolveLegalSignatureClass("corrupted_legacy_sig"),
			(err: unknown) =>
				err instanceof MedLegalDomainError &&
				err.statusCode === 422 &&
				err.code === "unknown_legal_signature_class",
		);
		assert.throws(
			() => resolveLegalSignatureClass(null),
			(err: unknown) =>
				err instanceof MedLegalDomainError &&
				err.statusCode === 422 &&
				err.code === "unknown_legal_signature_class",
		);
	});

	it("PR #811: matchRebookingCandidates parity & applyRebookingPeriodBounds cap", () => {
		const endDate = new Date("2026-12-16T12:00:00Z");
		const yearMs = 365 * 24 * 60 * 60 * 1000;
		assert.equal(
			applyRebookingPeriodBounds(undefined, endDate).startDate.getTime(),
			endDate.getTime() - yearMs,
		);
		assert.equal(
			applyRebookingPeriodBounds(new Date(endDate.getTime() - 5 * yearMs), endDate).startDate.getTime(),
			endDate.getTime() - 3 * yearMs,
		);

		const visitsInput: RebookingVisitInput[] = [
			{
				visitId: "v1",
				patientId: "p1",
				appointmentId: "own",
				signedAt: new Date("2026-12-01T10:00:00Z"),
				updatedAt: null,
				appointmentEndsAt: null,
				createdAt: new Date("2026-12-01T09:00:00Z"),
			},
			{
				visitId: "v2",
				patientId: "p1",
				appointmentId: null,
				signedAt: new Date("2026-12-02T10:00:00Z"),
				updatedAt: null,
				appointmentEndsAt: null,
				createdAt: new Date("2026-12-02T09:00:00Z"),
			},
		];
		const pool: RebookingCandidateInput[] = [
			{ id: "own", patientId: "p1", createdAt: new Date("2026-12-01T10:01:00Z"), startsAt: new Date("2026-12-01T10:01:00Z") },
			{ id: "too-old", patientId: "p1", createdAt: new Date("2026-12-01T09:29:00Z"), startsAt: new Date("2026-12-01T09:29:00Z") },
			{ id: "chairside", patientId: "p1", createdAt: new Date("2026-12-01T09:40:00Z"), startsAt: new Date("2026-12-01T12:00:00Z") },
			{ id: "later", patientId: "p1", createdAt: new Date("2026-12-02T15:00:00Z"), startsAt: new Date("2026-12-03T10:00:00Z") },
		];
		const matches = matchRebookingCandidates(visitsInput, pool);
		assert.equal(matches.length, 2);
		assert.equal(matches[0]?.candidate.id, "chairside");
		assert.equal(matches[1]?.candidate.id, "later");
	});

	it("PR #775: line-based plan discount keeps discountKopecks synced, invoice == estimate, strict enum, freeze snapshot from BIGINT kopecks", async () => {
		const planId = fixtureUuid(NS, 50);
		const planFreezeId = fixtureUuid(NS, 51);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(treatmentPlans).values([
				{
					id: planId,
					organizationId: ORG_ID,
					patientId: PATIENT_CLINICAL,
					name: "План Скидка 10%",
					status: "Approved",
					approvedAt: new Date(),
					totalPrice: "3000.00",
					totalPriceKopecks: 300_000n,
					discountMode: "plan_fixed",
					version: 1,
				},
				{
					id: planFreezeId,
					organizationId: ORG_ID,
					patientId: PATIENT_CLINICAL,
					name: "План Слепок BIGINT",
					status: "Approved",
					approvedAt: new Date(),
					totalPrice: "999.00",
					totalPriceKopecks: 100_000n,
					discountMode: "none",
					version: 1,
				},
			]);
			await tx.insert(treatmentPlanItemsNew).values([
				{
					organizationId: ORG_ID,
					planId,
					priceId: "custom::Позиция W3",
					toothNumber: 16,
					quantity: 3,
					price: "1000.00",
					discount: "0",
					priceKopecks: 100_000n,
					discountKopecks: 0n,
					phase: 1,
				},
				{
					organizationId: ORG_ID,
					planId: planFreezeId,
					priceId: "custom::Рассинхрон",
					toothNumber: 26,
					quantity: 1,
					price: "999.00",
					discount: "0",
					priceKopecks: 100_000n,
					discountKopecks: 0n,
					phase: 1,
				},
			]);
		});

		// 1. Line-based 10% on 1000×3 = 3000 -> discount = 300 (30_000 kop), total = 2700
		const discRes = await withFixtureTenant(ORG_ID, (tx) =>
			setPlanDiscountMode(tx, {
				organizationId: ORG_ID,
				patientId: PATIENT_CLINICAL,
				planId,
				discountMode: "plan_fixed",
				planDiscountPercent: 10,
			}),
		);
		assert.equal(discRes.totalDiscountRub, 300);
		assert.equal(discRes.totalPriceRub, 2700);

		const [itemAfter] = await withFixtureTenant(ORG_ID, (tx) =>
			tx.select().from(treatmentPlanItemsNew).where(eq(treatmentPlanItemsNew.planId, planId)),
		);
		assert.equal(Number(itemAfter?.discount), 300);
		assert.equal(itemAfter?.discountKopecks, 30_000n);

		const [planAfter] = await withFixtureTenant(ORG_ID, (tx) =>
			tx.select().from(treatmentPlans).where(eq(treatmentPlans.id, planId)),
		);
		assert.equal(planAfter?.planDiscountKopecks, 30_000n);
		assert.equal(planAfter?.totalPriceKopecks, 270_000n);

		const inv = await withFixtureTenant(ORG_ID, (tx) =>
			createInvoiceForApprovedPlan(tx, {
				organizationId: ORG_ID,
				patientId: PATIENT_CLINICAL,
				planId,
				planName: planAfter?.name ?? "",
				discountMode: planAfter?.discountMode,
				planDiscountPercent: Number(planAfter?.planDiscountPercent ?? 0),
				planDiscountKopecks: planAfter?.planDiscountKopecks,
				totalPriceKopecks: planAfter?.totalPriceKopecks,
			}),
		);
		assert.equal(inv.totalAmountRub, 2700);

		// 2. Freeze snapshot uses BIGINT priceKopecks (100_000), not stale numeric (999.00)
		await withFixtureTenant(ORG_ID, (tx) =>
			issuePriceFreezeToken(tx, {
				organizationId: ORG_ID,
				patientId: PATIENT_CLINICAL,
				planId: planFreezeId,
				policyKind: "standard_30_days",
			}),
		);
		const tokenStatus = await withFixtureTenant(ORG_ID, (tx) =>
			getActivePriceFreezeToken(tx, ORG_ID, planFreezeId, PATIENT_CLINICAL),
		);
		assert.equal(tokenStatus?.frozenPrices[0]?.lockedUnitPriceKopecks, 100_000);
		assert.equal(tokenStatus?.frozenPrices[0]?.lockedUnitPriceRub, 1000);

		// 3. Create plan rejects loose discountMode typo (400) and follows canonical percent > rub priority
		const typoRes = await app.inject({
			method: "POST",
			url: "/api/treatment-plans",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_CLINICAL,
				name: "Опечатка",
				discountMode: "Plan_Fixed",
				items: [{ price: 1000, quantity: 1 }],
			},
		});
		assert.equal(typoRes.statusCode, 400, typoRes.body);

		const createPriorityRes = await app.inject({
			method: "POST",
			url: "/api/treatment-plans",
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_CLINICAL,
				name: "Приоритет процента",
				discountMode: "plan_fixed",
				planDiscountRub: 5000,
				planDiscountPercent: 10,
				items: [{ price: 1000, quantity: 1 }],
			},
		});
		assert.equal(createPriorityRes.statusCode, 201, createPriorityRes.body);
		const createdPlan = createPriorityRes.json().treatmentPlan;
		assert.equal(Number(createdPlan.totalPriceKopecks), 90_000);
		assert.equal(Number(createdPlan.planDiscountKopecks), 10_000);

		// 4. Legacy row with priceKopecks=0n, discountKopecks=0n falls back to numeric price/discount (not 0 ₽!)
		const planLegacyId = fixtureUuid(NS, 52);
		const planFreeId = fixtureUuid(NS, 53);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(treatmentPlans).values([
				{
					id: planLegacyId,
					organizationId: ORG_ID,
					patientId: PATIENT_CLINICAL,
					name: "План Legacy Numeric",
					status: "Approved",
					approvedAt: new Date(),
					totalPrice: "1200.00",
					totalPriceKopecks: 0n,
					discountMode: "none",
					version: 1,
				},
				{
					id: planFreeId,
					organizationId: ORG_ID,
					patientId: PATIENT_CLINICAL,
					name: "План Бесплатный Осмотр",
					status: "Approved",
					approvedAt: new Date(),
					totalPrice: "0.00",
					totalPriceKopecks: 0n,
					discountMode: "none",
					version: 1,
				},
			]);
			await tx.insert(treatmentPlanItemsNew).values([
				{
					organizationId: ORG_ID,
					planId: planLegacyId,
					priceId: "custom::Старая Позиция",
					toothNumber: 15,
					quantity: 1,
					price: "1500.00",
					discount: "300.00",
					priceKopecks: 0n,
					discountKopecks: 0n,
					phase: 1,
				},
				{
					organizationId: ORG_ID,
					planId: planFreeId,
					priceId: "custom::Бесплатная Консультация",
					toothNumber: 14,
					quantity: 1,
					price: "0.00",
					discount: "0.00",
					priceKopecks: 0n,
					discountKopecks: 0n,
					phase: 1,
				},
			]);
		});

		const legacyInv = await withFixtureTenant(ORG_ID, (tx) =>
			createInvoiceForApprovedPlan(tx, {
				organizationId: ORG_ID,
				patientId: PATIENT_CLINICAL,
				planId: planLegacyId,
				planName: "План Legacy Numeric",
				discountMode: "none",
			}),
		);
		assert.equal(legacyInv.totalAmountRub, 1200);

		const freeInv = await withFixtureTenant(ORG_ID, (tx) =>
			createInvoiceForApprovedPlan(tx, {
				organizationId: ORG_ID,
				patientId: PATIENT_CLINICAL,
				planId: planFreeId,
				planName: "План Бесплатный Осмотр",
				discountMode: "none",
			}),
		);
		assert.equal(freeInv.totalAmountRub, 0);
	});
});
