import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildSurgicalDrillProtocolA4Html } from "./SurgicalDrillProtocolA4Sheet";

describe("SurgicalDrillProtocolA4Sheet escapeHtml SSOT", () => {
	test("XSS payloads in studyTitle, sleeveSystem, brand, and passportReferenceId are escaped", () => {
		const payload = `<img src=x onerror="alert('1')">&`;
		const html = buildSurgicalDrillProtocolA4Html({
			studyTitle: payload,
			sleeveSystem: payload,
			boneClass: "D2",
			passportReferenceId: payload,
			implants: [
				{
					id: "imp-1",
					toothFdi: 36,
					brand: payload,
					diameterMm: 4.0,
					lengthMm: 10.0,
					apexMm: [0, 0, -10],
					platformMm: [0, 0, 0],
					sleeveOffsetMm: 9.0,
					sleeveOuterDiameterMm: 5.0,
					sleeveHeightMm: 4.5,
					prostheticConnection: "conical_hex",
				},
			],
			biomechanics: {
				protocolType: "single_implant",
				jaw: "mandible",
				apSpreadMm: 0,
				supportPolygonAreaMm2: 0,
				cantileverLeftMm: 0,
				cantileverRightMm: 0,
				maxAllowedCantileverMm: 10,
				maxCantileverRatio: 0,
				cantileverOverload: false,
				optimalInsertionPathUnit: [0, 0, 1],
				maxFixtureDivergenceDeg: 0,
				maxProstheticDivergenceDeg: 0,
				minBodyDistanceMm: 99,
				minSleeveClearanceMm: 99,
				passiveFitStatus: "optimal",
				implants: [],
				collisions: [],
				warnings: [],
			},
		});
		assert.equal(html.includes(payload), false);
		assert.ok(html.includes("&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;&amp;"));
	});
});
