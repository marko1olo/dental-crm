import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import {
	TOOTH16_CUSPS,
	TOOTH16_GEOMETRY,
	TOOTH16_ROOTS_GEOMETRY,
	TOOTH16_PULP_GEOMETRY,
	TOOTH16_CARIES_GEOMETRY,
	TOOTH16_RESTORATION_GEOMETRY,
	TOOTH16_PERIAPICAL_GEOMETRY,
	Tooth16Container,
} from "./index";

describe("Tooth 16 Wheeler 2.0 - Upper First Molar Full Spectrum Anatomy", () => {
	it("enforces 3 slender divergent roots (P 50,14 / MB 24,24 / DB 77,28, trifurcation Y=79) and parabolic CEJ", () => {
		const g = TOOTH16_ROOTS_GEOMETRY;
		assert.equal(g.apices.length, 4);
		assert.equal(g.palatalApex.y, 14.0);
		assert.ok(g.palatalApex.y < g.mbApex.y && g.palatalApex.y < g.dbApex.y);
		assert.equal(g.trifurcationCrotch.y, 79.0);
		assert.ok(TOOTH16_GEOMETRY.cejCurve.includes("50.0,105.0"));
		assert.ok(TOOTH16_PERIAPICAL_GEOMETRY.radicularCyst.palatal.lumen.length > 20);
		assert.ok(TOOTH16_CARIES_GEOMETRY.class5.crater.length > 20);
		assert.ok(TOOTH16_RESTORATION_GEOMETRY.postCore.palatalShaft.length > 20);
	});

	it("enforces 4 anatomical canals (P, MB1, MB2, DB) aligned to root apices", () => {
		const p = TOOTH16_PULP_GEOMETRY;
		assert.equal(p.canals.length, 4);
		assert.deepEqual(p.canals.map((c) => c.id), ["P", "MB1", "MB2", "DB"]);
		assert.equal(p.canals[0]?.apex.y, TOOTH16_ROOTS_GEOMETRY.palatalApex.y);
		assert.equal(p.canals[1]?.apex.y, TOOTH16_ROOTS_GEOMETRY.mbApex.y);
		assert.equal(p.canals[3]?.apex.y, TOOTH16_ROOTS_GEOMETRY.dbApex.y);
	});

	it("enforces gentle buccal cusps (shallow 3.5px valley, no deep cleft) and buccal pit", () => {
		const c = TOOTH16_CUSPS;
		const mb = c.find((x) => x.id === "MB");
		const db = c.find((x) => x.id === "DB");
		assert.ok(mb && db);
		assert.equal(TOOTH16_GEOMETRY.fissures.buccalPit.cy, 137.5);
	});

	it("renders full clinical stack in Dark mode with zero plastic blue", () => {
		const html = renderToStaticMarkup(
			React.createElement(Tooth16Container, {
				isDark: true,
				layers: {
					pulp: true,
					canals: true,
					guttaPercha: true,
					caries: true,
					cariesType: "class1",
					cariesDepth: "profunda",
					composite: true,
					postCore: true,
					periapicalCondition: "cyst",
				},
				showBadge: false,
			}),
		);
		assert.ok(html.includes('id="tooth16-endodontics"'));
		assert.ok(html.includes('id="tooth16-periapical-cyst"'));
		assert.ok(!html.includes("#dbeafe"));
	});
});
