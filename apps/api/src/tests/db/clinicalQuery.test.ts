import assert from "node:assert";
import test, { beforeEach, describe } from "node:test";
import { db as apiDb, type TenantDb } from "../../db/client.js";
import { getClinicalRules } from "../../db/clinicalQuery.js";

function createSelectTx(rows: unknown[]): TenantDb {
	return new Proxy(apiDb, {
		get(target, prop, receiver) {
			if (prop === "select") {
				return () => ({
					from: () => ({
						where: async () => rows,
					}),
				});
			}
			return Reflect.get(target, prop, receiver);
		},
	});
}

describe("getClinicalRules", () => {
	beforeEach(() => {
		test.mock.restoreAll();
	});

	test("should return an empty array if no rules exist", async () => {
		const rules = await getClinicalRules("org1", createSelectTx([]));
		assert.deepEqual(rules, []);
	});

	test("should parse arrays correctly from json strings", async () => {
		const rules = await getClinicalRules(
			"org1",
			createSelectTx([
				{
					id: "1",
					organizationId: "org1",
					title: "Rule 1",
					category: "general",
					specialty: "therapist",
					action: "show_warning",
					severity: "warning",
					ownerRole: "doctor",
					triggerServiceIdsJson: '["1", "2"]',
					requiredServiceIdsJson: "[]",
					requiresCompletedServiceIdsJson: null,
					blockedServiceIdsJson: "invalid-json",
					condition: "none",
					warningText: "warning",
					patientText: "patient",
					isActive: true,
				},
			]),
		);
		assert.equal(rules.length, 1);
		const rule = rules[0];
		assert.ok(rule);
		assert.deepEqual(rule.triggerServiceIds, ["1", "2"]);
		assert.deepEqual(rule.requiredServiceIds, []);
		assert.deepEqual(rule.requiresCompletedServiceIds, []); // Should handle null
		assert.deepEqual(rule.blockedServiceIds, []); // Should handle invalid json
	});
});
