/**
 * DENTE Dental CRM — CommerceML 2.09 Decomposed Module Unit & Integration Tests.
 * Tests catalogXmlGenerator, offersXmlGenerator, and reconciliationEngine with PG18 persistence.
 */

import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
	COMMERCEML_VERSION_209,
	COMMERCEML_XMLNS,
	DEFAULT_OKEI_PIECE_CODE,
	computeCommerceMlSha256,
} from "@dental/shared";
import { db } from "../../../db/client.js";
import { inventoryItems, organizations, patients, payments } from "../../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../../tests/support/fixtureOrganizations.js";
import {
	CommerceMlService,
	ReconciliationEngine,
	buildCatalogXml,
	buildOffersXml,
	exportCommerceMlParamsSchema,
	oneCSyncPayloadSchema,
	syncFrom1C,
} from "./index.js";

const NAMESPACE = "commerceMlDecomposed";
const TEST_ORG_ID = fixtureUuid(NAMESPACE, 1);
const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 2);

describe("CommerceML Decomposed Modular Architecture Tests", () => {
	before(async () => {
		await purgeFixtureOrganizations([TEST_ORG_ID, OTHER_ORG_ID]);
		await withFixtureTenant(TEST_ORG_ID, async () => {
			await db
				.insert(organizations)
				.values({
					id: TEST_ORG_ID,
					name: "ООО «ДЕНТЕ Тест Декомп»",
					loginId: `org_cmld_${Date.now()}`,
					inn: "7707083893",
					kpp: "770701001",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "ООО «ДЕНТЕ Тест Декомп»",
						inn: "7707083893",
						kpp: "770701001",
					},
				});
		});
		await withFixtureTenant(OTHER_ORG_ID, async () => {
			await db
				.insert(organizations)
				.values({
					id: OTHER_ORG_ID,
					name: "ИП Иванов Иван Иванович",
					loginId: `org_cmld2_${Date.now()}`,
					inn: "500100732259",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "ИП Иванов Иван Иванович",
						inn: "500100732259",
					},
				});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([TEST_ORG_ID, OTHER_ORG_ID]);
	});

	it("catalogXmlGenerator generates valid statutory import.xml CommerceML 2.09 structure", async () => {
		const result = await buildCatalogXml({
			organizationId: TEST_ORG_ID,
			classifierName: "Классификатор стоматологических услуг",
			catalogName: "Прейскурант клиники",
			includeInactive: false,
			priceTypeTitle: "Основной прайс-лист",
		});

		assert.ok(result.xml);
		assert.ok(result.sha256);
		assert.equal(result.sha256.length, 64);
		assert.ok(result.groupsCount >= 10);
		assert.ok(result.generatedAtIso);

		const xml = result.xml;
		assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
		assert.ok(xml.includes(`<КоммерческаяИнформация xmlns="${COMMERCEML_XMLNS}"`));
		assert.ok(xml.includes(`ВерсияСхемы="${COMMERCEML_VERSION_209}"`));
		assert.ok(xml.includes("<Классификатор>"));
		assert.ok(xml.includes("<Группы>"));
		assert.ok(xml.includes("Терапевтическая стоматология"));
		assert.ok(xml.includes("Дентальная имплантация"));
		assert.ok(xml.includes("Рентгенодиагностика"));
		assert.ok(xml.includes('<Каталог СодержитТолькоИзменения="false">'));
		assert.ok(xml.includes("<Товары>"));
		assert.ok(xml.includes(`<Код>${DEFAULT_OKEI_PIECE_CODE}</Код>`));
		assert.ok(xml.includes("<ОфициальноеНаименование>ООО «ДЕНТЕ Тест Декомп»</ОфициальноеНаименование>"));
		assert.equal(xml.includes("ООО «ООО"), false);
	});

	it("catalogXmlGenerator and offersXmlGenerator preserve IP legal name without wrapping in ООО", async () => {
		// CommerceML 2.09 OfficialName holds actual legal entity name (no hardcoded ООО prefix):
		// https://v8.1c.ru/tekhnologii/obmen-dannymi-i-integratsiya/standarty-i-formaty/standart-commerceml/
		const ipCatalog = await buildCatalogXml({
			organizationId: OTHER_ORG_ID,
			classifierName: "Классификатор стоматологических услуг",
			catalogName: "Прейскурант ИП",
			includeInactive: false,
			priceTypeTitle: "Основной прайс-лист",
		});
		assert.ok(
			ipCatalog.xml.includes("<ОфициальноеНаименование>ИП Иванов Иван Иванович</ОфициальноеНаименование>"),
		);
		assert.equal(ipCatalog.xml.includes("ООО «ИП"), false);

		const ipOffers = await buildOffersXml({
			organizationId: OTHER_ORG_ID,
			warehouseName: "Основной склад ИП",
			includeZeroStock: true,
			priceTypeTitle: "Учетная цена списания",
		});
		assert.ok(
			ipOffers.xml.includes("<ОфициальноеНаименование>ИП Иванов Иван Иванович</ОфициальноеНаименование>"),
		);
		assert.equal(ipOffers.xml.includes("ООО «ИП"), false);
	});

	it("offersXmlGenerator generates valid statutory offers.xml CommerceML 2.09 structure", async () => {
		const result = await buildOffersXml({
			organizationId: TEST_ORG_ID,
			warehouseName: "Основной склад клиники",
			includeZeroStock: true,
			priceTypeTitle: "Учетная цена списания",
		});

		assert.ok(result.xml);
		assert.ok(result.sha256);
		assert.equal(result.sha256.length, 64);
		assert.ok(result.generatedAtIso);

		const xml = result.xml;
		assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
		assert.ok(xml.includes(`<КоммерческаяИнформация xmlns="${COMMERCEML_XMLNS}"`));
		assert.ok(xml.includes(`ВерсияСхемы="${COMMERCEML_VERSION_209}"`));
		assert.ok(xml.includes('<ПакетПредложений СодержитТолькоИзменения="false">'));
		assert.ok(xml.includes("<ТипыЦен>"));
		assert.ok(xml.includes("<Склады>"));
		assert.ok(xml.includes("<Предложения>"));
		assert.ok(xml.includes("Основной склад клиники"));
	});

	it("ReconciliationEngine builds statutory package and validates PG18 double-posting check", async () => {
		const res = await ReconciliationEngine.buildCommerceMlPackage({
			organizationId: TEST_ORG_ID,
			startDateIso: "2026-09-01",
			endDateIso: "2026-09-01",
			includeRetailSales: true,
			includeMedicalActs: true,
			includeMaterials: true,
			includePayroll: true,
		});

		assert.ok(res.package);
		assert.ok(res.xml);
		assert.ok(res.sha256);
		assert.ok(res.integrity);
		assert.equal(res.integrity.isValid, true);
		assert.equal(res.integrity.errors.length, 0);

		const doubleCheck = await CommerceMlService.checkDoublePosting(TEST_ORG_ID, res.sha256);
		assert.equal(doubleCheck.isDoublePosting, true);
		assert.ok(doubleCheck.message.includes("уже выгружался ранее"));

		const otherOrgCheck = await CommerceMlService.checkDoublePosting(
			OTHER_ORG_ID,
			res.sha256,
		);
		assert.equal(otherOrgCheck.isDoublePosting, false);
		assert.equal(otherOrgCheck.message, "Пакет уникален, двойное проведение отсутствует.");
	});

	it("schemas validate parameters strictly per CommerceML contracts", () => {
		const validParams = {
			organizationId: TEST_ORG_ID,
			startDateIso: "2026-09-01",
			endDateIso: "2026-09-01",
		};
		assert.doesNotThrow(() => exportCommerceMlParamsSchema.parse(validParams));

		const invalidParams = {
			organizationId: "invalid-uuid",
			startDateIso: "01.09.2026",
			endDateIso: "2026-09-01",
		};
		assert.throws(() => exportCommerceMlParamsSchema.parse(invalidParams));

		const validSync = {
			organizationId: TEST_ORG_ID,
			syncTransactionId: "tx-test-01",
			reconciledPayments: [
				{
					paymentId: TEST_ORG_ID,
					status: "reconciled",
					fiscalReceiptNumber: "000123",
				},
			],
			inventoryStockUpdates: [
				{
					sku: "MAT-01",
					updatedQty: 10,
					unitCostRub: 120,
				},
			],
		};
		assert.doesNotThrow(() => oneCSyncPayloadSchema.parse(validSync));
	});

	it("CommerceMlService facade delegates methods transparently", async () => {
		assert.equal(CommerceMlService.buildCatalogXml, buildCatalogXml);
		assert.equal(CommerceMlService.buildOffersXml, buildOffersXml);

		const catalogInput = {
			organizationId: TEST_ORG_ID,
			classifierName: "Классификатор стоматологических услуг",
			catalogName: "Прейскурант клиники",
			includeInactive: false,
			priceTypeTitle: "Основной прайс-лист",
		};
		const [catalogRes, directCatalog] = await Promise.all([
			CommerceMlService.buildCatalogXml(catalogInput),
			buildCatalogXml(catalogInput),
		]);
		assert.equal(catalogRes.sha256.length, 64);
		assert.match(catalogRes.sha256, /^[0-9a-f]{64}$/);
		assert.equal(catalogRes.sha256, computeCommerceMlSha256(catalogRes.xml));
		assert.equal(catalogRes.groupsCount, directCatalog.groupsCount);
		assert.equal(
			catalogRes.xml.replace(/ДатаФормирования="[^"]+"/, 'ДатаФормирования="X"'),
			directCatalog.xml.replace(/ДатаФормирования="[^"]+"/, 'ДатаФормирования="X"'),
		);
		assert.equal(catalogRes.xml.includes("<Классификатор>"), true);

		const offersInput = {
			organizationId: TEST_ORG_ID,
			warehouseName: "Основной склад клиники",
			priceTypeTitle: "Учетная цена списания",
			includeZeroStock: true,
		};
		const [offersRes, directOffers] = await Promise.all([
			CommerceMlService.buildOffersXml(offersInput),
			buildOffersXml(offersInput),
		]);
		assert.equal(offersRes.sha256.length, 64);
		assert.match(offersRes.sha256, /^[0-9a-f]{64}$/);
		assert.equal(offersRes.sha256, computeCommerceMlSha256(offersRes.xml));
		assert.equal(
			offersRes.xml.replace(/ДатаФормирования="[^"]+"/, 'ДатаФормирования="X"'),
			directOffers.xml.replace(/ДатаФормирования="[^"]+"/, 'ДатаФормирования="X"'),
		);
		assert.equal(offersRes.xml.includes("Основной склад клиники"), true);
	});

	it("packageBuilder preserves IP legal name, offersXmlGenerator emits OKEI 778/<Остатки>/<СтавкиНалогов>, and inboundSyncEngine replay preserves distinct counters", async () => {
		const ipPkg = await ReconciliationEngine.buildCommerceMlPackage({
			organizationId: OTHER_ORG_ID,
			startDateIso: "2026-09-01",
			endDateIso: "2026-09-01",
			includeRetailSales: true,
			includeMedicalActs: false,
			includeMaterials: true,
			includePayroll: false,
		});
		assert.equal(ipPkg.package.clinic.fullName, "ИП Иванов Иван Иванович");
		assert.equal(ipPkg.xml.includes("ООО «ИП"), false);

		const llcPkg = await ReconciliationEngine.buildCommerceMlPackage({
			organizationId: TEST_ORG_ID,
			startDateIso: "2026-09-01",
			endDateIso: "2026-09-01",
			includeRetailSales: true,
			includeMedicalActs: false,
			includeMaterials: false,
			includePayroll: false,
		});
		assert.equal(llcPkg.package.clinic.fullName, "ООО «ДЕНТЕ Тест Декомп»");
		assert.equal(llcPkg.xml.includes("ООО «ООО"), false);

		const itemId = randomUUID();
		const paymentId = randomUUID();
		const patientId = randomUUID();
		const syncTxId = `tx-replay-counters-${randomUUID().slice(0, 8)}`;
		const sku = `CML-PACK-${randomUUID().slice(0, 8)}`;
		await withFixtureTenant(TEST_ORG_ID, async (tx) => {
			await tx.insert(patients).values({
				id: patientId,
				organizationId: TEST_ORG_ID,
				fullName: "Тестовый Пациент КоммерсМЛ",
				phone: "+79990001122",
				status: "active",
			});
			await tx.insert(inventoryItems).values({
				id: itemId,
				organizationId: TEST_ORG_ID,
				name: "Композит тестовый",
				sku,
				unit: "упак",
				currentQty: "5.000",
				stockQuantity: "5.000",
				unitCostKopecks: 250_050n,
			});
			await tx.insert(payments).values({
				id: paymentId,
				organizationId: TEST_ORG_ID,
				patientId,
				amountKopecks: 100_000n,
				method: "card",
				status: "paid",
			});
		});

		const offers = await buildOffersXml({
			organizationId: TEST_ORG_ID,
			warehouseName: "Основной склад клиники",
			includeZeroStock: true,
			priceTypeTitle: "Учетная цена списания",
		});
		assert.ok(offers.xml.includes('Код="778"'));
		assert.ok(offers.xml.includes("<СтавкиНалогов>"));
		assert.ok(offers.xml.includes("<Ставка>Без НДС</Ставка>"));
		assert.ok(offers.xml.includes("<Остатки>"));
		assert.ok(offers.xml.includes("<Склад>"));
		assert.ok(offers.xml.includes("<Валюта>RUB</Валюта>"));
		assert.ok(offers.xml.includes("<ЦенаЗаЕдиницу>2500.50</ЦенаЗаЕдиницу>"));
		assert.equal(offers.xml.includes("<ОстаткиПоСкладам>"), false);

		const syncPayload = {
			organizationId: TEST_ORG_ID,
			syncTransactionId: syncTxId,
			syncTimestamp: "2026-09-01T10:00:00.000Z",
			inventoryStockUpdates: [{ itemId, updatedQty: 8, unitCostKopecks: 260_000 }],
			reconciledPayments: [{ paymentId, status: "reconciled", fiscalReceiptNumber: "000999" }],
			postedDocumentConfirmations: [],
		};
		const firstSync = await syncFrom1C(syncPayload);
		assert.equal(firstSync.updatedStockItemsCount, 1);
		assert.equal(firstSync.reconciledPaymentsCount, 1);

		const replaySync = await syncFrom1C(syncPayload);
		assert.equal(replaySync.updatedStockItemsCount, 1);
		assert.equal(replaySync.reconciledPaymentsCount, 1);
	});
});
