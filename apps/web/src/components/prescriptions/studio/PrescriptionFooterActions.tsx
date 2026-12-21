/**
 * apps/web/src/components/prescriptions/studio/PrescriptionFooterActions.tsx
 *
 * Канонический подвал действий рецептурной студии DENTE CRM (Мандаты 8am, 8e & Apple HIG).
 * Содержит РОВНО ОДНУ Primary CTA кнопку #0d9488 (Мандат 8am).
 * В кнопках ZERO disabled атрибутов (Мандат 8e, Автономия врача).
 */

import React from "react";
import { Check, Copy, FileText, Printer } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

export interface PrescriptionFooterActionsProps {
	readonly onPrint: () => void;
	readonly onPrintMemo?: () => void;
	readonly onCopyPatientMemo: () => void;
	readonly isMemoCopied: boolean;
	readonly onCopySoap: () => void;
	readonly isSoapCopied: boolean;
	readonly onCancel?: (() => void) | undefined;
	readonly onIssueAndSubmit: () => void;
	readonly primaryCtaLabel?: string;
}

export const PrescriptionFooterActions: React.FC<PrescriptionFooterActionsProps> = ({
	onPrint,
	onPrintMemo,
	onCopyPatientMemo,
	isMemoCopied,
	onCopySoap,
	isSoapCopied,
	onCancel,
	onIssueAndSubmit,
	primaryCtaLabel = "Выписать рецепт и рекомендации",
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
					leftIcon={<Printer className="w-4 h-4 shrink-0" />}
					className="rx-secondary-btn h-9 max-md:h-11 max-md:min-h-[44px]"
					data-testid="print-prescription-btn"
					title="Печать рецептурного бланка"
				>
					<span className="hidden sm:inline">Печать рецепта</span>
					<span className="sm:hidden">Рецепт</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={handlePrintMemo}
					leftIcon={<FileText className="w-4 h-4 shrink-0" />}
					className="rx-secondary-btn h-9 max-md:h-11 max-md:min-h-[44px]"
					data-testid="print-patient-memo-btn"
					title="Печать памятки для пациента"
				>
					<span className="hidden sm:inline">Печать памятки</span>
					<span className="sm:hidden">Памятка</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onCopyPatientMemo}
					leftIcon={isMemoCopied ? <Check className="w-4 h-4 shrink-0 text-emerald-500" /> : <Copy className="w-4 h-4 shrink-0" />}
					className="rx-secondary-btn h-9 max-md:h-11 max-md:min-h-[44px] [&>span]:overflow-visible"
					data-testid="med-rx-copy-patient-btn"
					title="Скопировать схему приёма и памятку для отправки пациенту в WhatsApp/Telegram"
				>
					<span className="hidden sm:inline">{isMemoCopied ? "Скопировано!" : "Скопировать для пациента"}</span>
					<span className="sm:hidden">{isMemoCopied ? "Готово" : "В чат"}</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onCopySoap}
					leftIcon={isSoapCopied ? <Check className="w-4 h-4 shrink-0 text-emerald-500" /> : <FileText className="w-4 h-4 shrink-0" />}
					className="rx-secondary-btn h-9 max-md:h-11 max-md:min-h-[44px]"
					data-testid="insert-to-diary-btn"
					id="med-rx-insert-diary-btn"
					title="Вставить назначения в дневник приёма"
				>
					<span className="hidden sm:inline">{isSoapCopied ? "Вставлено!" : "В дневник приёма"}</span>
					<span className="sm:hidden">{isSoapCopied ? "Готово" : "В карту"}</span>
				</DenteButton>
			</div>

			<div className="rx-footer-right-actions">
				{onCancel && (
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
				)}
				{/* Single primary action button using var(--primary) */}
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={onIssueAndSubmit}
					leftIcon={<Check className="w-4 h-4 shrink-0" />}
					className="dente-btn-primary rx-primary-cta-btn h-9 min-h-[36px] max-md:h-12 max-md:min-h-[48px]"
					data-testid="med-rx-issue-btn"
				>
					<span className="hidden sm:inline">{primaryCtaLabel}</span>
					<span className="sm:hidden">Выписать рецепт</span>
				</DenteButton>
			</div>
		</footer>
	);
};

PrescriptionFooterActions.displayName = "PrescriptionFooterActions";
