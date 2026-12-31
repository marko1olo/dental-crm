/**
 * apps/web/src/components/analytics/DoctorPayrollReport.tsx
 *
 * Расчетная ведомость начисления заработной платы врачам и ассистентам (SSOT).
 * Целочисленные копейки без float-ошибок (Мандат 8wy), кнопки никогда не disabled (8e).
 */

import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Calculator, Download, FileDown, Printer, RefreshCw } from "lucide-react";
import { z } from "zod";
import {
	rublesToKopecks,
	type CashAdvanceAllocationPolicy,
	type IdentSalaryModel,
} from "@dental/shared";
import { parseJsonEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { useEffectiveClinicName } from "../../lib/effectiveClinicName";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { analyticsPeriodLabel, boundedReportsAllTimeRange, yesterdayRange } from "./periodMapping";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import type { DoctorPayrollStudioModalProps } from "../payroll/DoctorPayrollStudioModal";
import { DenteButton, DenteCard, DenteMoney, DenteSegmented, DenteSelect } from "../ui";
import { AssistantPayrollTable } from "./AssistantPayrollTable";
import { exportDoctorPayrollReportPdf } from "../finance/shared/financialReportPdfExporter";
import {
	type AssistantPayrollItem,
	type DoctorPayrollItem,
	type DoctorPayrollTotals,
	exportAssistantPayrollToCsv,
	exportDoctorPayrollToCsv,
	PERIOD_LABELS,
	payoutMonthCalendarBounds,
	requestDoctorPayouts,
} from "./doctorPayrollExportUtils";
import { DoctorPayrollTable } from "./DoctorPayrollTable";

export type { DoctorPayrollItem, DoctorPayrollTotals, AssistantPayrollItem };
export { payoutMonthCalendarBounds, requestDoctorPayouts };

const DoctorPayrollStudioModal = lazy<React.FC<DoctorPayrollStudioModalProps>>(() =>
	import("../payroll/DoctorPayrollStudioModal").then((m) => ({
		default: m.DoctorPayrollStudioModal,
	})),
);

const doctorPayrollItemSchema = z.object({
	doctorId: z.string(),
	doctorName: z.string(),
	specialty: z.string(),
	appointmentsCompleted: z.number(),
	servicesRenderedRub: z.number(),
	servicesRenderedKopecks: z.number().optional().transform((v, ctx) => v ?? 0),
	materialsCostRub: z.number(),
	materialsCostKopecks: z.number().optional().transform((v) => v ?? 0),
	labCostRub: z.number().optional().transform((v) => v ?? 0),
	labCostKopecks: z.number().optional().transform((v) => v ?? 0),
	netRevenueRub: z.number(),
	netRevenueKopecks: z.number().optional().transform((v) => v ?? 0),
	commissionPercent: z.number(),
	payoutModel: z.enum(["percentage", "chair_rental"]).optional(),
	priorDebtCarryOverKop: z.number().optional(),
	priorDebtDeductedKopecks: z.number().optional(),
	negativeCarryOverKopecks: z.number().optional(),
	payoutRub: z.number(),
	payoutKopecks: z.number().optional().transform((v) => v ?? 0),
});

const assistantPayrollItemSchema = z.object({
	assistantId: z.string(),
	assistantName: z.string(),
	role: z.string().optional().transform((v) => v ?? "Ассистент"),
	rateConfigured: z.boolean().optional(),
	appointmentsAssisted: z.number(),
	shiftsCount: z.number(),
	hoursWorked: z.number(),
	radiographCount: z.number().optional().transform((v) => v ?? 0),
	surgeryCount: z.number().optional().transform((v) => v ?? 0),
	baseShiftPayoutRub: z.number().optional().transform((v) => v ?? 0),
	baseShiftPayoutKopecks: z.number().optional().transform((v) => v ?? 0),
	radiographPayoutRub: z.number().optional().transform((v) => v ?? 0),
	radiographPayoutKopecks: z.number().optional().transform((v) => v ?? 0),
	surgeryPayoutRub: z.number().optional().transform((v) => v ?? 0),
	surgeryPayoutKopecks: z.number().optional().transform((v) => v ?? 0),
	grossPayoutRub: z.number().optional().transform((v) => v ?? 0),
	grossPayoutKopecks: z.number().optional().transform((v) => v ?? 0),
	ndflTaxRub: z.number(),
	ndflTaxKopecks: z.number().optional().transform((v) => v ?? 0),
	payoutRub: z.number().optional().transform((v) => v ?? 0),
	payoutKopecks: z.number().optional().transform((v) => v ?? 0),
});

const doctorPayrollTotalsSchema = z.object({
	totalAppointmentsCompleted: z.number(),
	totalServicesRenderedRub: z.number(),
	totalServicesRenderedKopecks: z.number().optional().transform((v) => v ?? 0),
	totalMaterialsCostRub: z.number(),
	totalMaterialsCostKopecks: z.number().optional().transform((v) => v ?? 0),
	totalLabCostRub: z.number(),
	totalLabCostKopecks: z.number().optional().transform((v) => v ?? 0),
	totalNetRevenueRub: z.number(),
	totalNetRevenueKopecks: z.number().optional().transform((v) => v ?? 0),
	totalPayoutRub: z.number(),
	totalPayoutKopecks: z.number().optional().transform((v) => v ?? 0),
	totalAssistantPayoutRub: z.number().optional(),
	totalAssistantPayoutKopecks: z.number().optional(),
	totalClinicPayrollRub: z.number().optional(),
	totalClinicPayrollKopecks: z.number().optional(),
});

const docPayrollResponseSchema = z.object({
	rows: z.array(doctorPayrollItemSchema).optional(),
	assistantRows: z.array(assistantPayrollItemSchema).optional(),
	totals: doctorPayrollTotalsSchema.nullable().optional(),
});

const asstPayrollResponseSchema = z.object({
	rows: z.array(assistantPayrollItemSchema).optional(),
});

const PERIOD_KEYS = ["day", "week", "month", "quarter", "year", "custom"] as const;

const IDENT_MODEL_OPTIONS: ReadonlyArray<{ value: IdentSalaryModel; label: string; testId: string }> = [
	{ value: "gross_before_discount", label: "От прайса", testId: "payroll-report-ident-gross_before_discount" },
	{ value: "net_proportional_discount", label: "Пропорционально скидке", testId: "payroll-report-ident-net_proportional_discount" },
	{ value: "net_doctor_bears_discount", label: "Скидка с врача", testId: "payroll-report-ident-net_doctor_bears_discount" },
];

const ADVANCE_POLICY_OPTIONS: ReadonlyArray<{ value: CashAdvanceAllocationPolicy; label: string; testId: string }> = [
	{ value: "clinic_first", label: "Сначала клиника", testId: "payroll-report-advance-clinic_first" },
	{ value: "doctor_first", label: "Сначала врач", testId: "payroll-report-advance-doctor_first" },
	{ value: "proportional", label: "Пропорционально", testId: "payroll-report-advance-proportional" },
];

export interface DoctorPayrollReportProps {
	readonly period?: string | undefined;
	readonly onPeriodChange?: ((period: string) => void) | undefined;
	readonly onPrint?: (() => void) | undefined;
	readonly isSoloDoctor?: boolean | undefined;
}

export const DoctorPayrollReport: React.FC<DoctorPayrollReportProps> = ({
	period = "month",
	onPeriodChange,
	onPrint,
	isSoloDoctor = false,
}) => {
	const clinicName = useEffectiveClinicName();
	const clinicTimezone = useEffectiveClinicTimezone();
	const [activePeriod, setActivePeriod] = useState<string>(period);
	// R30 MC-7: внешний селектор ведёт внутренний период (сегменты синхронны)
	useEffect(() => {
		setActivePeriod(period);
	}, [period]);
	const [roleTab, setRoleTab] = useState<"doctors" | "assistants">("doctors");
	const [identSalaryModel, setIdentSalaryModel] = useState<IdentSalaryModel>("net_proportional_discount");
	const [cashAdvancePolicy, setCashAdvancePolicy] = useState<CashAdvanceAllocationPolicy>("proportional");
	const [loading, setLoading] = useState<boolean>(true);
	const [rows, setRows] = useState<DoctorPayrollItem[]>([]);
	const [assistantRows, setAssistantRows] = useState<AssistantPayrollItem[]>([]);
	const [totals, setTotals] = useState<DoctorPayrollTotals | null>(null);
	const [isStudioOpen, setIsStudioOpen] = useState<boolean>(false);
	const fetchAbortRef = useRef<AbortController | null>(null);

	const handlePeriodSelect = useCallback(
		(p: string) => {
			setActivePeriod(p);
			if (onPeriodChange) onPeriodChange(p);
		},
		[onPeriodChange],
	);

	const fetchPayroll = useCallback(
		async (
			p: string,
			salaryModel: IdentSalaryModel = identSalaryModel,
			advancePolicy: CashAdvanceAllocationPolicy = cashAdvancePolicy,
		) => {
			fetchAbortRef.current?.abort();
			const controller = new AbortController();
			fetchAbortRef.current = controller;
			setLoading(true);
			try {
				// HM-01: /api/reports/* ограничивает spanDays <= 400 (MAX_PERIOD_DAYS = 400)
				const periodParams: Record<string, string> =
					p === "custom"
						? { ...boundedReportsAllTimeRange(clinicTimezone) }
						: p === "yesterday"
							? { ...yesterdayRange(clinicTimezone) }
							: { period: p };
				const docQuery = new URLSearchParams({
					...periodParams,
					identSalaryModel: salaryModel,
					cashAdvancePolicy: advancePolicy,
				});
				const [docRes, asstRes] = await Promise.allSettled([
					fetch(`/api/reports/doctor-payroll?${docQuery.toString()}`, {
						headers: denteClinicalReadHeaders(),
						signal: controller.signal,
					}),
					...(isSoloDoctor
						? []
						: [
								fetch(`/api/reports/assistant-payroll?${new URLSearchParams(periodParams).toString()}`, {
									headers: denteClinicalReadHeaders(),
									signal: controller.signal,
								}),
							]),
				]);

				if (controller.signal.aborted) return;

				let docData: z.infer<typeof docPayrollResponseSchema> | null = null;
				let asstData: z.infer<typeof asstPayrollResponseSchema> | null = null;
				let hasFetchError = false;

				if (docRes.status === "fulfilled" && docRes.value.ok) {
					docData = await parseJsonEnvelope(
						docRes.value,
						docPayrollResponseSchema,
						"Ошибка чтения ведомости врачей",
					);
				} else {
					hasFetchError = true;
					clientLogger.warn(
						"Failed to fetch doctor payroll report",
						docRes.status === "rejected" ? docRes.reason : { status: docRes.value.status },
						{ module: "DoctorPayrollReport" },
					);
				}

				if (!isSoloDoctor && asstRes) {
					if (asstRes.status === "fulfilled" && asstRes.value.ok) {
						asstData = await parseJsonEnvelope(
							asstRes.value,
							asstPayrollResponseSchema,
							"Ошибка чтения ведомости ассистентов",
						);
					} else {
						hasFetchError = true;
						clientLogger.warn(
							"Failed to fetch assistant payroll report",
							asstRes.status === "rejected" ? asstRes.reason : { status: asstRes.value.status },
							{ module: "DoctorPayrollReport" },
						);
					}
				}

				if (hasFetchError) {
					showToast("Не удалось загрузить данные ведомости", "error");
				}

				if (docData || asstData) {
					const nextDocRows: DoctorPayrollItem[] = (docData?.rows ?? []).map((item) => ({
						...item,
						servicesRenderedKopecks:
							item.servicesRenderedKopecks || rublesToKopecks(item.servicesRenderedRub),
						materialsCostKopecks:
							item.materialsCostKopecks || rublesToKopecks(item.materialsCostRub),
						labCostKopecks: item.labCostKopecks || rublesToKopecks(item.labCostRub),
						netRevenueKopecks:
							item.netRevenueKopecks || rublesToKopecks(item.netRevenueRub),
						payoutKopecks: item.payoutKopecks || rublesToKopecks(item.payoutRub),
					}));
					const nextAsstRows: AssistantPayrollItem[] = (
						asstData?.rows ??
						docData?.assistantRows ??
						[]
					).map((item) => ({
						...item,
						baseShiftPayoutKopecks:
							item.baseShiftPayoutKopecks || rublesToKopecks(item.baseShiftPayoutRub),
						radiographPayoutKopecks:
							item.radiographPayoutKopecks || rublesToKopecks(item.radiographPayoutRub),
						surgeryPayoutKopecks:
							item.surgeryPayoutKopecks || rublesToKopecks(item.surgeryPayoutRub),
						grossPayoutKopecks:
							item.grossPayoutKopecks || rublesToKopecks(item.grossPayoutRub),
						ndflTaxKopecks: item.ndflTaxKopecks || rublesToKopecks(item.ndflTaxRub),
						payoutKopecks: item.payoutKopecks || rublesToKopecks(item.payoutRub),
					}));
					setRows(nextDocRows);
					setAssistantRows(nextAsstRows);
					setTotals(
						docData?.totals
							? {
									...docData.totals,
									totalServicesRenderedKopecks:
										docData.totals.totalServicesRenderedKopecks ||
										rublesToKopecks(docData.totals.totalServicesRenderedRub),
									totalMaterialsCostKopecks:
										docData.totals.totalMaterialsCostKopecks ||
										rublesToKopecks(docData.totals.totalMaterialsCostRub),
									totalLabCostKopecks:
										docData.totals.totalLabCostKopecks ||
										rublesToKopecks(docData.totals.totalLabCostRub),
									totalNetRevenueKopecks:
										docData.totals.totalNetRevenueKopecks ||
										rublesToKopecks(docData.totals.totalNetRevenueRub),
									totalPayoutKopecks:
										docData.totals.totalPayoutKopecks ||
										rublesToKopecks(docData.totals.totalPayoutRub),
								}
							: null,
					);
				} else {
					setRows([]);
					setAssistantRows([]);
					setTotals(null);
				}
			} catch (err: unknown) {
				if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
					return;
				}
				clientLogger.error("Failed to fetch payroll data", err, { module: "DoctorPayrollReport" });
				showToast("Не удалось загрузить данные ведомости", "error");
				setRows([]);
				setAssistantRows([]);
				setTotals(null);
			} finally {
				if (!controller.signal.aborted) {
					setLoading(false);
				}
			}
		},
		[cashAdvancePolicy, clinicTimezone, identSalaryModel, isSoloDoctor],
	);

	useEffect(() => {
		void fetchPayroll(activePeriod, identSalaryModel, cashAdvancePolicy);
		return () => {
			fetchAbortRef.current?.abort();
		};
	}, [activePeriod, fetchPayroll, identSalaryModel, cashAdvancePolicy]);

	const handleExport = () => {
		const periodLabel = PERIOD_LABELS[activePeriod] ?? activePeriod;
		if (roleTab === "doctors") {
			exportDoctorPayrollToCsv(rows, totals, periodLabel);
			return;
		}
		exportAssistantPayrollToCsv(assistantRows, periodLabel);
	};

	const handleExportPdf = () => {
		const periodLabel = PERIOD_LABELS[activePeriod] ?? activePeriod;
		exportDoctorPayrollReportPdf(rows, assistantRows, roleTab, periodLabel, clinicName || undefined, clinicTimezone);
	};

	const totalAssistantShifts = assistantRows.reduce((acc, r) => acc + r.shiftsCount, 0);
	const totalAssistantHours = assistantRows.reduce((acc, r) => acc + r.hoursWorked, 0);
	const totalAssistantRadiographs = assistantRows.reduce((acc, r) => acc + r.radiographCount, 0);
	const totalAssistantSurgeries = assistantRows.reduce((acc, r) => acc + r.surgeryCount, 0);
	const totalAssistantNdflKopecks = assistantRows.reduce(
		(acc, r) => acc + (r.ndflTaxKopecks || rublesToKopecks(r.ndflTaxRub)),
		0,
	);
	const totalAssistantPayoutKopecks = assistantRows.reduce(
		(acc, r) => acc + (r.payoutKopecks || rublesToKopecks(r.payoutRub)),
		0,
	);

	return (
		<div className="space-y-6" data-testid="doctor-payroll-report">
			<div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm overflow-hidden">
				<div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
					{!isSoloDoctor && (
						<DenteSegmented
							options={[
								{ value: "doctors", label: `Врачи (${rows.length})`, testId: "payroll-role-doctors" },
								{ value: "assistants", label: `Ассистенты (${assistantRows.length})`, testId: "payroll-role-assistants" },
							]}
							value={roleTab}
							onChange={setRoleTab}
							size="sm"
							ariaLabel="Категория персонала"
							className="w-full sm:w-auto shrink-0"
						/>
					)}

					{!isSoloDoctor && <div className="h-4 w-px bg-[var(--line)] shrink-0 hidden lg:block" />}

					<div className="hidden md:block max-w-full overflow-x-auto">
						<DenteSegmented
							options={PERIOD_KEYS.map((p) => ({
								value: p,
								label: PERIOD_LABELS[p] ?? analyticsPeriodLabel(p),
								testId: `payroll-period-${p}`,
							}))}
							value={activePeriod}
							onChange={handlePeriodSelect}
							size="sm"
							ariaLabel="Период расчёта зарплаты"
						/>
					</div>
					<div className="md:hidden w-full">
						<DenteSelect
							ariaLabel="Период расчёта зарплаты"
							value={activePeriod}
							onChange={handlePeriodSelect}
							options={PERIOD_KEYS.map((p) => ({
								value: p,
								label: PERIOD_LABELS[p] ?? analyticsPeriodLabel(p),
							}))}
						/>
					</div>
				</div>

				<div className="flex flex-wrap items-center justify-end gap-1.5 w-full sm:w-auto shrink-0">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => void fetchPayroll(activePeriod, identSalaryModel, cashAdvancePolicy)}
						clinicalAutonomy
						leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />}
						title="Обновить ведомость"
						aria-label="Обновить ведомость"
					/>

					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleExport}
						clinicalAutonomy
						leftIcon={<Download className="w-3.5 h-3.5" />}
						title="Экспорт в CSV"
					>
						<span className="hidden sm:inline">Экспорт CSV</span>
					</DenteButton>

					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleExportPdf}
						clinicalAutonomy
						leftIcon={<FileDown className="w-4 h-4 shrink-0" />}
						title="Скачать расчётную ведомость в PDF"
						data-testid="payroll-export-pdf-btn"
					>
						<span className="hidden sm:inline">Скачать PDF</span>
					</DenteButton>

					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onPrint ?? (() => window.print())}
						clinicalAutonomy
						leftIcon={<Printer className="w-3.5 h-3.5" />}
					>
						<span className="hidden sm:inline">Печать</span>
					</DenteButton>

					<DenteButton
						variant="primary"
						size="sm"
						onClick={() => setIsStudioOpen(true)}
						data-testid="payroll-open-studio-cta"
						aria-label="Расчётная ведомость"
						clinicalAutonomy
						leftIcon={<Calculator className="w-3.5 h-3.5" />}
					>
						<span aria-hidden="true" className="hidden sm:inline">Расчётная ведомость</span>
						<span aria-hidden="true" className="sm:hidden">Ведомость</span>
					</DenteButton>
				</div>
			</div>

			{roleTab === "doctors" && !isSoloDoctor && (
				<div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--paper)] border border-[var(--line)] text-xs">
					<div className="flex flex-col sm:flex-row sm:items-center gap-1.5 min-w-0">
						<span className="font-medium text-[var(--ink-muted)] shrink-0">Модель базы:</span>
						<div className="hidden sm:block max-w-full overflow-x-auto">
							<DenteSegmented
								options={IDENT_MODEL_OPTIONS}
								value={identSalaryModel}
								onChange={setIdentSalaryModel}
								size="sm"
								ariaLabel="Модель расчёта базы"
							/>
						</div>
						<div className="sm:hidden w-full">
							<DenteSelect
								ariaLabel="Модель расчёта базы"
								value={identSalaryModel}
								onChange={(v) => {
									const hit = IDENT_MODEL_OPTIONS.find((o) => o.value === v);
									if (hit) setIdentSalaryModel(hit.value);
								}}
								options={IDENT_MODEL_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
							/>
						</div>
					</div>
					<div className="flex flex-col sm:flex-row sm:items-center gap-1.5 min-w-0">
						<span className="font-medium text-[var(--ink-muted)] shrink-0">Частичная оплата:</span>
						<div className="hidden sm:block max-w-full overflow-x-auto">
							<DenteSegmented
								options={ADVANCE_POLICY_OPTIONS}
								value={cashAdvancePolicy}
								onChange={setCashAdvancePolicy}
								size="sm"
								ariaLabel="Политика распределения частичной оплаты"
							/>
						</div>
						<div className="sm:hidden w-full">
							<DenteSelect
								ariaLabel="Политика распределения частичной оплаты"
								value={cashAdvancePolicy}
								onChange={(v) => {
									const hit = ADVANCE_POLICY_OPTIONS.find((o) => o.value === v);
									if (hit) setCashAdvancePolicy(hit.value);
								}}
								options={ADVANCE_POLICY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
							/>
						</div>
					</div>
				</div>
			)}

			{roleTab === "doctors" || isSoloDoctor ? (
				<div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
					<DenteCard padding="sm">
						<div className="text-xs text-[var(--ink-muted)] mb-1">Оказано услуг</div>
						<div className="text-xl font-bold text-[var(--ink)]">
							{loading ? (
								"—"
							) : (
								<DenteMoney
									kopecks={
										totals?.totalServicesRenderedKopecks ??
										rublesToKopecks(totals?.totalServicesRenderedRub || 0)
									}
									size="md"
									align="left"
								/>
							)}
						</div>
						<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
							Приёмов: {totals?.totalAppointmentsCompleted || 0}
						</div>
					</DenteCard>

					<DenteCard padding="sm">
						<div className="text-xs text-[var(--ink-muted)] mb-1">Списано техкарт</div>
						<div className="text-xl font-bold text-[var(--ink)]">
							{loading ? (
								"—"
							) : (
								<DenteMoney
									kopecks={
										totals?.totalMaterialsCostKopecks ??
										rublesToKopecks(totals?.totalMaterialsCostRub || 0)
									}
									size="md"
									align="left"
								/>
							)}
						</div>
						<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">Расходные материалы</div>
					</DenteCard>

					<DenteCard padding="sm">
						<div className="text-xs text-[var(--ink-muted)] mb-1">Лаборатория (ЗТЛ)</div>
						<div className="text-xl font-bold text-[var(--ink)]">
							{loading ? (
								"—"
							) : (
								<DenteMoney
									kopecks={
										totals?.totalLabCostKopecks ?? rublesToKopecks(totals?.totalLabCostRub || 0)
									}
									size="md"
									align="left"
								/>
							)}
						</div>
						<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">Ортопедические наряды</div>
					</DenteCard>

					<DenteCard padding="sm">
						<div className="text-xs text-[var(--ink-muted)] mb-1">Чистая выручка</div>
						<div className="text-xl font-bold text-[var(--ink)]">
							{loading ? (
								"—"
							) : (
								<DenteMoney
									kopecks={
										totals?.totalNetRevenueKopecks ??
										rublesToKopecks(totals?.totalNetRevenueRub || 0)
									}
									size="md"
									align="left"
								/>
							)}
						</div>
						<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">База для комиссии врача</div>
					</DenteCard>

					<DenteCard padding="sm">
						<div className="text-xs text-[var(--ink-muted)] mb-1">Итого к выплате (ФОТ)</div>
						<div className="text-xl font-bold text-[var(--primary-text)]">
							{loading ? (
								"—"
							) : (
								<DenteMoney
									kopecks={
										totals?.totalPayoutKopecks ?? rublesToKopecks(totals?.totalPayoutRub || 0)
									}
									size="md"
									emphasize="positive"
									align="left"
									className="text-[var(--primary-text)]"
								/>
							)}
						</div>
						<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">Начислено врачам</div>
					</DenteCard>
				</div>
			) : (
				<div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
					<DenteCard padding="sm">
						<div className="text-xs text-[var(--ink-muted)] mb-1">Смен ассистентов</div>
						<div className="text-xl font-bold text-[var(--ink)] font-mono tabular-nums">
							{loading ? "—" : totalAssistantShifts}
						</div>
						<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
							Отработано часов: {totalAssistantHours} ч
						</div>
					</DenteCard>

					<DenteCard padding="sm">
						<div className="text-xs text-[var(--ink-muted)] mb-1">Приёмов с врачами</div>
						<div className="text-xl font-bold text-[var(--ink)] font-mono tabular-nums">
							{loading
								? "—"
								: assistantRows.reduce((acc, r) => acc + r.appointmentsAssisted, 0)}
						</div>
						<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">Ассистирование у кресла</div>
					</DenteCard>

					<DenteCard padding="sm">
						<div className="text-xs text-[var(--ink-muted)] mb-1">Снимки и хирургия</div>
						<div className="text-xl font-bold text-[var(--ink)] font-mono tabular-nums">
							{loading ? "—" : `${totalAssistantRadiographs} / ${totalAssistantSurgeries}`}
						</div>
						<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">RVG снимки и операции</div>
					</DenteCard>

					<DenteCard padding="sm">
						<div className="text-xs text-[var(--ink-muted)] mb-1">НДФЛ</div>
						<div className="text-xl font-bold text-[var(--ink-muted)]">
							{loading ? (
								"—"
							) : (
								<DenteMoney kopecks={totalAssistantNdflKopecks} size="md" emphasize="muted" align="left" />
							)}
						</div>
						<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">Удержание налога</div>
					</DenteCard>

					<DenteCard padding="sm">
						<div className="text-xs text-[var(--ink-muted)] mb-1">К выплате на руки</div>
						<div className="text-xl font-bold text-[var(--primary-text)]">
							{loading ? (
								"—"
							) : (
								<DenteMoney
									kopecks={totalAssistantPayoutKopecks}
									size="md"
									emphasize="positive"
									align="left"
									className="text-[var(--primary-text)]"
								/>
							)}
						</div>
						<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">Чистая зарплата ассистентов</div>
					</DenteCard>
				</div>
			)}

			{roleTab === "doctors" || isSoloDoctor ? (
				<DoctorPayrollTable
					rows={rows}
					loading={loading}
					onOpenStudio={() => setIsStudioOpen(true)}
				/>
			) : (
				<AssistantPayrollTable assistantRows={assistantRows} loading={loading} />
			)}

			{isStudioOpen && (
				<Suspense fallback={null}>
					<DoctorPayrollStudioModal
						isOpen={isStudioOpen}
						initialIdentSalaryModel={identSalaryModel}
						initialCashAdvancePolicy={cashAdvancePolicy}
						onClose={() => {
							setIsStudioOpen(false);
							void fetchPayroll(activePeriod, identSalaryModel, cashAdvancePolicy);
						}}
					/>
				</Suspense>
			)}
		</div>
	);
};
