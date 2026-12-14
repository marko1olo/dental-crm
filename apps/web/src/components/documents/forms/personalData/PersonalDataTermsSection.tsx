import React from "react";
import { DenteCheckbox, DenteInput, DenteTextarea } from "../../../ui/index.js";

interface PersonalDataTermsSectionProps {
	personalDataCrossBorderAllowed: boolean;
	setPersonalDataCrossBorderAllowed: (v: boolean) => void;
	personalDataAutomatedDecisionAllowed: boolean;
	setPersonalDataAutomatedDecisionAllowed: (v: boolean) => void;
	personalDataRetentionPeriod: string;
	setPersonalDataRetentionPeriod: (v: string) => void;
	personalDataRevocationChannel: string;
	setPersonalDataRevocationChannel: (v: string) => void;
	personalDataConsentGivenAt: string;
	setPersonalDataConsentGivenAt: (v: string) => void;
	personalDataVoluntaryConsentConfirmed: boolean;
	setPersonalDataVoluntaryConsentConfirmed: (v: boolean) => void;
	personalDataMedicalProcessingAcknowledged: boolean;
	setPersonalDataMedicalProcessingAcknowledged: (v: boolean) => void;
}

export const PersonalDataTermsSection: React.FC<PersonalDataTermsSectionProps> = ({
	personalDataCrossBorderAllowed,
	setPersonalDataCrossBorderAllowed,
	personalDataAutomatedDecisionAllowed,
	setPersonalDataAutomatedDecisionAllowed,
	personalDataRetentionPeriod,
	setPersonalDataRetentionPeriod,
	personalDataRevocationChannel,
	setPersonalDataRevocationChannel,
	personalDataConsentGivenAt,
	setPersonalDataConsentGivenAt,
	personalDataVoluntaryConsentConfirmed,
	setPersonalDataVoluntaryConsentConfirmed,
	personalDataMedicalProcessingAcknowledged,
	setPersonalDataMedicalProcessingAcknowledged,
}) => {
	return (
		<>
			<div className="document-payload-row">
				<DenteCheckbox
					containerClassName="document-payload-checkbox"
					checked={personalDataCrossBorderAllowed}
					label="Разрешена трансграничная передача"
					onCheckedChange={(checked) => setPersonalDataCrossBorderAllowed(checked)}
				/>
				<DenteCheckbox
					containerClassName="document-payload-checkbox"
					checked={personalDataAutomatedDecisionAllowed}
					label="Разрешены автоматизированные решения"
					onCheckedChange={(checked) => setPersonalDataAutomatedDecisionAllowed(checked)}
				/>
			</div>
			<DenteTextarea
				label="Срок хранения"
				value={personalDataRetentionPeriod}
				onChange={(event) => setPersonalDataRetentionPeriod(event.target.value)}
				rows={2}
			/>
			<div className="document-payload-row">
				<DenteTextarea
					label="Порядок отзыва"
					value={personalDataRevocationChannel}
					onChange={(event) => setPersonalDataRevocationChannel(event.target.value)}
					rows={2}
				/>
				<DenteInput
					label="Дата согласия"
					value={personalDataConsentGivenAt}
					onChange={(event) => setPersonalDataConsentGivenAt(event.target.value)}
				/>
			</div>
			<DenteCheckbox
				containerClassName="document-payload-checkbox"
				checked={personalDataVoluntaryConsentConfirmed}
				label="Пациент добровольно согласен на обработку персональных данных"
				onCheckedChange={(checked) => setPersonalDataVoluntaryConsentConfirmed(checked)}
			/>
			<DenteCheckbox
				containerClassName="document-payload-checkbox"
				checked={personalDataMedicalProcessingAcknowledged}
				label="Пациент понимает обработку медицинских данных"
				onCheckedChange={(checked) => setPersonalDataMedicalProcessingAcknowledged(checked)}
			/>
		</>
	);
};
