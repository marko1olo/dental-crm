import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	buildFinancialReportPdfBytes,
	exportExecutiveAnalyticsPdf,
	exportManagerialPnlPdf,
	exportDoctorPayrollReportPdf,
} from "../components/finance/shared/financialReportPdfExporter";
import { createEmptyAnalyticsState } from "../components/analytics/analyticsCatalogData";
import { DenteVirtualTable } from "../components/ui/DenteVirtualTable";
import { applyThemeToRoot, resolveTheme } from "../lib/themeClasses";
import { useThemeStore } from "../store/themeStore";
import { StatusBlockQuickActions } from "../components/headerModules/headerStatus/StatusBlockQuickActions";

function decodeLatin1(bytes: Uint8Array): string {
	let out = "";
	for (let i = 0; i < bytes.length; i += 1) {
		out += String.fromCharCode(bytes[i] ?? 0);
	}
	return out;
}

function decodeCp1251String(bytes: Uint8Array): string {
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
		else if (b >= 0xc0 && b <= 0xff) {
			out += String.fromCharCode(0x0410 + (b - 0xc0));
		} else {
			out += String.fromCharCode(b);
		}
	}
	return out;
}

describe("H-33 Native Cyrillic A4 PDF Exporter & CSS Scale/Density Contracts", () => {
	it("builds valid multi-page %PDF-1.4 with CP1251 Cyrillic, /ToUnicode, and pagination", () => {
		const manyRows = Array.from({ length: 48 }, (_, idx) => ({
			cells: [
				`Услуга стоматологическая №${idx + 1} (Терапия)`,
				`${idx + 2} виз.`,
				`${(idx + 1) * 4500},00 руб.`,
			],
		}));

		const bytes = buildFinancialReportPdfBytes({
			title: "Управленческий отчет клиники «Денте»",
			subtitle: "Финансовая динамика",
			clinicName: "ООО Стоматология Профи",
			periodLabel: "Декабрь 2026",
			generatedAtLabel: "13.12.2026 12:00",
			kpis: [
				{ label: "Выручка кассы", value: "1 250 000 руб." },
				{ label: "Чистая прибыль", value: "420 500 руб." },
			],
			columns: [
				{ label: "Статья", x: 40, align: "left", maxChars: 42 },
				{ label: "Объем", x: 395, align: "right", maxChars: 20 },
				{ label: "Сумма", x: 555, align: "right", maxChars: 20 },
			],
			rows: [...manyRows, { cells: ["Итого по отчету", "48 поз.", "1 250 000,00 руб."], isTotal: true }],
			footerNote: "Сформировано автоматически без округления копеек.",
			filename: "test-multipage.pdf",
		});

		assert.ok(bytes.length > 2500, "Multi-page PDF should be non-trivial size");
		const ascii = decodeLatin1(bytes);
		const cp1251 = decodeCp1251String(bytes);

		assert.ok(ascii.startsWith("%PDF-1.4\n"), "Must start with %PDF-1.4 header");
		assert.ok(ascii.trimEnd().endsWith("%%EOF"), "Must end with %%EOF");
		assert.ok(ascii.includes("/Type /Pages /Kids ["), "Must declare /Pages tree");
		assert.ok(ascii.includes("/Count 2 >>"), `Expected 2 pages for 48 rows; got header slice`);
		assert.ok(ascii.includes("/ToUnicode 6 0 R"), "Must attach /ToUnicode CMap for Cyrillic copy-paste");
		assert.ok(ascii.includes("/Encoding 5 0 R"), "Must attach CP1251 /Differences encoding");
		assert.ok(cp1251.includes("Управленческий отчет клиники «Денте»"));
		assert.ok(cp1251.includes("Услуга стоматологическая №1 (Терапия)"));
		assert.ok(cp1251.includes("Итого по отчету"));
		assert.ok(cp1251.includes("Стр. 1 из 2"));
		assert.ok(cp1251.includes("Стр. 2 из 2"));
		assert.equal(cp1251.includes("NaN"), false);
		assert.equal(cp1251.includes("undefined"), false);
	});

	it("exports Analytics, Managerial P&L, and Payroll (doctors & assistants) PDFs without browser DOM", () => {
		const analytics = createEmptyAnalyticsState("month");
		const analyticsBytes = exportExecutiveAnalyticsPdf(analytics, "Клиника Тест");
		assert.ok(decodeLatin1(analyticsBytes).startsWith("%PDF-1.4"));
		assert.ok(decodeCp1251String(analyticsBytes).includes("Управленческая аналитика клиники"));

		const pnlBytes = exportManagerialPnlPdf(
			{
				period: { from: "2026-12-01", to: "2026-12-31" },
				clinicName: "Клиника Тест",
				grossRevenueRub: 950000,
				departmentRevenue: [
					{
						department: "therapy",
						titleRu: "Терапия",
						revenueRub: 550000,
						sharePct: 57.9,
						servicesCount: 42,
						averageBillRub: 13095,
						directCostsRub: 240000,
						marginRub: 310000,
						marginPct: 56.4,
					},
				],
				cashBoxRevenue: [],
				directLabCostRub: 65000,
				directMaterialsCostRub: 85000,
				directDoctorPieceRateRub: 280000,
				totalCogsRub: 430000,
				grossProfitRub: 520000,
				grossMarginPct: 54.7,
				adminStaffPayrollRub: 90000,
				statutoryExpenses: [
					{
						reasonId: 1,
						titleRu: "Аренда помещения",
						isLocked: false,
						amountRub: 120000,
						shareOfExpensesPct: 40,
						costNature: "opex",
					},
				],
				totalOpexRub: 210000,
				ebitdaRub: 310000,
				ebitdaMarginPct: 32.6,
				taxesRub: 45000,
				netProfitRub: 265000,
				netMarginPct: 27.9,
				isProfitable: true,
				totalExpensesRub: 685000,
				breakEven: {
					fixedCostsRub: 210000,
					variableCostsRub: 430000,
					contributionMarginRub: 520000,
					contributionMarginRatio: 0.547,
					breakEvenRevenueRub: 383912,
					breakEvenVisitsCount: 29,
					marginOfSafetyRub: 566088,
					marginOfSafetyPct: 59.6,
					isBreakEvenReached: true,
				},
				chairEconomics: {
					activeChairsCount: 3,
					totalOperatingHours: 480,
					totalOccupiedHours: 360,
					chairOccupancyRatePct: 75,
					costPerAvailableChairHourRub: 1427,
					costPerOccupiedChairHourRub: 1902,
					revenuePerChairRub: 316667,
					profitPerChairRub: 88333,
					chairs: [],
				},
			},
			"Декабрь 2026",
		);
		const pnlDecoded = decodeCp1251String(pnlBytes);
		assert.ok(decodeLatin1(pnlBytes).startsWith("%PDF-1.4"));
		assert.ok(pnlDecoded.includes("Отчет о прибылях и убытках (P&L)"));
		assert.ok(pnlDecoded.includes("Аренда помещения"));

		const doctorBytes = exportDoctorPayrollReportPdf(
			[
				{
					doctorId: "doc-1",
					doctorName: "Смирнов А.В.",
					specialty: "Терапевт",
					servicesRenderedRub: 400000,
					servicesRenderedKopecks: 40_000_000,
					materialsCostRub: 20000,
					materialsCostKopecks: 2_000_000,
					labCostRub: 0,
					labCostKopecks: 0,
					netRevenueRub: 380000,
					netRevenueKopecks: 38_000_000,
					commissionPercent: 30,
					payoutRub: 114000,
					payoutKopecks: 11_400_000,
					appointmentsCompleted: 22,
				},
			],
			[],
			"doctors",
			"Декабрь 2026",
		);
		const docDecoded = decodeCp1251String(doctorBytes);
		assert.ok(docDecoded.includes("Расчетная ведомость ФОТ врачей"));
		assert.ok(docDecoded.includes("Смирнов А.В."));
	});

	it("supports 150% xx-large font scale, --dente-font-scale, StatusBlockQuickActions A+++, and .dente-table", () => {
		const resolved = resolveTheme("light", false, { a11yFontSize: "xx-large" });
		assert.equal(resolved.a11yFontSize, "xx-large");

		const styleMap = new Map<string, string>();
		const classSet = new Set<string>();
		const dataset: Record<string, string | undefined> = {};
		const mockRoot = {
			dataset,
			style: {
				colorScheme: "",
				setProperty: (k: string, v: string) => {
					styleMap.set(k, v);
				},
				removeProperty: (k: string) => {
					styleMap.delete(k);
				},
			},
			classList: {
				toggle: (cls: string, force?: boolean) => {
					if (force) classSet.add(cls);
					else classSet.delete(cls);
					return Boolean(force);
				},
			},
		};
		applyThemeToRoot(mockRoot, resolved);
		assert.equal(mockRoot.dataset.a11yFont, "xx-large");
		assert.equal(styleMap.get("--dente-font-scale"), "1.5");

		useThemeStore.getState().setA11yFontSize("xx-large");
		assert.equal(useThemeStore.getState().a11yFontSize, "xx-large");
		const quickActionsHtml = renderToStaticMarkup(
			React.createElement(StatusBlockQuickActions, {
				onClose: () => {},
				onLockSession: () => {},
			}),
		);
		assert.ok(quickActionsHtml.includes("A+++"));
		assert.ok(quickActionsHtml.includes("150%"));
		useThemeStore.getState().setA11yFontSize("normal");

		const tableHtml = renderToStaticMarkup(
			React.createElement(DenteVirtualTable<{ id: string; name: string }>, {
				rows: [{ id: "1", name: "Осмотр" }],
				getRowKey: (r) => r.id,
				columns: [{ key: "name", header: "Услуга", render: (r) => r.name }],
			}),
		);
		assert.ok(tableHtml.includes("dente-table"), "DenteVirtualTable must carry .dente-table for compact density");
	});
});
