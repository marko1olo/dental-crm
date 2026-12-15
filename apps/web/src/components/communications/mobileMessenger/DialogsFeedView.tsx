import React from "react";
import { MessageSquare, Search } from "lucide-react";
import { DenteButton, DenteInput } from "../../ui";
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
	const [visibleLimit, setVisibleLimit] = React.useState(5);
	const visibleDialogs = filteredDialogs.slice(0, visibleLimit);
	const remainingCount = Math.max(0, filteredDialogs.length - visibleDialogs.length);

	return (
		<>
			{isSearchOpen && (
				<div className="mobile-search-bar animate-in fade-in">
					<DenteInput
						type="text"
						leftIcon={<Search className="w-4 h-4 shrink-0" />}
						placeholder="Поиск по пациенту, телефону или тексту..."
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
						onClear={searchQuery ? () => setSearchQuery("") : undefined}
						autoFocus
					/>
				</div>
			)}

			<div className="mobile-channels-filter-strip" role="group" aria-label="Фильтр каналов">
				{(["all", "whatsapp", "telegram", "sms"] as const).map((ch) => {
					const isActive = channelFilter === ch;
					const label =
						ch === "all"
							? "Все"
							: ch === "whatsapp"
								? "WhatsApp"
								: ch === "telegram"
									? "Telegram"
									: "SMS";
					return (
						<DenteButton
							key={ch}
							type="button"
							variant={isActive ? "secondary" : "ghost"}
							size="sm"
							role="tab"
							aria-selected={isActive}
							className={`!rounded-full shrink-0 !border ${
								isActive
									? "!border-[var(--primary)] !bg-[var(--paper)] !text-[var(--ink)] shadow-xs"
									: "!border-[var(--line)] !bg-[var(--paper-soft)] !text-[var(--ink-muted)]"
							}`}
							onClick={() => setChannelFilter(ch)}
						>
							{label}
						</DenteButton>
					);
				})}
			</div>

			<main className="mobile-dialogs-container">
				{filteredDialogs.length > 0 ? (
					<>
						<div className="mobile-dialogs-card">
							{visibleDialogs.map((dialog) => (
								<DialogItemRow key={dialog.patientId} dialog={dialog} onSelectDialog={onSelectDialog} />
							))}
						</div>
						{remainingCount > 0 && (
							<div className="flex justify-center pt-1 pb-2">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => setVisibleLimit((prev) => prev + 10)}
								>
									Показать ещё ({remainingCount})
								</DenteButton>
							</div>
						)}
					</>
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
