import { CheckCircle2, FileCheck, Printer, ShieldCheck, Zap } from "lucide-react";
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
				<span
					className="inline-flex items-center gap-1.5 whitespace-nowrap"
					title={`Цифровая подпись: ${integrityHash}`}
				>
					<ShieldCheck className="w-3.5 h-3.5 text-[var(--ok-fg)]" strokeWidth={1.75} />
					<span className="text-xs font-semibold text-[var(--ok-fg)]">Подпись подтверждена</span>
				</span>
			</div>

			<div className="flex flex-wrap items-center gap-2 max-md:w-full">
				<div className="max-md:grid max-md:grid-cols-3 max-md:gap-2 max-md:w-full md:contents">
					<WarrantyShareMenu phone={patientPhone} {...shareMenuProps} />

					<DenteButton
						variant="secondary"
						size="sm"
						className="max-md:w-full max-md:px-2 max-md:gap-1"
						onClick={onPrint}
						title="Распечатать паспорт гарантии"
						leftIcon={<Printer className="w-3.5 h-3.5" strokeWidth={1.75} />}
					>
						Печать
					</DenteButton>

					<DenteButton
						variant="secondary"
						size="sm"
						className="max-md:w-full max-md:px-2 max-md:gap-1"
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
				</div>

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
