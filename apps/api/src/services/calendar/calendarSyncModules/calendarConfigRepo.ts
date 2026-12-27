import {
	assertValidIanaTimeZone,
	DEFAULT_CLINIC_TIMEZONE,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import {
	clinics,
	clinicSettingsV2,
	organizations,
	users,
} from "../../../db/schema.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import {
	evaluateStoredIntegrationHealth,
	isStoredTokenMarkedRevoked,
	isTokenExpiredAt,
	parseTokenExpiryIso,
	type IntegrationConnectionStatus,
} from "../../../routes/integrations/integrationAuthHealth.js";
import {
	resolveOperationalVaultSecret,
	upsertClinicSecret,
} from "../../settings/clinicSecretVaultService.js";
import { CaldavGatewayError } from "../caldavClient.js";
import {
	createSignedCalendarFeedToken,
	isPlainRecord,
	settingKeyForDoctor,
	vaultKeyForDoctor,
} from "./calendarFeedToken.pure.js";
import type {
	CaldavProviderKind,
	CalendarSyncServiceDeps,
	DoctorCaldavPublicConfig,
	LoadedDoctorCaldavContext,
	SaveCaldavConfigInput,
} from "./calendarSync.types.js";

const logger = createApiLogger("calendarSyncService");

export async function resolveClinicTimezoneAndNameInTx(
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
): Promise<LoadedDoctorCaldavContext> {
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
		settingKeyForDoctor(doctorUserId, "token_expires_at"),
		settingKeyForDoctor(doctorUserId, "auth_status"),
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
		logger.error(
			{ organizationId, doctorUserId, err: safeLogError(err) },
			"Failed to decrypt CalDAV credential from clinic vault; refusing fallback",
		);
		throw new CaldavGatewayError(
			"CALDAV_SECRET_DECRYPT_FAILED",
			"Не удалось расшифровать ключ внешнего календаря из хранилища клиники. Сохраните его заново в настройках.",
			500,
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

	const rawTokenExpiresAt = map.get(settingKeyForDoctor(doctorUserId, "token_expires_at"));
	const tokenExpiresAt =
		parseTokenExpiryIso(rawTokenExpiresAt) ??
		parseTokenExpiryIso(credential) ??
		parseTokenExpiryIso(doctorRow?.yandexCalendarToken);
	const rawAuthStatus = map.get(settingKeyForDoctor(doctorUserId, "auth_status"));
	const lastAuthStatus = typeof rawAuthStatus === "string" ? rawAuthStatus : null;
	const revoked = isStoredTokenMarkedRevoked(doctorRow?.yandexCalendarToken);

	const authHealth = evaluateStoredIntegrationHealth({
		isConfigured: Boolean(calendarUrl),
		hasCredential: Boolean(credential),
		tokenExpiresAt,
		lastAuthStatus,
		revoked,
		integrationName: "Внешний календарь",
		clinicTimezone,
	});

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
			tokenExpiresAt: authHealth.tokenExpiresAt,
			connectionStatus: authHealth.connectionStatus,
			needsReauth: authHealth.needsReauth,
			statusMessageRu: authHealth.statusMessageRu,
		},
		credential,
		clinicTimezone,
		clinicName,
		doctorName: doctorRow?.fullName?.trim() || "Врач",
	};
}

export async function persistDoctorCalendarAuthStatusInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly doctorUserId: string;
		readonly actorUserId: string;
		readonly authStatus: IntegrationConnectionStatus;
	},
): Promise<void> {
	await upsertSettingInTx(
		tx,
		params.organizationId,
		params.actorUserId,
		settingKeyForDoctor(params.doctorUserId, "auth_status"),
		params.authStatus,
	);
}

export async function upsertSettingInTx(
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

	if (input.tokenExpiresAt !== undefined) {
		await upsertSettingInTx(
			tx,
			input.organizationId,
			input.actorUserId,
			settingKeyForDoctor(input.doctorUserId, "token_expires_at"),
			parseTokenExpiryIso(input.tokenExpiresAt),
		);
	}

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
			reason: "Сохранение учётных данных внешнего календаря врача",
			tx,
		});
		const nextExpiry =
			input.tokenExpiresAt !== undefined
				? parseTokenExpiryIso(input.tokenExpiresAt)
				: parseTokenExpiryIso(input.passwordOrToken);
		await persistDoctorCalendarAuthStatusInTx(tx, {
			organizationId: input.organizationId,
			doctorUserId: input.doctorUserId,
			actorUserId: input.actorUserId,
			authStatus: isTokenExpiredAt(nextExpiry) ? "expired" : "connected",
		});
	} else if (input.tokenExpiresAt !== undefined) {
		const nextExpiry = parseTokenExpiryIso(input.tokenExpiresAt);
		await persistDoctorCalendarAuthStatusInTx(tx, {
			organizationId: input.organizationId,
			doctorUserId: input.doctorUserId,
			actorUserId: input.actorUserId,
			authStatus: isTokenExpiredAt(nextExpiry) ? "expired" : "connected",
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
