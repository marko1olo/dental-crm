import React, { useState } from "react";
import { Check, ClipboardList, Trash2 } from "lucide-react";
import { DenteButton } from "../../../ui";
import type { TargetSlotInfo, WaitlistCandidateItem, WaitlistCandidateScoring } from "../waitlistTypes";
import {
	generateWaitlistOfferMessage,
	openWhatsAppChat,
	openTelegramChat,
} from "../waitlistTypes";

export interface WaitlistCandidateCardProps {
	candidate: WaitlistCandidateItem;
	scoring: WaitlistCandidateScoring;
	targetSlot?: TargetSlotInfo | null | undefined;
	clinicName: string;
	copiedId: string | null;
	isDeleting?: boolean | undefined;
	onCopyOfferMessage: (candidate: WaitlistCandidateItem) => void;
	onBookCandidate: (candidate: WaitlistCandidateItem) => void;
	onAssignCandidate?: ((candidate: WaitlistCandidateItem) => void) | undefined;
	onDeleteCandidate?: ((candidate: WaitlistCandidateItem) => Promise<void> | void) | undefined;
}

export function WaitlistCandidateCard({
	candidate,
	scoring,
	targetSlot,
	clinicName,
	copiedId,
	isDeleting = false,
	onCopyOfferMessage,
	onBookCandidate,
	onAssignCandidate,
	onDeleteCandidate,
}: WaitlistCandidateCardProps) {
	const [confirmDelete, setConfirmDelete] = useState(false);
	const offerText = generateWaitlistOfferMessage({
		patientName: candidate.patientName,
		doctorName: targetSlot?.doctorName || candidate.preferredDoctorName,
		startsAt: targetSlot?.startsAt,
		clinicName,
	});

	const isUrgent = scoring.urgency === "acute_pain" || scoring.urgency === "urgent";

	return (
		<div className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] hover:border-[var(--primary)]/40 transition-all shadow-sm space-y-2.5">
			{/* Верхняя строка карточки: Пациент, Срочность и Рейтинг */}
			<div className="flex items-start justify-between gap-2">
				<div>
					<div className="font-semibold text-sm text-[var(--ink)]">
						{candidate.patientName}
					</div>
					<div className="text-xs text-[var(--text-muted,#64748b)] flex items-center gap-1.5 mt-0.5">
						<span>{candidate.patientPhone || "Без телефона"}</span>
						{candidate.preferredDoctorName && (
							<span>• Врач: {candidate.preferredDoctorName}</span>
						)}
					</div>
				</div>
				<div className="flex items-center gap-1.5 shrink-0">
					<span
						className="px-2 py-0.5 text-[11px] font-medium rounded-full"
						style={{
							backgroundColor: isUrgent ? "rgba(239, 68, 68, 0.12)" : "rgba(100, 116, 139, 0.1)",
							color: isUrgent ? "var(--danger, #ef4444)" : "var(--text-muted, #64748b)",
						}}
					>
						{scoring.urgencyLabel}
					</span>
					{targetSlot && (
						<span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-[var(--primary-soft,rgba(13,148,136,0.12))] text-[var(--primary-text)]">
							{scoring.score}%
						</span>
					)}
				</div>
			</div>

			{/* Причины соответствия / теги */}
			{scoring.matchReasons.length > 0 && (
				<div className="flex flex-wrap gap-1 text-[11px]">
					{scoring.matchReasons.map((reason, idx) => (
						<span
							key={idx}
							className="px-2 py-0.5 rounded bg-[var(--paper-subtle,#f1f5f9)] text-[var(--text-muted,#64748b)] inline-flex items-center gap-1"
						>
							<Check size={11} className="shrink-0 text-[var(--primary-text)]" />
							<span>{reason}</span>
						</span>
					))}
				</div>
			)}

			{candidate.notes && (
				<p className="text-xs text-[var(--text-muted,#64748b)] italic bg-[var(--paper-subtle,#f8fafc)] p-2 rounded-md">
					«{candidate.notes}»
				</p>
			)}

			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-2 border-t border-[var(--line)]/60">
				<div className="flex items-center gap-1.5 flex-wrap">
					{candidate.patientPhone ? (
						<>
							<DenteButton
								variant="secondary"
								size="sm"
								title="Написать в WhatsApp"
								onClick={() => {
									if (candidate.patientPhone) {
										openWhatsAppChat(candidate.patientPhone, offerText);
									}
								}}
							>
								WhatsApp
							</DenteButton>
							<DenteButton
								variant="secondary"
								size="sm"
								title="Написать в Telegram"
								onClick={() => {
									if (candidate.patientPhone) {
										openTelegramChat(candidate.patientPhone, offerText);
									}
								}}
							>
								Telegram
							</DenteButton>
						</>
					) : null}
					<DenteButton
						variant="secondary"
						size="sm"
						title="Скопировать вежливый текст предложения"
						onClick={() => onCopyOfferMessage(candidate)}
						leftIcon={copiedId === candidate.id ? <Check /> : <ClipboardList />}
					>
						{copiedId === candidate.id ? "Скопировано!" : "Текст"}
					</DenteButton>
					{onDeleteCandidate && !confirmDelete && (
						<DenteButton
							variant="destructive-ghost"
							size="sm"
							title="Убрать из листа ожидания"
							aria-label={`Убрать ${candidate.patientName} из листа ожидания`}
							disabled={isDeleting}
							data-testid={`btn-delete-waitlist-${candidate.id}`}
							onClick={() => setConfirmDelete(true)}
							leftIcon={<Trash2 size={13} />}
						>
							Убрать
						</DenteButton>
					)}
				</div>

				{confirmDelete && onDeleteCandidate ? (
					<div
						className="flex items-center gap-1.5 shrink-0"
						data-testid={`confirm-delete-waitlist-${candidate.id}`}
					>
						<DenteButton
							variant="secondary"
							size="sm"
							disabled={isDeleting}
							onClick={() => setConfirmDelete(false)}
						>
							Отмена
						</DenteButton>
						<DenteButton
							variant="destructive"
							size="sm"
							disabled={isDeleting}
							data-testid={`btn-confirm-delete-waitlist-${candidate.id}`}
							onClick={() => {
								void Promise.resolve(onDeleteCandidate(candidate)).then(() => {
									setConfirmDelete(false);
								});
							}}
						>
							{isDeleting ? "Удаляем" : "Удалить запись"}
						</DenteButton>
					</div>
				) : targetSlot ? (
					<DenteButton
						variant="secondary"
						size="sm"
						clinicalAutonomy
						onClick={() => onBookCandidate(candidate)}
						className="w-full sm:w-auto border-[var(--primary)]/40 text-[var(--primary-text)] hover:bg-[var(--primary-soft)] shrink-0"
					>
						Записать в окно →
					</DenteButton>
				) : (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onAssignCandidate?.(candidate)}
						className="w-full sm:w-auto text-[var(--primary-text)] hover:bg-[var(--primary-soft)] shrink-0"
					>
						Назначить
					</DenteButton>
				)}
			</div>
		</div>
	);
}
