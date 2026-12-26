import {
	PUBLIC_BOOKING_POLICY_KEYS_LIST,
	PUBLIC_BOOKING_SETTING_KEYS,
	DEFAULT_PUBLIC_BOOKING_POLICY,
	allowedServicesModeSchema,
	type AllowedServicesMode,
} from "@dental/shared";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import {
	fetchResolvedSettingsMapApi,
	saveSettingsBatchItemsApi,
} from "../../../services/settingsApi";

export interface PublicBookingWidgetConfig {
	onlineBookingEnabled?: boolean | undefined;
	onlyDoctorsWithActiveShifts: boolean;
	showDoctorExperience: boolean;
	showDoctorPhoto: boolean;
	allowedServicesMode: AllowedServicesMode;
	slotDurationMinutes: number;
	requirePhoneOtp: boolean;
	maxActiveBookingsPerPhone: number;
	bookingHorizonDays: number;
	minHoursBeforeAppointment: number;
	honeypotSpamShield: boolean;
}

export const DEFAULT_BOOKING_CONFIG: PublicBookingWidgetConfig = {
	onlineBookingEnabled: DEFAULT_PUBLIC_BOOKING_POLICY.onlineBookingEnabled,
	onlyDoctorsWithActiveShifts: DEFAULT_PUBLIC_BOOKING_POLICY.onlyDoctorsWithActiveShifts,
	showDoctorExperience: DEFAULT_PUBLIC_BOOKING_POLICY.showDoctorExperience,
	showDoctorPhoto: DEFAULT_PUBLIC_BOOKING_POLICY.showDoctorPhoto,
	allowedServicesMode: DEFAULT_PUBLIC_BOOKING_POLICY.allowedServicesMode,
	slotDurationMinutes: DEFAULT_PUBLIC_BOOKING_POLICY.slotDurationMinutes,
	requirePhoneOtp: DEFAULT_PUBLIC_BOOKING_POLICY.requirePhoneOtp,
	maxActiveBookingsPerPhone: DEFAULT_PUBLIC_BOOKING_POLICY.maxActiveBookingsPerPhone,
	bookingHorizonDays: DEFAULT_PUBLIC_BOOKING_POLICY.bookingHorizonDays,
	minHoursBeforeAppointment: DEFAULT_PUBLIC_BOOKING_POLICY.minHoursBeforeAppointment,
	honeypotSpamShield: DEFAULT_PUBLIC_BOOKING_POLICY.honeypotSpamShield,
};

function unwrapResolvedValue(resolved: Record<string, unknown>, key: string): unknown {
	const entry = resolved[key];
	if (isPlainRecord(entry) && "value" in entry) {
		return entry.value;
	}
	return undefined;
}

function readBool(resolved: Record<string, unknown>, key: string, fallback: boolean): boolean {
	const v = unwrapResolvedValue(resolved, key);
	return typeof v === "boolean" ? v : fallback;
}

function readInt(resolved: Record<string, unknown>, key: string, fallback: number): number {
	const v = unwrapResolvedValue(resolved, key);
	return typeof v === "number" && Number.isFinite(v) ? Math.round(v) : fallback;
}

export function mapResolvedSettingsToBookingConfig(
	resolved: Record<string, unknown>,
): PublicBookingWidgetConfig {
	const modeRaw = unwrapResolvedValue(resolved, PUBLIC_BOOKING_SETTING_KEYS.allowedServicesMode);
	const modeParsed = allowedServicesModeSchema.safeParse(modeRaw);
	return {
		onlineBookingEnabled: readBool(
			resolved,
			PUBLIC_BOOKING_SETTING_KEYS.onlineBookingEnabled,
			DEFAULT_PUBLIC_BOOKING_POLICY.onlineBookingEnabled,
		),
		onlyDoctorsWithActiveShifts: readBool(
			resolved,
			PUBLIC_BOOKING_SETTING_KEYS.onlyDoctorsWithActiveShifts,
			DEFAULT_PUBLIC_BOOKING_POLICY.onlyDoctorsWithActiveShifts,
		),
		showDoctorExperience: readBool(
			resolved,
			PUBLIC_BOOKING_SETTING_KEYS.showDoctorExperience,
			DEFAULT_PUBLIC_BOOKING_POLICY.showDoctorExperience,
		),
		showDoctorPhoto: readBool(
			resolved,
			PUBLIC_BOOKING_SETTING_KEYS.showDoctorPhoto,
			DEFAULT_PUBLIC_BOOKING_POLICY.showDoctorPhoto,
		),
		allowedServicesMode: modeParsed.success
			? modeParsed.data
			: DEFAULT_PUBLIC_BOOKING_POLICY.allowedServicesMode,
		slotDurationMinutes: readInt(
			resolved,
			PUBLIC_BOOKING_SETTING_KEYS.slotDurationMinutes,
			DEFAULT_PUBLIC_BOOKING_POLICY.slotDurationMinutes,
		),
		requirePhoneOtp: readBool(
			resolved,
			PUBLIC_BOOKING_SETTING_KEYS.requirePhoneOtp,
			DEFAULT_PUBLIC_BOOKING_POLICY.requirePhoneOtp,
		),
		maxActiveBookingsPerPhone: readInt(
			resolved,
			PUBLIC_BOOKING_SETTING_KEYS.maxActiveBookingsPerPhone,
			DEFAULT_PUBLIC_BOOKING_POLICY.maxActiveBookingsPerPhone,
		),
		bookingHorizonDays: readInt(
			resolved,
			PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays,
			DEFAULT_PUBLIC_BOOKING_POLICY.bookingHorizonDays,
		),
		minHoursBeforeAppointment: readInt(
			resolved,
			PUBLIC_BOOKING_SETTING_KEYS.minHoursBeforeAppointment,
			DEFAULT_PUBLIC_BOOKING_POLICY.minHoursBeforeAppointment,
		),
		honeypotSpamShield: readBool(
			resolved,
			PUBLIC_BOOKING_SETTING_KEYS.honeypotSpamShield,
			DEFAULT_PUBLIC_BOOKING_POLICY.honeypotSpamShield,
		),
	};
}

export async function fetchBookingConfigFromServer(
	signal?: AbortSignal,
): Promise<PublicBookingWidgetConfig> {
	const resolved = await fetchResolvedSettingsMapApi(
		PUBLIC_BOOKING_POLICY_KEYS_LIST,
		null,
		null,
		signal ? { signal } : undefined,
	);
	return mapResolvedSettingsToBookingConfig(resolved);
}

export async function saveBookingConfigToServer(
	config: PublicBookingWidgetConfig,
	organizationId: string,
): Promise<void> {
	const scopeId = organizationId.trim();
	const items = [
		...(config.onlineBookingEnabled !== undefined
			? [
					{
						scopeType: "org" as const,
						...(scopeId ? { scopeId } : {}),
						key: PUBLIC_BOOKING_SETTING_KEYS.onlineBookingEnabled,
						value: config.onlineBookingEnabled,
					},
				]
			: []),
		{
			scopeType: "org" as const,
			...(scopeId ? { scopeId } : {}),
			key: PUBLIC_BOOKING_SETTING_KEYS.onlyDoctorsWithActiveShifts,
			value: config.onlyDoctorsWithActiveShifts,
		},
		{
			scopeType: "org" as const,
			...(scopeId ? { scopeId } : {}),
			key: PUBLIC_BOOKING_SETTING_KEYS.showDoctorExperience,
			value: config.showDoctorExperience,
		},
		{
			scopeType: "org" as const,
			...(scopeId ? { scopeId } : {}),
			key: PUBLIC_BOOKING_SETTING_KEYS.showDoctorPhoto,
			value: config.showDoctorPhoto,
		},
		{
			scopeType: "org" as const,
			...(scopeId ? { scopeId } : {}),
			key: PUBLIC_BOOKING_SETTING_KEYS.allowedServicesMode,
			value: config.allowedServicesMode,
		},
		{
			scopeType: "org" as const,
			...(scopeId ? { scopeId } : {}),
			key: PUBLIC_BOOKING_SETTING_KEYS.slotDurationMinutes,
			value: config.slotDurationMinutes,
		},
		{
			scopeType: "org" as const,
			...(scopeId ? { scopeId } : {}),
			key: PUBLIC_BOOKING_SETTING_KEYS.requirePhoneOtp,
			value: config.requirePhoneOtp,
		},
		{
			scopeType: "org" as const,
			...(scopeId ? { scopeId } : {}),
			key: PUBLIC_BOOKING_SETTING_KEYS.maxActiveBookingsPerPhone,
			value: config.maxActiveBookingsPerPhone,
		},
		{
			scopeType: "org" as const,
			...(scopeId ? { scopeId } : {}),
			key: PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays,
			value: config.bookingHorizonDays,
		},
		{
			scopeType: "org" as const,
			...(scopeId ? { scopeId } : {}),
			key: PUBLIC_BOOKING_SETTING_KEYS.minHoursBeforeAppointment,
			value: config.minHoursBeforeAppointment,
		},
		{
			scopeType: "org" as const,
			...(scopeId ? { scopeId } : {}),
			key: PUBLIC_BOOKING_SETTING_KEYS.honeypotSpamShield,
			value: config.honeypotSpamShield,
		},
	];
	await saveSettingsBatchItemsApi(items, "Настройки онлайн-записи клиники");
}
