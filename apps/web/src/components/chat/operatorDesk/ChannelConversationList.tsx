import React from "react";
import {
	Bot,
	MessageSquare,
	RefreshCw,
	Search,
	UserCheck,
	UserPlus,
	X,
} from "lucide-react";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore";
import { formatPatientInitials, formatPhoneDisplay, getAvatarColor } from "../../../store/telephonyStore";
import { DenteBadge } from "../../ui/DenteBadge";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";
import { DenteSegmented } from "../../ui/DenteSegmented";
import { getSourceBadgeInfo } from "./constants";
import {
	isConversationUnlinked,
	type BotChannel,
	type InboxConversation,
	type InboxStatusFilter,
} from "./types";

export interface ChannelConversationListProps {
	conversations: InboxConversation[];
	filteredConversations: InboxConversation[];
	selectedKey: string | null;
	isLoadingList: boolean;
	inboxError?: string | null | undefined;
	unlinkedCount?: number | undefined;
	channelFilter: "all" | BotChannel;
	statusFilter: InboxStatusFilter;
	searchQuery: string;
	isMobileThreadOpen: boolean;
	onSelectConversation: (key: string) => void;
	onRefresh: () => void;
	onSimulateIncoming?: () => void;
	onSetChannelFilter: (ch: "all" | BotChannel) => void;
	onSetStatusFilter: (status: InboxStatusFilter) => void;
	onSetSearchQuery: (query: string) => void;
}

export function ChannelConversationList({
	conversations,
	filteredConversations,
	selectedKey,
	isLoadingList,
	inboxError = null,
	unlinkedCount,
	channelFilter,
	statusFilter,
	searchQuery,
	isMobileThreadOpen,
	onSelectConversation,
	onRefresh,
	onSetChannelFilter,
	onSetStatusFilter,
	onSetSearchQuery,
}: ChannelConversationListProps) {
	const resolvedUnlinkedCount =
		unlinkedCount ?? conversations.filter((c) => isConversationUnlinked(c)).length;
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedClinicTz = resolveClinicTimeZone(clinicTimezone);

	return (
		<div
			className={`w-full md:w-[292px] 2xl:w-[312px] shrink-0 border-r border-[var(--line,#e2e8f0)] flex flex-col bg-[var(--paper-soft,#f8fafc)] ${
				isMobileThreadOpen ? "hidden md:flex" : "flex"
			}`}
		>
			{/* Top Header & Search */}
			<div className="p-2 sm:p-3 border-b border-[var(--line,#e2e8f0)] flex flex-col gap-1.5 sm:gap-2.5">
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-2 min-w-0">
						<div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
							<MessageSquare size={15} aria-hidden="true" />
						</div>
						<div className="min-w-0">
							<h3 className="font-bold text-sm leading-tight truncate">Пульт оператора</h3>
							<p className="hidden sm:block text-xs text-[var(--ink-muted)] truncate">TG, VK, WA, MAX в одном окне</p>
						</div>
					</div>
					<div className="flex items-center gap-1 shrink-0">
						<DenteButton
							variant="ghost"
							size="sm"
							type="button"
							onClick={onRefresh}
							className="text-[var(--ink-muted)]"
							title="Обновить список диалогов"
							aria-label="Обновить список диалогов"
							leftIcon={<RefreshCw size={14} className={`shrink-0 text-current ${isLoadingList ? "animate-spin" : ""}`} />}
						/>
					</div>
				</div>

				{/* Search input */}
				<DenteInput
					type="text"
					placeholder="Пациент или телефон"
					value={searchQuery}
					onChange={(e) => onSetSearchQuery(e.target.value)}
					className="dente-search-input"
					leftIcon={<Search className="w-4 h-4 shrink-0" />}
					rightSlot={
						searchQuery ? (
							<DenteButton
								variant="ghost"
								size="sm"
								type="button"
								onClick={() => onSetSearchQuery("")}
								className="dente-search-clear h-6 min-h-0 px-1"
								aria-label="Очистить поиск"
								leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
							/>
						) : undefined
					}
				/>

				{/* Channel Filter (Segmented Control) */}
				<DenteSegmented
					size="sm"
					fullWidth
					ariaLabel="Фильтр каналов диалогов"
					options={[
						{ value: "all", label: "Все" },
						{ value: "telegram", label: "TG" },
						{ value: "vk", label: "VK" },
						{ value: "whatsapp", label: "WA" },
						{ value: "max", label: "MAX" },
					]}
					value={channelFilter}
					onChange={onSetChannelFilter}
				/>

				{/* Status Sub-filter: All / Unlinked / Intercepted / Bot */}
				<div className="relative">
					<div className="flex items-center flex-nowrap md:flex-wrap overflow-x-auto no-scrollbar gap-1 max-md:pr-7">
					<DenteButton
						variant={statusFilter === "all" ? "secondary" : "ghost"}
						size="sm"
						type="button"
						onClick={() => onSetStatusFilter("all")}
						className="h-7 max-md:min-h-[44px] px-2 gap-1 text-xs whitespace-nowrap shrink-0"
						data-active={statusFilter === "all"}
					>
						<span>Все ({conversations.length})</span>
					</DenteButton>
					<DenteButton
						variant={statusFilter === "unlinked" ? "secondary" : "ghost"}
						size="sm"
						type="button"
						onClick={() => onSetStatusFilter("unlinked")}
						leftIcon={<UserPlus size={13} className="shrink-0" />}
						className="h-7 max-md:min-h-[44px] px-2 gap-1 text-xs whitespace-nowrap shrink-0"
						data-active={statusFilter === "unlinked"}
						data-testid="filter-status-unlinked"
					>
						<span>
							{resolvedUnlinkedCount > 0
								? `Без привязки (${resolvedUnlinkedCount})`
								: "Без привязки"}
						</span>
					</DenteButton>
					<DenteButton
						variant={statusFilter === "intercepted" ? "secondary" : "ghost"}
						size="sm"
						type="button"
						onClick={() => onSetStatusFilter("intercepted")}
						leftIcon={<UserCheck size={13} className="shrink-0" />}
						className="h-7 max-md:min-h-[44px] px-2 gap-1 text-xs whitespace-nowrap shrink-0"
						data-active={statusFilter === "intercepted"}
					>
						<span>Перехвачен</span>
					</DenteButton>
					<DenteButton
						variant={statusFilter === "bot" ? "secondary" : "ghost"}
						size="sm"
						type="button"
						onClick={() => onSetStatusFilter("bot")}
						title="Отвечает бот"
						leftIcon={<Bot size={13} className="shrink-0" />}
						className="h-7 max-md:min-h-[44px] px-2 gap-1 text-xs whitespace-nowrap shrink-0"
						data-active={statusFilter === "bot"}
					>
						<span>Бот</span>
					</DenteButton>
					</div>
					<div
						aria-hidden="true"
						className="md:hidden pointer-events-none absolute inset-y-0 right-0 w-7 bg-gradient-to-l from-[var(--paper-soft)] to-transparent"
					/>
				</div>
			</div>

			{inboxError && (
				<div
					className="px-3 py-2 border-b border-[var(--bad-fg)]/25 bg-[var(--bad-bg)] text-xs text-[var(--bad-fg)] flex items-center justify-between gap-2"
					role="alert"
					data-testid="inbox-list-error"
				>
					<span className="min-w-0 break-words">{inboxError}</span>
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						onClick={onRefresh}
						className="shrink-0 max-md:min-h-[44px]"
					>
						Повторить
					</DenteButton>
				</div>
			)}

			{/* Conversations Scroll Area */}
			<div className="flex-1 overflow-y-auto divide-y divide-[var(--line,#e2e8f0)]">
				{filteredConversations.length === 0 ? (
					<div className="p-8 text-center text-[var(--muted,#64748b)] flex flex-col items-center justify-center gap-2">
						<Bot size={32} className="text-slate-300 dark:text-slate-600" />
						<p className="text-xs m-0">
							{statusFilter === "unlinked"
								? "Все диалоги привязаны к картам пациентов."
								: "Диалогов не найдено"}
						</p>
					</div>
				) : (
					filteredConversations.map((conv) => {
						const isSelected = conv.key === selectedKey;
						const unlinked = isConversationUnlinked(conv);
						const sourceInfo = getSourceBadgeInfo(conv);
						const initials = formatPatientInitials(conv.patientName);
						const avatarCol = getAvatarColor(conv.patientName);

						return (
							<div
								key={conv.key}
								data-selected={isSelected ? "true" : "false"}
								className={`transition-colors border-l-4 ${
									isSelected
										? "bg-[var(--primary-soft)] border-l-[var(--primary)]"
										: "border-l-transparent hover:bg-[var(--paper)]"
								}`}
							>
								<DenteButton
									variant="ghost"
									size="md"
									type="button"
									multiline
									onClick={() => onSelectConversation(conv.key)}
									aria-current={isSelected ? "true" : undefined}
									className="w-full h-auto min-h-0 rounded-none justify-start text-left p-3 items-start gap-3"
									data-testid={`conv-item-${conv.key}`}
								>
								{/* Avatar with Channel Badge */}
								<div className="relative shrink-0">
									<div
										className="w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold shadow-xs"
										style={{ backgroundColor: avatarCol.bg }}
									>
										<span style={{ color: avatarCol.text }}>{initials}</span>
									</div>
									<span
										className="absolute -bottom-1 -right-1 px-1 py-0.2 rounded text-[8px] font-bold text-white shadow-xs border border-[var(--paper)]"
										style={{ backgroundColor: sourceInfo.color }}
										title={`Канал: ${sourceInfo.name}`}
									>
										{sourceInfo.badge}
									</span>
								</div>

								{/* Main Item Text */}
								<div className="flex-1 min-w-0">
									<div className="flex items-center justify-between gap-1 mb-0.5">
										<strong className="text-xs font-semibold truncate text-[var(--ink,#0f172a)]">
											{conv.patientName}
										</strong>
										<span className="text-[10px] text-[var(--muted,#64748b)] shrink-0">
											{(() => {
												const parsed = new Date(conv.lastMessageAt);
												return Number.isNaN(parsed.getTime())
													? ""
													: formatInClinicTz(parsed, resolvedClinicTz, "HH:mm");
											})()}
										</span>
									</div>

									{/* Phone, Unlinked Badge, and Intercept Pill */}
									<div className="flex items-center gap-1.5 mb-1 flex-wrap">
										{conv.phone && (
											<span className="text-[10px] font-mono text-[var(--muted,#64748b)]">
												{formatPhoneDisplay(conv.phone)}
											</span>
										)}
										{unlinked && (
											<span data-testid={`conv-unlinked-badge-${conv.key}`}>
												<DenteBadge tone="warning">
													Без привязки к карте
												</DenteBadge>
											</span>
										)}
										{conv.isIntercepted ? (
											<DenteBadge tone="info" icon={<UserCheck size={10} />}>
												Оператор
											</DenteBadge>
										) : (
											<DenteBadge tone="neutral" icon={<Bot size={10} />}>
												Бот
											</DenteBadge>
										)}
									</div>

									{/* Message Snippet */}
									<p className="text-[11px] text-[var(--muted,#64748b)] truncate">
										{conv.lastMessageDirection === "outbound" && (
											<span className="font-semibold mr-1">
												<span className="text-[var(--primary-text)]">Вы:</span>
											</span>
										)}
										{conv.lastMessage}
									</p>
								</div>
								</DenteButton>
							</div>
						);
					})
				)}
			</div>
		</div>
	);
}
