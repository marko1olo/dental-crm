import React from "react";
import { Code2, Database, FileText, Receipt, X } from "lucide-react";
import { DenteButton, DenteSegmented } from "../../ui";
import { formatMoney } from "./types";

export interface OneCExportHeaderProps {
	readonly patientName: string;
	readonly calculatedTotalRub: number;
	readonly activeSubTab: "items" | "xml" | "requisites";
	readonly setActiveSubTab: (t: "items" | "xml" | "requisites") => void;
	readonly itemsCount: number;
	readonly onClose: () => void;
}

export const OneCExportHeader: React.FC<OneCExportHeaderProps> = ({
	patientName,
	calculatedTotalRub,
	activeSubTab,
	setActiveSubTab,
	itemsCount,
	onClose,
}) => {
	return (
		<>
			<div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 bg-[var(--paper-soft,#f8fafc)] border-b border-[var(--border,#cbd5e1)] shrink-0">
				<div className="flex items-center gap-3 min-w-0 flex-1">
					<div className="p-2 rounded-xl bg-teal-500/15 text-teal-700 dark:text-teal-300 border border-teal-500/30 shrink-0">
						<Database size={20} className="text-teal-600 dark:text-teal-400" />
					</div>
					<div className="min-w-0 flex-1">
						<div className="flex items-center gap-2 flex-wrap">
							<h3 className="text-lg font-bold text-[var(--ink,#0f172a)] break-words m-0 leading-tight">
								1С:Предприятие 8.3 / Экспорт в CommerceML 2.09 и кассовые чеки
							</h3>
							<div className="flex items-center gap-1.5 shrink-0">
								<span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-teal-500/10 text-teal-800 dark:text-teal-200 border border-teal-500/25 font-bold whitespace-nowrap">
									CommerceML 2.09
								</span>
								<span className="text-[11px] font-sans px-2 py-0.5 rounded-full bg-cyan-500/10 text-cyan-800 dark:text-cyan-200 border border-cyan-500/25 font-bold whitespace-nowrap">
									Кассовый чек
								</span>
							</div>
						</div>
						<p className="text-xs text-[var(--muted,#64748b)] mt-0.5 flex items-center gap-1.5 flex-wrap">
							<span>Пациент:</span>
							<strong className="text-[var(--ink,#0f172a)] font-semibold">{patientName}</strong>
							<span>· Итого к выгрузке:</span>
							<strong className="text-emerald-600 dark:text-emerald-400 font-mono font-bold whitespace-nowrap">
								{formatMoney(calculatedTotalRub)}
							</strong>
						</p>
					</div>
				</div>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					className="!px-2 shrink-0"
					aria-label="Закрыть модальное окно"
				>
					<X className="w-4 h-4 shrink-0" />
				</DenteButton>
			</div>

			<div className="flex items-center justify-between gap-2 px-3 sm:px-6 py-2 border-b border-[var(--border,#cbd5e1)] bg-[var(--paper,#ffffff)] text-xs shrink-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden whitespace-nowrap">
				<DenteSegmented
					size="sm"
					value={activeSubTab}
					onChange={setActiveSubTab}
					ariaLabel="Разделы экспорта в 1С"
					options={[
						{
							value: "items",
							label: "Услуги",
							count: itemsCount,
							icon: <Receipt className="w-4 h-4 shrink-0" />,
						},
						{
							value: "xml",
							label: "XML",
							icon: <Code2 className="w-4 h-4 shrink-0" />,
						},
						{
							value: "requisites",
							label: "Реквизиты",
							icon: <FileText className="w-4 h-4 shrink-0" />,
						},
					]}
				/>

				<div className="text-[11px] text-[var(--muted,#64748b)] hidden md:flex items-center gap-1 font-mono shrink-0">
					<span>XML Schema:</span>
					<strong className="text-[var(--ink,#0f172a)] font-bold">1C_Enterprise_v2.09</strong>
				</div>
			</div>
		</>
	);
};
