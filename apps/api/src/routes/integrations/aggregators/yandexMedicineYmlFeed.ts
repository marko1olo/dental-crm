/**
 * yandexMedicineYmlFeed.ts — Генератор кэшируемого Zero-PHI YML-фида для
 * Яндекс Медицины и Яндекс Карт (`/api/public/feeds/:orgSlug/yandex-medicine.yml`).
 *
 * Инварианты:
 * - Защита от XXE/XML-инъекций: экранирование спецсимволов + удаление управляющих символов
 * - Zero-PHI: ни одного имени/телефона/диагноза пациента в фиде
 * - Цены строго из BIGINT копеек без float деления
 * - Ограниченный LRU/TTL-кэш BoundedTtlMap
 */

import { and, asc, eq } from "drizzle-orm";
import { formatDateKeyInTimeZone, resolveValidIanaTimeZone } from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import type { TenantDb } from "../../../db/rls.js";
import { clinics, organizations, serviceCatalogItems, users } from "../../../db/schema.js";
import { BoundedTtlMap } from "../../../lib/boundedTtlMap.js";
import { clinicTimeZone as loadClinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import {
	DENTAL_SPECIALTIES_RU,
	isInternalTechnicalPosition,
	resolveAllowedCategory,
} from "../prodoctorov/index.js";
import { AggregatorGatewayError } from "./aggregatorTransport.js";

const YML_CACHE_TTL_MS = 5 * 60 * 1000;
const ymlFeedCache = new BoundedTtlMap<string, { xml: string; generatedAtIso: string }>({
	maxEntries: 256,
	ttlMs: YML_CACHE_TTL_MS,
});

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Безопасное экранирование XML с удалением управляющих символов и защитой от тегов/DOCTYPE.
 */
export function escapeYmlXml(raw: string | null | undefined): string {
	if (!raw) return "";
	return raw
		.replace(CONTROL_CHARS_RE, "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

/**
 * Чистое BigInt-форматирование целых копеек в строку рублей ("1500.00") без IEEE-754 float.
 */
export function formatBigIntKopecksToDecimalRub(kopecks: bigint): string {
	const negative = kopecks < 0n;
	const absVal = negative ? -kopecks : kopecks;
	const whole = absVal / 100n;
	const frac = absVal % 100n;
	return `${negative ? "-" : ""}${whole.toString()}.${frac.toString().padStart(2, "0")}`;
}

function readBigIntPrice(priceVal: number | bigint | null | undefined, baseVal: number | bigint | null | undefined): bigint {
	const p = typeof priceVal === "bigint" ? priceVal : BigInt(Math.trunc(priceVal ?? 0));
	if (p > 0n) return p;
	const b = typeof baseVal === "bigint" ? baseVal : BigInt(Math.trunc(baseVal ?? 0));
	return b > 0n ? b : 0n;
}

const YML_CATEGORIES: readonly { readonly id: string; readonly name: string }[] = [
	{ id: "consultation", name: "Консультация стоматолога" },
	{ id: "therapy", name: "Терапевтическая стоматология" },
	{ id: "surgery", name: "Хирургическая стоматология и имплантация" },
	{ id: "prosthetics", name: "Ортопедическая стоматология и ортодонтия" },
	{ id: "hygiene", name: "Профессиональная гигиена и профилактика" },
];

const orgSlugCacheIndex = new BoundedTtlMap<string, Set<string>>({
	maxEntries: 256,
	ttlMs: YML_CACHE_TTL_MS,
});

const NON_CITY_SEGMENT_RE =
	/(?:^|[\s.,;-])(?:ул|улица|пр|пр-кт|проспект|пер|переулок|ш|шоссе|б-р|бульвар|пл|площадь|наб|набережная|д|дом|к|корп|стр|оф|обл|область|край|респ|республика|р-н|район|пгт|пос|посёлок|поселок|с|село|дер|деревня|мкр|микрорайон)(?=$|[\s.,;-])/i;

/**
 * Извлекает город из адреса клиники для YML-фида (с префиксом «г. »/«город » или без него).
 */
export function extractCityFromAddress(addr: string | null | undefined): string {
	if (!addr || typeof addr !== "string") return "";
	const trimmed = addr.trim();
	if (!trimmed || trimmed.startsWith("[")) return "";
	const explicitMatch = /(?:^|[,;\s])(?:г\.|(?:г|город)\s+)\s*([^,;]+)/i.exec(trimmed);
	if (explicitMatch?.[1]) {
		const city = explicitMatch[1].trim();
		return city ? `г. ${city}` : "";
	}
	const segments = trimmed.split(/[,;]/);
	for (const rawSeg of segments) {
		const seg = rawSeg.trim();
		if (!seg || /^\d{5,6}$/.test(seg)) continue;
		if (/\d/.test(seg) || !/^[\p{L}]/u.test(seg) || NON_CITY_SEGMENT_RE.test(seg)) {
			return "";
		}
		return `г. ${seg}`;
	}
	return "";
}

export function invalidateYandexMedicineYmlCache(organizationId: string): void {
	const keys = orgSlugCacheIndex.get(organizationId);
	if (keys) {
		for (const cacheKey of keys) {
			ymlFeedCache.delete(cacheKey);
		}
		orgSlugCacheIndex.delete(organizationId);
	}
	ymlFeedCache.delete(organizationId);
}

export async function generateYandexMedicineYmlFeed(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly orgSlug: string;
		readonly basePublicUrl?: string | undefined;
		readonly bypassCache?: boolean | undefined;
		readonly doctorExperienceYears?: ReadonlyMap<string, number> | undefined;
	},
): Promise<{ readonly xml: string; readonly cacheHit: boolean }> {
	const cacheKey = `${params.organizationId}:${params.orgSlug}`;
	if (!params.bypassCache) {
		const cached = ymlFeedCache.get(cacheKey);
		if (cached) {
			return { xml: cached.xml, cacheHit: true };
		}
	}

	const [org] = await tx
		.select({
			id: organizations.id,
			name: organizations.name,
			website: organizations.website,
		})
		.from(organizations)
		.where(eq(organizations.id, params.organizationId))
		.limit(1);

	const [clinic] = await tx
		.select({
			id: clinics.id,
			name: clinics.name,
			address: clinics.address,
			phone: clinics.phone,
			timezone: clinics.timezone,
		})
		.from(clinics)
		.where(eq(clinics.organizationId, params.organizationId))
		.orderBy(asc(clinics.createdAt), asc(clinics.id))
		.limit(1);

	const activeDoctors = await tx
		.select({
			id: users.id,
			fullName: users.fullName,
			specialties: users.specialties,
		})
		.from(users)
		.where(
			and(
				eq(users.organizationId, params.organizationId),
				eq(users.isActive, true),
				eq(users.role, "doctor"),
			),
		)
		.orderBy(asc(users.id))
		.limit(250);

	const catalogItems = await tx
		.select({
			id: serviceCatalogItems.id,
			code: serviceCatalogItems.code,
			title: serviceCatalogItems.title,
			category: serviceCatalogItems.category,
			specialty: serviceCatalogItems.specialty,
			priceKopecks: serviceCatalogItems.priceKopecks,
			basePriceKopecks: serviceCatalogItems.basePriceKopecks,
			durationMinutes: serviceCatalogItems.durationMinutes,
			order804nCode: serviceCatalogItems.order804nCode,
		})
		.from(serviceCatalogItems)
		.where(
			and(
				eq(serviceCatalogItems.organizationId, params.organizationId),
				eq(serviceCatalogItems.isActive, true),
			),
		)
		.orderBy(asc(serviceCatalogItems.id))
		.limit(500);

	const rawTz = await loadClinicTimeZone(params.organizationId, tx);
	const tz = resolveValidIanaTimeZone(rawTz ?? clinic?.timezone);
	const now = new Date();
	const ymlDate = `${formatDateKeyInTimeZone(now, tz)} ${formatInClinicTz(now, tz, "HH:mm")}`;

	const trimmedClinicName = clinic?.name?.trim() ?? "";
	const trimmedOrgName = org?.name?.trim() ?? "";
	const clinicName = trimmedClinicName || trimmedOrgName;
	const companyName = trimmedOrgName || trimmedClinicName;
	if (!clinicName || !companyName) {
		throw new AggregatorGatewayError(
			"yandex_maps",
			"ClinicNameRequired",
			"Укажите наименование клиники в настройках организации перед публикацией YML-фида.",
			409,
		);
	}
	const baseUrl = (params.basePublicUrl?.trim() || org?.website?.trim() || "").replace(/\/+$/, "");
	const clinicPhone = clinic?.phone || "";
	const clinicId = clinic?.id || params.organizationId;

	const categoriesXml = YML_CATEGORIES.map(
		(cat) => `      <category id="${escapeYmlXml(cat.id)}">${escapeYmlXml(cat.name)}</category>`,
	).join("\n");

	const clinicalServices = catalogItems.filter((item) => {
		if (isInternalTechnicalPosition(item)) return false;
		const priceKop = readBigIntPrice(item.priceKopecks, item.basePriceKopecks);
		return priceKop > 0n;
	});

	const offersLines: string[] = [];
	const setsById = new Map<string, { readonly name: string; readonly url: string }>();
	const registerSpecialtySet = (specCode: string): string => {
		const slug = specCode.toLowerCase().replace(/[^a-z0-9_-]+/g, "_") || "universal";
		if (!setsById.has(slug)) {
			const specName = DENTAL_SPECIALTIES_RU[specCode] ?? "Врач-стоматолог";
			setsById.set(slug, {
				name: specName,
				url: baseUrl ? `${baseUrl}/doctors/${encodeURIComponent(slug)}` : "",
			});
		}
		return slug;
	};

	const clinicAddress = clinic?.address?.trim() ?? "";
	const clinicCity = extractCityFromAddress(clinicAddress);

	// 1. Клинические услуги прайс-листа
	for (const item of clinicalServices) {
		const categoryId =
			item.category === "consultation"
				? "consultation"
				: (resolveAllowedCategory(item) ?? "therapy");
		const priceKop = readBigIntPrice(item.priceKopecks, item.basePriceKopecks);
		const priceRub = formatBigIntKopecksToDecimalRub(priceKop);
		const specialtyRu =
			DENTAL_SPECIALTIES_RU[item.specialty] ?? "Врач-стоматолог";
		const serviceCode = item.order804nCode || item.code;
		const serviceUrl = baseUrl ? `${baseUrl}/services/${encodeURIComponent(item.id)}` : "";

		offersLines.push(`      <offer id="srv-${escapeYmlXml(item.id)}" available="true">
        <name>${escapeYmlXml(item.title)}</name>${serviceUrl ? `\n        <url>${escapeYmlXml(serviceUrl)}</url>` : ""}
        <price>${priceRub}</price>
        <currencyId>RUR</currencyId>
        <categoryId>${escapeYmlXml(categoryId)}</categoryId>
        <param name="Тип предложения">Услуга</param>
        <param name="Код услуги">${escapeYmlXml(serviceCode)}</param>
        <param name="Специальность">${escapeYmlXml(specialtyRu)}</param>
        <param name="Длительность (мин)">${String(item.durationMinutes || 30)}</param>
        <param name="Название клиники">${escapeYmlXml(clinicName)}</param>
        ${clinicCity ? `<param name="Город">${escapeYmlXml(clinicCity)}</param>` : ""}
        ${clinicAddress ? `<param name="Адрес клиники">${escapeYmlXml(clinicAddress)}</param>` : ""}
        <param name="Филиал">${escapeYmlXml(clinicId)}</param>
        <param name="Часовой пояс">${escapeYmlXml(tz)}</param>
      </offer>`);
	}

	// 2. Врачи (Yandex YML для врачей: <sets>, <set-ids>, group_id, веб-страница врача, Zero-PHI)
	// Spec: https://yandex.ru/support/webmaster/search-appearance/doctors.html
	const defaultConsultItem =
		clinicalServices.find((s) => s.category === "consultation") ?? clinicalServices[0];
	const fallbackConsultPrice = defaultConsultItem
		? readBigIntPrice(defaultConsultItem.priceKopecks, defaultConsultItem.basePriceKopecks)
		: 0n;

	for (const doc of activeDoctors) {
		const rawSpecs = Array.isArray(doc.specialties)
			? doc.specialties.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
			: [];
		const effectiveSpecs = rawSpecs.length > 0 ? rawSpecs : ["universal"];
		const setIds = [...new Set(effectiveSpecs.map(registerSpecialtySet))];
		const primarySpec = effectiveSpecs[0] ?? "universal";
		const specialtyRu = DENTAL_SPECIALTIES_RU[primarySpec] ?? "Врач-стоматолог";
		const docConsult =
			clinicalServices.find(
				(s) => s.category === "consultation" && s.specialty === primarySpec,
			) ?? defaultConsultItem;
		const docPriceKop = docConsult
			? readBigIntPrice(docConsult.priceKopecks, docConsult.basePriceKopecks)
			: fallbackConsultPrice;
		const docPriceRub = formatBigIntKopecksToDecimalRub(docPriceKop);
		const doctorPageUrl = baseUrl ? `${baseUrl}/doctors/${encodeURIComponent(doc.id)}` : "";
		const nameParts = doc.fullName.trim().split(/\s+/).filter(Boolean);
		const lastName = nameParts[0] ?? doc.fullName;
		const firstName = nameParts[1] ?? "";
		const middleName = nameParts.slice(2).join(" ");
		const acceptsChildren = effectiveSpecs.some((s) => s.toLowerCase().includes("pediatr"));
		const acceptsAdults =
			!acceptsChildren || effectiveSpecs.some((s) => !s.toLowerCase().includes("pediatr"));
		const expYears = params.doctorExperienceYears?.get(doc.id);
		const hasValidExp =
			typeof expYears === "number" && Number.isInteger(expYears) && expYears >= 0;

		offersLines.push(`      <offer id="doc-${escapeYmlXml(doc.id)}" group_id="doc-${escapeYmlXml(doc.id)}" available="true">
        <name>${escapeYmlXml(`${doc.fullName} — ${specialtyRu}`)}</name>${doctorPageUrl ? `\n        <url>${escapeYmlXml(doctorPageUrl)}</url>` : ""}
        <price>${docPriceRub}</price>
        <currencyId>RUR</currencyId>
        <set-ids>${escapeYmlXml(setIds.join(","))}</set-ids>
        <categoryId>consultation</categoryId>
        <param name="Тип предложения">Врач</param>
        <param name="Фамилия">${escapeYmlXml(lastName)}</param>
        ${firstName ? `<param name="Имя">${escapeYmlXml(firstName)}</param>` : ""}
        ${middleName ? `<param name="Отчество">${escapeYmlXml(middleName)}</param>` : ""}
        <param name="ФИО врача">${escapeYmlXml(doc.fullName)}</param>
        <param name="Специальность">${escapeYmlXml(specialtyRu)}</param>
        ${hasValidExp ? `<param name="Годы опыта">${String(expYears)}</param>` : ""}
        ${clinicCity ? `<param name="Город">${escapeYmlXml(clinicCity)}</param>` : ""}
        ${clinicAddress ? `<param name="Адрес клиники">${escapeYmlXml(clinicAddress)}</param>` : ""}
        <param name="Название клиники">${escapeYmlXml(clinicName)}</param>
        <param name="Взрослый врач">${acceptsAdults ? "true" : "false"}</param>
        <param name="Детский врач">${acceptsChildren ? "true" : "false"}</param>
        <param name="Запись онлайн">Да</param>
        <param name="Филиал">${escapeYmlXml(clinicId)}</param>
        <param name="Часовой пояс">${escapeYmlXml(tz)}</param>
      </offer>`);
	}

	const setsXml = [...setsById.entries()]
		.map(
			([id, set]) => `      <set id="${escapeYmlXml(id)}">
        <name>${escapeYmlXml(set.name)}</name>${set.url ? `\n        <url>${escapeYmlXml(set.url)}</url>` : ""}
      </set>`,
		)
		.join("\n");

	const xml = `<?xml version="1.0" encoding="UTF-8"?>
<yml_catalog date="${escapeYmlXml(ymlDate)}">
  <shop>
    <name>${escapeYmlXml(clinicName)}</name>
    <company>${escapeYmlXml(companyName)}</company>${baseUrl ? `\n    <url>${escapeYmlXml(baseUrl)}</url>` : ""}
    ${clinicPhone ? `<phone>${escapeYmlXml(clinicPhone)}</phone>` : ""}
    <currencies>
      <currency id="RUR" rate="1"/>
    </currencies>
${setsXml ? `    <sets>\n${setsXml}\n    </sets>\n` : ""}    <categories>
${categoriesXml}
    </categories>
    <offers>
${offersLines.join("\n")}
    </offers>
  </shop>
</yml_catalog>`;

	ymlFeedCache.set(cacheKey, {
		xml,
		generatedAtIso: now.toISOString(),
	});
	const orgKeys = orgSlugCacheIndex.get(params.organizationId) ?? new Set<string>();
	orgKeys.add(cacheKey);
	orgSlugCacheIndex.set(params.organizationId, orgKeys);

	return { xml, cacheHit: false };
}
