/**
 * DENTE Dental CRM — Canonical Doctor Payroll Studio Modal (Mandates 8b <= 430 lines, 8e, 8n, 8am, 8wy).
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Check, FileCheck, History, ListFilter, RefreshCw, Users, X } from "lucide-react";
import {
	kopecksToRubles,
	type CashAdvanceAllocationPolicy,
	type IdentSalaryModel,
	type WorldCurrencyCode,
} from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMinorDisplayMoney } from "../../i18n/formatDisplayMoney";
import {
	type ClosedPayrollPeriodItem,
	type DoctorPayrollSummary,
	type PayrollDoctorProfile,
	type PayrollPeriodPreset,
	type PayrollPayoutStatus,
	type PayrollServiceOrder,
	CANONICAL_CLOSED_PERIODS,
	CANONICAL_DEMO_ORDERS,
	CANONICAL_PAYROLL_DOCTORS,
	calculateDoctorPayrollSummary,
	getQuickPeriodDates,
	resolveConfiguredDoctorCommissionPercent,
} from "./payrollCatalogData";
import {
	buildDoctorPayrollCalculation,
	EMPTY_DOCTOR_PAYROLL_SUMMARY,
	printDoctorPayslip,
} from "./doctorPayrollModalUtils";
import { closeSettlementPeriodApi, reopenSettlementPeriodApi } from "./closeSettlementPeriodApi";
import { fetchPayrollCalculationsRawRequest } from "./fetchDoctorEarningsApi";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import {
	isPlainRecord,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../lib/apiResponseHandler";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { AssistantPayrollTable } from "../analytics/AssistantPayrollTable";
import type { AssistantPayrollItem } from "../analytics/doctorPayrollExportUtils";
import { DenteButton, DenteMoney, DenteSelect, ResponsiveModalSurface } from "../ui";
import { DoctorPayrollTabPanel } from "./DoctorPayrollTabPanel";
import { PayrollClosedPeriodsTable } from "./PayrollClosedPeriodsTable";
import { PayrollSummaryTable } from "./PayrollSummaryTable";
import "./styles/doctorPayrollStudio.css";

function toSpecialtyId(raw: string): PayrollDoctorProfile["specialtyId"] {
	switch (raw) {
		case "orthopedics":
		case "therapy":
		case "surgery":
		case "hygiene":
		case "solo_rental":
			return raw;
		default:
			return "therapy";
	}
}

function buildFullDoctorSummary(
	cached: Partial<DoctorPayrollSummary>,
	doctor: PayrollDoctorProfile,
	payoutStatus: PayrollPayoutStatus,
): DoctorPayrollSummary {
	return {
		doctorId: cached.doctorId ?? doctor.id,
		doctorName: cached.doctorName ?? doctor.name,
		schemeType: cached.schemeType ?? "net_percentage",
		totalGrossKopecks: cached.totalGrossKopecks ?? 0,
		totalLabCostKopecks: cached.totalLabCostKopecks ?? 0,
		totalMaterialCostKopecks: cached.totalMaterialCostKopecks ?? 0,
		totalNetBaseKopecks: cached.totalNetBaseKopecks ?? 0,
		doctorAccruedKopecks: cached.doctorAccruedKopecks ?? 0,
		chairRentalKopecks: cached.chairRentalKopecks ?? 0,
		advanceKopecks: cached.advanceKopecks ?? 0,
		ndfl13TaxKopecks: cached.ndfl13TaxKopecks ?? 0,
		payoutKopecks: cached.payoutKopecks ?? 0,
		serviceSalaryPriceKopecks: cached.serviceSalaryPriceKopecks ?? 0,
		priorDebtDeductedKopecks: cached.priorDebtDeductedKopecks ?? 0,
		negativeCarryOverKopecks: cached.negativeCarryOverKopecks ?? 0,
		payoutStatus,
		servicesCount: cached.servicesCount ?? 0,
		minimumGuaranteeApplied: Boolean(cached.minimumGuaranteeApplied),
	};
}

function isAssistantPayrollItem(value: unknown): value is AssistantPayrollItem {
	return (
		isPlainRecord(value) &&
		typeof value.assistantId === "string" &&
		typeof value.assistantName === "string"
	);
}

function isPayrollDoctorProfile(value: unknown): value is PayrollDoctorProfile {
	return (
		isPlainRecord(value) &&
		typeof value.id === "string" &&
		typeof value.name === "string"
	);
}

function isPayrollServiceOrder(value: unknown): value is PayrollServiceOrder {
	return (
		isPlainRecord(value) &&
		typeof value.id === "string" &&
		typeof value.doctorId === "string" &&
		typeof value.grossKopecks === "number"
	);
}

function isClosedPayrollPeriodItem(value: unknown): value is ClosedPayrollPeriodItem {
	return (
		isPlainRecord(value) &&
		typeof value.id === "string" &&
		typeof value.periodLabelRu === "string" &&
		typeof value.doctorName === "string"
	);
}

function resolveClosedPeriodBounds(periodLabelRu: string): { start: string; end: string } | null {
	const trimmed = periodLabelRu.trim();
	const rangeMatch = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(trimmed);
	if (rangeMatch?.[1] && rangeMatch[2]) {
		return { start: rangeMatch[1], end: rangeMatch[2] };
	}
	const monthMatch = /^(\d{4})-(\d{2})$/.exec(trimmed);
	if (monthMatch?.[1] && monthMatch[2]) {
		const year = Number.parseInt(monthMatch[1], 10);
		const month = Number.parseInt(monthMatch[2], 10);
		if (month >= 1 && month <= 12) {
			const lastDay = String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, "0");
			return { start: `${monthMatch[1]}-${monthMatch[2]}-01`, end: `${monthMatch[1]}-${monthMatch[2]}-${lastDay}` };
		}
	}
	return null;
}

export interface DoctorPayrollStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly clinicName?: string | undefined;
	readonly doctorsList?:
		| readonly {
				readonly id: string;
				readonly name: string;
				readonly specialtyId?: string | undefined;
				readonly specialty?: string | undefined;
				readonly role?: string | undefined;
				readonly commissionPercent?: number | null | undefined;
				readonly commissionRateConfigured?: boolean | undefined;
		  }[]
		| undefined;
	readonly initialDoctorId?: string | undefined;
	readonly initialPeriodPreset?: PayrollPeriodPreset | undefined;
	readonly orders?: readonly PayrollServiceOrder[] | undefined;
	readonly closedPeriods?: readonly ClosedPayrollPeriodItem[] | undefined;
	readonly initialIdentSalaryModel?: IdentSalaryModel | undefined;
	readonly initialCashAdvancePolicy?: CashAdvanceAllocationPolicy | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const DoctorPayrollStudioModal: React.FC<DoctorPayrollStudioModalProps> = ({
	isOpen,
	onClose,
	clinicName = "Стоматологическая клиника",
	doctorsList,
	initialDoctorId,
	initialPeriodPreset = "current_month",
	orders: propsOrders,
	closedPeriods: propsClosedPeriods,
	initialIdentSalaryModel,
	initialCashAdvancePolicy,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const isDemo = isDemoShowcaseMode();
	const [apiDoctors, setApiDoctors] = useState<PayrollDoctorProfile[]>([]);
	const [apiOrders, setApiOrders] = useState<PayrollServiceOrder[] | null>(null);
	const [apiClosedPeriods, setApiClosedPeriods] = useState<ClosedPayrollPeriodItem[] | null>(null);
	const [apiDoctorSummaries, setApiDoctorSummaries] = useState<
		Record<string, Partial<DoctorPayrollSummary>>
	>({});
	const [assistantRows, setAssistantRows] = useState<AssistantPayrollItem[]>([]);
	const [activeTab, setActiveTab] = useState<"summary" | "details" | "closed_periods">("summary");

	const doctors: readonly PayrollDoctorProfile[] = useMemo(() => {
		if (doctorsList && doctorsList.length > 0) {
			return doctorsList.map((d) => {
				const rawPct =
					typeof d.commissionPercent === "number" && Number.isFinite(d.commissionPercent)
						? d.commissionPercent
						: null;
				const configured =
					d.commissionRateConfigured === false
						? false
						: d.commissionRateConfigured === true
							? rawPct !== null
							: rawPct !== null;
				return {
					id: d.id,
					name: d.name,
					initials: d.name.slice(0, 2),
					specialtyId: toSpecialtyId(d.specialtyId ?? d.specialty ?? "therapy"),
					specialtyTitleRu: d.specialty?.trim() || "Врач-стоматолог",
					commissionPercent: configured ? rawPct : null,
					commissionRateConfigured: configured,
					payoutModel: "percentage" as const,
					motivationScheme: "net_percentage" as const,
					defaultShiftRateKop: 0,
					minGuaranteeMonthlyKop: 0,
					taxRegime: "employee" as const,
				};
			});
		}
		if (apiDoctors.length > 0) return apiDoctors;
		return isDemo ? CANONICAL_PAYROLL_DOCTORS : [];
	}, [doctorsList, apiDoctors, isDemo]);

	const effectiveOrders: readonly PayrollServiceOrder[] = useMemo(() => {
		if (propsOrders && propsOrders.length > 0) return propsOrders;
		if (apiOrders) return apiOrders;
		return isDemo ? CANONICAL_DEMO_ORDERS : [];
	}, [propsOrders, apiOrders, isDemo]);

	const effectiveClosedPeriods: readonly ClosedPayrollPeriodItem[] = useMemo(() => {
		if (propsClosedPeriods && propsClosedPeriods.length > 0) return propsClosedPeriods;
		if (apiClosedPeriods) return apiClosedPeriods;
		return isDemo ? CANONICAL_CLOSED_PERIODS : [];
	}, [propsClosedPeriods, apiClosedPeriods, isDemo]);

	const [selectedDoctorId, setSelectedDoctorId] = useState<string>(
		() => initialDoctorId || (doctors[0]?.id ?? ""),
	);
	const [periodPreset, setPeriodPreset] = useState<PayrollPeriodPreset>(initialPeriodPreset);
	const [activeTabDoctorSummary, setActiveTabDoctorSummary] = useState<DoctorPayrollSummary | null>(null);
	const [activeTabAdvanceRub, setActiveTabAdvanceRub] = useState<number>(0);
	const [activeTabCustomPercent, setActiveTabCustomPercent] = useState<number | null>(null);
	const [identSalaryModel, setIdentSalaryModel] = useState<IdentSalaryModel>(
		initialIdentSalaryModel ?? "net_proportional_discount",
	);
	const [cashAdvancePolicy, setCashAdvancePolicy] = useState<CashAdvanceAllocationPolicy>(
		initialCashAdvancePolicy ?? "proportional",
	);

	useEffect(() => {
		if (!isOpen) return;
		if (initialIdentSalaryModel) setIdentSalaryModel(initialIdentSalaryModel);
		if (initialCashAdvancePolicy) setCashAdvancePolicy(initialCashAdvancePolicy);
	}, [isOpen, initialIdentSalaryModel, initialCashAdvancePolicy]);

	const [payoutStatus, setPayoutStatus] = useState<PayrollPayoutStatus>("accrued");
	const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
	const [feedbackIsError, setFeedbackIsError] = useState<boolean>(false);
	const [loadErrorMsg, setLoadErrorMsg] = useState<string | null>(null);
	const [reloadNonce, setReloadNonce] = useState<number>(0);
	const [isSaving, setIsSaving] = useState<boolean>(false);
	const [reopeningPeriodId, setReopeningPeriodId] = useState<string | null>(null);

	const resetDraft = useCallback(() => {
		setActiveTab("summary");
		setSelectedDoctorId(initialDoctorId || (doctors[0]?.id ?? ""));
		setPeriodPreset(initialPeriodPreset);
		setActiveTabDoctorSummary(null);
		setActiveTabAdvanceRub(0);
		setActiveTabCustomPercent(null);
		setIdentSalaryModel(initialIdentSalaryModel ?? "net_proportional_discount");
		setCashAdvancePolicy(initialCashAdvancePolicy ?? "proportional");
		setPayoutStatus("accrued");
		setFeedbackMsg(null);
		setFeedbackIsError(false);
		setLoadErrorMsg(null);
		setIsSaving(false);
		setReopeningPeriodId(null);
	}, [initialDoctorId, doctors, initialPeriodPreset, initialIdentSalaryModel, initialCashAdvancePolicy]);

	const handleCloseModal = useCallback(() => {
		resetDraft();
		onClose();
	}, [resetDraft, onClose]);

	const activeDoctorId = useMemo(
		() =>
			selectedDoctorId && doctors.some((d) => d.id === selectedDoctorId)
				? selectedDoctorId
				: (doctors[0]?.id ?? ""),
		[doctors, selectedDoctorId],
	);
	const selectedDoctor: PayrollDoctorProfile | null = useMemo(
		() =>
			doctors.length === 0
				? null
				: doctors.find((d) => d.id === activeDoctorId) || doctors[0] || null,
		[doctors, activeDoctorId],
	);
	const clinicTimezone = useEffectiveClinicTimezone();
	const periodDates = useMemo(
		() => getQuickPeriodDates(periodPreset, clinicTimezone),
		[periodPreset, clinicTimezone],
	);

	useEffect(() => {
		if (isDemo || !isOpen) return;
		if (doctorsList && doctorsList.length > 0) return;
		let cancelled = false;
		const loadDoctors = async () => {
			try {
				const r = await fetch("/api/v1/doctors", { headers: getDenteAuthHeaders() });
				if (!r.ok) {
					const errMsg = await readApiErrorMessage(r, "Не удалось загрузить список врачей — сохранённые расчёты не изменились. Нажмите «Повторить».");
					clientLogger.warn(
						"[DoctorPayrollStudioModal] Ошибка загрузки врачей",
						{ status: r.status, message: errMsg },
						{ module: "Payroll" },
					);
					if (!cancelled) {
						setLoadErrorMsg(errMsg);
						showToast(errMsg, "error");
					}
					return;
				}
				const raw: unknown = await r.json();
				const unwrapped = unwrapApiEnvelope(raw);
				const doctorsCandidate =
					isPlainRecord(unwrapped) && Array.isArray(unwrapped.doctors)
						? unwrapped.doctors
						: Array.isArray(unwrapped)
							? unwrapped
							: null;
				if (!cancelled && doctorsCandidate && doctorsCandidate.length > 0) {
					setApiDoctors(doctorsCandidate.filter(isPayrollDoctorProfile));
				}
			} catch (err: unknown) {
				clientLogger.warn(
					"[DoctorPayrollStudioModal] Сетевая ошибка загрузки списка врачей",
					err,
					{ module: "Payroll" },
				);
				if (!cancelled) {
					const msg = "Не удалось загрузить список врачей — нет связи с сервером. Проверьте подключение и нажмите «Повторить».";
					setLoadErrorMsg(msg);
					showToast(msg, "error");
				}
			}
		};
		void loadDoctors();
		return () => {
			cancelled = true;
		};
	}, [isDemo, isOpen, doctorsList, reloadNonce]);

	useEffect(() => {
		if (isDemo || !isOpen) return;
		let cancelled = false;
		setLoadErrorMsg(null);
		const queryObj: Record<string, string> = {
			doctorId: "all",
			from: periodDates.startIso,
			to: periodDates.endIso,
			identSalaryModel,
			cashAdvancePolicy,
		};
		if (activeTabCustomPercent !== null) {
			queryObj.commissionPercent = String(activeTabCustomPercent);
		}
		const query = new URLSearchParams(queryObj);
		const loadCalculations = async () => {
			try {
				const r = await fetchPayrollCalculationsRawRequest(query);
				if (!r.ok) {
					const errMsg = await readApiErrorMessage(r, "Не удалось загрузить расчёт зарплаты. Закрытые периоды не затронуты — нажмите «Повторить».");
					clientLogger.warn(
						"[DoctorPayrollStudioModal] Ошибка загрузки расчёта ЗП",
						{ status: r.status, message: errMsg },
						{ module: "Payroll" },
					);
					if (!cancelled) {
						setLoadErrorMsg(errMsg);
						showToast(errMsg, "error");
					}
					return;
				}
				const raw: unknown = await r.json();
				const data = unwrapApiEnvelope(raw);
				if (cancelled || !isPlainRecord(data)) return;
				if (Array.isArray(data.orders)) {
					setApiOrders(data.orders.filter(isPayrollServiceOrder));
				}
				if (Array.isArray(data.closedPeriods)) {
					setApiClosedPeriods(data.closedPeriods.filter(isClosedPayrollPeriodItem));
				}
				if (isPlainRecord(data.doctorSummaries)) {
					const summariesMap: Record<string, Partial<DoctorPayrollSummary>> = {};
					for (const [docId, entry] of Object.entries(data.doctorSummaries)) {
						if (isPlainRecord(entry)) {
							summariesMap[docId] = entry as Partial<DoctorPayrollSummary>;
						}
					}
					setApiDoctorSummaries(summariesMap);
				}
			} catch (err: unknown) {
				clientLogger.warn(
					"[DoctorPayrollStudioModal] Сетевая ошибка загрузки расчёта ЗП",
					err,
					{ module: "Payroll" },
				);
				if (!cancelled) {
					const msg = "Нет связи с сервером — не удалось загрузить расчёт зарплаты. Проверьте подключение и нажмите «Повторить».";
					setLoadErrorMsg(msg);
					showToast(msg, "error");
				}
			}
		};

		const reportPeriod = periodPreset === "shift" ? "day" : "month";
		const assistantQuery = new URLSearchParams({
			period: reportPeriod,
			from: periodDates.startIso,
			to: periodDates.endIso,
		});
		const loadAssistantPayroll = async () => {
			try {
				const r = await fetch(`/api/reports/assistant-payroll?${assistantQuery.toString()}`, {
					headers: getDenteAuthHeaders(),
				});
				if (!r.ok) {
					const errMsg = await readApiErrorMessage(r, "Не удалось загрузить ведомость ассистентов. Расчёт врачей доступен — нажмите «Повторить».");
					clientLogger.warn(
						"[DoctorPayrollStudioModal] Ошибка загрузки ведомости ассистентов",
						{ status: r.status, message: errMsg },
						{ module: "Payroll" },
					);
					if (!cancelled) {
						setLoadErrorMsg((prev) => prev ?? errMsg);
						showToast(errMsg, "warning");
					}
					return;
				}
				const raw: unknown = await r.json();
				const payload = unwrapApiEnvelope(raw);
				if (!cancelled && isPlainRecord(payload) && Array.isArray(payload.rows)) {
					setAssistantRows(payload.rows.filter(isAssistantPayrollItem));
				}
			} catch (err: unknown) {
				clientLogger.warn(
					"[DoctorPayrollStudioModal] Сетевая ошибка загрузки ведомости ассистентов",
					err,
					{ module: "Payroll" },
				);
				if (!cancelled) {
					const msg = "Нет связи с сервером — ведомость ассистентов не загрузилась. Проверьте подключение и нажмите «Повторить».";
					setLoadErrorMsg((prev) => prev ?? msg);
					showToast(msg, "warning");
				}
			}
		};

		void loadCalculations();
		void loadAssistantPayroll();
		return () => {
			cancelled = true;
		};
	}, [isDemo, isOpen, periodDates, periodPreset, activeTabCustomPercent, identSalaryModel, cashAdvancePolicy, reloadNonce]);

	const effectiveDoctorSummary: DoctorPayrollSummary = useMemo(() => {
		if (activeTabDoctorSummary && selectedDoctor && activeTabDoctorSummary.doctorId === selectedDoctor.id) {
			return activeTabDoctorSummary;
		}
		if (!selectedDoctor) return EMPTY_DOCTOR_PAYROLL_SUMMARY;
		const cachedApi = !isDemo ? apiDoctorSummaries[selectedDoctor.id] : undefined;
		if (cachedApi && activeTabCustomPercent === null && activeTabAdvanceRub === 0) {
			return {
				...EMPTY_DOCTOR_PAYROLL_SUMMARY,
				...cachedApi,
				doctorId: cachedApi.doctorId ?? selectedDoctor.id,
				doctorName: cachedApi.doctorName ?? selectedDoctor.name,
				payoutStatus:
					payoutStatus === "paid_rko" ? "paid_rko" : (cachedApi.payoutStatus ?? "accrued"),
			};
		}
		return calculateDoctorPayrollSummary({
			orders: effectiveOrders,
			doctor: selectedDoctor,
			isRkoPaid: payoutStatus === "paid_rko",
			identSalaryModel,
			cashAdvancePolicy,
		});
	}, [activeTabDoctorSummary, selectedDoctor, isDemo, apiDoctorSummaries, activeTabCustomPercent, activeTabAdvanceRub, effectiveOrders, payoutStatus, identSalaryModel, cashAdvancePolicy]);

	const allDoctorsSummaries = useMemo(
		() =>
			doctors.map((doc) => {
				const cached = !isDemo && apiDoctorSummaries[doc.id] ? apiDoctorSummaries[doc.id] : undefined;
				const docSummary: DoctorPayrollSummary = cached
					? buildFullDoctorSummary(cached, doc, payoutStatus)
					: calculateDoctorPayrollSummary({
							orders: effectiveOrders,
							doctor: doc,
							isRkoPaid: payoutStatus === "paid_rko",
							identSalaryModel,
							cashAdvancePolicy,
						});
				return { doctor: doc, summary: docSummary };
			}),
		[doctors, effectiveOrders, payoutStatus, apiDoctorSummaries, isDemo, identSalaryModel, cashAdvancePolicy],
	);

	const clinicTotals = useMemo(
		() =>
			allDoctorsSummaries.reduce(
				(acc, item) => ({
					gross: acc.gross + item.summary.totalGrossKopecks,
					lab: acc.lab + item.summary.totalLabCostKopecks,
					materials: acc.materials + item.summary.totalMaterialCostKopecks,
					netBase: acc.netBase + item.summary.totalNetBaseKopecks,
					accrued: acc.accrued + item.summary.doctorAccruedKopecks,
					ndfl: acc.ndfl + item.summary.ndfl13TaxKopecks,
					payout: acc.payout + item.summary.payoutKopecks,
				}),
				{ gross: 0, lab: 0, materials: 0, netBase: 0, accrued: 0, ndfl: 0, payout: 0 },
			),
		[allDoctorsSummaries],
	);

	const rub = (kop: number) =>
		formatMinorDisplayMoney(kop, {
			currencyCode: effectiveCurrency,
			locale: effectiveLocale,
			trimWholeFraction: true,
		});
	const calcCompat = useMemo(
		() => buildDoctorPayrollCalculation(effectiveDoctorSummary, selectedDoctor, periodDates, activeTabCustomPercent),
		[effectiveDoctorSummary, selectedDoctor, periodDates, activeTabCustomPercent],
	);

	const handlePrintPayslip = (customCalc?: typeof calcCompat, customDoc?: PayrollDoctorProfile) => {
		const targetDoc = customDoc || selectedDoctor;
		if (targetDoc) printDoctorPayslip(customCalc || calcCompat, targetDoc, clinicName);
	};

	const handleReopenPeriod = async (period: ClosedPayrollPeriodItem) => {
		const bounds = resolveClosedPeriodBounds(period.periodLabelRu);
		if (!bounds) {
			showToast(
				`Не удалось определить границы периода «${period.periodLabelRu}» для открытия.`,
				"warning",
			);
			return;
		}
		if (!period.doctorId) {
			showToast("У выбранной ведомости не указан врач — обновите список периодов.", "warning");
			return;
		}
		setReopeningPeriodId(period.id);
		try {
			await reopenSettlementPeriodApi(period.doctorId, bounds.start, bounds.end);
			setPayoutStatus("accrued");
			setReloadNonce((n) => n + 1);
			setFeedbackIsError(false);
			setFeedbackMsg(`Расчётный период ${period.periodLabelRu} открыт для корректировки.`);
			showToast(`Период ${period.periodLabelRu} открыт`, "success");
		} catch (err: unknown) {
			const errorMsg = err instanceof Error ? err.message : "сервер не ответил";
			setFeedbackIsError(true);
			setFeedbackMsg(`Не удалось открыть период ${period.periodLabelRu}: ${errorMsg}.`);
			showToast(`Не удалось открыть период: ${errorMsg}`, "error");
		} finally {
			setReopeningPeriodId(null);
		}
	};

	const handleCommitPayout = async () => {
		setIsSaving(true);
		setFeedbackMsg(null);
		setFeedbackIsError(false);
		try {
			if (activeTab === "summary") {
				await closeSettlementPeriodApi({
					doctorId: "all",
					periodStart: periodDates.startIso,
					periodEnd: periodDates.endIso,
					payoutModel: "percentage",
					identSalaryModel,
					cashAdvancePolicy,
					chairRentalRub: 0,
					advanceRub: 0,
					grossRevenueKop: clinicTotals.gross,
					labCostKop: clinicTotals.lab,
					materialCostKop: clinicTotals.materials,
					netBaseKop: clinicTotals.netBase,
					categoryPercent: 0,
					totalAccruedKop: clinicTotals.accrued,
					ndflKop: clinicTotals.ndfl,
					netPayoutKop: clinicTotals.payout,
					markPaid: true,
				});
				setPayoutStatus("paid_rko");
				setFeedbackIsError(false);
				setFeedbackMsg("Ведомости утверждены для всех врачей, расходные ордера РКО оформлены.");
			} else {
				if (!selectedDoctor) {
					setFeedbackIsError(true);
					setFeedbackMsg("Сначала добавьте врачей в разделе «Настройки → Персонал», чтобы закрыть период.");
					setTimeout(() => { setFeedbackMsg(null); setFeedbackIsError(false); }, 3500);
					return;
				}
				await closeSettlementPeriodApi({
					doctorId: selectedDoctor.id,
					periodStart: periodDates.startIso,
					periodEnd: periodDates.endIso,
					payoutModel: selectedDoctor.payoutModel,
					identSalaryModel,
					cashAdvancePolicy,
					chairRentalKopecks: effectiveDoctorSummary.chairRentalKopecks,
					chairRentalRub:
						effectiveDoctorSummary.chairRentalKopecks > 0
							? kopecksToRubles(effectiveDoctorSummary.chairRentalKopecks)
							: 0,
					advanceRub: activeTabAdvanceRub,
					grossRevenueKop: effectiveDoctorSummary.totalGrossKopecks,
					labCostKop: effectiveDoctorSummary.totalLabCostKopecks,
					materialCostKop: effectiveDoctorSummary.totalMaterialCostKopecks,
					netBaseKop: effectiveDoctorSummary.totalNetBaseKopecks,
					categoryPercent:
						resolveConfiguredDoctorCommissionPercent(selectedDoctor, activeTabCustomPercent) ?? 0,
					totalAccruedKop: effectiveDoctorSummary.doctorAccruedKopecks,
					ndflKop: effectiveDoctorSummary.ndfl13TaxKopecks,
					netPayoutKop: effectiveDoctorSummary.payoutKopecks,
					markPaid: true,
				});
				setPayoutStatus("paid_rko");
				setFeedbackIsError(false);
				setFeedbackMsg("Выплата утверждена, расходный ордер РКО оформлен.");
			}
		} catch (err: unknown) {
			const errorMsg = err instanceof Error ? err.message : "сервер не ответил";
			setFeedbackIsError(true);
			setFeedbackMsg(`Не удалось закрыть расчётный период: ${errorMsg}. Данные не изменились — нажмите «Повторить».`);
		} finally {
			setIsSaving(false);
			setTimeout(() => { setFeedbackMsg(null); setFeedbackIsError(false); }, 4000);
		}
	};

	const payoutStatusHeaderAction = (
		<DenteButton
			variant="secondary"
			size="sm"
			onClick={() => setPayoutStatus((p) => (p === "paid_rko" ? "accrued" : "paid_rko"))}
			clinicalAutonomy
			className="h-7 min-h-[28px] px-2.5 rounded-full text-[11px]"
			title="Переключить статус выплаты"
			leftIcon={
				payoutStatus === "paid_rko" ? (
					<Check className="w-3 h-3 text-[var(--primary-text)]" />
				) : (
					<FileCheck className="w-3 h-3" />
				)
			}
		>
			{payoutStatus === "paid_rko" ? "Выплачено (РКО)" : "Начислено"}
		</DenteButton>
	);

	const isSummaryEmpty =
		activeTab === "summary" && effectiveOrders.length === 0 && clinicTotals.payout === 0;

	const payrollFooter = (
		<div className="w-full flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
			<div className="text-xs text-[var(--ink-muted)] flex items-center justify-between sm:justify-start gap-2">
				<span>Итого к выплате:</span>
				<span className="text-base font-bold text-[var(--ink)]">
					<DenteMoney
						kopecks={activeTab === "summary" ? clinicTotals.payout : effectiveDoctorSummary.payoutKopecks}
						currencyCode={effectiveCurrency}
						locale={effectiveLocale}
						size="md"
						align="left"
					/>
				</span>
			</div>
			<div className="flex items-center justify-end gap-2.5 w-full sm:w-auto shrink-0">
				<div className="hidden sm:inline-flex">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={handleCloseModal}
					>
						Отмена
					</DenteButton>
				</div>
				<DenteButton
					variant="primary"
					size="md"
					onClick={() => {
						if (isSummaryEmpty) {
							setReloadNonce((n) => n + 1);
							return;
						}
						void handleCommitPayout();
					}}
					clinicalAutonomy
					className="w-full sm:w-auto"
					data-testid="payroll-studio-primary-cta"
					leftIcon={isSummaryEmpty ? <RefreshCw className="w-4 h-4" /> : <Check className="w-4 h-4" />}
				>
					{isSaving
						? "Сохраняем"
						: isSummaryEmpty
							? "Обновить расчёт"
							: activeTab === "summary"
								? "Утвердить ведомости клиники"
								: "Закрыть расчётный период"}
				</DenteButton>
			</div>
		</div>
	);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleCloseModal}
			title="Ведомость начисления зарплаты"
			mobileTitle="Ведомость ЗП"
			subtitle={`${periodDates.labelRu} • ${clinicName}`}
			size="studio"
			mobilePresentation="fullscreen-sheet"
			testId="doctor-payroll-studio-modal"
			headerActions={payoutStatusHeaderAction}
			footer={payrollFooter}
		>
			<div className="flex flex-col gap-3 sm:gap-4" data-modal="doctor-payroll">
				<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-2.5 border-b border-[var(--line)]">
					<div
						role="radiogroup"
						aria-label="Разделы ведомости зарплаты"
						className="p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] grid grid-cols-3 sm:inline-flex items-center gap-1 min-w-0"
					>
						{(
							[
								{
									value: "summary",
									label: "Сводная ведомость врачей",
									shortLabel: "Сводная",
									icon: <Users className="w-3.5 h-3.5 shrink-0 hidden sm:inline" />,
									testId: "payroll-tab-summary",
								},
								{
									value: "details",
									label: "Детализация по услугам и ЗТЛ",
									shortLabel: "Услуги",
									icon: <ListFilter className="w-3.5 h-3.5 shrink-0 hidden sm:inline" />,
									testId: "payroll-tab-details",
								},
								{
									value: "closed_periods",
									label: "Закрытые периоды и выплаты",
									shortLabel: "Архив",
									icon: <History className="w-3.5 h-3.5 shrink-0 hidden sm:inline" />,
									testId: "payroll-tab-closed-periods",
								},
							] as const
						).map((tab) => {
							const isActive = activeTab === tab.value;
							return (
								<DenteButton
									key={tab.value}
									type="button"
									role="radio"
									aria-checked={isActive}
									data-testid={tab.testId}
									variant={isActive ? "secondary" : "ghost"}
									size="sm"
									onClick={() => setActiveTab(tab.value)}
									className={`justify-center max-md:px-1.5 max-md:text-xs ${
										isActive ? "font-semibold text-[var(--ink)] shadow-xs" : ""
									}`}
								>
									{tab.icon}
									<span className="hidden sm:inline">{tab.label}</span>
									<span className="sm:hidden">{tab.shortLabel}</span>
								</DenteButton>
							);
						})}
					</div>

					<div
						role="radiogroup"
						aria-label="Период ведомости"
						className="hidden sm:inline-flex items-center gap-1 p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] shrink-0"
					>
						{(
							[
								{ value: "shift", label: "Смена" },
								{ value: "current_month", label: "Месяц" },
								{ value: "previous_month", label: "Прошлый" },
							] as const
						).map((preset) => {
							const isActive = periodPreset === preset.value;
							return (
								<DenteButton
									key={preset.value}
									type="button"
									role="radio"
									aria-checked={isActive}
									variant={isActive ? "secondary" : "ghost"}
									size="sm"
									onClick={() => setPeriodPreset(preset.value)}
									className={isActive ? "font-semibold text-[var(--ink)] shadow-xs" : ""}
								>
									{preset.label}
								</DenteButton>
							);
						})}
					</div>
					<div className="w-full sm:hidden">
						<DenteSelect
							options={[
								{ value: "shift", label: "Период: Смена" },
								{ value: "current_month", label: "Период: Текущий месяц" },
								{ value: "previous_month", label: "Период: Прошлый месяц" },
							]}
							value={periodPreset}
							onChange={(v) => {
								if (v === "shift" || v === "current_month" || v === "previous_month") {
									setPeriodPreset(v);
								}
							}}
							ariaLabel="Период ведомости"
						/>
					</div>
				</div>
				{loadErrorMsg && (
					<div
						className="p-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 bg-[var(--danger-soft)] border-[var(--danger)]/30 text-[var(--danger)]"
						role="alert"
					>
						<div className="flex items-center gap-2">
							<X className="w-4 h-4 shrink-0" />
							<span>{loadErrorMsg}</span>
						</div>
						<DenteButton
							variant="destructive"
							size="sm"
							onClick={() => setReloadNonce((n) => n + 1)}
							clinicalAutonomy
						>
							Повторить
						</DenteButton>
					</div>
				)}
				{feedbackMsg && (
					<div
						className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
							feedbackIsError
								? "bg-[var(--danger-soft)] border-[var(--danger)]/30 text-[var(--danger)]"
								: "bg-[var(--teal-soft)] border-[var(--primary)]/30 text-[var(--primary-text)]"
						}`}
						role="alert"
					>
						<div className="flex items-center gap-2">
							{feedbackIsError ? (
								<X className="w-4 h-4 shrink-0" />
							) : (
								<Check className="w-4 h-4 shrink-0" />
							)}
							<span>{feedbackMsg}</span>
						</div>
						{feedbackIsError && (
							<DenteButton
								variant="destructive"
								size="sm"
								onClick={() => void handleCommitPayout()}
								clinicalAutonomy
							>
								Повторить
							</DenteButton>
						)}
					</div>
				)}

				{activeTab === "summary" && (
					<div className="flex flex-col gap-4">
						<div className="payroll-studio-kpi-grid payroll-studio-kpi-grid--six">
							<div className="payroll-studio-kpi-card">
								<span className="payroll-studio-kpi-label">Выручка клиники (касса)</span>
								<span className="payroll-studio-kpi-value">
									<DenteMoney kopecks={clinicTotals.gross} currencyCode={effectiveCurrency} locale={effectiveLocale} size="md" align="left" />
								</span>
							</div>
							<div className="payroll-studio-kpi-card">
								<span className="payroll-studio-kpi-label">Затраты на ЗТЛ</span>
								<span className="payroll-studio-kpi-value text-[var(--danger)] inline-flex items-center gap-1">
									<span>−</span>
									<DenteMoney kopecks={clinicTotals.lab} currencyCode={effectiveCurrency} locale={effectiveLocale} size="md" emphasize="debt" align="left" />
								</span>
							</div>
							<div className="payroll-studio-kpi-card">
								<span className="payroll-studio-kpi-label">Материалы</span>
								<span className="payroll-studio-kpi-value text-[var(--danger)] inline-flex items-center gap-1">
									<span>−</span>
									<DenteMoney kopecks={clinicTotals.materials} currencyCode={effectiveCurrency} locale={effectiveLocale} size="md" emphasize="debt" align="left" />
								</span>
							</div>
							<div className="payroll-studio-kpi-card">
								<span className="payroll-studio-kpi-label">Чистая база</span>
								<span className="payroll-studio-kpi-value">
									<DenteMoney kopecks={clinicTotals.netBase} currencyCode={effectiveCurrency} locale={effectiveLocale} size="md" align="left" />
								</span>
							</div>
							<div className="payroll-studio-kpi-card">
								<span className="payroll-studio-kpi-label">НДФЛ (13%)</span>
								<span className="payroll-studio-kpi-value text-[var(--danger)] inline-flex items-center gap-1">
									<span>−</span>
									<DenteMoney kopecks={clinicTotals.ndfl} currencyCode={effectiveCurrency} locale={effectiveLocale} size="md" emphasize="debt" align="left" />
								</span>
							</div>
							<div className="payroll-studio-kpi-card bg-[var(--teal-surface)] border-[var(--primary)]/30">
								<span className="payroll-studio-kpi-label text-[var(--primary-text)]">
									Фонд выплат врачам
								</span>
								<span className="payroll-studio-kpi-value text-[var(--primary-text)]">
									<DenteMoney
										kopecks={clinicTotals.payout}
										currencyCode={effectiveCurrency}
										locale={effectiveLocale}
										size="md"
										emphasize="positive"
										align="left"
										className="text-[var(--primary-text)]"
									/>
								</span>
							</div>
						</div>

						<PayrollSummaryTable
							rows={allDoctorsSummaries}
							hasOrders={effectiveOrders.length > 0}
							currencyCode={effectiveCurrency}
							locale={effectiveLocale}
							onSelectDoctorDetails={(docId) => {
								setSelectedDoctorId(docId);
								setActiveTab("details");
							}}
						/>

						{assistantRows.length > 0 && (
							<div className="space-y-2 pt-2 border-t border-[var(--line)]">
								<h3 className="text-xs font-semibold text-[var(--ink)]">
									Ведомость ассистентов за период
								</h3>
								<AssistantPayrollTable assistantRows={assistantRows} loading={false} />
							</div>
						)}
					</div>
				)}

				{activeTab === "details" &&
					(selectedDoctor ? (
						<DoctorPayrollTabPanel
							key={selectedDoctor.id}
							doctor={selectedDoctor}
							doctors={doctors}
							onSelectDoctor={(docId) => setSelectedDoctorId(docId)}
							effectiveOrders={effectiveOrders}
							periodDates={periodDates}
							clinicName={clinicName}
							isRkoPaid={payoutStatus === "paid_rko"}
							apiSummary={(() => {
								const summaryEntry = selectedDoctor ? apiDoctorSummaries[selectedDoctor.id] : undefined;
								return selectedDoctor && summaryEntry
									? buildFullDoctorSummary(summaryEntry, selectedDoctor, payoutStatus)
									: undefined;
							})()}
							isDemo={isDemo}
							rub={rub}
							allDoctorsSummaries={allDoctorsSummaries}
							identSalaryModel={identSalaryModel}
							onChangeIdentSalaryModel={setIdentSalaryModel}
							cashAdvancePolicy={cashAdvancePolicy}
							onChangeCashAdvancePolicy={setCashAdvancePolicy}
							currencyCode={effectiveCurrency}
							locale={effectiveLocale}
							onSummaryCalculated={(s, adv, pct) => {
								setActiveTabDoctorSummary(s);
								setActiveTabAdvanceRub(adv);
								setActiveTabCustomPercent(pct);
							}}
						/>
					) : (
						<div className="text-xs text-[var(--ink-muted)] py-4 text-center">
							В клинике пока нет врачей. Добавьте сотрудников в разделе «Настройки → Персонал», чтобы рассчитать зарплату.
						</div>
					))}

				{activeTab === "closed_periods" && (
					<div className="flex flex-col gap-4">
						<div className="text-xs font-bold text-[var(--ink-muted)]">
							Закрытые расчётные периоды и выплаты
						</div>
						<PayrollClosedPeriodsTable
							periods={effectiveClosedPeriods}
							onPrintPayslip={() => handlePrintPayslip()}
							onReopenPeriod={isDemo ? undefined : (period) => void handleReopenPeriod(period)}
							reopeningPeriodId={reopeningPeriodId}
						/>
					</div>
				)}
			</div>
		</ResponsiveModalSurface>
	);
};

export default DoctorPayrollStudioModal;
