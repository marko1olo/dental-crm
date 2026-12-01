import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	canRoleAccessSetting,
	clinicConfigBundleV2Schema,
	getSettingDefinition,
	getSettingsByDomain,
	getSettingsBySection,
	onboardingCompleteV2Schema,
	searchSettingsRegistry,
	SETTINGS_BY_KEY,
	SETTINGS_REGISTRY,
	SETTINGS_SECTIONS,
	settingDomainIdSchema,
	settingScopeTypeSchema,
	settingsBatchUpdateSchema,
	validateSettingsRegistryIntegrity,
} from "../index.js";

describe("Declarative Settings Registry (@dental/shared/settings)", () => {
	it("contains >= 120 unique dot-keys across all 9 domains and 4 scopes with valid Zod defaults", () => {
		assert.ok(
			SETTINGS_REGISTRY.length >= 120,
			`Expected >= 120 settings, got ${SETTINGS_REGISTRY.length}`,
		);
		assert.equal(SETTINGS_BY_KEY.size, SETTINGS_REGISTRY.length, "All keys must be unique");

		const integrity = validateSettingsRegistryIntegrity();
		assert.equal(integrity.valid, true, `Registry integrity errors: ${integrity.errors.join("; ")}`);

		for (const domain of settingDomainIdSchema.options) {
			const items = getSettingsByDomain(domain);
			assert.ok(items.length >= 10, `Domain ${domain} must have >= 10 settings, got ${items.length}`);
		}

		for (const scope of settingScopeTypeSchema.options) {
			const withScope = SETTINGS_REGISTRY.filter((entry) => entry.allowedScopes.includes(scope));
			assert.ok(withScope.length >= 5, `Scope ${scope} must be used by >= 5 settings`);
		}

		for (const entry of SETTINGS_REGISTRY) {
			assert.match(entry.key, /^[a-z0-9_]+(\.[a-z0-9_]+){2,}$/, `Invalid dot-key: ${entry.key}`);
			assert.deepEqual(entry.scopes, entry.allowedScopes);
			assert.ok(entry.permissions.length >= 1);
			const parsed = entry.schema.safeParse(entry.defaultValue);
			assert.equal(
				parsed.success,
				true,
				`Default value for "${entry.key}" failed Zod validation`,
			);
		}
	});

	it("forbids regulatory order codes, dev jargon, and float *Rub keys", () => {
		const bannedPatterns = [
			/043\/у/i,
			/804н/i,
			/54-фз/i,
			/257\/у/i,
			/\bпсо\b/i,
			/\bффд\b/i,
			/1\s*клик/i,
			/\bsoap\b/i,
			/indexeddb/i,
			/rub$/i,
			/_rub\b/i,
		];

		for (const entry of SETTINGS_REGISTRY) {
			assert.equal(/rub$/i.test(entry.key) || /_rub\b/i.test(entry.key), false, `Float Rub key banned: ${entry.key}`);
			const textToScan = `${entry.titleRu} | ${entry.descriptionRu} | ${entry.keywordsRu.join(" ")}`;
			for (const pattern of bannedPatterns) {
				assert.equal(
					pattern.test(textToScan),
					false,
					`Banned pattern ${pattern} matched in setting "${entry.key}": ${textToScan}`,
				);
			}
		}

		const kopeckKeys = SETTINGS_REGISTRY.filter((e) => e.key.endsWith("_kopecks"));
		assert.ok(kopeckKeys.length >= 2, "Money settings must use *_kopecks integer keys");
		for (const entry of kopeckKeys) {
			assert.equal(entry.schema.safeParse(123.45).success, false, `Float must fail for ${entry.key}`);
			assert.equal(entry.schema.safeParse(12300).success, true, `Integer kopecks must pass for ${entry.key}`);
		}
	});

	it("searches live clinical synonyms ('атол', 'тормозит', 'пояс') and enforces RBAC + isItOnly isolation", () => {
		const atolResults = searchSettingsRegistry({ query: "атол", role: "owner" });
		assert.ok(atolResults.length >= 3);
		assert.ok(
			atolResults.some((r) => r.definition.domain === "hardware_lan" && r.definition.key === "hardware.kkt.driver_vendor"),
		);

		const atolLatin = searchSettingsRegistry({ query: "atol", role: "senior_admin" });
		assert.ok(atolLatin.some((r) => r.definition.key === "hardware.kkt.driver_vendor"));

		const slowResultsDoctor = searchSettingsRegistry({
			query: "тормозит",
			role: "doctor",
			showItAdmin: false,
		});
		assert.ok(
			slowResultsDoctor.some((r) => r.definition.key === "hardware.performance.low_spec_mode"),
			"Query 'тормозит' must locate low_spec_mode",
		);
		assert.equal(
			slowResultsDoctor.some((r) => r.definition.isItOnly),
			false,
			"Doctor with showItAdmin=false must never see isItOnly settings",
		);

		const doctorAllHiddenIt = searchSettingsRegistry({
			role: "doctor",
			showItAdmin: true,
			limit: 200,
		});
		assert.equal(
			doctorAllHiddenIt.some((r) => r.definition.isItOnly),
			false,
			"Doctor must never see isItOnly settings even if showItAdmin=true",
		);

		const adminItVisible = searchSettingsRegistry({
			query: "тормозит",
			role: "system_admin",
			showItAdmin: true,
		});
		assert.ok(
			adminItVisible.some((r) => r.definition.key === "system.it.safe_mode_enabled" && r.definition.isItOnly),
		);

		const timezoneResults = searchSettingsRegistry({ query: "пояс", role: "owner" });
		assert.ok(timezoneResults.some((r) => r.definition.key === "clinic.localization.timezone"));

		const timezoneEng = searchSettingsRegistry({ query: "timezone", role: "owner" });
		assert.ok(timezoneEng.some((r) => r.definition.key === "clinic.localization.timezone"));
	});

	it("filters settings by clinicMode (solo_doctor), scope, and section metadata", () => {
		const soloResults = searchSettingsRegistry({
			clinicMode: "solo_doctor",
			isSoloDoctor: true,
			role: "doctor",
			limit: 200,
		});
		assert.equal(
			soloResults.some((r) => r.definition.key === "finance.payroll.default_doctor_commission_percent"),
			false,
			"Payroll settings must be hidden in solo_doctor mode",
		);
		assert.equal(
			soloResults.some((r) => r.definition.key === "schedule.modules.leads_kanban_enabled"),
			false,
			"Leads kanban must be hidden in solo_doctor mode",
		);

		const wsOnly = searchSettingsRegistry({
			scope: "workstation",
			role: "owner",
			limit: 200,
		});
		assert.ok(wsOnly.length >= 10);
		assert.ok(wsOnly.every((r) => r.definition.allowedScopes.includes("workstation")));

		assert.equal(SETTINGS_SECTIONS.length, 10);
		assert.equal(getSettingsBySection("it_admin").every((s) => s.isItOnly), true);

		const sberSecret = getSettingDefinition("finance.acquiring.sber_webhook_secret");
		assert.ok(sberSecret);
		assert.equal(sberSecret.isSecret, true);
		assert.equal(canRoleAccessSetting(sberSecret, { role: "registrar" }), false);
		assert.equal(canRoleAccessSetting(sberSecret, { role: "owner" }), true);
	});

	it("enforces strict Zod contracts for batch updates, config bundles, and onboarding v2", () => {
		const batchBad = settingsBatchUpdateSchema.safeParse({
			scopeType: "org",
			scopeId: "01933f3b-8e2a-7000-8000-000000000001",
			changes: [{ key: "clinic.brand.display_name", value: "Дента" }],
			unexpectedField: true,
		});
		assert.equal(batchBad.success, false);

		const onboardingOk = onboardingCompleteV2Schema.safeParse({
			profile: {
				clinicName: "Улыбка",
				phone: "",
				timezone: "Europe/Samara",
				mode: "solo_doctor",
			},
			chairs: [{ name: "Кресло 1", specialty: "therapist", isDefault: true }],
			schedule: {
				workdayStart: "09:00",
				workdayEnd: "20:00",
				workingDays: [1, 2, 3, 4, 5],
			},
			starterServices: [
				{
					code: "CONS-01",
					title: "Первичный осмотр и консультация",
					category: "consultation",
					priceKopecks: 150_000,
				},
			],
		});
		assert.equal(onboardingOk.success, true);

		const onboardingFloatFail = onboardingCompleteV2Schema.safeParse({
			profile: {
				clinicName: "Улыбка",
				mode: "solo_doctor",
			},
			chairs: [{ name: "Кресло 1" }],
			schedule: {
				workdayStart: "09:00",
				workdayEnd: "20:00",
				workingDays: [1, 2, 3, 4, 5],
			},
			starterServices: [
				{
					code: "CONS-01",
					title: "Консультация",
					category: "consultation",
					priceKopecks: 1500.5,
				},
			],
		});
		assert.equal(onboardingFloatFail.success, false);

		const bundleOk = clinicConfigBundleV2Schema.safeParse({
			schemaVersion: 2,
			exportedAt: "2026-12-01T12:00:00.000Z",
			sourceOrganizationName: "Дента",
			sourceBranchName: null,
			scope: "org",
			settings: { "schedule.workday.start_time": "09:00" },
			requiredSecretKeys: ["integrations.telegram.bot_token"],
		});
		assert.equal(bundleOk.success, true);
	});
});
