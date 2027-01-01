/**
 * Batch553 — Honest telephonyGatewayConfig (Layer-0 8bi) verification suite.
 *
 * Proves:
 * - No env keys / no DB provider => fallbackProvider: null, cloudWebhookActive: false (never fake "mango" or true)
 * - Explicit env provider without credentials => cloudWebhookActive: false
 * - Real env credentials (Mango key+salt) => cloudWebhookActive: true
 * - DB clinicSettingsV2 provider without vault secret => cloudWebhookActive: false
 * - DB clinicSettingsV2 provider with vault secret => cloudWebhookActive: true
 * - Generic integrations.telephony.api_key alone without provider => fallbackProvider: null, cloudWebhookActive: false
 * - Provider-specific vault secret without provider setting => inferred honestly
 * - Asterisk in DB setting is local PBX, not cloud webhook
 * - Tenant isolation: Org B never inherits Org A DB provider
 * - initiateOutboundCall returns dispatched:false, provider:"none" when unconfigured
 */

import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { organizations } from "../../db/schema.js";
import { clinicEncryptedSecrets, clinicSettingsV2 } from "../../db/schema/settingsV2.js";
import { TelephonyGatewayService } from "../../services/telephony/telephonyGatewayService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const ENV_KEYS = [
	"TELEPHONY_PROVIDER",
	"MANGO_API_KEY",
	"MANGO_VPBX_API_KEY",
	"MANGO_API_SALT",
	"TELEPHONY_WEBHOOK_SECRET",
	"ZADARMA_API_KEY",
	"ZADARMA_API_SECRET",
	"UIS_API_KEY",
	"COMAGIC_API_KEY",
	"MEGAFON_VPBX_CRM_TOKEN",
	"MEGAFON_CRM_TOKEN",
	"BEELINE_OATS_API_TOKEN",
	"BEELINE_VPBX_TOKEN",
	"MTS_EXOLVE_API_KEY",
	"EXOLVE_API_KEY",
	"MTS_EXOLVE_WEBHOOK_SECRET",
	"EXOLVE_API_SECRET",
	"SIPUNI_API_SECRET",
	"SIPUNI_USER_ID",
	"ROSTELECOM_VPBX_SIGN_KEY",
	"ROSTELECOM_VPBX_CLIENT_ID",
	"PBX_FORCE_ONLINE",
	"PBX_FORCE_OFFLINE",
	"ASTERISK_HOST",
	"ASTERISK_AMI_HOST",
	"ASTERISK_AMI_SECRET",
] as const;

const NAMESPACE = "batch553TelephonyHonest";
const ORG_EMPTY = fixtureUuid(NAMESPACE, 1);
const ORG_DB_NO_SECRET = fixtureUuid(NAMESPACE, 2);
const ORG_DB_WITH_SECRET = fixtureUuid(NAMESPACE, 3);
const ORG_GENERIC_KEY = fixtureUuid(NAMESPACE, 4);
const ORG_SIPUNI_SECRET_ONLY = fixtureUuid(NAMESPACE, 5);
const ORG_ASTERISK_SETTING = fixtureUuid(NAMESPACE, 6);
const ALL_ORGS = [
	ORG_EMPTY,
	ORG_DB_NO_SECRET,
	ORG_DB_WITH_SECRET,
	ORG_GENERIC_KEY,
	ORG_SIPUNI_SECRET_ONLY,
	ORG_ASTERISK_SETTING,
];

function snapshotEnv(): Map<string, string | undefined> {
	const snap = new Map<string, string | undefined>();
	for (const k of ENV_KEYS) {
		snap.set(k, process.env[k]);
	}
	return snap;
}

function clearTelephonyEnv(): void {
	for (const k of ENV_KEYS) {
		delete process.env[k];
	}
}

function restoreEnv(snap: Map<string, string | undefined>): void {
	for (const [k, v] of snap.entries()) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
}

describe("Batch553: honest telephonyGatewayConfig (Layer-0 8bi)", () => {
	const savedEnv = snapshotEnv();

	before(async () => {
		await purgeFixtureOrganizations(ALL_ORGS);
		for (const [idx, orgId] of ALL_ORGS.entries()) {
			await withFixtureTenant(orgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: orgId, name: `Batch553 Org ${idx + 1}` })
					.onConflictDoNothing();
			});
		}
		await withFixtureTenant(ORG_DB_NO_SECRET, async (tx) => {
			await tx.insert(clinicSettingsV2).values({
				organizationId: ORG_DB_NO_SECRET,
				scopeType: "org",
				scopeId: ORG_DB_NO_SECRET,
				settingKey: "integrations.telephony.provider",
				valueJson: "megafon",
			});
		});
		await withFixtureTenant(ORG_DB_WITH_SECRET, async (tx) => {
			await tx.insert(clinicSettingsV2).values({
				organizationId: ORG_DB_WITH_SECRET,
				scopeType: "org",
				scopeId: ORG_DB_WITH_SECRET,
				settingKey: "integrations.telephony.provider",
				valueJson: "megafon",
			});
			await tx.insert(clinicEncryptedSecrets).values({
				organizationId: ORG_DB_WITH_SECRET,
				scopeType: "org",
				scopeId: ORG_DB_WITH_SECRET,
				secretKey: "telephony.megafon.crm_token",
				providerGroup: "telephony",
				encryptedPayload: "v1:synthetic-ciphertext",
				encryptionKid: "test-kid-1",
				maskedHint: "••••",
			});
		});
		await withFixtureTenant(ORG_GENERIC_KEY, async (tx) => {
			await tx.insert(clinicEncryptedSecrets).values({
				organizationId: ORG_GENERIC_KEY,
				scopeType: "org",
				scopeId: ORG_GENERIC_KEY,
				secretKey: "integrations.telephony.api_key",
				providerGroup: "telephony",
				encryptedPayload: "v1:synthetic-generic",
				encryptionKid: "test-kid-1",
				maskedHint: "••••",
			});
		});
		await withFixtureTenant(ORG_SIPUNI_SECRET_ONLY, async (tx) => {
			await tx.insert(clinicEncryptedSecrets).values({
				organizationId: ORG_SIPUNI_SECRET_ONLY,
				scopeType: "org",
				scopeId: ORG_SIPUNI_SECRET_ONLY,
				secretKey: "telephony.sipuni.secret",
				providerGroup: "telephony",
				encryptedPayload: "v1:synthetic-sipuni",
				encryptionKid: "test-kid-1",
				maskedHint: "••••",
			});
		});
		await withFixtureTenant(ORG_ASTERISK_SETTING, async (tx) => {
			await tx.insert(clinicSettingsV2).values({
				organizationId: ORG_ASTERISK_SETTING,
				scopeType: "org",
				scopeId: ORG_ASTERISK_SETTING,
				settingKey: "integrations.telephony.provider",
				valueJson: "asterisk",
			});
		});
	});

	beforeEach(() => {
		clearTelephonyEnv();
		process.env.PBX_FORCE_OFFLINE = "1";
		TelephonyGatewayService.clearForcedFailoverCache();
	});

	afterEach(() => {
		clearTelephonyEnv();
		TelephonyGatewayService.clearForcedFailoverCache();
	});

	after(async () => {
		restoreEnv(savedEnv);
		await purgeFixtureOrganizations(ALL_ORGS);
	});

	it("returns fallbackProvider: null and cloudWebhookActive: false without env or DB provider", async () => {
		const status = await TelephonyGatewayService.evaluateTelephonyGatewayStatus(ORG_EMPTY);
		assert.equal(status.localPbxOnline, false);
		assert.equal(status.fallbackProvider, null);
		assert.equal(status.cloudWebhookActive, false);
		assert.equal(status.fallbackReason, "Локальная АТС недоступна, облачная АТС не настроена.");
		assert.equal(/mango|zadarma/i.test(status.fallbackReason ?? ""), false);

		const call = await TelephonyGatewayService.initiateOutboundCall({
			organizationId: ORG_EMPTY,
			callerPhone: { e164: "+79990001122", national10: "9990001122" },
			dryRun: true,
		});
		assert.equal(call.dispatched, false);
		assert.equal(call.provider, "none");
	});

	it("also returns cloudWebhookActive: false when local PBX is online without cloud provider", async () => {
		delete process.env.PBX_FORCE_OFFLINE;
		process.env.PBX_FORCE_ONLINE = "1";
		const status = await TelephonyGatewayService.evaluateTelephonyGatewayStatus(ORG_EMPTY);
		assert.equal(status.localPbxOnline, true);
		assert.equal(status.activeMode, "local_webrtc_sip");
		assert.equal(status.fallbackProvider, null);
		assert.equal(status.cloudWebhookActive, false);
	});

	it("reports explicit env provider without credentials as inactive", async () => {
		process.env.TELEPHONY_PROVIDER = "zadarma";
		const status = await TelephonyGatewayService.evaluateTelephonyGatewayStatus(ORG_EMPTY);
		assert.equal(status.fallbackProvider, "zadarma");
		assert.equal(status.cloudWebhookActive, false);
	});

	it("requires salt or webhook secret for Mango env activation", async () => {
		process.env.MANGO_API_KEY = "synthetic-mango-key";
		const partial = await TelephonyGatewayService.evaluateTelephonyGatewayStatus(ORG_EMPTY);
		assert.equal(partial.fallbackProvider, null);
		assert.equal(partial.cloudWebhookActive, false);

		process.env.MANGO_API_SALT = "synthetic-mango-salt";
		const active = await TelephonyGatewayService.evaluateTelephonyGatewayStatus(ORG_EMPTY);
		assert.equal(active.fallbackProvider, "mango");
		assert.equal(active.cloudWebhookActive, true);
		assert.ok(active.fallbackReason?.includes("mango"));
	});

	it("distinguishes DB provider without secret vs DB provider with vault secret and keeps tenant isolation", async () => {
		const noSecret = await TelephonyGatewayService.evaluateTelephonyGatewayStatus(ORG_DB_NO_SECRET);
		assert.equal(noSecret.fallbackProvider, "megafon");
		assert.equal(noSecret.cloudWebhookActive, false);

		const withSecret = await TelephonyGatewayService.evaluateTelephonyGatewayStatus(ORG_DB_WITH_SECRET);
		assert.equal(withSecret.fallbackProvider, "megafon");
		assert.equal(withSecret.cloudWebhookActive, true);

		// Tenant isolation: empty org never sees ORG_DB_WITH_SECRET's megafon config
		const isolated = await TelephonyGatewayService.evaluateTelephonyGatewayStatus(ORG_EMPTY);
		assert.equal(isolated.fallbackProvider, null);
		assert.equal(isolated.cloudWebhookActive, false);
	});

	it("does not guess a provider from generic integrations.telephony.api_key alone", async () => {
		const genericOnly = await TelephonyGatewayService.evaluateTelephonyGatewayStatus(ORG_GENERIC_KEY);
		assert.equal(genericOnly.fallbackProvider, null);
		assert.equal(genericOnly.cloudWebhookActive, false);
	});

	it("infers provider only from provider-specific vault key", async () => {
		const sipuni = await TelephonyGatewayService.evaluateTelephonyGatewayStatus(ORG_SIPUNI_SECRET_ONLY);
		assert.equal(sipuni.fallbackProvider, "sipuni");
		assert.equal(sipuni.cloudWebhookActive, true);
	});

	it("does not treat local asterisk setting as active cloud webhook", async () => {
		const ast = await TelephonyGatewayService.evaluateTelephonyGatewayStatus(ORG_ASTERISK_SETTING);
		assert.equal(ast.fallbackProvider, null);
		assert.equal(ast.cloudWebhookActive, false);
	});
});
