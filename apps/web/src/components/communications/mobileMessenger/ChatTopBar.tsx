import React from "react";
import { openSanitizedTelHref } from "../../../utils/inputSanitation";
import { sanitizeTelHref } from "@dental/shared";
import { ArrowLeft, CalendarCheck, Phone, Shield, Unlock, User, UserCheck } from "lucide-react";
import { formatPhoneDisplay, getAvatarColor, formatPatientInitials } from "../../../store/telephonyStore";
import { DenteButton } from "../../ui";
import type { ActivePatient, ChatChannel } from "./types";

export interface ChatTopBarProps {
	activePatient: ActivePatient;
	activeChannel: ChatChannel;
	isCurrentMobileIntercepted: boolean;
	chatLockNotice?: string | null | undefined;
	isChatLockedByMe?: boolean | undefined;
	onReleaseChatLock?: (() => void | Promise<void>) | undefined;
	onBack: () => void;
	onTakeover: () => void;
	onQuickBook?: (() => void) | undefined;
	onOpenPatientCard?: (() => void) | undefined;
}

export const ChatTopBar: React.FC<ChatTopBarProps> = ({
	activePatient,
	activeChannel,
	isCurrentMobileIntercepted,
	chatLockNotice,
	isChatLockedByMe,
	onReleaseChatLock,
	onBack,
	onTakeover,
	onQuickBook,
	onOpenPatientCard,
}) => {
	const telHref = sanitizeTelHref(activePatient.phone);
	return (
		<div className="mobile-chat-topbar">
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				className="mobile-chat-back-btn !border-0 !shadow-none"
				onClick={onBack}
				aria-label="Назад к списку диалогов"
				data-testid="btn-mobile-chat-back"
				leftIcon={<ArrowLeft className="w-5 h-5 shrink-0 text-current" />}
			/>

			<div
				className="mobile-chat-patient-header"
				onClick={() => {
					openSanitizedTelHref(activePatient.phone);
				}}
				title="Нажмите для вызова пациента"
			>
				<div
					className="w-9 h-9 rounded-full flex items-center justify-center font-bold text-xs text-white shrink-0 shadow-sm"
					style={{ background: getAvatarColor(activePatient.fullName).bg }}
				>
					{formatPatientInitials(activePatient.fullName)}
				</div>

				<div className="mobile-chat-patient-meta">
					<span className="mobile-chat-patient-name">{activePatient.fullName}</span>
					<span className="mobile-chat-patient-sub">
						<span
							className={`mobile-chat-channel-indicator ${
								activeChannel === "whatsapp"
									? "text-emerald-600 dark:text-emerald-400"
									: activeChannel === "telegram"
										? "text-sky-600 dark:text-sky-400"
										: "text-blue-600 dark:text-blue-400"
							}`}
						>
							{activeChannel.toUpperCase()}
						</span>
						<span>• {formatPhoneDisplay(activePatient.phone)}</span>
					</span>
					{chatLockNotice ? (
						<span className="text-[11px] text-[var(--primary-text)] truncate" data-testid="mobile-chat-lock-status">
							{chatLockNotice}
						</span>
					) : null}
				</div>
			</div>

			<div className="mobile-chat-top-actions">
				{onOpenPatientCard && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="mobile-touch-btn text-[var(--primary-text)]"
						onClick={onOpenPatientCard}
						aria-label="Открыть карту пациента"
						title="Открыть карту пациента"
						data-testid="btn-mobile-chat-patient-card"
						leftIcon={<User className="w-4 h-4 shrink-0 text-current" />}
					/>
				)}
				{onQuickBook && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="mobile-touch-btn text-[var(--teal-text)]"
						onClick={onQuickBook}
						aria-label="Записать на приём"
						title="Записать на приём"
						data-testid="btn-mobile-chat-quick-book"
						leftIcon={<CalendarCheck className="w-4 h-4 shrink-0 text-current" />}
					/>
				)}

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					className={`mobile-touch-btn ${isCurrentMobileIntercepted ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}
					onClick={onTakeover}
					aria-label="Перехватить диалог"
					title={isCurrentMobileIntercepted ? "Оператор на линии" : "Перехватить диалог у бота"}
					data-testid="btn-mobile-chat-takeover"
					leftIcon={isCurrentMobileIntercepted ? <Shield className="w-4 h-4 shrink-0 text-current" /> : <UserCheck className="w-4 h-4 shrink-0 text-current" />}
				/>

				{isChatLockedByMe && onReleaseChatLock ? (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="mobile-touch-btn text-[var(--ink-muted)]"
						onClick={() => void onReleaseChatLock()}
						aria-label="Освободить диалог"
						title="Освободить диалог"
						data-testid="btn-mobile-chat-unlock"
						leftIcon={<Unlock className="w-4 h-4 shrink-0 text-current" />}
					/>
				) : null}

				{/* Direct Phone Call Button */}
				{telHref && (
					<a
						href={telHref}
						className="mobile-touch-btn text-[var(--teal-text)]"
						aria-label="Позвонить пациенту"
						title="Позвонить"
					>
						<Phone size={18} />
					</a>
				)}
			</div>
		</div>
	);
};
