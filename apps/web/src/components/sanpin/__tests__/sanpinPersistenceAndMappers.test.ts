import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadSavedClinicAutoclaves } from "../sanpinCatalogData.js";

describe("Autoclaves zero fake serials", () => {
	it("loadSavedClinicAutoclaves omits fake serial numbers SN-MEL-88412 and SN-EUR-99824", () => {
		const autoclaves = loadSavedClinicAutoclaves();
		assert.ok(autoclaves.length > 0);
		for (const device of autoclaves) {
			assert.equal(device.serialNumber, "");
		}
		assert.equal(JSON.stringify(autoclaves).includes("SN-MEL-88412"), false);
		assert.equal(JSON.stringify(autoclaves).includes("SN-EUR-99824"), false);
	});
});
