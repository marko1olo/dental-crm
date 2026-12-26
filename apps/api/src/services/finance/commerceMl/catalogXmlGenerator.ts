/**
 * DENTE Dental CRM — 1C:Enterprise (CommerceML 2.09) Catalog XML Generator.
 * Layer 1: Pure Statutory XML Serialization for Healthcare Services & Nomenclature.
 */

import { eq } from "drizzle-orm";
import {
	COMMERCEML_VERSION_209,
	COMMERCEML_XMLNS,
	DEFAULT_OKEI_PIECE_CODE,
	DEFAULT_OKEI_PIECE_NAME,
	computeCommerceMlSha256,
	escapeXml,
	formatShortEntityCode,
} from "@dental/shared";
import { type TenantDb, withTenantReadCtx } from "../../../db/rls.js";
import { organizations, serviceCatalogItems, warehouses } from "../../../db/schema.js";
import type { ExportCatalogParams, OneCCatalogXmlResult } from "./types.js";

interface NomenclatureGroupDefinition {
	readonly id: string;
	readonly titleRu: string;
	readonly codePrefix: string;
}

const DENTAL_NOMENCLATURE_GROUPS: readonly NomenclatureGroupDefinition[] = [
	{ id: "group-therapy", titleRu: "Терапевтическая стоматология", codePrefix: "A16.07" },
	{ id: "group-orthopedics", titleRu: "Ортопедическая стоматология", codePrefix: "A16.07.004" },
	{ id: "group-surgery", titleRu: "Хирургическая стоматология", codePrefix: "A16.07.001" },
	{ id: "group-implantology", titleRu: "Дентальная имплантация", codePrefix: "A16.07.054" },
	{ id: "group-orthodontics", titleRu: "Ортодонтия", codePrefix: "A16.07.046" },
	{ id: "group-periodontics", titleRu: "Пародонтология", codePrefix: "A16.07.011" },
	{ id: "group-pediatric", titleRu: "Детская стоматология", codePrefix: "A16.07.002" },
	{ id: "group-radiology", titleRu: "Рентгенодиагностика и КЛКТ", codePrefix: "A06.07" },
	{ id: "group-hygiene", titleRu: "Профессиональная гигиена и профилактика", codePrefix: "A16.07.051" },
	{ id: "group-general", titleRu: "Общие стоматологические услуги", codePrefix: "B01.065" },
];

function resolveNomenclatureGroupId(code?: string | null, title?: string | null): string {
	const c = (code || "").toUpperCase();
	const t = (title || "").toLowerCase();

	if (c.startsWith("A16.07.054") || t.includes("имплант")) return "group-implantology";
	if (c.startsWith("A16.07.004") || t.includes("коронк") || t.includes("протез") || t.includes("винир")) return "group-orthopedics";
	if (c.startsWith("A16.07.046") || t.includes("брекет") || t.includes("элайнер") || t.includes("прикус")) return "group-orthodontics";
	if (c.startsWith("A16.07.011") || t.includes("пародонт") || t.includes("кюретаж") || t.includes("десн")) return "group-periodontics";
	if (c.startsWith("A16.07.001") || t.includes("удалени") || t.includes("резекци") || t.includes("синус")) return "group-surgery";
	if (c.startsWith("A06.07") || t.includes("рентген") || t.includes("снимок") || t.includes("томограф") || t.includes("кт")) return "group-radiology";
	if (c.startsWith("A16.07.051") || t.includes("гигиен") || t.includes("air flow") || t.includes("чистк")) return "group-hygiene";
	if (t.includes("детск") || t.includes("молочн")) return "group-pediatric";
	if (c.startsWith("A16.07") || t.includes("кариес") || t.includes("пломб") || t.includes("пульпит")) return "group-therapy";

	return "group-general";
}

/**
 * Builds CommerceML 2.09 `import.xml` package with medical services nomenclature.
 */
export async function buildCatalogXml(
	params: ExportCatalogParams,
	externalTx?: TenantDb,
): Promise<OneCCatalogXmlResult> {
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
				id: serviceCatalogItems.id,
				code: serviceCatalogItems.code,
				order804nCode: serviceCatalogItems.order804nCode,
				title: serviceCatalogItems.title,
				priceKopecks: serviceCatalogItems.priceKopecks,
				category: serviceCatalogItems.category,
				isActive: serviceCatalogItems.isActive,
			})
			.from(serviceCatalogItems)
			.where(eq(serviceCatalogItems.organizationId, orgId));

		const foundWarehouses = await tx
			.select({
				id: warehouses.id,
				name: warehouses.name,
			})
			.from(warehouses)
			.where(eq(warehouses.organizationId, orgId));

		return {
			org: foundOrg ?? null,
			catalogItems: foundItems,
			warehouseRows: foundWarehouses,
		};
	};
	const { org, catalogItems, warehouseRows } = externalTx
		? await runLoad(externalTx)
		: await withTenantReadCtx(orgId, runLoad);

	const orgName = org?.name || "";
	const orgInn = org?.inn || "";
	const orgKpp = org?.kpp || "";
	const orgOgrn = org?.ogrn || "";

	const classifierId = `classifier-${orgId}`;
	const catalogId = `catalog-${orgId}`;

	let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
	xml += `<КоммерческаяИнформация xmlns="${COMMERCEML_XMLNS}" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ВерсияСхемы="${COMMERCEML_VERSION_209}" ДатаФормирования="${generatedAtIso}">\n`;

	// 1. Classifier Block
	xml += `  <Классификатор>\n`;
	xml += `    <Ид>${escapeXml(classifierId)}</Ид>\n`;
	xml += `    <Наименование>${escapeXml(params.classifierName)}</Наименование>\n`;
	xml += `    <Владелец>\n`;
	xml += `      <Ид>${escapeXml(orgId)}</Ид>\n`;
	xml += `      <Наименование>${escapeXml(orgName)}</Наименование>\n`;
	xml += `      <ОфициальноеНаименование>${escapeXml(orgName ? `ООО «${orgName}»` : "")}</ОфициальноеНаименование>\n`;
	xml += `      <ИНН>${escapeXml(orgInn)}</ИНН>\n`;
	xml += `      <КПП>${escapeXml(orgKpp)}</КПП>\n`;
	xml += `      <ОГРН>${escapeXml(orgOgrn)}</ОГРН>\n`;
	xml += `    </Владелец>\n`;

	xml += `    <Группы>\n`;
	for (const grp of DENTAL_NOMENCLATURE_GROUPS) {
		xml += `      <Группа>\n`;
		xml += `        <Ид>${escapeXml(grp.id)}</Ид>\n`;
		xml += `        <Наименование>${escapeXml(grp.titleRu)}</Наименование>\n`;
		xml += `      </Группа>\n`;
	}
	xml += `    </Группы>\n`;

	xml += `    <ТипыЦен>\n`;
	xml += `      <ТипЦены>\n`;
	xml += `        <Ид>price-base</Ид>\n`;
	xml += `        <Наименование>${escapeXml(params.priceTypeTitle)}</Наименование>\n`;
	xml += `        <Валюта>RUB</Валюта>\n`;
	xml += `      </ТипЦены>\n`;
	xml += `    </ТипыЦен>\n`;

	xml += `    <Склады>\n`;
	if (warehouseRows.length > 0) {
		for (const wh of warehouseRows) {
			xml += `      <Склад>\n`;
			xml += `        <Ид>${escapeXml(wh.id)}</Ид>\n`;
			xml += `        <Наименование>${escapeXml(wh.name)}</Наименование>\n`;
			xml += `      </Склад>\n`;
		}
	} else {
		xml += `      <Склад>\n`;
		xml += `        <Ид>wh-main</Ид>\n`;
		xml += `        <Наименование>Основной склад клиники</Наименование>\n`;
		xml += `      </Склад>\n`;
	}
	xml += `    </Склады>\n`;

	xml += `    <ЕдиницыИзмерения>\n`;
	xml += `      <ЕдиницаИзмерения>\n`;
	xml += `        <Ид>${DEFAULT_OKEI_PIECE_CODE}</Ид>\n`;
	xml += `        <НаименованиеКраткое>${DEFAULT_OKEI_PIECE_NAME}</НаименованиеКраткое>\n`;
	xml += `        <Код>${DEFAULT_OKEI_PIECE_CODE}</Код>\n`;
	xml += `        <НаименованиеПолное>Штука</НаименованиеПолное>\n`;
	xml += `        <МеждународноеСокращение>PCE</МеждународноеСокращение>\n`;
	xml += `      </ЕдиницаИзмерения>\n`;
	xml += `    </ЕдиницыИзмерения>\n`;
	xml += `  </Классификатор>\n`;

	// 2. Catalog Block
	xml += `  <Каталог СодержитТолькоИзменения="false">\n`;
	xml += `    <Ид>${escapeXml(catalogId)}</Ид>\n`;
	xml += `    <ИдКлассификатора>${escapeXml(classifierId)}</ИдКлассификатора>\n`;
	xml += `    <Наименование>${escapeXml(params.catalogName)}</Наименование>\n`;
	xml += `    <Владелец>\n`;
	xml += `      <Ид>${escapeXml(orgId)}</Ид>\n`;
	xml += `      <Наименование>${escapeXml(orgName)}</Наименование>\n`;
	xml += `      <ОфициальноеНаименование>${escapeXml(orgName ? `ООО «${orgName}»` : "")}</ОфициальноеНаименование>\n`;
	xml += `      <ИНН>${escapeXml(orgInn)}</ИНН>\n`;
	xml += `      <КПП>${escapeXml(orgKpp)}</КПП>\n`;
	xml += `    </Владелец>\n`;

	xml += `    <Товары>\n`;
	let itemsCount = 0;
	for (const item of catalogItems) {
		if (params.includeInactive === false && item.isActive === false) continue;

		const groupId = resolveNomenclatureGroupId(item.order804nCode || item.code, item.title);
		const code804n = item.order804nCode || item.code || "";
		const article = code804n || formatShortEntityCode(item.id, 8);

		xml += `      <Товар>\n`;
		xml += `        <Ид>${escapeXml(item.id)}</Ид>\n`;
		xml += `        <Артикул>${escapeXml(article)}</Артикул>\n`;
		xml += `        <Наименование>${escapeXml(item.title)}</Наименование>\n`;
		xml += `        <БазоваяЕдиница Код="${DEFAULT_OKEI_PIECE_CODE}" НаименованиеПолное="${DEFAULT_OKEI_PIECE_NAME}" МеждународноеСокращение="PCE">шт</БазоваяЕдиница>\n`;
		xml += `        <Группы>\n`;
		xml += `          <Ид>${escapeXml(groupId)}</Ид>\n`;
		xml += `        </Группы>\n`;
		xml += `        <ЗначенияРеквизитов>\n`;
		xml += `          <ЗначениеРеквизита>\n`;
		xml += `            <Наименование>ВидНоменклатуры</Наименование>\n`;
		xml += `            <Значение>Услуга</Значение>\n`;
		xml += `          </ЗначениеРеквизита>\n`;
		xml += `          <ЗначениеРеквизита>\n`;
		xml += `            <Наименование>ТипНоменклатуры</Наименование>\n`;
		xml += `            <Значение>МедицинскаяУслуга804н</Значение>\n`;
		xml += `          </ЗначениеРеквизита>\n`;
		if (code804n) {
			xml += `          <ЗначениеРеквизита>\n`;
			xml += `            <Наименование>Код804н</Наименование>\n`;
			xml += `            <Значение>${escapeXml(code804n)}</Значение>\n`;
			xml += `          </ЗначениеРеквизита>\n`;
		}
		if (item.category) {
			xml += `          <ЗначениеРеквизита>\n`;
			xml += `            <Наименование>КатегорияКлиники</Наименование>\n`;
			xml += `            <Значение>${escapeXml(item.category)}</Значение>\n`;
			xml += `          </ЗначениеРеквизита>\n`;
		}
		xml += `        </ЗначенияРеквизитов>\n`;
		xml += `      </Товар>\n`;
		itemsCount++;
	}
	xml += `    </Товары>\n`;
	xml += `  </Каталог>\n`;
	xml += `</КоммерческаяИнформация>\n`;

	const sha256 = computeCommerceMlSha256(xml);

	return {
		xml,
		sha256,
		itemsCount,
		groupsCount: DENTAL_NOMENCLATURE_GROUPS.length,
		generatedAtIso,
	};
}
