import React from "react";
import { formatPrintBlankField } from "./DentePrintEngine.js";

export interface DentePrintSignatureBlockProps {
	readonly doctorRoleLabel?: string | undefined;
	readonly doctorName?: string | null | undefined;
	readonly patientRoleLabel?: string | undefined;
	readonly patientName?: string | null | undefined;
	readonly signedAtLabel?: string | null | undefined;
	readonly showStampHint?: boolean | undefined;
}

export const DentePrintSignatureBlock: React.FC<DentePrintSignatureBlockProps> = ({
	doctorRoleLabel = "Лечащий врач",
	doctorName,
	patientRoleLabel = "Пациент (с документом ознакомлен)",
	patientName,
	signedAtLabel,
	showStampHint = true,
}) => {
	const doctorDisplay = formatPrintBlankField(doctorName);
	const patientDisplay = formatPrintBlankField(patientName);

	return (
		<div className="dente-print-signature-block print-paper-sheet">
			<div>
				<div>
					<strong>{doctorRoleLabel}</strong>
				</div>
				<div className="dente-print-signature-line" />
				<div className="dente-print-meta-label">
					/ {doctorDisplay} /{showStampHint ? " · М.П." : ""}
				</div>
			</div>

			<div>
				<div>
					<strong>{patientRoleLabel}</strong>
				</div>
				<div className="dente-print-signature-line" />
				<div className="dente-print-meta-label">
					/ {patientDisplay} /
					{signedAtLabel ? ` · Подписано: ${signedAtLabel}` : ""}
				</div>
			</div>
		</div>
	);
};

DentePrintSignatureBlock.displayName = "DentePrintSignatureBlock";
