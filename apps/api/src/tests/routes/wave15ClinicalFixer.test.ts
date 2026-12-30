import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { denteTelegramChatLinkPublicSchema, generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../../db/client.js";
import { communicationCampaigns } from "../../db/communicationsSchema.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	clinics,
	communicationOutbox,
	communicationTemplates,
	organizations,
	patients,
	protocolTemplates,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { clinicalBundlesRoutes } from "../../routes/clinicalBundlesRoutes.js";
import { registerEndoRoutes } from "../../routes/odontogram/endoRoutes.js";
import { patientParamsSchema } from "../../routes/orthodontics/types.js";
import registerTemplateRoutes from "../../routes/templates.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	cancelCampaign,
	launchCampaign,
	previewCampaign,
} from "../../services/communications/campaigns.js";
import { resolveContextVariables } from "../../services/communications/templateEngine/templateContextResolver.js";
import { toDenteTelegramChatLinkPublic } from "../../telegram/chatLinks.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE = "wave15ClinicalFixer";
const TEST_SECRET = "wave15-clinical-fixer-secret----".padEnd(48, "w");
const ORG_A = fixtureUuid(FIXTURE, 1);
const ORG_B = fixtureUuid(FIXTURE, 2);
const CLINIC_A = fixtureUuid(FIXTURE, 3);
const CLINIC_B = fixtureUuid(FIXTURE, 14);
const DOCTOR_A = fixtureUuid(FIXTURE, 4);
const DOCTOR_B = fixtureUuid(FIXTURE, 15);
const PATIENT_A1 = fixtureUuid(FIXTURE, 5);
const PATIENT_A2 = fixtureUuid(FIXTURE, 6);
const PATIENT_B1 = fixtureUuid(FIXTURE, 16);
const PLAN_A1 = fixtureUuid(FIXTURE, 7);
const TEMPLATE_B = fixtureUuid(FIXTURE, 8);
const TEMPLATE_A = fixtureUuid(FIXTURE, 9);
const CAMPAIGN_CROSS = fixtureUuid(FIXTURE, 10);
const CAMPAIGN_CANCEL = fixtureUuid(FIXTURE, 11);
const BOT_CONFIG_ID = fixtureUuid(FIXTURE, 12);
const CHAT_LINK_ID = fixtureUuid(FIXTURE, 13);

describe("Wave 15 Clinical Visits / Communications / Documents / Hygiene Fixer", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};

	let app: FastifyInstance;
	let clinicTokenA = "";
	let staffTokenA = "";
	let clinicTokenB = "";
	let staffTokenB = "";

	function headersA(withIdempotency = false): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicTokenA,
			[STAFF_TOKEN_HEADER]: staffTokenA,
			"content-type": "application/json",
			...(withIdempotency ? { "idempotency-key": generateUuidV7() } : {}),
		};
	}

	function headersB(
		withIdempotency = false,
		spoofOrgId?: string,
	): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicTokenB,
			[STAFF_TOKEN_HEADER]: staffTokenB,
			"content-type": "application/json",
			...(withIdempotency ? { "idempotency-key": generateUuidV7() } : {}),
			...(spoofOrgId
				? {
						[ORGANIZATION_HEADER]: spoofOrgId,
						organizationid: spoofOrgId,
						"x-tenant-id": spoofOrgId,
						"x-dente-organization-id": spoofOrgId,
					}
				: {}),
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async () => {
			await db
				.insert(organizations)
				.values({ id: ORG_A, name: "Wave 15 Клиника А" })
				.onConflictDoNothing();
			await db
				.insert(clinics)
				.values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Стоматология Wave 15",
					phone: "+74951112233",
					address: "ул. Тестовая, д. 1",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: DOCTOR_A,
					organizationId: ORG_A,
					email: "w15_doctor@example.com",
					passwordHash: "hash_w15",
					fullName: "Врач Волна Пятнадцать",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
			await db
				.insert(patients)
				.values([
					{
						id: PATIENT_A1,
						organizationId: ORG_A,
						fullName: "Иванов Пётр Сергеевич",
						phone: "+79990001122",
					},
					{
						id: PATIENT_A2,
						organizationId: ORG_A,
						fullName: "Петрова Анна Ивановна",
						phone: "+79990003344",
					},
				])
				.onConflictDoNothing();
			await db
				.insert(treatmentPlans)
				.values({
					id: PLAN_A1,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					doctorId: DOCTOR_A,
					name: "План пациента A1",
					totalPriceKopecks: 0n,
				})
				.onConflictDoNothing();
			await db
				.insert(communicationTemplates)
				.values({
					id: TEMPLATE_A,
					organizationId: ORG_A,
					channel: "sms",
					intent: "general",
					audienceRole: "patient",
					title: "Напоминание A",
					body: "Здравствуйте, {patient}!",
					variablesJson: JSON.stringify(["patient"]),
					isActive: true,
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_B, async () => {
			await db
				.insert(organizations)
				.values({ id: ORG_B, name: "Wave 15 Клиника Б" })
				.onConflictDoNothing();
			await db
				.insert(clinics)
				.values({
					id: CLINIC_B,
					organizationId: ORG_B,
					name: "Стоматология Wave 15 Б",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: DOCTOR_B,
					organizationId: ORG_B,
					fullName: "Врач Волна Пятнадцать Б",
					role: "doctor",
					isActive: true,
				})
				.onConflictDoNothing();
			await db
				.insert(patients)
				.values({
					id: PATIENT_B1,
					organizationId: ORG_B,
					fullName: "Пациент Клиники Б",
					phone: "+79990009988",
				})
				.onConflictDoNothing();
			await db
				.insert(communicationTemplates)
				.values({
					id: TEMPLATE_B,
					organizationId: ORG_B,
					channel: "sms",
					intent: "general",
					audienceRole: "patient",
					title: "Чужой шаблон Б",
					body: "Секрет Б {patient}",
					variablesJson: JSON.stringify(["patient"]),
					isActive: true,
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_A, async () => {
			await db
				.insert(communicationCampaigns)
				.values([
					{
						id: CAMPAIGN_CROSS,
						organizationId: ORG_A,
						title: "Кросс-шаблонная проверка",
						templateId: TEMPLATE_B,
						channel: "sms",
						scope: "marketing",
						status: "draft",
						audienceJson: JSON.stringify({ patientIds: [PATIENT_A1] }),
					},
					{
						id: CAMPAIGN_CANCEL,
						organizationId: ORG_A,
						title: "Атомарная отмена",
						templateId: TEMPLATE_A,
						channel: "sms",
						scope: "marketing",
						status: "running",
						audienceJson: JSON.stringify({ patientIds: [PATIENT_A1] }),
					},
				])
				.onConflictDoNothing();

			const now = new Date();
			await db
				.insert(communicationOutbox)
				.values([
					{
						organizationId: ORG_A,
						campaignId: CAMPAIGN_CANCEL,
						patientId: PATIENT_A1,
						channel: "sms",
						intent: "general",
						scope: "marketing",
						recipientAddress: "+79990001122",
						body: "Ожидает отправки",
						status: "queued",
						scheduledAt: now,
						nextAttemptAt: now,
						maxAttempts: 3,
						dedupeKey: `w15-queued-${CAMPAIGN_CANCEL}`,
					},
					{
						organizationId: ORG_A,
						campaignId: CAMPAIGN_CANCEL,
						patientId: PATIENT_A2,
						channel: "sms",
						intent: "general",
						scope: "marketing",
						recipientAddress: "+79990003344",
						body: "Уже отправлено",
						status: "sent",
						scheduledAt: now,
						nextAttemptAt: now,
						sentAt: now,
						maxAttempts: 3,
						dedupeKey: `w15-sent-${CAMPAIGN_CANCEL}`,
					},
				])
				.onConflictDoNothing();
		});

		app = createTenantTestApp();
		registerEndoRoutes(app);
		await app.register(clinicalBundlesRoutes);
		await app.register(registerTemplateRoutes);
		await app.ready();

		const secret = authTokenSecret();
		clinicTokenA = signToken(
			{ organizationId: ORG_A, clinicId: CLINIC_A, type: "clinic" },
			secret,
			3600,
		);
		clinicTokenB = signToken(
			{ organizationId: ORG_B, clinicId: CLINIC_B, type: "clinic" },
			secret,
			3600,
		);
		staffTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: DOCTOR_A,
					fullName: "Врач Волна Пятнадцать",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		staffTokenB = (
			await issueStaffSession({
				organizationId: ORG_B,
				user: {
					id: DOCTOR_B,
					fullName: "Врач Волна Пятнадцать Б",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_A, ORG_A);
		invalidateStaffSessionCache(DOCTOR_B, ORG_B);
		try {
			await purgeFixtureOrganizations([ORG_A, ORG_B]);
		} finally {
			await app?.close();
			for (const [key, val] of Object.entries(savedEnv)) {
				if (val === undefined) {
					Reflect.deleteProperty(process.env, key);
				} else {
					process.env[key] = val;
				}
			}
			resetAuthSecretCacheForTests();
		}
	});

	test("[W15-CLIN-01] toDenteTelegramChatLinkPublic убирает chatTransportRef для strict public-схемы", () => {
		const nowIso = new Date().toISOString();
		const pub = toDenteTelegramChatLinkPublic({
			id: CHAT_LINK_ID,
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			botConfigId: BOT_CONFIG_ID,
			subjectType: "staff",
			subjectId: DOCTOR_A,
			chatFingerprint: "sha256-fingerprint-test-01",
			chatTransportRef: "secret-transport-ref",
			chatIdLast4: "9876",
			status: "active",
			linkedAt: nowIso,
			revokedAt: null,
			lastUpdateAt: nowIso,
		});
		const parsed = denteTelegramChatLinkPublicSchema.parse(pub);
		assert.equal("chatTransportRef" in parsed, false);
		assert.equal(parsed.id, CHAT_LINK_ID);
		assert.equal(parsed.chatIdLast4, "9876");
	});

	test("[W15-CLIN-HYG-01] .strict() схемы templates и orthodontics отвергают лишние ключи", async () => {
		const orthoBad = patientParamsSchema.safeParse({
			patientId: PATIENT_A1,
			unexpectedKey: "leak",
		});
		assert.equal(orthoBad.success, false);

		const res = await app.inject({
			method: "POST",
			url: "/api/templates",
			headers: headersA(true),
			payload: {
				title: "Шаблон с лишним полем",
				unknownInjectionField: "bad",
			},
		});
		assert.equal(res.statusCode, 400);
	});

	test("[W15-CLIN-04] resolveContextVariables заполняет patient_phone при заданном clinic_phone и без фейковых URL", async () => {
		const vars = await resolveContextVariables(ORG_A, PATIENT_A1);
		assert.equal(vars.clinic_phone, "+74951112233");
		assert.equal(vars.patient_phone, "+79990001122");
		assert.equal(vars.portal_link, undefined);
		assert.equal(vars.sbp_payment_link, undefined);
	});

	test("[W15-CLIN-05] campaigns изолируют шаблоны по organizationId и атомарно отменяют рассылку", async () => {
		const preview = await previewCampaign(ORG_A, CAMPAIGN_CROSS);
		assert.ok(preview);
		assert.ok(preview.problems.some((p) => p.includes("Шаблон рассылки удалён")));

		const launched = await launchCampaign({
			organizationId: ORG_A,
			campaignId: CAMPAIGN_CROSS,
		});
		assert.equal(launched.ok, false);

		const cancelled = await cancelCampaign(ORG_A, CAMPAIGN_CANCEL);
		assert.equal(cancelled.ok, true);
		assert.equal(cancelled.cancelledMessages, 1);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const [camp] = await tx
				.select({ status: communicationCampaigns.status })
				.from(communicationCampaigns)
				.where(eq(communicationCampaigns.id, CAMPAIGN_CANCEL));
			assert.equal(camp?.status, "cancelled");

			const outbox = await tx
				.select({
					dedupeKey: communicationOutbox.dedupeKey,
					status: communicationOutbox.status,
				})
				.from(communicationOutbox)
				.where(eq(communicationOutbox.campaignId, CAMPAIGN_CANCEL));
			const byKey = new Map(outbox.map((row) => [row.dedupeKey, row.status]));
			assert.equal(byKey.get(`w15-queued-${CAMPAIGN_CANCEL}`), "cancelled");
			assert.equal(byKey.get(`w15-sent-${CAMPAIGN_CANCEL}`), "sent");
		});
	});

	test("[W15-CLIN-06] endoRoutes отклоняют не-UUID patientId с HTTP 400 (GET/POST) и не падают 500", async () => {
		const getRes = await app.inject({
			method: "GET",
			url: "/api/patients/not-a-uuid/tooth-states/16/endo",
			headers: headersA(),
		});
		assert.equal(getRes.statusCode, 400);

		const postRes = await app.inject({
			method: "POST",
			url: "/api/patients/not-a-uuid/tooth-states/16/endo",
			headers: headersA(true),
			payload: { status: "obturated", canals: [] },
		});
		assert.equal(postRes.statusCode, 400);
	});

	test("[W15-CLIN-HYG-03] clinicalBundlesRoutes отклоняет 409 план лечения чужого пациента", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: headersA(true),
			payload: {
				bundleId: "hygiene_turnkey",
				patientId: PATIENT_A2,
				planId: PLAN_A1,
			},
		});
		assert.equal(res.statusCode, 409);
		assert.equal(res.json().error, "PatientPlanMismatch");
	});

	test("[W15-CLIN-07] [FORCE RLS]: запрет анонимного доступа, подмены x-organization-id и изоляция строк", async () => {
		for (const req of [
			{ method: "GET" as const, url: "/api/templates" },
			{
				method: "POST" as const,
				url: "/api/templates",
				payload: { title: "Анонимный протокол" },
			},
			{
				method: "GET" as const,
				url: `/api/patients/${PATIENT_A1}/tooth-states/16/endo`,
			},
			{
				method: "POST" as const,
				url: `/api/patients/${PATIENT_A1}/tooth-states/16/endo`,
				payload: { canals: [] },
			},
			{
				method: "POST" as const,
				url: "/api/clinical-bundles/apply",
				payload: {
					bundleId: "hygiene_turnkey",
					patientId: PATIENT_A1,
					planId: PLAN_A1,
				},
			},
		]) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers: {
					[ORGANIZATION_HEADER]: ORG_A,
					organizationid: ORG_A,
					"x-tenant-id": ORG_A,
					"x-dente-organization-id": ORG_A,
					...(req.method === "POST" ? { "idempotency-key": generateUuidV7() } : {}),
				},
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(res.statusCode, 401, `${req.method} ${req.url}: ${res.body}`);
		}

		const createTemplateA = await app.inject({
			method: "POST",
			url: "/api/templates",
			headers: headersA(true),
			payload: { title: "Секретный протокол клиники А" },
		});
		assert.equal(createTemplateA.statusCode, 201, createTemplateA.body);
		const createdTemplateId = z
			.object({ template: z.object({ id: z.string().uuid() }) })
			.parse(JSON.parse(createTemplateA.body)).template.id;

		const foreignTemplates = await app.inject({
			method: "GET",
			url: "/api/templates",
			headers: headersB(false, ORG_A),
		});
		assert.equal(foreignTemplates.statusCode, 200, foreignTemplates.body);
		const foreignTemplatesBody = z
			.object({
				templates: z.array(z.object({ id: z.string(), title: z.string() })),
			})
			.parse(JSON.parse(foreignTemplates.body));
		assert.equal(
			foreignTemplatesBody.templates.some((t) => t.id === createdTemplateId),
			false,
		);

		const foreignEndoGet = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_A1}/tooth-states/16/endo`,
			headers: headersB(false, ORG_A),
		});
		assert.equal(foreignEndoGet.statusCode, 404, foreignEndoGet.body);

		const foreignEndoPost = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_A1}/tooth-states/16/endo`,
			headers: headersB(true, ORG_A),
			payload: { canals: [] },
		});
		assert.equal(foreignEndoPost.statusCode, 404, foreignEndoPost.body);

		const foreignBundleApply = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: headersB(true, ORG_A),
			payload: {
				bundleId: "hygiene_turnkey",
				patientId: PATIENT_A1,
				planId: PLAN_A1,
			},
		});
		assert.equal(foreignBundleApply.statusCode, 404, foreignBundleApply.body);

		const tables = [
			"patients",
			"treatment_plans",
			"protocol_templates",
			"communication_templates",
			"communication_campaigns",
			"communication_outbox",
		];

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: tables },
			async (tx) => {
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_A))).length, 0);
				assert.equal((await tx.select({ id: treatmentPlans.id }).from(treatmentPlans).where(eq(treatmentPlans.organizationId, ORG_A))).length, 0);
				assert.equal((await tx.select({ id: protocolTemplates.id }).from(protocolTemplates).where(eq(protocolTemplates.organizationId, ORG_A))).length, 0);
				assert.equal((await tx.select({ id: communicationTemplates.id }).from(communicationTemplates).where(eq(communicationTemplates.organizationId, ORG_A))).length, 0);
				assert.equal((await tx.select({ id: communicationCampaigns.id }).from(communicationCampaigns).where(eq(communicationCampaigns.organizationId, ORG_A))).length, 0);
				assert.equal((await tx.select({ id: communicationOutbox.id }).from(communicationOutbox).where(eq(communicationOutbox.organizationId, ORG_A))).length, 0);
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, PATIENT_B1))).length, 1);
				assert.equal((await tx.select({ id: communicationTemplates.id }).from(communicationTemplates).where(eq(communicationTemplates.id, TEMPLATE_B))).length, 1);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: tables },
			async (tx) => {
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, PATIENT_B1))).length, 0);
				assert.equal((await tx.select({ id: communicationTemplates.id }).from(communicationTemplates).where(eq(communicationTemplates.id, TEMPLATE_B))).length, 0);
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_A))).length, 2);
				assert.equal((await tx.select({ id: treatmentPlans.id }).from(treatmentPlans).where(eq(treatmentPlans.organizationId, ORG_A))).length, 1);
				assert.equal((await tx.select({ id: protocolTemplates.id }).from(protocolTemplates).where(eq(protocolTemplates.id, createdTemplateId))).length, 1);
				assert.equal((await tx.select({ id: communicationTemplates.id }).from(communicationTemplates).where(eq(communicationTemplates.id, TEMPLATE_A))).length, 1);
				assert.ok((await tx.select({ id: communicationCampaigns.id }).from(communicationCampaigns).where(eq(communicationCampaigns.organizationId, ORG_A))).length >= 2);
				assert.ok((await tx.select({ id: communicationOutbox.id }).from(communicationOutbox).where(eq(communicationOutbox.organizationId, ORG_A))).length >= 2);
			},
		);
	});
});
