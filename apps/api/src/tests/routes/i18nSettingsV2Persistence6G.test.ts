import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { clinics, organizations, users } from "../../db/schema.js";
import { registerSettingsV2Routes } from "../../routes/settingsV2/index.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	applySettingsBatchUpdate,
	SettingsEngineValidationError,
} from "../../services/settings/clinicSettingsEngine.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "i18nSettingsV2Persistence6G";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_1_ID = fixtureUuid(NS, 11);
const CLINIC_2_ID = fixtureUuid(NS, 12);
const OWNER_ID = fixtureUuid(NS, 21);
const DOCTOR_ID = fixtureUuid(NS, 22);
const SESSION_OWNER_ID = fixtureUuid(NS, 31);
const SESSION_DOCTOR_ID = fixtureUuid(NS, 32);

const resolvedResponseSchema = z.object({
	ok: z.literal(true),
	resolved: z.record(
		z.string(),
		z.object({
			key: z.string(),
			value: z.unknown(),
			effectiveScope: z.enum(["org", "branch", "workstation", "user", "default"]),
		}),
	),
});

function bearerHeaders(token: string, idempotencyKey?: string): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

describe("ROT-060 / I2-0: PG18 SettingsV2 localization persistence, DDL 0343 mirror & staff RBAC", () => {
	let app: FastifyInstance;
	let ownerToken = "";
	let doctorToken = "";

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		app = await createIdempotentTenantTestApp();
		registerSettingsV2Routes(app);
		await app.ready();

		await purgeFixtureOrganizations([ORG_ID]);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Тест Локализации",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values([
				{
					id: CLINIC_1_ID,
					organizationId: ORG_ID,
					name: "Филиал Алматы",
					timezone: "Asia/Almaty",
				},
				{
					id: CLINIC_2_ID,
					organizationId: ORG_ID,
					name: "Филиал Дубай",
					timezone: "Asia/Dubai",
				},
			]);
			await tx.insert(users).values([
				{
					id: OWNER_ID,
					organizationId: ORG_ID,
					email: "owner@i18n6g.local",
					fullName: "Владелец Клиники",
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					email: "doctor@i18n6g.local",
					fullName: "Врач Терапевт",
					role: "doctor",
					isActive: true,
				},
			]);
		});

		const ownerSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: OWNER_ID, fullName: "Владелец Клиники", role: "owner" },
			sessionId: SESSION_OWNER_ID,
		});
		const doctorSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: DOCTOR_ID, fullName: "Врач Терапевт", role: "doctor" },
			sessionId: SESSION_DOCTOR_ID,
		});
		ownerToken = ownerSession.staffToken;
		doctorToken = doctorSession.staffToken;
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. Owner saves KZ/KZT/kk-KZ at org scope -> persists in clinic_settings_v2 and mirrors DDL 0343 organizations columns", async () => {
		const saveRes = await app.inject({
			method: "PUT",
			url: "/api/settings/v2/batch",
			headers: bearerHeaders(ownerToken, crypto.randomUUID()),
			payload: {
				items: [
					{ scopeType: "org", key: "clinic.localization.country_code", value: "KZ" },
					{ scopeType: "org", key: "clinic.localization.default_locale", value: "kk-KZ" },
					{ scopeType: "org", key: "clinic.localization.currency_code", value: "KZT" },
					{ scopeType: "org", key: "clinic.localization.tooth_notation", value: "universal" },
				],
				changeSource: "ui",
			},
		});
		assert.equal(saveRes.statusCode, 200, `Expected 200, got ${saveRes.statusCode}: ${saveRes.body}`);

		const [orgRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({
					countryCode: organizations.countryCode,
					defaultLocale: organizations.defaultLocale,
					currencyCode: organizations.currencyCode,
				})
				.from(organizations)
				.where(eq(organizations.id, ORG_ID))
				.limit(1),
		);
		assert.ok(orgRow);
		assert.equal(orgRow.countryCode, "KZ");
		assert.equal(orgRow.defaultLocale, "kk-KZ");
		assert.equal(orgRow.currencyCode, "KZT");
	});

	test("2. Owner saves non-CIS global country AE/AED/ar-AE without DDL 0343 CHECK constraint failure and branch overrides resolve cleanly", async () => {
		const saveGlobalRes = await app.inject({
			method: "PUT",
			url: "/api/settings/v2/batch",
			headers: bearerHeaders(ownerToken, crypto.randomUUID()),
			payload: {
				items: [
					{ scopeType: "org", key: "clinic.localization.country_code", value: "AE" },
					{ scopeType: "org", key: "clinic.localization.default_locale", value: "ar-AE" },
					{ scopeType: "org", key: "clinic.localization.currency_code", value: "AED" },
					{
						scopeType: "branch",
						scopeId: CLINIC_1_ID,
						key: "clinic.localization.default_locale",
						value: "kk-KZ",
					},
				],
				changeSource: "ui",
			},
		});
		assert.equal(
			saveGlobalRes.statusCode,
			200,
			`Global non-CIS country must succeed without 23514 check violation: ${saveGlobalRes.body}`,
		);

		const resBranch2 = await app.inject({
			method: "GET",
			url: `/api/settings/v2/resolved?branchId=${CLINIC_2_ID}&keys=clinic.localization.country_code,clinic.localization.default_locale,clinic.localization.currency_code`,
			headers: bearerHeaders(ownerToken),
		});
		assert.equal(resBranch2.statusCode, 200);
		const parsed2 = resolvedResponseSchema.parse(resBranch2.json());
		assert.equal(parsed2.resolved["clinic.localization.country_code"]?.value, "AE");
		assert.equal(parsed2.resolved["clinic.localization.default_locale"]?.value, "ar-AE");
		assert.equal(parsed2.resolved["clinic.localization.currency_code"]?.value, "AED");

		const resBranch1 = await app.inject({
			method: "GET",
			url: `/api/settings/v2/resolved?branchId=${CLINIC_1_ID}&keys=clinic.localization.default_locale`,
			headers: bearerHeaders(ownerToken),
		});
		assert.equal(resBranch1.statusCode, 200);
		const parsed1 = resolvedResponseSchema.parse(resBranch1.json());
		assert.equal(parsed1.resolved["clinic.localization.default_locale"]?.value, "kk-KZ");
		assert.equal(parsed1.resolved["clinic.localization.default_locale"]?.effectiveScope, "branch");
	});

	test("3. Doctor can save personal user-scoped locale/notation (200) but gets 403 when trying to mutate org country_code", async () => {
		const selfSaveRes = await app.inject({
			method: "PUT",
			url: "/api/settings/v2/batch",
			headers: bearerHeaders(doctorToken, crypto.randomUUID()),
			payload: {
				items: [
					{ scopeType: "user", key: "profile.localization.preferred_locale", value: "en-US" },
					{ scopeType: "user", key: "clinic.localization.tooth_notation", value: "palmer" },
				],
				changeSource: "ui",
			},
		});
		assert.equal(
			selfSaveRes.statusCode,
			200,
			`Doctor must be allowed to save personal UI language: ${selfSaveRes.body}`,
		);

		const doctorResolved = await app.inject({
			method: "GET",
			url: "/api/settings/v2/resolved?keys=profile.localization.preferred_locale,clinic.localization.tooth_notation,clinic.localization.default_locale",
			headers: bearerHeaders(doctorToken),
		});
		assert.equal(doctorResolved.statusCode, 200);
		const parsedDoc = resolvedResponseSchema.parse(doctorResolved.json());
		assert.equal(parsedDoc.resolved["profile.localization.preferred_locale"]?.value, "en-US");
		assert.equal(parsedDoc.resolved["profile.localization.preferred_locale"]?.effectiveScope, "user");
		assert.equal(parsedDoc.resolved["clinic.localization.tooth_notation"]?.value, "palmer");
		assert.equal(parsedDoc.resolved["clinic.localization.default_locale"]?.value, "ar-AE");

		// Forbidden: doctor cannot overwrite org-wide country_code
		const forbiddenRes = await app.inject({
			method: "PUT",
			url: "/api/settings/v2/batch",
			headers: bearerHeaders(doctorToken, crypto.randomUUID()),
			payload: {
				items: [{ scopeType: "org", key: "clinic.localization.country_code", value: "US" }],
				changeSource: "ui",
			},
		});
		assert.equal(forbiddenRes.statusCode, 403);
	});

	test("4. Post-DDL-0357/0358 ISO mirroring accepts ES/EUR, DE/EUR, AE/AED, US/USD, JP/JPY, KWD/BHD/OMR and rejects invalid codes safely", async () => {
		const validCases: ReadonlyArray<{
			countryCode: string;
			currencyCode: string;
			locale: string;
			expectedMinorDigits: number;
			expectedDisplayDigits: number;
		}> = [
			{ countryCode: "ES", currencyCode: "EUR", locale: "es-ES", expectedMinorDigits: 2, expectedDisplayDigits: 2 },
			{ countryCode: "DE", currencyCode: "EUR", locale: "de-DE", expectedMinorDigits: 2, expectedDisplayDigits: 2 },
			{ countryCode: "AE", currencyCode: "AED", locale: "ar-AE", expectedMinorDigits: 2, expectedDisplayDigits: 2 },
			{ countryCode: "US", currencyCode: "USD", locale: "en-US", expectedMinorDigits: 2, expectedDisplayDigits: 2 },
			{ countryCode: "JP", currencyCode: "JPY", locale: "ja-JP", expectedMinorDigits: 0, expectedDisplayDigits: 0 },
		];

		for (const tc of validCases) {
			const res = await app.inject({
				method: "PUT",
				url: "/api/settings/v2/batch",
				headers: bearerHeaders(ownerToken, crypto.randomUUID()),
				payload: {
					items: [
						{ scopeType: "org", key: "clinic.localization.country_code", value: tc.countryCode },
						{ scopeType: "org", key: "clinic.localization.default_locale", value: tc.locale },
						{ scopeType: "org", key: "clinic.localization.currency_code", value: tc.currencyCode },
					],
					changeSource: "ui",
				},
			});
			assert.equal(res.statusCode, 200, `Expected 200 for ${tc.countryCode}/${tc.currencyCode}: ${res.body}`);

			const [orgRow] = await withTenantReadCtx(ORG_ID, (tx) =>
				tx
					.select({
						countryCode: organizations.countryCode,
						currencyCode: organizations.currencyCode,
						minorUnitDigits: organizations.minorUnitDigits,
						displayFractionDigits: organizations.displayFractionDigits,
					})
					.from(organizations)
					.where(eq(organizations.id, ORG_ID))
					.limit(1),
			);
			assert.ok(orgRow);
			assert.equal(orgRow.countryCode, tc.countryCode);
			assert.equal(orgRow.currencyCode, tc.currencyCode);
			assert.equal(orgRow.minorUnitDigits, tc.expectedMinorDigits);
			assert.equal(orgRow.displayFractionDigits, tc.expectedDisplayDigits);
		}

		// Post-DDL-0358 + COUNTRY_CODES KW/BH/OM: 3-decimal GCC countries & currencies persist end-to-end
		for (const [countryCode, currencyCode, locale] of [
			["KW", "KWD", "ar-KW"],
			["BH", "BHD", "ar-BH"],
			["OM", "OMR", "ar-OM"],
		] as const) {
			const res = await app.inject({
				method: "PUT",
				url: "/api/settings/v2/batch",
				headers: bearerHeaders(ownerToken, crypto.randomUUID()),
				payload: {
					items: [
						{ scopeType: "org", key: "clinic.localization.country_code", value: countryCode },
						{ scopeType: "org", key: "clinic.localization.default_locale", value: locale },
						{ scopeType: "org", key: "clinic.localization.currency_code", value: currencyCode },
					],
					changeSource: "ui",
				},
			});
			assert.equal(res.statusCode, 200, `Expected 200 for ${countryCode}/${currencyCode}: ${res.body}`);
			const [orgRow] = await withTenantReadCtx(ORG_ID, (tx) =>
				tx
					.select({
						countryCode: organizations.countryCode,
						defaultLocale: organizations.defaultLocale,
						currencyCode: organizations.currencyCode,
						minorUnitDigits: organizations.minorUnitDigits,
						displayFractionDigits: organizations.displayFractionDigits,
					})
					.from(organizations)
					.where(eq(organizations.id, ORG_ID))
					.limit(1),
			);
			assert.equal(orgRow?.countryCode, countryCode);
			assert.equal(orgRow?.defaultLocale, locale);
			assert.equal(orgRow?.currencyCode, currencyCode);
			assert.equal(orgRow?.minorUnitDigits, 3);
			assert.equal(orgRow?.displayFractionDigits, 3);
		}

		// KZT preserves CIS displayFractionDigits = 0 (must not flip to 2 via CURRENCY_SPECS)
		await applySettingsBatchUpdate({
			organizationId: ORG_ID,
			items: [
				{ scopeType: "org", key: "clinic.localization.country_code", value: "KZ" },
				{ scopeType: "org", key: "clinic.localization.currency_code", value: "KZT" },
			],
			changeSource: "api",
		});
		const [kztRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({
					currencyCode: organizations.currencyCode,
					minorUnitDigits: organizations.minorUnitDigits,
					displayFractionDigits: organizations.displayFractionDigits,
				})
				.from(organizations)
				.where(eq(organizations.id, ORG_ID))
				.limit(1),
		);
		assert.equal(kztRow?.currencyCode, "KZT");
		assert.equal(kztRow?.minorUnitDigits, 2);
		assert.equal(kztRow?.displayFractionDigits, 0);

		// Invalid ISO-3166 / ISO-4217 values must be rejected with 400 / SettingsEngineValidationError
		const invalidCases: ReadonlyArray<{ key: string; value: string }> = [
			{ key: "clinic.localization.country_code", value: "xx" },
			{ key: "clinic.localization.country_code", value: "123" },
			{ key: "clinic.localization.country_code", value: "RU1" },
			{ key: "clinic.localization.currency_code", value: "xx" },
			{ key: "clinic.localization.currency_code", value: "123" },
			{ key: "clinic.localization.currency_code", value: "RU1" },
			{ key: "clinic.localization.currency_code", value: "eur" },
		];
		for (const bad of invalidCases) {
			const badRes = await app.inject({
				method: "PUT",
				url: "/api/settings/v2/batch",
				headers: bearerHeaders(ownerToken, crypto.randomUUID()),
				payload: {
					items: [{ scopeType: "org", key: bad.key, value: bad.value }],
					changeSource: "ui",
				},
			});
			assert.equal(
				badRes.statusCode,
				400,
				`Expected 400 for ${bad.key}=${bad.value}, got ${badRes.statusCode}: ${badRes.body}`,
			);
			assert.equal(badRes.json().error, "SettingsValidationError");
		}

		// Verify direct engine call rejects non-ISO codes too (not only Zod registry check)
		await assert.rejects(
			applySettingsBatchUpdate({
				organizationId: ORG_ID,
				items: [{ scopeType: "org", key: "clinic.localization.currency_code", value: "eur" }],
				changeSource: "api",
			}),
			SettingsEngineValidationError,
		);
	});

	test("branch scopeType rejects nonexistent, cross-tenant, and non-UUID scopeId with 400 and rolls back atomically", async () => {
		const ORG_OTHER_ID = fixtureUuid(NS, 91);
		const CLINIC_OTHER_ID = fixtureUuid(NS, 92);
		const MISSING_BRANCH_ID = fixtureUuid(NS, 99);

		await withTenantWriteCtx(ORG_OTHER_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_OTHER_ID,
					name: "Чужая клиника тест филиала",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_OTHER_ID,
					organizationId: ORG_OTHER_ID,
					name: "Чужой филиал",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
		});

		try {
			const [beforeOrg] = await withTenantReadCtx(ORG_ID, (tx) =>
				tx
					.select({ defaultLocale: organizations.defaultLocale })
					.from(organizations)
					.where(eq(organizations.id, ORG_ID))
					.limit(1),
			);

			// Nonexistent branch UUID + valid org update in same batch -> 400 AND atomic rollback of org update
			const missingRes = await app.inject({
				method: "PUT",
				url: "/api/settings/v2/batch",
				headers: bearerHeaders(ownerToken, crypto.randomUUID()),
				payload: {
					items: [
						{ scopeType: "org", key: "clinic.localization.default_locale", value: "de-DE" },
						{ scopeType: "branch", scopeId: MISSING_BRANCH_ID, key: "schedule.workday.start_time", value: "08:00" },
					],
					changeSource: "ui",
				},
			});
			assert.equal(missingRes.statusCode, 400, missingRes.body);
			assert.equal(missingRes.json().error, "SettingsValidationError");

			const [afterMissingOrg] = await withTenantReadCtx(ORG_ID, (tx) =>
				tx
					.select({ defaultLocale: organizations.defaultLocale })
					.from(organizations)
					.where(eq(organizations.id, ORG_ID))
					.limit(1),
			);
			assert.equal(
				afterMissingOrg?.defaultLocale,
				beforeOrg?.defaultLocale,
				"Org update in failed branch batch must roll back atomically",
			);

			// Cross-tenant branch UUID owned by ORG_OTHER_ID -> 400
			const crossTenantRes = await app.inject({
				method: "PUT",
				url: "/api/settings/v2/batch",
				headers: bearerHeaders(ownerToken, crypto.randomUUID()),
				payload: {
					items: [
						{ scopeType: "branch", scopeId: CLINIC_OTHER_ID, key: "schedule.workday.start_time", value: "08:00" },
					],
					changeSource: "ui",
				},
			});
			assert.equal(crossTenantRes.statusCode, 400, crossTenantRes.body);
			assert.equal(crossTenantRes.json().error, "SettingsValidationError");

			// Direct engine call with non-UUID scopeId -> SettingsEngineValidationError (no PG 22P02)
			await assert.rejects(
				applySettingsBatchUpdate({
					organizationId: ORG_ID,
					items: [{ scopeType: "branch", scopeId: "not-a-uuid", key: "schedule.workday.start_time", value: "08:00" }],
					changeSource: "api",
				}),
				SettingsEngineValidationError,
			);
		} finally {
			await purgeFixtureOrganizations([ORG_OTHER_ID]);
		}
	});

	test("6. Nullable finance.payroll.default_doctor_commission_percent defaults to null and persists null/25/0/null in PG18 without 23502", async () => {
		const KEY = "finance.payroll.default_doctor_commission_percent";

		const initialRes = await app.inject({
			method: "GET",
			url: `/api/settings/v2/resolved?keys=${KEY}`,
			headers: bearerHeaders(ownerToken),
		});
		assert.equal(initialRes.statusCode, 200, initialRes.body);
		const initialParsed = resolvedResponseSchema.parse(initialRes.json());
		assert.equal(initialParsed.resolved[KEY]?.value, null);
		assert.equal(initialParsed.resolved[KEY]?.effectiveScope, "default");

		for (const nextValue of [25, 0, null] as const) {
			const saveRes = await app.inject({
				method: "PUT",
				url: "/api/settings/v2/batch",
				headers: bearerHeaders(ownerToken, crypto.randomUUID()),
				payload: {
					items: [{ scopeType: "org", key: KEY, value: nextValue }],
					changeSource: "ui",
				},
			});
			assert.equal(saveRes.statusCode, 200, `Save ${String(nextValue)} failed: ${saveRes.body}`);

			const checkRes = await app.inject({
				method: "GET",
				url: `/api/settings/v2/resolved?keys=${KEY}`,
				headers: bearerHeaders(ownerToken),
			});
			assert.equal(checkRes.statusCode, 200, checkRes.body);
			const checkParsed = resolvedResponseSchema.parse(checkRes.json());
			assert.equal(checkParsed.resolved[KEY]?.value, nextValue);
			assert.equal(checkParsed.resolved[KEY]?.effectiveScope, "org");
		}
	});
});
