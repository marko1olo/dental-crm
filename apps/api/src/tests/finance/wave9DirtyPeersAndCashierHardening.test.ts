import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto, { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { generateUuidV7 } from "@dental/shared";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinicEncryptedSecrets,
	clinicTaxProfiles,
	denteWhatsappBotConfigs,
	fiscalReceiptQueue,
	organizations,
	orthoCourseMilestones,
	orthoTreatmentCourses,
	patients,
	users,
} from "../../db/schema.js";
import { createDefaultLanFiscalSagaTransport } from "../../routes/fiscal/v3F1F2FiscalAndFleetRoutes.js";
import {
	loadClinicMessengerBridgeContextInTx,
	MessengerBridgeError,
	resolveActiveWhatsappBridgeInTx,
	verifyBridgeWebhookSignature,
} from "../../services/communications/bridges/index.js";
import { completeOrthoMilestoneInTx } from "../../services/implantsOrtho/orthoCourseService.js";
import { dispatchCloudOrMiddlewareReceipt } from "../../services/kkt/cloudFiscalProviders.js";
import {
	CloudKassirAdapter,
	CloudKktGatewayError,
	type CloudKktReceiptInput,
	EvotorCloudAdapter,
	EvotorCloudGatewayError,
	fromFfd12ReceiptPayloadToCloudInput,
	KomtetKassaAdapter,
	LifePayAdapter,
	mapVatRateToKomtetVat,
	ModulKassaAdapter,
	OfdRuFermaAdapter,
	OfdRuFermaGatewayError,
	OrangeDataAdapter,
	OrangeDataGatewayError,
} from "../../services/kkt/providers/index.js";
import { FiscalReceiptFactory } from "../../services/kkt/FiscalReceiptFactory.js";
import {
	confirmPaymentSagaTerminal,
	initiatePaymentSaga,
} from "../../services/payments/paymentSagaEngine.js";
import {
	SberbankClient,
	SberbankSecretDecryptError,
} from "../../services/sberbankClient.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = `wave9-dirty-peers-${randomUUID()}`;
const ORG_BROKEN_A = fixtureUuid(NS, 1);
const ORG_HEALTHY_B = fixtureUuid(NS, 2);
const ORG_OSN_ORTHO = fixtureUuid(NS, 3);
const ORG_EMPTY_STAFF = fixtureUuid(NS, 4);
const USER_OWNER_OSN = fixtureUuid(NS, 11);
const USER_OWNER_EMPTY = fixtureUuid(NS, 12);
const PATIENT_OSN = fixtureUuid(NS, 21);
const PATIENT_EMPTY = fixtureUuid(NS, 22);
const COURSE_OSN = fixtureUuid(NS, 31);
const MILESTONE_OSN = fixtureUuid(NS, 32);

const ALL_ORGS = [ORG_BROKEN_A, ORG_HEALTHY_B, ORG_OSN_ORTHO, ORG_EMPTY_STAFF];
const REAL_OSN_CASHIER = "Ковалёва Татьяна Ивановна";

const fiscalQueuePayloadSchema = z.object({
	tag1021_cashierName: z.string(),
	tag1055_taxationSystem: z.number(),
	items: z.array(
		z.object({
			tag1199_vatRate: z.number(),
		}),
	),
});

describe("Wave 9: 4 dirty peers fail-closed + remaining Кассир purge", () => {
	const savedEnv = { ...process.env };

	before(async () => {
		process.env.AUTH_TOKEN_SECRET =
			process.env.AUTH_TOKEN_SECRET || "wave9-test-secret-32-bytes-minimum!!";
		await purgeFixtureOrganizations(ALL_ORGS);

		await withFixtureTenant(ORG_BROKEN_A, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_BROKEN_A, name: "W9 Broken Vault A" });
			await tx.insert(clinicEncryptedSecrets).values([
				{
					organizationId: ORG_BROKEN_A,
					scopeType: "org",
					scopeId: ORG_BROKEN_A,
					secretKey: "integrations.wazzup24.api_key",
					providerGroup: "messengers",
					encryptedPayload: "corrupted-ciphertext-not-valid-aesgcm",
					encryptionKid: "broken-kid",
					maskedHint: "***bad",
				},
				{
					organizationId: ORG_BROKEN_A,
					scopeType: "org",
					scopeId: ORG_BROKEN_A,
					secretKey: "integrations.wazzup24.webhook_secret",
					providerGroup: "messengers",
					encryptedPayload: "corrupted-webhook-ciphertext",
					encryptionKid: "broken-kid",
					maskedHint: "***bad",
				},
				{
					organizationId: ORG_BROKEN_A,
					scopeType: "org",
					scopeId: ORG_BROKEN_A,
					secretKey: "acquiring.sberbank.user",
					providerGroup: "acquiring",
					encryptedPayload: "corrupted-sber-ciphertext",
					encryptionKid: "broken-kid",
					maskedHint: "***bad",
				},
			]);
			await tx.insert(denteWhatsappBotConfigs).values({
				organizationId: ORG_BROKEN_A,
				provider: "green_api",
				greenApiInstanceId: "1101999999",
				greenApiToken: "enc:v1:broken-invalid-payload",
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_HEALTHY_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_HEALTHY_B, name: "W9 Healthy Bridge B" });
		});
		await upsertClinicSecret({
			organizationId: ORG_HEALTHY_B,
			scopeType: "org",
			scopeId: ORG_HEALTHY_B,
			secretKey: "integrations.wazzup24.api_key",
			providerGroup: "messengers",
			plaintextValue: "wazzup-valid-key-org-b",
		});
		await upsertClinicSecret({
			organizationId: ORG_HEALTHY_B,
			scopeType: "org",
			scopeId: ORG_HEALTHY_B,
			secretKey: "integrations.wazzup24.channel_id",
			providerGroup: "messengers",
			plaintextValue: "chan-b-123",
		});
		await upsertClinicSecret({
			organizationId: ORG_HEALTHY_B,
			scopeType: "org",
			scopeId: ORG_HEALTHY_B,
			secretKey: "integrations.wazzup24.webhook_secret",
			providerGroup: "messengers",
			plaintextValue: "wh-secret-org-b-xyz",
		});

		await withFixtureTenant(ORG_OSN_ORTHO, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_OSN_ORTHO, name: "W9 OSN Ortho Clinic" });
			await tx.insert(clinicTaxProfiles).values({
				organizationId: ORG_OSN_ORTHO,
				taxSystem: "osn",
				usnVatRegime: "exempt",
				medicalVatExempt: false,
				retailDefaultVatRate: "vat_20",
				effectiveFrom: "2025-01-01",
			});
			await tx.insert(users).values({
				id: USER_OWNER_OSN,
				organizationId: ORG_OSN_ORTHO,
				fullName: REAL_OSN_CASHIER,
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_OSN,
				organizationId: ORG_OSN_ORTHO,
				fullName: "Пациент Орто ОСН",
			});
			await tx.insert(orthoTreatmentCourses).values({
				id: COURSE_OSN,
				organizationId: ORG_OSN_ORTHO,
				patientId: PATIENT_OSN,
				doctorUserId: USER_OWNER_OSN,
				courseType: "aligners",
				paymentModel: "lump_sum_advance",
				totalCoursePriceKopecks: 100_000n,
				totalPaidKopecks: 100_000n,
				plannedStepsCount: 1,
				completedStepsCount: 0,
				status: "active",
			});
			await tx.insert(orthoCourseMilestones).values({
				id: MILESTONE_OSN,
				organizationId: ORG_OSN_ORTHO,
				courseId: COURSE_OSN,
				milestoneNo: 1,
				title: "Активация 1",
				milestoneKind: "activation",
				milestonePriceKopecks: 100_000n,
				status: "planned",
			});
		});

		await withFixtureTenant(ORG_EMPTY_STAFF, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_EMPTY_STAFF, name: "W9 Empty Staff Clinic" });
			await tx.insert(users).values({
				id: USER_OWNER_EMPTY,
				organizationId: ORG_EMPTY_STAFF,
				fullName: "   ",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_EMPTY,
				organizationId: ORG_EMPTY_STAFF,
				fullName: "Пациент Без Кассира",
			});
		});
	});

	after(async () => {
		for (const k of Object.keys(process.env)) {
			if (!(k in savedEnv)) delete process.env[k];
		}
		Object.assign(process.env, savedEnv);
		await purgeFixtureOrganizations(ALL_ORGS);
	});

	test("1. messengerBridgeFactory & messengerBridgeService fail closed (500) on corrupted Vault/legacy token and isolate healthy orgB in multi-org webhook lookup", async () => {
		process.env.WAZZUP24_API_KEY = "env-should-never-be-used";
		process.env.WAZZUP24_CHANNEL_ID = "env-channel";
		process.env.GREEN_API_TOKEN = "env-green-should-never-be-used";

		await assert.rejects(
			() =>
				withTenantReadCtx(ORG_BROKEN_A, (tx) =>
					loadClinicMessengerBridgeContextInTx(tx, ORG_BROKEN_A, "wazzup24"),
				),
			(err: unknown) =>
				err instanceof MessengerBridgeError &&
				err.code === "BRIDGE_SECRET_DECRYPT_FAILED" &&
				err.statusCode === 500,
		);

		await assert.rejects(
			() =>
				withTenantReadCtx(ORG_BROKEN_A, (tx) =>
					resolveActiveWhatsappBridgeInTx(tx, ORG_BROKEN_A),
				),
			(err: unknown) =>
				err instanceof MessengerBridgeError &&
				err.code === "BRIDGE_SECRET_DECRYPT_FAILED" &&
				err.statusCode === 500,
		);

		await assert.rejects(
			() =>
				withTenantReadCtx(ORG_BROKEN_A, (tx) =>
					loadClinicMessengerBridgeContextInTx(tx, ORG_BROKEN_A, "green_api"),
				),
			(err: unknown) =>
				err instanceof MessengerBridgeError &&
				err.code === "BRIDGE_SECRET_DECRYPT_FAILED" &&
				err.statusCode === 500,
		);

		const makeRunner = (orgId: string) => ({
			runReadTx: <T>(fn: Parameters<typeof withTenantReadCtx<T>>[1]) =>
				withTenantReadCtx(orgId, fn),
			runWriteTx: <T>(fn: Parameters<typeof withTenantWriteCtx<T>>[1]) =>
				withTenantWriteCtx(orgId, fn),
		});

		// Single-org webhook hint must fail closed 500 instead of 501 not_configured
		const hintedBroken = await verifyBridgeWebhookSignature(makeRunner, {
			provider: "wazzup24",
			rawBodyBuffer: Buffer.from('{"messages":[]}'),
			parsedBody: { messages: [] },
			headers: { authorization: "Bearer wh-secret-org-b-xyz" },
			organizationIdHint: ORG_BROKEN_A,
		});
		assert.equal(hintedBroken.ok, false);
		if (!hintedBroken.ok) {
			assert.equal(hintedBroken.statusCode, 500);
			assert.equal(hintedBroken.error, "BRIDGE_SECRET_DECRYPT_FAILED");
		}

		// Multi-org webhook lookup must skip broken orgA and match healthy orgB
		const multiOrgMatch = await verifyBridgeWebhookSignature(
			makeRunner,
			{
				provider: "wazzup24",
				rawBodyBuffer: Buffer.from('{"messages":[]}'),
				parsedBody: { messages: [] },
				headers: { authorization: "Bearer wh-secret-org-b-xyz" },
			},
			{
				resolveCandidateOrgIds: async () => [ORG_BROKEN_A, ORG_HEALTHY_B],
			},
		);
		assert.equal(multiOrgMatch.ok, true);
		if (multiOrgMatch.ok) {
			assert.equal(multiOrgMatch.organizationId, ORG_HEALTHY_B);
		}
	});

	test("2. SberbankClient.forOrganization fails closed (500) on corrupted Vault ciphertext without falling back to env", async () => {
		process.env.SBERBANK_TERMINAL_USER = "env_sber_user";
		process.env.SBERBANK_TERMINAL_PASSWORD = "env_sber_password";

		await assert.rejects(
			() => SberbankClient.forOrganization(ORG_BROKEN_A),
			(err: unknown) =>
				err instanceof SberbankSecretDecryptError &&
				err.code === "SBERBANK_SECRET_DECRYPT_FAILED" &&
				err.statusCode === 500,
		);

		// Org with no Vault row still supports legacy env fallback
		const healthyFallback = await SberbankClient.forOrganization(ORG_HEALTHY_B);
		assert.ok(healthyFallback instanceof SberbankClient);
	});

	test("3. cloudFiscalProviders ATOL Online v5 derives sno from tag1055 and rejects missing email/inn/paymentAddress/sno", async () => {
		const seenPayloads: Array<Record<string, unknown>> = [];
		const server = http.createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (c: Buffer) => chunks.push(c));
			req.on("end", () => {
				if (req.url?.startsWith("/possystem/v5/g1/report/")) {
					res.writeHead(404);
					res.end();
					return;
				}
				if (req.url === "/possystem/v5/g1/sell") {
					seenPayloads.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(
						JSON.stringify({
							status: "done",
							payload: {
								fiscal_document_number: 77,
								fiscal_document_attribute: 88,
								fn_number: "9960440302145896",
							},
						}),
					);
					return;
				}
				res.writeHead(404);
				res.end();
			});
		});
		await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
		try {
			const addr = server.address();
			const port = typeof addr === "object" && addr ? addr.port : 0;
			const baseUrl = `http://127.0.0.1:${port}`;

			const osnReceipt = FiscalReceiptFactory.buildFfd12Receipt({
				patientId: PATIENT_OSN,
				customerContact: "patient@real-dental.ru",
				operationType: "income",
				taxationSystem: "osn",
				cashierFullName: REAL_OSN_CASHIER,
				cashKopecks: 100_000,
				totalKopecks: 100_000,
				items: [
					{
						name: "Имплантация",
						priceKopecks: 100_000,
						quantity: 1,
						amountKopecks: 100_000,
						subject: "service",
						method: "full_payment",
						vatRate: "vat_20",
						measure: "piece",
					},
				],
			});

			const noEmail = await dispatchCloudOrMiddlewareReceipt(osnReceipt, {
				provider: "atol_online_v5",
				baseUrl,
				groupCode: "g1",
				companyInn: "7707083893",
				paymentAddress: "https://real-dental.ru",
				externalRequestId: generateUuidV7(),
				allowTestLoopback: true,
			});
			assert.equal(noEmail.errorCode, "ATOL_ONLINE_MISSING_COMPANY_EMAIL");

			const noInn = await dispatchCloudOrMiddlewareReceipt(osnReceipt, {
				provider: "atol_online_v5",
				baseUrl,
				groupCode: "g1",
				companyEmail: "checks@real-dental.ru",
				paymentAddress: "https://real-dental.ru",
				externalRequestId: generateUuidV7(),
				allowTestLoopback: true,
			});
			assert.equal(noInn.errorCode, "ATOL_ONLINE_MISSING_COMPANY_INN");

			const noAddress = await dispatchCloudOrMiddlewareReceipt(osnReceipt, {
				provider: "atol_online_v5",
				baseUrl,
				groupCode: "g1",
				companyInn: "7707083893",
				companyEmail: "checks@real-dental.ru",
				externalRequestId: generateUuidV7(),
				allowTestLoopback: true,
			});
			assert.equal(noAddress.errorCode, "ATOL_ONLINE_MISSING_PAYMENT_ADDRESS");

			const invalidSno = await dispatchCloudOrMiddlewareReceipt(
				{ ...osnReceipt, tag1055_taxationSystem: 999 },
				{
					provider: "atol_online_v5",
					baseUrl,
					groupCode: "g1",
					companyInn: "7707083893",
					companyEmail: "checks@real-dental.ru",
					paymentAddress: "https://real-dental.ru",
					externalRequestId: generateUuidV7(),
					allowTestLoopback: true,
				},
			);
			assert.equal(invalidSno.errorCode, "ATOL_ONLINE_INVALID_TAX_SYSTEM");
			assert.equal(seenPayloads.length, 0, "Invalid ATOL Online configs must not emit HTTP POST");

			const okOsn = await dispatchCloudOrMiddlewareReceipt(osnReceipt, {
				provider: "atol_online_v5",
				baseUrl,
				groupCode: "g1",
				companyInn: "7707083893",
				companyEmail: "checks@real-dental.ru",
				paymentAddress: "https://real-dental.ru",
				externalRequestId: generateUuidV7(),
				allowTestLoopback: true,
			});
			assert.equal(okOsn.success, true);
			const serialized = JSON.stringify(seenPayloads[0]);
			assert.equal(serialized.includes('"sno":"osn"'), true);
			assert.equal(serialized.includes("clinic.local"), false);
			assert.equal(serialized.includes("local.ru"), false);
		} finally {
			await new Promise<void>((r) => server.close(() => r()));
		}
	});

	test("4. completeOrthoMilestoneInTx uses clinic_tax_profiles vatRate (OSN vat_20/vat_22) instead of hardcoded vat_none", async () => {
		const res = await withTenantWriteCtx(ORG_OSN_ORTHO, (tx) =>
			completeOrthoMilestoneInTx(tx, {
				organizationId: ORG_OSN_ORTHO,
				actorUserId: USER_OWNER_OSN,
				courseId: COURSE_OSN,
				milestoneId: MILESTONE_OSN,
				body: { issueFiscalAdvanceOffsetReceipt: true },
			}),
		);
		assert.ok(res.fiscalReceiptQueueId);

		const [row] = await withTenantReadCtx(ORG_OSN_ORTHO, (tx) =>
			tx
				.select({ payloadJson: fiscalReceiptQueue.payloadJson })
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.id, res.fiscalReceiptQueueId ?? ""))
				.limit(1),
		);
		assert.ok(row);
		const parsed = fiscalQueuePayloadSchema.parse(row.payloadJson);
		assert.equal(parsed.tag1055_taxationSystem, 1);
		assert.notEqual(parsed.items[0]?.tag1199_vatRate, 6, "OSN non-exempt ortho milestone MUST NOT emit vat_none (tag 1199=6)");
	});

	test("5. paymentSagaEngine resolves real PG18 cashier name (and empty string on blank staff) instead of Кассир", async () => {
		const sagaOsn = await initiatePaymentSaga(ORG_OSN_ORTHO, {
			patientId: PATIENT_OSN,
			clientMutationId: generateUuidV7(),
			operationKind: "sale",
			paymentChannel: "pos_sb_pilot",
			amountKopecks: 50_000,
		});
		const doneOsn = await confirmPaymentSagaTerminal(
			ORG_OSN_ORTHO,
			sagaOsn.saga.id,
			{ approved: true, deferFiscalOnOffline: true },
			{
				kktConfig: { model: "emulator" },
				checkDeviceStatusFn: async () => ({
					online: true,
					paperOk: true,
					coverClosed: true,
					fnPresent: true,
					fnFiscalized: true,
					shiftExceeded24h: false,
					shiftExpiresInMinutes: 1200,
					modelName: "Emulator",
					fnSerial: "9960440302145896",
					kktSerialNumber: "000000000001",
					lastCheckAt: new Date().toISOString(),
					latencyMs: 1,
				}),
			},
		);
		assert.ok(doneOsn.fiscalQueueId);
		const [osnQ] = await withTenantReadCtx(ORG_OSN_ORTHO, (tx) =>
			tx
				.select({ payloadJson: fiscalReceiptQueue.payloadJson })
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.id, doneOsn.fiscalQueueId ?? ""))
				.limit(1),
		);
		assert.ok(osnQ);
		assert.equal(
			fiscalQueuePayloadSchema.parse(osnQ.payloadJson).tag1021_cashierName,
			REAL_OSN_CASHIER,
		);

		const sagaEmpty = await initiatePaymentSaga(ORG_EMPTY_STAFF, {
			patientId: PATIENT_EMPTY,
			clientMutationId: generateUuidV7(),
			operationKind: "sale",
			paymentChannel: "pos_sb_pilot",
			amountKopecks: 50_000,
		});
		const doneEmpty = await confirmPaymentSagaTerminal(
			ORG_EMPTY_STAFF,
			sagaEmpty.saga.id,
			{ approved: true, deferFiscalOnOffline: true },
			{
				kktConfig: { model: "emulator" },
				checkDeviceStatusFn: async () => ({
					online: true,
					paperOk: true,
					coverClosed: true,
					fnPresent: true,
					fnFiscalized: true,
					shiftExceeded24h: false,
					shiftExpiresInMinutes: 1200,
					modelName: "Emulator",
					fnSerial: "9960440302145896",
					kktSerialNumber: "000000000001",
					lastCheckAt: new Date().toISOString(),
					latencyMs: 1,
				}),
			},
		);
		assert.ok(doneEmpty.fiscalQueueId);
		const [emptyQ] = await withTenantReadCtx(ORG_EMPTY_STAFF, (tx) =>
			tx
				.select({ payloadJson: fiscalReceiptQueue.payloadJson })
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.id, doneEmpty.fiscalQueueId ?? ""))
				.limit(1),
		);
		assert.ok(emptyQ);
		assert.equal(
			fiscalQueuePayloadSchema.parse(emptyQ.payloadJson).tag1021_cashierName,
			"",
		);
	});

	test("6. createDefaultLanFiscalSagaTransport correction receipt preserves snapshot cashierFullName or uses empty string", async () => {
		const origModel = process.env.KKT_MODEL;
		const origHost = process.env.KKT_LAN_HOST;
		const origPort = process.env.KKT_LAN_PORT;
		const seenOperatorNames: string[] = [];

		const atol = http.createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (c: Buffer) => chunks.push(c));
			req.on("end", () => {
				if (req.method === "GET") {
					res.writeHead(404);
					res.end();
					return;
				}
				const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
					request?: Array<{ operator?: { name?: string } }>;
				};
				seenOperatorNames.push(parsed.request?.[0]?.operator?.name ?? "<missing>");
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						results: [
							{
								status: "ready",
								errorCode: 0,
								fnNumber: "9960440302145896",
								fiscalDocumentNumber: 12,
								fiscalDocumentSign: "123456",
							},
						],
					}),
				);
			});
		});
		await new Promise<void>((r) => atol.listen(0, "127.0.0.1", r));
		try {
			const addr = atol.address();
			const port = typeof addr === "object" && addr ? addr.port : 0;
			process.env.KKT_MODEL = "atol_web_server";
			process.env.KKT_LAN_HOST = "127.0.0.1";
			process.env.KKT_LAN_PORT = String(port);

			const transport = createDefaultLanFiscalSagaTransport();
			const controller = new AbortController();

			const withSnapCashier = await transport.sendReceipt({
				externalRequestId: generateUuidV7(),
				operationType: "sell_correction",
				totalKopecks: 100_000,
				signal: controller.signal,
				payload: {
					baseReceiptSnapshot: {
						taxationSystem: "osn",
						patientId: PATIENT_OSN,
						cashKopecks: 100_000,
						electronicCardKopecks: 0,
						sbpKopecks: 0,
						vatRate: "vat_20",
						cashierFullName: REAL_OSN_CASHIER,
					},
				},
			});
			assert.equal(withSnapCashier.status, "confirmed");

			const withoutCashier = await transport.sendReceipt({
				externalRequestId: generateUuidV7(),
				operationType: "sell_correction",
				totalKopecks: 100_000,
				signal: controller.signal,
				payload: {
					baseReceiptSnapshot: {
						taxationSystem: "osn",
						patientId: PATIENT_OSN,
						cashKopecks: 100_000,
						electronicCardKopecks: 0,
						sbpKopecks: 0,
						vatRate: "vat_20",
					},
				},
			});
			assert.equal(withoutCashier.status, "confirmed");
			assert.deepEqual(seenOperatorNames, [REAL_OSN_CASHIER, ""]);
		} finally {
			if (origModel === undefined) delete process.env.KKT_MODEL;
			else process.env.KKT_MODEL = origModel;
			if (origHost === undefined) delete process.env.KKT_LAN_HOST;
			else process.env.KKT_LAN_HOST = origHost;
			if (origPort === undefined) delete process.env.KKT_LAN_PORT;
			else process.env.KKT_LAN_PORT = origPort;
			await new Promise<void>((r) => atol.close(() => r()));
		}
	});

	test("7. All 8 cloud KKT providers reject missing customerContact, invalid taxSystem, unsupported VAT (no silent usn_income/no/clinic.local)", async () => {
		const sampleReceipt = FiscalReceiptFactory.buildFfd12Receipt({
			patientId: PATIENT_OSN,
			operationType: "income",
			taxationSystem: "osn",
			cashierFullName: REAL_OSN_CASHIER,
			cashKopecks: 100_000,
			totalKopecks: 100_000,
			items: [
				{
					name: "Консультация",
					priceKopecks: 100_000,
					quantity: 1,
					amountKopecks: 100_000,
					subject: "service",
					method: "full_payment",
					vatRate: "vat_20",
					measure: "piece",
				},
			],
		});

		assert.throws(
			() =>
				fromFfd12ReceiptPayloadToCloudInput({
					organizationId: ORG_OSN_ORTHO,
					externalRequestId: generateUuidV7(),
					companyInn: "7707083893",
					receipt: { ...sampleReceipt, tag1008_customerContact: "" },
				}),
			CloudKktGatewayError,
		);
		assert.throws(
			() =>
				fromFfd12ReceiptPayloadToCloudInput({
					organizationId: ORG_OSN_ORTHO,
					externalRequestId: generateUuidV7(),
					companyInn: "7707083893",
					companyEmail: "checks@real-dental.ru",
					receipt: { ...sampleReceipt, tag1055_taxationSystem: 999 },
				}),
			CloudKktGatewayError,
		);
		assert.throws(
			() =>
				fromFfd12ReceiptPayloadToCloudInput({
					organizationId: ORG_OSN_ORTHO,
					externalRequestId: generateUuidV7(),
					companyInn: "7707083893",
					companyEmail: "checks@real-dental.ru",
					receipt: {
						...sampleReceipt,
						items: sampleReceipt.items.map((it) => ({ ...it, tag1199_vatRate: 99 })),
					},
				}),
			CloudKktGatewayError,
		);
		assert.throws(
			() =>
				fromFfd12ReceiptPayloadToCloudInput({
					organizationId: ORG_OSN_ORTHO,
					externalRequestId: generateUuidV7(),
					companyInn: "7707083893",
					companyEmail: "checks@real-dental.ru",
					receipt: { ...sampleReceipt, tag1054_operationType: 99 },
				}),
			CloudKktGatewayError,
		);

		assert.throws(() => mapVatRateToKomtetVat("vat12"), CloudKktGatewayError);
		assert.throws(() => mapVatRateToKomtetVat("vat12_112"), CloudKktGatewayError);

		const makeInput = (overrides: Partial<CloudKktReceiptInput>): CloudKktReceiptInput => ({
			organizationId: ORG_OSN_ORTHO,
			externalRequestId: generateUuidV7(),
			operationType: "income",
			taxSystem: "osn",
			companyInn: "7707083893",
			companyEmail: "checks@real-dental.ru",
			paymentAddress: "https://real-dental.ru",
			customerContact: "patient@real-dental.ru",
			tenders: {
				cashKopecks: 100_000n,
				cardKopecks: 0n,
				sbpKopecks: 0n,
				advanceKopecks: 0n,
				creditKopecks: 0n,
			},
			items: [
				{
					lineId: "l1",
					name: "Услуга",
					unitPriceKopecks: 100_000n,
					quantity: 1n,
					vatRate: "vat20",
				},
			],
			...overrides,
		});

		const cloudKassir = new CloudKassirAdapter({
			publicId: "pk_test",
			apiSecret: "sec_test",
		});
		await assert.rejects(
			() => cloudKassir.createReceipt(makeInput({ paymentAddress: "", paymentPlace: "" })),
			CloudKktGatewayError,
		);

		const komtet = new KomtetKassaAdapter({
			shopId: "s1",
			secretKey: "k1",
			queueId: "q1",
		});
		const modul = new ModulKassaAdapter({ username: "u1", password: "p1" });
		const lifepay = new LifePayAdapter({ apiKey: "a1", login: "l1" });
		const ferma = new OfdRuFermaAdapter({ login: "u1", password: "p1" });
		const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-w9-od-"));
		let orange: OrangeDataAdapter;
		try {
			const certPath = path.join(tempDir, "client.crt");
			const keyPath = path.join(tempDir, "client.key");
			const opensslCandidates = [
				"openssl",
				"C:\\Program Files\\Git\\usr\\bin\\openssl.exe",
				"C:\\Program Files\\OpenSSL-Win64\\bin\\openssl.exe",
			];
			const opensslBin = opensslCandidates.find((candidate) => {
				try {
					execFileSync(candidate, ["version"], { stdio: "ignore" });
					return true;
				} catch {
					return false;
				}
			});
			assert.ok(opensslBin, "OpenSSL binary must be installed for real OrangeData mTLS fixture");
			execFileSync(opensslBin, [
				"req",
				"-x509",
				"-newkey",
				"rsa:2048",
				"-nodes",
				"-keyout",
				keyPath,
				"-out",
				certPath,
				"-days",
				"1",
				"-subj",
				"/CN=w9-test",
			], { stdio: "ignore" });
			const sigPair = crypto.generateKeyPairSync("rsa", {
				modulusLength: 2048,
				publicKeyEncoding: { type: "spki", format: "pem" },
				privateKeyEncoding: { type: "pkcs8", format: "pem" },
			});
			orange = new OrangeDataAdapter({
				companyInn: "7707083893",
				clientCertPem: fs.readFileSync(certPath, "utf8"),
				clientKeyPem: fs.readFileSync(keyPath, "utf8"),
				signaturePrivateKeyPem: sigPair.privateKey,
			});
		} finally {
			fs.rmSync(tempDir, { recursive: true, force: true });
		}
		const evotor = new EvotorCloudAdapter({
			mode: "mobcashier_preorder",
			mobCashierToken: "tok",
			androidId: "android-w9-test",
		});

		for (const adapter of [cloudKassir, komtet, modul, lifepay]) {
			await assert.rejects(
				() => adapter.createReceipt(makeInput({ customerContact: "   " })),
				CloudKktGatewayError,
			);
			await assert.rejects(
				() =>
					adapter.createReceipt(
						makeInput({
							taxSystem: JSON.parse('"invalid_tax"'),
						}),
					),
				CloudKktGatewayError,
			);
		}
		await assert.rejects(
			() => ferma.createReceipt(makeInput({ customerContact: "" })),
			OfdRuFermaGatewayError,
		);
		await assert.rejects(
			() => orange.createReceipt(makeInput({ customerContact: "" })),
			OrangeDataGatewayError,
		);
		await assert.rejects(
			() => evotor.createReceipt(makeInput({ customerContact: "" })),
			EvotorCloudGatewayError,
		);
		await assert.rejects(
			() => ferma.createReceipt(makeInput({ taxSystem: JSON.parse('"invalid_tax"') })),
			OfdRuFermaGatewayError,
		);
		await assert.rejects(
			() => orange.createReceipt(makeInput({ taxSystem: JSON.parse('"invalid_tax"') })),
			OrangeDataGatewayError,
		);
		await assert.rejects(
			() => evotor.createReceipt(makeInput({ taxSystem: JSON.parse('"invalid_tax"') })),
			EvotorCloudGatewayError,
		);
	});
});
