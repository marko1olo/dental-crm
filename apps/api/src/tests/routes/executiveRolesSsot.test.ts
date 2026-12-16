import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	executiveRolesFromMatrix,
	isExecutiveRole,
	roleHasPermission,
} from "../../security/permissionsModules/permissionChecks.js";
import { ROLE_PERMISSIONS } from "../../security/permissionsModules/permissionMatrix.js";

/**
 * S14-2: EXECUTIVE_ROLES — ХАРДКОД-ДУБЛИКАТ МАТРИЦЫ.
 *
 * Guard аналитики держал собственный Set ролей (owner, manager, director,
 * chief_doctor, head_doctor, accountant), а сетевой маршрут — второй такой же.
 * При изменении матрицы прав копии молча расходятся с ней: роль теряет доступ
 * к P&L или получает его мимо матрицы.
 *
 * Исправление: executive-роль выводится из SSOT — это роли, которым матрица
 * выдала право analytics.pnl. Тест охраняет саму производность: множество
 * обязано совпадать с матрицей, а не с любым рукописным списком.
 */
describe("executive-роли выводятся из SSOT-матрицы (S14-2)", () => {
	it("производное множество совпадает с ролями, которым матрица выдала analytics.pnl", () => {
		const fromMatrix = new Set(
			Object.keys(ROLE_PERMISSIONS).filter((role) =>
				ROLE_PERMISSIONS[role]?.includes("analytics.pnl"),
			),
		);
		const derived = executiveRolesFromMatrix();
		assert.deepEqual(
			[...derived].sort(),
			[...fromMatrix].sort(),
			"executive-роли не совпадают с матрицей — производность сломана",
		);
	});

	it("владелец, главврач, управляющий и бухгалтер проходят проверку права", () => {
		for (const role of ["owner", "head_doctor", "manager", "accountant"]) {
			assert.equal(
				isExecutiveRole(role),
				true,
				`роль ${role} из матрицы не прошла`,
			);
		}
	});

	it("легаси-написания director и chief_doctor проходят как алиасы", () => {
		assert.equal(isExecutiveRole("director"), true);
		assert.equal(isExecutiveRole("chief_doctor"), true);
	});

	it("роль с собственной строкой матрицы доверяет только ей: admin не executive", () => {
		// Общая гранулярная матрица нормализует admin к owner, но у admin есть
		// СОБСТВЕННАЯ строка в ROLE_PERMISSIONS — отфильтрованная от analytics.*
		// (Мандат 8n). Членство обязано доверять ей, а не канонизации.
		assert.equal(isExecutiveRole("admin"), false);
		assert.equal(isExecutiveRole("senior_admin"), false);
		assert.equal(isExecutiveRole("administrator"), false);
		assert.equal(isExecutiveRole("registrar"), false);
		assert.equal(isExecutiveRole("doctor"), false);
		assert.equal(isExecutiveRole(null), false);
		assert.equal(isExecutiveRole("unknown_role"), false);
	});

	it("админ и ресепшен не входят: их строка матрицы без analytics.pnl", () => {
		for (const role of ["admin", "senior_admin", "administrator", "registrar"]) {
			assert.equal(
				roleHasPermission(role, "analytics.pnl"),
				false,
				`роль ${role} получила analytics.pnl мимо матрицы`,
			);
			assert.equal(
				executiveRolesFromMatrix().has(role),
				false,
				`роль ${role} попала в executive-множество`,
			);
		}
	});
});
