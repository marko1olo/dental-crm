import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import {
	TOOTH45_CUSPS,
	TOOTH45_GEOMETRY,
	TOOTH45_PULP_GEOMETRY,
	Tooth45Container,
} from "./index";

describe("Tooth45 Wheeler Ch. 11 Second Mandibular Premolar Anatomical Invariants", () => {
	it("enforces Wheeler 3-cusp anatomy (1 Buccal, 2 Lingual: ML, DL)", () => {
		assert.equal(TOOTH45_CUSPS.length, 3);
		const ids = TOOTH45_CUSPS.map((c) => c.id);
		assert.deepEqual(ids, ["B", "ML", "DL"]);
		const buccal = TOOTH45_CUSPS.find((c) => c.id === "B");
		const ml = TOOTH45_CUSPS.find((c) => c.id === "ML");
		const dl = TOOTH45_CUSPS.find((c) => c.id === "DL");
		assert.ok(buccal && ml && dl, "All 3 Wheeler cusps must be defined");
		assert.ok(buccal.apex.y < ml.apex.y, "Buccal cusp is tallest");
		assert.ok(ml.apex.y <= dl.apex.y, "ML cusp is larger/taller than DL cusp");
	});

	it("defines classical Y-shaped fissure pattern with central pit and renders it in Tooth45Container", () => {
		assert.equal(TOOTH45_GEOMETRY.yFissureStem, "M 49.5,23.5 L 49.5,31.0");
		assert.equal(TOOTH45_GEOMETRY.yFissureMesialArm, "M 49.5,23.5 C 44.5,22.0 40.0,22.0 35.0,23.0");
		assert.equal(TOOTH45_GEOMETRY.yFissureDistalArm, "M 49.5,23.5 C 54.5,22.0 59.0,22.0 64.0,23.0");
		assert.deepEqual(TOOTH45_GEOMETRY.centralPit, { x: 49.5, y: 23.5, cx: 49.5, cy: 23.5, r: 1.2 });

		const html = renderToStaticMarkup(React.createElement(Tooth45Container, { presetId: "intact" }));
		const expectedFissuresPath = TOOTH45_GEOMETRY.fissuresYPattern.map((f) => f.d).join(" ");
		assert.ok(html.includes(expectedFissuresPath), "Rendered SVG must include classical Y-fissure geometry path");
	});

	it("maintains Wheeler 2.0 parabolic CEJ (X=28..72, Y=62 -> 71)", () => {
		const path = TOOTH45_GEOMETRY.crownMonolithPath;
		assert.ok(path.includes("28.0,62.0"));
		assert.ok(path.includes("72.0,62.0"));
	});

	it("models 1 powerful single conical root with developmental depression (Y=153, ratio 1.72x)", () => {
		const apex = TOOTH45_GEOMETRY.apex;
		assert.equal(apex.x, 46.0);
		assert.equal(apex.y, 153.0);
		assert.ok(TOOTH45_GEOMETRY.rootSulcus);
		assert.ok(TOOTH45_GEOMETRY.rootSulcusHighlight);
	});

	it("defines 1 single wide central oval canal inside conical root", () => {
		const canals = TOOTH45_PULP_GEOMETRY.canals;
		assert.equal(canals.length, 1);
		assert.equal(canals[0]?.id, "Main");
		assert.equal(canals[0]?.orifice.x, 50.0);
		assert.equal(canals[0]?.apex.x, 46.1);
	});

	it("renders Tooth45Container with default precision badge (R=14, cy=176)", () => {
		const html = renderToStaticMarkup(
			React.createElement(Tooth45Container, { presetId: "intact" }),
		);
		assert.ok(html.includes("<svg"));
		assert.ok(html.includes("viewBox=\"0 0 100 218\""));
		assert.ok(html.includes("id=\"tooth45-roots\""));
		assert.ok(html.includes("id=\"tooth45-natural-crown-group\""));
		assert.ok(html.includes("r=\"14\""));
		assert.ok(html.includes("cy=\"176\""));
	});

	it("renders endodontic obturation and pathology layers seamlessly", () => {
		const htmlEndo = renderToStaticMarkup(
			React.createElement(Tooth45Container, {
				layers: {
					roots: true,
					crown: true,
					canals: true,
					pulp: false,
					guttaPercha: true,
					canalCondition: "adequate",
				},
			}),
		);
		assert.ok(htmlEndo.includes("id=\"tooth45-endodontics\""));
		assert.ok(htmlEndo.includes("id=\"tooth45-canal-Main\""));
	});
});
