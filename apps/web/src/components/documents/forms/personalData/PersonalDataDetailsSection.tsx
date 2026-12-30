import React from "react";
import { Lock } from "lucide-react";
import { PERSONAL_DATA_EGISZ_CONSENT_PRESET } from "@dental/shared";
import { DenteButton, DenteTextarea } from "../../../ui/index.js";

interface PersonalDataDetailsSectionProps {
	personalDataPurposes: string;
	setPersonalDataPurposes: (v: string) => void;
	personalDataCategories: string;
	setPersonalDataCategories: (v: string) => void;
	personalDataActions: string;
	setPersonalDataActions: (v: string) => void;
	personalDataTransferRules: string;
	setPersonalDataTransferRules: (v: string) => void;
	setPersonalDataRetentionPeriod: (v: string) => void;
	setPersonalDataRevocationChannel: (v: string) => void;
}

export const PersonalDataDetailsSection: React.FC<PersonalDataDetailsSectionProps> = ({
	personalDataPurposes,
	setPersonalDataPurposes,
	personalDataCategories,
	setPersonalDataCategories,
	personalDataActions,
	setPersonalDataActions,
	personalDataTransferRules,
	setPersonalDataTransferRules,
	setPersonalDataRetentionPeriod,
	setPersonalDataRevocationChannel,
}) => {
	const handleApplyPreset = () => {
		setPersonalDataPurposes(PERSONAL_DATA_EGISZ_CONSENT_PRESET.purposes.join("\n"));
		setPersonalDataCategories(PERSONAL_DATA_EGISZ_CONSENT_PRESET.categories.join("\n"));
		setPersonalDataActions(PERSONAL_DATA_EGISZ_CONSENT_PRESET.actions.join("\n"));
		setPersonalDataTransferRules(PERSONAL_DATA_EGISZ_CONSENT_PRESET.transferRules);
		setPersonalDataRetentionPeriod(PERSONAL_DATA_EGISZ_CONSENT_PRESET.retentionPeriod);
		setPersonalDataRevocationChannel(PERSONAL_DATA_EGISZ_CONSENT_PRESET.revocationChannel);
	};

	return (
		<>
			<div className="mb-3.5">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={handleApplyPreset}
					leftIcon={<Lock className="w-3.5 h-3.5 text-[var(--primary-text)]" aria-hidden="true" />}
				>
					Заполнить стандартные формулировки (Защита персональных данных)
				</DenteButton>
			</div>
			<DenteTextarea
				label="Цели обработки"
				value={personalDataPurposes}
				onChange={(e) => setPersonalDataPurposes(e.target.value)}
				rows={4}
			/>
			<DenteTextarea
				label="Категории данных"
				value={personalDataCategories}
				onChange={(e) => setPersonalDataCategories(e.target.value)}
				rows={4}
			/>
			<DenteTextarea
				label="Действия с данными"
				value={personalDataActions}
				onChange={(e) => setPersonalDataActions(e.target.value)}
				rows={4}
			/>
			<DenteTextarea
				label="Передача третьим лицам"
				value={personalDataTransferRules}
				onChange={(e) => setPersonalDataTransferRules(e.target.value)}
				rows={3}
			/>
		</>
	);
};
