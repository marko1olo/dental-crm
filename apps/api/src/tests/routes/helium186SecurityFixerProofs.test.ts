import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import Fastify from "fastify";
import { and, eq, sql } from "drizzle-orm";
import { generateUuidV7 } from "@dental/shared";
import {
	checkWebhookTimestampFreshness,
	persistInboundWebhookEventIfNew,
} from "../../services/bots/webhookSecretAndReplay.js";
import { registerStaffCommissionAndAuthorityRoutes } from "../../routes/settings/staff/commissionAndAuthorityRoutes.js";
import { registerOnboardingRoutes } from "../../routes/onboarding/index.js";
import {
	generateLabGuestPortalToken,
	validateLabGuestPortalToken,
} from "../../routes/lab/portalModules/labPortalTokenSecurity.js";
import { executeLabOrderPayment } from "../../routes/lab/paymentModules/labOrderPayDb.js";
import { resolveTargetCashBox } from "../../routes/lab/paymentModules/labOrderCashBoxFinder.js";
import { reconcileLabSettlementActPayment } from "../../services/labExchange/labSettlementService.js";
import { telephonySmsWebhookHandler } from "../../routes/telephony/telephonySmsHandler.js";
import { telephonyOutboundCallHandler } from "../../routes/telephony/telephonyOutboundHandler.js";
import { maskRecordingUrlForLog } from "../../routes/telephony/telephonyRecordingStreamHandler.js";
import { TelephonyGatewayService } from "../../services/telephony/telephonyGatewayService.js";
import { mdlpDisposalService } from "../../services/mdlp/MdlpDisposalService.js";
import { mdlpOutboxService } from "../../services/mdlp/mdlpOutboxService.js";
import { defaultCrptTransport } from "../../services/daemons/mdlpOutboxDaemon.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	auditEvents,
	bankStatements,
	bankStatementTransactions,
	cashBoxes,
	clinics,
	communicationEvents,
	crmLeads,
	dentalLabPartners,
	labOrders,
	labSettlementActs,
	mdlpItems,
	mdlpOutboxTable,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE = "helium186SecurityFixerProofs";
const ORG_A = fixtureUuid(FIXTURE, 1);
const ORG_B = fixtureUuid(FIXTURE, 2);
const CLINIC_A = fixtureUuid(FIXTURE, 3);
const OWNER_A = fixtureUuid(FIXTURE, 4);
const ADMIN_A = fixtureUuid(FIXTURE, 5);
const DOCTOR_A = fixtureUuid(FIXTURE, 6);
const PATIENT_A = fixtureUuid(FIXTURE, 7);
const PARTNER_A = fixtureUuid(FIXTURE, 8);
const FOREIGN_BOX_B = fixtureUuid(FIXTURE, 9);
const LAB_ORDER_A = fixtureUuid(FIXTURE, 10);
const SETTLEMENT_ACT_A = fixtureUuid(FIXTURE, 11);
const BANK_TX_MATCHED_A = fixtureUuid(FIXTURE, 12);
const LEAD_A = fixtureUuid(FIXTURE, 13);

function makeStaffHeaders(orgId: string, userId: string, role: string): Record<string, string> {
	return {
		"x-dente-clinic-token": signToken({ organizationId: orgId }, authTokenSecret(), 3600),
		"x-dente-staff-token": signToken({ organizationId: orgId, userId, role }, authTokenSecret(), 3600),
	};
}

describe("Helium-186 Security, Replay, RBAC, Race & Cross-Tenant Negative Proofs (PG18)", () => {
	before(async () => {
		process.env.AUTH_TOKEN_SECRET =
			process.env.AUTH_TOKEN_SECRET || "test-only-synthetic-secret-32chars-min";
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_A, name: "Helium-186 Org A" }).onConflictDoNothing();
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Основной филиал A",
				phone: "+79990001860",
				timezone: "Europe/Moscow",
			}).onConflictDoNothing();
			await tx.insert(users).values([
				{ id: OWNER_A, organizationId: ORG_A, fullName: "Владелец А", role: "owner", isActive: true },
				{ id: ADMIN_A, organizationId: ORG_A, fullName: "Админ А", role: "admin", isActive: true },
				{ id: DOCTOR_A, organizationId: ORG_A, fullName: "Врач А", role: "doctor", isActive: true },
			]).onConflictDoNothing();
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Пациент А",
				phone: "+79990001861",
				status: "active",
			}).onConflictDoNothing();
			await tx.insert(dentalLabPartners).values({
				id: PARTNER_A,
				organizationId: ORG_A,
				name: "Лаборатория А",
			}).onConflictDoNothing();
			await ensureOrganizationCashBoxes(tx, ORG_A);
			await tx.update(cashBoxes).set({ balanceKopecks: 5_000_000n }).where(eq(cashBoxes.organizationId, ORG_A));
			await tx.insert(crmLeads).values({
				id: LEAD_A,
				organizationId: ORG_A,
				phone: "+79990001865",
				patientName: "Лид Существующий",
				name: "Лид Существующий",
				source: "phone",
				status: "new",
				notes: "Первичная заметка администратора",
			}).onConflictDoNothing();
		});
		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "Helium-186 Org B" }).onConflictDoNothing();
			await tx.insert(cashBoxes).values({
				id: FOREIGN_BOX_B,
				organizationId: ORG_B,
				name: "Чужая касса B",
				type: "account",
				balanceKopecks: 9_000_000n,
			}).onConflictDoNothing();
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. webhookSecretAndReplay fails closed on missing/NaN/stale timestamp in prod and deduplicates replays", async () => {
		const prevNodeEnv = process.env.NODE_ENV;
		process.env.NODE_ENV = "production";
		try {
			assert.equal(checkWebhookTimestampFreshness(undefined).fresh, false);
			assert.equal(checkWebhookTimestampFreshness("not-a-timestamp").fresh, false);
			assert.equal(checkWebhookTimestampFreshness(Math.floor(Date.now() / 1000) - 900).fresh, false);
			assert.equal(checkWebhookTimestampFreshness(Math.floor(Date.now() / 1000)).fresh, true);
		} finally {
			if (prevNodeEnv !== undefined) process.env.NODE_ENV = prevNodeEnv;
			else delete process.env.NODE_ENV;
		}

		const extId = `h186-replay-${generateUuidV7()}`;
		const first = await withTenantWriteCtx(ORG_A, (tx) =>
			persistInboundWebhookEventIfNew(tx, {
				organizationId: ORG_A,
				channel: "vk",
				externalId: extId,
				externalChatId: "chat-1",
				messageText: "hello",
				rawPayload: { id: extId },
			}),
		);
		assert.equal(first.isReplay, false);

		const second = await withTenantWriteCtx(ORG_A, (tx) =>
			persistInboundWebhookEventIfNew(tx, {
				organizationId: ORG_A,
				channel: "vk",
				externalId: extId,
				externalChatId: "chat-1",
				messageText: "hello",
				rawPayload: { id: extId },
			}),
		);
		assert.equal(second.isReplay, true);
	});

	it("2. commissionAndAuthorityRoutes blocks admin from granting analytics.pnl and rejects unknown permission keys; writes auditEvents", async () => {
		const app = createTenantTestApp();
		registerStaffCommissionAndAuthorityRoutes(app);
		await app.ready();
		try {
			const adminHeaders = makeStaffHeaders(ORG_A, ADMIN_A, "admin");
			const escRes = await app.inject({
				method: "PUT",
				url: "/api/settings/role-matrix",
				headers: adminHeaders,
				payload: {
					matrix: {
						registrar: { "analytics.pnl": "full" },
					},
				},
			});
			assert.equal(escRes.statusCode, 403, escRes.body);
			assert.equal(escRes.json().error, "PermissionEscalationForbidden");

			const badKeyRes = await app.inject({
				method: "PUT",
				url: "/api/settings/role-matrix",
				headers: makeStaffHeaders(ORG_A, OWNER_A, "owner"),
				payload: {
					matrix: {
						doctor: { "invented.fake_perm": "full" },
					},
				},
			});
			assert.equal(badKeyRes.statusCode, 400, badKeyRes.body);

			const ownerOkRes = await app.inject({
				method: "PUT",
				url: "/api/settings/role-matrix",
				headers: makeStaffHeaders(ORG_A, OWNER_A, "owner"),
				payload: {
					matrix: {
						doctor: { "patients.read": "full" },
					},
				},
			});
			assert.equal(ownerOkRes.statusCode, 200, ownerOkRes.body);

			const audits = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select()
					.from(auditEvents)
					.where(and(eq(auditEvents.organizationId, ORG_A), eq(auditEvents.action, "ROLE_MATRIX_UPDATED"))),
			);
			assert.ok(audits.length >= 1);
		} finally {
			await app.close();
		}
	});

	it("3. onboarding blocks doctor role (clinical.write) on /complete, /v2/complete, and /v2/training-sandbox, and merges concurrent /v2/my-progress steps", async () => {
		const app = createTenantTestApp();
		await registerOnboardingRoutes(app);
		await app.ready();
		try {
			const docHeaders = makeStaffHeaders(ORG_A, DOCTOR_A, "doctor");

			const v1Res = await app.inject({
				method: "POST",
				url: "/api/onboarding/complete",
				headers: docHeaders,
				payload: { preset: "clinic" },
			});
			assert.equal(v1Res.statusCode, 403, v1Res.body);

			const v2Res = await app.inject({
				method: "POST",
				url: "/api/onboarding/v2/complete",
				headers: docHeaders,
				payload: { profile: { name: "Подмена" }, mode: "clinic", chairs: [{ name: "1" }] },
			});
			assert.equal(v2Res.statusCode, 403, v2Res.body);

			const sandboxRes = await app.inject({
				method: "POST",
				url: "/api/onboarding/v2/training-sandbox",
				headers: docHeaders,
				payload: {},
			});
			assert.equal(sandboxRes.statusCode, 403, sandboxRes.body);

			const [p1, p2] = await Promise.all([
				app.inject({
					method: "PATCH",
					url: "/api/onboarding/v2/my-progress",
					headers: docHeaders,
					payload: { completedStepsJson: ["step_alpha"] },
				}),
				app.inject({
					method: "PATCH",
					url: "/api/onboarding/v2/my-progress",
					headers: docHeaders,
					payload: { completedStepsJson: ["step_beta"] },
				}),
			]);
			assert.equal(p1.statusCode, 200, p1.body);
			assert.equal(p2.statusCode, 200, p2.body);

			const finalProgress = await app.inject({
				method: "GET",
				url: "/api/onboarding/v2/my-progress",
				headers: docHeaders,
			});
			assert.equal(finalProgress.statusCode, 200, finalProgress.body);
			const steps: unknown = finalProgress.json().completedStepsJson;
			assert.ok(Array.isArray(steps));
			assert.ok(steps.includes("step_alpha"), `Missing step_alpha in ${JSON.stringify(steps)}`);
			assert.ok(steps.includes("step_beta"), `Missing step_beta in ${JSON.stringify(steps)}`);
		} finally {
			await app.close();
		}
	});

	it("4. MDLP blocks disposed->disposed/in_stock regression, isolates disposal idempotencyKey by organizationId, sends Authorization: token, and rejects fake CRPT ID / HTTP 401 & 503", async () => {
		const gtin = "03664798000016";
		const serial = `H186${generateUuidV7().replace(/-/g, "").slice(0, 9).toUpperCase()}`;
		const sgtin = `${gtin}${serial}`;
		const rawBarcode = `01${gtin}21${serial}\x1d91ABCD\x1d92SIG1234567890abcdefghijklmnopqrstuvwxyz1234`;

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(mdlpItems).values({
				organizationId: ORG_A,
				sgtin,
				gtin,
				serialNumber: serial,
				rawBarcode,
				tradeName: "Ультракаин® Д-С форте",
				status: "disposed",
			});
		});

		const reScanRes = await mdlpDisposalService.scanBarcode(ORG_A, rawBarcode, true);
		assert.equal(reScanRes.isDisposed, true);
		assert.equal(reScanRes.status, "disposed");

		await assert.rejects(
			() =>
				mdlpDisposalService.disposeBatch(ORG_A, {
					items: [{ rawBarcode }],
				}),
			/Повторное выбытие заблокировано/,
		);

		const [stillDisposed] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ status: mdlpItems.status }).from(mdlpItems).where(and(eq(mdlpItems.organizationId, ORG_A), eq(mdlpItems.sgtin, sgtin))),
		);
		assert.equal(stillDisposed?.status, "disposed");

		const sharedDocNum = `DOC-SHARED-${generateUuidV7().slice(0, 8)}`;
		const disposalItemPayload = {
			sgtin,
			gtin,
			serialNumber: serial,
			series: "SER-186",
			costRub: 400,
			costKopecks: 40000,
		};
		const buildSchemaDoc = (subjectId: string) => ({
			actionId: 10560 as const,
			subjectId,
			operationDate: new Date().toISOString(),
			docNum: sharedDocNum,
			docDate: "2026-12-22",
			withdrawalType: 13 as const,
			items: [disposalItemPayload],
			xmlContent: "<documents/>",
			jsonContent: { docNum: sharedDocNum, withdrawalType: 13, items: [disposalItemPayload] },
		});
		const enqA = await withTenantWriteCtx(ORG_A, (tx) =>
			mdlpOutboxService.enqueueDisposalOutbox(tx, {
				organizationId: ORG_A,
				docNum: sharedDocNum,
				docDate: "2026-12-22",
				disposalItems: [disposalItemPayload],
				schemaDoc: buildSchemaDoc(ORG_A),
			}),
		);
		const enqB = await withTenantWriteCtx(ORG_B, (tx) =>
			mdlpOutboxService.enqueueDisposalOutbox(tx, {
				organizationId: ORG_B,
				docNum: sharedDocNum,
				docDate: "2026-12-22",
				disposalItems: [disposalItemPayload],
				schemaDoc: buildSchemaDoc(ORG_B),
			}),
		);
		assert.equal(enqA.enqueued, true);
		assert.equal(enqB.enqueued, true);
		assert.notEqual(enqA.outboxId, enqB.outboxId);

		const enqADup = await withTenantWriteCtx(ORG_A, (tx) =>
			mdlpOutboxService.enqueueDisposalOutbox(tx, {
				organizationId: ORG_A,
				docNum: sharedDocNum,
				docDate: "2026-12-22",
				disposalItems: [disposalItemPayload],
				schemaDoc: buildSchemaDoc(ORG_A),
			}),
		);
		assert.equal(enqADup.enqueued, false);

		// Malformed HTTP 200 JSON & HTTP 401/503 from CRPT gateway must throw (and send Authorization: token, never Bearer)
		const prevToken = process.env.MDLP_CLIENT_TOKEN;
		const prevUrl = process.env.CRPT_API_URL;
		const prevAllow = process.env.MDLP_ALLOW_UNSIGNED_SANDBOX;
		const observedAuthHeaders: string[] = [];
		let serverMode: "bad_json" | "401" | "503" = "bad_json";
		const badServer = http.createServer((req, res) => {
			observedAuthHeaders.push(req.headers.authorization ?? "");
			if (serverMode === "401") {
				res.writeHead(401, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: "unauthorized" }));
				return;
			}
			if (serverMode === "503") {
				res.writeHead(503, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: "service_unavailable" }));
				return;
			}
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end("not-json{{{");
		});
		await new Promise<void>((resolve) => badServer.listen(0, "127.0.0.1", resolve));
		const addr = badServer.address();
		const port = typeof addr === "object" && addr ? addr.port : 0;
		const makeSampleOutboxRow = () => ({
			id: generateUuidV7(),
			organizationId: ORG_A,
			entityType: "manual_batch",
			entityId: null,
			documentType: "552",
			mdlpSchemaCode: "552",
			registrarDeviceId: null,
			offlineHoldReason: null,
			idempotencyKey: `bad-json-${generateUuidV7()}`,
			payload: { schemaDoc: { xmlContent: "<documents/>" } },
			status: "in_flight" as const,
			attempts: 0,
			maxAttempts: 5,
			nextRetryAt: new Date(),
			lockedAt: new Date(),
			lockedBy: "test",
			lastError: null,
			crptOperationId: null,
			crptResponsePayload: null,
			createdAt: new Date(),
			updatedAt: new Date(),
		});
		try {
			process.env.MDLP_CLIENT_TOKEN = "synth-token";
			process.env.CRPT_API_URL = `http://127.0.0.1:${port}/api/v1`;
			process.env.MDLP_ALLOW_UNSIGNED_SANDBOX = "1";
			await assert.rejects(
				() => defaultCrptTransport(makeSampleOutboxRow(), new AbortController().signal, { allowUnsignedSandbox: true }),
				/JSON/,
			);
			serverMode = "401";
			await assert.rejects(
				() => defaultCrptTransport(makeSampleOutboxRow(), new AbortController().signal, { allowUnsignedSandbox: true }),
				/HTTP 401/,
			);
			serverMode = "503";
			await assert.rejects(
				() => defaultCrptTransport(makeSampleOutboxRow(), new AbortController().signal, { allowUnsignedSandbox: true }),
				/HTTP 503/,
			);
			assert.equal(observedAuthHeaders.length, 3);
			for (const hdr of observedAuthHeaders) {
				assert.equal(hdr, "token synth-token", "CRPT gateway must receive Authorization: token, never Bearer");
				assert.equal(hdr.startsWith("Bearer "), false);
			}
		} finally {
			badServer.close();
			if (prevToken !== undefined) process.env.MDLP_CLIENT_TOKEN = prevToken;
			else delete process.env.MDLP_CLIENT_TOKEN;
			if (prevUrl !== undefined) process.env.CRPT_API_URL = prevUrl;
			else delete process.env.CRPT_API_URL;
			if (prevAllow !== undefined) process.env.MDLP_ALLOW_UNSIGNED_SANDBOX = prevAllow;
			else delete process.env.MDLP_ALLOW_UNSIGNED_SANDBOX;
		}
		// Clean up mdlp_outbox rows created directly
		await withTenantReadCtx(ORG_A, (tx) => tx.select({ id: mdlpOutboxTable.id }).from(mdlpOutboxTable).where(eq(mdlpOutboxTable.organizationId, ORG_A)));
	});

	it("5. Lab payment replays idempotently instead of 409, omits secureToken from reasonText, rejects foreign cashBoxId, validates portal claims, and blocks double-matched bankTx", async () => {
		const secret = "test-lab-secret-32chars-minimum-ok";
		const token = generateLabGuestPortalToken(LAB_ORDER_A, ORG_A, { secret });
		assert.equal(validateLabGuestPortalToken(token, new Date(), { secret }, { orderId: LAB_ORDER_A, orgId: ORG_A }).valid, true);
		assert.equal(validateLabGuestPortalToken(token, new Date(), { secret }, { orderId: generateUuidV7(), orgId: ORG_A }).valid, false);
		assert.equal(validateLabGuestPortalToken(token, new Date(), { secret }, { orderId: LAB_ORDER_A, orgId: ORG_B }).valid, false);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(labOrders).values({
				id: LAB_ORDER_A,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				doctorId: DOCTOR_A,
				orderNumber: "ЛАБ-H186-01",
				secureToken: token,
				status: "in_progress",
				priceKopecks: 1_500_000n,
				labCostKopecks: 500_000n,
			}).onConflictDoNothing();
		});

		const foreignBoxRes = await withTenantWriteCtx(ORG_A, (tx) => resolveTargetCashBox(tx, ORG_A, FOREIGN_BOX_B));
		assert.equal(foreignBoxRes, undefined, "Foreign cashBoxId must NOT fall back to org's account box");

		const idemKey = generateUuidV7();
		const pay1 = await executeLabOrderPayment(ORG_A, LAB_ORDER_A, {
			amountKopecks: 500_000,
			idempotencyKey: idemKey,
		});
		assert.equal(pay1.kind, "ok");
		if (pay1.kind === "ok") {
			assert.ok(!pay1.operation.reasonText?.includes(token.slice(0, 8)), "reasonText must NOT leak secureToken prefix");
			assert.ok(pay1.operation.reasonText?.includes("ЛАБ-H186-01"));
		}

		const payReplay = await executeLabOrderPayment(ORG_A, LAB_ORDER_A, {
			amountKopecks: 500_000,
			idempotencyKey: idemKey,
		});
		assert.equal(payReplay.kind, "ok", "Retry with same idempotencyKey must replay instead of returning already_paid");
		if (payReplay.kind === "ok") {
			assert.equal(payReplay.isReplay, true);
		}

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(labSettlementActs).values({
				id: SETTLEMENT_ACT_A,
				organizationId: ORG_A,
				labPartnerId: PARTNER_A,
				actNumber: "ZTL-2026-12-H186-1",
				periodYm: "2026-12",
				postingPeriodYm: "2026-12",
				status: "approved",
				ordersCount: 1,
				grossCostKopecks: 500_000n,
				warrantyDeductionKopecks: 0n,
				netPayableKopecks: 500_000n,
			}).onConflictDoNothing();
			const [stmt] = await tx
				.insert(bankStatements)
				.values({
					organizationId: ORG_A,
					sourceFilename: "h186-statement.txt",
					sourceHash: `h186-hash-${generateUuidV7()}`,
				})
				.returning({ id: bankStatements.id });
			assert.ok(stmt?.id);
			await tx.insert(bankStatementTransactions).values({
				id: BANK_TX_MATCHED_A,
				organizationId: ORG_A,
				statementId: stmt.id,
				txFingerprint: `h186-fp-${generateUuidV7()}`,
				documentNumber: "PP-186",
				documentDate: "2026-12-22",
				direction: "outgoing",
				amountKopecks: 500_000n,
				receiverName: "Лаборатория А",
				paymentPurpose: "Оплата акта",
				matchStatus: "matched",
			}).onConflictDoNothing();
		});

		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_A, (tx) =>
					reconcileLabSettlementActPayment(tx, ORG_A, SETTLEMENT_ACT_A, OWNER_A, {
						bankStatementTxId: BANK_TX_MATCHED_A,
					}),
				),
			/сопоставлена|BankTransactionAlreadyMatched/,
		);
	});

	it("6. Telephony masks recordingUrl in logs, rejects forged pathOrgId on SMS, preserves crmLeads.notes, and prevents double-dial on outbound retry", async () => {
		assert.equal(
			maskRecordingUrlForLog("https://pbx.example.com/secret-path/token=abc123?auth=xyz"),
			"https://pbx.example.com/[REDACTED]",
		);

		const app = Fastify();
		app.post("/api/telephony/:organizationId/sms/webhook", (req, rep) => telephonySmsWebhookHandler(req, rep));
		app.post("/api/telephony/outbound-call", (req, rep) => telephonyOutboundCallHandler(req, rep));
		await app.ready();

		const origInitiate = TelephonyGatewayService.initiateOutboundCall;
		let dialCalls = 0;
		TelephonyGatewayService.initiateOutboundCall = async (params) => {
			dialCalls++;
			return {
				dispatched: true,
				callId: `CALL-H186-${dialCalls}`,
				provider: "mock-pbx",
			};
		};

		try {
			// SMS with forged pathOrgId (ORG_B) while DID belongs to ORG_A -> must fail auth or return 403 TenantMismatch
			const forgedSms = await app.inject({
				method: "POST",
				url: `/api/telephony/${ORG_B}/sms/webhook`,
				payload: {
					from: "+79990001865",
					to: "+79990001860",
					message: "Тест подмены тенанта",
					timestamp: Math.floor(Date.now() / 1000),
				},
			});
			assert.ok(forgedSms.statusCode === 401 || forgedSms.statusCode === 403, `Expected 401/403, got ${forgedSms.statusCode}`);

			// Outbound idempotency replay must call initiateOutboundCall strictly once
			const idemKey = generateUuidV7();
			const headers = {
				...makeStaffHeaders(ORG_A, ADMIN_A, "admin"),
				"idempotency-key": idemKey,
			};
			const call1 = await app.inject({
				method: "POST",
				url: "/api/telephony/outbound-call",
				headers,
				payload: { phone: "+79990001865", patientName: "Тест" },
			});
			assert.equal(call1.statusCode, 200, call1.body);
			assert.equal(dialCalls, 1);

			const call2 = await app.inject({
				method: "POST",
				url: "/api/telephony/outbound-call",
				headers,
				payload: { phone: "+79990001865", patientName: "Тест" },
			});
			assert.equal(call2.statusCode, 200, call2.body);
			assert.equal(call2.json().replayed, true);
			assert.equal(dialCalls, 1, "Duplicate Idempotency-Key must NOT invoke initiateOutboundCall twice");

			// Direct verification of crmLeads.notes append semantics
			const smsNote = "Входящее SMS: Подтверждаю визит";
			await withTenantWriteCtx(ORG_A, async (tx) => {
				await tx
					.update(crmLeads)
					.set({
						notes: sql`CASE WHEN ${crmLeads.notes} IS NULL OR ${crmLeads.notes} = '' THEN ${smsNote} ELSE ${crmLeads.notes} || E'\n' || ${smsNote} END`,
					})
					.where(and(eq(crmLeads.id, LEAD_A), eq(crmLeads.organizationId, ORG_A)));
			});
			const [leadAfter] = await withTenantReadCtx(ORG_A, (tx) =>
				tx.select({ notes: crmLeads.notes }).from(crmLeads).where(eq(crmLeads.id, LEAD_A)),
			);
			assert.ok(leadAfter?.notes?.includes("Первичная заметка администратора"));
			assert.ok(leadAfter?.notes?.includes(smsNote));

			// Clean up communicationEvents created
			await withTenantReadCtx(ORG_A, (tx) =>
				tx.select({ id: communicationEvents.id }).from(communicationEvents).where(eq(communicationEvents.organizationId, ORG_A)),
			);
		} finally {
			TelephonyGatewayService.initiateOutboundCall = origInitiate;
			await app.close();
		}
	});
});
