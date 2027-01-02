import type React from "react";
import type { BookingDoctorData } from "../BookingDoctorCard";
import type { BookingSlotItem, CalendarDayItem } from "../BookingSlotPicker";
import type { NextOpenBookingDate } from "../BookingSlotsEmptyState";
import type { BookingCategoryOption } from "../BookingCategoriesSection";
import type {
	BookingConfirmationData,
	ClinicBranch,
	PublicOnlineBookingWidgetProps,
} from "../bookingUtils";

export type {
	BookingDoctorData,
	BookingSlotItem,
	CalendarDayItem,
	BookingCategoryOption,
	BookingConfirmationData,
	ClinicBranch,
	PublicOnlineBookingWidgetProps,
};

export type PublicBookingWidgetProps = PublicOnlineBookingWidgetProps;

export interface BookingHeaderStepProps {
	clinicName?: string | undefined;
	title?: string | undefined;
	subtitle?: string | undefined;
	isTelegramContext: boolean;
	activeStep?: 1 | 2 | 3 | undefined;
	hasDoctors?: boolean | undefined;
}

export interface BookingSpecialistStepProps {
	selectedCategoryId: string | null;
	onSelectCategory: (category: BookingCategoryOption) => void;
	allowedCategories?: BookingCategoryOption[] | undefined;
	isSoloDoctor: boolean;
	selectedDoctor: BookingDoctorData | null;
	activeDoctors: BookingDoctorData[];
	selectedDoctorId: string | null;
	onSelectDoctorId: (id: string | null) => void;
	clinicPhone?: string | undefined;
	countryCode?: string | null | undefined;
	showDoctorExperience?: boolean | undefined;
	showDoctorPhoto?: boolean | undefined;
	doctorsLoading?: boolean | undefined;
	doctorsError?: string | null | undefined;
	onRetryDoctors?: (() => void) | undefined;
}

export interface BookingDateTimeStepProps {
	selectedDate: string;
	onSelectDate: (date: string) => void;
	calendarMonth: Date;
	onPrevMonth: () => void;
	onNextMonth: () => void;
	calendarDays: CalendarDayItem[];
	monthLabel: string;
	slots: BookingSlotItem[];
	selectedSlot: BookingSlotItem | null;
	onSelectSlot: (slot: BookingSlotItem) => void;
	slotsLoading: boolean;
	slotError: string | null;
	closedDayMessage?: string | null | undefined;
	nextOpenDate?: NextOpenBookingDate | null | undefined;
	clinicPhone?: string | undefined;
	countryCode?: string | null | undefined;
	onNextStep: () => void;
	onJoinWaitlist?: (() => void) | undefined;
	onRetry?: (() => void) | undefined;
	clinicTimezone?: string | undefined;
	bookingHorizonDays?: number | undefined;
}

export interface BookingPatientFormStepProps {
	countryCode?: string | null | undefined;
	isTelegramContext: boolean;
	patientName: string;
	setPatientName: (name: string) => void;
	patientPhone: string;
	handlePhoneChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
	patientComment: string;
	setPatientComment: (comment: string) => void;
	hasAgreedToPrivacy: boolean;
	setHasAgreedToPrivacy: (agreed: boolean) => void;
	showSmsVerification: boolean;
	smsCodeSent: boolean;
	enteredSmsCode: string;
	setEnteredSmsCode: (code: string) => void;
	isSmsVerified: boolean;
	isSmsFallbackActive?: boolean | undefined;
	handleEnableSmsFallback?: (() => void) | undefined;
	smsResendCountdown: number;
	smsError: string | null;
	handleSendSmsCode: () => void;
	handleVerifySmsCode: () => void;
	handleTelegramShareContact: () => void;
	submitError: string | null;
	setSubmitError: (error: string | null) => void;
	alternativeSlots?: BookingSlotItem[] | undefined;
	onSelectAlternativeSlot?: ((slot: BookingSlotItem) => void) | undefined;
	isSubmitting: boolean;
	onSubmit: (e?: React.FormEvent) => void;
	honeypotSpamShield?: boolean | undefined;
	websiteHoneypot?: string | undefined;
	setWebsiteHoneypot?: ((val: string) => void) | undefined;
}

export interface BookingFloatingBottomBarProps {
	selectedCategory: BookingCategoryOption;
	selectedDate: string;
	selectedSlot: BookingSlotItem | null;
	patientName: string;
	patientPhone: string;
	isSubmitting: boolean;
	onSubmit: (e?: React.FormEvent) => void;
	clinicTimezone?: string | undefined;
	slotConfirmed?: boolean | undefined;
	onAdvanceToSlots?: (() => void) | undefined;
}

export interface BookingSuccessConfirmationProps {
	confirmationData: BookingConfirmationData | null;
	selectedDate: string;
	selectedSlot: BookingSlotItem | null;
	selectedDoctor: BookingDoctorData | null;
	selectedBranch: ClinicBranch;
	patientName: string;
	patientPhone: string;
	onReset: () => void;
	artBackground?: boolean | undefined;
	theme?: "light" | "dark" | "night" | "calm_teal" | "contrast" | "auto" | undefined;
	clinicTimezone?: string | undefined;
	countryCode?: string | null | undefined;
}
