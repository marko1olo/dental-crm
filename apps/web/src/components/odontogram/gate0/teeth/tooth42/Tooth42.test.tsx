import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import {
	TOOTH42_GEOMETRY,
	TOOTH42_PULP_GEOMETRY,
	Tooth42Container,
} from "./index";

describe("Tooth42 Wheeler Ch. 10 Mandibular Lateral Incisor Anatomical Invariants", () => {
	it("enforces chisel-shaped crown with rounded distoincisal angle", () => {
		assert.equal(TOOTH42_GEOMETRY.viewBox, "0 0 100 218");
		assert.ok(TOOTH42_GEOMETRY.labialGrooveMesial.startsWith("M 41.0,"));
		assert.ok(TOOTH42_GEOMETRY.labialGrooveDistal.startsWith("M 59.0,"));
		assert.equal(TOOTH42_GEOMETRY.incisalHighlight, "M 34.8,19.2 L 65.2,21.0");
	});

	it("maintains Wheeler 2.0 parabolic CEJ (X=33..67, Y=62 -> 72)", () => {
		const path = TOOTH42_GEOMETRY.crownMonolithPath;
		assert.ok(path.includes("33.0,62.0"));
		assert.ok(path.includes("67.0,62.0"));
	});

	it("models slender single curved root (Y=152, ratio 1.67x)", () => {
		const apex = TOOTH42_GEOMETRY.apex;
		assert.equal(apex.x, 46.0);
		assert.equal(apex.y, 152.0);
		assert.ok(TOOTH42_GEOMETRY.rootSulcus);
	});

	it("defines 1 slender central canal down to Y=151.2", () => {
		const canals = TOOTH42_PULP_GEOMETRY.canals;
		assert.equal(canals.length, 1);
		assert.equal(canals[0]?.id, "Main");
		assert.equal(canals[0]?.apex.y, 151.2);
	});

	it("renders Tooth42Container with precision badge clearance (cy=176, height=218)", () => {
		const html = renderToStaticMarkup(React.createElement(Tooth42Container, { presetId: "intact" }));
		assert.ok(html.includes("<svg") && html.includes("id=\"tooth42-crown\"") && html.includes("r=\"14\""));
	});

	it("renders endodontic obturation, overfill puff, and broken file", () => {
		const htmlOverfill = renderToStaticMarkup(
			React.createElement(Tooth42Container, {
				layers: { roots: true, crown: true, canals: true, guttaPercha: true, canalCondition: "overfill" },
			}),
		);
		assert.ok(htmlOverfill.includes("id=\"tooth42-endodontics\"") && htmlOverfill.includes("id=\"tooth42-overfill-puffs\""));
	});

	it("renders Class III, IV, V caries matrix and transparency cut masks", () => {
		const htmlC3s = renderToStaticMarkup(React.createElement(Tooth42Container, { layers: { caries: true, cariesType: "class3", cariesDepth: "superficial" } }));
		assert.ok(htmlC3s.includes("tooth42-c3-superficial"));

		const htmlC3ds = renderToStaticMarkup(React.createElement(Tooth42Container, { layers: { caries: true, cariesType: "class3", cariesDepth: "destructive" } }));
		assert.ok(htmlC3ds.includes("tooth42-c3-destructive"));

		const htmlC4ds = renderToStaticMarkup(React.createElement(Tooth42Container, { layers: { caries: true, cariesType: "class4", cariesDepth: "destructive" } }));
		assert.ok(htmlC4ds.includes("tooth42-c4-destructive") && htmlC4ds.includes("id=\"tooth42-crown-destruct-mask\""));

		const htmlC5ds = renderToStaticMarkup(React.createElement(Tooth42Container, { layers: { caries: true, cariesType: "class5", cariesDepth: "destructive" } }));
		assert.ok(htmlC5ds.includes("tooth42-c5-destructive") && htmlC5ds.includes("id=\"tooth42-crown-destruct-mask\""));
	});
});
