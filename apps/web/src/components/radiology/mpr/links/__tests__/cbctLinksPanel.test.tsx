import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ImagingStudy } from "@dental/shared";
import {
	CbctEmbedded2DComparePane,
	CbctLinksPanel,
	classifyPatientStudiesForCbct,
	filterXray2DStudies,
	formatDoseMicroSv,
	formatStudyDateInClinicTz,
	getStudyDoseMicroSv,
	normalizeToothFdiToken,
	studyMatchesToothFdi,
} from "../index";

const ORG_ID = "00000000-0000-4000-8000-000000000001";
const PATIENT_ID = "00000000-0000-4000-8000-000000000010";
const CURRENT_CBCT_ID = "00000000-0000-4000-8000-000000000100";

function makeStudy(overrides: Partial<ImagingStudy> & { readonly id: string }): ImagingStudy {
	return {
		organizationId: ORG_ID,
		patientId: PATIENT_ID,
		visitId: null,
		kind: "periapical",
		title: "Прицельный снимок зуба 16",
		toothCode: "16",
		region: null,
		capturedAt: "2026-01-01T22:00:00Z",
		sourceKind: "manual_upload",
		sourceName: "Визиограф",
		storagePath: null,
		modality: "RVG",
		seriesDescription: null,
		studyDate: null,
		sliceCount: null,
		dimensions: null,
		voxelSpacing: null,
		fileSizeBytes: null,
		status: "available",
		aiSummary: null,
		doseMsv: 0.002,
		effectiveDoseMsv: null,
		previewUrl: "/radiology/sample_rvg_tooth16.jpg",
		viewerUrl: null,
		...overrides,
	};
}

const SAMPLE_STUDIES: readonly ImagingStudy[] = [
	makeStudy({
		id: "00000000-0000-4000-8000-000000000201",
		kind: "periapical",
		modality: "RVG",
		title: "Прицельный снимок зуба 16",
		toothCode: "1.6",
		capturedAt: "2026-01-01T22:00:00Z",
		doseMsv: 0.002,
	}),
	makeStudy({
		id: "00000000-0000-4000-8000-000000000202",
		kind: "bitewing",
		modality: "RVG",
		title: "Прикусной снимок 36-37",
		toothCode: "36, 37",
		capturedAt: "2026-02-10T10:00:00Z",
		doseMsv: 0.003,
	}),
	makeStudy({
		id: "00000000-0000-4000-8000-000000000203",
		kind: "opg",
		modality: "OPG",
		title: "Панорамный снимок ОПТГ",
		toothCode: null,
		capturedAt: "2026-03-05T12:00:00Z",
		effectiveDoseMsv: 0.014,
		previewUrl: "/radiology/sample_opg.jpg",
	}),
	makeStudy({
		id: "00000000-0000-4000-8000-000000000204",
		kind: "ceph",
		modality: "TRG",
		title: "Боковая ТРГ",
		toothCode: null,
		capturedAt: "2026-03-06T08:00:00Z",
		effectiveDoseMsv: 0.018,
		previewUrl: "/radiology/sample_trg.jpg",
	}),
	makeStudy({
		id: "00000000-0000-4000-8000-000000000205",
		kind: "other",
		modality: "STL",
		title: "Интраоральный скан нижней челюсти.stl",
		toothCode: null,
		capturedAt: "2026-03-07T09:00:00Z",
		doseMsv: null,
		previewUrl: "/models/mandible_scan.stl",
	}),
	makeStudy({
		id: CURRENT_CBCT_ID,
		kind: "cbct",
		modality: "CBCT",
		title: "Текущая КЛКТ",
		toothCode: null,
		capturedAt: "2026-03-10T14:00:00Z",
		sliceCount: 400,
		effectiveDoseMsv: 0.065,
		previewUrl: "",
	}),
	makeStudy({
		id: "00000000-0000-4000-8000-000000000206",
		kind: "cbct",
		modality: "CBCT",
		title: "Контрольная КЛКТ До операции",
		toothCode: null,
		capturedAt: "2025-11-20T22:30:00Z",
		sliceCount: 320,
		effectiveDoseMsv: 0.055,
		previewUrl: "",
	}),
	makeStudy({
		id: "00000000-0000-4000-8000-000000000207",
		kind: "cbct",
		modality: "CBCT",
		title: "Архивная КЛКТ",
		toothCode: null,
		capturedAt: "2024-06-15T11:00:00Z",
		sliceCount: 280,
		effectiveDoseMsv: 0.05,
		previewUrl: "",
	}),
];

describe("Package C — CbctLinksPanel & CbctEmbedded2DComparePane", () => {
	it("1. classifies studies cleanly without leaking STL scans into CBCT or 2D x-rays", () => {
		const classified = classifyPatientStudiesForCbct(SAMPLE_STUDIES, CURRENT_CBCT_ID);

		assert.equal(classified.xray2d.length, 4);
		assert.deepEqual(
			classified.xray2d.map((s) => s.id),
			[
				"00000000-0000-4000-8000-000000000204",
				"00000000-0000-4000-8000-000000000203",
				"00000000-0000-4000-8000-000000000202",
				"00000000-0000-4000-8000-000000000201",
			],
		);
		assert.equal(classified.stl3d.length, 1);
		assert.equal(classified.stl3d[0]?.id, "00000000-0000-4000-8000-000000000205");
		assert.equal(classified.otherCbct.length, 2);
		assert.deepEqual(
			classified.otherCbct.map((s) => s.id),
			[
				"00000000-0000-4000-8000-000000000206",
				"00000000-0000-4000-8000-000000000207",
			],
		);

		// Legacy OPTG string must still match opg filter
		const optgLegacy = makeStudy({
			id: "00000000-0000-4000-8000-000000000299",
			kind: "other",
			modality: "OPTG",
			title: "Снимок ОПТГ",
			toothCode: null,
		});
		assert.equal(classifyPatientStudiesForCbct([optgLegacy]).xray2d.length, 1);
		assert.equal(filterXray2DStudies([optgLegacy], "opg", false, null).length, 1);
		assert.equal(filterXray2DStudies([optgLegacy], "rvg", false, null).length, 0);
	});

	it("2. filters 2D studies by modality (all/rvg/opg/trg) and normalized activeToothFdi", () => {
		const { xray2d } = classifyPatientStudiesForCbct(SAMPLE_STUDIES, CURRENT_CBCT_ID);

		assert.equal(filterXray2DStudies(xray2d, "all", false, null).length, 4);
		assert.equal(filterXray2DStudies(xray2d, "rvg", false, null).length, 2);
		assert.equal(filterXray2DStudies(xray2d, "opg", false, null).length, 1);
		assert.equal(filterXray2DStudies(xray2d, "trg", false, null).length, 1);

		assert.equal(normalizeToothFdiToken("1.6"), "16");
		assert.equal(normalizeToothFdiToken(36), "36");
		assert.equal(normalizeToothFdiToken("invalid"), null);

		const tooth16 = filterXray2DStudies(xray2d, "all", true, 16);
		assert.equal(tooth16.length, 1);
		assert.equal(tooth16[0]?.id, "00000000-0000-4000-8000-000000000201");

		const tooth37 = filterXray2DStudies(xray2d, "rvg", true, "3.7");
		assert.equal(tooth37.length, 1);
		assert.equal(tooth37[0]?.id, "00000000-0000-4000-8000-000000000202");

		assert.equal(studyMatchesToothFdi({ toothCode: "36, 37" }, 36), true);
		assert.equal(studyMatchesToothFdi({ toothCode: "36, 37" }, 11), false);
		assert.equal(studyMatchesToothFdi({ toothCode: null }, 16), false);

		// Dose conversion mSv -> µSv without fake fallbacks
		assert.equal(getStudyDoseMicroSv({ effectiveDoseMsv: 0.014, doseMsv: 0.002 }), 14);
		assert.equal(formatDoseMicroSv(2), "2 мкЗв");
		assert.equal(formatDoseMicroSv(2.5), "2,5 мкЗв");
		assert.equal(getStudyDoseMicroSv({ effectiveDoseMsv: null, doseMsv: null }), null);
		assert.equal(getStudyDoseMicroSv({ effectiveDoseMsv: 0, doseMsv: -1 }), null);
	});

	it("3. formats study dates strictly in clinicTimezone across UTC midnight", () => {
		const midnightStudy = { capturedAt: "2026-01-01T22:00:00Z", studyDate: null };
		assert.equal(formatStudyDateInClinicTz(midnightStudy, "Europe/Moscow", "DD.MM.YYYY"), "02.01.2026");
		assert.equal(formatStudyDateInClinicTz(midnightStudy, "UTC", "DD.MM.YYYY"), "01.01.2026");
		assert.equal(formatStudyDateInClinicTz(midnightStudy, "Asia/Vladivostok", "DD.MM.YYYY"), "02.01.2026");
		assert.equal(formatStudyDateInClinicTz({ capturedAt: "", studyDate: null }, "Europe/Moscow"), null);
	});

	it("4. CbctLinksPanel renders honest empty states without patientId and with empty study list", () => {
		const noPatientHtml = renderToStaticMarkup(
			React.createElement(CbctLinksPanel, {
				patientId: null,
				onOpen2DSideBySide: () => {},
			}),
		);
		assert.ok(noPatientHtml.includes('data-testid="cbct-links-no-patient"'));
		assert.ok(noPatientHtml.includes("Пациент не привязан"));
		assert.ok(noPatientHtml.includes('data-testid="cbct-v33d-stl-panel"'));
		assert.ok(noPatientHtml.includes('data-testid="cbct-links-compare-empty"'));
		assert.ok(noPatientHtml.includes("dente-segmented-bar"));

		const whitespacePatientHtml = renderToStaticMarkup(
			React.createElement(CbctLinksPanel, {
				patientId: "   ",
				onOpen2DSideBySide: () => {},
			}),
		);
		assert.ok(whitespacePatientHtml.includes('data-testid="cbct-links-no-patient"'));
		assert.equal(whitespacePatientHtml.includes('data-testid="cbct-links-loading"'), false);

		const emptyListHtml = renderToStaticMarkup(
			React.createElement(CbctLinksPanel, {
				patientId: PATIENT_ID,
				studies: [],
				onOpen2DSideBySide: () => {},
				onUpload2DStudy: () => {},
			}),
		);
		assert.ok(emptyListHtml.includes('data-testid="cbct-links-empty-2d"'));
		assert.ok(emptyListHtml.includes("У пациента пока нет прикреплённых 2D-снимков"));
		assert.ok(emptyListHtml.includes("Загрузить снимок"));
	});

	it("5. CbctLinksPanel renders honest error state with Retry button", () => {
		const errorHtml = renderToStaticMarkup(
			React.createElement(CbctLinksPanel, {
				patientId: PATIENT_ID,
				studies: [],
				errorOverride: "Не удалось загрузить снимки пациента — нет связи с архивом.",
				onOpen2DSideBySide: () => {},
			}),
		);
		assert.ok(errorHtml.includes('data-testid="cbct-links-error"'));
		assert.ok(errorHtml.includes('data-testid="cbct-links-retry-btn"'));
		assert.ok(errorHtml.includes("Повторить"));
	});

	it("6. CbctLinksPanel renders all 4 zones: 2D cards, STL subpanel, Do/Posle compare, and card summary", () => {
		const html = renderToStaticMarkup(
			React.createElement(CbctLinksPanel, {
				patientId: PATIENT_ID,
				currentStudyId: CURRENT_CBCT_ID,
				clinicTimezone: "Europe/Moscow",
				activeToothFdi: 16,
				studies: SAMPLE_STUDIES,
				onOpen2DSideBySide: () => {},
				onUpload2DStudy: () => {},
				onLinkStudyTooth: () => {},
				onSelectStlStudy: () => {},
				onOpenCompareStudy: () => {},
				onOpenComparisonSplit: () => {},
				virtualImplantCount: 2,
				hasNerveTrace: true,
				measurementsCount: 5,
				onOpenTreatmentPlan: () => {},
				onOpenEmrDiary: () => {},
			}),
		);

		// Section 1 (2D) open by default with filter tabs + tooth switch + Moscow date + dose
		assert.match(html, /<details[^>]*\bopen=""[^>]*data-testid="cbct-links-section-xray2d"/);
		assert.equal(/<details[^>]*\bopen=""[^>]*data-testid="cbct-links-section-stl"/.test(html), false);
		assert.equal(/<details[^>]*\bopen=""[^>]*data-testid="cbct-links-section-compare"/.test(html), false);
		assert.equal(/<details[^>]*\bopen=""[^>]*data-testid="cbct-links-section-card"/.test(html), false);
		assert.ok(html.includes('data-testid="cbct-links-filter-all"'));
		assert.ok(html.includes('data-testid="cbct-links-filter-rvg"'));
		assert.ok(html.includes('data-testid="cbct-links-filter-opg"'));
		assert.ok(html.includes('data-testid="cbct-links-filter-trg"'));
		assert.ok(html.includes('data-testid="cbct-links-only-tooth-switch"'));
		assert.ok(html.includes("Только зуб #16"));
		assert.ok(html.includes("02.01.2026")); // 2026-01-01T22:00:00Z in Europe/Moscow
		assert.ok(html.includes("2 мкЗв"));
		assert.ok(html.includes("14 мкЗв"));
		assert.ok(html.includes("18 мкЗв"));
		assert.ok(html.includes("Открыть сбоку"));

		// Section 2 (STL) reuses CbctV33dStlSubpanel + lists existing STL scan
		assert.ok(html.includes('data-testid="cbct-v33d-stl-panel"'));
		assert.ok(html.includes('data-testid="cbct-links-stl-list"'));
		assert.ok(html.includes("Интраоральный скан нижней челюсти.stl"));

		// Section 3 (Do/Posle) lists other CBCT (excludes current) in Moscow TZ
		assert.ok(html.includes('data-testid="cbct-links-compare-list"'));
		assert.ok(html.includes("Контрольная КЛКТ До операции"));
		assert.ok(html.includes("21.11.2025")); // 2025-11-20T22:30:00Z in Europe/Moscow
		assert.equal(html.includes("Текущая КЛКТ"), false);
		assert.ok(html.includes("Открыть сравнение"));

		// Section 4 (Card & Plan) summary + action buttons
		assert.ok(html.includes('data-testid="cbct-links-summary-implants">2</dd>'));
		assert.ok(html.includes("Выполнена"));
		assert.ok(html.includes('data-testid="cbct-links-summary-measurements">5</dd>'));
		assert.ok(html.includes("В план лечения"));
		assert.ok(html.includes("В дневник приёма"));

		// Filtered empty state when onlyActiveTooth is on for a tooth without studies
		const emptyFilteredHtml = renderToStaticMarkup(
			React.createElement(CbctLinksPanel, {
				patientId: PATIENT_ID,
				activeToothFdi: 48,
				initialOnlyActiveTooth: true,
				studies: SAMPLE_STUDIES,
				onOpen2DSideBySide: () => {},
			}),
		);
		assert.ok(emptyFilteredHtml.includes('data-testid="cbct-links-empty-filtered"'));
		assert.ok(emptyFilteredHtml.includes("Сбросить фильтры"));
	});

	it("7. CbctEmbedded2DComparePane renders controls, clinicTimezone date, image, and honest missing-URL fallback", () => {
		const study = SAMPLE_STUDIES[0];
		assert.ok(study);

		const mskHtml = renderToStaticMarkup(
			React.createElement(CbctEmbedded2DComparePane, {
				study,
				clinicTimezone: "Europe/Moscow",
				onClose: () => {},
			}),
		);
		assert.ok(mskHtml.includes('data-testid="cbct-2d-compare-pane"'));
		assert.ok(mskHtml.includes('data-testid="cbct-2d-compare-image"'));
		assert.ok(mskHtml.includes('src="/radiology/sample_rvg_tooth16.jpg"'));
		assert.ok(mskHtml.includes('data-testid="cbct-2d-compare-zoom-out-btn"'));
		assert.ok(mskHtml.includes('data-testid="cbct-2d-compare-zoom-in-btn"'));
		assert.ok(mskHtml.includes('data-testid="cbct-2d-compare-zoom-value">100%</span>'));
		assert.ok(mskHtml.includes('data-testid="cbct-2d-compare-invert-btn"'));
		assert.ok(mskHtml.includes('data-testid="cbct-2d-compare-reset-btn"'));
		assert.ok(mskHtml.includes('data-testid="cbct-2d-compare-brightness-slider"'));
		assert.ok(mskHtml.includes('data-testid="cbct-2d-compare-contrast-slider"'));
		assert.ok(mskHtml.includes('data-testid="cbct-2d-compare-close-btn"'));
		assert.ok(mskHtml.includes("02.01.2026"));
		assert.ok(mskHtml.includes("Зуб #16"));
		assert.ok(mskHtml.includes("2 мкЗв"));

		const utcHtml = renderToStaticMarkup(
			React.createElement(CbctEmbedded2DComparePane, {
				study,
				clinicTimezone: "UTC",
				onClose: () => {},
			}),
		);
		assert.ok(utcHtml.includes("01.01.2026"));

		const missingUrlStudy = makeStudy({
			id: "00000000-0000-4000-8000-000000000300",
			previewUrl: "",
			storagePath: null,
		});
		const fallbackHtml = renderToStaticMarkup(
			React.createElement(CbctEmbedded2DComparePane, {
				study: missingUrlStudy,
				clinicTimezone: "Europe/Moscow",
				disableAutoFetch: true,
				onClose: () => {},
			}),
		);
		assert.ok(fallbackHtml.includes('data-testid="cbct-2d-compare-error"'));
		assert.ok(fallbackHtml.includes('data-testid="cbct-2d-compare-retry-btn"'));
		assert.ok(fallbackHtml.includes("Файл снимка не прикреплён"));
		assert.equal(fallbackHtml.includes('data-testid="cbct-2d-compare-loading"'), false);

		const forcedErrorHtml = renderToStaticMarkup(
			React.createElement(CbctEmbedded2DComparePane, {
				study,
				clinicTimezone: "Europe/Moscow",
				initialError: true,
				onClose: () => {},
			}),
		);
		assert.ok(forcedErrorHtml.includes('data-testid="cbct-2d-compare-error"'));
		assert.ok(forcedErrorHtml.includes("Не удалось загрузить изображение снимка"));
		assert.ok(forcedErrorHtml.includes("Повторить"));
	});
});
