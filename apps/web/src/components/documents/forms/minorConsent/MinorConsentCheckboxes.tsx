import React from "react";
import { DenteCheckbox } from "../../../ui/index.js";

interface MinorConsentCheckboxesProps {
	minorConsentIdentityVerified: boolean;
	setMinorConsentIdentityVerified: (v: boolean) => void;
	minorConsentAuthorityVerified: boolean;
	setMinorConsentAuthorityVerified: (v: boolean) => void;
	minorConsentExplained: boolean;
	setMinorConsentExplained: (v: boolean) => void;
	minorConsentStored: boolean;
	setMinorConsentStored: (v: boolean) => void;
	minorConsentAgeExplanation: boolean;
	setMinorConsentAgeExplanation: (v: boolean) => void;
}

export const MinorConsentCheckboxes: React.FC<MinorConsentCheckboxesProps> = ({
	minorConsentIdentityVerified, setMinorConsentIdentityVerified,
	minorConsentAuthorityVerified, setMinorConsentAuthorityVerified,
	minorConsentExplained, setMinorConsentExplained,
	minorConsentStored, setMinorConsentStored,
	minorConsentAgeExplanation, setMinorConsentAgeExplanation,
}) => (
	<div className="document-payload-checkboxes">
		<DenteCheckbox
			checked={minorConsentIdentityVerified}
			onCheckedChange={setMinorConsentIdentityVerified}
			label="Личность законного представителя проверена по паспорту"
			className="document-payload-checkbox"
		/>
		<DenteCheckbox
			checked={minorConsentAuthorityVerified}
			onCheckedChange={setMinorConsentAuthorityVerified}
			label="Полномочия законного представителя подтверждены документом"
			className="document-payload-checkbox"
		/>
		<DenteCheckbox
			checked={minorConsentExplained}
			onCheckedChange={setMinorConsentExplained}
			label="Цель, риски, анестезия и уход разъяснены родителю/представителю"
			className="document-payload-checkbox"
		/>
		<DenteCheckbox
			checked={minorConsentStored}
			onCheckedChange={setMinorConsentStored}
			label="Согласие подшивается в медицинскую карту приёма"
			className="document-payload-checkbox"
		/>
		<DenteCheckbox
			checked={minorConsentAgeExplanation}
			onCheckedChange={setMinorConsentAgeExplanation}
			label="Ребенку даны понятные адаптационные разъяснения по возрасту"
			className="document-payload-checkbox"
		/>
	</div>
);
