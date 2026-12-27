import React from "react";
import { Code2, FileText, Receipt } from "lucide-react";
import { DenteSegmented } from "../../ui";
import { formatMoney } from "./types";

export interface OneCExportHeaderProps {
	readonly patientName: string;
	readonly calculatedTotalRub: number;
	readonly activeSubTab: "items" | "xml" | "requisites";
	readonly setActiveSubTab: (t: "items" | "xml" | "requisites") => void;
	readonly itemsCount: number;
}

export const OneCExportHeader: React.FC<OneCExportHeaderProps> = ({
	patientName,
	calculatedTotalRub,
	activeSubTab,
	setActiveSubTab,
	itemsCount,
}) => {
	return (
		<div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)] text-xs">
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

			<div className="flex items-center gap-2 text-xs text-[var(--ink-muted)] flex-wrap">
				<span>Пациент: <strong className="text-[var(--ink)]">{patientName.trim() || "—"}</strong></span>
				<span aria-hidden="true">·</span>
				<span className="dente-money font-sans tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
					{formatMoney(calculatedTotalRub)}
				</span>
				<span className="hidden md:inline font-mono text-[11px]">· 1C_Enterprise_v2.09</span>
			</div>
		</div>
	);
};
