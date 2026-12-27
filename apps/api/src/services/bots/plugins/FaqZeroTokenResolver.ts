/**
 * FaqZeroTokenResolver.ts — Детерминированный справочник ответов пациенту (0 LLM токенов!).
 *
 * Отвечает на типовые вопросы из живой PG18 БД и SETTINGS_REGISTRY:
 * - адрес, маршрут, парковка
 * - график работы + статус «Открыты сейчас» в clinics.timezone
 * - живой прайс из service_catalog_items + clinic_service_price_overrides (формат Kopecks)
 * - детский приём, ДМС, налоговый вычет, рассрочка (по реальным флагам клиники)
 * - время ближайшей записи пациента (если диалог привязан к карте пациента)
 */

import { formatKopecksToRub } from "@dental/shared";
import { and, asc, eq, gte, inArray } from "drizzle-orm";
import { withTenantReadCtx } from "../../../db/rls.js";
import {
	appointments,
	clinics,
	clinicServicePriceOverrides,
	serviceCatalogItems,
} from "../../../db/schema.js";
import { toSafeKopecksNumber } from "../../../lib/moneyBigint.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { resolveEffectiveSettings } from "../../settings/clinicSettingsEngine.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../reports/managerReports/timezone.js";
import type {
	BotInboundMessage,
	BotPlugin,
	BotReply,
	OmnichannelBotRuntime,
} from "../types.js";

const logger = createApiLogger("FaqZeroTokenResolver");

const ADDRESS_KEYWORDS = [
	"адрес",
	"где находитесь",
	"как добраться",
	"маршрут",
	"метро",
	"куда ехать",
	"проезд",
];
const PARKING_KEYWORDS = ["парковк", "машин", "шлагбаум", "припарковаться"];
const HOURS_KEYWORDS = [
	"график",
	"режим работы",
	"время работы",
	"до скольки",
	"во сколько откры",
	"работаете сегодня",
	"выходные",
	"открыты",
];
const PRICE_KEYWORDS = [
	"цена",
	"цены",
	"стоимость",
	"сколько стоит",
	"прайс",
	"почем",
	"почём",
	"гигиен",
	"чистк",
	"кариес",
	"пломб",
	"имплант",
	"коронк",
	"удален",
	"консультац",
	"снимок",
];
const POLICY_KEYWORDS = [
	"дет",
	"ребен",
	"ребён",
	"дмс",
	"рассрочк",
	"налогов",
	"вычет",
];
const NEXT_APPOINTMENT_KEYWORDS = [
	"мой прием",
	"мой приём",
	"моя запись",
	"когда мне на прием",
	"когда мне на приём",
	"во сколько я записан",
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isClinicOpenAtNow(
	workingHoursJson: unknown,
	now: Date,
	timeZone: string,
): boolean | null {
	if (!isPlainObject(workingHoursJson)) {
		return null;
	}
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone,
		weekday: "short",
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	}).formatToParts(now);
	const weekdayRaw = (parts.find((p) => p.type === "weekday")?.value ?? "").toLowerCase();
	const hour = Number.parseInt(parts.find((p) => p.type === "hour")?.value ?? "0", 10);
	const minute = Number.parseInt(parts.find((p) => p.type === "minute")?.value ?? "0", 10);
	const nowMin = (hour % 24) * 60 + minute;

	const daySpec = workingHoursJson[weekdayRaw] ?? workingHoursJson[weekdayRaw.slice(0, 3)];
	if (isPlainObject(daySpec)) {
		if (daySpec.closed === true) return false;
		if (typeof daySpec.open === "string" && typeof daySpec.close === "string") {
			const [oh, om] = daySpec.open.split(":").map((n) => Number.parseInt(n, 10));
			const [ch, cm] = daySpec.close.split(":").map((n) => Number.parseInt(n, 10));
			if (Number.isFinite(oh) && Number.isFinite(ch)) {
				const openMin = (oh ?? 0) * 60 + (om || 0);
				const closeMin = (ch ?? 0) * 60 + (cm || 0);
				return nowMin >= openMin && nowMin < closeMin;
			}
		}
	}
	return null;
}

export async function resolveFaqZeroTokenAnswer(params: {
	readonly organizationId: string;
	readonly clinicId?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly text: string;
	readonly now?: Date | undefined;
}): Promise<BotReply | null> {
	const rawText = params.text.trim();
	const lower = rawText.toLowerCase();
	if (!lower) return null;

	const matchParking = PARKING_KEYWORDS.some((kw) => lower.includes(kw));
	const matchAddress = ADDRESS_KEYWORDS.some((kw) => lower.includes(kw));
	const matchHours = HOURS_KEYWORDS.some((kw) => lower.includes(kw));
	const matchPrice = PRICE_KEYWORDS.some((kw) => lower.includes(kw));
	const matchPolicy = POLICY_KEYWORDS.some((kw) => lower.includes(kw));
	const matchNextAppt = NEXT_APPOINTMENT_KEYWORDS.some((kw) =>
		lower.includes(kw),
	);

	if (
		!matchParking &&
		!matchAddress &&
		!matchHours &&
		!matchPrice &&
		!matchPolicy &&
		!matchNextAppt
	) {
		return null;
	}

	const now = params.now ?? new Date();

	try {
		return await withTenantReadCtx(params.organizationId, async (tx) => {
			const [clinic] = await tx
				.select({
					id: clinics.id,
					name: clinics.name,
					address: clinics.address,
					phone: clinics.phone,
					timezone: clinics.timezone,
					workingHoursJson: clinics.workingHoursJson,
				})
				.from(clinics)
				.where(
					params.clinicId
						? and(
								eq(clinics.organizationId, params.organizationId),
								eq(clinics.id, params.clinicId),
							)
						: eq(clinics.organizationId, params.organizationId),
				)
				.limit(1);

			const effective = await resolveEffectiveSettings(params.organizationId, {
				tx,
				...(params.clinicId ? { branchId: params.clinicId } : {}),
				keys: [
					"clinic.localization.country_code",
					"integrations.reviews.clinic_address_text",
					"integrations.reviews.parking_info_text",
					"integrations.reviews.working_hours_text",
					"integrations.reviews.children_accepted",
					"integrations.reviews.dms_accepted",
					"autopilot.plan_hunter.installment_enabled",
					"autopilot.plan_hunter.installment_max_months",
				],
			});

			const timeZone =
				clinic?.timezone ||
				(await clinicTimeZone(params.organizationId, tx)) ||
				DEFAULT_CLINIC_TIME_ZONE;
			const parts: string[] = [];

			if (matchAddress || matchParking) {
				const addrSetting =
					typeof effective["integrations.reviews.clinic_address_text"]?.value ===
					"string"
						? effective["integrations.reviews.clinic_address_text"].value.trim()
						: "";
				const addr = addrSetting || clinic?.address?.trim() || "";
				if (matchAddress) {
					parts.push(
						addr
							? `📍 Наш адрес: ${addr}${clinic?.phone ? ` (тел.: ${clinic.phone})` : ""}.`
							: `📍 Клиника «${clinic?.name ?? "Стоматология"}»${clinic?.phone ? `, телефон регистратуры: ${clinic.phone}` : ""}.`,
					);
				}
				if (matchParking) {
					const parking =
						typeof effective["integrations.reviews.parking_info_text"]?.value ===
						"string"
							? effective["integrations.reviews.parking_info_text"].value.trim()
							: "";
					parts.push(
						parking
							? `🅿️ Парковка: ${parking}`
							: "🅿️ Уточнить свободное место у входа можно у администратора по телефону перед визитом.",
					);
				}
			}

			if (matchHours) {
				const hoursSetting =
					typeof effective["integrations.reviews.working_hours_text"]?.value ===
					"string"
						? effective["integrations.reviews.working_hours_text"].value.trim()
						: "";
				const openState = isClinicOpenAtNow(
					clinic?.workingHoursJson ?? null,
					now,
					timeZone,
				);
				const statusBadge =
					openState === true
						? "Сейчас мы открыты."
						: openState === false
							? "Сейчас клиника закрыта, но мы передадим заявку на утро."
							: "";
				parts.push(
					hoursSetting
						? `🕒 Режим работы: ${hoursSetting}${statusBadge ? ` ${statusBadge}` : ""}`
						: statusBadge
							? `🕒 ${statusBadge} Точный график работы уточните у администратора.`
							: "🕒 Точный график работы клиники уточните у администратора.",
				);
			}

			if (matchPolicy) {
				if (lower.includes("дет") || lower.includes("ребен") || lower.includes("ребён")) {
					const childrenOk =
						effective["integrations.reviews.children_accepted"]?.value === true;
					parts.push(
						childrenOk
							? "👶 Да, у нас ведётся детский стоматологический приём."
							: "Сейчас клиника специализируется только на взрослом приёме.",
					);
				}
				if (lower.includes("дмс")) {
					const dmsOk =
						effective["integrations.reviews.dms_accepted"]?.value === true;
					parts.push(
						dmsOk
							? "🩺 Мы работаем по полисам ДМС — подскажите название вашей страховой компании."
							: "Сейчас обслуживание по полисам ДМС в клинике временно не ведётся.",
					);
				}
				if (lower.includes("рассрочк")) {
					const instOk =
						effective["autopilot.plan_hunter.installment_enabled"]?.value ===
						true;
					const monthsRaw =
						effective["autopilot.plan_hunter.installment_max_months"]?.value;
					const months =
						typeof monthsRaw === "number" && Number.isFinite(monthsRaw)
							? monthsRaw
							: 6;
					parts.push(
						instOk
							? `💳 В клинике доступна рассрочка до ${months} месяцев. Точные условия оформит администратор.`
							: "Оплата лечения проходит поэтапно за фактически выполненные процедуры; оформление рассрочки сейчас не подключено.",
					);
				}
				if (lower.includes("налогов") || lower.includes("вычет")) {
					const rawCountry =
						typeof effective["clinic.localization.country_code"]?.value === "string"
							? effective["clinic.localization.country_code"].value.trim().toUpperCase()
							: "";
					parts.push(
						rawCountry === "RU"
							? "📄 После оплаты лечения мы оформляем полный пакет документов для социального налогового вычета 13%."
							: "📄 Возможность оформления документов для налогового вычета уточните у администратора клиники.",
					);
				}
			}

			if (matchPrice) {
				const catalog = await tx
					.select({
						id: serviceCatalogItems.id,
						title: serviceCatalogItems.title,
						priceKopecks: serviceCatalogItems.priceKopecks,
					})
					.from(serviceCatalogItems)
					.where(
						and(
							eq(serviceCatalogItems.organizationId, params.organizationId),
							eq(serviceCatalogItems.isActive, true),
						),
					)
					.limit(200);

				const overrides = clinic?.id
					? await tx
							.select({
								serviceId: clinicServicePriceOverrides.serviceId,
								priceKopecks: clinicServicePriceOverrides.priceKopecks,
							})
							.from(clinicServicePriceOverrides)
							.where(
								and(
									eq(
										clinicServicePriceOverrides.organizationId,
										params.organizationId,
									),
									eq(clinicServicePriceOverrides.clinicId, clinic.id),
									eq(clinicServicePriceOverrides.isActive, true),
								),
							)
					: [];
				const overrideMap = new Map<string, number>();
				for (const o of overrides) {
					if (o.priceKopecks !== null && o.priceKopecks !== undefined) {
						overrideMap.set(o.serviceId, toSafeKopecksNumber(BigInt(o.priceKopecks)));
					}
				}

				const searchWords = lower
					.split(/[^а-яёa-z0-9]+/i)
					.filter((w) => w.length >= 4 && !["цена", "цены", "стоимость", "сколько", "стоит", "прайс"].includes(w));

				const scored = catalog
					.map((item) => {
						const effectiveKopecks = overrideMap.get(item.id) ?? toSafeKopecksNumber(item.priceKopecks);
						const titleLower = item.title.toLowerCase();
						const hits = searchWords.filter((w) =>
							titleLower.includes(w.slice(0, Math.max(4, w.length - 1))),
						).length;
						return { item, effectiveKopecks, hits };
					})
					.filter((x) => x.effectiveKopecks > 0)
					.sort((a, b) => b.hits - a.hits || a.effectiveKopecks - b.effectiveKopecks);

				const picked =
					scored.filter((s) => s.hits > 0).slice(0, 5).length > 0
						? scored.filter((s) => s.hits > 0).slice(0, 5)
						: scored.slice(0, 5);

				if (picked.length > 0) {
					const lines = picked.map(
						(p) => `• ${p.item.title}: ${formatKopecksToRub(p.effectiveKopecks)}`,
					);
					parts.push(
						`💰 Актуальные позиции прейскуранта:\n${lines.join("\n")}\nТочную смету составляет врач на очной консультации.`,
					);
				} else {
					parts.push(
						"Точную стоимость подберёт администратор или врач на консультации с учётом Вашей ситуации.",
					);
				}
			}

			if (matchNextAppt && params.patientId) {
				const [nextAppt] = await tx
					.select({ startsAt: appointments.startsAt })
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, params.organizationId),
							eq(appointments.patientId, params.patientId),
							gte(appointments.startsAt, now),
							inArray(appointments.status, ["planned", "confirmed"]),
						),
					)
					.orderBy(asc(appointments.startsAt))
					.limit(1);

				if (nextAppt) {
					const formatted = new Intl.DateTimeFormat("ru-RU", {
						timeZone,
						day: "numeric",
						month: "long",
						hour: "2-digit",
						minute: "2-digit",
					}).format(nextAppt.startsAt);
					parts.push(`📅 Ваш ближайший визит запланирован на ${formatted}.`);
				} else {
					parts.push("📅 Активных предстоящих записей сейчас нет — помочь подобрать время?");
				}
			}

			if (parts.length === 0) return null;
			return {
				text: parts.join("\n\n"),
				actionExecuted: "faq_zero_token_resolved",
				metadata: { zeroTokens: true },
			};
		});
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), organizationId: params.organizationId },
			"[FaqZeroTokenResolver] Failed to resolve FAQ",
		);
		return null;
	}
}

export class FaqZeroTokenResolver implements BotPlugin {
	public readonly name = "FaqZeroTokenResolver";
	public readonly description =
		"Детерминированные ответы из БД (адрес, парковка, часы работы, живой прайс) без LLM.";

	public canHandle(msg: BotInboundMessage): boolean {
		const text = msg.text.toLowerCase();
		return [
			...ADDRESS_KEYWORDS,
			...PARKING_KEYWORDS,
			...HOURS_KEYWORDS,
			...PRICE_KEYWORDS,
			...POLICY_KEYWORDS,
			...NEXT_APPOINTMENT_KEYWORDS,
		].some((kw) => text.includes(kw));
	}

	public async handle(
		msg: BotInboundMessage,
		botRuntime: OmnichannelBotRuntime,
	): Promise<BotReply | null> {
		const patientId =
			typeof msg.rawEvent?.patientId === "string"
				? msg.rawEvent.patientId
				: undefined;
		return resolveFaqZeroTokenAnswer({
			organizationId: msg.organizationId,
			clinicId: botRuntime.clinicId,
			patientId,
			text: msg.text,
		});
	}
}
