import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { appointments, payments, treatmentItems } from "../../../db/schema.js";
import { withFixtureTenant } from "../../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../../support/rlsTesterRole.js";
import {
	ManagerReportsTestContext,
	createOtherOrgReportsSession,
	getReportDates,
	setupReportsContext,
	teardownReportsContext,
} from "./fixture.js";

describe("отчёты руководителю: дебиторка, переплаты и загрузка кресел", () => {
	let ctx: ManagerReportsTestContext;
	let app: FastifyInstance;
	const { inPeriod } = getReportDates();

	before(async () => {
		ctx = await setupReportsContext("0431");
		app = ctx.app;
	});

	after(async () => {
		await teardownReportsContext(ctx);
	});

	test("занятость кресла считается в минутах и от названной базы", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");

		const response = await app.inject({
			method: "GET",
			url: "/api/reports/chairs",
			headers: ctx.headers,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);

		const chair = body.rows.find(
			(row: { chairId: string }) => row.chairId === ctx.chairId,
		);
		assert.ok(chair, JSON.stringify(body));
		// 90 + 60 минут завершённых приёмов. Отменённый и неявка кресло не заняли.
		assert.equal(chair.bookedMinutes, 150);
		assert.equal(chair.appointments, 2);
		assert.ok(
			chair.utilization !== null &&
				chair.utilization > 0 &&
				chair.utilization < 1,
		);
		// База расчёта обязана возвращаться рядом с процентом.
		assert.ok(body.basis.totalMinutesPerChair > 0);
		assert.ok(body.basis.note.includes("Отменённые"));
	});

	test("дебиторка считает долг как назначено минус оплачено", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");

		const response = await app.inject({
			method: "GET",
			url: "/api/reports/receivables",
			headers: ctx.headers,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);

		// Назначено 30 000, получено 10 000 → долг 20 000 у «старого» пациента.
		assert.equal(body.totalDebtRub, 20_000, JSON.stringify(body));
		const debtor = body.rows.find(
			(row: { patientId: string }) => row.patientId === ctx.patientOld,
		);
		assert.equal(debtor?.debtRub, 20_000);
		assert.ok(debtor?.oldestChargeAt !== null);
		assert.ok(body.note.includes("назначено минус оплачено"));
	});

	/**
	 * ПЕРЕПЛАТА — отдельное число, а не исчезнувшая строка.
	 *
	 * Отрицательный долг отчёт отбрасывал фильтром, и пациент, заплативший больше
	 * назначенного, пропадал из всех отчётов, продолжая уменьшать долг ВСЕЙ
	 * клиники на главном экране (там одно вычитание по клинике).
	 */
	test("переплата названа отдельно, а долг от неё не поехал", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");

		const [prepayment] = await withFixtureTenant(ctx.orgId, async (tx) =>
			tx
				.insert(payments)
				.values({
					organizationId: ctx.orgId,
					patientId: ctx.patientNew,
					amountKopecks: 450_050n,
					status: "paid",
					paidAt: inPeriod,
				})
				.returning({ id: payments.id }),
		);

		try {
			const response = await app.inject({
				method: "GET",
				url: "/api/reports/receivables",
				headers: ctx.headers,
			});
			assert.equal(response.statusCode, 200, response.body);
			const body = JSON.parse(response.body);

			// Долг считается прежним выражением: способ подсчёта не менялся.
			assert.equal(body.totalDebtRub, 20_000, JSON.stringify(body));
			assert.equal(
				body.totalPrepaidRub,
				4_500.5,
				JSON.stringify(body.prepayments),
			);

			const prepaid = body.prepayments.find(
				(row: { patientId: string }) => row.patientId === ctx.patientNew,
			);
			assert.equal(prepaid?.prepaidRub, 4_500.5);
			assert.equal(prepaid?.patientName, "Новый Пациент Петрович");

			// Переплативший не должник: попасть в дебиторку он не имеет права.
			assert.equal(
				body.rows.find(
					(row: { patientId: string }) => row.patientId === ctx.patientNew,
				),
				undefined,
			);

			const noteText = String(body.note).replace(/\s/g, " ");
			assert.ok(noteText.includes("вернуть 4 500,50 ₽"), noteText);
			assert.ok(noteText.includes("20 000,00"), noteText);
			assert.ok(noteText.includes("15 499,50"), noteText);
		} finally {
			await withFixtureTenant(ctx.orgId, async (tx) => {
				await tx.delete(payments).where(eq(payments.id, prepayment?.id ?? ""));
			});
		}
	});

	test("переплат нет — отчёт говорит это прямо, а не молчит", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");

		const response = await app.inject({
			method: "GET",
			url: "/api/reports/receivables",
			headers: ctx.headers,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);

		assert.equal(body.totalPrepaidRub, 0, JSON.stringify(body.prepayments));
		assert.deepEqual(body.prepayments, []);
		assert.ok(body.note.includes("Переплат нет"), body.note);
	});

	test("загрузка по дням недели и часам заполнена", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");

		const response = await app.inject({
			method: "GET",
			url: "/api/reports/schedule-load",
			headers: ctx.headers,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);
		assert.equal(body.isEmpty, false);
		assert.ok(body.cells.length > 0);
		assert.ok(
			body.busiestWeekday !== null &&
				body.busiestWeekday >= 1 &&
				body.busiestWeekday <= 7,
		);
		assert.ok(
			body.busiestHour !== null &&
				body.busiestHour >= 0 &&
				body.busiestHour <= 23,
		);
	});

	test("сводка собирает всё одним запросом", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");

		const response = await app.inject({
			method: "GET",
			url: "/api/reports/summary",
			headers: ctx.headers,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);

		// [ANL-02] 10 000 руб получено минус 7 000 руб возвращено = 3 000 руб чистая выручка
		assert.equal(body.revenue.totalRub, 3_000);
		assert.equal(body.appointments.total, 4);
		assert.equal(body.receivables.totalDebtRub, 20_000);
		assert.equal(body.receivables.debtors, 1);
		assert.equal(body.isEmpty, false);
	});

	test("подмена x-organization-id не обходит 401/RLS для дебиторки, кресел и сводки", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");
		const spoofHeaders = {
			"x-organization-id": ctx.orgId,
			organizationid: ctx.orgId,
		};
		for (const url of [
			"/api/reports/chairs",
			"/api/reports/receivables",
			"/api/reports/schedule-load",
			"/api/reports/summary",
		]) {
			const unauth = await app.inject({ method: "GET", url, headers: spoofHeaders });
			assert.equal(unauth.statusCode, 401, `${url}: ${unauth.body}`);
		}

		const other = await createOtherOrgReportsSession("0431");
		try {
			const spoofed = await app.inject({
				method: "GET",
				url: "/api/reports/receivables",
				headers: { ...other.otherHeaders, ...spoofHeaders },
			});
			assert.equal(spoofed.statusCode, 200, spoofed.body);
			assert.equal(JSON.parse(spoofed.body).totalDebtRub, 0);

			await withTxLocalRlsTesterRole(
				{ tenantId: other.otherOrgId, selectTables: ["appointments", "payments", "treatment_items"] },
				async (tx) => {
					assert.equal(
						(await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ctx.orgId))).length,
						0,
					);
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
