import React, { memo } from "react";
import {
	Calendar,
	Eye,
	FileText,
	Wallet,
	Zap,
} from "lucide-react";
import { DenteButton } from "../../../ui/DenteButton";
import type { TelegramCabinetTab } from "./types";

export interface CabinetBottomNavProps {
	readonly activeTab: TelegramCabinetTab;
	readonly onSelectTab: (tab: TelegramCabinetTab) => void;
	readonly toothComplaintsCount: number;
	readonly onTriggerHaptic?: (style?: "light" | "medium" | "heavy") => void;
}

export const CabinetBottomNav: React.FC<CabinetBottomNavProps> = memo(({
	activeTab,
	onSelectTab,
	toothComplaintsCount,
	onTriggerHaptic,
}) => {
	return (
		<nav className="tg-bottom-nav">
			<DenteButton
				variant="ghost"
				size="sm"
				className={`tg-nav-btn !px-1 !gap-0.5 !min-w-0 !h-full !text-[11px] ${activeTab === "teeth" ? "active" : ""}`}
				leftIcon={<Zap size={18} />}
				onClick={() => {
					onSelectTab("teeth");
					onTriggerHaptic?.("light");
				}}
			>
				<span>Зубы</span>
				{toothComplaintsCount > 0 && (
					<span className="tg-nav-badge">{toothComplaintsCount}</span>
				)}
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				className={`tg-nav-btn !px-1 !gap-0.5 !min-w-0 !h-full !text-[11px] ${activeTab === "appointments" || activeTab === "booking" ? "active" : ""}`}
				leftIcon={<Calendar size={18} />}
				onClick={() => {
					onSelectTab("appointments");
					onTriggerHaptic?.("light");
				}}
			>
				<span>Записи</span>
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				className={`tg-nav-btn !px-1 !gap-0.5 !min-w-0 !h-full !text-[11px] ${activeTab === "imaging" ? "active" : ""}`}
				leftIcon={<Eye size={18} />}
				onClick={() => {
					onSelectTab("imaging");
					onTriggerHaptic?.("light");
				}}
			>
				<span>Снимки</span>
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				className={`tg-nav-btn !px-1 !gap-0.5 !min-w-0 !h-full !text-[11px] ${activeTab === "tax" ? "active" : ""}`}
				leftIcon={<FileText size={18} />}
				onClick={() => {
					onSelectTab("tax");
					onTriggerHaptic?.("light");
				}}
			>
				<span>Налог 13%</span>
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				className={`tg-nav-btn !px-1 !gap-0.5 !min-w-0 !h-full !text-[11px] ${activeTab === "finance" ? "active" : ""}`}
				leftIcon={<Wallet size={18} />}
				onClick={() => {
					onSelectTab("finance");
					onTriggerHaptic?.("light");
				}}
			>
				<span>Финансы</span>
			</DenteButton>
		</nav>
	);
});

CabinetBottomNav.displayName = "CabinetBottomNav";
