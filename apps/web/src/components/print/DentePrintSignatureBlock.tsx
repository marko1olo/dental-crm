import React from "react";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext.js";
import { formatPrintBlankField } from "./DentePrintEngine.js";
import { resolvePrintI18nText } from "./printLocaleHelper.js";

export interface DentePrintSignatureBlockProps {
	readonly doctorRoleLabel?: string | undefined;
	readonly doctorName?: string | null | undefined;
	readonly patientRoleLabel?: string | undefined;
	readonly patientName?: string | null | undefined;
	readonly signedAtLabel?: string | null | undefined;
	readonly showStampHint?: boolean | undefined;
}

export const DentePrintSignatureBlock: React.FC<DentePrintSignatureBlockProps> = ({
	doctorRoleLabel,
	doctorName,
	patientRoleLabel,
	patientName,
	signedAtLabel,
	showStampHint = true,
}) => {
	const { tPatient } = useClinicLocale();
	const resolvedDoctorRole =
		doctorRoleLabel ?? resolvePrintI18nText(tPatient, "print.doctorLabel", "Лечащий врач");
	const resolvedPatientRole =
		patientRoleLabel ??
		resolvePrintI18nText(
			tPatient,
			"print.patientRoleSignature",
			"Пациент (с документом ознакомлен)",
		);
	const stampShort = resolvePrintI18nText(tPatient, "print.stampShort", "М.П.");
	const signedAtPrefix = resolvePrintI18nText(
		tPatient,
		"print.signedAtPrefix",
		"Подписано:",
	);

	const doctorDisplay = formatPrintBlankField(doctorName);
	const patientDisplay = formatPrintBlankField(patientName);

	return (
		<div className="dente-print-signature-block print-paper-sheet">
			<div>
				<div>
					<strong>{resolvedDoctorRole}</strong>
				</div>
				<div className="dente-print-signature-line" />
				<div className="dente-print-meta-label">
					/ <bdi>{doctorDisplay}</bdi> /{showStampHint ? ` · ${stampShort}` : ""}
				</div>
			</div>

			<div>
				<div>
					<strong>{resolvedPatientRole}</strong>
				</div>
				<div className="dente-print-signature-line" />
				<div className="dente-print-meta-label">
					/ <bdi>{patientDisplay}</bdi> /
					{signedAtLabel ? (
						<>
							{" · "}
							{signedAtPrefix} <bdi>{signedAtLabel}</bdi>
						</>
					) : null}
				</div>
			</div>
		</div>
	);
};

DentePrintSignatureBlock.displayName = "DentePrintSignatureBlock";
