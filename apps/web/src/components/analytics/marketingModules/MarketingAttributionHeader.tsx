import React from "react";
import { Bot, DollarSign, Megaphone, Settings } from "lucide-react";
import { DenteSegmented } from "../../ui";

export interface MarketingAttributionHeaderProps {
	readonly activeSection: "attribution" | "romi" | "field_settings";
	readonly onSelectSection: (s: "attribution" | "romi" | "field_settings") => void;
}

export const MarketingAttributionHeader: React.FC<MarketingAttributionHeaderProps> = ({
	activeSection,
	onSelectSection,
}) => {
	return (
		<header className="flex flex-wrap items-center justify-between gap-3 p-3.5 sm:p-5 rounded-3xl bg-[var(--paper)] border border-[var(--line)] shadow-sm">
			<div className="space-y-1">
				<div className="flex items-center gap-2.5">
					<div className="p-2.5 rounded-2xl bg-[var(--primary)]/10 text-[var(--primary)]">
						<Megaphone size={22} />
					</div>
					<div>
						<h2 className="text-lg font-black text-[var(--ink)] m-0 flex items-center gap-2">
							Сквозная аналитика маркетинга и каналов записи
						</h2>
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Раздельный учет самозаписи, окупаемость рекламы ROMI и обязательность полей карты
						</p>
					</div>
				</div>
			</div>

			<DenteSegmented
				options={[
					{
						value: "attribution",
						label: "Онлайн",
						icon: <Bot className="w-3.5 h-3.5 text-[var(--primary)]" />,
						testId: "tab-online-vs-admin",
					},
					{
						value: "romi",
						label: "Окупаемость",
						icon: <DollarSign className="w-3.5 h-3.5 text-[var(--primary)]" />,
						testId: "tab-romi-table",
					},
					{
						value: "field_settings",
						label: "Поля карты",
						icon: <Settings className="w-3.5 h-3.5 text-[var(--primary)]" />,
						testId: "tab-field-requirements",
					},
				]}
				value={activeSection}
				onChange={onSelectSection}
				size="sm"
				className="max-w-full [&_[role=tab]]:max-sm:px-2 [&_[role=tab]]:max-sm:text-xs"
				ariaLabel="Сквозная аналитика маркетинга"
			/>
		</header>
	);
};
