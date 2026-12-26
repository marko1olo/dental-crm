/**
 * EgiszRemdModalNav.tsx — Statutory modal tab navigation bar.
 * Mandate 8b compliant (<= 120 lines). Apple HIG touch ergonomics.
 */

import React from "react";
import { Archive, FileCheck2, Key, Shield } from "lucide-react";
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
	activeTab,
	onSelectTab,
	scorePercent,
	isDoctorSigned,
}) => {
	const tabBtnClass = (active: boolean) =>
		active ? "border-[var(--primary)] bg-[var(--paper)] shadow-xs text-[var(--ink)]" : "";

	return (
		<nav className="egisz-tabs-nav max-md:!grid max-md:!grid-cols-4 max-md:w-full max-md:!px-2 md:flex md:flex-nowrap items-center gap-1 md:gap-1.5 px-2 md:px-5 py-0.5 border-b border-[var(--line)] bg-[var(--paper-soft)]/50">
			<DenteButton
				variant={activeTab === "signature" || activeTab === "signing" ? "secondary" : "ghost"}
				size="sm"
				data-testid="egisz-tab-signature"
				className={`max-md:w-full max-md:min-w-0 max-md:px-1 max-md:text-[11px] max-md:[&>span:first-child]:hidden ${tabBtnClass(activeTab === "signature" || activeTab === "signing")}`}
				onClick={() => onSelectTab("signature")}
				leftIcon={<Key className="w-4 h-4 hidden md:inline-flex" strokeWidth={1.75} />}
			>
				<span className="hidden md:inline">Подписание документа</span>
				<span className="md:hidden">ЭЦП</span>
				<span className="hidden md:inline-flex ml-1.5">
					<DenteBadge tone={isDoctorSigned ? "success" : "warning"}>
						{isDoctorSigned ? "Подписан" : "Не подписан"}
					</DenteBadge>
				</span>
			</DenteButton>

			<DenteButton
				variant={activeTab === "preflight" ? "secondary" : "ghost"}
				size="sm"
				data-testid="egisz-tab-preflight"
				className={`max-md:w-full max-md:min-w-0 max-md:px-1 max-md:text-[11px] max-md:[&>span:first-child]:hidden ${tabBtnClass(activeTab === "preflight")}`}
				onClick={() => onSelectTab("preflight")}
				leftIcon={<Shield className="w-4 h-4 hidden md:inline-flex" strokeWidth={1.75} />}
			>
				<span className="hidden md:inline">Проверка готовности</span>
				<span className="md:hidden">Статус</span>
				<span className="hidden md:inline-flex ml-1.5">
					<DenteBadge tone="neutral">{scorePercent}%</DenteBadge>
				</span>
			</DenteButton>

			<DenteButton
				variant={activeTab === "xml_preview" || activeTab === "xml" ? "secondary" : "ghost"}
				size="sm"
				data-testid="egisz-tab-xml_preview"
				className={`max-md:w-full max-md:min-w-0 max-md:px-1 max-md:text-[11px] max-md:[&>span:first-child]:hidden ${tabBtnClass(activeTab === "xml_preview" || activeTab === "xml")}`}
				onClick={() => onSelectTab("xml_preview")}
				leftIcon={<FileCheck2 className="w-4 h-4 hidden md:inline-flex" strokeWidth={1.75} />}
			>
				<span className="hidden md:inline">Экспорт и пакет</span>
				<span className="md:hidden">Пакет</span>
			</DenteButton>

			<DenteButton
				variant={activeTab === "journal" ? "secondary" : "ghost"}
				size="sm"
				data-testid="egisz-tab-journal"
				className={`max-md:w-full max-md:min-w-0 max-md:px-1 max-md:text-[11px] max-md:[&>span:first-child]:hidden ${tabBtnClass(activeTab === "journal")}`}
				onClick={() => onSelectTab("journal")}
				leftIcon={<Archive className="w-4 h-4 hidden md:inline-flex" strokeWidth={1.75} />}
			>
				<span className="hidden md:inline">Журнал отправки</span>
				<span className="md:hidden">Журнал</span>
			</DenteButton>
		</nav>
	);
};
