import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clientLogger } from "../../../services/logging/clientLogger";
import { printDoctorShiftStatement } from "../printDoctorShiftStatement";
import {
	renderDoctorShiftStatementHtml,
	type DoctorShiftStatementHtmlParams,
} from "../renderDoctorShiftStatementHtml";

function baseParams(
	overrides: Partial<DoctorShiftStatementHtmlParams> = {},
): DoctorShiftStatementHtmlParams {
	return {
		doctorFullName: "Иванов Алексей Петрович",
		doctorSpecialtyRu: "Стоматолог-терапевт",
		clinicName: "ООО «Дента Клиник»",
		todayLabel: "22 декабря 2026 г.",
		shiftStats: {
			totalAppointments: 6,
			completedCount: 5,
			inProgressCount: 1,
			totalRevenueRub: 45000,
			doctorCommissionPct: 25,
			estimatedDoctorPayoutRub: 11250,
		},
		cashRub: 10000,
		cardRub: 25000,
		sbpRub: 10000,
		depositRub: 0,
		effectiveTotalCashRub: 45000,
		emrSigned: 5,
		countedCashRub: 10000,
		cashDifferenceRub: 0,
		isCashBalanced: true,
		cashboxName: "Касса №1",
		fiscalDocNumber: "Без фискализации",
		compensationModel: "piece_rate",
		calculatedPayoutRub: 11250,
		labDeductionsRub: 0,
		...overrides,
	};
}

describe("renderDoctorShiftStatementHtml", () => {
	it("does not fabricate FD/FPD/FN numbers when fiscal attributes are absent", () => {
		const html = renderDoctorShiftStatementHtml(baseParams());

		assert.equal(html.includes("00042"), false);
		assert.equal(html.includes("3829104812"), false);
		assert.equal(html.includes("996044030"), false);
		assert.ok(html.includes("Фискальный документ не привязан"));
		assert.equal(html.includes("54-ФЗ"), false);
		assert.equal(html.includes("ФФД 1.2"), false);
		assert.ok(html.includes("Подписано медкарт"));
		assert.equal(html.includes("ПЭП"), false);
	});

	it("renders real fiscal attributes and escapes HTML special characters", () => {
		const html = renderDoctorShiftStatementHtml(
			baseParams({
				doctorFullName: "<script>alert(1)</script>",
				clinicName: 'Клиника "А&Б"',
				fiscalDocumentNumber: "12345",
				fiscalSign: "9876543210",
				fiscalDriveNumber: "777000111<b>",
			}),
		);

		assert.ok(html.includes("ФД: 12345 • ФПД: 9876543210 • ФН: 777000111&lt;b&gt;"));
		assert.equal(html.includes("<script>alert(1)</script>"), false);
		assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
		assert.ok(html.includes("Клиника &quot;А&amp;Б&quot;"));
		assert.equal(html.includes("Фискальный документ не привязан"), false);
	});

	it("contains zero inline <script>, on*= handlers, or javascript: URIs and blocks XSS in all fields", () => {
		const xssImg = "<img src=x onerror=alert(1)>";
		const xssSvg = "<svg onload=alert(1)>";
		const xssAttr = '" onclick="x';
		const xssTitle = "</title><script>alert(1)</script>";
		const xssJs = "javascript:alert(1)";
		const html = renderDoctorShiftStatementHtml(
			baseParams({
				doctorFullName: `${xssTitle} ${xssImg}`,
				doctorSpecialtyRu: `${xssAttr} ${xssJs}`,
				clinicName: `${xssImg} ${xssSvg} ${xssAttr}`,
				todayLabel: xssImg,
				cashboxName: `${xssAttr} ${xssImg}`,
				fiscalDocNumber: xssImg,
				fiscalDocumentNumber: xssImg,
				fiscalSign: xssAttr,
				fiscalDriveNumber: `${xssImg} ${xssJs}`,
				compensationModel: "chair_rental",
				labDeductionsRub: 1200,
			}),
		);

		assert.equal(/<script\b/i.test(html), false, "Must contain ZERO <script> tags");
		assert.equal(/<[a-z][^>]*\son[a-z]+\s*=/i.test(html), false, "Must contain ZERO inline on*= attributes");
		assert.equal(/<(?:img|iframe|object|embed|svg)\b/i.test(html), false, "Must contain ZERO injected elements");
		assert.equal(/(?:href|src|action)\s*=\s*["']?\s*javascript:/i.test(html), false, "Must contain ZERO javascript: URLs");
		assert.equal(html.includes("<img src=x"), false, "Raw <img> payload leaked");
		assert.equal(html.includes('" onclick="x'), false, "Raw attribute breakout leaked");
		assert.equal(html.includes("</title><script>"), false, "Title breakout leaked");
		assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
		assert.ok(html.includes("&lt;svg onload=alert(1)&gt;"));
		assert.ok(html.includes("&quot; onclick=&quot;x"));
		assert.equal(html.includes("&amp;lt;img"), false, "Double escaping detected");
		assert.equal(html.includes("&amp;quot; onclick="), false, "Double escaping of quote detected");
		assert.equal(/text-transform\s*:\s*uppercase/i.test(html), false, "Must not use text-transform: uppercase");
		assert.ok(html.includes("Аренда кресла (фиксированная плата)"));
		assert.ok(html.includes("Вычет зуботехнической лаборатории (ЗТЛ)"));
	});

	it("renders salary_plus_bonus model cleanly without inline scripts", () => {
		const html = renderDoctorShiftStatementHtml(
			baseParams({
				compensationModel: "salary_plus_bonus",
				baseSalaryRub: 3000,
			}),
		);
		assert.ok(html.includes("Оклад за смену + % от услуг"));
		assert.ok(html.includes("Фиксированный оклад за выход:"));
		assert.ok(html.includes("+3\u00a0000\u00a0₽") || html.includes("+3 000 ₽") || html.includes("+3\u00a0000 ₽"));
		assert.equal(/<script\b/i.test(html), false);
	});

	it("does not fabricate default 3500 ₽ rent or 2500 ₽ base salary when omitted", () => {
		const rentHtml = renderDoctorShiftStatementHtml(
			baseParams({
				compensationModel: "chair_rental",
			}),
		);
		assert.ok(rentHtml.includes("Фиксированная аренда смены кресла:"));
		assert.equal(rentHtml.includes("3\u00a0500"), false);
		assert.equal(rentHtml.includes("3 500"), false);
		assert.equal(rentHtml.includes("3500"), false);
		assert.equal(rentHtml.includes("-0 ₽"), false);
		assert.ok(rentHtml.includes("<span>0\u00a0₽</span>") || rentHtml.includes("<span>0 ₽</span>"));

		const salaryHtml = renderDoctorShiftStatementHtml(
			baseParams({
				compensationModel: "salary_plus_bonus",
			}),
		);
		assert.ok(salaryHtml.includes("Фиксированный оклад за выход:"));
		assert.equal(salaryHtml.includes("2\u00a0500"), false);
		assert.equal(salaryHtml.includes("2 500"), false);
		assert.equal(salaryHtml.includes("2500"), false);
		assert.equal(salaryHtml.includes("+0 ₽"), false);
		assert.ok(salaryHtml.includes("<span>0\u00a0₽</span>") || salaryHtml.includes("<span>0 ₽</span>"));
	});

	it("prints 'Ставка не задана' for null commissionPct and preserves explicit 0%", () => {
		const unconfiguredHtml = renderDoctorShiftStatementHtml(
			baseParams({
				compensationModel: "piece_rate",
				shiftStats: {
					totalAppointments: 6,
					completedCount: 5,
					inProgressCount: 1,
					totalRevenueRub: 45000,
					doctorCommissionPct: null,
					estimatedDoctorPayoutRub: 0,
				},
				commissionPct: null,
				calculatedPayoutRub: 0,
			}),
		);
		assert.ok(unconfiguredHtml.includes("Ставка не задана"));
		assert.equal(unconfiguredHtml.includes("25%"), false);
		assert.equal(unconfiguredHtml.includes("<strong>0%</strong>"), false);

		const zeroHtml = renderDoctorShiftStatementHtml(
			baseParams({
				compensationModel: "piece_rate",
				shiftStats: {
					totalAppointments: 6,
					completedCount: 5,
					inProgressCount: 1,
					totalRevenueRub: 45000,
					doctorCommissionPct: 0,
					estimatedDoctorPayoutRub: 0,
				},
				commissionPct: 0,
				calculatedPayoutRub: 0,
			}),
		);
		assert.ok(zeroHtml.includes("<strong>0%</strong>"));
		assert.equal(zeroHtml.includes("Ставка не задана"), false);
	});

	it("omits specialty line when doctorSpecialtyRu is empty", () => {
		const html = renderDoctorShiftStatementHtml(baseParams({ doctorSpecialtyRu: "" }));
		assert.equal(html.includes("Специальность:"), false);
	});
});

function installIframeDomHarness(options?: {
	readonly failSetup?: boolean;
	readonly failPrint?: boolean;
	readonly onFallbackPrint?: () => void;
}) {
	const prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
	const prevDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");

	const writtenFrames: Array<{ id: string; html: string; focused: number; printed: number }> = [];
	const bodyNodes: Array<{ id: string; removed: boolean }> = [];
	const afterPrintCallbacks: Array<() => void> = [];

	const fakeBody = {
		appendChild(el: { id: string; parentNode: object | null; removed: boolean }) {
			if (options?.failSetup) {
				throw new Error("Iframe mount failed");
			}
			el.parentNode = fakeBody;
			bodyNodes.push(el);
			return el;
		},
	};

	const fakeDocument = {
		body: fakeBody,
		getElementById(id: string) {
			return bodyNodes.find((n) => n.id === id && !n.removed) ?? null;
		},
		createElement() {
			const record = { id: "", html: "", focused: 0, printed: 0 };
			const iframe = {
				id: "",
				tabIndex: 0,
				style: {} as Record<string, string>,
				removed: false,
				parentNode: null as object | null,
				setAttribute() {},
				remove() {
					iframe.removed = true;
					iframe.parentNode = null;
				},
				contentWindow: {
					document: {
						open() {},
						write(chunk: string) {
							record.id = iframe.id;
							record.html += chunk;
						},
						close() {},
					},
					focus() {
						record.focused += 1;
					},
					print() {
						if (options?.failPrint) {
							throw new Error("Print blocked");
						}
						record.printed += 1;
					},
					addEventListener(event: string, cb: () => void) {
						if (event === "afterprint") afterPrintCallbacks.push(cb);
					},
				},
			};
			writtenFrames.push(record);
			return iframe;
		},
	};

	const fakeWindow = {
		open: () => {
			throw new Error("window.open must not be used (DentePrintEngine iframe SSOT)");
		},
		print: () => {
			options?.onFallbackPrint?.();
		},
	};

	Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: fakeWindow });
	Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: fakeDocument });

	return {
		writtenFrames,
		restore() {
			for (const cb of afterPrintCallbacks) {
				cb();
			}
			if (prevWindowDescriptor) {
				Object.defineProperty(globalThis, "window", prevWindowDescriptor);
			} else {
				Reflect.deleteProperty(globalThis, "window");
			}
			if (prevDocumentDescriptor) {
				Object.defineProperty(globalThis, "document", prevDocumentDescriptor);
			} else {
				Reflect.deleteProperty(globalThis, "document");
			}
		},
	};
}

describe("printDoctorShiftStatement (DentePrintEngine iframe SSOT + XSS strip)", () => {
	it("prints script-free sanitized HTML via isolated hidden iframe without window.open or document.write", () => {
		const harness = installIframeDomHarness();
		try {
			printDoctorShiftStatement(
				baseParams({
					doctorFullName: 'Д-р Тест <img src=x onerror=alert(1)> " onfocus="alert(1)',
					clinicName: '<script>alert(1)</script> <svg onload=alert(1)> <a href="javascript:alert(1)">Клиника</a>',
				}),
			);
			assert.equal(harness.writtenFrames.length, 1);
			const frame = harness.writtenFrames[0];
			assert.ok(frame);
			assert.equal(frame.id, "dente-doctor-shift-statement-print-iframe");
			assert.ok(frame.html.includes("СВОДКА СМЕНЫ ВРАЧА-СТОМАТОЛОГА"));
			assert.equal(/<script\b/i.test(frame.html), false, "Must contain ZERO <script> tags");
			assert.equal(/<[a-z][^>]*\son[a-z]+\s*=/i.test(frame.html), false, "Must contain ZERO inline on*= attributes");
			assert.equal(/<(?:img|iframe|object|embed|svg)\b/i.test(frame.html), false, "Must contain ZERO injected elements");
			assert.equal(/(?:href|src|action)\s*=\s*["']?\s*javascript:/i.test(frame.html), false, "Must contain ZERO javascript: URIs");
			assert.equal(frame.html.includes('" onfocus="alert(1)'), false, "Raw attribute breakout leaked");
			assert.ok(frame.html.includes("&lt;img src=x onerror=alert(1)&gt;"), "Escaped img tag text must remain safe");
			assert.ok(frame.html.includes("&lt;svg onload=alert(1)&gt;"), "Escaped svg tag text must remain safe");
			assert.ok(frame.html.includes("&quot; onfocus=&quot;alert(1)"), "Escaped quote breakout must remain safe");
			assert.ok(frame.html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
		} finally {
			harness.restore();
		}
	});

	it("falls back to window.print and logs warning via clientLogger.warn when iframe mount fails", () => {
		let fallbackPrints = 0;
		const logsBefore = clientLogger.getLogs().length;
		const harness = installIframeDomHarness({
			failSetup: true,
			onFallbackPrint: () => {
				fallbackPrints += 1;
			},
		});
		try {
			assert.doesNotThrow(() => printDoctorShiftStatement(baseParams()));
			assert.equal(fallbackPrints, 1);
			const warnLogs = clientLogger
				.getLogs()
				.slice(logsBefore)
				.filter((entry) => entry.level === "WARN" && entry.module === "printDoctorShiftStatement");
			assert.ok(warnLogs.length >= 1, `Expected >=1 warning logs, got ${warnLogs.length}`);
		} finally {
			harness.restore();
		}
	});

	it("handles throwing fallback window.print cleanly via clientLogger.warn", () => {
		const logsBefore = clientLogger.getLogs().length;
		const harness = installIframeDomHarness({
			failSetup: true,
			onFallbackPrint: () => {
				throw new Error("Fallback print failed");
			},
		});
		try {
			assert.doesNotThrow(() => printDoctorShiftStatement(baseParams()));
			const warnLogs = clientLogger
				.getLogs()
				.slice(logsBefore)
				.filter((entry) => entry.level === "WARN" && entry.module === "printDoctorShiftStatement");
			assert.ok(warnLogs.length >= 2, `Expected >=2 warning logs, got ${warnLogs.length}`);
		} finally {
			harness.restore();
		}
	});
});
