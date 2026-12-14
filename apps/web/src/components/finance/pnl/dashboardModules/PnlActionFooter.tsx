import type React from "react";
import { Download, FileDown, PlusCircle, Printer, ShieldCheck } from "lucide-react";
import { escapeCsvCell, type ManagerialPnlReport } from "@dental/shared";
import { exportManagerialPnlPdf } from "../../shared/financialReportPdfExporter";
import { showToast } from "../../../GlobalToast";
import { DenteButton } from "../../../ui";

export interface PnlActionFooterProps {
	readonly report: ManagerialPnlReport | null;
	readonly onOpenQuickExpense: () => void;
	readonly periodLabel?: string | undefined;
}

export const PnlActionFooter: React.FC<PnlActionFooterProps> = ({
	report,
	onOpenQuickExpense,
	periodLabel,
}) => {
	const handlePrint = () => {
		if (typeof window !== "undefined") {
			window.print();
		}
	};

	const handleExportCsv = () => {
		if (!report || typeof document === "undefined") return;

		const rows: string[][] = [
			["Управленческий P&L отчет DENTE CRM", periodLabel || ""],
			["Период", `${report.period.from} — ${report.period.to}`],
			["Клиника", report.clinicName],
			[],
			["КЛЮЧЕВЫЕ ПОКАЗАТЕЛИ", "Сумма (₽)", "Доля / Примечание"],
			["Валовая выручка", String(report.grossRevenueRub), "100%"],
			["Себестоимость COGS", String(report.totalCogsRub), `ЗТЛ: ${report.directLabCostRub} ₽`],
			["Валовая прибыль", String(report.grossProfitRub), `Маржинальность: ${report.grossMarginPct}%`],
			["Расходы клиники OPEX", String(report.totalOpexRub), ""],
			["EBITDA", String(report.ebitdaRub), `Рентабельность: ${report.ebitdaMarginPct}%`],
			["Чистая прибыль Net", String(report.netProfitRub), `Рентабельность: ${report.netMarginPct}%`],
			[],
			["ВЫРУЧКА ПО ОТДЕЛЕНИЯМ", "Выручка (₽)", "Доля (%)", "Маржа (₽)"],
			...report.departmentRevenue.map((d) => [d.titleRu, String(d.revenueRub), `${d.sharePct}%`, String(d.marginRub)]),
			[],
			["РАСХОДЫ ПО СТАТЬЯМ", "Категория", "Сумма (₽)", "Доля (%)"],
			...report.statutoryExpenses.map((e) => [e.titleRu, e.costNature, String(e.amountRub), `${e.shareOfExpensesPct}%`]),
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
		exportManagerialPnlPdf(report, periodLabel);
	};

	return (
		<div className="pnl-footer">
			<div className="pnl-footer-meta">
				<div className="pnl-privacy-note" data-testid="financial-privacy-note">
					<ShieldCheck className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" aria-hidden="true" />
					<span>Защита персональных данных и врачебной тайны: финансовый учёт оперирует исключительно агрегированными кассовыми суммами.</span>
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

				<DenteButton
					type="button"
					variant="secondary"
					className="pnl-footer-btn-secondary"
					onClick={handleExportCsv}
					title="Экспортировать отчёт в CSV"
					leftIcon={<Download className="w-4 h-4 shrink-0" aria-hidden="true" />}
				>
					<span>Экспорт CSV</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					className="pnl-footer-btn-secondary"
					onClick={handleExportPdf}
					title="Скачать управленческий отчёт в PDF"
					data-testid="pnl-export-pdf-btn"
					leftIcon={<FileDown className="w-4 h-4 shrink-0" aria-hidden="true" />}
				>
					<span>Скачать PDF</span>
				</DenteButton>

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
	);
};
