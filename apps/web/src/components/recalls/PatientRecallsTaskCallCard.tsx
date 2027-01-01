import React, { useState, useRef, useEffect } from "react";
import { Calendar, Check, Lightbulb, MessageCircle, MoreHorizontal, Phone, Send } from "lucide-react";
import { CLINICAL_TASK_CALL_BY_TYPE, type ClinicalTaskCallType } from "@dental/shared";
import { DenteButton } from "../ui/DenteButton";
import { sanitizeTelHref } from "../../utils/inputSanitation";
import type { PatientRecallRecord, RecallContactStatus } from "./patientRecallEngine";

export interface PatientRecallsTaskCallCardProps {
	readonly candidate: PatientRecallRecord;
	readonly taskType: ClinicalTaskCallType;
	readonly isPrimaryCard?: boolean | undefined;
	readonly isScriptActive: boolean;
	readonly initialMenuOpen?: boolean | undefined;
	readonly onToggleScript: () => void;
	readonly onWhatsApp: (candidate: PatientRecallRecord) => void;
	readonly onTelegram: (candidate: PatientRecallRecord) => void;
	readonly onBook: (candidate: PatientRecallRecord) => void;
	readonly onStatusUpdate: (candidateId: string, status: RecallContactStatus) => void;
}

export const PatientRecallsTaskCallCard: React.FC<PatientRecallsTaskCallCardProps> = ({
	candidate,
	taskType,
	isPrimaryCard = false,
	isScriptActive,
	initialMenuOpen = false,
	onToggleScript,
	onWhatsApp,
	onTelegram,
	onBook,
	onStatusUpdate,
}) => {
	const [isMenuOpen, setIsMenuOpen] = useState(initialMenuOpen);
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

	const meta = CLINICAL_TASK_CALL_BY_TYPE[taskType];
	const telHref = sanitizeTelHref(candidate.phone);
	const btnSecondary =
		"recall-action-btn border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] font-medium rounded-lg px-3.5 h-9 min-h-[36px] max-md:h-11 max-md:min-h-[44px] text-sm gap-2 inline-flex items-center justify-center shrink-0 shadow-2xs transition-colors";

	return (
		<div
			className="recall-task-call-card"
			data-testid={`task-call-card-${candidate.id}`}
		>
			<div className="recall-task-call-card__info">
				<div className="recall-task-call-card__title-row">
					<span className="recall-task-call-card__name">{candidate.fullName}</span>
					{telHref ? (
						<a href={telHref} className="recall-task-call-card__phone-link">
							{candidate.phone}
						</a>
					) : candidate.phone?.trim() ? (
						<span className="recall-task-call-card__phone-link">
							{candidate.phone}
						</span>
					) : null}
					<span className="recall-badge recall-badge--task-type">
						{meta?.titleRu || "Сервисный звонок"}
					</span>
					{candidate.daysOverdue > 0 ? (
						<span className="recall-badge recall-badge--overdue">Просрочен на {candidate.daysOverdue} дн.</span>
					) : (
						<span className="recall-badge recall-badge--upcoming">Срок: {candidate.dueDate}</span>
					)}
				</div>
				<div className="recall-task-call-card__meta-row">
					{[
						candidate.attendingDoctorName ? `Врач: ${candidate.attendingDoctorName}` : "",
						candidate.lastVisitDate ? `Последний визит: ${candidate.lastVisitDate}` : "",
						candidate.clinicalNotes ? candidate.clinicalNotes.trim() : "",
					].filter(Boolean).join(" • ")}
				</div>
			</div>

			<div className="recall-task-call-card__actions flex items-center gap-2 relative">
				<DenteButton
					type="button"
					variant={isPrimaryCard ? "primary" : "secondary"}
					size="sm"
					className={
						isPrimaryCard
							? "px-3.5 min-h-[44px] sm:min-h-[36px] sm:h-9 font-semibold"
							: "recall-action-btn recall-action-btn--book border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] px-3.5"
					}
					onClick={() => onBook(candidate)}
					data-testid={`btn-call-book-${candidate.id}`}
					title="Записать на приём"
					leftIcon={<Calendar size={15} className="shrink-0" />}
				>
					Записать
				</DenteButton>

				{/* SECONDARY: ПОЗВОНИТЬ */}
				{telHref && (
					<a
						href={telHref}
						className={btnSecondary}
						style={{ textDecoration: "none" }}
						data-testid={`btn-call-phone-${candidate.id}`}
						title={`Позвонить: ${candidate.phone}`}
					>
						<Phone size={15} className="shrink-0" />
						<span>Позвонить</span>
					</a>
				)}

				{/* КОМПАКТНОЕ МЕНЮ ДЕЙСТВИЙ (WhatsApp, Telegram, Скрипт, Успех) */}
				<div className="relative inline-flex shrink-0" ref={menuRef}>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className={`recall-action-btn px-2 w-9 h-9 ${isScriptActive ? "border-[var(--primary)] text-[var(--primary-text)]" : ""}`}
						onClick={() => setIsMenuOpen((prev) => !prev)}
						data-testid={`btn-call-more-${candidate.id}`}
						title="Дополнительные каналы связи и статус"
						aria-label="Дополнительные каналы связи и статус"
						aria-expanded={isMenuOpen}
					>
						<MoreHorizontal size={16} />
					</DenteButton>

					{isMenuOpen && (
						<div
							className="absolute right-0 bottom-full mb-1.5 z-50 min-w-[210px] rounded-xl border border-[var(--line)] bg-[var(--paper)] p-1.5 shadow-lg flex flex-col gap-1 text-sm animate-in fade-in zoom-in-95 duration-100"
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
									void onWhatsApp(candidate);
								}}
								data-testid={`btn-call-wa-${candidate.id}`}
								leftIcon={<MessageCircle size={15} className="text-[var(--ok-fg)] shrink-0" />}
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
									void onTelegram(candidate);
								}}
								data-testid={`btn-call-tg-${candidate.id}`}
								leftIcon={<Send size={15} className="text-[var(--info-fg)] shrink-0" />}
							>
								Telegram сообщение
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
									onToggleScript();
								}}
								data-testid={`btn-call-script-${candidate.id}`}
								leftIcon={<Lightbulb size={15} className="text-[var(--warn-fg)] shrink-0" />}
							>
								{isScriptActive ? "Скрыть скрипт" : "Речевой скрипт"}
							</DenteButton>

							<div className="h-px bg-[var(--line)] my-0.5" />

							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								role="menuitem"
								fullWidth
								className="justify-start text-left px-3 py-2 font-medium text-[var(--ok-fg)]"
								onClick={() => {
									setIsMenuOpen(false);
									onStatusUpdate(candidate.id, "scheduled");
								}}
								data-testid={`btn-call-done-${candidate.id}`}
								leftIcon={<Check size={15} className="shrink-0" />}
							>
								Отметить успешный контакт
							</DenteButton>
						</div>
					)}
				</div>
			</div>
		</div>
	);
};
