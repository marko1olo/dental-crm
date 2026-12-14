import React from "react";
import { Edit3 } from "lucide-react";
import { useDocumentStore } from "../../../store/documentStore";
import type { DocumentFormSwitchDashboardHints } from "../tabs/formSwitch/documentFormSwitchTypes";
import { useShallow } from "zustand/react/shallow";
import { DenteCheckbox, DenteInput, DenteSelect, DenteTextarea } from "../../ui/index.js";

export type TreatmentPlanAcceptanceVariant = "other" | "standard" | "urgent" | "optimal" | "staged" | "maintenance";

function defaultNormalizeVariant(val: string): TreatmentPlanAcceptanceVariant {
	if (val === "urgent" || val === "standard" || val === "optimal" || val === "staged" || val === "maintenance") {
		return val;
	}
	return "other";
}

export interface TreatmentPlanAcceptanceFormProps {
	normalizedTreatmentPlanAcceptanceVariant?: ((val: string) => TreatmentPlanAcceptanceVariant) | undefined;
	dashboard?: DocumentFormSwitchDashboardHints | undefined;
	inferredTreatmentArea?: string | null | undefined;
	renderClinicalToothRowsEditor?: (() => React.ReactNode) | undefined;
	treatmentAcceptancePlannedTotalRub?: (() => number) | undefined;
	money?: ((val: number | null | undefined) => string) | undefined;
	activeDoctorFullName?: string | null | undefined;
}

export const TreatmentPlanAcceptanceForm: React.FC<
	TreatmentPlanAcceptanceFormProps
> = React.memo(function TreatmentPlanAcceptanceForm(props) {
	const {
		normalizedTreatmentPlanAcceptanceVariant = defaultNormalizeVariant,
		dashboard,
		inferredTreatmentArea,
		renderClinicalToothRowsEditor,
		treatmentAcceptancePlannedTotalRub = () => 0,
		money = (v) => String(v ?? 0),
		activeDoctorFullName,
	} = props;

	const {
		treatmentAcceptanceVariant,
		setTreatmentAcceptanceVariant,
		treatmentAcceptanceClinicalGoal,
		setTreatmentAcceptanceClinicalGoal,
		treatmentAcceptanceDiagnosisSummary,
		setTreatmentAcceptanceDiagnosisSummary,
		treatmentAcceptanceTeethOrArea,
		setTreatmentAcceptanceTeethOrArea,
		treatmentAcceptanceStages,
		setTreatmentAcceptanceStages,
		treatmentAcceptanceEstimatedTotalRub,
		setTreatmentAcceptanceEstimatedTotalRub,
		treatmentAcceptanceEstimateValidUntil,
		setTreatmentAcceptanceEstimateValidUntil,
		treatmentAcceptancePaymentTerms,
		setTreatmentAcceptancePaymentTerms,
		treatmentAcceptanceRejectedAlternatives,
		setTreatmentAcceptanceRejectedAlternatives,
		treatmentAcceptanceRisks,
		setTreatmentAcceptanceRisks,
		treatmentAcceptanceWarrantyTerms,
		setTreatmentAcceptanceWarrantyTerms,
		treatmentAcceptanceDoctorFullName,
		setTreatmentAcceptanceDoctorFullName,
		treatmentAcceptanceAcceptedAt,
		setTreatmentAcceptanceAcceptedAt,
		treatmentAcceptanceQuestionsAnswered,
		setTreatmentAcceptanceQuestionsAnswered,
		treatmentAcceptanceAlternativesUnderstood,
		setTreatmentAcceptanceAlternativesUnderstood,
		treatmentAcceptanceCostChangeUnderstood,
		setTreatmentAcceptanceCostChangeUnderstood,
		treatmentAcceptanceRevisionAcknowledged,
		setTreatmentAcceptanceRevisionAcknowledged,
	} = useDocumentStore(useShallow((s) => ({ treatmentAcceptanceVariant: s.treatmentAcceptanceVariant, setTreatmentAcceptanceVariant: s.setTreatmentAcceptanceVariant, treatmentAcceptanceClinicalGoal: s.treatmentAcceptanceClinicalGoal, setTreatmentAcceptanceClinicalGoal: s.setTreatmentAcceptanceClinicalGoal, treatmentAcceptanceDiagnosisSummary: s.treatmentAcceptanceDiagnosisSummary, setTreatmentAcceptanceDiagnosisSummary: s.setTreatmentAcceptanceDiagnosisSummary, treatmentAcceptanceTeethOrArea: s.treatmentAcceptanceTeethOrArea, setTreatmentAcceptanceTeethOrArea: s.setTreatmentAcceptanceTeethOrArea, treatmentAcceptanceStages: s.treatmentAcceptanceStages, setTreatmentAcceptanceStages: s.setTreatmentAcceptanceStages, treatmentAcceptanceEstimatedTotalRub: s.treatmentAcceptanceEstimatedTotalRub, setTreatmentAcceptanceEstimatedTotalRub: s.setTreatmentAcceptanceEstimatedTotalRub, treatmentAcceptanceEstimateValidUntil: s.treatmentAcceptanceEstimateValidUntil, setTreatmentAcceptanceEstimateValidUntil: s.setTreatmentAcceptanceEstimateValidUntil, treatmentAcceptancePaymentTerms: s.treatmentAcceptancePaymentTerms, setTreatmentAcceptancePaymentTerms: s.setTreatmentAcceptancePaymentTerms, treatmentAcceptanceRejectedAlternatives: s.treatmentAcceptanceRejectedAlternatives, setTreatmentAcceptanceRejectedAlternatives: s.setTreatmentAcceptanceRejectedAlternatives, treatmentAcceptanceRisks: s.treatmentAcceptanceRisks, setTreatmentAcceptanceRisks: s.setTreatmentAcceptanceRisks, treatmentAcceptanceWarrantyTerms: s.treatmentAcceptanceWarrantyTerms, setTreatmentAcceptanceWarrantyTerms: s.setTreatmentAcceptanceWarrantyTerms, treatmentAcceptanceDoctorFullName: s.treatmentAcceptanceDoctorFullName, setTreatmentAcceptanceDoctorFullName: s.setTreatmentAcceptanceDoctorFullName, treatmentAcceptanceAcceptedAt: s.treatmentAcceptanceAcceptedAt, setTreatmentAcceptanceAcceptedAt: s.setTreatmentAcceptanceAcceptedAt, treatmentAcceptanceQuestionsAnswered: s.treatmentAcceptanceQuestionsAnswered, setTreatmentAcceptanceQuestionsAnswered: s.setTreatmentAcceptanceQuestionsAnswered, treatmentAcceptanceAlternativesUnderstood: s.treatmentAcceptanceAlternativesUnderstood, setTreatmentAcceptanceAlternativesUnderstood: s.setTreatmentAcceptanceAlternativesUnderstood, treatmentAcceptanceCostChangeUnderstood: s.treatmentAcceptanceCostChangeUnderstood, setTreatmentAcceptanceCostChangeUnderstood: s.setTreatmentAcceptanceCostChangeUnderstood, treatmentAcceptanceRevisionAcknowledged: s.treatmentAcceptanceRevisionAcknowledged, setTreatmentAcceptanceRevisionAcknowledged: s.setTreatmentAcceptanceRevisionAcknowledged })));

	return (
		<article className="document-payload-card">
			<div>
				<h3>Согласование плана лечения</h3>
				<p>
					Фиксирует выбранный вариант, этапы, сумму, срок действия сметы,
					альтернативы, риски и подтверждения пациента.
				</p>
			</div>
			<details className="document-manual-override">
				<summary
					style={{
						cursor: "pointer",
						fontWeight: 600,
						color: "var(--brand-700)",
						userSelect: "none",
					}}
				>
					<span
						style={{
							display: "inline-flex",
							alignItems: "center",
							gap: "6px",
						}}
					>
						<Edit3 size={13} aria-hidden="true" />
						Ручная корректировка полей (развернуть)
					</span>
				</summary>
				<div
					className="document-payload-collapsed-content"
					style={{
						marginTop: "16px",
						display: "flex",
						flexDirection: "column",
						gap: "16px",
					}}
				>
					<DenteSelect
						label="Выбранный вариант"
						options={[
							{ value: "urgent", label: "Срочный" },
							{ value: "standard", label: "Стандартный" },
							{ value: "optimal", label: "Оптимальный" },
							{ value: "staged", label: "Этапный" },
							{ value: "maintenance", label: "Поддерживающий" },
							{ value: "other", label: "Индивидуальный" },
						]}
						value={treatmentAcceptanceVariant}
						onChange={(value) =>
							setTreatmentAcceptanceVariant(
								normalizedTreatmentPlanAcceptanceVariant(value),
							)
						}
					/>
					<DenteTextarea
						label="Клиническая цель"
						value={treatmentAcceptanceClinicalGoal}
						onChange={(event) =>
							setTreatmentAcceptanceClinicalGoal(event.target.value)
						}
						rows={2}
					/>
					<DenteTextarea
						label="Диагноз или клиническое основание"
						value={treatmentAcceptanceDiagnosisSummary}
						onChange={(event) =>
							setTreatmentAcceptanceDiagnosisSummary(event.target.value)
						}
						placeholder={
							dashboard?.activeVisit?.diagnosis ||
							dashboard?.activeVisit?.complaint ||
							"диагноз, показание, жалобы и клиническая причина"
						}
						rows={2}
					/>
					<DenteInput
						label="Зубы или область"
						value={treatmentAcceptanceTeethOrArea}
						onChange={(event) =>
							setTreatmentAcceptanceTeethOrArea(event.target.value)
						}
						placeholder={
							inferredTreatmentArea || "FDI-коды зубов или область лечения"
						}
					/>
					{typeof renderClinicalToothRowsEditor === "function"
						? renderClinicalToothRowsEditor()
						: null}
					<div className="flex flex-col gap-1">
						<DenteTextarea
							label="Этапы"
							value={treatmentAcceptanceStages}
							onChange={(event) =>
								setTreatmentAcceptanceStages(event.target.value)
							}
							rows={5}
						/>
						<small>Формат строки: этап | услуги и объем | срок | сумма</small>
					</div>
					<div className="document-payload-row">
						<DenteInput
							label="Стоимость"
							inputMode="numeric"
							value={treatmentAcceptanceEstimatedTotalRub}
							onChange={(event) =>
								setTreatmentAcceptanceEstimatedTotalRub(event.target.value)
							}
							placeholder={
								treatmentAcceptancePlannedTotalRub()
									? money(treatmentAcceptancePlannedTotalRub())
									: "сумма цифрами, копейки после запятой"
							}
						/>
						<DenteInput
							label="Смета действует до"
							value={treatmentAcceptanceEstimateValidUntil}
							onChange={(event) =>
								setTreatmentAcceptanceEstimateValidUntil(event.target.value)
							}
						/>
					</div>
					<DenteTextarea
						label="Условия оплаты"
						value={treatmentAcceptancePaymentTerms}
						onChange={(event) =>
							setTreatmentAcceptancePaymentTerms(event.target.value)
						}
						rows={2}
					/>
					<DenteTextarea
						label="Отклоненные или отложенные альтернативы"
						value={treatmentAcceptanceRejectedAlternatives}
						onChange={(event) =>
							setTreatmentAcceptanceRejectedAlternatives(event.target.value)
						}
						rows={4}
					/>
					<DenteTextarea
						label="Риски и ограничения"
						value={treatmentAcceptanceRisks}
						onChange={(event) => setTreatmentAcceptanceRisks(event.target.value)}
						rows={4}
					/>
					<DenteTextarea
						label="Гарантия и контроль"
						value={treatmentAcceptanceWarrantyTerms}
						onChange={(event) =>
							setTreatmentAcceptanceWarrantyTerms(event.target.value)
						}
						rows={3}
					/>
					<div className="document-payload-row">
						<DenteInput
							label="Врач"
							value={treatmentAcceptanceDoctorFullName}
							onChange={(event) =>
								setTreatmentAcceptanceDoctorFullName(event.target.value)
							}
							placeholder={activeDoctorFullName ?? "лечащий врач"}
						/>
						<DenteInput
							label="Дата согласования"
							value={treatmentAcceptanceAcceptedAt}
							onChange={(event) =>
								setTreatmentAcceptanceAcceptedAt(event.target.value)
							}
						/>
					</div>
					<DenteCheckbox
						containerClassName="document-payload-checkbox"
						checked={treatmentAcceptanceQuestionsAnswered}
						label="Пациент получил ответы на вопросы"
						onCheckedChange={(checked) =>
							setTreatmentAcceptanceQuestionsAnswered(checked)
						}
					/>
					<DenteCheckbox
						containerClassName="document-payload-checkbox"
						checked={treatmentAcceptanceAlternativesUnderstood}
						label="Альтернативы и отказ от лечения объяснены"
						onCheckedChange={(checked) =>
							setTreatmentAcceptanceAlternativesUnderstood(checked)
						}
					/>
					<DenteCheckbox
						containerClassName="document-payload-checkbox"
						checked={treatmentAcceptanceCostChangeUnderstood}
						label="Пациент понимает, что стоимость может измениться при новых данных"
						onCheckedChange={(checked) =>
							setTreatmentAcceptanceCostChangeUnderstood(checked)
						}
					/>
					<DenteCheckbox
						containerClassName="document-payload-checkbox"
						checked={treatmentAcceptanceRevisionAcknowledged}
						label="Существенное изменение плана требует нового согласования"
						onCheckedChange={(checked) =>
							setTreatmentAcceptanceRevisionAcknowledged(checked)
						}
					/>
				</div>
			</details>
		</article>
	);
});
