import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as staffModule from "../staff/index.js";
import { staffRoleEnumValues, staffRoleSchema as canonicalStaffRoleSchema } from "../security/staffValidation.js";
import { staffRoleSchema as facadeStaffRoleSchema } from "../schemas/index.js";
import { staffRoleSchema as rootStaffRoleSchema } from "../index.js";

/**
 * F-05 (S08): контракт SSOT ролей сотрудника.
 *
 * Канонический набор — staffRoleEnumValues (15 ролей, RBAC-матрица).
 * Ранее существовали три ручных копии staffRoleSchema, одна из которых
 * (staff/staffTasksEngine.ts) принимала фантомные роли ("nurse",
 * "coordinator", "technician", "management"), отсутствующие в RBAC.
 * Фантомная копия удалена (F-06); оставшаяся экспортная поверхность
 * обязана совпадать с SSOT байт-в-байт.
 */

const PHANTOM_ROLES = ["nurse", "coordinator", "technician", "management"] as const;

function enumValues(schema: { options: readonly string[] }): readonly string[] {
	return schema.options;
}

describe("SSOT ролей сотрудника (F-05): один канонический staffRoleSchema", () => {
	test("фасад schemas экспортирует производный от staffRoleEnumValues набор", () => {
		assert.deepEqual(enumValues(facadeStaffRoleSchema), staffRoleEnumValues);
	});

	test("корневой фасад @dental/shared экспортирует тот же канонический набор", () => {
		assert.deepEqual(enumValues(rootStaffRoleSchema), staffRoleEnumValues);
	});

	test("модуль staff не экспортирует конкурирующий staffRoleSchema (гвардейский храповик F-06)", () => {
		const exported = (staffModule as Record<string, unknown>).staffRoleSchema;
		if (exported !== undefined) {
			assert.deepEqual(enumValues(exported as typeof facadeStaffRoleSchema), staffRoleEnumValues);
		}
	});

	test("фантомные роли вне RBAC-матрицы отвергаются канонической схемой", () => {
		for (const phantom of PHANTOM_ROLES) {
			assert.throws(
				() => canonicalStaffRoleSchema.parse(phantom),
				`${phantom} не должен проходить валидацию канонической роли`,
			);
		}
	});
});
