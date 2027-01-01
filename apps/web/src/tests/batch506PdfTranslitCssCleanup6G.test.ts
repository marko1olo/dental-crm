/**
 * batch506PdfTranslitCssCleanup6G.test.ts
 *
 * Behavioral + PostCSS AST + electron-builder validator tests for Batch506:
 * 1. Audit33-RO #11: `financialReportPdfExporter.ts` transliterates `₸`, `сўм`, `soʻm`, `د.إ`,
 *    `€`, `£`, `$`, `CA$`, `…`, Arabic-Indic digits/bidi marks, and Kazakh/Uzbek extended Cyrillic
 *    with zero `?` (0x3f) bytes in CP1251 PDF text literals; uses `formatMinorDisplayMoney`/
 *    `formatMajorDisplayMoney` and respects locale + clinicTimezone for timestamps.
 * 2. Audit33-RO #18: Dead `#payment-checkout-bar` / `.payment-checkout-bar` /
 *    `.payment-total-due-banner` / `payment-sberpos-button` / `payment-split-modal-button` /
 *    `payment-manual-card-terminal-button` removed from all 5 in-scope CSS files while live rules remain.
 * 3. Audit33-RO #19: `responsive-860.css` drops all 47 `!important`, raises mobile quick-chips
 *    from 26px to >=44px, fixes `.sidebar` height to `min-height: calc(60px + env(...))`,
 *    removes `.nav-label` ellipsis clamp, and switches `text-align: left` -> `start`.
 * 4. Audit33-RO #20: `touchBottomBarActions.css` drops `!important`, uses `inset-inline: 0`,
 *    and fixes `padding` bottom fallback to `calc(12px + env(safe-area-inset-bottom, 0px))`.
 * 5. B499 Layer-0 catch: `electron/electron-builder.json` associates `.dentalbackup` alongside
 *    `.dente` for both Windows and macOS and passes `validateDesktopBuilderConfig`.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root, type Rule } from "postcss";
import { z } from "zod";
import { validateDesktopBuilderConfig } from "../../../../electron/scripts/package-desktop.mjs";
import { createEmptyAnalyticsState } from "../components/analytics/analyticsCatalogData";
import {
	buildFinancialReportPdfBytes,
	encodeCp1251Literal,
	exportDoctorPayrollReportPdf,
	exportExecutiveAnalyticsPdf,
	exportExecutiveSummaryReportPdf,
	exportManagerialPnlPdf,
	normalizeTextForPdf,
} from "../components/finance/shared/financialReportPdfExporter";
import { activeStaffUiLocaleState } from "../i18n/activeLocaleState";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(WEB_SRC, "../../..");

const DEAD_CHECKOUT_TOKENS = [
	"#payment-checkout-bar",
	".payment-checkout-bar",
	".payment-total-due-banner",
	"payment-sberpos-button",
	"payment-split-modal-button",
	"payment-manual-card-terminal-button",
] as const;

function parseCss(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), {
		from: relPath,
	});
}

function decodeCp1251Bytes(bytes: Uint8Array): string {
	let out = "";
	for (let i = 0; i < bytes.length; i += 1) {
		const b = bytes[i] ?? 0;
		if (b === 0x5c && i + 1 < bytes.length) {
			const next = bytes[i + 1] ?? 0;
			if (next === 0x28 || next === 0x29 || next === 0x5c) {
				out += String.fromCharCode(next);
				i += 1;
				continue;
			}
		}
		if (b === 0xa8) out += "Ё";
		else if (b === 0xb8) out += "ё";
		else if (b === 0xb9) out += "№";
		else if (b === 0x97) out += "—";
		else if (b === 0x96) out += "–";
		else if (b === 0xab) out += "«";
		else if (b === 0xbb) out += "»";
		else if (b === 0x95) out += "•";
		else if (b >= 0xc0 && b <= 0xff) out += String.fromCharCode(0x0410 + (b - 0xc0));
		else out += String.fromCharCode(b);
	}
	return out;
}

function extractPdfTextLiterals(pdfBytes: Uint8Array): string[] {
	const latin1 = Array.from(pdfBytes, (b) => String.fromCharCode(b)).join("");
	const literals: string[] = [];
	const re = /\(((?:\\.|[^\\)])*)\) Tj/g;
	let match: RegExpExecArray | null = re.exec(latin1);
	while (match !== null) {
		const raw = match[1] ?? "";
		const bytes = Uint8Array.from(raw, (ch) => ch.charCodeAt(0) & 0xff);
		literals.push(decodeCp1251Bytes(bytes));
		match = re.exec(latin1);
	}
	return literals;
}

function collectDeclsForSelector(root: Root, targetSelector: string): Map<string, string> {
	const map = new Map<string, string>();
	root.walkRules((rule: Rule) => {
		const parts = rule.selector.split(",").map((s) => s.replace(/\s+/g, " ").trim());
		if (!parts.includes(targetSelector)) return;
		rule.walkDecls((decl) => {
			map.set(decl.prop, decl.value);
		});
	});
	return map;
}

function withDownloadStub<T>(fn: () => T): T {
	const prevDoc = (globalThis as { document?: unknown }).document;
	const prevCreate = URL.createObjectURL;
	const prevRevoke = URL.revokeObjectURL;
	(globalThis as { document?: unknown }).document = {
		createElement: () => ({
			href: "",
			parentNode: { removeChild: () => {} },
			setAttribute: () => {},
			click: () => {},
		}),
		body: { appendChild: () => {}, removeChild: () => {} },
	};
	URL.createObjectURL = () => "blob:b506-test";
	URL.revokeObjectURL = () => {};
	try {
		return fn();
	} finally {
		(globalThis as { document?: unknown }).document = prevDoc;
		URL.createObjectURL = prevCreate;
		URL.revokeObjectURL = prevRevoke;
	}
}

describe("Batch506: PDF i18n transliteration, dead checkout-bar CSS cleanup, Mobile HIG & .dentalbackup (6G)", () => {
	it("1. financialReportPdfExporter normalizes multi-currency symbols and KZ/UZ letters with zero '?' bytes", () => {
		const normalized = normalizeTextForPdf(
			"1 200 ₸ | 50 000 сўм | 50 000 soʻm | 250 د.إ. | 100 € | 80 £ | 50 $ | 40 CA$ | … | сумма",
			"ru-RU",
		);
		assert.equal(normalized.includes("KZT"), true);
		assert.equal(normalized.includes("UZS"), true);
		assert.equal(normalized.includes("AED"), true);
		assert.equal(normalized.includes("EUR"), true);
		assert.equal(normalized.includes("GBP"), true);
		assert.equal(normalized.includes("USD"), true);
		assert.equal(normalized.includes("CAD"), true);
		assert.equal(normalized.includes("CAUSD"), false, "CA$ must map to CAD, not CAUSD");
		assert.equal(normalized.includes("..."), true);
		assert.equal(normalized.includes("сумма"), true, "Russian word 'сумма' must not be rewritten");
		assert.equal(normalized.includes("?"), false);

		assert.equal(normalizeTextForPdf("1 500 ₽", "ru-RU"), "1 500 руб.");
		assert.equal(normalizeTextForPdf("1 500 ₽", "en-US"), "1 500 RUB");
		assert.equal(
			normalizeTextForPdf("\u200f\u061c١٬٢٥٠٫٥٠ د.إ."),
			"1 250,50 AED",
			"Arabic-Indic digits and bidi marks must normalize without '?'",
		);

		const kzUzSample = "Қазақстан Ғарыш Ң Өмір Ұлт Үй ҺӘІ қғңөұүһәі Ўзбекистон сўм Ҳужжат ўҳ";
		const encoded = encodeCp1251Literal(kzUzSample, "kk-KZ");
		assert.equal(encoded.includes(0x3f), false, "KZ/UZ extended Cyrillic must encode with zero 0x3f ('?') bytes");
		const decoded = decodeCp1251Bytes(encoded);
		assert.equal(decoded.includes("?"), false);
		assert.ok(decoded.includes("Q"), "Қ must transliterate to Q");
		assert.ok(decoded.includes("O'збекистон"), "Ў must transliterate to O'");
		assert.ok(decoded.includes("UZS"), "сўм must transliterate to UZS");
		assert.ok(decoded.includes("Hужжат"), "Ҳ must transliterate to H");

		const pdfBytes = buildFinancialReportPdfBytes({
			title: "Қазақстан есебі … 150 000 ₸",
			subtitle: "50 000 сўм · 250 د.إ · 100 € · 80 £ · 50 $",
			clinicName: "Өркен Клиникасы",
			periodLabel: "2026-12",
			locale: "en-US",
			clinicTimezone: "Asia/Almaty",
			columns: [
				{ label: "Бағыт", x: 40, align: "left", maxChars: 42 },
				{ label: "Сома", x: 555, align: "right", maxChars: 24 },
			],
			rows: [
				{ cells: ["Терапия (Қазақстан)", "1 500 ₸"] },
				{ cells: ["Ортопедия (Ўзбекистон)", "200 000 сўм"] },
				{ cells: ["Хирургия (ОАЭ)", "300 د.إ"] },
			],
			filename: "b506-i18n.pdf",
		});
		const literals = extractPdfTextLiterals(pdfBytes);
		assert.ok(literals.length >= 8);
		for (const lit of literals) {
			assert.equal(lit.includes("?"), false, `PDF literal must not contain '?': ${lit}`);
		}
		const joined = literals.join("\n");
		assert.ok(joined.includes("KZT"));
		assert.ok(joined.includes("UZS"));
		assert.ok(joined.includes("AED"));
		assert.ok(joined.includes("EUR"));
		assert.ok(joined.includes("GBP"));
		assert.ok(joined.includes("USD"));
		assert.ok(joined.includes("..."));

		// Verify high-level exporters read activeStaffUiLocaleState via formatMinorDisplayMoney/formatMajorDisplayMoney
		const prevLocale = activeStaffUiLocaleState.current;
		const prevCurrency = activeStaffUiLocaleState.currencyCode;
		try {
			for (const [loc, cur, expectedToken] of [
				["kk-KZ", "KZT", "KZT"],
				["uz-Latn-UZ", "UZS", "UZS"],
				["ar-AE", "AED", "AED"],
			] as const) {
				activeStaffUiLocaleState.current = loc;
				activeStaffUiLocaleState.currencyCode = cur;
				const analyticsBytes = withDownloadStub(() =>
					exportExecutiveAnalyticsPdf(createEmptyAnalyticsState("month"), "Клиника Тест", "Asia/Almaty"),
				);
				const analyticsText = extractPdfTextLiterals(analyticsBytes).join("\n");
				assert.equal(analyticsText.includes("?"), false, `${loc}/${cur} analytics PDF leaked '?'`);
				assert.equal(analyticsText.includes("руб."), false, `${loc}/${cur} analytics PDF leaked 'руб.'`);
				assert.ok(analyticsText.includes(expectedToken), `${loc}/${cur} analytics PDF missing ${expectedToken}`);

				const pnlBytes = withDownloadStub(() =>
					exportManagerialPnlPdf({
						period: { from: "2026-12-01", to: "2026-12-31" },
						clinicName: "Клиника Тест",
						grossRevenueRub: 120000,
						departmentRevenue: [],
						cashBoxRevenue: [],
						directLabCostRub: 0,
						directMaterialsCostRub: 0,
						directDoctorPieceRateRub: 0,
						totalCogsRub: 0,
						grossProfitRub: 120000,
						grossMarginPct: 100,
						adminStaffPayrollRub: 0,
						statutoryExpenses: [],
						totalOpexRub: 0,
						ebitdaRub: 120000,
						ebitdaMarginPct: 100,
						taxesRub: 0,
						netProfitRub: 120000,
						netMarginPct: 100,
						isProfitable: true,
						totalExpensesRub: 0,
						breakEven: {
							fixedCostsRub: 0,
							variableCostsRub: 0,
							contributionMarginRub: 120000,
							contributionMarginRatio: 1,
							breakEvenRevenueRub: 0,
							breakEvenVisitsCount: 0,
							marginOfSafetyRub: 120000,
							marginOfSafetyPct: 100,
							isBreakEvenReached: true,
						},
						chairEconomics: {
							activeChairsCount: 1,
							totalOperatingHours: 10,
							totalOccupiedHours: 5,
							chairOccupancyRatePct: 50,
							costPerAvailableChairHourRub: 0,
							costPerOccupiedChairHourRub: 0,
							revenuePerChairRub: 120000,
							profitPerChairRub: 120000,
							chairs: [],
						},
					}),
				);
				const pnlText = extractPdfTextLiterals(pnlBytes).join("\n");
				assert.equal(pnlText.includes("?"), false, `${loc}/${cur} P&L PDF leaked '?'`);
				assert.equal(pnlText.includes("руб."), false, `${loc}/${cur} P&L PDF leaked 'руб.'`);
				assert.ok(pnlText.includes(expectedToken), `${loc}/${cur} P&L PDF missing ${expectedToken}`);

				const payrollBytes = withDownloadStub(() =>
					exportDoctorPayrollReportPdf(
						[],
						[],
						"doctors",
						"2026-12",
						"Клиника Тест",
						"Asia/Almaty",
					),
				);
				assert.equal(extractPdfTextLiterals(payrollBytes).join("\n").includes("?"), false);

				const summaryBytes = withDownloadStub(() =>
					exportExecutiveSummaryReportPdf({
						periodLabel: "2026-12",
						totalRevenueRub: 50000,
						visitsTotal: 4,
						rows: [],
						doctors: [],
						clinicName: "Клиника Тест",
						clinicTimezone: "Asia/Almaty",
					}),
				);
				assert.equal(extractPdfTextLiterals(summaryBytes).join("\n").includes("?"), false);
			}
		} finally {
			activeStaffUiLocaleState.current = prevLocale;
			activeStaffUiLocaleState.currencyCode = prevCurrency;
		}
	});

	it("2. Dead #payment-checkout-bar cluster is removed from 5 CSS files while live rules remain", () => {
		const cleanedFiles = [
			"styles/modules/finance.css",
			"styles/modules/responsive-860.css",
			"styles/overflowStyles/overflowModalViewport.css",
			"styles/patientStyles/patientPaymentCheckout.css",
			"styles/shadowAnalystStyles/shadowAnalystMobile.css",
		] as const;

		for (const relPath of cleanedFiles) {
			const root = parseCss(relPath);
			root.walkRules((rule) => {
				for (const dead of DEAD_CHECKOUT_TOKENS) {
					assert.equal(
						rule.selector.includes(dead),
						false,
						`${relPath} still contains dead selector token ${dead}: ${rule.selector}`,
					);
				}
			});
		}

		// Live selectors remain intact
		assert.ok(collectDeclsForSelector(parseCss("styles/modules/finance.css"), ".finance-cashbox-container").has("position"));
		assert.ok(collectDeclsForSelector(parseCss("styles/overflowStyles/overflowModalViewport.css"), ".modal-viewport-guard").has("max-width"));
		assert.ok(
			parseCss("styles/shadowAnalystStyles/shadowAnalystMobile.css")
				.toString()
				.includes("body:has(.mobile-sticky-cta) .sa-toast"),
		);

		// Zero !important across all 5 cleaned/fixed stylesheets
		for (const relPath of [
			"styles/modules/finance.css",
			"styles/modules/responsive-860.css",
			"styles/overflowStyles/overflowModalViewport.css",
			"styles/patientStyles/patientPaymentCheckout.css",
			"styles/touchStyles/touchBottomBarActions.css",
		]) {
			const root = parseCss(relPath);
			root.walkDecls((decl) => {
				assert.equal(Boolean(decl.important), false, `${relPath} must not contain !important on ${decl.prop}`);
			});
		}
	});

	it("3. responsive-860.css enforces 44px mobile chips, safe-area .sidebar min-height, full .nav-label, and RTL text-align", () => {
		const root = parseCss("styles/modules/responsive-860.css");

		for (const chipSel of [
			".payment-smart-chips .quick-chip",
			".payment-amount-presets .quick-chip",
			".doctor-discount-chips .quick-chip",
		]) {
			const decls = collectDeclsForSelector(root, chipSel);
			assert.equal(decls.get("min-height"), "44px", `${chipSel} must have min-height: 44px`);
			assert.equal(decls.has("height"), false, `${chipSel} must not lock height to 26px`);
		}

		const sidebarDecls = collectDeclsForSelector(root, ".sidebar");
		assert.equal(sidebarDecls.has("height"), false, ".sidebar must not lock fixed height: 60px");
		assert.equal(
			sidebarDecls.get("min-height"),
			"calc(60px + env(safe-area-inset-bottom, 0px))",
		);

		const navLabelDecls = collectDeclsForSelector(root, ".nav-label");
		assert.equal(navLabelDecls.has("max-width"), false, ".nav-label must not clamp max-width: 56px");
		assert.notEqual(navLabelDecls.get("text-overflow"), "ellipsis");
		assert.notEqual(navLabelDecls.get("overflow"), "hidden");

		root.walkDecls((decl) => {
			if (decl.prop === "text-align") {
				assert.notEqual(decl.value, "left", `responsive-860.css must use logical text-align: start (line ${decl.source?.start?.line ?? 0})`);
			}
		});
	});

	it("4. touchBottomBarActions.css uses inset-inline: 0, safe-area calc fallback, and 0 !important", () => {
		const root = parseCss("styles/touchStyles/touchBottomBarActions.css");
		root.walkDecls((decl) => {
			assert.equal(Boolean(decl.important), false, `touchBottomBarActions.css must not use !important on ${decl.prop}`);
		});

		const barDecls = collectDeclsForSelector(root, ".floating-bottom-bar");
		assert.equal(barDecls.get("inset-inline"), "0");
		assert.equal(barDecls.has("left"), false);
		assert.equal(barDecls.has("right"), false);
		assert.equal(
			barDecls.get("padding"),
			"12px 16px calc(12px + env(safe-area-inset-bottom, 0px))",
		);

		const opsDecls = collectDeclsForSelector(root, ".warehouse-ops-menu button");
		assert.equal(opsDecls.get("min-height"), "44px");
		assert.equal(opsDecls.get("min-width"), "44px");
	});

	it("5. electron/electron-builder.json registers .dentalbackup alongside .dente for Windows and macOS", () => {
		const electronDir = path.join(REPO_ROOT, "electron");
		const fileAssocSchema = z.object({
			ext: z.string().min(1),
			name: z.string().min(1),
			description: z.string().min(1),
			role: z.string().min(1),
		});
		const builderSchema = z.object({
			win: z.object({ fileAssociations: z.array(fileAssocSchema) }),
			mac: z.object({ fileAssociations: z.array(fileAssocSchema) }),
		});
		const rawCfg: unknown = JSON.parse(readFileSync(path.join(electronDir, "electron-builder.json"), "utf8"));
		const cfg = builderSchema.parse(rawCfg);
		const validation = validateDesktopBuilderConfig(rawCfg, { electronDir, verifyFilesExist: true });
		assert.ok(validation.associatedExts.includes("dente"));
		assert.ok(validation.associatedExts.includes("dentalbackup"));

		for (const platform of ["win", "mac"] as const) {
			const exts = cfg[platform].fileAssociations.map((entry) => entry.ext);
			for (const reqExt of ["dcm", "dicom", "dente", "dentalbackup"]) {
				assert.ok(exts.includes(reqExt), `${platform}.fileAssociations missing .${reqExt}`);
			}
			const backupEntry = cfg[platform].fileAssociations.find((entry) => entry.ext === "dentalbackup");
			assert.ok(backupEntry && backupEntry.name.length > 0 && backupEntry.description.length > 0 && backupEntry.role.length > 0);
		}
	});
});
