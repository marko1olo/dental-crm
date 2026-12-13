import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import {
	TOOTH15_CUSPS,
	TOOTH15_GEOMETRY,
	TOOTH15_ROOTS_GEOMETRY,
	TOOTH15_PULP_GEOMETRY,
	Tooth15Container,
} from "./index";

describe("Tooth 15 Wheeler 2.0 - Upper Second Premolar Full Spectrum Anatomy", () => {
	it("enforces single oval root (apex 48.5, 19.0) and parabolic CEJ", () => {
		const g = TOOTH15_ROOTS_GEOMETRY;
		assert.equal(g.apices.length, 1);
		assert.equal(g.rootApex.x, 48.5);
		assert.equal(g.rootApex.y, 19.0);
		assert.ok(TOOTH15_GEOMETRY.cejCurve.includes("50.0,106.0"));
	});

	it("enforces single central root canal aligned to root apex", () => {
		const p = TOOTH15_PULP_GEOMETRY;
		assert.equal(p.canals.length, 1);
		assert.equal(p.canals[0]?.id, "P");
		assert.equal(p.canals[0]?.apex.y, TOOTH15_ROOTS_GEOMETRY.rootApex.y);
	});

	it("enforces buccal crown anatomy with central buccal cusp at (50, 162)", () => {
		const b = TOOTH15_CUSPS.find((x) => x.id === "B");
		assert.ok(b);
		assert.equal(b.apex.x, 50);
		assert.equal(b.apex.y, 162);
	});

	it("renders full clinical stack in Dark mode with warm VITA shaders", () => {
		const html = renderToStaticMarkup(
			React.createElement(Tooth15Container, {
				isDark: true,
				layers: {
					pulp: true,
					canals: true,
					guttaPercha: true,
					caries: true,
					cariesType: "class1",
					cariesDepth: "profunda",
					zirconiaCrown: true,
					postCore: true,
					periapicalCondition: "cyst",
				},
				showBadge: false,
			}),
		);
		assert.ok(html.includes('id="tooth15-endodontics"'));
		assert.ok(html.includes('id="tooth15-restorations"'));
		assert.ok(html.includes('id="tooth15-periapical-cyst"'));
		assert.ok(!html.includes("#dbeafe"));
	});
});
