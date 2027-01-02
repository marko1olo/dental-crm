import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	appointments,
	chairs,
	clinics,
	doctorCommissions,
	fiscalReceiptQueue,
	inventoryItems,
	inventoryTransactions,
	organizations,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	treatmentItems,
	treatmentPlans,
	users,
	visits,
} from "../db/schema.js";
import { registerCommerceMlRoutes } from "../routes/commerceMl.js";
import { computeDoctorTodayEarningsInTx } from "../routes/doctorPortal/todaySummaryQuery.js";
import { treatmentPlanRoutes } from "../routes/treatmentPlanRoutes.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CommerceMlService } from "../services/finance/commerceMlService.js";
import { FiscalQueueRetryWorker } from "../services/hardware/queueModules/fiscalQueueWorker.js";
import {
	appointmentFunnel,
	assistantPayrollReport,
	chairLoad,
	doctorPerformance,
	financialExecutiveSummary,
	patientFlow,
	receivables,
	revenueTimeline,
	serviceSales,
} from "../services/reports/managerReports.js";
import { buildFinancialTimeseries } from "../services/reports/managerReports/financialTimeseriesBuilder.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import {
	closeAllTenantTestApps,
	createIdempotentTenantTestApp,
} from "./support/tenantTestApp.js";

const NS = "waveS2aSandboxTailsIsolation";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 3);
const DOCTOR_ID = fixtureUuid(NS, 4);
const ASSISTANT_ID = fixtureUuid(NS, 5);
const CHAIR_ID = fixtureUuid(NS, 6);
const SERVICE_ID = fixtureUuid(NS, 7);
const INV_ITEM_ID = fixtureUuid(NS, 8);

const LIVE_PATIENT_ID = fixtureUuid(NS, 20);
const LIVE_APPT_ID = fixtureUuid(NS, 21);
const LIVE_PLANNED_APPT_ID = fixtureUuid(NS, 22);
const LIVE_VISIT_ID = fixtureUuid(NS, 23);
const LIVE_PLAN_ID = fixtureUuid(NS, 24);
const LIVE_INVOICE_ID = fixtureUuid(NS, 25);
const LIVE_PAYMENT_ID = fixtureUuid(NS, 26);
const LIVE_QUEUE_ID = fixtureUuid(NS, 27);

const SB_PATIENT_ID = fixtureUuid(NS, 40);
const SB_APPT_ID = fixtureUuid(NS, 41);
const SB_PLANNED_APPT_ID = fixtureUuid(NS, 42);
const SB_VISIT_ID = fixtureUuid(NS, 43);
const SB_PLAN_ID = fixtureUuid(NS, 44);
const SB_INVOICE_ID = fixtureUuid(NS, 45);
const SB_PAYMENT_ID = fixtureUuid(NS, 46);
const SB_QUEUE_LINKED_ID = fixtureUuid(NS, 47);
const SB_QUEUE_FLAG_ID = fixtureUuid(NS, 48);

function buildValidReceiptPayload(totalKopecks: number, title: string, isSandbox: boolean) {
	return {
		operationType: "income",
		cashierFullName: "Кассир Изоляции",
		totalKopecks,
		cashKopecks: 0,
		electronicCardKopecks: totalKopecks,
		sbpKopecks: 0,
		prepaidKopecks: 0,
		creditKopecks: 0,
		taxationSystem: "usn_income",
		...(isSandbox ? { isTrainingSandbox: true, patientId: SB_PATIENT_ID } : { patientId: LIVE_PATIENT_ID }),
		items: [
			{
				name: title,
				priceKopecks: totalKopecks,
				quantity: 1,
				amountKopecks: totalKopecks,
				subject: "service",
				method: "full_payment",
				vatRate: "vat_none",
				measure: "piece",
			},
		],
	};
}

describe("Wave S2-A Sandbox Tails Isolation (PG18: managerReports, doctorPortal, fiscalQueueWorker, commerceMl, pipeline)", () => {
	let app: FastifyInstance;
	let clinicToken: string;
	let staffToken: string;
	let prevKktModel: string | undefined;
	let prevForceOffline: string | undefined;
	const dayIso = "2026-12-02";
	const liveAt = new Date(`${dayIso}T09:00:00.000Z`);
	const liveEndAt = new Date(`${dayIso}T09:30:00.000Z`);
	const plannedAt = new Date(`${dayIso}T11:00:00.000Z`);
	const plannedEndAt = new Date(`${dayIso}T11:30:00.000Z`);
	const sbAt = new Date(`${dayIso}T13:00:00.000Z`);
	const sbEndAt = new Date(`${dayIso}T14:30:00.000Z`);
	const sbPlannedAt = new Date(`${dayIso}T15:00:00.000Z`);
	const sbPlannedEndAt = new Date(`${dayIso}T15:30:00.000Z`);
	const periodFrom = new Date(`${dayIso}T00:00:00.000Z`);
	const periodTo = new Date(`${dayIso}T23:59:59.999Z`);

	before(async () => {
		process.env.NODE_ENV = "test";
		prevKktModel = process.env.KKT_MODEL;
		prevForceOffline = process.env.KKM_FORCE_OFFLINE;
		process.env.KKT_MODEL = "emulator";
		delete process.env.KKM_FORCE_OFFLINE;
		process.env.AUTH_TOKEN_SECRET =
			process.env.AUTH_TOKEN_SECRET || "wave-s2a-tails-secret-32chars-minimum!!";

		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Хвостов Изоляции",
				inn: "7707083893",
				kpp: "770701001",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Главный филиал",
				timezone: "UTC",
			});
			await tx.insert(chairs).values({
				id: CHAIR_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				name: "Кресло 1",
				isActive: true,
			});
			await tx.insert(users).values([
				{
					id: OWNER_ID,
					organizationId: ORG_ID,
					fullName: "Владелец Изоляции",
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Боевой",
					role: "doctor",
					isActive: true,
				},
				{
					id: ASSISTANT_ID,
					organizationId: ORG_ID,
					fullName: "Ассистент Только-В-Песочнице",
					role: "assistant",
					isActive: true,
				},
			]);
			await tx.insert(doctorCommissions).values({
				organizationId: ORG_ID,
				userId: DOCTOR_ID,
				doctorId: DOCTOR_ID,
				commissionPercent: "30",
				commissionPct: "30",
				isActive: true,
				effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
			});
			await tx.insert(serviceCatalogItems).values({
				id: SERVICE_ID,
				organizationId: ORG_ID,
				code: "A16.07.002",
				order804nCode: "A16.07.002",
				title: "Боевая терапия кариеса",
				basePriceKopecks: 250_000n,
				priceKopecks: 250_000n,
				category: "therapy",
			});
			await tx.insert(inventoryItems).values({
				id: INV_ITEM_ID,
				organizationId: ORG_ID,
				name: "Композит светового отверждения",
				sku: "COMP-01",
				unit: "шт",
				currentQty: "10.000",
				unitCostKopecks: 50_000n,
				pricePerUnitKopecks: 50_000n,
			});

			// Live patient + clinical + financial chain
			await tx.insert(patients).values([
				{
					id: LIVE_PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Живой Пациент Клиники",
					phone: "+79991112233",
					isTrainingSandbox: false,
				},
				{
					id: SB_PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Учебный Пациент Песочницы",
					phone: "+79990009999",
					isTrainingSandbox: true,
				},
			]);

			await tx.insert(treatmentPlans).values([
				{
					id: LIVE_PLAN_ID,
					organizationId: ORG_ID,
					patientId: LIVE_PATIENT_ID,
					doctorId: DOCTOR_ID,
					name: "Боевой план лечения",
					title: "Боевой план лечения",
					status: "Approved",
					totalPrice: "5000.00",
					totalPriceKopecks: 500_000n,
					planDiscountKopecks: 0n,
				},
				{
					id: SB_PLAN_ID,
					organizationId: ORG_ID,
					patientId: SB_PATIENT_ID,
					doctorId: DOCTOR_ID,
					name: "Учебный план песочницы",
					title: "Учебный план песочницы",
					status: "Approved",
					totalPrice: "8880.00",
					totalPriceKopecks: 888_000n,
					planDiscountKopecks: 0n,
				},
			]);

			await tx.insert(appointments).values([
				{
					id: LIVE_APPT_ID,
					organizationId: ORG_ID,
					patientId: LIVE_PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "completed",
					startsAt: liveAt,
					endsAt: liveEndAt,
					isTrainingSandbox: false,
				},
				{
					id: LIVE_PLANNED_APPT_ID,
					organizationId: ORG_ID,
					patientId: LIVE_PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					treatmentPlanId: LIVE_PLAN_ID,
					status: "planned",
					startsAt: plannedAt,
					endsAt: plannedEndAt,
					isTrainingSandbox: false,
				},
				{
					id: SB_APPT_ID,
					organizationId: ORG_ID,
					patientId: SB_PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					assistantUserId: ASSISTANT_ID,
					chairId: CHAIR_ID,
					status: "completed",
					startsAt: sbAt,
					endsAt: sbEndAt,
					isTrainingSandbox: true,
				},
				{
					id: SB_PLANNED_APPT_ID,
					organizationId: ORG_ID,
					patientId: SB_PATIENT_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					treatmentPlanId: SB_PLAN_ID,
					status: "planned",
					startsAt: sbPlannedAt,
					endsAt: sbPlannedEndAt,
					isTrainingSandbox: true,
				},
			]);

			await tx.insert(visits).values([
				{
					id: LIVE_VISIT_ID,
					organizationId: ORG_ID,
					patientId: LIVE_PATIENT_ID,
					appointmentId: LIVE_APPT_ID,
					status: "signed",
					signedAt: liveEndAt,
					createdAt: liveAt,
					isTrainingSandbox: false,
				},
				{
					id: SB_VISIT_ID,
					organizationId: ORG_ID,
					patientId: SB_PATIENT_ID,
					appointmentId: SB_APPT_ID,
					status: "signed",
					signedAt: sbEndAt,
					createdAt: sbAt,
					isTrainingSandbox: true,
				},
			]);

			await tx.insert(patientInvoices).values([
				{
					id: LIVE_INVOICE_ID,
					organizationId: ORG_ID,
					patientId: LIVE_PATIENT_ID,
					visitId: LIVE_VISIT_ID,
					totalPriceKopecks: 250_000n,
					status: "paid",
					createdAt: liveEndAt,
					paidAt: liveEndAt,
					isTrainingSandbox: false,
				},
				{
					id: SB_INVOICE_ID,
					organizationId: ORG_ID,
					patientId: SB_PATIENT_ID,
					visitId: SB_VISIT_ID,
					totalPriceKopecks: 999_000n,
					status: "paid",
					createdAt: sbEndAt,
					paidAt: sbEndAt,
					isTrainingSandbox: true,
				},
			]);

			await tx.insert(treatmentItems).values([
				{
					organizationId: ORG_ID,
					patientId: LIVE_PATIENT_ID,
					visitId: LIVE_VISIT_ID,
					serviceId: SERVICE_ID,
					title: "Боевое лечение кариеса",
					quantity: "1",
					unitPriceKopecks: 250_000n,
					priceKopecks: 250_000n,
					discountKopecks: 0n,
					plannedDoctorUserId: DOCTOR_ID,
					status: "completed",
				},
				{
					organizationId: ORG_ID,
					patientId: LIVE_PATIENT_ID,
					visitId: LIVE_VISIT_ID,
					serviceId: SERVICE_ID,
					title: "Боевая доп. диагностика (в долг)",
					quantity: "1",
					unitPriceKopecks: 100_000n,
					priceKopecks: 100_000n,
					discountKopecks: 0n,
					plannedDoctorUserId: DOCTOR_ID,
					status: "approved",
				},
				{
					organizationId: ORG_ID,
					patientId: SB_PATIENT_ID,
					visitId: SB_VISIT_ID,
					serviceId: SERVICE_ID,
					title: "Учебная процедура песочницы",
					quantity: "1",
					unitPriceKopecks: 999_000n,
					priceKopecks: 999_000n,
					discountKopecks: 0n,
					plannedDoctorUserId: DOCTOR_ID,
					status: "completed",
				},
			]);

			await tx.insert(payments).values([
				{
					id: LIVE_PAYMENT_ID,
					organizationId: ORG_ID,
					patientId: LIVE_PATIENT_ID,
					visitId: LIVE_VISIT_ID,
					documentId: LIVE_INVOICE_ID,
					invoiceId: LIVE_INVOICE_ID,
					amountKopecks: 250_000n,
					method: "card",
					status: "paid",
					paidAt: liveEndAt,
					createdAt: liveEndAt,
				},
				{
					id: SB_PAYMENT_ID,
					organizationId: ORG_ID,
					patientId: SB_PATIENT_ID,
					visitId: SB_VISIT_ID,
					documentId: SB_INVOICE_ID,
					invoiceId: SB_INVOICE_ID,
					amountKopecks: 999_000n,
					method: "card",
					status: "paid",
					paidAt: sbEndAt,
					createdAt: sbEndAt,
				},
			]);

			await tx.insert(inventoryTransactions).values([
				{
					organizationId: ORG_ID,
					itemId: INV_ITEM_ID,
					inventoryItemId: INV_ITEM_ID,
					visitId: LIVE_VISIT_ID,
					transactionType: "usage",
					qty: "1.000",
					quantityChanged: "-1.000",
					unitCostKopecks: 50_000n,
					notes: "Живое списание",
					createdAt: liveEndAt,
				},
				{
					organizationId: ORG_ID,
					itemId: INV_ITEM_ID,
					inventoryItemId: INV_ITEM_ID,
					visitId: SB_VISIT_ID,
					transactionType: "usage",
					qty: "9.000",
					quantityChanged: "-9.000",
					unitCostKopecks: 111_000n,
					notes: "Учебное списание песочницы",
					createdAt: sbEndAt,
				},
			]);

			await tx.insert(fiscalReceiptQueue).values([
				{
					id: LIVE_QUEUE_ID,
					organizationId: ORG_ID,
					visitId: LIVE_VISIT_ID,
					paymentId: LIVE_PAYMENT_ID,
					receiptType: "income",
					status: "pending_print",
					retryCount: 0,
					payloadJson: buildValidReceiptPayload(250_000, "Боевое лечение кариеса", false),
				},
				{
					id: SB_QUEUE_LINKED_ID,
					organizationId: ORG_ID,
					visitId: SB_VISIT_ID,
					paymentId: SB_PAYMENT_ID,
					receiptType: "income",
					status: "pending_print",
					retryCount: 0,
					payloadJson: buildValidReceiptPayload(999_000, "Учебный чек (по визиту)", false),
				},
				{
					id: SB_QUEUE_FLAG_ID,
					organizationId: ORG_ID,
					visitId: null,
					paymentId: null,
					receiptType: "income",
					status: "pending_print",
					retryCount: 0,
					payloadJson: buildValidReceiptPayload(777_000, "Учебный чек (по флагу)", true),
				},
			]);
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID }, secret, 3600);
		staffToken = signToken(
			{ organizationId: ORG_ID, userId: OWNER_ID, role: "owner" },
			secret,
			3600,
		);

		app = await createIdempotentTenantTestApp();
		await registerCommerceMlRoutes(app);
		await app.register(treatmentPlanRoutes);
		await app.ready();
	});

	after(async () => {
		if (prevKktModel === undefined) {
			delete process.env.KKT_MODEL;
		} else {
			process.env.KKT_MODEL = prevKktModel;
		}
		if (prevForceOffline === undefined) {
			delete process.env.KKM_FORCE_OFFLINE;
		} else {
			process.env.KKM_FORCE_OFFLINE = prevForceOffline;
		}
		await closeAllTenantTestApps();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. managerReports exclude sandbox payments, invoices, appointments, visits, treatmentItems & patients", async () => {
		const scope = { organizationId: ORG_ID, from: periodFrom, to: periodTo, timeZone: "UTC" };

		const [
			execSummary,
			timeseriesRes,
			docPerf,
			revTimeline,
			flow,
			chairsRep,
			funnel,
			servicesRep,
			debtRep,
			astPayroll,
		] = await withFixtureTenant(ORG_ID, async (tx) =>
			Promise.all([
				financialExecutiveSummary(scope, tx),
				buildFinancialTimeseries(tx, {
					organizationId: ORG_ID,
					from: periodFrom,
					to: periodTo,
					timeZone: "UTC",
					granularity: "day",
				}),
				doctorPerformance(scope, tx),
				revenueTimeline(scope, "day", tx),
				patientFlow(scope, tx),
				chairLoad(scope, {}, tx),
				appointmentFunnel(scope, tx),
				serviceSales(scope, 50, tx),
				receivables(ORG_ID, { now: periodTo }, tx),
				assistantPayrollReport(scope, tx),
			]),
		);

		assert.equal(execSummary.totalRevenueKopecks, 250_000);
		assert.equal(execSummary.cashInflowKopecks, 250_000);
		assert.equal(execSummary.invoicesCount, 1);
		assert.equal(execSummary.totalInvoicedKopecks, 250_000);
		assert.equal(execSummary.averageCheckKopecks, 250_000);

		const dayBucket = timeseriesRes.timeseries.find((pt) => pt.bucketKey === dayIso);
		assert.ok(dayBucket, "Expected timeseries bucket for test day");
		assert.equal(dayBucket.revenueKopecks, 250_000);
		assert.equal(dayBucket.paymentsCount, 1);

		assert.equal(docPerf.rows.length, 1);
		assert.equal(docPerf.rows[0]?.doctorUserId, DOCTOR_ID);
		assert.equal(docPerf.rows[0]?.revenueKopecks, 250_000);
		assert.equal(docPerf.rows[0]?.appointmentsTotal, 2);
		assert.equal(docPerf.rows[0]?.appointmentsCompleted, 1);

		assert.equal(revTimeline.totalKopecks, 250_000);
		assert.equal(revTimeline.points[0]?.payingPatients, 1);

		assert.equal(flow.newTotal, 1);
		assert.equal(flow.returningTotal, 0);

		assert.equal(chairsRep.rows[0]?.appointments, 2);
		assert.equal(chairsRep.rows[0]?.bookedMinutes, 60);

		assert.equal(funnel.total, 2);
		assert.equal(funnel.byStatus.completed, 1);
		assert.equal(funnel.byStatus.planned, 1);

		assert.equal(servicesRep.plannedTotalKopecks, 350_000);
		assert.equal(servicesRep.rows.some((r) => r.title.includes("песочницы")), false);

		assert.equal(debtRep.rows.length, 1);
		assert.equal(debtRep.rows[0]?.patientId, LIVE_PATIENT_ID);
		assert.equal(debtRep.rows[0]?.debtRub, 1000);

		const astRow = astPayroll.rows.find((r) => r.assistantId === ASSISTANT_ID);
		assert.equal(astRow?.appointmentsAssisted ?? 0, 0);
		assert.equal(astRow?.shiftsCount ?? 0, 0);
	});

	it("2. doctorPortal todaySummaryQuery excludes sandbox completed visits & planned treatment plans", async () => {
		const res = await withFixtureTenant(ORG_ID, async (tx) =>
			computeDoctorTodayEarningsInTx({
				tx,
				organizationId: ORG_ID,
				doctorId: DOCTOR_ID,
				dateIso: dayIso,
				visitIdForDelta: LIVE_VISIT_ID,
			}),
		);

		// A61-09: todaySummaryQuery runs through calculateDoctorPeriodPayroll (1:1 with doctorMyEarningsHandler).
		// LIVE_VISIT_ID: billed 350_000 (250_000 + 100_000), paid 250_000 allocated proportionally across items
		// (item 1 paid=178_571 -> mat=35_714 -> net=142_857; item 2 paid=71_429 -> mat=14_286 -> net=57_143),
		// total netBase=200_000 (250_000 paid - 50_000 materials), 30% rounded per item = 42_857 + 17_142 = 59_999.
		// Sandbox visit (999_000) and sandbox plan (888_000) are strictly excluded.
		assert.equal(res.summary.grossTodayKopecks, 350_000);
		assert.equal(res.summary.earnedTodayKopecks, 59_999);
		assert.equal(res.summary.completedVisitsCount, 1);
		assert.equal(res.summary.plannedEarningsKopecks, 150_000);
		assert.equal(res.visitEarningsDeltaKopecks, 59_999);
	});

	it("3. FiscalQueueRetryWorker ignores sandbox items in retrySingleReceipt and flushOrganizationQueue", async () => {
		const blockedSingle = await FiscalQueueRetryWorker.retrySingleReceipt(
			ORG_ID,
			SB_QUEUE_LINKED_ID,
		);
		assert.equal(blockedSingle.success, false);
		assert.equal(blockedSingle.error, "QueueItemNotFound");
		assert.equal(blockedSingle.item, null);

		const flushRes = await FiscalQueueRetryWorker.flushOrganizationQueue(ORG_ID, undefined, {
			ignoreBackoff: true,
		});
		assert.equal(flushRes.totalProcessed, 1);
		assert.equal(flushRes.printedCount, 1);
		assert.equal(flushRes.failedCount, 0);

		const rows = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ id: fiscalReceiptQueue.id, status: fiscalReceiptQueue.status })
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.organizationId, ORG_ID)),
		);
		const byId = new Map(rows.map((r) => [r.id, r.status]));
		assert.equal(byId.get(LIVE_QUEUE_ID), "printed");
		assert.equal(byId.get(SB_QUEUE_LINKED_ID), "pending_print");
		assert.equal(byId.get(SB_QUEUE_FLAG_ID), "pending_print");
	});

	it("4. CommerceMlService and /api/v1/integrations/1c/commerceml/export exclude sandbox revenue, acts, payments & inventory writeoffs", async () => {
		const pkgRes = await CommerceMlService.buildCommerceMlPackage({
			organizationId: ORG_ID,
			startDateIso: dayIso,
			endDateIso: dayIso,
			includeRetailSales: true,
			includeMedicalActs: true,
			includeMaterials: true,
			includePayroll: false,
		});

		assert.equal(pkgRes.package.retailSalesDocument.totalRevenueKopecks, 250_000);
		assert.equal(pkgRes.package.retailSalesDocument.items.length, 1);
		assert.equal(pkgRes.package.retailSalesDocument.payments.length, 1);
		assert.equal(pkgRes.package.retailSalesDocument.payments[0]?.amountKopecks, 250_000);
		assert.equal(pkgRes.package.medicalActs.length, 1);
		assert.equal(pkgRes.package.medicalActs[0]?.patient.id, LIVE_PATIENT_ID);
		assert.equal(pkgRes.package.materialWriteoffDocument.totalCostKopecks, 50_000);
		assert.equal(pkgRes.package.materialWriteoffDocument.items.length, 1);
		assert.equal(pkgRes.package.materialWriteoffDocument.items[0]?.quantity, 1);

		const httpRes = await app.inject({
			method: "GET",
			url: `/api/v1/integrations/1c/commerceml/export?startDateIso=${dayIso}&endDateIso=${dayIso}&format=json`,
			headers: {
				authorization: `Bearer ${staffToken}`,
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": staffToken,
			},
		});
		assert.equal(httpRes.statusCode, 200, httpRes.body);
		const httpJson = z
			.object({
				success: z.boolean(),
				package: z.object({
					retailSalesDocument: z.object({ totalRevenueKopecks: z.number() }),
					medicalActs: z.array(z.object({ patient: z.object({ id: z.string() }) })),
					materialWriteoffDocument: z.object({ totalCostKopecks: z.number() }),
				}),
			})
			.parse(httpRes.json());
		assert.equal(httpJson.success, true);
		assert.equal(httpJson.package.retailSalesDocument.totalRevenueKopecks, 250_000);
		assert.equal(httpJson.package.medicalActs.length, 1);
		assert.equal(httpJson.package.medicalActs[0]?.patient.id, LIVE_PATIENT_ID);
		assert.equal(httpJson.package.materialWriteoffDocument.totalCostKopecks, 50_000);
	});

	it("5. GET /api/v1/treatment-plans/pipeline excludes sandbox treatment plans", async () => {
		const pipeRes = await app.inject({
			method: "GET",
			url: "/api/v1/treatment-plans/pipeline",
			headers: {
				authorization: `Bearer ${staffToken}`,
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": staffToken,
			},
		});
		assert.equal(pipeRes.statusCode, 200, pipeRes.body);
		const pipeJson = z
			.object({
				summary: z.object({
					counts: z.object({ total: z.number() }),
					totalsKopecks: z.object({ total: z.number() }),
					analytics: z.object({ totalPipelineKopecks: z.number() }),
				}),
			})
			.parse(pipeRes.json());
		assert.equal(pipeJson.summary.counts.total, 1);
		assert.equal(pipeJson.summary.totalsKopecks.total, 500_000);
		assert.equal(pipeJson.summary.analytics.totalPipelineKopecks, 500_000);
	});
});
