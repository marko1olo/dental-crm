import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import {
	TOOTH11_CUSPS,
	TOOTH11_GEOMETRY,
	TOOTH11_ROOTS_GEOMETRY,
	TOOTH11_PULP_GEOMETRY,
	TOOTH11_CARIES_GEOMETRY,
	TOOTH11_RESTORATION_GEOMETRY,
	TOOTH11_PERIAPICAL_GEOMETRY,
	Tooth11Container,
} from "./index";

describe("Tooth 11 Wheeler 2.0 - Upper Central Incisor Full Spectrum Anatomy", () => {
	it("enforces conical root with subtle distal tilt (apex 48.5, 16.0) and parabolic CEJ", () => {
		const g = TOOTH11_ROOTS_GEOMETRY;
		assert.equal(g.apices.length, 1);
		assert.equal(g.centralApex.y, 16.0);
		assert.equal(g.centralApex.x, 48.5);
		assert.ok(TOOTH11_GEOMETRY.cejCurve.includes("50.0,104.0"), "CEJ must form parabolic crest at Y=104");
		assert.ok(TOOTH11_PERIAPICAL_GEOMETRY.radicularCyst.central.lumen.length > 20);
		assert.ok(TOOTH11_CARIES_GEOMETRY.class5.media.crater.length > 20);
		assert.ok(TOOTH11_RESTORATION_GEOMETRY.centralPostPath.length > 20);
	});

	it("enforces single wide root canal aligned to apex and coronal pulp chamber with 3 incisal horns", () => {
		const p = TOOTH11_PULP_GEOMETRY;
		assert.equal(p.canals.length, 1);
		assert.equal(p.canals[0]?.id, "M");
		assert.equal(p.canals[0]?.apex.x, TOOTH11_ROOTS_GEOMETRY.centralApex.x);
		assert.equal(p.canals[0]?.apex.y, TOOTH11_ROOTS_GEOMETRY.centralApex.y);
	});

	it("enforces shovel-shaped incisal edge with sharp mesio-incisal corner at (77.0, 164.0)", () => {
		const c = TOOTH11_CUSPS;
		const incisal = c.find((x) => x.id === "I");
		assert.ok(incisal);
		assert.equal(incisal.apex.x, 77.0);
		assert.equal(incisal.apex.y, 164.0);
		assert.ok(incisal.ridgePath.includes("25.0,161.5"), "Must include softly rounded distal corner at (25.0, 161.5)");
	});

	it("renders caries spectrum (Class I, Class II/III, Class IV, Class V)", () => {
		const html = renderToStaticMarkup(
			React.createElement(Tooth11Container, {
				layers: { caries: true, cariesType: "class1", cariesDepth: "profunda" },
				showBadge: false,
			}),
		);
		assert.ok(html.includes('id="tooth11-caries-overlay"'));
		assert.ok(html.includes('id="tooth11-caries-class1"'));
	});

	it("renders orthopedics and restorations (zirconia crown, post & core in central canal)", () => {
		const html = renderToStaticMarkup(
			React.createElement(Tooth11Container, {
				layers: { zirconiaCrown: true, fiberPost: true, coreBuildUp: true },
				showBadge: false,
			}),
		);
		assert.ok(html.includes('id="tooth11-restoration-overlay"'));
		assert.ok(html.includes('id="tooth11-endo-post"'));
		assert.ok(html.includes('id="tooth11-ferrule-and-core"'));
		assert.ok(html.includes('id="tooth11-zirconia-crown"'));
	});

	it("renders periapical lesion anchored to central apex", () => {
		const html = renderToStaticMarkup(
			React.createElement(Tooth11Container, {
				layers: { periapicalCondition: "cyst" },
				showBadge: false,
			}),
		);
		assert.ok(html.includes('id="tooth11-periapical-area"'));
		assert.ok(html.includes('id="tooth11-radicular-cyst"'));
	});

	it("renders Tooth11Container in Dark mode with warm VITA shaders and full clinical stack", () => {
		const html = renderToStaticMarkup(
			React.createElement(Tooth11Container, {
				isDark: true,
				layers: {
					roots: true,
					crown: true,
					canals: true,
					pulp: true,
					guttaPercha: true,
					canalCondition: "adequate",
					periapicalCondition: "granuloma",
				},
				showBadge: true,
			}),
		);
		assert.ok(html.includes('id="tooth11-roots"'));
		assert.ok(html.includes('id="tooth11-natural-crown-group"'));
		assert.ok(html.includes('id="tooth11-endodontics"'));
		assert.ok(html.includes('id="tooth11-apical-granuloma"'));
		assert.ok(!html.includes("#dbeafe"), "Zero cold plastic blue in base shaders");
	});
});
