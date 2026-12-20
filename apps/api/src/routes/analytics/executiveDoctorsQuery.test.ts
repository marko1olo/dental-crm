import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractDepartmentPlansKopecks } from "./executiveDoctorsQuery.js";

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
