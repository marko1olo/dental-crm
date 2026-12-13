import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import {
	TOOTH14_CUSPS,
	TOOTH14_GEOMETRY,
	TOOTH14_ROOTS_GEOMETRY,
	TOOTH14_PULP_GEOMETRY,
	TOOTH14_CARIES_GEOMETRY,
	TOOTH14_RESTORATION_GEOMETRY,
	TOOTH14_PERIAPICAL_GEOMETRY,
	Tooth14Container,
} from "./index";

describe("Tooth 14 Wheeler 2.0 - Upper First Premolar Full Spectrum Anatomy", () => {
	it("enforces 2 separated slender roots (B 37,22 + P 63,18, crotch 50,82) and parabolic CEJ", () => {
		const g = TOOTH14_ROOTS_GEOMETRY;
		assert.equal(g.apices.length, 2);
		assert.equal(g.buccalApex.y, 22.0);
		assert.equal(g.palatalApex.y, 18.0);
		assert.equal(g.bifurcationCrotch.y, 82.0);
		assert.ok(g.mesialRadicularGroove.length > 0);
		assert.ok(TOOTH14_GEOMETRY.cejCurve.includes("50.0,106.0"));
		assert.ok(TOOTH14_PERIAPICAL_GEOMETRY.radicularCyst.palatal.lumen.length > 20);
		assert.ok(TOOTH14_CARIES_GEOMETRY.class5.media.core.length > 20);
		assert.ok(TOOTH14_RESTORATION_GEOMETRY.palatalFiberPostPath.length > 20);
	});

	it("enforces 2 root canals (B and P) aligned to separated root apices", () => {
		const p = TOOTH14_PULP_GEOMETRY;
		assert.equal(p.canals.length, 2);
		assert.deepEqual(p.canals.map((c) => c.id), ["B", "P"]);
		assert.equal(p.canals[0]?.apex.x, TOOTH14_ROOTS_GEOMETRY.buccalApex.x);
		assert.equal(p.canals[1]?.apex.x, TOOTH14_ROOTS_GEOMETRY.palatalApex.x);
	});

	it("enforces ovoid crown anatomy with buccal cusp tip at (51.5, 163.0)", () => {
		const b = TOOTH14_CUSPS.find((x) => x.id === "B");
		assert.ok(b);
		assert.equal(b.apex.x, 51.5);
		assert.equal(b.apex.y, 163.0);
	});

	it("renders full clinical stack in Dark mode with warm VITA shaders", () => {
		const html = renderToStaticMarkup(
			React.createElement(Tooth14Container, {
				isDark: true,
				layers: {
					roots: true,
					crown: true,
					canals: true,
					pulp: true,
					guttaPercha: true,
					caries: true,
					cariesType: "class2_mo",
					fiberPost: true,
					coreBuildUp: true,
					periapicalCondition: "cyst",
				},
				showBadge: true,
			}),
		);
		assert.ok(html.includes('id="tooth14-roots"'));
		assert.ok(html.includes('id="tooth14-endodontics"'));
		assert.ok(html.includes('id="tooth14-radicular-cyst"'));
		assert.ok(!html.includes("#dbeafe"));
	});
});
