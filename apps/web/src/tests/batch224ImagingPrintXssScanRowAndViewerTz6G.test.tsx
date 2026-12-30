import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	printStudyForPatient,
	sanitizePrintStudyImageUrl,
} from "../components/imaging/exportModal/imagingPrintTemplate.js";
import { ScanHistoryRow } from "../components/imaging/historyDrawer/ScanHistoryRow.js";
import type { XrayHistoryItem } from "../components/imaging/historyDrawer/types.js";
import { DicomViewerModal } from "../components/imaging/DicomViewerModal.js";
import { DentePrintEngine, type DentePrintExecutionOptions, type DentePrintResult } from "../components/print/DentePrintEngine.js";
import { useAppStore } from "../store/appStore.js";

const MIDNIGHT_BOUNDARY_ISO = "2026-12-31T15:30:00.000Z";
// 2026-12-31T15:30:00Z -> Europe/Moscow (UTC+3): 31.12.2026 18:30
// 2026-12-31T15:30:00Z -> Asia/Vladivostok (UTC+10): 01.01.2027 01:30

function withFrozenDate<T>(isoInstant: string, fn: () => T): T {
	const RealDate = globalThis.Date;
	const fixedMs = RealDate.parse(isoInstant);

	class FrozenDate extends RealDate {
		constructor(...args: ConstructorParameters<DateConstructor>) {
			if (args.length === 0) {
				super(fixedMs);
			} else if (args.length === 1) {
				super(args[0]);
			} else {
				super(args[0], args[1], args[2], args[3], args[4], args[5], args[6]);
			}
		}
		static override now(): number {
			return fixedMs;
		}
	}

	globalThis.Date = FrozenDate;
	try {
		return fn();
	} finally {
		globalThis.Date = RealDate;
	}
}

function capturePrintedHtml(
	fn: () => void,
): Array<{ html: string; options: DentePrintExecutionOptions | undefined }> {
	const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	const prevPrintHtml = DentePrintEngine.printHtml;
	const calls: Array<{ html: string; options: DentePrintExecutionOptions | undefined }> = [];

	Object.defineProperty(globalThis, "window", {
		configurable: true,
		value: {},
	});
	const mutableEngine = DentePrintEngine as {
		printHtml: (rawHtml: string, options?: DentePrintExecutionOptions) => DentePrintResult;
	};
	mutableEngine.printHtml = (rawHtml: string, options?: DentePrintExecutionOptions): DentePrintResult => {
		calls.push({ html: rawHtml, options });
		return { printed: true, method: "iframe", iframeId: options?.iframeId ?? "stub", cleanup: () => {} };
	};

	try {
		fn();
		return calls;
	} finally {
		mutableEngine.printHtml = prevPrintHtml;
		if (prevWindow) {
			Object.defineProperty(globalThis, "window", prevWindow);
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
	}
}

function buildScanFixture(overrides: Partial<XrayHistoryItem> = {}): XrayHistoryItem {
	return {
		id: "01950000-0000-7000-8000-000000000099",
		patientId: "01950000-0000-7000-8000-000000000001",
		status: "done",
		kind: "periapical",
		toothCode: "36",
		originalFilename: null,
		aiSummary: null,
		aiToothStates: null,
		hasImage: true,
		capturedAt: MIDNIGHT_BOUNDARY_ISO,
		createdAt: MIDNIGHT_BOUNDARY_ISO,
		...overrides,
	};
}

describe("batch224: imagingPrintTemplate XSS, phantom header, clinicTimezone & sanitized styles", () => {
	it("blocks dangerous imageUrl schemes and attribute breakouts without invoking printHtml", () => {
		const maliciousUrls = [
			"javascript:alert(1)",
			"JAVASCRIPT:alert(1)",
			"&#x6a;avascript:alert(1)",
			"vbscript:msgbox(1)",
			'https://evil.example/xray.png" onerror="alert(1)',
			'data:image/png;base64,iVBORw0KGgo=" onerror="alert(1)',
			"data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+",
			"data:text/html,<script>alert(1)</script>",
			"//evil.example/xray.png",
			"blob:javascript:alert(1)",
			"blob:data:text/html,<script>alert(1)</script>",
			"ftp://evil.example/xray.png",
			"",
			"   ",
		];

		for (const badUrl of maliciousUrls) {
			assert.equal(sanitizePrintStudyImageUrl(badUrl), null, `Must reject unsafe URL: ${badUrl}`);
			const calls = capturePrintedHtml(() => {
				printStudyForPatient({ imageUrl: badUrl, patientName: "Тестов А.Б." });
			});
			assert.equal(calls.length, 0, `printHtml must not be called for unsafe URL: ${badUrl}`);
		}
	});

	it("accepts safe raster data, https, http, relative / and blob image URLs with HTML escaping", () => {
		const pngDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
		const httpsUrl = "https://cdn.clinic.example/xray.png?study=1&frame=2";
		const httpUrl = "http://127.0.0.1:4100/api/imaging/studies/st-1/file";
		const relativeUrl = "/api/imaging/studies/st-1/file";
		const blobUrl = "blob:https://app.clinic.example/550e8400-e29b-41d4-a716-446655440000";

		const cases = [
			{ input: pngDataUrl, expectedSrc: pngDataUrl },
			{ input: httpsUrl, expectedSrc: "https://cdn.clinic.example/xray.png?study=1&amp;frame=2" },
			{ input: httpUrl, expectedSrc: httpUrl },
			{ input: relativeUrl, expectedSrc: relativeUrl },
			{ input: blobUrl, expectedSrc: blobUrl },
		];

		for (const { input, expectedSrc } of cases) {
			const calls = capturePrintedHtml(() => {
				printStudyForPatient({ imageUrl: input, patientName: "Иванов И.И." });
			});
			assert.equal(calls.length, 1, `Expected printHtml for safe URL: ${input}`);
			assert.ok(
				calls[0]!.html.includes(`<img src="${expectedSrc}" class="xray-img"`),
				`Missing escaped src for ${input}`,
			);
		}
	});

	it("omits phantom clinic name, renders real clinicName escaped, escapes patient/doctor/tooth, avoids title double-escape", () => {
		const safePng = "data:image/png;base64,iVBORw0KGgo=";
		const emptyClinicCalls = capturePrintedHtml(() => {
			printStudyForPatient({
				imageUrl: safePng,
				clinicName: "   ",
				patientName: "O'Connor <script>alert(1)</script>",
				doctorName: "Петрова <b>А.А.</b>",
				studyTitle: 'RVG "36"',
				toothCode: "36",
				measurementsCount: 3,
				filterStyle: "contrast(125%) brightness(110%)",
				rotationDeg: 90,
			});
		});

		assert.equal(emptyClinicCalls.length, 1);
		const emptyHtml = emptyClinicCalls[0]!.html;
		assert.equal(emptyHtml.includes("СТОМАТОЛОГИЧЕСКАЯ КЛИНИКА"), false);
		assert.ok(emptyHtml.includes('<div class="clinic-title">Протокол лучевой диагностики</div>'));
		assert.ok(emptyHtml.includes("color: #0f766e"));
		assert.ok(emptyHtml.includes("O&#39;Connor &lt;script&gt;alert(1)&lt;/script&gt;"));
		assert.equal(emptyHtml.includes("<script>alert(1)</script>"), false);
		assert.ok(emptyHtml.includes("Петрова &lt;b&gt;А.А.&lt;/b&gt;"));
		assert.ok(emptyHtml.includes("RVG &quot;36&quot;"));
		assert.ok(emptyHtml.includes("<strong>Измерений:</strong> 3"));
		assert.ok(emptyHtml.includes('style="filter:contrast(125%) brightness(110%);transform:rotate(90deg)"'));
		assert.equal(emptyClinicCalls[0]!.options?.title, "Рентген-снимок — O'Connor <script>alert(1)</script>");

		const namedClinicCalls = capturePrintedHtml(() => {
			printStudyForPatient({
				imageUrl: safePng,
				clinicName: 'ООО "Север" <img src=x onerror=1>',
				measurementsCount: 0,
				filterStyle: "url(javascript:alert(1));color:red",
				rotationDeg: 360,
			});
		});
		const namedHtml = namedClinicCalls[0]!.html;
		assert.ok(namedHtml.includes("ООО &quot;Север&quot; &lt;img src=x onerror=1&gt;"));
		assert.ok(namedHtml.includes('<div class="clinic-sub">Протокол лучевой диагностики</div>'));
		assert.equal(namedHtml.includes("Измерений:"), false);
		assert.equal(namedHtml.includes("url(javascript:"), false);
		assert.equal(namedHtml.includes("style=\"filter:"), false);
		assert.equal(namedHtml.includes("transform:rotate("), false);
	});

	it("formats print date in clinicTimezone across midnight boundary (Europe/Moscow vs Asia/Vladivostok)", () => {
		const safePng = "data:image/png;base64,iVBORw0KGgo=";
		withFrozenDate(MIDNIGHT_BOUNDARY_ISO, () => {
			const mskCalls = capturePrintedHtml(() => {
				printStudyForPatient({ imageUrl: safePng, clinicTimezone: "Europe/Moscow" });
			});
			const vvoCalls = capturePrintedHtml(() => {
				printStudyForPatient({ imageUrl: safePng, clinicTimezone: "Asia/Vladivostok" });
			});
			assert.ok(mskCalls[0]!.html.includes("<strong>Дата:</strong> 31.12.2026 18:30"));
			assert.ok(vvoCalls[0]!.html.includes("<strong>Дата:</strong> 01.01.2027 01:30"));
		});
	});
});

describe("batch224: ScanHistoryRow TZ, Russian plurals, CSS truncate & UUID-free aria-label", () => {
	it("formats capturedAt in clinicTimezone across midnight and handles invalid dates safely", () => {
		const mskHtml = renderToStaticMarkup(
			React.createElement(ScanHistoryRow, {
				scan: buildScanFixture(),
				onLoadHistoryScan: () => {},
				onDeleteScan: () => {},
				deletingScanId: null,
				clinicTimezone: "Europe/Moscow",
			}),
		);
		const vvoHtml = renderToStaticMarkup(
			React.createElement(ScanHistoryRow, {
				scan: buildScanFixture(),
				onLoadHistoryScan: () => {},
				onDeleteScan: () => {},
				deletingScanId: null,
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		const badDateHtml = renderToStaticMarkup(
			React.createElement(ScanHistoryRow, {
				scan: buildScanFixture({ capturedAt: "not-a-valid-date" }),
				onLoadHistoryScan: () => {},
				onDeleteScan: () => {},
				deletingScanId: null,
				clinicTimezone: "Europe/Moscow",
			}),
		);

		assert.ok(mskHtml.includes("31.12.2026"));
		assert.ok(vvoHtml.includes("01.01.2027"));
		assert.equal(vvoHtml.includes("31.12.2026"), false);
		assert.ok(badDateHtml.includes("— · 0 зубов"));
	});

	it("renders proper Russian tooth plurals without JS substring truncation or UUID aria-label leak", () => {
		const pluralCases: Array<{ teeth: Record<string, string> | null; expected: string }> = [
			{ teeth: null, expected: "0 зубов" },
			{ teeth: { "16": "caries" }, expected: "1 зуб" },
			{ teeth: { "16": "caries", "26": "ok" }, expected: "2 зуба" },
			{ teeth: { "11": "a", "12": "b", "13": "c", "14": "d" }, expected: "4 зуба" },
			{ teeth: { "11": "a", "12": "b", "13": "c", "14": "d", "15": "e" }, expected: "5 зубов" },
		];

		for (const { teeth, expected } of pluralCases) {
			const html = renderToStaticMarkup(
				React.createElement(ScanHistoryRow, {
					scan: buildScanFixture({ aiToothStates: teeth }),
					onLoadHistoryScan: () => {},
					onDeleteScan: () => {},
					deletingScanId: null,
					clinicTimezone: "Europe/Moscow",
				}),
			);
			assert.ok(html.includes(expected), `Expected "${expected}" in row markup`);
		}

		const longSummary = "Прицельный снимок без признаков деструкции костной ткани у верхушек корней 36 и 37 зубов, периодонтальная щель равномерная";
		const scanUuid = "01950000-0000-7000-8000-000000000099";
		const htmlNoFilename = renderToStaticMarkup(
			React.createElement(ScanHistoryRow, {
				scan: buildScanFixture({ id: scanUuid, originalFilename: null, aiSummary: longSummary }),
				onLoadHistoryScan: () => {},
				onDeleteScan: () => {},
				deletingScanId: null,
				clinicTimezone: "Europe/Moscow",
			}),
		);

		assert.ok(htmlNoFilename.includes(longSummary), "Full aiSummary must remain in DOM for CSS truncate");
		assert.ok(htmlNoFilename.includes('class="truncate min-w-0"'));
		assert.equal(htmlNoFilename.includes("…"), false, "JS ellipsis truncation must be removed");
		assert.ok(htmlNoFilename.includes('aria-label="Удалить снимок"'));
		assert.equal(htmlNoFilename.includes(`aria-label="Удалить снимок ${scanUuid}"`), false);

		const htmlWithFilename = renderToStaticMarkup(
			React.createElement(ScanHistoryRow, {
				scan: buildScanFixture({ id: scanUuid, originalFilename: "  tooth-36.png  " }),
				onLoadHistoryScan: () => {},
				onDeleteScan: () => {},
				deletingScanId: null,
				clinicTimezone: "Europe/Moscow",
			}),
		);
		assert.ok(htmlWithFilename.includes('aria-label="Удалить снимок tooth-36.png"'));
	});
});

describe("batch224: DicomViewerModal filmstrip studyDate fallback in clinicTimezone", () => {
	it("formats fallback studyDate in explicit clinicTimezone and store timezone across midnight boundary", () => {
		withFrozenDate(MIDNIGHT_BOUNDARY_ISO, () => {
			const mskHtml = renderToStaticMarkup(
				React.createElement(DicomViewerModal, {
					isOpen: true,
					onClose: () => {},
					imageSrc: "/radiology/sample_rvg_tooth16.jpg",
					patientName: "Тестов И.И.",
					toothFdiCode: "36",
					clinicTimezone: "Europe/Moscow",
				}),
			);
			const vvoHtml = renderToStaticMarkup(
				React.createElement(DicomViewerModal, {
					isOpen: true,
					onClose: () => {},
					imageSrc: "/radiology/sample_rvg_tooth16.jpg",
					patientName: "Тестов И.И.",
					toothFdiCode: "36",
					clinicTimezone: "Asia/Vladivostok",
				}),
			);

			assert.ok(mskHtml.includes("31.12.2026"));
			assert.ok(mskHtml.includes("18:30"));
			assert.ok(vvoHtml.includes("01.01.2027"));
			assert.ok(vvoHtml.includes("01:30"));

			const prevDraft = useAppStore.getState().clinicProfileDraft;
			useAppStore.setState({ clinicProfileDraft: { ...(prevDraft ?? {}), timezone: "Asia/Vladivostok" } as typeof prevDraft });
			try {
				const storeTzHtml = renderToStaticMarkup(
					React.createElement(DicomViewerModal, {
						isOpen: true,
						onClose: () => {},
						imageSrc: "/radiology/sample_rvg_tooth16.jpg",
						patientName: "Тестов И.И.",
						toothFdiCode: "36",
					}),
				);
				assert.ok(storeTzHtml.includes("01.01.2027"));
				assert.ok(storeTzHtml.includes("01:30"));
			} finally {
				useAppStore.setState({ clinicProfileDraft: prevDraft });
			}
		});
	});
});
