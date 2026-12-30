import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { payments, treatmentItems } from "../../../db/schema.js";
import { withFixtureTenant } from "../../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../../support/rlsTesterRole.js";
import {
	ManagerReportsTestContext,
	createOtherOrgReportsSession,
	getReportDates,
	setupReportsContext,
	teardownReportsContext,
} from "./fixture.js";

describe("отчёты руководителю: продуктивность врачей, услуги и финансовая сводка", () => {
	let ctx: ManagerReportsTestContext;
	let app: FastifyInstance;
	const { inPeriod } = getReportDates();

	before(async () => {
		ctx = await setupReportsContext("0411", { skipUnlinkedRefund: true });
		app = ctx.app;
	});

	after(async () => {
		await teardownReportsContext(ctx);
	});

	test("по врачу считаются доли отмен и неявок, а маржа не выдумывается", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");

		const response = await app.inject({
			method: "GET",
			url: "/api/reports/doctors",
			headers: ctx.headers,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);

		const doctor = body.rows.find(
			(row: { doctorUserId: string }) => row.doctorUserId === ctx.doctorId,
		);
		assert.ok(doctor, JSON.stringify(body));
		assert.equal(doctor.revenueRub, 10_000);
		// В периоде: 2 завершённых, 1 отменённый, 1 неявка.
		assert.equal(doctor.appointmentsTotal, 4);
		assert.equal(doctor.appointmentsCompleted, 2);
		assert.equal(doctor.appointmentsCancelled, 1);
		assert.equal(doctor.appointmentsNoShow, 1);
		assert.equal(doctor.completionRate, 0.5);
		assert.equal(doctor.noShowRate, 0.25);
		assert.equal(doctor.averageTicketRub, 5_000);
		// Себестоимости и процента врача в базе нет — прочерк, а не «35 %».
		assert.equal(doctor.marginRub, null);
	});

	test("платёж без приёма не размазывается по врачам, а называется отдельно", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");

		const [orphanPayment] = await withFixtureTenant(ctx.orgId, async (tx) =>
			tx
				.insert(payments)
				.values({
					organizationId: ctx.orgId,
					patientId: ctx.patientNew,
					amountKopecks: 300_000n,
					status: "paid",
					paidAt: inPeriod,
				})
				.returning({ id: payments.id }),
		);

		const response = await app.inject({
			method: "GET",
			url: "/api/reports/doctors",
			headers: ctx.headers,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);
		assert.equal(body.unattributedRevenueRub, 3_000, JSON.stringify(body));
		assert.ok(
			body.attributionNote.toLowerCase().includes("не отнесен"),
			body.attributionNote,
		);

		const doctor = body.rows.find(
			(row: { doctorUserId: string }) => row.doctorUserId === ctx.doctorId,
		);
		// Врачу чужие 3 000 не приписаны.
		assert.equal(doctor.revenueRub, 10_000);

		await withFixtureTenant(ctx.orgId, async (tx) => {
			await tx.delete(payments).where(eq(payments.id, orphanPayment?.id ?? ""));
		});
	});

	test("услуги показывают назначенные суммы и оговаривают это", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");

		const response = await app.inject({
			method: "GET",
			url: "/api/reports/services",
			headers: ctx.headers,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);

		// Кариес: 8 000 × 2 − 2 000 = 14 000. Гигиена: 16 000.
		const caries = body.rows.find(
			(row: { title: string }) => row.title === "Лечение кариеса",
		);
		assert.equal(caries?.plannedRub, 14_000, JSON.stringify(body.rows));
		assert.equal(caries?.quantity, 2);
		assert.equal(caries?.averagePriceRub, 7_000);
		assert.equal(body.plannedTotalRub, 30_000);
		assert.equal(body.discountTotalRub, 2_000);
		// Сумма назначенная, а не полученная — это должно быть сказано прямо.
		assert.ok(body.note.includes("назначенные"));
		// Первой идёт самая дорогая услуга: LIMIT не должен отрезать её.
		assert.equal(body.rows[0].title, "Гигиена");
	});

	test("финансовая сводка руководителя отдает честные типы оплат и наряды", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");

		const response = await app.inject({
			method: "GET",
			url: "/api/reports/financial-summary",
			headers: ctx.headers,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);
		assert.ok(typeof body.totalRevenueRub === "number");
		assert.ok(typeof body.totalRevenueKopecks === "number");
		assert.ok(typeof body.invoicesCount === "number");
		assert.ok(typeof body.averageCheckRub === "number");
		assert.ok(body.paymentBreakdown);
		assert.ok(body.paymentBreakdown.cash);
		assert.ok(body.paymentBreakdown.card);
		assert.ok(body.paymentBreakdown.sbp);
		assert.ok(body.paymentBreakdown.deposit);
	});

	test("ведомость начисления зарплаты врачам считает Net Revenue в копейках", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");

		const response = await app.inject({
			method: "GET",
			url: "/api/reports/doctor-payroll",
			headers: ctx.headers,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);
		assert.ok(Array.isArray(body.rows));
		assert.ok(body.totals);
		assert.ok(typeof body.totals.totalNetRevenueKopecks === "number");
		assert.ok(typeof body.totals.totalPayoutKopecks === "number");
	});

	test("подмена x-organization-id не обходит 401/RLS для выработки врачей, услуг и зарплат", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");
		const spoofHeaders = {
			"x-organization-id": ctx.orgId,
			organizationid: ctx.orgId,
		};
		for (const url of [
			"/api/reports/doctors",
			"/api/reports/services",
			"/api/reports/financial-summary",
			"/api/reports/doctor-payroll",
		]) {
			const unauth = await app.inject({ method: "GET", url, headers: spoofHeaders });
			assert.equal(unauth.statusCode, 401, `${url}: ${unauth.body}`);
		}

		const other = await createOtherOrgReportsSession("0411");
		try {
			const spoofed = await app.inject({
				method: "GET",
				url: "/api/reports/doctors",
				headers: { ...other.otherHeaders, ...spoofHeaders },
			});
			assert.equal(spoofed.statusCode, 200, spoofed.body);
			assert.equal(JSON.parse(spoofed.body).rows.length, 0);

			await withTxLocalRlsTesterRole(
				{ tenantId: other.otherOrgId, selectTables: ["payments", "treatment_items"] },
				async (tx) => {
					assert.equal(
						(await tx.select({ id: payments.id }).from(payments).where(eq(payments.organizationId, ctx.orgId))).length,
						0,
					);
					assert.equal(
						(await tx.select({ id: treatmentItems.id }).from(treatmentItems).where(eq(treatmentItems.organizationId, ctx.orgId))).length,
						0,
					);
				},
			);
		} finally {
			await other.cleanup();
		}
	});
});
