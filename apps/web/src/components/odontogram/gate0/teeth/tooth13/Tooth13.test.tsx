import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import {
	TOOTH13_CUSPS,
	TOOTH13_GEOMETRY,
	TOOTH13_ROOTS_GEOMETRY,
	TOOTH13_PULP_GEOMETRY,
	TOOTH13_CARIES_GEOMETRY,
	TOOTH13_RESTORATION_GEOMETRY,
	TOOTH13_PERIAPICAL_GEOMETRY,
	Tooth13Container,
} from "./index";

describe("Tooth 13 Wheeler 2.0 - Upper Canine Full Spectrum Anatomy", () => {
	it("enforces longest maxillary root (apex 46.5, 4.0 -> 1.78x ratio) and parabolic CEJ", () => {
		const g = TOOTH13_ROOTS_GEOMETRY;
		assert.equal(g.apices.length, 1);
		assert.equal(g.canineApex.y, 4.0);
		assert.equal(g.canineApex.x, 46.5);
		assert.ok(g.canineApex.y < 10.0, "Canine root apex must be highest in maxilla");
		assert.ok(TOOTH13_GEOMETRY.cejCurve.includes("50.0,104.0"));
		assert.ok(TOOTH13_PERIAPICAL_GEOMETRY.radicularCyst.canine.lumen.length > 20);
		assert.ok(TOOTH13_CARIES_GEOMETRY.class5.media.crater.length > 20);
		assert.ok(TOOTH13_RESTORATION_GEOMETRY.caninePostPath.length > 20);
	});

	it("enforces single massive canal aligned to apex and canine pulp horn", () => {
		const p = TOOTH13_PULP_GEOMETRY;
		assert.equal(p.canals.length, 1);
		assert.equal(p.canals[0]?.id, "C");
		assert.equal(p.canals[0]?.apex.y, TOOTH13_ROOTS_GEOMETRY.canineApex.y);
	});

	it("enforces pentagonal canine crown with cusp tip at (51.5, 167.0)", () => {
		const c = TOOTH13_CUSPS;
		const cusp = c.find((x) => x.id === "C");
		assert.ok(cusp);
		assert.equal(cusp.apex.x, 51.5);
		assert.equal(cusp.apex.y, 167.0);
		assert.ok(cusp.labialRidgePath);
	});

	it("renders full clinical stack in Dark mode with warm VITA shaders", () => {
		const html = renderToStaticMarkup(
			React.createElement(Tooth13Container, {
				isDark: true,
				layers: {
					roots: true,
					crown: true,
					canals: true,
					pulp: true,
					guttaPercha: true,
					caries: true,
					cariesType: "class1",
					cariesDepth: "profunda",
					fiberPost: true,
					coreBuildUp: true,
					periapicalCondition: "cyst",
				},
				showBadge: true,
			}),
		);
		assert.ok(html.includes('id="tooth13-roots"'));
		assert.ok(html.includes('id="tooth13-endodontics"'));
		assert.ok(html.includes('id="tooth13-radicular-cyst"'));
		assert.ok(!html.includes("#dbeafe"));
	});
});
