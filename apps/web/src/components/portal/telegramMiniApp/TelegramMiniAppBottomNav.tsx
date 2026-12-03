/**
 * DENTE POCKET CLINIC — Telegram Mini App Fixed Bottom Navigation Bar
 */

import React from "react";
import { Activity, Calendar, ShieldCheck, Zap } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import type { TelegramTab } from "./TelegramMiniAppView";

export interface TelegramMiniAppBottomNavProps {
	activeTab: TelegramTab;
	complaintsCount: number;
	onSelectTab: (tab: TelegramTab) => void;
}

export const TelegramMiniAppBottomNav: React.FC<TelegramMiniAppBottomNavProps> = ({
	activeTab,
	complaintsCount,
	onSelectTab,
}) => (
	<nav className="tg-bottom-nav">
		<DenteButton
			variant="ghost"
			size="sm"
			className={`tg-nav-btn !px-1 !gap-0.5 !min-w-0 !h-full !text-[11px] ${activeTab === "odontogram" ? "active" : ""}`}
			leftIcon={<Zap size={20} />}
			onClick={() => onSelectTab("odontogram")}
		>
			<span>Зубная формула</span>
			{complaintsCount > 0 && <span className="tg-nav-badge">{complaintsCount}</span>}
		</DenteButton>

		<DenteButton
			variant="ghost"
			size="sm"
			className={`tg-nav-btn !px-1 !gap-0.5 !min-w-0 !h-full !text-[11px] ${activeTab === "booking" ? "active" : ""}`}
			leftIcon={<Calendar size={20} />}
			onClick={() => onSelectTab("booking")}
		>
			<span>Онлайн-запись</span>
		</DenteButton>

		<DenteButton
			variant="ghost"
			size="sm"
			className={`tg-nav-btn !px-1 !gap-0.5 !min-w-0 !h-full !text-[11px] ${activeTab === "emr" ? "active" : ""}`}
			leftIcon={<Activity size={20} />}
			onClick={() => onSelectTab("emr")}
		>
			<span>Моё здоровье</span>
		</DenteButton>

		<DenteButton
			variant="ghost"
			size="sm"
			className={`tg-nav-btn !px-1 !gap-0.5 !min-w-0 !h-full !text-[11px] ${activeTab === "cabinet" ? "active" : ""}`}
			leftIcon={<ShieldCheck size={20} />}
			onClick={() => onSelectTab("cabinet")}
		>
			<span>Кабинет</span>
		</DenteButton>
	</nav>
);
