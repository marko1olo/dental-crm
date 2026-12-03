import { CheckCircle2, FileCheck, Printer, QrCode, ShieldCheck, Zap } from "lucide-react";
import type React from "react";
import { WarrantyShareMenu } from "../WarrantyShareMenu";
import { DenteButton } from "../../../ui";

export interface WarrantyModalFooterProps {
	certificateId: string;
	integrityHash: string;
	patientPhone?: string | undefined;
	shareMenuProps: React.ComponentProps<typeof WarrantyShareMenu>;
	onPrint: () => void;
	onAttachToClinicalNote?: (() => void) | undefined;
	onIssueStandardOneClick?: (() => void) | undefined;
	attachedStatus: boolean;
}

export const WarrantyModalFooter: React.FC<WarrantyModalFooterProps> = ({
	certificateId,
	integrityHash,
	patientPhone,
	shareMenuProps,
	onPrint,
	onAttachToClinicalNote,
	onIssueStandardOneClick,
	attachedStatus,
}) => {
	return (
		<div className="flex flex-wrap items-center justify-between gap-3 w-full">
			<div className="flex items-center gap-2 min-w-0 text-xs text-[var(--ink-muted)] max-md:hidden">
				<QrCode className="w-4 h-4 text-[var(--primary)] shrink-0" strokeWidth={1.75} />
				<span className="truncate min-w-0 font-medium text-[var(--ink)]">Сертификат: {certificateId}</span>
				<span className="text-[var(--line-strong)]">•</span>
				<span
					className="inline-flex items-center gap-1 whitespace-nowrap"
					title={`Цифровая подпись SHA-256: ${integrityHash}`}
				>
					<ShieldCheck className="w-3.5 h-3.5 text-[var(--ok-fg)]" strokeWidth={1.75} />
					<span className="text-xs font-semibold text-[var(--ok-fg)]">ЭЦП подтверждена</span>
				</span>
			</div>

			<div className="flex flex-wrap items-center gap-2 max-md:w-full">
				<WarrantyShareMenu phone={patientPhone} {...shareMenuProps} />

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onPrint}
					title="Распечатать сертификат гарантии"
					leftIcon={<Printer className="w-3.5 h-3.5" strokeWidth={1.75} />}
				>
					Печать
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onAttachToClinicalNote}
					title="Сохранить гарантийный паспорт в медицинскую карту"
					leftIcon={
						attachedStatus ? (
							<CheckCircle2 className="w-3.5 h-3.5 text-[var(--ok-fg)]" strokeWidth={1.75} />
						) : (
							<FileCheck className="w-3.5 h-3.5" strokeWidth={1.75} />
						)
					}
				>
					{attachedStatus ? "Сохранено" : "В карту"}
				</DenteButton>

				{onIssueStandardOneClick && (
					<DenteButton
						variant="primary"
						size="md"
						className="warranty-btn-primary dente-btn-primary max-md:w-full"
						onClick={onIssueStandardOneClick}
						data-testid="btn-standard-warranty-1click"
						title="Стандартная гарантия: Терапия 1 год, Ортопедия 2 года, Импланты 5 лет — сохранение и печать"
						leftIcon={<Zap className="w-4 h-4" strokeWidth={1.75} />}
					>
						Выдать гарантию
					</DenteButton>
				)}
			</div>
		</div>
	);
};
