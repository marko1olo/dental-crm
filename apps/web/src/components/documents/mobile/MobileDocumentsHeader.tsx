import React, { useState } from "react";
import { Award, FileCheck, MoreHorizontal, Printer, Stethoscope, FileText } from "lucide-react";
import type { Patient } from "@dental/shared";
import { DenteButton, DentePopover } from "../../ui/index.js";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore.js";

interface MobileDocumentsHeaderProps {
	activePatient?: Patient | null | undefined;
	searchSlot?: React.ReactNode | undefined;
	onOpenA4PrintPreview?: (() => void) | undefined;
	onOpenSickLeaveEln?: (() => void) | undefined;
	onOpenLatestDocument?: (() => void) | undefined;
	onOpenAutoclaveLog?: (() => void) | undefined;
	onOpenDiplomaModal?: (() => void) | undefined;
	hideTitle?: boolean | undefined;
}

export function MobileDocumentsHeader({
	activePatient,
	searchSlot,
	onOpenA4PrintPreview,
	onOpenSickLeaveEln,
	onOpenLatestDocument,
	onOpenAutoclaveLog,
	onOpenDiplomaModal,
	hideTitle = false,
}: MobileDocumentsHeaderProps) {
	const [isMoreOpen, setIsMoreOpen] = useState(false);
	const hasMoreActions = true;

	return (
		<div className="px-3 pt-0.5 flex flex-col gap-1 min-w-0">
			<div className="flex items-center gap-1.5 min-w-0">
				{!hideTitle ? (
					<h2 className="sr-only">Документы</h2>
				) : null}
				<div className="flex-1 min-w-0">
					{searchSlot}
				</div>
				{hasMoreActions ? (
					<DentePopover
						open={isMoreOpen}
						onOpenChange={setIsMoreOpen}
						side="bottom"
						align="end"
						widthPx={260}
						trigger={
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								className="shrink-0"
								leftIcon={<MoreHorizontal className="w-4 h-4 text-[var(--ink-muted)]" aria-hidden="true" />}
								data-testid="mobile-documents-more-btn"
								aria-label="Ещё действия"
							>
								Ещё
							</DenteButton>
						}
					>
						<div className="flex flex-col gap-1">
							{onOpenA4PrintPreview && (
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								fullWidth
								className="justify-start"
								data-testid="mobile-documents-a4-btn"
								leftIcon={<Printer className="w-4 h-4 text-[var(--ink-muted)]" aria-hidden="true" />}
								onClick={() => {
									setIsMoreOpen(false);
									onOpenA4PrintPreview();
								}}
							>
								Бланки А4
							</DenteButton>
						)}
						{onOpenSickLeaveEln && (
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								fullWidth
								className="justify-start"
								data-testid="mobile-documents-eln-btn"
								leftIcon={<Stethoscope className="w-4 h-4 text-[var(--ink-muted)]" aria-hidden="true" />}
								onClick={() => {
									setIsMoreOpen(false);
									onOpenSickLeaveEln();
								}}
							>
								Больничный
							</DenteButton>
						)}
						{onOpenLatestDocument && (
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								fullWidth
								className="justify-start"
								data-testid="mobile-documents-latest-btn"
								leftIcon={<FileText className="w-4 h-4 text-[var(--ink-muted)]" aria-hidden="true" />}
								onClick={() => {
									setIsMoreOpen(false);
									onOpenLatestDocument();
								}}
							>
								Последний бланк
							</DenteButton>
						)}
						<DenteButton
							type="button"
							variant="ghost"
							size="md"
							fullWidth
							className="justify-start"
							data-testid="mobile-documents-egisz-certificates-btn"
							leftIcon={<FileCheck className="w-4 h-4 text-[var(--ink-muted)]" aria-hidden="true" />}
							onClick={() => {
								setIsMoreOpen(false);
								useModalOrchestratorStore
									.getState()
									.openStudio({ kind: "egisz_certificates", section: "queue" });
							}}
						>
							Справки и выписки
						</DenteButton>
						{onOpenAutoclaveLog && (
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								fullWidth
								className="justify-start"
								data-testid="mobile-documents-autoclave-btn"
								leftIcon={<FileCheck className="w-4 h-4 text-[var(--ink-muted)]" aria-hidden="true" />}
								onClick={() => {
									setIsMoreOpen(false);
									onOpenAutoclaveLog();
								}}
							>
								Автоклав
							</DenteButton>
						)}
						{onOpenDiplomaModal && (
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								fullWidth
								className="justify-start"
								data-testid="mobile-documents-diploma-btn"
								leftIcon={<Award className="w-4 h-4 text-[var(--ink-muted)]" aria-hidden="true" />}
								onClick={() => {
									setIsMoreOpen(false);
									onOpenDiplomaModal();
								}}
							>
								Грамота
							</DenteButton>
						)}
					</div>
				</DentePopover>
				) : null}
			</div>
			{activePatient ? (
				<div
					data-testid="mobile-documents-patient-name"
					className="px-0.5 text-xs font-medium text-[var(--ink-muted)] break-words leading-snug"
					title={activePatient.fullName}
				>
					{activePatient.fullName}
				</div>
			) : null}
		</div>
	);
}
