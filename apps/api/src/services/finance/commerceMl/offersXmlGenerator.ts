/**
 * DENTE Dental CRM — 1C:Enterprise (CommerceML 2.09) Offers XML Generator.
 * Layer 1: Pure Statutory XML Serialization for Clinical Inventory & Stock Balances.
 */

import { and, eq } from "drizzle-orm";
import {
	COMMERCEML_VERSION_209,
	COMMERCEML_XMLNS,
	DEFAULT_OKEI_KG_CODE,
	DEFAULT_OKEI_LITER_CODE,
	DEFAULT_OKEI_PACK_CODE,
	DEFAULT_OKEI_PIECE_CODE,
	DEFAULT_OKEI_PIECE_NAME,
	computeCommerceMlSha256,
	escapeXml,
	formatShortEntityCode,
	kopecksToNumericString,
	parseStrictFiniteNumber,
} from "@dental/shared";
import { type TenantDb, withTenantReadCtx } from "../../../db/rls.js";
import { inventoryItems, organizations, warehouses } from "../../../db/schema.js";
import type { ExportOffersParams, OneCOffersXmlResult } from "./types.js";

interface OkeiUnitSpec {
	readonly code: string;
	readonly name: string;
	readonly internationalCode?: string | undefined;
}

// OK 015-94 (OKEI) codes for common dental consumables:
// 796=шт, 778=упак, 112=л, 111=мл/см3, 166=кг, 163=г, 161=мг, 006=м, 004=см, 704=набор, 872=флакон, 868=бутылка, 870=ампула.
function resolveOkeiUnit(rawUnit: string | null | undefined): OkeiUnitSpec {
	const cleaned = (rawUnit ?? "").trim();
	const key = cleaned.toLowerCase().replace(/\.$/, "");
	if (!key || key === "шт" || key === "штука" || key === "pcs" || key === "pce") {
		return { code: DEFAULT_OKEI_PIECE_CODE, name: DEFAULT_OKEI_PIECE_NAME, internationalCode: "PCE" };
	}
	if (key === "уп" || key === "упак" || key === "упаковка" || key === "pack" || key === "pk") {
		return { code: DEFAULT_OKEI_PACK_CODE, name: cleaned, internationalCode: "PK" };
	}
	if (key === "л" || key === "литр" || key === "l" || key === "ltr") {
		return { code: DEFAULT_OKEI_LITER_CODE, name: cleaned, internationalCode: "LTR" };
	}
	if (key === "мл" || key === "миллилитр" || key === "ml" || key === "mlt") {
		return { code: "111", name: cleaned, internationalCode: "MLT" };
	}
	if (key === "кг" || key === "килограмм" || key === "kg" || key === "kgm") {
		return { code: DEFAULT_OKEI_KG_CODE, name: cleaned, internationalCode: "KGM" };
	}
	if (key === "г" || key === "гр" || key === "грамм" || key === "g" || key === "grm") {
		return { code: "163", name: cleaned, internationalCode: "GRM" };
	}
	if (key === "мг" || key === "миллиграмм" || key === "mg" || key === "mgm") {
		return { code: "161", name: cleaned, internationalCode: "MGM" };
	}
	if (key === "м" || key === "метр" || key === "m" || key === "mtr") {
		return { code: "006", name: cleaned, internationalCode: "MTR" };
	}
	if (key === "см" || key === "сантиметр" || key === "cm" || key === "cmt") {
		return { code: "004", name: cleaned, internationalCode: "CMT" };
	}
	if (key === "набор" || key === "наб" || key === "компл" || key === "комплект" || key === "set") {
		return { code: "704", name: cleaned, internationalCode: "SET" };
	}
	if (key === "фл" || key === "флак" || key === "флакон") {
		return { code: "872", name: cleaned };
	}
	if (key === "бут" || key === "бутылка") {
		return { code: "868", name: cleaned };
	}
	if (key === "амп" || key === "ампула") {
		return { code: "870", name: cleaned };
	}
	return { code: "", name: cleaned };
}

/**
 * Builds CommerceML 2.09 `offers.xml` package with inventory stocks and material offers.
 */
export async function buildOffersXml(
	params: ExportOffersParams,
	externalTx?: TenantDb,
): Promise<OneCOffersXmlResult> {
	const orgId = params.organizationId;
	const generatedAtIso = new Date().toISOString();

	const runLoad = async (tx: TenantDb) => {
		const [foundOrg] = await tx
			.select()
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);

		const foundItems = await tx
			.select({
				id: inventoryItems.id,
				sku: inventoryItems.sku,
				name: inventoryItems.name,
				currentQty: inventoryItems.currentQty,
				unitCostKopecks: inventoryItems.unitCostKopecks,
				unit: inventoryItems.unit,
				lotNumber: inventoryItems.lotNumber,
				expirationDate: inventoryItems.expirationDate,
				category: inventoryItems.category,
			})
			.from(inventoryItems)
			.where(eq(inventoryItems.organizationId, orgId));

		const [foundWh] = await tx
			.select({ id: warehouses.id, name: warehouses.name })
			.from(warehouses)
			.where(and(eq(warehouses.organizationId, orgId), eq(warehouses.isDefault, true)))
			.limit(1);

		return {
			org: foundOrg ?? null,
			items: foundItems,
			defaultWarehouse: foundWh ?? null,
		};
	};
	const { org, items, defaultWarehouse } = externalTx
		? await runLoad(externalTx)
		: await withTenantReadCtx(orgId, runLoad);

	const orgName = org?.name || "";
	const orgInn = org?.inn || "";
	const orgKpp = org?.kpp || "";
	const warehouseId = defaultWarehouse?.id || "wh-main";
	const warehouseName = params.warehouseName || defaultWarehouse?.name || "Основной склад клиники";

	const classifierId = `classifier-${orgId}`;
	const catalogId = `catalog-${orgId}`;
	const packageId = `offers-${orgId}`;

	let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
	xml += `<КоммерческаяИнформация xmlns="${COMMERCEML_XMLNS}" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ВерсияСхемы="${COMMERCEML_VERSION_209}" ДатаФормирования="${generatedAtIso}">\n`;

	xml += `  <ПакетПредложений СодержитТолькоИзменения="false">\n`;
	xml += `    <Ид>${escapeXml(packageId)}</Ид>\n`;
	xml += `    <Наименование>Пакет предложений и складских остатков материалов</Наименование>\n`;
	xml += `    <ИдКаталога>${escapeXml(catalogId)}</ИдКаталога>\n`;
	xml += `    <ИдКлассификатора>${escapeXml(classifierId)}</ИдКлассификатора>\n`;
	xml += `    <Владелец>\n`;
	xml += `      <Ид>${escapeXml(orgId)}</Ид>\n`;
	xml += `      <Наименование>${escapeXml(orgName)}</Наименование>\n`;
	xml += `      <ОфициальноеНаименование>${escapeXml(orgName)}</ОфициальноеНаименование>\n`;
	xml += `      <ИНН>${escapeXml(orgInn)}</ИНН>\n`;
	xml += `      <КПП>${escapeXml(orgKpp)}</КПП>\n`;
	xml += `    </Владелец>\n`;

	xml += `    <ТипыЦен>\n`;
	xml += `      <ТипЦены>\n`;
	xml += `        <Ид>price-cost</Ид>\n`;
	xml += `        <Наименование>${escapeXml(params.priceTypeTitle)}</Наименование>\n`;
	xml += `        <Валюта>RUB</Валюта>\n`;
	xml += `      </ТипЦены>\n`;
	xml += `    </ТипыЦен>\n`;

	xml += `    <Склады>\n`;
	xml += `      <Склад>\n`;
	xml += `        <Ид>${escapeXml(warehouseId)}</Ид>\n`;
	xml += `        <Наименование>${escapeXml(warehouseName)}</Наименование>\n`;
	xml += `      </Склад>\n`;
	xml += `    </Склады>\n`;

	xml += `    <Предложения>\n`;
	let offersCount = 0;
	let totalStockQty = 0;

	for (const item of items) {
		const qty =
			item.currentQty === null || item.currentQty === undefined
				? 0
				: parseStrictFiniteNumber(item.currentQty);
		if (qty === null) {
			throw new RangeError(`Invalid currentQty for CommerceML offer item ${item.id}: ${String(item.currentQty)}`);
		}
		if (params.includeZeroStock === false && qty <= 0) continue;

		const unitCostKop = item.unitCostKopecks ?? 0n;
		const article = item.sku || formatShortEntityCode(item.id, 8);
		const okei = resolveOkeiUnit(item.unit);
		const unitCodeAttr = okei.code ? ` Код="${escapeXml(okei.code)}"` : "";
		const intlAttr = okei.internationalCode
			? ` МеждународноеСокращение="${escapeXml(okei.internationalCode)}"`
			: "";

		xml += `      <Предложение>\n`;
		xml += `        <Ид>${escapeXml(item.id)}</Ид>\n`;
		xml += `        <Артикул>${escapeXml(article)}</Артикул>\n`;
		xml += `        <Наименование>${escapeXml(item.name)}</Наименование>\n`;
		xml += `        <БазоваяЕдиница${unitCodeAttr} НаименованиеПолное="${escapeXml(okei.name)}"${intlAttr}>${escapeXml(okei.name)}</БазоваяЕдиница>\n`;

		xml += `        <Цены>\n`;
		xml += `          <Цена>\n`;
		xml += `            <ИдТипаЦены>price-cost</ИдТипаЦены>\n`;
		xml += `            <ЦенаЗаЕдиницу>${kopecksToNumericString(unitCostKop < 0n ? 0n : unitCostKop)}</ЦенаЗаЕдиницу>\n`;
		xml += `            <Валюта>RUB</Валюта>\n`;
		xml += `            <Единица>${escapeXml(okei.name)}</Единица>\n`;
		xml += `            <Коэффициент>1</Коэффициент>\n`;
		xml += `          </Цена>\n`;
		xml += `        </Цены>\n`;

		xml += `        <СтавкиНалогов>\n`;
		xml += `          <СтавкаНалога>\n`;
		xml += `            <Наименование>НДС</Наименование>\n`;
		xml += `            <Ставка>Без НДС</Ставка>\n`;
		xml += `          </СтавкаНалога>\n`;
		xml += `        </СтавкиНалогов>\n`;

		xml += `        <Количество>${qty}</Количество>\n`;
		// CommerceML 2.09 offers.xml warehouse stock breakdown (<Остатки>/<Остаток>/<Склад>).
		xml += `        <Остатки>\n`;
		xml += `          <Остаток>\n`;
		xml += `            <Склад>\n`;
		xml += `              <Ид>${escapeXml(warehouseId)}</Ид>\n`;
		xml += `              <Количество>${qty}</Количество>\n`;
		xml += `            </Склад>\n`;
		xml += `          </Остаток>\n`;
		xml += `        </Остатки>\n`;

		xml += `        <ЗначенияРеквизитов>\n`;
		if (item.lotNumber) {
			xml += `          <ЗначениеРеквизита>\n`;
			xml += `            <Наименование>СерияНоменклатуры</Наименование>\n`;
			xml += `            <Значение>${escapeXml(item.lotNumber)}</Значение>\n`;
			xml += `          </ЗначениеРеквизита>\n`;
		}
		if (item.expirationDate) {
			xml += `          <ЗначениеРеквизита>\n`;
			xml += `            <Наименование>СрокГодности</Наименование>\n`;
			xml += `            <Значение>${escapeXml(item.expirationDate)}</Значение>\n`;
			xml += `          </ЗначениеРеквизита>\n`;
		}
		if (item.category) {
			xml += `          <ЗначениеРеквизита>\n`;
			xml += `            <Наименование>СкладскаяКатегория</Наименование>\n`;
			xml += `            <Значение>${escapeXml(item.category)}</Значение>\n`;
			xml += `          </ЗначениеРеквизита>\n`;
		}
		xml += `        </ЗначенияРеквизитов>\n`;

		xml += `      </Предложение>\n`;
		offersCount++;
		totalStockQty += qty;
	}

	xml += `    </Предложения>\n`;
	xml += `  </ПакетПредложений>\n`;
	xml += `</КоммерческаяИнформация>\n`;

	const sha256 = computeCommerceMlSha256(xml);

	return {
		xml,
		sha256,
		offersCount,
		totalStockQty,
		generatedAtIso,
	};
}
