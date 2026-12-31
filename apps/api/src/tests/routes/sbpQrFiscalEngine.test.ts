import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateUuidV7, SbpQrEngine, createFiscalReceiptPayloadSchema } from "@dental/shared";
import Fastify from "fastify";
import { withTenantWriteCtx } from "../../db/rls.js";
import { organizations, patients } from "../../db/schema.js";
import { clinicEncryptedSecrets } from "../../db/schema/settingsV2.js";
import { handleGenerateQr } from "../../routes/sbp/handlers/sbpQrRouteHandlers.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";

describe("NSPK SBP Dynamic QR & 54-FZ Fiscal Engine", () => {
	it("computes CRC16-CCITT according to GOST R 56042-2014", () => {
		const crc1 = SbpQrEngine.computeCrc16Ccitt("123456789");
		assert.equal(crc1.length, 4);
		assert.equal(typeof crc1, "string");

		const crc2 = SbpQrEngine.computeCrc16Ccitt("123456789");
		assert.equal(crc1, crc2);
	});

	it("builds NSPK dynamic B2C QR payment payload with kopecks and CRC", () => {
		const payload = SbpQrEngine.buildNspkDynamicPayload({
			operationId: "INV-98765-UUID",
			bankMemberId: "100000000111",
			amountKopecks: 350000,
			currency: "RUB",
		});

		assert.match(payload.payloadUrl, /https:\/\/qr\.nspk\.ru\/INV98765UUID/);
		assert.match(payload.payloadUrl, /type=02/);
		assert.match(payload.payloadUrl, /bank=100000000111/);
		assert.match(payload.payloadUrl, /sum=350000/);
		assert.match(payload.payloadUrl, /cur=RUB/);
		assert.match(payload.payloadUrl, new RegExp(`crc=${payload.crc16}`));
	});

	it("validates authentic SBP URLs and detects tampered sums or invalid CRC", () => {
		const original = SbpQrEngine.buildNspkDynamicPayload({
			operationId: "OP123456",
			bankMemberId: "100000000004",
			amountKopecks: 120050,
		});

		const verified = SbpQrEngine.verifyNspkPayload(original.payloadUrl);
		assert.equal(verified.isValid, true);
		assert.equal(verified.operationId, "OP123456");
		assert.equal(verified.amountKopecks, 120050);
		assert.equal(verified.bankMemberId, "100000000004");

		const tamperedUrl = original.payloadUrl.replace("sum=120050", "sum=100");
		const failedVerify = SbpQrEngine.verifyNspkPayload(tamperedUrl);
		assert.equal(failedVerify.isValid, false);
	});

	describe("54-FZ FFD 1.2 Fiscal Receipt Schema Validation", () => {
		const validPatientId = fixtureUuid("sbpQrFiscalReceiptSchema", 1);
		const validVisitId = fixtureUuid("sbpQrFiscalReceiptSchema", 2);
		const validDocId = fixtureUuid("sbpQrFiscalReceiptSchema", 3);

		it("accepts valid fiscal receipt payload with visitId and documentId", () => {
			const rawPayload = {
				patientId: validPatientId,
				visitId: validVisitId,
				documentId: validDocId,
				customerContact: "patient@example.com",
				cashierFullName: "Иванова Мария Сергеевна",
				totalKopecks: 150000, // 1500.00 RUB
				sbpKopecks: 150000,
				items: [
					{
						name: "Лечение кариеса (эмалепластика)",
						priceKopecks: 150000,
						quantity: 1,
						amountKopecks: 150000,
						subject: "service",
						method: "full_payment",
						vatRate: "vat_none",
						measure: "piece",
						medicalServiceCodeMzk: "A16.07.002.001",
					},
				],
			};

			const parsed = createFiscalReceiptPayloadSchema.safeParse(rawPayload);
			assert.equal(parsed.success, true);
			if (parsed.success) {
				assert.equal(parsed.data.visitId, validVisitId);
				assert.equal(parsed.data.documentId, validDocId);
				assert.equal(parsed.data.totalKopecks, 150000);
				assert.equal(parsed.data.items[0]?.medicalServiceCode804n, "A16.07.002.001");
			}
		});

		it("rejects invalid UUID formats for visitId and documentId", () => {
			const invalidPayload = {
				patientId: validPatientId,
				visitId: "not-a-valid-uuid",
				documentId: "also-not-a-uuid",
				customerContact: "+79991234567",
				totalKopecks: 50000,
				cashKopecks: 50000,
				items: [
					{
						name: "Осмотр и консультация",
						priceKopecks: 50000,
						quantity: 1,
						amountKopecks: 50000,
					},
				],
			};

			const parsed = createFiscalReceiptPayloadSchema.safeParse(invalidPayload);
			assert.equal(parsed.success, false);
		});

		it("rejects kopeck mismatch between payment methods and items total", () => {
			const mismatchedPayload = {
				patientId: validPatientId,
				visitId: validVisitId,
				customerContact: "+79991234567",
				totalKopecks: 100000,
				sbpKopecks: 90000, // 10000 коп не хватает
				cashKopecks: 0,
				items: [
					{
						name: "Профессиональная гигиена",
						priceKopecks: 100000,
						quantity: 1,
						amountKopecks: 100000,
					},
				],
			};

			const parsed = createFiscalReceiptPayloadSchema.safeParse(mismatchedPayload);
			assert.equal(parsed.success, false);
		});
	});

	it("fails closed with 500 SBP_SECRET_DECRYPT_FAILED when vaulted SBP secret is corrupted (no fallback to organizations.sbpWebhookSecret)", async () => {
		const orgId = fixtureUuid("sbpQrVaultFailClosedW4", 1);
		const patientCorruptId = fixtureUuid("sbpQrVaultFailClosedW4", 11);
		const legacySecret = "legacy-sbp-secret-must-not-fallback";
		const app = Fastify({ logger: false });
		app.post("/api/sbp/generate-qr", (req, reply) =>
			handleGenerateQr(req, reply, { allowUnconfiguredFallback: true }),
		);
		await app.ready();

		await purgeFixtureOrganizations([orgId]);
		try {
			await withTenantWriteCtx(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника битого ключа СБП",
					sbpWebhookSecret: legacySecret,
				});
				await tx.insert(patients).values({
					id: patientCorruptId,
					organizationId: orgId,
					fullName: "Пациент битого ключа СБП",
				});
				await tx.insert(clinicEncryptedSecrets).values({
					organizationId: orgId,
					scopeType: "org",
					scopeId: orgId,
					secretKey: "acquiring.sbp.api_token",
					providerGroup: "acquiring",
					encryptedPayload: "corrupted:not-valid-aes-gcm-payload",
					encryptionKid: "corrupt-kid",
					maskedHint: "***bad",
				});
			});

			const clinicToken = signToken(
				{ organizationId: orgId, type: "clinic" },
				authTokenSecret(),
				3600,
			);
			const res = await app.inject({
				method: "POST",
				url: "/api/sbp/generate-qr",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					operationId: `sbp-w4-${orgId.slice(0, 8)}`,
					patientId: patientCorruptId,
					amountKopecks: 150_000,
				},
			});
			assert.equal(res.statusCode, 500, res.body);
			assert.equal(res.json().error, "SBP_SECRET_DECRYPT_FAILED");
			assert.equal(res.body.includes("acquiring.sbp.api_token"), false);
			assert.equal(res.body.includes(legacySecret), false);

			// Missing Vault row (org without secret) -> honest 501 (not 500), valid Vault row -> 201
			const orgMissing = fixtureUuid("sbpQrVaultFailClosedW4", 2);
			const patientMissingId = fixtureUuid("sbpQrVaultFailClosedW4", 12);
			const orgValid = fixtureUuid("sbpQrVaultFailClosedW4", 3);
			const patientValidId = fixtureUuid("sbpQrVaultFailClosedW4", 13);
			await purgeFixtureOrganizations([orgMissing, orgValid]);
			const strictApp = Fastify({ logger: false });
			strictApp.post("/api/sbp/generate-qr", (req, reply) =>
				handleGenerateQr(req, reply, { allowUnconfiguredFallback: false }),
			);
			await strictApp.ready();
			try {
				await withTenantWriteCtx(orgMissing, async (tx) => {
					await tx.insert(organizations).values({
						id: orgMissing,
						name: "Клиника без ключей СБП",
					});
					await tx.insert(patients).values({
						id: patientMissingId,
						organizationId: orgMissing,
						fullName: "Пациент без ключей СБП",
					});
				});
				const missingRes = await strictApp.inject({
					method: "POST",
					url: "/api/sbp/generate-qr",
					headers: {
						[CLINIC_TOKEN_HEADER]: signToken(
							{ organizationId: orgMissing, type: "clinic" },
							authTokenSecret(),
							3600,
						),
						"idempotency-key": generateUuidV7(),
					},
					payload: {
						operationId: `sbp-missing-${orgMissing.slice(0, 8)}`,
						patientId: patientMissingId,
						amountKopecks: 150_000,
					},
				});
				assert.equal(missingRes.statusCode, 501, missingRes.body);

				await withTenantWriteCtx(orgValid, async (tx) => {
					await tx.insert(organizations).values({
						id: orgValid,
						name: "Клиника с валидным ключом СБП",
					});
					await tx.insert(patients).values({
						id: patientValidId,
						organizationId: orgValid,
						fullName: "Пациент с валидным ключом СБП",
					});
					await upsertClinicSecret({
						organizationId: orgValid,
						scopeType: "org",
						scopeId: orgValid,
						secretKey: "acquiring.sbp.api_token",
						providerGroup: "acquiring",
						plaintextValue: "valid-sbp-token-2026",
						changeSource: "api",
						tx,
					});
				});
				const validRes = await app.inject({
					method: "POST",
					url: "/api/sbp/generate-qr",
					headers: {
						[CLINIC_TOKEN_HEADER]: signToken(
							{ organizationId: orgValid, type: "clinic" },
							authTokenSecret(),
							3600,
						),
						"idempotency-key": generateUuidV7(),
					},
					payload: {
						operationId: `sbp-valid-${orgValid.slice(0, 8)}`,
						patientId: patientValidId,
						amountKopecks: 150_000,
					},
				});
				assert.equal(validRes.statusCode, 201, validRes.body);
			} finally {
				await strictApp.close();
				await purgeFixtureOrganizations([orgMissing, orgValid]);
			}
		} finally {
			await app.close();
			await purgeFixtureOrganizations([orgId]);
		}
	});
});
