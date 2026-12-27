import React from "react";
import { useDocumentStore } from "../../../store/documentStore";
import { DenteInput, DenteTextarea } from "../../ui/index.js";
import { AnamnesisField } from "../AnamnesisField";
import { DocumentPayloadCard } from "../DocumentPayloadCard";
import type { DocumentVisitHints } from "./documentFormTypes";
import { AnesthesiaMainInputs } from "./anesthesiaLog/AnesthesiaMainInputs";
import { AnesthesiaVitalsAndBatchFields } from "./anesthesiaLog/AnesthesiaVitalsAndBatchFields";
import { AnesthesiaCheckboxes } from "./anesthesiaLog/AnesthesiaCheckboxes";
import { useShallow } from "zustand/react/shallow";

export const AnesthesiaConsentLogForm = React.memo(
	function AnesthesiaConsentLogForm({
		inferredTreatmentArea,
	}: Pick<DocumentVisitHints, "inferredTreatmentArea">) {
		const {
			anesthesiaAllergyStatus, setAnesthesiaAllergyStatus,
			anesthesiaDoseMl, setAnesthesiaDoseMl,
			anesthesiaDoseTime, setAnesthesiaDoseTime,
			anesthesiaReaction, setAnesthesiaReaction,
			anesthesiaRestrictionNotes, setAnesthesiaRestrictionNotes,
			anesthesiaZone,
		} = useDocumentStore(useShallow((s) => ({ anesthesiaAllergyStatus: s.anesthesiaAllergyStatus, setAnesthesiaAllergyStatus: s.setAnesthesiaAllergyStatus, anesthesiaDoseMl: s.anesthesiaDoseMl, setAnesthesiaDoseMl: s.setAnesthesiaDoseMl, anesthesiaDoseTime: s.anesthesiaDoseTime, setAnesthesiaDoseTime: s.setAnesthesiaDoseTime, anesthesiaReaction: s.anesthesiaReaction, setAnesthesiaReaction: s.setAnesthesiaReaction, anesthesiaRestrictionNotes: s.anesthesiaRestrictionNotes, setAnesthesiaRestrictionNotes: s.setAnesthesiaRestrictionNotes, anesthesiaZone: s.anesthesiaZone })));

		const zoneOfferedFromVisit =
			anesthesiaZone.trim() === "" ? (inferredTreatmentArea ?? "").trim() : "";

		return (
			<DocumentPayloadCard
				title="Журнал анестезии"
				description="Перед созданием: метод, препарат, зона, доза и реакция."
			>
				<AnesthesiaMainInputs zoneOfferedFromVisit={zoneOfferedFromVisit} />

				<AnamnesisField
					label="Аллергоанамнез"
					value={anesthesiaAllergyStatus}
					onChange={setAnesthesiaAllergyStatus}
					placeholder="была ли реакция на анестетики и какая"
					denialText="Аллергия на местные анестетики со слов пациента не отмечена."
				/>

				<div className="document-payload-row">
					<DenteInput
						label="Время"
						value={anesthesiaDoseTime}
						onChange={(e) => setAnesthesiaDoseTime(e.target.value)}
						placeholder="время введения, часы:минуты"
					/>
					<DenteInput
						label="Доза, мл"
						value={anesthesiaDoseMl}
						onChange={(e) => setAnesthesiaDoseMl(e.target.value)}
						placeholder="например: 1,7"
					/>
				</div>

				<AnesthesiaVitalsAndBatchFields />

				<DenteTextarea
					label="Реакция"
					value={anesthesiaReaction}
					onChange={(e) => setAnesthesiaReaction(e.target.value)}
					placeholder="заполняется после введения"
					rows={2}
				/>
				<DenteTextarea
					label="Ограничения"
					value={anesthesiaRestrictionNotes}
					onChange={(e) => setAnesthesiaRestrictionNotes(e.target.value)}
					placeholder="например: без вазоконстриктора / контроль АД"
					rows={2}
				/>

				<AnesthesiaCheckboxes />
			</DocumentPayloadCard>
		);
	},
);

AnesthesiaConsentLogForm.displayName = "AnesthesiaConsentLogForm";
