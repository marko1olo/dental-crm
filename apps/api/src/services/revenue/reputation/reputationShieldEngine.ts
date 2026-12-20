/**
 * reputationShieldEngine.ts — Белый Репутационный Щит 1–5★, `SmartPlatformBalancer`,
 * учёт дневных квот, буст ПроДокторов при наличии чека и реферальный хук на повторную 5★ (`R3`).
 */

import type { NpsShieldOutcome, ReviewPlatformCode } from "@dental/shared";
import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { onTenantTxCommit, withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	clinics,
	communicationTasks,
	denteTelegramBotConfigs,
	fiscalReceiptQueue,
	npsFeedbackResponses,
	organizations,
	proactiveClinicalAlerts,
} from "../../../db/schema.js";
import { resolveEffectiveSettings } from "../../settings/clinicSettingsEngine.js";
import { TaskQueueService } from "../../tasks/TaskQueueService.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../reports/managerReports/timezone.js";
import { formatDateKeyInTimeZone } from "../dispatch/rfPublicHolidays.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { wsBroker } from "../../websocketBroker.js";

const logger = createApiLogger("reputationShieldEngine");

function isValidHttpReviewUrl(raw: unknown): raw is string {
	if (typeof raw !== "string") return false;
	const trimmed = raw.trim();
	if (!trimmed.startsWith("https://") && !trimmed.startsWith("http://")) {
		return false;
	}
	return (
		!trimmed.includes("yandex.ru/maps/?text=") &&
		!trimmed.includes("2gis.ru/search/") &&
		!trimmed.includes("prodoctorov.ru/search/")
	);
}

export interface ProcessNpsRatingResult {
	readonly responseId: string;
	readonly shieldOutcome: NpsShieldOutcome;
	readonly routedPlatform: ReviewPlatformCode | null;
	readonly targetUrl: string | null;
	readonly escalationTaskId: string | null;
	readonly messageRu: string;
}

export async function processPatientNpsRating(params: {
	readonly organizationId: string;
	readonly clinicId?: string | null | undefined;
	readonly appointmentId?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly doctorUserId?: string | null | undefined;
	readonly channel: "telegram" | "whatsapp" | "max" | "vk" | "sms" | "phone" | "in_person" | "email";
	readonly rating: number;
	readonly comment?: string | null | undefined;
	readonly now?: Date | undefined;
}): Promise<ProcessNpsRatingResult> {
	const now = params.now ?? new Date();
	const safeRating = Math.max(1, Math.min(5, Math.round(params.rating)));

	const eff = await resolveEffectiveSettings(params.organizationId, {
		keys: [
			"autopilot.nps.negative_sla_minutes",
			"autopilot.nps.max_public_links_per_platform_per_day",
			"integrations.reviews.yandex_maps_url",
			"integrations.reviews.twogis_url",
			"integrations.reviews.prodoctorov_url",
			"integrations.reviews.sberhealth_url",
			"integrations.reviews.napopravku_url",
		],
	});

	const slaMinutesRaw = eff["autopilot.nps.negative_sla_minutes"]?.value;
	const negativeSlaMinutes =
		typeof slaMinutesRaw === "number" && Number.isFinite(slaMinutesRaw)
			? Math.max(5, Math.min(240, Math.round(slaMinutesRaw)))
			: 15;
	const maxDailyPerPlatformRaw =
		eff["autopilot.nps.max_public_links_per_platform_per_day"]?.value;
	const maxDailyPerPlatform =
		typeof maxDailyPerPlatformRaw === "number" &&
		Number.isFinite(maxDailyPerPlatformRaw)
			? Math.max(1, Math.min(50, Math.round(maxDailyPerPlatformRaw)))
			: 4;

	return withTenantWriteCtx(params.organizationId, async (tx) => {
		const [[clinicRow], [orgRow], [botCfg]] = await Promise.all([
			tx
				.select({ id: clinics.id, name: clinics.name })
				.from(clinics)
				.where(eq(clinics.organizationId, params.organizationId))
				.limit(1),
			tx
				.select({ name: organizations.name, clinicMode: organizations.clinicMode })
				.from(organizations)
				.where(eq(organizations.id, params.organizationId))
				.limit(1),
			tx
				.select({
					clinicMapsUrl: denteTelegramBotConfigs.clinicMapsUrl,
					clinicReviewUrl: denteTelegramBotConfigs.clinicReviewUrl,
				})
				.from(denteTelegramBotConfigs)
				.where(eq(denteTelegramBotConfigs.organizationId, params.organizationId))
				.limit(1),
		]);

		const clinicName = clinicRow?.name || orgRow?.name || "Клиника";
		const isSolo = orgRow?.clinicMode === "solo_doctor";
		const timeZone =
			(await clinicTimeZone(params.organizationId, tx)) ||
			DEFAULT_CLINIC_TIME_ZONE;

		// 1–3★: Белый Репутационный Щит (строго без публичных ссылок!)
		if (safeRating <= 3) {
			const slaDueAt = new Date(now.getTime() + negativeSlaMinutes * 60_000);
			let escalationTaskId: string | null = null;
			if (params.patientId) {
				const [task] = await tx
					.insert(communicationTasks)
					.values({
						organizationId: params.organizationId,
						clinicId: params.clinicId ?? clinicRow?.id ?? null,
						patientId: params.patientId,
						appointmentId: params.appointmentId ?? null,
						assignedRole: isSolo ? "doctor" : "admin",
						channel: params.channel,
						intent: "general",
						status: "needs_call",
						priority: "urgent",
						dueAt: slaDueAt,
						title: `Негативная оценка ${safeRating}★ — перезвонить за ${negativeSlaMinutes} мин`,
						body: params.comment?.trim() || `Пациент поставил оценку ${safeRating}★.`,
						workflowCode: "nps_negative_shield",
					})
					.returning({ id: communicationTasks.id });
				escalationTaskId = task?.id ?? null;
			}

			const [npsRow] = await tx
				.insert(npsFeedbackResponses)
				.values({
					organizationId: params.organizationId,
					clinicId: params.clinicId ?? clinicRow?.id ?? null,
					appointmentId: params.appointmentId ?? null,
					patientId: params.patientId ?? null,
					doctorUserId: params.doctorUserId ?? null,
					channel: params.channel,
					rating: safeRating,
					comment: params.comment?.trim() || null,
					shieldOutcome: "escalated_private",
					routedPlatform: null,
					escalationTaskId,
					escalationSlaDueAt: slaDueAt,
				})
				.returning({ id: npsFeedbackResponses.id });

			const alertDedupeKey = `nps_shield:${params.organizationId}:${npsRow?.id ?? now.getTime()}`;
			await tx
				.insert(proactiveClinicalAlerts)
				.values({
					organizationId: params.organizationId,
					alertDomain: "nps_shield",
					dedupeKey: alertDedupeKey,
					patientId: params.patientId ?? null,
					severity: "critical",
					title: `Низкая оценка качества (${safeRating}★)`,
					message:
						params.comment?.trim().slice(0, 400) ||
						`Оценка ${safeRating}★ требует личного звонка руководителя/администратора.`,
					payloadJson: {
						npsId: npsRow?.id ?? null,
						rating: safeRating,
						taskId: escalationTaskId,
					},
					status: "active",
				})
				.onConflictDoNothing();

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(params.organizationId, {
					type: "NPS_NEGATIVE_ALERT",
					payload: {
						npsId: npsRow?.id,
						taskId: escalationTaskId,
						rating: safeRating,
						slaDueAt: slaDueAt.toISOString(),
					},
				});
				if (npsRow?.id) {
					void TaskQueueService.enqueue({
						organizationId: params.organizationId,
						queueName: "revenue_autopilot",
						taskName: "revenue.nps_sla_escalation",
						payload: { npsId: npsRow.id },
						scheduledFor: new Date(now.getTime() + 30 * 60_000),
						idempotencyKey: `nps_sla_esc:${npsRow.id}`,
					}).catch((err: unknown) => {
						logger.warn(
							{ err: safeLogError(err), npsId: npsRow.id },
							"[reputationShieldEngine] Failed to enqueue NPS SLA escalation",
						);
					});
				}
			});

			return {
				responseId: npsRow?.id ?? "",
				shieldOutcome: "escalated_private",
				routedPlatform: null,
				targetUrl: null,
				escalationTaskId,
				messageRu: `Спасибо за честную оценку (${safeRating}★). Мы передали её руководителю клиники — с Вами свяжутся лично, чтобы решить ситуацию.`,
			};
		}

		// 4–5★: Проверяем повторную 5★ (переключаем на реферальную программу)
		if (safeRating === 5 && params.patientId) {
			const cutoff180d = new Date(now.getTime() - 180 * 24 * 3_600_000);
			const [previousPublic] = await tx
				.select({ id: npsFeedbackResponses.id })
				.from(npsFeedbackResponses)
				.where(
					and(
						eq(npsFeedbackResponses.organizationId, params.organizationId),
						eq(npsFeedbackResponses.patientId, params.patientId),
						eq(npsFeedbackResponses.shieldOutcome, "routed_public"),
						gte(npsFeedbackResponses.createdAt, cutoff180d),
					),
				)
				.limit(1);

			if (previousPublic) {
				const [npsRow] = await tx
					.insert(npsFeedbackResponses)
					.values({
						organizationId: params.organizationId,
						clinicId: params.clinicId ?? clinicRow?.id ?? null,
						appointmentId: params.appointmentId ?? null,
						patientId: params.patientId,
						doctorUserId: params.doctorUserId ?? null,
						channel: params.channel,
						rating: safeRating,
						comment: params.comment?.trim() || null,
						shieldOutcome: "routed_referral",
						routedPlatform: "referral",
					})
					.returning({ id: npsFeedbackResponses.id });

				return {
					responseId: npsRow?.id ?? "",
					shieldOutcome: "routed_referral",
					routedPlatform: "referral",
					targetUrl: null,
					escalationTaskId: null,
					messageRu: `Спасибо за повторную высокую оценку! В ${clinicName} действует семейная рекомендация: порекомендуйте нас друзьям или близким, и оба получите приятный бонус на следующий визит.`,
				};
			}
		}

		// SmartPlatformBalancer: выбираем площадку по дневным лимитам и наличию чека для ПроДокторов
		const yandexUrl = isValidHttpReviewUrl(
			eff["integrations.reviews.yandex_maps_url"]?.value,
		)
			? eff["integrations.reviews.yandex_maps_url"].value.trim()
			: isValidHttpReviewUrl(botCfg?.clinicMapsUrl)
				? botCfg.clinicMapsUrl.trim()
				: isValidHttpReviewUrl(botCfg?.clinicReviewUrl)
					? botCfg.clinicReviewUrl.trim()
					: null;
		const twogisUrl = isValidHttpReviewUrl(
			eff["integrations.reviews.twogis_url"]?.value,
		)
			? eff["integrations.reviews.twogis_url"].value.trim()
			: null;
		const prodoctorovUrl = isValidHttpReviewUrl(
			eff["integrations.reviews.prodoctorov_url"]?.value,
		)
			? eff["integrations.reviews.prodoctorov_url"].value.trim()
			: null;
		const sberhealthUrl = isValidHttpReviewUrl(
			eff["integrations.reviews.sberhealth_url"]?.value,
		)
			? eff["integrations.reviews.sberhealth_url"].value.trim()
			: null;
		const napopravkuUrl = isValidHttpReviewUrl(
			eff["integrations.reviews.napopravku_url"]?.value,
		)
			? eff["integrations.reviews.napopravku_url"].value.trim()
			: null;

		const configuredPlatforms: Array<{
			readonly code: ReviewPlatformCode;
			readonly url: string;
			readonly labelRu: string;
		}> = [];
		if (yandexUrl) configuredPlatforms.push({ code: "yandex_maps", url: yandexUrl, labelRu: "Яндекс Картах" });
		if (twogisUrl) configuredPlatforms.push({ code: "2gis", url: twogisUrl, labelRu: "2ГИС" });
		if (prodoctorovUrl) configuredPlatforms.push({ code: "prodoctorov", url: prodoctorovUrl, labelRu: "ПроДокторов" });
		if (sberhealthUrl) configuredPlatforms.push({ code: "sberhealth", url: sberhealthUrl, labelRu: "СберЗдоровье" });
		if (napopravkuUrl) configuredPlatforms.push({ code: "napopravku", url: napopravkuUrl, labelRu: "НаПоправку" });

		// Считаем сколько ссылок уже выдали сегодня в TZ клиники по каждой площадке
		const todayKey = formatDateKeyInTimeZone(now, timeZone);
		const dayLookback = new Date(now.getTime() - 36 * 3_600_000);
		const recentRouted = await tx
			.select({
				routedPlatform: npsFeedbackResponses.routedPlatform,
				createdAt: npsFeedbackResponses.createdAt,
			})
			.from(npsFeedbackResponses)
			.where(
				and(
					eq(npsFeedbackResponses.organizationId, params.organizationId),
					eq(npsFeedbackResponses.shieldOutcome, "routed_public"),
					gte(npsFeedbackResponses.createdAt, dayLookback),
				),
			);

		const todayCountByPlatform = new Map<string, number>();
		for (const row of recentRouted) {
			if (!row.routedPlatform) continue;
			if (formatDateKeyInTimeZone(row.createdAt, timeZone) === todayKey) {
				todayCountByPlatform.set(
					row.routedPlatform,
					(todayCountByPlatform.get(row.routedPlatform) ?? 0) + 1,
				);
			}
		}

		// Буст ПроДокторов при наличии фискального чека у пациента
		let hasPaidReceipt = false;
		if (params.patientId) {
			const [receipt] = await tx
				.select({ id: fiscalReceiptQueue.id })
				.from(fiscalReceiptQueue)
				.where(
					and(
						eq(fiscalReceiptQueue.organizationId, params.organizationId),
						eq(fiscalReceiptQueue.status, "printed"),
					),
				)
				.limit(1);
			hasPaidReceipt = Boolean(receipt);
		}

		const eligible = configuredPlatforms
			.map((p, idx) => ({
				...p,
				todayCount: todayCountByPlatform.get(p.code) ?? 0,
				receiptBoost: p.code === "prodoctorov" && hasPaidReceipt ? -1 : 0,
				order: idx,
			}))
			.filter((p) => p.todayCount < maxDailyPerPlatform)
			.sort(
				(a, b) =>
					a.todayCount + a.receiptBoost - (b.todayCount + b.receiptBoost) ||
					a.order - b.order,
			);

		const chosen = eligible[0] ?? null;
		const shieldOutcome: NpsShieldOutcome = chosen
			? "routed_public"
			: "thanked_no_links";

		const [npsRow] = await tx
			.insert(npsFeedbackResponses)
			.values({
				organizationId: params.organizationId,
				clinicId: params.clinicId ?? clinicRow?.id ?? null,
				appointmentId: params.appointmentId ?? null,
				patientId: params.patientId ?? null,
				doctorUserId: params.doctorUserId ?? null,
				channel: params.channel,
				rating: safeRating,
				comment: params.comment?.trim() || null,
				shieldOutcome,
				routedPlatform: chosen?.code ?? null,
			})
			.returning({ id: npsFeedbackResponses.id });

		return {
			responseId: npsRow?.id ?? "",
			shieldOutcome,
			routedPlatform: chosen?.code ?? null,
			targetUrl: chosen?.url ?? null,
			escalationTaskId: null,
			messageRu: chosen
				? `Спасибо за высокую оценку (${safeRating}★)! Будем искренне рады, если поделитесь отзывом о ${clinicName} на ${chosen.labelRu}: ${chosen.url}`
				: `Спасибо за высокую оценку (${safeRating}★)! Ваша поддержка очень важна для команды ${clinicName}.`,
		};
	});
}

export async function acknowledgeOrResolveNpsResponse(params: {
	readonly organizationId: string;
	readonly npsId: string;
	readonly actorUserId: string | null | undefined;
	readonly resolutionNote: string;
	readonly acknowledgeOnly?: boolean | undefined;
	readonly now?: Date | undefined;
}): Promise<{ readonly updated: boolean }> {
	const now = params.now ?? new Date();
	return withTenantWriteCtx(params.organizationId, async (tx) => {
		const [updated] = await tx
			.update(npsFeedbackResponses)
			.set({
				acknowledgedByUserId: params.actorUserId ?? null,
				acknowledgedAt: now,
				resolutionNote: params.resolutionNote,
				...(params.acknowledgeOnly ? {} : { resolvedAt: now }),
			})
			.where(
				and(
					eq(npsFeedbackResponses.organizationId, params.organizationId),
					eq(npsFeedbackResponses.id, params.npsId),
				),
			)
			.returning({
				id: npsFeedbackResponses.id,
				escalationTaskId: npsFeedbackResponses.escalationTaskId,
			});

		if (!updated) return { updated: false };

		if (!params.acknowledgeOnly && updated.escalationTaskId) {
			await tx
				.update(communicationTasks)
				.set({
					status: "completed",
					lastEventAt: now,
				})
				.where(
					and(
						eq(communicationTasks.organizationId, params.organizationId),
						eq(communicationTasks.id, updated.escalationTaskId),
					),
				);
		}
		return { updated: true };
	});
}

export async function escalateUnacknowledgedNpsSla(
	organizationId: string,
	npsId: string,
	now = new Date(),
): Promise<{ readonly escalated: boolean }> {
	return withTenantWriteCtx(organizationId, async (tx) => {
		const [row] = await tx
			.select()
			.from(npsFeedbackResponses)
			.where(
				and(
					eq(npsFeedbackResponses.organizationId, organizationId),
					eq(npsFeedbackResponses.id, npsId),
					isNull(npsFeedbackResponses.acknowledgedAt),
					isNull(npsFeedbackResponses.resolvedAt),
				),
			)
			.limit(1);
		if (!row) return { escalated: false };

		await tx
			.insert(proactiveClinicalAlerts)
			.values({
				organizationId,
				alertDomain: "nps_shield",
				dedupeKey: `nps_sla_overdue:${npsId}`,
				patientId: row.patientId,
				severity: "critical",
				title: `Просрочка SLA перехвата негатива (${row.rating}★)`,
				message:
					"Низкая оценка не взята в работу в течение 30 минут — требуется внимание владельца/управляющего.",
				payloadJson: { npsId, rating: row.rating },
				status: "active",
			})
			.onConflictDoNothing();

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(organizationId, {
				type: "NPS_SLA_ESCALATED",
				payload: { npsId, rating: row.rating, timestamp: now.toISOString() },
			});
		});
		return { escalated: true };
	});
}

export function buildSafePublicReviewReplyDraft(params: {
	readonly rating: number;
	readonly clinicName: string;
	readonly patientFirstName?: string | undefined;
}): string {
	const namePart = params.patientFirstName?.trim()
		? `, ${params.patientFirstName.trim()}`
		: "";
	if (params.rating >= 4) {
		return `Благодарим за тёплый отзыв${namePart}! Команда «${params.clinicName}» всегда рада заботиться о Вашем комфорте и здоровье. Ждём на плановые осмотры.`;
	}
	return `Спасибо за обратную связь${namePart}. Мы внимательно разберём ситуацию в «${params.clinicName}» — пожалуйста, свяжитесь с руководителем клиентского сервиса в удобное время.`;
}

export async function listNpsFeedbackResponses(
	organizationId: string,
	limit = 50,
) {
	const safeLimit = Math.max(1, Math.min(100, limit));
	return withTenantReadCtx(organizationId, (tx) =>
		tx
			.select()
			.from(npsFeedbackResponses)
			.where(eq(npsFeedbackResponses.organizationId, organizationId))
			.orderBy(desc(npsFeedbackResponses.createdAt))
			.limit(safeLimit),
	);
}
