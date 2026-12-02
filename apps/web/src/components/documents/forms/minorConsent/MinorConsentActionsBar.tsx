import React from "react";
import { Baby, FileText, Printer } from "lucide-react";
import { DenteButton } from "../../../ui/index.js";

interface MinorConsentActionsBarProps {
	onApplyPreset: () => void;
	onPrintConsent: () => void;
	onPrintBlank: () => void;
}

export const MinorConsentActionsBar: React.FC<MinorConsentActionsBarProps> = ({
	onApplyPreset,
	onPrintConsent,
	onPrintBlank,
}) => (
	<div className="mb-3.5 flex flex-wrap items-center gap-2">
		<DenteButton
			type="button"
			variant="secondary"
			size="md"
			onClick={onApplyPreset}
			leftIcon={<Baby className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />}
		>
			Заполнить стандартный протокол детского приёма
		</DenteButton>

		<DenteButton
			type="button"
			variant="secondary"
			size="md"
			data-testid="btn-print-minor-consent"
			onClick={onPrintConsent}
			title="Печать текущего заполненного согласия законного представителя на принтер (А4)"
			leftIcon={<Printer className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />}
		>
			Печать согласия представителя
		</DenteButton>

		<DenteButton
			type="button"
			variant="secondary"
			size="md"
			data-testid="btn-print-blank-minor-consent"
			onClick={onPrintBlank}
			title="Печать чистого бланка согласия представителя со строками «________» для ручного заполнения"
			leftIcon={<FileText className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />}
		>
			Печать чистого бланка («________»)
		</DenteButton>
	</div>
);
