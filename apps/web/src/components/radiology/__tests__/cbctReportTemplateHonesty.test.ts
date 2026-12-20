import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildCbctReportData,
	renderCbctReportHtml,
	sanitizeClinicLogoSvg,
	sanitizeReportImageUrl,
} from "../cbctExportEngine";
import { createExportEngineFixtures } from "./exportEngine/exportFixtures";

describe("CBCT-W5C: CBCT Report HTML XSS protection, clinical honesty & clinicTimezone", () => {
	const { mockPose, mockHuSampling, mockMischResult } = createExportEngineFixtures();

	it("escapes <script> and attribute XSS payloads in patient, clinic, doctor, recommendations, diary, logo SVG, and snapshot URLs", () => {
		const reportData = buildCbctReportData({
			patientName: `<script>alert("patient")</script>`,
			clinicName: `Клиника <img src=x onerror="alert(1)">`,
			doctorName: `Д-р <svg onload=alert(2)>Петров`,
			targetToothFdi: 46,
			implantPose: mockPose,
			mischResult: {
				...mockMischResult,
				clinicalAdvice: [`<script>evilAdvice()</script>`],
			},
			huSampling: mockHuSampling,
			diary043Text: `1. ОСМОТР\n- <script>evilDiary()</script>`,
			clinicLogoSvg: `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(3)"><script>steal()</script></svg>`,
			snapshots: {
				axial: {
					title: "Axial",
					dataUrl: `data:image/png;base64,abc" onerror="alert(4)`,
				},
				coronal: {
					title: "Coronal",
					dataUrl: `javascript:alert(5)`,
				},
				sagittal: {
					title: "Sagittal",
					dataUrl: `data:image/png;base64,validSlice_01`,
				},
			},
		});

		const html = renderCbctReportHtml(reportData);
		assert.equal(html.includes("<script>"), false);
		assert.equal(html.includes('onerror="alert(1)"'), false);
		assert.equal(html.includes('onload="alert(3)"'), false);
		assert.equal(html.includes('onerror="alert(4)'), false);
		assert.equal(html.includes("javascript:alert(5)"), false);
		assert.equal(html.includes("&lt;script&gt;alert(&quot;patient&quot;)&lt;/script&gt;"), true);
		assert.equal(html.includes("&lt;script&gt;evilAdvice()&lt;/script&gt;"), true);
		assert.equal(html.includes("&lt;script&gt;evilDiary()&lt;/script&gt;"), true);
		assert.equal(html.includes("data:image/png;base64,validSlice_01"), true);

		assert.equal(
			sanitizeReportImageUrl(`data:image/svg+xml;base64,PHN2Zz4=`),
			null,
		);
		assert.ok(sanitizeClinicLogoSvg(`<svg><foreignObject></foreignObject></svg>`).includes(`fill="#0284c7"`));
	});

	it("renders honest dashes instead of NaN/undefined and never labels an untraced mandible as N/A (В/Ч)", () => {
		const reportData = buildCbctReportData({
			patientName: "Пациент Без Измерений",
			targetToothFdi: 46,
			implantPose: {
				...mockPose,
				angulationDeg: Number.NaN,
				entryPoint: { x: 0, y: Number.NaN },
			},
			mischResult: mockMischResult,
			huSampling: {
				...mockHuSampling,
				coronalCrestalHU: Number.NaN,
				trabecularCoreHU: Number.POSITIVE_INFINITY,
				overallMeanHU: Number.NaN,
			},
			ridgeHeightMm: Number.NaN,
			ridgeWidthMm: Number.NaN,
			nerveSafety: undefined,
			additionalImplants: [
				{
					toothFdi: 16,
					brandName: "Straumann",
					lineName: "BLX",
					diameterMm: 4.1,
					lengthMm: 10.0,
					mischClass: "D3",
					boneDensityHU: 500,
					expectedTorqueNcm: 35,
					distanceToIanMm: undefined,
					ianSafetyStatus: "na",
				},
			],
		});

		const html = renderCbctReportHtml({
			...reportData,
			patient: { ...reportData.patient, reportDate: "", studyDate: "" },
		});

		assert.equal(/\bNaN\b/.test(html), false, "Must never print NaN");
		assert.equal(/\bundefined\b/.test(html), false, "Must never print undefined");
		assert.equal(html.includes("Не измерялась"), true, "Untraced mandible tooth #46 must say Не измерялась");
		assert.equal(html.includes("N/A (В/Ч)"), true, "Upper jaw tooth #16 may keep N/A (В/Ч)");
		assert.equal(html.includes("Торк ≥ 35"), true, "Uses typographic ≥ instead of >=");
		assert.equal(html.includes("Дата: —"), true);

		const unmeasuredNerveHtml = renderCbctReportHtml({
			...reportData,
			patient: { ...reportData.patient, windowWidth: Number.NaN, windowLevel: Number.NaN },
			implant: { ...reportData.implant, diameterMm: Number.NaN, lengthMm: Number.NaN },
			nerve: {
				distanceToCanalCenterMm: Number.NaN,
				netClearanceToCanalWallMm: Number.NaN,
				netClearanceToSafetyCorridorMm: Number.NaN,
				safetyStatus: "unmeasured",
				clinicalMessageRu: "Канал не размечен",
			},
		});
		assert.equal(/\bNaN\b/.test(unmeasuredNerveHtml), false);
		assert.equal(unmeasuredNerveHtml.includes("НЕ ИЗМЕРЯЛОСЬ"), true);
		assert.equal(unmeasuredNerveHtml.includes("ОПАСНО"), false);
		assert.equal(unmeasuredNerveHtml.includes("W:4400 L:1300 HU"), true);
	});

	it("contains zero bureaucratic order codes or dev-jargon in clean report chrome", () => {
		const reportData = buildCbctReportData({
			patientName: "Тестов А.Б.",
			targetToothFdi: 46,
			implantPose: mockPose,
			mischResult: mockMischResult,
			huSampling: mockHuSampling,
		});
		const html = renderCbctReportHtml(reportData);
		for (const banned of [
			"043/у",
			"804н",
			"54-ФЗ",
			"1-Click",
			"1 клик",
			"DICOMweb",
			"PACS",
			"UUID",
			"A16.07.054",
		]) {
			assert.equal(html.includes(banned), false, `Report HTML must not contain ${banned}`);
		}
	});

	it("uses clinicTimezone for default reportDate/studyDate across UTC midnight boundary", (t) => {
		// 2026-12-21T19:30:00Z => 22:30 in Europe/Moscow (21.12.2026), 00:30 in Asia/Yekaterinburg (22.12.2026)
		t.mock.timers.enable({
			apis: ["Date"],
			now: new Date("2026-12-21T19:30:00.000Z").getTime(),
		});

		const moscow = buildCbctReportData({
			patientName: "Москва",
			clinicTimezone: "Europe/Moscow",
			targetToothFdi: 46,
			implantPose: mockPose,
			mischResult: mockMischResult,
			huSampling: mockHuSampling,
		});
		const ekb = buildCbctReportData({
			patientName: "Екатеринбург",
			clinicTimezone: "Asia/Yekaterinburg",
			targetToothFdi: 46,
			implantPose: mockPose,
			mischResult: mockMischResult,
			huSampling: mockHuSampling,
		});

		assert.equal(moscow.patient.reportDate, "21.12.2026");
		assert.equal(moscow.patient.studyDate, "21.12.2026");
		assert.equal(ekb.patient.reportDate, "22.12.2026");
		assert.equal(ekb.patient.studyDate, "22.12.2026");
	});
});
