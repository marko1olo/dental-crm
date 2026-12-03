import React from "react";
import { Search, ShieldCheck, X } from "lucide-react";
import { DenteButton } from "../../ui";
import { SETTING_CATEGORIES } from "./mobileSettingsTypes";

interface MobileSettingsTopHeaderProps {
	presetLabel: string;
	searchQuery: string;
	setSearchQuery: (val: string) => void;
	selectedCategory: string;
	setSelectedCategory: (val: string) => void;
}

export const MobileSettingsTopHeader: React.FC<MobileSettingsTopHeaderProps> = ({
	presetLabel,
	searchQuery,
	setSearchQuery,
	selectedCategory,
	setSelectedCategory,
}) => {
	return (
		<>
			<div className="px-4 pt-1.5 pb-0.5 flex flex-col gap-0.5">
				<div className="flex items-center justify-between gap-2 flex-wrap">
					<p className="text-xs font-semibold text-[var(--primary)] m-0">
						Конфигурация клиники
					</p>
					<span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--paper-soft)] text-[var(--primary)] border border-[var(--line)] max-w-full">
						<ShieldCheck size={12} className="shrink-0" />
						<span className="truncate">{presetLabel}</span>
					</span>
				</div>
				<h1 className="text-lg font-extrabold text-[var(--ink)] tracking-tight leading-tight m-0">
					Настройки
				</h1>
			</div>

			<div className="px-4 py-1">
				<div className="relative flex items-center">
					<Search size={14} className="pointer-events-none absolute left-3 text-[var(--muted)]" aria-hidden="true" />
					<input
						type="search"
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
						placeholder="Поиск по параметрам клиники..."
						className="w-full min-h-[44px] h-11 pl-9 pr-9 bg-[var(--paper-soft)] border border-[var(--line)] rounded-lg text-sm text-[var(--ink)] placeholder:text-[var(--muted)] focus:outline-none focus:border-[var(--primary)]"
						data-testid="input-mobile-settings-search"
					/>
					{searchQuery && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setSearchQuery("")}
							className="absolute right-1.5 min-h-[36px] h-9 w-9 p-0 rounded-full"
							aria-label="Очистить поиск"
						>
							<X size={14} />
						</DenteButton>
					)}
				</div>
			</div>

			<div className="px-4 pb-1.5">
				<div
					className="flex flex-wrap items-center gap-1.5"
					role="group"
					aria-label="Категории настроек"
				>
					{SETTING_CATEGORIES.map((cat) => (
						<DenteButton
							key={cat.id}
							type="button"
							variant={selectedCategory === cat.id ? "secondary" : "ghost"}
							size="sm"
							onClick={() => setSelectedCategory(cat.id)}
							className={`min-h-[44px] h-11 px-3.5 rounded-full border shrink-0 whitespace-nowrap text-xs font-medium ${
								selectedCategory === cat.id
									? "bg-[var(--teal-soft)] border-[var(--teal)] text-[var(--teal-dark)] font-semibold"
									: "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--muted)]"
							}`}
							data-active={selectedCategory === cat.id}
						>
							<span>{cat.label}</span>
						</DenteButton>
					))}
				</div>
			</div>
		</>
	);
};
