/**
 * calendarSyncService.ts — Bidirectional Google / Apple CalDAV & Zero-PHI ICS Sync Service (W52 / H-26).
 *
 * Enforces:
 * - Zero-PHI mode by default (`zeroPhiMode: true`): 0 patient full names, phones, card numbers, or ICD-10 diagnoses
 * - Strict TX-Split (`runReadTx -> off-TX CalDAV HTTP -> runWriteTx`), never holding PG transactions across HTTP
 * - HMAC-SHA256 signed subscription feed tokens with version rotation & `crypto.timingSafeEqual`
 * - Inbound CalDAV busy blocks persisted into `schedule_time_reservations` without leaking external text
 */

import crypto from "node:crypto";
import {
	assertValidIanaTimeZone,
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { and, asc, eq, gte, inArray } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import {
	appointments,
	chairs,
	clinics,
	clinicSettingsV2,
	organizations,
	patients,
	scheduleTimeReservations,
	users,
	yandexCalendarSyncs,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	resolveOperationalVaultSecret,
	upsertClinicSecret,
} from "../settings/clinicSecretVaultService.js";
import {
	type CaldavAuthConfig,
	CaldavClient,
	CaldavGatewayError,
	type CaldavTransportOptions,
} from "./caldavClient.js";
import {
	buildCaldavEventIcs,
	type CalendarPhiDisclosureMode,
	generateZeroPhiDoctorIcsFeed,
	type ParsedInboundCaldavEvent,
	type ZeroPhiCalendarEventInput,
} from "./icalGenerator.js";

const logger = createApiLogger("calendarSyncService");

export type CaldavProviderKind = "google_caldav" | "apple_icloud" | "yandex_caldav" | "generic_caldav";

export interface CalendarTxRunner {
	readonly runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	readonly runWriteTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
}

export interface DoctorCaldavPublicConfig {
	readonly provider: CaldavProviderKind;
	readonly calendarUrl: string;
	readonly username: string;
	readonly zeroPhiMode: boolean;
	readonly disclosureMode: CalendarPhiDisclosureMode;
	readonly syncEnabled: boolean;
	readonly syncToken?: string | undefined;
	readonly etagMap: Readonly<Record<string, string>>;
	readonly tokenVersion: number;
}

export interface CalendarSyncServiceDeps {
	readonly transport?: CaldavTransportOptions | undefined;
	readonly resolveCredential?:
		| ((organizationId: string, doctorUserId: string) => Promise<string | undefined>)
		| undefined;
	readonly createCaldavClient?:
		| ((params: {
				readonly organizationId: string;
				readonly calendarUrl: string;
				readonly auth: CaldavAuthConfig;
				readonly transport?: CaldavTransportOptions | undefined;
		  }) => CaldavClient)
		| undefined;
}

export interface SaveCaldavConfigInput {
	readonly organizationId: string;
	readonly doctorUserId: string;
	readonly actorUserId: string;
	readonly provider: CaldavProviderKind;
	readonly calendarUrl: string;
	readonly username?: string | undefined;
	readonly passwordOrToken?: string | undefined;
	readonly zeroPhiMode?: boolean | undefined;
	readonly syncEnabled?: boolean | undefined;
}

export interface OutboundCaldavSyncResult {
	readonly pushedCount: number;
	readonly skippedCount: number;
	readonly conflictCount: number;
	readonly ctag?: string | undefined;
	readonly syncToken?: string | undefined;
	readonly zeroPhiMode: boolean;
}

export interface InboundCaldavSyncResult {
	readonly fetchedCount: number;
	readonly blockedSlotsCreated: number;
	readonly conflictsDetected: number;
	readonly conflictAppointmentIds: readonly string[];
	readonly nextSyncToken?: string | undefined;
}

export interface CalendarFeedTokenPayload {
	readonly doctorId: string;
	readonly organizationId: string;
	readonly v: number;
	readonly exp: number;
	readonly zeroPhi: boolean;
}

const SETTINGS_KEY_PREFIX = "calendar.caldav.";

function settingKeyForDoctor(doctorUserId: string, field: string): string {
	return `${SETTINGS_KEY_PREFIX}${doctorUserId}.${field}`;
}

function vaultKeyForDoctor(doctorUserId: string): string {
	return `calendar.caldav.${doctorUserId}.credential`;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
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

async function resolveClinicTimezoneAndNameInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<{ readonly clinicTimezone: string; readonly clinicName: string }> {
	const [orgRow] = await tx
		.select({ name: organizations.name })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	const [clinicRow] = await tx
		.select({ name: clinics.name, timezone: clinics.timezone })
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.orderBy(asc(clinics.createdAt))
		.limit(1);

	const rawTz = clinicRow?.timezone?.trim() ?? "";
	const clinicTimezone = isValidIanaTimeZone(rawTz)
		? assertValidIanaTimeZone(rawTz)
		: DEFAULT_CLINIC_TIMEZONE;
	const clinicName =
		clinicRow?.name?.trim() || orgRow?.name?.trim() || "Клиника DENTE";

	return { clinicTimezone, clinicName };
}

export async function loadDoctorCaldavContextInTx(
	tx: TenantDb,
	organizationId: string,
	doctorUserId: string,
	deps?: CalendarSyncServiceDeps,
): Promise<{
	readonly config: DoctorCaldavPublicConfig;
	readonly credential: string | undefined;
	readonly clinicTimezone: string;
	readonly clinicName: string;
	readonly doctorName: string;
}> {
	const [doctorRow] = await tx
		.select({
			id: users.id,
			fullName: users.fullName,
			isActive: users.isActive,
			yandexCalendarToken: users.yandexCalendarToken,
		})
		.from(users)
		.where(
			and(eq(users.id, doctorUserId), eq(users.organizationId, organizationId)),
		)
		.limit(1);

	const keys = [
		settingKeyForDoctor(doctorUserId, "provider"),
		settingKeyForDoctor(doctorUserId, "calendar_url"),
		settingKeyForDoctor(doctorUserId, "username"),
		settingKeyForDoctor(doctorUserId, "zero_phi_mode"),
		settingKeyForDoctor(doctorUserId, "sync_enabled"),
		settingKeyForDoctor(doctorUserId, "sync_token"),
		settingKeyForDoctor(doctorUserId, "etag_map"),
		settingKeyForDoctor(doctorUserId, "token_version"),
	];

	const settingRows = await tx
		.select({
			settingKey: clinicSettingsV2.settingKey,
			valueJson: clinicSettingsV2.valueJson,
		})
		.from(clinicSettingsV2)
		.where(
			and(
				eq(clinicSettingsV2.organizationId, organizationId),
				inArray(clinicSettingsV2.settingKey, keys),
			),
		);

	const map = new Map<string, unknown>();
	for (const row of settingRows) {
		map.set(row.settingKey, row.valueJson);
	}

	const rawProvider = map.get(settingKeyForDoctor(doctorUserId, "provider"));
	const provider: CaldavProviderKind =
		rawProvider === "apple_icloud" ||
		rawProvider === "yandex_caldav" ||
		rawProvider === "generic_caldav"
			? rawProvider
			: "google_caldav";

	const rawUrl = map.get(settingKeyForDoctor(doctorUserId, "calendar_url"));
	const calendarUrl = typeof rawUrl === "string" ? rawUrl.trim() : "";

	const rawUsername = map.get(settingKeyForDoctor(doctorUserId, "username"));
	const username = typeof rawUsername === "string" ? rawUsername.trim() : "";

	const rawZeroPhi = map.get(settingKeyForDoctor(doctorUserId, "zero_phi_mode"));
	const zeroPhiMode = typeof rawZeroPhi === "boolean" ? rawZeroPhi : true;

	const rawSyncEnabled = map.get(settingKeyForDoctor(doctorUserId, "sync_enabled"));
	const syncEnabled = typeof rawSyncEnabled === "boolean" ? rawSyncEnabled : false;

	const rawSyncToken = map.get(settingKeyForDoctor(doctorUserId, "sync_token"));
	const syncToken =
		typeof rawSyncToken === "string" && rawSyncToken.trim()
			? rawSyncToken.trim()
			: undefined;

	const rawEtagMap = map.get(settingKeyForDoctor(doctorUserId, "etag_map"));
	const etagMap: Record<string, string> = {};
	if (isPlainRecord(rawEtagMap)) {
		for (const [k, v] of Object.entries(rawEtagMap)) {
			if (typeof v === "string" && v.trim()) {
				etagMap[k] = v.trim();
			}
		}
	}

	const rawVer = map.get(settingKeyForDoctor(doctorUserId, "token_version"));
	const tokenMeta = isPlainRecord(doctorRow?.yandexCalendarToken)
		? doctorRow.yandexCalendarToken
		: undefined;
	const legacyVer =
		tokenMeta && typeof tokenMeta.tokenVersion === "number"
			? tokenMeta.tokenVersion
			: 1;
	const tokenVersion =
		typeof rawVer === "number" && Number.isInteger(rawVer) && rawVer >= 1
			? rawVer
			: legacyVer;

	let credential: string | undefined;
	try {
		const secret = await resolveOperationalVaultSecret(
			organizationId,
			vaultKeyForDoctor(doctorUserId),
			{ tx },
		);
		const plain = secret?.plaintext?.trim();
		if (plain) credential = plain;
	} catch (err: unknown) {
		logger.warn(
			{ organizationId, doctorUserId, err: safeLogError(err) },
			"Failed to resolve CalDAV credential from clinic vault",
		);
	}
	if (!credential && deps?.resolveCredential) {
		const injected = (await deps.resolveCredential(organizationId, doctorUserId))?.trim();
		if (injected) credential = injected;
	}

	const { clinicTimezone, clinicName } = await resolveClinicTimezoneAndNameInTx(
		tx,
		organizationId,
	);

	return {
		config: {
			provider,
			calendarUrl,
			username,
			zeroPhiMode,
			disclosureMode: zeroPhiMode ? "zero_phi" : "initials_only",
			syncEnabled,
			...(syncToken ? { syncToken } : {}),
			etagMap,
			tokenVersion,
		},
		credential,
		clinicTimezone,
		clinicName,
		doctorName: doctorRow?.fullName?.trim() || "Врач",
	};
}

async function upsertSettingInTx(
	tx: TenantDb,
	organizationId: string,
	actorUserId: string,
	settingKey: string,
	valueJson: unknown,
): Promise<void> {
	const now = new Date();
	await tx
		.insert(clinicSettingsV2)
		.values({
			organizationId,
			scopeType: "user",
			scopeId: organizationId,
			settingKey,
			valueJson,
			updatedByUserId: actorUserId,
			updatedAt: now,
		})
		.onConflictDoUpdate({
			target: [
				clinicSettingsV2.organizationId,
				clinicSettingsV2.scopeType,
				clinicSettingsV2.scopeId,
				clinicSettingsV2.settingKey,
			],
			set: {
				valueJson,
				updatedByUserId: actorUserId,
				updatedAt: now,
			},
		});
}

export async function saveDoctorCaldavConfigInTx(
	tx: TenantDb,
	input: SaveCaldavConfigInput,
): Promise<DoctorCaldavPublicConfig> {
	const zeroPhiMode = input.zeroPhiMode ?? true;
	const syncEnabled = input.syncEnabled ?? true;
	const cleanUrl = input.calendarUrl.trim();
	const cleanUsername = input.username?.trim() ?? "";

	await upsertSettingInTx(
		tx,
		input.organizationId,
		input.actorUserId,
		settingKeyForDoctor(input.doctorUserId, "provider"),
		input.provider,
	);
	await upsertSettingInTx(
		tx,
		input.organizationId,
		input.actorUserId,
		settingKeyForDoctor(input.doctorUserId, "calendar_url"),
		cleanUrl,
	);
	await upsertSettingInTx(
		tx,
		input.organizationId,
		input.actorUserId,
		settingKeyForDoctor(input.doctorUserId, "username"),
		cleanUsername,
	);
	await upsertSettingInTx(
		tx,
		input.organizationId,
		input.actorUserId,
		settingKeyForDoctor(input.doctorUserId, "zero_phi_mode"),
		zeroPhiMode,
	);
	await upsertSettingInTx(
		tx,
		input.organizationId,
		input.actorUserId,
		settingKeyForDoctor(input.doctorUserId, "sync_enabled"),
		syncEnabled,
	);

	if (input.passwordOrToken && input.passwordOrToken.trim().length > 0) {
		await upsertClinicSecret({
			organizationId: input.organizationId,
			scopeType: "org",
			scopeId: input.organizationId,
			secretKey: vaultKeyForDoctor(input.doctorUserId),
			providerGroup: "network",
			plaintextValue: input.passwordOrToken.trim(),
			actorUserId: input.actorUserId,
			changeSource: "api",
			reason: "Сохранение учётных данных CalDAV врача",
			tx,
		});
	}

	const loaded = await loadDoctorCaldavContextInTx(
		tx,
		input.organizationId,
		input.doctorUserId,
	);
	return loaded.config;
}

export async function rotateDoctorCalendarFeedTokenInTx(
	tx: TenantDb,
	organizationId: string,
	doctorUserId: string,
	actorUserId: string,
): Promise<{ readonly token: string; readonly tokenVersion: number }> {
	const loaded = await loadDoctorCaldavContextInTx(
		tx,
		organizationId,
		doctorUserId,
	);
	const nextVersion = loaded.config.tokenVersion + 1;
	await upsertSettingInTx(
		tx,
		organizationId,
		actorUserId,
		settingKeyForDoctor(doctorUserId, "token_version"),
		nextVersion,
	);
	const token = createSignedCalendarFeedToken({
		doctorId: doctorUserId,
		organizationId,
		tokenVersion: nextVersion,
		zeroPhiMode: loaded.config.zeroPhiMode,
	});
	return { token, tokenVersion: nextVersion };
}

export async function generateDoctorZeroPhiFeedInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly doctorUserId: string;
		readonly disclosureModeOverride?: CalendarPhiDisclosureMode | undefined;
		readonly useUtcTimestamps?: boolean | undefined;
	},
): Promise<{ readonly ics: string; readonly eventCount: number; readonly clinicTimezone: string }> {
	const ctx = await loadDoctorCaldavContextInTx(
		tx,
		params.organizationId,
		params.doctorUserId,
	);
	const disclosureMode: CalendarPhiDisclosureMode =
		params.disclosureModeOverride ?? ctx.config.disclosureMode;

	const rows = await tx
		.select({
			id: appointments.id,
			startsAt: appointments.startsAt,
			endsAt: appointments.endsAt,
			status: appointments.status,
			reason: appointments.reason,
			updatedAt: appointments.updatedAt,
			chairName: chairs.name,
			patientFullName: patients.fullName,
		})
		.from(appointments)
		.leftJoin(chairs, eq(appointments.chairId, chairs.id))
		.leftJoin(patients, eq(appointments.patientId, patients.id))
		.where(
			and(
				eq(appointments.organizationId, params.organizationId),
				eq(appointments.doctorUserId, params.doctorUserId),
			),
		)
		.orderBy(asc(appointments.startsAt))
		.limit(500);

	const events: ZeroPhiCalendarEventInput[] = rows.map((row) => ({
		id: row.id,
		startsAt: row.startsAt,
		endsAt: row.endsAt,
		status: row.status,
		chairName: row.chairName,
		reason: disclosureMode === "zero_phi" ? null : row.reason,
		patientFullName:
			disclosureMode === "zero_phi" ? null : row.patientFullName,
		updatedAt: row.updatedAt,
	}));

	const ics = generateZeroPhiDoctorIcsFeed({
		doctorId: params.doctorUserId,
		doctorName: ctx.doctorName,
		clinicName: ctx.clinicName,
		clinicTimezone: ctx.clinicTimezone,
		disclosureMode,
		useUtcTimestamps: params.useUtcTimestamps,
		events,
	});

	return {
		ics,
		eventCount: events.length,
		clinicTimezone: ctx.clinicTimezone,
	};
}

function buildCaldavClient(
	organizationId: string,
	config: DoctorCaldavPublicConfig,
	credential: string,
	deps: CalendarSyncServiceDeps,
): CaldavClient {
	const auth: CaldavAuthConfig =
		config.provider === "google_caldav"
			? { kind: "bearer", accessToken: credential }
			: {
					kind: "basic",
					username: config.username || "caldav",
					password: credential,
				};

	if (deps.createCaldavClient) {
		return deps.createCaldavClient({
			organizationId,
			calendarUrl: config.calendarUrl,
			auth,
			transport: deps.transport,
		});
	}
	return new CaldavClient({
		organizationId,
		calendarUrl: config.calendarUrl,
		auth,
		transport: deps.transport,
	});
}

/**
 * Outbound CalDAV push strictly following TX-Split (Micro-Read TX -> Off-TX HTTP -> Micro-Write TX).
 */
export async function syncDoctorCaldavOutbound(
	txRunner: CalendarTxRunner,
	params: {
		readonly organizationId: string;
		readonly doctorUserId: string;
		readonly actorUserId: string;
		readonly fromDateUtc?: Date | undefined;
	},
	deps: CalendarSyncServiceDeps = {},
): Promise<OutboundCaldavSyncResult> {
	const fromDate = params.fromDateUtc ?? new Date(Date.now() - 86_400_000);

	// 1. Short READ ONLY TX: load credentials, etag map & upcoming appointments
	const preflight = await txRunner.runReadTx(async (tx) => {
		const ctx = await loadDoctorCaldavContextInTx(
			tx,
			params.organizationId,
			params.doctorUserId,
			deps,
		);
		if (!ctx.config.calendarUrl || !ctx.credential) {
			throw new CaldavGatewayError(
				"CALDAV_AUTH_FAILED",
				"CalDAV календарь врача не настроен (отсутствует URL или токен/пароль).",
				400,
			);
		}
		const aptRows = await tx
			.select({
				id: appointments.id,
				startsAt: appointments.startsAt,
				endsAt: appointments.endsAt,
				status: appointments.status,
				reason: appointments.reason,
				updatedAt: appointments.updatedAt,
				chairName: chairs.name,
				patientFullName: patients.fullName,
			})
			.from(appointments)
			.leftJoin(chairs, eq(appointments.chairId, chairs.id))
			.leftJoin(patients, eq(appointments.patientId, patients.id))
			.where(
				and(
					eq(appointments.organizationId, params.organizationId),
					eq(appointments.doctorUserId, params.doctorUserId),
					gte(appointments.endsAt, fromDate),
				),
			)
			.orderBy(asc(appointments.startsAt))
			.limit(200);

		return { ctx, aptRows };
	});

	// 2. External CalDAV HTTP strictly OUTSIDE PG TX
	const client = buildCaldavClient(
		params.organizationId,
		preflight.ctx.config,
		preflight.ctx.credential ?? "",
		deps,
	);

	const collectionMeta = await client.propfindCollection();
	const nextEtagMap: Record<string, string> = { ...preflight.ctx.config.etagMap };
	let pushedCount = 0;
	let skippedCount = 0;
	let conflictCount = 0;

	for (const row of preflight.aptRows) {
		const uid = `dente-apt-${row.id}@dente-crm`;
		const icsBody = buildCaldavEventIcs({
			event: {
				id: row.id,
				startsAt: row.startsAt,
				endsAt: row.endsAt,
				status: row.status,
				chairName: row.chairName,
				reason:
					preflight.ctx.config.disclosureMode === "zero_phi"
						? null
						: row.reason,
				patientFullName:
					preflight.ctx.config.disclosureMode === "zero_phi"
						? null
						: row.patientFullName,
				updatedAt: row.updatedAt,
			},
			clinicName: preflight.ctx.clinicName,
			clinicTimezone: preflight.ctx.clinicTimezone,
			disclosureMode: preflight.ctx.config.disclosureMode,
		});

		try {
			const putRes = await client.putEvent({
				uid,
				icsBody,
				ifMatchEtag: nextEtagMap[row.id],
			});
			if (putRes.etag) {
				nextEtagMap[row.id] = putRes.etag;
			}
			pushedCount += 1;
		} catch (err: unknown) {
			if (
				err instanceof CaldavGatewayError &&
				err.code === "CALDAV_ETAG_CONFLICT"
			) {
				conflictCount += 1;
			} else {
				skippedCount += 1;
				logger.warn(
					{
						organizationId: params.organizationId,
						appointmentId: row.id,
						err: safeLogError(err),
					},
					"Failed to push appointment to CalDAV",
				);
			}
		}
	}

	// 3. Short WRITE TX: update etags, syncToken & yandexCalendarSyncs status
	await txRunner.runWriteTx(async (tx) => {
		await upsertSettingInTx(
			tx,
			params.organizationId,
			params.actorUserId,
			settingKeyForDoctor(params.doctorUserId, "etag_map"),
			nextEtagMap,
		);
		if (collectionMeta.syncToken) {
			await upsertSettingInTx(
				tx,
				params.organizationId,
				params.actorUserId,
				settingKeyForDoctor(params.doctorUserId, "sync_token"),
				collectionMeta.syncToken,
			);
		}
		await recordSyncStatusInTx(tx, {
			organizationId: params.organizationId,
			doctorUserId: params.doctorUserId,
			calendarId: preflight.ctx.config.calendarUrl,
			status: conflictCount > 0 ? "conflict" : "synced",
			errorMessage:
				conflictCount > 0
					? `Обнаружено конфликтов ETag: ${conflictCount}`
					: null,
		});
	});

	return {
		pushedCount,
		skippedCount,
		conflictCount,
		...(collectionMeta.ctag ? { ctag: collectionMeta.ctag } : {}),
		...(collectionMeta.syncToken ? { syncToken: collectionMeta.syncToken } : {}),
		zeroPhiMode: preflight.ctx.config.zeroPhiMode,
	};
}

/**
 * Inbound CalDAV pull strictly following TX-Split:
 * Fetches external events via REPORT, ignores our own exported UIDs, and records
 * anonymized busy blocks in `schedule_time_reservations` without leaking external PII.
 */
export async function syncDoctorCaldavInbound(
	txRunner: CalendarTxRunner,
	params: {
		readonly organizationId: string;
		readonly doctorUserId: string;
		readonly actorUserId: string;
	},
	deps: CalendarSyncServiceDeps = {},
): Promise<InboundCaldavSyncResult> {
	// 1. Short READ ONLY TX: load config + credentials
	const ctx = await txRunner.runReadTx((tx) =>
		loadDoctorCaldavContextInTx(tx, params.organizationId, params.doctorUserId, deps),
	);
	if (!ctx.config.calendarUrl || !ctx.credential) {
		throw new CaldavGatewayError(
			"CALDAV_AUTH_FAILED",
			"CalDAV календарь врача не настроен.",
			400,
		);
	}

	// 2. External CalDAV REPORT strictly OUTSIDE PG TX
	const client = buildCaldavClient(
		params.organizationId,
		ctx.config,
		ctx.credential,
		deps,
	);
	const report = await client.reportEvents({
		defaultTimezone: ctx.clinicTimezone,
		syncToken: ctx.config.syncToken,
	});

	const externalBusyEvents: ParsedInboundCaldavEvent[] = report.events.filter(
		(evt) => evt.isBusy && !evt.uid.startsWith("dente-apt-"),
	);

	// 3. Short WRITE TX: store anonymized busy blocks & detect overlaps with clinic appointments
	const writeOutcome = await txRunner.runWriteTx(async (tx) => {
		const existingClinicAppointments = await tx
			.select({
				id: appointments.id,
				startsAt: appointments.startsAt,
				endsAt: appointments.endsAt,
				status: appointments.status,
			})
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, params.organizationId),
					eq(appointments.doctorUserId, params.doctorUserId),
				),
			)
			.orderBy(asc(appointments.startsAt))
			.limit(500);

		const conflictIds = new Set<string>();
		let blockedSlotsCreated = 0;

		for (const busy of externalBusyEvents) {
			const startMs = busy.startsAtUtc.getTime();
			const endMs = busy.endsAtUtc.getTime();
			for (const apt of existingClinicAppointments) {
				if (apt.status === "cancelled" || apt.status === "no_show") continue;
				const aptStart = apt.startsAt.getTime();
				const aptEnd = apt.endsAt.getTime();
				if (startMs < aptEnd && endMs > aptStart) {
					conflictIds.add(apt.id);
				}
			}

			const localStart = formatInClinicTz(
				busy.startsAtUtc,
				ctx.clinicTimezone,
				"YYYY-MM-DD HH:mm",
			);
			const localEnd = formatInClinicTz(
				busy.endsAtUtc,
				ctx.clinicTimezone,
				"YYYY-MM-DD HH:mm",
			);
			const reservationTag = `caldav:${params.doctorUserId}:${busy.uid}`;

			const [existingRes] = await tx
				.select({ id: scheduleTimeReservations.id })
				.from(scheduleTimeReservations)
				.where(
					and(
						eq(scheduleTimeReservations.organizationId, params.organizationId),
						eq(scheduleTimeReservations.reservationType, "caldav_busy"),
						eq(scheduleTimeReservations.chairName, reservationTag),
					),
				)
				.limit(1);

			if (existingRes) {
				await tx
					.update(scheduleTimeReservations)
					.set({
						startTime: localStart,
						endTime: localEnd,
						bookingLocked: true,
						note: "Личное время врача (внешний календарь)",
					})
					.where(
						and(
							eq(scheduleTimeReservations.id, existingRes.id),
							eq(scheduleTimeReservations.organizationId, params.organizationId),
						),
					);
			} else {
				await tx.insert(scheduleTimeReservations).values({
					organizationId: params.organizationId,
					chairName: reservationTag,
					reservationType: "caldav_busy",
					startTime: localStart,
					endTime: localEnd,
					bookingLocked: true,
					hatchingStyle: "diagonal_slate",
					note: "Личное время врача (внешний календарь)",
				});
				blockedSlotsCreated += 1;
			}
		}

		if (report.syncToken) {
			await upsertSettingInTx(
				tx,
				params.organizationId,
				params.actorUserId,
				settingKeyForDoctor(params.doctorUserId, "sync_token"),
				report.syncToken,
			);
		}

		await recordSyncStatusInTx(tx, {
			organizationId: params.organizationId,
			doctorUserId: params.doctorUserId,
			calendarId: ctx.config.calendarUrl,
			status: conflictIds.size > 0 ? "conflict" : "synced",
			errorMessage:
				conflictIds.size > 0
					? `Пересечений с записями клиники: ${conflictIds.size}`
					: null,
		});

		return {
			blockedSlotsCreated,
			conflictAppointmentIds: Array.from(conflictIds),
		};
	});

	return {
		fetchedCount: report.events.length,
		blockedSlotsCreated: writeOutcome.blockedSlotsCreated,
		conflictsDetected: writeOutcome.conflictAppointmentIds.length,
		conflictAppointmentIds: writeOutcome.conflictAppointmentIds,
		...(report.syncToken ? { nextSyncToken: report.syncToken } : {}),
	};
}

export async function probeDoctorCaldavHealth(
	txRunner: CalendarTxRunner,
	organizationId: string,
	doctorUserId: string,
	deps: CalendarSyncServiceDeps = {},
): Promise<{
	readonly ok: boolean;
	readonly latencyMs: number;
	readonly humanMessageRu: string;
	readonly ctag?: string | undefined;
	readonly syncToken?: string | undefined;
}> {
	const startedAt = Date.now();
	const ctx = await txRunner.runReadTx((tx) =>
		loadDoctorCaldavContextInTx(tx, organizationId, doctorUserId, deps),
	);
	if (!ctx.config.calendarUrl || !ctx.credential) {
		return {
			ok: false,
			latencyMs: 0,
			humanMessageRu: "Внешний календарь CalDAV не настроен",
		};
	}

	try {
		const client = buildCaldavClient(
			organizationId,
			ctx.config,
			ctx.credential,
			deps,
		);
		const meta = await client.propfindCollection();
		return {
			ok: true,
			latencyMs: Math.max(0, Date.now() - startedAt),
			humanMessageRu: "Связь с сервером CalDAV работает",
			...(meta.ctag ? { ctag: meta.ctag } : {}),
			...(meta.syncToken ? { syncToken: meta.syncToken } : {}),
		};
	} catch (err: unknown) {
		return {
			ok: false,
			latencyMs: Math.max(0, Date.now() - startedAt),
			humanMessageRu:
				err instanceof Error
					? err.message
					: "Не удалось подключиться к серверу CalDAV",
		};
	}
}

async function recordSyncStatusInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly doctorUserId: string;
		readonly calendarId: string;
		readonly status: string;
		readonly errorMessage: string | null;
	},
): Promise<void> {
	const [existing] = await tx
		.select({ id: yandexCalendarSyncs.id })
		.from(yandexCalendarSyncs)
		.where(
			and(
				eq(yandexCalendarSyncs.organizationId, params.organizationId),
				eq(yandexCalendarSyncs.doctorId, params.doctorUserId),
			),
		)
		.limit(1);

	const now = new Date();
	if (existing) {
		await tx
			.update(yandexCalendarSyncs)
			.set({
				yandexCalendarId: params.calendarId,
				syncStatus: params.status,
				lastSyncAt: now,
				errorMessage: params.errorMessage,
			})
			.where(
				and(
					eq(yandexCalendarSyncs.id, existing.id),
					eq(yandexCalendarSyncs.organizationId, params.organizationId),
				),
			);
	} else {
		await tx.insert(yandexCalendarSyncs).values({
			organizationId: params.organizationId,
			doctorId: params.doctorUserId,
			yandexCalendarId: params.calendarId,
			syncStatus: params.status,
			lastSyncAt: now,
			errorMessage: params.errorMessage,
		});
	}
}
