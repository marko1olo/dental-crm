import type React from "react";
import { useState } from "react";
import { AlertTriangle, ChevronDown, Download, FileDown, PlusCircle, Printer, ShieldCheck } from "lucide-react";
import {
	escapeCsvCell,
	formatDateKeyInTimeZone,
	resolveValidIanaTimeZone,
	type ManagerialPnlReport,
	type WorldCurrencyCode,
} from "@dental/shared";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
	type FormatDisplayMoneyOptions,
} from "../../../../i18n/formatDisplayMoney";
import type { LedgerIntegrityReport } from "../../../../lib/managerialPnlApi";
import { useEffectiveClinicName } from "../../../../lib/effectiveClinicName";
import { exportManagerialPnlPdf } from "../../shared/financialReportPdfExporter";
import { showToast } from "../../../GlobalToast";
import { DenteButton, DentePopover } from "../../../ui";
import { formatPnlPercentOrDash } from "./pnlRevenueModel";

const COST_NATURE_LABELS_RU: Readonly<Record<ManagerialPnlReport["statutoryExpenses"][number]["costNature"], string>> = {
	direct_cogs: "Прямая себестоимость",
	opex: "Операционные расходы",
	taxes: "Налоги и сборы",
};

function formatRublesCsvRu(rub: number, options?: FormatDisplayMoneyOptions): string {
	return formatMajorDisplayMoney(rub, { ...options, trimWholeFraction: true });
}

const UUID_INLINE_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function formatRublesNoTrailingZero(kopecks: number, options?: FormatDisplayMoneyOptions): string {
	return formatMinorDisplayMoney(kopecks, { ...options, trimWholeFraction: true });
}

function formatDateRuInTz(value: unknown, timeZone: string): string | null {
	if (typeof value !== "string" && !(value instanceof Date)) return null;
	const parsed = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(parsed.getTime())) return null;
	const ymd = formatDateKeyInTimeZone(parsed, timeZone);
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
	return m ? `${m[3]}.${m[2]}.${m[1]}` : ymd;
}

export function formatReconciliationDiscrepancyMessage(
	discrepancy: LedgerIntegrityReport["discrepancies"][number],
	clinicTimezone?: string,
	moneyOptions?: FormatDisplayMoneyOptions,
): string {
	const tz = resolveValidIanaTimeZone(clinicTimezone);
	const details = discrepancy.details;
	const shiftNumber =
		details && typeof details.shiftNumber === "number" && Number.isFinite(details.shiftNumber)
			? details.shiftNumber
			: null;
	const openedDateRu = details ? formatDateRuInTz(details.openedAt, tz) : null;
	const cashBoxName =
		details && typeof details.cashBoxName === "string" && details.cashBoxName.trim().length > 0
			? details.cashBoxName.trim()
			: null;
	const expectedFormatted = formatRublesNoTrailingZero(discrepancy.expectedKopecks, moneyOptions);
	const actualFormatted = formatRublesNoTrailingZero(discrepancy.actualKopecks, moneyOptions);

	if (discrepancy.code === "CLOSED_SHIFT_MUTATED_AFTER_CLOSE") {
		const parts: string[] = [];
		if (shiftNumber !== null) parts.push(`№${shiftNumber}`);
		if (openedDateRu) parts.push(`от ${openedDateRu}`);
		const shiftTitle = parts.length > 0 ? `Закрытая смена ${parts.join(" ")}` : "Закрытая смена";
		const boxSuffix = cashBoxName ? ` (${cashBoxName})` : "";
		return `${shiftTitle}${boxSuffix}: баланс ${actualFormatted} не сходится с расчётом ${expectedFormatted}.`;
	}

	const cleaned = discrepancy.message
		.replace(UUID_INLINE_RE, "")
		.replace(/\s*\(\s*-?\d+\s*коп\.?\s*\)/gi, "")
		.replace(/\s+/g, " ")
		.trim();
	const deltaFormatted = formatRublesNoTrailingZero(Math.abs(discrepancy.deltaKopecks), moneyOptions);
	return cleaned
		? `${cleaned} Ожидалось ${expectedFormatted}, фактически ${actualFormatted} (расхождение ${deltaFormatted}).`
		: `Расхождение учёта: ожидалось ${expectedFormatted}, фактически ${actualFormatted} (разница ${deltaFormatted}).`;
}

export interface PnlActionFooterProps {
	readonly report: ManagerialPnlReport | null;
	readonly onOpenQuickExpense: () => void;
	readonly periodLabel?: string | undefined;
	readonly initialIntegrityReport?: LedgerIntegrityReport | null | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const PnlActionFooter: React.FC<PnlActionFooterProps> = ({
	report,
	onOpenQuickExpense,
	periodLabel,
	initialIntegrityReport = null,
	clinicTimezone,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts: FormatDisplayMoneyOptions = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
	};
	const [isExportOpen, setIsExportOpen] = useState(false);
	const effectiveClinicName = useEffectiveClinicName(report?.clinicName);
	const discrepancies = initialIntegrityReport?.discrepancies ?? [];
	const handlePrint = () => {
		if (typeof window !== "undefined") {
			window.print();
		}
	};

	const handleExportCsv = () => {
		if (!report || typeof document === "undefined") return;

		const rows: string[][] = [
			["Управленческий P&L отчёт DENTE CRM", periodLabel || ""],
			["Период", `${report.period.from} — ${report.period.to}`],
			...(effectiveClinicName ? [["Клиника", effectiveClinicName]] : []),
			[],
			["КЛЮЧЕВЫЕ ПОКАЗАТЕЛИ", "Сумма", "Доля / Примечание"],
			["Валовая выручка", formatRublesCsvRu(report.grossRevenueRub, moneyOpts), report.grossRevenueRub > 0 ? "100%" : "—"],
			["Себестоимость COGS", formatRublesCsvRu(report.totalCogsRub, moneyOpts), `ЗТЛ: ${formatRublesCsvRu(report.directLabCostRub, moneyOpts)}`],
			["Валовая прибыль", formatRublesCsvRu(report.grossProfitRub, moneyOpts), `Маржинальность: ${formatPnlPercentOrDash(report.grossMarginPct)}`],
			["Расходы клиники OPEX", formatRublesCsvRu(report.totalOpexRub, moneyOpts), ""],
			["EBITDA", formatRublesCsvRu(report.ebitdaRub, moneyOpts), `Рентабельность: ${formatPnlPercentOrDash(report.ebitdaMarginPct)}`],
			["Чистая прибыль Net", formatRublesCsvRu(report.netProfitRub, moneyOpts), `Рентабельность: ${formatPnlPercentOrDash(report.netMarginPct)}`],
			[],
			["ВЫРУЧКА ПО ОТДЕЛЕНИЯМ", "Выручка", "Доля (%)", "Маржа"],
			...report.departmentRevenue.map((d) => [d.titleRu, formatRublesCsvRu(d.revenueRub, moneyOpts), formatPnlPercentOrDash(d.sharePct), formatRublesCsvRu(d.marginRub, moneyOpts)]),
			[],
			["РАСХОДЫ ПО СТАТЬЯМ", "Категория", "Сумма", "Доля (%)"],
			...report.statutoryExpenses.map((e) => [e.titleRu, COST_NATURE_LABELS_RU[e.costNature], formatRublesCsvRu(e.amountRub, moneyOpts), formatPnlPercentOrDash(e.shareOfExpensesPct)]),
		];

		const csvContent = rows.map((r) => r.map((c) => escapeCsvCell(c)).join(";")).join("\r\n");
		const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
		const url = URL.createObjectURL(blob);
		const link = document.createElement("a");
		link.href = url;
		link.download = `pnl_report_${report.period.from}_${report.period.to}.csv`;
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
		URL.revokeObjectURL(url);
	};

	const handleExportPdf = () => {
		if (typeof document === "undefined") return;
		if (!report) {
			showToast("Данные отчёта ещё загружаются — попробуйте через пару секунд", "info");
			return;
		}
		exportManagerialPnlPdf({ ...report, clinicName: effectiveClinicName }, periodLabel);
	};

	return (
		<div className="pnl-footer flex-col gap-2">
			{discrepancies.length > 0 && (
				<div
					role="alert"
					data-testid="pnl-reconciliation-banner"
					className="w-full flex items-start gap-2 rounded-lg border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] px-3 py-2 text-xs text-[var(--bad-fg)]"
				>
					<AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
					<div className="flex flex-col gap-1 min-w-0">
						{discrepancies.map((d) => (
							<span key={`${d.code}-${d.entityId}`}>
								{formatReconciliationDiscrepancyMessage(d, clinicTimezone, moneyOpts)}
							</span>
						))}
					</div>
				</div>
			)}
			<div className="w-full flex items-center justify-between gap-3 flex-wrap">
				<div className="pnl-footer-meta">
					<div className="pnl-privacy-note" data-testid="financial-privacy-note">
						<ShieldCheck className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<span>Защита врачебной тайны: в отчёте только общие суммы без имён пациентов.</span>
					</div>
				</div>
				<div className="pnl-footer-actions">
					<DenteButton
						type="button"
						variant="secondary"
						className="pnl-footer-btn-secondary"
						onClick={handlePrint}
						title="Распечатать отчёт о прибылях и убытках"
						leftIcon={<Printer className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>Печать</span>
					</DenteButton>

					<DentePopover
						open={isExportOpen}
						onOpenChange={setIsExportOpen}
						side="top"
						align="end"
						widthPx={220}
						ariaLabel="Форматы экспорта отчёта"
						trigger={
							<DenteButton
								type="button"
								variant="secondary"
								className="pnl-footer-btn-secondary"
								data-testid="pnl-export-menu-btn"
								title="Выбрать формат экспорта отчёта"
								leftIcon={<Download className="w-4 h-4 shrink-0" aria-hidden="true" />}
								rightIcon={<ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							>
								<span>Экспорт</span>
							</DenteButton>
						}
					>
						<div className="flex flex-col gap-1">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								fullWidth
								className="justify-start"
								data-testid="pnl-export-csv-btn"
								onClick={() => {
									setIsExportOpen(false);
									handleExportCsv();
								}}
								leftIcon={<Download className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								<span>Экспорт CSV</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								fullWidth
								className="justify-start"
								data-testid="pnl-export-pdf-btn"
								onClick={() => {
									setIsExportOpen(false);
									handleExportPdf();
								}}
								leftIcon={<FileDown className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								<span>Скачать PDF</span>
							</DenteButton>
						</div>
					</DentePopover>

					<DenteButton
						type="button"
						variant="primary"
						className="pnl-footer-btn-primary"
						onClick={onOpenQuickExpense}
						title="Внести операционный расход"
						leftIcon={<PlusCircle className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>Внести расход</span>
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
