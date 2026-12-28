import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";
import Fastify from "fastify";
import { withTenantWriteCtx } from "../../db/rls.js";
import { organizations } from "../../db/schema.js";
import { clinicEncryptedSecrets } from "../../db/schema/settingsV2.js";
import {
	authenticatePbxWebhook,
	isForbiddenPrivateIp,
	normalizePhoneNumber,
	validateSsrfSafeRecordingUrl,
} from "../../routes/telephony/index.js";
import {
	resolveOrgTelephonySecrets,
	TelephonySecretDecryptError,
} from "../../services/telephony/telephonySecurity.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { checkReplayTimestamp } from "../../routes/telephony/telephonyEngine.js";
import { getAudioCachePath } from "../../routes/telephony/telephonyRecordingStreamHandler.js";
import { TelephonyGatewayService } from "../../services/telephony/telephonyGatewayService.js";
import { fixtureUuid, purgeFixtureOrganizations, withFixtureTenant } from "../support/fixtureOrganizations.js";

const TEST_MANGO_ORG_ID = fixtureUuid("telephonySecurityMango", 1);
const TEST_CACHE_ORG_ID = fixtureUuid("telephonySecurityCache", 1);
const TEST_CACHE_EVENT_ID = fixtureUuid("telephonySecurityCache", 2);

describe("IP Telephony Phone Normalization & E.164 Standards", () => {
	test("normalizes standard Russian 11-digit mobile numbers with +7 and 8", () => {
		const res1 = normalizePhoneNumber("+7 (999) 123-45-67");
		assert.equal(res1.isValid, true);
		assert.equal(res1.e164, "+79991234567");
		assert.equal(res1.national10, "9991234567");

		const res2 = normalizePhoneNumber("8 (999) 123-45-67");
		assert.equal(res2.isValid, true);
		assert.equal(res2.e164, "+79991234567");
		assert.equal(res2.national10, "9991234567");
	});

	test("normalizes 10-digit national numbers to +7", () => {
		const res = normalizePhoneNumber("9991234567");
		assert.equal(res.isValid, true);
		assert.equal(res.e164, "+79991234567");
		assert.equal(res.national10, "9991234567");
	});

	test("handles short or invalid numbers gracefully without crash", () => {
		const res1 = normalizePhoneNumber("");
		assert.equal(res1.isValid, false);

		const res2 = normalizePhoneNumber("123");
		assert.equal(res2.isValid, false);

		const res3 = normalizePhoneNumber(null);
		assert.equal(res3.isValid, false);
	});
});

describe("Telephony Audio Recording SSRF Mitigation & Private IP Defense", () => {
	test("identifies and blocks private, loopback, link-local, and cloud metadata IPs", () => {
		assert.equal(isForbiddenPrivateIp("127.0.0.1"), true);
		assert.equal(isForbiddenPrivateIp("10.0.1.5"), true);
		assert.equal(isForbiddenPrivateIp("192.168.1.1"), true);
		assert.equal(isForbiddenPrivateIp("172.16.0.1"), true);
		assert.equal(isForbiddenPrivateIp("169.254.169.254"), true); // AWS IMDS
		assert.equal(isForbiddenPrivateIp("::1"), true);
		assert.equal(isForbiddenPrivateIp("fc00::1"), true);
	});

	test("allows legitimate public IP addresses", () => {
		assert.equal(isForbiddenPrivateIp("8.8.8.8"), false);
		assert.equal(isForbiddenPrivateIp("1.1.1.1"), false);
		assert.equal(isForbiddenPrivateIp("213.180.204.62"), false); // Yandex
	});

	test("validateSsrfSafeRecordingUrl rejects non-http protocols (file:, javascript:, data:)", async () => {
		const fileUrl = await validateSsrfSafeRecordingUrl("file:///etc/passwd");
		assert.equal(fileUrl.valid, false);

		const jsUrl = await validateSsrfSafeRecordingUrl("javascript:alert(1)");
		assert.equal(jsUrl.valid, false);

		const dataUrl = await validateSsrfSafeRecordingUrl("data:text/html,evil");
		assert.equal(dataUrl.valid, false);
	});
});

describe("Mango Office PBX Signature Verification", () => {
	test("verifies Mango HMAC-SHA256 signature calculated from vpbx_api_key + json + api_salt", async () => {
		const vpbxApiKey = "test-vpbx-api-key-12345";
		const apiSalt = "test-api-salt-secret-999";
		const jsonStr = JSON.stringify({ entry_id: "entry-001", call_id: "mango-call-123" });
		const sign = createHash("sha256").update(`${vpbxApiKey}${jsonStr}${apiSalt}`).digest("hex");

		const prevSalt = process.env.MANGO_API_SALT;
		process.env.MANGO_API_SALT = apiSalt;

		try {
			const mockReq = {
				headers: {},
				query: {},
				body: {
					vpbx_api_key: vpbxApiKey,
					sign,
					json: jsonStr,
				},
				log: { warn: () => {}, error: () => {} },
				ip: "127.0.0.1",
				url: "/telephony/webhook",
			} as unknown as Parameters<typeof authenticatePbxWebhook>[0];

			const mockReply = {
				status: () => mockReply,
				send: () => mockReply,
			} as unknown as Parameters<typeof authenticatePbxWebhook>[1];

			const payload = {
				vpbx_api_key: vpbxApiKey,
				sign,
			};

			const isValid = await authenticatePbxWebhook(mockReq, mockReply, TEST_MANGO_ORG_ID, payload);
			assert.equal(isValid, true);
		} finally {
			if (prevSalt !== undefined) process.env.MANGO_API_SALT = prevSalt;
			else delete process.env.MANGO_API_SALT;
		}
	});

	test("verifies Mango signature when body is urlencoded string", async () => {
		const vpbxApiKey = "test-vpbx-api-key-12345";
		const apiSalt = "test-api-salt-secret-999";
		const jsonStr = JSON.stringify({ entry_id: "entry-002", call_id: "mango-call-456" });
		const sign = createHash("sha256").update(`${vpbxApiKey}${jsonStr}${apiSalt}`).digest("hex");

		const prevSalt = process.env.MANGO_API_SALT;
		process.env.MANGO_API_SALT = apiSalt;

		try {
			const bodyStr = `vpbx_api_key=${encodeURIComponent(vpbxApiKey)}&sign=${sign}&json=${encodeURIComponent(jsonStr)}`;

			const mockReq = {
				headers: {},
				query: {},
				body: bodyStr,
				log: { warn: () => {}, error: () => {} },
				ip: "127.0.0.1",
				url: "/telephony/webhook",
			} as unknown as Parameters<typeof authenticatePbxWebhook>[0];

			const mockReply = {
				status: () => mockReply,
				send: () => mockReply,
			} as unknown as Parameters<typeof authenticatePbxWebhook>[1];

			const payload = {
				vpbx_api_key: vpbxApiKey,
				sign,
			};

			const isValid = await authenticatePbxWebhook(mockReq, mockReply, TEST_MANGO_ORG_ID, payload);
			assert.equal(isValid, true);
		} finally {
			if (prevSalt !== undefined) process.env.MANGO_API_SALT = prevSalt;
			else delete process.env.MANGO_API_SALT;
		}
	});

	test("rejects forged or tampered Mango signature", async () => {
		const vpbxApiKey = "test-vpbx-api-key-12345";
		const apiSalt = "test-api-salt-secret-999";
		const jsonStr = JSON.stringify({ entry_id: "entry-001", call_id: "mango-call-123" });
		const forgedSign = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";

		const prevSalt = process.env.MANGO_API_SALT;
		process.env.MANGO_API_SALT = apiSalt;

		try {
			let statusSent = 0;
			const mockReq = {
				headers: {},
				query: {},
				body: {
					vpbx_api_key: vpbxApiKey,
					sign: forgedSign,
					json: jsonStr,
				},
				log: { warn: () => {}, error: () => {} },
				ip: "127.0.0.1",
				url: "/telephony/webhook",
			} as unknown as Parameters<typeof authenticatePbxWebhook>[0];

			const mockReply = {
				status: (code: number) => { statusSent = code; return mockReply; },
				send: () => mockReply,
			} as unknown as Parameters<typeof authenticatePbxWebhook>[1];

			const payload = {
				vpbx_api_key: vpbxApiKey,
				sign: forgedSign,
			};

			const isValid = await authenticatePbxWebhook(mockReq, mockReply, TEST_MANGO_ORG_ID, payload);
			assert.equal(isValid, false);
			assert.equal(statusSent, 401);
		} finally {
			if (prevSalt !== undefined) process.env.MANGO_API_SALT = prevSalt;
			else delete process.env.MANGO_API_SALT;
		}
	});
});

describe("Telephony Webhook Replay Protection", () => {
	test("rejects timestamps older than 300 seconds for ringing/in-flight calls", () => {
		const oldTimestamp = Math.floor(Date.now() / 1000) - 350;
		const result = checkReplayTimestamp({ timestamp: oldTimestamp, event: "ringing" });
		assert.equal(result.valid, false);
		assert.match(result.reason || "", /drift window exceeded/i);
	});

	test("accepts timestamps within 300-second window", () => {
		const freshTimestamp = Math.floor(Date.now() / 1000) - 5;
		const result = checkReplayTimestamp({ timestamp: freshTimestamp });
		assert.equal(result.valid, true);
	});

	test("allows drift window up to 3600s for ended/CDR calls with long call duration (>300s)", () => {
		const pastTimestamp = Math.floor(Date.now() / 1000) - 600; // 10 minutes ago
		const result = checkReplayTimestamp({
			timestamp: pastTimestamp,
			event: "ended",
			duration: 600,
		});
		assert.equal(result.valid, true);
	});

	test("rejects ended call timestamp older than 3600s (>1 hour)", () => {
		const ancientTimestamp = Math.floor(Date.now() / 1000) - 3700;
		const result = checkReplayTimestamp({
			timestamp: ancientTimestamp,
			event: "ended",
		});
		assert.equal(result.valid, false);
		assert.match(result.reason || "", /drift window exceeded/i);
	});
});

describe("Telephony Recording Cache Path Traversal Mitigation", () => {
	test("allows valid UUID orgId and eventId", () => {
		const orgId = TEST_CACHE_ORG_ID;
		const eventId = TEST_CACHE_EVENT_ID;
		const p = getAudioCachePath(orgId, eventId);
		assert.ok(p.includes(orgId));
		assert.ok(p.endsWith(`${eventId}.audio`));
	});

	test("throws error when orgId contains path traversal attack vector", () => {
		assert.throws(
			() => getAudioCachePath("../../etc", TEST_CACHE_EVENT_ID),
			/Invalid audio cache parameters/,
		);
	});

	test("throws error when eventId contains path traversal attack vector", () => {
		assert.throws(
			() => getAudioCachePath(TEST_CACHE_ORG_ID, "../../../passwd"),
			/Invalid audio cache parameters/,
		);
	});
});

describe("Telephony Gateway Failover Persistence", () => {
	test("sets in-memory and persists failover flag across calls", async () => {
		const orgId = fixtureUuid("telephonyGatewayFailover", 1);
		await purgeFixtureOrganizations([orgId]);
		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: orgId, name: "Клиника Telephony Failover" })
					.onConflictDoNothing();
			});
			TelephonyGatewayService.clearForcedFailoverCache();
			await TelephonyGatewayService.setForcedFailover(orgId, true);
			const status = await TelephonyGatewayService.evaluateTelephonyGatewayStatus(orgId);
			assert.equal(status.activeMode, "cloud_webhooks");
			assert.equal(status.localPbxOnline, false);

			// Reset back
			await TelephonyGatewayService.setForcedFailover(orgId, false);
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});
});

describe("Wave 4 fail-closed Vault: telephonySecurity", () => {
	test("returns 500 TELEPHONY_SECRET_DECRYPT_FAILED on corrupted vault secret without falling back to legacy flags or env", async () => {
		const orgId = fixtureUuid("telephonySecurityVaultW4", 1);
		const prevEnv = process.env.TELEPHONY_WEBHOOK_SECRET;
		const prevNodeEnv = process.env.NODE_ENV;
		const legacySecret = "legacy-flag-megafon-must-not-verify";
		const envSecret = "global-env-telephony-must-not-verify";
		process.env.NODE_ENV = "production";
		process.env.TELEPHONY_WEBHOOK_SECRET = envSecret;

		const app = Fastify({ logger: false });
		app.post("/pbx-check", async (req, reply) => {
			const ok = await authenticatePbxWebhook(req, reply, orgId, {
				crm_token: legacySecret,
			});
			if (!ok) return;
			return reply.status(200).send({ ok: true });
		});
		await app.ready();

		await purgeFixtureOrganizations([orgId]);
		try {
			await withTenantWriteCtx(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника битого ключа телефонии",
					workspaceFeatureFlags: { megafonCrmToken: legacySecret },
				});
				await tx.insert(clinicEncryptedSecrets).values({
					organizationId: orgId,
					scopeType: "org",
					scopeId: orgId,
					secretKey: "telephony.megafon.crm_token",
					providerGroup: "telephony",
					encryptedPayload: "corrupted:not-valid-aes-gcm-payload",
					encryptionKid: "corrupt-kid",
					maskedHint: "***bad",
				});
			});

			await assert.rejects(
				() => resolveOrgTelephonySecrets(orgId),
				(err: unknown) => {
					assert.ok(err instanceof TelephonySecretDecryptError);
					assert.equal(err.code, "TELEPHONY_SECRET_DECRYPT_FAILED");
					assert.equal(err.statusCode, 500);
					assert.equal(err.message.includes("telephony.megafon.crm_token"), false);
					return true;
				},
			);

			const res = await app.inject({
				method: "POST",
				url: "/pbx-check",
				headers: { "x-dente-webhook-secret": envSecret },
				payload: {},
			});
			assert.equal(res.statusCode, 500, res.body);
			assert.equal(res.json().error, "TELEPHONY_SECRET_DECRYPT_FAILED");
			assert.equal(res.body.includes(legacySecret), false);
			assert.equal(res.body.includes(envSecret), false);

			// Missing vault row -> empty object (no 500), valid vault row -> resolved secret
			const orgValid = fixtureUuid("telephonySecurityVaultW4", 2);
			const orgMissing = fixtureUuid("telephonySecurityVaultW4", 3);
			await purgeFixtureOrganizations([orgValid, orgMissing]);
			try {
				await withTenantWriteCtx(orgValid, async (tx) => {
					await tx.insert(organizations).values({
						id: orgValid,
						name: "Клиника валидного ключа телефонии",
					});
					await upsertClinicSecret({
						organizationId: orgValid,
						scopeType: "org",
						scopeId: orgValid,
						secretKey: "telephony.megafon.crm_token",
						providerGroup: "telephony",
						plaintextValue: "valid-megafon-token-2026",
						changeSource: "api",
						tx,
					});
				});
				await withTenantWriteCtx(orgMissing, async (tx) => {
					await tx.insert(organizations).values({
						id: orgMissing,
						name: "Клиника без ключа телефонии",
					});
				});
				const validSecrets = await resolveOrgTelephonySecrets(orgValid);
				assert.equal(validSecrets.megafonCrmToken, "valid-megafon-token-2026");
				const missingSecrets = await resolveOrgTelephonySecrets(orgMissing);
				assert.equal(missingSecrets.megafonCrmToken, undefined);
			} finally {
				await purgeFixtureOrganizations([orgValid, orgMissing]);
			}
		} finally {
			await app.close();
			if (prevEnv === undefined) delete process.env.TELEPHONY_WEBHOOK_SECRET;
			else process.env.TELEPHONY_WEBHOOK_SECRET = prevEnv;
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevNodeEnv;
			await purgeFixtureOrganizations([orgId]);
		}
	});
});
