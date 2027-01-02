/**
 * prescriptionFooterActions.tsx — Single Primary CTA footer for A5 prescription modal.
 * Zero disabled buttons (Mandate 8e), exactly 1 Primary CTA var(--primary) (Mandate 8am).
 */

import React from "react";
import { Check, Copy, FileText, MoreHorizontal, Printer } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DentePopover } from "../ui/DentePopover";

export interface PrescriptionFooterActionsProps {
	readonly onPrint: () => void;
	readonly onPrintMemo?: (() => void) | undefined;
	readonly onSaveAndPrint?: (() => void) | undefined;
	readonly onCopyPatientMemo: () => void;
	readonly isMemoCopied: boolean;
	readonly onCopySoap?: (() => void) | undefined;
	readonly isSoapCopied: boolean;
	readonly hasActiveVisitContext?: boolean | undefined;
	readonly onCancel?: (() => void) | undefined;
	readonly onIssueAndSubmit: () => void;
	readonly isSubmitting?: boolean | undefined;
	readonly primaryCtaLabel?: string | undefined;
}

export const PrescriptionFooterActions: React.FC<PrescriptionFooterActionsProps> = ({
	onPrint,
	onPrintMemo,
	onSaveAndPrint,
	onCopyPatientMemo,
	isMemoCopied,
	onCopySoap,
	isSoapCopied,
	hasActiveVisitContext = true,
	onCancel,
	onIssueAndSubmit,
	isSubmitting = false,
	primaryCtaLabel = "Выписать рецепт",
}) => {
	const handlePrintMemo = onPrintMemo || onPrint;

	return (
		<footer className="rx-footer-bar relative z-10 shrink-0" data-testid="prescription-footer-bar">
			<div className="rx-footer-left-actions">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onPrint}
					leftIcon={<Printer className="w-4 h-4 shrink-0" aria-hidden="true" />}
					className="rx-secondary-btn h-9 max-md:h-11 max-md:min-h-[44px]"
					data-testid="print-prescription-btn"
					title="Распечатать лист назначений А5"
				>
					<span>Печать</span>
				</DenteButton>

				<DentePopover
					align="start"
					side="top"
					widthPx={264}
					ariaLabel="Дополнительные действия с рецептом"
					trigger={
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							leftIcon={<MoreHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />}
							className="rx-secondary-btn h-9 max-md:h-11 max-md:min-h-[44px]"
							data-testid="prescription-footer-more-btn"
							title="Памятка, копирование и вставка в дневник"
						>
							<span>Ещё</span>
						</DenteButton>
					}
				>
					{(close) => (
						<div className="flex flex-col gap-1" data-testid="prescription-footer-more-menu">
							{onSaveAndPrint ? (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									fullWidth
									loading={isSubmitting}
									onClick={() => {
										close();
										onSaveAndPrint();
									}}
									leftIcon={<Printer className="w-4 h-4 shrink-0" aria-hidden="true" />}
									className="justify-start h-9 max-md:h-11 max-md:min-h-[44px]"
									data-testid="save-and-print-prescription-btn"
								>
									<span>Сохранить и распечатать</span>
								</DenteButton>
							) : null}

							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								fullWidth
								onClick={() => {
									close();
									handlePrintMemo();
								}}
								leftIcon={<FileText className="w-4 h-4 shrink-0" aria-hidden="true" />}
								className="justify-start h-9 max-md:h-11 max-md:min-h-[44px]"
								data-testid="print-patient-memo-btn"
							>
								<span>Печать памятки</span>
							</DenteButton>

							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								fullWidth
								onClick={() => {
									close();
									onCopyPatientMemo();
								}}
								leftIcon={
									isMemoCopied ? (
										<Check className="w-4 h-4 shrink-0 text-emerald-500" aria-hidden="true" />
									) : (
										<Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
									)
								}
								className="justify-start h-9 max-md:h-11 max-md:min-h-[44px]"
								data-testid="med-rx-copy-patient-btn"
							>
								<span>{isMemoCopied ? "Скопировано" : "Скопировать памятку"}</span>
							</DenteButton>

							{onCopySoap ? (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									fullWidth
									onClick={() => {
										close();
										onCopySoap();
									}}
									leftIcon={
										isSoapCopied ? (
											<Check className="w-4 h-4 shrink-0 text-emerald-500" aria-hidden="true" />
										) : (
											<FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
										)
									}
									className="justify-start h-9 max-md:h-11 max-md:min-h-[44px]"
									data-testid="insert-to-diary-btn"
									id="med-rx-insert-diary-btn"
								>
									<span>
										{hasActiveVisitContext
											? isSoapCopied
												? "Внесено в дневник"
												: "В дневник приёма"
											: "Выберите активный визит"}
									</span>
								</DenteButton>
							) : null}
						</div>
					)}
				</DentePopover>
			</div>

			<div className="rx-footer-right-actions">
				{onCancel ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onCancel}
						className="rx-secondary-btn h-9 max-md:h-11 max-md:min-h-[44px]"
						data-testid="prescription-cancel-btn"
					>
						<span>Отмена</span>
					</DenteButton>
				) : null}
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					loading={isSubmitting}
					onClick={onIssueAndSubmit}
					leftIcon={<Check className="w-4 h-4 shrink-0" aria-hidden="true" />}
					className="dente-btn-primary rx-primary-cta-btn h-9 min-h-[36px] max-md:h-11 max-md:min-h-[44px]"
					data-testid="med-rx-issue-btn"
				>
					<span>{isSubmitting ? "Сохраняем" : primaryCtaLabel}</span>
				</DenteButton>
			</div>
		</footer>
	);
};

PrescriptionFooterActions.displayName = "PrescriptionFooterActions";
