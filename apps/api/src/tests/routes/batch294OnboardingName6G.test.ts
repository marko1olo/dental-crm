/**
 * batch294OnboardingName6G.test.ts
 *
 * Batch294 6G PG18 + FORCE RLS tests for apps/api/src/routes/onboarding/index.ts:
 * 1. GET /api/onboarding/status returns "" (never "Стоматологический кабинет") when org & clinic names are blank.
 * 2. POST /api/onboarding/complete rejects explicit blank/whitespace clinicName with 409 ClinicNameRequired
 *    without mutating organizations.name or clinics.name.
 * 3. POST /api/onboarding/complete with omitted clinicName preserves existing org/clinic names
 *    instead of overwriting them with "Стоматологический кабинет".
 * 4. POST /api/onboarding/complete with omitted clinicName on an unnamed org returns 409 ClinicNameRequired.
 * 5. POST /api/onboarding/complete with valid clinicName trims and persists to PG18 without affecting ORG_B.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx } from "../../db/rls.js";
import { clinics, organizations, users } from "../../db/schema.js";
import { registerOnboardingRoutes } from "../../routes/onboarding/index.js";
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
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch294OnboardingName6G";
const PHANTOM_CABINET = "Стоматологический кабинет";

const ORG_NAMED = fixtureUuid(NS, 1);
const ORG_BLANK = fixtureUuid(NS, 2);
const ORG_OTHER = fixtureUuid(NS, 3);
const OWNER_NAMED = fixtureUuid(NS, 11);
const OWNER_BLANK = fixtureUuid(NS, 12);
const CLINIC_NAMED = fixtureUuid(NS, 21);

function headersFor(clinicToken: string, staffToken: string, withIdem = false): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		...(withIdem ? { "idempotency-key": generateUuidV7() } : {}),
	};
}

describe("Batch294: Onboarding zero phantom clinic name & 409 guard (PG18 + FORCE RLS)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let clinicTokenNamed = "";
	let staffTokenNamed = "";
	let clinicTokenBlank = "";
	let staffTokenBlank = "";
	const prevPersistence = process.env.DENTE_STATE_PERSISTENCE;

	before(async () => {
		process.env.DENTE_STATE_PERSISTENCE = "database";
		await purgeFixtureOrganizations([ORG_NAMED, ORG_BLANK, ORG_OTHER]);

		await withFixtureTenant(ORG_NAMED, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_NAMED,
					name: "ООО «Восток-Дент»",
					clinicMode: "small_clinic",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "ООО «Восток-Дент»",
						clinicMode: "small_clinic",
						workspaceFeatureFlags: {},
						clinicSchedule: {},
					},
				});
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_NAMED,
					organizationId: ORG_NAMED,
					name: "Филиал Восток",
					timezone: "Europe/Moscow",
				})
				.onConflictDoUpdate({
					target: clinics.id,
					set: {
						name: "Филиал Восток",
						timezone: "Europe/Moscow",
					},
				});
			await tx
				.insert(users)
				.values({
					id: OWNER_NAMED,
					organizationId: ORG_NAMED,
					fullName: "Владелец B294",
					role: "owner",
					isActive: true,
				})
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
					set: {
						name: "   ",
						clinicMode: "solo_doctor",
						workspaceFeatureFlags: {},
						clinicSchedule: {},
					},
				});
			await tx
				.insert(users)
				.values({
					id: OWNER_BLANK,
					organizationId: ORG_BLANK,
					fullName: "Владелец Пустой B294",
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
					name: "ООО «Соседняя Клиника»",
					clinicMode: "solo_doctor",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "ООО «Соседняя Клиника»",
						clinicMode: "solo_doctor",
					},
				});
		});

		staffTokenNamed = (
			await issueStaffSession({
				organizationId: ORG_NAMED,
				user: { id: OWNER_NAMED, fullName: "Владелец B294", role: "owner" },
			})
		).staffToken;
		clinicTokenNamed = signToken({ organizationId: ORG_NAMED }, authTokenSecret(), 3600);

		staffTokenBlank = (
			await issueStaffSession({
				organizationId: ORG_BLANK,
				user: { id: OWNER_BLANK, fullName: "Владелец Пустой B294", role: "owner" },
			})
		).staffToken;
		clinicTokenBlank = signToken({ organizationId: ORG_BLANK }, authTokenSecret(), 3600);

		app = await createIdempotentTenantTestApp();
		await registerOnboardingRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_NAMED, ORG_NAMED);
		invalidateStaffSessionCache(OWNER_BLANK, ORG_BLANK);
		await app?.close();
		await purgeFixtureOrganizations([ORG_NAMED, ORG_BLANK, ORG_OTHER]);
		if (prevPersistence === undefined) delete process.env.DENTE_STATE_PERSISTENCE;
		else process.env.DENTE_STATE_PERSISTENCE = prevPersistence;
	});

	test("1. GET /api/onboarding/status returns empty clinicName instead of phantom when org & clinic names are blank", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/onboarding/status",
			headers: headersFor(clinicTokenBlank, staffTokenBlank),
		});
		assert.equal(res.statusCode, 200, res.body);
		assert.equal(res.json().clinicName, "");
		assert.equal(String(res.json().clinicName).includes(PHANTOM_CABINET), false);
	});

	test("2. POST /api/onboarding/complete rejects explicit blank/whitespace clinicName with 409 ClinicNameRequired", async () => {
		for (const badName of ["", "   "]) {
			const res = await app.inject({
				method: "POST",
				url: "/api/onboarding/complete",
				headers: headersFor(clinicTokenNamed, staffTokenNamed, true),
				payload: { profile: { clinicName: badName }, preset: "small_clinic" },
			});
			assert.equal(res.statusCode, 409, res.body);
			assert.equal(res.json().error, "ClinicNameRequired");
			assert.equal(res.json().reason, "clinic_name_required");
		}

		const unchanged = await withTenantReadCtx(ORG_NAMED, async (tx) => {
			const [org] = await tx
				.select({ name: organizations.name })
				.from(organizations)
				.where(eq(organizations.id, ORG_NAMED));
			const [clinic] = await tx
				.select({ name: clinics.name })
				.from(clinics)
				.where(eq(clinics.id, CLINIC_NAMED));
			return { orgName: org?.name, clinicName: clinic?.name };
		});
		assert.deepEqual(unchanged, {
			orgName: "ООО «Восток-Дент»",
			clinicName: "Филиал Восток",
		});
	});

	test("3. POST /api/onboarding/complete with omitted clinicName preserves existing names on named org and returns 409 on blank org", async () => {
		const keepRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/complete",
			headers: headersFor(clinicTokenNamed, staffTokenNamed, true),
			payload: { preset: "small_clinic" },
		});
		assert.equal(keepRes.statusCode, 200, keepRes.body);
		assert.equal(keepRes.json().clinicName, "Филиал Восток");

		const preserved = await withTenantReadCtx(ORG_NAMED, async (tx) => {
			const [org] = await tx
				.select({ name: organizations.name })
				.from(organizations)
				.where(eq(organizations.id, ORG_NAMED));
			const [clinic] = await tx
				.select({ name: clinics.name })
				.from(clinics)
				.where(eq(clinics.id, CLINIC_NAMED));
			return { orgName: org?.name, clinicName: clinic?.name };
		});
		assert.deepEqual(preserved, {
			orgName: "ООО «Восток-Дент»",
			clinicName: "Филиал Восток",
		});

		const blankRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/complete",
			headers: headersFor(clinicTokenBlank, staffTokenBlank, true),
			payload: { preset: "solo_doctor" },
		});
		assert.equal(blankRes.statusCode, 409, blankRes.body);
		assert.equal(blankRes.json().error, "ClinicNameRequired");
		const [blankOrgAfter] = await withTenantReadCtx(ORG_BLANK, (tx) =>
			tx.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, ORG_BLANK)),
		);
		assert.equal(blankOrgAfter?.name.includes(PHANTOM_CABINET), false);
	});

	test("4. POST /api/onboarding/complete trims valid explicit clinicName and isolates foreign org", async () => {
		const okRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/complete",
			headers: headersFor(clinicTokenNamed, staffTokenNamed, true),
			payload: {
				profile: { clinicName: "  Клиника Северная  " },
				preset: "small_clinic",
			},
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		assert.equal(okRes.json().clinicName, "Клиника Северная");

		const updated = await withTenantReadCtx(ORG_NAMED, async (tx) => {
			const [org] = await tx
				.select({ name: organizations.name })
				.from(organizations)
				.where(eq(organizations.id, ORG_NAMED));
			const [clinic] = await tx
				.select({ name: clinics.name })
				.from(clinics)
				.where(eq(clinics.id, CLINIC_NAMED));
			return { orgName: org?.name, clinicName: clinic?.name };
		});
		assert.deepEqual(updated, {
			orgName: "Клиника Северная",
			clinicName: "Клиника Северная",
		});

		const [otherOrg] = await withTenantReadCtx(ORG_OTHER, (tx) =>
			tx.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, ORG_OTHER)),
		);
		assert.equal(otherOrg?.name, "ООО «Соседняя Клиника»");
	});
});
