import React from "react";
import { Search } from "lucide-react";
import { DenteInput, DenteSegmented } from "../../ui";
import type { ReminderChannel } from "../tomorrowRemindersEngine";

interface TomorrowRemindersFilterBarProps {
	searchQuery: string;
	setSearchQuery: (query: string) => void;
	selectedChannel: "all" | ReminderChannel;
	setSelectedChannel: (channel: "all" | ReminderChannel) => void;
}

export function TomorrowRemindersFilterBar({
	searchQuery,
	setSearchQuery,
	selectedChannel,
	setSelectedChannel,
}: TomorrowRemindersFilterBarProps) {
	const channels: Array<{ id: "all" | ReminderChannel; label: string }> = [
		{ id: "all", label: "Все каналы" },
		{ id: "whatsapp", label: "WhatsApp" },
		{ id: "telegram", label: "Telegram" },
		{ id: "sms", label: "SMS" },
	];

	return (
		<div className="p-3 sm:p-4 border-b border-[var(--line)] bg-[var(--paper)] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 shrink-0">
			<DenteInput
				value={searchQuery}
				onChange={(e) => setSearchQuery(e.target.value)}
				onClear={() => setSearchQuery("")}
				leftIcon={<Search />}
				placeholder="Поиск по пациенту, телефону, врачу..."
				containerClassName="w-full sm:w-72"
			/>

			<DenteSegmented<"all" | ReminderChannel>
				size="sm"
				ariaLabel="Фильтр по каналам"
				value={selectedChannel}
				onChange={setSelectedChannel}
				className="w-full sm:w-auto max-w-full overflow-x-auto max-md:[&_[role=tablist]]:w-full max-md:[&_[role=tab]]:flex-1 max-md:[&_[role=tab]]:min-h-[44px] max-md:[&_[role=tab]]:h-11 max-md:[&_[role=tab]]:px-1.5"
				options={channels.map((ch) => ({ value: ch.id, label: ch.label }))}
			/>
		</div>
	);
}
