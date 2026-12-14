import React from "react";
import { DenteCheckbox, DenteInput, DenteTextarea } from "../../../ui/index.js";

export interface InformedConsentDetailsStoreSlice {
	informedConsentMaterialNotes: string;
	setInformedConsentMaterialNotes: (val: string) => void;
	informedConsentTrustedContact: string;
	setInformedConsentTrustedContact: (val: string) => void;
	informedConsentRisks: string;
	setInformedConsentRisks: (val: string) => void;
	informedConsentAlternatives: string;
	setInformedConsentAlternatives: (val: string) => void;
	informedConsentAftercare: string;
	setInformedConsentAftercare: (val: string) => void;
	informedConsentQuestionsAnswered: boolean;
	setInformedConsentQuestionsAnswered: (val: boolean) => void;
	informedConsentRisksUnderstood: boolean;
	setInformedConsentRisksUnderstood: (val: boolean) => void;
	informedConsentWithdrawUnderstood: boolean;
	setInformedConsentWithdrawUnderstood: (val: boolean) => void;
}

export interface InformedConsentDetailsSectionProps {
	docStore: InformedConsentDetailsStoreSlice;
}

export const InformedConsentDetailsSection: React.FC<InformedConsentDetailsSectionProps> = React.memo(
	function InformedConsentDetailsSection({ docStore }) {
		return (
			<>
				<DenteTextarea
					label="Материалы, препараты и ограничения"
					value={docStore.informedConsentMaterialNotes}
					onChange={(e) => docStore.setInformedConsentMaterialNotes(e.target.value)}
					rows={2}
				/>
				<DenteInput
					label="Кому можно сообщать медицинские сведения"
					value={docStore.informedConsentTrustedContact}
					onChange={(e) => docStore.setInformedConsentTrustedContact(e.target.value)}
					placeholder="Кому пациент разрешил сообщать сведения, или «никому»"
				/>
				<DenteTextarea
					label="Разъяснённые риски"
					value={docStore.informedConsentRisks}
					onChange={(e) => docStore.setInformedConsentRisks(e.target.value)}
					rows={4}
				/>
				<DenteTextarea
					label="Альтернативы"
					value={docStore.informedConsentAlternatives}
					onChange={(e) => docStore.setInformedConsentAlternatives(e.target.value)}
					rows={4}
				/>
				<DenteTextarea
					label="После вмешательства"
					value={docStore.informedConsentAftercare}
					onChange={(e) => docStore.setInformedConsentAftercare(e.target.value)}
					rows={4}
				/>
				<DenteCheckbox
					checked={docStore.informedConsentQuestionsAnswered}
					onCheckedChange={docStore.setInformedConsentQuestionsAnswered}
					label="Пациент получил ответы на вопросы"
					className="document-payload-checkbox"
				/>
				<DenteCheckbox
					checked={docStore.informedConsentRisksUnderstood}
					onCheckedChange={docStore.setInformedConsentRisksUnderstood}
					label="Пациент понял риски, ограничения и прогноз"
					className="document-payload-checkbox"
				/>
				<DenteCheckbox
					checked={docStore.informedConsentWithdrawUnderstood}
					onCheckedChange={docStore.setInformedConsentWithdrawUnderstood}
					label="Пациенту объяснено право отказаться до вмешательства"
					className="document-payload-checkbox"
				/>
			</>
		);
	},
);
