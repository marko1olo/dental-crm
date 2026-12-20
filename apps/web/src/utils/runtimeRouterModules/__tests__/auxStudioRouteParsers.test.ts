import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCbctStudioRoute } from "../auxStudioRouteParsers";

describe("parseCbctStudioRoute", () => {
	it("routes ?cbct=demo and ?cbct=1 directly to standalone CBCT demo studio", () => {
		const demoRoute = parseCbctStudioRoute("http://127.0.0.1:5173/?cbct=demo");
		assert.equal(demoRoute.isCbctStudio, true);
		assert.equal(demoRoute.isDemo, true);

		const oneRoute = parseCbctStudioRoute("http://127.0.0.1:5173/?cbct=1&mode=panoramic");
		assert.equal(oneRoute.isCbctStudio, true);
		assert.equal(oneRoute.isDemo, true);
		assert.equal(oneRoute.mode, "panoramic");
	});

	it("preserves studio/standalone routes and ignores unrelated root routes", () => {
		const studioRoute = parseCbctStudioRoute("http://127.0.0.1:5173/?cbct=studio&demo=true&patientId=p1");
		assert.equal(studioRoute.isCbctStudio, true);
		assert.equal(studioRoute.isDemo, true);
		assert.equal(studioRoute.patientId, "p1");

		const plainRoot = parseCbctStudioRoute("http://127.0.0.1:5173/");
		assert.equal(plainRoot.isCbctStudio, false);
	});
});
