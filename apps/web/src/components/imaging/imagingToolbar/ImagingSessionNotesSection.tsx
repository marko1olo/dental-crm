import React, { useState } from "react";
import { ClipboardList, Plus, RefreshCw } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";
import { DenteTextarea } from "../../ui/DenteTextarea.js";
import { IMAGING_QUICK_CHIPS, imagingDescriptionTemplate, type ImagingStudy } from "../types.js";

export interface ImagingSessionNotesSectionProps {
	readonly selectedImagingStudy?: ImagingStudy | null | undefined;
	readonly imagingViewerNote: string;
	readonly setImagingViewerNote: (note: string) => void;
	readonly imagingViewerSaveState: string;
	readonly imagingViewerSaveTitle: Record<string, string>;
	readonly imagingViewerSaveDetail: string;
	readonly imagingViewerNoteReady: boolean;
	readonly imagingViewerSessionReady: boolean;
	readonly canRetryImagingViewerSave?: boolean | undefined;
	readonly retryImagingViewerSessionSave?: (() => void) | undefined;
	readonly addImagingViewerNoteAnnotation?: (() => void) | undefined;
}

export const ImagingSessionNotesSection: React.FC<ImagingSessionNotesSectionProps> = ({
	selectedImagingStudy,
	imagingViewerNote,
	setImagingViewerNote,
	imagingViewerSaveState,
	imagingViewerSaveTitle,
	imagingViewerSaveDetail,
	imagingViewerNoteReady,
	imagingViewerSessionReady,
	canRetryImagingViewerSave,
	retryImagingViewerSessionSave,
	addImagingViewerNoteAnnotation,
}) => {
	const [showAllChips, setShowAllChips] = useState(false);
	const visibleChips = showAllChips ? IMAGING_QUICK_CHIPS : IMAGING_QUICK_CHIPS.slice(0, 2);
	const hiddenCount = Math.max(0, IMAGING_QUICK_CHIPS.length - 2);
	const formatChipLabel = (chip: string) => {
		if (chip.startsWith("Норма (")) return "Норма (б/о)";
		if (chip === "Хронический гранулирующий периодонтит") return "Хр. периодонтит";
		return chip;
	};
	return (
		<section className={`viewer-session-strip viewer-save-state-${imagingViewerSaveState}`} aria-label="Автосохранение сеанса">
			<div>
				<strong>{imagingViewerSaveTitle[imagingViewerSaveState] || "Автосохранение"}</strong>
				<span>{imagingViewerSaveDetail}</span>
			</div>
			<div className="flex flex-col gap-1 w-full min-w-0">
				<div className="flex items-start gap-2 min-w-0">
					<div className="flex-1 min-w-0">
						<DenteTextarea
							aria-label="Заметка к снимку"
							value={imagingViewerNote}
							onChange={(e) => setImagingViewerNote(e.target.value)}
							placeholder="Заключение по снимку..."
							rows={imagingViewerNote ? 2 : 1}
						/>
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="shrink-0 text-xs"
						title="Вставить заготовку описания под тип этого снимка"
						leftIcon={<ClipboardList size={14} aria-hidden="true" />}
						onClick={() => {
							const template = imagingDescriptionTemplate(selectedImagingStudy?.kind, selectedImagingStudy?.toothCode, selectedImagingStudy?.region);
							setImagingViewerNote(imagingViewerNote.trim() ? `${imagingViewerNote.trim()}\n\n${template}` : template);
						}}
					>
						Шаблон описания
					</DenteButton>
				</div>
				<div className="quick-chips-row flex flex-wrap items-center gap-1.5 mt-0.5 min-w-0">
					{visibleChips.map((chip) => (
						<DenteButton
							key={chip}
							type="button"
							variant="secondary"
							size="sm"
							className="quick-chip quick-chip--sm text-xs"
							title={chip}
							onClick={() => setImagingViewerNote(imagingViewerNote?.trim() ? `${imagingViewerNote.trim()}\n• ${chip}` : `• ${chip}`)}
						>
							{formatChipLabel(chip)}
						</DenteButton>
					))}
					{hiddenCount > 0 && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							className="text-xs text-[var(--ink-muted)] px-2"
							onClick={() => setShowAllChips((prev) => !prev)}
						>
							{showAllChips ? "Свернуть" : `Ещё (+${hiddenCount})`}
						</DenteButton>
					)}
				</div>
			</div>
			<div className="viewer-session-actions">
				{addImagingViewerNoteAnnotation && (
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						onClick={addImagingViewerNoteAnnotation}
						disabled={!imagingViewerNoteReady || !imagingViewerSessionReady}
						leftIcon={<Plus size={14} aria-hidden="true" />}
					>
						Заметка
					</DenteButton>
				)}
				{canRetryImagingViewerSave && retryImagingViewerSessionSave ? (
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						onClick={retryImagingViewerSessionSave}
						leftIcon={<RefreshCw size={14} aria-hidden="true" />}
					>
						Повторить
					</DenteButton>
				) : null}
			</div>
		</section>
	);
};
