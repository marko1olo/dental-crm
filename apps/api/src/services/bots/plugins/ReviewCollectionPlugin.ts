import { and, eq, inArray } from "drizzle-orm";
import { onTenantTxCommit, withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	clinics,
	communicationTasks,
	denteTelegramBotConfigs,
	denteTelegramChatLinks,
	organizations,
	patients,
	proactiveClinicalAlerts,
	users,
} from "../../../db/schema.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { resolveTelegramRuntimeContextWithDb } from "../../../routes/telegram/telegramRuntimeResolver.js";
import { findPatientByTelegramChatId } from "../../../telegram/chatLinks.js";
import { dispatchDoctorPush } from "../../telegram/staffCockpit/pushDispatcher.js";
import { wsBroker } from "../../websocketBroker.js";
import type {
	BotInboundMessage,
	BotPlugin,
	BotReply,
	OmnichannelBotRuntime,
} from "../types.js";

const logger = createApiLogger("reviewCollectionPlugin");

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isConfiguredHttpsUrl(value: unknown): value is string {
	if (typeof value !== "string") return false;
	const trimmed = value.trim();
	if (!trimmed.startsWith("https://") && !trimmed.startsWith("http://")) return false;
	return !trimmed.includes("yandex.ru/maps/?text=") &&
		!trimmed.includes("2gis.ru/search/") &&
		!trimmed.includes("prodoctorov.ru/search/");
}

function extractStarRating(msg: BotInboundMessage): number | null {
	const payload = (msg.payload || "").trim().toLowerCase();
	const payloadMatch = /^(?:reviews|nps):rate:([1-5])$/.exec(payload);
	if (payloadMatch) {
		return Number(payloadMatch[1]);
	}

	const text = msg.text.trim().toLowerCase();
	const explicitMatch = /^(?:оценка\s*|рейтинг\s*)?([1-5])(?:\s*(?:★|звезд|балл)[а-яё]*)?$/i.exec(text);
	if (explicitMatch) {
		return Number(explicitMatch[1]);
	}

	if (
		text.includes("ужасно") ||
		text.includes("отвратительно") ||
		text.includes("жалоб") ||
		text.includes("претензи") ||
		text.includes("плохо")
	) {
		return 1;
	}

	return null;
}

/**
 * Плагин сбора отзывов с 1–5★ репутационным щитом (Review Collection & Shield Plugin).
 * - 1–3★: перехват в приватную задачу + алерт главврачу / соло-врачу, 0 ссылок на внешние карты.
 * - 4–5★: реальные настроенные ссылки клиники (Яндекс.Карты / 2ГИС / ПроДокторов), 0 поисковых заглушек.
 */
export class ReviewCollectionPlugin implements BotPlugin {
	readonly name = "review_collection";
	readonly description = "1–5★ репутационный щит и сбор отзывов после завершённого приёма";

	canHandle(msg: BotInboundMessage): boolean {
		const text = msg.text.toLowerCase().trim();
		const payload = msg.payload?.toLowerCase().trim() || "";

		if (
			payload === "reviews:get_links" ||
			payload === "dente:review" ||
			/^(?:reviews|nps):rate:[1-5]$/.test(payload)
		) {
			return true;
		}

		if (extractStarRating(msg) !== null) {
			return true;
		}

		const keywords = [
			"отзыв",
			"оставить отзыв",
			"яндекс карты",
			"2гис",
			"продокторов",
			"поставить оценку",
			"написать отзыв",
			"поделиться впечатлениями",
		];
		return keywords.some((kw) => text.includes(kw));
	}

	async handle(
		msg: BotInboundMessage,
		botRuntime: OmnichannelBotRuntime,
	): Promise<BotReply | null> {
		const orgId = msg.organizationId;
		const rating = extractStarRating(msg);

		const meta = botRuntime.metadata;
		let clinicName =
			typeof meta?.clinicName === "string" && meta.clinicName.trim()
				? meta.clinicName.trim()
				: "нашей клинике";
		let isSoloDoctor = false;
		let yandexUrl: string | null = isConfiguredHttpsUrl(meta?.yandexMapsUrl)
			? meta.yandexMapsUrl.trim()
			: null;
		let gisUrl: string | null = isConfiguredHttpsUrl(meta?.twoGisUrl)
			? meta.twoGisUrl.trim()
			: null;
		let prodoctorovUrl: string | null = isConfiguredHttpsUrl(meta?.prodoctorovUrl)
			? meta.prodoctorovUrl.trim()
			: null;

		try {
			await withTenantReadCtx(orgId, async (tx) => {
				const [[clinic], [orgRow], [botConfig]] = await Promise.all([
					tx
						.select({ name: clinics.name })
						.from(clinics)
						.where(eq(clinics.organizationId, orgId))
						.limit(1),
					tx
						.select({ name: organizations.name, clinicMode: organizations.clinicMode })
						.from(organizations)
						.where(eq(organizations.id, orgId))
						.limit(1),
					tx
						.select({
							clinicReviewUrl: denteTelegramBotConfigs.clinicReviewUrl,
							clinicMapsUrl: denteTelegramBotConfigs.clinicMapsUrl,
						})
						.from(denteTelegramBotConfigs)
						.where(eq(denteTelegramBotConfigs.organizationId, orgId))
						.limit(1),
				]);

				if (clinic?.name) clinicName = clinic.name;
				else if (orgRow?.name) clinicName = orgRow.name;
				isSoloDoctor = orgRow?.clinicMode === "solo_doctor";

				if (isConfiguredHttpsUrl(botConfig?.clinicMapsUrl)) {
					yandexUrl = botConfig.clinicMapsUrl.trim();
				}
				if (isConfiguredHttpsUrl(botConfig?.clinicReviewUrl) && !yandexUrl) {
					yandexUrl = botConfig.clinicReviewUrl.trim();
				}
			});
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err), organizationId: orgId },
				"ReviewCollectionPlugin: failed to load clinic review links from DB",
			);
		}

		// 1–3★ РЕПУТАЦИОННЫЙ ЩИТ: приватная эскалация, 0 ссылок на карты!
		if (rating !== null && rating <= 3) {
			let escalatedTaskId: string | null = null;
			if (UUID_REGEX.test(orgId)) {
				try {
					const execStaffIds = await withTenantWriteCtx(orgId, async (tx) => {
						let resolvedPatientId: string | null = null;
						const [matchedByPhone] = await tx
							.select({ id: patients.id })
							.from(patients)
							.where(
								and(
									eq(patients.organizationId, orgId),
									eq(patients.phone, msg.senderId),
								),
							)
							.limit(1);
						if (matchedByPhone) {
							resolvedPatientId = matchedByPhone.id;
						} else if (msg.channel === "telegram") {
							try {
								const linked = await findPatientByTelegramChatId(
									{ organizationId: orgId },
									msg.senderId,
								);
								if (linked) resolvedPatientId = linked.patientId;
							} catch (lookupErr: unknown) {
								logger.warn(
									{ err: safeLogError(lookupErr), orgId },
									"[ReviewCollectionPlugin] findPatientByTelegramChatId failed",
								);
							}
						}

						if (resolvedPatientId) {
							const [task] = await tx
								.insert(communicationTasks)
								.values({
									organizationId: orgId,
									clinicId: botRuntime.clinicId ?? null,
									patientId: resolvedPatientId,
									assignedRole: isSoloDoctor ? "doctor" : "chief_doctor",
									channel: msg.channel === "max" ? "max" : msg.channel,
									intent: "general",
									status: "needs_call",
									priority: "urgent",
									dueAt: new Date(Date.now() + 15 * 60_000),
									title: `[РЕПУТАЦИОННЫЙ ЩИТ ${rating}★] Срочная связь с пациентом`,
									body: `Пациент поставил оценку ${rating}★ (канал: ${msg.channel}). Комментарий: ${msg.text.slice(0, 400)}`,
								})
								.returning({ id: communicationTasks.id });
							escalatedTaskId = task?.id ?? null;
						}

						const dedupeKey = `nps_shield:${orgId}:${msg.channel}:${msg.senderId}:${msg.timestamp}`;
						await tx
							.insert(proactiveClinicalAlerts)
							.values({
								organizationId: orgId,
								alertDomain: "nps_shield",
								dedupeKey,
								patientId: resolvedPatientId,
								severity: "critical",
								title: `Репутационный щит: оценка ${rating}★ (${msg.channel})`,
								message: `Требуется личный контакт с пациентом: ${msg.text.slice(0, 400)}`,
								payloadJson: {
									rating,
									channel: msg.channel,
									senderId: msg.senderId,
									taskId: escalatedTaskId,
								},
								status: "active",
							})
							.onConflictDoNothing();

						const targetRoles = isSoloDoctor
							? ["owner", "chief_doctor", "doctor"]
							: ["owner", "chief_doctor", "manager"];
						const staffRows = await tx
							.select({ id: users.id, role: users.role })
							.from(users)
							.where(
								and(
									eq(users.organizationId, orgId),
									inArray(users.role, targetRoles),
								),
							);

						onTenantTxCommit(() => {
							wsBroker.broadcastToOrganization(orgId, {
								type: "NPS_NEGATIVE_ALERT",
								payload: {
									taskId: escalatedTaskId,
									rating,
									channel: msg.channel,
									timestamp: new Date().toISOString(),
								},
							});
						});

						return staffRows.map((u) => u.id);
					});

					if (execStaffIds.length > 0) {
						let runtimeRes: Awaited<ReturnType<typeof resolveTelegramRuntimeContextWithDb>> | null = null;
						try {
							runtimeRes = await resolveTelegramRuntimeContextWithDb(orgId);
						} catch (runtimeErr: unknown) {
							logger.warn(
								{ err: safeLogError(runtimeErr), organizationId: orgId },
								"ReviewCollectionPlugin: failed to resolve Telegram runtime context",
							);
						}
						const botToken =
							runtimeRes &&
							runtimeRes.ok &&
							runtimeRes.context.settings.mode !== "disabled"
								? runtimeRes.context.botToken
								: null;
						if (botToken) {
							for (const staffId of execStaffIds) {
								await dispatchDoctorPush({
									organizationId: orgId,
									doctorUserId: staffId,
									botToken,
									push: {
										eventType: "cito_acute_pain",
										doctorUserId: staffId,
										patientFullName: msg.senderName || "Пациент",
										time: new Date().toLocaleTimeString("ru-RU", {
											hour: "2-digit",
											minute: "2-digit",
										}),
										note: `оценка ${rating}★ — требуется личная связь`,
									},
								}).catch((pushErr: unknown) => {
									logger.warn(
										{ err: safeLogError(pushErr), organizationId: orgId, staffId },
										"ReviewCollectionPlugin: staff push dispatch failed",
									);
								});
							}
						}
					}
				} catch (err: unknown) {
					logger.warn(
						{ err: safeLogError(err), organizationId: orgId, rating },
						"ReviewCollectionPlugin: failed to escalate negative rating",
					);
				}
			}

			const contactTitle = isSoloDoctor ? "ваш лечащий врач" : "главный врач клиники";
			return {
				text: [
					`🙏 <b>Спасибо за честную оценку (${rating}★). Нам очень жаль, что визит не оправдал ожиданий.</b>`,
					"",
					`Мы уже передали ваше обращение в приоритетную работу — ${contactTitle} лично разберётся в ситуации и свяжется с вами в ближайшее время.`,
				].join("\n"),
				keyboard: {
					inline: true,
					buttons: [
						[
							{
								text: isSoloDoctor ? "💬 Написать врачу лично" : "💬 Написать главному врачу",
								callbackData: "triage:feedback_complaint",
							},
						],
					],
				},
				actionExecuted: "review_shield_escalated",
				metadata: { rating, shielded: true, taskId: escalatedTaskId },
			};
		}

		// 4–5★ или прямой запрос на ссылки: показываем ТОЛЬКО реально настроенные ссылки клиники
		const linkButtons: Array<Array<{ text: string; url?: string; callbackData?: string }>> = [];
		const linkDescriptions: string[] = [];

		if (yandexUrl) {
			linkDescriptions.push(`📍 <b>Яндекс.Карты:</b> честная оценка сервиса и работы врачей`);
			linkButtons.push([{ text: "🌟 Оставить отзыв на Яндекс.Картах", url: yandexUrl }]);
		}
		if (gisUrl) {
			linkDescriptions.push(`📍 <b>2ГИС:</b> помощь жителям района в выборе стоматологии`);
			linkButtons.push([{ text: "📍 Оставить отзыв в 2ГИС", url: gisUrl }]);
		}
		if (prodoctorovUrl) {
			linkDescriptions.push(`⭐ <b>ПроДокторов:</b> профессиональный отзыв о вашем лечащем враче`);
			linkButtons.push([{ text: "👨‍⚕️ Написать отзыв на ПроДокторов", url: prodoctorovUrl }]);
		}

		linkButtons.push([
			{ text: "💬 Написать лично руководству клиники", callbackData: "triage:feedback_complaint" },
		]);

		const hasExternalLinks = linkDescriptions.length > 0;
		const lines = hasExternalLinks
			? [
					`🌟 <b>Спасибо, что доверяете заботу о вашей улыбке ${clinicName}!</b>`,
					"",
					"Для наших докторов лучшая награда — видеть вас здоровыми и счастливыми.",
					"Пожалуйста, уделите 1 минуту и поделитесь вашими впечатлениями на одной из площадок:",
					"",
					...linkDescriptions,
					"",
					"Ваш отзыв помогает другим пациентам преодолеть страх и получить качественное лечение! ❤️",
				]
			: [
					`🌟 <b>Спасибо за высокую оценку и доверие ${clinicName}!</b>`,
					"",
					"Нам очень приятно получать тёплые слова о работе команды. Если хотите добавить комментарий для врача, напишите его прямо сюда!",
				];

		return {
			text: lines.join("\n"),
			keyboard: {
				inline: true,
				buttons: linkButtons,
			},
			actionExecuted: "review_links_presented",
			metadata: { rating, yandexUrl, gisUrl, prodoctorovUrl },
		};
	}

	/**
	 * Генерация 1–5★ NPS приглашения при переводе визита в статус completed в CRM.
	 */
	static createCompletedVisitReviewInvitation(_clinicName: string, doctorName?: string): BotReply {
		const docGreeting = doctorName ? ` у доктора ${doctorName}` : "";
		return {
			text: [
				`👋 Надеемся, ваш сегодняшний визит${docGreeting} прошёл комфортно и безболезненно!`,
				"",
				"Оцените, пожалуйста, визит по шкале от 1 до 5 — это займёт 5 секунд:",
			].join("\n"),
			keyboard: {
				inline: true,
				buttons: [
					[
						{ text: "⭐ 5", callbackData: "reviews:rate:5" },
						{ text: "🙂 4", callbackData: "reviews:rate:4" },
						{ text: "😐 3", callbackData: "reviews:rate:3" },
						{ text: "😕 2", callbackData: "reviews:rate:2" },
						{ text: "😞 1", callbackData: "reviews:rate:1" },
					],
				],
			},
			actionExecuted: "post_visit_review_prompt",
		};
	}
}
