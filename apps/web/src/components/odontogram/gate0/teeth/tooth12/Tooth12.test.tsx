import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import {
	TOOTH12_CUSPS,
	TOOTH12_GEOMETRY,
	TOOTH12_ROOTS_GEOMETRY,
	TOOTH12_PULP_GEOMETRY,
	TOOTH12_CARIES_GEOMETRY,
	TOOTH12_RESTORATION_GEOMETRY,
	TOOTH12_PERIAPICAL_GEOMETRY,
	Tooth12Container,
} from "./index";

describe("Tooth 12 Wheeler 2.0 - Upper Lateral Incisor Full Spectrum Anatomy", () => {
	it("enforces slender root (apex 44.0, 18.0) with distal hook and parabolic CEJ", () => {
		const g = TOOTH12_ROOTS_GEOMETRY;
		assert.equal(g.apices.length, 1);
		assert.equal(g.lateralApex.y, 18.0);
		assert.equal(g.lateralApex.x, 44.0);
		assert.ok(g.lateralApex.x < 50.0, "Lateral incisor root apex must curve distally");
		assert.ok(TOOTH12_GEOMETRY.cejCurve.includes("50.0,104.0"));
		assert.ok(TOOTH12_PERIAPICAL_GEOMETRY.radicularCyst.lateral.lumen.length > 20);
		assert.ok(TOOTH12_CARIES_GEOMETRY.class5.media.crater.length > 20);
		assert.ok(TOOTH12_RESTORATION_GEOMETRY.lateralPostPath.length > 20);
	});

	it("enforces single slender root canal aligned to apex", () => {
		const p = TOOTH12_PULP_GEOMETRY;
		assert.equal(p.canals.length, 1);
		assert.equal(p.canals[0]?.id, "L");
		assert.equal(p.canals[0]?.apex.y, TOOTH12_ROOTS_GEOMETRY.lateralApex.y);
	});

	it("enforces incisal edge 4px higher than 11 at (72.0, 160.0) with rounded distal corner", () => {
		const c = TOOTH12_CUSPS;
		const incisal = c.find((x) => x.id === "I");
		assert.ok(incisal);
		assert.equal(incisal.apex.x, 72.0);
		assert.equal(incisal.apex.y, 160.0);
		assert.ok(incisal.ridgePath.includes("29.5,155.8"));
	});

	it("renders caries, restorations, periapical cyst and dark mode cleanly", () => {
		const html = renderToStaticMarkup(
			React.createElement(Tooth12Container, {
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
		assert.ok(html.includes('id="tooth12-roots"'));
		assert.ok(html.includes('id="tooth12-endodontics"'));
		assert.ok(html.includes('id="tooth12-radicular-cyst"'));
		assert.ok(!html.includes("#dbeafe"));
	});
});
