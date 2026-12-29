import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = path.dirname(fileURLToPath(import.meta.url));

describe("FamilyCombinedBillingModal Mandate 8b Decomposition Invariants", () => {
	it("verifies legacy duplicate FamilyCombinedBillingModal is decommissioned in favor of CashRegisterStudioModal SSOT", () => {
		const legacyModalPath = path.resolve(currentDir, "../FamilyCombinedBillingModal.tsx");
		const ssotModalPath = path.resolve(currentDir, "../../cashbox/CashRegisterStudioModal.tsx");
		assert.equal(fs.existsSync(legacyModalPath), false);
		assert.equal(fs.existsSync(ssotModalPath), true);
	});
});
