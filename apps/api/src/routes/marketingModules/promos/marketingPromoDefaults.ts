/**
 * marketingPromoDefaults.ts — Дефолтные маркетинговые акции и сидирование в PostgreSQL 18.
 */

import { isDemoOrganizationId } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, formatInClinicTz } from "@dental/shared/time/clinicTime";
import { eq } from "drizzle-orm";
import { toPlainRecord } from "../../../lib/safeHttpJson.js";
import { withTenantReadCtx, type TenantDb } from "../../../db/rls.js";
import { organizations } from "../../../db/schema.js";
import { isDemoShowcaseMode } from "../../../security/bypass.js";
import {
	marketingPromoSchema,
	type StoredMarketingPromo,
} from "./marketingPromoSchemas.js";

function formatRelativePromoDate(daysFromNow: number, now: Date = new Date()): string {
	const future = new Date(now.getTime() + daysFromNow * 24 * 60 * 60 * 1000);
	return formatInClinicTz(future, DEFAULT_CLINIC_TIMEZONE, "DD.MM.YYYY");
}

export function buildDefaultServerMarketingPromos(now: Date = new Date()): StoredMarketingPromo[] {
	const hygieneValidUntil = formatRelativePromoDate(30, now);
	const familyValidUntil = formatRelativePromoDate(45, now);
	return [
	{
		id: "promo-hygiene-3500",
		title: "Комплексная профгигиена полости рта",
		badge: "Хит месяца",
		status: "active",
		category: "Профилактика и гигиена",
		discountText: "3 500 ₽ (вместо 5 000 ₽)",
		promoCode: "HYGIENE3500",
		validUntil: hygieneValidUntil,
		minInvoiceRub: 3500,
		minInvoiceKopecks: 350000,
		description:
			"Ультразвуковое снятие твёрдых зубных отложений, щадящая воздушно-абразивная полировка порошком на основе глицина и реминерализующая терапия.",
		conditions: [
			"Включает первичный осмотр врача-терапевта и фотопротокол",
			"Действует в основном отделении клиники",
			"Требуется предварительная запись",
		],
		stats: {
			reach: 0,
			delivered: 0,
			deliveredPercent: 0,
			visits: 0,
			conversionPercent: 0,
			revenueRub: 0,
			budgetSpentRub: 0,
			revenueKopecks: 0,
			budgetSpentKopecks: 0,
			romiPercent: 0,
		},
		templates: {
			sms: "{Имя}, здравствуйте! В клинике «{Клиника}» действует акция: комплексная профгигиена полости рта за {Скидка} по промокоду {Промокод}. Запись: {Ссылка}",
			whatsapp:
				"Здравствуйте, {Имя}!\n\nСпециальное предложение от клиники *{Клиника}*: комплексная ультразвуковая гигиена и воздушно-абразивная полировка по акционной цене *{Скидка}* (вместо 5 000 ₽).\n\nВаш персональный промокод: *{Промокод}*\nЗаписаться в удобное время онлайн: {Ссылка}",
			telegram:
				"Здравствуйте, {Имя}!\n\nВ клинике *{Клиника}* стартовала сезонная акция на комплексную гигиену полости рта: *{Скидка}*.\n\nПромокод: `{Промокод}`\nДействует до {Срок}.\nЗаписаться: {Ссылка}",
		},
		recommendedSegment: "no_visit_6m",
		createdAt: "2026-09-01T09:00:00.000Z",
	},
	{
		id: "promo-birthday-10",
		title: "Скидка на день рождения 10%",
		badge: "Триггерная",
		status: "active",
		category: "Терапия и эстетика",
		discountText: "-10% на терапию и эстетику",
		promoCode: "BIRTHDAY10",
		validUntil: "Бессрочно (за 7 дней до ДР)",
		minInvoiceRub: 2000,
		minInvoiceKopecks: 200000,
		description:
			"Автоматическое персональное поздравление именинников с начислением скидки 10% на любые терапевтические приемы и эстетические реставрации.",
		conditions: [
			"Действует 7 дней до и 14 дней после даты рождения",
			"Не суммируется с другими специальными акциями",
		],
		stats: {
			reach: 0,
			delivered: 0,
			deliveredPercent: 0,
			visits: 0,
			conversionPercent: 0,
			revenueRub: 0,
			budgetSpentRub: 0,
			revenueKopecks: 0,
			budgetSpentKopecks: 0,
			romiPercent: 0,
		},
		templates: {
			sms: "{Имя}, с наступающим днём рождения! Дарим скидку {Скидка} в клинике «{Клиника}» по коду {Промокод}. Запись: {Ссылка}",
			whatsapp:
				"С наступающим днём рождения, {Имя}!\n\nКоманда клиники *{Клиника}* дарит вам праздничную скидку *{Скидка}* на терапевтическое лечение и гигиену.\n\nПромокод: *{Промокод}*\nОнлайн-запись: {Ссылка}",
			telegram:
				"{Имя}, поздравляем с днём рождения!\n\nДарим вам персональную скидку *{Скидка}* по коду `{Промокод}`.\nЖдём вас в *{Клиника}*: {Ссылка}",
		},
		recommendedSegment: "all_active",
		createdAt: "2026-08-15T10:30:00.000Z",
	},
	{
		id: "promo-family-cert",
		title: "Семейный сертификат 5 000 ₽",
		badge: "Семейная",
		status: "active",
		category: "Семейная стоматология",
		discountText: "Сертификат 5 000 ₽ на семью",
		promoCode: "FAMILY5000",
		validUntil: familyValidUntil,
		minInvoiceRub: 15000,
		minInvoiceKopecks: 1500000,
		description:
			"Бонусный сертификат на 5 000 ₽ при совместном лечении двух и более членов семьи (детский прием + терапия или гигиена родителей).",
		conditions: [
			"Распространяется на супругов, детей и родителей",
			"Оплата до 30% стоимости терапевтического плана",
		],
		stats: {
			reach: 0,
			delivered: 0,
			deliveredPercent: 0,
			visits: 0,
			conversionPercent: 0,
			revenueRub: 0,
			budgetSpentRub: 0,
			revenueKopecks: 0,
			budgetSpentKopecks: 0,
			romiPercent: 0,
		},
		templates: {
			sms: "{Имя}, дарим семейный сертификат {Скидка} в клинике «{Клиника}» по коду {Промокод}. Запись: {Ссылка}",
			whatsapp:
				"Здравствуйте, {Имя}!\n\nДля вашей семьи в клинике *{Клиника}* открыт сертификат *{Скидка}* на совместное лечение и профилактику.\n\nКод активации: *{Промокод}*\nЗапись: {Ссылка}",
			telegram:
				"Семейный сертификат *{Скидка}* в клинике *{Клиника}*!\n\nКод: `{Промокод}` (действует до {Срок}).\nЗаписаться: {Ссылка}",
		},
		recommendedSegment: "ortho_therapy",
		createdAt: "2026-08-01T12:00:00.000Z",
	},
	{
		id: "promo-checkup-ct",
		title: "Первичный чекап + КТ за 1 900 ₽",
		badge: "Для новых",
		status: "active",
		category: "Диагностика",
		discountText: "1 900 ₽ (вместо 4 500 ₽)",
		promoCode: "CHECKUP19",
		validUntil: "Бессрочно",
		minInvoiceRub: 1900,
		minInvoiceKopecks: 190000,
		description:
			"Диагностика врача-стоматолога с фотопротоколом, 3D КЛКТ обеих челюстей и планом лечения.",
		conditions: [
			"Действует только для первичных пациентов клиники",
			"Включает заключение рентгенолога",
		],
		stats: {
			reach: 0,
			delivered: 0,
			deliveredPercent: 0,
			visits: 0,
			conversionPercent: 0,
			revenueRub: 0,
			budgetSpentRub: 0,
			revenueKopecks: 0,
			budgetSpentKopecks: 0,
			romiPercent: 0,
		},
		templates: {
			sms: "{Имя}, чекап зубов + 3D КТ всего за {Скидка} в «{Клиника}». Код: {Промокод}. Запись: {Ссылка}",
			whatsapp:
				"Здравствуйте, {Имя}!\n\nПриглашаем на чекап в клинику *{Клиника}*: консультация + 3D КЛКТ за *{Скидка}* по коду *{Промокод}*.\nЗапись: {Ссылка}",
			telegram:
				"{Имя}, чекап и 3D КТ за *{Скидка}* в *{Клиника}*!\nПромокод: `{Промокод}`.\nЗапись: {Ссылка}",
		},
		recommendedSegment: "no_visit_6m",
		createdAt: "2026-07-20T11:00:00.000Z",
	},
];
}

export const DEFAULT_SERVER_MARKETING_PROMOS: StoredMarketingPromo[] =
	buildDefaultServerMarketingPromos();

export async function readOrSeedOrganizationPromos(
	orgId: string,
	executor?: TenantDb,
): Promise<{
	flags: Record<string, unknown>;
	promos: StoredMarketingPromo[];
}> {
	const run = async (tx: TenantDb) => {
		const [org] = await tx
			.select({ flags: organizations.workspaceFeatureFlags })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);

		const existingFlags = toPlainRecord(org?.flags);
		const rawPromos = existingFlags.marketingPromos;

		if (Array.isArray(rawPromos)) {
			const validatedPromos: StoredMarketingPromo[] = [];
			for (const p of rawPromos) {
				const res = marketingPromoSchema.safeParse(p);
				if (res.success) {
					validatedPromos.push(res.data);
				}
			}
			// Явный сохранённый массив (включая [] после удаления последней акции) никогда не воскрешает дефолты.
			return {
				flags: existingFlags,
				promos: validatedPromos,
			};
		}

		// Read-only GET: дефолтные промо показываются исключительно для демо-организации в демо-режиме.
		return {
			flags: existingFlags,
			promos:
				isDemoShowcaseMode() && isDemoOrganizationId(orgId)
					? buildDefaultServerMarketingPromos()
					: [],
		};
	};

	if (executor) {
		return run(executor);
	}
	return withTenantReadCtx(orgId, run);
}
