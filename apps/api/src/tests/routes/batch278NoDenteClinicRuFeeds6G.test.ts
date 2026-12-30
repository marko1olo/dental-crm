/**
 * Batch 278 P1 — Zero phantom `"https://dente-clinic.ru"` in Yandex Medicine YML and ProDoctorov pricelist feeds.
 *
 * Verifies with real PostgreSQL 18 + FORCE RLS (`withTxLocalRlsTesterRole`):
 * 1. `yandexMedicineYmlFeed`: omits `<url>` across `<shop>`, `<set>`, service `<offer>`, and doctor `<offer>`
 *    when both `basePublicUrl` and `org.website` are null/blank/whitespace (never emits `dente-clinic.ru`,
 *    never emits empty `<url></url>`), while preserving trimmed real URLs with trailing slashes stripped.
 * 2. `prodoctorovSlotsSync` (`generatePricelistXml` direct + HTTP `/api/integrations/prodoctorov/:extId/pricelist.xml`):
 *    returns `200 OK` without `<url>` and without `dente-clinic.ru` when `org.website` is null/whitespace,
 *    preserves `<url>` when `org.website` is populated, and isolates tenants under FORCE RLS.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinics,
	medflexIntegrations,
	organizations,
	serviceCatalogItems,
	users,
} from "../../db/schema.js";
import {
	generateYandexMedicineYmlFeed,
	invalidateYandexMedicineYmlCache,
} from "../../routes/integrations/aggregators/yandexMedicineYmlFeed.js";
import { registerProdoctorovRouteEndpoints } from "../../routes/integrations/prodoctorov/prodoctorovRouteHandlers.js";
import { generatePricelistXml } from "../../routes/integrations/prodoctorov/prodoctorovSlotsSync.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch278NoDenteClinicRuFeeds6G";
const PHANTOM_DOMAIN = "dente-clinic.ru";
const TZ = "Europe/Moscow";

const ORG_NO_SITE = fixtureUuid(NS, 1);
const ORG_BLANK_SITE = fixtureUuid(NS, 2);
const ORG_WITH_SITE = fixtureUuid(NS, 3);

const CLINIC_NO_SITE = fixtureUuid(NS, 11);
const CLINIC_BLANK_SITE = fixtureUuid(NS, 12);
const CLINIC_WITH_SITE = fixtureUuid(NS, 13);

const DOC_NO_SITE = fixtureUuid(NS, 21);
const DOC_BLANK_SITE = fixtureUuid(NS, 22);
const DOC_WITH_SITE = fixtureUuid(NS, 23);

const SRV_NO_SITE = fixtureUuid(NS, 31);
const SRV_BLANK_SITE = fixtureUuid(NS, 32);
const SRV_WITH_SITE = fixtureUuid(NS, 33);

const MF_NO_SITE = "b278-mf-no-site";
const MF_BLANK_SITE = "b278-mf-blank-site";
const MF_WITH_SITE = "b278-mf-with-site";

const SITE_RAW = "  https://aurora-dental.example///  ";
const SITE_NORMALIZED = "https://aurora-dental.example";
const OVERRIDE_RAW = "  https://portal.aurora-dental.example//  ";
const OVERRIDE_NORMALIZED = "https://portal.aurora-dental.example";

describe("Batch278 P1: no phantom dente-clinic.ru in YML and ProDoctorov feeds", { concurrency: 1 }, () => {
	const allOrgIds = [ORG_NO_SITE, ORG_BLANK_SITE, ORG_WITH_SITE];
	let app: FastifyInstance;

	async function seedTenant(params: {
		orgId: string;
		orgName: string;
		website: string | null;
		clinicId: string;
		clinicName: string;
		doctorId: string;
		serviceId: string;
		medflexExtId: string;
	}): Promise<void> {
		await withFixtureTenant(params.orgId, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: params.orgId,
					name: params.orgName,
					website: params.website,
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();

			await tx
				.insert(clinics)
				.values({
					id: params.clinicId,
					organizationId: params.orgId,
					name: params.clinicName,
					address: "г. Москва, ул. Тверская, 12",
					phone: "+74951112233",
					timezone: TZ,
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values({
					id: params.doctorId,
					organizationId: params.orgId,
					fullName: "Орлова Анна Викторовна",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
					specialties: ["therapist"],
				})
				.onConflictDoNothing();

			await tx
				.insert(serviceCatalogItems)
				.values({
					id: params.serviceId,
					organizationId: params.orgId,
					code: "CONS-B278",
					order804nCode: "A16.07.002",
					title: "Консультация стоматолога",
					category: "consultation",
					specialty: "therapist",
					priceKopecks: 150_000n,
					basePriceKopecks: 150_000n,
					durationMinutes: 30,
					isActive: true,
				})
				.onConflictDoNothing();

			await tx
				.insert(medflexIntegrations)
				.values({
					organizationId: params.orgId,
					clinicExternalId: params.medflexExtId,
					apiKey: "b278-test-api-key",
					webhookSecret: "b278-test-webhook-secret",
					isActive: true,
					autoConfirmBookings: true,
				})
				.onConflictDoNothing();
		});
	}

	before(async () => {
		await purgeFixtureOrganizations(allOrgIds);
		await seedTenant({
			orgId: ORG_NO_SITE,
			orgName: "Клиника Без Сайта",
			website: null,
			clinicId: CLINIC_NO_SITE,
			clinicName: "Клиника Без Сайта",
			doctorId: DOC_NO_SITE,
			serviceId: SRV_NO_SITE,
			medflexExtId: MF_NO_SITE,
		});
		await seedTenant({
			orgId: ORG_BLANK_SITE,
			orgName: "Клиника Пробелы В Сайте",
			website: "   ",
			clinicId: CLINIC_BLANK_SITE,
			clinicName: "Клиника Пробелы В Сайте",
			doctorId: DOC_BLANK_SITE,
			serviceId: SRV_BLANK_SITE,
			medflexExtId: MF_BLANK_SITE,
		});
		await seedTenant({
			orgId: ORG_WITH_SITE,
			orgName: "Клиника Сайтовая",
			website: SITE_RAW,
			clinicId: CLINIC_WITH_SITE,
			clinicName: "Клиника Сайтовая",
			doctorId: DOC_WITH_SITE,
			serviceId: SRV_WITH_SITE,
			medflexExtId: MF_WITH_SITE,
		});

		app = await createIdempotentTenantTestApp();
		await registerProdoctorovRouteEndpoints(app);
		await app.ready();
	});

	after(async () => {
		for (const orgId of allOrgIds) {
			invalidateYandexMedicineYmlCache(orgId);
		}
		await app?.close();
		await purgeFixtureOrganizations(allOrgIds);
	});

	test("1. yandexMedicineYmlFeed omits all <url> tags when basePublicUrl and org.website are empty/whitespace (FORCE RLS)", async () => {
		const noSiteFeed = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_NO_SITE,
				selectTables: ["organizations", "clinics", "users", "service_catalog_items"],
			},
			(tx) =>
				generateYandexMedicineYmlFeed(tx, {
					organizationId: ORG_NO_SITE,
					orgSlug: "b278-no-site",
					bypassCache: true,
				}),
		);
		assert.equal(noSiteFeed.xml.includes(PHANTOM_DOMAIN), false);
		assert.equal(noSiteFeed.xml.includes("<url>"), false);
		assert.equal(noSiteFeed.xml.includes("</url>"), false);
		assert.ok(noSiteFeed.xml.includes("<name>Клиника Без Сайта</name>"));
		assert.ok(noSiteFeed.xml.includes(`<offer id="srv-${SRV_NO_SITE}" available="true">`));
		assert.ok(noSiteFeed.xml.includes(`<offer id="doc-${DOC_NO_SITE}"`));
		assert.ok(noSiteFeed.xml.includes('<set id="therapist">'));
		assert.equal(noSiteFeed.xml.includes(SITE_NORMALIZED), false, "Must not leak another tenant website under FORCE RLS");

		const blankFeed = await withTenantReadCtx(ORG_BLANK_SITE, (tx) =>
			generateYandexMedicineYmlFeed(tx, {
				organizationId: ORG_BLANK_SITE,
				orgSlug: "b278-blank-site",
				basePublicUrl: "   ",
				bypassCache: true,
			}),
		);
		assert.equal(blankFeed.xml.includes(PHANTOM_DOMAIN), false);
		assert.equal(blankFeed.xml.includes("<url>"), false);
		assert.equal(blankFeed.xml.includes("</url>"), false);
	});

	test("2. yandexMedicineYmlFeed trims real org.website and basePublicUrl and strips trailing slashes", async () => {
		const orgSiteFeed = await withTenantReadCtx(ORG_WITH_SITE, (tx) =>
			generateYandexMedicineYmlFeed(tx, {
				organizationId: ORG_WITH_SITE,
				orgSlug: "b278-with-site",
				basePublicUrl: "   ",
				bypassCache: true,
			}),
		);
		assert.equal(orgSiteFeed.xml.includes(PHANTOM_DOMAIN), false);
		assert.ok(orgSiteFeed.xml.includes(`<url>${SITE_NORMALIZED}</url>`));
		assert.ok(orgSiteFeed.xml.includes(`<url>${SITE_NORMALIZED}/services/${SRV_WITH_SITE}</url>`));
		assert.ok(orgSiteFeed.xml.includes(`<url>${SITE_NORMALIZED}/doctors/${DOC_WITH_SITE}</url>`));
		assert.ok(orgSiteFeed.xml.includes(`<url>${SITE_NORMALIZED}/doctors/therapist</url>`));
		assert.equal(orgSiteFeed.xml.includes(`${SITE_NORMALIZED}//`), false);

		const overrideFeed = await withTenantReadCtx(ORG_WITH_SITE, (tx) =>
			generateYandexMedicineYmlFeed(tx, {
				organizationId: ORG_WITH_SITE,
				orgSlug: "b278-with-site-override",
				basePublicUrl: OVERRIDE_RAW,
				bypassCache: true,
			}),
		);
		assert.ok(overrideFeed.xml.includes(`<url>${OVERRIDE_NORMALIZED}</url>`));
		assert.ok(overrideFeed.xml.includes(`<url>${OVERRIDE_NORMALIZED}/services/${SRV_WITH_SITE}</url>`));
		assert.equal(overrideFeed.xml.includes(SITE_NORMALIZED), false);
		assert.equal(overrideFeed.xml.includes(`${OVERRIDE_NORMALIZED}//`), false);
	});

	test("3. prodoctorovSlotsSync omits <url> on null/whitespace org.website (direct & HTTP 200) and renders trimmed real URL", async () => {
		const directNoSite = await withTenantWriteCtx(ORG_NO_SITE, (tx) =>
			generatePricelistXml(tx, ORG_NO_SITE),
		);
		assert.equal(directNoSite.includes(PHANTOM_DOMAIN), false);
		assert.equal(directNoSite.includes("<url>"), false);
		assert.equal(directNoSite.includes("</url>"), false);
		assert.ok(directNoSite.includes("<name>Клиника Без Сайта</name>"));
		assert.ok(directNoSite.includes("<phone>+74951112233</phone>"));
		assert.equal(directNoSite.includes(SITE_RAW.trim()), false);

		const httpNoSite = await app.inject({
			method: "GET",
			url: `/api/integrations/prodoctorov/${MF_NO_SITE}/pricelist.xml`,
		});
		assert.equal(httpNoSite.statusCode, 200, httpNoSite.body);
		assert.equal(httpNoSite.body.includes(PHANTOM_DOMAIN), false);
		assert.equal(httpNoSite.body.includes("<url>"), false);
		assert.ok(httpNoSite.body.includes("<yml_catalog"));

		const httpBlankSite = await app.inject({
			method: "GET",
			url: `/api/integrations/prodoctorov/${MF_BLANK_SITE}/pricelist.xml`,
		});
		assert.equal(httpBlankSite.statusCode, 200, httpBlankSite.body);
		assert.equal(httpBlankSite.body.includes(PHANTOM_DOMAIN), false);
		assert.equal(httpBlankSite.body.includes("<url>"), false);

		const httpWithSite = await app.inject({
			method: "GET",
			url: `/api/integrations/prodoctorov/${MF_WITH_SITE}/pricelist.xml`,
		});
		assert.equal(httpWithSite.statusCode, 200, httpWithSite.body);
		assert.equal(httpWithSite.body.includes(PHANTOM_DOMAIN), false);
		assert.ok(httpWithSite.body.includes(`<url>${SITE_RAW.trim()}</url>`));

		const rlsCheck = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_NO_SITE,
				selectTables: ["organizations"],
			},
			(tx) => tx.select({ website: organizations.website }).from(organizations).where(eq(organizations.id, ORG_WITH_SITE)),
		);
		assert.equal(rlsCheck.length, 0);
	});
});
