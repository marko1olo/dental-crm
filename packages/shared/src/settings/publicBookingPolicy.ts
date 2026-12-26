import { z } from "zod";

export const allowedServicesModeSchema = z.enum([
	"consultations_only",
	"basic_treatments",
	"all_services",
]);
export type AllowedServicesMode = z.infer<typeof allowedServicesModeSchema>;

export const publicBookingPolicySchema = z
	.object({
		onlineBookingEnabled: z.boolean(),
		onlyDoctorsWithActiveShifts: z.boolean(),
		showDoctorExperience: z.boolean(),
		showDoctorPhoto: z.boolean(),
		allowedServicesMode: allowedServicesModeSchema,
		slotDurationMinutes: z.number().int().min(15).max(120),
		requirePhoneOtp: z.boolean(),
		maxActiveBookingsPerPhone: z.number().int().min(1).max(10),
		bookingHorizonDays: z.number().int().min(1).max(90),
		minHoursBeforeAppointment: z.number().int().min(0).max(72),
		honeypotSpamShield: z.boolean(),
	})
	.strict();

export type PublicBookingPolicy = z.infer<typeof publicBookingPolicySchema>;

export const PUBLIC_BOOKING_SETTING_KEYS = {
	onlineBookingEnabled: "integrations.booking.online_booking_enabled",
	onlyDoctorsWithActiveShifts: "integrations.booking.only_doctors_with_active_shifts",
	showDoctorExperience: "integrations.booking.show_doctor_experience",
	showDoctorPhoto: "integrations.booking.show_doctor_photo",
	allowedServicesMode: "integrations.booking.allowed_services_mode",
	slotDurationMinutes: "integrations.booking.slot_duration_minutes",
	requirePhoneOtp: "integrations.booking.require_phone_otp",
	maxActiveBookingsPerPhone: "integrations.booking.max_active_bookings_per_phone",
	bookingHorizonDays: "integrations.booking.horizon_days",
	minHoursBeforeAppointment: "integrations.booking.min_hours_before_appointment",
	honeypotSpamShield: "integrations.booking.honeypot_spam_shield",
} as const;

export const PUBLIC_BOOKING_POLICY_KEYS_LIST: readonly string[] = [
	PUBLIC_BOOKING_SETTING_KEYS.onlineBookingEnabled,
	PUBLIC_BOOKING_SETTING_KEYS.onlyDoctorsWithActiveShifts,
	PUBLIC_BOOKING_SETTING_KEYS.showDoctorExperience,
	PUBLIC_BOOKING_SETTING_KEYS.showDoctorPhoto,
	PUBLIC_BOOKING_SETTING_KEYS.allowedServicesMode,
	PUBLIC_BOOKING_SETTING_KEYS.slotDurationMinutes,
	PUBLIC_BOOKING_SETTING_KEYS.requirePhoneOtp,
	PUBLIC_BOOKING_SETTING_KEYS.maxActiveBookingsPerPhone,
	PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays,
	PUBLIC_BOOKING_SETTING_KEYS.minHoursBeforeAppointment,
	PUBLIC_BOOKING_SETTING_KEYS.honeypotSpamShield,
];

export const DEFAULT_PUBLIC_BOOKING_POLICY: PublicBookingPolicy = {
	onlineBookingEnabled: true,
	onlyDoctorsWithActiveShifts: true,
	showDoctorExperience: true,
	showDoctorPhoto: true,
	allowedServicesMode: "consultations_only",
	slotDurationMinutes: 30,
	requirePhoneOtp: false,
	maxActiveBookingsPerPhone: 2,
	bookingHorizonDays: 14,
	minHoursBeforeAppointment: 2,
	honeypotSpamShield: true,
};

export const PUBLIC_BOOKING_CATEGORY_IDS_BY_MODE: Readonly<
	Record<AllowedServicesMode, readonly string[]>
> = {
	consultations_only: ["consultation", "emergency"],
	basic_treatments: ["consultation", "emergency", "therapy", "hygiene"],
	all_services: ["consultation", "emergency", "therapy", "hygiene", "orthodontics", "surgery"],
};

export function isBookingCategoryAllowed(
	categoryId: string,
	mode: AllowedServicesMode,
): boolean {
	return PUBLIC_BOOKING_CATEGORY_IDS_BY_MODE[mode].includes(categoryId);
}

/**
 * Projects a full policy onto the safe public DTO exposed to unauthenticated widget clients.
 * Contains no internal clinic settings, credentials, or operational flags.
 */
export const publicBookingWidgetPolicyDtoSchema = z
	.object({
		onlineBookingEnabled: z.boolean(),
		showDoctorExperience: z.boolean(),
		showDoctorPhoto: z.boolean(),
		allowedServicesMode: allowedServicesModeSchema,
		slotDurationMinutes: z.number().int().min(15).max(120),
		requirePhoneOtp: z.boolean(),
		bookingHorizonDays: z.number().int().min(1).max(90),
		minHoursBeforeAppointment: z.number().int().min(0).max(72),
		honeypotSpamShield: z.boolean(),
	})
	.strict();

export type PublicBookingWidgetPolicyDto = z.infer<typeof publicBookingWidgetPolicyDtoSchema>;

export function toPublicBookingWidgetPolicyDto(
	policy: PublicBookingPolicy,
): PublicBookingWidgetPolicyDto {
	return {
		onlineBookingEnabled: policy.onlineBookingEnabled,
		showDoctorExperience: policy.showDoctorExperience,
		showDoctorPhoto: policy.showDoctorPhoto,
		allowedServicesMode: policy.allowedServicesMode,
		slotDurationMinutes: policy.slotDurationMinutes,
		requirePhoneOtp: policy.requirePhoneOtp,
		bookingHorizonDays: policy.bookingHorizonDays,
		minHoursBeforeAppointment: policy.minHoursBeforeAppointment,
		honeypotSpamShield: policy.honeypotSpamShield,
	};
}
