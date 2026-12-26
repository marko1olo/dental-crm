import React from "react";
import { Edit3 } from "lucide-react";
import type { Patient } from "@dental/shared";
import { useDocumentStore } from "../../../store/documentStore";
import { useShallow } from "zustand/react/shallow";
import { DenteCheckbox, DenteInput, DenteTextarea } from "../../ui/index.js";

export interface InstallmentScheduleRowItem {
	readonly stage?: string | undefined;
	readonly date?: string | undefined;
	readonly amountRub?: number | undefined;
	readonly status?: string | undefined;
}

export interface InstallmentScheduleFormProps {
	installmentScheduleBaseDocumentTitleValue?: (() => string) | undefined;
	documentPatient?: Patient | null | undefined;
	activeDoctorFullName?: string | null | undefined;
	installmentScheduleTotalRubValue?: (() => number) | undefined;
	money?: ((val: number | null | undefined) => string) | undefined;
	installmentSchedulePrepaidRubValue?: (() => number) | undefined;
	installmentScheduleRemainingRubValue?: (() => number) | undefined;
	installmentScheduleInstallmentRows?: (() => readonly (InstallmentScheduleRowItem | unknown)[]) | undefined;
}

export const InstallmentScheduleForm: React.FC<InstallmentScheduleFormProps> =
	React.memo(function InstallmentScheduleForm(props) {
		const {
			installmentScheduleBaseDocumentTitleValue = () => "",
			documentPatient,
			activeDoctorFullName,
			installmentScheduleTotalRubValue = () => 0,
			money = (v) => String(v ?? 0),
			installmentSchedulePrepaidRubValue = () => 0,
			installmentScheduleRemainingRubValue = () => 0,
			installmentScheduleInstallmentRows = () => [],
		} = props;

		const {
			installmentScheduleNumber,
			setInstallmentScheduleNumber,
			installmentScheduleDate,
			setInstallmentScheduleDate,
			installmentScheduleBaseDocumentTitle,
			setInstallmentScheduleBaseDocumentTitle,
			installmentSchedulePayerFullName,
			setInstallmentSchedulePayerFullName,
			installmentScheduleResponsibleFullName,
			setInstallmentScheduleResponsibleFullName,
			installmentScheduleTotalRub,
			setInstallmentScheduleTotalRub,
			installmentSchedulePrepaidRub,
			setInstallmentSchedulePrepaidRub,
			installmentScheduleRows,
			setInstallmentScheduleRows,
			installmentScheduleLatePolicy,
			setInstallmentScheduleLatePolicy,
			installmentSchedulePaymentMethodNotes,
			setInstallmentSchedulePaymentMethodNotes,
			installmentScheduleAccepted,
			setInstallmentScheduleAccepted,
			installmentScheduleFiscalNoticeConfirmed,
			setInstallmentScheduleFiscalNoticeConfirmed,
			installmentScheduleWrittenChangesConfirmed,
			setInstallmentScheduleWrittenChangesConfirmed,
		} = useDocumentStore(useShallow((s) => ({ installmentScheduleNumber: s.installmentScheduleNumber, setInstallmentScheduleNumber: s.setInstallmentScheduleNumber, installmentScheduleDate: s.installmentScheduleDate, setInstallmentScheduleDate: s.setInstallmentScheduleDate, installmentScheduleBaseDocumentTitle: s.installmentScheduleBaseDocumentTitle, setInstallmentScheduleBaseDocumentTitle: s.setInstallmentScheduleBaseDocumentTitle, installmentSchedulePayerFullName: s.installmentSchedulePayerFullName, setInstallmentSchedulePayerFullName: s.setInstallmentSchedulePayerFullName, installmentScheduleResponsibleFullName: s.installmentScheduleResponsibleFullName, setInstallmentScheduleResponsibleFullName: s.setInstallmentScheduleResponsibleFullName, installmentScheduleTotalRub: s.installmentScheduleTotalRub, setInstallmentScheduleTotalRub: s.setInstallmentScheduleTotalRub, installmentSchedulePrepaidRub: s.installmentSchedulePrepaidRub, setInstallmentSchedulePrepaidRub: s.setInstallmentSchedulePrepaidRub, installmentScheduleRows: s.installmentScheduleRows, setInstallmentScheduleRows: s.setInstallmentScheduleRows, installmentScheduleLatePolicy: s.installmentScheduleLatePolicy, setInstallmentScheduleLatePolicy: s.setInstallmentScheduleLatePolicy, installmentSchedulePaymentMethodNotes: s.installmentSchedulePaymentMethodNotes, setInstallmentSchedulePaymentMethodNotes: s.setInstallmentSchedulePaymentMethodNotes, installmentScheduleAccepted: s.installmentScheduleAccepted, setInstallmentScheduleAccepted: s.setInstallmentScheduleAccepted, installmentScheduleFiscalNoticeConfirmed: s.installmentScheduleFiscalNoticeConfirmed, setInstallmentScheduleFiscalNoticeConfirmed: s.setInstallmentScheduleFiscalNoticeConfirmed, installmentScheduleWrittenChangesConfirmed: s.installmentScheduleWrittenChangesConfirmed, setInstallmentScheduleWrittenChangesConfirmed: s.setInstallmentScheduleWrittenChangesConfirmed })));

		return (
			<article className="document-payload-card">
				<div>
					<h3>График рассрочки и оплат</h3>
					<p>
						Внутренний график сроков и сумм к договору или плану лечения без
						подмены банковского кредита.
					</p>
				</div>
				<details className="document-manual-override">
					<summary
						style={{
							cursor: "pointer",
							fontWeight: 600,
							color: "var(--primary-text)",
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
								label="Номер графика"
								value={installmentScheduleNumber}
								onChange={(event) => setInstallmentScheduleNumber(event.target.value)}
								placeholder="например: ГР-2026-001"
							/>
							<DenteInput
								label="Дата графика"
								value={installmentScheduleDate}
								onChange={(event) => setInstallmentScheduleDate(event.target.value)}
							/>
						</div>
						<DenteInput
							label="Основание"
							value={installmentScheduleBaseDocumentTitle}
							onChange={(event) => setInstallmentScheduleBaseDocumentTitle(event.target.value)}
							placeholder={installmentScheduleBaseDocumentTitleValue()}
						/>
						<div className="document-payload-row">
							<DenteInput
								label="Плательщик"
								value={installmentSchedulePayerFullName}
								onChange={(event) => setInstallmentSchedulePayerFullName(event.target.value)}
								placeholder={documentPatient?.fullName ?? "ФИО плательщика"}
							/>
							<DenteInput
								label="Ответственный"
								value={installmentScheduleResponsibleFullName}
								onChange={(event) => setInstallmentScheduleResponsibleFullName(event.target.value)}
								placeholder={activeDoctorFullName || "ФИО ответственного"}
							/>
						</div>
						<div className="document-payload-row">
							<DenteInput
								label="Общая сумма"
								inputMode="numeric"
								value={installmentScheduleTotalRub}
								onChange={(event) => setInstallmentScheduleTotalRub(event.target.value)}
								placeholder={
									installmentScheduleTotalRubValue()
										? money(installmentScheduleTotalRubValue())
										: "сумма цифрами, копейки после запятой"
								}
							/>
							<DenteInput
								label="Предоплата"
								inputMode="numeric"
								value={installmentSchedulePrepaidRub}
								onChange={(event) => setInstallmentSchedulePrepaidRub(event.target.value)}
								placeholder={
									installmentSchedulePrepaidRubValue()
										? money(installmentSchedulePrepaidRubValue())
										: "сумма цифрами, копейки после запятой"
								}
							/>
						</div>
						<div className="flex flex-col gap-1">
							<DenteTextarea
								label="Платежи"
								value={installmentScheduleRows}
								onChange={(event) => setInstallmentScheduleRows(event.target.value)}
								rows={4}
							/>
							<span className="text-xs text-[var(--muted)]">
								Формат строки: этап | срок | сумма | запланировано / оплачено /
								просрочено / перенесено / отменено
							</span>
						</div>
						<p className="small">
							Остаток: {money(installmentScheduleRemainingRubValue())}.
							Платежей: {installmentScheduleInstallmentRows().length}.
						</p>
						<DenteTextarea
							label="Правила просрочки"
							value={installmentScheduleLatePolicy}
							onChange={(event) => setInstallmentScheduleLatePolicy(event.target.value)}
							rows={2}
						/>
						<DenteTextarea
							label="Способы оплаты"
							value={installmentSchedulePaymentMethodNotes}
							onChange={(event) => setInstallmentSchedulePaymentMethodNotes(event.target.value)}
							rows={2}
						/>
						<DenteCheckbox
							containerClassName="document-payload-checkbox"
							checked={installmentScheduleAccepted}
							label="Пациент или плательщик принял график"
							onCheckedChange={(checked) => setInstallmentScheduleAccepted(checked)}
						/>
						<DenteCheckbox
							containerClassName="document-payload-checkbox"
							checked={installmentScheduleFiscalNoticeConfirmed}
							label="График не заменяет кассовый чек"
							onCheckedChange={(checked) => setInstallmentScheduleFiscalNoticeConfirmed(checked)}
						/>
						<DenteCheckbox
							containerClassName="document-payload-checkbox"
							checked={installmentScheduleWrittenChangesConfirmed}
							label="Изменения суммы или сроков оформляются письменно"
							onCheckedChange={(checked) => setInstallmentScheduleWrittenChangesConfirmed(checked)}
						/>
					</div>
				</details>
			</article>
		);
	});
