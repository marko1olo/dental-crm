/**
 * EgiszRemdModalNav.tsx — Statutory modal tab navigation bar.
 * Mandate 8b compliant (<= 120 lines). Apple HIG touch ergonomics.
 */

import React from "react";
import { Archive, Code2, FileText, Key, Receipt, Shield } from "lucide-react";
import type { EgiszHubActiveDocType, EgiszHubModalTab } from "./modalTypes";
import { DenteBadge, DenteButton } from "../../ui";

export interface EgiszRemdModalNavProps {
	activeDocType: EgiszHubActiveDocType;
	activeTab: EgiszHubModalTab;
	onSelectTab: (tab: EgiszHubModalTab) => void;
	scorePercent: number;
	isDoctorSigned: boolean;
}

export const EgiszRemdModalNav: React.FC<EgiszRemdModalNavProps> = ({
	activeDocType,
	activeTab,
	onSelectTab,
	scorePercent,
	isDoctorSigned,
}) => {
	const tabBtnClass = (active: boolean) =>
		active ? "border-[var(--primary)] bg-[var(--paper)] shadow-xs text-[var(--ink)]" : "";

	return (
		<nav className="egisz-tabs-nav flex flex-wrap items-center gap-1.5 px-5 py-2 border-b border-[var(--line)] bg-[var(--paper-soft)]/50">
			{activeDocType === "cda_semd" ? (
				<DenteButton
					variant={activeTab === "clinical" ? "secondary" : "ghost"}
					size="sm"
					className={tabBtnClass(activeTab === "clinical")}
					onClick={() => onSelectTab("clinical")}
					leftIcon={<FileText className="w-4 h-4" strokeWidth={1.75} />}
				>
					<span className="hidden sm:inline">Медицинская карта приёма</span>
					<span className="sm:hidden">Медкарта</span>
				</DenteButton>
			) : (
				<DenteButton
					variant={activeTab === "tax_deduction" ? "secondary" : "ghost"}
					size="sm"
					className={tabBtnClass(activeTab === "tax_deduction")}
					onClick={() => onSelectTab("tax_deduction")}
					leftIcon={<Receipt className="w-4 h-4" strokeWidth={1.75} />}
				>
					<span className="hidden sm:inline">Справка для налогового вычета</span>
					<span className="sm:hidden">Справка ФНС</span>
				</DenteButton>
			)}

			<DenteButton
				variant={activeTab === "preflight" ? "secondary" : "ghost"}
				size="sm"
				className={tabBtnClass(activeTab === "preflight")}
				onClick={() => onSelectTab("preflight")}
				leftIcon={<Shield className="w-4 h-4" strokeWidth={1.75} />}
			>
				<span className="hidden sm:inline">Проверка готовности</span>
				<span className="sm:hidden">Готовность</span>
				<DenteBadge tone="neutral">{scorePercent}%</DenteBadge>
			</DenteButton>

			<DenteButton
				variant={activeTab === "signature" ? "secondary" : "ghost"}
				size="sm"
				className={tabBtnClass(activeTab === "signature")}
				onClick={() => onSelectTab("signature")}
				leftIcon={<Key className="w-4 h-4" strokeWidth={1.75} />}
			>
				<span className="hidden sm:inline">Подписание документа</span>
				<span className="sm:hidden">Подпись ЭЦП</span>
				<DenteBadge tone={isDoctorSigned ? "success" : "warning"}>
					{isDoctorSigned ? "Подписан" : "Не подписан"}
				</DenteBadge>
			</DenteButton>

			<DenteButton
				variant={activeTab === "xml_preview" ? "secondary" : "ghost"}
				size="sm"
				className={tabBtnClass(activeTab === "xml_preview")}
				onClick={() => onSelectTab("xml_preview")}
				leftIcon={<Code2 className="w-4 h-4" strokeWidth={1.75} />}
			>
				<span className="hidden sm:inline">Экспорт и статус</span>
				<span className="sm:hidden">Экспорт</span>
			</DenteButton>

			<DenteButton
				variant={activeTab === "journal" ? "secondary" : "ghost"}
				size="sm"
				className={tabBtnClass(activeTab === "journal")}
				onClick={() => onSelectTab("journal")}
				leftIcon={<Archive className="w-4 h-4" strokeWidth={1.75} />}
			>
				<span className="hidden sm:inline">Журнал отправки</span>
				<span className="sm:hidden">Журнал</span>
			</DenteButton>
		</nav>
	);
};
