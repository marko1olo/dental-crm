import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clientLogger } from "../../../services/logging/clientLogger";
import { printEncashmentStatement, type PrintEncashmentOptions } from "../shiftPrintStatements";

function baseOptions(overrides: Partial<PrintEncashmentOptions> = {}): PrintEncashmentOptions {
	return {
		doctorFullName: "Иванов Алексей Петрович",
		clinicName: "ООО «Дента Клиник»",
		encashmentAmount: 10000,
		effectiveTotalRub: 45000,
		cashRub: 10000,
		cardRub: 25000,
		sbpRub: 10000,
		depositRub: 0,
		doctorCommissionPct: 25,
		estimatedDoctorPayoutRub: 11250,
		...overrides,
	};
}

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

describe("printEncashmentStatement (opener-nullified safe printing)", () => {
	it("writes HTML, clears opener, focuses and prints once when readyState is complete", () => {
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
			printEncashmentStatement(baseOptions());
		});

		assert.ok(writtenHtml.includes("ВЕДОМОСТЬ ИНКАССАЦИИ"));
		assert.equal(/<script\b/i.test(writtenHtml), false);
		assert.equal(printWin.opener, null);
		assert.equal(focusCount, 1);
		assert.equal(printCount, 1);
		assert.equal(removedListener, true);
		loadHandler?.();
		assert.equal(printCount, 1);
	});

	it("waits for load when readyState is loading and skips print if window closes before load", () => {
		let printCount = 0;
		let loadHandler: (() => void) | null = null;
		const printWin: Record<string, unknown> = {
			closed: false,
			opener: {},
			document: { readyState: "loading", open() {}, write() {}, close() {} },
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
			printEncashmentStatement(baseOptions());
		});
		assert.equal(printCount, 0);
		loadHandler?.();
		assert.equal(printCount, 1);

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
			printEncashmentStatement(baseOptions());
		});
		closingWin.closed = true;
		closedLoadHandler?.();
		assert.equal(closedPrintCount, 0);
		const warnings = clientLogger
			.getLogs()
			.slice(logsBefore)
			.filter((entry) => entry.level === "WARN" && entry.module === "shiftPrintStatements");
		assert.ok(warnings.length >= 1);
	});

	it("handles popup block, closed-on-open, throwing open/write/opener/print/fallback via clientLogger.warn", () => {
		const logsBefore = clientLogger.getLogs().length;

		let fallbackPrints = 0;
		withMockWindow({ open: () => null, print: () => { fallbackPrints += 1; } }, () => {
			printEncashmentStatement(baseOptions());
		});
		assert.equal(fallbackPrints, 1);

		withMockWindow({
			open: () => null,
			print: () => {
				throw new Error("Fallback print failed");
			},
		}, () => {
			assert.doesNotThrow(() => printEncashmentStatement(baseOptions()));
		});

		withMockWindow({
			open: () => ({ closed: true }),
			print: () => {},
		}, () => {
			assert.doesNotThrow(() => printEncashmentStatement(baseOptions()));
		});

		withMockWindow({
			open: () => {
				throw new Error("Popup open failed");
			},
			print: () => {},
		}, () => {
			assert.doesNotThrow(() => printEncashmentStatement(baseOptions()));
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
				throw new Error("Must not print after write error");
			},
		};
		withMockWindow({ open: () => throwingWriteWin, print: () => {} }, () => {
			assert.doesNotThrow(() => printEncashmentStatement(baseOptions()));
		});

		let openerThrowsPrints = 0;
		const throwingOpenerWin: Record<string, unknown> = {
			closed: false,
			document: { readyState: "complete", open() {}, write() {}, close() {} },
			focus() {},
			print() {
				openerThrowsPrints += 1;
			},
		};
		Object.defineProperty(throwingOpenerWin, "opener", {
			get: () => ({}),
			set: () => {
				throw new Error("Opener read-only");
			},
		});
		withMockWindow({ open: () => throwingOpenerWin, print: () => {} }, () => {
			assert.doesNotThrow(() => printEncashmentStatement(baseOptions()));
		});
		assert.equal(openerThrowsPrints, 1);

		const throwingPrintWin: Record<string, unknown> = {
			closed: false,
			opener: {},
			document: { readyState: "complete", open() {}, write() {}, close() {} },
			focus() {},
			print() {
				throw new Error("Print dialog failed");
			},
		};
		withMockWindow({ open: () => throwingPrintWin, print: () => {} }, () => {
			assert.doesNotThrow(() => printEncashmentStatement(baseOptions()));
		});

		const warnings = clientLogger
			.getLogs()
			.slice(logsBefore)
			.filter((entry) => entry.level === "WARN" && entry.module === "shiftPrintStatements");
		assert.ok(warnings.length >= 8, `Expected >=8 warning logs, got ${warnings.length}`);
	});

	it("renders 'Ставка не задана' for null commissionPct and preserves explicit 0%", () => {
		let nullHtml = "";
		withMockWindow(
			{
				open: () => ({
					closed: false,
					opener: null,
					document: {
						readyState: "complete",
						open() {},
						write(html: string) {
							nullHtml = html;
						},
						close() {},
					},
					focus() {},
					print() {},
				}),
				print: () => {},
			},
			() => {
				printEncashmentStatement(
					baseOptions({ doctorCommissionPct: null, estimatedDoctorPayoutRub: 0 }),
				);
			},
		);
		assert.ok(nullHtml.includes("Ставка не задана"));
		assert.equal(nullHtml.includes("<span>0%</span>"), false);

		let zeroHtml = "";
		withMockWindow(
			{
				open: () => ({
					closed: false,
					opener: null,
					document: {
						readyState: "complete",
						open() {},
						write(html: string) {
							zeroHtml = html;
						},
						close() {},
					},
					focus() {},
					print() {},
				}),
				print: () => {},
			},
			() => {
				printEncashmentStatement(
					baseOptions({ doctorCommissionPct: 0, estimatedDoctorPayoutRub: 0 }),
				);
			},
		);
		assert.ok(zeroHtml.includes("<span>0%</span>"));
		assert.equal(zeroHtml.includes("Ставка не задана"), false);
	});
});
