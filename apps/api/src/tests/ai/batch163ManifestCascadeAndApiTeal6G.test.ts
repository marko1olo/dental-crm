/**
 * @file apps/api/src/tests/ai/batch163ManifestCascadeAndApiTeal6G.test.ts
 * @description 6G regression & mutation-killing test suite for Batch163:
 * 1. Unknown future model ID (`"vendor-x-2029-ultra"`) routes cleanly via
 *    `ModelManifestV2.modelProviders`, `providerDefaults`, and slot `provider`
 *    without any hardcoded prefix knowledge in `clinicalModelRouter.ts` or
 *    `manifestCascadeHelper.ts`.
 * 2. `classifyDirectCascadeProvider` & `resolveActivePreferredModelForProvider`
 *    prioritize manifest declarations (`modelProviders`, `providerDefaults`, slot `provider`)
 *    over legacy family prefixes and skip conflicting/deprecated entries.
 * 3. `resolveManifestModelForbidsTemperature` & `resolveManifestProviderDefaultModel`
 *    honor manifest capability flags and live provider defaults.
 * 4. Custom BYOK routing for future provider aliases resolves defaults from the live manifest
 *    (and fails closed under `rf_only`).
 * 5. Server HTML/formatters emit WCAG-safe `#0f766e` (never failing `#0d9488`) for
 *    reconciliation verdict color and default chair accent creation.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { BundleReconciliationResponse } from "@dental/shared";
import {
	applyModelManifestV2,
	resetModelAvailabilityOutcomes,
	resetModelManifestV2Cache,
	SEED_MODEL_MANIFEST_V2,
} from "../../ai/modelManifestV2.js";
import { routeClinicalTask } from "../../ai/clinicalModelRouter.js";
import {
	classifyDirectCascadeProvider,
	resolveActivePreferredModelForProvider,
	resolveManifestDeclaredModelProvider,
	resolveManifestModelForbidsTemperature,
	resolveManifestProviderDefaultModel,
} from "../../ai/router/manifestCascadeHelper.js";
import { buildBundleReconciliationHtml } from "../../migration/reconcileModules/reconcileFormatters.pure.js";
import { handleManageClinicSettingsCatalog } from "../../ai/dentalTools/databaseModules/manageClinicSettingsCatalogTool.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { chairs, clinics, organizations } from "../../db/schema.js";
import { eq } from "drizzle-orm";
import { isPlainRecord } from "../../lib/safeHttpJson.js";

function makeBalancedReconciliation(): BundleReconciliationResponse {
	return {
		bundleId: "bundle-b163",
		generatedAt: "2026-12-30T12:00:00.000Z",
		balanced: true,
		sourceMoneyTotalKopecks: "150000",
		loadedMoneyTotalKopecks: "150000",
		quarantinedMoneyTotalKopecks: "0",
		sourceAdvancesKopecks: "0",
		loadedAdvancesKopecks: "0",
		sourceDebtsKopecks: "0",
		loadedDebtsKopecks: "0",
		runReports: [],
	};
}

describe("Batch163 — Timeless Manifest Cascade & Server Teal Contrast (6G)", () => {
	beforeEach(() => {
		resetModelManifestV2Cache();
		resetModelAvailabilityOutcomes();
	});

	afterEach(() => {
		resetModelManifestV2Cache();
		resetModelAvailabilityOutcomes();
	});

	it("1. Routes future unknown model 'vendor-x-2029-ultra' strictly from manifest modelProviders without prefix hardcoding", () => {
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 1631,
			modelProviders: {
				"vendor-x-2029-ultra": "vendor_x",
				"vendor-g-2029-chat": "gemini",
				"vendor-q-2029-fast": "groq",
			},
			modelCapabilities: {
				"vendor-x-2029-ultra": { forbidsTemperature: true },
			},
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				chairside_fast: {
					models: ["vendor-x-2029-ultra", "vendor-q-2029-fast"],
					provider: "agentrouter",
					maxOutputTokens: 4096,
				},
				clinical_reasoning: {
					models: ["vendor-x-2029-ultra", "vendor-g-2029-chat"],
					provider: "agentrouter",
					maxOutputTokens: 8192,
				},
			},
		});

		const fastDecision = routeClinicalTask({
			messages: [{ role: "user", content: "Кто записан на сегодня?" }],
			speedMode: "turbo",
		});
		assert.equal(fastDecision.model, "vendor-x-2029-ultra");
		assert.equal(fastDecision.provider, "vendor_x");
		assert.equal(resolveManifestDeclaredModelProvider("vendor-x-2029-ultra"), "vendor_x");
		assert.equal(resolveManifestModelForbidsTemperature("vendor-x-2029-ultra"), true);
		assert.equal(resolveManifestModelForbidsTemperature("unlisted-model-2029"), null);

		const fallbackFast = routeClinicalTask({
			messages: [{ role: "user", content: "Кто записан на сегодня?" }],
			speedMode: "turbo",
			isModelBanned: (m) => m === "vendor-x-2029-ultra",
		});
		assert.equal(fallbackFast.model, "vendor-q-2029-fast");
		assert.equal(fallbackFast.provider, "groq");

		const fallbackDeep = routeClinicalTask({
			messages: [{ role: "user", content: "Составь план лечения имплантации зуба 36" }],
			speedMode: "deep_reasoning",
			isModelBanned: (m) => m === "vendor-x-2029-ultra",
		});
		assert.equal(fallbackDeep.model, "vendor-g-2029-chat");
		assert.equal(fallbackDeep.provider, "gemini");
	});

	it("2. Resolves provider from live providerDefaults and slot provider before legacy prefix heuristics", () => {
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 1632,
			modelProviders: {},
			providerDefaults: {
				...SEED_MODEL_MANIFEST_V2.providerDefaults,
				gemini: "aurora-flash-2029",
				groq: "velocity-fast-2029",
				openai: "solaris-pro-2029",
			},
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				chairside_fast: {
					models: ["velocity-fast-2029", "vendor-z-2029-direct", "llama-99-alias-owned-by-slot"],
					provider: "vendor_z",
					maxOutputTokens: 4096,
				},
				clinical_reasoning: {
					models: ["aurora-flash-2029"],
					provider: "agentrouter",
					maxOutputTokens: 8192,
				},
				rf_chairside_fast: {
					models: ["sovereign-ru-2029"],
					provider: "yandexgpt",
					maxOutputTokens: 4096,
				},
			},
		});

		// Verify modelProviders empty & non-gemini slot prefers providerDefaults.gemini over legacy gemini-* in other slots
		assert.equal(classifyDirectCascadeProvider("aurora-flash-2029"), "gemini");
		assert.equal(classifyDirectCascadeProvider("velocity-fast-2029"), "groq");
		assert.equal(resolveActivePreferredModelForProvider("gemini"), "aurora-flash-2029");
		assert.equal(resolveActivePreferredModelForProvider("groq"), "velocity-fast-2029");
		assert.equal(resolveActivePreferredModelForProvider("openai"), "solaris-pro-2029");
		assert.equal(resolveManifestProviderDefaultModel("openai"), "solaris-pro-2029");
		assert.equal(
			resolveManifestProviderDefaultModel("nonexistent_vendor_2029", { allowSeedFallback: false }),
			null,
		);

		const fastViaDefault = routeClinicalTask({
			messages: [{ role: "user", content: "Свободные окна завтра" }],
			speedMode: "turbo",
		});
		assert.equal(fastViaDefault.model, "velocity-fast-2029");
		assert.equal(fastViaDefault.provider, "groq");

		const fastViaSlotProvider = routeClinicalTask({
			messages: [{ role: "user", content: "Свободные окна завтра" }],
			speedMode: "turbo",
			isModelBanned: (m) => m === "velocity-fast-2029",
		});
		assert.equal(fastViaSlotProvider.model, "vendor-z-2029-direct");
		assert.equal(fastViaSlotProvider.provider, "vendor_z");

		// Even when a model name starts with a legacy prefix ("llama-"), non-generic slot.provider wins
		const legacyPrefixedSlotOverride = routeClinicalTask({
			messages: [{ role: "user", content: "Свободные окна завтра" }],
			speedMode: "turbo",
			isModelBanned: (m) => m === "velocity-fast-2029" || m === "vendor-z-2029-direct",
		});
		assert.equal(legacyPrefixedSlotOverride.model, "llama-99-alias-owned-by-slot");
		assert.equal(legacyPrefixedSlotOverride.provider, "vendor_z");

		const deepViaDefault = routeClinicalTask({
			messages: [{ role: "user", content: "Протокол операции на зубе 46" }],
			speedMode: "deep_reasoning",
		});
		assert.equal(deepViaDefault.model, "aurora-flash-2029");
		assert.equal(deepViaDefault.provider, "gemini");

		// Custom BYOK for unlisted vendor falls back to manifest provider/slot instead of hardcoded literal
		const customByok = routeClinicalTask({
			messages: [{ role: "user", content: "Привет" }],
			modelRoutingMode: "custom_byok",
			byokProvider: "vendor_z",
			byokApiKey: "sk-synth-vendor-z-2029",
		});
		assert.equal(customByok.provider, "vendor_z");
		assert.equal(customByok.model, "velocity-fast-2029");

		// Unknown future BYOK vendor still fails closed under rf_only
		assert.throws(
			() =>
				routeClinicalTask({
					messages: [{ role: "user", content: "Привет" }],
					privacyMode: "rf_only",
					modelRoutingMode: "custom_byok",
					byokProvider: "vendor_z",
					byokApiKey: "sk-synth-vendor-z-2029",
				}),
			/rf_only/i,
		);
	});

	it("3. resolveActivePreferredModelForProvider skips conflicting modelProviders entries and honors slot.provider", () => {
		applyModelManifestV2({
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 1633,
			modelProviders: {
				"openai-hijacked-by-other": "other_vendor",
			},
			slots: {
				...SEED_MODEL_MANIFEST_V2.slots,
				chairside_fast: {
					models: ["openai-hijacked-by-other", "vendor-x-2029-slot-default"],
					provider: "vendor_x",
					maxOutputTokens: 4096,
				},
				clinical_reasoning: {
					models: ["openai-hijacked-by-other", "gpt-99-real-openai"],
					provider: "agentrouter",
					maxOutputTokens: 8192,
				},
			},
		});

		assert.equal(
			resolveActivePreferredModelForProvider("vendor_x"),
			"vendor-x-2029-slot-default",
		);
		// A model declared under another provider must NOT be returned for vendor_x
		assert.notEqual(
			resolveActivePreferredModelForProvider("vendor_x"),
			"openai-hijacked-by-other",
		);
	});

	it("4. buildBundleReconciliationHtml emits WCAG #0f766e on balanced reports (never failing #0d9488)", () => {
		const html = buildBundleReconciliationHtml({
			bundleTitle: "Перенос тестовой клиники",
			vendorName: "Архив",
			generatedAtIso: "2026-12-30T12:00:00.000Z",
			report: makeBalancedReconciliation(),
		});
		assert.equal(html.includes("#0f766e"), true);
		assert.equal(html.includes("#0d9488"), false);
	});

	it("5. upsert_chair creates new chairs with WCAG #0f766e default accent instead of #0d9488", async () => {
		const testOrgId = "00000000-0000-4000-8000-0000000b1630";
		const hasClinicRow = await withTenantWriteCtx(testOrgId, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: testOrgId,
					name: "Тестовая клиника B163",
					slug: `b163-${Date.now()}`,
					clinicMode: "solo_doctor",
				})
				.onConflictDoNothing();
			const existingClinics = await tx
				.select({ id: clinics.id })
				.from(clinics)
				.where(eq(clinics.organizationId, testOrgId))
				.limit(1);
			return existingClinics.length > 0;
		});

		let createdChairId: string | null = null;
		try {
			const rawRes: unknown = await handleManageClinicSettingsCatalog(
				{
					action: "upsert_chair",
					name: "Кабинет B163",
					confirmed: true,
				},
				{
					organizationId: testOrgId,
					userId: "00000000-0000-4000-8000-0000000b1631",
					userRole: "owner",
					isSoloDoctor: true,
				},
			);
			assert.equal(isPlainRecord(rawRes), true);
			if (!isPlainRecord(rawRes)) {
				throw new Error("Expected object result from upsert_chair");
			}
			assert.equal(rawRes.success, true);
			const chairId = rawRes.chairId;
			assert.equal(typeof chairId, "string");
			if (typeof chairId !== "string" || chairId.length === 0) {
				throw new Error("Expected non-empty chairId from upsert_chair");
			}
			createdChairId = chairId;

			const rows = await withTenantWriteCtx(testOrgId, (tx) =>
				tx
					.select({ color: chairs.color })
					.from(chairs)
					.where(eq(chairs.id, chairId)),
			);
			assert.equal(rows[0]?.color, "#0f766e");
		} finally {
			await withTenantWriteCtx(testOrgId, async (tx) => {
				if (createdChairId) {
					await tx.delete(chairs).where(eq(chairs.id, createdChairId));
				}
				if (!hasClinicRow) {
					await tx.delete(clinics).where(eq(clinics.organizationId, testOrgId));
					await tx.delete(organizations).where(eq(organizations.id, testOrgId));
				}
			});
		}
	});
});
