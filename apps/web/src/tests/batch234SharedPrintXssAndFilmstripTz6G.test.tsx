import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isDangerousPrintUri, sanitizePrintImageUrl } from "@dental/shared";
import { generateBeforeAfterPrintableHtml } from "../components/photography/collage/printableHtmlTemplate.js";
import { buildTreatmentPlanPrintHtml } from "../components/print/DentePrintEngine.js";
import {
	formatFilmstripDateTime,
	RadiologyFilmstripDock,
} from "../components/radiology/RadiologyFilmstripDock.js";
import { sanitizeReportImageUrl } from "../components/radiology/cbctReportHtmlTemplate.js";
import { sanitizePrintStudyImageUrl } from "../components/imaging/exportModal/imagingPrintTemplate.js";
import { buildImagingExportFilename } from "../components/imaging/exportModal/useImagingExport.js";
import { useAppStore } from "../store/appStore.js";

const MIDNIGHT_BOUNDARY_ISO = "2026-12-31T15:30:00.000Z";
// 2026-12-31T15:30:00Z -> Europe/Moscow (UTC+3): 31.12.2026 18:30:00
// 2026-12-31T15:30:00Z -> Asia/Vladivostok (UTC+10): 01.01.2027 01:30:00

function withStoreTimezone<T>(timezone: string, fn: () => T): T {
	const prevDraft = useAppStore.getState().clinicProfileDraft;
	const prevDashboard = useAppStore.getState().dashboard;
	useAppStore.setState({
		dashboard: undefined,
		clinicProfileDraft: { ...(prevDraft ?? {}), timezone } as typeof prevDraft,
	});
	try {
		return fn();
	} finally {
		useAppStore.setState({
			dashboard: prevDashboard,
			clinicProfileDraft: prevDraft,
		});
	}
}

describe("batch234: shared sanitizePrintImageUrl SSOT", () => {
	it("blocks executable, entity-encoded, SVG, HTML, protocol-relative, quote-breakout, control-char and unsafe blob URLs", () => {
		const maliciousUrls: ReadonlyArray<string | null | undefined> = [
			"javascript:alert(1)",
			"JAVASCRIPT:alert(1)",
			"&#x6a;avascript:alert(1)",
			"&#106;avascript:alert(1)",
			"java\tscript:alert(1)",
			"vbscript:msgbox(1)",
			"data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+",
			"data:text/html,<script>alert(1)</script>",
			"data:image/png;base64,abc;extra",
			"data:image/png;base64,iVBORw0KGgo=\" onerror=\"alert(1)",
			"//evil.example/payload.png",
			"blob:javascript:alert(1)",
			"blob:data:text/html,<script>alert(1)</script>",
			"blob:ftp://evil.example/x.png",
			"blob:data:text/plain,payload",
			"blob:https://app.example/123\" onerror=\"alert(1)",
			"https://evil.example/xray.png\" onerror=\"alert(1)",
			"https://evil.example/xray.png' onclick='alert(1)",
			"https://evil.example/xray.png<script>",
			"https://evil.example\\xray.png",
			"https://evil.example/xray.png?next=javascript:alert(1)",
			"ftp://evil.example/xray.png",
			"relative/without-leading-slash.png",
			"",
			"   ",
			null,
			undefined,
		];

		for (const bad of maliciousUrls) {
			assert.equal(sanitizePrintImageUrl(bad), null, `sanitizePrintImageUrl must reject: ${String(bad)}`);
			assert.equal(sanitizePrintStudyImageUrl(bad), null, `sanitizePrintStudyImageUrl must reject: ${String(bad)}`);
			assert.equal(sanitizeReportImageUrl(bad), null, `sanitizeReportImageUrl must reject: ${String(bad)}`);
		}

		assert.equal(isDangerousPrintUri("data:image/png;base64,validSlice_01"), false);
		assert.equal(isDangerousPrintUri("data:image/svg+xml;base64,PHN2Zz4="), true);
	});

	it("allows safe raster data (base64 & base64url), http/https, relative single-slash, and safe blob URLs without HTML double-escaping", () => {
		const validCases = [
			"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
			"data:image/png;base64,validSlice_01-abc=",
			"data:image/jpeg;base64,/9j/4AAQSkZJRg==",
			"data:image/jpg;base64,/9j/4AAQ==",
			"data:image/webp;base64,UklGRg==",
			"data:image/gif;base64,R0lGODlh",
			"https://cdn.clinic.example/xray.png?a=1&b=2",
			"http://127.0.0.1:4100/api/imaging/studies/st-1/file",
			"/api/imaging/studies/st-1/file",
			"blob:https://app.clinic.example/550e8400-e29b-41d4-a716-446655440000",
			"blob:null/550e8400-e29b-41d4-a716-446655440000",
		];

		for (const url of validCases) {
			assert.equal(sanitizePrintImageUrl(url), url);
			assert.equal(sanitizePrintStudyImageUrl(url), url);
			assert.equal(sanitizeReportImageUrl(url), url);
		}
		assert.equal(sanitizePrintStudyImageUrl, sanitizePrintImageUrl);
		assert.equal(sanitizeReportImageUrl, sanitizePrintImageUrl);
	});
});

describe("batch234: printableHtmlTemplate before/after XSS protection", () => {
	it("replaces dangerous beforeImageUrl and afterImageUrl with empty placeholders instead of rendering <img>", () => {
		const html = generateBeforeAfterPrintableHtml({
			clinicName: "Клиника Тест",
			patientName: "Тестов А.Б.",
			patientCardNumber: "МК-10",
			doctorName: "Петрова В.Г.",
			beforeTitle: "До",
			afterTitle: "После",
			beforeImageUrl: "javascript:alert(1)",
			afterImageUrl: "&#x6a;avascript:alert(2)",
		});

		assert.equal(html.includes("<img"), false);
		assert.equal(html.includes("javascript:alert"), false);
		assert.equal(html.includes("&#x6a;avascript"), false);
		assert.ok(html.includes("Снимок «До» не загружен"));
		assert.ok(html.includes("Снимок «После» не загружен"));

		const svgHtml = generateBeforeAfterPrintableHtml({
			clinicName: "Клиника Тест",
			patientName: "Тестов А.Б.",
			patientCardNumber: "МК-10",
			doctorName: "Петрова В.Г.",
			beforeTitle: "До",
			afterTitle: "После",
			beforeImageUrl: "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+",
			afterImageUrl: "//evil.example/a.png",
		});
		assert.equal(svgHtml.includes("<img"), false);
		assert.ok(svgHtml.includes("Снимок «До» не загружен"));
		assert.ok(svgHtml.includes("Снимок «После» не загружен"));
	});

	it("renders valid before/after URLs with proper HTML attribute escaping", () => {
		const html = generateBeforeAfterPrintableHtml({
			clinicName: "Клиника Тест",
			patientName: "Тестов А.Б.",
			patientCardNumber: "МК-10",
			doctorName: "Петрова В.Г.",
			beforeTitle: "До",
			afterTitle: "После",
			beforeImageUrl: "https://cdn.clinic.example/before.jpg?v=1&mode=raw",
			afterImageUrl: "data:image/webp;base64,UklGRg==",
		});

		assert.ok(html.includes('<img class="photo-img" src="https://cdn.clinic.example/before.jpg?v=1&amp;mode=raw" alt="До" />'));
		assert.ok(html.includes('<img class="photo-img" src="data:image/webp;base64,UklGRg==" alt="После" />'));
		assert.equal(html.includes("&amp;amp;"), false);
	});
});

describe("batch234: DentePrintEngine logoUrl defense-in-depth", () => {
	it("omits <img> for dangerous logoUrl and renders single-escaped safe logoUrl", () => {
		const basePayload = {
			clinicName: "Клиника ДЕНТЕ",
			patientName: "Иванов И.И.",
			stages: [],
			totalWithoutDiscountKopecks: 0,
			totalWithDiscountKopecks: 0,
		};

		const badLogos = [
			"javascript:alert(1)",
			"&#x6a;avascript:alert(1)",
			"data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+",
			"//evil.example/logo.png",
			'https://evil.example/logo.png" onerror="alert(1)',
			"blob:https://app.clinic.example/550e8400-e29b-41d4-a716-446655440000",
		];

		for (const badLogo of badLogos) {
			const html = buildTreatmentPlanPrintHtml({ ...basePayload, logoUrl: badLogo });
			assert.equal(html.includes('class="dente-print-logo"'), false, `Must omit logo <img> for: ${badLogo}`);
			assert.equal(html.includes("onerror="), false);
		}

		const safeLogo = "https://cdn.clinic.example/logo.png?org=1&size=2x";
		const okHtml = buildTreatmentPlanPrintHtml({ ...basePayload, logoUrl: safeLogo });
		assert.ok(
			okHtml.includes('<img class="dente-print-logo" src="https://cdn.clinic.example/logo.png?org=1&amp;size=2x" alt="Клиника ДЕНТЕ" />'),
		);
		assert.equal(okHtml.includes("&amp;amp;"), false);
	});
});

describe("batch234: formatFilmstripDateTime and buildImagingExportFilename in clinicTimezone", () => {
	it("formats midnight boundary in explicit clinicTimezone and store timezone without host-local drift", () => {
		const msk = formatFilmstripDateTime(MIDNIGHT_BOUNDARY_ISO, "Europe/Moscow");
		const vvo = formatFilmstripDateTime(MIDNIGHT_BOUNDARY_ISO, "Asia/Vladivostok");
		assert.deepEqual(msk, { dateStr: "31.12.2026", timeStr: "18:30:00" });
		assert.deepEqual(vvo, { dateStr: "01.01.2027", timeStr: "01:30:00" });

		// Date-only ISO string must not shift across timezones
		assert.deepEqual(formatFilmstripDateTime("2026-12-31", "Asia/Vladivostok"), { dateStr: "31.12.2026", timeStr: "" });
		assert.deepEqual(formatFilmstripDateTime("2026-12-31", "America/New_York"), { dateStr: "31.12.2026", timeStr: "" });

		// Empty / whitespace / pre-formatted / invalid fallback
		assert.deepEqual(formatFilmstripDateTime(""), { dateStr: "—", timeStr: "—" });
		assert.deepEqual(formatFilmstripDateTime("   "), { dateStr: "—", timeStr: "—" });
		assert.deepEqual(formatFilmstripDateTime("20.09.2026 09:14:20"), { dateStr: "20.09.2026", timeStr: "09:14:20" });
		assert.deepEqual(formatFilmstripDateTime("not-a-date"), { dateStr: "not-a-date", timeStr: "" });

		// Store timezone fallback when explicit param omitted
		withStoreTimezone("Asia/Vladivostok", () => {
			assert.deepEqual(formatFilmstripDateTime(MIDNIGHT_BOUNDARY_ISO), { dateStr: "01.01.2027", timeStr: "01:30:00" });
		});
		withStoreTimezone("Europe/Moscow", () => {
			assert.deepEqual(formatFilmstripDateTime(MIDNIGHT_BOUNDARY_ISO), { dateStr: "31.12.2026", timeStr: "18:30:00" });
		});

		// RadiologyFilmstripDock forwards clinicTimezone to FilmstripStudyCard
		const study = {
			id: "st-tz-1",
			title: "RVG 36",
			modality: "intraoral_rvg",
			studyDate: MIDNIGHT_BOUNDARY_ISO,
			teethFdi: ["36"],
		};
		const dockMsk = renderToStaticMarkup(
			React.createElement(RadiologyFilmstripDock, {
				studies: [study],
				activeStudyId: null,
				onSelectStudy: () => {},
				clinicTimezone: "Europe/Moscow",
			}),
		);
		const dockVvo = renderToStaticMarkup(
			React.createElement(RadiologyFilmstripDock, {
				studies: [study],
				activeStudyId: null,
				onSelectStudy: () => {},
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.ok(dockMsk.includes("31.12.2026"));
		assert.ok(dockMsk.includes("18:30:00"));
		assert.ok(dockVvo.includes("01.01.2027"));
		assert.ok(dockVvo.includes("01:30:00"));
	});

	it("builds export filename date in clinicTimezone across midnight boundary and preserves date-only ISO strings", () => {
		const mskFile = buildImagingExportFilename({
			isAnonymized: true,
			isArchive: false,
			format: "jpg",
			title: "RVG 36",
			capturedAt: MIDNIGHT_BOUNDARY_ISO,
			clinicTimezone: "Europe/Moscow",
		});
		const vvoFile = buildImagingExportFilename({
			isAnonymized: true,
			isArchive: false,
			format: "jpg",
			title: "RVG 36",
			capturedAt: MIDNIGHT_BOUNDARY_ISO,
			clinicTimezone: "Asia/Vladivostok",
		});
		assert.equal(mskFile, "dente_152fz_anonymized_RVG 36_2026-12-31.jpg");
		assert.equal(vvoFile, "dente_152fz_anonymized_RVG 36_2027-01-01.jpg");

		const archiveFile = buildImagingExportFilename({
			isAnonymized: false,
			isArchive: true,
			format: "jpg",
			title: null,
			capturedAt: "invalid-date",
			clinicTimezone: "Asia/Vladivostok",
			now: new Date(MIDNIGHT_BOUNDARY_ISO),
		});
		assert.equal(archiveFile, "dente_scan_study_2027-01-01.zip");

		const dateOnlyFile = buildImagingExportFilename({
			isAnonymized: false,
			isArchive: false,
			format: "png",
			title: "OPG",
			capturedAt: "2026-12-31",
			clinicTimezone: "America/New_York",
		});
		assert.equal(dateOnlyFile, "dente_scan_OPG_2026-12-31.png");
	});
});
