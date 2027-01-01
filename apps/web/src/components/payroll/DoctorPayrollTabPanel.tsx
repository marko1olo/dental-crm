/**
 * DoctorPayrollTabPanel.tsx — Keyed Remount Tab Panel for Doctor Payroll Studio (SEV-3.2).
 * Zero-Leak Draft: Keyed remount ensures each doctor gets fresh isolated advance & rate state.
 */

import React, { useMemo, useState } from "react";
import { FileSpreadsheet, Printer, Send } from "lucide-react";
import {
	formatDateKeyInTimeZone,
	generateUuidV7,
	kopecksToRubles,
	rublesToKopecks,
	todayDateKeyInTimeZone,
	type CashAdvanceAllocationPolicy,
	type IdentSalaryModel,
	type WorldCurrencyCode,
} from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import {
	formatMajorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../i18n/formatDisplayMoney";
import { isPlainRecord, readApiErrorMessage, sanitizeServerErrorMessage } from "../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { getEffectiveClinicTimezoneFromStore } from "../../lib/effectiveClinicTimezone";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteInput,
	DenteMoney,
	DenteSegmented,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui";
import {
	calculateDoctorPayrollSummary,
	resolveConfiguredDoctorCommissionPercent,
	type DoctorPayrollSummary,
	type PayrollDoctorProfile,
	type PayrollServiceOrder,
} from "./payrollCatalogData";
import {
	buildDoctorPayrollCalculation,
	calculateOrderNetAndFee,
	copyPayslipToClipboard,
	exportDoctorPayrollToCsv,
	printDoctorPayslip,
} from "./doctorPayrollModalUtils";
import { PendingCashierOrdersSection } from "./PendingCashierOrdersSection";

export interface DoctorPayrollTabPanelProps {
	readonly doctor: PayrollDoctorProfile;
	readonly doctors: readonly PayrollDoctorProfile[];
	readonly onSelectDoctor: (doctorId: string) => void;
	readonly effectiveOrders: readonly PayrollServiceOrder[];
	readonly periodDates: { readonly startIso: string; readonly endIso: string; readonly labelRu: string };
	readonly clinicName: string;
	readonly isRkoPaid: boolean;
	readonly apiSummary?: DoctorPayrollSummary | null | undefined;
	readonly isDemo: boolean;
	readonly rub: (kop: number) => string;
	readonly allDoctorsSummaries: readonly {
		readonly doctor: PayrollDoctorProfile;
		readonly summary: DoctorPayrollSummary;
	}[];
	readonly identSalaryModel?: IdentSalaryModel | undefined;
	readonly onChangeIdentSalaryModel?: ((model: IdentSalaryModel) => void) | undefined;
	readonly cashAdvancePolicy?: CashAdvanceAllocationPolicy | undefined;
	readonly onChangeCashAdvancePolicy?: ((policy: CashAdvanceAllocationPolicy) => void) | undefined;
	readonly onSummaryCalculated?:
		| ((summary: DoctorPayrollSummary, advanceRub: number, customPercent: number | null) => void)
		| undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

const IDENT_MODEL_OPTIONS = [
	{ value: "gross_before_discount", label: "От прайса" },
	{ value: "net_proportional_discount", label: "Пропорционально скидке" },
	{ value: "net_doctor_bears_discount", label: "Скидка с врача" },
] as const;

const ADVANCE_POLICY_OPTIONS = [
	{ value: "clinic_first", label: "Сначала клиника" },
	{ value: "doctor_first", label: "Сначала врач" },
	{ value: "proportional", label: "Пропорционально" },
] as const;

export const DEFAULT_DOCTOR_ADVANCE_RUB = 5000;

export function resolvePayrollExpenseDate(
	clinicTimezone?: string | null,
	now: Date = new Date(),
): string {
	const tz = getEffectiveClinicTimezoneFromStore({ explicitTimezone: clinicTimezone });
	return formatDateKeyInTimeZone(now, tz) || todayDateKeyInTimeZone(tz, now);
}

export function resolveAdvancePayAmountRub(advanceRub: number): number | null {
	if (!Number.isFinite(advanceRub) || advanceRub < 0) return null;
	if (advanceRub === 0) return DEFAULT_DOCTOR_ADVANCE_RUB;
	return kopecksToRubles(rublesToKopecks(advanceRub));
}

export async function readAdvanceExpenseErrorMessage(res: Response): Promise<string> {
	const fallback = "Не удалось оформить аванс — касса отклонила операцию";
	const raw = await readApiErrorMessage(res, fallback);
	return sanitizeServerErrorMessage(raw, fallback);
}

export const DoctorPayrollTabPanel: React.FC<DoctorPayrollTabPanelProps> = ({
	doctor,
	doctors,
	onSelectDoctor,
	effectiveOrders,
	periodDates,
	clinicName,
	isRkoPaid,
	apiSummary,
	isDemo,
	rub,
	allDoctorsSummaries,
	identSalaryModel = "net_proportional_discount",
	onChangeIdentSalaryModel,
	cashAdvancePolicy = "proportional",
	onChangeCashAdvancePolicy,
	onSummaryCalculated,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const [shiftsCount, setShiftsCount] = useState<number>(0);
	const [advanceRub, setAdvanceRub] = useState<number>(0);
	const [customPercent, setCustomPercent] = useState<number | null>(null);
	const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

	const summary: DoctorPayrollSummary = useMemo(() => {
		const apiModel =
			apiSummary && isPlainRecord(apiSummary) && typeof apiSummary.identSalaryModel === "string"
				? apiSummary.identSalaryModel
				: undefined;
		const apiPolicy =
			apiSummary && isPlainRecord(apiSummary) && typeof apiSummary.cashAdvancePolicy === "string"
				? apiSummary.cashAdvancePolicy
				: undefined;

		if (
			apiSummary &&
			!isDemo &&
			customPercent === null &&
			advanceRub === 0 &&
			apiSummary.doctorId === doctor.id &&
			(apiModel === undefined || apiModel === identSalaryModel) &&
			(apiPolicy === undefined || apiPolicy === cashAdvancePolicy)
		) {
			return { ...apiSummary, payoutStatus: isRkoPaid ? "paid_rko" : "accrued" };
		}
		return calculateDoctorPayrollSummary({
			orders: effectiveOrders,
			doctor,
			percent: customPercent ?? undefined,
			shiftsCount,
			advanceKop: rublesToKopecks(advanceRub),
			isRkoPaid,
			identSalaryModel,
			cashAdvancePolicy,
		});
	}, [doctor, effectiveOrders, customPercent, shiftsCount, advanceRub, isRkoPaid, apiSummary, isDemo, identSalaryModel, cashAdvancePolicy]);

	React.useEffect(() => {
		onSummaryCalculated?.(summary, advanceRub, customPercent);
	}, [summary, advanceRub, customPercent, onSummaryCalculated]);

	const effectiveCommissionPct = useMemo(
		() => resolveConfiguredDoctorCommissionPercent(doctor, customPercent),
		[doctor, customPercent],
	);

	const doctorOrders = useMemo(
		() => effectiveOrders.filter((o) => o.doctorId === doctor.id && o.isPaid54Fz),
		[doctor.id, effectiveOrders],
	);

	const pendingPaymentOrders = useMemo(
		() => effectiveOrders.filter((o) => o.doctorId === doctor.id && !o.isPaid54Fz),
		[doctor.id, effectiveOrders],
	);

	const calcCompat = useMemo(
		() => buildDoctorPayrollCalculation(summary, doctor, periodDates, customPercent),
		[summary, doctor, periodDates, customPercent],
	);

	const handlePayAdvance = async () => {
		const advanceIncrement = resolveAdvancePayAmountRub(advanceRub);
		if (advanceIncrement === null || advanceIncrement <= 0) {
			setFeedbackMsg(`Укажите корректную сумму аванса (${inputMeta.symbol}).`);
			return;
		}
		const amountLabel = formatMajorDisplayMoney(advanceIncrement, {
			currencyCode: effectiveCurrency,
			locale: effectiveLocale,
			trimWholeFraction: true,
		});
		const amountKopecks = rublesToKopecks(advanceIncrement);
		setFeedbackMsg("Оформляем аванс в кассе клиники");
		if (!isDemo) {
			try {
				const idempotencyKey = generateUuidV7();
				const clinicExpenseDate = resolvePayrollExpenseDate();
				const res = await fetch("/api/expenses", {
					method: "POST",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": idempotencyKey,
						"X-Idempotency-Key": idempotencyKey,
					}),
					body: JSON.stringify({
						category: "salaries",
						amountKopecks,
						expenseDate: clinicExpenseDate,
						description: `Аванс врачу: ${doctor.name}`,
						paymentMethod: "cash",
					}),
				});
				if (!res.ok) {
					const serverMsg = await readAdvanceExpenseErrorMessage(res);
					throw new Error(serverMsg);
				}
				setAdvanceRub(advanceIncrement);
				setFeedbackMsg(`Аванс ${amountLabel} выдан врачу по РКО`);
			} catch (err: unknown) {
				const rawMsg = err instanceof Error ? err.message : "";
				const safeMsg = sanitizeServerErrorMessage(
					rawMsg,
					"Не удалось оформить аванс — касса отклонила операцию",
				);
				setFeedbackMsg(`${safeMsg}. Аванс не выдан.`);
			}
		} else {
			setAdvanceRub(advanceIncrement);
			setFeedbackMsg(`Аванс ${amountLabel} учтён врачу (демо-режим)`);
		}
		setTimeout(() => setFeedbackMsg(null), 4000);
	};

	const handleSendMessenger = () => {
		void copyPayslipToClipboard(calcCompat, doctor, clinicName).then((ok) => {
			setFeedbackMsg(
				ok
					? "Расчётный листок скопирован для мессенджера"
					: "Не удалось скопировать расчётный листок в буфер",
			);
			setTimeout(() => setFeedbackMsg(null), 3500);
		});
	};

	const handleExportExcel = () => {
		exportDoctorPayrollToCsv(allDoctorsSummaries, periodDates);
		setFeedbackMsg("Экспорт в Excel (CSV) завершён");
		setTimeout(() => setFeedbackMsg(null), 3500);
	};

	const columns = useMemo<readonly DenteVirtualColumn<PayrollServiceOrder>[]>(
		() => [
			{
				key: "order",
				header: "Наряд / Дата",
				render: (ord) => (
					<div className="font-mono font-medium">
						<div>{ord.orderNumber}</div>
						<div className="text-[11px] text-[var(--ink-muted)]">{ord.dateIso}</div>
					</div>
				),
			},
			{
				key: "patient",
				header: "Пациент",
				render: (ord) => (
					<div className="font-medium">
						<div>{ord.patientName}</div>
						<div className="text-[11px] text-[var(--ink-muted)]">Карта: {ord.medicalCardNumber}</div>
					</div>
				),
			},
			{
				key: "service",
				header: "Услуга",
				render: (ord) => (
					<div>
						<div className="truncate max-w-[200px]">{ord.serviceNameRu}</div>
						<DenteBadge tone="neutral">{ord.categoryLabelRu}</DenteBadge>
					</div>
				),
			},
			{
				key: "gross",
				header: "Кассовый чек",
				align: "right",
				render: (ord) => <DenteMoney kopecks={ord.grossKopecks} currencyCode={effectiveCurrency} locale={effectiveLocale} size="xs" className="font-semibold" />,
			},
			{
				key: "salaryPrice",
				header: "Цена для ЗП",
				align: "right",
				render: (ord) =>
					ord.salaryPriceKopecks !== undefined ? (
						<DenteMoney kopecks={ord.salaryPriceKopecks} currencyCode={effectiveCurrency} locale={effectiveLocale} size="xs" emphasize="muted" />
					) : (
						<span className="text-[var(--ink-muted)]">—</span>
					),
			},
			{
				key: "lab",
				header: "ЗТЛ",
				align: "right",
				render: (ord) =>
					ord.labCostKopecks > 0 ? (
						<span className="inline-flex items-center gap-0.5 text-[var(--danger)]">
							<span>−</span>
							<DenteMoney kopecks={ord.labCostKopecks} currencyCode={effectiveCurrency} locale={effectiveLocale} size="xs" emphasize="debt" />
						</span>
					) : (
						<span className="text-[var(--ink-muted)]">—</span>
					),
			},
			{
				key: "materials",
				header: "Материалы",
				align: "right",
				render: (ord) =>
					ord.materialCostKopecks > 0 ? (
						<span className="inline-flex items-center gap-0.5 text-[var(--warning)]">
							<span>−</span>
							<DenteMoney kopecks={ord.materialCostKopecks} currencyCode={effectiveCurrency} locale={effectiveLocale} size="xs" />
						</span>
					) : (
						<span className="text-[var(--ink-muted)]">—</span>
					),
			},
			{
				key: "netBase",
				header: "Чистая база",
				align: "right",
				render: (ord) => {
					const { netBase } = calculateOrderNetAndFee(ord, doctor, customPercent, identSalaryModel, cashAdvancePolicy);
					return <DenteMoney kopecks={netBase} currencyCode={effectiveCurrency} locale={effectiveLocale} size="xs" className="font-medium" />;
				},
			},
			{
				key: "fee",
				header: "Врачу",
				align: "right",
				render: (ord) => {
					const { fee } = calculateOrderNetAndFee(ord, doctor, customPercent, identSalaryModel, cashAdvancePolicy);
					return (
						<DenteMoney
							kopecks={fee}
							currencyCode={effectiveCurrency}
							locale={effectiveLocale}
							size="xs"
							emphasize="positive"
							className="font-bold text-[var(--primary-text)]"
						/>
					);
				},
			},
		],
		[doctor, customPercent, identSalaryModel, cashAdvancePolicy, effectiveCurrency, effectiveLocale],
	);

	return (
		<div className="flex flex-col gap-4">
			{feedbackMsg && (
				<div className="p-2.5 rounded-xl border text-xs font-semibold bg-[var(--teal-soft)] border-[var(--primary)]/30 text-[var(--primary-text)]">
					{feedbackMsg}
				</div>
			)}

			{doctors.length === 0 ? (
				<div className="text-xs text-[var(--ink-muted)] py-1">Врачи не зарегистрированы</div>
			) : (
				<div className="flex items-center gap-2 overflow-x-auto pb-1 flex-nowrap">
					{doctors.map((doc) => {
						const isSelected = doc.id === doctor.id;
						return (
							<DenteButton
								key={doc.id}
								variant="secondary"
								size="sm"
								aria-pressed={isSelected}
								onClick={() => onSelectDoctor(doc.id)}
								clinicalAutonomy
								className={isSelected ? "border-[var(--primary)] bg-[var(--teal-surface,var(--paper-soft))] font-semibold text-[var(--ink)]" : ""}
							>
								<span className="w-5 h-5 rounded-full bg-black/15 flex items-center justify-center text-[10px]">
									{doc.initials}
								</span>
								<span>{doc.name}</span>
								<span className="text-[11px] opacity-80">
									({doc.payoutModel === "chair_rental"
										? "Аренда"
										: (() => {
												const pct = resolveConfiguredDoctorCommissionPercent(doc);
												return pct !== null ? `${pct}%` : "без ставки";
											})()})
								</span>
							</DenteButton>
						);
					})}
				</div>
			)}

			<div className="payroll-studio-kpi-grid">
				<div className="payroll-studio-kpi-card">
					<span className="payroll-studio-kpi-label">Выручка услуг</span>
					<span className="payroll-studio-kpi-value">
						<DenteMoney kopecks={summary.totalGrossKopecks} currencyCode={effectiveCurrency} locale={effectiveLocale} size="md" align="left" />
					</span>
				</div>
				<div className="payroll-studio-kpi-card">
					<span className="payroll-studio-kpi-label">ЗТЛ (Лаборатория)</span>
					<span className="payroll-studio-kpi-value text-[var(--danger)] inline-flex items-center gap-1">
						<span>−</span>
						<DenteMoney kopecks={summary.totalLabCostKopecks} currencyCode={effectiveCurrency} locale={effectiveLocale} size="md" emphasize="debt" align="left" />
					</span>
				</div>
				<div className="payroll-studio-kpi-card">
					<span className="payroll-studio-kpi-label">Расходные материалы</span>
					<span className="payroll-studio-kpi-value text-[var(--warning)] inline-flex items-center gap-1">
						<span>−</span>
						<DenteMoney kopecks={summary.totalMaterialCostKopecks} currencyCode={effectiveCurrency} locale={effectiveLocale} size="md" align="left" />
					</span>
				</div>
				<div className="payroll-studio-kpi-card">
					<span className="payroll-studio-kpi-label">Чистая база</span>
					<span className="payroll-studio-kpi-value">
						<DenteMoney kopecks={summary.totalNetBaseKopecks} currencyCode={effectiveCurrency} locale={effectiveLocale} size="md" align="left" />
					</span>
				</div>
			</div>

			<div className="payroll-studio-hero">
				<div>
					<div className="text-xs font-bold text-[var(--primary-text)]">Начислено врачу по ставке</div>
					<div className="payroll-studio-hero-accrued mt-0.5">
						<DenteMoney kopecks={summary.doctorAccruedKopecks} currencyCode={effectiveCurrency} locale={effectiveLocale} size="hero" align="left" />
					</div>
					<div className="text-[11px] text-[var(--ink-muted)] mt-1">
						{doctor.payoutModel === "chair_rental"
							? "Модель: Аренда кресла"
							: effectiveCommissionPct !== null
								? `Сдельный процент: ${effectiveCommissionPct}% от чистой базы`
								: "Ставка не задана — укажите ставку процента ниже"}
						{summary.minimumGuaranteeApplied && " • Минимальный гарантированный оклад"}
						{(summary.serviceSalaryPriceKopecks ?? 0) > 0 &&
							` • База по цене ЗП: ${rub(summary.serviceSalaryPriceKopecks ?? 0)}`}
					</div>
					{doctor.payoutModel !== "chair_rental" && effectiveCommissionPct === null && (
						<div
							role="status"
							className="mt-2 px-2.5 py-1.5 rounded-lg border border-[var(--warning)]/30 bg-[var(--warning-soft)] text-[11px] text-[var(--ink)]"
						>
							Ставка процента не задана — выберите процент ниже или сохраните её в профиле врача.
						</div>
					)}
					{((summary.negativeCarryOverKopecks ?? 0) > 0 || (summary.priorDebtDeductedKopecks ?? 0) > 0) && (
						<div className="text-[11px] font-medium text-[var(--danger)] mt-1">
							{(summary.priorDebtDeductedKopecks ?? 0) > 0 &&
								`Удержан долг прошлых периодов: −${rub(summary.priorDebtDeductedKopecks ?? 0)}`}
							{(summary.negativeCarryOverKopecks ?? 0) > 0 &&
								` • Перенос долга на следующий период: ${rub(summary.negativeCarryOverKopecks ?? 0)}`}
						</div>
					)}
				</div>
				<div className="sm:text-right border-t sm:border-t-0 pt-2 sm:pt-0 border-[var(--line)]">
					<div className="text-xs text-[var(--ink-muted)]">К выплате на руки (с учётом аванса и аренды):</div>
					<div className="text-xl sm:text-2xl font-black text-[var(--ink)] mt-0.5">
						<DenteMoney kopecks={summary.payoutKopecks} currencyCode={effectiveCurrency} locale={effectiveLocale} size="hero" align="right" />
					</div>
				</div>
			</div>

			<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-2.5 text-xs">
				<div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
					<div className="flex flex-wrap items-center gap-1.5">
						<span className="font-semibold text-[var(--ink)]">База начисления:</span>
						<DenteSegmented
							options={[...IDENT_MODEL_OPTIONS]}
							value={identSalaryModel}
							onChange={(val) => onChangeIdentSalaryModel?.(val)}
							size="sm"
							ariaLabel="База начисления"
						/>
					</div>
					<div className="flex flex-wrap items-center gap-1.5">
						<span className="font-semibold text-[var(--ink)]">Частичная оплата:</span>
						<DenteSegmented
							options={[...ADVANCE_POLICY_OPTIONS]}
							value={cashAdvancePolicy}
							onChange={(val) => onChangeCashAdvancePolicy?.(val)}
							size="sm"
							ariaLabel="Частичная оплата"
						/>
					</div>
				</div>
				<div className="flex flex-wrap items-center justify-between gap-3">
					<div className="flex flex-wrap items-center gap-3">
						{doctor.payoutModel === "chair_rental" ? (
							<div className="flex items-center gap-2">
								<span className="font-semibold text-[var(--ink)]">Аренда кресла:</span>
								<span className="text-[var(--ink-muted)] font-mono tracking-tight tabular-nums">
									{shiftsCount} смен × {rub(doctor.defaultShiftRateKop)} = {rub(summary.chairRentalKopecks)}
								</span>
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => setShiftsCount((s) => Math.max(0, s - 1))}
									clinicalAutonomy
									className="w-8 px-0"
									title="Уменьшить количество смен"
								>
									−
								</DenteButton>
								<span className="font-bold px-1">{shiftsCount}</span>
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => setShiftsCount((s) => s + 1)}
									clinicalAutonomy
									className="w-8 px-0"
									title="Увеличить количество смен"
								>
									+
								</DenteButton>
							</div>
						) : (
							<div className="flex items-center gap-2 flex-wrap">
								<span className="font-semibold text-[var(--ink)]">Ставка врача:</span>
								<DenteSegmented
									options={[20, 25, 30, 35, 40].map((pct) => ({
										value: String(pct),
										label: `${pct}%`,
									}))}
									value={effectiveCommissionPct !== null ? String(effectiveCommissionPct) : ""}
									onChange={(val) => setCustomPercent(Number(val))}
									size="sm"
									ariaLabel="Ставка врача"
								/>
							</div>
						)}
						<div className="flex items-center gap-1.5 ml-1">
							<span className="text-[var(--ink-muted)]">Аванс:</span>
							<div className="w-24 shrink-0">
								<DenteInput
									type="number"
									min={0}
									step={inputMeta.step}
									inputMode={inputMeta.inputMode}
									aria-label={`Сумма аванса врачу (${inputMeta.symbol})`}
									value={advanceRub || ""}
									placeholder={inputMeta.placeholder}
									onChange={(e) => {
										const parsed = parseNonNegativeMajorDraft(e.target.value, effectiveCurrency);
										if (parsed.kind === "empty") {
											setAdvanceRub(0);
										} else if (parsed.kind === "valid") {
											setAdvanceRub(parsed.majorAmount);
										}
									}}
									containerClassName="w-full"
									className="md:!h-8 md:!min-h-[32px] font-mono tabular-nums text-xs"
								/>
							</div>
							<span className="text-[var(--ink-muted)] text-xs shrink-0">{inputMeta.symbol}</span>
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={() => void handlePayAdvance()}
								clinicalAutonomy
								title="Выплатить аванс"
							>
								Выплатить аванс
							</DenteButton>
						</div>
					</div>
					<div className="flex items-center gap-2 flex-wrap">
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={handleExportExcel}
							clinicalAutonomy
							title="Экспорт ведомости в Excel"
							leftIcon={<FileSpreadsheet className="w-3.5 h-3.5" />}
						>
							В Excel
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => printDoctorPayslip(calcCompat, doctor, clinicName)}
							clinicalAutonomy
							title="Распечатать расчётный листок (А5)"
							leftIcon={<Printer className="w-3.5 h-3.5" />}
						>
							Листок А5
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={handleSendMessenger}
							clinicalAutonomy
							title="Отправить расчёт в мессенджер"
							leftIcon={<Send className="w-3.5 h-3.5" />}
						>
							В мессенджер
						</DenteButton>
					</div>
				</div>
			</div>

			<DenteVirtualTable
				rows={doctorOrders}
				columns={columns}
				getRowKey={(ord) => ord.id}
				rowHeightPx={54}
				containerHeightPx={360}
				ariaLabel="Детализация нарядов врача"
				emptyState={
					<DenteEmptyState
						icon={<FileSpreadsheet className="w-8 h-8" />}
						title="Нет закрытых нарядов за выбранный период"
					/>
				}
				renderMobileCard={(ord) => {
					const { netBase, fee } = calculateOrderNetAndFee(
						ord,
						doctor,
						customPercent,
						identSalaryModel,
						cashAdvancePolicy,
					);
					return (
						<div className="space-y-1.5">
							<div className="flex items-start justify-between gap-2">
								<div className="min-w-0">
									<div className="font-bold text-xs text-[var(--ink)] truncate">{ord.patientName}</div>
									<div className="text-[11px] text-[var(--ink-muted)] truncate">{ord.serviceNameRu}</div>
								</div>
								<DenteMoney
									kopecks={fee}
									currencyCode={effectiveCurrency}
									locale={effectiveLocale}
									size="xs"
									emphasize="positive"
									className="font-bold text-[var(--primary-text)]"
								/>
							</div>
							<div className="flex items-center justify-between text-[11px] text-[var(--ink-muted)] pt-1 border-t border-[var(--line)]">
								<span className="inline-flex items-center gap-1">
									Чек: <DenteMoney kopecks={ord.grossKopecks} currencyCode={effectiveCurrency} locale={effectiveLocale} size="xs" />
								</span>
								<span>{ord.labCostKopecks > 0 ? `ЗТЛ: −${rub(ord.labCostKopecks)}` : "Без ЗТЛ"}</span>
								<span className="inline-flex items-center gap-1 font-medium text-[var(--ink)]">
									База: <DenteMoney kopecks={netBase} currencyCode={effectiveCurrency} locale={effectiveLocale} size="xs" />
								</span>
							</div>
						</div>
					);
				}}
			/>

			<PendingCashierOrdersSection pendingOrders={pendingPaymentOrders} rub={rub} />
		</div>
	);
};

export default DoctorPayrollTabPanel;
