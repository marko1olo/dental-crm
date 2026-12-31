/**
 * servicePriceListTool.ts — Поиск стоматологических услуг в прейскуранте клиники и нормативном каталоге.
 * Мандаты: 8b (<= 120 строк), 8n (соло-практика), 8x (живой клинический язык).
 */

import { kopecksToRubles } from "@dental/shared";
import { and, eq, ilike, or } from "drizzle-orm";
import { z } from "zod";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { serviceCatalogItems } from "../../../db/schema.js";
import { escapeLikePattern } from "../../../lib/sqlLike.js";
import { type DentalToolContext, type DentalToolEntry, createOpenAIToolDefinition } from "../types.js";
import { withToolTenantDb } from "./dbTypes.js";
import { checkToolPermissionWithOverrides, type ToolErrorOutcome } from "./domainToolGuards.js";
import { STANDARD_SERVICE_CATALOG, standardServiceCatalog } from "./serviceCatalogData.js";

export * from "./serviceCatalogData.js";

export const searchServicesSchema = z.object({
	codeOrName: z.string().min(1, "Поисковый запрос обязателен").describe("Код услуги (A16.07.002, A16.07.030) или название процедуры"),
	category: z.enum(["therapy", "surgery", "orthopedics", "orthodontics", "hygiene", "all"]).default("all").describe("Категория стоматологических услуг"),
});

export type SearchServicesInput = z.infer<typeof searchServicesSchema>;

export type ServiceCatalogSource = "clinic_pricelist" | "standard_catalog" | "order_804n_standard_catalog";

export interface SearchServicesResult {
	readonly found: boolean;
	readonly query: string;
	readonly totalCount: number;
	readonly results: readonly {
		readonly code: string;
		readonly serviceCode: string;
		readonly regulatoryCode?: string;
		readonly title: string;
		readonly category: string;
		readonly priceRub: number | null;
		readonly priceKopecks: number | null;
		readonly basePriceKopecks: number | null;
		readonly source: ServiceCatalogSource;
	}[];
}

export async function handleSearchServices(
	args: SearchServicesInput,
	context: DentalToolContext,
): Promise<SearchServicesResult | ToolErrorOutcome> {
	const permDenied = await checkToolPermissionWithOverrides(context, "patients.read", {
		allowSoloDoctorOverride: true,
	});
	if (permDenied) return permDenied;
	const orgId = context.organizationId;
	const query = args.codeOrName.trim();
	const searchPattern = `%${escapeLikePattern(query)}%`;

	// 1. Поиск в прейскуранте клиники (serviceCatalogItems) с обязательным RLS-контекстом
	const clinicItems = await withToolTenantDb(context, async (activeDb) =>
		activeDb
			.select()
			.from(serviceCatalogItems)
			.where(
				and(
					eq(serviceCatalogItems.organizationId, orgId),
					eq(serviceCatalogItems.isActive, true),
					or(
						ilike(serviceCatalogItems.title, searchPattern),
						ilike(serviceCatalogItems.code, searchPattern),
						ilike(serviceCatalogItems.order804nCode, searchPattern),
					),
				),
			)
			.limit(10),
	);

	if (clinicItems.length > 0) {
		return {
			found: true,
			query,
			totalCount: clinicItems.length,
			results: clinicItems.map((item) => {
				const priceKopecks =
					item.priceKopecks != null
						? requireSafeKopecksNumber(item.priceKopecks, "priceKopecks")
						: null;
				const basePriceKopecks =
					item.basePriceKopecks != null
						? requireSafeKopecksNumber(item.basePriceKopecks, "basePriceKopecks")
						: null;
				return {
					code: item.code || item.order804nCode || "ПОЗ-1",
					serviceCode: item.code || item.order804nCode || "ПОЗ-1",
					regulatoryCode: item.order804nCode || item.code,
					title: item.title,
					category: item.category,
					priceRub: kopecksToRubles(basePriceKopecks ?? priceKopecks ?? 0),
					priceKopecks,
					basePriceKopecks,
					source: "clinic_pricelist" as const,
				};
			}),
		};
	}

	// 2. Мягкий фолбек на нормативный справочник базовых стоматологических процедур (Мандат 8ap)
	const normQuery = query.toLowerCase();
	const fallbackMatches = STANDARD_SERVICE_CATALOG.filter(
		(s) => s.code.toLowerCase().includes(normQuery) || s.title.toLowerCase().includes(normQuery) || (s.regulatoryCode && s.regulatoryCode.toLowerCase().includes(normQuery)),
	);

	return {
		found: fallbackMatches.length > 0,
		query,
		totalCount: fallbackMatches.length,
		results: fallbackMatches.map((m) => ({
			code: m.code,
			serviceCode: m.serviceCode,
			regulatoryCode: m.regulatoryCode || m.serviceCode,
			title: m.title,
			category: m.category,
			priceRub: null,
			priceKopecks: null,
			basePriceKopecks: null,
			source: "standard_catalog" as const,
		})),
	};
}

export const searchServicesTool: DentalToolEntry<typeof searchServicesSchema> = {
	name: "search_clinic_services_and_prices",
	description: "Поиск стоматологических услуг в прейскуранте клиники и базовом каталоге процедур (коды A16.07.002, A16.07.030 и названия).",
	schema: searchServicesSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition("search_clinic_services_and_prices", "Поиск услуг и прайса по кодам и каталогу клиники с мягким нормативным фолбеком.", searchServicesSchema),
	handler: handleSearchServices,
};
