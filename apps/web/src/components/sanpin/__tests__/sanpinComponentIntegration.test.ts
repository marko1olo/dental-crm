import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CLINIC_STERILIZERS } from "../sanpinCatalogData";

describe("Autoclave Sterilizer Catalog Verification", () => {
	it("verifies autoclave unit catalog presets and chamber volume limits without foreign brands", () => {
		assert.ok(CLINIC_STERILIZERS.length >= 3);
		const primaryUnit = CLINIC_STERILIZERS.find((u) => u.chamberVolumeLiters === 22);
		assert.ok(primaryUnit);
		assert.equal(primaryUnit.chamberVolumeLiters, 22);
		assert.equal(CLINIC_STERILIZERS.some((u) => /Melag|Euronda|W&H/i.test(u.model)), false);
	});
});
