import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DentePrintDocument,
	DentePrintEngine,
	DentePrintHeader,
	DentePrintQrFooter,
	DentePrintSignatureBlock,
	DentePrintTable,
	type DentePrintStageSection,
	injectSwissPrintSafetyCss,
} from "../index.js";

function make32ServiceStages(): DentePrintStageSection[] {
	return Array.from({ length: 4 }, (_, stageIdx) => ({
		stageNumber: stageIdx + 1,
		stageTitle: `Этап ${stageIdx + 1}. Комплексная стоматологическая помощь`,
		stageTiming: `${stageIdx + 1}-я неделя`,
		services: Array.from({ length: 8 }, (__, srvIdx) => ({
			toothOrArea: String(11 + srvIdx),
			name: `Процедура клиническая №${stageIdx * 8 + srvIdx + 1}`,
			timing: `Визит ${srvIdx + 1}`,
			priceKopecks: 350_000,
		})),
		stageTotalKopecks: 2_800_000,
	}));
}

interface FakeDocumentSetup {
	readonly createdIframes: FakeIframe[];
	readonly cleanupGlobal: () => void;
	readonly triggerAfterPrint: () => void;
	readonly printCalledCount: () => number;
	readonly openWindowCalled: () => boolean;
}

interface FakeIframe {
	id: string;
	tabIndex: number;
	style: Record<string, string>;
	attrs: Record<string, string>;
	removed: boolean;
	parentNode: object | null;
	writtenHtml: string;
	contentWindow: {
		document: {
			open: () => void;
			write: (html: string) => void;
			close: () => void;
		};
		focus: () => void;
		print: () => void;
		addEventListener: (event: string, cb: () => void) => void;
	};
	setAttribute: (name: string, value: string) => void;
	remove: () => void;
}

function installIframeDomHarness(): FakeDocumentSetup {
	const prevWindow = Reflect.get(globalThis, "window");
	const prevDocument = Reflect.get(globalThis, "document");

	const createdIframes: FakeIframe[] = [];
	const bodyNodes: FakeIframe[] = [];
	const afterPrintListeners: Array<() => void> = [];
	let printCalls = 0;
	let openCalls = 0;

	const fakeBody = {
		appendChild(el: FakeIframe) {
			el.parentNode = fakeBody;
			bodyNodes.push(el);
			return el;
		},
	};

	const fakeDocument = {
		body: fakeBody,
		getElementById(id: string): FakeIframe | null {
			return bodyNodes.find((node) => node.id === id && !node.removed) ?? null;
		},
		createElement(tag: string): FakeIframe {
			assert.equal(tag.toLowerCase(), "iframe");
			const iframe: FakeIframe = {
				id: "",
				tabIndex: 0,
				style: {},
				attrs: {},
				removed: false,
				parentNode: null,
				writtenHtml: "",
				contentWindow: {
					document: {
						open: () => {},
						write: (html: string) => {
							iframe.writtenHtml += html;
						},
						close: () => {},
					},
					focus: () => {},
					print: () => {
						printCalls += 1;
					},
					addEventListener: (event: string, cb: () => void) => {
						if (event === "afterprint") {
							afterPrintListeners.push(cb);
						}
					},
				},
				setAttribute(name: string, value: string) {
					this.attrs[name] = value;
				},
				remove() {
					this.removed = true;
					this.parentNode = null;
					const idx = bodyNodes.indexOf(this);
					if (idx >= 0) bodyNodes.splice(idx, 1);
				},
			};
			createdIframes.push(iframe);
			return iframe;
		},
	};

	const fakeWindow = {
		open: () => {
			openCalls += 1;
			return null;
		},
		document: fakeDocument,
	};

	Reflect.set(globalThis, "window", fakeWindow);
	Reflect.set(globalThis, "document", fakeDocument);

	return {
		createdIframes,
		cleanupGlobal: () => {
			if (prevWindow === undefined) Reflect.deleteProperty(globalThis, "window");
			else Reflect.set(globalThis, "window", prevWindow);
			if (prevDocument === undefined) Reflect.deleteProperty(globalThis, "document");
			else Reflect.set(globalThis, "document", prevDocument);
		},
		triggerAfterPrint: () => {
			for (const cb of afterPrintListeners) cb();
		},
		printCalledCount: () => printCalls,
		openWindowCalled: () => openCalls > 0,
	};
}

describe("DENTE Swiss Print Kit & A4 Engine (Wave F11-A)", () => {
	it("sanitizes raw regulatory codes and formats blank lines cleanly", () => {
		const sanitized = DentePrintEngine.sanitizeLabel(
			"Форма 043/у · Приказ 804н · Чек 54-ФЗ · Форма 257/у",
		);
		assert.equal(/043\/у|804н|54-ФЗ|257\/у/i.test(sanitized), false);
		assert.ok(sanitized.includes("Медицинская карта приёма"));
		assert.ok(sanitized.includes("Прейскурант услуг"));
		assert.ok(sanitized.includes("Кассовый чек"));
		assert.ok(sanitized.includes("Журнал автоклавирования"));

		assert.equal(DentePrintEngine.formatBlank(""), "____");
		assert.equal(DentePrintEngine.formatBlank(null), "____");
		assert.equal(DentePrintEngine.formatBlank("  Иванов И.И.  "), "Иванов И.И.");
	});

	it("builds multi-page treatment plan HTML with 32 services, Dark Mode shield, thead repeat and draft watermark", () => {
		const stages = make32ServiceStages();
		const html = DentePrintEngine.buildTreatmentPlanHtml({
			clinicName: "ООО «Стоматология ДЕНТЕ»",
			patientName: "Смирнова Елена Викторовна",
			doctorName: "Орлов Алексей Викторович",
			planDate: "03.12.2026",
			stages,
			totalWithoutDiscountKopecks: 11_200_000,
			discountKopecks: 200_000,
			totalWithDiscountKopecks: 11_000_000,
			isDraft: true,
			verificationUrl: "https://dente.local/plan/verify/123",
		});

		assert.ok(html.includes('data-theme="light"'));
		assert.ok(html.includes('name="color-scheme" content="light"'));
		assert.ok(html.includes("margin: 14mm 14mm 16mm 18mm;"));
		assert.ok(html.includes("display: table-header-group;"));
		assert.ok(html.includes("Процедура клиническая №1"));
		assert.ok(html.includes("Процедура клиническая №32"));
		assert.ok(html.includes("ЧЕРНОВИК"));
		assert.ok(html.includes("110\u00a0000\u00a0₽") || html.includes("110 000 ₽") || html.includes("110"));
		assert.ok(html.includes("<svg"));
		assert.equal(/043\/у|804н|54-ФЗ/i.test(html), false);
	});

	it("prints strictly via hidden iframe without window.open and cleans up afterprint", async () => {
		const harness = installIframeDomHarness();
		try {
			const result = DentePrintEngine.printTreatmentPlan(
				{
					patientName: "",
					stages: make32ServiceStages(),
					totalWithoutDiscountKopecks: 11_200_000,
					totalWithDiscountKopecks: 11_000_000,
					isDraft: true,
				},
				{
					iframeId: "test-swiss-print-frame",
					printDelayMs: 5,
					cleanupTimeoutMs: 500,
				},
			);

			assert.equal(result.printed, true);
			assert.equal(result.method, "iframe");
			assert.equal(harness.openWindowCalled(), false);
			assert.equal(harness.createdIframes.length, 1);

			const frame = harness.createdIframes[0];
			assert.ok(frame, "Hidden iframe must be mounted");
			assert.equal(frame.attrs["aria-hidden"], "true");
			assert.ok(frame.writtenHtml.includes("dente-print-blank-line"));
			assert.ok(frame.writtenHtml.includes("ЧЕРНОВИК"));

			await new Promise((resolve) => setTimeout(resolve, 25));
			assert.equal(harness.printCalledCount(), 1);
			assert.equal(frame.removed, false);

			harness.triggerAfterPrint();
			assert.equal(frame.removed, true);
		} finally {
			harness.cleanupGlobal();
		}
	});

	it("renders Swiss Print Kit React components with white paper isolation and zero regulatory jargon", () => {
		const markup = renderToStaticMarkup(
			React.createElement(
				DentePrintDocument,
				{ isDraft: true, fontProfile: "sans" },
				React.createElement(DentePrintHeader, {
					clinicName: "Клиника ДЕНТЕ",
					address: "г. Москва, ул. Тверская, 12",
					phone: "+7 (495) 000-00-00",
					inn: "7700000000",
					licenseNumber: "ЛО41-01137-77/000001",
				}),
				React.createElement(DentePrintTable, {
					groups: [
						{
							groupKey: "s1",
							groupTitle: "Этап 1. Санация",
							groupTotalKopecks: 950_000,
							rows: [
								{
									id: "r1",
									indexLabel: "1.1",
									title: "Лечение кариеса",
									toothOrArea: "16",
									timing: "1-й визит",
									amountKopecks: 950_000,
								},
							],
						},
					],
					summaryLabel: "Итого:",
					summaryKopecks: 950_000,
				}),
				React.createElement(DentePrintSignatureBlock, {
					doctorName: "Орлов А.В.",
					patientName: "",
				}),
				React.createElement(DentePrintQrFooter, {
					qrPayload: "https://dente.local/verify/doc-1",
					isDraft: true,
				}),
			),
		);

		assert.ok(markup.includes("dente-a4-doc"));
		assert.ok(markup.includes("print-paper-sheet"));
		assert.ok(markup.includes('data-preserve-white="true"'));
		assert.ok(markup.includes("dente-print-watermark"));
		assert.ok(markup.includes("ЧЕРНОВИК"));
		assert.ok(markup.includes("____"));
		assert.ok(markup.includes("<svg"));
		assert.equal(/043\/у|804н|54-ФЗ/i.test(markup), false);
	});

	it("injectSwissPrintSafetyCss enforces light print reset, zero #0b1120, zero double padding, and auto sheet height", () => {
		const legacyHtml =
			'<!DOCTYPE html><html data-theme="dark"><head><title>Форма 043/у · Приказ 804н</title></head><body><div class="print-paper-sheet">Тест</div></body></html>';
		const safeHtml = injectSwissPrintSafetyCss(legacyHtml, "План лечения");

		assert.ok(safeHtml.includes("color-scheme: light"));
		assert.ok(safeHtml.includes("padding: 0 !important;"));
		assert.ok(safeHtml.includes("min-height: 0 !important;"));
		assert.ok(safeHtml.includes("height: auto !important;"));
		assert.ok(safeHtml.includes("background: #ffffff !important;"));
		assert.ok(safeHtml.includes("color: #111827 !important;"));
		assert.equal(/#0b1120/i.test(safeHtml), false, "Injected Swiss print CSS must not contain #0b1120");
	});

	it("unrefs printTimer and fallbackTimer in Node without crashing on numeric browser timer IDs", () => {
		const harness = installIframeDomHarness();
		const origSetTimeout = Reflect.get(globalThis, "setTimeout");
		const origClearTimeout = Reflect.get(globalThis, "clearTimeout");
		let unrefCount = 0;
		const scheduledDelays: number[] = [];

		try {
			Reflect.set(globalThis, "setTimeout", (fn: TimerHandler, delay?: number) => {
				void fn;
				scheduledDelays.push(Number(delay ?? 0));
				return {
					unref() {
						unrefCount += 1;
					},
				};
			});
			Reflect.set(globalThis, "clearTimeout", () => {});

			const resNode = DentePrintEngine.printTreatmentPlan(
				{
					stages: make32ServiceStages(),
					totalWithoutDiscountKopecks: 11_200_000,
					totalWithDiscountKopecks: 11_000_000,
				},
				{ iframeId: "test-unref-node", printDelayMs: 60, cleanupTimeoutMs: 30_000 },
			);
			assert.equal(resNode.printed, true);
			assert.deepEqual(scheduledDelays, [60, 30_000]);
			assert.equal(unrefCount, 2, "Both printTimer and fallbackTimer MUST call .unref() in Node");
			resNode.cleanup();

			// Browser numeric timer handle must be tolerated without throwing
			let numericId = 100;
			Reflect.set(globalThis, "setTimeout", () => {
				numericId += 1;
				return numericId;
			});
			const resBrowser = DentePrintEngine.printTreatmentPlan(
				{
					stages: make32ServiceStages(),
					totalWithoutDiscountKopecks: 11_200_000,
					totalWithDiscountKopecks: 11_000_000,
				},
				{ iframeId: "test-unref-browser", printDelayMs: 60, cleanupTimeoutMs: 30_000 },
			);
			assert.equal(resBrowser.printed, true);
			resBrowser.cleanup();
		} finally {
			Reflect.set(globalThis, "setTimeout", origSetTimeout);
			Reflect.set(globalThis, "clearTimeout", origClearTimeout);
			harness.cleanupGlobal();
		}
	});
});
