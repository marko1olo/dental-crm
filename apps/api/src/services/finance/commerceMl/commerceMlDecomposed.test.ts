/**
 * DENTE Dental CRM — CommerceML 2.09 Decomposed Module Unit & Integration Tests.
 * Tests catalogXmlGenerator, offersXmlGenerator, and reconciliationEngine with PG18 persistence.
 */

import { strict as assert } from "node:assert";
import { after, before, describe, it } from "node:test";
import {
	COMMERCEML_VERSION_209,
	COMMERCEML_XMLNS,
	DEFAULT_OKEI_PIECE_CODE,
	computeCommerceMlSha256,
} from "@dental/shared";
import { db } from "../../../db/client.js";
import { organizations } from "../../../db/schema.js";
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
} from "./index.js";

const NAMESPACE = "commerceMlDecomposed";
const TEST_ORG_ID = fixtureUuid(NAMESPACE, 1);
const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 2);

describe("CommerceML Decomposed Modular Architecture Tests", () => {
	before(async () => {
		await purgeFixtureOrganizations([TEST_ORG_ID, OTHER_ORG_ID]);
		await withFixtureTenant(TEST_ORG_ID, async () => {
			await db.insert(organizations).values({
				id: TEST_ORG_ID,
				name: "ООО «ДЕНТЕ Тест Декомп»",
				loginId: `org_cmld_${Date.now()}`,
				inn: "7707083893",
				kpp: "770701001",
			});
		});
		await withFixtureTenant(OTHER_ORG_ID, async () => {
			await db.insert(organizations).values({
				id: OTHER_ORG_ID,
				name: "ООО «Другая Клиника»",
				loginId: `org_cmld2_${Date.now()}`,
				inn: "7707083893",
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
});
