import crypto from "node:crypto";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import { authTokenSecret } from "../../../security/authSecret.js";
import type {
	CalendarPhiDisclosureMode,
	ZeroPhiCalendarEventInput,
} from "../icalGenerator.js";
import type {
	CalendarAppointmentRow,
	CalendarFeedTokenPayload,
	ClinicAppointmentWindow,
} from "./calendarSync.types.js";

const logger = createApiLogger("calendarSyncService");

const SETTINGS_KEY_PREFIX = "calendar.caldav.";

export function settingKeyForDoctor(doctorUserId: string, field: string): string {
	return `${SETTINGS_KEY_PREFIX}${doctorUserId}.${field}`;
}

export function vaultKeyForDoctor(doctorUserId: string): string {
	return `calendar.caldav.${doctorUserId}.credential`;
}

export function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

export function createSignedCalendarFeedToken(params: {
	readonly doctorId: string;
	readonly organizationId: string;
	readonly tokenVersion: number;
	readonly zeroPhiMode?: boolean | undefined;
	readonly expiresInSeconds?: number | undefined;
	readonly secretOverride?: string | undefined;
}): string {
	const nowSec = Math.floor(Date.now() / 1000);
	const payload: CalendarFeedTokenPayload = {
		doctorId: params.doctorId,
		organizationId: params.organizationId,
		v: params.tokenVersion,
		exp: nowSec + (params.expiresInSeconds ?? 365 * 24 * 3600),
		zeroPhi: params.zeroPhiMode ?? true,
	};
	const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
		"base64url",
	);
	const secret = params.secretOverride ?? authTokenSecret();
	const sig = crypto
		.createHmac("sha256", secret)
		.update(encodedPayload, "utf8")
		.digest("base64url");
	return `${encodedPayload}.${sig}`;
}

export function verifySignedCalendarFeedToken(
	rawToken: string,
	secretOverride?: string | undefined,
	nowMs: number = Date.now(),
): CalendarFeedTokenPayload | null {
	const clean = rawToken.trim().replace(/\.ics$/i, "");
	const parts = clean.split(".");
	if (parts.length !== 2) return null;
	const [encodedPayload, providedSig] = parts;
	if (!encodedPayload || !providedSig) return null;

	const secret = secretOverride ?? authTokenSecret();
	const expectedSig = crypto
		.createHmac("sha256", secret)
		.update(encodedPayload, "utf8")
		.digest("base64url");

	const expectedBuf = Buffer.from(expectedSig, "utf8");
	const actualBuf = Buffer.from(providedSig, "utf8");
	if (
		expectedBuf.length !== actualBuf.length ||
		!crypto.timingSafeEqual(expectedBuf, actualBuf)
	) {
		return null;
	}

	try {
		const decoded: unknown = JSON.parse(
			Buffer.from(encodedPayload, "base64url").toString("utf8"),
		);
		if (!isPlainRecord(decoded)) return null;
		const doctorId =
			typeof decoded.doctorId === "string" ? decoded.doctorId.trim() : "";
		const organizationId =
			typeof decoded.organizationId === "string"
				? decoded.organizationId.trim()
				: "";
		const v = typeof decoded.v === "number" ? decoded.v : 0;
		const exp = typeof decoded.exp === "number" ? decoded.exp : 0;
		const zeroPhi =
			typeof decoded.zeroPhi === "boolean" ? decoded.zeroPhi : true;

		if (!doctorId || !organizationId || v < 1) return null;
		if (exp < Math.floor(nowMs / 1000)) return null;
		return { doctorId, organizationId, v, exp, zeroPhi };
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err) },
			"Failed to decode signed calendar feed token payload",
		);
		return null;
	}
}

export function buildZeroPhiCalendarEventInput(
	row: CalendarAppointmentRow,
	disclosureMode: CalendarPhiDisclosureMode,
): ZeroPhiCalendarEventInput {
	return {
		id: row.id,
		startsAt: row.startsAt,
		endsAt: row.endsAt,
		status: row.status,
		chairName: row.chairName,
		reason: disclosureMode === "zero_phi" ? null : row.reason,
		patientFullName: disclosureMode === "zero_phi" ? null : row.patientFullName,
		updatedAt: row.updatedAt,
	};
}

export function buildCaldavReservationTag(doctorUserId: string, uid: string): string {
	return `caldav:${doctorUserId}:${uid}`;
}

export function findConflictingClinicAppointmentIds(
	busyStartMs: number,
	busyEndMs: number,
	clinicAppointments: readonly ClinicAppointmentWindow[],
): string[] {
	const conflicts: string[] = [];
	for (const apt of clinicAppointments) {
		if (apt.status === "cancelled" || apt.status === "no_show") continue;
		const aptStart = apt.startsAt.getTime();
		const aptEnd = apt.endsAt.getTime();
		if (busyStartMs < aptEnd && busyEndMs > aptStart) {
			conflicts.push(apt.id);
		}
	}
	return conflicts;
}
