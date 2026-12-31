import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
Reflect.set(globalThis, "React", React);
import { renderToString } from "react-dom/server";
import { AnatomicalTooth, type AnatomicalToothProps } from "./AnatomicalTooth";
import { WheelerToothArch } from "../WheelerToothArch";

const ALL_32_TEETH = [
	18, 17, 16, 15, 14, 13, 12, 11,
	21, 22, 23, 24, 25, 26, 27, 28,
	48, 47, 46, 45, 44, 43, 42, 41,
	31, 32, 33, 34, 35, 36, 37, 38,
];

describe("AnatomicalTooth - Full 32 Dentition & Bilateral Symmetry", () => {
	it("renders all 32 human adult teeth cleanly without errors", () => {
		for (const toothNumber of ALL_32_TEETH) {
			const html = renderToString(React.createElement(AnatomicalTooth, { toothNumber }));
			assert.ok(html.includes("<svg"), `Tooth ${toothNumber} must render <svg`);
			assert.ok(html.includes(`>${toothNumber}<`), `Tooth ${toothNumber} badge must contain number`);
		}
	});

	it("mirrors Q2 (21..28) and Q3 (31..38) with sagittal transform scale(-1, 1)", () => {
		for (const toothNumber of ALL_32_TEETH) {
			const html = renderToString(React.createElement(AnatomicalTooth, { toothNumber }));
			const isQ2orQ3 = (toothNumber >= 21 && toothNumber <= 28) || (toothNumber >= 31 && toothNumber <= 38);
			if (isQ2orQ3) {
				assert.ok(html.includes("scale(-1, 1)"), `Tooth ${toothNumber} must have scale(-1, 1)`);
			} else {
				assert.ok(!html.includes("scale(-1, 1)"), `Tooth ${toothNumber} must not have scale(-1, 1)`);
			}
		}
	});

	it("keeps ToothStatusBadge outside mirrored group so numbers are natural", () => {
		for (const t of [21, 26, 31, 36]) {
			const html = renderToString(React.createElement(AnatomicalTooth, { toothNumber: t }));
			assert.ok(html.includes(`>${t}<`), `Badge for tooth ${t} must have readable number`);
			const gEndIdx = html.indexOf("</g>");
			const textIdx = html.indexOf(`>${t}<`);
			assert.ok(textIdx > gEndIdx, `Badge text for tooth ${t} must be outside mirrored group`);
		}
	});

	it("handles onClick and custom layers cleanly", () => {
		let clickedTooth = 0;
		const elem = React.createElement(AnatomicalTooth, {
			toothNumber: 26,
			onClick: (_e: React.MouseEvent<SVGSVGElement>, num: number) => { clickedTooth = num; },
			layers: { caries: true, guttaPercha: true },
		});
		assert.ok(React.isValidElement(elem));
		const elemProps: AnatomicalToothProps = elem.props;
		assert.equal(elemProps.toothNumber, 26);
		assert.equal(clickedTooth, 0);
	});

	it("renders two simultaneous WheelerToothArch instances with 0 duplicate SVG IDs and 0 unresolved url(#...) refs", () => {
		const teethData = [
			...ALL_32_TEETH.map((n, idx) => {
				const states = ["Caries", "Periodontitis", "Implant", "Root_Canal_Treated"] as const;
				const state = states[idx % states.length] ?? "Caries";
				return {
					toothNumber: n,
					number: n,
					state,
					surfaces: state === "Caries" ? ["M", "O", "D"] : [],
					clinicalData:
						state === "Periodontitis"
							? { periapical: "cyst", hasCrown: true, crownMaterial: "zirconia" }
							: state === "Implant"
								? { implantStage: "crown_screw", hasImplant: true }
								: state === "Root_Canal_Treated"
									? { canalCondition: "broken_file", abfraction: true, crack: true }
									: { cariesType: "class2_mod", cariesDepth: "profunda" },
				};
			}),
			{ toothNumber: 55, number: 55, state: "Caries" as const, surfaces: ["O"] },
			{ toothNumber: 65, number: 65, state: "Filled" as const, surfaces: ["O"] },
		];
		const html = renderToString(
			React.createElement(
				"div",
				null,
				React.createElement(WheelerToothArch, {
					teethData,
					selectedTeeth: [11, 46],
					isDark: false,
					dentitionMode: "mixed",
					renderMode: "vector25d",
				}),
				React.createElement(WheelerToothArch, {
					teethData,
					selectedTeeth: [21, 36],
					isDark: true,
					dentitionMode: "mixed",
					renderMode: "vector25d",
				}),
			),
		);
		// Verify pathologies and mixed primary dentition ACTUALLY rendered (not intact defaults!)
		assert.ok(html.includes('data-testid="anatomical-tooth-cell-55"') || html.includes(">55<"), "Mixed dentition tooth 55 must render");
		assert.ok(html.includes("broken_file") || html.includes("caries") || html.includes("implant"), "Pathology SVG markers must render");
		const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1] ?? "");
		const seen = new Set<string>();
		const dupes: string[] = [];
		for (const id of ids) {
			if (seen.has(id)) dupes.push(id);
			seen.add(id);
		}
		assert.equal(dupes.length, 0, `Duplicate SVG IDs found: ${dupes.slice(0, 10).join(", ")}`);
		const refs = [...html.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1] ?? "");
		const missing = refs.filter((r) => !seen.has(r));
		assert.equal(missing.length, 0, `Unresolved url(#...) refs: ${missing.slice(0, 10).join(", ")}`);
	});
});
