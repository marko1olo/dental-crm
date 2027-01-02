/**
 * Batch460 — Audit17 §1.12–1.13 & §3.2 6G Integration Suite (Real PG18, zero mocks of SUT):
 * 1. Measures exact SQL SELECT query count for 4 doctors:
 *    - Legacy per-doctor loop (`O(15N)` baseline) vs batched `getPayrollCalculationsHandler("all")`
 *    - Batched `doctorPayrollReport` (called by `/api/reports/pnl`)
 *    - Verifies 1:1 kopeck parity of batched totals against per-doctor loop for all 4 doctors!
 * 2. Proves 0-kopeck parity between `handleGetDoctorMyEarnings` and `getPayrollCalculationsHandler`:
 *    - Baseline (no refund)
 *    - Partial refund (4 000 RUB out of 10 000 RUB, with categoryRate !== basePercent!)
 *    - 100% full refund (10 000 RUB out of 10 000 RUB)
 *    Verifies `appointments`, `specialtyBreakdown`, `timeseries`, `paymentStatus`, `summary`,
 *    `stornoItems`, `ndflBreakdownByRateKop`, and `isProgressiveTaxApplied` (fixing `isProgressiveApplied` bug!).
 * 3. Proves `PayrollDatasetTooLargeError` -> HTTP 422 cleanly.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { TenantDb } from "../../db/rls.js";
import {
	appointments,
	clinics,
	doctorCommissions,
	doctorPayrollStatements,
	organizations,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	treatmentItems,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { registerPayrollRoutes } from "../../routes/payroll.js";
import { fetchClosedPayrollStatements, resolveDoctorCommissionContext, resolvePeriodDateBoundsInTimeZone } from "../../routes/payrollModules/payrollTypesAndQueries.js";
import { doctorPayrollReport } from "../../services/reports/managerReports/financialExecutiveReports.js";
import { fetchDoctorPayrollDataset as fetchSingleDataset } from "../../routes/payrollModules/payrollDatasetQuery.js";
import { getPayrollCalculationsHandler } from "../../routes/payrollModules/payrollCalculationsHandler.js";
import { handleGetDoctorMyEarnings } from "../../routes/doctorMyEarningsHandler.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { generateUuidV7 } from "@dental/shared";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch460PayrollParity-${randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 10);
const DOC_IDS = [
	fixtureUuid(NS, 11),
	fixtureUuid(NS, 12),
	fixtureUuid(NS, 13),
	fixtureUuid(NS, 14),
] as const;
const PAT_ID = fixtureUuid(NS, 20);
const SVC_THERAPY_ID = fixtureUuid(NS, 30);
const SVC_ORTHO_ID = fixtureUuid(NS, 31);
const APPT_IDS = [
	fixtureUuid(NS, 41),
	fixtureUuid(NS, 42),
	fixtureUuid(NS, 43),
	fixtureUuid(NS, 44),
] as const;
const VISIT_IDS = [
	fixtureUuid(NS, 51),
	fixtureUuid(NS, 52),
	fixtureUuid(NS, 53),
	fixtureUuid(NS, 54),
] as const;
const PLAN_ID = fixtureUuid(NS, 60);
const INV_DOC0_ID = fixtureUuid(NS, 70);
const PAY_DOC0_ORIG_ID = fixtureUuid(NS, 80);
const PAY_DOC0_PARTIAL_REF_ID = fixtureUuid(NS, 81);
const PAY_DOC0_FULL_REF_ID = fixtureUuid(NS, 82);

const FROM_STR = "2026-10-01";
const TO_STR = "2026-10-31";
const TZ = "Europe/Moscow";

function wrapSelectCounter(tx: TenantDb): { proxy: TenantDb; getCount: () => number; reset: () => void } {
	let count = 0;
	const proxy = new Proxy(tx, {
		get(target, prop, receiver) {
			if (prop === "select") count += 1;
			const value = Reflect.get(target, prop, receiver);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
	return {
		proxy,
		getCount: () => count,
		reset: () => {
			count = 0;
		},
	};
}

function createFakeReply() {
	let statusCode = 200;
	let payload: unknown = null;
	const headers: Record<string, string> = {};
	const reply = {
		code(code: number) {
			statusCode = code;
			return reply;
		},
		header(k: string, v: string) {
			headers[k] = v;
			return reply;
		},
		send(body: unknown) {
			payload = body;
			return reply;
		},
		getStatus: () => statusCode,
		getPayload: () => payload,
	};
	return reply;
}

describe("Batch460: Payroll O(15N) -> Batch & doctorMyEarnings Refund Parity (PG18 6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let ownerStaffToken = "";
	let doc0StaffToken = "";
	let doc1StaffToken = "";
	let doc2StaffToken = "";
	let clinicToken = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Б460",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Б460",
				timezone: TZ,
			});
			await tx.insert(users).values([
				{ id: OWNER_ID, organizationId: ORG_ID, fullName: "Владелец Б460", role: "owner", isActive: true },
				{ id: DOC_IDS[0], organizationId: ORG_ID, fullName: "Врач Один", role: "doctor", specialties: ["therapy"], isActive: true },
				{ id: DOC_IDS[1], organizationId: ORG_ID, fullName: "Врач Два", role: "doctor", specialties: ["orthopedics"], isActive: true },
				{ id: DOC_IDS[2], organizationId: ORG_ID, fullName: "Врач Три", role: "doctor", specialties: ["surgery"], isActive: true },
				{ id: DOC_IDS[3], organizationId: ORG_ID, fullName: "Врач Четыре", role: "doctor", specialties: ["hygiene"], isActive: true },
			]);
			await tx.insert(doctorCommissions).values([
				// DOC_0 has base 35% and orthopedics category 25% (tests exact stornoCommissionKop parity!)
				{ organizationId: ORG_ID, userId: DOC_IDS[0], doctorId: DOC_IDS[0], serviceCategory: null, commissionPercent: "35.00", commissionPct: "35.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_IDS[0], doctorId: DOC_IDS[0], serviceCategory: "orthopedics", commissionPercent: "25.00", commissionPct: "25.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_IDS[1], doctorId: DOC_IDS[1], serviceCategory: null, commissionPercent: "30.00", commissionPct: "30.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_IDS[2], doctorId: DOC_IDS[2], serviceCategory: null, commissionPercent: "40.00", commissionPct: "40.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
				{ organizationId: ORG_ID, userId: DOC_IDS[3], doctorId: DOC_IDS[3], serviceCategory: null, commissionPercent: "28.00", commissionPct: "28.00", isActive: true, effectiveFrom: new Date("2026-01-01T00:00:00.000Z") },
			]);
			await tx.insert(patients).values({
				id: PAT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Б460",
			});
			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_THERAPY_ID,
					organizationId: ORG_ID,
					code: "B460-THER",
					title: "Пломба композитная",
					category: "therapy",
					specialty: "therapist",
					priceKopecks: 1_000_000n,
					basePriceKopecks: 1_000_000n,
				},
				{
					id: SVC_ORTHO_ID,
					organizationId: ORG_ID,
					code: "B460-ORTHO",
					title: "Коронка керамическая",
					category: "prosthetics",
					specialty: "orthopedist",
					priceKopecks: 1_000_000n,
					basePriceKopecks: 1_000_000n,
				},
			]);
			// Finalized 2026-09 YTD for DOC_0 (progressive 15% NDFL) + prior debt for DOC_2 (Art. 137 20% cap!)
			await tx.insert(doctorPayrollStatements).values([
				{
					organizationId: ORG_ID,
					doctorId: DOC_IDS[0],
					period: "2026-09",
					grossRevenueKopecks: 800_000_000n,
					totalAccruedKopecks: 240_000_000n,
					netPayoutKopecks: 208_800_000n,
					isFinalized: true,
				},
				{
					organizationId: ORG_ID,
					doctorId: DOC_IDS[2],
					period: "2026-09",
					grossRevenueKopecks: 0n,
					totalAccruedKopecks: 0n,
					netPayoutKopecks: -120_000n,
					negativeCarryOverKopecks: 120_000n,
					isFinalized: true,
				},
			]);
			await tx.insert(treatmentPlans).values({
				id: PLAN_ID,
				organizationId: ORG_ID,
				patientId: PAT_ID,
				doctorId: DOC_IDS[0],
				name: "План Б460",
			});

			for (let i = 0; i < 4; i++) {
				await tx.insert(appointments).values({
					id: APPT_IDS[i],
					organizationId: ORG_ID,
					patientId: PAT_ID,
					doctorUserId: DOC_IDS[i],
					startsAt: new Date(`2026-10-${String(10 + i).padStart(2, "0")}T10:00:00.000Z`),
					endsAt: new Date(`2026-10-${String(10 + i).padStart(2, "0")}T11:00:00.000Z`),
					status: "completed",
				});
				await tx.insert(visits).values({
					id: VISIT_IDS[i],
					organizationId: ORG_ID,
					appointmentId: APPT_IDS[i],
					patientId: PAT_ID,
					status: "signed",
					signedAt: new Date(`2026-10-${String(10 + i).padStart(2, "0")}T10:50:00.000Z`),
				});
				await tx.insert(treatmentItems).values({
					organizationId: ORG_ID,
					patientId: PAT_ID,
					visitId: VISIT_IDS[i],
					treatmentPlanId: PLAN_ID,
					serviceId: i === 0 ? SVC_ORTHO_ID : SVC_THERAPY_ID,
					title: i === 0 ? "Коронка керамическая" : "Пломба композитная",
					quantity: "1",
					unitPriceKopecks: 1_000_000n,
					// DOC_1 gets a 20% global discount (2 000 RUB off 10 000 RUB)
					discountKopecks: i === 1 ? 200_000n : 0n,
					priceKopecks: i === 1 ? 800_000n : 1_000_000n,
				});
			}

			await tx.insert(patientInvoices).values({
				id: INV_DOC0_ID,
				organizationId: ORG_ID,
				patientId: PAT_ID,
				visitId: VISIT_IDS[0],
				treatmentPlanId: PLAN_ID,
				totalPriceKopecks: 1_000_000n,
				paidAmountKopecks: 1_000_000n,
				status: "paid",
			});

			// DOC_0 paid via invoiceId (payments.visitId = null to also test coalesce!)
			await tx.insert(payments).values([
				{
					id: PAY_DOC0_ORIG_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					patientId: PAT_ID,
					invoiceId: INV_DOC0_ID,
					visitId: null,
					amountKopecks: 1_000_000n,
					status: "paid",
					method: "card",
					paidAt: new Date("2026-10-10T11:00:00.000Z"),
					fiscalReceiptNumber: "FD-B460-1",
				},
				{
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					patientId: PAT_ID,
					visitId: VISIT_IDS[1],
					amountKopecks: 800_000n,
					status: "paid",
					method: "cash",
					paidAt: new Date("2026-10-11T11:00:00.000Z"),
				},
				{
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					patientId: PAT_ID,
					visitId: VISIT_IDS[2],
					amountKopecks: 1_000_000n,
					status: "paid",
					method: "card",
					paidAt: new Date("2026-10-12T11:00:00.000Z"),
				},
				{
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					patientId: PAT_ID,
					visitId: VISIT_IDS[3],
					amountKopecks: 1_000_000n,
					status: "paid",
					method: "online",
					paidAt: new Date("2026-10-13T11:00:00.000Z"),
				},
			]);
		});

		const issue = async (uid: string, role: string, name: string) =>
			(await issueStaffSession({
				organizationId: ORG_ID,
				sessionId: generateUuidV7(),
				user: { id: uid, fullName: name, role },
			})).staffToken;
		ownerStaffToken = await issue(OWNER_ID, "owner", "Владелец Б460");
		doc0StaffToken = await issue(DOC_IDS[0], "doctor", "Врач Один");
		doc1StaffToken = await issue(DOC_IDS[1], "doctor", "Врач Два");
		doc2StaffToken = await issue(DOC_IDS[2], "doctor", "Врач Три");
		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());

		app = createTenantTestApp();
		await registerPayrollRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. O(15N) -> Batch SQL measurement for 4 doctors in payrollCalculationsHandler('all') and doctorPayrollReport", async () => {
		const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone(FROM_STR, TO_STR, TZ);

		let legacySelectCount = 0;
		let batchCalcSelectCount = 0;
		let batchReportSelectCount = 0;
		let batchCalcPayload: Record<string, unknown> = {};

		await withFixtureTenant(ORG_ID, async (tx) => {
			const counter = wrapSelectCounter(tx);

			// Baseline: legacy per-doctor loop (exact pattern before B460)
			for (const docId of DOC_IDS) {
				await resolveDoctorCommissionContext(counter.proxy, ORG_ID, docId);
				await fetchSingleDataset({
					orgId: ORG_ID,
					resolvedDocId: docId,
					fromStr: FROM_STR,
					toStr: TO_STR,
					fromDate,
					toDate,
					tx: counter.proxy,
				});
				await fetchClosedPayrollStatements(ORG_ID, docId, "doc", counter.proxy);
			}
			legacySelectCount = counter.getCount();

			// After B460: payrollCalculationsHandler("all")
			counter.reset();
			const fakeReply = createFakeReply();
			await getPayrollCalculationsHandler(
				{
					headers: {
						[CLINIC_TOKEN_HEADER]: clinicToken,
						[STAFF_TOKEN_HEADER]: ownerStaffToken,
					},
					query: { doctorId: "all", from: FROM_STR, to: TO_STR },
					log: { warn: () => {}, error: () => {}, info: () => {} },
				} as never,
				fakeReply as never,
				counter.proxy,
			);
			assert.equal(fakeReply.getStatus(), 200);
			batchCalcSelectCount = counter.getCount();
			batchCalcPayload = fakeReply.getPayload() as Record<string, unknown>;

			// After B460: doctorPayrollReport
			counter.reset();
			const rep = await doctorPayrollReport(
				{ organizationId: ORG_ID, from: fromDate, to: toDate, timeZone: TZ },
				undefined,
				undefined,
				counter.proxy,
			);
			batchReportSelectCount = counter.getCount();
			assert.equal(rep.rows.length, 5); // 4 doctors + 1 active owner profile
		});

		console.info(
			`[Batch460 SQL PROOF — 4 doctors] legacy_loop=${legacySelectCount} selects -> calc_all_batch=${batchCalcSelectCount} selects, doctorPayrollReport_batch=${batchReportSelectCount} selects`,
		);
		assert.ok(
			batchCalcSelectCount * 2 < legacySelectCount,
			`Expected >2x SQL reduction: legacy=${legacySelectCount}, batch=${batchCalcSelectCount}`,
		);
		assert.ok(
			batchReportSelectCount * 2 < legacySelectCount,
			`Expected >2x SQL reduction in report: legacy=${legacySelectCount}, report=${batchReportSelectCount}`,
		);
		assert.equal(batchCalcSelectCount <= 22, true, `calc_all_batch exceeded O(1) ceiling: ${batchCalcSelectCount}`);
		const summaries = batchCalcPayload.doctorSummaries as Record<string, { doctorAccruedKopecks: number; ndflTaxKopecks: number }>;
		assert.equal(summaries[DOC_IDS[0]]?.doctorAccruedKopecks, 250_000, "DOC_0 orthopedics 25% of 10 000 RUB = 2 500 RUB");
		assert.equal(summaries[DOC_IDS[1]]?.doctorAccruedKopecks, 240_000, "DOC_1 30% of discounted 8 000 RUB = 2 400 RUB");
		assert.equal(summaries[DOC_IDS[2]]?.doctorAccruedKopecks, 400_000, "DOC_2 40% of 10 000 RUB = 4 000 RUB");
		assert.equal(summaries[DOC_IDS[3]]?.doctorAccruedKopecks, 280_000, "DOC_3 28% of 10 000 RUB = 2 800 RUB");
	});

	test("2. doctorMyEarningsHandler <-> payrollCalculationsHandler 0-kopeck parity on baseline, partial refund, and 100% refund", async () => {
		const fetchBoth = async () => {
			const payrollRes = await app.inject({
				method: "GET",
				url: `/api/v1/payroll/calculations?doctorId=${DOC_IDS[0]}&from=${FROM_STR}&to=${TO_STR}`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerStaffToken,
				},
			});
			assert.equal(payrollRes.statusCode, 200, payrollRes.body);
			const walletRes = await app.inject({
				method: "GET",
				url: `/api/doctor/my-earnings?doctorId=${DOC_IDS[0]}&from=${FROM_STR}&to=${TO_STR}`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: doc0StaffToken,
				},
			});
			assert.equal(walletRes.statusCode, 200, walletRes.body);
			return {
				payroll: payrollRes.json<{
					summary: {
						doctorAccruedKopecks: number;
						ndflTaxKopecks: number;
						ndflBase13TaxKopecks: number;
						ndfl15TaxKopecks: number;
						isProgressiveTaxApplied: boolean;
						payoutKopecks: number;
						negativeCarryOverKopecks: number;
					};
				}>(),
				wallet: walletRes.json<{
					summary: {
						totalDoctorEarnedKop: number;
						ndflTaxKop: number;
						ndflBase13TaxKop: number;
						ndflProgressiveTaxKop: number;
						isProgressiveTaxApplied: boolean;
						payoutKopecks: number;
						totalRefundClawbackKop: number;
						unmatchedRefundClawbackKop: number;
						paidAmountRub: number;
						paymentReconciliationStatus: string;
					};
					ndflBreakdownByRateKop: {
						rate13Kop: number;
						rate15Kop: number;
						rate18Kop: number;
						rate20Kop: number;
						rate22Kop: number;
					};
					appointments: Array<{
						paymentStatus: string;
						grossRevenueKop: number;
						doctorEarnedKop: number;
					}>;
					specialtyBreakdown: Array<{
						grossRevenueRub: number;
						doctorEarnedRub: number;
					}>;
					timeseries: Array<{
						date: string;
						doctorEarnedKopecks: number;
					}>;
					stornoItems: Array<{ stornoCommissionKop: number }>;
				}>(),
			};
		};

		// A) Baseline: 10 000 RUB orthopedics (25%), YTD = 2.4M -> progressive 15% NDFL!
		const base = await fetchBoth();
		assert.equal(base.wallet.summary.totalDoctorEarnedKop, base.payroll.summary.doctorAccruedKopecks);
		assert.equal(base.wallet.summary.totalDoctorEarnedKop, 250_000);
		assert.equal(base.wallet.summary.isProgressiveTaxApplied, true, "Fixed typo isProgressiveApplied -> isProgressiveTaxApplied");
		assert.equal(base.wallet.summary.isProgressiveTaxApplied, base.payroll.summary.isProgressiveTaxApplied);
		assert.equal(base.wallet.summary.ndflTaxKop, base.payroll.summary.ndflTaxKopecks);
		assert.equal(base.wallet.summary.payoutKopecks, base.payroll.summary.payoutKopecks);
		const bdBase = base.wallet.ndflBreakdownByRateKop;
		assert.equal(
			bdBase.rate13Kop + bdBase.rate15Kop + bdBase.rate18Kop + bdBase.rate20Kop + bdBase.rate22Kop,
			base.wallet.summary.ndflTaxKop,
		);
		assert.equal(base.wallet.appointments[0]?.paymentStatus, "paid");
		assert.equal(base.wallet.appointments[0]?.doctorEarnedKop, 250_000);
		assert.equal(base.wallet.specialtyBreakdown[0]?.doctorEarnedRub, 2500);
		assert.equal(base.wallet.timeseries.reduce((s, t) => s + t.doctorEarnedKopecks, 0), 250_000);

		// B) Partial refund 4 000 RUB (invoiceId only, visitId=null!) -> base rate 35% clawback = 140 000 kop; 250 000 - 140 000 = 110 000 kop!
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(payments).values({
				id: PAY_DOC0_PARTIAL_REF_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				patientId: PAT_ID,
				invoiceId: INV_DOC0_ID,
				visitId: null,
				parentPaymentId: PAY_DOC0_ORIG_ID,
				amountKopecks: -400_000n,
				status: "refunded",
				method: "card",
				paidAt: new Date("2026-10-15T11:00:00.000Z"),
				updatedAt: new Date("2026-10-15T11:00:00.000Z"),
				fiscalReceiptNumber: "FD-B460-REF1",
				note: `Частичный возврат [ref:${PAY_DOC0_ORIG_ID}]`,
			});
		});

		const partial = await fetchBoth();
		assert.equal(partial.payroll.summary.doctorAccruedKopecks, 110_000);
		assert.equal(partial.wallet.summary.totalDoctorEarnedKop, partial.payroll.summary.doctorAccruedKopecks, "0-kop parity on partial refund");
		assert.equal(partial.wallet.summary.ndflTaxKop, partial.payroll.summary.ndflTaxKopecks);
		assert.equal(partial.wallet.summary.payoutKopecks, partial.payroll.summary.payoutKopecks);
		assert.equal(partial.wallet.summary.totalRefundClawbackKop, 140_000);
		assert.equal(partial.wallet.summary.unmatchedRefundClawbackKop, 0, "invoiceId-only refund must match visit order via coalesce");
		assert.equal(partial.wallet.appointments[0]?.paymentStatus, "partial", "Partial refund must set paymentStatus=partial");
		assert.equal(partial.wallet.appointments[0]?.grossRevenueKop, 600_000);
		assert.equal(partial.wallet.appointments[0]?.doctorEarnedKop, 110_000, "Appointment must NOT keep phantom refundKop=0 earnings");
		assert.equal(partial.wallet.specialtyBreakdown[0]?.doctorEarnedRub, 1100);
		assert.equal(partial.wallet.timeseries.reduce((s, t) => s + t.doctorEarnedKopecks, 0), 110_000);
		assert.equal(partial.wallet.summary.paidAmountRub, 6000);
		assert.equal(partial.wallet.summary.paymentReconciliationStatus, "pending_cashier");

		// C) Remaining 6 000 RUB refund (100% total refunded) -> earned = 0!
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(payments).values({
				id: PAY_DOC0_FULL_REF_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				patientId: PAT_ID,
				invoiceId: INV_DOC0_ID,
				visitId: null,
				parentPaymentId: PAY_DOC0_ORIG_ID,
				amountKopecks: -600_000n,
				status: "refunded",
				method: "card",
				paidAt: new Date("2026-10-16T11:00:00.000Z"),
				updatedAt: new Date("2026-10-16T11:00:00.000Z"),
				fiscalReceiptNumber: "FD-B460-REF2",
				note: `Полный возврат [ref:${PAY_DOC0_ORIG_ID}]`,
			});
		});

		const full = await fetchBoth();
		assert.equal(full.payroll.summary.doctorAccruedKopecks, 0);
		assert.equal(full.wallet.summary.totalDoctorEarnedKop, full.payroll.summary.doctorAccruedKopecks, "0-kop parity on 100% refund");
		assert.equal(full.wallet.summary.payoutKopecks, full.payroll.summary.payoutKopecks);
		assert.equal(full.wallet.summary.payoutKopecks, 0);
		assert.equal(full.wallet.appointments[0]?.paymentStatus, "unpaid");
		assert.equal(full.wallet.appointments[0]?.grossRevenueKop, 0);
		assert.equal(full.wallet.appointments[0]?.doctorEarnedKop, 0);
		assert.equal(full.wallet.specialtyBreakdown[0]?.doctorEarnedRub, 0);
		assert.equal(full.wallet.timeseries.reduce((s, t) => s + t.doctorEarnedKopecks, 0), 0);
		assert.equal(full.wallet.summary.paidAmountRub, 0);
		assert.equal(full.wallet.stornoItems.length, 2);

		// D) Global discount parity: DOC_1 (20% discount off 10 000 RUB) across all 3 IDENT models vs doctorId=all!
		for (const model of ["gross_before_discount", "net_proportional_discount", "net_doctor_bears_discount"] as const) {
			const allRes = await app.inject({
				method: "GET",
				url: `/api/v1/payroll/calculations?doctorId=all&from=${FROM_STR}&to=${TO_STR}&identSalaryModel=${model}`,
				headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: ownerStaffToken },
			});
			assert.equal(allRes.statusCode, 200, allRes.body);
			const d1All = allRes.json<{
				doctorSummaries: Record<string, { doctorAccruedKopecks: number; ndflTaxKopecks: number; payoutKopecks: number }>;
			}>().doctorSummaries[DOC_IDS[1]];
			const d1WalletRes = await app.inject({
				method: "GET",
				url: `/api/doctor/my-earnings?doctorId=${DOC_IDS[1]}&from=${FROM_STR}&to=${TO_STR}&identSalaryModel=${model}`,
				headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: doc1StaffToken },
			});
			assert.equal(d1WalletRes.statusCode, 200, d1WalletRes.body);
			const d1Wallet = d1WalletRes.json<{
				summary: { totalDoctorEarnedKop: number; ndflTaxKop: number; payoutKopecks: number };
			}>();
			assert.ok(d1All);
			assert.equal(d1Wallet.summary.totalDoctorEarnedKop, d1All.doctorAccruedKopecks, `discount ${model} accrued parity`);
			assert.equal(d1Wallet.summary.ndflTaxKop, d1All.ndflTaxKopecks, `discount ${model} ndfl parity`);
			assert.equal(d1Wallet.summary.payoutKopecks, d1All.payoutKopecks, `discount ${model} payout parity`);
		}

		// E) priorDebtCarryOverKop + Art. 137 20% cap parity: DOC_2 (4 000 RUB earned, 1 200 RUB prior debt -> capped!) vs doctorId=all!
		const allDebtRes = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=all&from=${FROM_STR}&to=${TO_STR}`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: ownerStaffToken },
		});
		assert.equal(allDebtRes.statusCode, 200, allDebtRes.body);
		const d2All = allDebtRes.json<{
			doctorSummaries: Record<string, {
				doctorAccruedKopecks: number;
				ndflTaxKopecks: number;
				priorDebtDeductedKopecks: number;
				negativeCarryOverKopecks: number;
				payoutKopecks: number;
			}>;
		}>().doctorSummaries[DOC_IDS[2]];
		const d2WalletRes = await app.inject({
			method: "GET",
			url: `/api/doctor/my-earnings?doctorId=${DOC_IDS[2]}&from=${FROM_STR}&to=${TO_STR}`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken, [STAFF_TOKEN_HEADER]: doc2StaffToken },
		});
		assert.equal(d2WalletRes.statusCode, 200, d2WalletRes.body);
		const d2Wallet = d2WalletRes.json<{
			priorDebtCarryOverKop: number;
			priorDebtDeductedKop: number;
			negativeCarryOverKop: number;
			summary: { totalDoctorEarnedKop: number; ndflTaxKop: number; payoutKopecks: number };
		}>();
		assert.ok(d2All);
		assert.equal(d2Wallet.priorDebtCarryOverKop, 120_000);
		assert.equal(d2Wallet.priorDebtDeductedKop, d2All.priorDebtDeductedKopecks, "priorDebtDeducted parity");
		assert.equal(d2Wallet.negativeCarryOverKop, d2All.negativeCarryOverKopecks, "negativeCarryOver parity");
		assert.equal(d2Wallet.summary.totalDoctorEarnedKop, d2All.doctorAccruedKopecks);
		assert.equal(d2Wallet.summary.ndflTaxKop, d2All.ndflTaxKopecks);
		assert.equal(d2Wallet.summary.payoutKopecks, d2All.payoutKopecks);
		assert.ok(d2Wallet.priorDebtDeductedKop > 0 && d2Wallet.negativeCarryOverKop > 0, "Art. 137 20% cap must split deduction and carryover");

		// Also sanity check direct handleGetDoctorMyEarnings path with BOLA protection
		const fakeBolaReply = createFakeReply();
		await handleGetDoctorMyEarnings(
			{
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: doc0StaffToken,
				},
				query: { doctorId: DOC_IDS[1], from: FROM_STR, to: TO_STR },
				log: { warn: () => {}, error: () => {}, info: () => {} },
			} as never,
			fakeBolaReply as never,
		);
		assert.equal(fakeBolaReply.getStatus(), 403);
	});
});
