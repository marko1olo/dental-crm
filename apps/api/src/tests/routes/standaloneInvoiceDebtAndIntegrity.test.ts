import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
	basisPointsFromPercent,
	kopecksToRubles,
	percentageOfKopecks,
	percentageOfKopecksBigInt,
	toExactKopecks,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { hydrateDomainStateFromDb } from "../../db/domainHydration/hydrationPipeline.js";
import { patientAccountBalancesRub } from "../../db/patientsQueryModules/patientBalanceAndDebtsQuery.js";
import {
	invoiceItems,
	organizations,
	patientInvoices,
	patients,
	payments,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import {
	buildPatientLedger,
	buildPatientLedgers,
	MoneyPrecisionError,
	patientAccountBalanceKopecks,
	patientOwesClinicKopecks,
} from "../../money/patientDebt.js";
import { registerInvoiceCrudRoutes } from "../../routes/invoiceRoutes/invoiceCrudHandlers.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { receivables } from "../../services/reports/managerReports/debtReports.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "standaloneInvDebtSSOT";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const OWNER_A = fixtureUuid(NS, 10);
const PAT_STANDALONE = fixtureUuid(NS, 20);
const PAT_MIXED = fixtureUuid(NS, 21);
const PAT_PAID_BY_INV_ID = fixtureUuid(NS, 22);
const VISIT_MIXED = fixtureUuid(NS, 30);
const INV_MIXED_VISIT = fixtureUuid(NS, 40);
const INV_MIXED_ORPHAN = fixtureUuid(NS, 41);
const INV_STANDALONE_ISSUED = fixtureUuid(NS, 42);
const INV_STANDALONE_DRAFT = fixtureUuid(NS, 43);
const INV_PAID_BY_INVOICE_ID = fixtureUuid(NS, 44);
const TI_MIXED_COMPLETED = fixtureUuid(NS, 50);
const TI_CANCELLED_SAME_INV = fixtureUuid(NS, 51);
const PAY_MIXED_ADVANCE = fixtureUuid(NS, 60);
const PAY_MIXED_VISIT = fixtureUuid(NS, 61);
const PAY_BY_INVOICE_ID = fixtureUuid(NS, 62);

describe("Standalone Invoices Debt SSOT, BigInt Percentage & CreateInvoice Integrity", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let headers: Record<string, string> = {};

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника SSOT Долга и Счетов",
			});
			await tx.insert(users).values({
				id: OWNER_A,
				organizationId: ORG_A,
				fullName: "Владелец SSOT",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values([
				{
					id: PAT_STANDALONE,
					organizationId: ORG_A,
					fullName: "Тестов Автономный Счет",
				},
				{
					id: PAT_MIXED,
					organizationId: ORG_A,
					fullName: "Тестов Смешанный Долг",
				},
				{
					id: PAT_PAID_BY_INV_ID,
					organizationId: ORG_A,
					fullName: "Тестов Оплата По InvoiceId",
				},
			]);
			await tx.insert(visits).values({
				id: VISIT_MIXED,
				organizationId: ORG_A,
				patientId: PAT_MIXED,
				status: "signed",
				diagnosis: "K02.1 Кариес дентина",
			});

			await tx.insert(patientInvoices).values([
				{
					id: INV_MIXED_VISIT,
					organizationId: ORG_A,
					patientId: PAT_MIXED,
					visitId: VISIT_MIXED,
					totalPriceKopecks: 3_850_000n,
					status: "paid",
					issuedAt: new Date("2026-12-20T10:00:00Z"),
					paidAt: new Date("2026-12-20T10:05:00Z"),
				},
				{
					id: INV_MIXED_ORPHAN,
					organizationId: ORG_A,
					patientId: PAT_MIXED,
					visitId: null,
					totalPriceKopecks: 4_500_000n,
					status: "partially_paid",
					issuedAt: new Date("2026-12-21T10:00:00Z"),
				},
				{
					id: INV_STANDALONE_ISSUED,
					organizationId: ORG_A,
					patientId: PAT_STANDALONE,
					visitId: null,
					totalPriceKopecks: 770_000n,
					status: "issued",
					issuedAt: new Date("2026-12-25T10:00:00Z"),
				},
				{
					id: INV_STANDALONE_DRAFT,
					organizationId: ORG_A,
					patientId: PAT_STANDALONE,
					visitId: null,
					totalPriceKopecks: 999_000n,
					status: "draft",
					issuedAt: new Date("2026-12-25T11:00:00Z"),
				},
				{
					id: INV_PAID_BY_INVOICE_ID,
					organizationId: ORG_A,
					patientId: PAT_PAID_BY_INV_ID,
					visitId: null,
					totalPriceKopecks: 500_000n,
					status: "partially_paid",
					issuedAt: new Date("2026-12-24T10:00:00Z"),
				},
			]);

			// PAT_MIXED:
			//   - 1 визит с treatment_item на 38 500 ₽ + счёт на 38 500 ₽ (paid) + оплата 38 500 ₽ => 0 ₽
			//   - 1 автономный счёт partially_paid на 45 000 ₽ (без treatment_items) + аванс 20 000 ₽ => 25 000 ₽ долга
			//   - 1 отменённая позиция с invoice_id=INV_MIXED_ORPHAN (не должна прятать живой счёт!)
			await tx.insert(treatmentItems).values([
				{
					id: TI_MIXED_COMPLETED,
					organizationId: ORG_A,
					patientId: PAT_MIXED,
					visitId: VISIT_MIXED,
					invoiceId: null,
					title: "Имплантация (покрытый визит)",
					toothCode: "46",
					quantity: "1.00",
					unitPriceKopecks: 3_850_000n,
					priceKopecks: 3_850_000n,
					discountKopecks: 0n,
					status: "completed",
				},
				{
					id: TI_CANCELLED_SAME_INV,
					organizationId: ORG_A,
					patientId: PAT_MIXED,
					visitId: null,
					invoiceId: INV_MIXED_ORPHAN,
					title: "Отменённая строка (не должна скрывать счёт)",
					toothCode: "36",
					quantity: "1.00",
					unitPriceKopecks: 4_500_000n,
					priceKopecks: 4_500_000n,
					discountKopecks: 0n,
					status: "cancelled",
				},
			]);
			await tx.insert(payments).values([
				{
					id: PAY_MIXED_VISIT,
					organizationId: ORG_A,
					patientId: PAT_MIXED,
					visitId: VISIT_MIXED,
					invoiceId: INV_MIXED_VISIT,
					documentId: null,
					amountKopecks: 3_850_000n,
					method: "card",
					status: "paid",
				},
				{
					id: PAY_MIXED_ADVANCE,
					organizationId: ORG_A,
					patientId: PAT_MIXED,
					visitId: null,
					invoiceId: null,
					documentId: INV_MIXED_ORPHAN,
					amountKopecks: 2_000_000n,
					method: "online",
					status: "paid",
				},
				{
					id: PAY_BY_INVOICE_ID,
					organizationId: ORG_A,
					patientId: PAT_PAID_BY_INV_ID,
					visitId: null,
					invoiceId: INV_PAID_BY_INVOICE_ID,
					documentId: null,
					amountKopecks: 200_000n,
					method: "card",
					status: "paid",
				},
			]);
		});

		const session = await issueStaffSession({
			organizationId: ORG_A,
			user: { id: OWNER_A, fullName: "Владелец SSOT", role: "owner" },
		});
		headers = {
			"x-dente-clinic-token": signToken({ organizationId: ORG_A }, authTokenSecret()),
			"x-dente-staff-token": session.staffToken,
		};

		app = createTenantTestApp();
		await registerInvoiceCrudRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_A, ORG_A);
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. percentageOfKopecksBigInt preserves exact precision above MAX_SAFE_INTEGER / 10000 and rejects invalid bps", () => {
		const normalKop = 150_050;
		assert.equal(
			percentageOfKopecksBigInt(BigInt(normalKop), 1300),
			BigInt(percentageOfKopecks(toExactKopecks(normalKop), 1300)),
		);
		assert.equal(percentageOfKopecksBigInt(100_000n, basisPointsFromPercent(15.5)), 15_500n);
		// Number(amount) * 10000 overflows MAX_SAFE_INTEGER when amount > 900_719_925_474
		const huge = 10_000_000_000_000_001n;
		assert.equal(percentageOfKopecksBigInt(huge, 3333), (huge * 3333n) / 10_000n);
		assert.equal(percentageOfKopecksBigInt(huge, 10_000), huge);
		assert.throws(() => percentageOfKopecksBigInt(100n, -1));
		assert.throws(() => percentageOfKopecksBigInt(100n, 12.5));
	});

	it("2. buildPatientLedgers isolates standalone invoices by org/patient/status and never double-counts covered invoices", () => {
		const ledgers = buildPatientLedgers(
			[
				{
					organizationId: ORG_A,
					patientId: "p-covered",
					visitId: "v-1",
					invoiceId: "inv-by-id",
					status: "completed",
					unitPriceRub: "1000.00",
					quantity: 1,
					discountRub: "0.00",
				},
				{
					organizationId: ORG_B,
					patientId: "p-org-iso",
					visitId: "v-cross",
					invoiceId: "inv-cross",
					status: "completed",
					unitPriceRub: "500.00",
					quantity: 1,
					discountRub: "0.00",
				},
				{
					organizationId: ORG_A,
					patientId: "p-other",
					visitId: "v-shared",
					invoiceId: "inv-other",
					status: "completed",
					unitPriceRub: "500.00",
					quantity: 1,
					discountRub: "0.00",
				},
			],
			[],
			{
				organizationId: ORG_A,
				standaloneInvoices: [
					// Covered by invoiceId -> must NOT double-count
					{ id: "inv-by-id", organizationId: ORG_A, patientId: "p-covered", visitId: null, status: "issued", totalPriceKopecks: 100_000n },
					// Covered by (patientId, visitId) -> must NOT double-count
					{ id: "inv-by-visit", organizationId: ORG_A, patientId: "p-covered", visitId: "v-1", status: "paid", totalPriceKopecks: 100_000n },
					// Cross-org treatment_item must NOT hide ORG_A invoice
					{ id: "inv-cross", organizationId: ORG_A, patientId: "p-org-iso", visitId: "v-cross", status: "issued", totalPriceKopecks: 200_000n },
					// Another patient's treatment_item must NOT hide p-real invoice
					{ id: "inv-other", organizationId: ORG_A, patientId: "p-real", visitId: "v-shared", status: "issued", totalPriceKopecks: 300_000n },
					// Excluded statuses
					{ id: "inv-draft", organizationId: ORG_A, patientId: "p-real", visitId: null, status: "draft", totalPriceKopecks: 900_000n },
					{ id: "inv-void", organizationId: ORG_A, patientId: "p-real", visitId: null, status: "voided", totalPriceKopecks: 900_000n },
				],
			},
		);

		assert.equal(ledgers.get("p-covered")?.chargedKopecks, 100_000);
		assert.equal(ledgers.get("p-org-iso")?.chargedKopecks, 200_000);
		assert.equal(ledgers.get("p-real")?.chargedKopecks, 300_000);

		const single = buildPatientLedger("p-solo", [], [], {
			organizationId: ORG_A,
			standaloneInvoices: [
				{ id: "inv-solo", organizationId: ORG_A, patientId: "p-solo", visitId: null, status: "issued", totalPriceKopecks: 770_000n },
				{ id: "inv-foreign", organizationId: ORG_A, patientId: "p-other", visitId: null, status: "issued", totalPriceKopecks: 999_000n },
			],
		});
		assert.equal(patientOwesClinicKopecks(single), 770_000);
		assert.equal(patientAccountBalanceKopecks(single), -770_000);

		assert.throws(
			() =>
				buildPatientLedgers([], [], {
					standaloneInvoices: [
						{ id: "inv-bad", organizationId: ORG_A, patientId: "p-bad", visitId: null, status: "issued", totalPriceKopecks: 12.34 },
					],
				}),
			MoneyPrecisionError,
		);
	});

	it("3. Live PG18: patientAccountBalancesRub, hydrateDomainStateFromDb, and receivables() agree 1:1 on standalone + covered invoices", async () => {
		const balances = await withFixtureTenant(ORG_A, (tx) =>
			patientAccountBalancesRub(ORG_A, [PAT_STANDALONE, PAT_MIXED, PAT_PAID_BY_INV_ID], tx),
		);
		assert.equal(balances.get(PAT_STANDALONE), -7700, "draft 9 990 ₽ excluded, issued 7 700 ₽ counted");
		assert.equal(balances.get(PAT_MIXED), -25000, "visited 38 500 ₽ not double-counted; cancelled item does not hide 45 000 ₽ - 20 000 ₽");
		assert.equal(balances.get(PAT_PAID_BY_INV_ID), -3000, "5 000 ₽ - 2 000 ₽ paid via invoiceId");

		const hydrated = await hydrateDomainStateFromDb(ORG_A);
		const hStandalone = hydrated.state.patients.find((p) => p.id === PAT_STANDALONE);
		const hMixed = hydrated.state.patients.find((p) => p.id === PAT_MIXED);
		const hPaidByInv = hydrated.state.patients.find((p) => p.id === PAT_PAID_BY_INV_ID);
		assert.equal(hStandalone?.balanceRub, -7700);
		assert.equal(hMixed?.balanceRub, -25000);
		assert.equal(hPaidByInv?.balanceRub, -3000);

		const report = await receivables(ORG_A, { minDebtRub: 1 });
		const rStandalone = report.rows.find((r) => r.patientId === PAT_STANDALONE);
		const rMixed = report.rows.find((r) => r.patientId === PAT_MIXED);
		const rPaidByInv = report.rows.find((r) => r.patientId === PAT_PAID_BY_INV_ID);
		assert.equal(rStandalone?.debtRub, 7700);
		assert.equal(rMixed?.debtRub, 25000);
		assert.equal(rPaidByInv?.debtRub, 3000);
		assert.equal(report.totalDebtRub, 35700);
	});

	it("4. GET /api/invoices and GET /api/invoices/pending aggregate payments linked ONLY by payments.invoice_id", async () => {
		const listRes = await app.inject({
			method: "GET",
			url: `/api/invoices?patientId=${PAT_PAID_BY_INV_ID}`,
			headers,
		});
		assert.equal(listRes.statusCode, 200, listRes.body);
		const listBody = listRes.json() as {
			invoices: Array<{ id: string; paidAmountKopecks: number; remainingAmountKopecks: number }>;
		};
		const invList = listBody.invoices.find((i) => i.id === INV_PAID_BY_INVOICE_ID);
		assert.ok(invList);
		assert.equal(invList.paidAmountKopecks, 200_000);
		assert.equal(invList.remainingAmountKopecks, 300_000);

		const pendRes = await app.inject({
			method: "GET",
			url: "/api/invoices/pending",
			headers,
		});
		assert.equal(pendRes.statusCode, 200, pendRes.body);
		const pendBody = pendRes.json() as {
			invoices: Array<{ id: string; paidAmountKopecks: number; remainingAmountKopecks: number }>;
		};
		const invPend = pendBody.invoices.find((i) => i.id === INV_PAID_BY_INVOICE_ID);
		assert.ok(invPend);
		assert.equal(invPend.paidAmountKopecks, 200_000);
		assert.equal(invPend.remainingAmountKopecks, 300_000);
	});

	it("5. POST /api/invoices rejects tampered totalAmountKopecks / totalAmountRub, allocates header discounts, echoes item discounts safely, and syncs treatment_items without visitId", async () => {
		const beforeCount = await withFixtureTenant(ORG_A, async (tx) => {
			const rows = await tx.select({ id: patientInvoices.id }).from(patientInvoices).where(eq(patientInvoices.organizationId, ORG_A));
			return rows.length;
		});

		// Tamper attack 1: totalAmountKopecks = 100 (1 ₽) for 500 000 ₽ item
		const tamperKopRes = await app.inject({
			method: "POST",
			url: "/api/invoices",
			headers: { ...headers, "idempotency-key": randomUUID() },
			payload: {
				patientId: PAT_STANDALONE,
				totalAmountKopecks: 100,
				items: [{ title: "All-on-4", priceKopecks: 50_000_000, quantity: 1 }],
			},
		});
		assert.equal(tamperKopRes.statusCode, 400, tamperKopRes.body);
		assert.equal(tamperKopRes.json().error, "InvoiceTotalMismatch");

		// Tamper attack 2: totalAmountRub = 1 for 500 000 ₽ item
		const tamperRubRes = await app.inject({
			method: "POST",
			url: "/api/invoices",
			headers: { ...headers, "idempotency-key": randomUUID() },
			payload: {
				patientId: PAT_STANDALONE,
				totalAmountRub: 1,
				items: [{ title: "All-on-4", priceKopecks: 50_000_000, quantity: 1 }],
			},
		});
		assert.equal(tamperRubRes.statusCode, 400, tamperRubRes.body);
		assert.equal(tamperRubRes.json().error, "InvoiceTotalMismatch");

		const afterTamperCount = await withFixtureTenant(ORG_A, async (tx) => {
			const rows = await tx.select({ id: patientInvoices.id }).from(patientInvoices).where(eq(patientInvoices.organizationId, ORG_A));
			return rows.length;
		});
		assert.equal(afterTamperCount, beforeCount, "tampered requests must persist 0 rows");

		// Header discount distributed via Hamilton-Hare (3 x 100.00 ₽ - 10% = 270.00 ₽) without visitId
		const headerDiscRes = await app.inject({
			method: "POST",
			url: "/api/invoices",
			headers: { ...headers, "idempotency-key": randomUUID() },
			payload: {
				patientId: PAT_STANDALONE,
				discountPercent: 10,
				totalAmountKopecks: 27_000,
				items: [
					{ title: "Позиция 1", priceKopecks: 10_000, quantity: 1 },
					{ title: "Позиция 2", priceKopecks: 10_000, quantity: 1 },
					{ title: "Позиция 3", priceKopecks: 10_000, quantity: 1 },
				],
			},
		});
		assert.equal(headerDiscRes.statusCode, 201, headerDiscRes.body);
		const createdInvId = headerDiscRes.json().invoice.id as string;

		await withFixtureTenant(ORG_A, async (tx) => {
			const ii = await tx
				.select()
				.from(invoiceItems)
				.where(and(eq(invoiceItems.organizationId, ORG_A), eq(invoiceItems.invoiceId, createdInvId)));
			const ti = await tx
				.select()
				.from(treatmentItems)
				.where(and(eq(treatmentItems.organizationId, ORG_A), eq(treatmentItems.invoiceId, createdInvId)));
			assert.equal(ii.length, 3);
			assert.equal(ti.length, 3, "standalone invoice with items must also create linked treatment_items");
			assert.equal(ti[0]?.status, "approved");
			assert.equal(ti[0]?.visitId, null);
			const sumIi = ii.reduce((acc, r) => acc + r.totalPriceKopecks, 0n);
			const sumTi = ti.reduce((acc, r) => acc + r.priceKopecks, 0n);
			assert.equal(sumIi, 27_000n);
			assert.equal(sumTi, 27_000n);
		});

		// Echoed discountPercent (liveInvoiceActions shape) must NOT double-discount
		const echoRes = await app.inject({
			method: "POST",
			url: "/api/invoices",
			headers: { ...headers, "idempotency-key": randomUUID() },
			payload: {
				patientId: PAT_STANDALONE,
				discountPercent: 10,
				totalAmountKopecks: 90_000,
				items: [
					{ title: "Реставрация", priceKopecks: 100_000, quantity: 1, discountPercent: 10 },
				],
			},
		});
		assert.equal(echoRes.statusCode, 201, echoRes.body);
		assert.equal(echoRes.json().invoice.totalAmountKopecks, 90_000);
		assert.equal(echoRes.json().invoice.totalAmountRub, kopecksToRubles(90_000));
	});
});
