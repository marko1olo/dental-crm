/**
 * Batch 291 P1 — Public Origin Hardening for Yandex Medicine YML feed (`/api/public/feeds/:orgSlug/yandex-medicine.yml`).
 *
 * Verifies against real PostgreSQL 18 + FORCE RLS (`withTxLocalRlsTesterRole`):
 * 1. Spoofed `Host: evil.example` and `X-Forwarded-Proto: javascript` NEVER appear in `<url>` tags
 *    and NEVER poison the YML feed cache (first poisoned MISS followed by clean HIT stays clean),
 *    even when `NODE_ENV=test` (because `aggregatorsRoutes.ts` passes `allowLocalhostFallback: false`).
 * 2. When `org.website` is null and origin is untrusted/unconfigured, `<url>` is omitted completely
 *    (no `evil.example`, no `javascript:`, no `127.0.0.1:5173`).
 * 3. When `org.website` is configured, spoofed `Host: evil.example` preserves only `org.website`.
 * 4. `TRUST_PROXY=1` + `DENTE_ALLOWED_PUBLIC_ORIGINS` accepts ONLY matching HTTPS origin, rejects
 *    `x-forwarded-proto: javascript` (scheme mismatch) and untrusted `x-forwarded-host: evil.example`.
 * 5. `TRUST_PROXY=0` ignores `x-forwarded-host` even when it names a trusted origin.
 * 6. Configured `DENTE_PUBLIC_ORIGIN` takes precedence over spoofed `Host`.
 * 7. FORCE RLS prevents reading another tenant's `organizations.website`.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	clinics,
	organizations,
	publicRouteIndex,
	serviceCatalogItems,
	users,
} from "../../db/schema.js";
import {
	indexAggregatorPublicRoutes,
	saveAggregatorSettingsInTx,
} from "../../routes/integrations/aggregators/aggregatorConfigService.js";
import { registerAggregatorsRouteEndpoints } from "../../routes/integrations/aggregators/aggregatorsRoutes.js";
import { invalidateYandexMedicineYmlCache } from "../../routes/integrations/aggregators/yandexMedicineYmlFeed.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch291AggregatorsSafeOrigin6G";
const TZ = "Europe/Moscow";

const ORG_NO_SITE = fixtureUuid(NS, 1);
const ORG_WITH_SITE = fixtureUuid(NS, 2);
const CLINIC_NO_SITE = fixtureUuid(NS, 11);
const CLINIC_WITH_SITE = fixtureUuid(NS, 12);
const OWNER_NO_SITE = fixtureUuid(NS, 21);
const OWNER_WITH_SITE = fixtureUuid(NS, 22);
const DOC_NO_SITE = fixtureUuid(NS, 31);
const DOC_WITH_SITE = fixtureUuid(NS, 32);
const SRV_NO_SITE = fixtureUuid(NS, 41);
const SRV_WITH_SITE = fixtureUuid(NS, 42);

const SLUG_NO_SITE = "b291-no-site-yml";
const SLUG_WITH_SITE = "b291-with-site-yml";
const REAL_SITE = "https://real-clinic.example";
const TRUSTED_ORIGIN = "https://trusted.clinic.example";
const OFFICIAL_ORIGIN = "https://official.clinic.example";
const EVIL_HOST = "evil.example";

const ENV_KEYS = [
	"NODE_ENV",
	"DENTE_PUBLIC_ORIGIN",
	"PUBLIC_APP_ORIGIN",
	"PUBLIC_APP_URL",
	"DENTE_ALLOWED_PUBLIC_ORIGINS",
	"WEB_ORIGIN",
	"TRUST_PROXY",
	"DENTE_TRUST_PROXY",
] as const;

type EnvKey = (typeof ENV_KEYS)[number];

function snapshotEnv(): Partial<Record<EnvKey, string | undefined>> {
	const out: Partial<Record<EnvKey, string | undefined>> = {};
	for (const k of ENV_KEYS) out[k] = process.env[k];
	return out;
}

function clearEnv(): void {
	for (const k of ENV_KEYS) delete process.env[k];
}

function restoreEnv(snap: Partial<Record<EnvKey, string | undefined>>): void {
	for (const k of ENV_KEYS) {
		const v = snap[k];
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
}

describe("Batch291 P1: aggregatorsRoutes YML feed uses resolveSafePublicOrigin (zero Host-header poisoning)", { concurrency: 1 }, () => {
	const allOrgIds = [ORG_NO_SITE, ORG_WITH_SITE];
	let app: FastifyInstance;
	let savedEnv: Partial<Record<EnvKey, string | undefined>>;

	async function seedOrg(params: {
		orgId: string;
		orgName: string;
		website: string | null;
		clinicId: string;
		ownerId: string;
		doctorId: string;
		serviceId: string;
		slug: string;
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
					name: params.orgName,
					address: "г. Москва, ул. Садовая, 5",
					phone: "+74950002291",
					timezone: TZ,
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: params.ownerId,
						organizationId: params.orgId,
						fullName: "Владелец Проверки",
						role: "owner",
						isActive: true,
					},
					{
						id: params.doctorId,
						organizationId: params.orgId,
						fullName: "Соколова Мария Ивановна",
						role: "doctor",
						isActive: true,
						isMedicalWorker: true,
						specialties: ["therapist"],
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(serviceCatalogItems)
				.values({
					id: params.serviceId,
					organizationId: params.orgId,
					code: "CONS-B291",
					order804nCode: "A16.07.002",
					title: "Приём терапевта",
					category: "consultation",
					specialty: "therapist",
					priceKopecks: 200_000n,
					basePriceKopecks: 200_000n,
					durationMinutes: 30,
					isActive: true,
				})
				.onConflictDoNothing();
		});

		const saved = await withTenantWriteCtx(params.orgId, (tx) =>
			saveAggregatorSettingsInTx(tx, {
				organizationId: params.orgId,
				actorUserId: params.ownerId,
				body: {
					channel: "yandex_maps",
					isEnabled: true,
					orgSlug: params.slug,
					autoConfirmBookings: true,
					yandexBusinessPaidContract: false,
					commissionModel: "none",
					commissionKopecks: 0,
					commissionBps: 0,
					slotHorizonDays: 14,
				},
			}),
		);
		await indexAggregatorPublicRoutes(params.orgId, saved.publicIndexTokens);
	}

	before(async () => {
		savedEnv = snapshotEnv();
		await purgeFixtureOrganizations(allOrgIds);
		await seedOrg({
			orgId: ORG_NO_SITE,
			orgName: "Клиника Без Домена",
			website: null,
			clinicId: CLINIC_NO_SITE,
			ownerId: OWNER_NO_SITE,
			doctorId: DOC_NO_SITE,
			serviceId: SRV_NO_SITE,
			slug: SLUG_NO_SITE,
		});
		await seedOrg({
			orgId: ORG_WITH_SITE,
			orgName: "Клиника С Доменом",
			website: `${REAL_SITE}/`,
			clinicId: CLINIC_WITH_SITE,
			ownerId: OWNER_WITH_SITE,
			doctorId: DOC_WITH_SITE,
			serviceId: SRV_WITH_SITE,
			slug: SLUG_WITH_SITE,
		});

		app = await createIdempotentTenantTestApp();
		await registerAggregatorsRouteEndpoints(app);
		await app.ready();
	});

	after(async () => {
		restoreEnv(savedEnv);
		for (const orgId of allOrgIds) invalidateYandexMedicineYmlCache(orgId);
		await app?.close();
		await withFixtureTenant(ORG_NO_SITE, (tx) =>
			tx.delete(publicRouteIndex).where(eq(publicRouteIndex.organizationId, ORG_NO_SITE)),
		);
		await withFixtureTenant(ORG_WITH_SITE, (tx) =>
			tx.delete(publicRouteIndex).where(eq(publicRouteIndex.organizationId, ORG_WITH_SITE)),
		);
		await purgeFixtureOrganizations(allOrgIds);
	});

	test("1. Spoofed Host & javascript proto fail closed in test/prod/unset modes and do NOT poison YML cache", async () => {
		for (const mode of ["test", "production", "staging", undefined] as const) {
			clearEnv();
			if (mode !== undefined) process.env.NODE_ENV = mode;
			invalidateYandexMedicineYmlCache(ORG_NO_SITE);

			const poisonedMiss = await app.inject({
				method: "GET",
				url: `/api/public/feeds/${SLUG_NO_SITE}/yandex-medicine.yml?refresh=1`,
				headers: {
					host: EVIL_HOST,
					"x-forwarded-proto": "javascript",
					"x-forwarded-host": EVIL_HOST,
				},
			});
			assert.equal(poisonedMiss.statusCode, 200, poisonedMiss.body);
			assert.equal(poisonedMiss.headers["x-dente-feed-cache"], "MISS");
			assert.equal(poisonedMiss.body.includes(EVIL_HOST), false, `mode=${String(mode)} leaked Host`);
			assert.equal(poisonedMiss.body.includes("javascript:"), false, `mode=${String(mode)} leaked proto`);
			assert.equal(poisonedMiss.body.includes("127.0.0.1:5173"), false, `mode=${String(mode)} leaked dev fallback`);
			assert.equal(poisonedMiss.body.includes("<url>"), false, `mode=${String(mode)} emitted unexpected <url>`);

			const cachedHit = await app.inject({
				method: "GET",
				url: `/api/public/feeds/${SLUG_NO_SITE}/yandex-medicine.yml`,
			});
			assert.equal(cachedHit.statusCode, 200);
			assert.equal(cachedHit.headers["x-dente-feed-cache"], "HIT");
			assert.equal(cachedHit.body.includes(EVIL_HOST), false);
			assert.equal(cachedHit.body.includes("javascript:"), false);
			assert.equal(cachedHit.body.includes("127.0.0.1:5173"), false);
			assert.equal(cachedHit.body.includes("<url>"), false);
		}
	});

	test("2. Org with configured website keeps real origin in YML and cache despite poisoned Host header", async () => {
		clearEnv();
		process.env.NODE_ENV = "production";
		invalidateYandexMedicineYmlCache(ORG_WITH_SITE);

		const missRes = await app.inject({
			method: "GET",
			url: `/api/public/feeds/${SLUG_WITH_SITE}/yandex-medicine.yml?refresh=1`,
			headers: {
				host: EVIL_HOST,
				"x-forwarded-proto": "javascript",
			},
		});
		assert.equal(missRes.statusCode, 200, missRes.body);
		assert.equal(missRes.headers["x-dente-feed-cache"], "MISS");
		assert.equal(missRes.body.includes(EVIL_HOST), false);
		assert.equal(missRes.body.includes("javascript:"), false);
		assert.ok(missRes.body.includes(`<url>${REAL_SITE}</url>`));
		assert.ok(missRes.body.includes(`<url>${REAL_SITE}/services/${SRV_WITH_SITE}</url>`));

		const hitRes = await app.inject({
			method: "GET",
			url: `/api/public/feeds/${SLUG_WITH_SITE}/yandex-medicine.yml`,
		});
		assert.equal(hitRes.statusCode, 200);
		assert.equal(hitRes.headers["x-dente-feed-cache"], "HIT");
		assert.ok(hitRes.body.includes(`<url>${REAL_SITE}</url>`));
		assert.equal(hitRes.body.includes(EVIL_HOST), false);
	});

	test("3. TRUST_PROXY & DENTE_ALLOWED_PUBLIC_ORIGINS enforce full-origin HTTPS match and reject scheme downgrade / untrusted proxy", async () => {
		clearEnv();
		process.env.NODE_ENV = "production";
		process.env.DENTE_ALLOWED_PUBLIC_ORIGINS = TRUSTED_ORIGIN;

		// A. TRUST_PROXY off -> X-Forwarded-Host ignored even if allowlisted
		invalidateYandexMedicineYmlCache(ORG_NO_SITE);
		const noProxyRes = await app.inject({
			method: "GET",
			url: `/api/public/feeds/${SLUG_NO_SITE}/yandex-medicine.yml?refresh=1`,
			headers: {
				host: EVIL_HOST,
				"x-forwarded-host": "trusted.clinic.example",
				"x-forwarded-proto": "https",
			},
		});
		assert.equal(noProxyRes.statusCode, 200);
		assert.equal(noProxyRes.body.includes("<url>"), false);
		assert.equal(noProxyRes.body.includes(EVIL_HOST), false);

		// B. TRUST_PROXY on + x-forwarded-proto: javascript -> downgraded to http != https allowlist -> rejected
		process.env.TRUST_PROXY = "1";
		invalidateYandexMedicineYmlCache(ORG_NO_SITE);
		const jsProtoRes = await app.inject({
			method: "GET",
			url: `/api/public/feeds/${SLUG_NO_SITE}/yandex-medicine.yml?refresh=1`,
			headers: {
				host: "internal:4100",
				"x-forwarded-host": "trusted.clinic.example",
				"x-forwarded-proto": "javascript",
			},
		});
		assert.equal(jsProtoRes.statusCode, 200);
		assert.equal(jsProtoRes.body.includes("javascript:"), false);
		assert.equal(jsProtoRes.body.includes("<url>"), false);

		// C. TRUST_PROXY on + untrusted x-forwarded-host -> rejected
		invalidateYandexMedicineYmlCache(ORG_NO_SITE);
		const spoofProxyRes = await app.inject({
			method: "GET",
			url: `/api/public/feeds/${SLUG_NO_SITE}/yandex-medicine.yml?refresh=1`,
			headers: {
				host: "internal:4100",
				"x-forwarded-host": EVIL_HOST,
				"x-forwarded-proto": "https",
			},
		});
		assert.equal(spoofProxyRes.statusCode, 200);
		assert.equal(spoofProxyRes.body.includes(EVIL_HOST), false);
		assert.equal(spoofProxyRes.body.includes("<url>"), false);

		// D. TRUST_PROXY on + exact trusted HTTPS origin -> accepted
		invalidateYandexMedicineYmlCache(ORG_NO_SITE);
		const trustedRes = await app.inject({
			method: "GET",
			url: `/api/public/feeds/${SLUG_NO_SITE}/yandex-medicine.yml?refresh=1`,
			headers: {
				host: "internal:4100",
				"x-forwarded-host": "trusted.clinic.example",
				"x-forwarded-proto": "https",
			},
		});
		assert.equal(trustedRes.statusCode, 200);
		assert.ok(trustedRes.body.includes(`<url>${TRUSTED_ORIGIN}</url>`));
		assert.ok(trustedRes.body.includes(`<url>${TRUSTED_ORIGIN}/services/${SRV_NO_SITE}</url>`));

		// E. Configured DENTE_PUBLIC_ORIGIN overrides spoofed Host header
		process.env.DENTE_PUBLIC_ORIGIN = OFFICIAL_ORIGIN;
		invalidateYandexMedicineYmlCache(ORG_NO_SITE);
		const officialRes = await app.inject({
			method: "GET",
			url: `/api/public/feeds/${SLUG_NO_SITE}/yandex-medicine.yml?refresh=1`,
			headers: {
				host: EVIL_HOST,
				"x-forwarded-proto": "javascript",
			},
		});
		assert.equal(officialRes.statusCode, 200);
		assert.ok(officialRes.body.includes(`<url>${OFFICIAL_ORIGIN}</url>`));
		assert.equal(officialRes.body.includes(EVIL_HOST), false);
		assert.equal(officialRes.body.includes("javascript:"), false);
	});

	test("4. FORCE RLS isolates organizations.website across tenants", async () => {
		const crossRows = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_NO_SITE,
				selectTables: ["organizations"],
			},
			(tx) =>
				tx
					.select({ website: organizations.website })
					.from(organizations)
					.where(eq(organizations.id, ORG_WITH_SITE)),
		);
		assert.equal(crossRows.length, 0);
	});
});
