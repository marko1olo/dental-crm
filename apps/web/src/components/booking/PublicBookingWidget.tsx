import React, { useEffect, useRef } from "react";
import { AuthArtBackground } from "../auth/AuthArtBackground";
import "./bookingWidget.css";
import { observeEmbedFrameHeight } from "./engine/bookingEmbedDispatchUtils";
import {
	BookingHeaderStep,
	BookingMainFlow,
	BookingSuccessConfirmation,
	usePublicBookingState,
	type PublicBookingWidgetProps,
} from "./publicWidget";

// Re-export contracts & sub-components per Mandate 8s & 8za (Canonical SSOT)
export * from "./bookingUtils";
export * from "./publicWidget";
export type { BookingDoctorData, BookingSlotItem, CalendarDayItem } from "./publicWidget";
export { BookingHeader } from "./BookingHeader";
export { BookingDoctorsSection } from "./BookingDoctorsSection";
export { BookingContactsSection } from "./BookingContactsSection";
export { BookingSlotsSection } from "./BookingSlotsSection";
export { BookingDoctorCard, BookingAnyDoctorCard } from "./BookingDoctorCard";
export { BookingSlotPicker } from "./BookingSlotPicker";
export { BookingSlotGrid } from "./BookingSlotGrid";
export { BookingSlotButton } from "./BookingSlotButton";
export { BookingSlotsErrorFallback } from "./BookingSlotsErrorFallback";
export { BookingConfirmationView } from "./BookingConfirmationView";
export { BookingCategoriesSection, CANONICAL_BOOKING_CATEGORIES } from "./BookingCategoriesSection";
export type { BookingCategoryOption } from "./BookingCategoriesSection";
export type {
	BookingStep,
	VerificationMethod,
	BookingDoctor,
	BookingSlot,
	BookingContacts,
	BookingReceiptData,
	CalendarExportPayload,
} from "./publicBookingEngine";
export {
	DEFAULT_DOCTORS_LIST,
	SERVICE_CATEGORIES,
	normalizePhoneDigits,
	formatPhoneRu,
	isValidRuPhone,
	isValidPatientName,
	isClinicNightTime,
	groupSlotsByDayPeriod,
	detectTelegramWebApp,
	dispatchBookingCompletedMessage,
	sendOtpVerificationRequest,
	toLocalDateString,
} from "./publicBookingEngine";

export const PublicBookingWidget: React.FC<PublicBookingWidgetProps> = (props) => {
	const state = usePublicBookingState(props);
	const widgetRootRef = useRef<HTMLDivElement | null>(null);
	const {
		compact = false,
		artBackground = false,
		className = "",
		theme = "auto",
		clinicName,
		title,
		subtitle,
	} = props;

	useEffect(() => {
		if (state.effectiveEmbedMode !== "iframe" || !widgetRootRef.current) {
			return;
		}
		return observeEmbedFrameHeight({ element: widgetRootRef.current });
	}, [state.effectiveEmbedMode]);

	const activeHeaderStep: 1 | 2 | 3 =
		state.step >= 4 ? 3 : state.step >= 3 ? 2 : 1;

	return (
		<div
			ref={widgetRootRef}
			className={`dente-booking-widget ${compact ? "compact-mode" : ""} ${artBackground ? "dbw-with-art-bg" : ""} ${className}`}
			data-theme={theme}
			data-embed={state.effectiveEmbedMode}
			data-art-bg={artBackground ? "true" : undefined}
			id={`dente-booking-${state.widgetInstanceId}`}
		>
			{artBackground && <AuthArtBackground settings={{ pack: "dental-epic" }} />}
			<BookingHeaderStep
				clinicName={clinicName}
				title={title}
				subtitle={subtitle}
				isTelegramContext={state.isTelegramContext}
				activeStep={activeHeaderStep}
				hasDoctors={state.activeDoctors.length > 0}
			/>

			<div className="dbw-body">
				{state.step !== 5 && !state.confirmationData ? (
					<BookingMainFlow state={state} />
				) : (
					<BookingSuccessConfirmation
						confirmationData={state.confirmationData}
						selectedDate={state.selectedDate}
						selectedSlot={state.selectedSlot}
						selectedDoctor={state.selectedDoctor}
						selectedBranch={state.selectedBranch}
						patientName={state.patientName}
						patientPhone={state.patientPhone}
						onReset={state.handleResetBooking}
						artBackground={artBackground}
						theme={theme}
						clinicTimezone={state.clinicTimezone}
						countryCode={state.countryCode}
					/>
				)}
			</div>
		</div>
	);
};

export const PublicBookingWidgetSSOT = PublicBookingWidget;
export const PublicOnlineBookingWidget = PublicBookingWidget;
export default PublicBookingWidget;
