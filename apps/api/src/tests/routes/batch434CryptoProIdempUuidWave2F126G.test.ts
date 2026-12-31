/**
 * batch434CryptoProIdempUuidWave2F126G.test.ts
 *
 * Batch434 6G real PostgreSQL 18 + FORCE RLS regression & adversarial suite:
 * 1. CryptoPro `POST /api/cryptopro/native/sign` idempotency:
 *    - Standalone (no idempotencyPlugin): persists in `idempotency_keys`, runs `signDetached`
 *      strictly OUTSIDE any PG transaction, commits audit_events + completed idempotency atomically,
 *      replays identical signature even if CSP becomes unavailable, returns 409 on payload collision
 *      and fresh in_flight rows, evicts lock on CryptoPro errors so retries succeed, enforces RBAC/404
 *      before replay (zero cross-tenant oracle).
 *    - With `idempotencyPlugin`: zero self-deadlock 409, single signDetached invocation, atomic replay.
 * 2. Wave 2 `UUID_REGEX` -> SSOT `isValidUuid`: strict no-whitespace preservation across
 *    `getDocumentById`, `patientIdParamSchema`, `guaranteeLetterFormatters.isValidUuid`,
 *    `findStaffUserById`, `saveImagingMeasurementsForStudy`, `parseImagingManifest`.
 * 3. Audit02 F-12 webhook security:
 *    - `verifyWebhookSecret`: rejects `?secret=` (401), sanitizes URL in warn log, refuses JSON.stringify HMAC fallback.
 *    - `diagnocat` & `flexbe`: verify HMAC-SHA256 against exact raw non-canonical whitespace bytes (`rawBody`).
 *    - `whatsappWebhookRoutes`: rejects missing `rawBody` with parsed JS object body (`401`).
 *    - `verifyClinicMedflexSignature`: rejects HMAC signature without `rawBody` (`false`).
 *    - `vk/webhookRoute`: two anonymous messages with identical 70-char prefix and different tails
 *      create 2 distinct rows (full SHA-256 hash), exact retry deduplicated.
 *    - `telegram/webhookIngress`: chunked `Transfer-Encoding: chunked` request >256KB without
 *      `Content-Length` rejected with HTTP 413 by Fastify native `bodyLimit`.
 * 4. FORCE RLS isolation across Org A / Org B (`withTxLocalRlsTesterRole`).
 */

import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import http from "node:http";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import {
	CryptoProCliError,
	type CryptoProCertInfo,
} from "../../crypto/cryptoProCliEngine.js";
import { endPool, transactionStorage } from "../../db/client.js";
import { getDocumentById } from "../../db/documentQuery.js";
import { saveImagingMeasurementsForStudy } from "../../db/imagingMeasurementsQuery.js";
import {
	auditEvents,
	denteVkBotConfigs,
	generatedDocuments,
	idempotencyKeys,
	imagingStudies,
	messengerInboundEvents,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import {
	clearInMemoryIdempotencyCache,
	idempotencyPlugin,
} from "../../plugins/idempotencyPlugin.js";
import { findStaffUserById } from "../../routes/auth/loginModules/pin/staffPinVerification.js";
import { patientIdParamSchema } from "../../routes/communicationRoutes/types.js";
import { registerCryptoProNativeRoutes } from "../../routes/cryptoProNativeRoutes.js";
import { parseImagingManifest } from "../../routes/imaging/manifestParser.js";
import { isValidUuid as isGuaranteeUuid } from "../../routes/insuranceRoutes/guaranteeLetterModules/guaranteeLetterFormatters.js";
import { registerDiagnocatIntegrationRoutes } from "../../routes/integrations/diagnocat.js";
import { registerFlexbeRoutes } from "../../routes/integrations/flexbe.js";
import { verifyClinicMedflexSignature } from "../../routes/integrations/prodoctorov/hmacSignatureAuth.js";
import { registerTelegramWebhookRoutes } from "../../routes/telegram/webhookIngress.js";
import { registerVkWebhookRoute } from "../../routes/vk/webhookRoute.js";
import { registerWhatsappWebhookRoutes } from "../../routes/whatsappWebhookRoutes.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { verifyWebhookSecret } from "../../security/webhookAuth.js";
import { OmnichannelTokenVault } from "../../services/bots/OmnichannelTokenVault.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = "batch434CryptoProIdempUuidWave2F126G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const DOCTOR_A = fixtureUuid(NS, 11);
const OWNER_NON_MED_A = fixtureUuid(NS, 12);
const DOCTOR_B = fixtureUuid(NS, 13);
const PATIENT_A = fixtureUuid(NS, 21);
const PATIENT_B = fixtureUuid(NS, 22);
const DOC_A = fixtureUuid(NS, 31);
const DOC_B = fixtureUuid(NS, 32);
const STUDY_A = fixtureUuid(NS, 41);

const TEST_AUTH_SECRET = "batch434-auth-secret-32chars-min!!".padEnd(48, "x");
const TEST_WEBHOOK_SECRET = "batch434-webhook-secret-xyz-2026";
const TEST_VK_SECRET = "batch434-vk-callback-secret-2026";
const TEST_WA_SECRET = "batch434-wa-meta-app-secret-2026";
const TEST_TG_SECRET = "batch434-tg-webhook-secret-2026";
const TEST_THUMBPRINT = "A1B2C3D4E5F60718293A4B5C6D7E8F9012345678";
const DOCTOR_A_SNILS = "12345678901";

function makeCert(overrides?: Partial<CryptoProCertInfo>): CryptoProCertInfo {
	return {
		thumbprint: TEST_THUMBPRINT,
		serialNumber: "00112233445566778899",
		subjectName: `CN=Врач Тестов А. В., SNILS=${DOCTOR_A_SNILS}`,
		doctorFullName: "Врач Тестов А. В.",
		doctorSnils: DOCTOR_A_SNILS,
		ogrn: null,
		ogrnip: null,
		inn: null,
		organizationName: null,
		issuerName: "CN=Тестовый УЦ",
		validFrom: "2024-01-01T00:00:00.000Z",
		validTo: "2030-01-01T00:00:00.000Z",
		hasPrivateKey: true,
		isValid: true,
		...overrides,
	};
}

function sendChunkedPost(
	port: number,
	path: string,
	headers: Record<string, string>,
	totalBytes: number,
): Promise<{ statusCode: number; body: string }> {
	return new Promise((resolve, reject) => {
		const req = http.request(
			{
				hostname: "127.0.0.1",
				port,
				path,
				method: "POST",
				headers: {
					"content-type": "application/json",
					"transfer-encoding": "chunked",
					...headers,
				},
			},
			(res) => {
				const chunks: Buffer[] = [];
				res.on("data", (chunk: Buffer) => chunks.push(chunk));
				res.on("end", () => {
					resolve({
						statusCode: res.statusCode ?? 0,
						body: Buffer.concat(chunks).toString("utf8"),
					});
				});
			},
		);
		req.on("error", reject);
		const prefix = Buffer.from('{"update_id":1,"message":{"text":"', "utf8");
		const suffix = Buffer.from('"}}', "utf8");
		const padLen = Math.max(0, totalBytes - prefix.length - suffix.length);
		req.write(prefix);
		const chunkSize = 32 * 1024;
		const padChunk = Buffer.alloc(chunkSize, 0x61);
		let written = 0;
		while (written < padLen) {
			const remain = padLen - written;
			req.write(remain >= chunkSize ? padChunk : padChunk.subarray(0, remain));
			written += Math.min(chunkSize, remain);
		}
		req.write(suffix);
		req.end();
	});
}

describe(
	"Batch434: CryptoPro Idempotency, UUID_REGEX Wave 2, Audit02 F-12 (PG18 + FORCE RLS)",
	{ concurrency: 1 },
	() => {
		const allOrgs = [ORG_A, ORG_B];
		const savedEnv: Record<string, string | undefined> = {};
		const envKeys = [
			"NODE_ENV",
			"AUTH_TOKEN_SECRET",
			"APP_SECRET",
			"DENTE_STATE_PERSISTENCE",
			"DENTAL_STATE_PERSISTENCE",
			"DIAGNOCAT_WEBHOOK_SECRET",
			"FLEXBE_WEBHOOK_SECRET",
			"WHATSAPP_APP_SECRET",
			"DENTE_TELEGRAM_WEBHOOK_SECRET",
		];

		let clinicTokenA = "";
		let clinicTokenB = "";
		let doctorTokenA = "";
		let ownerNonMedTokenA = "";
		let doctorTokenB = "";

		let standaloneApp: FastifyInstance;
		let pluginApp: FastifyInstance;
		let webhookApp: FastifyInstance;
		let tgPort = 0;

		let cspInstalledFlag = true;
		let signCallCount = 0;
		let signSawOpenTx = false;
		let signShouldFail = false;

		let pluginSignCount = 0;
		let pluginSignSawOpenTx = false;

		before(async () => {
			for (const k of envKeys) savedEnv[k] = process.env[k];
			process.env.NODE_ENV = "test";
			process.env.AUTH_TOKEN_SECRET = TEST_AUTH_SECRET;
			process.env.APP_SECRET = TEST_AUTH_SECRET;
			process.env.DENTAL_STATE_PERSISTENCE = "database";
			process.env.DENTE_STATE_PERSISTENCE = "database";
			process.env.DIAGNOCAT_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
			process.env.FLEXBE_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
			process.env.WHATSAPP_APP_SECRET = TEST_WA_SECRET;
			process.env.DENTE_TELEGRAM_WEBHOOK_SECRET = TEST_TG_SECRET;
			resetAuthSecretCacheForTests();
			clearInMemoryIdempotencyCache();

			await purgeFixtureOrganizations(allOrgs);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A, name: "Клиника Альфа B434", clinicMode: "small_clinic" })
				.onConflictDoUpdate({
					target: organizations.id,
					set: { name: "Клиника Альфа B434", clinicMode: "small_clinic" },
				});
			await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.clinicId, ORG_A));
			await tx.delete(messengerInboundEvents).where(eq(messengerInboundEvents.organizationId, ORG_A));
			await tx.delete(denteVkBotConfigs).where(eq(denteVkBotConfigs.organizationId, ORG_A));
			await tx.delete(imagingStudies).where(eq(imagingStudies.organizationId, ORG_A));
			await tx.delete(generatedDocuments).where(eq(generatedDocuments.organizationId, ORG_A));
			await tx.delete(patients).where(eq(patients.organizationId, ORG_A));
			await tx.insert(users).values([
				{
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Врач Тестов А. В.",
					role: "doctor",
					snils: DOCTOR_A_SNILS,
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				{
					id: OWNER_NON_MED_A,
					organizationId: ORG_A,
					fullName: "Инвестор Альфа B434",
					role: "owner",
					isActive: true,
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				},
			]).onConflictDoNothing();
				await tx.insert(patients).values({
					id: PATIENT_A,
					organizationId: ORG_A,
					fullName: "Пациент Альфа B434",
					phone: "+79001112233",
					status: "active",
				});
				await tx.insert(generatedDocuments).values({
					id: DOC_A,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					kind: "dental_medical_card_043u",
					title: "Медкарта Альфа",
					status: "draft",
				});
				await tx.insert(imagingStudies).values({
					id: STUDY_A,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					kind: "periapical",
					title: "Снимок Альфа B434",
					sourceKind: "folder_watch",
					sourceName: "test",
					capturedAt: new Date(),
					status: "available",
				});
				await tx.insert(denteVkBotConfigs).values({
					organizationId: ORG_A,
					botConfigId: "default",
					secretKey: OmnichannelTokenVault.encrypt(TEST_VK_SECRET, ORG_A),
					confirmationCode: "vk-confirm-b434",
					isEnabled: true,
					isActive: true,
				});
			});

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_B, name: "Клиника Бета B434", clinicMode: "small_clinic" })
					.onConflictDoUpdate({
						target: organizations.id,
						set: { name: "Клиника Бета B434", clinicMode: "small_clinic" },
					});
				await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.clinicId, ORG_B));
				await tx.delete(generatedDocuments).where(eq(generatedDocuments.organizationId, ORG_B));
				await tx.delete(patients).where(eq(patients.organizationId, ORG_B));
				await tx.insert(users).values({
					id: DOCTOR_B,
					organizationId: ORG_B,
					fullName: "Врач Бета B434",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				}).onConflictDoNothing();
				await tx.insert(patients).values({
					id: PATIENT_B,
					organizationId: ORG_B,
					fullName: "Пациент Бета B434",
					phone: "+79009998877",
					status: "active",
				});
				await tx.insert(generatedDocuments).values({
					id: DOC_B,
					organizationId: ORG_B,
					patientId: PATIENT_B,
					kind: "dental_medical_card_043u",
					title: "Медкарта Бета",
					status: "draft",
				});
			});

			const secret = authTokenSecret();
			clinicTokenA = signToken({ organizationId: ORG_A }, secret, 3600);
			clinicTokenB = signToken({ organizationId: ORG_B }, secret, 3600);
			doctorTokenA = (
				await issueStaffSession({
					organizationId: ORG_A,
					user: {
						id: DOCTOR_A,
						fullName: "Врач Тестов А. В.",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
				})
			).staffToken;
			ownerNonMedTokenA = (
				await issueStaffSession({
					organizationId: ORG_A,
					user: {
						id: OWNER_NON_MED_A,
						fullName: "Инвестор Альфа B434",
						role: "owner",
						isMedicalWorker: false,
						canSignMedicalRecords: false,
					},
				})
			).staffToken;
			doctorTokenB = (
				await issueStaffSession({
					organizationId: ORG_B,
					user: {
						id: DOCTOR_B,
						fullName: "Врач Бета B434",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
				})
			).staffToken;

			// Standalone CryptoPro app (NO idempotencyPlugin)
			standaloneApp = Fastify({ logger: false });
			await registerCryptoProNativeRoutes(standaloneApp, {
				isInstalled: async () => cspInstalledFlag,
				listCertificates: async () => [makeCert()],
				signDetached: async (buf) => {
					signCallCount += 1;
					if (transactionStorage.getStore() !== undefined) {
						signSawOpenTx = true;
					}
					if (signShouldFail) {
						throw new CryptoProCliError("SIGNING_FAILED", "Ошибка токена");
					}
					return Buffer.from(`CMS-SIGNED:${buf.toString("utf8")}`, "utf8");
				},
			});
			await standaloneApp.ready();

			// Plugin-managed CryptoPro app (WITH idempotencyPlugin)
			pluginApp = Fastify({ logger: false });
			await pluginApp.register(idempotencyPlugin);
			await registerCryptoProNativeRoutes(pluginApp, {
				isInstalled: async () => true,
				listCertificates: async () => [makeCert()],
				signDetached: async (buf) => {
					pluginSignCount += 1;
					if (transactionStorage.getStore() !== undefined) {
						pluginSignSawOpenTx = true;
					}
					return Buffer.from(`PLUGIN-CMS:${buf.toString("utf8")}`, "utf8");
				},
			});
			await pluginApp.ready();

			// Webhooks app (Diagnocat, Flexbe, WhatsApp, VK, Telegram)
			webhookApp = Fastify({ logger: false });
			await registerDiagnocatIntegrationRoutes(webhookApp);
			await registerFlexbeRoutes(webhookApp);
			await registerWhatsappWebhookRoutes(webhookApp);
			registerVkWebhookRoute(webhookApp);
			await registerTelegramWebhookRoutes(webhookApp, {
				allowMissingWebhookSecret: false,
				inMemoryFallback: true,
			});
			await webhookApp.listen({ port: 0, host: "127.0.0.1" });
			const addr = webhookApp.server.address();
			tgPort = typeof addr === "object" && addr ? addr.port : 0;
		});

		after(async () => {
			clearInMemoryIdempotencyCache();
			invalidateStaffSessionCache(DOCTOR_A, ORG_A);
			invalidateStaffSessionCache(OWNER_NON_MED_A, ORG_A);
			invalidateStaffSessionCache(DOCTOR_B, ORG_B);
			await standaloneApp?.close();
			await pluginApp?.close();
			await webhookApp?.close();
			await purgeFixtureOrganizations(allOrgs);
			for (const k of envKeys) {
				const val = savedEnv[k];
				if (val === undefined) delete process.env[k];
				else process.env[k] = val;
			}
			resetAuthSecretCacheForTests();
			await endPool();
		});

		test("1. CryptoPro standalone handleSign persists idempotency_keys, signs OUTSIDE PG TX, replays even when CSP goes offline, enforces 409 collision/in-flight and failure eviction", async () => {
			clearInMemoryIdempotencyCache();
			cspInstalledFlag = true;
			signCallCount = 0;
			signSawOpenTx = false;
			signShouldFail = false;

			// Count delta scoped to this run's exact doc/key (audit_events is append-only under trigger)
			const auditCountBefore = (
				await withTxLocalRlsTesterRole({ tenantId: ORG_A }, async (tx) =>
					tx
						.select({ id: auditEvents.id })
						.from(auditEvents)
						.where(
							and(
								eq(auditEvents.organizationId, ORG_A),
								eq(auditEvents.entityId, DOC_A),
								eq(auditEvents.action, "ukep_payload_signed_gost"),
							),
						),
				)
			).length;

			const idemKey = randomUUID();
			const basePayload = {
				data: "<ClinicalDocument id='b434-1'/>",
				thumbprint: TEST_THUMBPRINT,
				documentId: DOC_A,
				documentKind: "dental_medical_card_043u",
			};

			// 1a. First sign call -> 200, signDetached called once OUTSIDE PG TX
			const firstRes = await standaloneApp.inject({
				method: "POST",
				url: "/api/cryptopro/native/sign",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": idemKey,
				},
				payload: basePayload,
			});
			assert.equal(firstRes.statusCode, 200, firstRes.body);
			const firstJson = firstRes.json<{ signatureBase64: string; signedAt: string }>();
			assert.equal(signCallCount, 1);
			assert.equal(signSawOpenTx, false, "CryptoPro CLI must NEVER execute inside an open PG TX");
			assert.equal(
				Buffer.from(firstJson.signatureBase64, "base64").toString("utf8"),
				"CMS-SIGNED:<ClinicalDocument id='b434-1'/>",
			);

			// Check DB persistence under NOSUPERUSER NOBYPASSRLS role (FORCE RLS)
			await withTxLocalRlsTesterRole({ tenantId: ORG_A }, async (tx) => {
				const idemRows = await tx
					.select()
					.from(idempotencyKeys)
					.where(
						and(
							eq(idempotencyKeys.clinicId, ORG_A),
							eq(idempotencyKeys.key, idemKey),
						),
					);
				assert.equal(idemRows.length, 1);
				assert.equal(idemRows[0]?.status, "completed");
				assert.equal(idemRows[0]?.responseCode, 200);

				const auditRows = await tx
					.select()
					.from(auditEvents)
					.where(
						and(
							eq(auditEvents.organizationId, ORG_A),
							eq(auditEvents.entityId, DOC_A),
							eq(auditEvents.action, "ukep_payload_signed_gost"),
						),
					);
				assert.equal(auditRows.length - auditCountBefore, 1);
			});

			// FORCE RLS: Org B cannot read Org A idempotency_keys or audit_events
			await withTxLocalRlsTesterRole({ tenantId: ORG_B }, async (tx) => {
				const foreignIdem = await tx
					.select()
					.from(idempotencyKeys)
					.where(eq(idempotencyKeys.key, idemKey));
				assert.equal(foreignIdem.length, 0);

				const foreignAudit = await tx
					.select()
					.from(auditEvents)
					.where(eq(auditEvents.entityId, DOC_A));
				assert.equal(foreignAudit.length, 0);
			});

			// 1b. Cross-tenant / non-medical RBAC checked BEFORE replay (zero signature oracle)
			const orgBCross = await standaloneApp.inject({
				method: "POST",
				url: "/api/cryptopro/native/sign",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenB,
					[STAFF_TOKEN_HEADER]: doctorTokenB,
					"idempotency-key": idemKey,
				},
				payload: basePayload,
			});
			assert.equal(orgBCross.statusCode, 404, orgBCross.body);

			const nonMedOwner = await standaloneApp.inject({
				method: "POST",
				url: "/api/cryptopro/native/sign",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: ownerNonMedTokenA,
					"idempotency-key": idemKey,
				},
				payload: basePayload,
			});
			assert.equal(nonMedOwner.statusCode, 403, nonMedOwner.body);

			// 1c. Payload collision with same Idempotency-Key -> 409 and preserves cached entry
			const collisionRes = await standaloneApp.inject({
				method: "POST",
				url: "/api/cryptopro/native/sign",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": idemKey,
				},
				payload: { ...basePayload, data: "<ClinicalDocument id='TAMPERED'/>" },
			});
			assert.equal(collisionRes.statusCode, 409, collisionRes.body);
			assert.equal(signCallCount, 1);

			// 1d. Cold-cache DB replay even AFTER CSP goes offline!
			clearInMemoryIdempotencyCache();
			cspInstalledFlag = false;
			const replayRes = await standaloneApp.inject({
				method: "POST",
				url: "/api/cryptopro/native/sign",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": idemKey,
				},
				payload: basePayload,
			});
			assert.equal(replayRes.statusCode, 200, replayRes.body);
			assert.equal(replayRes.headers["idempotency-replayed"], "true");
			const replayJson = replayRes.json<{ signatureBase64: string; signedAt: string }>();
			assert.equal(replayJson.signatureBase64, firstJson.signatureBase64);
			assert.equal(replayJson.signedAt, firstJson.signedAt);
			assert.equal(signCallCount, 1);

			// 1e. Fresh in_flight lock in DB returns 409 Conflict with Retry-After
			const inFlightKey = randomUUID();
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(idempotencyKeys).values({
					clinicId: ORG_A,
					key: inFlightKey,
					status: "in_flight",
					payloadHash: "any-hash",
					responseCode: 0,
					responseBody: null,
					lockedAt: new Date(),
				});
			});
			clearInMemoryIdempotencyCache();
			const inFlightRes = await standaloneApp.inject({
				method: "POST",
				url: "/api/cryptopro/native/sign",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": inFlightKey,
				},
				payload: basePayload,
			});
			assert.equal(inFlightRes.statusCode, 409, inFlightRes.body);

			// 1f. Failed signDetached evicts in_flight row so retry succeeds
			cspInstalledFlag = true;
			signShouldFail = true;
			const retryKey = randomUUID();
			const failRes = await standaloneApp.inject({
				method: "POST",
				url: "/api/cryptopro/native/sign",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": retryKey,
				},
				payload: { ...basePayload, data: "<ClinicalDocument id='retry'/>" },
			});
			assert.equal(failRes.statusCode, 422, failRes.body);
			await withTxLocalRlsTesterRole({ tenantId: ORG_A }, async (tx) => {
				const rows = await tx
					.select()
					.from(idempotencyKeys)
					.where(and(eq(idempotencyKeys.clinicId, ORG_A), eq(idempotencyKeys.key, retryKey)));
				assert.equal(rows.length, 0, "Failed signDetached must evict in_flight lock");
			});

			signShouldFail = false;
			const recoverRes = await standaloneApp.inject({
				method: "POST",
				url: "/api/cryptopro/native/sign",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": retryKey,
				},
				payload: { ...basePayload, data: "<ClinicalDocument id='retry'/>" },
			});
			assert.equal(recoverRes.statusCode, 200, recoverRes.body);
			assert.equal(signCallCount, 3);
		});

		test("2. CryptoPro handleSign with idempotencyPlugin active avoids self-409 and finalizes atomically", async () => {
			clearInMemoryIdempotencyCache();
			pluginSignCount = 0;
			pluginSignSawOpenTx = false;

			const idemKey = randomUUID();
			const payload = {
				data: "<ClinicalDocument id='plugin-b434'/>",
				thumbprint: TEST_THUMBPRINT,
				documentId: DOC_A,
			};

			const first = await pluginApp.inject({
				method: "POST",
				url: "/api/cryptopro/native/sign",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": idemKey,
				},
				payload,
			});
			assert.equal(first.statusCode, 200, first.body);
			assert.equal(pluginSignCount, 1);
			assert.equal(pluginSignSawOpenTx, false);

			clearInMemoryIdempotencyCache();
			const replay = await pluginApp.inject({
				method: "POST",
				url: "/api/cryptopro/native/sign",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: doctorTokenA,
					"idempotency-key": idemKey,
				},
				payload,
			});
			assert.equal(replay.statusCode, 200, replay.body);
			assert.equal(replay.headers["idempotency-replayed"], "true");
			assert.equal(pluginSignCount, 1);
			assert.equal(
				replay.json<{ signatureBase64: string }>().signatureBase64,
				first.json<{ signatureBase64: string }>().signatureBase64,
			);
		});

		test("3. Wave 2 UUID_REGEX -> SSOT isValidUuid preserves strict rejection of leading/trailing whitespace", async () => {
			assert.equal(await getDocumentById(ORG_A, ` ${DOC_A} `), null);
			const validDoc = await getDocumentById(ORG_A, DOC_A);
			assert.equal(validDoc?.id, DOC_A);

			assert.equal(patientIdParamSchema.safeParse({ patientId: ` ${PATIENT_A}` }).success, false);
			assert.equal(patientIdParamSchema.safeParse({ patientId: `${PATIENT_A} ` }).success, false);
			assert.equal(patientIdParamSchema.safeParse({ patientId: PATIENT_A }).success, true);

			assert.equal(isGuaranteeUuid(` ${PATIENT_A} `), false);
			assert.equal(isGuaranteeUuid(PATIENT_A), true);
			assert.equal(isGuaranteeUuid(123), false);

			assert.equal(await findStaffUserById(ORG_A, ` ${DOCTOR_A} `), undefined);
			const foundDoc = await findStaffUserById(ORG_A, DOCTOR_A);
			assert.equal(foundDoc?.id, DOCTOR_A);

			const savedMeas = await saveImagingMeasurementsForStudy(ORG_A, STUDY_A, PATIENT_A, [
				{
					id: ` ${STUDY_A} `,
					coordinates: { x: 1, y: 2 },
				},
			]);
			assert.equal(savedMeas.length, 1);
			assert.notEqual(savedMeas[0]?.id?.trim(), STUDY_A);

			await assert.rejects(
				() => parseImagingManifest("not-a-uuid", { rawText: "Иванов ОПТГ test.dcm" }),
				/Некорректный идентификатор организации/,
			);
			await assert.rejects(
				() => parseImagingManifest(` ${ORG_A} `, { rawText: "Иванов ОПТГ test.dcm" }),
				/Некорректный идентификатор организации/,
			);
		});

		test("4. Audit02 F-12: rawBody HMAC verification, no JSON.stringify fallback, no ?secret=, VK full-hash anon dedup, Telegram chunked 413", async () => {
			// 4a. verifyWebhookSecret refuses ?secret= (real Fastify route inject, zero mock double-casts)
			let queryCheckStatus = 0;
			const queryApp = Fastify({ logger: false });
			queryApp.post("/probe-flexbe", async (req, reply) => {
				const ok = verifyWebhookSecret(req, reply, {
					channel: "flexbe",
					secretEnvNames: ["FLEXBE_WEBHOOK_SECRET"],
				});
				if (!ok) {
					queryCheckStatus = reply.statusCode;
					return reply;
				}
				return reply.code(200).send({ ok: true });
			});
			await queryApp.ready();
			const queryRes = await queryApp.inject({
				method: "POST",
				url: `/probe-flexbe?secret=${TEST_WEBHOOK_SECRET}`,
				payload: { ping: true },
			});
			assert.equal(queryRes.statusCode, 401);
			assert.equal(queryCheckStatus, 401);
			await queryApp.close();

			// 4b. Diagnocat accepts HMAC-SHA256 over exact non-canonical raw whitespace bytes (proving rawBody capture)
			const rawDiagBody = `{  "patientId": "${PATIENT_A}",   "reportUrl": "https://diagnocat.example/r/b434", "odontogramData": {"ok": true}  }`;
			const diagSig = createHmac("sha256", TEST_WEBHOOK_SECRET).update(rawDiagBody).digest("hex");
			const diagRes = await webhookApp.inject({
				method: "POST",
				url: "/api/clinical-ai/webhook",
				headers: {
					"content-type": "application/json",
					"x-diagnocat-secret": `sha256=${diagSig}`,
				},
				payload: rawDiagBody,
			});
			assert.equal(diagRes.statusCode, 200, diagRes.body);

			// Tampered whitespace fails HMAC
			const diagBadSig = await webhookApp.inject({
				method: "POST",
				url: "/api/clinical-ai/webhook",
				headers: {
					"content-type": "application/json",
					"x-diagnocat-secret": `sha256=${diagSig}`,
				},
				payload: rawDiagBody.replace("   ", " "),
			});
			assert.equal(diagBadSig.statusCode, 401, diagBadSig.body);

			// 4c. Flexbe accepts HMAC-SHA256 over exact non-canonical raw whitespace bytes
			const rawFlexbeBody = `{   "name":  "Лид B434",   "phone": "+79005556677", "id": "b434-lead-1"  }`;
			const flexbeSig = createHmac("sha256", TEST_WEBHOOK_SECRET).update(rawFlexbeBody).digest("hex");
			const flexbeRes = await webhookApp.inject({
				method: "POST",
				url: `/api/integrations/flexbe/webhook?organizationId=${ORG_A}`,
				headers: {
					"content-type": "application/json",
					"x-dente-webhook-secret": `sha256=${flexbeSig}`,
				},
				payload: rawFlexbeBody,
			});
			assert.equal(flexbeRes.statusCode, 200, flexbeRes.body);

			// 4d. verifyClinicMedflexSignature refuses HMAC over parsed object without rawBody
			// (even when the signature matches JSON.stringify(body)!)
			const parsedObjBody = { name: "parsed" };
			const parsedObjSig = createHmac("sha256", TEST_WEBHOOK_SECRET)
				.update(JSON.stringify(parsedObjBody))
				.digest("hex");
			let medflexCheck = true;
			const medflexApp = Fastify({ logger: false });
			medflexApp.post("/probe-medflex", async (req, reply) => {
				medflexCheck = verifyClinicMedflexSignature(req, TEST_WEBHOOK_SECRET);
				return reply.code(medflexCheck ? 200 : 401).send({ ok: medflexCheck });
			});
			await medflexApp.ready();
			const medflexRes = await medflexApp.inject({
				method: "POST",
				url: "/probe-medflex",
				headers: {
					"content-type": "application/json",
					"x-medflex-signature": `sha256=${parsedObjSig}`,
				},
				payload: JSON.stringify(parsedObjBody),
			});
			assert.equal(medflexRes.statusCode, 401);
			assert.equal(medflexCheck, false);
			await medflexApp.close();

			// 4e. WhatsApp webhook rejects parsed object without rawBody (no JSON.stringify fallback)
			// using custom content-type parser that returns JS object without setting request.rawBody
			const prevNodeEnv = process.env.NODE_ENV;
			process.env.NODE_ENV = "production";
			try {
				const waApp = Fastify({ logger: false });
				waApp.addContentTypeParser("application/x-parsed-no-raw", { parseAs: "string" }, (_req, _body, done) => {
					done(null, { entry: [] });
				});
				await registerWhatsappWebhookRoutes(waApp);
				await waApp.ready();
				const waParsedObjSig = createHmac("sha256", TEST_WA_SECRET)
					.update(JSON.stringify({ entry: [] }))
					.digest("hex");
				const waRes = await waApp.inject({
					method: "POST",
					url: "/api/whatsapp/webhook",
					headers: {
						"content-type": "application/x-parsed-no-raw",
						"x-hub-signature-256": `sha256=${waParsedObjSig}`,
					},
					payload: '{"entry":[]}',
				});
				assert.equal(waRes.statusCode, 401, waRes.body);
				await waApp.close();
			} finally {
				process.env.NODE_ENV = prevNodeEnv;
			}

			// 4f. VK anonymous messages (>64 chars, identical prefix, different tail) are NOT collided as replay
			const vkRowsBefore = await withTxLocalRlsTesterRole({ tenantId: ORG_A }, async (tx) =>
				tx
					.select({ id: messengerInboundEvents.id })
					.from(messengerInboundEvents)
					.where(
						and(
							eq(messengerInboundEvents.organizationId, ORG_A),
							eq(messengerInboundEvents.channel, "vk"),
						),
					),
			);
			const sharedPrefix = "А".repeat(70);
			const nowSec = Math.floor(Date.now() / 1000);
			const vkMsg1 = {
				type: "message_new",
				secret: TEST_VK_SECRET,
				object: { message: { from_id: 991122, date: nowSec, text: `${sharedPrefix}-ПЕРВОЕ-${randomUUID()}` } },
			};
			const vkMsg2 = {
				type: "message_new",
				secret: TEST_VK_SECRET,
				object: { message: { from_id: 991122, date: nowSec, text: `${sharedPrefix}-ВТОРОЕ-${randomUUID()}` } },
			};
			for (const msg of [vkMsg1, vkMsg2, vkMsg1]) {
				const r = await webhookApp.inject({
					method: "POST",
					url: `/api/public/${ORG_A}/vk/webhook`,
					payload: msg,
				});
				assert.equal(r.statusCode, 200, r.body);
			}
			await withTxLocalRlsTesterRole({ tenantId: ORG_A }, async (tx) => {
				const rows = await tx
					.select()
					.from(messengerInboundEvents)
					.where(
						and(
							eq(messengerInboundEvents.organizationId, ORG_A),
							eq(messengerInboundEvents.channel, "vk"),
						),
					);
				assert.equal(
					rows.length - vkRowsBefore.length,
					2,
					"Two distinct >64-char anonymous VK messages must persist; replay skipped",
				);
			});

			// 4g. Telegram chunked Transfer-Encoding request >256KB without Content-Length -> 413
			const chunkedRes = await sendChunkedPost(
				tgPort,
				"/api/telegram/webhook",
				{ "x-telegram-bot-api-secret-token": TEST_TG_SECRET },
				300 * 1024,
			);
			assert.equal(chunkedRes.statusCode, 413, chunkedRes.body);
		});
	},
);
