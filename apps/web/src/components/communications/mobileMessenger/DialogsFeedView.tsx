import React from "react";
import { MessageSquare, Search, X } from "lucide-react";
import { DenteButton } from "../../ui";
import { DialogItemRow } from "./DialogItemRow";
import type { ChannelFilter, MobilePatientDialogSummary } from "./types";

export interface DialogsFeedViewProps {
	isSearchOpen: boolean;
	searchQuery: string;
	setSearchQuery: (val: string) => void;
	channelFilter: ChannelFilter;
	setChannelFilter: (filter: ChannelFilter) => void;
	filteredDialogs: MobilePatientDialogSummary[];
	onSelectDialog: (dialog: MobilePatientDialogSummary) => void;
}

export const DialogsFeedView: React.FC<DialogsFeedViewProps> = ({
	isSearchOpen, searchQuery, setSearchQuery, channelFilter,
	setChannelFilter, filteredDialogs, onSelectDialog,
}) => {
	return (
		<>
			{isSearchOpen && (
				<div className="mobile-search-bar animate-in fade-in">
					<div className="mobile-search-input-wrap">
						<Search size={16} className="text-[var(--muted)]" />
						<input
							type="text" className="mobile-search-input"
							placeholder="Поиск по пациенту, телефону или тексту..."
							value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} autoFocus
						/>
						{searchQuery && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setSearchQuery("")}
								aria-label="Очистить поиск"
								className="!px-1.5"
							>
								<X className="w-4 h-4 shrink-0" />
							</DenteButton>
						)}
					</div>
				</div>
			)}

			<div className="mobile-channels-filter-strip" role="tablist" aria-label="Фильтр каналов">
				{(["all", "whatsapp", "telegram", "sms"] as const).map((ch) => {
					const isActive = channelFilter === ch;
					const label =
						ch === "all"
							? "Все каналы"
							: ch === "whatsapp"
								? "WhatsApp"
								: ch === "telegram"
									? "Telegram"
									: "SMS";
					return (
						<button
							key={ch}
							type="button"
							role="tab"
							aria-selected={isActive}
							className={`min-h-[44px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center justify-center transition-colors border cursor-pointer ${
								isActive
									? "bg-[var(--paper)] text-[var(--ink)] border-[var(--primary)] shadow-xs"
									: "bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)] border-[var(--line)]"
							}`}
							onClick={() => setChannelFilter(ch)}
						>
							{label}
						</button>
					);
				})}
			</div>

			<main className="mobile-dialogs-container">
				{filteredDialogs.length > 0 ? (
					<div className="mobile-dialogs-card">
						{filteredDialogs.map((dialog) => (
							<DialogItemRow key={dialog.patientId} dialog={dialog} onSelectDialog={onSelectDialog} />
						))}
					</div>
				) : (
					<div className="p-6 text-center text-[var(--muted)] bg-[var(--paper)] rounded-2xl border border-[var(--line)] my-4 space-y-2">
						<MessageSquare size={36} className="mx-auto text-[var(--primary)]/70" strokeWidth={1.5} />
						<div className="font-semibold text-[var(--ink)]">
							{searchQuery || channelFilter !== "all" ? "Нет диалогов по фильтру" : "Диалогов пока нет"}
						</div>
						<div className="text-xs text-[var(--ink-muted)]">
							{searchQuery
								? "Попробуйте изменить поисковый запрос."
								: channelFilter !== "all"
									? "В выбранном канале пока нет сообщений."
									: "Подключите Telegram или WhatsApp в настройках клиники, чтобы получать сообщения здесь."}
						</div>
						{!searchQuery && channelFilter === "all" && (
							<div className="pt-1">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => {
										window.location.hash = "settings/telegram";
									}}
								>
									Подключить каналы
								</DenteButton>
							</div>
						)}
					</div>
				)}
			</main>
		</>
	);
};
