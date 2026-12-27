/**
 * DENTE Dental CRM — 6G React 19 Behavioral Test Suite for Hybrid 3D Odontogram (W57C / H-30)
 *
 * Verifies real rendered DOM/SVG output of WheelerToothArch, Raster3dToothLayer,
 * Raster3dPathologyOverlay, ArchGingivalMarginOverlay, and DisplayModesToggles:
 * 1. Local 32-tooth WebP atlas presence & <= 480 KB budget (0 external CDN)
 * 2. Dual-mode rendering ("raster3d" vs "vector25d") & dir="ltr" RTL protection
 * 3. Zero duplicate SVG #id across all 32 teeth & dual simultaneous mounts
 * 4. Implant root-amputation clip mask & planned implant guide
 * 5. Full clinical pathology matrix from live ToothData (caries/multiply, secondary caries, fillings,
 *    6 crown materials, veneer, endo/canals/post/resection/periapical, perio pockets/recession/furcation/BOP/mobility)
 * 6. Arch-aligned bridge bar across 24-25-26 (0px sag on molar 26)
 * 7. Dark mode safe opacity (zero CSS filter on SVG <g>) & automatic Wheeler 2.0 fallback for pediatric 51-85 & failed sprites
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WheelerToothArch } from "../../../WheelerToothArch";
import { DisplayModesToggles } from "../../../DisplayModesToggles";
import type { ToothData } from "../../../ToothChart";
import { buildGingivalArchGeometry } from "../../../anatomicalDualArch/ArchGingivalMarginOverlay";
import {
	getAllCanonical3dSpriteUrls,
	getCanonicalArchMidlineGapPx,
	getCanonicalCellWidthPx,
	getFurcationPoint,
	getTooth3dAnchor,
	getVector25dCejSpec,
	markOdontogram3dSpriteFailed,
	RASTER_3D_LOWER_BRIDGE_BRACKET_Y,
	RASTER_3D_UPPER_BRIDGE_BRACKET_Y,
	RASTER_3D_UPPER_BRIDGE_CONNECTOR_Y,
	resetOdontogram3dSpriteCache,
} from "../index";

const ALL_32_FDI = [
	18, 17, 16, 15, 14, 13, 12, 11,
	21, 22, 23, 24, 25, 26, 27, 28,
	48, 47, 46, 45, 44, 43, 42, 41,
	31, 32, 33, 34, 35, 36, 37, 38,
] as const;

const RICH_CLINICAL_CASE: readonly ToothData[] = [
	{ toothNumber: 18, state: "Impacted" },
	{ toothNumber: 17, state: "Crown", material: "pfm_crown" },
	{ toothNumber: 16, state: "Root_Canal_Treated", periapicalLesion: true, periapicalLesionSize: "small", hasPost: true, postType: "fiber" },
	{ toothNumber: 15, state: "Caries", surfaces: ["D", "O"] },
	{ toothNumber: 14, state: "Filled", surfaces: ["M", "O"], material: "composite" },
	{ toothNumber: 12, state: "Veneer" },
	{ toothNumber: 11, state: "Filled", surfaces: ["M"], material: "composite", hasSecondaryCaries: true },
	{ toothNumber: 22, state: "Pulpitis", surfaces: ["D"] },
	{ toothNumber: 23, state: "Recession", gingivalRecession: 3 },
	{ toothNumber: 24, state: "Bridge_Abutment", bridgeRole: "pillar", material: "zirconia" },
	{ toothNumber: 25, state: "Bridge", bridgeRole: "pontic", material: "zirconia" },
	{ toothNumber: 26, state: "Bridge_Abutment", bridgeRole: "pillar", material: "zirconia" },
	{ toothNumber: 27, state: "Periodontitis", periapicalLesion: true, periapicalLesionSize: "large" },
	{ toothNumber: 28, state: "Missing" },
	{ toothNumber: 48, state: "Missing" },
	{ toothNumber: 47, state: "Implant" },
	{ toothNumber: 46, state: "Crown", material: "gold" },
	{ toothNumber: 45, state: "Planned_Implant" },
	{ toothNumber: 44, state: "Calculus" },
	{ toothNumber: 43, state: "Periodontitis_Moderate", pocketDepthMm: 6 },
	{ toothNumber: 42, state: "Mobility_2", mobility: 2 },
	{ toothNumber: 41, state: "Bleeding", bopSites: ["M", "V"] },
	{ toothNumber: 32, state: "Gingivitis" },
	{ toothNumber: 33, state: "Planned_Crown" },
	{ toothNumber: 34, state: "Root" },
	{ toothNumber: 35, state: "Resection", canalObturationLevel: "full", hasApicoectomy: true },
	{ toothNumber: 36, state: "Periodontitis_Severe", furcationGrade: 2, pocketDepthMm: 9 },
	{ toothNumber: 37, state: "Caries", surfaces: ["O", "C"] },
	{ toothNumber: 38, state: "Defective_Restoration", surfaces: ["O"], material: "amalgam" },
];

function collectSvgElementIds(html: string): string[] {
	const ids: string[] = [];
	const re = /\bid="([^"]+)"/g;
	let m: RegExpExecArray | null = re.exec(html);
	while (m !== null) {
		if (m[1]) ids.push(m[1]);
		m = re.exec(html);
	}
	return ids;
}

describe("W57C Hybrid 3D Odontogram 6G Verification Suite", () => {
	it("1. Ships all 32 local WebP sprites <= 480 KB with zero external CDN references", () => {
		const urls = getAllCanonical3dSpriteUrls();
		assert.equal(urls.length, 32, "Manifest must cover all 32 permanent FDI teeth");

		const webRootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../../..");
		const publicDir = path.join(webRootDir, "public");
		let totalBytes = 0;
		for (const url of urls) {
			assert.ok(url.startsWith("/assets/odontogram/3d-v1/t"), `Local relative path expected: ${url}`);
			assert.equal(url.includes("http"), false, `External CDN forbidden: ${url}`);
			const diskPath = path.join(publicDir, url.replace(/^\//, ""));
			assert.ok(fs.existsSync(diskPath), `Missing WebP sprite on disk: ${diskPath}`);
			const stat = fs.statSync(diskPath);
			assert.ok(stat.size > 1000, `Sprite too small/corrupt: ${diskPath} (${stat.size} B)`);
			totalBytes += stat.size;
		}
		assert.ok(
			totalBytes <= 480 * 1024,
			`Total WebP atlas must stay <= 480 KB, got ${(totalBytes / 1024).toFixed(1)} KB`,
		);
	});

	it("2. Renders dual-mode (raster3d vs vector25d) with dir='ltr' RTL protection", () => {
		const html3d = renderToStaticMarkup(
			React.createElement(WheelerToothArch, {
				teethData: RICH_CLINICAL_CASE,
				renderMode: "raster3d",
				showGingivalMargin: true,
			}),
		);
		assert.ok(html3d.includes('dir="ltr"'), "WheelerToothArch root must lock dir='ltr' against RTL mirroring");
		assert.ok(html3d.includes('data-render-mode="raster3d"'));
		for (const fdi of ALL_32_FDI) {
			assert.ok(
				html3d.includes(`data-testid="raster3d-tooth-svg-${fdi}"`),
				`3D SVG missing for tooth ${fdi}`,
			);
			assert.ok(
				html3d.includes(`/assets/odontogram/3d-v1/t${fdi}.webp`),
				`3D WebP sprite href missing for tooth ${fdi}`,
			);
		}

		const htmlVec = renderToStaticMarkup(
			React.createElement(WheelerToothArch, {
				teethData: RICH_CLINICAL_CASE,
				renderMode: "vector25d",
				showGingivalMargin: true,
			}),
		);
		assert.ok(htmlVec.includes('data-render-mode="vector25d"'));
		assert.ok(htmlVec.includes('data-testid="arch-gingival-margin-upper"'));
		assert.ok(htmlVec.includes('data-testid="arch-gingival-margin-lower"'));
		assert.ok(htmlVec.includes('data-testid="v25d-bridge-24" data-connect-left="false" data-connect-right="true"'), "vector25d must render 24-25 bridge connector without bleeding to 23");
		assert.ok(htmlVec.includes('data-testid="v25d-bridge-25" data-connect-left="true" data-connect-right="true"'), "vector25d must render 25 pontic bridge connectors");
		assert.ok(htmlVec.includes('data-testid="v25d-pontic-crown-25"'), "vector25d must render full ovate pontic crown 25");
		assert.ok(htmlVec.includes('data-testid="v25d-bridge-26" data-connect-left="true" data-connect-right="false"'), "vector25d must render 25-26 bridge connector without bleeding to 27");
		assert.ok(htmlVec.includes('data-testid="v25d-planned-implant-45"'), "vector25d must render planned implant 45 dashed guide");
		assert.ok(htmlVec.includes('data-testid="v25d-pocket-43"'), "vector25d must render pocket probe 43");
		assert.ok(htmlVec.includes('data-testid="v25d-mobility-42"'), "vector25d must render mobility arcs 42");
		assert.ok(htmlVec.includes('data-testid="v25d-furcation-36"'), "vector25d must render furcation 36");
		assert.equal(htmlVec.includes("raster3d-tooth-svg-16"), false, "vector25d must render Wheeler vector, not raster3d");
	});

	it("3. Guarantees strictly zero duplicate SVG #id across 32 teeth and simultaneous arch mounts", () => {
		const htmlSingle = renderToStaticMarkup(
			React.createElement(WheelerToothArch, {
				teethData: RICH_CLINICAL_CASE,
				renderMode: "raster3d",
			}),
		);
		const idsSingle = collectSvgElementIds(htmlSingle);
		const uniqueSingle = new Set(idsSingle);
		assert.equal(
			idsSingle.length,
			uniqueSingle.size,
			`Duplicate SVG #id detected in single raster3d arch (${idsSingle.length} vs ${uniqueSingle.size})`,
		);

		const htmlDual = renderToStaticMarkup(
			React.createElement(
				React.Fragment,
				null,
				React.createElement(WheelerToothArch, { teethData: RICH_CLINICAL_CASE, renderMode: "raster3d" }),
				React.createElement(WheelerToothArch, { teethData: RICH_CLINICAL_CASE, renderMode: "vector25d" }),
			),
		);
		const idsDual = collectSvgElementIds(htmlDual);
		const uniqueDual = new Set(idsDual);
		assert.equal(
			idsDual.length,
			uniqueDual.size,
			`Duplicate SVG #id detected across dual mounted arches (${idsDual.length} vs ${uniqueDual.size})`,
		);
	});

	it("4. Renders full clinical SVG overlay stack: implant root cutout, caries multiply, crowns, endo, perio, level bridge 24-26", () => {
		const html = renderToStaticMarkup(
			React.createElement(WheelerToothArch, {
				teethData: RICH_CLINICAL_CASE,
				renderMode: "raster3d",
				showGingivalMargin: true,
			}),
		);

		// Implant on 47: natural root amputated via crown clip-path + titanium fixture rendered
		assert.ok(html.includes('data-testid="r3d-implant-47"'), "Implant 47 fixture must render");
		assert.ok(
			/clip-path="url\(#[^"]*r3d-47-crown\)"/.test(html),
			"Implant 47 must clip natural 3D sprite to crown-only mask (root cutout)",
		);
		// Planned implant on 45 (masked crown fill + anatomical outline ending at real occlusal edge, never -40)
		assert.ok(html.includes('data-testid="r3d-planned-implant-45"'), "Planned implant 45 guide must render");
		assert.ok(html.includes('data-testid="r3d-planned-crown-45"'), "Planned implant 45 must render dashed planned crown silhouette");
		assert.ok(/data-testid="r3d-planned-crown-45"[^>]*>.*?mask="url\(#[^"]*r3d-45-sil\)"/.test(html), "Planned crown 45 fill must mask to 3D sprite silhouette");
		const crown45Match = html.match(/data-testid="r3d-planned-crown-45">([\s\S]*?)<\/g>/);
		assert.ok(crown45Match?.[1], "Planned crown 45 group must have child paths");
		assert.ok(crown45Match[1].includes('stroke-dasharray="10 6"') && !crown45Match[1].includes(' -40 stroke-dasharray'), "Planned crown 45 outline must stay at real occlusal edge");
		const dashed45Match = crown45Match[1].match(/<path d="([^"]+)"[^>]*stroke-dasharray="10 6"/);
		assert.ok(dashed45Match?.[1] && !dashed45Match[1].includes("-40"), "Planned crown 45 dashed outline must not extend to farY=-40");

		// Caries with mix-blend-mode:multiply on 15 (DO) and 37 (OC)
		assert.ok(html.includes('data-testid="r3d-caries-15"'));
		assert.ok(html.includes("mix-blend-mode:multiply"), "Caries & crowns must preserve 3D shading via multiply blend");

		// Fillings (14 MO, 11 M secondary caries, 38 defective amalgam)
		assert.ok(html.includes('data-testid="r3d-filling-14"'));
		assert.ok(html.includes('data-testid="r3d-filling-11"'));
		assert.ok(html.includes('data-testid="r3d-filling-38"'));

		// Crowns (17 PFM, 46 Gold, 33 Planned) + Veneer (12) + Radix (34) + Impacted (18) + Missing sockets (28/48)
		assert.ok(html.includes('data-testid="r3d-crown-17"'));
		assert.ok(html.includes('data-testid="r3d-crown-46"'));
		assert.ok(/r3d-(?:46-)?gold\)"/.test(html), "Gold crown 46 must use 3D metallic gold gradient");
		assert.ok(html.includes('data-testid="r3d-crown-33"'));
		assert.ok(html.includes('data-testid="r3d-veneer-12"'));
		assert.ok(html.includes('data-testid="r3d-radix-stump-34"'));
		assert.ok(html.includes('data-testid="r3d-retained-18"'));
		assert.ok(html.includes('data-testid="r3d-missing-socket-28"'), "Missing 28 must render dashed socket outline");
		assert.ok(html.includes('data-testid="r3d-missing-socket-48"'), "Missing 48 must render dashed socket outline");
		assert.equal(/opacity="0\.14"[^>]*>[^]*?r3d-missing-socket-28/.test(html.split("<g opacity=\"0.14\"")[1]?.split("</g>")[0] ?? ""), false, "Missing socket outline must sit outside 0.14 ghost opacity group");

		// Endodontics (16 all 3 canals + post + periapical, 22 pulpitis, 27 periodontitis, 35 apicoectomy resection)
		const anchor16 = getTooth3dAnchor(16);
		assert.ok(anchor16 && anchor16.apices.length === 3, "Upper molar 16 must define all 3 roots (MB, P, DB)");
		assert.ok(html.includes('data-testid="r3d-endo-16"'));
		assert.ok(html.includes('data-testid="r3d-post-16"'));
		const htmlPostWithCaries = renderToStaticMarkup(
			React.createElement(WheelerToothArch, {
				teethData: [{ toothNumber: 16, state: "Caries", surfaces: ["M", "O", "D"], hasPost: true, postType: "fiber" }],
				renderMode: "raster3d",
			}),
		);
		assert.ok(htmlPostWithCaries.includes('data-testid="r3d-post-16"'), "Post must render even when state is Caries without explicit canalObturation");
		assert.ok(html.includes('data-testid="r3d-post-core-16"'), "Post 16 must render anatomical coronal core build-up");
		assert.ok(html.includes('data-testid="r3d-periapical-16"'));
		assert.ok(html.includes('data-testid="r3d-periapical-27"'));
		assert.ok(html.includes('data-testid="r3d-apicoectomy-35"'));

		// Periodontology: continuous arch gingiva + recession 3mm on 23, calculus on 44, pockets 6/9mm on 43/36, furcation F2 on 36 at crotch, mobility II on 42 lane-clipped, BOP on 41
		assert.ok(html.includes('data-testid="arch-gingival-margin-upper"'), "Unified continuous gingival arch must render in adult raster3d mode");
		assert.ok(html.includes('data-testid="arch-gingival-margin-lower"'), "Unified continuous gingival arch must render for lower raster3d mode");
		assert.ok(html.includes('data-testid="r3d-perio-23" data-recession-mm="3"'));
		assert.ok(html.includes('data-testid="r3d-calculus-44"'));
		assert.ok(html.includes('data-testid="r3d-pocket-43" data-pocket-mm="6"'));
		assert.ok(html.includes('data-testid="r3d-pocket-36" data-pocket-mm="9"'));
		assert.ok(html.includes('data-testid="r3d-furcation-36" data-grade="2"'));
		const anchor36 = getTooth3dAnchor(36);
		const furc36 = anchor36 ? getFurcationPoint(36, anchor36) : null;
		assert.ok(furc36 && furc36.y >= 315 && furc36.y <= 345, `Furcation 36 must sit in bifurcation crotch, got y=${furc36?.y}`);
		assert.ok(html.includes('data-testid="r3d-mobility-42" data-grade="2"'));
		assert.ok(/data-testid="r3d-mobility-42"[^>]*clip-path="url\(#[^"]*r3d-42-lane\)"/.test(html), "Mobility 42 must clip inside tooth 42 lane");
		assert.ok(html.includes('data-testid="r3d-bop-41"'));
		assert.ok(/mask="url\(#[^"]*r3d-41-sil\)" data-testid="r3d-bop-41"/.test(html), "BOP 41 dots must mask strictly inside tooth silhouette");
		assert.ok(/mask="url\(#[^"]*r3d-32-sil\)" data-testid="r3d-gum-collar-32"/.test(html), "Gingivitis 32 collar must mask strictly inside tooth silhouette");

		// Level Bridge 24-25-26: ZERO below-crown rail and strictly inter-bridge connectors
		assert.ok(RASTER_3D_UPPER_BRIDGE_CONNECTOR_Y <= 515, "Upper bridge connector must sit inside crowns above crownEdge");
		assert.ok(RASTER_3D_UPPER_BRIDGE_BRACKET_Y <= 515, "Upper bridge bracket constant must sit inside crowns, not in empty air");
		assert.ok(RASTER_3D_LOWER_BRIDGE_BRACKET_Y >= 100, "Lower bridge bracket constant must sit inside crowns");
		assert.equal(html.includes("data-bracket-y="), false, "Bridge layer must NOT render any below-crown floating rail");
		assert.ok(html.includes('data-testid="r3d-bridge-24" data-bridge-role="abutment" data-bridge-y="' + RASTER_3D_UPPER_BRIDGE_CONNECTOR_Y + '" data-connect-left="false" data-connect-right="true"'), "Bridge 24 must NOT protrude left toward 23");
		assert.ok(html.includes('data-testid="r3d-bridge-25" data-bridge-role="pontic" data-bridge-y="' + RASTER_3D_UPPER_BRIDGE_CONNECTOR_Y + '" data-connect-left="true" data-connect-right="true"'), "Pontic 25 must connect to 24 and 26");
		assert.ok(html.includes('data-testid="r3d-bridge-26" data-bridge-role="abutment" data-bridge-y="' + RASTER_3D_UPPER_BRIDGE_CONNECTOR_Y + '" data-connect-left="true" data-connect-right="false"'), "Bridge 26 must NOT protrude right toward 27");
	});

	it("5. Uses safe Dark Mode opacity (zero inner SVG filter blanking) and shifts gingival arch geometry on recession", () => {
		const htmlDark = renderToStaticMarkup(
			React.createElement(WheelerToothArch, {
				teethData: RICH_CLINICAL_CASE,
				renderMode: "raster3d",
				isDark: true,
			}),
		);
		assert.equal(
			htmlDark.includes("brightness(0.86)"),
			false,
			"Dark mode must NOT apply CSS filter brightness(0.86) on SVG <g> wrapping <image> (blanks 31/32 teeth in Chromium)",
		);
		assert.equal(
			htmlDark.includes("grayscale(1)"),
			false,
			"Dark mode must NOT apply CSS filter grayscale(1) on SVG <g> wrapping <image>",
		);
		assert.ok(
			htmlDark.includes('opacity="0.9"'),
			"Dark mode must apply safe native SVG opacity calibration on natural tooth sprites",
		);

		const normalMap = new Map<number, ToothData>([[23, { toothNumber: 23, state: "Healthy" }]]);
		const recMap = new Map<number, ToothData>([[23, { toothNumber: 23, state: "Recession", gingivalRecession: 3 }]]);
		const geoNormal = buildGingivalArchGeometry({
			isUpper: true,
			leftTeeth: [13, 12, 11],
			rightTeeth: [21, 22, 23],
			teethDataMap: normalMap,
			renderMode: "vector25d",
		});
		const geoRec = buildGingivalArchGeometry({
			isUpper: true,
			leftTeeth: [13, 12, 11],
			rightTeeth: [21, 22, 23],
			teethDataMap: recMap,
			renderMode: "vector25d",
		});
		const cNormal = geoNormal.cells.find((c) => c.toothNumber === 23);
		const cRec = geoRec.cells.find((c) => c.toothNumber === 23);
		assert.ok(cNormal && cRec, "Cell 23 must exist in gingival arch geometry");
		const geo3dRec = buildGingivalArchGeometry({
			isUpper: true,
			leftTeeth: [13, 12, 11],
			rightTeeth: [21, 22, 23, 24, 25, 26],
			teethDataMap: new Map<number, ToothData>([
				[23, { toothNumber: 23, state: "Recession", gingivalRecession: 3 }],
				[25, { toothNumber: 25, state: "Bridge", bridgeRole: "pontic" }],
			]),
			renderMode: "raster3d",
		});
		const c3d23 = geo3dRec.cells.find((c) => c.toothNumber === 23);
		const c3d25 = geo3dRec.cells.find((c) => c.toothNumber === 25);
		assert.ok(c3d23 && c3d25, "3D arch cells 23 & 25 must exist");
		assert.ok(c3d23.zenithY < c3d23.papillaY - 12, "3D recession 3mm must shift zenith apically");
		assert.equal(c3d25.isEdentulous, true, "Bridge pontic 25 must flatten as edentulous ridge");
	});

	it("6. Falls back automatically to Wheeler 2.0 vector for pediatric 51-85 and failed sprites, and wires DisplayModesToggles", () => {
		// Pediatric dentition in raster3d mode must seamlessly fall back to Wheeler 2.0 vector
		const htmlPed = renderToStaticMarkup(
			React.createElement(WheelerToothArch, {
				dentitionMode: "pediatric",
				renderMode: "raster3d",
			}),
		);
		assert.ok(htmlPed.includes('data-testid="pediatric-roots"'), "Pediatric teeth 51-85 must fall back to Wheeler 2.0 vector");
		assert.ok(htmlPed.includes('data-testid="arch-gingival-margin-upper"'), "Pediatric arch must render continuous gingival arch");

		// Failed sprite URL triggers instant vector fallback without broken <img>
		const spec16 = getTooth3dAnchor(16);
		assert.ok(spec16, "Anchor 16 must exist");
		try {
			markOdontogram3dSpriteFailed(spec16.spritePath);
			const htmlFallback = renderToStaticMarkup(
				React.createElement(WheelerToothArch, { renderMode: "raster3d" }),
			);
			assert.equal(
				htmlFallback.includes('data-testid="raster3d-tooth-svg-16"'),
				false,
				"Failed sprite 16 must immediately fall back to Wheeler 2.0 vector",
			);
			assert.ok(htmlFallback.includes('data-testid="raster3d-tooth-svg-11"'), "Healthy sprite 11 stays in 3D");
		} finally {
			resetOdontogram3dSpriteCache();
		}

		// DisplayModesToggles exposes 3D view & gingival line toggles
		const htmlToggles = renderToStaticMarkup(
			React.createElement(DisplayModesToggles, {
				showWisdomTeeth: true,
				setShowWisdomTeeth: () => {},
				activeMode: "anatomical_svg",
				showPulpAndCanals: true,
				setShowPulpAndCanals: () => {},
				renderMode: "raster3d",
				showGingivalMargin: true,
			}),
		);
		assert.ok(htmlToggles.includes('data-testid="btn-odontogram-render-mode"'));
		assert.ok(htmlToggles.includes('data-testid="btn-odontogram-gingival-margin"'));
		assert.ok(htmlToggles.includes("Десневая линия"));
	});

	it("7. Aligns mobile (<640px) vs desktop (>=640px) gingival arch X/Y to real cell widths in raster3d and vector25d", () => {
		const htmlArch = renderToStaticMarkup(React.createElement(WheelerToothArch, { showWisdomTeeth: true }));
		for (const fdi of ALL_32_FDI) {
			const expectedMob = getCanonicalCellWidthPx(fdi, true);
			const expectedDesk = getCanonicalCellWidthPx(fdi, false);
			const cellPattern = new RegExp(`data-testid="anatomical-tooth-cell-${fdi}"[^>]*class="([^"]*)"`);
			const match = htmlArch.match(cellPattern);
			assert.ok(match?.[1], `Cell ${fdi} class must render`);
			assert.ok(
				match[1].includes(`w-[${expectedMob}px]`),
				`Cell ${fdi} must include mobile width w-[${expectedMob}px], got: ${match[1]}`,
			);
			assert.ok(
				match[1].includes(`sm:w-[${expectedDesk}px]`),
				`Cell ${fdi} must include desktop width sm:w-[${expectedDesk}px], got: ${match[1]}`,
			);
		}

		const upperLeft = [18, 17, 16, 15, 14, 13, 12, 11];
		const upperRight = [21, 22, 23, 24, 25, 26, 27, 28];
		const lowerLeft = [48, 47, 46, 45, 44, 43, 42, 41];
		const lowerRight = [31, 32, 33, 34, 35, 36, 37, 38];
		const emptyMap = new Map<number, ToothData>();

		const mobUpper = buildGingivalArchGeometry({
			isUpper: true,
			leftTeeth: upperLeft,
			rightTeeth: upperRight,
			teethDataMap: emptyMap,
			renderMode: "raster3d",
			zoom: 0.48,
			isCompactViewport: true,
		});
		const mobLower = buildGingivalArchGeometry({
			isUpper: false,
			leftTeeth: lowerLeft,
			rightTeeth: lowerRight,
			teethDataMap: emptyMap,
			renderMode: "raster3d",
			zoom: 0.48,
			isCompactViewport: true,
		});
		const deskLower = buildGingivalArchGeometry({
			isUpper: false,
			leftTeeth: lowerLeft,
			rightTeeth: lowerRight,
			teethDataMap: emptyMap,
			renderMode: "raster3d",
			zoom: 0.76,
			isCompactViewport: false,
		});

		assert.equal(mobUpper.totalWidth, 810, "Mobile upper arch totalWidth must equal 810px (398 + 14 + 398)");
		assert.equal(mobLower.totalWidth, 802, "Mobile lower arch totalWidth must equal 802px (394 + 14 + 394)");
		assert.equal(deskLower.totalWidth, 770, "Desktop lower arch totalWidth must equal 770px (376 + 18 + 376)");
		assert.equal(getCanonicalArchMidlineGapPx(true), 14);
		assert.equal(getCanonicalArchMidlineGapPx(false), 18);

		const c31Mob = mobLower.cells.find((c) => c.toothNumber === 31);
		const c31Desk = deskLower.cells.find((c) => c.toothNumber === 31);
		assert.ok(c31Mob && c31Desk);
		assert.equal(c31Mob.xEnd - c31Mob.xStart, 42, "Mobile lower central incisor 31 span must be 42px");
		assert.equal(c31Desk.xEnd - c31Desk.xStart, 32, "Desktop lower central incisor 31 span must be 32px");

		// Vector 2.5D mode must lock zenithY and papillaY onto real Wheeler 2.0 CEJ coordinates (including upper +32 translate)
		const vecUpper = buildGingivalArchGeometry({
			isUpper: true,
			leftTeeth: upperLeft,
			rightTeeth: upperRight,
			teethDataMap: emptyMap,
			renderMode: "vector25d",
			zoom: 0.48,
			isCompactViewport: true,
		});
		const vecLower = buildGingivalArchGeometry({
			isUpper: false,
			leftTeeth: lowerLeft,
			rightTeeth: lowerRight,
			teethDataMap: emptyMap,
			renderMode: "vector25d",
			zoom: 0.48,
			isCompactViewport: true,
		});
		const c11Vec = vecUpper.cells.find((c) => c.toothNumber === 11);
		const c41Vec = vecLower.cells.find((c) => c.toothNumber === 41);
		assert.ok(c11Vec && c41Vec);
		assert.equal(c11Vec.zenithY, getVector25dCejSpec(11).zenithY);
		assert.equal(c11Vec.papillaY, getVector25dCejSpec(11).papillaY);
		assert.equal(c41Vec.zenithY, getVector25dCejSpec(41).zenithY);
		assert.equal(c41Vec.papillaY, getVector25dCejSpec(41).papillaY);

		// Live measuredLayout override must win over canonical defaults
		const customSpans = new Map<number, { readonly xStart: number; readonly xEnd: number }>();
		let cur = 0;
		for (const fdi of [...lowerLeft, ...lowerRight]) {
			const w = fdi === 31 ? 55 : 40;
			customSpans.set(fdi, { xStart: cur, xEnd: cur + w });
			cur += fdi === 41 ? w + 22 : w;
		}
		const measuredGeo = buildGingivalArchGeometry({
			isUpper: false,
			leftTeeth: lowerLeft,
			rightTeeth: lowerRight,
			teethDataMap: emptyMap,
			renderMode: "raster3d",
			zoom: 0.48,
			isCompactViewport: true,
			measuredLayout: { totalWidth: cur, spansByTooth: customSpans },
		});
		const c31Measured = measuredGeo.cells.find((c) => c.toothNumber === 31);
		assert.ok(c31Measured);
		assert.equal(c31Measured.xEnd - c31Measured.xStart, 55);
		assert.equal(measuredGeo.totalWidth, cur);
	});
});
