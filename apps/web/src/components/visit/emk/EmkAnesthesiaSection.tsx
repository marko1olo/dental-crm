import React from "react";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders";
import { useDoctorPreferencesStore } from "../../../store/doctorPreferencesStore";
import { useUiSurfaceStore } from "../../../store/uiSurfaceStore";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import { EmkAnesthesiaAlert } from "./EmkAnesthesiaAlert";
import { EmkAnesthesiaPresetChips, ANESTHESIA_METHODS } from "./EmkAnesthesiaPresetChips";
import { appendClinicalText, type EmkSectionProps } from "./EmkTypes";
import type { EmkAnesthesiaPreset } from "./emkAnesthesiaPresets";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export function EmkAnesthesiaSection({
	visitNoteForm,
	updateVisitNoteField,
}: EmkSectionProps) {
	const favoriteAnes = useDoctorPreferencesStore(
		(s) => s.preferences.favoriteAnesthetic,
	);
	const [selectedDrugKey, setSelectedDrugKey] = React.useState<string>(() =>
		favoriteAnes === "scandonest_mepivacaine_3"
			? "scandonest_3"
			: "ultracain_ds_forte",
	);
	const [selectedMethod, setSelectedMethod] = React.useState<string>("infiltration");
	const [selectedCarpulesCount, setSelectedCarpulesCount] = React.useState<number>(1);

	const handleApplyPreset = (preset: EmkAnesthesiaPreset, count: number = selectedCarpulesCount) => {
		setSelectedDrugKey(preset.key);
		const methodObj = ANESTHESIA_METHODS.find((m) => m.id === selectedMethod);
		const methodLabel = methodObj ? methodObj.label : "Инфильтрационная";
		let clinicalNote = preset.clinicalNote.replace(
			/^Инфильтрационная/i,
			methodLabel,
		);
		if (count === 2) {
			clinicalNote = clinicalNote.replace(/1\.[78]\s*мл/g, "3.4 мл (2 карпулы)");
		}
		const curr = String(visitNoteForm?.treatmentPlan || "");
		if (updateVisitNoteField) {
			updateVisitNoteField(
				"treatmentPlan",
				appendClinicalText(curr, clinicalNote, "\n\n"),
			);
		}
		if (typeof window !== "undefined") {
			emitClinicEvent("billing:add-services-to-invoice", {
						service: {
							id: `anes-${Date.now()}`,
							title: `Анестезия ${methodLabel.toLowerCase()} (${preset.shortLabel})${count === 2 ? " (2 карпулы)" : ""}`,
							code: preset.procedureCode,
							priceRub: preset.priceRub * count,
							quantity: count,
						},
					});
		}
		showToast(
			`Анестезия (${preset.shortLabel}, ${count} карп.) внесена в протокол и счёт`,
			"success",
			2500,
		);
	};

	const handleNoAnesthesia = () => {
		setSelectedDrugKey("none");
		const currentPlan = String(visitNoteForm?.treatmentPlan || "");
		if (updateVisitNoteField) {
			updateVisitNoteField(
				"treatmentPlan",
				appendClinicalText(
					currentPlan,
					"Анестезия: не применялась (интактно / лечение без анестезии по согласию пациента).",
					"\n\n",
				),
			);
		}
		showToast("Зафиксировано: без анестезии / интактно", "info", 2500);
	};

	const handleAntishockEmergency = async () => {
		useUiSurfaceStore.getState().openPrimaryModal("emergency_rescue");
		try {
			const idempotencyKey = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : undefined;
			const res = await fetch("/api/inventory/quick-writeoff-emergency-antishock", {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
					...getDenteAuthHeaders(),
				},
				body: JSON.stringify({
					scenarioId: "anaphylactic_shock",
					notes: "Экстренное списание укладки «Антишок»",
					...(idempotencyKey ? { idempotencyKey } : {}),
				}),
			});
			if (res.ok) {
				showToast("Экстренная укладка «Антишок» списана. Протокол открыт.", "warning", 4500);
			} else {
				clientLogger.error("Emergency antishock write-off failed", { status: res.status }, { module: "EmkAnesthesiaSection" });
				showToast("Списание укладки не зафиксировано на сервере, зафиксируйте вручную", "error", 6000);
			}
		} catch (err) {
			clientLogger.error("Emergency antishock network error", err, { module: "EmkAnesthesiaSection" });
			showToast("Списание укладки не зафиксировано на сервере, зафиксируйте вручную", "error", 6000);
		}
	};

	return (
		<div className="flex flex-col gap-2 mt-1 min-w-0 max-w-full">
			<EmkAnesthesiaAlert
				anamnesisText={typeof visitNoteForm?.anamnesis === "string" ? visitNoteForm.anamnesis : ""}
				onSelectSafeDrug={(k) => setSelectedDrugKey(k)}
			/>
			<EmkAnesthesiaPresetChips
				selectedDrugKey={selectedDrugKey}
				selectedMethod={selectedMethod}
				selectedCarpulesCount={selectedCarpulesCount}
				favoriteAnes={favoriteAnes}
				onSelectMethod={setSelectedMethod}
				onSelectCarpulesCount={setSelectedCarpulesCount}
				onApplyPreset={handleApplyPreset}
				onNoAnesthesia={handleNoAnesthesia}
				onAntishockEmergency={handleAntishockEmergency}
			/>
		</div>
	);
}
