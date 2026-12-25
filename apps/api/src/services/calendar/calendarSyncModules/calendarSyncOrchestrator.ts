import { createApiLogger, safeLogError } from "../../../observability/index.js";
import {
	buildIntegrationAuthMessageRu,
	isTokenExpiredAt,
	type IntegrationConnectionStatus,
} from "../../../routes/integrations/integrationAuthHealth.js";
import {
	type CaldavAuthConfig,
	CaldavClient,
	CaldavGatewayError,
} from "../caldavClient.js";
import {
	buildCaldavEventIcs,
	type ParsedInboundCaldavEvent,
} from "../icalGenerator.js";
import {
	applyInboundBusyBlocksInTx,
	loadUpcomingAppointmentsForCaldavInTx,
	persistOutboundSyncMetadataInTx,
	recordSyncStatusInTx,
} from "./calendarAppointmentsRepo.js";
import {
	loadDoctorCaldavContextInTx,
	persistDoctorCalendarAuthStatusInTx,
} from "./calendarConfigRepo.js";
import { buildZeroPhiCalendarEventInput } from "./calendarFeedToken.pure.js";
import type {
	CalendarSyncServiceDeps,
	CalendarTxRunner,
	DoctorCaldavPublicConfig,
	InboundCaldavSyncResult,
	OutboundCaldavSyncResult,
} from "./calendarSync.types.js";

const logger = createApiLogger("calendarSyncService");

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

async function persistCalendarFailureStatus(
	txRunner: CalendarTxRunner,
	params: {
		readonly organizationId: string;
		readonly doctorUserId: string;
		readonly actorUserId: string;
		readonly calendarUrl: string;
		readonly status: IntegrationConnectionStatus;
		readonly errorMessage: string;
	},
): Promise<void> {
	await txRunner.runWriteTx(async (tx) => {
		await persistDoctorCalendarAuthStatusInTx(tx, {
			organizationId: params.organizationId,
			doctorUserId: params.doctorUserId,
			actorUserId: params.actorUserId,
			authStatus: params.status,
		});
		if (params.calendarUrl) {
			await recordSyncStatusInTx(tx, {
				organizationId: params.organizationId,
				doctorUserId: params.doctorUserId,
				calendarId: params.calendarUrl,
				status: params.status,
				errorMessage: params.errorMessage,
			});
		}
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
				"Внешний календарь врача не настроен. Укажите адрес календаря и ключ доступа.",
				400,
			);
		}
		const aptRows = await loadUpcomingAppointmentsForCaldavInTx(
			tx,
			params.organizationId,
			params.doctorUserId,
			fromDate,
		);

		return { ctx, aptRows };
	});

	if (isTokenExpiredAt(preflight.ctx.config.tokenExpiresAt)) {
		const expiredMsg = buildIntegrationAuthMessageRu({
			status: "expired",
			integrationName: "Внешний календарь",
			expiresAtIso: preflight.ctx.config.tokenExpiresAt,
			clinicTimezone: preflight.ctx.clinicTimezone,
		});
		await persistCalendarFailureStatus(txRunner, {
			organizationId: params.organizationId,
			doctorUserId: params.doctorUserId,
			actorUserId: params.actorUserId,
			calendarUrl: preflight.ctx.config.calendarUrl,
			status: "expired",
			errorMessage: expiredMsg,
		});
		throw new CaldavGatewayError("CALDAV_AUTH_FAILED", expiredMsg, 401);
	}

	// 2. External CalDAV HTTP strictly OUTSIDE PG TX
	const client = buildCaldavClient(
		params.organizationId,
		preflight.ctx.config,
		preflight.ctx.credential ?? "",
		deps,
	);

	let collectionMeta: Awaited<ReturnType<CaldavClient["propfindCollection"]>>;
	try {
		collectionMeta = await client.propfindCollection();
	} catch (err: unknown) {
		if (err instanceof CaldavGatewayError && err.code === "CALDAV_AUTH_FAILED") {
			const reauthMsg = buildIntegrationAuthMessageRu({
				status: "reauth_required",
				integrationName: "Внешний календарь",
				clinicTimezone: preflight.ctx.clinicTimezone,
			});
			await persistCalendarFailureStatus(txRunner, {
				organizationId: params.organizationId,
				doctorUserId: params.doctorUserId,
				actorUserId: params.actorUserId,
				calendarUrl: preflight.ctx.config.calendarUrl,
				status: "reauth_required",
				errorMessage: reauthMsg,
			});
		} else if (err instanceof CaldavGatewayError && err.code === "CALDAV_TIMEOUT") {
			await persistCalendarFailureStatus(txRunner, {
				organizationId: params.organizationId,
				doctorUserId: params.doctorUserId,
				actorUserId: params.actorUserId,
				calendarUrl: preflight.ctx.config.calendarUrl,
				status: "network_error",
				errorMessage: err.message,
			});
		}
		throw err;
	}
	const nextEtagMap: Record<string, string> = { ...preflight.ctx.config.etagMap };
	let pushedCount = 0;
	let skippedCount = 0;
	let conflictCount = 0;

	for (const row of preflight.aptRows) {
		const uid = `dente-apt-${row.id}@dente-crm`;
		const icsBody = buildCaldavEventIcs({
			event: buildZeroPhiCalendarEventInput(
				row,
				preflight.ctx.config.disclosureMode,
			),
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
				err.code === "CALDAV_AUTH_FAILED"
			) {
				const reauthMsg = buildIntegrationAuthMessageRu({
					status: "reauth_required",
					integrationName: "Внешний календарь",
					clinicTimezone: preflight.ctx.clinicTimezone,
				});
				await persistCalendarFailureStatus(txRunner, {
					organizationId: params.organizationId,
					doctorUserId: params.doctorUserId,
					actorUserId: params.actorUserId,
					calendarUrl: preflight.ctx.config.calendarUrl,
					status: "reauth_required",
					errorMessage: reauthMsg,
				});
				throw err;
			}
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
		await persistDoctorCalendarAuthStatusInTx(tx, {
			organizationId: params.organizationId,
			doctorUserId: params.doctorUserId,
			actorUserId: params.actorUserId,
			authStatus: "connected",
		});
		await persistOutboundSyncMetadataInTx(tx, {
			organizationId: params.organizationId,
			doctorUserId: params.doctorUserId,
			actorUserId: params.actorUserId,
			calendarUrl: preflight.ctx.config.calendarUrl,
			nextEtagMap,
			syncToken: collectionMeta.syncToken,
			conflictCount,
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
			"Внешний календарь врача не настроен.",
			400,
		);
	}

	if (isTokenExpiredAt(ctx.config.tokenExpiresAt)) {
		const expiredMsg = buildIntegrationAuthMessageRu({
			status: "expired",
			integrationName: "Внешний календарь",
			expiresAtIso: ctx.config.tokenExpiresAt,
			clinicTimezone: ctx.clinicTimezone,
		});
		await persistCalendarFailureStatus(txRunner, {
			organizationId: params.organizationId,
			doctorUserId: params.doctorUserId,
			actorUserId: params.actorUserId,
			calendarUrl: ctx.config.calendarUrl,
			status: "expired",
			errorMessage: expiredMsg,
		});
		throw new CaldavGatewayError("CALDAV_AUTH_FAILED", expiredMsg, 401);
	}

	// 2. External CalDAV REPORT strictly OUTSIDE PG TX
	const client = buildCaldavClient(
		params.organizationId,
		ctx.config,
		ctx.credential,
		deps,
	);
	let report: Awaited<ReturnType<CaldavClient["reportEvents"]>>;
	try {
		report = await client.reportEvents({
			defaultTimezone: ctx.clinicTimezone,
			syncToken: ctx.config.syncToken,
		});
	} catch (err: unknown) {
		if (err instanceof CaldavGatewayError && err.code === "CALDAV_AUTH_FAILED") {
			const reauthMsg = buildIntegrationAuthMessageRu({
				status: "reauth_required",
				integrationName: "Внешний календарь",
				clinicTimezone: ctx.clinicTimezone,
			});
			await persistCalendarFailureStatus(txRunner, {
				organizationId: params.organizationId,
				doctorUserId: params.doctorUserId,
				actorUserId: params.actorUserId,
				calendarUrl: ctx.config.calendarUrl,
				status: "reauth_required",
				errorMessage: reauthMsg,
			});
		} else if (err instanceof CaldavGatewayError && err.code === "CALDAV_TIMEOUT") {
			await persistCalendarFailureStatus(txRunner, {
				organizationId: params.organizationId,
				doctorUserId: params.doctorUserId,
				actorUserId: params.actorUserId,
				calendarUrl: ctx.config.calendarUrl,
				status: "network_error",
				errorMessage: err.message,
			});
		}
		throw err;
	}

	const externalBusyEvents: ParsedInboundCaldavEvent[] = report.events.filter(
		(evt) => evt.isBusy && !evt.uid.startsWith("dente-apt-"),
	);

	// 3. Short WRITE TX: store anonymized busy blocks & detect overlaps with clinic appointments
	const writeOutcome = await txRunner.runWriteTx(async (tx) => {
		await persistDoctorCalendarAuthStatusInTx(tx, {
			organizationId: params.organizationId,
			doctorUserId: params.doctorUserId,
			actorUserId: params.actorUserId,
			authStatus: "connected",
		});
		return applyInboundBusyBlocksInTx(tx, {
			organizationId: params.organizationId,
			doctorUserId: params.doctorUserId,
			actorUserId: params.actorUserId,
			calendarUrl: ctx.config.calendarUrl,
			clinicTimezone: ctx.clinicTimezone,
			externalBusyEvents,
			syncToken: report.syncToken,
		});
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
	readonly status: IntegrationConnectionStatus;
	readonly needsReauth: boolean;
	readonly retryable: boolean;
	readonly latencyMs: number;
	readonly humanMessageRu: string;
	readonly tokenExpiresAt?: string | null | undefined;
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
			status: "not_configured",
			needsReauth: false,
			retryable: false,
			latencyMs: 0,
			humanMessageRu: "Внешний календарь ещё не подключён.",
		};
	}

	if (isTokenExpiredAt(ctx.config.tokenExpiresAt)) {
		const expiredMsg = buildIntegrationAuthMessageRu({
			status: "expired",
			integrationName: "Внешний календарь",
			expiresAtIso: ctx.config.tokenExpiresAt,
			clinicTimezone: ctx.clinicTimezone,
		});
		await persistCalendarFailureStatus(txRunner, {
			organizationId,
			doctorUserId,
			actorUserId: doctorUserId,
			calendarUrl: ctx.config.calendarUrl,
			status: "expired",
			errorMessage: expiredMsg,
		});
		return {
			ok: false,
			status: "expired",
			needsReauth: true,
			retryable: false,
			latencyMs: 0,
			tokenExpiresAt: ctx.config.tokenExpiresAt,
			humanMessageRu: expiredMsg,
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
		await txRunner.runWriteTx((tx) =>
			persistDoctorCalendarAuthStatusInTx(tx, {
				organizationId,
				doctorUserId,
				actorUserId: doctorUserId,
				authStatus: "connected",
			}),
		);
		return {
			ok: true,
			status: "connected",
			needsReauth: false,
			retryable: false,
			latencyMs: Math.max(0, Date.now() - startedAt),
			tokenExpiresAt: ctx.config.tokenExpiresAt,
			humanMessageRu: "Связь с внешним календарём работает",
			...(meta.ctag ? { ctag: meta.ctag } : {}),
			...(meta.syncToken ? { syncToken: meta.syncToken } : {}),
		};
	} catch (err: unknown) {
		const latencyMs = Math.max(0, Date.now() - startedAt);
		if (err instanceof CaldavGatewayError && err.code === "CALDAV_AUTH_FAILED") {
			const reauthMsg = buildIntegrationAuthMessageRu({
				status: "reauth_required",
				integrationName: "Внешний календарь",
				clinicTimezone: ctx.clinicTimezone,
			});
			await persistCalendarFailureStatus(txRunner, {
				organizationId,
				doctorUserId,
				actorUserId: doctorUserId,
				calendarUrl: ctx.config.calendarUrl,
				status: "reauth_required",
				errorMessage: reauthMsg,
			});
			return {
				ok: false,
				status: "reauth_required",
				needsReauth: true,
				retryable: false,
				latencyMs,
				tokenExpiresAt: ctx.config.tokenExpiresAt,
				humanMessageRu: reauthMsg,
			};
		}
		const networkMsg = buildIntegrationAuthMessageRu({
			status: "network_error",
			integrationName: "Внешний календарь",
			clinicTimezone: ctx.clinicTimezone,
		});
		await persistCalendarFailureStatus(txRunner, {
			organizationId,
			doctorUserId,
			actorUserId: doctorUserId,
			calendarUrl: ctx.config.calendarUrl,
			status: "network_error",
			errorMessage: networkMsg,
		});
		return {
			ok: false,
			status: "network_error",
			needsReauth: false,
			retryable: true,
			latencyMs,
			tokenExpiresAt: ctx.config.tokenExpiresAt,
			humanMessageRu: networkMsg,
		};
	}
}
