/**
 * mobileCompanionHandler.ts — Zero-ATS Android Companion bridge.
 *
 * Accepts opt-in call lifecycle events from the clinic's Android smartphone
 * (`POST /api/telephony/mobile-companion/event`) and exposes honest 24h device
 * activity (`GET /api/telephony/mobile-companion/status`).
 *
 * Security & correctness invariants:
 * - `organizationId` comes strictly from the verified auth principal (`defineTenantMutation` / `defineTenantQuery`).
 * - Idempotency per `(organizationId, callId, event)` is enforced under `pg_advisory_xact_lock`
 *   plus `communication_events.idempotency_key` and unique `(organization_id, provider_call_id)`.
 * - Reuses `handleRingingEvent`, `MissedCallService.handleMissedCall`, `handleEndedEvent`
 *   inside the same ACID transaction (zero nested `pg.Pool` checkout).
 */

import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/client.js";
import { onTenantTxCommit } from "../../db/rls.js";
import { communicationEvents, organizations } from "../../db/schema.js";
import { MissedCallService } from "../../services/telephony/missedCallService.js";
import { verifyClinicBridgeAccess } from "../../security/scopedBridgeAuth.js";
import { findActivePatientByPhoneInTx } from "../../services/telephony/telephonyPatientLookup.js";
import { normalizePhoneNumber } from "../../services/telephony/telephonySecurity.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { handleEndedEvent } from "./telephonyWebhookEndedService.js";
import { handleRingingEvent } from "./telephonyWebhookRingingService.js";

const MOBILE_COMPANION_PROVIDER = "mobile_companion";
const MOBILE_COMPANION_CALL_PREFIX = "mc:";
const DEVICE_TAG_RE = /^\[device:([^\]]{1,80})\]\s*/;

const MOBILE_COMPANION_ADMIN_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

// Zero-ATS Android companion bridge accepts staff auth, configured companion secret,
// or a clinic token explicitly scoped with `tokenScope: "mobile_companion"`.
const MOBILE_COMPANION_DEVICE_AUTH = {
	allowClinicTokenWithoutStaff: true,
} as const;

export const mobileCompanionEventBodySchema = z
	.object({
		event: z.enum(["ringing", "answered", "ended", "missed"]),
		phone: z.string().trim().min(3).max(64),
		durationSec: z.number().int().min(0).max(86400 * 7).optional(),
		callId: z.string().trim().min(1).max(160),
		deviceLabel: z.string().trim().min(1).max(120).optional(),
	})
	.strict();

export type MobileCompanionEventBody = z.infer<
	typeof mobileCompanionEventBodySchema
>;

function sanitizeDeviceLabel(raw: string | undefined): string {
	if (!raw) return "";
	return raw
		.replace(/[\r\n\[\]]+/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, 80);
}

function formatDevicePrefix(label: string): string {
	return label ? `[device:${label}] ` : "";
}

function extractDeviceLabel(message: string): string {
	const match = message.match(DEVICE_TAG_RE);
	return match?.[1]?.trim() ?? "";
}

function buildCompanionEventKey(
	organizationId: string,
	callId: string,
	event: MobileCompanionEventBody["event"],
): string {
	return `mc:${organizationId}:${callId}:${event}`;
}

function buildProviderCallId(callId: string): string {
	return `${MOBILE_COMPANION_CALL_PREFIX}${callId}`;
}

async function findExistingCompanionCall(
	tx: TenantDb,
	organizationId: string,
	providerCallId: string,
): Promise<{ id: string; status: string } | null> {
	const [existing] = await tx
		.select({
			id: communicationEvents.id,
			status: communicationEvents.status,
		})
		.from(communicationEvents)
		.where(
			and(
				eq(communicationEvents.organizationId, organizationId),
				eq(communicationEvents.providerCallId, providerCallId),
			),
		)
		.limit(1);
	return existing ?? null;
}

function isDuplicateTransition(
	existingStatus: string | undefined,
	incomingEvent: MobileCompanionEventBody["event"],
	durationSec: number | undefined,
): boolean {
	if (!existingStatus) return false;
	const effectiveEvent =
		incomingEvent === "ended" && durationSec === 0 ? "missed" : incomingEvent;
	switch (effectiveEvent) {
		case "ringing":
			return (
				existingStatus === "queued" ||
				existingStatus === "sent" ||
				existingStatus === "completed" ||
				existingStatus === "needs_call" ||
				existingStatus === "failed"
			);
		case "answered":
			return (
				existingStatus === "sent" ||
				existingStatus === "completed" ||
				existingStatus === "needs_call" ||
				existingStatus === "failed"
			);
		case "ended":
			return existingStatus === "completed";
		case "missed":
			return existingStatus === "needs_call" || existingStatus === "failed";
	}
}

export const mobileCompanionRoutes: FastifyPluginAsync = async (server) => {
	defineTenantQuery(server, {
		method: "GET",
		path: "/mobile-companion/status",
		permission: {
			anyOf: ["communications.read", "clinical.read", "settings.read"],
		},
		authOptions: MOBILE_COMPANION_ADMIN_AUTH,
		handler: async ({ organizationId, tx }) => {
			const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
			const rows = await tx
				.select({
					id: communicationEvents.id,
					message: communicationEvents.message,
					status: communicationEvents.status,
					createdAt: communicationEvents.createdAt,
				})
				.from(communicationEvents)
				.where(
					and(
						eq(communicationEvents.organizationId, organizationId),
						eq(communicationEvents.channel, "phone"),
						eq(communicationEvents.providerName, MOBILE_COMPANION_PROVIDER),
						gte(communicationEvents.createdAt, since),
					),
				)
				.orderBy(desc(communicationEvents.createdAt))
				.limit(100);

			const deviceMap = new Map<
				string,
				{
					deviceLabel: string;
					lastEventAt: string;
					eventsCount24h: number;
				}
			>();
			let missedCalls24h = 0;

			for (const row of rows) {
				if (row.status === "needs_call" || row.status === "failed") {
					missedCalls24h += 1;
				}
				const createdIso = row.createdAt.toISOString();
				const label = extractDeviceLabel(row.message) || "Смартфон клиники";
				const prev = deviceMap.get(label);
				if (prev) {
					prev.eventsCount24h += 1;
					if (createdIso > prev.lastEventAt) {
						prev.lastEventAt = createdIso;
					}
				} else {
					deviceMap.set(label, {
						deviceLabel: label,
						lastEventAt: createdIso,
						eventsCount24h: 1,
					});
				}
			}

			const connectedDevices = Array.from(deviceMap.values()).sort((a, b) =>
				b.lastEventAt.localeCompare(a.lastEventAt),
			);

			return {
				success: true,
				connectedDevices,
				totalEvents24h: rows.length,
				missedCalls24h,
				lastEventAt: rows[0]?.createdAt.toISOString() ?? null,
			};
		},
	});

	defineTenantMutation(server, {
		method: "POST",
		path: "/mobile-companion/event",
		permission: { anyOf: ["communications.write", "schedule.write"] },
		authOptions: MOBILE_COMPANION_DEVICE_AUTH,
		idempotency: "optional_header",
		bodySchema: mobileCompanionEventBodySchema,
		handler: async ({ organizationId, principal, tx, body, request, reply }) => {
			const bridgeAuth = verifyClinicBridgeAccess(request, principal, {
				secretEnvVar: "DENTE_MOBILE_COMPANION_SECRET",
				secretHeaderName: "x-dente-companion-secret",
				allowedScopes: ["mobile_companion"],
				allowPairedDeviceClaim: false,
				secretErrorCode: "MobileCompanionSecretRequired",
				secretErrorMessage:
					"Для приёма событий со смартфона клиники требуется корректный ключ интеграции.",
				claimErrorCode: "PairedDeviceRequired",
				claimErrorMessage:
					"Для отправки событий звонка нужен вход сотрудника, ключ интеграции или отдельный токен мобильного компаньона.",
			});
			if (!bridgeAuth.ok) {
				return reply.status(bridgeAuth.statusCode).send({
					error: bridgeAuth.error,
					message: bridgeAuth.message,
				});
			}

			const [orgRow] = await tx
				.select({ countryCode: organizations.countryCode })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);
			const callerPhone = normalizePhoneNumber(
				body.phone,
				orgRow?.countryCode ?? undefined,
			);
			if (!callerPhone.isValid) {
				return reply.status(400).send({
					error: "InvalidPhoneNumber",
					message:
						"Проверьте номер телефона: нужны минимум 7 цифр (например, +7 999 123-45-67).",
				});
			}

			const cleanCallId = body.callId.trim();
			const providerCallId = buildProviderCallId(cleanCallId);
			const deviceLabel = sanitizeDeviceLabel(body.deviceLabel);
			const devicePrefix = formatDevicePrefix(deviceLabel);
			const eventKey = buildCompanionEventKey(
				organizationId,
				cleanCallId,
				body.event,
			);

			const eventLockKey = `mc:${organizationId}:${cleanCallId}`;
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${eventLockKey}))`,
			);

			const existingCall = await findExistingCompanionCall(
				tx,
				organizationId,
				providerCallId,
			);
			if (isDuplicateTransition(existingCall?.status, body.event, body.durationSec)) {
				const effectiveEvent =
					body.event === "ended" && body.durationSec === 0
						? "missed"
						: body.event;
				return reply.status(200).send({
					success: true,
					duplicate: true,
					event: effectiveEvent,
					callId: cleanCallId,
					phone: callerPhone.e164,
				});
			}

			const emptyTarget = normalizePhoneNumber("");

			if (body.event === "missed" || (body.event === "ended" && body.durationSec === 0)) {
				const missed = await MissedCallService.handleMissedCall({
					organizationId,
					phone: callerPhone.e164,
					rawPhone: callerPhone.raw,
					callId: providerCallId,
					provider: MOBILE_COMPANION_PROVIDER,
					reason: body.event === "missed" ? "missed" : "zero_duration_hangup",
					tx,
					logger: request.log,
				});

				// Stamp providerName / idempotencyKey / deviceLabel for status & per-event dedup
				await tx
					.update(communicationEvents)
					.set({
						providerName: MOBILE_COMPANION_PROVIDER,
						idempotencyKey: eventKey,
						message: `${devicePrefix}Пропущенный звонок от ${callerPhone.e164}`,
					})
					.where(
						and(
							eq(communicationEvents.organizationId, organizationId),
							eq(communicationEvents.providerCallId, providerCallId),
						),
					);

				return reply.status(200).send({
					success: true,
					duplicate: Boolean(missed.duplicate),
					event: "missed",
					callId: cleanCallId,
					phone: callerPhone.e164,
					taskId: missed.taskId ?? null,
					leadId: missed.leadId ?? null,
					patientId: missed.patientId ?? null,
					isNewLead: missed.isNewLead,
				});
			}

			if (body.event === "ringing") {
				const matchedPatient = await findActivePatientByPhoneInTx(tx, {
					organizationId,
					normalized: callerPhone,
					includeLegalRepresentativePhone: true,
				});

				await tx
					.insert(communicationEvents)
					.values({
						organizationId,
						providerCallId,
						providerName: MOBILE_COMPANION_PROVIDER,
						patientId: matchedPatient?.id ?? null,
						callerPhone: callerPhone.e164,
						channel: "phone",
						direction: "inbound",
						status: "queued",
						message: `${devicePrefix}Входящий звонок на мобильный (${callerPhone.e164})`,
						durationSeconds: 0,
						idempotencyKey: eventKey,
					})
					.onConflictDoNothing({
						target: [
							communicationEvents.organizationId,
							communicationEvents.providerCallId,
						],
					});

				const ringingRes = await handleRingingEvent({
					request,
					resolvedOrgId: organizationId,
					callerPhone,
					targetPhone: emptyTarget,
					targetRaw: undefined,
					data: { event: "ringing", call_id: providerCallId },
					detectedProvider: "sip",
					callId: providerCallId,
					recordingUrl: "",
					transcriptionSnippet: null,
					tx,
				});

				return reply.status(200).send({
					success: true,
					duplicate: false,
					event: "ringing",
					callId: cleanCallId,
					phone: callerPhone.e164,
					patientId: ringingRes.patientId,
				});
			}

			if (body.event === "answered") {
				const matchedPatient = await findActivePatientByPhoneInTx(tx, {
					organizationId,
					normalized: callerPhone,
					includeLegalRepresentativePhone: true,
				});

				const [existing] = await tx
					.select({ id: communicationEvents.id })
					.from(communicationEvents)
					.where(
						and(
							eq(communicationEvents.organizationId, organizationId),
							eq(communicationEvents.providerCallId, providerCallId),
						),
					)
					.limit(1);

				if (existing) {
					await tx
						.update(communicationEvents)
						.set({
							providerName: MOBILE_COMPANION_PROVIDER,
							...(matchedPatient?.id ? { patientId: matchedPatient.id } : {}),
							status: "sent",
							message: `${devicePrefix}Принятый звонок на мобильный (${callerPhone.e164})`,
							idempotencyKey: eventKey,
						})
						.where(
							and(
								eq(communicationEvents.id, existing.id),
								eq(communicationEvents.organizationId, organizationId),
							),
						);
				} else {
					await tx.insert(communicationEvents).values({
						organizationId,
						providerCallId,
						providerName: MOBILE_COMPANION_PROVIDER,
						patientId: matchedPatient?.id ?? null,
						callerPhone: callerPhone.e164,
						channel: "phone",
						direction: "inbound",
						status: "sent",
						message: `${devicePrefix}Принятый звонок на мобильный (${callerPhone.e164})`,
						durationSeconds: 0,
						idempotencyKey: eventKey,
					});
				}

				onTenantTxCommit(() => {
					wsBroker.broadcastToOrganization(organizationId, {
						type: "TELEPHONY_CALL_ANSWERED",
						payload: {
							callId: providerCallId,
							phone: callerPhone.e164,
							patientId: matchedPatient?.id ?? null,
							lineId: 1,
							answeredAt: new Date().toISOString(),
						},
					});
				});

				return reply.status(200).send({
					success: true,
					duplicate: false,
					event: "answered",
					callId: cleanCallId,
					phone: callerPhone.e164,
					patientId: matchedPatient?.id ?? null,
				});
			}

			// event === "ended" (durationSec > 0 or undefined)
			const matchedPatient = await findActivePatientByPhoneInTx(tx, {
				organizationId,
				normalized: callerPhone,
				includeLegalRepresentativePhone: true,
			});
			const durationSeconds = body.durationSec ?? 0;
			const endedRes = await handleEndedEvent({
				request,
				resolvedOrgId: organizationId,
				callerPhone,
				callId: providerCallId,
				recordingUrl: "",
				preVerifiedRecordingUrl: null,
				durationSeconds,
				transcriptionSnippet: null,
				matchedPatient,
				tx,
			});

			await tx
				.update(communicationEvents)
				.set({
					providerName: MOBILE_COMPANION_PROVIDER,
					idempotencyKey: eventKey,
					message: `${devicePrefix}Звонок завершён (${callerPhone.e164}${durationSeconds > 0 ? `, ${durationSeconds} сек` : ""})`,
				})
				.where(
					and(
						eq(communicationEvents.organizationId, organizationId),
						eq(communicationEvents.providerCallId, providerCallId),
					),
				);

			return reply.status(200).send({
				success: true,
				duplicate: false,
				event: "ended",
				callId: cleanCallId,
				phone: callerPhone.e164,
				patientId: matchedPatient?.id ?? null,
				durationSeconds: endedRes.durationSeconds ?? durationSeconds,
			});
		},
	});
};
