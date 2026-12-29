import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	appointments,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../tests/support/fixtureOrganizations.js";
import {
	calculateDoctorRebookingPercent,
	extractDepartmentPlansKopecks,
	parseStrictBigIntKopecks,
	queryExecutiveDepartmentsAndDoctors,
	toSafeKopecksNumber,
} from "./executiveDoctorsQuery.js";

describe("extractDepartmentPlansKopecks", () => {
	it("возвращает пустой объект для null, undefined, примитивов и массивов", () => {
		for (const invalid of [null, undefined, 123, "schedule", true, []]) {
			assert.deepEqual(
				extractDepartmentPlansKopecks(invalid),
				{},
				`Ожидался пустой объект для некорректного clinicSchedule: ${JSON.stringify(invalid)}`,
			);
		}
	});

	it("отсеивает NaN, Infinity, отрицательные значения, ноль, дробные суб-копейки, строки и неизвестные ключи", () => {
		const result = extractDepartmentPlansKopecks({
			departmentPlansKopecks: {
				therapy: Number.NaN,
				orthopedics: Number.POSITIVE_INFINITY,
				surgery_implantation: -500_000,
				orthodontics: 0,
				pediatric: 0.2,
				unknown_dept: 999_999,
			},
		});
		assert.deepEqual(
			result,
			{},
			"Битые или нецелевые значения не должны попадать в план выручки отделений",
		);

		const mixed = extractDepartmentPlansKopecks({
			departmentPlansKopecks: {
				therapy: "500000",
				orthopedics: Number.NEGATIVE_INFINITY,
				surgery_implantation: 1_500_000.6,
				orthodontics: null,
				pediatric: 250_000,
			},
		});
		assert.deepEqual(
			mixed,
			{
				surgery_implantation: 1_500_001,
				pediatric: 250_000,
			},
			"Должны сохраняться только конечные положительные числовые планы с округлением до копейки",
		);
	});

	it("соблюдает приоритет departmentPlansKopecks над устаревшим departmentPlans и корректно падает на резерв", () => {
		assert.deepEqual(
			extractDepartmentPlansKopecks({
				departmentPlansKopecks: { therapy: 1_000_000 },
				departmentPlans: { therapy: 2_000_000, pediatric: 500_000 },
			}),
			{ therapy: 1_000_000 },
			"При наличии объекта departmentPlansKopecks должен использоваться именно он",
		);

		assert.deepEqual(
			extractDepartmentPlansKopecks({
				departmentPlansKopecks: {},
				departmentPlans: { therapy: 2_000_000 },
			}),
			{},
			"Явно пустой объект departmentPlansKopecks не должен молча подтягивать старый departmentPlans",
		);

		assert.deepEqual(
			extractDepartmentPlansKopecks({
				departmentPlansKopecks: [],
				departmentPlans: { therapy: 2_000_000, orthodontics: 750_000 },
			}),
			{ therapy: 2_000_000, orthodontics: 750_000 },
			"Если departmentPlansKopecks отсутствует или повреждён (массив), должен применяться departmentPlans",
		);
	});
});

describe("parseStrictBigIntKopecks & toSafeKopecksNumber", () => {
	it("сохраняет точность bigint > 2^53 - 1 и отвергает потерю точности при преобразовании в number", () => {
		const beyondMaxSafe = "9007199254740993";
		const parsed = parseStrictBigIntKopecks(beyondMaxSafe, "dept.revenueKopecks");
		assert.equal(parsed, 9007199254740993n);
		assert.equal(parseStrictBigIntKopecks(9007199254740993n, "dept.revenueKopecks"), 9007199254740993n);
		assert.equal(parseStrictBigIntKopecks(125_000, "dept.revenueKopecks"), 125_000n);
		assert.equal(toSafeKopecksNumber(125_000n, "dept.revenueKopecks"), 125_000);
		assert.throws(() => toSafeKopecksNumber(parsed, "dept.revenueKopecks"), RangeError);
	});

	it("отвергает null, undefined, пустую/битую строку, NaN и unsafe integer вместо тихого || 0", () => {
		for (const bad of [null, undefined, "", "   ", "abc", "12.5", {}]) {
			assert.throws(() => parseStrictBigIntKopecks(bad, "test.field"), TypeError);
		}
		for (const badNum of [Number.NaN, Number.POSITIVE_INFINITY, 12.5, Number.MAX_SAFE_INTEGER + 1]) {
			assert.throws(() => parseStrictBigIntKopecks(badNum, "test.field"), RangeError);
		}
	});
});

describe("calculateDoctorRebookingPercent", () => {
	it("возвращает null при 0 пациентах или некорректной базе вместо фейкового 0%", () => {
		assert.equal(calculateDoctorRebookingPercent(0, 0), null);
		assert.equal(calculateDoctorRebookingPercent(3, 0), null);
		assert.equal(calculateDoctorRebookingPercent(0, -5), null);
		assert.equal(calculateDoctorRebookingPercent(0, Number.NaN), null);
	});

	it("вычисляет честный процент повторной записи в [0..100] и зажимает переполнение", () => {
		assert.equal(calculateDoctorRebookingPercent(0, 5), 0);
		assert.equal(calculateDoctorRebookingPercent(-2, 5), 0);
		assert.equal(calculateDoctorRebookingPercent(3, 4), 75);
		assert.equal(calculateDoctorRebookingPercent(2, 3), 67);
		assert.equal(calculateDoctorRebookingPercent(5, 5), 100);
		assert.equal(calculateDoctorRebookingPercent(8, 5), 100);
	});
});

describe("queryExecutiveDepartmentsAndDoctors — PG18 correlated rebookingPercent", () => {
	it("считает ненулевой rebookingPercent через alias(appointments, 'a1') и игнорирует отменённые записи", async () => {
		const orgId = fixtureUuid("execDocRebook", 1);
		const doctorId = fixtureUuid("execDocRebook", 2);
		const patientReturnedId = fixtureUuid("execDocRebook", 3);
		const patientSingleId = fixtureUuid("execDocRebook", 4);
		const appt1Id = fixtureUuid("execDocRebook", 5);
		const appt2Id = fixtureUuid("execDocRebook", 6);
		const appt3Id = fixtureUuid("execDocRebook", 7);
		const appt4CancelledId = fixtureUuid("execDocRebook", 8);

		await purgeFixtureOrganizations([orgId]);

		const base = new Date("2026-12-10T09:00:00.000Z");
		const from = new Date("2026-12-01T00:00:00.000Z");
		const to = new Date("2026-12-31T23:59:59.999Z");

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Повторной Записи",
				});
				await tx.insert(users).values({
					id: doctorId,
					organizationId: orgId,
					fullName: "Орлов Алексей Викторович",
					role: "therapist",
				});
				await tx.insert(patients).values([
					{
						id: patientReturnedId,
						organizationId: orgId,
						fullName: "Пациент Повторный",
						phone: "+79990001122",
					},
					{
						id: patientSingleId,
						organizationId: orgId,
						fullName: "Пациент Разовый",
						phone: "+79990003344",
					},
				]);
				await tx.insert(appointments).values([
					{
						id: appt1Id,
						organizationId: orgId,
						patientId: patientReturnedId,
						doctorUserId: doctorId,
						startsAt: base,
						endsAt: new Date(base.getTime() + 45 * 60_000),
						status: "completed",
					},
					{
						id: appt2Id,
						organizationId: orgId,
						patientId: patientReturnedId,
						doctorUserId: doctorId,
						startsAt: new Date(base.getTime() + 7 * 24 * 3600_000),
						endsAt: new Date(base.getTime() + 7 * 24 * 3600_000 + 45 * 60_000),
						status: "planned",
					},
					{
						id: appt3Id,
						organizationId: orgId,
						patientId: patientSingleId,
						doctorUserId: doctorId,
						startsAt: new Date(base.getTime() + 2 * 3600_000),
						endsAt: new Date(base.getTime() + 2 * 3600_000 + 30 * 60_000),
						status: "completed",
					},
					{
						id: appt4CancelledId,
						organizationId: orgId,
						patientId: patientSingleId,
						doctorUserId: doctorId,
						startsAt: new Date(base.getTime() + 10 * 24 * 3600_000),
						endsAt: new Date(base.getTime() + 10 * 24 * 3600_000 + 30 * 60_000),
						status: "cancelled",
					},
				]);
			});

			const res = await queryExecutiveDepartmentsAndDoctors(orgId, from, to);
			assert.equal(res.topDoctors.length, 1, "Ожидалась ровно 1 строка врача");
			const firstDoctor = res.topDoctors[0];
			assert.ok(firstDoctor && "rebookingPercent" in firstDoctor);
			assert.equal(
				firstDoctor.rebookingPercent,
				50,
				"Ровно 1 из 2 пациентов имеет повторную неотменённую запись (50%); без alias(a1) запрос даёт ложные 0%",
			);
			assert.equal(firstDoctor.specialty, "Врач-стоматолог-терапевт");
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("не подставляет фантомную специальность или сырой код роли для doctor без specialties", async () => {
		const orgId = fixtureUuid("execDocRebook", 21);
		const doctorId = fixtureUuid("execDocRebook", 22);
		const patientId = fixtureUuid("execDocRebook", 23);
		const apptId = fixtureUuid("execDocRebook", 24);
		await purgeFixtureOrganizations([orgId]);
		const base = new Date("2026-12-10T09:00:00.000Z");
		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Без Специальности",
				});
				await tx.insert(users).values({
					id: doctorId,
					organizationId: orgId,
					fullName: "Белова Анна Сергеевна",
					role: "doctor",
					specialties: [],
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Пациент Один",
					phone: "+79990005566",
				});
				await tx.insert(appointments).values({
					id: apptId,
					organizationId: orgId,
					patientId,
					doctorUserId: doctorId,
					startsAt: base,
					endsAt: new Date(base.getTime() + 30 * 60_000),
					status: "completed",
				});
			});
			const res = await queryExecutiveDepartmentsAndDoctors(
				orgId,
				new Date("2026-12-01T00:00:00.000Z"),
				new Date("2026-12-31T23:59:59.999Z"),
			);
			assert.equal(res.topDoctors.length, 1);
			assert.equal(res.topDoctors[0]?.specialty, "");
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});
});
