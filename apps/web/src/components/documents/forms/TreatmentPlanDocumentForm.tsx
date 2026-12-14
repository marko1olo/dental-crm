import React from "react";
import { FileEdit } from "lucide-react";
import { useDocumentStore } from "../../../store/documentStore";
import { DenteCheckbox, DenteInput, DenteTextarea } from "../../ui/index.js";

interface TreatmentPlanDocumentFormProps {
	activeDoctorFullName?: string | null;
	activeVisitComplaint?: string | null;
	activeVisitDiagnosis?: string | null;
	inferredTreatmentArea?: string | null;
	plannedTotalFormatted?: string | null;
	renderToothRowsEditor?: () => React.ReactNode;
}

export const TreatmentPlanDocumentForm: React.FC<
	TreatmentPlanDocumentFormProps
> = React.memo(({
	activeDoctorFullName,
	activeVisitComplaint,
	activeVisitDiagnosis,
	inferredTreatmentArea,
	plannedTotalFormatted,
	renderToothRowsEditor,
}) => {
	const treatmentPlanClinicalReason = useDocumentStore(
		(state) => state.treatmentPlanClinicalReason,
	);
	const setTreatmentPlanClinicalReason = useDocumentStore(
		(state) => state.setTreatmentPlanClinicalReason,
	);
	const treatmentPlanDiagnosisSummary = useDocumentStore(
		(state) => state.treatmentPlanDiagnosisSummary,
	);
	const setTreatmentPlanDiagnosisSummary = useDocumentStore(
		(state) => state.setTreatmentPlanDiagnosisSummary,
	);
	const treatmentPlanTeethOrArea = useDocumentStore(
		(state) => state.treatmentPlanTeethOrArea,
	);
	const setTreatmentPlanTeethOrArea = useDocumentStore(
		(state) => state.setTreatmentPlanTeethOrArea,
	);
	const treatmentPlanEstimatedTotalRub = useDocumentStore(
		(state) => state.treatmentPlanEstimatedTotalRub,
	);
	const setTreatmentPlanEstimatedTotalRub = useDocumentStore(
		(state) => state.setTreatmentPlanEstimatedTotalRub,
	);
	const treatmentPlanGoals = useDocumentStore(
		(state) => state.treatmentPlanGoals,
	);
	const setTreatmentPlanGoals = useDocumentStore(
		(state) => state.setTreatmentPlanGoals,
	);
	const treatmentPlanStages = useDocumentStore(
		(state) => state.treatmentPlanStages,
	);
	const setTreatmentPlanStages = useDocumentStore(
		(state) => state.setTreatmentPlanStages,
	);
	const treatmentPlanAlternatives = useDocumentStore(
		(state) => state.treatmentPlanAlternatives,
	);
	const setTreatmentPlanAlternatives = useDocumentStore(
		(state) => state.setTreatmentPlanAlternatives,
	);
	const treatmentPlanRisks = useDocumentStore(
		(state) => state.treatmentPlanRisks,
	);
	const setTreatmentPlanRisks = useDocumentStore(
		(state) => state.setTreatmentPlanRisks,
	);
	const treatmentPlanPrognosis = useDocumentStore(
		(state) => state.treatmentPlanPrognosis,
	);
	const setTreatmentPlanPrognosis = useDocumentStore(
		(state) => state.setTreatmentPlanPrognosis,
	);
	const treatmentPlanControlPlan = useDocumentStore(
		(state) => state.treatmentPlanControlPlan,
	);
	const setTreatmentPlanControlPlan = useDocumentStore(
		(state) => state.setTreatmentPlanControlPlan,
	);
	const treatmentPlanDoctorFullName = useDocumentStore(
		(state) => state.treatmentPlanDoctorFullName,
	);
	const setTreatmentPlanDoctorFullName = useDocumentStore(
		(state) => state.setTreatmentPlanDoctorFullName,
	);
	const treatmentPlanPlannedAt = useDocumentStore(
		(state) => state.treatmentPlanPlannedAt,
	);
	const setTreatmentPlanPlannedAt = useDocumentStore(
		(state) => state.setTreatmentPlanPlannedAt,
	);
	const treatmentPlanQuestionsAnswered = useDocumentStore(
		(state) => state.treatmentPlanQuestionsAnswered,
	);
	const setTreatmentPlanQuestionsAnswered = useDocumentStore(
		(state) => state.setTreatmentPlanQuestionsAnswered,
	);
	const treatmentPlanSeparateConsentAcknowledged = useDocumentStore(
		(state) => state.treatmentPlanSeparateConsentAcknowledged,
	);
	const setTreatmentPlanSeparateConsentAcknowledged = useDocumentStore(
		(state) => state.setTreatmentPlanSeparateConsentAcknowledged,
	);
	const treatmentPlanNewApprovalAcknowledged = useDocumentStore(
		(state) => state.treatmentPlanNewApprovalAcknowledged,
	);
	const setTreatmentPlanNewApprovalAcknowledged = useDocumentStore(
		(state) => state.setTreatmentPlanNewApprovalAcknowledged,
	);

	return (
		<article className="document-payload-card">
			<div>
				<h3>План лечения</h3>
				<p>
					Клиническая логика, этапы, альтернативы, риски и контроль до
					отдельного согласия на вмешательство.
				</p>
			</div>
			<details
				className="document-manual-override"
				style={{
					background: "var(--surface-100)",
					padding: "12px 16px",
					borderRadius: "8px",
					border: "1px solid var(--line)",
					marginTop: "16px",
				}}
			>
				<summary
					style={{
						cursor: "pointer",
						fontWeight: 600,
						color: "var(--brand-700)",
						userSelect: "none",
						display: "inline-flex",
						alignItems: "center",
						gap: "6px",
					}}
				>
					<FileEdit size={14} className="text-slate-500 shrink-0" aria-hidden="true" />
					<span>Ручная корректировка полей (развернуть)</span>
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
					<DenteTextarea
						label="Повод обращения"
						value={treatmentPlanClinicalReason}
						onChange={(event) => setTreatmentPlanClinicalReason(event.target.value)}
						placeholder={
							activeVisitComplaint ||
							"жалоба, запрос пациента или причина планирования"
						}
						rows={2}
					/>
					<DenteTextarea
						label="Диагноз или клиническое основание"
						value={treatmentPlanDiagnosisSummary}
						onChange={(event) => setTreatmentPlanDiagnosisSummary(event.target.value)}
						placeholder={
							activeVisitDiagnosis ||
							activeVisitComplaint ||
							"диагноз, предварительное заключение, данные осмотра"
						}
						rows={2}
					/>
					<div className="document-payload-row">
						<DenteInput
							label="Зубы или область"
							value={treatmentPlanTeethOrArea}
							onChange={(event) => setTreatmentPlanTeethOrArea(event.target.value)}
							placeholder={
								inferredTreatmentArea ||
								"FDI-коды зубов или область лечения"
							}
						/>
						<DenteInput
							label="Ориентировочная стоимость"
							inputMode="numeric"
							value={treatmentPlanEstimatedTotalRub}
							onChange={(event) => setTreatmentPlanEstimatedTotalRub(event.target.value)}
							placeholder={
								plannedTotalFormatted ||
								"сумма цифрами, копейки после запятой"
							}
						/>
					</div>
					<DenteTextarea
						label="Цели лечения"
						value={treatmentPlanGoals}
						onChange={(event) => setTreatmentPlanGoals(event.target.value)}
						rows={4}
					/>
					{typeof renderToothRowsEditor === "function" ? renderToothRowsEditor() : null}
					<div className="flex flex-col gap-1">
						<DenteTextarea
							label="Этапы"
							value={treatmentPlanStages}
							onChange={(event) => setTreatmentPlanStages(event.target.value)}
							rows={6}
						/>
						<small>
							Формат строки: этап | услуги и объем | срок | клинические
							заметки | сумма
						</small>
					</div>
					<DenteTextarea
						label="Альтернативы"
						value={treatmentPlanAlternatives}
						onChange={(event) => setTreatmentPlanAlternatives(event.target.value)}
						rows={4}
					/>
					<DenteTextarea
						label="Риски и ограничения"
						value={treatmentPlanRisks}
						onChange={(event) => setTreatmentPlanRisks(event.target.value)}
						rows={4}
					/>
					<DenteTextarea
						label="Прогноз и ограничения прогноза"
						value={treatmentPlanPrognosis}
						onChange={(event) => setTreatmentPlanPrognosis(event.target.value)}
						rows={3}
					/>
					<DenteTextarea
						label="Контроль"
						value={treatmentPlanControlPlan}
						onChange={(event) => setTreatmentPlanControlPlan(event.target.value)}
						rows={2}
					/>
					<div className="document-payload-row">
						<DenteInput
							label="Врач"
							value={treatmentPlanDoctorFullName}
							onChange={(event) => setTreatmentPlanDoctorFullName(event.target.value)}
							placeholder={activeDoctorFullName ?? "лечащий врач"}
						/>
						<DenteInput
							label="Дата плана"
							value={treatmentPlanPlannedAt}
							onChange={(event) => setTreatmentPlanPlannedAt(event.target.value)}
						/>
					</div>
					<DenteCheckbox
						containerClassName="document-payload-checkbox"
						checked={treatmentPlanQuestionsAnswered}
						label="Пациент получил ответы на вопросы по плану"
						onCheckedChange={(checked) => setTreatmentPlanQuestionsAnswered(checked)}
					/>
					<DenteCheckbox
						containerClassName="document-payload-checkbox"
						checked={treatmentPlanSeparateConsentAcknowledged}
						label="План лечения не заменяет отдельное информированное согласие"
						onCheckedChange={(checked) => setTreatmentPlanSeparateConsentAcknowledged(checked)}
					/>
					<DenteCheckbox
						containerClassName="document-payload-checkbox"
						checked={treatmentPlanNewApprovalAcknowledged}
						label="Изменение диагноза, объема, сроков или стоимости требует нового согласования"
						onCheckedChange={(checked) => setTreatmentPlanNewApprovalAcknowledged(checked)}
					/>
				</div>
			</details>
		</article>
	);
});

TreatmentPlanDocumentForm.displayName = "TreatmentPlanDocumentForm";
