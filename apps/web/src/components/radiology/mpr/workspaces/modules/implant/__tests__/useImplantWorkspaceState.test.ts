import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	buildImplantProtocolDraft,
	computeImplantRidgeWidths,
	computeNextProtocolDraft,
	resolveClinicalImplantBrandKey,
	useImplantWorkspaceState,
} from "../useImplantWorkspaceState";
import { ImplantRidgeMorphometryCard } from "../ImplantRidgeMorphometryCard";
import { ImplantBrandSelector } from "../ImplantBrandSelector";
import { ImplantWorkspaceTopBar } from "../ImplantWorkspaceTopBar";
import { ImplantGridToolbar } from "../../../implant/grid/ImplantGridToolbar";
import {
	measureAlveolarRidgeFromVolume,
	type AlveolarRidgeMeasurement,
} from "../../../../../alveolarRidgeMorphometry.js";
import { measureCrossSectionRidgeWidths2_4_6 } from "../../../../../cbctRidgeCaliperMath";
import type { CbctVoxelVolume } from "../../../../../cbctMprMath";
import type { ImplantWorkspaceProps } from "../implantWorkspaceTypes";

function makeTestVolume(id: string, fillHu: number): CbctVoxelVolume {
	const width = 48;
	const height = 48;
	const depth = 40;
	const spacing = 0.5;
	const data = new Int16Array(width * height * depth).fill(fillHu);
	return {
		id,
		dimensions: { width, height, depth },
		spacingMm: { x: spacing, y: spacing, z: spacing },
		originMm: { x: -(width * spacing) / 2, y: -(height * spacing) / 2, z: -(depth * spacing) / 2 },
		physicalSizeMm: { x: width * spacing, y: height * spacing, z: depth * spacing },
		data,
		minHU: -1000,
		maxHU: 3000,
		isDisposed: false,
	};
}

function makeSyntheticBoneCrossSection(widthPx: number, heightPx: number, pixelSpacingMm: number) {
	const rgba = new Uint8ClampedArray(widthPx * heightPx * 4);
	const rawHu = new Int16Array(widthPx * heightPx).fill(-1000);
	const left = Math.floor(widthPx * 0.35);
	const right = Math.ceil(widthPx * 0.65);
	const top = Math.floor(heightPx * 0.25);
	const bottom = Math.ceil(heightPx * 0.85);
	for (let y = top; y <= bottom; y++) {
		for (let x = left; x <= right; x++) {
			const idx = y * widthPx + x;
			rawHu[idx] = 650;
			rgba[idx * 4] = 160;
			rgba[idx * 4 + 1] = 160;
			rgba[idx * 4 + 2] = 160;
			rgba[idx * 4 + 3] = 255;
		}
	}
	return {
		pixelData: rgba,
		rawHuData: rawHu,
		widthPx,
		heightPx,
		pixelSpacingMm,
		sliceIndex: 0,
		toothIndex: 0,
		nearestToothFdi: null,
		distanceAlongArchMm: 0,
		centerPointMm: { x: 0, y: 0, z: 0 },
		tangentVector2D: { x: 1, y: 0 },
		normalVector2D: { x: 0, y: 1 },
		widthMm: widthPx * pixelSpacingMm,
		heightMm: heightPx * pixelSpacingMm,
	};
}

function makeMinimalWorkspaceProps(overrides: Partial<ImplantWorkspaceProps> = {}): ImplantWorkspaceProps {
	const emptyRenderer = () => null;
	return {
		volume: null,
		renderers: {
			renderAxial: emptyRenderer,
			renderCoronal: emptyRenderer,
			renderSagittal: emptyRenderer,
			renderPanoramic: emptyRenderer,
			renderCrossSection: emptyRenderer,
			renderVolume3D: emptyRenderer,
		},
		activeViewport: "axial",
		setActiveViewport: () => {},
		maximizedViewport: null,
		handleToggleMaximize: () => {},
		mobileActiveTab: "planner",
		...overrides,
	};
}

describe("useImplantWorkspaceState honest defaults, isDirty draft protection & caliper edge cases", () => {
	it("1. resolveClinicalImplantBrandKey returns null for unknown brand instead of silently forcing osstem", () => {
		assert.equal(resolveClinicalImplantBrandKey("osstem"), "osstem");
		assert.equal(resolveClinicalImplantBrandKey("straumann"), "straumann");
		assert.equal(resolveClinicalImplantBrandKey("nobel_biocare"), "nobel_biocare");
		assert.equal(resolveClinicalImplantBrandKey("dentium"), "dentium");
		assert.equal(resolveClinicalImplantBrandKey("mis"), "mis");
		assert.equal(resolveClinicalImplantBrandKey("unknown_system"), null);
		assert.equal(resolveClinicalImplantBrandKey(""), null);
	});

	it("2. hook returns zero phantom tooth, measurements, or protocol text when volume is null", () => {
		let captured: ReturnType<typeof useImplantWorkspaceState> | null = null;
		const Probe: React.FC = () => {
			captured = useImplantWorkspaceState(
				makeMinimalWorkspaceProps({
					volume: null,
					selectedBrand: undefined,
				}),
			);
			return null;
		};

		renderToStaticMarkup(React.createElement(Probe));
		assert.ok(captured !== null);
		const state = captured as ReturnType<typeof useImplantWorkspaceState>;
		assert.equal(state.edentulousTooth, null);
		assert.equal(state.edentulousData, null);
		assert.equal(state.clinicalImplant, null);
		assert.equal(state.isProtocolDirty, false);
		assert.equal(state.edited043Text, "");
		assert.deepEqual(state.ridgeWidths, {
			w2: null,
			w4: null,
			w6: null,
			h: null,
			isAdequate: false,
			isDetected: false,
		});
	});

	it("3. protocol draft updates when clean (isDirty=false), stays intact when dirty (isDirty=true), and clears on reset", () => {
		assert.equal(buildImplantProtocolDraft(null, "Иванов И.И."), "");

		const tooth26: AlveolarRidgeMeasurement = measureAlveolarRidgeFromVolume(
			makeTestVolume("vol-bone-26", 900),
			26,
		);
		const tooth27: AlveolarRidgeMeasurement = measureAlveolarRidgeFromVolume(
			makeTestVolume("vol-bone-27", 500),
			27,
		);

		const cleanInitial = computeNextProtocolDraft({
			currentText: "",
			isDirty: false,
			nextMeasurement: tooth26,
			patientName: "Иванов И.И.",
		});
		assert.ok(cleanInitial.includes("#26"));
		assert.ok(cleanInitial.includes("Иванов И.И."));

		// Clean change of tooth updates template
		const cleanAfterToothChange = computeNextProtocolDraft({
			currentText: cleanInitial,
			isDirty: false,
			nextMeasurement: tooth27,
			patientName: "Петров П.П.",
		});
		assert.ok(cleanAfterToothChange.includes("#27"));
		assert.ok(cleanAfterToothChange.includes("Петров П.П."));
		assert.notEqual(cleanAfterToothChange, cleanInitial);

		// Dirty doctor text must NOT be overwritten by new patient or new tooth measurement
		const doctorText = "Личная заметка хирурга: костная пластика согласована.";
		const dirtyAfterPatientChange = computeNextProtocolDraft({
			currentText: doctorText,
			isDirty: true,
			nextMeasurement: tooth27,
			patientName: "Сидоров С.С.",
		});
		assert.equal(dirtyAfterPatientChange, doctorText);

		// Explicit reset sets isDirty=false -> regenerates fresh template
		const afterExplicitReset = computeNextProtocolDraft({
			currentText: doctorText,
			isDirty: false,
			nextMeasurement: tooth27,
			patientName: "Сидоров С.С.",
		});
		assert.ok(afterExplicitReset.includes("#27"));
		assert.ok(afterExplicitReset.includes("Сидоров С.С."));
	});

	it("4. computeImplantRidgeWidths returns nulls when volume is not loaded or pixelSpacingMm is invalid", () => {
		const validSlice = makeSyntheticBoneCrossSection(80, 120, 0.25);

		// volumeLoaded=false ignores even populated cross-section and edentulous data
		const unloaded = computeImplantRidgeWidths({
			volumeLoaded: false,
			activeCrossSection: validSlice,
			jawType: "mandible",
			edentulousData: {
				toothFdi: 26,
				toothTitleRu: "Зуб #26",
				isMeasured: true,
				crestHeightH_Mm: 12,
				crestWidthW2_Mm: 7,
				basalWidthW6_Mm: 9,
				mischBoneClass: "D2",
				meanHU: 950,
				anatomicalBoundaryRu: "",
				caliperData: null,
			},
			selectedDiameterMm: 4.0,
			selectedLengthMm: 10.0,
		});
		assert.deepEqual(unloaded, {
			w2: null,
			w4: null,
			w6: null,
			h: null,
			isAdequate: false,
			isDetected: false,
		});

		// Zero / negative / NaN pixelSpacingMm must not fabricate 0.25 mm spacing in computeImplantRidgeWidths
		for (const badSpacing of [0, -0.5, Number.NaN]) {
			const badSlice = makeSyntheticBoneCrossSection(80, 120, badSpacing);
			const res = computeImplantRidgeWidths({
				volumeLoaded: true,
				activeCrossSection: badSlice,
				jawType: "mandible",
				edentulousData: null,
				selectedDiameterMm: 4.0,
				selectedLengthMm: 10.0,
			});
			assert.equal(res.isDetected, false, `bad spacing ${badSpacing} must not report detected widths`);
			assert.equal(res.w2, null);
			assert.equal(res.h, null);
		}
	});

	it("5. measureCrossSectionRidgeWidths2_4_6 handles empty slices and zero/invalid spacing safely without NaN", () => {
		const emptyRes = measureCrossSectionRidgeWidths2_4_6(
			new Uint8ClampedArray(0),
			0,
			0,
			0.25,
			"mandible",
		);
		assert.equal(emptyRes.isDetected, false);
		assert.equal(emptyRes.w2Valid, false);
		assert.equal(emptyRes.w4Valid, false);
		assert.equal(emptyRes.w6Valid, false);
		assert.equal(emptyRes.heightValid, false);
		assert.equal(emptyRes.widthW2Mm, 0);

		const airRgba = new Uint8ClampedArray(64 * 96 * 4);
		for (const spacing of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
			const res = measureCrossSectionRidgeWidths2_4_6(airRgba, 64, 96, spacing, "mandible");
			assert.equal(res.isDetected, false);
			assert.equal(Number.isFinite(res.crestApexMm.x), true);
			assert.equal(Number.isFinite(res.crestApexMm.y), true);
			assert.equal(Number.isFinite(res.availableHeightMm), true);
		}

		const boneSlice = makeSyntheticBoneCrossSection(96, 136, 0.25);
		const boneRes = measureCrossSectionRidgeWidths2_4_6(
			boneSlice.pixelData,
			boneSlice.widthPx,
			boneSlice.heightPx,
			boneSlice.pixelSpacingMm,
			"mandible",
			boneSlice.rawHuData,
		);
		assert.equal(boneRes.isDetected, true);
		assert.equal(boneRes.w2Valid, true);
		assert.ok(boneRes.widthW2Mm > 0);
	});

	it("6. ImplantRidgeMorphometryCard, ImplantBrandSelector & TopBar render honest empty states without phantom #36/D3/35 Н·см or disabled CTA", () => {
		const cardHtml = renderToStaticMarkup(
			React.createElement(ImplantRidgeMorphometryCard, {
				ridgeWidths: { w2: null, w4: null, w6: null, h: null, isAdequate: false, isDetected: false },
				selectedDiameterMm: 4.0,
				selectedLengthMm: 10.0,
				edentulousTooth: null,
				setEdentulousTooth: () => {},
				isEditing043: false,
				setIsEditing043: () => {},
				edited043Text: "",
				setEdited043Text: () => {},
				edentulousData: null,
				resolvedPatient: "Пациент",
			}),
		);
		assert.ok(cardHtml.includes("Выберите зуб после загрузки КЛКТ"));
		for (const forbidden of ["#36", "#48", "D3", "35 Н·см", "043/у", "SOAP"]) {
			assert.equal(cardHtml.includes(forbidden), false, `must not contain ${forbidden}`);
		}
		assert.equal(/\sdisabled(=|\s|>)/i.test(cardHtml), false, "Mandate 8e: CTA must never be disabled");

		const dirtyCardHtml = renderToStaticMarkup(
			React.createElement(ImplantRidgeMorphometryCard, {
				ridgeWidths: { w2: null, w4: null, w6: null, h: null, isAdequate: false, isDetected: false },
				selectedDiameterMm: 4.0,
				selectedLengthMm: 10.0,
				edentulousTooth: 26,
				setEdentulousTooth: () => {},
				isEditing043: true,
				setIsEditing043: () => {},
				edited043Text: "Пользовательский текст врача",
				setEdited043Text: () => {},
				isProtocolDirty: true,
				onResetProtocolDraft: () => {},
				edentulousData: null,
				resolvedPatient: "Иванов",
			}),
		);
		assert.ok(dirtyCardHtml.includes("Пользовательский текст врача"));
		assert.ok(dirtyCardHtml.includes('data-testid="cbct-ridge-reset-draft-btn"'));

		const brandHtml = renderToStaticMarkup(
			React.createElement(ImplantBrandSelector, {
				selectedBrand: "unknown_system",
				articleNumber: "",
			}),
		);
		assert.ok(brandHtml.includes("Не выбрана"));

		const topBarHtml = renderToStaticMarkup(
			React.createElement(ImplantWorkspaceTopBar, {
				selectedBrand: "unknown_system",
				selectedDiameterMm: 4.0,
				selectedLengthMm: 10.0,
				platformColor: "#10b981",
				viewMode: "pano_grid_mode",
				setViewMode: () => {},
				crossSectionStepMm: 2,
			}),
		);
		assert.ok(topBarHtml.includes("Система не выбрана"));
		assert.equal(topBarHtml.includes("Универсал O3"), false);

		const gridToolbarHtml = renderToStaticMarkup(
			React.createElement(ImplantGridToolbar, {
				totalSlices: 10,
				activeCrossSectionIdx: 2,
				nearestToothFdi: "26",
				windowWidth: 4025,
				windowLevel: 525,
				gamma: 1.5,
				slabThicknessMm: 1.0,
				crossSectionStepMm: 2.0,
				showMorphometryLines: true,
				onToggleMorphometry: () => {},
				onNavigate: () => {},
				gridCount: 4,
				onSetGridCount: () => {},
				viewMode: "pano_grid_mode",
				onChangeViewMode: () => {},
			}),
		);
		assert.ok(
			gridToolbarHtml.includes('class="hidden xl:flex shrink-0"'),
			"ImplantGridToolbar must wrap DenteSegmented in hidden xl:flex container (Tailwind v4 .inline-flex > .hidden)",
		);
		assert.equal(
			gridToolbarHtml.includes("hidden xl:inline-flex"),
			false,
			"ImplantGridToolbar must not apply hidden xl:inline-flex directly on flex/inline-flex element",
		);
	});
});
