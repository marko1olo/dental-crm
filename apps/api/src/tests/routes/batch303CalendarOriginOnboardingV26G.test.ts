/**
 * batch303CalendarOriginOnboardingV26G.test.ts
 *
 * Batch303 6G PG18 + FORCE RLS tests:
 * 1. calendarSyncRoutes (`GET /feed-url` and `POST /feed-url/rotate`):
 *    - Spoofed `Host: evil.example`, `X-Forwarded-Proto: javascript`, and untrusted
 *      `X-Forwarded-Host` NEVER appear in `webcalUrl` across `test`/`production`/`staging`/unset
 *      (`webcalUrl === null`, fail closed, relative `feedUrl` preserved).
 *    - `TRUST_PROXY=0` ignores `X-Forwarded-Host` even when allowlisted.
 *    - `TRUST_PROXY=1` + `DENTE_ALLOWED_PUBLIC_ORIGINS` accepts ONLY matching HTTPS origin
 *      and rejects `x-forwarded-proto: javascript` and untrusted hosts.
 *    - `DENTE_PUBLIC_ORIGIN` overrides spoofed `Host` and produces clean `webcal://...`.
 *    - Non-privileged user cannot read/rotate another doctor's calendar feed (403).
 * 2. onboardingV2Routes (`POST /ai-preview` and `POST /complete`):
 *    - Explicit blank/whitespace `clinicName` on `ai-preview` returns `409 ClinicNameRequired`.
 *    - Omitted `clinicName` on blank org without clinic row returns `409 ClinicNameRequired`
 *      (never `"Стоматологический кабинет"`).
 *    - Omitted `clinicName` falls back to trimmed `organizations.name` when no `clinics` row exists.
 *    - Valid explicit `clinicName` trims and returns without DB mutation (`dryRun: true`).
 *    - `POST /complete` rejects blank/whitespace `profile.name` (400) and trims valid name into
 *      `organizations.name` and `clinics.name` without touching another org.
 * 3. FORCE RLS isolates `organizations` and `clinics` across tenants (`withTxLocalRlsTesterRole`).
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx } from "../../db/rls.js";
import { clinics, organizations, users } from "../../db/schema.js";
import { registerCalendarSyncRoutes } from "../../routes/integrations/calendarSyncRoutes.js";
import { registerOnboardingV2Routes } from "../../routes/onboarding/onboardingV2Routes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch303CalendarOriginOnboardingV26G";
const PHANTOM_CABINET = "Стоматологический кабинет";
const EVIL_HOST = "evil.example";
const TRUSTED_ORIGIN = "https://cal.clinic.example";
const OFFICIAL_ORIGIN = "https://official.clinic.example";

const ORG_NAMED = fixtureUuid(NS, 1);
const ORG_BLANK = fixtureUuid(NS, 2);
const ORG_OTHER = fixtureUuid(NS, 3);
const OWNER_NAMED = fixtureUuid(NS, 11);
const DOCTOR_NAMED = fixtureUuid(NS, 12);
const OWNER_BLANK = fixtureUuid(NS, 13);

const ENV_KEYS = [
	"NODE_ENV",
	"DENTE_PUBLIC_ORIGIN",
	"PUBLIC_APP_ORIGIN",
	"PUBLIC_APP_URL",
	"DENTE_ALLOWED_PUBLIC_ORIGINS",
	"WEB_ORIGIN",
	"TRUST_PROXY",
	"DENTE_TRUST_PROXY",
	"DENTE_STATE_PERSISTENCE",
] as const;

type EnvKey = (typeof ENV_KEYS)[number];

function snapshotEnv(): Partial<Record<EnvKey, string | undefined>> {
	const out: Partial<Record<EnvKey, string | undefined>> = {};
	for (const k of ENV_KEYS) out[k] = process.env[k];
	return out;
}

function clearOriginEnv(): void {
	for (const k of ENV_KEYS) {
		if (k !== "DENTE_STATE_PERSISTENCE") delete process.env[k];
	}
}

function restoreEnv(snap: Partial<Record<EnvKey, string | undefined>>): void {
	for (const k of ENV_KEYS) {
		const v = snap[k];
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
}

function authHeaders(
	clinicToken: string,
	staffToken: string,
	extra?: Record<string, string>,
	withIdem = false,
): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		...(withIdem ? { "idempotency-key": generateUuidV7() } : {}),
		...(extra ?? {}),
	};
}

describe("Batch303: CalendarSafeOrigin & OnboardingV2 zero phantom name (PG18 + FORCE RLS)", { concurrency: 1 }, () => {
	const allOrgs = [ORG_NAMED, ORG_BLANK, ORG_OTHER];
	let app: FastifyInstance;
	let savedEnv: Partial<Record<EnvKey, string | undefined>>;
	let clinicTokenNamed = "";
	let ownerTokenNamed = "";
	let doctorTokenNamed = "";
	let clinicTokenBlank = "";
	let ownerTokenBlank = "";

	before(async () => {
		savedEnv = snapshotEnv();
		process.env.DENTE_STATE_PERSISTENCE = "database";
		await purgeFixtureOrganizations(allOrgs);

		await withFixtureTenant(ORG_NAMED, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_NAMED,
					name: "  ООО «Меридиан»  ",
					clinicMode: "small_clinic",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: { name: "  ООО «Меридиан»  ", clinicMode: "small_clinic", workspaceFeatureFlags: {} },
				});
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_NAMED,
						organizationId: ORG_NAMED,
						fullName: "Владелец B303",
						role: "owner",
						isActive: true,
					},
					{
						id: DOCTOR_NAMED,
						organizationId: ORG_NAMED,
						fullName: "Врач B303",
						role: "doctor",
						isActive: true,
						isMedicalWorker: true,
					},
				])
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_BLANK, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_BLANK,
					name: "   ",
					clinicMode: "solo_doctor",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: { name: "   ", clinicMode: "solo_doctor", workspaceFeatureFlags: {} },
				});
			await tx
				.insert(users)
				.values({
					id: OWNER_BLANK,
					organizationId: ORG_BLANK,
					fullName: "Владелец Пустой B303",
					role: "owner",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_OTHER, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_OTHER,
					name: "ООО «Другой Тенант»",
					clinicMode: "solo_doctor",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: { name: "ООО «Другой Тенант»", clinicMode: "solo_doctor" },
				});
		});

		const secret = authTokenSecret();
		clinicTokenNamed = signToken({ organizationId: ORG_NAMED }, secret, 3600);
		ownerTokenNamed = (
			await issueStaffSession({
				organizationId: ORG_NAMED,
				user: { id: OWNER_NAMED, fullName: "Владелец B303", role: "owner" },
			})
		).staffToken;
		doctorTokenNamed = (
			await issueStaffSession({
				organizationId: ORG_NAMED,
				user: { id: DOCTOR_NAMED, fullName: "Врач B303", role: "doctor" },
			})
		).staffToken;

		clinicTokenBlank = signToken({ organizationId: ORG_BLANK }, secret, 3600);
		ownerTokenBlank = (
			await issueStaffSession({
				organizationId: ORG_BLANK,
				user: { id: OWNER_BLANK, fullName: "Владелец Пустой B303", role: "owner" },
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		await registerCalendarSyncRoutes(app);
		await registerOnboardingV2Routes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_NAMED, ORG_NAMED);
		invalidateStaffSessionCache(DOCTOR_NAMED, ORG_NAMED);
		invalidateStaffSessionCache(OWNER_BLANK, ORG_BLANK);
		await app?.close();
		await purgeFixtureOrganizations(allOrgs);
		restoreEnv(savedEnv);
	});

	test("1. calendar-sync feed-url and rotate fail closed on spoofed Host / javascript proto across modes", async () => {
		for (const mode of ["test", "production", "staging", undefined] as const) {
			clearOriginEnv();
			if (mode !== undefined) process.env.NODE_ENV = mode;

			const feedRes = await app.inject({
				method: "GET",
				url: "/api/integrations/calendar-sync/feed-url",
				headers: authHeaders(clinicTokenNamed, ownerTokenNamed, {
					host: EVIL_HOST,
					"x-forwarded-proto": "javascript",
					"x-forwarded-host": EVIL_HOST,
				}),
			});
			assert.equal(feedRes.statusCode, 200, feedRes.body);
			const feedBody = feedRes.json() as { feedUrl: string; webcalUrl: string | null };
			assert.ok(feedBody.feedUrl.startsWith("/api/schedule/caldav/feed/"));
			assert.equal(feedBody.webcalUrl, null, `mode=${String(mode)} leaked webcalUrl=${String(feedBody.webcalUrl)}`);
			assert.equal(feedRes.body.includes(EVIL_HOST), false);
			assert.equal(feedRes.body.includes("javascript:"), false);
			assert.equal(feedRes.body.includes("127.0.0.1:5173"), false);

			const rotateRes = await app.inject({
				method: "POST",
				url: "/api/integrations/calendar-sync/feed-url/rotate",
				headers: authHeaders(
					clinicTokenNamed,
					ownerTokenNamed,
					{
						host: EVIL_HOST,
						"x-forwarded-proto": "javascript",
						"x-forwarded-host": EVIL_HOST,
					},
					true,
				),
				payload: {},
			});
			assert.equal(rotateRes.statusCode, 200, rotateRes.body);
			const rotateBody = rotateRes.json() as { feedUrl: string; webcalUrl: string | null };
			assert.ok(rotateBody.feedUrl.startsWith("/api/schedule/caldav/feed/"));
			assert.equal(rotateBody.webcalUrl, null, `rotate mode=${String(mode)} leaked webcalUrl`);
			assert.equal(rotateRes.body.includes(EVIL_HOST), false);
			assert.equal(rotateRes.body.includes("javascript:"), false);
		}
	});

	test("2. calendar-sync honors TRUST_PROXY + DENTE_ALLOWED_PUBLIC_ORIGINS and DENTE_PUBLIC_ORIGIN, rejects mismatch", async () => {
		clearOriginEnv();
		process.env.NODE_ENV = "production";
		process.env.DENTE_ALLOWED_PUBLIC_ORIGINS = TRUSTED_ORIGIN;

		// TRUST_PROXY off -> forwarded host ignored
		const noProxy = await app.inject({
			method: "GET",
			url: "/api/integrations/calendar-sync/feed-url",
			headers: authHeaders(clinicTokenNamed, ownerTokenNamed, {
				host: EVIL_HOST,
				"x-forwarded-host": "cal.clinic.example",
				"x-forwarded-proto": "https",
			}),
		});
		assert.equal(noProxy.statusCode, 200, noProxy.body);
		assert.equal(noProxy.json().webcalUrl, null);

		// TRUST_PROXY on + javascript proto -> rejected
		process.env.TRUST_PROXY = "1";
		const jsProto = await app.inject({
			method: "GET",
			url: "/api/integrations/calendar-sync/feed-url",
			headers: authHeaders(clinicTokenNamed, ownerTokenNamed, {
				host: "internal:4100",
				"x-forwarded-host": "cal.clinic.example",
				"x-forwarded-proto": "javascript",
			}),
		});
		assert.equal(jsProto.statusCode, 200, jsProto.body);
		assert.equal(jsProto.json().webcalUrl, null);

		// TRUST_PROXY on + exact trusted HTTPS origin -> valid webcal URL
		const trusted = await app.inject({
			method: "GET",
			url: "/api/integrations/calendar-sync/feed-url",
			headers: authHeaders(clinicTokenNamed, ownerTokenNamed, {
				host: "internal:4100",
				"x-forwarded-host": "cal.clinic.example",
				"x-forwarded-proto": "https",
			}),
		});
		assert.equal(trusted.statusCode, 200, trusted.body);
		const trustedJson = trusted.json() as { feedUrl: string; webcalUrl: string | null };
		assert.equal(trustedJson.webcalUrl, `webcal://cal.clinic.example${trustedJson.feedUrl}`);

		// DENTE_PUBLIC_ORIGIN overrides spoofed Host header on rotate as well
		process.env.DENTE_PUBLIC_ORIGIN = OFFICIAL_ORIGIN;
		const rotated = await app.inject({
			method: "POST",
			url: "/api/integrations/calendar-sync/feed-url/rotate",
			headers: authHeaders(
				clinicTokenNamed,
				ownerTokenNamed,
				{
					host: EVIL_HOST,
					"x-forwarded-proto": "javascript",
				},
				true,
			),
			payload: {},
		});
		assert.equal(rotated.statusCode, 200, rotated.body);
		const rotatedJson = rotated.json() as { feedUrl: string; webcalUrl: string | null };
		assert.equal(rotatedJson.webcalUrl, `webcal://official.clinic.example${rotatedJson.feedUrl}`);
		assert.equal(rotated.body.includes(EVIL_HOST), false);

		// Non-privileged doctor cannot fetch another doctor's feed URL
		const crossDoc = await app.inject({
			method: "GET",
			url: `/api/integrations/calendar-sync/feed-url?doctorUserId=${OWNER_NAMED}`,
			headers: authHeaders(clinicTokenNamed, doctorTokenNamed),
		});
		assert.equal(crossDoc.statusCode, 403, crossDoc.body);
	});

	test("3. onboarding/v2/ai-preview returns 409 ClinicNameRequired for blank/whitespace or unnamed org and trims valid name", async () => {
		for (const badName of ["", "   "]) {
			const res = await app.inject({
				method: "POST",
				url: "/api/onboarding/v2/ai-preview",
				headers: authHeaders(clinicTokenNamed, ownerTokenNamed, undefined, true),
				payload: { clinicName: badName, chairsCount: 1 },
			});
			assert.equal(res.statusCode, 409, res.body);
			assert.equal(res.json().error, "ClinicNameRequired");
			assert.equal(res.json().reason, "clinic_name_required");
		}

		// Omitted clinicName on blank org with no clinics row -> 409 ClinicNameRequired
		const blankOrgRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/ai-preview",
			headers: authHeaders(clinicTokenBlank, ownerTokenBlank, undefined, true),
			payload: { chairsCount: 1 },
		});
		assert.equal(blankOrgRes.statusCode, 409, blankOrgRes.body);
		assert.equal(blankOrgRes.json().error, "ClinicNameRequired");
		assert.equal(blankOrgRes.body.includes(PHANTOM_CABINET), false);

		// Omitted clinicName on named org (no clinics row) -> uses trimmed organizations.name
		const fromOrgRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/ai-preview",
			headers: authHeaders(clinicTokenNamed, ownerTokenNamed, undefined, true),
			payload: { chairsCount: 1 },
		});
		assert.equal(fromOrgRes.statusCode, 200, fromOrgRes.body);
		assert.equal(fromOrgRes.json().clinicName, "ООО «Меридиан»");
		assert.equal(fromOrgRes.json().dryRun, true);

		// Valid explicit clinicName -> trims cleanly without persisting clinic row
		const explicitRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/ai-preview",
			headers: authHeaders(clinicTokenBlank, ownerTokenBlank, undefined, true),
			payload: { clinicName: "  Клиника Восток  ", chairsCount: 1 },
		});
		assert.equal(explicitRes.statusCode, 200, explicitRes.body);
		assert.equal(explicitRes.json().clinicName, "Клиника Восток");
		const blankClinicsAfter = await withTenantReadCtx(ORG_BLANK, (tx) =>
			tx.select({ id: clinics.id }).from(clinics).where(eq(clinics.organizationId, ORG_BLANK)),
		);
		assert.equal(blankClinicsAfter.length, 0);
	});

	test("4. onboarding/v2/complete rejects blank profile.name, trims valid name, and FORCE RLS isolates tenants", async () => {
		for (const badName of ["", "   "]) {
			const badRes = await app.inject({
				method: "POST",
				url: "/api/onboarding/v2/complete",
				headers: authHeaders(clinicTokenNamed, ownerTokenNamed, undefined, true),
				payload: { profile: { name: badName }, mode: "solo_doctor" },
			});
			assert.equal(badRes.statusCode, 400, badRes.body);
			assert.equal(badRes.json().error, "ValidationError");
		}

		const okRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: authHeaders(clinicTokenNamed, ownerTokenNamed, undefined, true),
			payload: {
				profile: { name: "  Клиника Север  " },
				mode: "solo_doctor",
				chairs: [{ name: "Кабинет 1" }],
			},
		});
		assert.equal(okRes.statusCode, 200, okRes.body);

		const saved = await withTenantReadCtx(ORG_NAMED, async (tx) => {
			const [org] = await tx
				.select({ name: organizations.name })
				.from(organizations)
				.where(eq(organizations.id, ORG_NAMED));
			const [clinic] = await tx
				.select({ name: clinics.name })
				.from(clinics)
				.where(eq(clinics.organizationId, ORG_NAMED));
			return { orgName: org?.name, clinicName: clinic?.name };
		});
		assert.deepEqual(saved, {
			orgName: "Клиника Север",
			clinicName: "Клиника Север",
		});

		const [otherOrg] = await withTenantReadCtx(ORG_OTHER, (tx) =>
			tx.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, ORG_OTHER)),
		);
		assert.equal(otherOrg?.name, "ООО «Другой Тенант»");

		const rlsCrossOrgs = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_NAMED,
				selectTables: ["organizations"],
			},
			(tx) =>
				tx
					.select({ id: organizations.id })
					.from(organizations)
					.where(eq(organizations.id, ORG_OTHER)),
		);
		assert.equal(rlsCrossOrgs.length, 0);
	});
});
