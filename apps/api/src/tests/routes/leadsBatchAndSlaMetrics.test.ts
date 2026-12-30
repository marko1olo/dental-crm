/**
 * leadsBatchAndSlaMetrics.test.ts
 *
 * Comprehensive integration tests for:
 * 1. POST /api/leads/batch-stage: Transactional batch lead stage update and audit history recording
 * 2. PATCH /api/leads/:id/stage: Single lead stage update with stageEnteredAt and audit trail
 * 3. GET /api/leads/pipeline-metrics: Real conversion rates, average stage durations, SLA breach counter, urgent counter
 * 4. GET /api/leads/:id/stage-history: Full audit history retrieval per lead
 * 5. Telephony recording and transcription binding to crmLeads with real webhook secret enforcement
 * 6. Tenant isolation & FORCE RLS with spoofed x-organization-id headers
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	clinics,
	crmLeads,
	crmLeadStageHistory,
	organizations,
	users,
} from "../../db/schema.js";
import { registerLeadsRoutes } from "../../routes/leads.js";
import { telephonyRoutes } from "../../routes/telephony/index.js";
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
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "leadsBatchAndSlaMetrics";
const TEST_SECRET = "m".repeat(48);
const TEST_WEBHOOK_SECRET = "wh-leads-batch-sla-test-secret-32chars"; // gitleaks:allow

const ORG_1_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_1_ID = fixtureUuid(NAMESPACE, 2);
const DOCTOR_1_ID = fixtureUuid(NAMESPACE, 3);

const ORG_2_ID = fixtureUuid(NAMESPACE, 4);
const CLINIC_2_ID = fixtureUuid(NAMESPACE, 5);
const DOCTOR_2_ID = fixtureUuid(NAMESPACE, 6);

const LEAD_1_ID = fixtureUuid(NAMESPACE, 10);
const LEAD_2_ID = fixtureUuid(NAMESPACE, 11);
const LEAD_3_ID = fixtureUuid(NAMESPACE, 12);
const LEAD_SLA_BREACH_ID = fixtureUuid(NAMESPACE, 13);
const LEAD_CONSULT_ID = fixtureUuid(NAMESPACE, 14);
const LEAD_CONVERTED_ID = fixtureUuid(NAMESPACE, 15);

describe("LEADS BATCH STAGE, SLA METRICS & TELEPHONY AUDITING SUITE (ZERO MOCKS)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		TELEPHONY_WEBHOOK_SECRET: process.env.TELEPHONY_WEBHOOK_SECRET,
	};

	let app: FastifyInstance;
	let clinicToken1: string;
	let staffToken1: string;

	let clinicToken2: string;
	let staffToken2: string;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.TELEPHONY_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_1_ID, ORG_2_ID]);

		app = createTenantTestApp();
		await registerLeadsRoutes(app);
		await app.register(telephonyRoutes);
		await app.ready();

		const secret = authTokenSecret();

		clinicToken1 = signToken(
			{
				organizationId: ORG_1_ID,
				clinicId: CLINIC_1_ID,
				type: "clinic",
			},
			secret,
			3600,
		);

		clinicToken2 = signToken(
			{
				organizationId: ORG_2_ID,
				clinicId: CLINIC_2_ID,
				type: "clinic",
			},
			secret,
			3600,
		);

		const now = new Date();
		const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);

		await withFixtureTenant(ORG_1_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_1_ID,
				name: "Клиника ДЕНТЕ Батч & SLA",
			});

			await tx.insert(clinics).values({
				id: CLINIC_1_ID,
				organizationId: ORG_1_ID,
				name: "Главный корпус ДЕНТЕ",
				phone: "+74951112233",
			});

			await tx.insert(users).values({
				id: DOCTOR_1_ID,
				organizationId: ORG_1_ID,
				fullName: "Др. Барабаш С.В.",
				role: "doctor",
				isActive: true,
			});

			await tx.insert(crmLeads).values([
				{
					id: LEAD_1_ID,
					organizationId: ORG_1_ID,
					name: "Пациент Тест 1",
					phone: "+79990001111",
					source: "yandex_direct",
					status: "new",
					priority: "normal",
					expectedRevenue: "25000.00",
					stageEnteredAt: now,
				},
				{
					id: LEAD_2_ID,
					organizationId: ORG_1_ID,
					name: "Пациент Тест 2",
					phone: "+79990002222",
					source: "gis_2",
					status: "new",
					priority: "normal",
					expectedRevenue: "40000.00",
					stageEnteredAt: now,
				},
				{
					id: LEAD_3_ID,
					organizationId: ORG_1_ID,
					name: "Пациент Тест 3",
					phone: "+79990003333",
					source: "prodoctorov",
					status: "new",
					priority: "normal",
					expectedRevenue: "15000.00",
					stageEnteredAt: now,
				},
				{
					id: LEAD_SLA_BREACH_ID,
					organizationId: ORG_1_ID,
					name: "Пациент Острая Боль (SLA Просрочен)",
					phone: "+79990004444",
					source: "site_seo",
					status: "new",
					priority: "urgent",
					clinicalTags: ["acute_pain", "implants"],
					expectedRevenue: "120000.00",
					stageEnteredAt: twoHoursAgo,
					createdAt: twoHoursAgo,
				},
				{
					id: LEAD_CONSULT_ID,
					organizationId: ORG_1_ID,
					name: "Пациент Консультация",
					phone: "+79990005555",
					source: "yandex_direct",
					status: "consult_booked",
					priority: "high",
					expectedRevenue: "50000.00",
					stageEnteredAt: now,
				},
				{
					id: LEAD_CONVERTED_ID,
					organizationId: ORG_1_ID,
					name: "Пациент Сконвертированный",
					phone: "+79990006666",
					source: "prodoctorov",
					status: "converted",
					priority: "normal",
					expectedRevenue: "35000.00",
					stageEnteredAt: now,
				},
			]);
		});

		await withFixtureTenant(ORG_2_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_2_ID,
				name: "Клиника Другой Тенант",
			});

			await tx.insert(clinics).values({
				id: CLINIC_2_ID,
				organizationId: ORG_2_ID,
				name: "Филиал Изоляция",
				phone: "+74959998877",
			});

			await tx.insert(users).values({
				id: DOCTOR_2_ID,
				organizationId: ORG_2_ID,
				fullName: "Др. Изолятов И.И.",
				role: "doctor",
				isActive: true,
			});
		});

		staffToken1 = (
			await issueStaffSession({
				organizationId: ORG_1_ID,
				user: {
					id: DOCTOR_1_ID,
					fullName: "Др. Барабаш С.В.",
					role: "doctor",
					canSignMedicalRecords: true,
					isMedicalWorker: true,
				},
			})
		).staffToken;

		staffToken2 = (
			await issueStaffSession({
				organizationId: ORG_2_ID,
				user: {
					id: DOCTOR_2_ID,
					fullName: "Др. Изолятов И.И.",
					role: "doctor",
					canSignMedicalRecords: true,
					isMedicalWorker: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_1_ID, ORG_1_ID);
		invalidateStaffSessionCache(DOCTOR_2_ID, ORG_2_ID);
		await app?.close();
		await purgeFixtureOrganizations([ORG_1_ID, ORG_2_ID]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

	it(
		"1. POST /api/leads/batch-stage: Transactional batch update transitions leads and writes audit history",
		async () => {
			const res = await app.inject({
				method: "POST",
				url: "/api/leads/batch-stage",
				headers: {
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
					[CLINIC_TOKEN_HEADER]: clinicToken1,
					[STAFF_TOKEN_HEADER]: staffToken1,
				},
				payload: {
					leadIds: [LEAD_1_ID, LEAD_2_ID],
					toStage: "contacted",
					reason: "Первичный обзвон оператором",
					assignedDoctorId: DOCTOR_1_ID,
				},
			});

			assert.strictEqual(res.statusCode, 200, res.body);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.success, true);
			assert.strictEqual(body.updatedCount, 2);
			assert.strictEqual(body.leads.length, 2);

			await withFixtureTenant(ORG_1_ID, async (tx) => {
				const leads = await tx
					.select()
					.from(crmLeads)
					.where(eq(crmLeads.organizationId, ORG_1_ID));

				const lead1 = leads.find((l) => l.id === LEAD_1_ID);
				const lead2 = leads.find((l) => l.id === LEAD_2_ID);

				assert.ok(lead1);
				assert.strictEqual(lead1.status, "contacted");
				assert.strictEqual(lead1.assignedDoctorId, DOCTOR_1_ID);
				assert.ok(lead1.notes?.includes("Первичный обзвон оператором"));

				assert.ok(lead2);
				assert.strictEqual(lead2.status, "contacted");
				assert.strictEqual(lead2.assignedDoctorId, DOCTOR_1_ID);

				const history = await tx
					.select()
					.from(crmLeadStageHistory)
					.where(eq(crmLeadStageHistory.organizationId, ORG_1_ID));

				const history1 = history.filter((h) => h.leadId === LEAD_1_ID);
				const history2 = history.filter((h) => h.leadId === LEAD_2_ID);

				assert.ok(history1.length >= 1);
				assert.strictEqual(history1[0]?.fromStage, "new");
				assert.strictEqual(history1[0]?.toStage, "contacted");
				assert.strictEqual(history1[0]?.changedByUserId, DOCTOR_1_ID);

				assert.ok(history2.length >= 1);
				assert.strictEqual(history2[0]?.fromStage, "new");
				assert.strictEqual(history2[0]?.toStage, "contacted");
			});
		},
	);

	it(
		"2. PATCH /api/leads/:id/stage: Single stage transition resets stageEnteredAt, sets tags and records audit",
		async () => {
			const res = await app.inject({
				method: "PATCH",
				url: `/api/leads/${LEAD_3_ID}/stage`,
				headers: {
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
					[CLINIC_TOKEN_HEADER]: clinicToken1,
					[STAFF_TOKEN_HEADER]: staffToken1,
				},
				payload: {
					toStage: "consult_booked",
					priority: "urgent",
					clinicalTags: ["acute_pain", "all_on_4"],
					notes: "Записан на очный осмотр с КТ",
					assignedDoctorId: DOCTOR_1_ID,
				},
			});

			assert.strictEqual(res.statusCode, 200, res.body);
			const updated = JSON.parse(res.body);
			assert.strictEqual(updated.status, "consult_booked");
			assert.strictEqual(updated.priority, "urgent");
			assert.deepStrictEqual(updated.clinicalTags, ["acute_pain", "all_on_4"]);
			assert.strictEqual(updated.assignedDoctorId, DOCTOR_1_ID);
			assert.ok(updated.stageEnteredAt);

			const historyRes = await app.inject({
				method: "GET",
				url: `/api/leads/${LEAD_3_ID}/stage-history`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken1,
					[STAFF_TOKEN_HEADER]: staffToken1,
				},
			});

			assert.strictEqual(historyRes.statusCode, 200, historyRes.body);
			const historyList = JSON.parse(historyRes.body);
			assert.ok(Array.isArray(historyList));
			assert.ok(historyList.length >= 1);
			assert.strictEqual(historyList[0].fromStage, "new");
			assert.strictEqual(historyList[0].toStage, "consult_booked");
			assert.strictEqual(historyList[0].changedByUserId, DOCTOR_1_ID);
		},
	);

	it(
		"3. GET /api/leads/pipeline-metrics: Computes accurate conversion rates, SLA breach counter, and revenue",
		async () => {
			const res = await app.inject({
				method: "GET",
				url: "/api/leads/pipeline-metrics",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken1,
					[STAFF_TOKEN_HEADER]: staffToken1,
				},
			});

			assert.strictEqual(res.statusCode, 200, res.body);
			const metrics = JSON.parse(res.body);

			assert.strictEqual(metrics.totalLeads, 6);
			assert.ok(typeof metrics.stageCounts === "object");
			assert.strictEqual(metrics.stageCounts.contacted, 2);
			assert.strictEqual(metrics.stageCounts.new, 1);
			assert.strictEqual(metrics.stageCounts.consult_booked, 2);
			assert.strictEqual(metrics.stageCounts.converted, 1);

			assert.ok(metrics.slaBreachedCount >= 1);
			assert.ok(metrics.urgentCount >= 2);
			assert.strictEqual(metrics.pipelineExpectedRevenueRub, 285000);
			assert.strictEqual(metrics.pipelineExpectedRevenueKopecks, 28500000);

			assert.ok(metrics.stageConversionRates);
			assert.ok(metrics.stageConversionRates.new_to_contacted > 0);
			assert.strictEqual(metrics.stageConversionRates.overall_conversion, 16.7);
			assert.ok(typeof metrics.averageDurationSecondsByStage === "object");
		},
	);

	it(
		"4. Telephony Webhook Binding: rejects wrong secret (401) and attaches audioRecordUrl/transcription with valid secret",
		async () => {
			const callerPhone = "+79998887766";
			const recordingUrl = "https://storage.yandexcloud.net/dente-records/call_urgent_01.mp3";
			const transcription = "Здравствуйте, у меня выпала пломба и сильно ноет зуб при накусывании";

			const badWebhookRes = await app.inject({
				method: "POST",
				url: `/${ORG_1_ID}/webhook`,
				headers: {
					"content-type": "application/json",
					"x-dente-webhook-secret": "wrong-secret",
				},
				payload: {
					event: "answered",
					from: callerPhone,
					to: "+74951112233",
					call_id: "mango_call_9901_bad",
				},
			});
			assert.strictEqual(badWebhookRes.statusCode, 401, badWebhookRes.body);

			const webhookRes = await app.inject({
				method: "POST",
				url: `/${ORG_1_ID}/webhook`,
				headers: {
					"content-type": "application/json",
					"x-dente-webhook-secret": TEST_WEBHOOK_SECRET,
				},
				payload: {
					event: "answered",
					from: callerPhone,
					to: "+74951112233",
					call_id: "mango_call_9901",
					recording_url: recordingUrl,
					transcription_snippet: transcription,
				},
			});

			assert.strictEqual(webhookRes.statusCode, 200, webhookRes.body);

			await withFixtureTenant(ORG_1_ID, async (tx) => {
				const leads = await tx
					.select()
					.from(crmLeads)
					.where(eq(crmLeads.organizationId, ORG_1_ID));

				const callLead = leads.find((l) => l.phone === callerPhone);
				assert.ok(callLead, "Lead must be created from incoming telephony call");
				assert.strictEqual(callLead.audioRecordUrl, recordingUrl);
				assert.strictEqual(callLead.transcriptionSnippet, transcription);
				assert.strictEqual(callLead.status, "new");
				assert.ok(callLead.stageEnteredAt);
			});
		},
	);

	it(
		"5. Tenant Isolation & FORCE RLS: unauth/spoofed x-organization-id cannot read or mutate Org 1 leads",
		async () => {
			for (const req of [
				{
					method: "POST" as const,
					url: "/api/leads/batch-stage",
					payload: { leadIds: [LEAD_1_ID], toStage: "trash" },
				},
				{
					method: "PATCH" as const,
					url: `/api/leads/${LEAD_1_ID}/stage`,
					payload: { toStage: "trash" },
				},
				{ method: "GET" as const, url: "/api/leads/pipeline-metrics" },
				{ method: "GET" as const, url: `/api/leads/${LEAD_1_ID}/stage-history` },
			]) {
				const unauth = await app.inject({
					method: req.method,
					url: req.url,
					headers: {
						"content-type": "application/json",
						"x-organization-id": ORG_1_ID,
						organizationid: ORG_1_ID,
						"idempotency-key": randomUUID(),
					},
					...(req.payload ? { payload: req.payload } : {}),
				});
				assert.strictEqual(unauth.statusCode, 401, `${req.method} ${req.url} -> ${unauth.body}`);
			}

			const spoofHeaders = {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken2,
				[STAFF_TOKEN_HEADER]: staffToken2,
				"x-organization-id": ORG_1_ID,
				organizationid: ORG_1_ID,
			};

			const res = await app.inject({
				method: "POST",
				url: "/api/leads/batch-stage",
				headers: { ...spoofHeaders, "idempotency-key": randomUUID() },
				payload: {
					leadIds: [LEAD_1_ID],
					toStage: "trash",
				},
			});

			assert.strictEqual(res.statusCode, 200, res.body);
			const body = JSON.parse(res.body);
			assert.strictEqual(body.updatedCount, 0, "Org 2 cannot update leads belonging to Org 1");

			const otherMetricsRes = await app.inject({
				method: "GET",
				url: "/api/leads/pipeline-metrics",
				headers: spoofHeaders,
			});
			assert.strictEqual(otherMetricsRes.statusCode, 200, otherMetricsRes.body);
			const otherMetrics = JSON.parse(otherMetricsRes.body);
			assert.strictEqual(otherMetrics.totalLeads, 0);

			const otherHistoryRes = await app.inject({
				method: "GET",
				url: `/api/leads/${LEAD_3_ID}/stage-history`,
				headers: spoofHeaders,
			});
			assert.strictEqual(otherHistoryRes.statusCode, 200, otherHistoryRes.body);
			assert.deepStrictEqual(JSON.parse(otherHistoryRes.body), []);

			await withFixtureTenant(ORG_1_ID, async (tx) => {
				const [lead1] = await tx
					.select()
					.from(crmLeads)
					.where(eq(crmLeads.id, LEAD_1_ID));
				assert.strictEqual(lead1?.status, "contacted");
			});

			await withTxLocalRlsTesterRole(
				{
					tenantId: ORG_2_ID,
					selectTables: ["crm_leads", "crm_lead_stage_history"],
				},
				async (tx) => {
					const leakedLeads = await tx
						.select({ id: crmLeads.id })
						.from(crmLeads)
						.where(eq(crmLeads.id, LEAD_1_ID));
					assert.strictEqual(leakedLeads.length, 0);

					const leakedHistory = await tx
						.select({ id: crmLeadStageHistory.id })
						.from(crmLeadStageHistory)
						.where(eq(crmLeadStageHistory.organizationId, ORG_1_ID));
					assert.strictEqual(leakedHistory.length, 0);
				},
			);

			await withTxLocalRlsTesterRole(
				{
					tenantId: ORG_1_ID,
					selectTables: ["crm_leads", "crm_lead_stage_history"],
				},
				async (tx) => {
					const mineLead = await tx
						.select({ id: crmLeads.id })
						.from(crmLeads)
						.where(eq(crmLeads.id, LEAD_1_ID));
					assert.strictEqual(mineLead.length, 1);
				},
			);
		},
	);

	it(
		"6. Idempotency-Key (UUIDv7) validation & expectedRevenue safe parsing (Mandates 8bo & 8bm)",
		async () => {
			const badLeadRes = await app.inject({
				method: "POST",
				url: "/api/leads",
				headers: {
					"content-type": "application/json",
					"idempotency-key": "not-a-valid-uuid",
					[CLINIC_TOKEN_HEADER]: clinicToken1,
					[STAFF_TOKEN_HEADER]: staffToken1,
				},
				payload: {
					name: "Тестовый Пациент Идемпотентность",
					phone: "+79998887766",
				},
			});
			assert.strictEqual(badLeadRes.statusCode, 400);
			const badLeadBody = JSON.parse(badLeadRes.body);
			assert.strictEqual(badLeadBody.error, "InvalidIdempotencyKey");
			assert.ok(badLeadBody.message.includes("Idempotency-Key"));

			const badBatchRes = await app.inject({
				method: "POST",
				url: "/api/leads/batch-stage",
				headers: {
					"content-type": "application/json",
					"idempotency-key": "invalid-uuid-format-here",
					[CLINIC_TOKEN_HEADER]: clinicToken1,
					[STAFF_TOKEN_HEADER]: staffToken1,
				},
				payload: {
					leadIds: [LEAD_1_ID],
					toStage: "consult_booked",
				},
			});
			assert.strictEqual(badBatchRes.statusCode, 400);
			const badBatchBody = JSON.parse(badBatchRes.body);
			assert.strictEqual(badBatchBody.error, "InvalidIdempotencyKey");
			assert.ok(badBatchBody.message.includes("Idempotency-Key"));

			const validUuid = "01934e8f-7c1a-7b3b-8fa4-123456789abc";
			const goodLeadRes = await app.inject({
				method: "POST",
				url: "/api/leads",
				headers: {
					"content-type": "application/json",
					"idempotency-key": validUuid,
					[CLINIC_TOKEN_HEADER]: clinicToken1,
					[STAFF_TOKEN_HEADER]: staffToken1,
				},
				payload: {
					name: "Прецизионный Пациент Выручки",
					phone: "+79991112233",
					expectedRevenue: " 45 000,50 ",
				},
			});
			assert.strictEqual(goodLeadRes.statusCode, 200, goodLeadRes.body);
			const createdLead = JSON.parse(goodLeadRes.body);
			assert.ok(createdLead.expectedRevenue === "45000.50" || createdLead.expectedRevenue === "45000.5");
			assert.strictEqual(Number(createdLead.expectedRevenue), 45000.5);
		},
	);
});
