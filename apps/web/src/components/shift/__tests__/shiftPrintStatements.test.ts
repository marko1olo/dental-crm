import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clientLogger } from "../../../services/logging/clientLogger";
import { renderEncashmentStatementHtml } from "../renderEncashmentStatementHtml";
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

function installIframeDomHarness(options?: {
	readonly failSetup?: boolean;
	readonly onFallbackPrint?: () => void;
}) {
	const prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
	const prevDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");

	const writtenFrames: Array<{ id: string; html: string }> = [];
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
			const record = { id: "", html: "" };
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
					focus() {},
					print() {},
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
			throw new Error("window.open must not be called (DentePrintEngine iframe SSOT)");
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

describe("printEncashmentStatement (DentePrintEngine iframe SSOT + XSS defense)", () => {
	it("prints sanitized HTML via hidden iframe and neutralizes XSS payloads in all fields", () => {
		const xssImg = "<img src=x onerror=alert(1)>";
		const xssSvg = "<svg onload=alert(1)>";
		const xssAttr = '" onfocus="alert(1)';
		const xssJs = '<a href="javascript:alert(1)">Клиника</a>';
		const xssScript = "</title><script>alert(1)</script>";
		const harness = installIframeDomHarness();
		try {
			printEncashmentStatement(
				baseOptions({
					doctorFullName: `${xssScript} ${xssImg} ${xssAttr}`,
					clinicName: `${xssImg} ${xssSvg} ${xssJs}`,
				}),
			);
			assert.equal(harness.writtenFrames.length, 1);
			const frame = harness.writtenFrames[0];
			assert.ok(frame);
			assert.equal(frame.id, "dente-encashment-statement-print-iframe");
			assert.ok(frame.html.includes("ВЕДОМОСТЬ ИНКАССАЦИИ"));
			assert.equal(/<script\b/i.test(frame.html), false, "Must contain ZERO <script> tags");
			assert.equal(/<[a-z][^>]*\son[a-z]+\s*=/i.test(frame.html), false, "Must contain ZERO inline on*= attributes");
			assert.equal(/<(?:img|iframe|object|embed|svg)\b/i.test(frame.html), false, "Must contain ZERO injected elements");
			assert.equal(/(?:href|src|action)\s*=\s*["']?\s*javascript:/i.test(frame.html), false, "Must contain ZERO javascript: URIs");
			assert.equal(frame.html.includes('" onfocus="alert(1)'), false, "Raw attribute breakout leaked");
			assert.ok(frame.html.includes("&lt;img src=x onerror=alert(1)&gt;"), "Escaped img tag text must remain safe");
			assert.ok(frame.html.includes("&lt;svg onload=alert(1)&gt;"), "Escaped svg tag text must remain safe");
			assert.ok(frame.html.includes("&quot; onfocus=&quot;alert(1)"), "Escaped quote breakout must remain safe");
			assert.ok(frame.html.includes("&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;"));
		} finally {
			harness.restore();
		}
	});

	it("falls back to window.print and logs warning via clientLogger.warn when iframe mount fails", () => {
		const logsBefore = clientLogger.getLogs().length;
		let fallbackPrints = 0;
		const harness = installIframeDomHarness({
			failSetup: true,
			onFallbackPrint: () => {
				fallbackPrints += 1;
			},
		});
		try {
			assert.doesNotThrow(() => printEncashmentStatement(baseOptions()));
			assert.equal(fallbackPrints, 1);
		} finally {
			harness.restore();
		}

		const throwingHarness = installIframeDomHarness({
			failSetup: true,
			onFallbackPrint: () => {
				throw new Error("Fallback print failed");
			},
		});
		try {
			assert.doesNotThrow(() => printEncashmentStatement(baseOptions()));
		} finally {
			throwingHarness.restore();
		}

		const warnings = clientLogger
			.getLogs()
			.slice(logsBefore)
			.filter((entry) => entry.level === "WARN" && entry.module === "shiftPrintStatements");
		assert.ok(warnings.length >= 3, `Expected >=3 warning logs, got ${warnings.length}`);
	});

	it("renders 'Ставка не задана' for null commissionPct and preserves explicit 0%", () => {
		const nullHtml = renderEncashmentStatementHtml(
			baseOptions({ doctorCommissionPct: null, estimatedDoctorPayoutRub: 0 }),
		);
		assert.ok(nullHtml.includes("Ставка не задана"));
		assert.equal(nullHtml.includes("<span>0%</span>"), false);

		const zeroHtml = renderEncashmentStatementHtml(
			baseOptions({ doctorCommissionPct: 0, estimatedDoctorPayoutRub: 0 }),
		);
		assert.ok(zeroHtml.includes("<span>0%</span>"));
		assert.equal(zeroHtml.includes("Ставка не задана"), false);
	});
});
