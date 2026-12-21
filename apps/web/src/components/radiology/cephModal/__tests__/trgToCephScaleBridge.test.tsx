import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CbctVoxelVolume } from "../../cbctMprMath";
import { buildCbctTrgProjection } from "../../mpr/trg/cbctTrgProjection";
import {
	CLASS_I_NORMAL_LANDMARKS_PRESET,
	CLASS_II_DISTAL_LANDMARKS_PRESET,
	calculateCephalometrics,
	distance,
} from "../../../orthodontics/cephalometricMath";
import { getCephStorageKey } from "../../../orthodontics/cephalometricPersistence";
import { resolveValidTrgScaleMmPerPixel } from "../trgImageCalibration";
import {
	buildBilateralCephTable,
	type BilateralCephLandmarkMap,
} from "../bilateralCephTableMath";
import { CephalometricAnalysisModal } from "../../CephalometricAnalysisModal";

const WITH_CO_CLASS_I: BilateralCephLandmarkMap = {
	...CLASS_I_NORMAL_LANDMARKS_PRESET,
	Co: { x: 230, y: 300 },
};

const WITH_CO_CLASS_II: BilateralCephLandmarkMap = {
	...CLASS_II_DISTAL_LANDMARKS_PRESET,
	Co: { x: 230, y: 300 },
};

function createTestVolume(): CbctVoxelVolume {
	const width = 64;
	const height = 64;
	const depth = 32;
	const spacingMm = { x: 0.4, y: 0.4, z: 0.8 }; // 25.6 x 25.6 x 25.6 mm
	const data = new Int16Array(width * height * depth).fill(-1000);
	const sliceSize = width * height;
	for (let z = 8; z < 24; z++) {
		for (let y = 16; y < 48; y++) {
			for (let x = 16; x < 48; x++) {
				data[z * sliceSize + y * width + x] = 1200;
			}
		}
	}
	return {
		id: "trg-bridge-test-vol",
		dimensions: { width, height, depth },
		spacingMm,
		originMm: {
			x: -((width - 1) * spacingMm.x) / 2,
			y: -((height - 1) * spacingMm.y) / 2,
			z: -((depth - 1) * spacingMm.z) / 2,
		},
		physicalSizeMm: {
			x: width * spacingMm.x,
			y: height * spacingMm.y,
			z: depth * spacingMm.z,
		},
		data,
		minHU: -1000,
		maxHU: 1600,
		isCalibrated: true,
		isDisposed: false,
	};
}

function withMockLocalStorage(
	entries: Readonly<Record<string, string>>,
	fn: () => void,
): void {
	const map = new Map<string, string>(Object.entries(entries));
	const fakeStorage = {
		getItem: (key: string): string | null => map.get(key) ?? null,
		setItem: (key: string, value: string): void => {
			map.set(key, value);
		},
		removeItem: (key: string): void => {
			map.delete(key);
		},
		clear: (): void => {
			map.clear();
		},
		key: (index: number): string | null => Array.from(map.keys())[index] ?? null,
		get length(): number {
			return map.size;
		},
	};
	const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
	const hadLocalStorage = Object.prototype.hasOwnProperty.call(globalThis, "localStorage");
	const prevWindow = Reflect.get(globalThis, "window");
	const prevLocalStorage = Reflect.get(globalThis, "localStorage");

	Object.defineProperty(globalThis, "window", {
		configurable: true,
		writable: true,
		value: { localStorage: fakeStorage },
	});
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		writable: true,
		value: fakeStorage,
	});
	try {
		fn();
	} finally {
		if (hadWindow) {
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				writable: true,
				value: prevWindow,
			});
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
		if (hadLocalStorage) {
			Object.defineProperty(globalThis, "localStorage", {
				configurable: true,
				writable: true,
				value: prevLocalStorage,
			});
		} else {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
	}
}

describe("TRG-from-CT to CephalometricAnalysisModal scale bridge", () => {
	it("resolveValidTrgScaleMmPerPixel accepts only positive finite numbers", () => {
		assert.equal(resolveValidTrgScaleMmPerPixel(0.15), 0.15);
		assert.equal(resolveValidTrgScaleMmPerPixel(0.3842), 0.3842);
		assert.equal(resolveValidTrgScaleMmPerPixel(1.25), 1.25);

		assert.equal(resolveValidTrgScaleMmPerPixel(0), undefined);
		assert.equal(resolveValidTrgScaleMmPerPixel(-0), undefined);
		assert.equal(resolveValidTrgScaleMmPerPixel(-0.2), undefined);
		assert.equal(resolveValidTrgScaleMmPerPixel(Number.NaN), undefined);
		assert.equal(resolveValidTrgScaleMmPerPixel(Number.POSITIVE_INFINITY), undefined);
		assert.equal(resolveValidTrgScaleMmPerPixel(Number.NEGATIVE_INFINITY), undefined);
		assert.equal(resolveValidTrgScaleMmPerPixel(undefined), undefined);
		assert.equal(resolveValidTrgScaleMmPerPixel(null), undefined);
	});

	it("propagates real CBCT TRG scaleMmPerPixelX to all 6 mm metrics without 0.15 fallback", () => {
		const frame = buildCbctTrgProjection(createTestVolume(), {
			view: "right",
			midlineXMm: 0,
			maxOutputDim: 80,
		});
		assert.ok(frame);
		const validScale = resolveValidTrgScaleMmPerPixel(frame.scaleMmPerPixelX);
		assert.ok(validScale !== undefined && validScale > 0);
		assert.notEqual(Number(validScale.toFixed(2)), 0.15);

		const model = buildBilateralCephTable({
			rightLandmarks: WITH_CO_CLASS_I,
			scaleMmPerPixel: validScale,
		});
		const byId = new Map(model.rows.map((r) => [r.id, r]));
		const engine = calculateCephalometrics(WITH_CO_CLASS_I, validScale);
		const fakeEngine = calculateCephalometrics(WITH_CO_CLASS_I, 0.15);

		assert.equal(model.scaleValid, true);
		const nPt = WITH_CO_CLASS_I.N;
		const ansPt = WITH_CO_CLASS_I.ANS;
		const mePt = WITH_CO_CLASS_I.Me;
		const goPt = WITH_CO_CLASS_I.Go;
		const pogPt = WITH_CO_CLASS_I.Pog;
		const sPt = WITH_CO_CLASS_I.S;
		assert.ok(nPt && ansPt && mePt && goPt && pogPt && sPt);

		assert.equal(byId.get("n_ans")?.rightValue, Number((distance(nPt, ansPt) * validScale).toFixed(1)));
		assert.equal(byId.get("ans_me")?.rightValue, Number((distance(ansPt, mePt) * validScale).toFixed(1)));
		assert.equal(byId.get("go_pog")?.rightValue, Number((distance(goPt, pogPt) * validScale).toFixed(1)));
		assert.equal(byId.get("sn_len")?.rightValue, Number((distance(sPt, nPt) * validScale).toFixed(1)));
		assert.equal(byId.get("wits")?.rightValue, engine.measurements.find((m) => m.id === "Wits")?.value ?? null);
		assert.equal(
			byId.get("ls_e_line")?.rightValue,
			engine.measurements.find((m) => m.id === "Ricketts-E-Ls")?.value ?? null,
		);
		assert.notEqual(
			byId.get("wits")?.rightValue,
			fakeEngine.measurements.find((m) => m.id === "Wits")?.value ?? null,
		);

		// Exact linear scaling check: 0.25 vs 0.5 (all mm metrics double) vs 0 / NaN / Infinity (null)
		const halfScale = buildBilateralCephTable({
			rightLandmarks: WITH_CO_CLASS_I,
			scaleMmPerPixel: 0.25,
		});
		const doubleScale = buildBilateralCephTable({
			rightLandmarks: WITH_CO_CLASS_I,
			scaleMmPerPixel: 0.5,
		});
		for (const id of ["n_ans", "ans_me", "go_pog", "sn_len", "wits", "ls_e_line"]) {
			const v025 = halfScale.rows.find((r) => r.id === id)?.rightValue;
			const v050 = doubleScale.rows.find((r) => r.id === id)?.rightValue;
			assert.ok(v025 !== null && v025 !== undefined, `Expected finite mm value for ${id} at 0.25`);
			assert.ok(v050 !== null && v050 !== undefined, `Expected finite mm value for ${id} at 0.5`);
			assert.ok(
				Math.abs(v050 - v025 * 2) <= 0.21,
				`Expected ${id} at 0.5 (${v050}) ≈ 2 × value at 0.25 (${v025})`,
			);
		}

		// Verify exported PNG natural pixel dimensions match physicalWidthMm / physicalHeightMm
		assert.ok(Math.abs(frame.scaleMmPerPixelX * frame.widthPx - frame.physicalWidthMm) <= 0.2);
		assert.ok(Math.abs(frame.scaleMmPerPixelY * frame.heightPx - frame.physicalHeightMm) <= 0.2);

		// Invalid scales must return null (unmeasured) across BOTH engines with zero fake 0 mm or 0.15
		for (const badScale of [0, undefined, Number.NaN, Number.POSITIVE_INFINITY, -0.3] as const) {
			const normalized = resolveValidTrgScaleMmPerPixel(badScale);
			assert.equal(normalized, undefined);

			const unscaledTable = buildBilateralCephTable({
				rightLandmarks: WITH_CO_CLASS_I,
				scaleMmPerPixel: normalized,
			});
			assert.equal(unscaledTable.scaleValid, false);
			for (const id of ["n_ans", "ans_me", "go_pog", "sn_len", "wits", "ls_e_line"]) {
				assert.equal(unscaledTable.rows.find((r) => r.id === id)?.rightValue, null);
			}

			const unscaledEngine = calculateCephalometrics(WITH_CO_CLASS_I, normalized ?? 0);
			for (const m of unscaledEngine.measurements) {
				if (m.unit === "mm") {
					assert.equal(m.value, null, `Expected null mm value for ${m.id} when scale=${String(badScale)}`);
					assert.equal(m.status, "unmeasured");
				}
			}
			assert.equal(unscaledEngine.diagnosis.summaryRu.includes("+0 мм"), false);
			assert.equal(unscaledEngine.diagnosis.witsRelationshipRu, "Wits не рассчитан");
			assert.equal(unscaledEngine.diagnosis.mcnamaraRelationshipRu, "Параметры McNamara не рассчитаны");
			assert.equal(unscaledEngine.diagnosis.rickettsELineRu, "Эстетическая линия Риккетса не оценена");
		}
	});

	it("renders CephalometricAnalysisModal honestly for positive, 0, undefined, and NaN initialScaleMmPerPixel", () => {
		const ctImageUrl = "data:image/png;base64,iVBORw0KGgo=";

		// 1. Real positive CT scale (0.42 mm/px)
		const calibratedHtml = renderToStaticMarkup(
			React.createElement(CephalometricAnalysisModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "pat-trg-cal",
				patientName: "Тест Калибровка",
				initialImageUrl: ctImageUrl,
				initialScaleMmPerPixel: 0.42,
				initialImageSide: "right",
				initialTab: "metrics",
			}),
		);
		assert.ok(calibratedHtml.includes("0.420 мм/пикс."), "Expected real CT scale 0.420 мм/пикс. in ruler label");
		assert.equal(calibratedHtml.includes("0.150 мм/пикс."), false);
		assert.equal(calibratedHtml.includes("мм/px"), false);
		assert.equal(calibratedHtml.includes('data-testid="bilateral-ceph-scale-warning"'), false);
		assert.equal(calibratedHtml.includes("NaN"), false);

		// 2. Uncalibrated / invalid scales (0, undefined, NaN) — no fake 0.15/1.0, show honest scale notice
		const invalidCases: ReadonlyArray<{ readonly label: string; readonly value: number | undefined }> = [
			{ label: "zero", value: 0 },
			{ label: "undefined", value: undefined },
			{ label: "nan", value: Number.NaN },
		];
		for (const badCase of invalidCases) {
			const html = renderToStaticMarkup(
				React.createElement(CephalometricAnalysisModal, {
					isOpen: true,
					onClose: () => {},
					patientId: `pat-trg-bad-${badCase.label}`,
					initialImageUrl: ctImageUrl,
					initialScaleMmPerPixel: badCase.value,
					initialImageSide: "left",
					initialTab: "metrics",
				}),
			);
			assert.ok(
				html.includes('data-testid="bilateral-ceph-scale-warning"'),
				`Expected scale warning banner for initialScaleMmPerPixel=${badCase.label}`,
			);
			assert.equal(html.includes("0.150 мм/пикс."), false);
			assert.equal(html.includes("1.000 мм/пикс."), false);
			assert.equal(html.includes("мм/px"), false);
			assert.equal(html.includes("NaN"), false);
		}
	});

	it("prioritizes CT calibration over saved study and never leaks old saved scale onto a new uncalibrated photo", () => {
		const patientId = "pat-trg-isolation";
		const oldStudyKey = getCephStorageKey(patientId);
		const oldStudyJson = JSON.stringify({
			id: "ceph-old-1",
			patientId,
			imageUrl: "data:image/png;base64,OLD_PHOTO",
			scaleMmPerPixel: 0.15,
			landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
		});

		withMockLocalStorage({ [oldStudyKey]: oldStudyJson }, () => {
			// A. Launching from CT TRG with real scale 0.37 overrides old saved 0.15
			const ctHtml = renderToStaticMarkup(
				React.createElement(CephalometricAnalysisModal, {
					isOpen: true,
					onClose: () => {},
					patientId,
					initialImageUrl: "data:image/png;base64,NEW_CT_TRG",
					initialScaleMmPerPixel: 0.37,
					initialImageSide: "right",
					initialTab: "metrics",
				}),
			);
			assert.ok(ctHtml.includes("0.370 мм/пикс."));
			assert.equal(ctHtml.includes("0.150 мм/пикс."), false);
			assert.equal(ctHtml.includes('data-testid="bilateral-ceph-scale-warning"'), false);

			// B. Opening a different uncalibrated photo MUST NOT inherit old saved 0.15
			for (const badScale of [undefined, 0, Number.NaN] as const) {
				const uncalHtml = renderToStaticMarkup(
					React.createElement(CephalometricAnalysisModal, {
						isOpen: true,
						onClose: () => {},
						patientId,
						initialImageUrl: "data:image/png;base64,NEW_UNCALIBRATED_PHOTO",
						initialScaleMmPerPixel: badScale,
						initialTab: "metrics",
					}),
				);
				assert.ok(uncalHtml.includes('data-testid="bilateral-ceph-scale-warning"'));
				assert.equal(uncalHtml.includes("0.150 мм/пикс."), false);
				assert.equal(uncalHtml.includes("NaN"), false);
			}

			// C. Reopening the patient's own saved study keeps its saved 0.150 мм/пикс.
			const reopenedHtml = renderToStaticMarkup(
				React.createElement(CephalometricAnalysisModal, {
					isOpen: true,
					onClose: () => {},
					patientId,
					initialTab: "metrics",
				}),
			);
			assert.ok(reopenedHtml.includes("0.150 мм/пикс."));
			assert.equal(reopenedHtml.includes('data-testid="bilateral-ceph-scale-warning"'), false);
		});
	});

	it("bridges rightLandmarks/leftLandmarks and initialImageSide honestly into BilateralCephTable", () => {
		const patientId = "pat-trg-bilateral";
		const oldStudyKey = getCephStorageKey(patientId);
		const savedJson = JSON.stringify({
			id: "ceph-left-1",
			patientId,
			imageUrl: "data:image/png;base64,LEFT_TRG",
			scaleMmPerPixel: 0.4,
			landmarks: CLASS_I_NORMAL_LANDMARKS_PRESET,
		});

		withMockLocalStorage({ [oldStudyKey]: savedJson }, () => {
			// Single left CT projection shows left values without fabricating right side
			const leftOnlyHtml = renderToStaticMarkup(
				React.createElement(CephalometricAnalysisModal, {
					isOpen: true,
					onClose: () => {},
					patientId,
					initialImageUrl: "data:image/png;base64,LEFT_TRG",
					initialScaleMmPerPixel: 0.4,
					initialImageSide: "left",
					initialTab: "metrics",
				}),
			);
			assert.ok(leftOnlyHtml.includes("0.400 мм/пикс."));
			assert.ok(leftOnlyHtml.includes('data-testid="bilateral-ceph-table-section"'));
			assert.equal(leftOnlyHtml.includes("Справа"), false);
			assert.equal(leftOnlyHtml.includes("NaN"), false);

			// Explicit bilateral landmarks render side-by-side columns with real Δ asymmetry
			const bilateralHtml = renderToStaticMarkup(
				React.createElement(CephalometricAnalysisModal, {
					isOpen: true,
					onClose: () => {},
					patientId,
					initialImageUrl: "data:image/png;base64,DUAL_TRG",
					initialScaleMmPerPixel: 0.4,
					rightLandmarks: WITH_CO_CLASS_I,
					leftLandmarks: WITH_CO_CLASS_II,
					initialTab: "metrics",
				}),
			);
			assert.ok(bilateralHtml.includes("Справа"));
			assert.ok(bilateralHtml.includes("Слева"));
			assert.ok(bilateralHtml.includes("Δ "));
			assert.equal(bilateralHtml.includes("NaN"), false);
		});
	});
});
