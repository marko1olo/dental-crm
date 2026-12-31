/**
 * agentProactiveAndNudgeRoutes.ts — Proactive Clinical Nudges & HITL Approvals
 * Mandate 8b: Submodule decomposed from monolith agentRoutes.ts.
 * Zero In-Memory Leak: Persistent dismissal in PostgreSQL (doctorPreferences).
 * Zero Fake Streams: Potemkin SSE stream with empty ping loop eliminated.
 */

import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { copilotHitlCards } from "../../db/schema/copilot.js";
import { patientDrugAllergies, patients } from "../../db/schema/patients.js";
import { visits } from "../../db/schema/clinical/visitsSchema.js";
import { UUID_REGEX } from "../../ai/session/copilotSessionTypes.js";
import {
	getDoctorPreferencesFromDb,
	saveDoctorPreferencesInDb,
} from "../../db/doctorPreferencesQuery.js";
import { isMachineDeliverableChannel } from "../../services/communications/channelRouter.js";
import { resolveRecipientAddress } from "../../services/communications/dispatch/channelAdapters.js";
import { enqueueMessage } from "../../services/communications/dispatch/dispatcherCore.js";

const nudgesQuerySchema = z
	.object({
		patientId: z.string().uuid().optional(),
		visitId: z.string().uuid().optional(),
	})
	.strict();

const dismissNudgeBodySchema = z
	.object({
		id: z.string().trim().min(1).max(200),
	})
	.strict();

const approveProactiveBodySchema = z
	.object({
		approvalId: z.string().uuid(),
		modifiedReply: z.string().max(10000).optional(),
		sendNow: z.boolean().optional(),
	})
	.strict();

const rejectProactiveBodySchema = z
	.object({
		approvalId: z.string().uuid(),
		reason: z.string().max(2000).optional(),
	})
	.strict();

const dismissAlertBodySchema = z
	.object({
		alertId: z.string().trim().min(1).max(200),
	})
	.strict();

const APPROVABLE_HITL_STATUSES = new Set(["pending", "approved_pending_delivery"]);
const APPROVABLE_HITL_STATUS_LIST = ["pending", "approved_pending_delivery"] as const;

const PROACTIVE_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: false,
} as const;

class ProactiveRouteHttpError extends Error {
	readonly statusCode: number;
	readonly payload: Record<string, unknown>;

	constructor(statusCode: number, payload: Record<string, unknown>) {
		super(
			typeof payload.message === "string"
				? payload.message
				: String(payload.error ?? "ProactiveRouteError"),
		);
		this.name = "ProactiveRouteHttpError";
		this.statusCode = statusCode;
		this.payload = payload;
	}
}

async function handleProactiveMutationError(
	err: unknown,
	reply: FastifyReply,
): Promise<boolean> {
	if (err instanceof ProactiveRouteHttpError) {
		await reply.code(err.statusCode).send(err.payload);
		return true;
	}
	return false;
}

function asPlainRecord(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return {};
	}
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		out[k] = v;
	}
	return out;
}

const MAX_DISMISSED_IDS = 500;

function appendCappedUnique(existing: string[], nextId: string): string[] {
	return Array.from(new Set([...existing, nextId])).slice(-MAX_DISMISSED_IDS);
}

function readStringArrayProp(record: Record<string, unknown>, key: string): string[] {
	const raw = record[key];
	if (!Array.isArray(raw)) return [];
	return raw.filter((item): item is string => typeof item === "string");
}

export async function registerAgentProactiveAndNudgeRoutes(
	server: FastifyInstance,
): Promise<void> {
		defineTenantQuery(server, {
			method: "GET",
			path: "/api/agent/nudges",
			permission: "agent.read",
			authOptions: PROACTIVE_AUTH_OPTIONS,
			handler: async ({ tx, principal, organizationId, request, reply }) => {
				const parsedQuery = nudgesQuerySchema.safeParse(request.query ?? {});
				if (!parsedQuery.success) {
					return reply.code(400).send({
						ok: false,
						error: "ValidationError",
						message: "Некорректные параметры запроса подсказок",
						details: parsedQuery.error.format(),
					});
				}

				try {
					const query = parsedQuery.data;
					const visitFilters = [eq(visits.organizationId, organizationId), eq(visits.status, "draft")];
					if (query.patientId) visitFilters.push(eq(visits.patientId, query.patientId));
					if (query.visitId) visitFilters.push(eq(visits.id, query.visitId));

					const draftVisits = await tx
						.select()
						.from(visits)
						.where(and(...visitFilters))
						.orderBy(desc(visits.createdAt))
						.limit(10);

					const allergyFilters = [eq(patientDrugAllergies.organizationId, organizationId)];
					if (query.patientId) allergyFilters.push(eq(patientDrugAllergies.patientId, query.patientId));

					const allergies = await tx
						.select()
						.from(patientDrugAllergies)
						.where(and(...allergyFilters))
						.orderBy(desc(patientDrugAllergies.createdAt))
						.limit(10);

					const nudges: Array<{ id: string; kind: string; title: string; text: string; priority: "low" | "medium" | "high"; payload?: Record<string, unknown>; created_at: string }> = [];

					for (const v of draftVisits) {
						if (!v.diagnosis || !v.diagnosis.trim()) {
							nudges.push({
								id: `nudge_missing_diag_${v.id}`,
								kind: "missing_diagnosis",
								title: "Незаполнен диагноз в черновике приёма",
								text: "В открытом черновике приёма пациента не указан диагноз по МКБ-10. Рекомендуется заполнить протокол.",
								priority: "high",
								payload: { visitId: v.id, patientId: v.patientId },
								created_at: v.createdAt.toISOString(),
							});
						}
						if (!v.complaint || !v.complaint.trim()) {
							nudges.push({
								id: `nudge_missing_complaint_${v.id}`,
								kind: "missing_complaint",
								title: "Отсутствуют жалобы пациента",
								text: "Зафиксируйте жалобы пациента или подтвердите норму («Жалоб нет»).",
								priority: "medium",
								payload: { visitId: v.id, patientId: v.patientId },
								created_at: v.createdAt.toISOString(),
							});
						}
					}

					for (const a of allergies) {
						nudges.push({
							id: `nudge_allergy_${a.id}`,
							kind: "allergy_alert",
							title: `⚠️ Аллергия: ${a.allergenGroup}`,
							text: `Отмечена реакция (${a.reactionSeverity}) на ${a.allergenGroup}${a.drugInnLatin ? ` (${a.drugInnLatin})` : ""}: ${a.clinicalManifestations || "учитывайте при выборе препаратов"}.`,
							priority: "low",
							payload: { allergyId: a.id, patientId: a.patientId, allergenGroup: a.allergenGroup, severity: a.reactionSeverity },
							created_at: a.createdAt.toISOString(),
						});
					}

					const prefRecord = await getDoctorPreferencesFromDb(organizationId, principal.userId || null, tx);
					const doctorPrefs = asPlainRecord(prefRecord?.preferences);
					const dismissedList = readStringArrayProp(doctorPrefs, "copilotDismissedNudgeIds");
					const dismissedSet = new Set(dismissedList);
					const activeNudges = nudges.filter((n) => !dismissedSet.has(n.id));

					return { ok: true, nudges: activeNudges };
				} catch (err) {
					request.log.error({ err }, "[agentProactiveAndNudgeRoutes] Failed to generate dynamic copilot nudges");
					return reply.code(500).send({
						ok: false,
						error: "InternalServerError",
						message: "Не удалось загрузить клинические подсказки",
					});
				}
			},
		});

		defineTenantMutation(server, {
			method: "POST",
			path: "/api/agent/dismiss-nudge",
			permission: "agent.write",
			authOptions: PROACTIVE_AUTH_OPTIONS,
			idempotency: "optional_header",
			onHandlerError: handleProactiveMutationError,
			execute: async ({ tx, principal, organizationId, request }) => {
				const parsedBody = dismissNudgeBodySchema.safeParse(request.body ?? {});
				if (!parsedBody.success) {
					throw new ProactiveRouteHttpError(400, {
						ok: false,
						error: "ValidationError",
						message: "Некорректный идентификатор подсказки",
						details: parsedBody.error.format(),
					});
				}

				const nudgeId = parsedBody.data.id;
				const prefRecord = await getDoctorPreferencesFromDb(organizationId, principal.userId || null, tx);
				const doctorPrefs = asPlainRecord(prefRecord?.preferences);
				const existingDismissed = readStringArrayProp(doctorPrefs, "copilotDismissedNudgeIds");
				if (!existingDismissed.includes(nudgeId)) {
					await saveDoctorPreferencesInDb(
						organizationId,
						principal.userId || null,
						{ ...doctorPrefs, copilotDismissedNudgeIds: appendCappedUnique(existingDismissed, nudgeId) },
						prefRecord?.specialty || "therapist",
						tx,
					);
				}
				return { ok: true, dismissedId: nudgeId };
			},
		});

	defineTenantQuery(server, {
		method: "GET",
		path: "/api/agent/proactive/pending",
		permission: "agent.read",
		authOptions: PROACTIVE_AUTH_OPTIONS,
		handler: async ({ tx, principal, organizationId, request, reply }) => {
				const parsedQuery = nudgesQuerySchema.safeParse(request.query ?? {});
				if (!parsedQuery.success) {
					return reply.code(400).send({
						ok: false,
						error: "ValidationError",
						message: "Некорректные параметры запроса уведомлений",
						details: parsedQuery.error.format(),
					});
				}

				try {
					const query = parsedQuery.data;
					const cardFilters = [
						eq(copilotHitlCards.organizationId, organizationId),
						inArray(copilotHitlCards.status, [...APPROVABLE_HITL_STATUS_LIST]),
					];
					if (query.patientId) {
						cardFilters.push(eq(copilotHitlCards.patientId, query.patientId));
					}

					const cards = await tx
						.select()
						.from(copilotHitlCards)
						.where(and(...cardFilters))
						.orderBy(desc(copilotHitlCards.createdAt))
						.limit(20);

					const mappedHitlCards = cards.map((c) => ({
						approvalId: c.id,
						patientId: c.patientId,
						patientName: c.patientName,
						phone: c.phone,
						intent: c.intent,
						urgency: c.urgency,
						incomingSnippet: c.incomingSnippet,
						draftReply: c.draftReply,
						channel: c.channel,
						confidenceScore: c.confidenceScore ? Number(c.confidenceScore) : 0.95,
						actionPrompt: c.actionPrompt || undefined,
						category: c.category || "chairside_triage",
						metadata: asPlainRecord(c.metadata),
						createdAt: c.createdAt.toISOString(),
					}));

					const prefRecord = await getDoctorPreferencesFromDb(organizationId, principal.userId ?? null, tx);
					const doctorPrefs = asPlainRecord(prefRecord?.preferences);
					const dismissedAlerts = readStringArrayProp(doctorPrefs, "copilotDismissedAlertIds");
					const dismissedSet = new Set(dismissedAlerts);

					const allergyFilters = [eq(patientDrugAllergies.organizationId, organizationId)];
					if (query.patientId) {
						allergyFilters.push(eq(patientDrugAllergies.patientId, query.patientId));
					}

					const allergyRows = await tx
						.select({
							id: patientDrugAllergies.id,
							patientId: patientDrugAllergies.patientId,
							patientName: patients.fullName,
							allergenGroup: patientDrugAllergies.allergenGroup,
							drugInnLatin: patientDrugAllergies.drugInnLatin,
							reactionSeverity: patientDrugAllergies.reactionSeverity,
							clinicalManifestations: patientDrugAllergies.clinicalManifestations,
							createdAt: patientDrugAllergies.createdAt,
						})
						.from(patientDrugAllergies)
						.leftJoin(patients, eq(patients.id, patientDrugAllergies.patientId))
						.where(and(...allergyFilters))
						.orderBy(desc(patientDrugAllergies.createdAt))
						.limit(10);

					const visitFilters = [eq(visits.organizationId, organizationId), eq(visits.status, "draft")];
					if (query.patientId) visitFilters.push(eq(visits.patientId, query.patientId));
					if (query.visitId) visitFilters.push(eq(visits.id, query.visitId));

					const draftVisitRows = await tx
						.select({
							id: visits.id,
							patientId: visits.patientId,
							patientName: patients.fullName,
							diagnosis: visits.diagnosis,
							createdAt: visits.createdAt,
						})
						.from(visits)
						.leftJoin(patients, eq(patients.id, visits.patientId))
						.where(and(...visitFilters))
						.orderBy(desc(visits.createdAt))
						.limit(5);

					const builtAlerts: Array<{
						id: string;
						urgency: "CRITICAL" | "URGENT" | "NORMAL";
						title: string;
						subtitle?: string;
						description: string;
						timestamp: string;
						patientId?: string | null;
						patientName?: string | null;
						patientPhone?: string | null;
						category:
							| "whatsapp_emergency"
							| "ztl_status"
							| "retention"
							| "gap_filler"
							| "emr_draft"
							| "clinical_alert"
							| "general_message";
						actions: Array<{
							id: string;
							label: string;
							kind: "primary" | "secondary" | "danger";
							prompt?: string;
							actionType?: string;
							payload?: Record<string, unknown>;
						}>;
					}> = [];

					for (const a of allergyRows) {
						builtAlerts.push({
							id: `alert_allergy_${a.id}`,
							urgency: "NORMAL",
							title: `⚠️ Аллергия: ${a.allergenGroup}`,
							subtitle: a.patientName ?? a.drugInnLatin ?? "Отметка в карте",
							description: `Реакция (${a.reactionSeverity}): ${a.clinicalManifestations || "учитывайте при выборе препаратов"}.`,
							timestamp: a.createdAt.toISOString(),
							patientId: a.patientId,
							patientName: a.patientName ?? null,
							category: "clinical_alert",
							actions: [
								{
									id: "dismiss_allergy_alert",
									label: "Принято к сведению",
									kind: "secondary",
									actionType: "dismiss",
								},
							],
						});
					}

					for (const c of cards) {
						if (c.urgency !== "CRITICAL" && c.urgency !== "URGENT") continue;
						const cardUrgency: "CRITICAL" | "URGENT" =
							c.urgency === "CRITICAL" ? "CRITICAL" : "URGENT";
						builtAlerts.push({
							id: c.id,
							urgency: cardUrgency,
							title: `${c.patientName}: ${c.intent}`,
							subtitle: c.channel === "whatsapp" ? "WhatsApp Триаж" : "Входящее обращение",
							description: c.incomingSnippet,
							timestamp: c.createdAt.toISOString(),
							patientId: c.patientId,
							patientName: c.patientName,
							patientPhone: c.phone,
							category: c.category === "whatsapp_emergency" ? "whatsapp_emergency" : "general_message",
							actions: [
								{
									id: "approve_hitl",
									label: "Утвердить ответ",
									kind: "primary",
									actionType: "approve_hitl",
									payload: { approvalId: c.id },
								},
							],
						});
					}

					for (const v of draftVisitRows) {
						if (v.diagnosis && v.diagnosis.trim().length > 0) continue;
						builtAlerts.push({
							id: `alert_emr_draft_${v.id}`,
							urgency: "NORMAL",
							title: "Незавершённый черновик приёма",
							subtitle: v.patientName ?? "Электронная медкарта",
							description: "В открытом приёме не заполнен диагноз по МКБ-10 и итоговый протокол.",
							timestamp: v.createdAt.toISOString(),
							patientId: v.patientId,
							patientName: v.patientName ?? null,
							category: "emr_draft",
							actions: [
								{
									id: "fill_emr_draft",
									label: "Заполнить протокол",
									kind: "primary",
									prompt: "Сформируй черновик дневника приёма и предложи код диагноза МКБ-10",
								},
							],
						});
					}

					return {
						ok: true,
						alerts: builtAlerts.filter((a) => !dismissedSet.has(a.id)),
						hitlCards: mappedHitlCards,
					};
				} catch (err: unknown) {
					request.log.error({ err }, "[agentProactiveAndNudgeRoutes] Error fetching copilotHitlCards and proactive alerts from DB");
					return reply.code(500).send({
						ok: false,
						error: "InternalServerError",
						message: "Не удалось загрузить ожидающие подтверждения карточки",
					});
				}
			},
		});

		defineTenantMutation(server, {
			method: "POST",
			path: "/api/agent/proactive/approve",
			permission: "agent.write",
			authOptions: PROACTIVE_AUTH_OPTIONS,
			idempotency: "optional_header",
			onHandlerError: handleProactiveMutationError,
			execute: async ({ tx, organizationId, request }) => {
				const parsedBody = approveProactiveBodySchema.safeParse(request.body ?? {});
				if (!parsedBody.success) {
					throw new ProactiveRouteHttpError(400, {
						ok: false,
						error: "ValidationError",
						message: "Некорректные параметры подтверждения карточки",
						details: parsedBody.error.format(),
					});
				}

				const { approvalId, modifiedReply, sendNow } = parsedBody.data;
				const [existingCard] = await tx
					.select({
						id: copilotHitlCards.id,
						status: copilotHitlCards.status,
						patientId: copilotHitlCards.patientId,
						channel: copilotHitlCards.channel,
						phone: copilotHitlCards.phone,
						draftReply: copilotHitlCards.draftReply,
					})
					.from(copilotHitlCards)
					.where(
						and(
							eq(copilotHitlCards.id, approvalId),
							eq(copilotHitlCards.organizationId, organizationId),
						),
					)
					.orderBy(asc(copilotHitlCards.id))
					.for("update");

				if (!existingCard) {
					throw new ProactiveRouteHttpError(404, {
						ok: false,
						error: "NotFound",
						message: "Карточка подтверждения не найдена",
					});
				}
				if (!APPROVABLE_HITL_STATUSES.has(existingCard.status)) {
					throw new ProactiveRouteHttpError(409, {
						ok: false,
						error: "Conflict",
						message: "Карточка уже обработана.",
					});
				}

				const nextDraftReply =
					modifiedReply !== undefined ? modifiedReply : existingCard.draftReply;

				if (!sendNow) {
					await tx
						.update(copilotHitlCards)
						.set({
							status: "approved",
							draftReply: nextDraftReply,
							resolvedAt: new Date(),
						})
						.where(
							and(
								eq(copilotHitlCards.id, approvalId),
								eq(copilotHitlCards.organizationId, organizationId),
							),
						);
					return {
						ok: true,
						approved: true,
						approvalId,
						queuedForDelivery: false,
						deliveryStatus: "approved_only",
					};
				}

				// Validate reply text, channel, recipient and enqueue BEFORE committing status = "approved"
				// so a failed send never traps the card in a 409 dead-end.
				const replyText = (nextDraftReply ?? "").trim();
				if (!replyText) {
					throw new ProactiveRouteHttpError(422, {
						ok: false,
						approved: false,
						approvalId,
						queuedForDelivery: false,
						error: "EmptyReply",
						deliveryStatus: "empty_reply",
						message: "Текст ответа пуст. Введите текст и нажмите «Утвердить и отправить» снова.",
					});
				}

				if (!isMachineDeliverableChannel(existingCard.channel)) {
					throw new ProactiveRouteHttpError(422, {
						ok: false,
						approved: false,
						approvalId,
						queuedForDelivery: false,
						error: "UnsupportedChannel",
						deliveryStatus: "unsupported_channel",
						message: `Канал ${existingCard.channel} не поддерживает автоматическую отправку. Отправьте ответ вручную и закройте карточку.`,
					});
				}

				const validPatientUuid = UUID_REGEX.test(existingCard.patientId)
					? existingCard.patientId
					: null;
				let recipientAddress: string | null = null;
				let recipientReason: string | null = null;

				if (validPatientUuid) {
					const resolved = await resolveRecipientAddress(
						organizationId,
						existingCard.channel,
						validPatientUuid,
						tx,
					);
					recipientAddress = resolved.address;
					recipientReason = resolved.reason;
				}
				if (
					!recipientAddress &&
					existingCard.phone &&
					existingCard.phone.trim().length > 0 &&
					(existingCard.channel === "whatsapp" || existingCard.channel === "sms")
				) {
					recipientAddress = existingCard.phone.trim();
				}

				if (!recipientAddress) {
					throw new ProactiveRouteHttpError(422, {
						ok: false,
						approved: false,
						approvalId,
						queuedForDelivery: false,
						error: "MissingRecipient",
						deliveryStatus: "missing_recipient",
						message: `${recipientReason ?? "У пациента не указан контакт для выбранного канала."} Укажите телефон или контакт в карте и повторите отправку.`,
					});
				}

				const enqueueRes = await enqueueMessage(
					{
						organizationId,
						patientId: validPatientUuid,
						channel: existingCard.channel,
						intent: "general",
						scope: "service",
						recipientAddress,
						body: replyText,
						dedupeKey: `hitl-approve:${approvalId}`,
					},
					tx,
				);

				if (!enqueueRes.ok) {
					throw new ProactiveRouteHttpError(422, {
						ok: false,
						approved: false,
						approvalId,
						queuedForDelivery: false,
						error: "DeliverySuppressed",
						deliveryStatus: "suppressed",
						deliveryReason: enqueueRes.reason,
						message: `${enqueueRes.reason} Карточка осталась в очереди — исправьте причину или отправьте ответ вручную.`,
					});
				}

				await tx
					.update(copilotHitlCards)
					.set({
						status: "approved",
						draftReply: replyText,
						resolvedAt: new Date(),
					})
					.where(
						and(
							eq(copilotHitlCards.id, approvalId),
							eq(copilotHitlCards.organizationId, organizationId),
						),
					);

				return {
					ok: true,
					approved: true,
					approvalId,
					queuedForDelivery: true,
					deliveryStatus: "queued",
					outboxId: enqueueRes.outboxId,
					duplicate: enqueueRes.duplicate,
				};
			},
		});

		defineTenantMutation(server, {
			method: "POST",
			path: "/api/agent/proactive/reject",
			permission: "agent.write",
			authOptions: PROACTIVE_AUTH_OPTIONS,
			idempotency: "optional_header",
			onHandlerError: handleProactiveMutationError,
			execute: async ({ tx, organizationId, request }) => {
				const parsedBody = rejectProactiveBodySchema.safeParse(request.body ?? {});
				if (!parsedBody.success) {
					throw new ProactiveRouteHttpError(400, {
						ok: false,
						error: "ValidationError",
						message: "Некорректные параметры отклонения карточки",
						details: parsedBody.error.format(),
					});
				}

				const { approvalId, reason } = parsedBody.data;
				const updated = await tx
						.update(copilotHitlCards)
						.set({
							status: "rejected",
							rejectionReason: reason || "Отклонено пользователем",
							resolvedAt: new Date(),
						})
						.where(
							and(
								eq(copilotHitlCards.id, approvalId),
								eq(copilotHitlCards.organizationId, organizationId),
								inArray(copilotHitlCards.status, [...APPROVABLE_HITL_STATUS_LIST]),
							),
						)
						.returning({ id: copilotHitlCards.id });

					if (updated.length === 0) {
						const [existingCard] = await tx
							.select({ status: copilotHitlCards.status })
							.from(copilotHitlCards)
							.where(
								and(
									eq(copilotHitlCards.id, approvalId),
									eq(copilotHitlCards.organizationId, organizationId),
								),
							)
							.limit(1);
						if (existingCard) {
							throw new ProactiveRouteHttpError(409, {
								ok: false,
								error: "Conflict",
								message: "Карточка уже обработана.",
							});
						}
						throw new ProactiveRouteHttpError(404, {
							ok: false,
							error: "NotFound",
							message: "Карточка подтверждения не найдена",
						});
					}

					return { ok: true, rejected: true, approvalId };
			},
		});

		defineTenantMutation(server, {
			method: "POST",
			path: "/api/agent/proactive/dismiss-alert",
			permission: "agent.write",
			authOptions: PROACTIVE_AUTH_OPTIONS,
			idempotency: "optional_header",
			onHandlerError: handleProactiveMutationError,
			execute: async ({ tx, principal, organizationId, request }) => {
				const parsedBody = dismissAlertBodySchema.safeParse(request.body ?? {});
				if (!parsedBody.success) {
					throw new ProactiveRouteHttpError(400, {
						ok: false,
						error: "ValidationError",
						message: "Некорректный идентификатор уведомления",
						details: parsedBody.error.format(),
					});
				}

				const alertId = parsedBody.data.alertId;
				if (UUID_REGEX.test(alertId)) {
						await tx
							.update(copilotHitlCards)
							.set({ status: "dismissed", resolvedAt: new Date() })
							.where(
								and(
									eq(copilotHitlCards.id, alertId),
									eq(copilotHitlCards.organizationId, organizationId),
									inArray(copilotHitlCards.status, [...APPROVABLE_HITL_STATUS_LIST]),
								),
							);
					}

					const prefRecord = await getDoctorPreferencesFromDb(organizationId, principal.userId ?? null, tx);
					const doctorPrefs = asPlainRecord(prefRecord?.preferences);
					const existingAlerts = readStringArrayProp(doctorPrefs, "copilotDismissedAlertIds");
					if (!existingAlerts.includes(alertId)) {
						await saveDoctorPreferencesInDb(
							organizationId,
							principal.userId ?? null,
							{ ...doctorPrefs, copilotDismissedAlertIds: appendCappedUnique(existingAlerts, alertId) },
							prefRecord?.specialty ?? "therapist",
							tx,
						);
					}
					return { ok: true, alertId };
			},
		});
}
