/**
 * batch109MarketingVoidedAndCronAnalytics6G.test.ts
 *
 * Real PG18 6G integration & regression tests for Batch109:
 * 1. marketing.ts (`/api/marketing/attribution`, `/api/marketing/romi`, `/api/marketing/online-booking/funnel`)
 *    and marketingCampaignCrudHandlers.ts (`/api/marketing/reports`):
 *    - Excludes voided/cancelled payments via `COALESCE(invoice_id, document_id)`
 *      (`invoice_id`-only voided, `document_id`-only cancelled, AND `invoice_id=voided` + `document_id=planId`).
 *    - Excludes sandbox patient, sandbox visit, sandbox invoice, and sandbox appointment rows.
 *    - Nets paired full refund (+300k refundedInPlace + -300k counter-entry -> 0),
 *      partial negative refund (-50k), unpaired refundedInPlace (+200k -> 0),
 *      standalone legacy positive refunded (+100k -> -100k),
 *      and explicit negative refund with `status='paid'` (-20k, excluded from totalPaidTransactions).
 *    - Enforces strict tenant isolation (foreign tenant B never leaks).
 * 2. cronAnalyticsWorker.ts (`runBiAnalyticsAggregation`):
 *    - Computes Cohort LTV & Doctor Profitability from signed net `payments` flow (not `patient_invoices WHERE status='paid'`).
 *    - Attributes `invoice_id`-only payments (with `visit_id = NULL`) to doctor via `patient_invoices`.
 *    - Excludes voided/cancelled invoices and sandbox patients/visits/invoices/appointments (incl. chair utilization).
 *    - Passes strictly under transaction-local `NOSUPERUSER NOBYPASSRLS` role (`FORCE RLS` active).
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { endPool } from "../../db/client.js";
import {
	appointments,
	biAnalyticsSnapshots,
	chairs,
	clinics,
	crmLeads,
	organizations,
	patientInvoices,
	patients,
	payments,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { registerMarketingRoutes } from "../../routes/marketing.js";
import { runBiAnalyticsAggregation } from "../../scripts/cronAnalyticsWorker.js";
import { authTokenSecret } from "../../security/authSecret.js";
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
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch109-${crypto.randomUUID()}`;
const ORG_MKT_ID = fixtureUuid(NS, 1);
const ORG_CRON_ID = fixtureUuid(NS, 2);
const ORG_RLS_B_ID = fixtureUuid(NS, 3);
const ALL_ORGS = [ORG_MKT_ID, ORG_CRON_ID, ORG_RLS_B_ID] as const;

const TODAY_MIDDAY = new Date(Date.now() - 10 * 60_000);
const TODAY_YMD = new Intl.DateTimeFormat("en-CA", {
	timeZone: "Europe/Moscow",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
}).format(TODAY_MIDDAY);
const MONTH_KEY = TODAY_YMD.slice(0, 7);

describe("Batch109: Marketing COALESCE/Sandbox/Refunds + cronAnalyticsWorker Payments Flow (PG18 + 6G)", () => {
	let app: FastifyInstance;
	const createdUsers: Array<{ userId: string; orgId: string }> = [];

	before(async () => {
		await purgeFixtureOrganizations([...ALL_ORGS]);
		app = await createIdempotentTenantTestApp();
		await registerMarketingRoutes(app);
		await app.ready();
	});

	after(async () => {
		for (const u of createdUsers) invalidateStaffSessionCache(u.userId, u.orgId);
		await app.close();
		await purgeFixtureOrganizations([...ALL_ORGS]);
		await endPool();
	});

	test("1. All 4 marketing endpoints exclude voided/cancelled COALESCE(invoice_id, document_id), sandbox entities, and net all refund shapes", async () => {
		const clinicId = fixtureUuid(NS, 10);
		const ownerId = fixtureUuid(NS, 11);
		const patOnlineId = fixtureUuid(NS, 12);
		const patSandboxId = fixtureUuid(NS, 13);
		const visitRealId = fixtureUuid(NS, 14);
		const visitSandboxId = fixtureUuid(NS, 15);
		const voidInvId = fixtureUuid(NS, 16);
		const cancelDocInvId = fixtureUuid(NS, 17);
		const sandboxInvId = fixtureUuid(NS, 18);
		const planId = fixtureUuid(NS, 19);
		const pairedOrigId = fixtureUuid(NS, 20);
		const orgBClinicId = fixtureUuid(NS, 40);
		const orgBPatId = fixtureUuid(NS, 41);

		// Expected net revenue = 500_000 (paid)
		//   + (300_000 refundedInPlace - 300_000 counter-entry paired = 0)
		//   - 50_000 (partial negative refund)
		//   + 0 (unpaired refundedInPlace +200_000)
		//   - 100_000 (standalone legacy positive status='refunded')
		//   - 20_000 (explicit negative refund with status='paid' -> NOT counted in totalPaidTransactions!)
		//   = 330_000 kop (3 300 RUB); totalPaidTransactions = 1
		await withFixtureTenant(ORG_MKT_ID, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_MKT_ID, name: "B109 Marketing Org" });
			await tx.insert(clinics).values({
				id: clinicId,
				organizationId: ORG_MKT_ID,
				name: "B109 Филиал",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: ownerId,
				organizationId: ORG_MKT_ID,
				fullName: "Владелец B109",
				email: `owner-${crypto.randomUUID().slice(0, 6)}@b109.local`,
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values([
				{
					id: patOnlineId,
					organizationId: ORG_MKT_ID,
					fullName: "Онлайн Пациент B109",
					phone: "+79175551122",
					createdAt: TODAY_MIDDAY,
					isTrainingSandbox: false,
					administrativeProfile: { leadSource: "yandex_maps", utmSource: "yandex_maps" },
				},
				{
					id: patSandboxId,
					organizationId: ORG_MKT_ID,
					fullName: "Учебный Пациент B109",
					phone: "+79175559999",
					createdAt: TODAY_MIDDAY,
					isTrainingSandbox: true,
					administrativeProfile: { leadSource: "yandex_maps", utmSource: "yandex_maps" },
				},
			]);
			await tx.insert(crmLeads).values({
				id: fixtureUuid(NS, 21),
				organizationId: ORG_MKT_ID,
				patientId: patOnlineId,
				patientName: "Онлайн Пациент B109",
				phone: "+79175551122",
				source: "yandex_maps",
				status: "consult_booked",
				createdAt: TODAY_MIDDAY,
			});
			await tx.insert(appointments).values([
				{
					id: fixtureUuid(NS, 22),
					organizationId: ORG_MKT_ID,
					patientId: patOnlineId,
					startsAt: TODAY_MIDDAY,
					endsAt: new Date(TODAY_MIDDAY.getTime() + 30 * 60_000),
					status: "completed",
					isTrainingSandbox: false,
				},
				// Sandbox no_show appointment MUST be excluded from noShowCount!
				{
					id: fixtureUuid(NS, 23),
					organizationId: ORG_MKT_ID,
					patientId: patOnlineId,
					startsAt: new Date(TODAY_MIDDAY.getTime() + 60 * 60_000),
					endsAt: new Date(TODAY_MIDDAY.getTime() + 90 * 60_000),
					status: "no_show",
					isTrainingSandbox: true,
				},
			]);
			await tx.insert(visits).values([
				{
					id: visitRealId,
					organizationId: ORG_MKT_ID,
					patientId: patOnlineId,
					status: "signed",
					signedAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					isTrainingSandbox: false,
				},
				{
					id: visitSandboxId,
					organizationId: ORG_MKT_ID,
					patientId: patOnlineId,
					status: "signed",
					signedAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					isTrainingSandbox: true,
				},
			]);
			await tx.insert(treatmentPlans).values({
				id: planId,
				organizationId: ORG_MKT_ID,
				patientId: patOnlineId,
				name: "План B109",
				status: "Approved",
				totalPriceKopecks: 444_000n,
				createdAt: TODAY_MIDDAY,
			});
			await tx.insert(patientInvoices).values([
				{
					id: voidInvId,
					organizationId: ORG_MKT_ID,
					clinicId,
					patientId: patOnlineId,
					totalPriceKopecks: 777_000n,
					status: "voided",
					isTrainingSandbox: false,
				},
				{
					id: cancelDocInvId,
					organizationId: ORG_MKT_ID,
					clinicId,
					patientId: patOnlineId,
					totalPriceKopecks: 666_000n,
					status: "cancelled",
					isTrainingSandbox: false,
				},
				{
					id: sandboxInvId,
					organizationId: ORG_MKT_ID,
					clinicId,
					patientId: patOnlineId,
					totalPriceKopecks: 999_000n,
					status: "paid",
					isTrainingSandbox: true,
				},
			]);
			await tx.insert(payments).values([
				{
					id: fixtureUuid(NS, 24),
					organizationId: ORG_MKT_ID,
					clinicId,
					patientId: patOnlineId,
					visitId: visitRealId,
					amountKopecks: 500_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				{
					id: pairedOrigId,
					organizationId: ORG_MKT_ID,
					clinicId,
					patientId: patOnlineId,
					visitId: visitRealId,
					amountKopecks: 300_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 25),
					organizationId: ORG_MKT_ID,
					clinicId,
					patientId: patOnlineId,
					visitId: visitRealId,
					parentPaymentId: pairedOrigId,
					amountKopecks: -300_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 26),
					organizationId: ORG_MKT_ID,
					clinicId,
					patientId: patOnlineId,
					visitId: visitRealId,
					amountKopecks: -50_000n,
					method: "card",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 27),
					organizationId: ORG_MKT_ID,
					clinicId,
					patientId: patOnlineId,
					visitId: visitRealId,
					amountKopecks: 200_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 28),
					organizationId: ORG_MKT_ID,
					clinicId,
					patientId: patOnlineId,
					visitId: visitRealId,
					amountKopecks: 100_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Explicit refund row still marked status='paid' -> net -20_000, NOT counted in totalPaidTransactions!
				{
					id: fixtureUuid(NS, 29),
					organizationId: ORG_MKT_ID,
					clinicId,
					patientId: patOnlineId,
					visitId: visitRealId,
					amountKopecks: -20_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
				// Voided via invoice_id ONLY -> MUST be excluded!
				{
					id: fixtureUuid(NS, 30),
					organizationId: ORG_MKT_ID,
					clinicId,
					patientId: patOnlineId,
					visitId: visitRealId,
					invoiceId: voidInvId,
					documentId: null,
					amountKopecks: 777_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Cancelled via document_id ONLY -> MUST be excluded!
				{
					id: fixtureUuid(NS, 31),
					organizationId: ORG_MKT_ID,
					clinicId,
					patientId: patOnlineId,
					visitId: visitRealId,
					invoiceId: null,
					documentId: cancelDocInvId,
					amountKopecks: 666_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Voided invoice_id paired with non-voided document_id (planId) -> MUST be excluded!
				{
					id: fixtureUuid(NS, 32),
					organizationId: ORG_MKT_ID,
					clinicId,
					patientId: patOnlineId,
					visitId: visitRealId,
					invoiceId: voidInvId,
					documentId: planId,
					amountKopecks: 444_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Sandbox patient payment -> MUST be excluded!
				{
					id: fixtureUuid(NS, 33),
					organizationId: ORG_MKT_ID,
					clinicId,
					patientId: patSandboxId,
					visitId: null,
					amountKopecks: 888_000n,
					method: "cash",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Sandbox visit payment -> MUST be excluded!
				{
					id: fixtureUuid(NS, 34),
					organizationId: ORG_MKT_ID,
					clinicId,
					patientId: patOnlineId,
					visitId: visitSandboxId,
					amountKopecks: 889_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Sandbox invoice payment -> MUST be excluded!
				{
					id: fixtureUuid(NS, 35),
					organizationId: ORG_MKT_ID,
					clinicId,
					patientId: patOnlineId,
					visitId: visitRealId,
					invoiceId: sandboxInvId,
					amountKopecks: 999_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
			]);
		});

		// Seed foreign tenant B to verify FORCE RLS isolation
		await withFixtureTenant(ORG_RLS_B_ID, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_RLS_B_ID, name: "B109 Foreign B" });
			await tx.insert(clinics).values({
				id: orgBClinicId,
				organizationId: ORG_RLS_B_ID,
				name: "B109 Филиал B",
				timezone: "Europe/Moscow",
			});
			await tx.insert(patients).values({
				id: orgBPatId,
				organizationId: ORG_RLS_B_ID,
				fullName: "Чужой Пациент B109",
				createdAt: TODAY_MIDDAY,
				isTrainingSandbox: false,
				administrativeProfile: { leadSource: "yandex_maps" },
			});
			await tx.insert(payments).values({
				id: fixtureUuid(NS, 42),
				organizationId: ORG_RLS_B_ID,
				clinicId: orgBClinicId,
				patientId: orgBPatId,
				amountKopecks: 9_999_000n,
				method: "cash",
				status: "paid",
				paidAt: TODAY_MIDDAY,
				createdAt: TODAY_MIDDAY,
				clientMutationId: generateUuidV7(),
			});
		});

		createdUsers.push({ userId: ownerId, orgId: ORG_MKT_ID });
		const clinicTok = signToken(
			{ organizationId: ORG_MKT_ID, type: "clinic" },
			authTokenSecret(),
			3600,
		);
		const staffSession = await issueStaffSession({
			organizationId: ORG_MKT_ID,
			user: { id: ownerId, role: "owner", fullName: "Владелец B109" },
		});
		const headers = {
			[CLINIC_TOKEN_HEADER]: clinicTok,
			[STAFF_TOKEN_HEADER]: staffSession.staffToken,
		};

		// 1a. GET /api/marketing/attribution
		const attrRes = await app.inject({
			method: "GET",
			url: "/api/marketing/attribution?period=year",
			headers,
		});
		assert.equal(attrRes.statusCode, 200, attrRes.body);
		const attr = attrRes.json() as {
			selfBookingChannels: Array<{ key: string; revenueKopecks: number; noShowCount: number }>;
			attributions: Array<{ patientId: string; totalPaidKopecks: number }>;
			summary: { totalOnlineRevenueKopecks: number };
		};
		assert.equal(attr.summary.totalOnlineRevenueKopecks, 330_000, "attribution totalOnlineRevenueKopecks");
		const yandexAttr = attr.selfBookingChannels.find((c) => c.key === "yandex_maps");
		assert.equal(yandexAttr?.revenueKopecks, 330_000, "attribution yandex_maps revenue");
		assert.equal(yandexAttr?.noShowCount, 0, "sandbox no_show appointment excluded");
		assert.equal(
			attr.attributions.some((a) => a.patientId === patSandboxId),
			false,
			"sandbox patient must not appear in attributions",
		);
		assert.equal(
			attr.attributions.some((a) => a.patientId === orgBPatId),
			false,
			"foreign tenant patient must not appear in attributions",
		);

		// 1b. GET /api/marketing/romi
		const romiRes = await app.inject({
			method: "GET",
			url: "/api/marketing/romi?period=year",
			headers,
		});
		assert.equal(romiRes.statusCode, 200, romiRes.body);
		const romi = romiRes.json() as {
			channels: Array<{ channelKey: string; revenueKopecks: number }>;
		};
		const yandexRomi = romi.channels.find((c) => c.channelKey === "yandex_maps");
		assert.equal(yandexRomi?.revenueKopecks, 330_000, "romi yandex_maps revenue");

		// 1c. GET /api/marketing/online-booking/funnel
		const funnelRes = await app.inject({
			method: "GET",
			url: "/api/marketing/online-booking/funnel?period=year",
			headers,
		});
		assert.equal(funnelRes.statusCode, 200, funnelRes.body);
		const funnel = funnelRes.json() as { totalRevenueKopecks: number };
		assert.equal(funnel.totalRevenueKopecks, 330_000, "funnel totalRevenueKopecks");

		// 1d. GET /api/marketing/reports
		const repRes = await app.inject({
			method: "GET",
			url: "/api/marketing/reports",
			headers,
		});
		assert.equal(repRes.statusCode, 200, repRes.body);
		const rep = repRes.json() as { totalRevenueKopecks: number; totalPaidTransactions: number };
		assert.equal(rep.totalRevenueKopecks, 330_000, "reports totalRevenueKopecks");
		assert.equal(
			rep.totalPaidTransactions,
			1,
			"reports totalPaidTransactions must exclude status='paid' explicit refund row",
		);
	});

	test("2. cronAnalyticsWorker.runBiAnalyticsAggregation uses signed net payments flow, COALESCE(invoice_id, document_id), excludes sandbox/voided, and enforces FORCE RLS", async () => {
		const clinicId = fixtureUuid(NS, 100);
		const chairId = fixtureUuid(NS, 101);
		const docId = fixtureUuid(NS, 102);
		const patRealId = fixtureUuid(NS, 103);
		const patSandboxId = fixtureUuid(NS, 104);
		const apptRealId = fixtureUuid(NS, 105);
		const apptSandboxId = fixtureUuid(NS, 106);
		const visitRealId = fixtureUuid(NS, 107);
		const visitSandboxId = fixtureUuid(NS, 108);
		const activeAutoInvId = fixtureUuid(NS, 109);
		const voidInvId = fixtureUuid(NS, 110);
		const cancelDocInvId = fixtureUuid(NS, 111);
		const sandboxInvId = fixtureUuid(NS, 112);
		const pairedOrigId = fixtureUuid(NS, 113);

		// Expected net revenue = 420_000 (invoice_id-only, visit_id=NULL -> attributed to docId!)
		//   + 80_000 (direct visit payment, NO paid invoice!)
		//   + (300_000 refundedInPlace - 300_000 paired counter-entry = 0)
		//   - 50_000 (partial negative refund)
		//   + 0 (unpaired refundedInPlace +200_000)
		//   - 100_000 (standalone legacy positive refunded)
		//   = 350_000 kop = 3 500 RUB!
		await withFixtureTenant(ORG_CRON_ID, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_CRON_ID, name: "B109 Cron Org" });
			await tx.insert(clinics).values({
				id: clinicId,
				organizationId: ORG_CRON_ID,
				name: "B109 Крон Филиал",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: chairId,
				organizationId: ORG_CRON_ID,
				clinicId,
				name: "Кресло 1 B109",
			});
			await tx.insert(users).values({
				id: docId,
				organizationId: ORG_CRON_ID,
				fullName: "Врач Крон B109",
				email: `doc-cron-${crypto.randomUUID().slice(0, 6)}@b109.local`,
				role: "doctor",
				isActive: true,
			});
			await tx.insert(patients).values([
				{
					id: patRealId,
					organizationId: ORG_CRON_ID,
					fullName: "Пациент Крон Реал",
					createdAt: TODAY_MIDDAY,
					isTrainingSandbox: false,
				},
				{
					id: patSandboxId,
					organizationId: ORG_CRON_ID,
					fullName: "Пациент Крон Песочница",
					createdAt: TODAY_MIDDAY,
					isTrainingSandbox: true,
				},
			]);
			await tx.insert(appointments).values([
				{
					id: apptRealId,
					organizationId: ORG_CRON_ID,
					patientId: patRealId,
					doctorUserId: docId,
					chairId,
					startsAt: TODAY_MIDDAY,
					endsAt: new Date(TODAY_MIDDAY.getTime() + 45 * 60_000),
					status: "completed",
					isTrainingSandbox: false,
				},
				{
					id: apptSandboxId,
					organizationId: ORG_CRON_ID,
					patientId: patSandboxId,
					doctorUserId: docId,
					chairId,
					startsAt: new Date(TODAY_MIDDAY.getTime() + 60 * 60_000),
					endsAt: new Date(TODAY_MIDDAY.getTime() + 90 * 60_000),
					status: "planned",
					isTrainingSandbox: true,
				},
			]);
			await tx.insert(visits).values([
				{
					id: visitRealId,
					organizationId: ORG_CRON_ID,
					patientId: patRealId,
					appointmentId: apptRealId,
					status: "signed",
					signedAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					isTrainingSandbox: false,
				},
				{
					id: visitSandboxId,
					organizationId: ORG_CRON_ID,
					patientId: patRealId,
					appointmentId: apptRealId,
					status: "signed",
					signedAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					isTrainingSandbox: true,
				},
			]);
			await tx.insert(patientInvoices).values([
				// Active partially_paid invoice (NOT status='paid'!) — proves worker reads payments, not invoices
				{
					id: activeAutoInvId,
					organizationId: ORG_CRON_ID,
					clinicId,
					patientId: patRealId,
					visitId: visitRealId,
					totalPriceKopecks: 500_000n,
					status: "partially_paid",
					isTrainingSandbox: false,
				},
				{
					id: voidInvId,
					organizationId: ORG_CRON_ID,
					clinicId,
					patientId: patRealId,
					visitId: visitRealId,
					totalPriceKopecks: 777_000n,
					status: "voided",
					isTrainingSandbox: false,
				},
				{
					id: cancelDocInvId,
					organizationId: ORG_CRON_ID,
					clinicId,
					patientId: patRealId,
					visitId: visitRealId,
					totalPriceKopecks: 666_000n,
					status: "cancelled",
					isTrainingSandbox: false,
				},
				{
					id: sandboxInvId,
					organizationId: ORG_CRON_ID,
					clinicId,
					patientId: patRealId,
					visitId: visitRealId,
					totalPriceKopecks: 999_000n,
					status: "paid",
					isTrainingSandbox: true,
				},
			]);
			await tx.insert(payments).values([
				// Autonomous invoice_id-only payment (visit_id=NULL -> resolved via patient_invoices.visit_id to docId!)
				{
					id: fixtureUuid(NS, 120),
					organizationId: ORG_CRON_ID,
					clinicId,
					patientId: patRealId,
					visitId: null,
					invoiceId: activeAutoInvId,
					documentId: null,
					amountKopecks: 420_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Direct visit payment without paid invoice
				{
					id: fixtureUuid(NS, 121),
					organizationId: ORG_CRON_ID,
					clinicId,
					patientId: patRealId,
					visitId: visitRealId,
					invoiceId: null,
					documentId: null,
					amountKopecks: 80_000n,
					method: "cash",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				{
					id: pairedOrigId,
					organizationId: ORG_CRON_ID,
					clinicId,
					patientId: patRealId,
					visitId: visitRealId,
					amountKopecks: 300_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 122),
					organizationId: ORG_CRON_ID,
					clinicId,
					patientId: patRealId,
					visitId: visitRealId,
					parentPaymentId: pairedOrigId,
					amountKopecks: -300_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 123),
					organizationId: ORG_CRON_ID,
					clinicId,
					patientId: patRealId,
					visitId: visitRealId,
					amountKopecks: -50_000n,
					method: "card",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 124),
					organizationId: ORG_CRON_ID,
					clinicId,
					patientId: patRealId,
					visitId: visitRealId,
					amountKopecks: 200_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 125),
					organizationId: ORG_CRON_ID,
					clinicId,
					patientId: patRealId,
					visitId: visitRealId,
					amountKopecks: 100_000n,
					method: "cash",
					status: "refunded",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Voided via invoice_id ONLY -> excluded!
				{
					id: fixtureUuid(NS, 126),
					organizationId: ORG_CRON_ID,
					clinicId,
					patientId: patRealId,
					visitId: visitRealId,
					invoiceId: voidInvId,
					documentId: null,
					amountKopecks: 777_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Cancelled via document_id ONLY -> excluded!
				{
					id: fixtureUuid(NS, 127),
					organizationId: ORG_CRON_ID,
					clinicId,
					patientId: patRealId,
					visitId: visitRealId,
					invoiceId: null,
					documentId: cancelDocInvId,
					amountKopecks: 666_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Sandbox patient payment -> excluded!
				{
					id: fixtureUuid(NS, 128),
					organizationId: ORG_CRON_ID,
					clinicId,
					patientId: patSandboxId,
					visitId: null,
					amountKopecks: 555_000n,
					method: "cash",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Sandbox visit payment -> excluded!
				{
					id: fixtureUuid(NS, 129),
					organizationId: ORG_CRON_ID,
					clinicId,
					patientId: patRealId,
					visitId: visitSandboxId,
					amountKopecks: 888_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
				// Sandbox invoice payment -> excluded!
				{
					id: fixtureUuid(NS, 130),
					organizationId: ORG_CRON_ID,
					clinicId,
					patientId: patRealId,
					visitId: visitRealId,
					invoiceId: sandboxInvId,
					amountKopecks: 999_000n,
					method: "card",
					status: "paid",
					paidAt: TODAY_MIDDAY,
					createdAt: TODAY_MIDDAY,
					clientMutationId: generateUuidV7(),
				},
			]);
		});

		// Execute strictly under NOSUPERUSER NOBYPASSRLS FORCE RLS role!
		const snap = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_CRON_ID,
				insertTables: ["bi_analytics_snapshots"],
			},
			async (tx) => {
				await runBiAnalyticsAggregation(ORG_CRON_ID, tx);
				const [row] = await tx
					.select()
					.from(biAnalyticsSnapshots)
					.where(eq(biAnalyticsSnapshots.organizationId, ORG_CRON_ID))
					.orderBy(desc(biAnalyticsSnapshots.snapshotDate))
					.limit(1);
				const explainRes = await tx.execute<{ "QUERY PLAN": string }>(sql`
					EXPLAIN (FORMAT TEXT)
					SELECT coalesce(sum("payments".amount_kopecks), 0)::bigint
					FROM payments "payments"
					WHERE "payments".organization_id = ${ORG_CRON_ID}
						AND "payments".status IN ('paid', 'refunded')
						AND (
							coalesce("payments".invoice_id, "payments".document_id) IS NULL
							OR NOT EXISTS (
								SELECT 1 FROM patient_invoices pi
								WHERE pi.id = coalesce("payments".invoice_id, "payments".document_id)
									AND pi.organization_id = ${ORG_CRON_ID}
									AND pi.status IN ('voided', 'cancelled')
							)
						)
				`);
				return { row, explainLines: explainRes.rows.map((r) => r["QUERY PLAN"]) };
			},
		);

		assert.ok(snap.row, "bi_analytics_snapshots row must be written under FORCE RLS");

		const cohorts = snap.row.cohortLtvJson as Array<{
			cohort: string;
			"Month 1": number;
			"Month 12": number;
		}>;
		assert.equal(cohorts.length, 1, JSON.stringify(cohorts));
		assert.equal(cohorts[0]?.cohort, MONTH_KEY);
		assert.equal(cohorts[0]?.["Month 1"], 3500, `cohort Month 1 expected 3500, got ${JSON.stringify(cohorts)}`);
		assert.equal(cohorts[0]?.["Month 12"], 3500, `cohort Month 12 expected 3500, got ${JSON.stringify(cohorts)}`);

		const chairUtil = snap.row.chairUtilizationJson as Array<{ name: string; value: number }>;
		assert.equal(chairUtil.length, 1);
		assert.equal(chairUtil[0]?.value, 1, "sandbox appointment must not inflate chair utilization");

		const docs = snap.row.doctorProfitabilityJson as Array<{
			name: string;
			revenue: number;
			margin: number | null;
			completionRate: number | null;
		}>;
		assert.equal(docs.length, 1, JSON.stringify(docs));
		assert.equal(docs[0]?.name, "Врач Крон B109");
		assert.equal(docs[0]?.revenue, 3500, `doctor revenue expected 3500, got ${JSON.stringify(docs)}`);
		assert.equal(docs[0]?.margin, null);
		assert.equal(docs[0]?.completionRate, 100, "sandbox planned appointment must not dilute completionRate");

		assert.ok(snap.explainLines.length > 0);
		assert.ok(snap.explainLines.some((l) => l.includes("patient_invoices")));
	});
});
