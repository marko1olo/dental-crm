import React from "react";
import { Edit3 } from "lucide-react";
import type { GeneratedDocument } from "@dental/shared";
import { kopecksToWordsRu, parseKopecks } from "@dental/shared";
import { DenteButton } from "../../ui/index.js";
import { useDocumentStore } from "../../../store/documentStore";
import type { DocumentFormSwitchDashboardHints } from "../tabs/formSwitch/documentFormSwitchTypes";
import { useShallow } from "zustand/react/shallow";

export interface CompletedWorksActFormProps {
	activeDoctorFullName?: string | null | undefined;
	dashboard?: DocumentFormSwitchDashboardHints | undefined;
	money?: ((val: number | null | undefined) => string) | undefined;
	treatmentAcceptancePlannedTotalRub?: (() => number) | undefined;
	completedActPaidRubValue?: (() => number) | undefined;
	completedActFiscalReceiptLines?: (() => string[]) | undefined;
	typedActiveIssuedPaidContracts?: GeneratedDocument[] | undefined;
	completedActContractReferenceForUi?: ((doc: GeneratedDocument) => string) | undefined;
	selectedCompletedActContractDocumentId?: string | undefined;
}

export const CompletedWorksActForm: React.FC<CompletedWorksActFormProps> = React.memo(
	function CompletedWorksActForm(props) {
		const {
			activeDoctorFullName,
			dashboard,
			money = (v) => String(v ?? 0),
			treatmentAcceptancePlannedTotalRub = () => 0,
			completedActPaidRubValue = () => 0,
			completedActFiscalReceiptLines = () => [],
			typedActiveIssuedPaidContracts = [],
			completedActContractReferenceForUi = (d) => d.id,
			selectedCompletedActContractDocumentId,
		} = props;

		const {
			completedActNumber,
			setCompletedActNumber,
			completedActDate,
			setCompletedActDate,
			completedActContractNumber,
			setCompletedActContractNumber,
			completedActServicePeriodStart,
			setCompletedActServicePeriodStart,
			completedActServicePeriodEnd,
			setCompletedActServicePeriodEnd,
			completedActDoctorFullName,
			setCompletedActDoctorFullName,
			completedActServicesSummary,
			setCompletedActServicesSummary,
			completedActTotalRub,
			setCompletedActTotalRub,
			completedActPaidRub,
			setCompletedActPaidRub,
			completedActFiscalReceipts,
			setCompletedActFiscalReceipts,
			completedActPatientClaims,
			setCompletedActPatientClaims,
			completedActLinkedContract,
			setCompletedActLinkedContract,
			completedActFinalScopeConfirmed,
			setCompletedActFinalScopeConfirmed,
			completedActFiscalReceiptsVerified,
			setCompletedActFiscalReceiptsVerified,
			completedActAccepted,
			setCompletedActAccepted,
			setCompletedActLinkedContractDocumentId,
		} = useDocumentStore(useShallow((s) => ({ completedActNumber: s.completedActNumber, setCompletedActNumber: s.setCompletedActNumber, completedActDate: s.completedActDate, setCompletedActDate: s.setCompletedActDate, completedActContractNumber: s.completedActContractNumber, setCompletedActContractNumber: s.setCompletedActContractNumber, completedActServicePeriodStart: s.completedActServicePeriodStart, setCompletedActServicePeriodStart: s.setCompletedActServicePeriodStart, completedActServicePeriodEnd: s.completedActServicePeriodEnd, setCompletedActServicePeriodEnd: s.setCompletedActServicePeriodEnd, completedActDoctorFullName: s.completedActDoctorFullName, setCompletedActDoctorFullName: s.setCompletedActDoctorFullName, completedActServicesSummary: s.completedActServicesSummary, setCompletedActServicesSummary: s.setCompletedActServicesSummary, completedActTotalRub: s.completedActTotalRub, setCompletedActTotalRub: s.setCompletedActTotalRub, completedActPaidRub: s.completedActPaidRub, setCompletedActPaidRub: s.setCompletedActPaidRub, completedActFiscalReceipts: s.completedActFiscalReceipts, setCompletedActFiscalReceipts: s.setCompletedActFiscalReceipts, completedActPatientClaims: s.completedActPatientClaims, setCompletedActPatientClaims: s.setCompletedActPatientClaims, completedActLinkedContract: s.completedActLinkedContract, setCompletedActLinkedContract: s.setCompletedActLinkedContract, completedActFinalScopeConfirmed: s.completedActFinalScopeConfirmed, setCompletedActFinalScopeConfirmed: s.setCompletedActFinalScopeConfirmed, completedActFiscalReceiptsVerified: s.completedActFiscalReceiptsVerified, setCompletedActFiscalReceiptsVerified: s.setCompletedActFiscalReceiptsVerified, completedActAccepted: s.completedActAccepted, setCompletedActAccepted: s.setCompletedActAccepted, setCompletedActLinkedContractDocumentId: s.setCompletedActLinkedContractDocumentId })));

		return (
			<article className="document-payload-card">
				<div>
					<h3>Акт выполненных работ</h3>
					<p>
						Финальное подтверждение фактически оказанных услуг, оплаты, чеков
						и претензий пациента.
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
							<label>
								Номер акта
								<input
									value={completedActNumber}
									onChange={(event) =>
										setCompletedActNumber(event.target.value)
									}
									placeholder="например: АВР-2026-001"
								/>
							</label>
							<label>
								Дата акта
								<input
									value={completedActDate}
									onChange={(event) => setCompletedActDate(event.target.value)}
								/>
							</label>
						</div>
						<label>
							Договор
							<input
								value={completedActContractNumber}
								onChange={(event) =>
									setCompletedActContractNumber(event.target.value)
								}
								placeholder="номер и дата договора"
							/>
						</label>
						<label>
							Выданный договор
							<select
								value={selectedCompletedActContractDocumentId}
								onChange={(event) => {
									setCompletedActLinkedContractDocumentId(event.target.value);
									const contract = typedActiveIssuedPaidContracts.find(
										(document) => document.id === event.target.value,
									);
									if (contract && !completedActContractNumber.trim())
										setCompletedActContractNumber(
											completedActContractReferenceForUi(contract),
										);
								}}
							>
								{typedActiveIssuedPaidContracts.length === 1 ? null : (
									<option value="">Выберите договор</option>
								)}
								{typedActiveIssuedPaidContracts.map((document) => (
									<option key={document.id} value={document.id}>
										{completedActContractReferenceForUi(document)}
									</option>
								))}
							</select>
							<small>
								Акт можно выдать только после конкретного выданного договора по
								этому пациенту и визиту.
							</small>
						</label>
						<div className="document-payload-row">
							<label>
								Период с
								<input
									value={completedActServicePeriodStart}
									onChange={(event) =>
										setCompletedActServicePeriodStart(event.target.value)
									}
								/>
							</label>
							<label>
								Период по
								<input
									value={completedActServicePeriodEnd}
									onChange={(event) =>
										setCompletedActServicePeriodEnd(event.target.value)
									}
								/>
							</label>
						</div>
						<label>
							Врач-исполнитель
							<input
								value={completedActDoctorFullName}
								onChange={(event) =>
									setCompletedActDoctorFullName(event.target.value)
								}
								placeholder={activeDoctorFullName ?? "лечащий врач"}
							/>
						</label>
						<label>
							Состав работ
							<textarea
								value={completedActServicesSummary}
								onChange={(event) =>
									setCompletedActServicesSummary(event.target.value)
								}
								placeholder={
									dashboard?.activeVisit?.doctorSummary ||
									dashboard?.activeVisit?.treatmentPlan ||
									"что фактически оказано"
								}
								rows={3}
							/>
						</label>
						<div className="document-payload-row">
							<label>
								Сумма по акту
								<input
									inputMode="numeric"
									value={completedActTotalRub}
									onChange={(event) =>
										setCompletedActTotalRub(event.target.value)
									}
									placeholder={
										typeof treatmentAcceptancePlannedTotalRub === "function" &&
										Number.isFinite(treatmentAcceptancePlannedTotalRub()) &&
										treatmentAcceptancePlannedTotalRub() > 0
											? money(treatmentAcceptancePlannedTotalRub())
											: "сумма цифрами, копейки после запятой"
									}
								/>
								{completedActTotalRub ? (
									<span style={{ fontSize: "11px", color: "var(--muted, #64748b)", fontStyle: "italic", marginTop: "2px", display: "block" }}>
										Прописью: {kopecksToWordsRu(parseKopecks(completedActTotalRub))}
									</span>
								) : null}
							</label>
							<label>
								Оплачено
								<input
									inputMode="numeric"
									value={completedActPaidRub}
									onChange={(event) =>
										setCompletedActPaidRub(event.target.value)
									}
									placeholder={
										typeof completedActPaidRubValue === "function" &&
										Number.isFinite(completedActPaidRubValue()) &&
										completedActPaidRubValue() > 0
											? money(completedActPaidRubValue())
											: "сумма цифрами, копейки после запятой"
									}
								/>
							</label>
						</div>
						<label>
							Фискальные чеки
							<textarea
								value={completedActFiscalReceipts}
								onChange={(event) =>
									setCompletedActFiscalReceipts(event.target.value)
								}
								placeholder={
									completedActFiscalReceiptLines().join("\n") ||
									"номер каждого чека с новой строки"
								}
								rows={3}
							/>
						</label>
						<label>
							Замечания пациента
							<textarea
								value={completedActPatientClaims}
								onChange={(event) =>
									setCompletedActPatientClaims(event.target.value)
								}
								placeholder="оставьте пустым, если замечаний нет"
								rows={3}
							/>
							<div
								className="quick-chips-row"
								style={{ marginTop: "6px", flexWrap: "wrap" }}
							>
								{[
									"Без замечаний",
									"Претензий не имею",
									"Услуги оказаны в полном объеме",
								].map((chip) => (
									<DenteButton
										key={chip}
										type="button"
										variant="secondary"
										size="sm"
										className="quick-chip quick-chip--sm"
										onClick={() => setCompletedActPatientClaims(chip)}
									>
										{chip}
									</DenteButton>
								))}
							</div>
						</label>
						<label className="document-payload-checkbox">
							<input
								checked={completedActLinkedContract}
								type="checkbox"
								onChange={(event) =>
									setCompletedActLinkedContract(event.target.checked)
								}
							/>
							Акт связан с подписанным договором
						</label>
						<label className="document-payload-checkbox">
							<input
								checked={completedActFinalScopeConfirmed}
								type="checkbox"
								onChange={(event) =>
									setCompletedActFinalScopeConfirmed(event.target.checked)
								}
							/>
							Финальный состав работ проверен
						</label>
						<label className="document-payload-checkbox">
							<input
								checked={completedActFiscalReceiptsVerified}
								type="checkbox"
								onChange={(event) =>
									setCompletedActFiscalReceiptsVerified(event.target.checked)
								}
							/>
							Фискальные чеки и оплаты сверены
						</label>
						<label className="document-payload-checkbox">
							<input
								checked={completedActAccepted}
								type="checkbox"
								onChange={(event) =>
									setCompletedActAccepted(event.target.checked)
								}
							/>
							Пациент принял работы, замечания внесены до подписания
						</label>
					</div>
				</details>
			</article>
		);
	},
);
