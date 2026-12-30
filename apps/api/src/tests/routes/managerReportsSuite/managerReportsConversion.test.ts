import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { appointments, clinics, patients } from "../../../db/schema.js";
import { currentMonthPeriod } from "../../../services/reports/managerReports.js";
import { withFixtureTenant } from "../../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../../support/rlsTesterRole.js";
import {
	ManagerReportsTestContext,
	createOtherOrgReportsSession,
	setupReportsContext,
	teardownReportsContext,
} from "./fixture.js";

describe("отчёты руководителю: воронка приемов, конверсия и эффект напоминаний", () => {
	let ctx: ManagerReportsTestContext;
	let app: FastifyInstance;

	before(async () => {
		ctx = await setupReportsContext("0421");
		app = ctx.app;
	});

	after(async () => {
		await teardownReportsContext(ctx);
	});

	test("воронка приёмов даёт потери и доли", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");

		const response = await app.inject({
			method: "GET",
			url: "/api/reports/appointments",
			headers: ctx.headers,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);

		assert.equal(body.total, 4);
		assert.equal(body.byStatus.completed, 2);
		assert.equal(body.byStatus.cancelled, 1);
		assert.equal(body.byStatus.no_show, 1);
		// Именно этот показатель клиника уменьшает напоминаниями.
		assert.equal(body.lostAppointments, 2);
		assert.equal(body.completionRate, 0.5);
	});

	test("первичный считается по первому приёму за всю историю, а не в периоде", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");

		const response = await app.inject({
			method: "GET",
			url: "/api/reports/patient-flow",
			headers: ctx.headers,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);

		// «Старый» пациент был на приёме год назад, поэтому в этом месяце он
		// повторный. «Новый» — первичный. Считать «первый в периоде» нельзя:
		// тогда оба оказались бы первичными.
		assert.equal(body.newTotal, 1, JSON.stringify(body));
		assert.equal(body.returningTotal, 1, JSON.stringify(body));
	});

	/**
	 * МЕСЯЦ ВОРОНКИ — КАЛЕНДАРНОЕ ПОНЯТИЕ ПОЯСА КЛИНИКИ, А НЕ ПОЯСА СЕССИИ БАЗЫ.
	 */
	test("месяц воронки берётся в поясе клиники, а не в поясе сессии базы", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");

		const FAR_ZONE = "Asia/Kamchatka";
		const monthIn = (zone: string, at: Date): string => {
			const parts = new Map(
				new Intl.DateTimeFormat("en-CA", {
					timeZone: zone,
					year: "numeric",
					month: "2-digit",
				})
					.formatToParts(at)
					.map((part) => [part.type, part.value]),
			);
			return `${parts.get("year")}-${parts.get("month")}`;
		};

		const clinicMonthStart = currentMonthPeriod(new Date(), FAR_ZONE).from;
		const justAfterMonthStart = new Date(
			clinicMonthStart.getTime() + 30 * 60_000,
		);
		const clinicMonth = monthIn(FAR_ZONE, justAfterMonthStart);
		const previousMonth = monthIn(
			FAR_ZONE,
			new Date(clinicMonthStart.getTime() - 60 * 60_000),
		);

		const { boundaryPatient, boundaryAppointment } = await withFixtureTenant(
			ctx.orgId,
			async (tx) => {
				await tx
					.update(clinics)
					.set({ timezone: FAR_ZONE })
					.where(eq(clinics.id, ctx.clinicId));
				const [seededPatient] = await tx
					.insert(patients)
					.values({
						organizationId: ctx.orgId,
						fullName: "Ночной Пациент Границевич",
					})
					.returning({ id: patients.id });
				const [seededAppointment] = await tx
					.insert(appointments)
					.values({
						organizationId: ctx.orgId,
						patientId: seededPatient?.id ?? "",
						status: "completed",
						startsAt: justAfterMonthStart,
						endsAt: new Date(justAfterMonthStart.getTime() + 30 * 60_000),
					})
					.returning({ id: appointments.id });
				return {
					boundaryPatient: seededPatient,
					boundaryAppointment: seededAppointment,
				};
			},
		);

		try {
			const from = new Date(
				clinicMonthStart.getTime() - 2 * 60 * 60_000,
			).toISOString();
			const response = await app.inject({
				method: "GET",
				url: `/api/reports/patient-flow?from=${encodeURIComponent(from)}`,
				headers: ctx.headers,
			});
			assert.equal(response.statusCode, 200, response.body);
			const body = JSON.parse(response.body);
			const buckets = body.points.map(
				(point: { bucket: string }) => point.bucket,
			);

			assert.ok(
				buckets.includes(clinicMonth),
				`${clinicMonth} нет в ${JSON.stringify(buckets)}`,
			);
			assert.ok(
				!buckets.includes(previousMonth),
				`приём попал в предыдущий месяц ${previousMonth}: месяц снова считается в поясе сессии — ${JSON.stringify(buckets)}`,
			);
		} finally {
			await withFixtureTenant(ctx.orgId, async (tx) => {
				await tx
					.delete(appointments)
					.where(eq(appointments.id, boundaryAppointment?.id ?? ""));
				await tx
					.delete(patients)
					.where(eq(patients.id, boundaryPatient?.id ?? ""));
				await tx
					.update(clinics)
					.set({ timezone: "Europe/Moscow" })
					.where(eq(clinics.id, ctx.clinicId));
			});
		}
	});

	/**
	 * ПОЯС ЧИТАЕТСЯ И ТОГДА, КОГДА КЛИЕНТ ПРИСЛАЛ ОБЕ ГРАНИЦЫ ПЕРИОДА.
	 */
	test("месяц воронки берётся в поясе клиники и когда клиент прислал обе границы", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");

		const FAR_ZONE = "Asia/Kamchatka";
		const monthIn = (zone: string, at: Date): string => {
			const parts = new Map(
				new Intl.DateTimeFormat("en-CA", {
					timeZone: zone,
					year: "numeric",
					month: "2-digit",
				})
					.formatToParts(at)
					.map((part) => [part.type, part.value]),
			);
			return `${parts.get("year")}-${parts.get("month")}`;
		};

		const clinicMonthStart = currentMonthPeriod(new Date(), FAR_ZONE).from;
		const justAfterMonthStart = new Date(
			clinicMonthStart.getTime() + 30 * 60_000,
		);
		const clinicMonth = monthIn(FAR_ZONE, justAfterMonthStart);
		const previousMonth = monthIn(
			FAR_ZONE,
			new Date(clinicMonthStart.getTime() - 60 * 60_000),
		);

		const { boundaryPatient, boundaryAppointment } = await withFixtureTenant(
			ctx.orgId,
			async (tx) => {
				await tx
					.update(clinics)
					.set({ timezone: FAR_ZONE })
					.where(eq(clinics.id, ctx.clinicId));
				const [seededPatient] = await tx
					.insert(patients)
					.values({
						organizationId: ctx.orgId,
						fullName: "Панельный Пациент Границевич",
					})
					.returning({ id: patients.id });
				const [seededAppointment] = await tx
					.insert(appointments)
					.values({
						organizationId: ctx.orgId,
						patientId: seededPatient?.id ?? "",
						status: "completed",
						startsAt: justAfterMonthStart,
						endsAt: new Date(justAfterMonthStart.getTime() + 30 * 60_000),
					})
					.returning({ id: appointments.id });
				return {
					boundaryPatient: seededPatient,
					boundaryAppointment: seededAppointment,
				};
			},
		);

		try {
			const from = new Date(
				clinicMonthStart.getTime() - 3 * 60 * 60_000,
			).toISOString();
			const to = new Date(
				justAfterMonthStart.getTime() + 3 * 60 * 60_000,
			).toISOString();
			const response = await app.inject({
				method: "GET",
				url: `/api/reports/patient-flow?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
				headers: ctx.headers,
			});
			assert.equal(response.statusCode, 200, response.body);
			const body = JSON.parse(response.body);
			const buckets = body.points.map(
				(point: { bucket: string }) => point.bucket,
			);

			assert.ok(
				buckets.includes(clinicMonth),
				`${clinicMonth} нет в ${JSON.stringify(buckets)}: с обеими границами маршрут снова не читает пояс клиники`,
			);
			assert.ok(
				!buckets.includes(previousMonth),
				`приём попал в предыдущий месяц ${previousMonth}: с обеими границами месяц считается в поясе сессии — ${JSON.stringify(buckets)}`,
			);
		} finally {
			await withFixtureTenant(ctx.orgId, async (tx) => {
				await tx
					.delete(appointments)
					.where(eq(appointments.id, boundaryAppointment?.id ?? ""));
				await tx
					.delete(patients)
					.where(eq(patients.id, boundaryPatient?.id ?? ""));
				await tx
					.update(clinics)
					.set({ timezone: "Europe/Moscow" })
					.where(eq(clinics.id, ctx.clinicId));
			});
		}
	});

	test("эффект напоминаний: малая выборка помечена, а не выдана за вывод", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");

		const response = await app.inject({
			method: "GET",
			url: "/api/reports/reminder-effect",
			headers: ctx.headers,
		});
		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);

		assert.ok(body.reminded, response.body);
		assert.ok(body.notReminded, response.body);

		assert.equal(body.enoughData, false, JSON.stringify(body));
		assert.ok(body.caveat.includes("Данных мало"), body.caveat);
		assert.equal(typeof body.smallestGroupSize, "number");

		for (const group of [body.reminded, body.notReminded]) {
			assert.equal(
				group.lost,
				group.cancelled + group.noShow,
				JSON.stringify(group),
			);
			if (group.appointments === 0) {
				assert.equal(
					group.lostRate,
					null,
					"доля потерь без приёмов должна быть прочерком, а не нулём",
				);
			}
		}
	});

	test("подмена x-organization-id не обходит 401/RLS для воронки приёмов и потока пациентов", async () => {
		assert.ok(ctx.databaseAvailable, "PostgreSQL 18 недоступен для теста отчётов");
		const spoofHeaders = {
			"x-organization-id": ctx.orgId,
			organizationid: ctx.orgId,
		};
		for (const url of [
			"/api/reports/appointments",
			"/api/reports/patient-flow",
			"/api/reports/reminder-effect",
		]) {
			const unauth = await app.inject({ method: "GET", url, headers: spoofHeaders });
			assert.equal(unauth.statusCode, 401, `${url}: ${unauth.body}`);
		}

		const other = await createOtherOrgReportsSession("0421");
		try {
			const spoofed = await app.inject({
				method: "GET",
				url: "/api/reports/appointments",
				headers: { ...other.otherHeaders, ...spoofHeaders },
			});
			assert.equal(spoofed.statusCode, 200, spoofed.body);
			assert.equal(JSON.parse(spoofed.body).total, 0);

			await withTxLocalRlsTesterRole(
				{ tenantId: other.otherOrgId, selectTables: ["appointments", "patients"] },
				async (tx) => {
					assert.equal(
						(await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, ctx.orgId))).length,
						0,
					);
					assert.equal(
						(await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ctx.orgId))).length,
						0,
					);
				},
			);
		} finally {
			await other.cleanup();
		}
	});
});
