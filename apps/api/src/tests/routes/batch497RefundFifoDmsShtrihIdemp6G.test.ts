/**
 * batch497RefundFifoDmsShtrihIdemp6G.test.ts
 * Real PG18 + Fastify + direct TS-source 6G regression suite for Batch497:
 *  1. FIFO mixed refund (`acquirer_cloud_kkt` + `cash`): `fiscalReceiptQueue.paymentId` and
 *     `payloadJson.originalPaymentId` bind to the cash/local-KKT refund payment, never the
 *     acquirer-fiscalized first payment; replay returns the queued receipt id.
 *  2. Concurrent retail placeholder refunds serialize via `pg_advisory_xact_lock` and create
 *     exactly one `"Розничный покупатель"` patient row per organization.
 *  3. DMS `POST /api/insurance/guarantee-letters/:letterId/record-usage` (`action: "release"`)
 *     rejects `cancelled`, `usedAmountKopecks === 0`, over-release, and `amountKopecks: 0`
 *     (including direct `handleRecordGuaranteeLetterUsage` call).
 *  4. `shtrihMDriver.ts` direct import throws `RangeError` at `data.length === 255` and invalid
 *     `commandCode`, while allowing the classic 254-byte maximum.
 *  5. `warmLanStandbyRoutes` (`defineWebhookRoute`) and `aestheticOrthoPerioRoutes`
 *     (`definePublicRoute`) with `idempotencySelfManaged: true` do NOT trigger self-409
 *     when `idempotencyPlugin` is active (staff, HMAC, no-key HMAC heartbeat, portal & slug checkins).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, asc, eq, lt } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import {
	buildShtrikhCommandPacket,
	computeShtrikhLrc,
} from "../../../../../packages/shared/src/hardware/shtrihMDriver.js";
import {
	cashBoxes,
	clinicMobileApps,
	dmsGuaranteeLetters,
	fiscalReceiptQueue,
	organizations,
	patientAlignerHomeCheckins,
	patientInvoices,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import {
	clearInMemoryIdempotencyCache,
	idempotencyPlugin,
} from "../../plugins/idempotencyPlugin.js";
import { registerAestheticOrthoPerioRoutes } from "../../routes/aestheticOrthoPerioRoutes.js";
import { executeCashRefundTransaction } from "../../routes/cashbox/refundModules/refundExecutionEngine.js";
import {
	handleRecordGuaranteeLetterUsage,
	registerGuaranteeLetterUsageRoutes,
} from "../../routes/insuranceRoutes/guaranteeLetterModules/guaranteeLetterUsageHandlers.js";
import { registerWarmLanStandbyRoutes } from "../../routes/lanNetworkModules/warmLanStandbyRoutes.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import {
	deletePublicRouteIndex,
	upsertPublicRouteIndex,
} from "../../security/publicRouteIndex.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	clearStandbyHmacReplayCacheForTest,
	signStandbyRequest,
} from "../../security/standbyHmacAuth.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = `b497_${randomUUID().slice(0, 8)}`;
const ORG_FIFO = fixtureUuid(NS, 1);
const ORG_RETAIL = fixtureUuid(NS, 2);
const ORG_DMS = fixtureUuid(NS, 3);
const ORG_IDEM = fixtureUuid(NS, 4);

const CASHIER_FIFO = fixtureUuid(NS, 11);
const CASHIER_RETAIL = fixtureUuid(NS, 12);
const OWNER_DMS = fixtureUuid(NS, 13);
const OWNER_IDEM = fixtureUuid(NS, 14);

const PAT_FIFO = fixtureUuid(NS, 21);
const PAT_DMS = fixtureUuid(NS, 22);
const PAT_PORTAL = fixtureUuid(NS, 23);

const INV_FIFO = fixtureUuid(NS, 31);
const PAY_ACQ = fixtureUuid(NS, 41);
const PAY_CASH = fixtureUuid(NS, 42);

const RETAIL_MAIN_BOX = fixtureUuid(NS, 51);
const RETAIL_CASHLESS_BOX = fixtureUuid(NS, 52);

const LETTER_ACTIVE = fixtureUuid(NS, 61);
const LETTER_CANCELLED = fixtureUuid(NS, 62);

const CLINIC_SLUG = `b497-${randomUUID().slice(0, 6).toLowerCase()}`;
const STANDBY_SECRET = "batch497-standby-hmac-secret-0123456789";

const FAKE_WEBP =
	"data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";

function readJsonRecord(raw: unknown): Record<string, unknown> {
	return raw !== null && typeof raw === "object" && !Array.isArray(raw)
		? (raw as Record<string, unknown>)
		: {};
}

describe("Batch497: Refund FIFO, Retail Lock, DMS Release, Shtrikh-M Len & idempotencySelfManaged (PG18)", () => {
	let app: FastifyInstance;
	let dmsClinicToken = "";
	let dmsStaffToken = "";
	let idemClinicToken = "";
	let idemStaffToken = "";
	let portalToken = "";
	const savedEnv: Record<string, string | undefined> = {};

	before(async () => {
		for (const k of [
			"DENTE_WARM_STANDBY_HMAC_SECRET",
			"DENTE_WARM_STANDBY_REQUIRE_HMAC",
			"DENTE_WARM_STANDBY_ORGANIZATION_ID",
		]) {
			savedEnv[k] = process.env[k];
		}
		process.env.DENTE_WARM_STANDBY_HMAC_SECRET = STANDBY_SECRET;
		process.env.DENTE_WARM_STANDBY_REQUIRE_HMAC = "0";
		process.env.DENTE_WARM_STANDBY_ORGANIZATION_ID = ORG_IDEM;

		clearInMemoryIdempotencyCache();
		clearStandbyHmacReplayCacheForTest();
		await purgeFixtureOrganizations([ORG_FIFO, ORG_RETAIL, ORG_DMS, ORG_IDEM]);

		await withFixtureTenant(ORG_FIFO, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_FIFO,
				name: "B497 FIFO Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: CASHIER_FIFO,
				organizationId: ORG_FIFO,
				fullName: "Кассир Фифо",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_FIFO,
				organizationId: ORG_FIFO,
				fullName: "Пациент Фифо",
			});
			await tx.insert(cashBoxes).values([
				{
					id: fixtureUuid(NS, 101),
					organizationId: ORG_FIFO,
					name: "Основная",
					type: "main",
					isMain: true,
					isCashless: false,
					balanceKopecks: 2_000_000n,
				},
				{
					id: fixtureUuid(NS, 102),
					organizationId: ORG_FIFO,
					name: "Безналичная",
					type: "cashless",
					isMain: false,
					isCashless: true,
					balanceKopecks: 2_000_000n,
				},
			]);
			await tx.insert(patientInvoices).values({
				id: INV_FIFO,
				organizationId: ORG_FIFO,
				patientId: PAT_FIFO,
				invoiceNumber: `INV-B497-${NS}`,
				status: "paid",
				totalPriceKopecks: 1_000_000n,
				paidAmountKopecks: 1_000_000n,
			});
			await tx.insert(payments).values([
				{
					id: PAY_ACQ,
					organizationId: ORG_FIFO,
					patientId: PAT_FIFO,
					invoiceId: INV_FIFO,
					documentId: INV_FIFO,
					amountKopecks: 400_000n,
					method: "online",
					status: "paid",
					paidAt: new Date("2026-12-01T09:00:00Z"),
					createdAt: new Date("2026-12-01T09:00:00Z"),
					fiscalReceiptNumber: "ACQ-001",
					fiscalReceipt: { fiscalizationOwner: "acquirer_cloud_kkt" },
				},
				{
					id: PAY_CASH,
					organizationId: ORG_FIFO,
					patientId: PAT_FIFO,
					invoiceId: INV_FIFO,
					documentId: INV_FIFO,
					amountKopecks: 600_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date("2026-12-01T10:00:00Z"),
					createdAt: new Date("2026-12-01T10:00:00Z"),
					fiscalReceiptNumber: "LOCAL-002",
				},
			]);
		});

		await withFixtureTenant(ORG_RETAIL, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_RETAIL,
				name: "B497 Retail Lock Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: CASHIER_RETAIL,
				organizationId: ORG_RETAIL,
				fullName: "Кассир Розница",
				role: "owner",
				isActive: true,
			});
			await tx.insert(cashBoxes).values([
				{
					id: RETAIL_MAIN_BOX,
					organizationId: ORG_RETAIL,
					name: "Основная",
					type: "main",
					isMain: true,
					isCashless: false,
					balanceKopecks: 1_000_000n,
				},
				{
					id: RETAIL_CASHLESS_BOX,
					organizationId: ORG_RETAIL,
					name: "Безналичная",
					type: "cashless",
					isMain: false,
					isCashless: true,
					balanceKopecks: 1_000_000n,
				},
			]);
		});

		await withFixtureTenant(ORG_DMS, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_DMS,
				name: "B497 DMS Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: OWNER_DMS,
				organizationId: ORG_DMS,
				fullName: "Владелец ДМС",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_DMS,
				organizationId: ORG_DMS,
				fullName: "Пациент ДМС",
			});
			await tx.insert(dmsGuaranteeLetters).values([
				{
					id: LETTER_ACTIVE,
					organizationId: ORG_DMS,
					patientId: PAT_DMS,
					patientFullName: "Пациент ДМС",
					policyNumber: "POL-B497-A",
					insurerKey: "custom",
					insurerName: "Страховая Тест",
					letterNumber: "GL-B497-ACTIVE",
					issueDate: "2026-01-01",
					validFrom: "2026-01-01",
					validUntil: "2028-12-31",
					maxCoverageKopecks: 1_000_000n,
					usedAmountKopecks: 500_000n,
					status: "active",
				},
				{
					id: LETTER_CANCELLED,
					organizationId: ORG_DMS,
					patientId: PAT_DMS,
					patientFullName: "Пациент ДМС",
					policyNumber: "POL-B497-C",
					insurerKey: "custom",
					insurerName: "Страховая Тест",
					letterNumber: "GL-B497-CANCELLED",
					issueDate: "2026-01-01",
					validFrom: "2026-01-01",
					validUntil: "2028-12-31",
					maxCoverageKopecks: 1_000_000n,
					usedAmountKopecks: 500_000n,
					status: "cancelled",
				},
			]);
		});

		await withFixtureTenant(ORG_IDEM, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_IDEM,
				name: "B497 Idempotency Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: OWNER_IDEM,
				organizationId: ORG_IDEM,
				fullName: "Владелец Идемпотент",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_PORTAL,
				organizationId: ORG_IDEM,
				fullName: "Пациент Портал",
			});
			await tx.insert(clinicMobileApps).values({
				organizationId: ORG_IDEM,
				clinicSlug: CLINIC_SLUG,
				appName: "Клиника Тест",
				shortName: "Клиника",
				isEnabled: true,
			});
		});

		await upsertPublicRouteIndex({
			kind: "clinic_mobile_app_slug",
			rawToken: CLINIC_SLUG,
			organizationId: ORG_IDEM,
		});

		dmsClinicToken = signToken(
			{ organizationId: ORG_DMS, role: "clinic", pairedDevice: "B497 DMS" },
			authTokenSecret(),
			3600,
		);
		dmsStaffToken = (
			await issueStaffSession({
				organizationId: ORG_DMS,
				user: { id: OWNER_DMS, fullName: "Владелец ДМС", role: "owner" },
			})
		).staffToken;

		idemClinicToken = signToken(
			{ organizationId: ORG_IDEM, role: "clinic", pairedDevice: "B497 Idem" },
			authTokenSecret(),
			3600,
		);
		idemStaffToken = (
			await issueStaffSession({
				organizationId: ORG_IDEM,
				user: { id: OWNER_IDEM, fullName: "Владелец Идемпотент", role: "owner" },
			})
		).staffToken;

		portalToken = signToken(
			{
				kind: PORTAL_TOKEN_KIND,
				sub: PAT_PORTAL,
				organizationId: ORG_IDEM,
			},
			authTokenSecret(),
		);

		app = Fastify({ logger: false });
		await app.register(idempotencyPlugin);
		registerGuaranteeLetterUsageRoutes(app);
		await registerWarmLanStandbyRoutes(app);
		await registerAestheticOrthoPerioRoutes(app);

		app.post<{ Params: { letterId: string } }>(
			"/__test/direct/gl-usage/:letterId",
			(req, rep) => handleRecordGuaranteeLetterUsage(req, rep),
		);

		await app.ready();
	});

	after(async () => {
		await app.close();
		invalidateStaffSessionCache(OWNER_DMS, ORG_DMS);
		invalidateStaffSessionCache(OWNER_IDEM, ORG_IDEM);
		clearInMemoryIdempotencyCache();
		clearStandbyHmacReplayCacheForTest();
		await deletePublicRouteIndex("clinic_mobile_app_slug", CLINIC_SLUG, ORG_IDEM);
		await withFixtureTenant(ORG_IDEM, async (tx) => {
			await tx
				.delete(clinicMobileApps)
				.where(eq(clinicMobileApps.organizationId, ORG_IDEM));
		});
		await purgeFixtureOrganizations([ORG_FIFO, ORG_RETAIL, ORG_DMS, ORG_IDEM]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	});

	it("1. FIFO refund (acquirer_cloud_kkt + cash) links fiscalReceiptQueue.paymentId to the cash refund row and preserves replay queuedReceiptId", async () => {
		const mutId = generateUuidV7();
		const res = await executeCashRefundTransaction(ORG_FIFO, {
			refundKop: 700_000,
			amountRub: 7000,
			method: "cash",
			reasonText: "Смешанный FIFO-возврат",
			operatorId: CASHIER_FIFO,
			invoiceId: INV_FIFO,
			effectiveMutationId: mutId,
		});

		assert.equal(res.kind, "ok");
		assert.ok(res.refundPaymentId, "refundPaymentId must be set");
		assert.ok(res.queuedReceiptId, "queuedReceiptId must be set for the cash leg");

		await withFixtureTenant(ORG_FIFO, async (tx) => {
			const refundRows = await tx
				.select()
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_FIFO), lt(payments.amountKopecks, 0n)))
				.orderBy(asc(payments.createdAt), asc(payments.id));
			assert.equal(refundRows.length, 2);

			const acqRefundRow = refundRows.find((r) => r.parentPaymentId === PAY_ACQ);
			const cashRefundRow = refundRows.find((r) => r.parentPaymentId === PAY_CASH);
			assert.ok(acqRefundRow, "expected refund row for acquirer payment");
			assert.ok(cashRefundRow, "expected refund row for cash payment");
			assert.equal(acqRefundRow.amountKopecks, -400_000n);
			assert.equal(cashRefundRow.amountKopecks, -300_000n);
			assert.equal(res.refundPaymentId, acqRefundRow.id);

			const [queued] = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(
					and(
						eq(fiscalReceiptQueue.organizationId, ORG_FIFO),
						eq(fiscalReceiptQueue.id, res.queuedReceiptId ?? ""),
					),
				)
				.limit(1);
			assert.ok(queued, "queued receipt must exist");
			assert.equal(
				queued.paymentId,
				cashRefundRow.id,
				"fiscalReceiptQueue.paymentId must point to the local-KKT cash refund payment, not the acquirer payment",
			);
			assert.notEqual(queued.paymentId, acqRefundRow.id);

			const payload = readJsonRecord(queued.payloadJson);
			assert.equal(payload.totalKopecks, 300_000);
			assert.equal(payload.originalPaymentId, PAY_CASH);
			assert.equal(payload.originalFiscalReceiptNumber, "LOCAL-002");
			assert.equal(payload.originalPaymentIds, undefined);
		});

		const replay = await executeCashRefundTransaction(ORG_FIFO, {
			refundKop: 700_000,
			amountRub: 7000,
			method: "cash",
			reasonText: "Смешанный FIFO-возврат",
			operatorId: CASHIER_FIFO,
			invoiceId: INV_FIFO,
			effectiveMutationId: mutId,
		});
		assert.equal(replay.kind, "replay");
		assert.equal(replay.queuedReceiptId, res.queuedReceiptId);
	});

	it("2. Concurrent anonymous retail refunds create exactly one 'Розничный покупатель' card per org", async () => {
		const [resCash, resCard] = await Promise.all([
			executeCashRefundTransaction(ORG_RETAIL, {
				cashBoxId: RETAIL_MAIN_BOX,
				refundKop: 100_000,
				amountRub: 1000,
				method: "cash",
				reasonText: "Розничный возврат нал",
				operatorId: CASHIER_RETAIL,
				effectiveMutationId: generateUuidV7(),
			}),
			executeCashRefundTransaction(ORG_RETAIL, {
				cashBoxId: RETAIL_CASHLESS_BOX,
				refundKop: 150_000,
				amountRub: 1500,
				method: "card",
				reasonText: "Розничный возврат карта",
				operatorId: CASHIER_RETAIL,
				effectiveMutationId: generateUuidV7(),
			}),
		]);

		assert.equal(resCash.kind, "ok");
		assert.equal(resCard.kind, "ok");

		await withFixtureTenant(ORG_RETAIL, async (tx) => {
			const retailCards = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, ORG_RETAIL),
						eq(patients.fullName, "Розничный покупатель"),
					),
				);
			assert.equal(retailCards.length, 1, `expected 1 retail placeholder card, found ${retailCards.length}`);

			const refundRows = await tx
				.select({ patientId: payments.patientId })
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_RETAIL), lt(payments.amountKopecks, 0n)));
			assert.equal(refundRows.length, 2);
			assert.equal(refundRows[0]?.patientId, retailCards[0]?.id);
			assert.equal(refundRows[1]?.patientId, retailCards[0]?.id);
		});
	});

	it("3. DMS release rejects cancelled, used=0, over-release, and amountKopecks=0 (HTTP + direct handler)", async () => {
		const authHeaders = {
			[CLINIC_TOKEN_HEADER]: dmsClinicToken,
			[STAFF_TOKEN_HEADER]: dmsStaffToken,
		};

		// Cancelled letter release -> 409 LetterCancelled
		const cancelledRes = await app.inject({
			method: "POST",
			url: `/api/insurance/guarantee-letters/${LETTER_CANCELLED}/record-usage`,
			headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
			payload: { action: "release", amountKopecks: 100_000 },
		});
		assert.equal(cancelledRes.statusCode, 409, cancelledRes.body);
		assert.equal(cancelledRes.json().error, "LetterCancelled");

		// Over-release on active letter -> 409 ReleaseExceedsUsedCoverage
		const overRes = await app.inject({
			method: "POST",
			url: `/api/insurance/guarantee-letters/${LETTER_ACTIVE}/record-usage`,
			headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
			payload: { action: "release", amountKopecks: 600_000 },
		});
		assert.equal(overRes.statusCode, 409, overRes.body);
		assert.equal(overRes.json().error, "ReleaseExceedsUsedCoverage");

		// amountKopecks: 0 with amountRub: 100 -> 400 ValidationError (never falls back to amountRub!)
		const zeroKopHttp = await app.inject({
			method: "POST",
			url: `/api/insurance/guarantee-letters/${LETTER_ACTIVE}/record-usage`,
			headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
			payload: { action: "release", amountKopecks: 0, amountRub: 100 },
		});
		assert.equal(zeroKopHttp.statusCode, 400, zeroKopHttp.body);
		assert.equal(zeroKopHttp.json().error, "ValidationError");

		// Direct exported handler call with amountKopecks: 0, amountRub: 100 -> 400 ValidationError
		const zeroKopDirect = await app.inject({
			method: "POST",
			url: `/__test/direct/gl-usage/${LETTER_ACTIVE}`,
			headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
			payload: { action: "release", amountKopecks: 0, amountRub: 100 },
		});
		assert.equal(zeroKopDirect.statusCode, 400, zeroKopDirect.body);
		assert.equal(zeroKopDirect.json().error, "ValidationError");

		// Verify DB untouched before valid release
		await withFixtureTenant(ORG_DMS, async (tx) => {
			const [active] = await tx
				.select({ used: dmsGuaranteeLetters.usedAmountKopecks })
				.from(dmsGuaranteeLetters)
				.where(eq(dmsGuaranteeLetters.id, LETTER_ACTIVE));
			const [cancelled] = await tx
				.select({ used: dmsGuaranteeLetters.usedAmountKopecks })
				.from(dmsGuaranteeLetters)
				.where(eq(dmsGuaranteeLetters.id, LETTER_CANCELLED));
			assert.equal(active?.used, 500_000n);
			assert.equal(cancelled?.used, 500_000n);
		});

		// Valid exact release -> used becomes 0
		const okRelease = await app.inject({
			method: "POST",
			url: `/api/insurance/guarantee-letters/${LETTER_ACTIVE}/record-usage`,
			headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
			payload: { action: "release", amountKopecks: 500_000 },
		});
		assert.equal(okRelease.statusCode, 200, okRelease.body);
		assert.equal(okRelease.json().usedAmountKopecks, 0);
		assert.equal(okRelease.json().releasedAmountKopecks, 500_000);

		// Second release on used === 0 -> 409 NoUsedCoverageToRelease
		const zeroUsedRes = await app.inject({
			method: "POST",
			url: `/api/insurance/guarantee-letters/${LETTER_ACTIVE}/record-usage`,
			headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
			payload: { action: "release", amountKopecks: 100_000 },
		});
		assert.equal(zeroUsedRes.statusCode, 409, zeroUsedRes.body);
		assert.equal(zeroUsedRes.json().error, "NoUsedCoverageToRelease");
	});

	it("4. shtrihMDriver throws RangeError on data.length > 254 and invalid commandCode, allows 254 bytes", () => {
		const maxPayload = new Uint8Array(254);
		maxPayload.fill(0x5a);
		const validPacket = buildShtrikhCommandPacket(0x10, maxPayload);
		assert.equal(validPacket[0], 0x02);
		assert.equal(validPacket[1], 255);
		assert.equal(validPacket[2], 0x10);
		assert.equal(validPacket.length, 258);
		assert.equal(
			validPacket[validPacket.length - 1],
			computeShtrikhLrc(validPacket.subarray(1, validPacket.length - 1)),
		);

		assert.throws(
			() => buildShtrikhCommandPacket(0x10, new Uint8Array(255)),
			RangeError,
		);
		assert.throws(
			() => buildShtrikhCommandPacket(256, new Uint8Array(0)),
			RangeError,
		);
		assert.throws(
			() => buildShtrikhCommandPacket(-1, new Uint8Array(0)),
			RangeError,
		);
	});

	it("5. warmLanStandbyRoutes & aestheticOrthoPerioRoutes with idempotencySelfManaged avoid self-409 under idempotencyPlugin", async () => {
		const staffHeaders = {
			[CLINIC_TOKEN_HEADER]: idemClinicToken,
			[STAFF_TOKEN_HEADER]: idemStaffToken,
		};

		// Unauthenticated request with Idempotency-Key returns 401 (plugin skipped)
		const unauthRes = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/register",
			headers: { "idempotency-key": generateUuidV7() },
			payload: {
				nodeId: "pc-unauth",
				displayName: "Неавторизованный",
				lanOrigin: "https://192.168.1.10:4443",
				role: "warm_standby",
			},
		});
		assert.equal(unauthRes.statusCode, 401, unauthRes.body);

		// Staff register primary with Idempotency-Key -> 200 OK & replay (never self-409!)
		const regKey = generateUuidV7();
		const regPayload = {
			nodeId: "pc-main-497",
			displayName: "Главный ПК 497",
			lanOrigin: "https://dente.local:4443",
			role: "primary",
			lastSyncedSeqId: 0,
		};
		const reg1 = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/register",
			headers: { ...staffHeaders, "idempotency-key": regKey },
			payload: regPayload,
		});
		assert.equal(reg1.statusCode, 200, reg1.body);
		const reg2 = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/register",
			headers: { ...staffHeaders, "idempotency-key": regKey },
			payload: regPayload,
		});
		assert.equal(reg2.statusCode, 200, reg2.body);
		assert.equal(reg2.json().node.nodeId, "pc-main-497");

		// Register standby node via HMAC WITH Idempotency-Key -> 200 OK & replay
		const nowSec = Math.floor(Date.now() / 1000);
		const hmacRegBody = JSON.stringify({
			nodeId: "pc-standby-497",
			displayName: "Резерв 497",
			lanOrigin: "https://192.168.1.49:4443",
			role: "warm_standby",
			lastSyncedSeqId: 0,
		});
		const hmacRegKey = generateUuidV7();
		const hmacReg1 = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/register",
			headers: {
				"content-type": "application/json",
				"idempotency-key": hmacRegKey,
				...signStandbyRequest({
					secret: STANDBY_SECRET,
					method: "POST",
					pathWithQuery: "/api/network/lan-standby/register",
					organizationId: ORG_IDEM,
					nodeId: "pc-standby-497",
					timestampSec: nowSec,
					nonce: `b497-reg-1-${Date.now()}`,
					rawBody: hmacRegBody,
				}),
			},
			payload: hmacRegBody,
		});
		assert.equal(hmacReg1.statusCode, 200, hmacReg1.body);
		const hmacReg2 = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/register",
			headers: {
				"content-type": "application/json",
				"idempotency-key": hmacRegKey,
				...signStandbyRequest({
					secret: STANDBY_SECRET,
					method: "POST",
					pathWithQuery: "/api/network/lan-standby/register",
					organizationId: ORG_IDEM,
					nodeId: "pc-standby-497",
					timestampSec: nowSec,
					nonce: `b497-reg-2-${Date.now()}`,
					rawBody: hmacRegBody,
				}),
			},
			payload: hmacRegBody,
		});
		assert.equal(hmacReg2.statusCode, 200, hmacReg2.body);

		// HMAC heartbeat WITHOUT Idempotency-Key -> 200 OK (plugin skipped!)
		const hbBody = JSON.stringify({
			nodeId: "pc-standby-497",
			fencingEpoch: 1,
			lastSyncedSeqId: 0,
		});
		const hbNoKey = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/heartbeat",
			headers: {
				"content-type": "application/json",
				...signStandbyRequest({
					secret: STANDBY_SECRET,
					method: "POST",
					pathWithQuery: "/api/network/lan-standby/heartbeat",
					organizationId: ORG_IDEM,
					nodeId: "pc-standby-497",
					timestampSec: nowSec,
					nonce: `b497-hb-nokey-${Date.now()}`,
					rawBody: hbBody,
				}),
			},
			payload: hbBody,
		});
		assert.equal(hbNoKey.statusCode, 200, hbNoKey.body);

		// Staff promote with Idempotency-Key -> 200 OK & replay (never self-409!)
		const promKey = generateUuidV7();
		const promPayload = {
			standbyNodeId: "pc-standby-497",
			expectedFencingEpoch: 1,
			reason: "Проверка idempotencySelfManaged",
			forceEmergency: true,
		};
		const prom1 = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/promote",
			headers: { ...staffHeaders, "idempotency-key": promKey },
			payload: promPayload,
		});
		assert.equal(prom1.statusCode, 200, prom1.body);
		assert.equal(prom1.json().newFencingEpoch, 2);
		const prom2 = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/promote",
			headers: { ...staffHeaders, "idempotency-key": promKey },
			payload: promPayload,
		});
		assert.equal(prom2.statusCode, 200, prom2.body);
		assert.equal(prom2.json().newFencingEpoch, 2);

		// Portal ortho checkin (base path) with Idempotency-Key under idempotencyPlugin -> 201 & replay
		const checkinKey1 = generateUuidV7();
		const checkinPayload1 = {
			alignerStep: 3,
			deviceType: "aligners",
			front: { imageDataUri: FAKE_WEBP },
			left: { imageDataUri: FAKE_WEBP },
			right: { imageDataUri: FAKE_WEBP },
		};
		const c1 = await app.inject({
			method: "POST",
			url: "/api/portal/ortho/checkins",
			headers: {
				authorization: `Bearer ${portalToken}`,
				"idempotency-key": checkinKey1,
			},
			payload: checkinPayload1,
		});
		assert.equal(c1.statusCode, 201, c1.body);
		const c1Id = c1.json().data.checkin.id;

		const c1Replay = await app.inject({
			method: "POST",
			url: "/api/portal/ortho/checkins",
			headers: {
				authorization: `Bearer ${portalToken}`,
				"idempotency-key": checkinKey1,
			},
			payload: checkinPayload1,
		});
		assert.equal(c1Replay.statusCode, 201, c1Replay.body);
		assert.equal(c1Replay.json().data.checkin.id, c1Id);

		// Portal ortho checkin (clinicSlug path) with Idempotency-Key under idempotencyPlugin -> 201 & replay
		const checkinKey2 = generateUuidV7();
		const checkinPayload2 = {
			alignerStep: 4,
			deviceType: "aligners",
			front: { imageDataUri: FAKE_WEBP },
			left: { imageDataUri: FAKE_WEBP },
			right: { imageDataUri: FAKE_WEBP },
		};
		const c2 = await app.inject({
			method: "POST",
			url: `/api/portal/${CLINIC_SLUG}/ortho/checkins`,
			headers: {
				authorization: `Bearer ${portalToken}`,
				"idempotency-key": checkinKey2,
			},
			payload: checkinPayload2,
		});
		assert.equal(c2.statusCode, 201, c2.body);
		const c2Id = c2.json().data.checkin.id;
		assert.notEqual(c2Id, c1Id);

		const c2Replay = await app.inject({
			method: "POST",
			url: `/api/portal/${CLINIC_SLUG}/ortho/checkins`,
			headers: {
				authorization: `Bearer ${portalToken}`,
				"idempotency-key": checkinKey2,
			},
			payload: checkinPayload2,
		});
		assert.equal(c2Replay.statusCode, 201, c2Replay.body);
		assert.equal(c2Replay.json().data.checkin.id, c2Id);

		await withFixtureTenant(ORG_IDEM, async (tx) => {
			const rows = await tx
				.select({ id: patientAlignerHomeCheckins.id })
				.from(patientAlignerHomeCheckins)
				.where(eq(patientAlignerHomeCheckins.organizationId, ORG_IDEM));
			assert.equal(rows.length, 2, `expected exactly 2 deduplicated checkins, got ${rows.length}`);
		});
	});
});
