import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CLASS_I_NORMAL_LANDMARKS_PRESET,
	CLASS_II_DISTAL_LANDMARKS_PRESET,
	CLASS_III_MESIAL_LANDMARKS_PRESET,
	calculateCephalometrics,
	distance,
} from "../../../orthodontics/cephalometricMath";
import {
	computeJarabakRatio,
	computeSlavicekLowerFaceRatio,
} from "../cephQualityAndWhatIf";
import {
	buildBilateralCephTable,
	formatBilateralDeviation,
	formatBilateralValue,
	type BilateralCephLandmarkMap,
} from "../bilateralCephTableMath";
import {
	buildExtendedCephTable,
	formatExtendedValueRu,
} from "../cephExtendedTableMath";
import { BilateralCephTable } from "../BilateralCephTable";
import { CephMeasurementTable } from "../CephMeasurementTable";
import { CephLandmarkCanvas } from "../CephLandmarkCanvas";
import { CephTab1TopControls } from "../CephAnalysisControls";
import { CephalometricAnalysisModal } from "../../CephalometricAnalysisModal";

const WITH_CO_CLASS_I: BilateralCephLandmarkMap = {
	...CLASS_I_NORMAL_LANDMARKS_PRESET,
	Co: { x: 230, y: 300 },
};

const WITH_CO_CLASS_II: BilateralCephLandmarkMap = {
	...CLASS_II_DISTAL_LANDMARKS_PRESET,
	Co: { x: 230, y: 300 },
};

const WITH_CO_CLASS_III: BilateralCephLandmarkMap = {
	...CLASS_III_MESIAL_LANDMARKS_PRESET,
	Co: { x: 230, y: 300 },
};

test("bilateralCephTableMath: exact 16 parameters across 3 clinical groups", () => {
	const model = buildBilateralCephTable({
		rightLandmarks: WITH_CO_CLASS_I,
		leftLandmarks: WITH_CO_CLASS_II,
		scaleMmPerPixel: 0.15,
	});

	assert.equal(model.rows.length, 16);
	assert.equal(model.groups.length, 3);
	assert.equal(model.isBilateral, true);
	assert.equal(model.scaleValid, true);

	const vertical = model.groups.find((g) => g.id === "vertical");
	const sagittal = model.groups.find((g) => g.id === "sagittal");
	const softTissue = model.groups.find((g) => g.id === "soft_tissue");

	assert.equal(vertical?.titleRu, "Вертикальные");
	assert.equal(vertical?.rows.length, 7);
	assert.deepEqual(
		vertical?.rows.map((r) => r.id),
		[
			"sn_mp_gome",
			"op_fh",
			"gonial_ar_go_me",
			"n_ans",
			"ans_me",
			"ans_me_to_n_me",
			"jarabak_ratio",
		],
	);

	assert.equal(sagittal?.titleRu, "Сагиттальные");
	assert.equal(sagittal?.rows.length, 8);
	assert.deepEqual(
		sagittal?.rows.map((r) => r.id),
		[
			"beta_angle",
			"wits",
			"saddle_n_s_ar",
			"sna",
			"snb",
			"anb",
			"go_pog",
			"sn_len",
		],
	);

	assert.equal(softTissue?.titleRu, "Мягкие ткани");
	assert.equal(softTissue?.rows.length, 1);
	assert.equal(softTissue?.rows[0]?.id, "ls_e_line");
});

test("bilateralCephTableMath: reuses SSOT engines with exact numerical parity", () => {
	const scale = 0.2;
	const base = calculateCephalometrics(WITH_CO_CLASS_I, scale);
	const expectedJarabak = computeJarabakRatio(WITH_CO_CLASS_I);
	const expectedSlavicek = computeSlavicekLowerFaceRatio(WITH_CO_CLASS_I);

	const model = buildBilateralCephTable({
		landmarks: WITH_CO_CLASS_I,
		scaleMmPerPixel: scale,
	});

	const byId = new Map(model.rows.map((r) => [r.id, r]));

	const getBaseVal = (id: string) => base.measurements.find((m) => m.id === id)?.value ?? null;

	assert.equal(byId.get("op_fh")?.rightValue, getBaseVal("Downs-CantOP"));
	assert.equal(byId.get("wits")?.rightValue, getBaseVal("Wits"));
	assert.equal(byId.get("sna")?.rightValue, getBaseVal("SNA"));
	assert.equal(byId.get("snb")?.rightValue, getBaseVal("SNB"));
	assert.equal(byId.get("anb")?.rightValue, getBaseVal("ANB"));
	assert.equal(byId.get("ls_e_line")?.rightValue, getBaseVal("Ricketts-E-Ls"));
	assert.equal(byId.get("jarabak_ratio")?.rightValue, expectedJarabak?.ratioPercent ?? null);
	assert.equal(byId.get("ans_me_to_n_me")?.rightValue, expectedSlavicek?.ratioPercent ?? null);

	// Direct linear checks against SSOT distance()
	const nPt = WITH_CO_CLASS_I.N;
	const ansPt = WITH_CO_CLASS_I.ANS;
	const mePt = WITH_CO_CLASS_I.Me;
	const goPt = WITH_CO_CLASS_I.Go;
	const pogPt = WITH_CO_CLASS_I.Pog;
	const sPt = WITH_CO_CLASS_I.S;
	assert.ok(nPt && ansPt && mePt && goPt && pogPt && sPt);

	assert.equal(byId.get("n_ans")?.rightValue, Number((distance(nPt, ansPt) * scale).toFixed(1)));
	assert.equal(byId.get("ans_me")?.rightValue, Number((distance(ansPt, mePt) * scale).toFixed(1)));
	assert.equal(byId.get("go_pog")?.rightValue, Number((distance(goPt, pogPt) * scale).toFixed(1)));
	assert.equal(byId.get("sn_len")?.rightValue, Number((distance(sPt, nPt) * scale).toFixed(1)));

	// Verify Baik & Ververidou Beta angle differentiates Class II < Class I < Class III
	const classII = buildBilateralCephTable({ landmarks: WITH_CO_CLASS_II, scaleMmPerPixel: scale });
	const classIII = buildBilateralCephTable({ landmarks: WITH_CO_CLASS_III, scaleMmPerPixel: scale });
	const betaI = byId.get("beta_angle")?.rightValue;
	const betaII = classII.rows.find((r) => r.id === "beta_angle")?.rightValue;
	const betaIII = classIII.rows.find((r) => r.id === "beta_angle")?.rightValue;
	assert.ok(betaI !== null && betaI !== undefined);
	assert.ok(betaII !== null && betaII !== undefined);
	assert.ok(betaIII !== null && betaIII !== undefined);
	assert.ok(betaII < betaI && betaI < betaIII, `Expected Beta II (${betaII}) < I (${betaI}) < III (${betaIII})`);
	assert.equal(byId.get("beta_angle")?.statusRight, "normal");
});

test("bilateralCephTableMath: independent left/right asymmetry and honest single-side mode", () => {
	const asymLeft: BilateralCephLandmarkMap = {
		...WITH_CO_CLASS_I,
		B: { x: 440, y: 440 },
		Pog: { x: 446, y: 490 },
		Go: { x: 268, y: 455 },
		Me: { x: 420, y: 558 },
	};

	const both = buildBilateralCephTable({
		rightLandmarks: WITH_CO_CLASS_I,
		leftLandmarks: asymLeft,
		scaleMmPerPixel: 0.15,
	});
	assert.equal(both.isBilateral, true);

	const snb = both.rows.find((r) => r.id === "snb");
	assert.ok(snb && snb.rightValue !== null && snb.leftValue !== null);
	assert.notEqual(snb.rightValue, snb.leftValue);
	assert.equal(
		snb.asymmetryDelta,
		Number(Math.abs(snb.rightValue - snb.leftValue).toFixed(1)),
	);
	assert.equal(
		snb.rightDeviation,
		Number((snb.rightValue - snb.normCenter).toFixed(1)),
	);
	assert.equal(
		snb.leftDeviation,
		Number((snb.leftValue - snb.normCenter).toFixed(1)),
	);

	// Go–Me shifted asymmetrically -> gonial angle & ANS–Me differ
	const gonial = both.rows.find((r) => r.id === "gonial_ar_go_me");
	assert.ok(gonial && gonial.rightValue !== null && gonial.leftValue !== null && gonial.asymmetryDelta !== null);
	assert.ok(gonial.asymmetryDelta > 0);

	// Single-side input MUST NOT fabricate the second side
	const single = buildBilateralCephTable({
		landmarks: WITH_CO_CLASS_I,
		scaleMmPerPixel: 0.15,
	});
	assert.equal(single.isBilateral, false);
	assert.equal(single.hasRightSide, true);
	assert.equal(single.hasLeftSide, false);
	for (const row of single.rows) {
		assert.equal(row.leftValue, null, `Row ${row.id} must not fabricate left side`);
		assert.equal(row.leftDeviation, null);
		assert.equal(row.asymmetryDelta, null);
		assert.equal(row.statusLeft, "unmeasured");
	}
});

test("bilateralCephTableMath: missing scale, missing landmarks, and NaN coordinates yield null (no 0/NaN)", () => {
	// 1. Missing scaleMmPerPixel (undefined) or non-positive scale
	for (const badScale of [undefined, 0, -0.2, Number.NaN]) {
		const model = buildBilateralCephTable({
			landmarks: WITH_CO_CLASS_I,
			scaleMmPerPixel: badScale,
		});
		assert.equal(model.scaleValid, false);
		for (const row of model.rows) {
			if (row.unit === "мм") {
				assert.equal(row.rightValue, null, `Linear row ${row.id} must be null for scale=${String(badScale)}`);
				assert.equal(row.rightDeviation, null);
				assert.equal(row.statusRight, "unmeasured");
			} else {
				assert.ok(row.rightValue !== null && Number.isFinite(row.rightValue), `Non-linear row ${row.id} should still compute`);
			}
		}
	}

	// 2. Empty landmarks + missing Co
	const empty = buildBilateralCephTable({ landmarks: {}, scaleMmPerPixel: 0.15 });
	assert.equal(empty.hasRightSide, false);
	assert.equal(empty.hasLeftSide, false);
	for (const row of empty.rows) {
		assert.equal(row.rightValue, null);
		assert.equal(row.leftValue, null);
		assert.equal(formatBilateralValue(row.rightValue, row.unit), "—");
		assert.equal(formatBilateralDeviation(row.rightDeviation, row.unit), "—");
	}

	// 3. Standard preset without Co: Beta must be honestly null with missing ["Co"]
	const noCo = buildBilateralCephTable({
		landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
		scaleMmPerPixel: 0.15,
	});
	const betaRow = noCo.rows.find((r) => r.id === "beta_angle");
	assert.equal(betaRow?.rightValue, null);
	assert.deepEqual(betaRow?.missingRightKeys, ["Co"]);

	// 4. Non-finite coordinates are sanitized out instead of producing NaN
	const poisoned: BilateralCephLandmarkMap = {
		...WITH_CO_CLASS_I,
		A: { x: Number.NaN, y: 342 },
		Go: { x: Number.POSITIVE_INFINITY, y: 435 },
	};
	const clean = buildBilateralCephTable({ landmarks: poisoned, scaleMmPerPixel: 0.15 });
	assert.equal(clean.rows.find((r) => r.id === "sna")?.rightValue, null);
	assert.equal(clean.rows.find((r) => r.id === "anb")?.rightValue, null);
	assert.equal(clean.rows.find((r) => r.id === "gonial_ar_go_me")?.rightValue, null);
	assert.equal(clean.rows.find((r) => r.id === "snb")?.rightValue !== null, true);
	for (const row of clean.rows) {
		assert.equal(Number.isNaN(row.rightValue), false);
		assert.equal(Number.isNaN(row.rightDeviation), false);
	}
});

test("BilateralCephTable and CephMeasurementTable render cleanly with core-hero-* intact", () => {
	// Bilateral render with both sides
	const bilateralHtml = renderToStaticMarkup(
		React.createElement(BilateralCephTable, {
			rightLandmarks: WITH_CO_CLASS_I,
			leftLandmarks: WITH_CO_CLASS_II,
			scaleMmPerPixel: 0.15,
		}),
	);
	assert.ok(bilateralHtml.includes('data-testid="bilateral-ceph-table-section"'));
	assert.ok(bilateralHtml.includes("Справа"));
	assert.ok(bilateralHtml.includes("Слева"));
	assert.ok(bilateralHtml.includes("Норма"));
	assert.ok(bilateralHtml.includes("Откл."));
	assert.ok(bilateralHtml.includes("Вертикальные"));
	assert.ok(bilateralHtml.includes("Сагиттальные"));
	assert.ok(bilateralHtml.includes("Мягкие ткани"));
	assert.ok(bilateralHtml.includes("tabular-nums"));
	assert.equal(bilateralHtml.includes("NaN"), false);

	// Compare view with only one side shows honest calm notice and dashes
	const singleCompareHtml = renderToStaticMarkup(
		React.createElement(BilateralCephTable, {
			landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
			scaleMmPerPixel: 0.15,
			defaultViewMode: "compare",
		}),
	);
	assert.ok(singleCompareHtml.includes('data-testid="bilateral-ceph-single-side-note"'));
	assert.ok(singleCompareHtml.includes("—"));
	assert.equal(singleCompareHtml.includes("NaN"), false);

	// Full CephMeasurementTable preserves all 5 core-hero-* cards and mounts bilateral table
	const analysis = calculateCephalometrics(CLASS_I_NORMAL_LANDMARKS_PRESET, 0.15);
	const tableHtml = renderToStaticMarkup(
		React.createElement(CephMeasurementTable, {
			analysis,
			landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
			scaleMmPerPixel: 0.15,
			onApplyPreset: () => {},
			onResetLandmarks: () => {},
			onNavigateToReport: () => {},
		}),
	);
	assert.ok(tableHtml.includes('data-testid="core-hero-SNA"'));
	assert.ok(tableHtml.includes('data-testid="core-hero-SNB"'));
	assert.ok(tableHtml.includes('data-testid="core-hero-ANB"'));
	assert.ok(tableHtml.includes('data-testid="core-hero-1-NA"'));
	assert.ok(tableHtml.includes('data-testid="core-hero-1-NB"'));
	assert.ok(tableHtml.includes('data-testid="bilateral-ceph-table-section"'));
	assert.equal(tableHtml.includes("NaN"), false);
	// Russian clinical units (° / мм) without raw English deg/mm leaks
	assert.equal(/\ddeg\b/i.test(tableHtml), false, "No raw 'deg' unit leak in CephMeasurementTable");
	assert.equal(/\dmm\b/i.test(tableHtml), false, "No raw 'mm' unit leak in CephMeasurementTable");
	assert.ok(tableHtml.includes("°"), "Expected degree symbol in CephMeasurementTable");
	assert.ok(tableHtml.includes(" мм"), "Expected Russian 'мм' unit in CephMeasurementTable");
	// Bilateral summary table appears before lower category cards for immediate visibility
	const bilateralIdx = tableHtml.indexOf('data-testid="bilateral-ceph-table-section"');
	const categoriesIdx = tableHtml.indexOf("1. Сагиттальные параметры");
	assert.ok(bilateralIdx > 0 && categoriesIdx > bilateralIdx, "BilateralCephTable must render before category list");

	// Without scaleMmPerPixel, displays honest scale notice and no NaN
	const unscaledHtml = renderToStaticMarkup(
		React.createElement(CephMeasurementTable, {
			analysis,
			landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
			onApplyPreset: () => {},
			onResetLandmarks: () => {},
			onNavigateToReport: () => {},
		}),
	);
	assert.ok(unscaledHtml.includes('data-testid="bilateral-ceph-scale-warning"'));
	assert.equal(unscaledHtml.includes("NaN"), false);

	// Darkroom canvas class invariant (never blinding white paper-strong)
	const canvasHtml = renderToStaticMarkup(
		React.createElement(CephLandmarkCanvas, {
			landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
			setLandmarks: () => {},
			onLandmarkChange: () => {},
			onRemoveLandmark: () => {},
			activeTargetKey: null,
			setActiveTargetKey: () => {},
			imageUrl: "data:image/png;base64,iVBORw0KGgo=",
			setImageUrl: () => {},
			filterMode: "normal",
			setFilterMode: () => {},
			brightness: 100,
			contrast: 100,
			showPolygon: true,
			setShowPolygon: () => {},
			showPlanes: true,
			setShowPlanes: () => {},
			showLabels: true,
			setShowLabels: () => {},
			scaleMmPerPixel: 0.42,
			setScaleMmPerPixel: () => {},
			onLoadPreset: () => {},
			onResetLandmarks: () => {},
			onRunAiAutoPlacement: () => {},
			isAiInferring: false,
			aiBackendBadge: "Норма",
			aiBackendLabel: "Шаблон",
			aiBackendPref: "auto",
			setAiBackendPref: () => {},
			aiStats: null,
			analysis,
			mobileView: "canvas",
		}),
	);
	assert.ok(canvasHtml.includes("ceph-canvas-dark"), "Expected Darkroom class on canvas container");
	assert.ok(canvasHtml.includes("bg-[#070b10]"), "Expected dark canvas background");
	assert.equal(canvasHtml.includes('background-color:var(--paper-strong)'), false, "Must not leak white --paper-strong inline bg");

	// Modal hides technical ID and stacks Tab 1 controls without shrink-0 text crushing
	const modalHtml = renderToStaticMarkup(
		React.createElement(CephalometricAnalysisModal, {
			isOpen: true,
			onClose: () => {},
			patientId: "demo_cbct_patient",
			patientName: "Пациент КЛКТ",
			initialImageUrl: "data:image/png;base64,iVBORw0KGgo=",
			initialScaleMmPerPixel: 0.468,
			initialTab: "landmarks",
		}),
	);
	assert.ok(modalHtml.includes("Пациент КЛКТ"));
	assert.equal(modalHtml.includes("demo_cbct_patient"), false, "Must not leak technical patientId in header");
	assert.equal(modalHtml.includes("ID:"), false, "Must not render raw ID: label in header");
	assert.ok(modalHtml.includes("ceph-canvas-dark"), "Modal must use Darkroom canvas backdrop");

	const tab1Html = renderToStaticMarkup(
		React.createElement(CephTab1TopControls, {
			landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
			analysis,
			isImageLoaded: true,
			activeTargetKey: null,
			setActiveTargetKey: () => {},
			aiBackendBadge: "Норма",
			aiStats: null,
			aiBackendPref: "auto",
			setAiBackendPref: () => {},
			detectedBackend: null,
			onRunAiAutoPlacement: () => {},
			isAiInferring: false,
			onRunContourDraftPlacement: () => {},
			placedPercent: 100,
			isAllPlaced: true,
			onApplyPreset: () => {},
			onResetLandmarks: () => {},
			onNavigateToMetrics: () => {},
		}),
	);
	assert.equal(tab1Html.includes("sm:flex-row sm:items-center justify-between gap-2.5"), false, "Tab 1 controls must stack vertically so text never crushes");
	assert.equal(tab1Html.includes("Применение..."), false, "No ellipsis on buttons");
});

test("buildExtendedCephTable wires all Oraxis norms honestly with scale and age guards", () => {
	// 1. Valid scale + explicit age (14 years)
	const aged14 = buildExtendedCephTable({
		landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
		scaleMmPerPixel: 0.2,
		patientAgeYears: 14,
	});
	assert.equal(aged14.scaleValid, true);
	assert.equal(aged14.isAgeAdjusted, true);
	assert.equal(aged14.effectiveAgeYears, 14);
	assert.ok(aged14.ageLabelRu.includes("14 лет"));
	assert.deepEqual(
		aged14.primaryGroups.map((g) => g.id),
		["slavicek", "merrifield", "jarabak", "ricketts_age"],
	);
	const allRows14 = aged14.primaryGroups.flatMap((g) => g.rows);
	const byId14 = new Map(allRows14.map((r) => [r.id, r]));
	assert.ok(byId14.get("slavicek_ivp")?.value !== null);
	assert.ok(byId14.get("slavicek_lfh2010")?.value !== null);
	assert.ok(byId14.get("slavicek_u1_nsl")?.value !== null);
	assert.ok(byId14.get("slavicek_l1_ml")?.value !== null);
	assert.ok(byId14.get("slavicek_u1_l1")?.value !== null);
	assert.ok(byId14.get("merrifield_ratio")?.value !== null);
	assert.ok(byId14.get("merrifield_pfh_mm")?.value !== null);
	assert.ok(byId14.get("merrifield_afh_mm")?.value !== null);
	assert.ok(byId14.get("jarabak_sar_argo_pct")?.value !== null);
	assert.ok(byId14.get("jarabak_gome_sn_pct")?.value !== null);
	assert.ok(byId14.get("jarabak_y_axis_sn")?.value !== null);
	assert.ok(byId14.get("jarabak_sn_mm")?.value !== null);
	assert.ok(byId14.get("jarabak_u1_npog_mm")?.value !== null);
	assert.ok(byId14.get("ricketts_facial_depth")?.value !== null);
	assert.ok(byId14.get("ricketts_mandibular_plane")?.value !== null);
	assert.ok(byId14.get("ricketts_convexity_a_npog")?.value !== null);
	assert.equal(byId14.get("ricketts_u6_to_ptv")?.normText, "17 ± 3 мм");
	assert.equal(byId14.get("ricketts_mandibular_arc")?.value, null);
	// Without extra soft-tissue landmarks, additional group MUST remain honestly null (never substitute bony N)
	for (const row of aged14.additionalGroup.rows) {
		assert.equal(row.value, null, `Additional row ${row.id} must be null without specialized landmarks`);
		assert.equal(formatExtendedValueRu(row.value, row.unit), "—");
	}

	// 2. Age > 18 clamps honestly to 18+ adult norm
	const adult = buildExtendedCephTable({
		landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
		scaleMmPerPixel: 0.2,
		patientAgeYears: 32,
	});
	assert.equal(adult.effectiveAgeYears, 18);
	assert.equal(adult.isAgeAdjusted, true);
	assert.ok(adult.ageLabelRu.includes("18+"));

	// 3. Omitted age uses unadjusted base norm without fabricating age
	const noAge = buildExtendedCephTable({
		landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
		scaleMmPerPixel: 0.2,
	});
	assert.equal(noAge.effectiveAgeYears, null);
	assert.equal(noAge.isAgeAdjusted, false);
	assert.ok(noAge.ageLabelRu.includes("Возраст не указан"));
	const noAgeU6 = noAge.primaryGroups
		.flatMap((g) => g.rows)
		.find((r) => r.id === "ricketts_u6_to_ptv");
	assert.equal(noAgeU6?.normText, "12 ± 3 мм");

	// 4. Invalid scales gate ONLY mm rows to null while preserving scale-invariant °/% rows
	for (const badScale of [undefined, 0, -0.15, Number.NaN]) {
		const unscaled = buildExtendedCephTable({
			landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
			scaleMmPerPixel: badScale,
		});
		assert.equal(unscaled.scaleValid, false);
		const rows = unscaled.primaryGroups.flatMap((g) => g.rows);
		for (const row of rows) {
			if (row.requiresScale) {
				assert.equal(row.value, null, `Row ${row.id} must be null for scale=${String(badScale)}`);
			}
		}
		assert.ok(rows.find((r) => r.id === "slavicek_ivp")?.value !== null);
		assert.ok(rows.find((r) => r.id === "merrifield_ratio")?.value !== null);
		assert.ok(rows.find((r) => r.id === "jarabak_sar_argo_pct")?.value !== null);
	}

	// 5. Empty landmarks produce zero NaN/Infinity
	const empty = buildExtendedCephTable({ landmarks: {}, scaleMmPerPixel: 0.2 });
	for (const row of [...empty.primaryGroups.flatMap((g) => g.rows), ...empty.additionalGroup.rows]) {
		assert.equal(row.value, null);
		assert.equal(formatExtendedValueRu(row.value, row.unit), "—");
	}

	// 6. Providing soft-tissue points unlocks Holdaway, Legan-Burstone, and ANS-Xi-Pm
	const withExtra = buildExtendedCephTable({
		landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
		scaleMmPerPixel: 0.2,
		softTissueNPrime: { x: 470, y: 155 },
		glabellaPrime: { x: 468, y: 130 },
		subnasale: { x: 492, y: 295 },
		ansXiPmDeg: 47,
	});
	const extraById = new Map(withExtra.additionalGroup.rows.map((r) => [r.id, r]));
	assert.ok(extraById.get("holdaway_h_angle")?.value !== null);
	assert.ok(extraById.get("legan_convexity")?.value !== null);
	assert.ok(extraById.get("legan_maxilla_sn")?.value !== null);
	assert.ok(extraById.get("legan_mandible_pog")?.value !== null);
	assert.equal(extraById.get("ricketts_ans_xi_pm")?.value, 47);
	assert.equal(extraById.get("ricketts_ans_xi_pm")?.status, "normal");
});

test("BilateralCephTable extended view and CephMeasurementTable handle null values cleanly", () => {
	const extendedHtml = renderToStaticMarkup(
		React.createElement(BilateralCephTable, {
			landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
			scaleMmPerPixel: 0.2,
			patientAgeYears: 14,
			defaultViewMode: "extended",
		}),
	);
	assert.ok(extendedHtml.includes('data-testid="bilateral-ceph-extended-view"'));
	assert.ok(extendedHtml.includes('data-testid="extended-ceph-group-slavicek"'));
	assert.ok(extendedHtml.includes('data-testid="extended-ceph-group-merrifield"'));
	assert.ok(extendedHtml.includes('data-testid="extended-ceph-group-jarabak"'));
	assert.ok(extendedHtml.includes('data-testid="extended-ceph-group-ricketts_age"'));
	assert.ok(extendedHtml.includes('data-testid="extended-ceph-additional-accordion"'));
	assert.ok(extendedHtml.includes("Возраст пациента: 14 лет"));
	assert.ok(extendedHtml.includes("tabular-nums"));
	assert.equal(extendedHtml.includes("NaN"), false);
	assert.equal(extendedHtml.includes("Infinity"), false);
	assert.equal(/1 клик|API|LLM|UUID/i.test(extendedHtml), false);

	// Unscaled + no age extended render shows honest notice and dashes
	const unscaledExtHtml = renderToStaticMarkup(
		React.createElement(BilateralCephTable, {
			landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
			defaultViewMode: "extended",
		}),
	);
	assert.ok(unscaledExtHtml.includes('data-testid="bilateral-ceph-scale-warning"'));
	assert.ok(unscaledExtHtml.includes("Возраст не указан"));
	assert.ok(unscaledExtHtml.includes("—"));
	assert.equal(unscaledExtHtml.includes("NaN"), false);

	// Empty landmarks in CephMeasurementTable render "—" and missing-landmark hints without NaN
	const emptyAnalysis = calculateCephalometrics({}, 0);
	const emptyTableHtml = renderToStaticMarkup(
		React.createElement(CephMeasurementTable, {
			analysis: emptyAnalysis,
			landmarks: {},
			onApplyPreset: () => {},
			onResetLandmarks: () => {},
			onNavigateToReport: () => {},
		}),
	);
	assert.ok(emptyTableHtml.includes("—"));
	assert.ok(emptyTableHtml.includes("Ждёт: "));
	assert.equal(emptyTableHtml.includes("NaN"), false);
});
