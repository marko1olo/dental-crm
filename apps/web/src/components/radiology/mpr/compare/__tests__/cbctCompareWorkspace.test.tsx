import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ImagingStudy } from "@dental/shared";
import type { CbctVoxelVolume, Point3D } from "../../../cbctMprMath";
import {
	TOOTH_MOVEMENT_SURE_SPREAD_MM,
	applyTransformToPoint,
	createIdentityMatrix4x4,
	type MandibleLandmarkMap,
	type RigidMatrix4x4,
	type ToothAxisPoseMm,
} from "../../cbctVolumeCompare";
import { CBCT_WORKSPACE_TABS } from "../../cbctStudioTypes";
import { CbctHeaderModeTabs } from "../../header/CbctHeaderModeTabs";
import { CbctMprGridMobileNav } from "../../viewportsGrid/CbctMprGridMobileNav";
import { CbctHotkeysStatusBar } from "../../../CbctHotkeysStatusBar";
import {
	CbctCompareToothChart,
	CbctCompareWorkspace,
	CbctSecondStudyModal,
	buildBoneShiftSummary,
	buildCompareCsv,
	buildCompareExportFilename,
	buildCompareReportHtml,
	buildToothDisplacementMap,
	computeActiveSliceDistanceMap,
	computeToothDisplacementsFromPoses,
	extractAxialCompareSlice,
	formatRmseBadgeRu,
	isDuplicateCbctStudy,
	renderCompareSliceRgba,
	runCompareRegistrationPipeline,
	sampleMovingSliceInFixedPlane,
	sanitizeCsvCell,
	toWheelerToothMovementTooltip,
} from "../index";
import {
	COMPARE_REGION_OPTIONS,
	formatRegistrationMethodRu,
	formatRegistrationRegionRu,
} from "../cbctCompareWorkspaceHelpers";
import { CbctCompareToolbar } from "../CbctCompareToolbar";
import { buildCompareRegistrationRequest } from "../useCbctCompareRegistration";

function makeSyntheticArchVolume(
	id: string,
	shiftMm: Point3D,
	angleDegZ = 0,
	patientName = "Синтетический Пациент",
): CbctVoxelVolume {
	const width = 36;
	const height = 36;
	const depth = 24;
	const spacingMm = { x: 1.0, y: 1.0, z: 1.0 };
	const originMm = { x: -18, y: -18, z: -12 };
	const rad = (angleDegZ * Math.PI) / 180;
	const c = Math.cos(rad);
	const s = Math.sin(rad);

	// Inverse transform maps volume coords back to reference arch frame
	const data = new Int16Array(width * height * depth);
	let minHU = 32767;
	let maxHU = -32768;

	for (let z = 0; z < depth; z++) {
		const wz = originMm.z + z * spacingMm.z;
		for (let y = 0; y < height; y++) {
			const wy = originMm.y + y * spacingMm.y;
			for (let x = 0; x < width; x++) {
				const wx = originMm.x + x * spacingMm.x;
				const sx = wx - shiftMm.x;
				const sy = wy - shiftMm.y;
				const sz = wz - shiftMm.z;
				const rx = c * sx + s * sy;
				const ry = -s * sx + c * sy;

				// Asymmetric horseshoe dental arch + posterior pillar to lock rotation uniquely
				const archDist = Math.abs(Math.hypot(rx * 1.1, (ry + 2.0) * 0.9) - 9.0);
				const zBand = Math.abs(sz) - 6.0;
				const boneShell = Math.max(archDist - 2.0, zBand);
				const posteriorCut = ry > 5.0 ? (ry - 5.0) * 1.5 : 0;
				const pillar = Math.hypot(rx - 7.5, ry - 1.5, sz + 1.5) - 2.2;
				const sdf = Math.min(Math.max(boneShell, posteriorCut), pillar);
				const hu = sdf <= 0 ? 1100 : -900;

				data[z * width * height + y * width + x] = hu;
				if (hu < minHU) minHU = hu;
				if (hu > maxHU) maxHU = hu;
			}
		}
	}

	return {
		id,
		dimensions: { width, height, depth },
		spacingMm,
		originMm,
		physicalSizeMm: {
			x: width * spacingMm.x,
			y: height * spacingMm.y,
			z: depth * spacingMm.z,
		},
		data,
		minHU,
		maxHU,
		isDisposed: false,
		patientName,
	};
}

function makeAxisAngleZ(angleDeg: number, t: Point3D): RigidMatrix4x4 {
	const rad = (angleDeg * Math.PI) / 180;
	const c = Math.cos(rad);
	const s = Math.sin(rad);
	return [
		c, -s, 0, t.x,
		s, c, 0, t.y,
		0, 0, 1, t.z,
		0, 0, 0, 1,
	];
}

function makeStudyFixture(overrides: Partial<ImagingStudy> & { id: string; title: string }): ImagingStudy {
	return {
		kind: "cbct",
		modality: "CBCT",
		capturedAt: "2026-03-10T10:00:00.000Z",
		...overrides,
	};
}

describe("08AA-W3: CBCT Compare Studio & Wheeler Bridge", () => {
	it("1. Empty state renders honestly without fake RMSE, and CbctSecondStudyModal flags duplicate series & empty patient list", () => {
		const beforeVol = makeSyntheticArchVolume("series-before-1", { x: 0, y: 0, z: 0 });
		const emptyHtml = renderToStaticMarkup(
			React.createElement(CbctCompareWorkspace, {
				beforeVolume: beforeVol,
				initialAfterVolume: null,
			}),
		);
		assert.ok(emptyHtml.includes('data-testid="cbct-compare-empty-after"'));
		assert.ok(emptyHtml.includes("Вторая КТ ещё не выбрана"));
		assert.ok(emptyHtml.includes("Открыть вторую КТ"));
		assert.equal(emptyHtml.includes("0,00 мм"), false);
		assert.ok(emptyHtml.includes("Смещения зубов не рассчитаны"));

		// Duplicate helper checks both studyId and seriesUid
		assert.equal(
			isDuplicateCbctStudy({
				currentStudyId: "stu-1",
				currentSeriesUid: "1.2.3.1",
				candidateId: "stu-1",
				candidateSeriesUid: "1.2.3.9",
			}),
			true,
		);
		assert.equal(
			isDuplicateCbctStudy({
				currentStudyId: "stu-1",
				currentSeriesUid: "1.2.3.1",
				candidateId: "stu-2",
				candidateSeriesUid: "1.2.3.1",
			}),
			true,
		);
		assert.equal(
			isDuplicateCbctStudy({
				currentStudyId: "stu-1",
				currentSeriesUid: "1.2.3.1",
				candidateId: "stu-2",
				candidateSeriesUid: "1.2.3.2",
			}),
			false,
		);
		assert.equal(
			isDuplicateCbctStudy({
				currentStudyId: null,
				currentSeriesUid: "",
				candidateId: null,
				candidateSeriesUid: "",
			}),
			false,
		);

		// Modal with duplicate study + another CBCT study (SSR with disablePortal bypass not needed; check empty vs list markup via portal check)
		const sameStudy = makeStudyFixture({ id: "stu-1", title: "КТ верхняя челюсть (текущая)" });
		const otherStudy = makeStudyFixture({
			id: "stu-2",
			title: "КТ повторная 2026",
			capturedAt: "2026-06-15T10:00:00.000Z",
		});
		// ResponsiveModalSurface uses createPortal only when typeof document !== "undefined"
		const modalHtml = renderToStaticMarkup(
			React.createElement(CbctSecondStudyModal, {
				open: true,
				onClose: () => {},
				currentStudyId: "stu-1",
				currentSeriesUid: "series-before-1",
				patientStudies: [sameStudy, otherStudy],
				onVolumeLoaded: () => {},
			}),
		);
		assert.ok(modalHtml.includes("Нужна вторая КТ этого же пациента. Открытая сейчас КТ первая, «до». Загруженная вторая, «после»."));
		assert.ok(modalHtml.includes("Перетащите вторую КТ сюда"));
		assert.ok(modalHtml.includes("Папка КТ"));
		assert.ok(modalHtml.includes("Файл"));
		assert.ok(modalHtml.includes("Другие КТ этого пациента"));
		assert.ok(modalHtml.includes('data-testid="cbct-second-study-dup-badge-stu-1"'));
		assert.ok(modalHtml.includes("Эта же КТ"));
		assert.equal(modalHtml.includes('data-testid="cbct-second-study-dup-badge-stu-2"'), false);
		assert.equal(modalHtml.includes("..."), false);

		// Single [X] close button in modal header
		const closeMatches = modalHtml.match(/aria-label="Закрыть"/g) ?? [];
		assert.equal(closeMatches.length, 1);

		const emptyListModalHtml = renderToStaticMarkup(
			React.createElement(CbctSecondStudyModal, {
				open: true,
				onClose: () => {},
				currentStudyId: "stu-1",
				patientStudies: [],
				onVolumeLoaded: () => {},
			}),
		);
		assert.ok(emptyListModalHtml.includes("Других КТ этого пациента в карте пока нет"));
	});

	it("2. Runs real ICP + volumetric alignment on two shifted 3D volumes, verifies all 4 view modes, RMSE badges, and AbortController", async () => {
		const beforeVol = makeSyntheticArchVolume("vol-before", { x: 0, y: 0, z: 0 }, 0);
		const afterVol = makeSyntheticArchVolume("vol-after", { x: 2.0, y: -1.5, z: 1.0 }, 3.0);

		const progressPcts: number[] = [];
		const reg = await runCompareRegistrationPipeline({
			beforeVolume: beforeVol,
			afterVolume: afterVol,
			yieldBetweenSteps: false,
			skipVolumetricRefine: false,
			onProgress: (snap) => {
				progressPcts.push(snap.progressPct);
			},
		});

		assert.equal(reg.ok, true);
		assert.equal(reg.aborted, false);
		assert.ok(reg.rmseMm !== null && reg.rmseMm < 1.2, `Expected real RMSE < 1.2 mm, got ${reg.rmseMm}`);
		assert.ok(reg.overlap?.inField === true);
		assert.equal(progressPcts[progressPcts.length - 1], 100);
		assert.ok(progressPcts.length >= 5);

		// Honest RMSE badge formatting
		assert.equal(formatRmseBadgeRu("idle", 0), "Не совмещено");
		assert.equal(formatRmseBadgeRu("running", 0.2), "Не совмещено");
		assert.equal(formatRmseBadgeRu("aborted", 0.2), "Не совмещено");
		assert.equal(formatRmseBadgeRu("error", 0.2), "Не совмещено");
		assert.equal(formatRmseBadgeRu("done", null), "Не совмещено");
		assert.equal(formatRmseBadgeRu("done", 0.42), "Точность 0,42 мм");

		// AbortController: pre-aborted exits immediately
		const preAbort = new AbortController();
		preAbort.abort();
		const abortedRes = await runCompareRegistrationPipeline({
			beforeVolume: beforeVol,
			afterVolume: afterVol,
			yieldBetweenSteps: false,
			signal: preAbort.signal,
		});
		assert.equal(abortedRes.ok, false);
		assert.equal(abortedRes.aborted, true);
		assert.equal(abortedRes.rmseMm, null);

		// AbortController: mid-flight abort via progress callback
		const midAbort = new AbortController();
		const midRes = await runCompareRegistrationPipeline({
			beforeVolume: beforeVol,
			afterVolume: afterVol,
			yieldBetweenSteps: false,
			signal: midAbort.signal,
			onProgress: (snap) => {
				if (snap.stepIndex === 2) {
					midAbort.abort();
				}
			},
		});
		assert.equal(midRes.ok, false);
		assert.equal(midRes.aborted, true);
		assert.equal(midRes.rmseMm, null);
		assert.deepEqual(midRes.transform4x4, createIdentityMatrix4x4());

		// AbortController: abort right before volumetric refine (step 5) discards ICP matrix cleanly
		const lateAbort = new AbortController();
		const lateRes = await runCompareRegistrationPipeline({
			beforeVolume: beforeVol,
			afterVolume: afterVol,
			yieldBetweenSteps: false,
			signal: lateAbort.signal,
			onProgress: (snap) => {
				if (snap.stepIndex === 5) {
					lateAbort.abort();
				}
			},
		});
		assert.equal(lateRes.ok, false);
		assert.equal(lateRes.aborted, true);
		assert.equal(lateRes.rmseMm, null);
		assert.deepEqual(lateRes.transform4x4, createIdentityMatrix4x4());

		// Real slice extraction, SDF difference map, and 4 rendering modes
		const fixedSlice = extractAxialCompareSlice(beforeVol, 12);
		assert.ok(fixedSlice !== null);
		const alignedMoving = sampleMovingSliceInFixedPlane(
			fixedSlice,
			beforeVol.originMm,
			afterVol,
			reg.transform4x4,
		);
		const sdf = computeActiveSliceDistanceMap(fixedSlice, alignedMoving);
		assert.ok(Number.isFinite(sdf.rmseMm));

		// Overlay: create controlled 1D-distinct bone test (left = before only, center = both, right = after only)
		const miniW = 12;
		const miniH = 4;
		const miniFixed = new Int16Array(miniW * miniH).fill(-900);
		const miniMoving = new Float32Array(miniW * miniH).fill(-900);
		for (let y = 0; y < miniH; y++) {
			miniFixed[y * miniW + 2] = 1200; // before-only
			miniFixed[y * miniW + 5] = 1200; // matched bone
			miniMoving[y * miniW + 5] = 1200; // matched bone
			miniMoving[y * miniW + 9] = 1200; // after-only
		}
		const miniSlice = {
			width: miniW,
			height: miniH,
			data: miniFixed,
			zIndex: 0,
			zMm: 0,
			spacingX: 1,
			spacingY: 1,
		};
		const overlayRgba = renderCompareSliceRgba({
			fixedSlice: miniSlice,
			alignedMovingData: miniMoving,
			mode: "overlay",
		});
		const idxBefore = (1 * miniW + 2) * 4;
		const idxBoth = (1 * miniW + 5) * 4;
		const idxAfter = (1 * miniW + 9) * 4;
		// Before-only is cyan-blue (B > R)
		assert.ok((overlayRgba[idxBefore + 2] ?? 0) > (overlayRgba[idxBefore] ?? 0));
		// After-only is warm amber (R > B)
		assert.ok((overlayRgba[idxAfter] ?? 0) > (overlayRgba[idxAfter + 2] ?? 0));
		// Matched bone is neutral bone tint (R, G, B close together and bright)
		const bR = overlayRgba[idxBoth] ?? 0;
		const bG = overlayRgba[idxBoth + 1] ?? 0;
		const bB = overlayRgba[idxBoth + 2] ?? 0;
		assert.ok(bR > 120 && Math.abs(bR - bG) <= 15 && Math.abs(bR - bB) <= 35);

		// Wipe splits at 50% (x=6 divider is teal #0d9488)
		const wipeRgba = renderCompareSliceRgba({
			fixedSlice: miniSlice,
			alignedMovingData: miniMoving,
			mode: "wipe",
			wipePct: 50,
		});
		const divIdx = (1 * miniW + 6) * 4;
		assert.equal(wipeRgba[divIdx], 13);
		assert.equal(wipeRgba[divIdx + 1], 148);
		assert.equal(wipeRgba[divIdx + 2], 136);
		// Left side sees before-only bone (bright), right side sees after-only bone (bright)
		assert.ok((wipeRgba[idxBefore] ?? 0) > 120);
		assert.ok((wipeRgba[idxAfter] ?? 0) > 120);

		// SSR checks for all 4 workspace view modes & RMSE badges in EVERY viewport
		const sideHtml = renderToStaticMarkup(
			React.createElement(CbctCompareWorkspace, {
				beforeVolume: beforeVol,
				initialAfterVolume: afterVol,
				initialViewMode: "side_by_side",
			}),
		);
		assert.ok(sideHtml.includes('data-testid="cbct-compare-rmse-badge-before"'));
		assert.ok(sideHtml.includes('data-testid="cbct-compare-rmse-badge-after"'));
		assert.ok(sideHtml.includes("Не совмещено"));
		assert.equal(sideHtml.includes('data-testid="cbct-compare-wipe-slider"'), false);

		const wipeHtml = renderToStaticMarkup(
			React.createElement(CbctCompareWorkspace, {
				beforeVolume: beforeVol,
				initialAfterVolume: afterVol,
				initialViewMode: "wipe",
			}),
		);
		assert.ok(wipeHtml.includes('data-testid="cbct-compare-rmse-badge-composite"'));
		assert.ok(wipeHtml.includes('data-testid="cbct-compare-wipe-slider"'));

		const flickerHtml = renderToStaticMarkup(
			React.createElement(CbctCompareWorkspace, {
				beforeVolume: beforeVol,
				initialAfterVolume: afterVol,
				initialViewMode: "flicker",
			}),
		);
		assert.ok(flickerHtml.includes('data-testid="cbct-compare-flicker-toggle-btn"'));
		assert.ok(flickerHtml.includes("По очереди: до"));
	});

	it("3. Wheeler bridge maps tooth shifts, marks low confidence at spread >= 0.5 mm, avoids fake teeth, and keeps SVG IDs unique", () => {
		const emptyMap = buildToothDisplacementMap([]);
		assert.equal(emptyMap.size, 0);

		const beforePoses: ToothAxisPoseMm[] = [
			{
				toothFdi: 13,
				crownCenterMm: [0, 0, 10],
				apexMm: [0, 0, 0],
				longAxisUnit: [0, 0, 1],
			},
			{
				toothFdi: 21,
				crownCenterMm: [5, 0, 10],
				apexMm: [5, 0, 0],
				longAxisUnit: [0, 0, 1],
			},
			{
				// Invalid FDI must be dropped silently instead of corrupting the arch
				toothFdi: 99,
				crownCenterMm: [0, 0, 0],
				apexMm: [0, 0, 1],
				longAxisUnit: [0, 0, 1],
			},
		];
		const afterPoses: ToothAxisPoseMm[] = [
			{
				toothFdi: 13,
				crownCenterMm: [2.4, 0, 10],
				apexMm: [0.6, 0, 0],
				longAxisUnit: [0.18, 0, 0.98],
			},
			{
				toothFdi: 21,
				crownCenterMm: [5.5, 0, 10],
				apexMm: [5.1, 0, 0],
				longAxisUnit: [0, 0, 1],
			},
			{
				toothFdi: 99,
				crownCenterMm: [1, 0, 0],
				apexMm: [1, 0, 1],
				longAxisUnit: [0, 0, 1],
			},
		];
		const opts = new Map([
			[13, { spreadMm: 0.18 }],
			[21, { spreadMm: TOOTH_MOVEMENT_SURE_SPREAD_MM }], // strict boundary 0.5 -> low confidence
		]);

		const { byFdi } = computeToothDisplacementsFromPoses(beforePoses, afterPoses, opts);
		assert.equal(byFdi.size, 2);
		assert.equal(byFdi.has(99), false);

		const t13 = byFdi.get(13);
		assert.ok(t13);
		assert.equal(t13.sure, true);
		assert.equal(t13.isLowConfidence, false);
		assert.equal(t13.level, "major");
		assert.ok(t13.crownShiftMm > 2.3);
		assert.ok(t13.apexShiftMm > 0.5);
		assert.ok(t13.tiltDeg > 8);
		assert.equal(t13.tooltipText.includes("..."), false);
		assert.equal(t13.tooltipText.includes("низкая точность"), false);

		const t21 = byFdi.get(21);
		assert.ok(t21);
		assert.equal(t21.sure, false);
		assert.equal(t21.isLowConfidence, true);
		assert.equal(t21.level, "low_confidence");
		assert.ok(t21.tooltipText.includes("низкая точность"));
		assert.equal(t21.tooltipText.includes("..."), false);

		// Direct external delta with spread === 0.5 mm (even if sure is omitted) must be flagged low confidence
		const externalBoundary = buildToothDisplacementMap([
			{
				toothFdi: 22,
				crownShiftMm: 0.9,
				apexShiftMm: 0.2,
				crownDeltaMm: [0.9, 0, 0],
				apexDeltaMm: [0.2, 0, 0],
				tipTorqueAngleDeg: 3.1,
				spreadMm: TOOTH_MOVEMENT_SURE_SPREAD_MM,
			},
		]);
		const t22 = externalBoundary.get(22);
		assert.ok(t22);
		assert.equal(t22.sure, false);
		assert.equal(t22.isLowConfidence, true);
		assert.equal(t22.level, "low_confidence");
		assert.ok(t22.tooltipText.includes("низкая точность"));

		const patch = toWheelerToothMovementTooltip(t21);
		assert.ok(patch?.label.includes("низкая точность"));

		// Two sibling charts in the SAME React tree must isolate SVG gradient #id prefixes
		const pairHtml = renderToStaticMarkup(
			React.createElement(
				React.Fragment,
				null,
				React.createElement(CbctCompareToothChart, {
					displacements: byFdi,
					selectedToothFdi: 13,
					onSelectTooth: () => {},
				}),
				React.createElement(CbctCompareToothChart, {
					displacements: byFdi,
					selectedToothFdi: 21,
					onSelectTooth: () => {},
				}),
			),
		);
		const uids = Array.from(pairHtml.matchAll(/data-arch-uid="([^"]+)"/g)).map((m) => m[1]);
		assert.equal(uids.length, 2);
		assert.ok(uids[0] && uids[1] && uids[0] !== uids[1], "Two tooth charts must isolate SVG gradient #id prefixes");
		assert.ok(pairHtml.includes('data-testid="cbct-compare-tooth-detail"'));
		assert.ok(pairHtml.includes("Низкая точность"));

		// Bone shifts: honest empty state when no landmarks
		const emptyBones = buildBoneShiftSummary(null);
		assert.equal(emptyBones.hasAnyData, false);
		assert.ok(emptyBones.rows.every((r) => r.shiftMm === null && !r.available));

		// Bone shifts: real 8-point mandible + maxilla
		const trueJaw = makeAxisAngleZ(4, { x: 1.5, y: -1.0, z: 0.5 });
		const beforeMandible: MandibleLandmarkMap = {
			Me: { x: 0, y: 24, z: -28 },
			Pog: { x: 0, y: 27, z: -22 },
			Gn: { x: 0, y: 26, z: -26 },
			B: { x: 0, y: 23, z: -15 },
			GoR: { x: -38, y: -6, z: -18 },
			GoL: { x: 38, y: -6, z: -18 },
			CoR: { x: -46, y: -22, z: 12 },
			CoL: { x: 46, y: -22, z: 12 },
		};
		const afterMandible: MandibleLandmarkMap = {
			Me: applyTransformToPoint(trueJaw, beforeMandible.Me ?? { x: 0, y: 0, z: 0 }),
			Pog: applyTransformToPoint(trueJaw, beforeMandible.Pog ?? { x: 0, y: 0, z: 0 }),
			Gn: applyTransformToPoint(trueJaw, beforeMandible.Gn ?? { x: 0, y: 0, z: 0 }),
			B: applyTransformToPoint(trueJaw, beforeMandible.B ?? { x: 0, y: 0, z: 0 }),
			GoR: applyTransformToPoint(trueJaw, beforeMandible.GoR ?? { x: 0, y: 0, z: 0 }),
			GoL: applyTransformToPoint(trueJaw, beforeMandible.GoL ?? { x: 0, y: 0, z: 0 }),
			CoR: applyTransformToPoint(trueJaw, beforeMandible.CoR ?? { x: 0, y: 0, z: 0 }),
			CoL: applyTransformToPoint(trueJaw, beforeMandible.CoL ?? { x: 0, y: 0, z: 0 }),
		};
		const boneSummary = buildBoneShiftSummary({
			beforeMandible,
			afterMandible,
			beforeMaxilla: { x: 0, y: -15, z: 5 },
			afterMaxilla: { x: 1.2, y: -15, z: 6.5 },
		});
		assert.equal(boneSummary.hasAnyData, true);
		const chin = boneSummary.rows.find((r) => r.id === "chin");
		const maxilla = boneSummary.rows.find((r) => r.id === "maxilla");
		assert.ok(chin?.available && chin.shiftMm !== null && chin.shiftMm > 0.5);
		assert.ok(maxilla?.available && maxilla.shiftMm !== null && maxilla.shiftMm > 1.8);
		assert.ok(maxilla?.directionRu?.includes("влево"));
	});

	it("4. Anonymized CSV/PDF HTML scrub ALL PII (name, birthDate, IDs, seriesUids) and neutralize CSV formula injection", () => {
		const { byFdi } = computeToothDisplacementsFromPoses(
			[{ toothFdi: 11, crownCenterMm: [0, 0, 10], apexMm: [0, 0, 0], longAxisUnit: [0, 0, 1] }],
			[{ toothFdi: 11, crownCenterMm: [1.5, 0, 10], apexMm: [0.3, 0, 0], longAxisUnit: [0, 0, 1] }],
			new Map([[11, { spreadMm: 0.2 }]]),
		);

		const maliciousWarn = "=cmd|'/C calc'!A0 <script>alert(1)</script> Тестов Николай 1984-07-19 PAT-987654";
		const payload = {
			anonymize: true,
			patientName: "Тестов Николай Петрович",
			birthDate: "1984-07-19",
			patientId: "PAT-987654",
			beforeStudyId: "STU-111222",
			afterStudyId: "STU-333444",
			beforeSeriesUid: "1.2.3.444.111",
			afterSeriesUid: "1.2.3.444.222",
			beforeStudyDate: "2026-01-10",
			afterStudyDate: "2026-06-15",
			clinicTimezone: "Europe/Moscow",
			registrationState: "done" as const,
			rmseMm: 0.42,
			viewModeLabelRu: "Наложение",
			warnings: [{ code: "patient_name_mismatch" as const, severity: "warn" as const, messageRu: maliciousWarn }],
			boneShiftSummary: buildBoneShiftSummary(null),
			toothDisplacements: Array.from(byFdi.values()),
		};

		const forbiddenTokens = [
			"Тестов",
			"Николай",
			"Петрович",
			"1984-07-19",
			"19.07.1984",
			"19840719",
			"PAT-987654",
			"STU-111222",
			"STU-333444",
			"1.2.3.444.111",
			"1.2.3.444.222",
			"2026-01-10",
			"2026-06-15",
		];

		const csv = buildCompareCsv(payload);
		const html = buildCompareReportHtml(payload);
		const pngFilename = buildCompareExportFilename("png", true, "STU-333444");

		for (const token of forbiddenTokens) {
			assert.equal(csv.includes(token), false, `CSV leaked PII token: ${token}`);
			assert.equal(html.includes(token), false, `PDF HTML leaked PII token: ${token}`);
			assert.equal(pngFilename.includes(token), false, `Filename leaked PII token: ${token}`);
		}
		assert.ok(html.includes("Без имени пациента"));
		assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
		assert.equal(html.includes("<script>alert(1)</script>"), false);

		// CSV formula-injection neutralization (incl. \t, \r, and no double-quoting on ; / ")
		assert.equal(sanitizeCsvCell("=cmd|'/C calc'!A0"), "'=cmd|'/C calc'!A0");
		assert.equal(sanitizeCsvCell("+1+1"), "'+1+1");
		assert.equal(sanitizeCsvCell("-2+3"), "'-2+3");
		assert.equal(sanitizeCsvCell("@SUM(A1:A2)"), "'@SUM(A1:A2)");
		assert.equal(sanitizeCsvCell("\t=1+1"), "'\t=1+1");
		assert.equal(sanitizeCsvCell("\r+1"), "'\r+1");
		assert.equal(sanitizeCsvCell("  =1+1"), "'  =1+1");
		assert.ok(csv.includes("'=cmd|'/C calc'!A0"));

		const quotedWarnCsv = buildCompareCsv({
			...payload,
			warnings: [{ code: "spacing_ratio_high", severity: "info", messageRu: 'a; "b"' }],
		});
		assert.ok(quotedWarnCsv.includes('"a; ""b"""'));
		assert.equal(quotedWarnCsv.includes('""""'), false);

		// Non-anonymized mode preserves patient name cleanly
		const namedHtml = buildCompareReportHtml({ ...payload, anonymize: false });
		assert.ok(namedHtml.includes("Тестов Николай Петрович"));
	});

	it("5. Wires Сравнение tab across desktop header tabs, mobile nav, and bottom status bar without ellipsis", () => {
		assert.ok(CBCT_WORKSPACE_TABS.some((t) => t.studioMode === "compare" && t.shortLabel === "Сравнение"));

		const tabsHtml = renderToStaticMarkup(
			React.createElement(CbctHeaderModeTabs, {
				studioMode: "compare",
				onSelectStudioMode: () => {},
			}),
		);
		assert.ok(tabsHtml.includes('data-testid="cbct-mode-compare-btn"'));
		assert.ok(tabsHtml.includes(">Сравнение<"));
		assert.equal(tabsHtml.includes("..."), false);

		const mobileHtml = renderToStaticMarkup(
			React.createElement(CbctMprGridMobileNav, {
				mobileActiveTab: "axial",
				studioMode: "compare",
				onSelectStudioMode: () => {},
			}),
		);
		assert.ok(mobileHtml.includes('data-testid="cbct-mobile-tab-compare"'));
		assert.ok(mobileHtml.includes("min-h-[44px]"));

		const statusHtml = renderToStaticMarkup(
			React.createElement(CbctHotkeysStatusBar, {
				activeViewport: "axial",
				studioMode: "compare",
				onToggleHelp: () => {},
			}),
		);
		assert.ok(statusHtml.includes("Сравнение КТ"));
	});

	it("6. Region selector, honest Russian registration method labels, checks banner (0px when empty), and jaw fallback note", async () => {
		const beforeVol = makeSyntheticArchVolume("reg-before", { x: 0, y: 0, z: 0 }, 0, "Тестов Павел");
		const afterVol = makeSyntheticArchVolume("reg-after", { x: 1.5, y: -1.0, z: 0.5 }, 2.0, "Тестов Павел");

		// Region selector renders exact Russian labels without ellipsis
		assert.deepEqual(
			COMPARE_REGION_OPTIONS.map((o) => o.label),
			["Череп", "В. челюсть", "Н. челюсть"],
		);
		const upperHtml = renderToStaticMarkup(
			React.createElement(CbctCompareWorkspace, {
				beforeVolume: beforeVol,
				initialAfterVolume: afterVol,
				initialRegistrationRegion: "upper",
				beforeMeta: { patientName: "Anonymous", birthDate: "1990-01-01", studyDate: "2026-01-01", seriesUid: "uid-1" },
				afterMeta: { patientName: "Без имени", birthDate: "1990-01-01", studyDate: "2026-06-01", seriesUid: "uid-2" },
			}),
		);
		assert.ok(upperHtml.includes('data-testid="cbct-compare-region-skull"'));
		assert.ok(upperHtml.includes('data-testid="cbct-compare-region-upper"'));
		assert.ok(upperHtml.includes('data-testid="cbct-compare-region-lower"'));
		assert.ok(upperHtml.includes(">Череп<"));
		assert.ok(upperHtml.includes(">В. челюсть<"));
		assert.ok(upperHtml.includes(">Н. челюсть<"));
		assert.ok(upperHtml.includes('data-testid="cbct-compare-region-upper" data-active="true"'));
		assert.equal(upperHtml.includes("..."), false);

		// Honest fallback note shown for upper/lower without landmarks, hidden for skull or with landmarks
		assert.ok(upperHtml.includes('data-testid="cbct-compare-region-fallback-note"'));
		const skullHtml = renderToStaticMarkup(
			React.createElement(CbctCompareWorkspace, {
				beforeVolume: beforeVol,
				initialAfterVolume: afterVol,
				initialRegistrationRegion: "skull",
				beforeMeta: { patientName: "Anonymous", birthDate: "1990-01-01", studyDate: "2026-01-01", seriesUid: "uid-1" },
				afterMeta: { patientName: "Без имени", birthDate: "1990-01-01", studyDate: "2026-06-01", seriesUid: "uid-2" },
			}),
		);
		assert.equal(skullHtml.includes('data-testid="cbct-compare-region-fallback-note"'), false);
		// 0px noise when checks list is empty!
		assert.equal(skullHtml.includes('data-testid="cbct-compare-warnings-banner"'), false);

		const upperWithLmHtml = renderToStaticMarkup(
			React.createElement(CbctCompareWorkspace, {
				beforeVolume: beforeVol,
				initialAfterVolume: afterVol,
				initialRegistrationRegion: "upper",
				beforeRegionLandmarks: { ANS: { x: 0, y: 10, z: 0 } },
			}),
		);
		assert.equal(upperWithLmHtml.includes('data-testid="cbct-compare-region-fallback-note"'), false);

		// Compatibility warnings banner renders anonymized checks (under 18, date inversion, spacing ratio > 1.6, duplicate series)
		const highSpacingVol: CbctVoxelVolume = {
			...afterVol,
			spacingMm: { x: 2.0, y: 1.0, z: 1.0 },
		};
		const warnHtml = renderToStaticMarkup(
			React.createElement(CbctCompareWorkspace, {
				beforeVolume: beforeVol,
				initialAfterVolume: highSpacingVol,
				initialAnonymize: true,
				beforeMeta: { patientName: "Иванов Сергей", birthDate: "2012-05-01", studyDate: "2026-08-01", seriesUid: "same-uid" },
				afterMeta: { patientName: "Петров Олег", birthDate: "2012-05-01", studyDate: "2026-02-01", seriesUid: "same-uid" },
			}),
		);
		assert.ok(warnHtml.includes('data-testid="cbct-compare-warnings-banner"'));
		assert.ok(warnHtml.includes('data-warning-code="patient_under_18_growth"'));
		assert.ok(warnHtml.includes('data-warning-code="study_date_inverted"'));
		assert.ok(warnHtml.includes('data-warning-code="spacing_ratio_high"'));
		assert.ok(warnHtml.includes('data-warning-code="duplicate_series"'));
		assert.ok(warnHtml.includes('data-warning-code="patient_name_mismatch"'));
		assert.equal(warnHtml.includes("Иванов"), false);
		assert.equal(warnHtml.includes("Петров"), false);

		// Honest Russian registration method labels — zero dev jargon
		for (const method of [
			"point_to_plane_huber_ncc",
			"point_to_plane_icp",
			"horn_icp_huber_ncc",
			"horn_icp",
		] as const) {
			const label = formatRegistrationMethodRu(method);
			assert.ok(label && label.length > 5);
			assert.equal(/point_to_plane|huber|ncc|horn|icp/i.test(label), false, `Dev jargon leaked in ${label}`);
		}
		assert.equal(formatRegistrationMethodRu(undefined), null);
		assert.equal(formatRegistrationRegionRu("skull"), "Череп");
		assert.equal(formatRegistrationRegionRu("upper"), "В. челюсть");
		assert.equal(formatRegistrationRegionRu("lower"), "Н. челюсть");

		// Toolbar wraps safely on 390x844 mobile without x-overflow or hiding CTA
		assert.ok(upperHtml.includes("flex-wrap"));
		assert.ok(upperHtml.includes("max-w-full"));
		assert.ok(upperHtml.includes("max-md:w-full"));
		assert.ok(upperHtml.includes('data-testid="cbct-compare-align-btn"'));

		// M5 check: CbctCompareToolbar scrubs PII leaked inside warning message text when anonymize=true
		const scrubbedToolbarHtml = renderToStaticMarkup(
			React.createElement(CbctCompareToolbar, {
				viewMode: "overlay",
				onChangeViewMode: () => {},
				registrationRegion: "lower",
				onChangeRegistrationRegion: () => {},
				hasAfterVolume: true,
				flickerPhase: "before",
				flickerPlaying: false,
				onToggleFlickerPlaying: () => {},
				onStepFlickerPhase: () => {},
				regState: "idle",
				progress: null,
				compatibilityWarnings: [
					{
						code: "patient_name_mismatch",
						severity: "warn",
						messageRu: "ФИО различается: Иванов Сергей и Петров Олег",
					},
				],
				overlapWarning: "Недостаточно перекрытия для карты PAT-9988",
				anonymize: true,
				piiContext: {
					patientName: "Иванов Сергей",
					patientId: "PAT-9988",
				},
				onOpenPicker: () => {},
				onRunRegistration: () => {},
				onStopRegistration: () => {},
			}),
		);
		assert.equal(scrubbedToolbarHtml.includes("Иванов"), false);
		assert.equal(scrubbedToolbarHtml.includes("Сергей"), false);
		assert.equal(scrubbedToolbarHtml.includes("PAT-9988"), false);
		assert.ok(scrubbedToolbarHtml.includes("[скрыто]"));

		// M3 check: buildCompareRegistrationRequest forwards explicit registrationRegion directly into pipeline request
		const ctrl = new AbortController();
		const builtReq = buildCompareRegistrationRequest({
			beforeVolume: beforeVol,
			afterVolume: afterVol,
			effectiveBeforeMeta: null,
			effectiveAfterMeta: null,
			registrationRegion: "lower",
			skipVolumetricRefine: true,
			signal: ctrl.signal,
			onProgress: () => {},
		});
		assert.equal(builtReq.registrationRegion, "lower");
		assert.equal(builtReq.beforeVolume, beforeVol);
		assert.equal(builtReq.afterVolume, afterVol);
		assert.equal(builtReq.skipVolumetricRefine, true);

		// Pipeline honors explicit registrationRegion
		const pipelineOut = await runCompareRegistrationPipeline({
			...builtReq,
			yieldBetweenSteps: false,
		});
		assert.equal(pipelineOut.registrationRegion, "lower");
		assert.ok(formatRegistrationMethodRu(pipelineOut.registrationMethod) !== null);
	});
});
