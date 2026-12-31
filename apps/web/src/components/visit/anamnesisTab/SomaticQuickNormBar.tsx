/**
 * apps/web/src/components/visit/anamnesisTab/SomaticQuickNormBar.tsx
 *
 * Layer 1: Панель быстрых пресетов «Физиологическая норма», заголовок и безопасность.
 */

import { CANONICAL_OUTPATIENT_TEMPLATES_INDEX } from "@dental/shared";
import React from "react";
import { Plus, ShieldAlert, ShieldCheck, Sparkles, Stethoscope } from "lucide-react";
import { SomaticSafetyBanner } from "./SomaticSafetyBanner";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { DenteButton } from "../../ui";
import {
	extractPatientAllergiesText,
	hasNonNormSomaticText,
	type AllergyPatientInput,
} from "./useAnamnesisAutosave";

const CLINICAL_TEMPLATES_COUNT_LABEL = new Intl.NumberFormat("ru-RU").format(
	CANONICAL_OUTPATIENT_TEMPLATES_INDEX.length,
);

export interface SomaticQuickNormBarProps {
	readonly activePat?: (AllergyPatientInput & { fullName?: string | undefined; [key: string]: unknown }) | null | undefined;
	readonly totalCriticalAlerts: boolean;
	readonly selectedRisks: readonly string[];
	readonly selectedAllergies: Record<string, string>;
	readonly selectedAllergyCount: number;
	readonly onOpenClinicalTemplates?: (() => void) | undefined;
	readonly onApplyPhysiologicalNorm: () => void;
	readonly onApplyToDiary: () => void;
}

export const SomaticQuickNormBar: React.FC<SomaticQuickNormBarProps> = ({
	activePat,
	totalCriticalAlerts,
	selectedRisks,
	selectedAllergies,
	selectedAllergyCount,
	onOpenClinicalTemplates,
	onApplyPhysiologicalNorm,
	onApplyToDiary,
}) => {
	const openTemplates = onOpenClinicalTemplates ?? (() => {
		useModalOrchestratorStore.getState().openStudio({ kind: "emr_record" });
	});

	const hasAlerts = selectedRisks.length > 0 || selectedAllergyCount > 0;
	const hasSavedClinicalFeatures =
		hasAlerts ||
		extractPatientAllergiesText(activePat).length > 0 ||
		hasNonNormSomaticText(activePat?.somaticNotes) ||
		hasNonNormSomaticText(activePat?.concomitantDiseases);
	const iconBg = totalCriticalAlerts
		? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]"
		: hasAlerts
			? "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"
			: "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]";

	return (
		<>
			<div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3.5 border-b border-[var(--line)]">
				<div className="flex items-center gap-3">
					<div className={`flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-xl border shrink-0 transition-colors ${iconBg}`}>
						{!hasAlerts ? (
							<ShieldCheck className="w-5 h-5 text-current shrink-0" />
						) : totalCriticalAlerts ? (
							<ShieldAlert className="w-5 h-5 text-current shrink-0" />
						) : (
							<Stethoscope className="w-5 h-5 text-current shrink-0" />
						)}
					</div>
					<div className="min-w-0">
						<h3 className="text-sm md:text-base font-bold text-[var(--ink)] m-0">
							Клинический анамнез и безопасность пациента
						</h3>
						<p className="text-xs text-[var(--muted)] m-0">
							{activePat?.fullName ? `${activePat.fullName} • ` : ""}
							Медицинская карта: аллергены, соматические особенности, переносимость анестезии
						</p>
					</div>
				</div>

				<div className="flex items-center gap-2 flex-wrap shrink-0">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={openTemplates}
						className="anamnesis-top-btn anamnesis-top-btn--teal max-md:min-h-[44px]"
						data-testid="btn-open-stomt-templates-anamnesis"
						title="Открыть каталог клинических шаблонов (терапия, ортопедия, хирургия, имплантология, пародонтология)"
						data-catalog-source="Клинические шаблоны DENTE"
						leftIcon={<Sparkles className="w-3.5 h-3.5 shrink-0 text-current" />}
					>
						<span>{`Шаблоны (${CLINICAL_TEMPLATES_COUNT_LABEL})`}</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onApplyPhysiologicalNorm}
						className="anamnesis-top-btn anamnesis-top-btn--norm max-md:min-h-[44px]"
						data-testid="btn-somatic-norm-one-click"
						title={
							hasSavedClinicalFeatures
								? "Заполнить осмотр по норме — сохранённые аллергии и особенности останутся в карте"
								: "Зафиксировать физиологическую норму: соматически здоров, аллергоанамнез не отягощён"
						}
						leftIcon={<ShieldCheck className="w-4 h-4 shrink-0 text-current" />}
					>
						<span>Норма</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onApplyToDiary}
						className="anamnesis-top-btn anamnesis-top-btn--secondary max-md:min-h-[44px]"
						data-testid="btn-apply-anamnesis-to-diary"
						title="Перенести данные в дневник приёма и синхронизировать с ЭМК"
						leftIcon={<Plus className="w-3.5 h-3.5 shrink-0 text-current" />}
					>
						<span>В дневник приёма</span>
					</DenteButton>
				</div>
			</div>

			<SomaticSafetyBanner
				totalCriticalAlerts={totalCriticalAlerts}
				selectedRisks={selectedRisks}
				selectedAllergies={selectedAllergies}
				selectedAllergyCount={selectedAllergyCount}
			/>
		</>
	);
};
