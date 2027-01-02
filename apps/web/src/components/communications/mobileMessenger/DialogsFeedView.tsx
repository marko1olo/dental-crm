import React from "react";
import { Calendar, MessageSquare, Search } from "lucide-react";
import { openSettingsSection } from "../../settings/settingsDeepLink";
import { DenteButton, DenteEmptyState, DenteInput } from "../../ui";
import { DialogItemRow } from "./DialogItemRow";
import type { ChannelFilter, MobilePatientDialogSummary } from "./types";

export interface DialogsFeedViewProps {
	isSearchOpen: boolean;
	setIsSearchOpen?: React.Dispatch<React.SetStateAction<boolean>> | undefined;
	onGoToSchedule?: (() => void) | undefined;
	searchQuery: string;
	setSearchQuery: (val: string) => void;
	channelFilter: ChannelFilter;
	setChannelFilter: (filter: ChannelFilter) => void;
	filteredDialogs: MobilePatientDialogSummary[];
	onSelectDialog: (dialog: MobilePatientDialogSummary) => void;
}

export const DialogsFeedView: React.FC<DialogsFeedViewProps> = ({
	isSearchOpen, setIsSearchOpen, onGoToSchedule, searchQuery, setSearchQuery, channelFilter,
	setChannelFilter, filteredDialogs, onSelectDialog,
}) => {
	const [visibleLimit, setVisibleLimit] = React.useState(5);
	const visibleDialogs = filteredDialogs.slice(0, visibleLimit);
	const remainingCount = Math.max(0, filteredDialogs.length - visibleDialogs.length);

	const showChannelFilters = filteredDialogs.length > 0 || Boolean(searchQuery) || channelFilter !== "all";
	const hasToolbarActions = Boolean(setIsSearchOpen) || Boolean(onGoToSchedule);

	return (
		<>
			{hasToolbarActions && (
				<div
					className={`grid gap-2 px-4 pt-2 pb-1 shrink-0 ${setIsSearchOpen && onGoToSchedule ? "grid-cols-2" : "grid-cols-1"}`}
					data-testid="mobile-dialogs-content-toolbar"
				>
					{setIsSearchOpen && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							fullWidth
							onClick={() => setIsSearchOpen((prev) => !prev)}
							aria-label="Поиск диалогов"
							aria-pressed={isSearchOpen}
							className="min-h-[44px] h-11 px-3 rounded-xl justify-center"
							data-testid="btn-mobile-messenger-search-toggle"
							leftIcon={<Search className="w-4 h-4 shrink-0 text-current" />}
						>
							Поиск
						</DenteButton>
					)}
					{onGoToSchedule && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							fullWidth
							onClick={onGoToSchedule}
							aria-label="Перейти в расписание"
							className="min-h-[44px] h-11 px-3 rounded-xl justify-center"
							data-testid="btn-mobile-messenger-schedule"
							leftIcon={<Calendar className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />}
						>
							Расписание
						</DenteButton>
					)}
				</div>
			)}

			{isSearchOpen && (
				<div className="mobile-search-bar animate-in fade-in">
					<DenteInput
						type="text"
						leftIcon={<Search className="w-4 h-4 shrink-0" />}
						placeholder="Поиск по пациенту, телефону или тексту"
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
						onClear={searchQuery ? () => setSearchQuery("") : undefined}
						autoFocus
					/>
				</div>
			)}

			{showChannelFilters && (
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
								variant="secondary"
								size="md"
								role="tab"
								aria-selected={isActive}
								className={`rounded-full shrink-0 border max-md:min-h-[44px] max-md:h-11 px-3.5 ${
									isActive
										? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold shadow-xs"
										: "border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
								}`}
								onClick={() => setChannelFilter(ch)}
							>
								{label}
							</DenteButton>
						);
					})}
				</div>
			)}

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
					<div className="my-4">
						<DenteEmptyState
							icon={<MessageSquare className="w-8 h-8 text-[var(--primary-text)]" strokeWidth={1.5} />}
							title={searchQuery || channelFilter !== "all" ? "Нет диалогов по фильтру" : "Диалогов пока нет"}
							description={
								searchQuery
									? "Попробуйте изменить поисковый запрос."
									: channelFilter !== "all"
										? "В выбранном канале пока нет сообщений."
										: "Подключите Telegram, WhatsApp или SMS в настройках клиники — обращения пациентов появятся на этом экране."
							}
						>
							{!searchQuery && channelFilter === "all" && (
								<div className="pt-2">
									<DenteButton
										type="button"
										variant="primary"
										size="md"
										className="min-h-[44px]"
										onClick={() => openSettingsSection("integrations")}
									>
										Подключить канал связи
									</DenteButton>
								</div>
							)}
						</DenteEmptyState>
					</div>
				)}
			</main>
		</>
	);
};
