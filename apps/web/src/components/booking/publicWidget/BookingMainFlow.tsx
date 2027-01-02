import type React from "react";
import { showToast } from "../../GlobalToast";
import { scrollIntoLocalOrWindow } from "../../../utils/scrollIntoLocalOrWindow";
import { advanceFromBookingSlotsStep } from "../engine/bookingWorkflowHelpers";
import { BookingDateTimeStep } from "./BookingDateTimeStep";
import { BookingFloatingBottomBar } from "./BookingFloatingBottomBar";
import { BookingPatientFormStep } from "./BookingPatientFormStep";
import { BookingSpecialistStep } from "./BookingSpecialistStep";
import type { usePublicBookingState } from "./usePublicBookingState";

export interface BookingMainFlowProps {
	state: ReturnType<typeof usePublicBookingState>;
}

export const BookingMainFlow: React.FC<BookingMainFlowProps> = ({ state }) => {
	return (
		<div className="dbw-streamlined-flow">
			<BookingSpecialistStep
				selectedCategoryId={state.selectedCategory.id}
				onSelectCategory={(cat) => state.setSelectedCategoryId(cat.id)}
				allowedCategories={state.allowedCategories}
				isSoloDoctor={state.isSoloDoctor}
				selectedDoctor={state.selectedDoctor}
				activeDoctors={state.activeDoctors}
				selectedDoctorId={state.selectedDoctorId}
				onSelectDoctorId={state.setSelectedDoctorId}
				clinicPhone={state.selectedBranch?.phone || undefined}
				countryCode={state.countryCode}
				showDoctorExperience={state.showDoctorExperience}
				showDoctorPhoto={state.showDoctorPhoto}
				doctorsLoading={state.doctorsLoading}
				doctorsError={state.doctorsError}
				onRetryDoctors={state.reloadDoctors}
			/>

			<BookingDateTimeStep
				selectedDate={state.selectedDate}
				onSelectDate={(date) => {
					state.setSelectedDate(date);
					state.setSelectedSlot(null);
					state.setHasUserSelectedSlot(false);
					state.setSlotError(null);
					state.handleStepChange(3);
				}}
				calendarMonth={state.calendarMonth}
				onPrevMonth={state.handlePrevMonth}
				onNextMonth={state.handleNextMonth}
				calendarDays={state.calendarDays}
				monthLabel={state.monthLabel}
				slots={state.slots}
				selectedSlot={state.selectedSlot}
				onSelectSlot={(slot) => {
					state.setSelectedSlot(slot);
					state.setHasUserSelectedSlot(true);
					state.setSlotError(null);
					state.handleStepChange(4);
				}}
				slotsLoading={state.slotsLoading}
				slotError={state.slotError}
				closedDayMessage={state.closedDayMessage}
				nextOpenDate={state.nextOpenDate}
				clinicPhone={state.selectedBranch?.phone || undefined}
				countryCode={state.countryCode}
				onRetry={state.refetch}
				clinicTimezone={state.clinicTimezone}
				bookingHorizonDays={state.bookingHorizonDays}
				onNextStep={() => {
					advanceFromBookingSlotsStep({
						selectedSlot: state.selectedSlot,
						slots: state.slots,
						setSelectedSlot: state.setSelectedSlot,
						goToStep: state.handleStepChange,
					});
					if (typeof document !== "undefined" && typeof document.getElementById === "function") {
						scrollIntoLocalOrWindow(document.getElementById("dbw-step-contacts"), { block: "nearest" });
					}
				}}
				onJoinWaitlist={() => {
					state.handleJoinWaitlist?.();
					showToast(
						"Заполните контакты, чтобы администратор записал вас при появлении свободного окна",
						"info",
					);
					if (typeof document !== "undefined" && typeof document.getElementById === "function") {
						scrollIntoLocalOrWindow(document.getElementById("dbw-step-contacts"), { block: "nearest" });
					}
				}}
			/>

			<BookingPatientFormStep
				countryCode={state.countryCode}
				isTelegramContext={state.isTelegramContext}
				patientName={state.patientName}
				setPatientName={state.setPatientName}
				patientPhone={state.patientPhone}
				handlePhoneChange={state.handlePhoneChange}
				patientComment={state.patientComment}
				setPatientComment={state.setPatientComment}
				hasAgreedToPrivacy={state.hasAgreedToPrivacy}
				setHasAgreedToPrivacy={state.setHasAgreedToPrivacy}
				showSmsVerification={state.showSmsVerification}
				smsCodeSent={state.smsCodeSent}
				enteredSmsCode={state.enteredSmsCode}
				setEnteredSmsCode={state.setEnteredSmsCode}
				isSmsVerified={state.isSmsVerified}
				isSmsFallbackActive={state.isSmsFallbackActive}
				handleEnableSmsFallback={state.handleEnableSmsFallback}
				smsResendCountdown={state.smsResendCountdown}
				smsError={state.smsError}
				handleSendSmsCode={state.handleSendSmsCode}
				handleVerifySmsCode={state.handleVerifySmsCode}
				handleTelegramShareContact={state.handleTelegramShareContact}
				submitError={state.submitError}
				setSubmitError={state.setSubmitError}
				alternativeSlots={state.alternativeSlots}
				onSelectAlternativeSlot={(slot) => {
					state.setSelectedSlot(slot);
					state.setHasUserSelectedSlot(true);
					state.setAlternativeSlots([]);
					state.setSubmitError(null);
				}}
				isSubmitting={state.isSubmitting}
				onSubmit={state.handleFinalSubmit}
				honeypotSpamShield={state.honeypotSpamShield}
				websiteHoneypot={state.websiteHoneypot}
				setWebsiteHoneypot={state.setWebsiteHoneypot}
			/>

			<BookingFloatingBottomBar
				selectedCategory={state.selectedCategory}
				selectedDate={state.selectedDate}
				selectedSlot={state.selectedSlot}
				patientName={state.patientName}
				patientPhone={state.patientPhone}
				isSubmitting={state.isSubmitting}
				onSubmit={state.handleFinalSubmit}
				clinicTimezone={state.clinicTimezone}
				slotConfirmed={state.hasUserSelectedSlot}
				onAdvanceToSlots={() => state.handleStepChange(3)}
			/>
		</div>
	);
};
