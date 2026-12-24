import React from "react";
import {
	Bot,
	MessageSquare,
	RefreshCw,
	Search,
	UserCheck,
	X,
} from "lucide-react";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { useAppStore } from "../../../store/appStore";
import { formatPatientInitials, formatPhoneDisplay, getAvatarColor } from "../../../store/telephonyStore";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";
import { DenteSegmented } from "../../ui/DenteSegmented";
import { CHANNEL_CONFIGS, getSourceBadgeInfo } from "./constants";
import type { BotChannel, InboxConversation } from "./types";

export interface ChannelConversationListProps {
	conversations: InboxConversation[];
	filteredConversations: InboxConversation[];
	selectedKey: string | null;
	isLoadingList: boolean;
	channelFilter: "all" | BotChannel;
	statusFilter: "all" | "intercepted" | "bot";
	searchQuery: string;
	isMobileThreadOpen: boolean;
	onSelectConversation: (key: string) => void;
	onRefresh: () => void;
	onSimulateIncoming?: () => void;
	onSetChannelFilter: (ch: "all" | BotChannel) => void;
	onSetStatusFilter: (status: "all" | "intercepted" | "bot") => void;
	onSetSearchQuery: (query: string) => void;
}

export function ChannelConversationList({
	conversations,
	filteredConversations,
	selectedKey,
	isLoadingList,
	channelFilter,
	statusFilter,
	searchQuery,
	isMobileThreadOpen,
	onSelectConversation,
	onRefresh,
	onSimulateIncoming,
	onSetChannelFilter,
	onSetStatusFilter,
	onSetSearchQuery,
}: ChannelConversationListProps) {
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
			<div className="p-3 border-b border-[var(--line,#e2e8f0)] flex flex-col gap-2.5">
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-2 min-w-0">
						<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center font-bold shrink-0">
							<MessageSquare size={16} />
						</div>
						<div className="min-w-0">
							<h3 className="font-bold text-sm leading-tight truncate">Пульт оператора</h3>
							<p className="text-[11px] text-[var(--ink-muted)] truncate">TG, VK, WA, MAX в одном окне</p>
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

				{/* Status Sub-filter: All / Intercepted / Bot */}
				<div className="flex items-center flex-nowrap gap-1 overflow-x-auto pb-0">
					<DenteButton
						variant={statusFilter === "all" ? "secondary" : "ghost"}
						size="sm"
						type="button"
						onClick={() => onSetStatusFilter("all")}
						className="h-7 min-h-0 px-2 gap-1 text-xs shrink-0"
						data-active={statusFilter === "all"}
					>
						<span>Все ({conversations.length})</span>
					</DenteButton>
					<DenteButton
						variant={statusFilter === "intercepted" ? "secondary" : "ghost"}
						size="sm"
						type="button"
						onClick={() => onSetStatusFilter("intercepted")}
						leftIcon={<UserCheck size={13} className="shrink-0" />}
						className="h-7 min-h-0 px-2 gap-1 text-xs shrink-0"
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
						className="h-7 min-h-0 px-2 gap-1 text-xs shrink-0"
						data-active={statusFilter === "bot"}
					>
						<span>Бот</span>
					</DenteButton>
				</div>
			</div>

			{/* Conversations Scroll Area */}
			<div className="flex-1 overflow-y-auto divide-y divide-[var(--line,#e2e8f0)]">
				{filteredConversations.length === 0 ? (
					<div className="p-8 text-center text-[var(--muted,#64748b)] flex flex-col items-center justify-center gap-2">
						<Bot size={32} className="text-slate-300 dark:text-slate-600" />
						<p className="text-xs">Диалогов не найдено</p>
					</div>
				) : (
					filteredConversations.map((conv) => {
						const isSelected = conv.key === selectedKey;
						const sourceInfo = getSourceBadgeInfo(conv);
						const initials = formatPatientInitials(conv.patientName);
						const avatarCol = getAvatarColor(conv.patientName);

						return (
							<DenteButton
								key={conv.key}
								variant="ghost"
								size="md"
								type="button"
								onClick={() => onSelectConversation(conv.key)}
								className={`w-full h-auto min-h-0 rounded-none justify-start text-left p-3 items-start gap-3 ${
									isSelected
										? "bg-[var(--paper)] shadow-xs border-l-4 border-l-[var(--primary)]"
										: "hover:bg-[var(--paper-soft)]"
								}`}
								data-testid={`conv-item-${conv.key}`}
							>
								{/* Avatar with Channel Badge */}
								<div className="relative shrink-0">
									<div
										className="w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold shadow-xs"
										style={{ backgroundColor: avatarCol.bg, color: avatarCol.text }}
									>
										{initials}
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

									{/* Phone and Intercept Pill (source badge already shown on avatar) */}
									<div className="flex items-center gap-1.5 mb-1 flex-wrap">
										{conv.phone && (
											<span className="text-[10px] font-mono text-[var(--muted,#64748b)]">
												{formatPhoneDisplay(conv.phone)}
											</span>
										)}
										{conv.isIntercepted ? (
											<span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
												<UserCheck size={9} />
												<span>Оператор</span>
											</span>
										) : (
											<span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200">
												<Bot size={9} />
												<span>Бот</span>
											</span>
										)}
									</div>

									{/* Message Snippet */}
									<p className="text-[11px] text-[var(--muted,#64748b)] truncate">
										{conv.lastMessageDirection === "outbound" && (
											<span className="font-semibold text-[var(--primary)] mr-1">Вы:</span>
										)}
										{conv.lastMessage}
									</p>
								</div>
							</DenteButton>
						);
					})
				)}
			</div>
		</div>
	);
}
