import React, { useState } from "react";
import { Copy, FileCheck, FileText, MoreHorizontal, Printer, ShieldCheck } from "lucide-react";
import { DenteButton, DentePopover } from "../../../ui/index.js";

export interface InformedConsentToolbarProps {
	isClosedOrSigned: boolean;
	onPrintConsent: () => void;
	onOpenModal: () => void;
	onFillNorm: () => void;
	onPrintBlank: () => void;
	onCopySummary: () => void;
}

export const InformedConsentToolbar: React.FC<InformedConsentToolbarProps> = React.memo(
	function InformedConsentToolbar({
		isClosedOrSigned,
		onPrintConsent,
		onOpenModal,
		onFillNorm,
		onPrintBlank,
		onCopySummary,
	}) {
		const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);

		return (
			<div className="informed-consent-toolbar flex items-center justify-between min-h-[38px] mb-3 pb-1 gap-2 flex-nowrap">
				<div className="flex items-center gap-2 shrink-0">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						data-testid="btn-print-informed-consent"
						onClick={onPrintConsent}
						leftIcon={<Printer className="w-4 h-4" />}
						title={isClosedOrSigned ? "Печать бланка ИДС (подписано врачом и пациентом)" : "Печать бланка ИДС (черновик)"}
					>
						Печать бланка ИДС
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						data-testid="btn-open-consent-modal"
						onClick={onOpenModal}
						leftIcon={<FileCheck className="w-4 h-4" />}
						title="Открыть консоль ИДС: пакеты (терапия, ортопедия, хирургия) и подписание"
					>
						Подписать на планшете
					</DenteButton>
				</div>

				<DentePopover
					open={isMoreMenuOpen}
					onOpenChange={setIsMoreMenuOpen}
					side="bottom"
					align="end"
					widthPx={288}
					trigger={
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							leftIcon={<MoreHorizontal className="w-4 h-4 text-[var(--ink-muted)]" />}
							title="Дополнительные действия (заполнить нормой, чистый бланк, памятка)"
							aria-label="Дополнительные действия ИДС"
							data-testid="btn-informed-consent-more-menu"
						>
							Ещё
						</DenteButton>
					}
				>
					<div className="flex flex-col gap-1" data-testid="informed-consent-dropdown-menu">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							className="justify-start font-semibold"
							leftIcon={<ShieldCheck className="w-4 h-4" />}
							data-testid="btn-informed-consent-fill-norm"
							onClick={() => { setIsMoreMenuOpen(false); onFillNorm(); }}
						>
							Заполнить нормой
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							className="justify-start"
							leftIcon={<FileText className="w-4 h-4" />}
							data-testid="btn-print-blank-informed-consent"
							onClick={() => { setIsMoreMenuOpen(false); onPrintBlank(); }}
							title="Печать пустого бланка согласия для ручного заполнения"
						>
							Печать пустого бланка
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							className="justify-start"
							leftIcon={<Copy className="w-4 h-4" />}
							data-testid="btn-copy-consent-patient-summary"
							onClick={() => { setIsMoreMenuOpen(false); onCopySummary(); }}
							title="Скопировать выжимку ИДС для отправки пациенту"
						>
							Копировать выжимку для пациента
						</DenteButton>
					</div>
				</DentePopover>
			</div>
		);
	},
);
