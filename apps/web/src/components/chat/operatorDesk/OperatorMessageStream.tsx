import React from "react";
import {
	ArrowLeft,
	Bot,
	Calendar,
	RefreshCw,
	Sparkles,
	UserCheck,
	UserPlus,
} from "lucide-react";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore";
import { formatPatientInitials, formatPhoneDisplay, getAvatarColor } from "../../../store/telephonyStore";
import { DenteButton } from "../../ui/DenteButton";
import { getSourceBadgeInfo } from "./constants";
import { isConversationUnlinked, type ChatMessageItem, type InboxConversation } from "./types";

export interface OperatorMessageStreamProps {
	activeConv: InboxConversation;
	messages: ChatMessageItem[];
	isLoadingMessages: boolean;
	operatorName: string;
	messagesEndRef: React.RefObject<HTMLDivElement | null>;
	onCloseMobileThread: () => void;
	onOpenPatientCard?: ((patientId: string) => void) | undefined;
	onOpenQuickBooking: () => void;
	onOpenLinkPatient: () => void;
	onOpenContextDrawer?: (() => void) | undefined;
	onTakeover: () => void;
	onRelease: () => void;
}

export function OperatorMessageStream({
	activeConv,
	messages,
	isLoadingMessages,
	operatorName,
	messagesEndRef,
	onCloseMobileThread,
	onOpenPatientCard,
	onOpenQuickBooking,
	onOpenLinkPatient,
	onOpenContextDrawer,
	onTakeover,
	onRelease,
}: OperatorMessageStreamProps) {
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedClinicTz = resolveClinicTimeZone(clinicTimezone);
	const activeSourceInfo = getSourceBadgeInfo(activeConv);

	return (
		<>
			{/* Chat Top Header */}
			<div
				className="px-3 sm:px-3.5 py-2 sm:py-2.5 border-b border-[var(--line,#e2e8f0)] flex flex-wrap items-center justify-between gap-2 bg-[var(--paper-soft,#f8fafc)] shrink-0"
				data-testid="operator-peer-header"
			>
				<div className="flex items-center gap-2.5 min-w-0">
					{/* Back button on mobile */}
					<DenteButton
						variant="ghost"
						size="sm"
						type="button"
						onClick={onCloseMobileThread}
						className="md:hidden min-w-[44px] min-h-[44px] text-[var(--ink-muted)]"
						title="Назад к списку"
						aria-label="Назад к списку"
						leftIcon={<ArrowLeft className="w-4 h-4 shrink-0 text-current" />}
					/>

					{/* Patient avatar */}
					<div
						className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold shrink-0 shadow-xs"
						style={{
							backgroundColor: getAvatarColor(activeConv.patientName).bg,
						}}
					>
						<span style={{ color: getAvatarColor(activeConv.patientName).text }}>
							{formatPatientInitials(activeConv.patientName)}
						</span>
					</div>

					<div className="min-w-0">
						<div className="flex items-center gap-1.5 flex-wrap">
							<h4 className="font-bold text-sm text-[var(--ink,#0f172a)] leading-snug">
								{activeConv.patientName}
							</h4>
							<span
								className="px-2 py-0.5 rounded text-[10px] font-bold shadow-2xs border shrink-0"
								style={{
									backgroundColor: activeSourceInfo.bgColor,
									borderColor: activeSourceInfo.borderColor,
								}}
								title={`Источник: ${activeSourceInfo.name}`}
							>
								<span style={{ color: activeSourceInfo.color }}>
									{activeSourceInfo.badge}
								</span>
							</span>
						</div>
						{(activeConv.phone || (activeConv.patientId && onOpenPatientCard)) && (
							<div className="flex items-center gap-2 text-xs text-[var(--muted,#64748b)] flex-wrap mt-0.5">
								{activeConv.phone && (
									<span className="whitespace-nowrap shrink-0 font-mono tabular-nums">{formatPhoneDisplay(activeConv.phone)}</span>
								)}
								{activeConv.patientId && onOpenPatientCard && (
									<DenteButton
										variant="ghost"
										size="sm"
										type="button"
										onClick={() => onOpenPatientCard(activeConv.patientId || "")}
										className="text-xs hover:underline h-6 min-h-0 px-1.5"
									>
										<span className="text-[var(--primary-text)] font-medium">Карточка</span>
									</DenteButton>
								)}
							</div>
						)}
					</div>
				</div>

				{/* Action Buttons: Запись на приём / Привязать к карте / Перехватить диалог */}
				<div className="flex items-center gap-1.5 shrink-0 flex-wrap">
					{/* Быстрая запись на приём (вторичное действие; главное — «Отправить») */}
					<DenteButton
						variant="secondary"
						size="md"
						type="button"
						onClick={onOpenQuickBooking}
						leftIcon={<Calendar size={15} className="text-[var(--primary-text)]" />}
						className="shrink-0 max-md:min-h-[44px]"
						title="Записать пациента на приём"
						data-testid="quick-book-chat-btn"
					>
						<span className="hidden 2xl:inline">Записать на приём</span>
						<span className="hidden sm:inline 2xl:hidden">Записать</span>
						<span className="sm:hidden text-[11px]">Запись</span>
					</DenteButton>

					{onOpenContextDrawer && (
						<DenteButton
							variant="secondary"
							size="sm"
							type="button"
							onClick={onOpenContextDrawer}
							className="xl:hidden shrink-0 max-md:min-h-[44px]"
							data-testid="open-chat-context-drawer-btn"
						>
							Контекст
						</DenteButton>
					)}
					{/* Перехват диалога */}
					{activeConv.isIntercepted ? (
						<DenteButton
							variant="secondary"
							size="md"
							type="button"
							onClick={onRelease}
							leftIcon={<Bot size={15} />}
							className="border-[var(--primary)]/30 bg-[var(--primary-soft)] text-[var(--primary-text)] shrink-0"
							title="Возобновить автоматические ответы бота для этого чата"
							data-testid="release-chat-btn"
						>
							<span className="hidden sm:inline">Вернуть боту</span>
							<span className="sm:hidden text-[11px]">Боту</span>
						</DenteButton>
					) : (
						<DenteButton
							variant="secondary"
							size="md"
							type="button"
							onClick={onTakeover}
							leftIcon={<UserCheck size={15} />}
							className="shrink-0"
							title="Поставить автоответчик бота на паузу и вести диалог лично"
							data-testid="takeover-chat-btn"
						>
							<span className="hidden sm:inline">Перехватить</span>
							<span className="sm:hidden text-[11px]">Ручной</span>
						</DenteButton>
					)}
				</div>
			</div>

			{/* Unlinked Contact Banner (RT-6 anti-phantom triage) */}
			{isConversationUnlinked(activeConv) && (
				<div
					className="px-3 sm:px-3.5 py-2 bg-[var(--paper)] border-b border-[var(--line)] border-l-4 border-l-[var(--warn-fg)] text-[var(--ink)] text-xs flex flex-wrap items-center justify-between gap-2 shrink-0 max-md:static"
					data-testid="chat-unlinked-banner"
				>
					<div className="flex items-center gap-2 min-w-0 flex-1">
						<UserPlus size={14} className="shrink-0 text-[var(--warn-fg)]" aria-hidden="true" />
						<span className="leading-tight">
							Диалог без привязки к карте. Выберите карту пациента или создайте новую.
						</span>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						onClick={onOpenLinkPatient}
						className="shrink-0 max-md:min-h-[44px]"
						data-testid="banner-link-patient-btn"
					>
						Привязать к карте
					</DenteButton>
				</div>
			)}

			{/* Intercept Banner Notice */}
			{activeConv.isIntercepted && (
				<div className="px-3.5 py-2 bg-[var(--paper)] border-b border-[var(--line)] border-l-4 border-l-[var(--warn-fg)] text-[var(--ink)] text-xs flex flex-wrap sm:flex-nowrap items-center justify-between gap-1.5 shrink-0">
					<div className="flex items-center gap-2 min-w-0 flex-1">
						<UserCheck size={14} className="text-[var(--warn-fg)] shrink-0" />
						<span className="leading-tight">
							Диалог перехвачен оператором (<strong>{activeConv.interceptedBy || operatorName}</strong>). Автоответчик бота на паузе.
						</span>
					</div>
					<DenteButton
						variant="ghost"
						size="sm"
						type="button"
						onClick={onRelease}
						className="h-auto min-h-0 px-1 py-0 text-xs font-bold underline shrink-0 ml-auto"
					>
						Возобновить бота
					</DenteButton>
				</div>
			)}

			{/* Messages Canvas */}
			<div
				className="flex-1 min-h-0 p-3 sm:p-4 overflow-y-auto space-y-2.5 bg-[var(--paper-subtle,#fbfcfd)]"
				data-testid="operator-messages-canvas"
			>
				{isLoadingMessages ? (
					<div className="h-full flex items-center justify-center text-xs text-[var(--muted,#64748b)]">
						<RefreshCw size={18} className="animate-spin text-[var(--primary)] mr-2" />
						<span>Загрузка сообщений...</span>
					</div>
				) : messages.length === 0 ? (
					<div className="h-full flex flex-col items-center justify-center text-center text-[var(--muted,#64748b)] gap-2">
						<Bot size={28} className="text-slate-300 dark:text-slate-600" />
						<p className="text-xs">В этом диалоге ещё нет сообщений</p>
					</div>
				) : (
					messages.map((m) => {
						const isOutbound = m.direction === "outbound";
						const isBot = m.sender === "bot";
						const isOperator = m.sender === "operator";

						return (
							<div
								key={m.id}
								data-testid={`operator-msg-${m.direction}`}
								className={`flex flex-col max-w-[85%] md:max-w-[70%] ${
									isOutbound ? "ml-auto items-end" : "mr-auto items-start"
								}`}
							>
								{/* Sender Label */}
								<div className="flex items-center gap-1.5 mb-1 px-1 text-[10px] text-[var(--muted,#64748b)]">
									{isBot ? (
										<span className="font-bold flex items-center gap-1">
											<span className="text-sky-600 dark:text-sky-400 flex items-center gap-1">
												<Bot size={11} aria-hidden="true" />
												<span>{m.senderName}</span>
											</span>
										</span>
									) : isOperator ? (
										<span className="font-bold flex items-center gap-1">
											<span className="text-[var(--primary-text)] flex items-center gap-1">
												<UserCheck size={11} aria-hidden="true" />
												<span>{m.senderName}</span>
											</span>
										</span>
									) : (
										<span className="font-semibold text-[var(--ink,#0f172a)]">
											{m.senderName}
										</span>
									)}
									<span>•</span>
									<span>
										{(() => {
											const parsed = new Date(m.createdAt);
											return Number.isNaN(parsed.getTime())
												? ""
												: formatInClinicTz(parsed, resolvedClinicTz, "HH:mm");
										})()}
									</span>
								</div>

								{/* Message Card Bubble */}
								<div
									className={`p-3 rounded-2xl text-xs leading-relaxed whitespace-pre-wrap break-words shadow-xs border ${
										!isOutbound
											? "bg-[var(--paper,#ffffff)] text-[var(--ink,#0f172a)] border-[var(--line,#e2e8f0)] rounded-tl-sm"
											: isBot
												? "bg-sky-50 dark:bg-sky-950/40 text-sky-950 dark:text-sky-100 border-sky-200 dark:border-sky-800 rounded-tr-sm"
												: "bg-[var(--primary)] text-white border border-[var(--primary-strong,var(--primary))] rounded-tr-sm"
									}`}
								>
									{m.text}

									{/* If bot executed an action */}
									{m.actionExecuted && (
										<div className="mt-2 pt-1.5 border-t border-sky-200/50 dark:border-sky-800/50 flex items-center gap-1 text-[10px] font-mono text-sky-700 dark:text-sky-300">
											<Sparkles size={10} />
											<span>Действие: {m.actionExecuted}</span>
										</div>
									)}
								</div>
							</div>
						);
					})
				)}
				<div ref={messagesEndRef} />
			</div>
		</>
	);
}
