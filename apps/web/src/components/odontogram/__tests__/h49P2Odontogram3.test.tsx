/**
 * apps/web/src/components/odontogram/__tests__/h49P2Odontogram3.test.tsx
 *
 * H-49 Phase 2 + H-42 Real Behavioral Test Suite:
 * 1. Concurrent Multi-Layer Painting (Crown + Periodontitis + broken_file + Calculus) across shared, API merge, Vector 2.5D & Hybrid 3D.
 * 2. Mixed Dentition Dual Cells (53+13) and Supernumerary ISO 3950 (191..498 & 91..98) rendering + Zod validation.
 * 3. Doctor <-> Patient perspective toggle via honest FDI array reordering (0 CSS scaleX(-1)).
 * 4. WheelerToothArch modes (patient_portal & compact_preview).
 * 5. 120 FPS <OdontogramGlobalSharedDefs> hoisting, 0 DUPLICATE_SVG_IDS, and O(1) single-tooth memoization.
 * 6. SmartOpgDraftModal live rendering inside OdontogramViewModals + conflict preservation (never overwrites confirmed diagnoses).
 * 7. ToothRadialMenu / radialSelectStateAction stack mode without auto-close + 5-surface MODBL+C brush + independent layer removal.
 * 8. WCAG >= 4.5:1 palette validation & duplicate HEX guard (<= 24 custom stamps).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	applyConcurrentLayer,
	buildPerspectiveArchRows,
	extractConcurrentLayersFromTooth,
	isValidOdontogramToothNumber,
	removeConcurrentLayer,
	resolveDualMixedDentitionLoci,
	fdiToothNumberSchema,
	labWorkOrderPayloadSchema,
} from "@dental/shared";
import { isValidFdiToothNumber as isStrict52FdiToothNumber } from "../../../../../../packages/shared/src/clinical/dentalFormulaFdi";
import { resolveMergedToothState } from "../../../../../api/src/routes/odontogram/odontogramStateMerge";
import { WheelerToothArch } from "../WheelerToothArch";
import { areAnatomicalGate0CellPropsEqual, type AnatomicalGate0CellProps } from "../anatomicalDualArch/AnatomicalGate0Cell";
import { toothDataToGate0Flags } from "../gate0/gate0ToothFlagsConverter";
import { createDefaultAdultTeethData, type ToothData } from "../ToothChart";
import { applyUpdatedStatesToTeeth } from "../syncModules/odontogramIndexedDbSync";
import { OdontogramViewModals } from "../OdontogramViewModals";
import { buildSmartOpgCandidates } from "../SmartOpgDraftModal";
import { ToothRadialMenu } from "../ToothRadialMenu";
import { radialSelectStateAction } from "../containerStateHandlers";
import { Raster3dToothLayer } from "../gate0/hybrid3d/Raster3dToothLayer";
import { ChairsideToothQuickChips } from "../../visit/ChairsideToothQuickChips";
import {
	computeWcagContrastRatio,
	MAX_CUSTOM_PALETTE_STAMPS,
	PALETTE_PRESETS,
	validateCustomStampColor,
} from "../odontogramPaletteUtils";

function collectAllSvgIds(html: string): string[] {
	const ids: string[] = [];
	const re = /\bid="([^"]+)"/g;
	let match = re.exec(html);
	while (match) {
		if (match[1]) ids.push(match[1]);
		match = re.exec(html);
	}
	return ids;
}

describe("H-49 P2 + H-42: Odontogram 3.0 Core", () => {
	it("stacks concurrentLayers[] (Crown + Periodontitis + broken_file + Calculus) in IndexedDB reducer, API merge, Vector 2.5D, and Hybrid 3D", () => {
		const baseline = createDefaultAdultTeethData();
		let next = applyUpdatedStatesToTeeth(baseline, [16], "Crown", [], [], { layerMode: "stack" });
		next = applyUpdatedStatesToTeeth(next, [16], "Periodontitis", [], [], { layerMode: "stack" });
		next = applyUpdatedStatesToTeeth(next, [16], "broken_file", [], [], { layerMode: "stack" });
		next = applyUpdatedStatesToTeeth(next, [16], "Calculus", [], [], { layerMode: "stack" });

		const tooth16 = next.find((t) => t.toothNumber === 16);
		assert.ok(tooth16, "Tooth 16 must exist after stacked updates");
		const layers = extractConcurrentLayersFromTooth(tooth16);
		const states = layers.map((l) => l.state.toLowerCase());
		assert.ok(states.includes("crown"));
		assert.ok(states.includes("periodontitis"));
		assert.ok(states.includes("broken_file"));
		assert.ok(states.includes("calculus"));

		// Verify API merge preserves Crown -> Periodontitis -> broken_file cleanly
		const now = new Date("2026-12-14T19:00:00Z");
		const step1 = resolveMergedToothState({
			toothNumber: 16,
			prev: undefined,
			prevClinical: null,
			incomingClinicalData: { layerMode: "stack" },
			incomingDoctorNotes: null,
			incomingUpdatedAt: now,
			data: { toothNumbers: [16], state: "Crown", clinicalData: { layerMode: "stack" } },
		});
		const step2 = resolveMergedToothState({
			toothNumber: 16,
			prev: {
				toothNumber: 16,
				state: step1.effectiveState,
				surfaces: step1.effectiveSurfaces,
				notes: step1.effectiveNotes,
				clinicalData: step1.effectiveClinicalData,
				canalMeasurements: null,
				updatedAt: now,
				version: 1,
			},
			prevClinical: step1.effectiveClinicalData,
			incomingClinicalData: { layerMode: "stack" },
			incomingDoctorNotes: null,
			incomingUpdatedAt: now,
			data: { toothNumbers: [16], state: "Periodontitis", clinicalData: { layerMode: "stack" } },
		});
		const step3 = resolveMergedToothState({
			toothNumber: 16,
			prev: {
				toothNumber: 16,
				state: step2.effectiveState,
				surfaces: step2.effectiveSurfaces,
				notes: step2.effectiveNotes,
				clinicalData: step2.effectiveClinicalData,
				canalMeasurements: null,
				updatedAt: now,
				version: 2,
			},
			prevClinical: step2.effectiveClinicalData,
			incomingClinicalData: { layerMode: "stack" },
			incomingDoctorNotes: null,
			incomingUpdatedAt: now,
			data: { toothNumbers: [16], state: "broken_file", clinicalData: { layerMode: "stack" } },
		});
		assert.equal(step3.effectiveState, "Crown");
		assert.equal(step3.effectiveClinicalData?.hasCrown, true);
		assert.equal(step3.effectiveClinicalData?.periapicalLesion, true);
		assert.equal(step3.effectiveClinicalData?.canalCondition, "broken_file");
		assert.ok(
			Array.isArray(step3.effectiveClinicalData?.concurrentLayers) &&
				step3.effectiveClinicalData.concurrentLayers.length === 3,
		);

		// Verify Vector 2.5D flags converter preserves all concurrent layers
		const flags = toothDataToGate0Flags(tooth16);
		assert.equal(flags.zirconiaCrown, true);
		assert.equal(flags.periapicalHalo, true);
		assert.equal(flags.canalCondition, "broken_file");
		assert.equal(flags.calculus, true);

		// Verify Hybrid 3D SVG renders all stacked layers simultaneously
		const html3d = renderToStaticMarkup(
			React.createElement(WheelerToothArch, {
				teethData: next,
				renderMode: "raster3d",
			}),
		);
		assert.ok(html3d.includes('data-testid="r3d-crown-16"'), "3D crown 16 must render");
		assert.ok(html3d.includes('data-testid="r3d-periapical-16"'), "3D periapical lesion 16 must render under crown");
		assert.ok(html3d.includes('data-testid="r3d-calculus-16"'), "3D calculus 16 must render under crown");
		assert.ok(html3d.includes('data-testid="r3d-endo-16"'), "3D broken file / endo 16 must render under crown");

		// Independent layer removal keeps remaining layers intact
		const afterRemove = removeConcurrentLayer(layers, layers.find((l) => l.state.toLowerCase() === "periodontitis")!.id);
		assert.equal(afterRemove.length, layers.length - 1);
		assert.ok(afterRemove.some((l) => l.state.toLowerCase() === "crown"));
		assert.ok(!afterRemove.some((l) => l.state.toLowerCase() === "periodontitis"));
	});

	it("renders dual mixed dentition pair (53+13) and ISO 3950 supernumerary teeth (191, 91) while preserving legacy strict 52-tooth FDI === false for 91", () => {
		assert.equal(isStrict52FdiToothNumber(91), false, "Legacy clinical 52-tooth FDI check must remain false for 91");
		assert.equal(isValidOdontogramToothNumber(91), true, "Extended odontogram FDI check must allow legacy supernumerary 91");
		assert.equal(isValidOdontogramToothNumber(191), true, "Extended odontogram FDI check must allow ISO 3950 191");
		assert.equal(isValidOdontogramToothNumber(498), true, "Extended odontogram FDI check must allow ISO 3950 498");
		assert.equal(fdiToothNumberSchema.safeParse(191).success, true);
		assert.equal(fdiToothNumberSchema.safeParse(498).success, true);
		assert.equal(fdiToothNumberSchema.safeParse(91).success, true);
		assert.equal(fdiToothNumberSchema.safeParse(99).success, false);
		assert.equal(
			labWorkOrderPayloadSchema.safeParse({
				clinicalToothRows: [
					{
						toothOrArea: "191",
						surfaces: ["occlusal"],
						status: "Crown",
						visualRegionNote: "Сверхкомплектный зуб 191",
						indication: "По показаниям",
						plannedAction: "Коронка",
					},
				],
				workType: "crown",
				teethOrArea: "191",
				material: "Многослойный диоксид циркония",
				shade: "A2",
				source: "odontogram",
				deadline: "2026-12-20",
			}).success,
			true,
		);

		const mixedTeeth: ToothData[] = [
			{ toothNumber: 53, state: "Filled", surfaces: ["O"] },
			{ toothNumber: 13, state: "Healthy", clinicalData: { dualPairActive: true } },
			{
				toothNumber: 191,
				state: "Retained",
				clinicalData: { supernumeraryAnchor: { adjacentToothFdi: 11, position: "mesial" } },
			},
		];

		const slots = resolveDualMixedDentitionLoci([16, 55, 54, 53, 52, 51], mixedTeeth);
		const slot53 = slots.find((s) => s.primaryToothNumber === 53);
		assert.equal(slot53?.activeDisplay, "dual");
		assert.equal(slot53?.secondaryToothNumber, 13);

		const html = renderToStaticMarkup(
			React.createElement(WheelerToothArch, {
				dentitionMode: "mixed",
				teethData: mixedTeeth,
				renderMode: "vector25d",
			}),
		);
		assert.ok(html.includes('data-testid="anatomical-tooth-cell-53"'), "Primary tooth 53 cell must render");
		assert.ok(html.includes('data-testid="dual-pair-tooth-13"'), "Dual permanent pair 13 must render inside 53 cell");
		assert.ok(html.includes('data-testid="anatomical-tooth-cell-191"'), "Supernumerary ISO 3950 tooth 191 must render");
		assert.ok(html.includes('data-testid="supernumerary-badge-191"'), "Supernumerary badge must render");
	});

	it("switches Doctor <-> Patient perspective by reordering FDI arrays without CSS scaleX(-1)", () => {
		const doctorRows = buildPerspectiveArchRows({ dentitionMode: "adult", perspective: "doctor" });
		const patientRows = buildPerspectiveArchRows({ dentitionMode: "adult", perspective: "patient" });
		assert.deepEqual(doctorRows.upperLeft, [18, 17, 16, 15, 14, 13, 12, 11]);
		assert.deepEqual(doctorRows.upperRight, [21, 22, 23, 24, 25, 26, 27, 28]);
		assert.deepEqual(patientRows.upperLeft, [28, 27, 26, 25, 24, 23, 22, 21]);
		assert.deepEqual(patientRows.upperRight, [11, 12, 13, 14, 15, 16, 17, 18]);

		const patientHtml = renderToStaticMarkup(
			React.createElement(WheelerToothArch, {
				teethData: createDefaultAdultTeethData(),
				perspective: "patient",
				renderMode: "vector25d",
			}),
		);
		assert.ok(!patientHtml.includes("scaleX(-1)"), "Perspective switch must NEVER mirror text via CSS scaleX(-1)");
		assert.ok(patientHtml.includes('data-perspective="patient"'));
		assert.ok(patientHtml.includes("Левая сторона"));
		const idx28 = patientHtml.indexOf('data-testid="anatomical-tooth-cell-28"');
		const idx21 = patientHtml.indexOf('data-testid="anatomical-tooth-cell-21"');
		const idx11 = patientHtml.indexOf('data-testid="anatomical-tooth-cell-11"');
		const idx18 = patientHtml.indexOf('data-testid="anatomical-tooth-cell-18"');
		assert.ok(idx28 > 0 && idx28 < idx21 && idx21 < idx11 && idx11 < idx18, "Upper teeth order must follow 28..21 | 11..18 in Patient view");
	});

	it("supports patient_portal and compact_preview modes in WheelerToothArch", () => {
		const portalHtml = renderToStaticMarkup(
			React.createElement(WheelerToothArch, {
				mode: "patient_portal",
				renderMode: "raster3d",
				teethData: [{ toothNumber: 16, state: "Crown" }],
			}),
		);
		assert.ok(portalHtml.includes('data-mode="patient_portal"'));
		assert.ok(portalHtml.includes("Ваша зубная карта"));

		const compactHtml = renderToStaticMarkup(
			React.createElement(WheelerToothArch, {
				mode: "compact_preview",
				renderMode: "vector25d",
				teethData: [{ toothNumber: 11, state: "Filled", surfaces: ["M"] }],
			}),
		);
		assert.ok(compactHtml.includes('data-mode="compact_preview"'));
		assert.ok(!compactHtml.includes('data-testid="odontogram-perspective-switcher"'), "compact_preview hides switchers cleanly");
	});

	it("hoists shared 3D SVG gradients into <OdontogramGlobalSharedDefs> with 0 duplicate IDs and preserves O(1) memoization", () => {
		const adult = createDefaultAdultTeethData();
		const html = renderToStaticMarkup(
			React.createElement(WheelerToothArch, {
				teethData: adult,
				renderMode: "raster3d",
				showGingivalMargin: true,
			}),
		);

		// Check 0 duplicate SVG id="" attributes across full 32-tooth render
		const ids = collectAllSvgIds(html);
		const seen = new Set<string>();
		const duplicates: string[] = [];
		for (const id of ids) {
			if (seen.has(id)) duplicates.push(id);
			seen.add(id);
		}
		assert.equal(duplicates.length, 0, `Duplicate SVG IDs found: ${duplicates.join(", ")}`);

		// Verify shared shaders live in global defs SVG once, NOT duplicated 32x per tooth
		const globalDefsSection = html.split('data-testid="wheeler-global-shader-defs"')[1]?.split("</svg>")[0] ?? "";
		assert.ok(globalDefsSection.includes("r3d-caries"), "Global defs must contain r3d-caries");
		assert.ok(globalDefsSection.includes("r3d-gold"), "Global defs must contain r3d-gold");
		assert.ok(globalDefsSection.includes("r3d-ponticZirc-dark"), "Global defs must contain r3d-ponticZirc-dark");

		const perToothSvgs = html.split('data-testid="raster3d-tooth-svg-').slice(1);
		assert.equal(perToothSvgs.length, 32, "All 32 adult raster3d teeth rendered");
		let totalPerToothGradients = 0;
		for (const chunk of perToothSvgs) {
			const svgBody = chunk.split("</svg>")[0] ?? "";
			const gradCount = (svgBody.match(/<(linearGradient|radialGradient|filter|pattern)\b/g) ?? []).length;
			totalPerToothGradients += gradCount;
			assert.ok(gradCount <= 1, `Expected <=1 per-tooth gradient (gum only), got ${gradCount}`);
		}
		assert.equal(totalPerToothGradients, 32, "Only 1 per-tooth userSpaceOnUse gum gradient per tooth (32 total, not 384)");

		// Dual-mount WheelerToothArch (raster3d + raster3d with caries/gold/endo) + ChairsideToothQuickChips:
		// 0 DUPLICATE_SVG_IDS AND every url(#...) resolves inside its OWN instance (unmounting A never breaks B)
		const richArchB: readonly ToothData[] = [
			...adult.filter((t) => t.toothNumber !== 16 && t.toothNumber !== 46),
			{ toothNumber: 16, state: "Caries", surfaces: ["O"] },
			{ toothNumber: 46, state: "Crown", material: "gold" },
		];
		const dualArchAndChipsHtml = renderToStaticMarkup(
			React.createElement(
				React.Fragment,
				null,
				React.createElement(WheelerToothArch, { teethData: adult, renderMode: "raster3d", showGingivalMargin: true }),
				React.createElement(WheelerToothArch, { teethData: richArchB, renderMode: "raster3d", showGingivalMargin: true }),
				React.createElement(ChairsideToothQuickChips, {
					selectedTeethList: ["16"],
					toothStateByCode: { "16": "Caries" },
					onClear: () => {},
					onToothClick: () => {},
				}),
			),
		);
		const dualIds = collectAllSvgIds(dualArchAndChipsHtml);
		assert.equal(
			new Set(dualIds).size,
			dualIds.length,
			`DUPLICATE_SVG_IDS in dual WheelerToothArch + ChairsideToothQuickChips (${dualIds.length} vs ${new Set(dualIds).size})`,
		);
		// Simulate unmounting instance A: every url(#...) inside surviving instance B must resolve to an id inside B
		const secondArchChunk = dualArchAndChipsHtml.split('data-testid="wheeler-tooth-arch"')[2] ?? "";
		const survivingBHtml = secondArchChunk.split('class="flex flex-wrap items-center gap-1.5"')[0] ?? "";
		const survivingBIds = new Set(collectAllSvgIds(survivingBHtml));
		const urlRefsB: string[] = [];
		const urlRe = /url\(#([^)]+)\)/g;
		let urlMatch = urlRe.exec(survivingBHtml);
		while (urlMatch) {
			if (urlMatch[1]) urlRefsB.push(urlMatch[1]);
			urlMatch = urlRe.exec(survivingBHtml);
		}
		assert.ok(urlRefsB.length >= 38, `Expected >=38 url(#...) refs in surviving arch B, got ${urlRefsB.length}`);
		assert.ok(urlRefsB.some((r) => r.endsWith("r3d-caries")), "Surviving arch B must reference hoisted r3d-caries");
		assert.ok(urlRefsB.some((r) => r.endsWith("r3d-gold")), "Surviving arch B must reference hoisted r3d-gold");
		for (const ref of urlRefsB) {
			assert.ok(survivingBIds.has(ref), `Dangling SVG url(#${ref}) in arch B after unmounting arch A`);
		}

		// Dual standalone Raster3dToothLayer outside WheelerToothArch: useId() fallback guarantees 0 DUPLICATE_SVG_IDS
		const standaloneHtml = renderToStaticMarkup(
			React.createElement(
				React.Fragment,
				null,
				React.createElement(Raster3dToothLayer, {
					toothNumber: 16,
					toothData: { toothNumber: 16, state: "Caries", surfaces: ["O"] },
					layers: toothDataToGate0Flags({ toothNumber: 16, state: "Caries", surfaces: ["O"] }),
					isDark: false,
					zoom: 0.76,
				}),
				React.createElement(Raster3dToothLayer, {
					toothNumber: 16,
					toothData: { toothNumber: 16, state: "Caries", surfaces: ["O"] },
					layers: toothDataToGate0Flags({ toothNumber: 16, state: "Caries", surfaces: ["O"] }),
					isDark: false,
					zoom: 0.76,
				}),
			),
		);
		const standaloneIds = collectAllSvgIds(standaloneHtml);
		assert.ok(standaloneIds.length >= 20, "Standalone dual Raster3dToothLayer must emit per-tooth defs & masks");
		assert.equal(
			new Set(standaloneIds).size,
			standaloneIds.length,
			`DUPLICATE_SVG_IDS in standalone dual Raster3dToothLayer (${standaloneIds.length} vs ${new Set(standaloneIds).size})`,
		);

		// Verify O(1) cell memoization when tooth 16 concurrentLayers mutates
		const t15: ToothData = { toothNumber: 15, state: "Healthy" };
		const t16Before: ToothData = { toothNumber: 16, state: "Crown" };
		const t16After: ToothData = {
			toothNumber: 16,
			state: "Crown",
			concurrentLayers: applyConcurrentLayer(
				[{ id: "crown", axis: "prosthetic_implant", state: "Crown" }],
				{ state: "Periodontitis" },
				"stack",
			),
		};
		const onClick = () => {};
		const props15Prev: AnatomicalGate0CellProps = {
			toothNumber: 15,
			toothData: t15,
			isSelected: false,
			isDark: false,
			zoom: 0.76,
			onClick,
		};
		const props15Next: AnatomicalGate0CellProps = { ...props15Prev };
		assert.equal(areAnatomicalGate0CellPropsEqual(props15Prev, props15Next), true, "Tooth 15 must NOT re-render");
		assert.equal(
			areAnatomicalGate0CellPropsEqual(
				{ toothNumber: 16, toothData: t16Before, isSelected: false, isDark: false, zoom: 0.76, onClick },
				{ toothNumber: 16, toothData: t16After, isSelected: false, isDark: false, zoom: 0.76, onClick },
			),
			false,
			"Tooth 16 MUST re-render when concurrentLayers changes",
		);
	});

	it("renders SmartOpgDraftModal when isSmartOpgOpen=true and protects confirmed diagnoses from auto-overwrite", () => {
		const candidates = buildSmartOpgCandidates(
			[
				{ code: 16, clinicalState: "Caries", confidence: 0.88, artifactSuspected: ["Металлическая коронка"] },
				{ code: 24, clinicalState: "Caries", confidence: 0.91 },
			],
			[
				{ toothNumber: 16, state: "Crown" },
				{ toothNumber: 24, state: "Healthy" },
			],
		);
		assert.equal(candidates.length, 2);
		const c16 = candidates.find((c) => c.fdi === 16);
		const c24 = candidates.find((c) => c.fdi === 24);
		assert.equal(c16?.hasConflict, true);
		assert.equal(c16?.checked, false, "Conflicting confirmed diagnosis on tooth 16 must NOT be auto-checked");
		assert.equal(c24?.hasConflict, false);
		assert.equal(c24?.checked, true, "Non-conflicting finding on healthy tooth 24 is checked by default");

		const modalHtml = renderToStaticMarkup(
			React.createElement(OdontogramViewModals, {
				teethData: createDefaultAdultTeethData(),
				isPlanWizardOpen: false,
				onClosePlanWizard: () => {},
				radialMenuData: null,
				onCloseRadialMenu: () => {},
				onRadialSelectState: () => {},
				onRadialAddToInvoice: () => {},
				onRadialOpenTherapy: () => {},
				contextDrawerTooth: null,
				onCloseContextDrawer: () => {},
				endoDrawerTooth: null,
				onCloseEndoDrawer: () => {},
				isOrthoCephOpen: false,
				onCloseOrthoCeph: () => {},
				isSmartOpgOpen: true,
				onCloseSmartOpg: () => {},
				activeJawModalTarget: null,
				onCloseJawModal: () => {},
			}),
		);
		assert.ok(modalHtml.includes('data-testid="smart-opg-draft-modal"'), "SmartOpgDraftModal must render when isSmartOpgOpen=true");
		assert.ok(modalHtml.includes("Черновик формулы по ОПТГ"));
		assert.ok(modalHtml.includes("Отмена"));
	});

	it("renders ToothRadialMenu multi-layer stack UI without auto-closing and exposes MODBL+C surfaces", () => {
		let closed = false;
		radialSelectStateAction(
			{ toothNumber: 16, currentState: "Crown" },
			() => { closed = true; },
			"Periodontitis",
			[],
			() => {},
			{ layerMode: "stack", keepMenuOpen: true },
		);
		assert.equal(closed, false, "radialSelectStateAction must NOT auto-close menu in stack mode");

		const menuHtml = renderToStaticMarkup(
			React.createElement(ToothRadialMenu, {
				toothNumber: 53,
				anchorRect: { x: 400, y: 300, width: 48, height: 90 },
				currentState: "Crown",
				concurrentLayers: [
					{ id: "crown", axis: "prosthetic_implant", state: "Crown" },
					{ id: "periodontitis", axis: "anatomy_endo", state: "Periodontitis" },
				],
				onSelectState: () => {},
				onRemoveLayer: () => {},
				onAddSupernumerary: () => {},
				onToggleDualPair: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(menuHtml.includes('data-testid="radial-layers-panel"'));
		assert.ok(menuHtml.includes('data-testid="radial-layer-chip-crown"'));
		assert.ok(menuHtml.includes('data-testid="radial-remove-layer-periodontitis"'));
		assert.ok(menuHtml.includes('data-testid="radial-desktop-quick-surf-C"'), "Cervical C surface chip must exist");
		assert.ok(menuHtml.includes('data-testid="radial-desktop-quick-surf-MODBL"'), "MODBL surface chip must exist");
		assert.ok(menuHtml.includes('data-testid="radial-add-dual-pair-53"'), "Primary tooth 53 menu allows adding permanent pair 53+13");
		assert.ok(menuHtml.includes('data-testid="radial-add-supernumerary-53"'), "Menu allows adding ISO 3950 supernumerary tooth");
	});

	it("enforces WCAG >= 4.5:1 contrast, duplicate HEX ban, and 24-stamp limit in OdontogramStampPalette utils", () => {
		assert.equal(PALETTE_PRESETS.length, 3, "Must define 3 curated palette presets");
		assert.equal(MAX_CUSTOM_PALETTE_STAMPS, 24);
		assert.ok(computeWcagContrastRatio("#0F766E", "#FFFFFF") >= 4.5);

		const lowContrast = validateCustomStampColor({
			hex: "#9CA3AF",
			existingHexes: [],
			activeTheme: "light",
		});
		assert.equal(lowContrast.valid, false, "Low-contrast light gray must fail WCAG 4.5:1 in Light theme");

		const dupCheck = validateCustomStampColor({
			hex: "#0f766e",
			existingHexes: ["#0F766E"],
			activeTheme: "light",
		});
		assert.equal(dupCheck.valid, false, "Duplicate HEX (case-insensitive) must be rejected");

		const maxCheck = validateCustomStampColor({
			hex: "#1D4ED8",
			existingHexes: Array.from({ length: 24 }, (_, i) => `#0000${(10 + i).toString(16).padStart(2, "0")}`),
			activeTheme: "light",
		});
		assert.equal(maxCheck.valid, false, "25th custom stamp must be rejected");

		const validResult = validateCustomStampColor({
			hex: "#0F766E",
			existingHexes: ["#BE123C"],
			activeTheme: "light",
		});
		assert.equal(validResult.valid, true);
		assert.ok(computeWcagContrastRatio(validResult.lightHex!, "#FFFFFF") >= 4.5);
		assert.ok(computeWcagContrastRatio(validResult.darkHex!, "#0F172A") >= 4.5);
	});
});
