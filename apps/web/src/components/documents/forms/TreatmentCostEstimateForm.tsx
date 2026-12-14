import React from "react";
import { Edit3 } from "lucide-react";
import { DenteButton, DenteCheckbox, DenteInput, DenteTextarea } from "../../ui/index.js";
import { useDocumentStore } from "../../../store/documentStore";
import { appendChipToText } from "../documentChipText";
import type { DocumentPlannedServiceLine } from "../tabs/formSwitch/documentFormSwitchTypes";
import { useShallow } from "zustand/react/shallow";

export interface TreatmentCostEstimateFormProps {
	treatmentEstimatePatientOrPayerFullNameValue?: (() => string) | undefined;
	treatmentEstimateTreatmentBasisValue?: (() => string) | undefined;
	treatmentEstimateTotalRubValue?: (() => number) | undefined;
	activeDoctorFullName?: string | null | undefined;
	money?: ((val: number | null | undefined) => string) | undefined;
	plannedServiceLinesForFinancialPayload?: (() => readonly DocumentPlannedServiceLine[]) | undefined;
}

export const TreatmentCostEstimateForm: React.FC<TreatmentCostEstimateFormProps> =
	React.memo(function TreatmentCostEstimateForm(props) {
		const {
			treatmentEstimatePatientOrPayerFullNameValue = () => "",
			treatmentEstimateTreatmentBasisValue = () => "",
			treatmentEstimateTotalRubValue = () => 0,
			activeDoctorFullName,
			money = (v) => String(v ?? 0),
			plannedServiceLinesForFinancialPayload = () => [],
		} = props;

		const {
			treatmentEstimateNumber,
			setTreatmentEstimateNumber,
			treatmentEstimateDate,
			setTreatmentEstimateDate,
			treatmentEstimatePatientOrPayerFullName,
			setTreatmentEstimatePatientOrPayerFullName,
			treatmentEstimateValidUntil,
			setTreatmentEstimateValidUntil,
			treatmentEstimateTreatmentBasis,
			setTreatmentEstimateTreatmentBasis,
			treatmentEstimateTotalRub,
			setTreatmentEstimateTotalRub,
			treatmentEstimateDoctorFullName,
			setTreatmentEstimateDoctorFullName,
			treatmentEstimatePriceChangeRules,
			setTreatmentEstimatePriceChangeRules,
			treatmentEstimateExcludedItems,
			setTreatmentEstimateExcludedItems,
			treatmentEstimatePaymentMilestoneNotes,
			setTreatmentEstimatePaymentMilestoneNotes,
			treatmentEstimateAdminFullName,
			setTreatmentEstimateAdminFullName,
			treatmentEstimateSignedAt,
			setTreatmentEstimateSignedAt,
			treatmentEstimatePreliminaryConfirmed,
			setTreatmentEstimatePreliminaryConfirmed,
			treatmentEstimateScopeConfirmed,
			setTreatmentEstimateScopeConfirmed,
			treatmentEstimateFiscalNoticeConfirmed,
			setTreatmentEstimateFiscalNoticeConfirmed,
			treatmentEstimateChangeRulesConfirmed,
			setTreatmentEstimateChangeRulesConfirmed,
		} = useDocumentStore(useShallow((s) => ({ treatmentEstimateNumber: s.treatmentEstimateNumber, setTreatmentEstimateNumber: s.setTreatmentEstimateNumber, treatmentEstimateDate: s.treatmentEstimateDate, setTreatmentEstimateDate: s.setTreatmentEstimateDate, treatmentEstimatePatientOrPayerFullName: s.treatmentEstimatePatientOrPayerFullName, setTreatmentEstimatePatientOrPayerFullName: s.setTreatmentEstimatePatientOrPayerFullName, treatmentEstimateValidUntil: s.treatmentEstimateValidUntil, setTreatmentEstimateValidUntil: s.setTreatmentEstimateValidUntil, treatmentEstimateTreatmentBasis: s.treatmentEstimateTreatmentBasis, setTreatmentEstimateTreatmentBasis: s.setTreatmentEstimateTreatmentBasis, treatmentEstimateTotalRub: s.treatmentEstimateTotalRub, setTreatmentEstimateTotalRub: s.setTreatmentEstimateTotalRub, treatmentEstimateDoctorFullName: s.treatmentEstimateDoctorFullName, setTreatmentEstimateDoctorFullName: s.setTreatmentEstimateDoctorFullName, treatmentEstimatePriceChangeRules: s.treatmentEstimatePriceChangeRules, setTreatmentEstimatePriceChangeRules: s.setTreatmentEstimatePriceChangeRules, treatmentEstimateExcludedItems: s.treatmentEstimateExcludedItems, setTreatmentEstimateExcludedItems: s.setTreatmentEstimateExcludedItems, treatmentEstimatePaymentMilestoneNotes: s.treatmentEstimatePaymentMilestoneNotes, setTreatmentEstimatePaymentMilestoneNotes: s.setTreatmentEstimatePaymentMilestoneNotes, treatmentEstimateAdminFullName: s.treatmentEstimateAdminFullName, setTreatmentEstimateAdminFullName: s.setTreatmentEstimateAdminFullName, treatmentEstimateSignedAt: s.treatmentEstimateSignedAt, setTreatmentEstimateSignedAt: s.setTreatmentEstimateSignedAt, treatmentEstimatePreliminaryConfirmed: s.treatmentEstimatePreliminaryConfirmed, setTreatmentEstimatePreliminaryConfirmed: s.setTreatmentEstimatePreliminaryConfirmed, treatmentEstimateScopeConfirmed: s.treatmentEstimateScopeConfirmed, setTreatmentEstimateScopeConfirmed: s.setTreatmentEstimateScopeConfirmed, treatmentEstimateFiscalNoticeConfirmed: s.treatmentEstimateFiscalNoticeConfirmed, setTreatmentEstimateFiscalNoticeConfirmed: s.setTreatmentEstimateFiscalNoticeConfirmed, treatmentEstimateChangeRulesConfirmed: s.treatmentEstimateChangeRulesConfirmed, setTreatmentEstimateChangeRulesConfirmed: s.setTreatmentEstimateChangeRulesConfirmed })));

		return (
			<article className="document-payload-card">
				<div>
					<h3>Смета лечения</h3>
					<p>
						Предварительный расчет с составом услуг, сроком действия,
						исключениями и правилами изменения цены.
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
						<div className="document-payload-row">
							<DenteInput
								label="Номер сметы"
								value={treatmentEstimateNumber}
								onChange={(event) => setTreatmentEstimateNumber(event.target.value)}
								placeholder="например: СМ-2026-001"
							/>
							<DenteInput
								label="Дата сметы"
								value={treatmentEstimateDate}
								onChange={(event) => setTreatmentEstimateDate(event.target.value)}
							/>
						</div>
						<div className="document-payload-row">
							<DenteInput
								label="Пациент или плательщик"
								value={treatmentEstimatePatientOrPayerFullName}
								onChange={(event) =>
									setTreatmentEstimatePatientOrPayerFullName(event.target.value)
								}
								placeholder={
									treatmentEstimatePatientOrPayerFullNameValue() ||
									"ФИО пациента или плательщика"
								}
							/>
							<DenteInput
								label="Смета действует до"
								value={treatmentEstimateValidUntil}
								onChange={(event) => setTreatmentEstimateValidUntil(event.target.value)}
								placeholder="дата или условие действия сметы"
							/>
						</div>
						<div className="flex flex-col gap-1">
							<DenteTextarea
								label="Основание лечения"
								value={treatmentEstimateTreatmentBasis}
								onChange={(event) =>
									setTreatmentEstimateTreatmentBasis(event.target.value)
								}
								placeholder={treatmentEstimateTreatmentBasisValue()}
								rows={3}
							/>
							<div
								className="quick-chips-row"
								style={{ marginTop: "6px", flexWrap: "wrap" }}
							>
								{[
									"Кариес дентина",
									"Острый пульпит",
									"Частичная адентия",
									"Хронический периодонтит",
									"Осмотр и профгигиена",
								].map((chip) => (
									<DenteButton
										key={chip}
										type="button"
										variant="secondary"
										size="sm"
										className="quick-chip quick-chip--sm"
										onClick={() =>
											setTreatmentEstimateTreatmentBasis(
												appendChipToText(
													treatmentEstimateTreatmentBasis,
													chip,
												),
											)
										}
									>
										+ {chip}
									</DenteButton>
								))}
							</div>
						</div>
						<div className="document-payload-row">
							<DenteInput
								label="Итого по смете"
								inputMode="numeric"
								value={treatmentEstimateTotalRub}
								onChange={(event) => setTreatmentEstimateTotalRub(event.target.value)}
								placeholder={
									treatmentEstimateTotalRubValue()
										? money(treatmentEstimateTotalRubValue())
										: "сумма цифрами, копейки после запятой"
								}
							/>
							<DenteInput
								label="Ответственный врач"
								value={treatmentEstimateDoctorFullName}
								onChange={(event) =>
									setTreatmentEstimateDoctorFullName(event.target.value)
								}
								placeholder={activeDoctorFullName ?? "лечащий врач"}
							/>
						</div>
						<DenteTextarea
							label="Правила изменения цены"
							value={treatmentEstimatePriceChangeRules}
							onChange={(event) =>
								setTreatmentEstimatePriceChangeRules(event.target.value)
							}
							rows={3}
						/>
						<div className="flex flex-col gap-1">
							<DenteTextarea
								label="Не входит в текущую смету"
								value={treatmentEstimateExcludedItems}
								onChange={(event) =>
									setTreatmentEstimateExcludedItems(event.target.value)
								}
								rows={4}
							/>
							<div
								className="quick-chips-row"
								style={{ marginTop: "6px", flexWrap: "wrap" }}
							>
								{[
									"Рентгенологические снимки",
									"Анестезия",
									"Дополнительные материалы",
									"Консультации смежных специалистов",
									"Удаление зубов",
								].map((chip) => (
									<DenteButton
										key={chip}
										type="button"
										variant="secondary"
										size="sm"
										className="quick-chip quick-chip--sm"
										onClick={() =>
											setTreatmentEstimateExcludedItems(
												appendChipToText(
													treatmentEstimateExcludedItems,
													chip,
												),
											)
										}
									>
										+ {chip}
									</DenteButton>
								))}
							</div>
						</div>
						<div className="flex flex-col gap-1">
							<DenteTextarea
								label="Условия оплаты"
								value={treatmentEstimatePaymentMilestoneNotes}
								onChange={(event) =>
									setTreatmentEstimatePaymentMilestoneNotes(event.target.value)
								}
								rows={3}
							/>
							<div
								className="quick-chips-row"
								style={{ marginTop: "6px", flexWrap: "wrap" }}
							>
								{[
									"100% предоплата",
									"Оплата по факту",
									"Аванс 50%",
									"Оплата поэтапно",
									"В рассрочку",
								].map((chip) => (
									<DenteButton
										key={chip}
										type="button"
										variant="secondary"
										size="sm"
										className="quick-chip quick-chip--sm"
										onClick={() =>
											setTreatmentEstimatePaymentMilestoneNotes(
												appendChipToText(
													treatmentEstimatePaymentMilestoneNotes,
													chip,
												),
											)
										}
									>
										+ {chip}
									</DenteButton>
								))}
							</div>
						</div>
						<div className="document-payload-row">
							<DenteInput
								label="Ответственный администратор"
								value={treatmentEstimateAdminFullName}
								onChange={(event) =>
									setTreatmentEstimateAdminFullName(event.target.value)
								}
								placeholder="если отличается от врача"
							/>
							<DenteInput
								label="Ознакомление"
								value={treatmentEstimateSignedAt}
								onChange={(event) => setTreatmentEstimateSignedAt(event.target.value)}
							/>
						</div>
						<small>
							Состав услуг берется из плана лечения:{" "}
							{plannedServiceLinesForFinancialPayload().length} строк, сумма{" "}
							{money(treatmentEstimateTotalRubValue())}.
						</small>
						<DenteCheckbox
							containerClassName="document-payload-checkbox"
							checked={treatmentEstimatePreliminaryConfirmed}
							label="Пациент понимает предварительный характер сметы и срок действия"
							onCheckedChange={(checked) =>
								setTreatmentEstimatePreliminaryConfirmed(checked)
							}
						/>
						<DenteCheckbox
							containerClassName="document-payload-checkbox"
							checked={treatmentEstimateScopeConfirmed}
							label="Состав услуг сметы сверён с планом лечения"
							onCheckedChange={(checked) => setTreatmentEstimateScopeConfirmed(checked)}
						/>
						<DenteCheckbox
							containerClassName="document-payload-checkbox"
							checked={treatmentEstimateFiscalNoticeConfirmed}
							label="Смета не заменяет договор, акт и кассовый чек"
							onCheckedChange={(checked) =>
								setTreatmentEstimateFiscalNoticeConfirmed(checked)
							}
						/>
						<DenteCheckbox
							containerClassName="document-payload-checkbox"
							checked={treatmentEstimateChangeRulesConfirmed}
							label="При изменениях нужна обновленная смета или отдельное согласование"
							onCheckedChange={(checked) =>
								setTreatmentEstimateChangeRulesConfirmed(checked)
							}
						/>
					</div>
				</details>
			</article>
		);
	});
