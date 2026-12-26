import { isValidUuid } from "@dental/shared";
import { and, eq, ilike, or, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { onTenantTxCommit, withTenantWriteCtx } from "../../db/rls.js";
import { getApiContainerForRequest } from "../../di/createApiContainer.js";
import type { DomainEventBus, SystemClock } from "../../di/types.js";
import { communicationEvents, crmLeads, patients } from "../../db/schema.js";
import { explicitProductionModeActive } from "../../security/bypass.js";
import {
	authenticatePbxWebhook,
	normalizePhoneNumber,
} from "../../services/telephony/telephonySecurity.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { scheduleLeadDecisionsTriageEnrichment } from "../../services/leads/leadDecisionsTriageEnricher.js";
import { resolveWebhookOrgId } from "./telephonyEngine.js";
import {
	escapeLikePattern,
	type TelephonySmsWebhookPayload,
	type TelephonyWebhookPayload,
	telephonySmsWebhookPayloadSchema,
} from "./types.js";

export interface TelephonySmsHandlerDeps {
	readonly requireTimestamp?: boolean | undefined;
	readonly clock?: SystemClock | undefined;
	readonly eventBus?: Pick<DomainEventBus, "broadcastToOrganization"> | undefined;
}

export async function telephonySmsWebhookHandler(
	request: FastifyRequest,
	reply: FastifyReply,
	deps?: TelephonySmsHandlerDeps,
) {
	const container = getApiContainerForRequest(request);
	const clock = deps?.clock ?? container?.clock;
	const eventBus = deps?.eventBus ?? container?.infra.eventBus ?? wsBroker;
	const requireTimestamp =
		deps?.requireTimestamp ??
		container?.policies.requireTelephonySmsTimestamp ??
		explicitProductionModeActive();
	const rawPayload = request.body;
	if (!rawPayload || typeof rawPayload !== "object" || Array.isArray(rawPayload)) {
		return reply.status(400).send({ error: "InvalidPayload", message: "Request body must be a JSON object" });
	}

	const parsed = telephonySmsWebhookPayloadSchema.safeParse(rawPayload);
	if (!parsed.success) return reply.status(400).send({ error: "Missing 'from' or 'message'" });
	const data: TelephonySmsWebhookPayload = parsed.data;

	const callerPhone = normalizePhoneNumber(data.from || data.sender || data.phone);
	const messageText = (data.message || data.text || "").trim();
	if (!callerPhone.isValid || !messageText) return reply.status(400).send({ error: "Missing 'from' or 'message'" });

	const targetPhone = normalizePhoneNumber(data.to);
	// Досье S62-D5 (P3): сначала АУТЕНТИФИКАЦИЯ, потом доверие параметру пути.
	// Тенант резолвим только по DID (номеру клиники) — параметр :organizationId
	// из пути до проверки секрета провайдера не доверяется и не влияет на
	// выбор тенанта; после аутентификации расхождение с DID-тенантом отклоняется.
	const phoneResolvedOrgId = await resolveWebhookOrgId(undefined, targetPhone);
	if (!phoneResolvedOrgId) {
		return reply.status(404).send({ error: "OrganizationNotFound", message: "Tenant organization could not be resolved" });
	}

	const isAuthenticated = await authenticatePbxWebhook(request, reply, phoneResolvedOrgId, {
		...(data.from !== undefined ? { from: data.from } : {}),
		...(data.to !== undefined ? { to: data.to } : {}),
		...(data.phone !== undefined ? { phone: data.phone } : {}),
		...(data.message !== undefined ? { message: data.message } : {}),
		...(data.text !== undefined ? { text: data.text } : {}),
		...(data.call_id !== undefined ? { call_id: data.call_id } : {}),
		...(data.id !== undefined ? { id: data.id } : {}),
		...(data.timestamp !== undefined ? { timestamp: data.timestamp } : {}),
		...(data.hash !== undefined ? { hash: data.hash } : {}),
		...(data.sign !== undefined ? { sign: data.sign } : {}),
		...(data.signature !== undefined ? { signature: data.signature } : {}),
		...(data.crm_token !== undefined ? { crm_token: data.crm_token } : {}),
		...(data.vpbx_api_key !== undefined ? { vpbx_api_key: data.vpbx_api_key } : {}),
		...(data.api_key !== undefined ? { api_key: data.api_key } : {}),
		...(data.provider !== undefined ? { provider: data.provider } : {}),
	});
	if (!isAuthenticated) return reply;

	const resolvedOrgId = phoneResolvedOrgId;
	const paramsObj = request.params && typeof request.params === "object" ? request.params : null;
	const pathOrgId = paramsObj && "organizationId" in paramsObj && typeof paramsObj.organizationId === "string"
		? paramsObj.organizationId
		: undefined;
	if (pathOrgId && pathOrgId !== resolvedOrgId) {
		request.log.warn(
			{ pathOrgId, resolvedOrgId },
			"[TelephonySms] Webhook path organizationId does not match authenticated tenant",
		);
		return reply.status(403).send({ error: "TenantMismatch", message: "Webhook tenant mismatch" });
	}

	if (requireTimestamp && data.timestamp == null) {
		return reply.status(400).send({ error: "MissingTimestamp", message: "Webhook timestamp is required in production" });
	}

	if (data.timestamp != null) {
		let numTs = Number.NaN;
		if (typeof data.timestamp === "number") {
			numTs = data.timestamp;
		} else {
			const trimmedTs = String(data.timestamp).trim();
			if (/^\d+$/.test(trimmedTs)) {
				numTs = Number.parseInt(trimmedTs, 10);
			}
		}
		if (!Number.isFinite(numTs) || numTs <= 0) {
			return reply.status(400).send({ error: "InvalidTimestamp", message: "Malformed webhook timestamp" });
		}
		const msgTsSec = numTs > 1e11 ? Math.floor(numTs / 1000) : numTs;
		const nowSec = Math.floor((clock?.nowMs() ?? Date.now()) / 1000);
		if (Math.abs(nowSec - msgTsSec) > 300) {
			return reply.status(400).send({ error: "Timestamp drift window exceeded (>300s)" });
		}
	}

	const orgId = resolvedOrgId;
	const rawIdempotencyKey = request.headers["idempotency-key"] || request.headers["x-idempotency-key"];
	const idempotencyKey = typeof rawIdempotencyKey === "string" && rawIdempotencyKey.trim() ? rawIdempotencyKey.trim() : null;
	if (idempotencyKey && !isValidUuid(idempotencyKey)) {
		return reply.status(400).send({ error: "ValidationError", message: "Invalid Idempotency-Key format (UUID expected)" });
	}
	const escapedNational10 = escapeLikePattern(callerPhone.national10);

	try {
		return await withTenantWriteCtx(orgId, async (tx) => {
			const smsId = (data.sms_id || data.call_id || data.id || "").trim();
			if (smsId) {
				const existing = await tx
					.select({ id: communicationEvents.id })
					.from(communicationEvents)
					.where(
						and(
							eq(communicationEvents.organizationId, orgId),
							eq(communicationEvents.providerCallId, smsId),
						),
					)
					.limit(1);
				if (existing.length > 0) return { success: true, duplicate: true };
			}

			const searchPatient = await tx
				.select()
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, orgId),
						or(
							eq(patients.phone, callerPhone.e164),
							ilike(patients.phone, `%${escapedNational10}%`),
							sql`regexp_replace(coalesce(${patients.phone}, ''), '[^0-9]', '', 'g') LIKE ${`%${escapedNational10}%`}`,
						),
					),
				)
				.limit(1);
			const existingPatient = searchPatient[0] || null;

			let patientId: string | null = null;
			let smsLeadId: string | null = null;
			if (existingPatient) {
				patientId = existingPatient.id;
			} else if (callerPhone.isValid) {
				const existingLead = await tx
					.select({ id: crmLeads.id })
					.from(crmLeads)
					.where(
						and(
							eq(crmLeads.organizationId, orgId),
							or(
								eq(crmLeads.phone, callerPhone.e164),
								ilike(crmLeads.phone, `%${escapedNational10}%`),
							),
						),
					)
					.limit(1);

				if (existingLead.length > 0 && existingLead[0]?.id) {
					smsLeadId = existingLead[0].id;
					const smsNote = `Входящее SMS: ${messageText}`;
					await tx
						.update(crmLeads)
						.set({
							lastContactedAt: clock?.now() ?? new Date(),
							notes: sql`CASE WHEN ${crmLeads.notes} IS NULL OR ${crmLeads.notes} = '' THEN ${smsNote} ELSE ${crmLeads.notes} || E'\n' || ${smsNote} END`,
						})
						.where(
							and(
								eq(crmLeads.id, existingLead[0].id),
								eq(crmLeads.organizationId, orgId),
							),
						);
				} else {
					const [createdLead] = await tx
						.insert(crmLeads)
						.values({
							organizationId: orgId,
							phone: callerPhone.e164,
							patientName: `SMS Лид ${callerPhone.e164}`,
							name: `SMS Лид ${callerPhone.e164}`,
							source: "sms",
							status: "new",
							lastContactedAt: clock?.now() ?? new Date(),
							notes: `Входящее SMS: ${messageText}`,
						})
						.returning({ id: crmLeads.id });
					smsLeadId = createdLead?.id ?? null;
				}
			}

			const insertedEvents = await tx
				.insert(communicationEvents)
				.values({
					organizationId: orgId,
					providerCallId: smsId || null,
					patientId: patientId || null,
					callerPhone: callerPhone.e164,
					channel: "sms",
					direction: "inbound",
					status: "delivered",
					message: messageText,
					idempotencyKey,
				})
				.onConflictDoNothing({
					target: [communicationEvents.organizationId, communicationEvents.providerCallId],
				})
				.returning({ id: communicationEvents.id });
			if (smsId && insertedEvents.length === 0) {
				return { success: true, duplicate: true };
			}

			const finalSmsLeadId = smsLeadId;
			onTenantTxCommit(() => {
				eventBus.broadcastToOrganization(orgId, {
					type: "INBOX_NEW_MESSAGE",
					payload: {
						channel: "sms",
						patientId,
						phone: callerPhone.e164,
						text: messageText,
					},
				});
				if (finalSmsLeadId) {
					scheduleLeadDecisionsTriageEnrichment({
						organizationId: orgId,
						leadId: finalSmsLeadId,
						messageText,
						source: "sms",
						logger: request.log,
					});
				}
			});

			return { success: true };
		});
	} catch (err) {
		request.log.error(
			{ err, orgId },
			"[TelephonySms] Failed to persist SMS event in transaction",
		);
		return reply.status(500).send({
			error: "SmsPersistenceError",
			message: "Failed to persist communication event",
		});
	}
}

export const telephonySmsHandler = telephonySmsWebhookHandler;
