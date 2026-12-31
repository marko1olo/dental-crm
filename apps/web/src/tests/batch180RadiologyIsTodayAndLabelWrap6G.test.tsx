/**
 * batch180RadiologyIsTodayAndLabelWrap6G.test.tsx
 *
 * Batch180 6G behavioral tests (zero any / ! / as unknown as / source-grep):
 * 1. RadiologyPatientResultsList & RadiologyPatientSearchModal compute `isToday` and filter
 *    `"today"` strictly in clinicTimezone (Europe/Moscow vs Europe/Samara vs Asia/Vladivostok),
 *    never hardcoding `"2026-10-03"`, plus honest Day-1 empty state & pluralized RVG counts.
 * 2. matchesDatePreset respects clinicTimezone across midnight for YYYY-MM-DD, DD.MM.YYYY,
 *    ISO timestamps, and custom ranges.
 * 3. cbctAreaArrowTools wraps 60+ char Cyrillic labels and single unbroken >34-char words
 *    across multiple lines with zero `"..."`, dynamic Darkroom badge height, canvas-bounds
 *    clamping, and matching clamped delete-button hit-testing.
 * 4. buildProtocolDiaryEntry (MedicalRecordStudioModal) formats entryDate/entryTime strictly
 *    in clinicTimezone across New Year midnight (2026-12-31T21:30:00Z) without OS toTimeString().
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ImagingStudy } from "@dental/shared";
import {
	RadiologyPatientSearchModal,
	RadiologyPatientResultsList,
	matchesDatePreset,
	type ClinicalVisiographyVisit,
} from "../components/radiology/RadiologyPatientSearchModal";
import {
	computeArrowBadgeLayout,
	createArrowAnnotation,
	drawCbctArrowAnnotation,
	hitTestAreaOrArrow,
	wrapCanvasLabelLines,
} from "../components/radiology/mpr/measurements/cbctAreaArrowTools";
import { handleMeasurementMouseDownHits } from "../components/radiology/mpr/interactionHandlers/measurementInteractionHandlers";
import {
	DEFAULT_VIEWPORT_TRANSFORM,
	createEmptyCbctVolume,
} from "../components/radiology/cbctMprMath";
import { buildProtocolDiaryEntry } from "../components/emr/MedicalRecordStudioModal";
import { setRuntimeDemoMode } from "../lib/demoMode";

afterEach(() => {
	setRuntimeDemoMode(false);
});

function makeStudy(overrides: Partial<ImagingStudy> = {}): ImagingStudy {
	return {
		id: "01950000-0000-7000-8000-00000000b180",
		organizationId: "01950000-0000-7000-8000-000000000001",
		patientId: "01950000-0000-7000-8000-000000000002",
		visitId: null,
		kind: "periapical",
		title: "Прицельный снимок зуба 16",
		toothCode: "16",
		region: "maxilla",
		capturedAt: "",
		studyDate: "2026-12-31",
		sourceKind: "folder_watch",
		sourceName: "RVG",
		status: "available",
		aiSummary: null,
		previewUrl: "/radiology/test.jpg",
		viewerUrl: null,
		...overrides,
	};
}

function makeVisit(overrides: Partial<ClinicalVisiographyVisit> = {}): ClinicalVisiographyVisit {
	return {
		id: "visit-2026-10-03",
		dateStr: "2026-10-03",
		displayDate: "03.10.2026",
		relativeLabel: "Архивный визит",
		doctorName: "Врач Тестовый",
		specialty: "Стоматолог-терапевт",
		teeth: ["16"],
		shotCount: 1,
		clinicalNote: "Контрольный снимок",
		...overrides,
	};
}

interface RecordedFillText {
	readonly text: string;
	readonly x: number;
	readonly y: number;
}

interface RecordedRoundRect {
	readonly x: number;
	readonly y: number;
	readonly w: number;
	readonly h: number;
}

function makeBoundedCanvasCtx(width: number, height: number): {
	readonly ctx: CanvasRenderingContext2D;
	readonly fillTexts: RecordedFillText[];
	readonly rects: RecordedRoundRect[];
	readonly measureWidth: (s: string) => number;
} {
	const fillTexts: RecordedFillText[] = [];
	const rects: RecordedRoundRect[] = [];
	const measureWidth = (s: string): number => Array.from(s).length * 7;
	const mock = {
		canvas: { width, height },
		save: () => {},
		restore: () => {},
		beginPath: () => {},
		moveTo: () => {},
		lineTo: () => {},
		closePath: () => {},
		stroke: () => {},
		fill: () => {},
		arc: () => {},
		setLineDash: () => {},
		rect: (x: number, y: number, w: number, h: number) => {
			rects.push({ x, y, w, h });
		},
		roundRect: (x: number, y: number, w: number, h: number) => {
			rects.push({ x, y, w, h });
		},
		measureText: (t: string) => ({ width: measureWidth(t) }),
		fillText: (text: string, x: number, y: number) => {
			fillTexts.push({ text, x, y });
		},
		font: "",
		fillStyle: "",
		strokeStyle: "",
		lineWidth: 1,
		shadowColor: "",
		shadowBlur: 0,
		textAlign: "left",
		textBaseline: "middle",
	};
	return {
		ctx: new Proxy({} as CanvasRenderingContext2D, {
			get(_target, prop) {
				if (prop in mock) return Reflect.get(mock, prop);
				return () => {};
			},
			set(_target, prop, value) {
				Reflect.set(mock, prop, value);
				return true;
			},
		}),
		fillTexts,
		rects,
		measureWidth,
	};
}

describe("Batch180 — Radiology isToday TZ, Arrow Label Wrap & EMR Protocol Diary TZ (6G)", () => {
	it("1. RadiologyPatientResultsList highlights real today in clinicTimezone, never 2026-10-03, and pluralizes RVG shots", () => {
		// 2026-12-30T20:30:00Z -> Moscow 23:30 (2026-12-30), Vladivostok 06:30 (2026-12-31)
		const ref = new Date("2026-12-30T20:30:00.000Z");
		const visits: readonly ClinicalVisiographyVisit[] = [
			makeVisit({
				id: "visit-oct3",
				dateStr: "2026-10-03",
				displayDate: "03.10.2026",
				shotCount: 1,
			}),
			makeVisit({
				id: "visit-dec31",
				dateStr: "2026-12-31",
				displayDate: "31.12.2026",
				relativeLabel: "Архивный визит",
				shotCount: 5,
			}),
		];

		const mskHtml = renderToStaticMarkup(
			<RadiologyPatientResultsList
				filteredVisits={visits}
				onSelectVisit={() => {}}
				onShowAll={() => {}}
				clinicTimezone="Europe/Moscow"
				referenceDate={ref}
			/>,
		);
		const oct3MskChunk = mskHtml.slice(mskHtml.indexOf('data-testid="visit-item-visit-oct3"') - 220, mskHtml.indexOf('data-testid="visit-item-visit-oct3"'));
		const dec31MskChunk = mskHtml.slice(mskHtml.indexOf('data-testid="visit-item-visit-dec31"') - 220, mskHtml.indexOf('data-testid="visit-item-visit-dec31"'));
		assert.equal(oct3MskChunk.includes('data-is-today="true"'), false, "2026-10-03 must never be highlighted as today");
		assert.equal(dec31MskChunk.includes('data-is-today="true"'), false, "2026-12-31 is still tomorrow in Europe/Moscow");
		assert.ok(mskHtml.includes("1 RVG снимок"));
		assert.ok(mskHtml.includes("5 RVG снимков"));

		const vdkHtml = renderToStaticMarkup(
			<RadiologyPatientResultsList
				filteredVisits={visits}
				onSelectVisit={() => {}}
				onShowAll={() => {}}
				clinicTimezone="Asia/Vladivostok"
				referenceDate={ref}
			/>,
		);
		const oct3VdkChunk = vdkHtml.slice(vdkHtml.indexOf('data-testid="visit-item-visit-oct3"') - 220, vdkHtml.indexOf('data-testid="visit-item-visit-oct3"'));
		const dec31VdkChunk = vdkHtml.slice(vdkHtml.indexOf('data-testid="visit-item-visit-dec31"') - 220, vdkHtml.indexOf('data-testid="visit-item-visit-dec31"'));
		assert.equal(oct3VdkChunk.includes('data-is-today="true"'), false, "2026-10-03 must never be highlighted as today in Vladivostok");
		assert.equal(dec31VdkChunk.includes('data-is-today="true"'), true, "2026-12-31 IS today in Asia/Vladivostok at 20:30Z");
	});

	it("2. RadiologyPatientResultsList empty state uses Secondary button (no duplicate Primary CTA inside modal)", () => {
		const html = renderToStaticMarkup(
			<RadiologyPatientResultsList
				filteredVisits={[]}
				onSelectVisit={() => {}}
				onShowAll={() => {}}
			/>,
		);
		assert.ok(html.includes("Снимков за выбранный период не найдено"));
		assert.equal(html.includes("dente-btn-primary"), false, "Empty state button must be secondary inside modal");
	});

	it("3. RadiologyPatientSearchModal propagates clinicTimezone to both visit grouping and 'today' filtering", () => {
		// 2026-12-30T20:30:00Z -> Moscow 30.12 23:30, Vladivostok 31.12 06:30
		const ref = new Date("2026-12-30T20:30:00.000Z");
		const studies = [
			makeStudy({ id: "s-oct3", studyDate: "2026-10-03", toothCode: "16" }),
			makeStudy({ id: "s-dec31", studyDate: "2026-12-31", toothCode: "26" }),
		];

		const mskTodayHtml = renderToStaticMarkup(
			<RadiologyPatientSearchModal
				isOpen={true}
				onClose={() => {}}
				onApply={() => {}}
				initialFilters={{ mode: "all", datePreset: "today" }}
				studies={studies}
				clinicTimezone="Europe/Moscow"
				referenceDate={ref}
			/>,
		);
		assert.equal(mskTodayHtml.includes("data-testid=\"radiology-visits-list\""), false, "No visit on 30.12 in Moscow");
		assert.ok(mskTodayHtml.includes("Снимков за выбранный период не найдено"));

		const vdkTodayHtml = renderToStaticMarkup(
			<RadiologyPatientSearchModal
				isOpen={true}
				onClose={() => {}}
				onApply={() => {}}
				initialFilters={{ mode: "all", datePreset: "today" }}
				studies={studies}
				clinicTimezone="Asia/Vladivostok"
				referenceDate={ref}
			/>,
		);
		assert.ok(vdkTodayHtml.includes("data-testid=\"radiology-visits-list\""));
		assert.ok(vdkTodayHtml.includes("31.12.2026"));
		assert.ok(vdkTodayHtml.includes("Сегодня (Текущий приём)"));
		assert.equal(vdkTodayHtml.includes("03.10.2026"), false);

		// Explicit demo mode isolation check
		setRuntimeDemoMode(false);
		const day1Empty = renderToStaticMarkup(
			<RadiologyPatientSearchModal
				isOpen={true}
				onClose={() => {}}
				onApply={() => {}}
				initialFilters={{ mode: "all", datePreset: "all" }}
				studies={[]}
			/>,
		);
		assert.equal(day1Empty.includes("03.10.2026"), false);
	});

	it("4. matchesDatePreset handles midnight boundaries across Moscow/Samara/Vladivostok & custom ranges", () => {
		const ref2030 = new Date("2026-12-30T20:30:00.000Z");
		assert.equal(matchesDatePreset("2026-12-31", "today", undefined, undefined, ref2030, "Europe/Moscow"), false);
		assert.equal(matchesDatePreset("2026-12-31", "today", undefined, undefined, ref2030, "Europe/Samara"), true);
		assert.equal(matchesDatePreset("2026-12-31", "today", undefined, undefined, ref2030, "Asia/Vladivostok"), true);
		assert.equal(matchesDatePreset("31.12.2026", "today", undefined, undefined, ref2030, "Asia/Vladivostok"), true);
		assert.equal(matchesDatePreset("2026-12-30", "yesterday", undefined, undefined, ref2030, "Asia/Vladivostok"), true);
		assert.equal(matchesDatePreset("2026-12-30", "today", undefined, undefined, ref2030, "Europe/Moscow"), true);

		// Full UTC timestamp interpreted in clinicTimezone
		const ref2130 = new Date("2026-12-30T21:30:00.000Z");
		// 2026-12-30T20:30Z -> Moscow 30.12 23:30 (yesterday), Vladivostok 31.12 06:30 (today)
		assert.equal(matchesDatePreset("2026-12-30T20:30:00.000Z", "yesterday", undefined, undefined, ref2130, "Europe/Moscow"), true);
		assert.equal(matchesDatePreset("2026-12-30T20:30:00.000Z", "today", undefined, undefined, ref2130, "Asia/Vladivostok"), true);

		assert.equal(matchesDatePreset("2026-12-30", "custom", "2026-12-29", "2026-12-30", ref2030, "Europe/Moscow"), true);
		assert.equal(matchesDatePreset("2026-12-31", "custom", "2026-12-29", "2026-12-30", ref2030, "Europe/Moscow"), false);
	});

	it("5. wrapCanvasLabelLines and drawCbctArrowAnnotation render 60+ char Cyrillic & >34-char single words with zero ellipsis and inside canvas bounds", () => {
		const longClinical = "Выраженное периапикальное просветление у верхушки дистального корня зуба 36";
		assert.ok(longClinical.length >= 60);
		const wrappedWords = wrapCanvasLabelLines(longClinical, 32);
		assert.ok(wrappedWords.length >= 2 && wrappedWords.length <= 4);
		assert.equal(wrappedWords.join(" "), longClinical);
		assert.equal(wrappedWords.join("").includes("..."), false);

		const rec = makeBoundedCanvasCtx(320, 180);
		drawCbctArrowAnnotation(rec.ctx, { x: 40, y: 30 }, { x: 310, y: 170 }, longClinical, true, false, true);
		const labelTexts = rec.fillTexts.filter((f) => f.text !== "×");
		const deleteGlyphs = rec.fillTexts.filter((f) => f.text === "×");
		assert.equal(deleteGlyphs.length, 1, "Active arrow must draw the delete button glyph '×'");
		assert.ok(labelTexts.length >= 2, "Long Cyrillic label must wrap onto multiple fillText calls");
		const combined = labelTexts.map((f) => f.text).join(" ");
		assert.equal(combined, longClinical, "Every character must be preserved without truncation");
		assert.equal(combined.includes("..."), false, "Zero ellipsis allowed on canvas arrow label");
		const badge = rec.rects[0];
		assert.ok(badge !== undefined);
		assert.ok(badge.h > 22, "Darkroom badge height must expand dynamically for wrapped lines");
		assert.ok(badge.x >= 4, `Badge left ${badge.x} must stay inside canvas`);
		assert.ok(badge.x + badge.w <= 316, `Badge right ${badge.x + badge.w} must stay inside 320px canvas`);
		assert.ok(badge.y >= 4, `Badge top ${badge.y} must stay inside canvas`);
		assert.ok(badge.y + badge.h <= 176, `Badge bottom ${badge.y + badge.h} must stay inside 180px canvas`);
		for (const ft of labelTexts) {
			assert.ok(ft.x >= badge.x && ft.x + rec.measureWidth(ft.text) <= badge.x + badge.w);
			assert.ok(ft.y >= badge.y && ft.y <= badge.y + badge.h);
		}
		const delGlyph = deleteGlyphs[0];
		assert.ok(delGlyph !== undefined && delGlyph.x >= badge.x && delGlyph.x <= badge.x + badge.w);

		// Single unbroken Cyrillic word longer than 34 chars
		const longWord = "Периапикальнодистальномедиальнокорневойпериодонтит";
		assert.ok(longWord.length > 34);
		const recWord = makeBoundedCanvasCtx(320, 180);
		drawCbctArrowAnnotation(recWord.ctx, { x: 20, y: 20 }, { x: 300, y: 172 }, longWord, false, false, true);
		assert.ok(recWord.fillTexts.length >= 2, "Single word >34 chars must split across lines");
		assert.equal(recWord.fillTexts.map((f) => f.text).join(""), longWord);
		assert.equal(recWord.fillTexts.map((f) => f.text).join("").includes("..."), false);
		const wordBadge = recWord.rects[0];
		assert.ok(wordBadge !== undefined);
		assert.ok(wordBadge.x >= 4 && wordBadge.x + wordBadge.w <= 316);
		assert.ok(wordBadge.y >= 4 && wordBadge.y + wordBadge.h <= 176);

		// Matching canvasBounds between layout and hit-test finds clamped delete button accurately
		const vol = createEmptyCbctVolume(64, 64, 32, 1.0, -1000);
		vol.originMm = { x: -32, y: -32, z: -16 };
		const arrow = createArrowAnnotation(
			"arrow-edge",
			"axial",
			{ x: -12, y: -12, z: 0 },
			{ x: 28, y: 28, z: 0 },
			longClinical,
		);
		assert.ok(arrow !== null);
		const bounds = { width: 320, height: 180 };
		const edgeLayout = computeArrowBadgeLayout({ x: 60, y: 60 }, arrow.text, true, bounds);
		const hit = hitTestAreaOrArrow(
			{ x: edgeLayout.delBtnX, y: edgeLayout.delBtnY },
			"axial",
			vol,
			DEFAULT_VIEWPORT_TRANSFORM,
			[],
			[arrow],
			"arrow-edge",
			bounds,
		);
		assert.equal(hit?.type, "arrow_note");
		assert.equal(hit?.isDeleteButtonHit, true);

		// End-to-end hit handler uses ctx.canvas bounds to delete an edge-clamped arrow
		const edgeVol = createEmptyCbctVolume(320, 180, 16, 1.0, -1000);
		edgeVol.originMm = { x: 0, y: 0, z: 0 };
		const rightEdgeArrow = createArrowAnnotation(
			"arrow-right-edge",
			"axial",
			{ x: 40, y: 30, z: 0 },
			{ x: 310, y: 170, z: 0 },
			longClinical,
		);
		assert.ok(rightEdgeArrow !== null);
		let liveArrows = [rightEdgeArrow];
		const rightEdgeLayout = computeArrowBadgeLayout({ x: 310, y: 170 }, rightEdgeArrow.text, true, bounds);
		const edgeCanvas = new Proxy({} as HTMLCanvasElement, {
			get(_target, prop) {
				if (prop === "width") return bounds.width;
				if (prop === "height") return bounds.height;
				return undefined;
			},
		});
		const consumed = handleMeasurementMouseDownHits({
			volume: edgeVol,
			plane: "axial",
			canvas: edgeCanvas,
			pointerPx: { x: rightEdgeLayout.delBtnX, y: rightEdgeLayout.delBtnY },
			currentTransform: DEFAULT_VIEWPORT_TRANSFORM,
			crosshairMm: { x: 160, y: 90, z: 0 },
			obliqueAngles: { axialAngleDeg: 0, coronalTiltDeg: 0, sagittalTiltDeg: 0 },
			rulers: [],
			setRulers: () => {},
			angles: [],
			setAngles: () => {},
			probeMarkers: [],
			setProbeMarkers: () => {},
			activeRuler: null,
			setActiveRuler: () => {},
			activeAngle: null,
			setActiveAngle: () => {},
			activeProbe: null,
			setActiveProbe: () => {},
			areaMeasurements: [],
			arrowAnnotations: liveArrows,
			setArrowAnnotations: (act) => {
				liveArrows = typeof act === "function" ? act(liveArrows) : act;
			},
			selectedMeasurementId: "arrow-right-edge",
			setSelectedMeasurement: () => {},
			setDraggingMeasurementHandle: () => {},
		});
		assert.equal(consumed, true);
		assert.equal(liveArrows.length, 0);
	});

	it("6. buildProtocolDiaryEntry uses clinicTimezone across New Year midnight (2026-12-31T21:30:00Z)", () => {
		const newYearInstant = new Date("2026-12-31T21:30:00.000Z");
		const patch = {
			complaint: "Боль от холодного",
			objectiveStatus: "Кариозная полость на окклюзионной поверхности",
			diagnosis: "K02.1 Кариес дентина",
			treatmentPlan: "Пломбирование композитом",
			recommendations: "Щадящая гигиена",
		};

		const vdk = buildProtocolDiaryEntry({
			patch,
			clinicTimezone: "Asia/Vladivostok",
			doctorFullName: "  Врач Первый  ",
			doctorSpecialty: "Терапевт",
			toothNumber: 36,
			now: newYearInstant,
		});
		assert.equal(vdk.entryDate, "2027-01-01");
		assert.equal(vdk.entryTime, "07:30");
		assert.equal(vdk.assessmentIcd10Code, "K02.1");
		assert.equal(vdk.toothNumber, "36");
		assert.equal(vdk.doctorFullName, "Врач Первый");
		assert.ok(vdk.id.length >= 32);

		const msk = buildProtocolDiaryEntry({
			patch,
			clinicTimezone: "Europe/Moscow",
			doctorFullName: "Врач Второй",
			doctorSpecialty: "",
			toothNumber: null,
			now: newYearInstant,
		});
		assert.equal(msk.entryDate, "2027-01-01");
		assert.equal(msk.entryTime, "00:30");
		assert.equal(msk.toothNumber, "");
		assert.equal(msk.doctorSpecialty, "Стоматолог-терапевт");

		const samara = buildProtocolDiaryEntry({
			patch,
			clinicTimezone: "Europe/Samara",
			doctorFullName: "Врач Третий",
			doctorSpecialty: "Терапевт",
			toothNumber: 16,
			now: newYearInstant,
		});
		assert.equal(samara.entryDate, "2027-01-01");
		assert.equal(samara.entryTime, "01:30");

		const kgd = buildProtocolDiaryEntry({
			patch,
			clinicTimezone: "Europe/Kaliningrad",
			doctorFullName: "Врач Четвертый",
			doctorSpecialty: "Терапевт",
			toothNumber: 26,
			now: newYearInstant,
		});
		assert.equal(kgd.entryDate, "2026-12-31");
		assert.equal(kgd.entryTime, "23:30");
	});
});
