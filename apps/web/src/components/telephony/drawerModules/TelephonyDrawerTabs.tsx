import { ListOrdered, PhoneCall } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/DenteButton";

export interface TelephonyDrawerTabsProps {
	activeTab: "call" | "journal";
	onSelectTab: (tab: "call" | "journal") => void;
}

export function TelephonyDrawerTabs({ activeTab, onSelectTab }: TelephonyDrawerTabsProps) {
	return (
		<div className="grid grid-cols-2 p-1.5 bg-[var(--paper-soft)] border-b border-[var(--line)] gap-1 shrink-0" role="tablist" aria-label="Вкладки телефонии">
			<DenteButton
				variant={activeTab === "call" ? "secondary" : "ghost"}
				size="sm"
				type="button"
				role="tab"
				aria-selected={activeTab === "call"}
				onClick={() => onSelectTab("call")}
				className={`min-h-[34px] max-md:min-h-[44px] text-xs font-bold ${
					activeTab === "call" ? "bg-[var(--paper-strong)] text-[var(--ink)] shadow-xs border-[var(--line)]" : "text-[var(--muted)] hover:text-[var(--ink)]"
				}`}
				data-testid="telephony-tab-call"
			>
				<PhoneCall size={13} className="text-[var(--primary-text)]" />
				<span>Текущий вызов</span>
			</DenteButton>
			<DenteButton
				variant={activeTab === "journal" ? "secondary" : "ghost"}
				size="sm"
				type="button"
				role="tab"
				aria-selected={activeTab === "journal"}
				onClick={() => onSelectTab("journal")}
				className={`min-h-[34px] max-md:min-h-[44px] text-xs font-bold ${
					activeTab === "journal" ? "bg-[var(--paper-strong)] text-[var(--ink)] shadow-xs border-[var(--line)]" : "text-[var(--muted)] hover:text-[var(--ink)]"
				}`}
				data-testid="telephony-tab-journal"
			>
				<ListOrdered size={13} />
				<span>Журнал вызовов</span>
			</DenteButton>
		</div>
	);
}
