import { useEffect, useState, useMemo, useRef } from "react";
import { generateUuidV7, rublesToKopecks, shiftCalendarDay, type Appointment } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	getClinicDayBoundsUtc,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import type { VisitDiaryEntry043, FdiToothRecord, ToothSurface } from "../../emr";
import type { PaymentMethodTab } from "../../cashbox/cashRegisterSplitsData.js";
import { useVisitCompletion, assembleVisitStoreCompletedServices } from "../useVisitCompletion";
import type { ClinicalEstimateItem } from "../clinicalVisitWorkflow";
import { createVisitAppointmentApi } from "../../../services/visitApi";
import { showToast } from "../../GlobalToast";
import { logger } from "../../../utils/logger";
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
		services: servicesProp,
		totalDueRub: totalDueRubProp,
		patientDepositRub: patientDepositRubProp,
		patientFamilyBalanceRub: patientFamilyBalanceRubProp,
		isPaid: isPaidProp,
		defaultDocsDropupOpen,
		onPaymentSuccess,
	} = props;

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
		return patient ? formatPatientFullName(patient) : "Пациент";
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
			const tzRaw = appLogic?.dashboard?.clinicSettings?.profile?.timezone;
			const tz = typeof tzRaw === "string" && isValidIanaTimeZone(tzRaw.trim()) ? tzRaw.trim() : DEFAULT_CLINIC_TIMEZONE;
			const targetDateYmd = shiftCalendarDay(getClinicTodayYmd(tz), 5);
			const d = new Date(getClinicDayBoundsUtc(targetDateYmd, tz).startUtc.getTime() + 10 * 3_600_000);
			const draft: Appointment = {
				id: `new-stage-${Date.now()}`,
				organizationId: appLogic?.dashboard?.activeVisit?.organizationId || "org-1",
				patientId: patient?.id || "",
				doctorUserId: ((appLogic?.dashboard?.clinicSettings?.staff || []) as Array<{ active?: boolean; role?: string; id?: string }>).find(
					(s) => s.active && (s.role === "doctor" || s.role === "owner"),
				)?.id || "",
				assistantUserId: null,
				chairId: ((appLogic?.dashboard?.clinicSettings?.chairs || []) as Array<{ active?: boolean; id?: string }>).find((c) => c.active)?.id || "",
				startsAt: d.toISOString(),
				endsAt: new Date(d.getTime() + 45 * 60 * 1000).toISOString(),
				status: "planned",
				reason: `Следующий этап лечения: ${diary.diagnosisIcd10 || "Стоматологический приём"}`,
				comment: `Назначено из сводки визита от ${formatInClinicTz(new Date(), tz, "DD.MM.YYYY")}`,
			};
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
		try {
			if (onCompleteVisit) {
				await onCompleteVisit();
			} else {
				const mappedAdditionalServices: readonly ClinicalEstimateItem[] = effectiveChairsideServices.map((s) => ({
					id: s.id || s.serviceId || "proc-1",
					procedureId: s.id || s.serviceId || "proc-1",
					code: s.code || "A16.07.002",
					code804n: s.code || "A16.07.002",
					name: s.name || s.title || "Медицинская услуга",
					category: (s.category || "therapy") as ClinicalEstimateItem["category"],
					priceRub: s.priceRub ?? s.unitPriceRub ?? 0,
					priceKopecks: rublesToKopecks(s.priceRub ?? s.unitPriceRub ?? 0),
					quantity: s.quantity || 1,
					discountPercent: 0,
					totalRub: s.totalRub ?? ((s.priceRub ?? s.unitPriceRub ?? 0) * (s.quantity || 1)),
					totalKopecks: rublesToKopecks(s.totalRub ?? ((s.priceRub ?? s.unitPriceRub ?? 0) * (s.quantity || 1))),
					durationMinutes: 30,
					warrantyMonths: 12,
					lifetimeMonths: 24,
					...(s.toothNumber !== undefined ? { toothNumber: Number(s.toothNumber) || undefined } : {}),
				}));
				await completeVisit({
					additionalServices: mappedAdditionalServices,
				});
			}
			onClose();
		} catch (err) {
			logger.error("[VisitSummaryModal] Ошибка завершения приёма:", err);
		}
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
	};
}

export type VisitSummaryModalState = ReturnType<typeof useVisitSummaryModalState>;
