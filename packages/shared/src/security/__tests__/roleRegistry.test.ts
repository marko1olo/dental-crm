import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	EXTENDED_ROLE_VALUES,
	ROLE_ALIAS_MAP,
	ROLE_REGISTRY,
	STAFF_ROLE_VALUES,
	extendedRoleSchema,
	normalizeStaffRole,
	resolveRoleOrUnknown,
	resolveRoleStrict,
	staffRoleEnumValues,
	staffRoleSchema,
} from "../index.js";
import { staffRoleSchema as schemaFromAiAndEgisz } from "../../schemas/aiAndEgiszSchemas.js";
import { settingsStaffRoleSchema } from "../../settings/registryTypes.js";

describe("roleRegistry SSOT (Zero-DDL)", () => {
	it("has zero duplicates in STAFF_ROLE_VALUES, EXTENDED_ROLE_VALUES and settingsStaffRoleSchema", () => {
		assert.strictEqual(STAFF_ROLE_VALUES.length, 16);
		assert.strictEqual(new Set(STAFF_ROLE_VALUES).size, STAFF_ROLE_VALUES.length);

		assert.strictEqual(EXTENDED_ROLE_VALUES.length, 18);
		assert.strictEqual(new Set(EXTENDED_ROLE_VALUES).size, EXTENDED_ROLE_VALUES.length);

		assert.strictEqual(staffRoleSchema, schemaFromAiAndEgisz);
		assert.strictEqual(staffRoleEnumValues, STAFF_ROLE_VALUES);
		assert.deepStrictEqual(staffRoleSchema.options, STAFF_ROLE_VALUES);
		assert.deepStrictEqual(extendedRoleSchema.options, EXTENDED_ROLE_VALUES);

		const settingsOpts = settingsStaffRoleSchema.options;
		assert.strictEqual(new Set(settingsOpts).size, settingsOpts.length);
		assert.strictEqual(settingsOpts.length, 17);
		assert.strictEqual(
			settingsOpts.filter((role) => role === "system_admin").length,
			1,
		);
	});

	it("defines complete Russian labels and strict metadata for every role in EXTENDED_ROLE_VALUES", () => {
		const registryKeys = Object.keys(ROLE_REGISTRY);
		assert.strictEqual(registryKeys.length, EXTENDED_ROLE_VALUES.length);

		for (const role of EXTENDED_ROLE_VALUES) {
			const entry = ROLE_REGISTRY[role];
			assert.ok(entry, `Missing ROLE_REGISTRY entry for ${role}`);
			assert.strictEqual(entry.id, role);
			assert.ok(entry.labelRu.trim().length > 0, `Empty labelRu for ${role}`);
			assert.ok(entry.shortLabelRu.trim().length > 0, `Empty shortLabelRu for ${role}`);
			assert.ok(entry.sentenceLowerRu.trim().length > 0, `Empty sentenceLowerRu for ${role}`);
			assert.strictEqual(
				entry.sentenceLowerRu,
				entry.sentenceLowerRu.toLowerCase(),
				`sentenceLowerRu must be lowercase for ${role}`,
			);
			assert.strictEqual(entry.labelRu.includes("..."), false);
		}

		// Security & P&L invariants
		assert.strictEqual(ROLE_REGISTRY.owner.executivePnl, true);
		assert.strictEqual(ROLE_REGISTRY.admin.executivePnl, false);
		assert.strictEqual(ROLE_REGISTRY.admin.assignable, false);
		assert.strictEqual(ROLE_REGISTRY.admin.invitable, false);
		assert.strictEqual(ROLE_REGISTRY.system_admin.executivePnl, false);
		assert.strictEqual(ROLE_REGISTRY.system_admin.adminTier, "it_admin");
		assert.strictEqual(ROLE_REGISTRY.owner.adminTier, "owner");
		assert.strictEqual(ROLE_REGISTRY.doctor.executivePnl, false);
		assert.strictEqual(ROLE_REGISTRY.registrar.executivePnl, false);
		assert.strictEqual(ROLE_REGISTRY.senior_admin.executivePnl, false);
		assert.strictEqual(ROLE_REGISTRY.lab_technician.assignable, false);
		assert.strictEqual(ROLE_REGISTRY.network_callcenter.invitable, false);
	});

	it("never maps admin to owner and resolves explicit aliases cleanly", () => {
		assert.strictEqual("admin" in ROLE_ALIAS_MAP, false);
		assert.strictEqual("superadmin" in ROLE_ALIAS_MAP, false);
		assert.strictEqual("chief" in ROLE_ALIAS_MAP, false);
		assert.strictEqual("sanitary" in ROLE_ALIAS_MAP, false);

		assert.strictEqual(resolveRoleStrict("admin"), "admin");
		assert.strictEqual(resolveRoleStrict("ADMIN"), "admin");
		assert.strictEqual(resolveRoleStrict("owner"), "owner");
		assert.strictEqual(resolveRoleStrict("director"), "owner");
		assert.strictEqual(resolveRoleStrict("chief_doctor"), "head_doctor");
		assert.strictEqual(resolveRoleStrict("chief_medical_officer"), "head_doctor");
		assert.strictEqual(resolveRoleStrict("nurse"), "senior_nurse");
		assert.strictEqual(resolveRoleStrict("head_nurse"), "senior_nurse");
		assert.strictEqual(resolveRoleStrict("lab_technician"), "dental_technician");
		assert.strictEqual(resolveRoleStrict("network_callcenter"), "call_center_operator");
		assert.strictEqual(resolveRoleStrict("reception"), "registrar");
		assert.strictEqual(resolveRoleStrict("receptionist"), "registrar");
		assert.strictEqual(resolveRoleStrict("therapist"), "doctor");
		assert.strictEqual(resolveRoleStrict("bookkeeper"), "accountant");
	});

	it("resolves system_admin honestly and fails closed on unknown, empty, superadmin, and prototype keys", () => {
		assert.strictEqual(resolveRoleStrict("system_admin"), "system_admin");
		assert.strictEqual(resolveRoleStrict("  SYSTEM_ADMIN  "), "system_admin");
		assert.strictEqual(resolveRoleOrUnknown("system_admin"), "system_admin");

		for (const bad of [
			null,
			undefined,
			"",
			"   ",
			"superadmin",
			"bogus",
			"chief",
			"sanitary",
			"toString",
			"constructor",
			"__proto__",
		]) {
			assert.strictEqual(resolveRoleStrict(bad), null, `Expected null for ${String(bad)}`);
			assert.strictEqual(
				resolveRoleOrUnknown(bad),
				"unknown",
				`Expected "unknown" for ${String(bad)}`,
			);
			assert.strictEqual(
				normalizeStaffRole(bad),
				null,
				`Expected normalizeStaffRole(${String(bad)}) === null`,
			);
		}
	});
});
