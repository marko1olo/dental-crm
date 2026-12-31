import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import WebSocket from "ws";
import { CopilotActionManager } from "../ai/copilotActionManager.js";
import { handleCreateInvoiceDraft } from "../ai/dentalTools/databaseModules/createInvoiceDraftTool.js";
import { ToolDispatcher } from "../ai/harness/toolDispatcher.js";
import { db } from "../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	copilotHitlCards,
	copilotSessions,
	generatedDocuments,
	invoiceItems,
	organizations,
	patientConsents,
	patientInvoices,
	patients,
	portalBudgetTokens,
	portalOtpCodes,
	sberbankTransactions,
	treatmentItems,
	users,
} from "../db/schema.js";
import { registerAgentProactiveAndNudgeRoutes } from "../routes/agent/agentProactiveAndNudgeRoutes.js";
import { portalRoutes } from "../routes/portal/index.js";
import { validateSafeSignatureSvg } from "../routes/portal/types.js";
import { publicBudgetRoutes } from "../routes/publicBudgetRoutes.js";
import { registerSpeechRoutes } from "../routes/speech.js";
import {
	registerSpeechLiveRoutes,
	sanitizeWsCloseCode,
	sanitizeWsCloseReason,
} from "../routes/speechLive.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { hashCredential, signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const FIXTURE = "helium198Security";
const ORG_A = fixtureUuid(FIXTURE, 1);
const ORG_B = fixtureUuid(FIXTURE, 2);
const DOC_A = fixtureUuid(FIXTURE, 3);
const DOC_B = fixtureUuid(FIXTURE, 4);
const PAT_A = fixtureUuid(FIXTURE, 5);
const PAT_B = fixtureUuid(FIXTURE, 6);
const PAT_A2 = fixtureUuid(FIXTURE, 7);
const INV_PAID = fixtureUuid(FIXTURE, 8);
const INV_OPEN = fixtureUuid(FIXTURE, 9);
const SBP_TX_B = fixtureUuid(FIXTURE, 10);
const HITL_ID = fixtureUuid(FIXTURE, 11);
const OTP_KIOSK_ID = fixtureUuid(FIXTURE, 12);
const BUDGET_TOKEN = "pbt_h198_atomic_lock_token_001";

describe("Helium-198 Copilot, Voice, Portal, Kiosk & Budget Security Suite (PG18)", () => {
	let app: FastifyInstance;
	let port = 0;
	let portalTokenA: string;
	let portalTokenB: string;
	let clinicTokenA: string;
	let staffTokenA: string;
	let readOnlyStaffTokenA: string;
	const origEnv = { ...process.env };

	before(async () => {
		process.env.DENTE_AUTH_TOKEN_SECRET =
			process.env.DENTE_AUTH_TOKEN_SECRET || "helium198-test-auth-secret-32-chars!";
		const secret = authTokenSecret();

		portalTokenA = signToken(
			{ sub: PAT_A, organizationId: ORG_A, kind: "portal", jti: randomUUID() },
			secret,
			3600,
		);
		portalTokenB = signToken(
			{ sub: PAT_B, organizationId: ORG_B, kind: "portal", jti: randomUUID() },
			secret,
			3600,
		);
		clinicTokenA = signToken({ organizationId: ORG_A, role: "clinic" }, secret, 3600);
		staffTokenA = signToken(
			{ organizationId: ORG_A, userId: DOC_A, role: "doctor", clinicalRole: "doctor" },
			secret,
			3600,
		);
		readOnlyStaffTokenA = signToken(
			{ organizationId: ORG_A, userId: DOC_A, role: "viewer", permissions: ["clinical.read"] },
			secret,
			3600,
		);

		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника А (Helium-198)",
				bankDetails: JSON.stringify({ account: "40702810100000000001", bic: "044525225" }),
				workspaceFeatureFlags: { taxationSystem: "usn_income_expense" },
			});
			await tx.insert(users).values({
				id: DOC_A,
				organizationId: ORG_A,
				email: "doc-a-h198@test.local",
				fullName: "Врач Тестовый А",
				role: "doctor",
				passwordHash: "unused",
				isActive: true,
			});
			await tx.insert(patients).values([
				{
					id: PAT_A,
					organizationId: ORG_A,
					fullName: "Пациент Первый А",
					phone: "+7 (999) 123-45-67",
				},
				{
					id: PAT_A2,
					organizationId: ORG_A,
					fullName: "Родственник Второй А",
					phone: "+7 (999) 555-66-77",
				},
			]);
			await tx.insert(patientInvoices).values([
				{
					id: INV_PAID,
					organizationId: ORG_A,
					patientId: PAT_A,
					totalPriceKopecks: 100_000n,
					status: "paid",
					paidAt: new Date(),
				},
				{
					id: INV_OPEN,
					organizationId: ORG_A,
					patientId: PAT_A,
					totalPriceKopecks: 100_000n,
					status: "pending",
				},
			]);
			await tx.insert(sberbankTransactions).values({
				id: SBP_TX_B,
				organizationId: ORG_A,
				patientId: PAT_A2,
				invoiceId: INV_OPEN,
				orderId: "sbp-other-patient-tx-h198",
				amountKopecks: 50_000n,
				status: "WAITING_FOR_CARD",
			});
			await tx.insert(copilotHitlCards).values({
				id: HITL_ID,
				organizationId: ORG_A,
				patientId: PAT_A,
				patientName: "Пациент Первый А",
				phone: "+79991234567",
				intent: "appointment_confirm",
				urgency: "NORMAL",
				incomingSnippet: "Когда приём?",
				draftReply: "Завтра в 10:00",
				channel: "whatsapp",
				status: "pending",
			});
			const otpHash = await hashCredential("4321");
			await tx.insert(portalOtpCodes).values({
				id: OTP_KIOSK_ID,
				organizationId: ORG_A,
				patientId: PAT_A,
				codeHash: otpHash,
				channel: "sms",
				deliveryStatus: "sent",
				expiresAt: new Date(Date.now() + 10 * 60 * 1000),
				attemptCount: 0,
			});
			await tx.insert(portalBudgetTokens).values({
				token: BUDGET_TOKEN,
				organizationId: ORG_A,
				patientId: PAT_A,
				patientPhone: "+79991234567",
				patientFirstName: "Пациент",
				clinicName: "Клиника А",
				clinicPhone: "+74950000000",
				clinicAddress: "ул. Тестовая, 1",
				doctorName: "Врач А",
				authMethod: "phone_last4",
				status: "sent",
				items: [],
				totalPriceKopecks: 100_000n,
				discountKopecks: 0n,
				netTotalKopecks: 100_000n,
				failedAttempts: 0,
				totalFailures: 0,
				isLocked: false,
				validUntil: new Date(Date.now() + 7 * 24 * 3600 * 1000),
			});
		});
		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Б (Helium-198)",
			});
			await tx.insert(users).values({
				id: DOC_B,
				organizationId: ORG_B,
				email: "doc-b-h198@test.local",
				fullName: "Врач Тестовый Б",
				role: "doctor",
				passwordHash: "unused",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_B,
				organizationId: ORG_B,
				fullName: "Пациент Б",
				phone: "+79990001122",
			});
		});

		app = Fastify({ logger: false });
		await app.register(portalRoutes, { prefix: "/api/portal" });
		await app.register(publicBudgetRoutes);
		await app.register(registerAgentProactiveAndNudgeRoutes);
		await app.register(registerSpeechRoutes);
		await registerSpeechLiveRoutes(app);
		await app.ready();
		await app.listen({ port: 0, host: "127.0.0.1" });
		const addr = app.server.address();
		port = typeof addr === "object" && addr ? addr.port : 0;
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		for (const k of Object.keys(process.env)) {
			if (!(k in origEnv)) delete process.env[k];
		}
		Object.assign(process.env, origEnv);
	});

	it("1. copilotActionManager blocks cross-tenant resolvePending/confirmAction/rejectActionAsync", async () => {
		const manager = new CopilotActionManager();
		const callId = `call-${randomUUID()}`;
		const sessionId = randomUUID();
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(copilotSessions).values({
				id: sessionId,
				organizationId: ORG_A,
				userId: DOC_A,
				summary: "Test session",
			}).onConflictDoNothing();
		});
		manager.registerPending(sessionId, callId, "search_clinic_services_and_prices", { codeOrName: "кариес" }, {
			organizationId: ORG_A,
			userId: DOC_A,
		});

		assert.equal(await manager.resolvePending(callId, ORG_B), undefined);
		assert.ok(await manager.resolvePending(callId, ORG_A));

		const crossReject = await manager.rejectActionAsync(callId, "evil", ORG_B, DOC_B);
		assert.equal(crossReject.ok, false);
		assert.ok(manager.getPending(callId, ORG_A), "Cross-tenant reject must not remove ORG_A action");

		const crossConfirm = await manager.confirmAction(
			{ organizationId: ORG_B, userId: DOC_B, sessionId, role: "doctor" },
			callId,
		);
		assert.equal(crossConfirm.ok, false);
		assert.ok(manager.getPending(callId, ORG_A), "Cross-tenant confirm must not consume ORG_A action");

		const sameConfirm = await manager.confirmAction(
			{
				organizationId: ORG_A,
				userId: DOC_A,
				sessionId,
				role: "doctor",
				tools: {
					has: () => true,
					call: async () => ({ ok: true, data: { confirmed: true }, executionTimeMs: 1 }),
				},
			},
			callId,
			undefined,
			{
				runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
				runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			},
		);
		assert.equal(sameConfirm.ok, true);
	});

	it("2. ToolDispatcher refuses desktop I/O in web_browser even with allowLocalExecution=true", async () => {
		const dispatcher = new ToolDispatcher({
			organizationId: ORG_A,
			runtimeMode: "web_browser",
			allowLocalExecution: true,
		});
		const dispatched = await dispatcher.dispatchToolCall({
			id: "call-desktop-bypass",
			type: "function",
			function: {
				name: "run_workstation_command",
				arguments: JSON.stringify({ command: "whoami" }),
			},
		});
		const resultObj = dispatched.result as { success?: boolean; code?: string };
		assert.equal(resultObj.success, false);
		assert.equal(resultObj.code, "DESKTOP_DENIED");
	});

	it("3. portalDocumentsRoutes rejects paper_physical, unsigned portal_pep, and XSS signatureSvg", async () => {
		assert.equal(
			validateSafeSignatureSvg(`<svg><script>alert(1)</script></svg>`).valid,
			false,
		);
		assert.equal(
			validateSafeSignatureSvg(`<svg onload="alert(1)"><path d="M0 0"/></svg>`).valid,
			false,
		);
		assert.equal(
			validateSafeSignatureSvg(`<svg><foreignObject></foreignObject></svg>`).valid,
			false,
		);

		const paperRes = await app.inject({
			method: "POST",
			url: "/api/portal/consents/pd_152/sign",
			headers: { authorization: `Bearer ${portalTokenA}` },
			payload: { signatureMethod: "paper_physical" },
		});
		assert.equal(paperRes.statusCode, 403);

		const noOtpRes = await app.inject({
			method: "POST",
			url: "/api/portal/consents/pd_152/sign",
			headers: { authorization: `Bearer ${portalTokenA}` },
			payload: { signatureMethod: "sms_otp" },
		});
		assert.equal(noOtpRes.statusCode, 400);

		const xssRes = await app.inject({
			method: "POST",
			url: "/api/portal/consents/pd_152/sign",
			headers: { authorization: `Bearer ${portalTokenA}` },
			payload: {
				signatureMethod: "touch_screen",
				signatureSvg: `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0" onclick="alert(1)"/></svg>`,
			},
		});
		assert.equal(xssRes.statusCode, 400);

		const stored = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({ id: patientConsents.id })
				.from(patientConsents)
				.where(and(eq(patientConsents.organizationId, ORG_A), eq(patientConsents.patientId, PAT_A))),
		);
		assert.equal(stored.length, 0);
	});

	it("4. portalFamilyRoutes phone normalization matches formatted Russian phone (\\\\D fix)", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/portal/family/members",
			headers: { authorization: `Bearer ${portalTokenA}` },
			payload: {
				fullName: "Родственник Второй А",
				relationship: "spouse",
				phone: "+7 (999) 555-66-77",
			},
		});
		assert.equal(res.statusCode, 409);
	});

	it("5. agentProactiveAndNudgeRoutes enforces atomic HITL pending status (1x 200, 1x 409)", async () => {
		const [r1, r2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/agent/proactive/approve",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: staffTokenA,
					"Idempotency-Key": randomUUID(),
				},
				payload: { approvalId: HITL_ID, sendNow: false },
			}),
			app.inject({
				method: "POST",
				url: "/api/agent/proactive/approve",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: staffTokenA,
					"Idempotency-Key": randomUUID(),
				},
				payload: { approvalId: HITL_ID, sendNow: false },
			}),
		]);
		const statuses = [r1.statusCode, r2.statusCode].sort((a, b) => a - b);
		assert.deepEqual(statuses, [200, 409]);
	});

	it("6. speechLive sanitizes close codes/reasons, rejects ?ticket=, and speech.ts denies clinical.read write", async () => {
		assert.equal(sanitizeWsCloseCode(1004), 1011);
		assert.equal(sanitizeWsCloseCode(1005), 1011);
		assert.equal(sanitizeWsCloseCode(1006), 1011);
		assert.equal(sanitizeWsCloseCode(1015), 1011);
		assert.equal(sanitizeWsCloseCode(4003), 4003);
		assert.ok(Buffer.byteLength(sanitizeWsCloseReason("Ошибка ".repeat(40)), "utf8") <= 123);

		const ticketRes = await app.inject({
			method: "POST",
			url: "/api/v1/speech/live/ticket",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: staffTokenA,
			},
			payload: { sampleRate: 16000 },
		});
		assert.equal(ticketRes.statusCode, 200);
		const ticket = ticketRes.json<{ ticket: string }>().ticket;

		const queryCloseCode = await new Promise<number>((resolve) => {
			const ws = new WebSocket(`ws://127.0.0.1:${port}/api/speech/live?ticket=${encodeURIComponent(ticket)}`);
			ws.on("close", (code) => resolve(code));
			ws.on("error", () => resolve(0));
		});
		assert.equal(queryCloseCode, 4001);

		const deniedWrite = await app.inject({
			method: "POST",
			url: "/api/speech/polish-transcript",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: readOnlyStaffTokenA,
				"Idempotency-Key": randomUUID(),
			},
			payload: { rawTranscript: "зуб 36 кариес" },
		});
		assert.equal(deniedWrite.statusCode, 403);
	});

	it("7. publicBudgetRoutes increments failedAttempts atomically and kiosk escapes clientIp in SVG", async () => {
		const badTokenRes = await app.inject({
			method: "GET",
			url: "/api/v1/public/budgets/short",
		});
		assert.equal(badTokenRes.statusCode, 400);

		await Promise.all(
			[1, 2].map(() =>
				app.inject({
					method: "POST",
					url: `/api/v1/public/budgets/${BUDGET_TOKEN}/verify`,
					payload: { code: "0000" },
				}),
			),
		);
		const [budgetRow] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({ failedAttempts: portalBudgetTokens.failedAttempts })
				.from(portalBudgetTokens)
				.where(eq(portalBudgetTokens.token, BUDGET_TOKEN))
				.limit(1),
		);
		assert.equal(budgetRow?.failedAttempts, 2);

		const kioskRes = await app.inject({
			method: "POST",
			url: "/api/portal/kiosk/checkin",
			payload: {
				organizationId: ORG_A,
				patientId: PAT_A,
				checkinCode: "9999",
				isFirstTime: true,
				signedConsents: ["invalid_consent_kind"],
			},
		});
		assert.equal(kioskRes.statusCode, 400);

		await app.inject({
			method: "POST",
			url: "/api/portal/kiosk/checkin",
			payload: {
				organizationId: ORG_A,
				patientId: PAT_A,
				checkinCode: "9999",
			},
		});
		const [otpRow] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({ attemptCount: portalOtpCodes.attemptCount })
				.from(portalOtpCodes)
				.where(eq(portalOtpCodes.id, OTP_KIOSK_ID))
				.limit(1),
		);
		assert.equal(otpRow?.attemptCount, 1);

		await app.inject({
			method: "POST",
			url: "/api/portal/kiosk/checkin",
			headers: { "x-forwarded-for": `<script>alert(1)</script>` },
			payload: {
				organizationId: ORG_A,
				patientId: PAT_A,
				patientPhone: "+7 (999) 123-45-67",
				isFirstTime: true,
				signedConsents: ["pd_152"],
			},
		});
		const [kioskDoc] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({ status: generatedDocuments.status, signatureSvg: generatedDocuments.signatureSvg })
				.from(generatedDocuments)
				.where(and(eq(generatedDocuments.organizationId, ORG_A), eq(generatedDocuments.patientId, PAT_A)))
				.limit(1),
		);
		assert.equal(kioskDoc?.status, "draft");
		assert.ok(!kioskDoc?.signatureSvg?.includes("ПЭП 63-ФЗ"));
		assert.ok(!kioskDoc?.signatureSvg?.includes("<script>"));
	});

	it("8. portalPaymentsRoutes rejects paid/overpaid SBP QR and cross-patient confirm-sbp before bank call", async () => {
		const paidQrRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-sbp-qr",
			headers: { authorization: `Bearer ${portalTokenA}` },
			payload: { invoiceId: INV_PAID },
		});
		assert.equal(paidQrRes.statusCode, 409);

		const overpayQrRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-sbp-qr",
			headers: { authorization: `Bearer ${portalTokenA}` },
			payload: { invoiceId: INV_OPEN, amountRub: 1500 },
		});
		assert.equal(overpayQrRes.statusCode, 400);

		let bankCalled = false;
		const prevFetch = globalThis.fetch;
		process.env.SBERBANK_TERMINAL_TOKEN = "synthetic-sber-token";
		globalThis.fetch = (async () => {
			bankCalled = true;
			return new Response(JSON.stringify({ orderStatus: 2, amount: 50000 }), { status: 200 });
		}) as typeof fetch;
		try {
			const crossPatientConfirm = await app.inject({
				method: "POST",
				url: "/api/portal/payments/confirm-sbp",
				headers: {
					authorization: `Bearer ${portalTokenA}`,
					"Idempotency-Key": randomUUID(),
				},
				payload: {
					invoiceId: INV_OPEN,
					sbpTransactionId: "sbp-other-patient-tx-h198",
				},
			});
			// RT-6 anti-enumeration: foreign sbpTxId returns 404 (not 403) before bank call
			assert.equal(crossPatientConfirm.statusCode, 404);
			assert.equal(bankCalled, false, "Bank gateway must NOT be called for foreign sbpTxId");
		} finally {
			globalThis.fetch = prevFetch;
			delete process.env.SBERBANK_TERMINAL_TOKEN;
		}
		assert.ok(portalTokenB.length > 10);
	});

	it("9. createInvoiceDraftTool allocates discount across lines via Hamilton-Hare and marks treatmentItems proposed", async () => {
		const res = await withTenantWriteCtx(ORG_A, (tx) =>
			handleCreateInvoiceDraft(
				{
					patientId: PAT_A,
					items: [
						{ title: "Позиция 1", priceKopecks: 10000, quantity: 1 },
						{ title: "Позиция 2", priceKopecks: 10000, quantity: 1 },
						{ title: "Позиция 3", priceKopecks: 10000, quantity: 1 },
					],
					discountKopecks: 1000,
					confirmed: true,
				},
				{ organizationId: ORG_A, userRole: "owner", db: tx },
			),
		);
		assert.equal(res.success, true);
		assert.ok("invoiceId" in res);

		const [invRow, itemsRows, treatRows] = await withFixtureTenant(ORG_A, async (tx) => {
			const [inv] = await tx
				.select({ totalPriceKopecks: patientInvoices.totalPriceKopecks })
				.from(patientInvoices)
				.where(eq(patientInvoices.id, res.invoiceId))
				.limit(1);
			const iRows = await tx
				.select({ totalPriceKopecks: invoiceItems.totalPriceKopecks })
				.from(invoiceItems)
				.where(eq(invoiceItems.invoiceId, res.invoiceId));
			const tRows = await tx
				.select({ status: treatmentItems.status, discountKopecks: treatmentItems.discountKopecks })
				.from(treatmentItems)
				.where(eq(treatmentItems.invoiceId, res.invoiceId));
			return [inv, iRows, tRows] as const;
		});

		const sumItems = itemsRows.reduce((acc, r) => acc + r.totalPriceKopecks, 0n);
		assert.equal(sumItems, invRow?.totalPriceKopecks);
		assert.equal(invRow?.totalPriceKopecks, 29000n);
		assert.ok(treatRows.every((r) => r.status === "proposed"));
		const sumTreatDiscount = treatRows.reduce((acc, r) => acc + r.discountKopecks, 0n);
		assert.equal(sumTreatDiscount, 1000n);
	});
});
