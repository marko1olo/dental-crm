import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	canRoleAccessSetting,
	clinicConfigBundleV2Schema,
	getSettingDefinition,
	getSettingsByDomain,
	getSettingsBySection,
	isValidS3BucketName,
	onboardingCompleteV2Schema,
	optionalHttpsUrlSchema,
	optionalS3BucketNameSchema,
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

	it("registers all 79 integration keys + vk.group_token with strict HTTPS URLs, full VPBX enum, and aggregator schemas", () => {
		const expectedNonSecretKeys = [
			// Cloud KKT (20)
			"hardware.kkt.cloud.provider",
			"hardware.kkt.cloud.cloud_kassir.public_id",
			"hardware.kkt.cloud.cloud_kassir.base_url",
			"hardware.kkt.cloud.komtet.shop_id",
			"hardware.kkt.cloud.komtet.queue_id",
			"hardware.kkt.cloud.komtet.base_url",
			"hardware.kkt.cloud.modul.username",
			"hardware.kkt.cloud.modul.retail_point_id",
			"hardware.kkt.cloud.modul.base_url",
			"hardware.kkt.cloud.lifepay.login",
			"hardware.kkt.cloud.lifepay.base_url",
			"hardware.kkt.cloud.ofd_ru_ferma.login",
			"hardware.kkt.cloud.ofd_ru_ferma.base_url",
			"hardware.kkt.cloud.orange_data.group",
			"hardware.kkt.cloud.orange_data.base_url",
			"hardware.kkt.cloud.evotor.mode",
			"hardware.kkt.cloud.evotor.store_uuid",
			"hardware.kkt.cloud.evotor.android_id",
			"hardware.kkt.cloud.evotor.cloud_base_url",
			"hardware.kkt.cloud.evotor.mobcashier_base_url",
			// Acquiring (27)
			"finance.acquiring.fiscalization_owner",
			"finance.acquiring.tbank.terminal_key",
			"finance.acquiring.tbank.base_url",
			"finance.acquiring.yookassa.shop_id",
			"finance.acquiring.yookassa.base_url",
			"finance.acquiring.alfa.username",
			"finance.acquiring.alfa.base_url",
			"finance.acquiring.tochka.customer_code",
			"finance.acquiring.tochka.merchant_id",
			"finance.acquiring.tochka.account_id",
			"finance.acquiring.tochka.base_url",
			"finance.acquiring.sberbank.username",
			"finance.acquiring.sberbank.gateway_mode",
			"finance.acquiring.sberbank.is_test_mode",
			"finance.acquiring.sberbank.base_url",
			"finance.acquiring.stripe.base_url",
			"finance.acquiring.stripe.mode",
			"finance.acquiring.kaspi.merchant_id",
			"finance.acquiring.kaspi.base_url",
			"finance.acquiring.payme.merchant_id",
			"finance.acquiring.payme.base_url",
			"finance.acquiring.payme.default_package_code",
			"finance.acquiring.click.service_id",
			"finance.acquiring.click.merchant_id",
			"finance.acquiring.click.merchant_user_id",
			"finance.acquiring.click.base_url",
			"finance.acquiring.click.default_package_code",
			// VPBX (13)
			"integrations.telephony.megafon.api_url",
			"integrations.telephony.megafon.default_extension",
			"integrations.telephony.beeline.base_url",
			"integrations.telephony.beeline.default_abonent_id",
			"integrations.telephony.mts_exolve.base_url",
			"integrations.telephony.mts_exolve.default_source",
			"integrations.telephony.sipuni.user_id",
			"integrations.telephony.sipuni.base_url",
			"integrations.telephony.sipuni.default_sip_number",
			"integrations.telephony.rostelecom.client_id",
			"integrations.telephony.rostelecom.domain",
			"integrations.telephony.rostelecom.base_url",
			"integrations.telephony.rostelecom.default_pin",
			// Aggregators (6)
			"integrations.aggregators.yandex_maps",
			"integrations.aggregators.two_gis",
			"integrations.aggregators.sberhealth",
			"integrations.aggregators.napopravku",
			"integrations.aggregators.idoctor_kz",
			"integrations.aggregators.one_zero_three_by",
			// Messengers & SMS (13)
			"integrations.whatsapp.bridge_provider",
			"integrations.wazzup24.channel_id",
			"integrations.wazzup24.base_url",
			"integrations.wazzup24.default_chat_type",
			"integrations.green_api.instance_id",
			"integrations.green_api.base_url",
			"integrations.pact.company_id",
			"integrations.pact.base_url",
			"integrations.radist.company_id",
			"integrations.radist.connection_id",
			"integrations.radist.base_url",
			"integrations.sms.sender",
			"integrations.sms.base_url",
		];
		assert.equal(expectedNonSecretKeys.length, 79);
		for (const key of expectedNonSecretKeys) {
			const def = getSettingDefinition(key);
			assert.ok(def, `Missing setting definition: ${key}`);
			assert.equal(def.isSecret, false, `${key} must be non-secret`);
			if (key.endsWith("_url")) {
				assert.equal(def.schema.safeParse("").success, true, `${key} must allow empty string`);
				assert.equal(def.schema.safeParse("https://api.example.com/v1").success, true, `${key} must allow https`);
				assert.equal(def.schema.safeParse("http://api.example.com/v1").success, false, `${key} must reject http`);
				assert.equal(def.schema.safeParse("https://user:pass@api.example.com").success, false, `${key} must reject embedded credentials`);
			}
		}

		// optionalHttpsUrlSchema direct boundary checks (SSRF / scheme / embedded creds)
		assert.equal(optionalHttpsUrlSchema.safeParse("   ").success, true);
		assert.equal(optionalHttpsUrlSchema.safeParse("https://api.orangedata.ru:12003").success, true);
		assert.equal(optionalHttpsUrlSchema.safeParse("javascript:alert(1)").success, false);
		assert.equal(optionalHttpsUrlSchema.safeParse("file:///etc/passwd").success, false);
		assert.equal(optionalHttpsUrlSchema.safeParse("http://169.254.169.254/latest/meta-data").success, false);
		assert.equal(optionalHttpsUrlSchema.safeParse("https://169.254.169.254/latest/meta-data").success, false);
		assert.equal(optionalHttpsUrlSchema.safeParse("https://localhost/hook").success, false);
		assert.equal(optionalHttpsUrlSchema.safeParse("https://127.0.0.1:8080/hook").success, false);
		assert.equal(optionalHttpsUrlSchema.safeParse("https://10.0.0.5/hook").success, false);
		assert.equal(optionalHttpsUrlSchema.safeParse("https://172.16.0.5/hook").success, false);
		assert.equal(optionalHttpsUrlSchema.safeParse("https://192.168.1.1/hook").success, false);
		assert.equal(optionalHttpsUrlSchema.safeParse("https://metadata.google.internal/computeMetadata/v1").success, false);
		assert.equal(optionalHttpsUrlSchema.safeParse("https://[::1]/hook").success, false);
		assert.equal(optionalHttpsUrlSchema.safeParse("not-a-url").success, false);

		// VK group token is distinct from confirmation callback token and strictly secret
		const vkConfirm = getSettingDefinition("integrations.vk.confirmation_token");
		const vkGroup = getSettingDefinition("integrations.vk.group_token");
		assert.ok(vkConfirm && vkGroup);
		assert.equal(vkConfirm.isSecret, true);
		assert.equal(vkGroup.isSecret, true);

		// Telephony provider enum covers legacy + all 5 RF VPBX providers
		const telephonyProvider = getSettingDefinition("integrations.telephony.provider");
		assert.ok(telephonyProvider);
		for (const provider of ["none", "uis", "mango", "zadarma", "asterisk", "rostelecom", "beeline", "mts_exolve", "megafon", "sipuni"]) {
			assert.equal(telephonyProvider.schema.safeParse(provider).success, true, `Expected telephony provider ${provider}`);
		}
		assert.equal(telephonyProvider.schema.safeParse("invented_pbx").success, false);

		// Aggregator config schema accepts stored contract and rejects HTTP webhook / unknown keys
		const yandexAgg = getSettingDefinition("integrations.aggregators.yandex_maps");
		assert.ok(yandexAgg);
		assert.equal(
			yandexAgg.schema.safeParse({
				channel: "yandex_maps",
				isEnabled: true,
				clinicExternalId: "clinic-42",
				webhookUrl: "https://clinic.example.com/hook",
				autoConfirmBookings: true,
				yandexBusinessPaidContract: true,
				commissionModel: "percent_first_visit",
				commissionKopecks: 0,
				commissionBps: 500,
				slotHorizonDays: 21,
				defaultChairId: null,
				tokenExpiresAt: "2027-01-01T00:00:00.000Z",
				lastAuthStatus: "connected",
				updatedAtIso: "2026-12-26T00:00:00.000Z",
			}).success,
			true,
		);
		assert.equal(
			yandexAgg.schema.safeParse({
				isEnabled: true,
				clinicExternalId: "clinic-42",
				webhookUrl: "http://clinic.example.com/hook",
			}).success,
			false,
		);
		assert.equal(
			yandexAgg.schema.safeParse({
				isEnabled: true,
				clinicExternalId: "clinic-42",
				unexpectedField: true,
			}).success,
			false,
		);

		// Honest copy checks for limited/closed integrations
		assert.match(getSettingDefinition("hardware.kkt.cloud.evotor.mode")?.descriptionRu ?? "", /не печатает чеки напрямую/i);
		assert.match(getSettingDefinition("finance.acquiring.kaspi.merchant_id")?.descriptionRu ?? "", /не подтверждено партнёрской документацией/i);
		assert.match(getSettingDefinition("integrations.aggregators.sberhealth")?.descriptionRu ?? "", /не подтверждено партнёрской документацией/i);
	});

	it("validates data.backup.s3_bucket with strict S3 DNS naming rules", () => {
		const bucketDef = getSettingDefinition("data.backup.s3_bucket");
		assert.ok(bucketDef);
		assert.equal(bucketDef.isSecret, false);
		assert.equal(bucketDef.connectionTesterId, "backup_storage");
		assert.equal(bucketDef.defaultValue, "");

		for (const valid of ["", "dente-backups", "clinic.vault-2026.ru", "abc"]) {
			assert.equal(optionalS3BucketNameSchema.safeParse(valid).success, true, `Expected valid bucket: "${valid}"`);
		}
		for (const invalid of [
			"../evil",
			"UPPER-BUCKET",
			"ab",
			"-leading-dash",
			"trailing-dash-",
			"double..dot",
			"dot.-dash",
			"dash-.dot",
			"192.168.1.1",
			"has space",
			"a".repeat(64),
		]) {
			assert.equal(isValidS3BucketName(invalid), false, `Expected invalid bucket: "${invalid}"`);
			assert.equal(bucketDef.schema.safeParse(invalid).success, false, `Schema must reject: "${invalid}"`);
		}
	});

	it("enforces honest opt-in and SSOT defaults (no silent DMS, pediatric, bonus gift, or stale Gemini 2.5)", () => {
		assert.equal(getSettingDefinition("ai.llm.model_name")?.defaultValue, "gemini-3.6-flash");
		assert.equal(getSettingDefinition("integrations.reviews.children_accepted")?.defaultValue, false);
		assert.equal(getSettingDefinition("integrations.reviews.dms_accepted")?.defaultValue, false);
		assert.equal(getSettingDefinition("loyalty.birthday.gift_bonus_kopecks")?.defaultValue, 0);
		assert.equal(getSettingDefinition("hardware.kkt.driver_vendor")?.defaultValue, "none");
		assert.equal(getSettingDefinition("hardware.kkt.cloud.provider")?.defaultValue, "none");
		assert.equal(getSettingDefinition("integrations.telephony.provider")?.defaultValue, "none");
		assert.equal(getSettingDefinition("integrations.sms.provider")?.defaultValue, "none");
		assert.equal(getSettingDefinition("hardware.imaging.dicomweb_endpoint")?.defaultValue, "");
		assert.equal(getSettingDefinition("hardware.imaging.pacs_host")?.defaultValue, "");
		assert.equal(getSettingDefinition("hardware.imaging.pacs_ae_title")?.defaultValue, "");
		const ofdProvider = getSettingDefinition("finance.fiscal.ofd_provider");
		assert.ok(ofdProvider);
		assert.equal(ofdProvider.defaultValue, null);
		assert.equal(ofdProvider.schema.safeParse(null).success, true);
		assert.equal(ofdProvider.schema.safeParse("platforma_ofd").success, true);
		assert.equal(ofdProvider.schema.safeParse("kontur_ofd").success, true);
		assert.equal(ofdProvider.schema.safeParse("").success, false);
		assert.equal(ofdProvider.schema.safeParse("unknown_ofd").success, false);
		const defaultCommission = getSettingDefinition("finance.payroll.default_doctor_commission_percent");
		assert.ok(defaultCommission);
		assert.equal(defaultCommission.defaultValue, null);
		assert.equal(defaultCommission.schema.safeParse(null).success, true);
		assert.equal(defaultCommission.schema.safeParse(0).success, true);
		assert.equal(defaultCommission.schema.safeParse(25).success, true);
		assert.equal(defaultCommission.schema.safeParse(100).success, true);
		assert.equal(defaultCommission.schema.safeParse(-1).success, false);
		assert.equal(defaultCommission.schema.safeParse(101).success, false);
		assert.equal(defaultCommission.schema.safeParse(12.5).success, false);
		assert.equal(defaultCommission.schema.safeParse("30").success, false);
	});
});
