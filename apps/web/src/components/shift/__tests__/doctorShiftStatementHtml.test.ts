import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clientLogger } from "../../../services/logging/clientLogger";
import { printDoctorShiftStatement } from "../doctorShiftClose/printDoctorShiftStatement";
import {
	renderDoctorShiftStatementHtml,
	type DoctorShiftStatementHtmlParams,
} from "../doctorShiftClose/renderDoctorShiftStatementHtml";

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
		assert.ok(html.includes("Электронных карт заверено ПЭП"));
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
		const xssAttr = '" onclick="x';
		const xssTitle = "</title><script>alert(1)</script>";
		const xssJs = "javascript:alert(1)";
		const html = renderDoctorShiftStatementHtml(
			baseParams({
				doctorFullName: `${xssTitle} ${xssImg}`,
				doctorSpecialtyRu: `${xssAttr} ${xssJs}`,
				clinicName: `${xssImg} ${xssAttr}`,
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
		assert.ok(html.includes("+3\u00a0000 ₽") || html.includes("+3 000 ₽"));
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
		assert.ok(rentHtml.includes("<span>0 ₽</span>"));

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
		assert.ok(salaryHtml.includes("<span>0 ₽</span>"));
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
});

function withMockWindow<T>(mockWindow: Record<string, unknown>, run: () => T): T {
	const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		writable: true,
		value: mockWindow,
	});
	try {
		return run();
	} finally {
		if (prevDescriptor) {
			Object.defineProperty(globalThis, "window", prevDescriptor);
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
	}
}

describe("printDoctorShiftStatement (opener-managed printing)", () => {
	it("writes script-free HTML, clears opener, focuses and prints once when readyState is complete", () => {
		let writtenHtml = "";
		let focusCount = 0;
		let printCount = 0;
		let removedListener = false;
		let loadHandler: (() => void) | null = null;
		const printWin: Record<string, unknown> = {
			closed: false,
			opener: { ref: true },
			document: {
				readyState: "complete",
				open() {},
				write(html: string) {
					writtenHtml = html;
				},
				close() {},
			},
			addEventListener(event: string, handler: () => void) {
				if (event === "load") loadHandler = handler;
			},
			removeEventListener(event: string, handler: () => void) {
				if (event === "load" && handler === loadHandler) removedListener = true;
			},
			focus() {
				focusCount += 1;
			},
			print() {
				printCount += 1;
			},
		};

		withMockWindow({ open: () => printWin, print: () => {} }, () => {
			printDoctorShiftStatement(baseParams());
		});

		assert.equal(/<script\b/i.test(writtenHtml), false);
		assert.equal(printWin.opener, null);
		assert.equal(focusCount, 1);
		assert.equal(printCount, 1);
		assert.equal(removedListener, true);
		// Late load event must not trigger duplicate print
		loadHandler?.();
		assert.equal(printCount, 1);
	});

	it("waits for load event when readyState is loading and skips print if window closes first", () => {
		let printCount = 0;
		let loadHandler: (() => void) | null = null;
		const doc = {
			readyState: "loading",
			open() {},
			write() {},
			close() {},
		};
		const printWin: Record<string, unknown> = {
			closed: false,
			opener: {},
			document: doc,
			addEventListener(event: string, handler: () => void) {
				if (event === "load") loadHandler = handler;
			},
			removeEventListener() {},
			focus() {},
			print() {
				printCount += 1;
			},
		};

		withMockWindow({ open: () => printWin, print: () => {} }, () => {
			printDoctorShiftStatement(baseParams());
		});
		assert.equal(printCount, 0, "Must wait for load event");
		loadHandler?.();
		assert.equal(printCount, 1, "Must print once on load");

		// Closed before load fires
		const logsBefore = clientLogger.getLogs().length;
		let closedPrintCount = 0;
		let closedLoadHandler: (() => void) | null = null;
		const closingWin: Record<string, unknown> = {
			closed: false,
			opener: {},
			document: { readyState: "loading", open() {}, write() {}, close() {} },
			addEventListener(event: string, handler: () => void) {
				if (event === "load") closedLoadHandler = handler;
			},
			removeEventListener() {},
			focus() {},
			print() {
				closedPrintCount += 1;
			},
		};
		withMockWindow({ open: () => closingWin, print: () => {} }, () => {
			printDoctorShiftStatement(baseParams());
		});
		closingWin.closed = true;
		closedLoadHandler?.();
		assert.equal(closedPrintCount, 0, "Must not print closed window");
		assert.ok(clientLogger.getLogs().length > logsBefore, "Must log warning when window closed");
	});

	it("handles popup blocker, closed-on-open, write errors, and print errors via clientLogger.warn", () => {
		let fallbackPrints = 0;
		const logsBefore = clientLogger.getLogs().length;
		withMockWindow({ open: () => null, print: () => { fallbackPrints += 1; } }, () => {
			printDoctorShiftStatement(baseParams());
		});
		assert.equal(fallbackPrints, 1);

		const throwingPrintWin: Record<string, unknown> = {
			closed: false,
			opener: {},
			document: { readyState: "complete", open() {}, write() {}, close() {} },
			focus() {},
			print() {
				throw new Error("Print blocked");
			},
		};
		withMockWindow({ open: () => throwingPrintWin, print: () => {} }, () => {
			assert.doesNotThrow(() => printDoctorShiftStatement(baseParams()));
		});

		const throwingWriteWin: Record<string, unknown> = {
			closed: false,
			opener: {},
			document: {
				readyState: "complete",
				open() {},
				write() {
					throw new Error("Write failed");
				},
				close() {},
			},
			focus() {},
			print() {
				throw new Error("Should not be called after write error");
			},
		};
		withMockWindow({ open: () => throwingWriteWin, print: () => {} }, () => {
			assert.doesNotThrow(() => printDoctorShiftStatement(baseParams()));
		});

		withMockWindow({
			open: () => {
				throw new Error("open failed");
			},
			print: () => {},
		}, () => {
			assert.doesNotThrow(() => printDoctorShiftStatement(baseParams()));
		});

		const warnLogs = clientLogger
			.getLogs()
			.slice(logsBefore)
			.filter((entry) => entry.level === "WARN" && entry.module === "printDoctorShiftStatement");
		assert.ok(warnLogs.length >= 4, `Expected >=4 warning logs, got ${warnLogs.length}`);
	});
});
