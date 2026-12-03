import React, { useState } from "react";
import { Bell, Bot, Send, Sparkles, UserCheck } from "lucide-react";
import { DenteButton } from "../../../ui";
import { BotConfigurationCard } from "./BotConfigurationCard";
import { DeliveryQueueMonitor } from "./DeliveryQueueMonitor";
import { NotificationTemplatesEditor } from "./NotificationTemplatesEditor";
import { StaffBindingCard } from "./StaffBindingCard";
import { TelegramBotStudioSection } from "../TelegramBotStudioSection";
import type {
	TelegramAccountStatus,
	TelegramBotStatus,
	TelegramMainTab,
} from "./types";

export interface TelegramHubViewProps {
	clinicId?: string | undefined;
	userId?: string | undefined;
	botStatus: TelegramBotStatus | null;
	isBotLoading: boolean;
	accountStatus: TelegramAccountStatus | null;
	isAccountLoading: boolean;
	loadBotStatus: () => Promise<void> | void;
	loadAccountStatus: () => Promise<void> | void;
	onBotStatusChange?: ((status: unknown) => void) | undefined;
}

export function TelegramHubView({
	clinicId,
	userId,
	botStatus,
	isBotLoading,
	accountStatus,
	isAccountLoading,
	loadBotStatus,
	loadAccountStatus,
	onBotStatusChange,
}: TelegramHubViewProps) {
	const [activeMainTab, setActiveMainTab] = useState<TelegramMainTab>("bot");

	return (
		<div className="telegram-hub-container" data-testid="telegram-integration-hub">
			<div className="tg-hub-main-tabs" role="tablist">
				<DenteButton
					type="button"
					variant={activeMainTab === "bot" ? "secondary" : "ghost"}
					size="sm"
					role="tab"
					aria-selected={activeMainTab === "bot"}
					className={`tg-hub-tab-btn ${activeMainTab === "bot" ? "active" : ""}`}
					onClick={() => setActiveMainTab("bot")}
					data-testid="tg-hub-tab-bot"
					leftIcon={<Bot size={18} />}
				>
					<span className="tg-tab-text-desktop">Бот Telegram</span>
					<span className="tg-tab-text-mobile">Бот</span>
					{botStatus?.configured && (
						<span className="w-2 h-2 rounded-full bg-emerald-500 ml-1" />
					)}
				</DenteButton>
				<DenteButton
					type="button"
					variant={activeMainTab === "account" ? "secondary" : "ghost"}
					size="sm"
					role="tab"
					aria-selected={activeMainTab === "account"}
					className={`tg-hub-tab-btn ${activeMainTab === "account" ? "active" : ""}`}
					onClick={() => setActiveMainTab("account")}
					data-testid="tg-hub-tab-account"
					leftIcon={<UserCheck size={18} />}
				>
					<span className="tg-tab-text-desktop">Личный аккаунт Telegram</span>
					<span className="tg-tab-text-mobile">Личный аккаунт</span>
					{accountStatus?.connected && (
						<span className="w-2 h-2 rounded-full bg-emerald-500 ml-1" />
					)}
				</DenteButton>
				<DenteButton
					type="button"
					variant={activeMainTab === "templates" ? "secondary" : "ghost"}
					size="sm"
					role="tab"
					aria-selected={activeMainTab === "templates"}
					className={`tg-hub-tab-btn ${activeMainTab === "templates" ? "active" : ""}`}
					onClick={() => setActiveMainTab("templates")}
					leftIcon={<Bell size={18} />}
				>
					<span className="tg-tab-text-desktop">Шаблоны</span>
					<span className="tg-tab-text-mobile">Шаблоны</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant={activeMainTab === "queue" ? "secondary" : "ghost"}
					size="sm"
					role="tab"
					aria-selected={activeMainTab === "queue"}
					className={`tg-hub-tab-btn ${activeMainTab === "queue" ? "active" : ""}`}
					onClick={() => setActiveMainTab("queue")}
					leftIcon={<Send size={18} />}
				>
					<span className="tg-tab-text-desktop">Очередь</span>
					<span className="tg-tab-text-mobile">Очередь</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant={activeMainTab === "studio" ? "secondary" : "ghost"}
					size="sm"
					role="tab"
					aria-selected={activeMainTab === "studio"}
					className={`tg-hub-tab-btn ${activeMainTab === "studio" ? "active" : ""}`}
					onClick={() => setActiveMainTab("studio")}
					data-testid="tg-hub-tab-studio"
					leftIcon={<Sparkles size={18} />}
				>
					<span className="tg-tab-text-desktop">Конструктор и симулятор</span>
					<span className="tg-tab-text-mobile">Студия</span>
				</DenteButton>
			</div>

			{activeMainTab === "studio" && (
				<TelegramBotStudioSection />
			)}

			{activeMainTab === "bot" && (
				<BotConfigurationCard
					clinicId={clinicId || ""}
					botStatus={botStatus}
					isBotLoading={isBotLoading}
					onRefreshStatus={loadBotStatus}
					onBotStatusChange={onBotStatusChange || (() => {})}
				/>
			)}

			{activeMainTab === "account" && (
				<StaffBindingCard
					clinicId={clinicId || ""}
					userId={userId || ""}
					accountStatus={accountStatus}
					isAccountLoading={isAccountLoading}
					onRefreshStatus={loadAccountStatus}
				/>
			)}

			{activeMainTab === "templates" && (
				<NotificationTemplatesEditor clinicId={clinicId || ""} />
			)}

			{activeMainTab === "queue" && (
				<DeliveryQueueMonitor clinicId={clinicId || ""} />
			)}
		</div>
	);
}
