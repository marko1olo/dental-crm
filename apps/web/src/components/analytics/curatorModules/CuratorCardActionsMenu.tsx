import React, { useEffect, useState } from "react";
import { sanitizeTelHref, type CuratorPatientQueueItem } from "@dental/shared";
import { CalendarPlus, MoreVertical, Phone, StickyNote, UserPlus } from "lucide-react";
import { DenteButton, DentePopover, DenteTextarea } from "../../ui";

export interface CuratorCardActionsMenuProps {
	readonly item: CuratorPatientQueueItem;
	readonly isOpenMenu: boolean;
	readonly isSoloDoctor?: boolean | undefined;
	readonly onToggleMenu: () => void;
	readonly onCloseMenu: () => void;
	readonly onOpenPatientCard?: ((patientId: string) => void) | undefined;
	readonly onBookAppointment?: ((item: CuratorPatientQueueItem) => void) | undefined;
	readonly onSaveNote?: ((item: CuratorPatientQueueItem, notes: string) => Promise<boolean> | boolean | void) | undefined;
	readonly onAssignCurator: (target: {
		patientId: string;
		patientName: string;
		planId: string;
		planTitle: string;
		currentCuratorId?: string | null | undefined;
	}) => void;
}

export const CuratorCardActionsMenu: React.FC<CuratorCardActionsMenuProps> = ({
	item,
	isOpenMenu,
	isSoloDoctor = false,
	onToggleMenu,
	onCloseMenu,
	onOpenPatientCard,
	onBookAppointment,
	onSaveNote,
	onAssignCurator,
}) => {
	const [isEditingNote, setIsEditingNote] = useState(false);
	const [noteDraft, setNoteDraft] = useState(item.notes ?? "");
	const [isSavingNote, setIsSavingNote] = useState(false);
	const telHref = sanitizeTelHref(item.patientPhone);

	useEffect(() => {
		if (!isOpenMenu) {
			setIsEditingNote(false);
			setNoteDraft(item.notes ?? "");
			setIsSavingNote(false);
		}
	}, [isOpenMenu, item.notes]);

	const resetAndClose = (closePopover: () => void) => {
		setIsEditingNote(false);
		setNoteDraft(item.notes ?? "");
		setIsSavingNote(false);
		closePopover();
		onCloseMenu();
	};

	const handleSubmitNote = async (closePopover: () => void) => {
		if (!onSaveNote || isSavingNote) return;
		setIsSavingNote(true);
		try {
			const outcome = await onSaveNote(item, noteDraft);
			if (outcome !== false) {
				setIsEditingNote(false);
				closePopover();
				onCloseMenu();
			}
		} finally {
			setIsSavingNote(false);
		}
	};

	return (
		<DentePopover
			open={isOpenMenu}
			onOpenChange={(nextOpen) => {
				if (nextOpen !== isOpenMenu) {
					if (nextOpen) onToggleMenu();
					else {
						setIsEditingNote(false);
						setNoteDraft(item.notes ?? "");
						onCloseMenu();
					}
				}
			}}
			align="end"
			side="top"
			widthPx={isEditingNote ? 272 : 220}
			trigger={
				<DenteButton
					variant="secondary"
					size="sm"
					clinicalAutonomy
					className="w-11 min-w-[44px] px-0"
					title="Дополнительные действия"
					aria-label="Дополнительные действия"
					leftIcon={<MoreVertical className="w-4 h-4" />}
				/>
			}
		>
			{(close) =>
				isEditingNote ? (
					<div className="flex flex-col gap-2 p-1" data-testid={`curator-note-editor-${item.treatmentPlanId}`}>
						<DenteTextarea
							id={`curator-note-input-${item.treatmentPlanId}`}
							label="Заметка следующего контакта"
							rows={3}
							maxLength={1000}
							value={noteDraft}
							onChange={(e) => setNoteDraft(e.target.value)}
							placeholder="Например: перезвонить во вторник после 15:00"
							className="text-xs resize-none"
							data-testid={`curator-note-input-${item.treatmentPlanId}`}
						/>
						<div className="flex items-center justify-end gap-2">
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={() => {
									setIsEditingNote(false);
									setNoteDraft(item.notes ?? "");
								}}
								clinicalAutonomy
							>
								Отмена
							</DenteButton>
							<DenteButton
								variant="primary"
								size="sm"
								onClick={() => {
									void handleSubmitNote(close);
								}}
								clinicalAutonomy
								data-testid={`curator-note-save-btn-${item.treatmentPlanId}`}
							>
								Сохранить заметку
							</DenteButton>
						</div>
					</div>
				) : (
					<div className="flex flex-col gap-1">
						{onBookAppointment && (
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={() => {
									resetAndClose(close);
									onBookAppointment(item);
								}}
								clinicalAutonomy
								className="w-full justify-start min-h-[44px]"
								data-testid={`curator-action-book-${item.treatmentPlanId}`}
								leftIcon={<CalendarPlus className="w-4 h-4 text-[var(--primary-text)]" />}
							>
								Записать на приём
							</DenteButton>
						)}
						{onSaveNote && (
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={() => {
									setNoteDraft(item.notes ?? "");
									setIsEditingNote(true);
								}}
								clinicalAutonomy
								className="w-full justify-start min-h-[44px]"
								data-testid={`curator-action-note-${item.treatmentPlanId}`}
								leftIcon={<StickyNote className="w-4 h-4 text-[var(--primary-text)]" />}
							>
								{item.notes?.trim() ? "Изменить заметку" : "Заметка контакта"}
							</DenteButton>
						)}
						{telHref && (
							<a
								href={telHref}
								className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--paper-soft)] rounded-lg min-h-[44px]"
								onClick={() => {
									resetAndClose(close);
								}}
							>
								<Phone className="w-4 h-4 text-[var(--primary-text)]" />
								<span>Позвонить</span>
							</a>
						)}
						{!isSoloDoctor ? (
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={() => {
									resetAndClose(close);
									onAssignCurator({
										patientId: item.patientId,
										patientName: item.patientFullName,
										planId: item.treatmentPlanId,
										planTitle: item.treatmentPlanTitle,
										currentCuratorId: item.curatorId,
									});
								}}
								clinicalAutonomy
								className="w-full justify-start min-h-[44px]"
								leftIcon={<UserPlus className="w-4 h-4 text-[var(--primary-text)]" />}
							>
								Сменить куратора
							</DenteButton>
						) : null}
						{onOpenPatientCard && (
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={() => {
									resetAndClose(close);
									onOpenPatientCard(item.patientId);
								}}
								clinicalAutonomy
								className="w-full justify-start min-h-[44px]"
							>
								Карта пациента
							</DenteButton>
						)}
					</div>
				)
			}
		</DentePopover>
	);
};
