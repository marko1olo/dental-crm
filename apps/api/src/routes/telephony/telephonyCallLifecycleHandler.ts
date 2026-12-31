import { isValidUuid } from "@dental/shared";
import { and, asc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import {
	defineStreamRoute,
	defineTenantMutation,
} from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/client.js";
import {
	onTenantTxCommit,
	withTenantWriteCtx,
} from "../../db/rls.js";
import { withCrossTenantInfra } from "../../security/publicTokenResolver.js";
import { communicationEvents, crmLeads, patients } from "../../db/schema.js";
import { requireVerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import {
	buildTelephonyLeadAdvisoryLockKey,
	findActivePatientByPhoneInTx,
} from "../../services/telephony/telephonyPatientLookup.js";
import {
	detectMarketingAttribution,
	normalizePhoneNumber,
	validateSsrfSafeRecordingUrl,
} from "../../services/telephony/telephonySecurity.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { maskRecordingUrlForLog } from "./telephonyRecordingStreamHandler.js";
import {
	escapeLikePattern,
	telephonyAnswerCallBodySchema,
	telephonyEndCallBodySchema,
} from "./types.js";

export interface AnswerCallBody {
	callId: string;
	phone: string;
	patientId?: string | undefined;
	lineId?: 1 | 2 | undefined;
	utm_source?: string | undefined;
	utm_campaign?: string | undefined;
	utm_medium?: string | undefined;
	advertising_channel?: string | undefined;
	virtualNumber?: string | undefined;
}

export interface EndCallBody {
	callId: string;
	phone: string;
	patientId?: string | undefined;
	direction?: "inbound" | "outbound" | undefined;
	durationSeconds?: number | undefined;
	recordingUrl?: string | undefined;
	outcome?: string | undefined;
	notes?: string | undefined;
	utm_source?: string | undefined;
	utm_campaign?: string | undefined;
	utm_medium?: string | undefined;
	advertising_channel?: string | undefined;
	virtualNumber?: string | undefined;
}

const TELEPHONY_LIFECYCLE_PERMISSION = {
	anyOf: ["schedule.write", "communications.write"],
} as const;

const TELEPHONY_LIFECYCLE_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

function readRawOrgIdParam(params: unknown): string | undefined {
	if (
		typeof params === "object" &&
		params !== null &&
		"organizationId" in params &&
		typeof params.organizationId === "string"
	) {
		return params.organizationId;
	}
	return undefined;
}

async function executeAnswerCallInTx(params: {
	tx: TenantDb;
	resolvedOrgId: string;
	rawOrgId: string | undefined;
	request: FastifyRequest;
	reply: FastifyReply;
}) {
	const { tx, resolvedOrgId, rawOrgId, request, reply } = params;
	if (rawOrgId && rawOrgId !== resolvedOrgId) {
		reply.status(403);
		return {
			error: "OrganizationMismatch",
			message: "Несовпадение идентификатора организации",
		};
	}

	const parsedBody = telephonyAnswerCallBodySchema.safeParse(request.body ?? {});
	if (!parsedBody.success) {
		reply.status(400);
		return {
			error: "ValidationError",
			message: "Некорректные параметры ответа на звонок",
		};
	}

	const body = parsedBody.data;
	const rawIdempotencyKey = request.headers["idempotency-key"] || request.headers["x-idempotency-key"];
	const idempotencyKey = typeof rawIdempotencyKey === "string" && rawIdempotencyKey.trim()
		? rawIdempotencyKey.trim()
		: `telephony:lead:answer:${resolvedOrgId}:${body.callId}`;
	const callerPhone = normalizePhoneNumber(body.phone);
	const callId = body.callId;
	const now = new Date().toISOString();

	// Постоянный лид регистрируется при ответе на звонок (event: "answered"), исключая спам первого гудка
	if (callerPhone.isValid && callerPhone.national10.length >= 7) {
		const escapedNational10 = escapeLikePattern(callerPhone.national10);
		const leadLockKey = buildTelephonyLeadAdvisoryLockKey(
			resolvedOrgId,
			callerPhone.national10,
		);
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(${leadLockKey}))`,
		);

		let targetPatientId: string | null = null;
		if (body.patientId && isValidUuid(body.patientId)) {
			const [patientRow] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(
						eq(patients.id, body.patientId),
						eq(patients.organizationId, resolvedOrgId),
					),
				)
				.limit(1);
			if (!patientRow) {
				reply.status(404);
				return {
					error: "PatientNotFound",
					message: "Пациент не найден в вашей клинике.",
				};
			}
			targetPatientId = patientRow.id;
		}
		if (!targetPatientId) {
			const activePatient = await findActivePatientByPhoneInTx(tx, {
				organizationId: resolvedOrgId,
				normalized: callerPhone,
			});
			targetPatientId = activePatient?.id || null;
		}

		if (!targetPatientId) {
			const existingLead = await tx
				.select({ id: crmLeads.id })
				.from(crmLeads)
				.where(
					and(
						eq(crmLeads.organizationId, resolvedOrgId),
						or(
							eq(crmLeads.phone, callerPhone.e164),
							ilike(crmLeads.phone, `%${escapedNational10}%`),
							callId ? sql`${crmLeads.metadata}->>'callId' = ${callId}` : sql`false`,
							sql`${crmLeads.metadata}->>'idempotencyKey' = ${idempotencyKey}`,
						),
					),
				)
				.limit(1);

			if (existingLead.length === 0) {
				const attribution = detectMarketingAttribution({
					utm_source: body.utm_source,
					utm_campaign: body.utm_campaign,
					utm_medium: body.utm_medium,
					advertising_channel: body.advertising_channel,
					targetRaw: body.virtualNumber,
				});
				await tx.insert(crmLeads).values({
					organizationId: resolvedOrgId,
					name: `Входящий звонок ${callerPhone.e164}`,
					patientName: `Звонок ${callerPhone.e164}`,
					phone: callerPhone.e164,
					source: attribution.channel || "telephony",
					status: "new",
					notes: `Лид из принятого входящего звонка (call_id: ${callId})`,
					metadata: {
						idempotencyKey,
						utm_source: body.utm_source || null,
						utm_campaign: body.utm_campaign || null,
						utm_medium: body.utm_medium || null,
						advertising_channel: attribution.channel,
						channelLabel: attribution.channelLabel,
						virtualNumber: body.virtualNumber || null,
						callId,
					},
					stageEnteredAt: new Date(),
					priority: "normal",
				});
			}
		}
	}

	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(resolvedOrgId, {
			type: "TELEPHONY_CALL_ANSWERED",
			payload: {
				callId,
				phone: callerPhone.isValid ? callerPhone.e164 : body.phone,
				patientId: body.patientId || null,
				lineId: body.lineId || 1,
				answeredAt: now,
			},
		});
	});

	reply.status(200);
	return {
		success: true,
		callId,
		status: "answered",
		answeredAt: now,
	};
}

export async function handleAnswerCall(
	request: FastifyRequest<{
		Params: { organizationId?: string };
		Body: AnswerCallBody;
	}>,
	reply: FastifyReply,
) {
	const principal = await requireVerifiedPrincipal(
		request,
		reply,
		TELEPHONY_LIFECYCLE_PERMISSION,
		TELEPHONY_LIFECYCLE_AUTH_OPTIONS,
	);
	if (!principal) return reply;
	const rawOrgId = readRawOrgIdParam(request.params);
	return withTenantWriteCtx(principal.organizationId, (tx) =>
		executeAnswerCallInTx({
			tx,
			resolvedOrgId: principal.organizationId,
			rawOrgId,
			request,
			reply,
		}),
	);
}

async function executeEndCall(params: {
	orgId: string;
	rawOrgId: string | undefined;
	runWriteTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	request: FastifyRequest;
	reply: FastifyReply;
}) {
	const { orgId, rawOrgId, runWriteTx, request, reply } = params;
	if (rawOrgId && rawOrgId !== orgId) {
		return reply.status(403).send({
			error: "OrganizationMismatch",
			message: "Несовпадение идентификатора организации",
		});
	}

	const parsedBody = telephonyEndCallBodySchema.safeParse(request.body ?? {});
	if (!parsedBody.success) {
		return reply.status(400).send({
			error: "ValidationError",
			message: "Некорректные параметры завершения звонка",
		});
	}

	const body = parsedBody.data;
	const rawIdempotencyKey = request.headers["idempotency-key"] || request.headers["x-idempotency-key"];
	const idempotencyKey = typeof rawIdempotencyKey === "string" && rawIdempotencyKey.trim()
		? rawIdempotencyKey.trim()
		: `telephony:end:${orgId}:${body.callId}`;
	const callerPhone = normalizePhoneNumber(body.phone);
	const callId = body.callId;
	const parsedDuration = body.durationSeconds ?? NaN;
	const durationSeconds = Number.isFinite(parsedDuration) && parsedDuration > 0
		? Math.min(Math.floor(parsedDuration), 86400 * 7)
		: null;
	const isCompleted = durationSeconds !== null && durationSeconds > 0;
	const phoneStr = callerPhone.isValid ? callerPhone.e164 : (body.phone || "не указан");
	const escapedNational10 = escapeLikePattern(callerPhone.national10);

	// Validate recording URL SSRF safety strictly outside PG TX
	let verifiedRecordingUrl: string | null = null;
	if (body.recordingUrl?.trim()) {
		const ssrf = await validateSsrfSafeRecordingUrl(body.recordingUrl.trim());
		if (ssrf.valid) {
			verifiedRecordingUrl = body.recordingUrl.trim();
		} else {
			request.log.warn(
				{ url: maskRecordingUrlForLog(body.recordingUrl.trim()), err: ssrf.error },
				"[Telephony] SSRF rejected recordingUrl on endCall",
			);
		}
	}

	const endCallOutcome = await runWriteTx(async (tx) => {
		let targetPatientId: string | null = null;
		if (body.patientId && isValidUuid(body.patientId)) {
			const [patientRow] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(
						eq(patients.id, body.patientId),
						eq(patients.organizationId, orgId),
					),
				)
				.limit(1);
			if (!patientRow) {
				return { kind: "patient_not_found" as const };
			}
			targetPatientId = patientRow.id;
		} else if (callerPhone.isValid && callerPhone.national10.length >= 7) {
			const activePatient = await findActivePatientByPhoneInTx(tx, {
				organizationId: orgId,
				normalized: callerPhone,
			});
			if (activePatient?.id) {
				targetPatientId = activePatient.id;
			}
		}

		const existingEvents = await tx
			.select({
				id: communicationEvents.id,
				recordingUrl: communicationEvents.recordingUrl,
				durationSeconds: communicationEvents.durationSeconds,
				message: communicationEvents.message,
			})
			.from(communicationEvents)
			.where(
				and(
					eq(communicationEvents.organizationId, orgId),
					or(
						eq(communicationEvents.providerCallId, callId),
						isValidUuid(callId) ? eq(communicationEvents.id, callId) : sql`false`,
					),
				),
			)
			.limit(1);

		if (existingEvents.length > 0 && existingEvents[0]) {
			const existing = existingEvents[0];
			const updatedMessage = body.notes
				? `${existing.message}\nЗаметка: ${body.notes}`
				: existing.message;
			await tx
				.update(communicationEvents)
				.set({
					...(targetPatientId ? { patientId: targetPatientId } : {}),
					status: isCompleted ? "completed" : "needs_call",
					message: updatedMessage,
					...(verifiedRecordingUrl ? { recordingUrl: verifiedRecordingUrl } : {}),
					...(durationSeconds !== null && (existing.durationSeconds === null || durationSeconds > 0)
						? { durationSeconds }
						: {}),
					...(idempotencyKey ? { idempotencyKey } : {}),
				})
				.where(
					and(
						eq(communicationEvents.id, existing.id),
						eq(communicationEvents.organizationId, orgId),
					),
				);
		} else {
			await tx.insert(communicationEvents).values({
				organizationId: orgId,
				providerCallId: callId,
				providerName: "telephony",
				patientId: targetPatientId || null,
				callerPhone: callerPhone.isValid ? callerPhone.e164 : (body.phone || null),
				channel: "phone",
				direction: body.direction === "outbound" ? "outbound" : "inbound",
				status: isCompleted ? "completed" : "needs_call",
				message: body.notes
					? `Звонок (${phoneStr}): ${body.notes}`
					: `Звонок (${phoneStr})`,
				recordingUrl: verifiedRecordingUrl,
				durationSeconds,
				idempotencyKey,
			});
		}

		// Если пациент не найден и телефон валиден — синхронизируем crmLeads в той же ACID транзакции
		if (!targetPatientId && callerPhone.isValid && callerPhone.national10.length >= 7) {
			const endLeadLockKey = buildTelephonyLeadAdvisoryLockKey(
				orgId,
				callerPhone.national10,
			);
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${endLeadLockKey}))`,
			);
			const existing = await tx
				.select({ id: crmLeads.id })
				.from(crmLeads)
				.where(
					and(
						eq(crmLeads.organizationId, orgId),
						or(
							eq(crmLeads.phone, callerPhone.e164),
							ilike(crmLeads.phone, `%${escapedNational10}%`),
							callId ? sql`${crmLeads.metadata}->>'callId' = ${callId}` : sql`false`,
							sql`${crmLeads.metadata}->>'idempotencyKey' = ${idempotencyKey}`,
						),
					),
				)
				.limit(1);

			if (existing.length > 0 && existing[0]?.id) {
				await tx
					.update(crmLeads)
					.set({
						lastContactedAt: new Date(),
						...(body.notes ? { notes: body.notes } : {}),
					})
					.where(
						and(
							eq(crmLeads.id, existing[0].id),
							eq(crmLeads.organizationId, orgId),
						),
					);
			} else {
				const attribution = detectMarketingAttribution({
					utm_source: body.utm_source,
					utm_campaign: body.utm_campaign,
					utm_medium: body.utm_medium,
					advertising_channel: body.advertising_channel,
					targetRaw: body.virtualNumber,
				});
				await tx.insert(crmLeads).values({
					organizationId: orgId,
					phone: callerPhone.e164,
					patientName: "Новый лид",
					name: "Новый лид",
					source: attribution.channel || "telephony",
					status: "new",
					lastContactedAt: new Date(),
					metadata: {
						idempotencyKey,
						utm_source: body.utm_source || null,
						utm_campaign: body.utm_campaign || null,
						utm_medium: body.utm_medium || null,
						advertising_channel: attribution.channel,
						channelLabel: attribution.channelLabel,
						virtualNumber: body.virtualNumber || null,
						callId,
					},
					...(body.notes ? { notes: body.notes } : {}),
				});
			}
		}

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(orgId, {
				type: "TELEPHONY_CALL_ENDED",
				payload: {
					callId,
					phone: phoneStr,
					durationSeconds: durationSeconds || 0,
					timestamp: new Date().toISOString(),
				},
			});
		});
		return { kind: "ok" as const };
	});

	if (endCallOutcome.kind === "patient_not_found") {
		return reply.status(404).send({
			error: "PatientNotFound",
			message: "Пациент не найден в вашей клинике.",
		});
	}

	return reply.status(200).send({
		success: true,
		callId,
		status: "ended",
		durationSeconds: durationSeconds || 0,
	});
}

export async function handleEndCall(
	request: FastifyRequest<{
		Params: { organizationId?: string };
		Body: EndCallBody;
	}>,
	reply: FastifyReply,
) {
	const principal = await requireVerifiedPrincipal(
		request,
		reply,
		TELEPHONY_LIFECYCLE_PERMISSION,
		TELEPHONY_LIFECYCLE_AUTH_OPTIONS,
	);
	if (!principal) return reply;
	const orgId = principal.organizationId;
	return executeEndCall({
		orgId,
		rawOrgId: readRawOrgIdParam(request.params),
		runWriteTx: (fn) => withTenantWriteCtx(orgId, fn),
		request,
		reply,
	});
}

export async function findStaleRingingCallCandidateOrgs(params: {
	readonly cutoff: Date;
	readonly limit?: number | undefined;
	readonly organizationIds?: readonly string[] | undefined;
}): Promise<string[]> {
	const safeLimit = Math.max(1, Math.min(500, Math.trunc(params.limit ?? 500)));
	const conditions = [
		eq(communicationEvents.channel, "phone"),
		eq(communicationEvents.status, "queued"),
		sql`${communicationEvents.createdAt} < ${params.cutoff}`,
		sql`(${communicationEvents.durationSeconds} IS NULL OR ${communicationEvents.durationSeconds} = 0)`,
	];
	if (params.organizationIds && params.organizationIds.length > 0) {
		conditions.push(inArray(communicationEvents.organizationId, [...params.organizationIds]));
	}
	const rows = await withCrossTenantInfra((tx) =>
		tx
			.select({ organizationId: communicationEvents.organizationId })
			.from(communicationEvents)
			.where(and(...conditions))
			.groupBy(communicationEvents.organizationId)
			.orderBy(
				asc(sql`MIN(${communicationEvents.createdAt})`),
				asc(communicationEvents.organizationId),
			)
			.limit(safeLimit),
	);
	return rows.map((r) => r.organizationId);
}

export async function cleanupStaleRingingCalls(
	organizationId?: string,
	timeoutSeconds = 300,
	externalTx?: TenantDb | undefined,
): Promise<{ cleanedCount: number }> {
	const cutoff = new Date(Date.now() - timeoutSeconds * 1000);
	const hasTenantOrg = Boolean(organizationId && isValidUuid(organizationId));

	const staleBaseConditions = [
		eq(communicationEvents.channel, "phone"),
		eq(communicationEvents.status, "queued"),
		sql`${communicationEvents.createdAt} < ${cutoff}`,
		sql`(${communicationEvents.durationSeconds} IS NULL OR ${communicationEvents.durationSeconds} = 0)`,
	];

	const runCleanup = async (tx: TenantDb, scopedOrgId?: string) => {
		const conditions = [...staleBaseConditions];
		if (scopedOrgId) {
			conditions.push(eq(communicationEvents.organizationId, scopedOrgId));
		}

		const stale = await tx
			.select({
				id: communicationEvents.id,
				organizationId: communicationEvents.organizationId,
				callerPhone: communicationEvents.callerPhone,
				providerCallId: communicationEvents.providerCallId,
			})
			.from(communicationEvents)
			.where(and(...conditions))
			.orderBy(asc(communicationEvents.id))
			.limit(100)
			.for("update", { skipLocked: true });

		if (stale.length === 0) {
			return { cleanedCount: 0 };
		}

		const idsByOrg = new Map<string, string[]>();
		for (const row of stale) {
			const list = idsByOrg.get(row.organizationId) ?? [];
			list.push(row.id);
			idsByOrg.set(row.organizationId, list);
		}

		let cleanedCount = 0;
		for (const [rowOrgId, ids] of idsByOrg) {
			const updated = await tx
				.update(communicationEvents)
				.set({
					status: "failed",
					message: sql`coalesce(${communicationEvents.message}, '') || ' [Авто-завершение: таймаут звонка >300с]'`,
				})
				.where(
					and(
						eq(communicationEvents.organizationId, rowOrgId),
						inArray(communicationEvents.id, ids),
					),
				)
				.returning({
					id: communicationEvents.id,
					organizationId: communicationEvents.organizationId,
					callerPhone: communicationEvents.callerPhone,
					providerCallId: communicationEvents.providerCallId,
				});

			cleanedCount += updated.length;
			for (const row of updated) {
				onTenantTxCommit(() => {
					wsBroker.broadcastToOrganization(row.organizationId, {
						type: "TELEPHONY_CALL_ENDED",
						payload: {
							callId: row.providerCallId || row.id,
							phone: row.callerPhone || "",
							durationSeconds: 0,
							timestamp: new Date().toISOString(),
						},
					});
				});
			}
		}

		return { cleanedCount };
	};

	if (externalTx) {
		return runCleanup(externalTx, hasTenantOrg ? organizationId : undefined);
	}
	if (hasTenantOrg && organizationId) {
		return withTenantWriteCtx(organizationId, (tx) => runCleanup(tx, organizationId));
	}
	const candidateOrgs = await findStaleRingingCallCandidateOrgs({
		cutoff,
		limit: 500,
	});
	let cleanedCount = 0;
	for (const orgId of candidateOrgs) {
		const res = await withTenantWriteCtx(orgId, (tx) => runCleanup(tx, orgId));
		cleanedCount += res.cleanedCount;
	}
	return { cleanedCount };
}

export async function handleCleanupStaleCalls(
	request: FastifyRequest<{ Params: { organizationId?: string } }>,
	reply: FastifyReply,
) {
	const principal = await requireVerifiedPrincipal(
		request,
		reply,
		TELEPHONY_LIFECYCLE_PERMISSION,
		TELEPHONY_LIFECYCLE_AUTH_OPTIONS,
	);
	if (!principal) return reply;
	const orgId = principal.organizationId;
	const rawOrgId = readRawOrgIdParam(request.params);
	if (rawOrgId && rawOrgId !== orgId) {
		return reply.status(403).send({
			error: "OrganizationMismatch",
			message: "Несовпадение идентификатора организации",
		});
	}
	const result = await cleanupStaleRingingCalls(orgId, 300);
	return reply.status(200).send({ success: true, ...result });
}

export const telephonyCallLifecycleRoutes: FastifyPluginAsync = async (server) => {
	defineTenantMutation(server, {
		method: "POST",
		path: "/calls/answer",
		permission: TELEPHONY_LIFECYCLE_PERMISSION,
		authOptions: TELEPHONY_LIFECYCLE_AUTH_OPTIONS,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) =>
			executeAnswerCallInTx({
				tx,
				resolvedOrgId: organizationId,
				rawOrgId: readRawOrgIdParam(request.params),
				request,
				reply,
			}),
	});

	defineStreamRoute(server, {
		method: "POST",
		path: "/calls/end",
		permission: TELEPHONY_LIFECYCLE_PERMISSION,
		authOptions: TELEPHONY_LIFECYCLE_AUTH_OPTIONS,
		handler: async ({ organizationId, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.status(401).send({
					error: "AuthRequired",
					message: "Требуется авторизация рабочего кабинета клиники.",
				});
			}
			return executeEndCall({
				orgId: organizationId,
				rawOrgId: readRawOrgIdParam(request.params),
				runWriteTx,
				request,
				reply,
			});
		},
	});
};
