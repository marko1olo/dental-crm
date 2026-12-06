import React from "react";
import { Edit3 } from "lucide-react";
import { postVisitCareTopicSchema, type PostVisitCareTopic } from "@dental/shared";
import { DenteButton } from "../../ui/index.js";
import { useDocumentStore } from "../../../store/documentStore";
import type { DocumentFormSwitchDashboardHints } from "../tabs/formSwitch/documentFormSwitchTypes";
import { useShallow } from "zustand/react/shallow";

export interface PostVisitRecommendationsFormProps {
	typedPostVisitCareTopicOptions?: Array<{
		value: PostVisitCareTopic;
		label: string;
	}> | undefined;
	changePostVisitCareTopic?: ((topic: PostVisitCareTopic) => void) | undefined;
	normalizedPostVisitCareTopic?: ((val: string) => PostVisitCareTopic) | undefined;
	markPostVisitManualEdited?: (() => void) | undefined;
	activeDoctorFullName?: string | null | undefined;
	applyPostVisitCarePreset?: ((
		topic: PostVisitCareTopic,
		opts?: { force?: boolean },
	) => void) | undefined;
	postVisitPresetFeedback?: string | null | undefined;
	postVisitManualEdited?: boolean | undefined;
	dashboard?: DocumentFormSwitchDashboardHints | undefined;
	inferredTreatmentArea?: string | null | undefined;
}

const POST_VISIT_TOPIC_BUTTONS: ReadonlyArray<{
	readonly topic: PostVisitCareTopic;
	readonly label: string;
}> = [
	{ topic: "extraction", label: "Удаление" },
	{ topic: "implantation", label: "Имплантация" },
	{ topic: "surgery_aftercare", label: "Хирургия и остеопластика" },
	{ topic: "fixation_aftercare", label: "Фиксация коронок/виниров" },
	{ topic: "filling_restoration", label: "Пломба / реставрация" },
	{ topic: "endo", label: "Эндодонтия" },
	{ topic: "hygiene", label: "Гигиена" },
	{ topic: "orthodontics", label: "Ортодонтия и элайнеры" },
];

function defaultNormalizePostVisitCareTopic(value: string): PostVisitCareTopic {
	const parsed = postVisitCareTopicSchema.safeParse(value);
	return parsed.success ? parsed.data : "other";
}

export const PostVisitRecommendationsForm: React.FC<
	PostVisitRecommendationsFormProps
> = React.memo(function PostVisitRecommendationsForm(props) {
	const {
		typedPostVisitCareTopicOptions = [],
		changePostVisitCareTopic,
		normalizedPostVisitCareTopic = defaultNormalizePostVisitCareTopic,
		markPostVisitManualEdited,
		activeDoctorFullName,
		applyPostVisitCarePreset,
		postVisitPresetFeedback,
		postVisitManualEdited,
		dashboard,
		inferredTreatmentArea,
	} = props;

	const handleTopicChange = (topic: PostVisitCareTopic) => {
		if (changePostVisitCareTopic) {
			changePostVisitCareTopic(topic);
		} else {
			useDocumentStore.getState().setPostVisitCareTopic(topic);
		}
		if (applyPostVisitCarePreset) {
			applyPostVisitCarePreset(topic, { force: true });
		}
	};

	const handleManualEdit = () => {
		if (markPostVisitManualEdited) {
			markPostVisitManualEdited();
		}
	};

	const {
		postVisitCareTopic,
		postVisitDoctorFullName,
		setPostVisitDoctorFullName,
		postVisitProcedureName,
		setPostVisitProcedureName,
		postVisitToothOrArea,
		setPostVisitToothOrArea,
		postVisitPerformedAt,
		setPostVisitPerformedAt,
		postVisitAllowedAfter,
		setPostVisitAllowedAfter,
		postVisitRestrictions,
		setPostVisitRestrictions,
		postVisitMedicationAndRinsePlan,
		setPostVisitMedicationAndRinsePlan,
		postVisitHygieneInstructions,
		setPostVisitHygieneInstructions,
		postVisitNutritionInstructions,
		setPostVisitNutritionInstructions,
		postVisitUrgentWarningSigns,
		setPostVisitUrgentWarningSigns,
		postVisitFollowUpAt,
		setPostVisitFollowUpAt,
		postVisitClinicContactInstruction,
		setPostVisitClinicContactInstruction,
		postVisitTelegramSummary,
		setPostVisitTelegramSummary,
		postVisitPrintedCopyReceived,
		setPostVisitPrintedCopyReceived,
		postVisitUrgentSignsUnderstood,
		setPostVisitUrgentSignsUnderstood,
		postVisitTelegramSafe,
		setPostVisitTelegramSafe,
	} = useDocumentStore(useShallow((s) => ({ postVisitCareTopic: s.postVisitCareTopic, postVisitDoctorFullName: s.postVisitDoctorFullName, setPostVisitDoctorFullName: s.setPostVisitDoctorFullName, postVisitProcedureName: s.postVisitProcedureName, setPostVisitProcedureName: s.setPostVisitProcedureName, postVisitToothOrArea: s.postVisitToothOrArea, setPostVisitToothOrArea: s.setPostVisitToothOrArea, postVisitPerformedAt: s.postVisitPerformedAt, setPostVisitPerformedAt: s.setPostVisitPerformedAt, postVisitAllowedAfter: s.postVisitAllowedAfter, setPostVisitAllowedAfter: s.setPostVisitAllowedAfter, postVisitRestrictions: s.postVisitRestrictions, setPostVisitRestrictions: s.setPostVisitRestrictions, postVisitMedicationAndRinsePlan: s.postVisitMedicationAndRinsePlan, setPostVisitMedicationAndRinsePlan: s.setPostVisitMedicationAndRinsePlan, postVisitHygieneInstructions: s.postVisitHygieneInstructions, setPostVisitHygieneInstructions: s.setPostVisitHygieneInstructions, postVisitNutritionInstructions: s.postVisitNutritionInstructions, setPostVisitNutritionInstructions: s.setPostVisitNutritionInstructions, postVisitUrgentWarningSigns: s.postVisitUrgentWarningSigns, setPostVisitUrgentWarningSigns: s.setPostVisitUrgentWarningSigns, postVisitFollowUpAt: s.postVisitFollowUpAt, setPostVisitFollowUpAt: s.setPostVisitFollowUpAt, postVisitClinicContactInstruction: s.postVisitClinicContactInstruction, setPostVisitClinicContactInstruction: s.setPostVisitClinicContactInstruction, postVisitTelegramSummary: s.postVisitTelegramSummary, setPostVisitTelegramSummary: s.setPostVisitTelegramSummary, postVisitPrintedCopyReceived: s.postVisitPrintedCopyReceived, setPostVisitPrintedCopyReceived: s.setPostVisitPrintedCopyReceived, postVisitUrgentSignsUnderstood: s.postVisitUrgentSignsUnderstood, setPostVisitUrgentSignsUnderstood: s.setPostVisitUrgentSignsUnderstood, postVisitTelegramSafe: s.postVisitTelegramSafe, setPostVisitTelegramSafe: s.setPostVisitTelegramSafe })));

	return (
		<article className="document-payload-card">
			<div>
				<h3>Рекомендации после приема</h3>
				<p>
					Структурированная памятка для пациента и короткий текст для
					Telegram-бота клиники.
				</p>
			</div>
			<div
				style={{
					display: "flex",
					flexWrap: "wrap",
					gap: "6px",
					marginTop: "8px",
					marginBottom: "12px",
				}}
			>
				{POST_VISIT_TOPIC_BUTTONS.map((btn) => (
					<DenteButton
						key={btn.topic}
						type="button"
						variant="secondary"
						size="sm"
						className={postVisitCareTopic === btn.topic ? "bg-[var(--primary)]/15 text-[var(--primary)] border-[var(--primary)] font-semibold" : ""}
						onClick={() => {
							handleTopicChange(btn.topic);
						}}
					>
						{btn.label}
					</DenteButton>
				))}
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
					<div className="document-payload-row">
						<label>
							Блок
							<select
								value={postVisitCareTopic}
								onChange={(event) =>
									handleTopicChange(
										normalizedPostVisitCareTopic(event.target.value),
									)
								}
							>
								{typedPostVisitCareTopicOptions.map((option) => (
									<option key={option.value} value={option.value}>
										{option.label}
									</option>
								))}
							</select>
						</label>
						<label>
							Врач
							<input
								value={postVisitDoctorFullName}
								onChange={(event) => {
									handleManualEdit();
									setPostVisitDoctorFullName(event.target.value);
								}}
								placeholder={activeDoctorFullName ?? "лечащий врач"}
							/>
						</label>
					</div>
					<div className="document-payload-actions">
						<DenteButton
							variant="secondary"
							size="md"
							type="button"
							onClick={() =>
								applyPostVisitCarePreset?.(postVisitCareTopic, { force: true })
							}
						>
							Подставить памятку для темы
						</DenteButton>
						<small
							className={
								postVisitPresetFeedback
									? "document-action-guidance"
									: undefined
							}
							role={postVisitPresetFeedback ? "status" : undefined}
							aria-live={postVisitPresetFeedback ? "polite" : undefined}
						>
							{postVisitPresetFeedback
								? postVisitPresetFeedback
								: postVisitManualEdited
									? "Ручные правки сохранены; смена темы не перезапишет текст без этой кнопки."
									: "Тема автоматически подставляет готовые ограничения, уход, питание, тревожные признаки и короткий Telegram-текст."}
						</small>
					</div>
					<label>
						Процедура
						<textarea
							value={postVisitProcedureName}
							onChange={(event) => {
								handleManualEdit();
								setPostVisitProcedureName(event.target.value);
							}}
							placeholder={
								dashboard?.activeVisit?.treatmentPlan ||
								"что выполнено на приеме"
							}
							rows={2}
						/>
					</label>
					<div className="document-payload-row">
						<label>
							Зубы или область
							<input
								value={postVisitToothOrArea}
								onChange={(event) => {
									handleManualEdit();
									setPostVisitToothOrArea(event.target.value);
								}}
								placeholder={inferredTreatmentArea || "FDI / область лечения"}
							/>
						</label>
						<label>
							Дата приема
							<input
								value={postVisitPerformedAt}
								onChange={(event) => {
									handleManualEdit();
									setPostVisitPerformedAt(event.target.value);
								}}
							/>
						</label>
					</div>
					<label>
						Когда можно
						<textarea
							value={postVisitAllowedAfter}
							onChange={(event) => {
								handleManualEdit();
								setPostVisitAllowedAfter(event.target.value);
							}}
							rows={3}
						/>
					</label>
					<label>
						Временные ограничения
						<textarea
							value={postVisitRestrictions}
							onChange={(event) => {
								handleManualEdit();
								setPostVisitRestrictions(event.target.value);
							}}
							rows={4}
						/>
					</label>
					<label>
						Назначения, препараты, полоскания
						<textarea
							value={postVisitMedicationAndRinsePlan}
							onChange={(event) => {
								handleManualEdit();
								setPostVisitMedicationAndRinsePlan(event.target.value);
							}}
							rows={4}
						/>
					</label>
					<label>
						Гигиена
						<textarea
							value={postVisitHygieneInstructions}
							onChange={(event) => {
								handleManualEdit();
								setPostVisitHygieneInstructions(event.target.value);
							}}
							rows={3}
						/>
					</label>
					<label>
						Питание
						<textarea
							value={postVisitNutritionInstructions}
							onChange={(event) => {
								handleManualEdit();
								setPostVisitNutritionInstructions(event.target.value);
							}}
							rows={3}
						/>
					</label>
					<label>
						Тревожные признаки
						<textarea
							value={postVisitUrgentWarningSigns}
							onChange={(event) => {
								handleManualEdit();
								setPostVisitUrgentWarningSigns(event.target.value);
							}}
							rows={4}
						/>
					</label>
					<div className="document-payload-row">
						<label>
							Контрольный прием
							<input
								value={postVisitFollowUpAt}
								onChange={(event) => {
									handleManualEdit();
									setPostVisitFollowUpAt(event.target.value);
								}}
								placeholder="дата или условие контроля"
							/>
						</label>
						<label>
							Контакт клиники
							<input
								value={postVisitClinicContactInstruction}
								onChange={(event) => {
									handleManualEdit();
									setPostVisitClinicContactInstruction(event.target.value);
								}}
							/>
						</label>
					</div>
					<label>
						Короткий текст для Telegram
						<textarea
							value={postVisitTelegramSummary}
							onChange={(event) => {
								handleManualEdit();
								setPostVisitTelegramSummary(event.target.value);
							}}
							rows={3}
						/>
					</label>
					<label className="document-payload-checkbox">
						<input
							checked={postVisitPrintedCopyReceived}
							type="checkbox"
							onChange={(event) =>
								setPostVisitPrintedCopyReceived(event.target.checked)
							}
						/>
						Пациент получил памятку
					</label>
					<label className="document-payload-checkbox">
						<input
							checked={postVisitUrgentSignsUnderstood}
							type="checkbox"
							onChange={(event) =>
								setPostVisitUrgentSignsUnderstood(event.target.checked)
							}
						/>
						Пациент понимает тревожные признаки
					</label>
					<label className="document-payload-checkbox">
						<input
							checked={postVisitTelegramSafe}
							type="checkbox"
							onChange={(event) =>
								setPostVisitTelegramSafe(event.target.checked)
							}
						/>
						Telegram-текст не раскрывает лишние медицинские подробности
					</label>
				</div>
			</details>
		</article>
	);
});
