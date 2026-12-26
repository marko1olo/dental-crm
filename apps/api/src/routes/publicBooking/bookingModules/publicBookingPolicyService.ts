import {
	DEFAULT_PUBLIC_BOOKING_POLICY,
	PUBLIC_BOOKING_POLICY_KEYS_LIST,
	PUBLIC_BOOKING_SETTING_KEYS,
	allowedServicesModeSchema,
	publicBookingPolicySchema,
	type PublicBookingPolicy,
} from "@dental/shared";
import type { TenantDb } from "../../../db/rls.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { resolveEffectiveSettings } from "../../../services/settings/clinicSettingsEngine.js";

function readBoolean(
	entry: { value: unknown; effectiveScope: string } | undefined,
	legacyValue: unknown,
	fallback: boolean,
): boolean {
	if (entry && entry.effectiveScope !== "default" && typeof entry.value === "boolean") {
		return entry.value;
	}
	if (typeof legacyValue === "boolean") {
		return legacyValue;
	}
	return fallback;
}

function readBoundedInt(
	entry: { value: unknown; effectiveScope: string } | undefined,
	legacyValue: unknown,
	min: number,
	max: number,
	fallback: number,
): number {
	const candidate =
		entry && entry.effectiveScope !== "default" ? entry.value : legacyValue;
	if (typeof candidate === "number" && Number.isFinite(candidate)) {
		const rounded = Math.round(candidate);
		if (rounded >= min && rounded <= max) {
			return rounded;
		}
	}
	return fallback;
}

export interface ResolvedPublicBookingPolicy extends PublicBookingPolicy {
	readonly hasExplicitHorizonDays: boolean;
}

/**
 * Resolves the effective public booking policy for an organization from `clinic_settings_v2`
 * (SSOT), with safe Zero-Seed defaults and backward-compatible read fallback for legacy
 * `organizations.clinicSchedule.{requireSmsVerification,defaultVisitMinutes}`.
 *
 * Strictly tenant-scoped via caller-supplied `tx` (under PG18 FORCE RLS).
 */
export async function resolvePublicBookingPolicyInTx(
	tx: TenantDb,
	organizationId: string,
	clinicSchedule?: unknown,
): Promise<ResolvedPublicBookingPolicy> {
	const resolved = await resolveEffectiveSettings(organizationId, {
		keys: PUBLIC_BOOKING_POLICY_KEYS_LIST,
		tx,
	});
	const scheduleObj = isPlainRecord(clinicSchedule) ? clinicSchedule : null;

	const modeEntry = resolved[PUBLIC_BOOKING_SETTING_KEYS.allowedServicesMode];
	const modeParsed =
		modeEntry && modeEntry.effectiveScope !== "default"
			? allowedServicesModeSchema.safeParse(modeEntry.value)
			: null;
	const horizonEntry = resolved[PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays];
	const hasExplicitHorizonDays = Boolean(
		horizonEntry && horizonEntry.effectiveScope !== "default",
	);

	const candidate: PublicBookingPolicy = {
		onlineBookingEnabled: readBoolean(
			resolved[PUBLIC_BOOKING_SETTING_KEYS.onlineBookingEnabled],
			undefined,
			DEFAULT_PUBLIC_BOOKING_POLICY.onlineBookingEnabled,
		),
		onlyDoctorsWithActiveShifts: readBoolean(
			resolved[PUBLIC_BOOKING_SETTING_KEYS.onlyDoctorsWithActiveShifts],
			undefined,
			DEFAULT_PUBLIC_BOOKING_POLICY.onlyDoctorsWithActiveShifts,
		),
		showDoctorExperience: readBoolean(
			resolved[PUBLIC_BOOKING_SETTING_KEYS.showDoctorExperience],
			undefined,
			DEFAULT_PUBLIC_BOOKING_POLICY.showDoctorExperience,
		),
		showDoctorPhoto: readBoolean(
			resolved[PUBLIC_BOOKING_SETTING_KEYS.showDoctorPhoto],
			undefined,
			DEFAULT_PUBLIC_BOOKING_POLICY.showDoctorPhoto,
		),
		allowedServicesMode:
			modeParsed && modeParsed.success
				? modeParsed.data
				: DEFAULT_PUBLIC_BOOKING_POLICY.allowedServicesMode,
		slotDurationMinutes: readBoundedInt(
			resolved[PUBLIC_BOOKING_SETTING_KEYS.slotDurationMinutes],
			scheduleObj?.defaultVisitMinutes,
			15,
			120,
			DEFAULT_PUBLIC_BOOKING_POLICY.slotDurationMinutes,
		),
		requirePhoneOtp: readBoolean(
			resolved[PUBLIC_BOOKING_SETTING_KEYS.requirePhoneOtp],
			scheduleObj?.requireSmsVerification,
			DEFAULT_PUBLIC_BOOKING_POLICY.requirePhoneOtp,
		),
		maxActiveBookingsPerPhone: readBoundedInt(
			resolved[PUBLIC_BOOKING_SETTING_KEYS.maxActiveBookingsPerPhone],
			undefined,
			1,
			10,
			DEFAULT_PUBLIC_BOOKING_POLICY.maxActiveBookingsPerPhone,
		),
		bookingHorizonDays: readBoundedInt(
			resolved[PUBLIC_BOOKING_SETTING_KEYS.bookingHorizonDays],
			undefined,
			1,
			90,
			DEFAULT_PUBLIC_BOOKING_POLICY.bookingHorizonDays,
		),
		minHoursBeforeAppointment: readBoundedInt(
			resolved[PUBLIC_BOOKING_SETTING_KEYS.minHoursBeforeAppointment],
			undefined,
			0,
			72,
			DEFAULT_PUBLIC_BOOKING_POLICY.minHoursBeforeAppointment,
		),
		honeypotSpamShield: readBoolean(
			resolved[PUBLIC_BOOKING_SETTING_KEYS.honeypotSpamShield],
			undefined,
			DEFAULT_PUBLIC_BOOKING_POLICY.honeypotSpamShield,
		),
	};

	const validated = publicBookingPolicySchema.safeParse(candidate);
	return {
		...(validated.success ? validated.data : { ...DEFAULT_PUBLIC_BOOKING_POLICY }),
		hasExplicitHorizonDays,
	};
}
