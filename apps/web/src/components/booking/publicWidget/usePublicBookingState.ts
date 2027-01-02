import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { isBookingCategoryAllowed } from "@dental/shared";
import { CANONICAL_BOOKING_CATEGORIES } from "../presets/bookingCategoryPresets";
import { DEFAULT_DOCTORS_LIST } from "../publicBookingEngine";
import { useBookingAvailability } from "../useBookingAvailability";
import { DEFAULT_BRANCHES, DEFAULT_DOCTORS, DEFAULT_SERVICE_CATEGORIES, generateBookingReference, isValidRussianPhone } from "../bookingUtils";
import { useBookingCalendarNavigation } from "../hooks/useBookingCalendarNavigation";
import { useBookingTelegramContext } from "../hooks/useBookingTelegramContext";
import { useBookingFormState } from "../hooks/useBookingFormState";
import { useBookingSmsState } from "../hooks/useBookingSmsState";
import {
	BookingSlotConflictError,
	submitBookingRequest,
	submitWaitlistRequest,
} from "../engine/bookingSubmissionEngine";
import type { BookingSlotItem } from "../contracts/bookingContracts";
import { validatePublicBookingForm } from "../engine/bookingWorkflowHelpers";
import type { BookingCategoryOption, BookingConfirmationData, BookingDoctorData, ClinicBranch } from "../contracts/bookingContracts";
import type { PublicBookingWidgetProps } from "./types";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { resolveEmbedParentOrigin } from "../engine/bookingEmbedDispatchUtils";
import { clientLogger } from "../../../services/logging/clientLogger";

function notifyParentBookingSuccess(finalData: BookingConfirmationData): void {
	if (typeof window === "undefined" || !window.parent || window.parent === window) {
		return;
	}
	const targetOrigin = resolveEmbedParentOrigin();
	if (!targetOrigin) {
		clientLogger.warn(
			"[usePublicBookingState] Skipping DENTE_BOOKING_SUCCESS postMessage: verified parent origin is unavailable",
		);
		return;
	}
	window.parent.postMessage({ type: "DENTE_BOOKING_SUCCESS", booking: finalData }, targetOrigin);
}

export function usePublicBookingState(props: PublicBookingWidgetProps) {
	const { organizationId = null, clinicTimezone, countryCode = null, embedMode, customBranches = DEFAULT_BRANCHES, customDoctors = DEFAULT_DOCTORS, initialStep = 1, initialBranchId, initialCategoryId, initialDoctorId, onSuccess, onStepChange, showToast, apiBaseUrl = "/api/public/booking", requireSmsVerification = false, showDoctorExperience = true, showDoctorPhoto = true, allowedServicesMode, bookingHorizonDays, honeypotSpamShield = true, initialPatientName, initialPatientPhone, initialComment, patientId } = props;
	const widgetInstanceId = useId();
	const [step, setStep] = useState<number>(initialStep);
	const [websiteHoneypot, setWebsiteHoneypot] = useState("");
	const [isWaitlistMode, setIsWaitlistMode] = useState(false);
	const [hasUserSelectedSlot, setHasUserSelectedSlot] = useState(false);
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [submitError, setSubmitError] = useState<string | null>(null);
	const [alternativeSlots, setAlternativeSlots] = useState<BookingSlotItem[]>([]);
	const [confirmationData, setConfirmationData] = useState<BookingConfirmationData | null>(null);

	const cal = useBookingCalendarNavigation(undefined, clinicTimezone);
	const [selectedDoctorId, setSelectedDoctorId] = useState<string | null>(() => {
		if (initialDoctorId) return initialDoctorId;
		return customDoctors?.length === 1 && customDoctors[0] ? customDoctors[0].id : null;
	});
	const avail = useBookingAvailability({
		organizationId,
		countryCode,
		apiBaseUrl,
		selectedDate: cal.selectedDate,
		selectedDoctorId,
		onAutoSelectInitialDate: cal.setSelectedDate,
	});
	const effectiveOrgId = avail.effectiveOrgId ?? organizationId ?? null;
	const effectiveCountryCode = countryCode ?? avail.resolvedCountryCode ?? null;
	const form = useBookingFormState(initialPatientName, initialPatientPhone, initialComment, effectiveCountryCode);
	const tg = useBookingTelegramContext(embedMode, form.patientName, form.setPatientName, form.patientPhone, form.setPatientPhone, showToast, effectiveCountryCode);
	const sms = useBookingSmsState(effectiveOrgId, apiBaseUrl, form.patientPhone, requireSmsVerification, showToast, effectiveCountryCode);
	const allowedCategories = useMemo(() => {
		if (!allowedServicesMode) return CANONICAL_BOOKING_CATEGORIES;
		const filtered = CANONICAL_BOOKING_CATEGORIES.filter((cat) =>
			isBookingCategoryAllowed(cat.id, allowedServicesMode),
		);
		return filtered.length > 0 ? filtered : CANONICAL_BOOKING_CATEGORIES;
	}, [allowedServicesMode]);

	const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(() => {
		if (initialCategoryId) return initialCategoryId;
		return allowedServicesMode === "consultations_only" ? "consultation" : "therapy";
	});

	const preferredDefaultCategory = useMemo(() => {
		if (allowedServicesMode === "consultations_only") {
			return allowedCategories.find((c) => c.id === "consultation") ?? allowedCategories[0];
		}
		return allowedCategories.find((c) => c.id === "therapy") ?? allowedCategories[0];
	}, [allowedCategories, allowedServicesMode]);

	useEffect(() => {
		if (selectedCategoryId && allowedCategories.some((c) => c.id === selectedCategoryId)) {
			return;
		}
		if (preferredDefaultCategory) {
			setSelectedCategoryId(preferredDefaultCategory.id);
		}
	}, [allowedCategories, preferredDefaultCategory, selectedCategoryId]);

	const selectedCategory: BookingCategoryOption = useMemo(() => {
		const fallbackCategory: BookingCategoryOption = {
			id: "therapy",
			title: "Консультация",
			subtitle: "Первичный осмотр врача",
			durationMinutes: 30,
			priceLabel: "",
			iconName: "Stethoscope",
		};
		return (
			allowedCategories.find((c) => c.id === selectedCategoryId) ??
			preferredDefaultCategory ??
			fallbackCategory
		);
	}, [allowedCategories, preferredDefaultCategory, selectedCategoryId]);

	const activeDoctors: BookingDoctorData[] = useMemo(() => {
		if (customDoctors && customDoctors.length > 0) {
			return customDoctors.map((doc: BookingDoctorData) => ({
				...doc,
				categoryIds: doc.categoryIds ?? ["all"],
				experienceYears: doc.experienceYears ?? 0,
				rating: doc.rating ?? 0,
				reviewsCount: doc.reviewsCount ?? 0,
			}));
		}
		if (avail.loadedDoctors && avail.loadedDoctors.length > 0) return avail.loadedDoctors;
		return DEFAULT_DOCTORS_LIST.map((doc) => ({
			...doc,
			categoryIds: doc.categoryIds ?? ["all"],
			experienceYears: doc.experienceYears ?? 0,
			rating: doc.rating ?? 0,
			reviewsCount: doc.reviewsCount ?? 0,
		}));
	}, [customDoctors, avail.loadedDoctors]);

	const isSoloDoctor = activeDoctors.length === 1;
	useEffect(() => { if (activeDoctors.length === 1 && activeDoctors[0]) setSelectedDoctorId(activeDoctors[0].id); }, [activeDoctors]);

	const selectedDoctor: BookingDoctorData | null = useMemo(() => {
		if (selectedDoctorId) {
			const found = activeDoctors.find((d) => d.id === selectedDoctorId);
			if (found) return found;
		}
		// При selectedDoctorId === null («Любой врач») подставляем свободного доктора для выбранного слота
		const slotDoctorIds = avail.selectedSlot?.availableDoctorIds;
		if (slotDoctorIds && slotDoctorIds.length > 0) {
			const freeDoctor = activeDoctors.find((d) => slotDoctorIds.includes(d.id));
			if (freeDoctor) return freeDoctor;
		}
		if (activeDoctors.length > 0 && activeDoctors[0]) {
			return activeDoctors[0];
		}
		return null;
	}, [activeDoctors, selectedDoctorId, avail.selectedSlot]);
	const selectedBranch: ClinicBranch = useMemo(() => (customBranches.length > 0 && ((initialBranchId && customBranches.find((b) => b.id === initialBranchId)) || customBranches[0])) || { id: "main-branch", name: props.clinicName?.trim() || "", address: "", phone: "", workHours: "", isMain: true }, [customBranches, initialBranchId, props.clinicName]);

	const handleStepChange = useCallback((newStep: number) => { setStep(newStep); onStepChange?.(newStep); }, [onStepChange]);

	const handleJoinWaitlist = useCallback(() => {
		setIsWaitlistMode(true);
		handleStepChange(4);
	}, [handleStepChange]);

	const handleFinalSubmit = async (e?: React.FormEvent) => {
		e?.preventDefault?.();
		if (isSubmitting) return;
		const validation = validatePublicBookingForm({
			patientName: form.patientName,
			patientPhone: form.patientPhone,
			hasAgreedToPrivacy: form.hasAgreedToPrivacy,
			countryCode: effectiveCountryCode,
		});
		if (!validation.ok) {
			setSubmitError(validation.message);
			showToast?.(validation.message, "warning");
			return;
		}
		if (sms.showSmsVerification && !sms.isSmsVerified && !sms.isSmsFallbackActive) { sms.setIsSmsFallbackActive(true); showToast?.("Заявка оформлена как предварительная бронь. Администратор свяжется с вами для подтверждения.", "info"); }

		const isPreBookingMode = Boolean(sms.isSmsFallbackActive || (sms.showSmsVerification && !sms.isSmsVerified));

		// DEF-PB-03: Лист ожидания без требования свободного слота
		if (isWaitlistMode || (!avail.selectedSlot && avail.slots.length === 0)) {
			setIsSubmitting(true);
			setSubmitError(null);
			try {
				const refNumber = generateBookingReference(clinicTimezone);
				const finalData = await submitWaitlistRequest({
					organizationId: effectiveOrgId,
					apiBaseUrl,
					patientName: form.patientName,
					patientPhone: form.patientPhone,
					patientComment: form.patientComment.trim(),
					patientId,
					selectedDate: cal.selectedDate,
					selectedDoctor,
					selectedBranch,
					referenceNumber: refNumber,
					hasAgreedToPrivacy: form.hasAgreedToPrivacy,
					clinicTimezone,
					...(websiteHoneypot ? { website: websiteHoneypot } : {}),
				});
				setConfirmationData(finalData);
				setIsSubmitting(false);
				if (typeof window !== "undefined") {
					emitClinicEvent("schedule:booking-completed", finalData);
					emitClinicEvent("schedule:refresh");
					notifyParentBookingSuccess(finalData);
				}
				handleStepChange(5);
				onSuccess?.(finalData);
				showToast?.("Заявка в лист ожидания принята — администратор свяжется с вами.", "success");
				return;
			} catch (err: unknown) {
				const message = err instanceof Error ? err.message : "Сбой связи с сервером клиники";
				setSubmitError(message);
				setIsSubmitting(false);
				return;
			}
		}

		const activeSlot = avail.selectedSlot || avail.slots[0] || null;
		if (!activeSlot) {
			setSubmitError("На выбранную дату нет свободных окон для записи. Пожалуйста, выберите другой день или оставьте заявку в лист ожидания.");
			showToast?.("На выбранную дату нет свободных окон для записи. Пожалуйста, выберите другой день или оставьте заявку в лист ожидания.", "warning");
			return;
		}
		if (!avail.selectedSlot && activeSlot) avail.setSelectedSlot(activeSlot);
		if (!selectedDoctor || !selectedDoctor.id) {
			setSubmitError("Не удалось определить врача для записи. Пожалуйста, обратитесь в клинику по телефону.");
			showToast?.("Не удалось определить врача для записи", "warning");
			return;
		}

		setIsSubmitting(true);
		setSubmitError(null);
		setAlternativeSlots([]);
		try {
			const refNumber = generateBookingReference(clinicTimezone);
			const proofToken = sms.bookingOtpProofToken?.trim() || undefined;
			const finalData = await submitBookingRequest({
				organizationId: effectiveOrgId,
				apiBaseUrl,
				patientName: form.patientName,
				patientPhone: form.patientPhone,
				patientComment: [form.patientComment.trim(), isPreBookingMode ? "[Предварительная бронь без СМС / Звонок администратора]" : ""].filter(Boolean).join(" "),
				patientId,
				selectedDate: cal.selectedDate,
				selectedSlot: activeSlot,
				selectedDoctor,
				selectedBranch,
				bookingStatus: isPreBookingMode ? "unconfirmed" : "confirmed",
				isPreBookingMode,
				referenceNumber: refNumber,
				...(proofToken
					? { bookingOtpProofToken: proofToken }
					: sms.enteredSmsCode.trim()
						? { verificationCode: sms.enteredSmsCode.trim() }
						: {}),
				hasAgreedToPrivacy: form.hasAgreedToPrivacy,
				serviceCategory: selectedCategory.id,
				...(websiteHoneypot ? { website: websiteHoneypot } : {}),
			});
			setConfirmationData(finalData);
			setAlternativeSlots([]);
			setIsSubmitting(false);
			if (typeof window !== "undefined") {
				emitClinicEvent("schedule:booking-completed", finalData);
				emitClinicEvent("schedule:refresh");
				notifyParentBookingSuccess(finalData);
			}
			handleStepChange(5);
			onSuccess?.(finalData);
		} catch (err: unknown) {
			if (err instanceof BookingSlotConflictError && err.nearestAlternativeSlots.length > 0) {
				setAlternativeSlots(err.nearestAlternativeSlots);
			}
			const message = err instanceof Error ? err.message : "Сбой связи с сервером клиники";
			setSubmitError(message);
			setIsSubmitting(false);
		}
	};

	const handleResetBooking = () => {
		setStep(1);
		setIsWaitlistMode(false);
		setHasUserSelectedSlot(false);
		avail.setSelectedSlot(null);
		form.setPatientName("");
		form.setPatientPhone("");
		form.setPatientComment("");
		sms.setSmsCodeSent(false);
		sms.setIsSmsVerified(false);
		sms.setBookingOtpProofToken(null);
		sms.setIsSmsFallbackActive(false);
		sms.setEnteredSmsCode("");
		setAlternativeSlots([]);
		setConfirmationData(null);
		setWebsiteHoneypot("");
		handleStepChange(1);
	};

	return { widgetInstanceId, clinicTimezone, countryCode: effectiveCountryCode, step, setStep, isWaitlistMode, setIsWaitlistMode, hasUserSelectedSlot, setHasUserSelectedSlot, handleJoinWaitlist, isTelegramContext: tg.isTelegramContext, effectiveEmbedMode: tg.effectiveEmbedMode, handleTelegramShareContact: tg.handleTelegramShareContact, selectedDate: cal.selectedDate, setSelectedDate: cal.setSelectedDate, calendarMonth: cal.calendarMonth, calendarDays: cal.calendarDays, monthLabel: cal.monthLabel, handlePrevMonth: cal.handlePrevMonth, handleNextMonth: cal.handleNextMonth, selectedCategoryId, setSelectedCategoryId, selectedCategory, allowedCategories, activeDoctors, isSoloDoctor, selectedDoctorId, setSelectedDoctorId, selectedDoctor, selectedBranch, patientName: form.patientName, setPatientName: form.setPatientName, patientPhone: form.patientPhone, setPatientPhone: form.setPatientPhone, handlePhoneChange: form.handlePhoneChange, patientComment: form.patientComment, setPatientComment: form.setPatientComment, hasAgreedToPrivacy: form.hasAgreedToPrivacy, setHasAgreedToPrivacy: form.setHasAgreedToPrivacy, showDoctorExperience, showDoctorPhoto, bookingHorizonDays, honeypotSpamShield, websiteHoneypot, setWebsiteHoneypot, ...sms, ...avail, isSubmitting, submitError, setSubmitError, alternativeSlots, setAlternativeSlots, confirmationData, handleStepChange, handleFinalSubmit, handleResetBooking };
}
