import React, { useState, useRef, useEffect } from "react";
import { CalendarCheck, Eye, Lightbulb, MessageCircle, MoreHorizontal, Phone, Send } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { sanitizeTelHref } from "../../utils/inputSanitation";
import type { PatientRecallRecord, RecallContactStatus } from "./patientRecallEngine";

export interface RecallPatientRowCardActionsProps {
	readonly candidate: PatientRecallRecord;
	readonly isPrimaryCard?: boolean | undefined;
	readonly isScriptActive?: boolean | undefined;
	readonly onBook: (candidate: PatientRecallRecord) => void;
	readonly onToggleScript: (candidate: PatientRecallRecord) => void;
	readonly onTogglePreview?: ((candidate: PatientRecallRecord) => void) | undefined;
	readonly onWhatsApp: (candidate: PatientRecallRecord) => void;
	readonly onTelegram: (candidate: PatientRecallRecord) => void;
	readonly onCopySms: (candidate: PatientRecallRecord) => void;
	readonly onInviteCheckup?: ((candidate: PatientRecallRecord) => void) | undefined;
	readonly onStatusUpdate: (candidateId: string, status: RecallContactStatus) => void;
}

export const RecallPatientRowCardActions: React.FC<RecallPatientRowCardActionsProps> = ({
	candidate,
	isPrimaryCard = false,
	isScriptActive = false,
	onBook,
	onToggleScript,
	onTogglePreview,
	onWhatsApp,
	onTelegram,
	onCopySms,
	onInviteCheckup,
}) => {
	const [isMenuOpen, setIsMenuOpen] = useState(false);
	const menuRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!isMenuOpen) return;
		const handleClickOutside = (e: MouseEvent) => {
			if (menuRef.current && e.target instanceof Node && !menuRef.current.contains(e.target)) {
				setIsMenuOpen(false);
			}
		};
		document.addEventListener("mousedown", handleClickOutside);
		return () => document.removeEventListener("mousedown", handleClickOutside);
	}, [isMenuOpen]);

	const telHref = sanitizeTelHref(candidate.phone);
	const btnSecondary =
		"recall-action-btn border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] font-medium rounded-lg px-3.5 h-9 text-sm gap-2 inline-flex items-center justify-center shrink-0 shadow-2xs transition-colors";

	return (
		<div className="recall-patient-card__actions flex items-center gap-2 relative" role="group" aria-label="Действия вызова">
			<DenteButton
				type="button"
				variant={isPrimaryCard ? "primary" : "secondary"}
				size="sm"
				className={
					isPrimaryCard
						? "recall-action-btn--book-slot px-3.5 min-h-[44px] sm:min-h-[36px] sm:h-9 font-semibold"
						: "recall-action-btn recall-action-btn--book recall-action-btn--book-slot border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] px-3.5 min-h-[44px] sm:min-h-[36px]"
				}
				onClick={() => onBook(candidate)}
				data-testid={`recall-book-btn-${candidate.id}`}
				title="Запланировать осмотр"
				leftIcon={<CalendarCheck size={16} className="shrink-0" />}
			>
				Запланировать осмотр
			</DenteButton>

			{/* SECONDARY ACTION: ПОЗВОНИТЬ */}
			{telHref && (
				<a
					href={telHref}
					className={`${btnSecondary} recall-action-btn--phone`}
					data-testid={`recall-phone-btn-${candidate.id}`}
					title={`Позвонить: ${candidate.phone}`}
					style={{ textDecoration: "none" }}
				>
					<Phone size={15} className="shrink-0" />
					<span>Позвонить</span>
				</a>
			)}

			{/* КОМПАКТНОЕ МЕНЮ ДЕЙСТВИЙ (Снос частокола кнопок) */}
			<div className="relative inline-flex shrink-0" ref={menuRef}>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className={`recall-action-btn px-2 w-9 h-9 ${isScriptActive ? "border-[var(--primary)] text-[var(--primary-text)]" : ""}`}
					onClick={() => setIsMenuOpen((prev) => !prev)}
					data-testid={`recall-more-actions-btn-${candidate.id}`}
					title="Дополнительные каналы связи и действия"
					aria-label="Дополнительные каналы связи и действия"
					aria-expanded={isMenuOpen}
				>
					<MoreHorizontal size={16} />
				</DenteButton>

				<div
					className={`absolute right-0 bottom-full mb-1.5 z-50 min-w-[210px] rounded-xl border border-[var(--line)] bg-[var(--paper)] p-1.5 shadow-lg flex-col gap-1 text-sm animate-in fade-in zoom-in-95 duration-100 ${
						isMenuOpen ? "flex" : "hidden"
					}`}
					role="menu"
				>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						role="menuitem"
						fullWidth
						className="justify-start text-left px-3 py-2 font-normal"
						onClick={() => {
							setIsMenuOpen(false);
							onWhatsApp(candidate);
						}}
						data-testid={`recall-whatsapp-btn-${candidate.id}`}
						leftIcon={<MessageCircle size={15} className="text-[var(--success-ink,#10b981)] shrink-0" />}
					>
						WhatsApp сообщение
					</DenteButton>

					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						role="menuitem"
						fullWidth
						className="justify-start text-left px-3 py-2 font-normal"
						onClick={() => {
							setIsMenuOpen(false);
							onTelegram(candidate);
						}}
						data-testid={`recall-telegram-btn-${candidate.id}`}
						leftIcon={<Send size={15} className="text-[var(--info-ink,#0284c7)] shrink-0" />}
					>
						Telegram сообщение
					</DenteButton>

					{onInviteCheckup && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="menuitem"
							fullWidth
							className="justify-start text-left px-3 py-2 font-normal"
							onClick={() => {
								setIsMenuOpen(false);
								onInviteCheckup(candidate);
							}}
							data-testid={`recall-invite-checkup-btn-${candidate.id}`}
							leftIcon={<Send size={15} className="text-[var(--primary-text)] shrink-0" />}
						>
							Пригласить на осмотр
						</DenteButton>
					)}

					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						role="menuitem"
						fullWidth
						className="justify-start text-left px-3 py-2 font-normal"
						onClick={() => {
							setIsMenuOpen(false);
							onCopySms(candidate);
						}}
						data-testid={`recall-sms-btn-${candidate.id}`}
						leftIcon={<Send size={15} className="text-[var(--ink-muted)] shrink-0" />}
					>
						Скопировать СМС
					</DenteButton>

					<div className="h-px bg-[var(--line)] my-0.5" />

					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						role="menuitem"
						fullWidth
						className="justify-start text-left px-3 py-2 font-normal"
						onClick={() => {
							setIsMenuOpen(false);
							onToggleScript(candidate);
						}}
						data-testid={`recall-script-btn-${candidate.id}`}
						leftIcon={<Lightbulb size={15} className="text-[var(--warning-ink,#f59e0b)] shrink-0" />}
					>
						{isScriptActive ? "Скрыть скрипт" : "Речевой скрипт"}
					</DenteButton>

					{onTogglePreview && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="menuitem"
							fullWidth
							className="justify-start text-left px-3 py-2 font-normal"
							onClick={() => {
								setIsMenuOpen(false);
								onTogglePreview(candidate);
							}}
							data-testid={`recall-quick-preview-btn-${candidate.id}`}
							leftIcon={<Eye size={15} className="text-[var(--ink-muted)] shrink-0" />}
						>
							Быстрый просмотр
						</DenteButton>
					)}
				</div>
			</div>
		</div>
	);
};
