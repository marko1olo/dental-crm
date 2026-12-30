import type {
	Appointment,
	InsuranceContract,
	Patient,
	PatientInsight,
	StaffMember,
	TelephonyPatientLike,
	TreatmentPlanItem,
	TreatmentPlanScenario,
} from "@dental/shared";
import type {
	PatientActiveTreatmentPlanSummary,
	PatientFinancialSummary,
} from "../telephonyTypes";
import type {
	TelephonyCallerCard,
} from "./telephonyClinicalTypes";
import {
	MAX_SAFE_RUB_ABS,
	formatKopecksWholeRubRu,
	rublesToKopecks,
	resolvePatientCategory,
	resolvePatientSomaticAlerts,
	resolvePatientLastVisit,
	resolvePatientNextVisit,
	resolvePatientUpcomingAppointment,
	getAppointmentDoctorId,
	getAppointmentStartsAt,
	getAppointmentEndsAt,
	getAppointmentTimestamp,
} from "@dental/shared";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	parseStrictFiniteNumber,
	parseStrictRublesInput,
} from "../../utils/strictNumberParsing";

function formatWholeRub(amount: number): string {
	if (!Number.isFinite(amount) || Math.abs(amount) > MAX_SAFE_RUB_ABS) {
		return formatKopecksWholeRubRu(0);
	}
	return formatKopecksWholeRubRu(rublesToKopecks(amount));
}

function parseTelephonyMoneyRub(
	raw: unknown,
	context: { readonly entityId: string | null | undefined; readonly field: string },
): number {
	if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) {
		return 0;
	}
	if (typeof raw !== "number" && typeof raw !== "string") {
		clientLogger.warn("[telephonyCallSessionEngine] Non-numeric monetary field", {
			...context,
			rawValue: raw,
		});
		return 0;
	}
	const parsed = parseStrictRublesInput(raw);
	if (parsed === null) {
		clientLogger.warn("[telephonyCallSessionEngine] Invalid monetary field value", {
			...context,
			rawValue: raw,
		});
		return 0;
	}
	return parsed;
}

export * from "./telephonyMessagingEngine";
export {
	resolvePatientSomaticAlerts,
	resolvePatientLastVisit,
	resolvePatientNextVisit,
	resolvePatientUpcomingAppointment,
	getAppointmentDoctorId,
	getAppointmentStartsAt,
	getAppointmentEndsAt,
	getAppointmentTimestamp,
} from "@dental/shared";

/**
 * Computes structured financial metrics for a patient.
 */
export function calculatePatientFinancialStatus(
	patient: Patient | TelephonyPatientLike | null | undefined,
	insight?: PatientInsight | null | undefined,
	insuranceContracts?: InsuranceContract[] | null | undefined,
): PatientFinancialSummary {
	if (!patient) {
		return {
			balanceRub: 0,
			formattedBalance: "0 ₽",
			hasDebt: false,
			debtRub: 0,
			formattedDebt: "0 ₽",
			hasInsurance: false,
			insuranceName: null,
			policyNumber: null,
		};
	}

	const balanceRub = parseTelephonyMoneyRub(patient.balanceRub, {
		entityId: patient.id,
		field: "balanceRub",
	});
	const insightDue = parseTelephonyMoneyRub(insight?.balanceDueRub, {
		entityId: patient.id,
		field: "balanceDueRub",
	});
	const debtRub =
		balanceRub < 0 ? Math.abs(balanceRub) : insightDue > 0 ? insightDue : 0;
	const hasDebt = balanceRub < 0 || insightDue > 0;

	const formattedBalance =
		balanceRub > 0 ? `+${formatWholeRub(balanceRub)}` : formatWholeRub(balanceRub);
	const formattedDebt = formatWholeRub(debtRub);

	const adminProfile = "administrativeProfile" in patient ? patient.administrativeProfile : undefined;
	const policyNumber =
		adminProfile?.insurancePolicyNumber ||
		("insurancePolicyNumber" in patient && typeof patient.insurancePolicyNumber === "string" ? patient.insurancePolicyNumber : null);

	let insuranceName: string | null = null;
	if (insuranceContracts && insuranceContracts.length > 0) {
		const activeContract = insuranceContracts.find((c) => c.isActive);
		if (activeContract) {
			insuranceName = activeContract.companyName;
		}
	}

	const hasInsurance = Boolean(policyNumber || insuranceName);

	return {
		balanceRub,
		formattedBalance,
		hasDebt,
		debtRub,
		formattedDebt,
		hasInsurance,
		insuranceName,
		policyNumber,
	};
}

/**
 * Resolves active treatment plan, progress, and financial totals for a patient.
 */
export function resolvePatientActiveTreatmentPlan(
	patientId: string | null | undefined,
	treatmentPlanItems?: TreatmentPlanItem[] | null | undefined,
	treatmentPlanScenarios?: TreatmentPlanScenario[] | null | undefined,
): PatientActiveTreatmentPlanSummary {
	if (!patientId || (!treatmentPlanItems && !treatmentPlanScenarios)) {
		return {
			hasActivePlan: false,
			planTitle: null,
			totalCostRub: 0,
			formattedTotalCost: "0 ₽",
			itemsCount: 0,
			completedCount: 0,
			pendingCount: 0,
			progressPercent: 0,
			nextService: null,
		};
	}

	const patientItems = (treatmentPlanItems || []).filter(
		(i) => i.patientId === patientId,
	);
	const patientScenarios = (treatmentPlanScenarios || []).filter(
		(s) => s.patientId === patientId,
	);

	if (patientItems.length === 0 && patientScenarios.length === 0) {
		return {
			hasActivePlan: false,
			planTitle: null,
			totalCostRub: 0,
			formattedTotalCost: "0 ₽",
			itemsCount: 0,
			completedCount: 0,
			pendingCount: 0,
			progressPercent: 0,
			nextService: null,
		};
	}

	const activeScenario = patientScenarios[0] || null;
	const totalCostRub =
		activeScenario && typeof activeScenario.totalRub === "number" && activeScenario.totalRub > 0
			? activeScenario.totalRub
			: patientItems.reduce((acc, it) => {
					const unit = parseTelephonyMoneyRub(it.unitPriceRub, {
						entityId: it.id,
						field: "unitPriceRub",
					});
					const discount = parseTelephonyMoneyRub(it.discountRub, {
						entityId: it.id,
						field: "discountRub",
					});
					const parsedQty = parseStrictFiniteNumber(it.quantity);
					if (parsedQty === null && it.quantity !== null && it.quantity !== undefined) {
						clientLogger.warn("[telephonyCallSessionEngine] Invalid item quantity", {
							entityId: it.id,
							rawValue: it.quantity,
						});
					}
					const qty = parsedQty !== null && parsedQty > 0 ? parsedQty : 1;
					const cost = Math.max(0, (unit - discount) * qty);
					return acc + cost;
				}, 0);

	const completedCount = patientItems.filter((i) => i.status === "completed").length;
	const pendingCount = patientItems.filter(
		(i) => (i.status as string) === "planned" || i.status === "proposed" || i.status === "in_progress" || i.status === "approved",
	).length;
	const totalCount = patientItems.length;
	const progressPercent =
		totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

	const firstPending = patientItems.find(
		(i) => (i.status as string) === "planned" || i.status === "proposed" || i.status === "in_progress" || i.status === "approved",
	);
	const nextService = firstPending ? firstPending.snapshotServiceName : null;

	const formattedTotalCost = formatWholeRub(totalCostRub);

	return {
		hasActivePlan: true,
		planTitle: activeScenario?.title || "Комплексный план лечения",
		totalCostRub,
		formattedTotalCost,
		itemsCount: totalCount,
		completedCount,
		pendingCount,
		progressPercent,
		nextService,
	};
}

/**
 * Builds a composite clinical caller card for an incoming call from phone and patient data.
 */
export function buildTelephonyCallerCard(params: {
	phone: string;
	patient: Patient | null | undefined;
	appointments?: Appointment[] | null | undefined;
	staff?: StaffMember[] | null | undefined;
	insight?: PatientInsight | null | undefined;
	insuranceContracts?: InsuranceContract[] | null | undefined;
	treatmentPlanItems?: TreatmentPlanItem[] | null | undefined;
	treatmentPlanScenarios?: TreatmentPlanScenario[] | null | undefined;
	nowIso?: string | undefined;
	clinicTimezone?: string | undefined;
}): TelephonyCallerCard {
	const {
		phone,
		patient,
		appointments,
		staff,
		insight,
		insuranceContracts,
		treatmentPlanItems,
		treatmentPlanScenarios,
		nowIso = new Date().toISOString(),
		clinicTimezone,
	} = params;

	const patientId = patient?.id ?? null;
	const patientName = patient?.fullName ?? "Неизвестный номер";
	const category = resolvePatientCategory(patient);

	const financial = calculatePatientFinancialStatus(patient, insight, insuranceContracts);
	const lastVisit = resolvePatientLastVisit(patientId, appointments, staff, nowIso, clinicTimezone);
	const upcomingAppointment = resolvePatientUpcomingAppointment(patientId, appointments, staff, nowIso, clinicTimezone);
	const nextVisit = resolvePatientNextVisit(patientId, appointments, staff, nowIso, clinicTimezone);
	const activePlan = resolvePatientActiveTreatmentPlan(patientId, treatmentPlanItems, treatmentPlanScenarios);
	const somaticAlerts = resolvePatientSomaticAlerts(patient, insight);

	return {
		patientId,
		patientName,
		phone,
		category,
		financial,
		lastVisit,
		upcomingAppointment,
		nextVisit,
		activePlan,
		somaticAlerts,
	};
}
