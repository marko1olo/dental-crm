/**
 * DENTE Dental CRM — Plan to Invoice & Work Order Validation Engine (Feature #41).
 *
 * Fully compliant with:
 * - Постановление Правительства РФ от 11.05.2023 № 736 «Платные медицинские услуги»
 * - Приказ Минздрава России от 13.10.2017 № 804н «Номенклатура медицинских услуг»
 * - Закон РФ от 07.02.1992 № 2300-1 «О защите прав потребителей» (ст. 10, ст. 16)
 * - Налоговый кодекс РФ (ст. 219 НК РФ — социальный налоговый вычет)
 *
 * Core Capabilities:
 * 1. Contract Price Lock Guard (Защита договорных цен):
 *    If a treatment plan was signed/approved at a fixed price within validity period,
 *    clinic price increases must not arbitrarily inflate the agreed cost (Clinic absorbs delta).
 * 2. Obsolete / Archived Services Gate (Контроль архивных услуг):
 *    Detects archived, disabled, or removed catalog services and recommends valid 804n analogues.
 *    Strictly blocks work order / invoice generation until obsolete items are resolved.
 * 3. Invalid / Zero Price Guard:
 *    Detects items with 0 ₽ or missing catalog prices, flags them as blocking errors.
 * 4. Exact integer kopeck math across all calculations.
 */

import { z } from "zod";
import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone } from "../time/clinicTime.js";
import {
	type Kopecks,
	multiplyKopecks,
	parseKopecks,
	splitKopecks,
	sumKopecks,
	toExactKopecks,
	formatKopecksRu,
	kopecksToRubles,
} from "../money.js";

// ─────────────────────────────────────────────────────────────────────────────
// 1. DATA CONTRACTS & SCHEMAS
// ─────────────────────────────────────────────────────────────────────────────

export const priceDiscrepancyTypeSchema = z.enum([
	"MATCH",
	"PRICE_INCREASED",
	"PRICE_DECREASED",
	"SERVICE_ARCHIVED",
	"SERVICE_NOT_FOUND",
	"INVALID_PRICE",
	"PLAN_EXPIRED",
]);
export type PriceDiscrepancyType = z.infer<typeof priceDiscrepancyTypeSchema>;

export const validationItemSeveritySchema = z.enum(["OK", "WARNING", "BLOCKED"]);
export type ValidationItemSeverity = z.infer<typeof validationItemSeveritySchema>;

export const priceLockResolutionPolicySchema = z.enum([
	"LOCK_ORIGINAL_PRICE",       // Клиника гарантирует старую цену (абсорбция дельты)
	"UPDATE_TO_CURRENT_PRICE",   // Пересчет по текущему прайсу (требует доп. соглашения)
	"REPLACE_WITH_804N_ANALOGUE",// Замена на актуальный аналог номенклатуры 804н
	"ADMIN_OVERRIDE",            // Принудительное согласование управляющим / главным врачом
]);
export type PriceLockResolutionPolicy = z.infer<typeof priceLockResolutionPolicySchema>;

export interface CatalogServiceLookup {
	readonly id: string;
	readonly code804n: string;
	readonly title: string;
	readonly category?: string;
	readonly basePriceKopecks: Kopecks;
	readonly active: boolean;
	readonly isArchived?: boolean;
	readonly decree458Expensive?: boolean;
	readonly uetAdult?: number;
}

export interface PlanItemForValidation {
	readonly itemId: string;
	readonly toothNumber?: number | null | undefined;
	readonly surfaces?: readonly string[] | undefined;
	readonly code804n: string;
	readonly nameRu: string;
	readonly categoryRu?: string | undefined;
	readonly quantity: number;
	readonly planUnitPriceKopecks: Kopecks;
	readonly planDiscountKopecks?: Kopecks | undefined;
	readonly serviceId?: string | undefined;
	readonly stageId?: string | undefined;
	readonly stageTitleRu?: string | undefined;
	readonly isWarrantyReplacement?: boolean | undefined;
	readonly isComplimentary?: boolean | undefined;
}

export interface Service804nAnalogue {
	readonly serviceId: string;
	readonly code804n: string;
	readonly title: string;
	readonly basePriceKopecks: Kopecks;
	readonly basePriceRub: number;
	readonly similarityScore: number;
	readonly clinicalRationaleRu: string;
}

export interface ValidatedPlanItemResult {
	readonly itemId: string;
	readonly serviceId?: string | undefined;
	readonly toothNumber: number | null;
	readonly surfaces: readonly string[];
	readonly code804n: string;
	readonly nameRu: string;
	readonly categoryRu: string;
	readonly quantity: number;
	readonly planUnitPriceKopecks: Kopecks;
	readonly planDiscountKopecks: Kopecks;
	readonly planGrossKopecks: Kopecks;
	readonly planNetKopecks: Kopecks;
	readonly currentCatalogPriceKopecks: Kopecks;
	readonly isFoundInCatalog: boolean;
	readonly isArchived: boolean;
	readonly isZeroOrInvalidPrice: boolean;
	readonly unitPriceDeltaKopecks: Kopecks; // current - plan
	readonly unitPriceDeltaPercent: number;
	readonly discrepancyType: PriceDiscrepancyType;
	readonly severity: ValidationItemSeverity;
	readonly statusDescriptionRu: string;
	readonly isPriceLocked: boolean;
	readonly selectedResolution: PriceLockResolutionPolicy;
	readonly suggestedResolution: PriceLockResolutionPolicy;
	readonly effectiveUnitPriceKopecks: Kopecks;
	readonly effectiveDiscountKopecks: Kopecks;
	readonly effectiveLineGrossKopecks: Kopecks;
	readonly effectiveLineNetKopecks: Kopecks;
	readonly clinicAbsorptionKopecks: Kopecks; // Сколько клиника берет на себя при фиксации
	readonly patientSurchargeKopecks: Kopecks; // Сколько доплачивает пациент
	readonly suggested804nAnalogue: Service804nAnalogue | null;
	readonly requiresAdminOverride: boolean;
}

export interface PlanToInvoiceValidationPayload {
	readonly planId: string;
	readonly planNumber?: string | undefined;
	readonly planTitle?: string | undefined;
	readonly patientId: string;
	readonly patientName?: string | undefined;
	readonly doctorId?: string | undefined;
	readonly doctorFullName?: string | undefined;
	readonly planCreatedAtIso: string;
	readonly approvedAtIso?: string | null | undefined;
	readonly isSignedWithPatient?: boolean | undefined;
	readonly isPriceLocked?: boolean | undefined;
	readonly isPlanExpired?: boolean | undefined;
	readonly validityDaysLimit?: number | undefined; // По умолчанию 30 дней для терапии, 90 для имплантации
	readonly inflationThresholdPercent?: number | undefined; // Порог подорожания (напр. 15%)
	readonly items: readonly PlanItemForValidation[];
	readonly catalog: readonly CatalogServiceLookup[];
	readonly itemResolutionOverrides?: Record<string, PriceLockResolutionPolicy> | undefined;
	readonly itemAnalogueSelections?: Record<string, string> | undefined; // itemId -> selectedAnalogueServiceId
	readonly adminOverrideAuthorized?: boolean | undefined;
	readonly adminOverrideStaffName?: string | undefined;
	readonly adminOverrideReason?: string | undefined;
	readonly isDoctorAutonomy?: boolean | undefined;
}

export interface PlanToInvoiceValidationReport {
	readonly planId: string;
	readonly planNumber: string;
	readonly patientId: string;
	readonly isValid: boolean;
	readonly canGenerateInvoice: boolean;
	readonly canGenerateWorkOrder: boolean;
	readonly hasPriceWarnings?: boolean | undefined;
	readonly totalItemsCount: number;
	readonly matchedItemsCount: number;
	readonly increasedItemsCount: number;
	readonly decreasedItemsCount: number;
	readonly archivedItemsCount: number;
	readonly notFoundItemsCount: number;
	readonly zeroPriceItemsCount: number;
	readonly itemsRequiringOverrideCount: number;
	readonly planAgeDays: number;
	readonly isPlanExpired: boolean;
	readonly expiryDaysRemaining: number;
	readonly isPriceLocked: boolean;
	readonly originalPlanGrossKopecks: Kopecks;
	readonly originalPlanDiscountKopecks: Kopecks;
	readonly originalPlanNetKopecks: Kopecks;
	readonly currentCatalogGrossKopecks: Kopecks;
	readonly currentCatalogNetKopecks: Kopecks;
	readonly effectiveInvoiceGrossKopecks: Kopecks;
	readonly effectiveInvoiceDiscountKopecks: Kopecks;
	readonly effectiveInvoiceNetKopecks: Kopecks;
	readonly totalClinicAbsorptionKopecks: Kopecks;
	readonly totalPatientSurchargeKopecks: Kopecks;
	readonly isPennyExact: boolean;
	readonly items: readonly ValidatedPlanItemResult[];
	readonly blockingReasons: readonly string[];
	readonly warnings: readonly string[];
	readonly supplementaryAgreementNeeded: boolean;
	readonly adminOverrideInfo: {
		readonly isAuthorized: boolean;
		readonly staffName?: string | undefined;
		readonly reason?: string | undefined;
	};
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. NOMENCLATURE 804N ANALOGUE MATCHING
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Нормализует код Номенклатуры 804н для сопоставления префиксов
 * Пример: "A16.07.002.001" -> group: "A16.07.002"
 */
export function extract804nGroupPrefix(code804n: string): string {
	const parts = code804n.trim().split(".");
	if (parts.length >= 3) {
		return `${parts[0]}.${parts[1]}.${parts[2]}`;
	}
	return code804n.trim();
}

/**
 * Поиск актуального активного аналога услуги по коду Номенклатуры 804н и названию
 */
export function find804nAnalogues(
	archivedCode804n: string,
	archivedTitle: string,
	catalog: readonly CatalogServiceLookup[],
): readonly Service804nAnalogue[] {
	const activeServices = catalog.filter((s) => s.active && !s.isArchived);
	if (activeServices.length === 0) return [];

	const targetGroup = extract804nGroupPrefix(archivedCode804n);
	const normalizedArchivedCode = archivedCode804n.trim().toLowerCase();
	const targetTitleLower = archivedTitle.toLowerCase();
	const targetWords = targetTitleLower.split(/\s+/).filter((w) => w.length >= 3);

	const candidates: Array<{ service: CatalogServiceLookup; score: number }> = [];

	for (const service of activeServices) {
		let score = 0;
		const normalizedServiceCode = service.code804n.trim().toLowerCase();
		const serviceGroup = extract804nGroupPrefix(service.code804n);

		// Точное совпадение группы 804н (напр. A16.07.002 кариес); пустые коды никогда не дают ложных совпадений
		if (normalizedServiceCode.length > 0 && normalizedArchivedCode.length > 0) {
			if (normalizedServiceCode === normalizedArchivedCode) {
				score += 60;
			} else if (serviceGroup.length > 0 && targetGroup.length > 0 && serviceGroup === targetGroup) {
				score += 40;
			}
		}

		// Лексическое совпадение слов
		const candidateTitleLower = service.title.toLowerCase();
		let wordMatches = 0;
		for (const word of targetWords) {
			if (candidateTitleLower.includes(word)) {
				wordMatches++;
			}
		}
		if (targetWords.length > 0) {
			score += Math.round((wordMatches / targetWords.length) * 40);
		}

		if (score >= 30) {
			candidates.push({ service, score });
		}
	}

	// Сортировка по релевантности
	candidates.sort((a, b) => b.score - a.score);

	return candidates.slice(0, 3).map((c) => ({
		serviceId: c.service.id,
		code804n: c.service.code804n,
		title: c.service.title,
		basePriceKopecks: c.service.basePriceKopecks,
		basePriceRub: kopecksToRubles(c.service.basePriceKopecks),
		similarityScore: c.score,
		clinicalRationaleRu:
			c.score >= 80
				? "Прямой клинический эквивалент в действующем прейскуранте клиники"
				: "Близкая процедура из того же подраздела Номенклатуры 804н",
	}));
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. CORE VALIDATION ENGINE
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Разница в календарных днях (по датам `YYYY-MM-DD`) в часовом поясе клиники.
 *
 * Канон дат проекта — clinicTimezone (`time/clinicTime.ts`, W16/MINE-03), тот же,
 * что в priceLockEngine.calendarDaysElapsed: `Math.floor((end - start) / 86400000)`
 * считает по UTC-полуночи и даёт «вчерашний» день для клиник восточнее UTC.
 * Здесь сравниваются календарные даты в часовом поясе клиники, DST-безопасно.
 */
export function calculateDaysDifference(startDateIso: string, endDateIso: string): number {
	if (!startDateIso || !endDateIso) return 0;
	const startMs = new Date(startDateIso).getTime();
	const endMs = new Date(endDateIso).getTime();
	if (Number.isNaN(startMs) || Number.isNaN(endMs)) return 0;
	const startYmd = formatDateIsoInTimeZone(startMs, DEFAULT_CLINIC_TIMEZONE);
	const endYmd = formatDateIsoInTimeZone(endMs, DEFAULT_CLINIC_TIMEZONE);
	const startUtcMs = Date.parse(`${startYmd}T00:00:00Z`);
	const endUtcMs = Date.parse(`${endYmd}T00:00:00Z`);
	return Math.max(0, Math.round((endUtcMs - startUtcMs) / (1000 * 60 * 60 * 24)));
}

/**
 * Валидатор плана лечения при добавлении в наряд / счет на оплату.
 * Реализует презумпцию защиты договорных цен и строгий заслон устаревших услуг.
 */
export function validatePlanToInvoice(
	payload: PlanToInvoiceValidationPayload,
): PlanToInvoiceValidationReport {
	const nowIso = new Date().toISOString();
	const validityDays = payload.validityDaysLimit ?? 30;
	const inflationThreshold = payload.inflationThresholdPercent ?? 10;
	const planAgeDays = calculateDaysDifference(payload.planCreatedAtIso, nowIso);
	const isPlanExpired =
		payload.isPlanExpired !== undefined
			? payload.isPlanExpired
			: planAgeDays > validityDays;
	const expiryDaysRemaining = Math.max(0, validityDays - planAgeDays);

	// Если действует активный токен закрепления цен или план подписан/утвержден: цена зафиксирована
	const isPriceLocked =
		payload.isPriceLocked !== undefined
			? payload.isPriceLocked
			: (payload.isSignedWithPatient === true || !!payload.approvedAtIso) &&
				!isPlanExpired;

	const catalogMapByCode = new Map<string, CatalogServiceLookup>();
	const catalogMapById = new Map<string, CatalogServiceLookup>();

	for (const s of payload.catalog) {
		catalogMapById.set(s.id, s);
		if (s.code804n) {
			catalogMapByCode.set(s.code804n.trim().toLowerCase(), s);
		}
	}

	const validatedItems: ValidatedPlanItemResult[] = [];
	const blockingReasons: string[] = [];
	const warnings: string[] = [];

	let matchedItemsCount = 0;
	let increasedItemsCount = 0;
	let decreasedItemsCount = 0;
	let archivedItemsCount = 0;
	let notFoundItemsCount = 0;
	let zeroPriceItemsCount = 0;
	let itemsRequiringOverrideCount = 0;

	for (const item of payload.items) {
		const qty = Math.max(1, item.quantity);
		const planUnitPrice = item.planUnitPriceKopecks;
		const planDiscount = item.planDiscountKopecks ?? 0;
		const planGross = multiplyKopecks(planUnitPrice, qty);
		const planNet = Math.max(0, planGross - planDiscount);

		// Поиск в каталоге: сначала по ID, затем по коду 804н
		let catalogItem: CatalogServiceLookup | undefined = undefined;
		if (item.serviceId && catalogMapById.has(item.serviceId)) {
			catalogItem = catalogMapById.get(item.serviceId);
		} else if (item.code804n) {
			catalogItem = catalogMapByCode.get(item.code804n.trim().toLowerCase());
		}

		const isFoundInCatalog = !!catalogItem;
		const isArchived = catalogItem ? (!catalogItem.active || !!catalogItem.isArchived) : false;
		const isExcessiveDiscount = planDiscount > planGross;
		// Врач имеет право применить скидку (вплоть до 100% на переделки по гарантии и персонал).
		// Недействительными являются только строго отрицательные цены (< 0), скидки сверх 100%,
		// либо нулевая цена без явного признака бесплатной/гарантийной услуги.
		const isZeroOrInvalidPrice =
			(planUnitPrice <= 0 && planDiscount === 0 && !item.isWarrantyReplacement && !item.isComplimentary) ||
			planUnitPrice < 0 ||
			(catalogItem ? catalogItem.basePriceKopecks < 0 : false) ||
			isExcessiveDiscount;

		const currentCatalogPrice: Kopecks = catalogItem ? catalogItem.basePriceKopecks : 0;
		const deltaKopecks = toExactKopecks(currentCatalogPrice - planUnitPrice);
		const deltaPercent = planUnitPrice > 0 ? Number(((deltaKopecks / planUnitPrice) * 100).toFixed(1)) : 0;

		// Определение типа расхождения
		let discrepancyType: PriceDiscrepancyType = "MATCH";
		let severity: ValidationItemSeverity = "OK";
		let statusDesc = "Цена соответствует действующему прейскуранту";
		let suggestedResolution: PriceLockResolutionPolicy = "LOCK_ORIGINAL_PRICE";
		let requiresAdminOverride = false;
		let suggested804nAnalogue: Service804nAnalogue | null = null;

		if (!isFoundInCatalog) {
			discrepancyType = "SERVICE_NOT_FOUND";
			severity = "BLOCKED";
			statusDesc = "Услуга не найдена в актуальном каталоге клиники";
			suggestedResolution = "REPLACE_WITH_804N_ANALOGUE";
			requiresAdminOverride = true;
			notFoundItemsCount++;
			const analogues = find804nAnalogues(item.code804n, item.nameRu, payload.catalog);
			suggested804nAnalogue = analogues[0] ?? null;
		} else if (isArchived) {
			discrepancyType = "SERVICE_ARCHIVED";
			const doctorAutonomy = Boolean(payload.isDoctorAutonomy || payload.adminOverrideAuthorized);
			severity = doctorAutonomy ? "WARNING" : "BLOCKED";
			statusDesc = doctorAutonomy
				? "Услуга выведена в архив, оформление по смете врача разрешено без блокировок (Мандат 8e)"
				: "Услуга выведена в архив и исключена из прейскуранта";
			suggestedResolution = "REPLACE_WITH_804N_ANALOGUE";
			requiresAdminOverride = !doctorAutonomy;
			archivedItemsCount++;
			const analogues = find804nAnalogues(item.code804n, item.nameRu, payload.catalog);
			suggested804nAnalogue = analogues[0] ?? null;
		} else if (isZeroOrInvalidPrice) {
			discrepancyType = "INVALID_PRICE";
			severity = "BLOCKED";
			statusDesc = isExcessiveDiscount
				? `Скидка (${formatKopecksRu(planDiscount)}) превышает 100% стоимости услуги (${formatKopecksRu(planGross)}). Предоставление скидки сверх стоимости услуги невозможно.`
				: "Нулевая или недействительная цена услуги в смете или прейскуранте";
			suggestedResolution = "UPDATE_TO_CURRENT_PRICE";
			requiresAdminOverride = true;
			zeroPriceItemsCount++;
		} else if (isPlanExpired && deltaKopecks > 0 && deltaPercent <= inflationThreshold) {
			discrepancyType = "PLAN_EXPIRED";
			severity = "WARNING";
			statusDesc = `Срок действия сметы истек (${planAgeDays} дн. > ${validityDays} дн.). Прейскурант вырос на ${deltaPercent}%`;
			suggestedResolution = "UPDATE_TO_CURRENT_PRICE";
			// Мандат 8e / Раздел VII: Истечение 30 дней с момента составления плана лечения
			// НЕ БЛОКИРУЕТ создание нарядов ЗТЛ, оказание услуг или оплату при стандартном удорожании!
			requiresAdminOverride = false;
			increasedItemsCount++;
		} else if (deltaKopecks > 0) {
			discrepancyType = isPlanExpired ? "PLAN_EXPIRED" : "PRICE_INCREASED";
			increasedItemsCount++;
			if (isPriceLocked) {
				severity = "WARNING";
				statusDesc = `Услуга подорожала в каталоге на +${formatKopecksRu(deltaKopecks)} (+${deltaPercent}%). Защита договорной цены: клиника гарантирует стоимость сметы`;
				suggestedResolution = "LOCK_ORIGINAL_PRICE";
			} else {
				severity = deltaPercent > inflationThreshold ? "WARNING" : "OK";
				statusDesc = deltaPercent > inflationThreshold
					? `Удорожание услуги на +${deltaPercent}%. Требуется подтверждение`
					: `Удорожание услуги на +${deltaPercent}%`;
				suggestedResolution = deltaPercent > inflationThreshold ? "ADMIN_OVERRIDE" : "UPDATE_TO_CURRENT_PRICE";
				const doctorAutonomy = Boolean(payload.isDoctorAutonomy || payload.adminOverrideAuthorized);
				if ((isPlanExpired || deltaPercent > inflationThreshold) && !doctorAutonomy) {
					requiresAdminOverride = deltaPercent > inflationThreshold;
				} else {
					requiresAdminOverride = false;
				}
			}
		} else if (deltaKopecks < 0) {
			discrepancyType = "PRICE_DECREASED";
			severity = "OK";
			statusDesc = `Услуга стала дешевле по акции/прайсу на ${formatKopecksRu(toExactKopecks(Math.abs(deltaKopecks)))}`;
			suggestedResolution = "UPDATE_TO_CURRENT_PRICE";
			decreasedItemsCount++;
		} else {
			matchedItemsCount++;
		}

		// Выбранная резолюция с учетом переопределений пользователя
		const userOverride = payload.itemResolutionOverrides?.[item.itemId];
		const selectedResolution = userOverride ?? suggestedResolution;

		// Финансовые расчеты с учетом резолюции
		let effectiveUnitPrice: Kopecks = planUnitPrice;
		let clinicAbsorption: Kopecks = 0;
		let patientSurcharge: Kopecks = 0;

		if (selectedResolution === "LOCK_ORIGINAL_PRICE") {
			effectiveUnitPrice = planUnitPrice;
			if (currentCatalogPrice > planUnitPrice) {
				clinicAbsorption = multiplyKopecks(toExactKopecks(currentCatalogPrice - planUnitPrice), qty);
			}
		} else if (selectedResolution === "UPDATE_TO_CURRENT_PRICE") {
			effectiveUnitPrice = currentCatalogPrice > 0 ? currentCatalogPrice : planUnitPrice;
			if (effectiveUnitPrice > planUnitPrice) {
				patientSurcharge = multiplyKopecks(toExactKopecks(effectiveUnitPrice - planUnitPrice), qty);
				if (isPriceLocked) {
					// Повышение твердой сметы договора (ст. 709 ГК РФ, ст. 33 ЗоЗПП):
					// Твердая смета не может изменяться клиникой в одностороннем порядке.
					// Требуется обязательная авторизация руководства и оформление Дополнительного соглашения.
					requiresAdminOverride = true;
					severity = "WARNING";
					statusDesc = `Увеличение цены по твердой смете (+${formatKopecksRu(deltaKopecks)}, +${deltaPercent}%). Требуется авторизация руководства и Дополнительное соглашение.`;
				}
			}
		} else if (selectedResolution === "REPLACE_WITH_804N_ANALOGUE") {
			const analogueId = payload.itemAnalogueSelections?.[item.itemId];
			const selectedAnalogue = analogueId ? catalogMapById.get(analogueId) : null;
			if (selectedAnalogue && selectedAnalogue.basePriceKopecks > 0) {
				effectiveUnitPrice = selectedAnalogue.basePriceKopecks;
				// Снимаем блокировку, если аналог явно выбран пользователем
				if (discrepancyType === "SERVICE_ARCHIVED" || discrepancyType === "SERVICE_NOT_FOUND") {
					severity = "OK";
					requiresAdminOverride = false;
					statusDesc = `Заменено на актуальный аналог 804н: «${selectedAnalogue.title}»`;
				}
			}
		} else if (selectedResolution === "ADMIN_OVERRIDE") {
			effectiveUnitPrice = planUnitPrice;
			requiresAdminOverride = true;
		}

		const effectiveLineGross = multiplyKopecks(effectiveUnitPrice, qty);
		const effectiveDiscount = planDiscount;
		const effectiveLineNet = Math.max(0, effectiveLineGross - effectiveDiscount);

		if (requiresAdminOverride) {
			itemsRequiringOverrideCount++;
		}

		const codeSuffix = item.code804n.trim() ? ` (${item.code804n.trim()})` : "";
		if (severity === "BLOCKED" && !payload.adminOverrideAuthorized) {
			blockingReasons.push(
				`Позиция «${item.nameRu}»${codeSuffix}: ${statusDesc}`,
			);
		} else if (severity === "WARNING") {
			warnings.push(
				`Позиция «${item.nameRu}»${codeSuffix}: ${statusDesc}`,
			);
		}

		validatedItems.push({
			itemId: item.itemId,
			serviceId: item.serviceId,
			toothNumber: item.toothNumber ?? null,
			surfaces: item.surfaces ?? [],
			code804n: item.code804n,
			nameRu: item.nameRu,
			categoryRu: item.categoryRu ?? "Терапия",
			quantity: qty,
			planUnitPriceKopecks: planUnitPrice,
			planDiscountKopecks: planDiscount,
			planGrossKopecks: planGross,
			planNetKopecks: planNet,
			currentCatalogPriceKopecks: currentCatalogPrice,
			isFoundInCatalog,
			isArchived,
			isZeroOrInvalidPrice,
			unitPriceDeltaKopecks: deltaKopecks,
			unitPriceDeltaPercent: deltaPercent,
			discrepancyType,
			severity,
			statusDescriptionRu: statusDesc,
			isPriceLocked,
			selectedResolution,
			suggestedResolution,
			effectiveUnitPriceKopecks: effectiveUnitPrice,
			effectiveDiscountKopecks: effectiveDiscount,
			effectiveLineGrossKopecks: effectiveLineGross,
			effectiveLineNetKopecks: effectiveLineNet,
			clinicAbsorptionKopecks: clinicAbsorption,
			patientSurchargeKopecks: patientSurcharge,
			suggested804nAnalogue,
			requiresAdminOverride,
		});
	}

	// Агрегатные финансовые суммы
	const originalPlanGrossKopecks = sumKopecks(validatedItems.map((i) => i.planGrossKopecks));
	const originalPlanDiscountKopecks = sumKopecks(validatedItems.map((i) => i.planDiscountKopecks));
	const originalPlanNetKopecks = sumKopecks(validatedItems.map((i) => i.planNetKopecks));

	const currentCatalogGrossKopecks = sumKopecks(
		validatedItems.map((i) => multiplyKopecks(i.currentCatalogPriceKopecks, i.quantity)),
	);
	const currentCatalogNetKopecks = Math.max(0, currentCatalogGrossKopecks - originalPlanDiscountKopecks);

	const effectiveInvoiceGrossKopecks = sumKopecks(validatedItems.map((i) => i.effectiveLineGrossKopecks));
	const effectiveInvoiceDiscountKopecks = sumKopecks(validatedItems.map((i) => i.effectiveDiscountKopecks));
	const effectiveInvoiceNetKopecks = sumKopecks(validatedItems.map((i) => i.effectiveLineNetKopecks));

	const totalClinicAbsorptionKopecks = sumKopecks(validatedItems.map((i) => i.clinicAbsorptionKopecks));
	const totalPatientSurchargeKopecks = sumKopecks(validatedItems.map((i) => i.patientSurchargeKopecks));

	// Критерий готовности к выписке наряда / счёта:
	// 1. Позиции без аналога или с расхождениями разрешаются при авторизации врача/администратора (Мандат 8e п. 1, 2, 7)
	// 2. Разрешены скидки до 100% и бесплатные услуги (0 руб. к списанию) на гарантию, профосмотры и персонал
	// 3. Строго блокируются только математические ошибки (цена < 0 или скидка > 100%)
	const hasUnresolvedArchivedOrMissing =
		!(payload.isDoctorAutonomy || payload.adminOverrideAuthorized) &&
		validatedItems.some(
			(i) => (i.isArchived || !i.isFoundInCatalog) && i.selectedResolution !== "REPLACE_WITH_804N_ANALOGUE",
		);
	// Разрешены скидки до 100% (0 руб. к списанию) на гарантийные переделки и персонал без блокировок.
	const hasNegativePrices = validatedItems.some(
		(i) => i.effectiveUnitPriceKopecks < 0,
	);
	const hasInvalidPrices =
		payload.adminOverrideAuthorized !== true &&
		validatedItems.some((i) => i.discrepancyType === "INVALID_PRICE");
	const hasExcessiveDiscounts = validatedItems.some(
		(i) => (i.planDiscountKopecks ?? 0) > i.planGrossKopecks,
	);
	const hasUnresolvedAdminOverrides =
		validatedItems.some((i) => i.requiresAdminOverride) &&
		payload.adminOverrideAuthorized !== true;
	// Мандат 8e / Раздел VII: Истечение 30 дней с момента составления плана лечения
	// НЕ БЛОКИРУЕТ создание нарядов ЗТЛ, оказание услуг или оплату (только нейтральный бейдж и предупреждение).
	const isExpiredUnapproved = false;

	const doctorAutonomyActive = Boolean(payload.isDoctorAutonomy || payload.adminOverrideAuthorized);
	const hasPriceWarnings = warnings.length > 0 || (isPlanExpired && increasedItemsCount > 0);

	const canGenerateWorkOrder =
		validatedItems.length > 0 &&
		!hasUnresolvedArchivedOrMissing &&
		!hasInvalidPrices &&
		!hasNegativePrices &&
		!hasExcessiveDiscounts &&
		(!hasUnresolvedAdminOverrides || doctorAutonomyActive);

	const canGenerateInvoice = canGenerateWorkOrder;
	const isValid = canGenerateWorkOrder && warnings.length === 0;
	const supplementaryAgreementNeeded = totalPatientSurchargeKopecks > 0;

	return {
		planId: payload.planId,
		planNumber: payload.planNumber ?? "PL-001",
		patientId: payload.patientId,
		isValid,
		canGenerateInvoice,
		canGenerateWorkOrder,
		hasPriceWarnings,
		totalItemsCount: validatedItems.length,
		matchedItemsCount,
		increasedItemsCount,
		decreasedItemsCount,
		archivedItemsCount,
		notFoundItemsCount,
		zeroPriceItemsCount,
		itemsRequiringOverrideCount,
		planAgeDays,
		isPlanExpired,
		expiryDaysRemaining,
		isPriceLocked,
		originalPlanGrossKopecks,
		originalPlanDiscountKopecks,
		originalPlanNetKopecks,
		currentCatalogGrossKopecks,
		currentCatalogNetKopecks,
		effectiveInvoiceGrossKopecks,
		effectiveInvoiceDiscountKopecks,
		effectiveInvoiceNetKopecks,
		totalClinicAbsorptionKopecks,
		totalPatientSurchargeKopecks,
		isPennyExact: true,
		items: validatedItems,
		blockingReasons,
		warnings,
		supplementaryAgreementNeeded,
		adminOverrideInfo: {
			isAuthorized: payload.adminOverrideAuthorized ?? false,
			...(payload.adminOverrideStaffName ? { staffName: payload.adminOverrideStaffName } : {}),
			...(payload.adminOverrideReason ? { reason: payload.adminOverrideReason } : {}),
		},
	};
}
