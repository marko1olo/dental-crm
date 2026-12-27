/**
 * integrationSetupReadiness6G.test.ts — 6G unit, negative, RBAC & security tests for:
 * - `integrationSetupMatrix.ts` (33 canonical providers, WebTruth specStatus, zero jargon, alias resolution,
 *   secret-key classifier parity against the live `SETTINGS_REGISTRY`).
 * - `inspectIntegrationSetupReadiness` (zero plaintext secret leak, RBAC 403 before Decisions/DB,
 *   inline secret redaction blocking outbound Decisions HTTP, medflex_table readiness, closed specs,
 *   Evotor verified_limited, NaPopravku rta_polling_required, tenant isolation via actor scoping).
 * - `applyClinicSettingsBatchTool` & `configuratorService` (secret keys rejected & redirected to
 *   `request_secret_input`, sensitive patches require `confirmToken` preview even without flag).
 *
 * SECURITY (Mandate 8af): 100% synthetic test-only keys & values.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SETTINGS_REGISTRY } from "@dental/shared";
import { GoogleDecisionsClient } from "../../router/googleDecisionsClient.js";
import {
	ConfiguratorRbacError,
	previewSettingsDiff,
} from "../../c1c4/configuratorService.js";
import {
	INTEGRATION_SETUP_MATRIX,
	buildProviderSetupChecklist,
	detectAndRedactInlineSecrets,
	getIntegrationProviderSpec,
	isLikelySecretSettingKey,
	isSensitiveHardLockSettingKey,
	resolveIntegrationProviderSlug,
} from "../integrationSetupMatrix.js";
import {
	applyClinicSettingsBatchTool,
	inspectIntegrationSetupReadiness,
	type IntegrationReadinessSnapshot,
} from "../settingsTools.js";

const SYNTH_DECISIONS_KEY = "AQ.SyntheticReadinessTestKey0000111122223333444455AA";
const SYNTH_PLAINTEXT_SECRET = "synth_top_secret_never_leak_9876543210";
const ORG_A = "01945000-0000-7000-8000-00000000aa01";
const ORG_B = "01945000-0000-7000-8000-00000000bb02";
const USER_A = "01945000-0000-7000-8000-00000000aa09";

const VALID_PROVIDER_GROUPS = new Set([
	"ai",
	"messengers",
	"telephony",
	"acquiring",
	"backup",
	"gov",
	"lookup",
	"network",
	"mcp",
]);

describe("Wave AiAgentAndDecisionsSettings — integrationSetupMatrix & readiness (6G)", () => {
	it("1. validates all 33 canonical providers, WebTruth specStatus, empty egress on closed specs, and aliases", () => {
		assert.equal(INTEGRATION_SETUP_MATRIX.length, 33);
		const seen = new Set<string>();
		for (const spec of INTEGRATION_SETUP_MATRIX) {
			assert.equal(seen.has(spec.providerSlug), false, `Duplicate providerSlug: ${spec.providerSlug}`);
			seen.add(spec.providerSlug);
			assert.equal(VALID_PROVIDER_GROUPS.has(spec.providerGroup), true, `Invalid providerGroup on ${spec.providerSlug}`);
			const checklist = buildProviderSetupChecklist(spec, {
				configuredSettingKeys: new Set(),
				configuredSecretKeys: new Set(),
			});
			assert.deepEqual(
				checklist.unregisteredSettingKeys,
				[],
				`Provider '${spec.providerSlug}' has unregistered requiredSettingKeys: ${checklist.unregisteredSettingKeys.join(", ")}`,
			);
			for (const settingKey of [...spec.requiredSettingKeys, ...spec.optionalSettingKeys]) {
				assert.equal(
					isLikelySecretSettingKey(settingKey),
					false,
					`Secret-like key '${settingKey}' leaked into setting keys of ${spec.providerSlug}`,
				);
				assert.equal(
					SETTINGS_REGISTRY.some((def) => def.key === settingKey),
					true,
					`Setting key '${settingKey}' of provider '${spec.providerSlug}' is missing from SETTINGS_REGISTRY`,
				);
			}
			for (const forbidden of ["043/у", "804н", "257/у", "54-ФЗ", "ФФД 1.2", "1 клик", "UUID", "API", "LLM"]) {
				assert.equal(
					spec.plainRuNote.includes(forbidden),
					false,
					`${spec.providerSlug} plainRuNote leaked forbidden term '${forbidden}'`,
				);
			}
			if (spec.specStatus === "closed_partner_spec" || spec.specStatus === "unsupported_local_protocol") {
				assert.deepEqual(
					spec.allowedEgressHosts,
					[],
					`${spec.providerSlug} must have empty allowedEgressHosts`,
				);
			}
		}

		// Explicit WebTruth protocol honesty checks
		for (const closedSlug of ["kaspi", "inpas", "sberhealth", "idoctor_kz", "one_zero_three_by"]) {
			assert.equal(getIntegrationProviderSpec(closedSlug)?.specStatus, "closed_partner_spec");
		}
		assert.equal(getIntegrationProviderSpec("tbank_smartpos")?.specStatus, "unsupported_local_protocol");
		assert.equal(getIntegrationProviderSpec("evotor")?.specStatus, "verified_limited");
		assert.equal(getIntegrationProviderSpec("evotor_cloud")?.specStatus, "verified_limited");
		assert.equal(getIntegrationProviderSpec("napopravku")?.specStatus, "rta_polling_required");
		assert.equal(getIntegrationProviderSpec("prodoctorov")?.storageKind, "medflex_table");
		assert.equal(resolveIntegrationProviderSlug("ofd_ferma"), "ofd_ru_ferma");
		assert.equal(resolveIntegrationProviderSlug("twogis"), "two_gis");
		assert.equal(resolveIntegrationProviderSlug("2gis"), "two_gis");
		assert.equal(resolveIntegrationProviderSlug("103.by"), "one_zero_three_by");
		assert.equal(resolveIntegrationProviderSlug("sber"), "sberbank");
		assert.equal(resolveIntegrationProviderSlug("unknown_invented"), null);

		const sberSpec = getIntegrationProviderSpec("sberbank");
		assert.ok(sberSpec);
		assert.ok(sberSpec.requiredSecretKeys.some((s) => s.secretKey === "acquiring.sberbank.user"));
		assert.ok(sberSpec.plainRuNote.includes("прежний клиент"));
	});

	it("2. matches SETTINGS_REGISTRY isSecret parity with zero false positives or false negatives", () => {
		for (const def of SETTINGS_REGISTRY) {
			assert.equal(
				isLikelySecretSettingKey(def.key),
				def.isSecret,
				`isLikelySecretSettingKey mismatch on SETTINGS_REGISTRY key '${def.key}' (isSecret=${String(def.isSecret)})`,
			);
		}
		// Unregistered vault/secret keys MUST be blocked
		assert.equal(isLikelySecretSettingKey("kkt.orange_data.client_key_pem"), true);
		assert.equal(isLikelySecretSettingKey("acquiring.yookassa.secret_key"), true);
		assert.equal(isLikelySecretSettingKey("telephony.rostelecom.client_sign_key"), true);
		assert.equal(isLikelySecretSettingKey("custom.service_api_key"), true);
		assert.equal(isLikelySecretSettingKey("custom.webhook_secret"), true);
		// Safe non-secret keys MUST pass
		assert.equal(isLikelySecretSettingKey("ai.llm.monthly_token_budget"), false);
		assert.equal(isLikelySecretSettingKey("integrations.telegram.public_webhook_base_url"), false);
		assert.equal(isLikelySecretSettingKey("integrations.booking.min_hours_before_appointment"), false);
		assert.equal(isSensitiveHardLockSettingKey("finance.tax.system"), true);
		assert.equal(isSensitiveHardLockSettingKey("hardware.kkt.driver_vendor"), true);
		assert.equal(isSensitiveHardLockSettingKey("integrations.telephony.provider"), true);
		assert.equal(isSensitiveHardLockSettingKey("integrations.booking.horizon_days"), false);
	});

	it("3. enforces RBAC fail-closed (non-solo doctor, registrar, administrator get 403 BEFORE Decisions or DB snapshot)", async () => {
		let decisionsCalled = 0;
		let snapshotCalled = 0;
		const spyDecisions = new GoogleDecisionsClient({
			apiKeys: [SYNTH_DECISIONS_KEY],
			fetchFn: async () => {
				decisionsCalled += 1;
				throw new Error("Decisions API must NOT be called for unauthorized role");
			},
		});
		const spySnapshot = async (): Promise<IntegrationReadinessSnapshot> => {
			snapshotCalled += 1;
			throw new Error("DB snapshot must NOT be loaded for unauthorized role");
		};

		for (const role of ["doctor", "registrar", "administrator", "accountant", "marketer"]) {
			await assert.rejects(
				() =>
					inspectIntegrationSetupReadiness(
						{
							actor: {
								organizationId: ORG_A,
								userId: USER_A,
								userRole: role,
								isSoloDoctor: false,
							},
							providerSlug: "yookassa",
							naturalRequest: "Проверь готовность ЮKassa",
						},
						{ decisionsClient: spyDecisions, loadSnapshotFn: spySnapshot },
					),
				(err: unknown) => err instanceof ConfiguratorRbacError && err.statusCode === 403,
				`Role '${role}' MUST be denied with 403`,
			);
		}
		assert.equal(decisionsCalled, 0);
		assert.equal(snapshotCalled, 0);

		// solo_doctor IS allowed to inspect their own practice
		const soloRes = await inspectIntegrationSetupReadiness(
			{
				actor: {
					organizationId: ORG_A,
					userId: USER_A,
					userRole: "doctor",
					isSoloDoctor: true,
				},
				providerSlug: "evotor",
			},
			{
				loadSnapshotFn: async () => ({
					configuredSettingKeys: new Set(["hardware.kkt.cloud.evotor.mode"]),
					settingValues: new Map([["hardware.kkt.cloud.evotor.mode", "mobcashier_preorder"]]),
					configuredSecretKeys: new Set(["kkt.evotor.mobcashier_token"]),
				}),
			},
		);
		assert.equal(soloRes.providers.length, 1);
		assert.equal(soloRes.providers[0]?.specStatus, "verified_limited");
		assert.equal(soloRes.providers[0]?.isReady, true);
	});

	it("4. never leaks plaintext secrets, isolates tenant snapshots, and reports medflex/closed/unregistered keys honestly", async () => {
		const seenOrgIds: string[] = [];
		const loadTenantSnapshot = async (
			actor: { organizationId: string },
		): Promise<IntegrationReadinessSnapshot> => {
			seenOrgIds.push(actor.organizationId);
			if (actor.organizationId === ORG_A) {
				return {
					configuredSettingKeys: new Set([
						"hardware.kkt.cloud.provider",
						"hardware.kkt.cloud.ofd_ru_ferma.login",
					]),
					settingValues: new Map([
						["hardware.kkt.cloud.provider", "ofd_ru_ferma"],
						["kkt.ofd_ru_ferma.password", SYNTH_PLAINTEXT_SECRET],
					]),
					configuredSecretKeys: new Set(["kkt.ofd_ru_ferma.password"]),
					medflexConfigured: {
						hasRecord: true,
						isActive: true,
						hasClinicExternalId: true,
						hasApiKey: true,
						hasWebhookSecret: true,
					},
				};
			}
			return {
				configuredSettingKeys: new Set(),
				settingValues: new Map(),
				configuredSecretKeys: new Set(),
				medflexConfigured: {
					hasRecord: false,
					isActive: false,
					hasClinicExternalId: false,
					hasApiKey: false,
					hasWebhookSecret: false,
				},
			};
		};

		const decisionsClient = new GoogleDecisionsClient({
			apiKeys: [SYNTH_DECISIONS_KEY],
			fetchFn: async () =>
				new Response(
					JSON.stringify({
						answers: {
							target_area: { choice: "cloud_kkt", confidence: 0.94 },
							provider_slug: { choice: "ofd_ferma", confidence: 0.91 },
							touches_money_or_secrets: { noul: 0.85, confidence: 0.9 },
							wants_diagnostic_probe: { noul: 0.72, confidence: 0.88 },
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
		});

		const orgARes = await inspectIntegrationSetupReadiness(
			{
				actor: { organizationId: ORG_A, userId: USER_A, userRole: "owner" },
				naturalRequest: "Проверь готовность ОФД Ферма",
			},
			{ decisionsClient, loadSnapshotFn: loadTenantSnapshot },
		);
		const orgBRes = await inspectIntegrationSetupReadiness(
			{
				actor: { organizationId: ORG_B, userId: USER_A, userRole: "owner" },
				providerSlug: "ofd_ru_ferma",
			},
			{ loadSnapshotFn: loadTenantSnapshot },
		);

		assert.deepEqual(seenOrgIds, [ORG_A, ORG_B]);
		assert.equal(JSON.stringify(orgARes).includes(SYNTH_PLAINTEXT_SECRET), false, "Plaintext secret leaked!");
		assert.equal(orgARes.providers[0]?.isReady, true);
		assert.deepEqual(
			orgARes.providers[0]?.unregisteredSettingKeys,
			[],
			"All supported provider setting keys must now be registered in SETTINGS_REGISTRY",
		);
		assert.equal(orgBRes.providers[0]?.isReady, false, "ORG_B must NOT inherit ORG_A readiness");
		assert.deepEqual(orgBRes.providers[0]?.missingSecretKeys, ["kkt.ofd_ru_ferma.password"]);

		// Inline secret pasted in naturalRequest blocks outbound Decisions API completely
		let leakedDecisionsCalls = 0;
		const spyDecisions = new GoogleDecisionsClient({
			apiKeys: [SYNTH_DECISIONS_KEY],
			fetchFn: async () => {
				leakedDecisionsCalls += 1;
				throw new Error("Must never send raw pasted secret externally");
			},
		});
		const inlineRes = await inspectIntegrationSetupReadiness(
			{
				actor: { organizationId: ORG_A, userId: USER_A, userRole: "owner" },
				naturalRequest: `Подключи ЮKassa вот мой ключ ${"live_SyntheticTestSecretKey999999"}`,
			},
			{ decisionsClient: spyDecisions, loadSnapshotFn: loadTenantSnapshot },
		);
		assert.equal(leakedDecisionsCalls, 0);
		assert.equal(inlineRes.containsInlineSecret, true);
		assert.equal(inlineRes.requireSecretVaultForm, true);
		assert.equal(inlineRes.requireHardLock, true);
		assert.equal(JSON.stringify(inlineRes).includes("SyntheticTestSecretKey999999"), false);

		// Closed partner spec & ProDoctorov medflex_table checks
		const kaspiSpec = getIntegrationProviderSpec("kaspi");
		assert.ok(kaspiSpec);
		const kaspiChecklist = buildProviderSetupChecklist(kaspiSpec, {
			configuredSettingKeys: new Set(["finance.acquiring.kaspi.merchant_id"]),
			configuredSecretKeys: new Set(["acquiring.kaspi.api_key", "acquiring.kaspi.webhook_secret"]),
		});
		assert.equal(kaspiChecklist.isReady, false, "closed_partner_spec must NEVER claim isReady=true");
		assert.equal(kaspiChecklist.specStatus, "closed_partner_spec");

		const proDocA = await inspectIntegrationSetupReadiness(
			{
				actor: { organizationId: ORG_A, userId: USER_A, userRole: "owner" },
				providerSlug: "prodoctorov",
			},
			{ loadSnapshotFn: loadTenantSnapshot },
		);
		assert.equal(proDocA.providers[0]?.storageKind, "medflex_table");
		assert.equal(proDocA.providers[0]?.isReady, true);

		const inlineScan = detectAndRedactInlineSecrets("Bearer eyJhbGciOiJIUzI1NiJ9.abcdefghijkl");
		assert.equal(inlineScan.hasInlineSecret, true);
		assert.equal(inlineScan.redactedText.includes("eyJhbGciOiJIUzI1NiJ9"), false);
	});

	it("6. handles mobile-admin without VPBX and refuses to guess taxationSystem when uncertain", async () => {
		const noVpbx = await inspectIntegrationSetupReadiness(
			{
				actor: { organizationId: ORG_A, userId: USER_A, userRole: "owner" },
				targetArea: "telephony_vpbx",
				naturalRequest: "У нас нет ВАТС, админ с мобильного телефона",
			},
			{
				loadSnapshotFn: async () => ({
					configuredSettingKeys: new Set(),
					settingValues: new Map(),
					configuredSecretKeys: new Set(),
				}),
			},
		);
		assert.equal(noVpbx.providers.length, 0, "Must NOT ask for VPBX tokens when clinic works without VPBX");
		assert.equal(noVpbx.requireSecretVaultForm, false);
		assert.ok(noVpbx.guidanceRu.includes("integrations.telephony.provider"));
		assert.ok(noVpbx.guidanceRu.includes("\"none\""));

		const uncertainSno = await inspectIntegrationSetupReadiness(
			{
				actor: { organizationId: ORG_A, userId: USER_A, userRole: "owner" },
				targetArea: "general_settings",
				naturalRequest: "СНО ещё не выбрана, мы не знаем какую систему налогообложения указать",
			},
			{
				loadSnapshotFn: async () => ({
					configuredSettingKeys: new Set(),
					settingValues: new Map(),
					configuredSecretKeys: new Set(),
				}),
			},
		);
		assert.ok(uncertainSno.guidanceRu.includes("нельзя подставлять автоматически"));
		assert.ok(uncertainSno.guidanceRu.includes("finance.tax.system"));
		assert.equal(
			/подставим\s+usn_income|по\s+умолчанию\s+усн/i.test(uncertainSno.guidanceRu),
			false,
		);
	});

	it("5. blocks secret keys in apply_clinic_settings_batch and previewSettingsDiff with redirect to request_secret_input", async () => {
		const secretKeys = [
			"acquiring.sberbank.webhook_secret",
			"finance.acquiring.sber_webhook_secret",
			"integrations.telegram.bot_token",
			"kkt.orange_data.client_key_pem",
			"acquiring.yookassa.secret_key",
		];

		for (const key of secretKeys) {
			const toolOutcome = await applyClinicSettingsBatchTool.handler(
				{
					patches: [{ key, value: "synth_bad_value", scopeType: "org" }],
					reason: "Попытка записать секрет в обычные настройки",
					confirmToken: "confirm-synth",
				},
				{ organizationId: ORG_A, userId: USER_A, userRole: "owner" },
			);
			assert.equal(
				Reflect.get(toolOutcome as object, "code"),
				"SECRET_KEY_FORBIDDEN_IN_SETTINGS_BATCH",
				`Expected secret block for ${key}`,
			);
			assert.equal(
				Reflect.get(toolOutcome as object, "uiAction"),
				"open_secret_vault_prompt",
			);

			await assert.rejects(
				() =>
					previewSettingsDiff({
						actor: { organizationId: ORG_A, userId: USER_A, userRole: "owner" },
						payload: {
							patches: [{ key, value: "synth_bad_value", scopeType: "org" }],
							reason: "Проверка блока секрета в previewSettingsDiff",
						},
					}),
				/Секретный ключ/,
			);
		}
	});
});
