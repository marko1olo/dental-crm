import { useEffect, useState, useMemo, useRef } from "react";
import {
	generateUuidV7,
	rublesToKopecks,
	shiftCalendarDay,
	wallClockToUtcInTimeZone,
	type Appointment,
	type StaffRole,
} from "@dental/shared";
import {
	formatInClinicTz,
	getClinicDayBoundsUtc,
	getClinicTodayYmd,
} from "@dental/shared/time/clinicTime";
import {
	readActiveBranchTimezoneFromQueryClient,
	resolveEffectiveClinicTimezone,
} from "../../../lib/effectiveClinicTimezone";
import { denteQueryClient } from "../../../lib/queryClient";
import type { VisitDiaryEntry043, FdiToothRecord, ToothSurface } from "../../emr";
import type { PaymentMethodTab } from "../../cashbox/cashRegisterSplitsData.js";
import { useVisitCompletion, assembleVisitStoreCompletedServices } from "../useVisitCompletion";
import type { ClinicalEstimateItem, ProcedureCategory } from "../clinicalVisitWorkflow";
import { createVisitAppointmentApi } from "../../../services/visitApi";
import { showToast } from "../../GlobalToast";
import { logger } from "../../../utils/logger";
import { isPlainRecord, readOptionalStringProp } from "../../../utils/typeGuards";
import { isStaffRole } from "../../../utils/clinicProfileUtils";
import { resolveClinicMode } from "../../../lib/clinicCapabilities";
import { getFilteredAppViews } from "../../../utils/routeUtils";
import { useAppStore } from "../../../store/appStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { useVisitStore } from "../../../store/visitStore";
import {
	formatPatientFullName,
	resolveChairsideServices,
	calculateServicesTotalRub,
	resolveEffectiveTotalDueRub,
	resolveEffectiveDepositRub,
	resolveEffectiveFamilyBalanceRub,
	extractAbnormalTeeth,
} from "./summaryCalculations";
import {
	detectUnbilledConsumables,
	convertUnbilledConsumableToChairsideService,
	type ConsumablesReconciliationResult,
} from "../../odontogram/treatmentEstimatorReconciler";
import type { ChairsideSummaryServiceItem, VisitSummaryModalProps } from "./types";
import type { AppLogicContextType } from "../../../contexts/AppLogicContext";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

const VALID_PROCEDURE_CATEGORIES: readonly ProcedureCategory[] = [
	"anesthesia",
	"therapy",
	"endodontics",
	"surgery",
	"hygiene",
	"orthopedics",
	"diagnostics",
	"isolation",
	"other",
];

function normalizeProcedureCategory(value: unknown): ProcedureCategory {
	if (typeof value === "string") {
		const matched = VALID_PROCEDURE_CATEGORIES.find((cat) => cat === value);
		if (matched) return matched;
	}
	return "therapy";
}

export function mapSummaryServicesToEstimateItems(
	services: readonly ChairsideSummaryServiceItem[],
): readonly ClinicalEstimateItem[] {
	return services.map((s) => {
		const unitPriceRub = s.priceRub ?? s.unitPriceRub ?? s.price ?? 0;
		const qty = typeof s.quantity === "number" && Number.isFinite(s.quantity) && s.quantity > 0 ? s.quantity : 1;
		const lineTotalRub = s.totalRub ?? unitPriceRub * qty;
		const parsedTooth =
			s.toothNumber !== undefined && s.toothNumber !== null
				? Number.parseInt(String(s.toothNumber), 10)
				: Number.NaN;
		const safeTooth = Number.isFinite(parsedTooth) && parsedTooth > 0 ? parsedTooth : undefined;
		const resolvedId = s.id || s.serviceId || generateUuidV7();
		const resolvedCode = (s.code || s.code804n || "").trim();
		return {
			id: resolvedId,
			...(resolvedCode ? { code: resolvedCode } : {}),
			name: s.name || s.title || "Медицинская услуга",
			category: normalizeProcedureCategory(s.category),
			priceRub: unitPriceRub,
			quantity: qty,
			totalRub: lineTotalRub,
			...(safeTooth !== undefined ? { toothNumber: safeTooth } : {}),
		};
	});
}

export function syncAppendedServicesToVisitStore(
	appendedServices: readonly ChairsideSummaryServiceItem[],
): void {
	if (appendedServices.length === 0) return;
	const visitStoreState = useVisitStore.getState();
	const existingKeys = new Set(
		(visitStoreState.completedServices || [])
			.map((item) => item.serviceId || item.name || item.title)
			.filter((val): val is string => typeof val === "string" && val.length > 0),
	);
	for (const added of appendedServices) {
		const dedupKey = added.serviceId || added.id || added.name || added.title || "";
		if (dedupKey && existingKeys.has(dedupKey)) continue;
		const priceRub = added.priceRub ?? added.unitPriceRub ?? added.price ?? 0;
		const qty = typeof added.quantity === "number" && added.quantity > 0 ? added.quantity : 1;
		const parsedTooth =
			added.toothNumber !== undefined && added.toothNumber !== null
				? Number.parseInt(String(added.toothNumber), 10)
				: Number.NaN;
		const resolvedCode = (added.code || added.code804n || "").trim();
		visitStoreState.addCompletedService({
			serviceId: added.serviceId || added.id || generateUuidV7(),
			...(resolvedCode ? { code: resolvedCode, serviceCode: resolvedCode } : {}),
			name: added.name || added.title || "Медицинская услуга",
			title: added.title || added.name || "Медицинская услуга",
			price: priceRub,
			priceRub,
			priceKopecks: rublesToKopecks(priceRub),
			amountKopecks: rublesToKopecks(added.totalRub ?? priceRub * qty),
			quantity: qty,
			...(Number.isFinite(parsedTooth) && parsedTooth > 0 ? { toothNumber: parsedTooth } : {}),
		});
		if (dedupKey) existingKeys.add(dedupKey);
	}
}

export function buildNextStageAppointmentDraft(params: {
	readonly patientId?: string | undefined;
	readonly diagnosisIcd10?: string | undefined;
	readonly appLogic?: AppLogicContextType | Partial<AppLogicContextType> | null | undefined;
}): Appointment {
	const { patientId, diagnosisIcd10, appLogic } = params;
	const storeState = useAppStore.getState();
	const appProfile = appLogic?.dashboard?.clinicSettings?.profile;
	const tz = resolveEffectiveClinicTimezone({
		activeBranchTimezone: readActiveBranchTimezoneFromQueryClient(
			denteQueryClient,
			storeState.activeClinicId,
			appProfile?.organizationId ??
				storeState.dashboard?.clinicSettings?.profile?.organizationId,
		),
		dashboardProfileTimezone:
			appProfile?.timezone ??
			storeState.dashboard?.clinicSettings?.profile?.timezone,
		draftProfileTimezone: storeState.clinicProfileDraft?.timezone,
	});
	const targetDateYmd = shiftCalendarDay(getClinicTodayYmd(tz), 5);
	const d =
		wallClockToUtcInTimeZone(targetDateYmd, 10, 0, tz) ??
		new Date(getClinicDayBoundsUtc(targetDateYmd, tz).startUtc.getTime() + 10 * 3_600_000);

	const dashboardRaw: unknown = appLogic?.dashboard;
	const dashboardRec = isPlainRecord(dashboardRaw) ? dashboardRaw : undefined;
	const activeVisitRaw: unknown = appLogic?.dashboard?.activeVisit;
	const activeVisitRec = isPlainRecord(activeVisitRaw) ? activeVisitRaw : undefined;
	const activeAppointmentRaw: unknown = appLogic?.activeAppointment;
	const activeAppointmentRec = isPlainRecord(activeAppointmentRaw)
		? activeAppointmentRaw
		: isPlainRecord(dashboardRec?.activeAppointment)
			? dashboardRec.activeAppointment
			: undefined;
	const activeDoctorRaw: unknown = appLogic?.activeDoctor;
	const activeDoctorRec = isPlainRecord(activeDoctorRaw)
		? activeDoctorRaw
		: isPlainRecord(dashboardRec?.activeDoctor)
			? dashboardRec.activeDoctor
			: undefined;
	const activeChairRaw: unknown = appLogic?.activeChair;
	const activeChairRec = isPlainRecord(activeChairRaw) ? activeChairRaw : undefined;
	const dashboardOrgRec = isPlainRecord(dashboardRec?.organization)
		? dashboardRec.organization
		: undefined;

	const rawStaff = appLogic?.dashboard?.clinicSettings?.staff;
	const firstActiveDoctor = Array.isArray(rawStaff)
		? rawStaff
				.filter(isPlainRecord)
				.find(
					(s) =>
						s.active === true &&
						(s.role === "doctor" || s.role === "owner") &&
						typeof s.id === "string" &&
						s.id.trim().length > 0,
				)
		: undefined;
	const fallbackDoctorId = readOptionalStringProp(firstActiveDoctor, "id") || "";

	const rawChairs = appLogic?.dashboard?.clinicSettings?.chairs;
	const firstActiveChair = Array.isArray(rawChairs)
		? rawChairs
				.filter(isPlainRecord)
				.find(
					(c) =>
						c.active === true &&
						typeof c.id === "string" &&
						c.id.trim().length > 0,
				)
		: undefined;
	const fallbackChairId = readOptionalStringProp(firstActiveChair, "id") || "";

	const resolvedOrganizationId =
		readOptionalStringProp(activeVisitRec, "organizationId") ||
		readOptionalStringProp(appLogic?.dashboard?.clinicSettings?.profile, "organizationId") ||
		readOptionalStringProp(dashboardOrgRec, "id") ||
		"";

	const resolvedDoctorUserId =
		readOptionalStringProp(activeVisitRec, "doctorId") ||
		readOptionalStringProp(activeVisitRec, "doctorUserId") ||
		readOptionalStringProp(activeAppointmentRec, "doctorUserId") ||
		readOptionalStringProp(activeDoctorRec, "id") ||
		fallbackDoctorId;

	const resolvedChairId =
		readOptionalStringProp(activeAppointmentRec, "chairId") ||
		readOptionalStringProp(activeVisitRec, "chairId") ||
		readOptionalStringProp(activeChairRec, "id") ||
		fallbackChairId;

	return {
		id: `new-stage-${Date.now()}`,
		organizationId: resolvedOrganizationId,
		patientId: patientId || "",
		doctorUserId: resolvedDoctorUserId,
		assistantUserId: null,
		chairId: resolvedChairId,
		startsAt: d.toISOString(),
		endsAt: new Date(d.getTime() + 45 * 60 * 1000).toISOString(),
		status: "planned",
		reason: `Следующий этап лечения: ${diagnosisIcd10 || "Стоматологический приём"}`,
		comment: `Назначено из сводки визита от ${formatInClinicTz(new Date(), tz, "DD.MM.YYYY")}`,
	};
}

export function useVisitSummaryModalState(
	props: VisitSummaryModalProps,
	appLogic?: AppLogicContextType | Partial<AppLogicContextType> | null | undefined,
) {
	const {
		isOpen,
		onClose,
		patient,
		diary,
		doctorName,
		doctorSpecialty,
		teethData = [],
		onScheduleNextVisit,
		onCompleteVisit,
		canUseChairsidePos: canUseChairsidePosProp,
		services: servicesProp,
		totalDueRub: totalDueRubProp,
		patientDepositRub: patientDepositRubProp,
		patientFamilyBalanceRub: patientFamilyBalanceRubProp,
		isPaid: isPaidProp,
		defaultDocsDropupOpen,
		onPaymentSuccess,
	} = props;

	const storeWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const storeDashboardMode = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.mode);
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);

	const effectiveWorkspaceRole: StaffRole =
		(appLogic && "selectedWorkspaceRole" in appLogic && isStaffRole(appLogic.selectedWorkspaceRole)
			? appLogic.selectedWorkspaceRole
			: undefined) ?? storeWorkspaceRole;

	const effectiveClinicMode =
		resolveClinicMode(appLogic?.dashboard?.clinicSettings?.profile?.mode) ??
		resolveClinicMode(storeDashboardMode) ??
		storeClinicMode;

	// Mandate 8n: non-solo doctor in multi-chair/network clinic has 0px POS/cashbox controls.
	const canUseChairsidePos =
		typeof canUseChairsidePosProp === "boolean"
			? canUseChairsidePosProp
			: getFilteredAppViews(effectiveWorkspaceRole, {
					clinicMode: effectiveClinicMode,
				}).includes("finance");

	const inFlightCompleteRef = useRef<Promise<void> | null>(null);

	const [isNextStageModalOpen, setIsNextStageModalOpen] = useState(false);
	const [nextVisitDraft, setNextVisitDraft] = useState<Appointment | null>(null);
	const [zoomImage, setZoomImage] = useState<{
		url: string;
		title?: string;
	} | null>(null);
	const [isProtocolGeneratorOpen, setIsProtocolGeneratorOpen] = useState(false);
	const [synthesizedDiaryPreview, setSynthesizedDiaryPreview] = useState<VisitDiaryEntry043 | null>(null);
	const [isMemoModalOpen, setIsMemoModalOpen] = useState(false);
	const [isDocsDropupOpen, setIsDocsDropupOpen] = useState(Boolean(defaultDocsDropupOpen));
	const docsDropupRef = useRef<HTMLDivElement>(null);

	// Chairside POS state (Mandates 8b, 8d, 8e, 8n)
	const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
	const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<PaymentMethodTab>("sbp_qr");
	const [isVisitPaid, setIsVisitPaid] = useState(Boolean(isPaidProp));
	const [paidAmountRub, setPaidAmountRub] = useState<number>(0);
	const [paidTenderMethod, setPaidTenderMethod] = useState<PaymentMethodTab>("sbp_qr");

	useEffect(() => {
		if (typeof isPaidProp === "boolean") {
			setIsVisitPaid(isPaidProp);
		}
	}, [isPaidProp]);

	const [appendedServices, setAppendedServices] = useState<readonly ChairsideSummaryServiceItem[]>([]);

	const chairsideServices = useMemo(() => {
		const rawStoreServices = assembleVisitStoreCompletedServices();
		const storeServices: readonly ChairsideSummaryServiceItem[] = rawStoreServices.map((s) => ({
			id: s.id,
			serviceId: s.id,
			title: s.name,
			name: s.name,
			priceRub: s.priceRub,
			unitPriceRub: s.priceRub,
			quantity: s.quantity,
			totalRub: s.totalRub,
			...(s.code ? { code: s.code } : {}),
			...(s.toothNumber !== undefined && s.toothNumber !== null ? { toothNumber: s.toothNumber } : {}),
		}));
		const activeVisitServices = (appLogic?.dashboard?.activeVisit as { completedServices?: unknown } | null | undefined)?.completedServices as readonly ChairsideSummaryServiceItem[] | undefined;
		return resolveChairsideServices(servicesProp, storeServices, activeVisitServices, patient?.id);
	}, [servicesProp, patient?.id, appLogic?.dashboard?.activeVisit]);

	const effectiveChairsideServices = useMemo(() => {
		return [...chairsideServices, ...appendedServices];
	}, [chairsideServices, appendedServices]);

	const calculatedServicesTotalRub = useMemo(() => {
		return calculateServicesTotalRub(effectiveChairsideServices);
	}, [effectiveChairsideServices]);

	const protocolSource = useMemo(() => ({
		treatmentDescription: diary?.treatmentDescription,
		procedureProtocol: synthesizedDiaryPreview?.procedureProtocol,
		statusLocalis: diary?.statusLocalis,
		objectiveStatusLocalis: synthesizedDiaryPreview?.objectiveStatusLocalis,
		treatmentPlan: appLogic?.visitNoteForm?.treatmentPlan,
		diagnosis: diary?.diagnosisIcd10,
	}), [
		diary?.treatmentDescription,
		diary?.statusLocalis,
		diary?.diagnosisIcd10,
		synthesizedDiaryPreview?.procedureProtocol,
		synthesizedDiaryPreview?.objectiveStatusLocalis,
		appLogic?.visitNoteForm?.treatmentPlan,
	]);

	const consumablesReconciliation = useMemo(() => {
		const dashboardCandidate = appLogic && "dashboard" in appLogic ? appLogic.dashboard : null;
		const clinicSettingsUnknown =
			dashboardCandidate && typeof dashboardCandidate === "object" && "clinicSettings" in dashboardCandidate
				? (dashboardCandidate as { clinicSettings?: unknown }).clinicSettings
				: null;
		const priceListCandidate =
			clinicSettingsUnknown && typeof clinicSettingsUnknown === "object" && "priceList" in clinicSettingsUnknown
				? (clinicSettingsUnknown as { priceList?: unknown }).priceList
				: undefined;
		const catalogCandidate =
			dashboardCandidate &&
			typeof dashboardCandidate === "object" &&
			"serviceCatalog" in dashboardCandidate &&
			Array.isArray((dashboardCandidate as { serviceCatalog?: unknown }).serviceCatalog)
				? (dashboardCandidate as { serviceCatalog: unknown[] }).serviceCatalog
				: undefined;
		const catalog =
			catalogCandidate ||
			(Array.isArray(priceListCandidate) ? priceListCandidate : undefined) ||
			[];
		return detectUnbilledConsumables(protocolSource, effectiveChairsideServices, catalog);
	}, [protocolSource, effectiveChairsideServices, appLogic]);

	const handleAddAllUnbilledToBill = () => {
		if (!consumablesReconciliation.hasUnbilled) return;
		const newServices = consumablesReconciliation.unbilledItems.map(
			convertUnbilledConsumableToChairsideService,
		) as ChairsideSummaryServiceItem[];
		setAppendedServices((prev) => [...prev, ...newServices]);
		showToast(
			`В счёт добавлено: ${consumablesReconciliation.detectedMarkers.join(", ")} (+${consumablesReconciliation.totalUnbilledRub.toLocaleString("ru-RU")} ₽)`,
			"success",
			3500,
		);
	};

	const effectiveTotalDueRub = useMemo(() => {
		const baseDue = resolveEffectiveTotalDueRub(totalDueRubProp, calculateServicesTotalRub(chairsideServices), patient?.id);
		const addedRub = calculateServicesTotalRub(appendedServices);
		return baseDue + addedRub;
	}, [totalDueRubProp, chairsideServices, appendedServices, patient?.id]);

	const effectiveDepositRub = useMemo(() => {
		return resolveEffectiveDepositRub(
			patientDepositRubProp,
			patient,
			(appLogic?.activePatient as { balanceRub?: number } | null | undefined)?.balanceRub,
		);
	}, [patientDepositRubProp, patient, appLogic?.activePatient]);

	const effectiveFamilyBalanceRub = useMemo(() => {
		return resolveEffectiveFamilyBalanceRub(patientFamilyBalanceRubProp, patient);
	}, [patientFamilyBalanceRubProp, patient]);

	const handleOpenPaymentModal = (method: PaymentMethodTab = "sbp_qr") => {
		setSelectedPaymentMethod(method);
		setIsPaymentModalOpen(true);
	};

	const mappedOdontogramTeeth = useMemo<FdiToothRecord[]>(() => {
		return (teethData ?? []).map((t) => ({
			toothNumber: t.toothNumber,
			statusCode: (t.state as FdiToothRecord["statusCode"]) || "healthy",
			surfaces: (t.surfaces as ToothSurface[]) || [],
			mobility: "none",
			furcationInvolvement: "none",
		}));
	}, [teethData]);

	useEffect(() => {
		if (!isOpen) return;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				if (zoomImage) {
					setZoomImage(null);
				} else if (isDocsDropupOpen) {
					setIsDocsDropupOpen(false);
				} else {
					onClose();
				}
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [isOpen, onClose, zoomImage, isDocsDropupOpen]);

	useEffect(() => {
		if (!isDocsDropupOpen) return;
		const handlePointerDown = (e: MouseEvent | TouchEvent) => {
			if (docsDropupRef.current && !docsDropupRef.current.contains(e.target as Node)) {
				setIsDocsDropupOpen(false);
			}
		};
		document.addEventListener("mousedown", handlePointerDown);
		document.addEventListener("touchstart", handlePointerDown);
		return () => {
			document.removeEventListener("mousedown", handlePointerDown);
			document.removeEventListener("touchstart", handlePointerDown);
		};
	}, [isDocsDropupOpen]);

	const formattedPatientName = useMemo(() => {
		return patient ? formatPatientFullName(patient) : "";
	}, [patient]);

	const { completeVisit, isCompleting } = useVisitCompletion({
		visitId: (appLogic?.activeVisitId as string | null | undefined) ?? (appLogic?.dashboard?.activeVisit?.id ?? null),
		patientId: patient?.id,
		patientName: formattedPatientName,
		patientPhone: patient?.phone || "",
		doctorName: doctorName || appLogic?.activeDoctor?.fullName,
		doctorSpecialty: doctorSpecialty || appLogic?.activeDoctor?.specialties?.[0],
		diary,
		completedPlanItems: appLogic?.activeTreatmentPlanItems || [],
	});

	const patientName = formatPatientFullName(patient);
	const patientBirth =
		typeof patient?.birthDate === "string" && patient.birthDate
			? patient.birthDate
			: typeof patient?.dateOfBirth === "string" && patient.dateOfBirth
				? patient.dateOfBirth
				: "";
	const patientCard =
		typeof patient?.cardNumber === "string" && patient.cardNumber
			? patient.cardNumber
			: typeof patient?.medicalCardNumber === "string" &&
					patient.medicalCardNumber
				? patient.medicalCardNumber
				: typeof patient?.chartNumber === "string" && patient.chartNumber
					? patient.chartNumber
					: "";

	const patientPassport =
		(typeof patient?.administrativeProfile?.identityDocument === "string" &&
			patient.administrativeProfile?.identityDocument?.trim()) ||
		(typeof patient?.passport === "string" && patient.passport.trim()) ||
		(typeof patient?.identityDocument === "string" &&
			patient.identityDocument.trim()) ||
		"";

	const patientOms =
		(typeof patient?.administrativeProfile?.omsPolis === "string" &&
			patient.administrativeProfile?.omsPolis?.trim()) ||
		(typeof patient?.administrativeProfile?.insurancePolicyNumber === "string" &&
			patient.administrativeProfile?.insurancePolicyNumber?.trim()) ||
		(typeof patient?.omsPolis === "string" && patient.omsPolis.trim()) ||
		(typeof patient?.insurancePolicyNumber === "string" &&
			patient.insurancePolicyNumber.trim()) ||
		"";

	const patientSnils =
		(typeof patient?.administrativeProfile?.snils === "string" &&
			patient.administrativeProfile?.snils?.trim()) ||
		(typeof patient?.snils === "string" && patient.snils.trim()) ||
		"";

	const abnormalTeeth = extractAbnormalTeeth(teethData);

	const handleScheduleNextStage = () => {
		if (onScheduleNextVisit) {
			onClose();
			onScheduleNextVisit();
		} else {
			const draft = buildNextStageAppointmentDraft({
				patientId: patient?.id,
				diagnosisIcd10: diary.diagnosisIcd10,
				appLogic,
			});
			setNextVisitDraft(draft);
			setIsNextStageModalOpen(true);
		}
	};

	const handleSaveNextStageAppointment = async (_appointmentId: string, draft: Partial<Appointment>) => {
		try {
			const customHeaders = appLogic?.auth?.scheduleMutationHeaders
				? appLogic.auth.scheduleMutationHeaders({ "Content-Type": "application/json" })
				: undefined;
			const created = await createVisitAppointmentApi(
				{
					patientId: draft.patientId,
					doctorUserId: draft.doctorUserId,
					assistantUserId: draft.assistantUserId,
					chairId: draft.chairId,
					startsAt: draft.startsAt,
					endsAt: draft.endsAt,
					status: draft.status,
					reason: draft.reason,
					comment: draft.comment,
					clientMutationId: generateUuidV7(),
				},
				customHeaders ? { headers: customHeaders } : undefined,
			);
			const nextDash =
				created && typeof created === "object" && "dashboard" in created
					? (created as { dashboard?: Parameters<NonNullable<AppLogicContextType["setDashboard"]>>[0] }).dashboard
					: undefined;
			if (appLogic?.setDashboard && nextDash) appLogic.setDashboard(nextDash);
			showToast("Пациент записан на следующий этап", "success", 4000);
			setIsNextStageModalOpen(false);
			return true;
		} catch (err) {
			logger.error("[VisitSummaryModal] Ошибка сохранения записи на прием:", err);
			showToast("Не удалось записать пациента на прием", "error");
			return false;
		}
	};

	const handlePaymentSuccessCallback = (paymentData: unknown) => {
		setIsPaymentModalOpen(false);
		setIsVisitPaid(true);
		setPaidAmountRub(effectiveTotalDueRub);
		setPaidTenderMethod(selectedPaymentMethod);
		showToast(
			`Оплата ${effectiveTotalDueRub.toLocaleString("ru-RU")} ₽ принята, чек выдан`,
			"success",
			4000,
		);
		onPaymentSuccess?.(paymentData);
		if (typeof window !== "undefined") {
			emitClinicEvent("payment:completed", {
						visitId: appLogic?.activeVisitId,
						patientId: patient?.id,
						amountRub: effectiveTotalDueRub,
						method: selectedPaymentMethod,
						paymentData,
					});
			emitClinicEvent("treatment-plan:reload", {
						patientId: patient?.id,
						visitId: appLogic?.activeVisitId,
						amountRub: effectiveTotalDueRub,
					});
		}
	};

	const handleCompleteVisitAction = async () => {
		if (inFlightCompleteRef.current) {
			return inFlightCompleteRef.current;
		}
		const run = (async () => {
			try {
				const mappedAdditionalServices = mapSummaryServicesToEstimateItems(effectiveChairsideServices);

				if (onCompleteVisit) {
					syncAppendedServicesToVisitStore(appendedServices);
					await onCompleteVisit({
						services: effectiveChairsideServices,
						additionalServices: mappedAdditionalServices,
						appendedServices,
						totalDueRub: effectiveTotalDueRub,
					});
				} else {
					await completeVisit({
						additionalServices: mappedAdditionalServices,
					});
				}
				onClose();
			} catch (err) {
				logger.error("[VisitSummaryModal] Ошибка завершения приёма:", err);
				showToast(
					"Не удалось завершить приём. Проверьте связь и попробуйте ещё раз.",
					"error",
					5000,
				);
			} finally {
				inFlightCompleteRef.current = null;
			}
		})();
		inFlightCompleteRef.current = run;
		return run;
	};

	return {
		isNextStageModalOpen,
		setIsNextStageModalOpen,
		nextVisitDraft,
		zoomImage,
		setZoomImage,
		isProtocolGeneratorOpen,
		setIsProtocolGeneratorOpen,
		synthesizedDiaryPreview,
		setSynthesizedDiaryPreview,
		isMemoModalOpen,
		setIsMemoModalOpen,
		isDocsDropupOpen,
		setIsDocsDropupOpen,
		docsDropupRef,
		isPaymentModalOpen,
		setIsPaymentModalOpen,
		selectedPaymentMethod,
		isVisitPaid,
		paidAmountRub,
		paidTenderMethod,
		effectiveTotalDueRub,
		effectiveDepositRub,
		effectiveFamilyBalanceRub,
		mappedOdontogramTeeth,
		patientName,
		patientBirth,
		patientCard,
		patientPassport,
		patientOms,
		patientSnils,
		doctorSpecialty,
		abnormalTeeth,
		isCompleting,
		handleOpenPaymentModal,
		handleScheduleNextStage,
		handleSaveNextStageAppointment,
		handlePaymentSuccessCallback,
		handleCompleteVisitAction,
		consumablesReconciliation,
		handleAddAllUnbilledToBill,
		appendedServices,
		effectiveChairsideServices,
		canUseChairsidePos,
	};
}

export type VisitSummaryModalState = ReturnType<typeof useVisitSummaryModalState>;
