import { escapeHtml, formatKopecksToRub, isValidUuid, rublesToKopecks } from "@dental/shared";
import { escapeLikePattern } from "../../treatmentConsumables/unifiedItemResolver.js";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { TenantDb } from "../../../db/client.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import { clinicServicePriceOverrides, serviceCatalogItems } from "../../../db/schema.js";
import { toSafeKopecksNumber } from "../../../lib/moneyBigint.js";
import type {
	BotInboundMessage,
	BotPlugin,
	BotReply,
	OmnichannelBotRuntime,
} from "../types.js";

export async function loadClinicServicePriceOverrideMap(
	tx: TenantDb,
	organizationId: string,
	clinicId: string | null | undefined,
): Promise<Map<string, number>> {
	const overrideMap = new Map<string, number>();
	const cleanClinicId = clinicId?.trim() || "";
	if (!cleanClinicId || !isValidUuid(cleanClinicId) || !isValidUuid(organizationId)) {
		return overrideMap;
	}
	const overrides = await tx
		.select({
			serviceId: clinicServicePriceOverrides.serviceId,
			priceKopecks: clinicServicePriceOverrides.priceKopecks,
		})
		.from(clinicServicePriceOverrides)
		.where(
			and(
				eq(clinicServicePriceOverrides.organizationId, organizationId),
				eq(clinicServicePriceOverrides.clinicId, cleanClinicId),
				eq(clinicServicePriceOverrides.isActive, true),
			),
		);
	for (const row of overrides) {
		if (row.priceKopecks !== null && row.priceKopecks !== undefined) {
			overrideMap.set(row.serviceId, toSafeKopecksNumber(BigInt(row.priceKopecks)));
		}
	}
	return overrideMap;
}

export function resolvePriceFaqItemKopecks(item: {
	overridePriceKopecks?: bigint | number | null | undefined;
	basePriceKopecks?: bigint | number | null | undefined;
	priceKopecks?: bigint | number | null | undefined;
	basePriceRub?: number | string | null | undefined;
}): number {
	if (item.overridePriceKopecks !== null && item.overridePriceKopecks !== undefined) {
		const overrideKop = Number(item.overridePriceKopecks);
		if (Number.isFinite(overrideKop) && overrideKop >= 0) return Math.round(overrideKop);
	}
	const baseKop = item.basePriceKopecks != null ? Number(item.basePriceKopecks) : 0;
	if (Number.isFinite(baseKop) && baseKop > 0) return Math.round(baseKop);
	const priceKop = item.priceKopecks != null ? Number(item.priceKopecks) : 0;
	if (Number.isFinite(priceKop) && priceKop > 0) return Math.round(priceKop);
	const legacyRub = item.basePriceRub != null ? Number(item.basePriceRub) : 0;
	return Number.isFinite(legacyRub) && legacyRub > 0 ? rublesToKopecks(legacyRub) : 0;
}

export interface PriceFaqServiceCandidate {
	readonly id: string;
	readonly title: string;
	readonly overridePriceKopecks?: bigint | number | null | undefined;
	readonly basePriceKopecks?: bigint | number | null | undefined;
	readonly priceKopecks?: bigint | number | null | undefined;
	readonly basePriceRub?: number | string | null | undefined;
	readonly code?: string | null | undefined;
	readonly order804nCode?: string | null | undefined;
	readonly category?: string | null | undefined;
}

export interface PriceFaqIntent {
	readonly searchQuery: string;
	readonly searchTerms: readonly string[];
	readonly explicitRemovalIntent: boolean;
	readonly strictCoreQuery: boolean;
	readonly preferredCodes: readonly string[];
	readonly preferredPrefixes: readonly string[];
	readonly excludedCodePrefixes: readonly string[];
	readonly primaryStemRegex: RegExp | null;
}

interface PriceFaqTermRule {
	readonly key: string;
	readonly matchRegex: RegExp;
	readonly searchTerms: readonly string[];
	readonly strictCoreQuery: boolean;
	readonly preferredCodes: readonly string[];
	readonly preferredPrefixes: readonly string[];
	readonly excludedCodePrefixes: readonly string[];
	readonly primaryStemRegex: RegExp | null;
}

const REMOVAL_OR_AUX_TITLE_RE =
	/(?<![а-яёa-z0-9])(?:удал[а-яё]*|снят[а-яё]*|извлеч[а-яё]*|коррекц[а-яё]*|ревизи[а-яё]*|временн[а-яё]*|полировк[а-яё]*|шлифовк[а-яё]*|повторн[а-яё]*\s+фиксац[а-яё]*|ремонт[а-яё]*|починк[а-яё]*|переделк[а-яё]*|пришлифовк[а-яё]*)(?![а-яёa-z0-9])/iu;

const EXPLICIT_REMOVAL_INTENT_RE =
	/(?<![а-яёa-z0-9])(?:удал[а-яё]*|снят[а-яё]*|извлеч[а-яё]*|коррекц[а-яё]*|ревизи[а-яё]*|временн[а-яё]*|полировк[а-яё]*|шлифовк[а-яё]*|ремонт[а-яё]*|починк[а-яё]*|переделк[а-яё]*|пришлифовк[а-яё]*|цемент[а-яё]*)(?![а-яёa-z0-9])/iu;

const TERM_RULES: readonly PriceFaqTermRule[] = [
	{
		key: "имплант",
		matchRegex: /имплант/i,
		searchTerms: ["имплант"],
		strictCoreQuery: true,
		preferredCodes: ["A16.07.054", "A16.07.054.001"],
		preferredPrefixes: ["A16.07.054"],
		excludedCodePrefixes: [],
		primaryStemRegex: /имплантац|установк[а-яё]*\s+[а-яё\s]*имплант/i,
	},
	{
		key: "синус",
		matchRegex: /синус[- ]?лифт/i,
		searchTerms: ["синус"],
		strictCoreQuery: true,
		preferredCodes: ["A16.07.055"],
		preferredPrefixes: ["A16.07.055"],
		excludedCodePrefixes: [],
		primaryStemRegex: /синус[- ]?лифт/i,
	},
	{
		key: "коронк",
		matchRegex: /коронк/i,
		searchTerms: ["коронк"],
		strictCoreQuery: true,
		preferredCodes: ["A16.07.006.004", "A16.07.004.001", "A16.07.004"],
		preferredPrefixes: ["A16.07.006", "A16.07.004"],
		excludedCodePrefixes: [],
		primaryStemRegex: /коронк/i,
	},
	{
		key: "винир",
		matchRegex: /винир/i,
		searchTerms: ["винир"],
		strictCoreQuery: true,
		preferredCodes: ["A16.07.003.001"],
		preferredPrefixes: ["A16.07.003"],
		excludedCodePrefixes: [],
		primaryStemRegex: /винир/i,
	},
	{
		key: "пломб",
		matchRegex: /пломб/i,
		searchTerms: ["пломб"],
		strictCoreQuery: true,
		preferredCodes: ["A16.07.002.010", "A16.07.002.011", "A16.07.002.012", "A16.07.002"],
		preferredPrefixes: ["A16.07.002.01"],
		excludedCodePrefixes: ["A16.07.002.001", "A16.07.002.009"],
		primaryStemRegex: /восстановлен[а-яё]*\s+зуб[а-яё]*\s+пломб|светов[а-яё]*\s+пломб/i,
	},
	{
		key: "кариес",
		matchRegex: /кариес/i,
		searchTerms: ["кариес", "пломб"],
		strictCoreQuery: true,
		preferredCodes: ["A16.07.002.010", "A16.07.002.011", "A16.07.002.012", "A16.07.002"],
		preferredPrefixes: ["A16.07.002.01"],
		excludedCodePrefixes: ["A16.07.002.001", "A16.07.002.009"],
		primaryStemRegex: /кариес|восстановлен[а-яё]*\s+зуб[а-яё]*\s+пломб/i,
	},
	{
		key: "гигиен",
		matchRegex: /гигиен/i,
		searchTerms: ["гигиен", "чистк"],
		strictCoreQuery: true,
		preferredCodes: ["A16.07.051", "A22.07.002"],
		preferredPrefixes: ["A16.07.051", "A22.07.002"],
		excludedCodePrefixes: [],
		primaryStemRegex: /профессиональн[а-яё]*\s+гигиен/i,
	},
	{
		key: "чистк",
		matchRegex: /чистк/i,
		searchTerms: ["чистк", "гигиен"],
		strictCoreQuery: true,
		preferredCodes: ["A16.07.051", "A22.07.002"],
		preferredPrefixes: ["A16.07.051", "A22.07.002"],
		excludedCodePrefixes: [],
		primaryStemRegex: /гигиен|чистк/i,
	},
	{
		key: "удал",
		matchRegex: /удал/i,
		searchTerms: ["удал"],
		strictCoreQuery: false,
		preferredCodes: ["A16.07.001.002", "A16.07.001.003", "A16.07.001.001", "A16.07.024"],
		preferredPrefixes: ["A16.07.001", "A16.07.024"],
		excludedCodePrefixes: [],
		primaryStemRegex: /удалени[а-яё]*\s+(?:постоянн[а-яё]*\s+)?зуб/i,
	},
	{
		key: "брекет",
		matchRegex: /брекет/i,
		searchTerms: ["брекет"],
		strictCoreQuery: true,
		preferredCodes: [],
		preferredPrefixes: [],
		excludedCodePrefixes: [],
		primaryStemRegex: /брекет/i,
	},
	{
		key: "отбеливан",
		matchRegex: /отбеливан/i,
		searchTerms: ["отбеливан"],
		strictCoreQuery: true,
		preferredCodes: ["A16.07.050"],
		preferredPrefixes: ["A16.07.050"],
		excludedCodePrefixes: [],
		primaryStemRegex: /отбеливан/i,
	},
	{
		key: "пульпит",
		matchRegex: /пульпит/i,
		searchTerms: ["пульпит", "корнев"],
		strictCoreQuery: true,
		preferredCodes: ["A16.07.030.001", "A16.07.030.002", "A16.07.008.002"],
		preferredPrefixes: ["A16.07.030", "A16.07.008"],
		excludedCodePrefixes: [],
		primaryStemRegex: /пульпит|корнев/i,
	},
	{
		key: "протез",
		matchRegex: /протез/i,
		searchTerms: ["протез"],
		strictCoreQuery: true,
		preferredCodes: [],
		preferredPrefixes: [],
		excludedCodePrefixes: [],
		primaryStemRegex: /протезировани|протез/i,
	},
	{
		key: "осмотр",
		matchRegex: /осмотр/i,
		searchTerms: ["осмотр", "консультаци"],
		strictCoreQuery: false,
		preferredCodes: ["B01.065.001"],
		preferredPrefixes: ["B01.065"],
		excludedCodePrefixes: [],
		primaryStemRegex: /при[её]м.*осмотр|первичн/i,
	},
	{
		key: "консультаци",
		matchRegex: /консультаци/i,
		searchTerms: ["консультаци", "осмотр"],
		strictCoreQuery: false,
		preferredCodes: ["B01.065.001"],
		preferredPrefixes: ["B01.065"],
		excludedCodePrefixes: [],
		primaryStemRegex: /консультаци|первичн/i,
	},
];

function getCandidateCodes(item: PriceFaqServiceCandidate): readonly string[] {
	const out: string[] = [];
	const orderCode = item.order804nCode?.trim().toUpperCase();
	const localCode = item.code?.trim().toUpperCase();
	if (orderCode) out.push(orderCode);
	if (localCode && localCode !== orderCode) out.push(localCode);
	return out;
}

export function extractPriceFaqIntent(rawText: string): PriceFaqIntent {
	const text = rawText.toLowerCase().trim();
	const explicitRemovalIntent = EXPLICIT_REMOVAL_INTENT_RE.test(text);

	for (const rule of TERM_RULES) {
		if (rule.key === "удал") continue;
		if (rule.matchRegex.test(text)) {
			return {
				searchQuery: rule.key,
				searchTerms: rule.searchTerms,
				explicitRemovalIntent,
				strictCoreQuery: rule.strictCoreQuery,
				preferredCodes: rule.preferredCodes,
				preferredPrefixes: rule.preferredPrefixes,
				excludedCodePrefixes: rule.excludedCodePrefixes,
				primaryStemRegex: rule.primaryStemRegex,
			};
		}
	}

	const removalRule = TERM_RULES.find((r) => r.key === "удал");
	if (removalRule && removalRule.matchRegex.test(text)) {
		return {
			searchQuery: removalRule.key,
			searchTerms: removalRule.searchTerms,
			explicitRemovalIntent: true,
			strictCoreQuery: removalRule.strictCoreQuery,
			preferredCodes: removalRule.preferredCodes,
			preferredPrefixes: removalRule.preferredPrefixes,
			excludedCodePrefixes: removalRule.excludedCodePrefixes,
			primaryStemRegex: removalRule.primaryStemRegex,
		};
	}

	return {
		searchQuery: "",
		searchTerms: [],
		explicitRemovalIntent,
		strictCoreQuery: false,
		preferredCodes: [],
		preferredPrefixes: [],
		excludedCodePrefixes: [],
		primaryStemRegex: null,
	};
}

export function rankPriceFaqServices<T extends PriceFaqServiceCandidate>(
	rows: readonly T[],
	intent: PriceFaqIntent,
	limit = 6,
): T[] {
	const filtered = rows.filter((row) => {
		const codes = getCandidateCodes(row);
		if (!intent.explicitRemovalIntent && intent.strictCoreQuery) {
			if (REMOVAL_OR_AUX_TITLE_RE.test(row.title)) return false;
			if (
				intent.excludedCodePrefixes.length > 0 &&
				codes.some((c) => intent.excludedCodePrefixes.some((prefix) => c === prefix || c.startsWith(`${prefix}.`)))
			) {
				return false;
			}
		}
		return true;
	});

	const scored = filtered.map((row) => {
		const codes = getCandidateCodes(row);
		let score = 0;

		const exactIdx = intent.preferredCodes.findIndex((p) => codes.includes(p.toUpperCase()));
		if (!intent.explicitRemovalIntent && exactIdx >= 0) {
			score += 120 - Math.min(exactIdx, 19);
		} else if (
			!intent.explicitRemovalIntent &&
			intent.preferredPrefixes.some((prefix) =>
				codes.some((c) => c === prefix.toUpperCase() || c.startsWith(`${prefix.toUpperCase()}.`)),
			)
		) {
			score += 60;
		}

		if (intent.explicitRemovalIntent) {
			if (REMOVAL_OR_AUX_TITLE_RE.test(row.title)) {
				score += 150;
			} else {
				score -= 80;
			}
		}

		if (intent.primaryStemRegex?.test(row.title)) {
			score += 30;
		}

		const effectiveKop = resolvePriceFaqItemKopecks(row);
		return { row, score, effectiveKop };
	});

	scored.sort((a, b) => {
		if (b.score !== a.score) return b.score - a.score;
		if (a.row.title.length !== b.row.title.length) return a.row.title.length - b.row.title.length;
		if (a.effectiveKop !== b.effectiveKop) return a.effectiveKop - b.effectiveKop;
		const titleCmp = a.row.title.localeCompare(b.row.title, "ru");
		if (titleCmp !== 0) return titleCmp;
		return a.row.id.localeCompare(b.row.id);
	});

	return scored.slice(0, Math.max(1, limit)).map((entry) => entry.row);
}

function formatPriceFaqAmountRu(item: PriceFaqServiceCandidate): string {
	return formatKopecksToRub(resolvePriceFaqItemKopecks(item)).replace(/,00(?=\u00a0?₽)/, "");
}

/**
 * Плагин автоматического ответа по прейскуранту клиники (Price FAQ Auto-responder).
 * 1. Распознает запросы цен и стоматологических услуг («сколько стоит пломба», «цена импланта», «гигиена стоимость»).
 * 2. Выполняет живой поиск по утвержденной номенклатуре клиники в PostgreSQL (`services`).
 * 3. Возвращает официальные утвержденные цены в рублях с кодами услуг без выдумок и моков.
 * 4. Добавляет кнопку онлайн-записи на найденную процедуру.
 */
export class PriceFaqPlugin implements BotPlugin {
	readonly name = "price_faq";
	readonly description = "Мгновенный ответ на запросы цен с живым поиском по номенклатуре услуг клиники";

	private static readonly KEYWORDS = [
		"цена",
		"цены",
		"прайс",
		"прайс-лист",
		"стоимость",
		"сколько стоит",
		"расценки",
		"пломба",
		"кариес",
		"чистка",
		"гигиена",
		"имплант",
		"имплантация",
		"коронка",
		"удаление",
		"брекеты",
		"отбеливание",
		"пульпит",
		"винир",
		"протезирование",
	];

	canHandle(msg: BotInboundMessage): boolean {
		const text = msg.text.toLowerCase().trim();
		const payload = msg.payload?.toLowerCase().trim() || "";

		if (payload.startsWith("price:") || payload === "dente:pricelist") return true;

		return PriceFaqPlugin.KEYWORDS.some((kw) => text.includes(kw));
	}

	async handle(
		msg: BotInboundMessage,
		botRuntime: OmnichannelBotRuntime,
	): Promise<BotReply | null> {
		const orgId = msg.organizationId;
		const text = msg.text.toLowerCase().trim();

		return await withTenantReadCtx(orgId, async (tx) => {
			const effectiveClinicId = msg.clinicId?.trim() || botRuntime.clinicId?.trim() || null;
			const overrideMap = await loadClinicServicePriceOverrideMap(tx, orgId, effectiveClinicId);
			const intent = extractPriceFaqIntent(msg.text);
			const searchQuery = intent.searchQuery;

			const likeConditions = intent.searchTerms.map(
				(term) => sql`${serviceCatalogItems.title} ILIKE ${`%${escapeLikePattern(term)}%`} ESCAPE '\\'`,
			);
			const codeConditions =
				intent.preferredCodes.length > 0 && !intent.explicitRemovalIntent
					? [
							inArray(serviceCatalogItems.order804nCode, [...intent.preferredCodes]),
							inArray(serviceCatalogItems.code, [...intent.preferredCodes]),
						]
					: [];
			const matchClause =
				likeConditions.length > 0 || codeConditions.length > 0
					? or(...likeConditions, ...codeConditions)
					: undefined;

			// Выполняем ограниченный детерминированный поиск по реальной таблице `serviceCatalogItems` клиники
			const rawMatchedServices = await tx
				.select({
					id: serviceCatalogItems.id,
					title: serviceCatalogItems.title,
					basePriceKopecks: serviceCatalogItems.basePriceKopecks,
					priceKopecks: serviceCatalogItems.priceKopecks,
					code: serviceCatalogItems.code,
					order804nCode: serviceCatalogItems.order804nCode,
					category: serviceCatalogItems.category,
				})
				.from(serviceCatalogItems)
				.where(
					and(
						eq(serviceCatalogItems.organizationId, orgId),
						eq(serviceCatalogItems.isActive, true),
						matchClause,
					),
				)
				.orderBy(asc(serviceCatalogItems.title), asc(serviceCatalogItems.id))
				.limit(50);

			const matchedServices = rankPriceFaqServices(
				rawMatchedServices.map((row) => ({
					...row,
					overridePriceKopecks: overrideMap.get(row.id) ?? null,
				})),
				intent,
				6,
			);

			if (
				matchedServices.length === 0 &&
				rawMatchedServices.length > 0 &&
				intent.strictCoreQuery &&
				!intent.explicitRemovalIntent
			) {
				return {
					text: [
						"📋 <b>Прейскурант услуг клиники:</b>",
						"",
						"Точных позиций по вашему запросу в онлайн-прайсе пока нет. Стоимость подскажет администратор клиники или врач на очной консультации.",
					].join("\n"),
					keyboard: {
						inline: true,
						buttons: [
							[{ text: "📅 Записаться на консультацию", callbackData: "booking:start" }],
							[{ text: "📞 Уточнить у администратора", callbackData: "triage:human_request" }],
						],
					},
					actionExecuted: "no_exact_price_match_presented",
					metadata: { count: 0, query: searchQuery },
				};
			}

			if (matchedServices.length === 0) {
				// Если точных совпадений нет, выводим популярные базовые позиции детерминированно
				const defaultServices = await tx
					.select({
						id: serviceCatalogItems.id,
						title: serviceCatalogItems.title,
						basePriceKopecks: serviceCatalogItems.basePriceKopecks,
						priceKopecks: serviceCatalogItems.priceKopecks,
						code: serviceCatalogItems.code,
						order804nCode: serviceCatalogItems.order804nCode,
					})
					.from(serviceCatalogItems)
					.where(
						and(
							eq(serviceCatalogItems.organizationId, orgId),
							eq(serviceCatalogItems.isActive, true),
						),
					)
					.orderBy(asc(serviceCatalogItems.title), asc(serviceCatalogItems.id))
					.limit(5);

				if (defaultServices.length === 0) {
					return {
						text: [
							"📋 <b>Прейскурант услуг клиники:</b>",
							"",
							"Прейскурант в онлайн-системе пока не заполнен. Точную стоимость лечения вы можете уточнить у администратора клиники или на очной консультации врача.",
						].join("\n"),
						keyboard: {
							inline: true,
							buttons: [
								[{ text: "📅 Записаться на консультацию", callbackData: "booking:start" }],
								[{ text: "📞 Уточнить у администратора", callbackData: "triage:human_request" }],
							],
						},
						actionExecuted: "empty_price_catalog_presented",
					};
				}

				const lines = defaultServices.map((s) => {
					const enriched = { ...s, overridePriceKopecks: overrideMap.get(s.id) ?? null };
					return `• <b>${escapeHtml(s.title)}</b>: ${formatPriceFaqAmountRu(enriched)}`;
				});

				return {
					text: [
						"📋 <b>Популярные услуги клиники:</b>",
						"",
						...lines,
						"",
						"Напишите, какая именно процедура вас интересует (например: <i>«цена пломбы»</i>, <i>«стоимость чистки»</i> или <i>«имплантация»</i>).",
					].join("\n"),
					keyboard: {
						inline: true,
						buttons: [
							[{ text: "📅 Записаться на консультацию", callbackData: "booking:start" }],
							[{ text: "💬 Задать вопрос в чате", callbackData: "triage:human_request" }],
						],
					},
					actionExecuted: "default_services_presented",
				};
			}

			const lines = matchedServices.map((s) => {
				const codeLabel = s.code ? ` <i>[${escapeHtml(s.code)}]</i>` : "";
				return `• <b>${escapeHtml(s.title)}</b>${codeLabel}: <b>${formatPriceFaqAmountRu(s)}</b>`;
			});

			return {
				text: [
					"🦷 <b>Стоимость процедур по прайс-листу клиники:</b>",
					"",
					...lines,
					"",
					"Точный состав и стоимость лечения врач уточнит на очной консультации и зафиксирует в плане до начала процедур.",
					"Выберите удобное время для записи:",
				].join("\n"),
				keyboard: {
					inline: true,
					buttons: [
						[{ text: "📅 Записаться на приём", callbackData: "booking:start" }],
						[{ text: "👨‍⚕️ Консультация специалиста", callbackData: "booking:choose_doctor" }],
						[{ text: "📞 Позвонить в клинику", callbackData: "triage:human_request" }],
					],
				},
				actionExecuted: "specific_prices_presented",
				metadata: { count: matchedServices.length, query: searchQuery },
			};
		});
	}
}
