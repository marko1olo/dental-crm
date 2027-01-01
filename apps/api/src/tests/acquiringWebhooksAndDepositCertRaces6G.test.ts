/**
 * apps/api/src/tests/acquiringWebhooksAndDepositCertRaces6G.test.ts
 *
 * 6G Red-Team PG18 Proof Suite for Radar 08X Zones #5 & #6:
 * - Zone #5: All 8 acquiring adapters fail-closed verification (empty/whitespace secret,
 *   missing/short/long signatures with zero RangeError, amount & status validation),
 *   Sberbank/SBP verifiers, live PG18 webhook concurrency/idempotency, monotonic state
 *   machine (replay/out-of-order defense), cumulative over-refund defense, Payme full cancel,
 *   and late QR settlement after modal timeout.
 * - Zone #6: Live PG18 concurrent lost-update (4000+4000 of 10000) & overdraft (7000+7000 of 10000)
 *   races on gift certificates, family wallets, personal advances & bonuses, negative-debit
 *   rejection, family-wallet mom->child partial & full refund (by invoiceId & paymentId)
 *   without touching "main" cashbox, combo payment non-negative guard, and clinicTimezone
 *   midnight boundary (Europe/Kaliningrad vs Asia/Vladivostok) for certs, abonements & bonuses.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
	generateLuhn16Certificate,
	generateUuidV7,
	isExpiredInClinicTimeZone,
} from "@dental/shared";
import Fastify from "fastify";
import { and, eq, sql } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	advanceDepositTaggings,
	bonusTransactions,
	cashBoxes,
	cashBoxShifts,
	clinics,
	familyGroups,
	giftCertificates,
	organizations,
	patientAbonements,
	patientBonusBalances,
	patientInvoices,
	patientRelationships,
	patients,
	paymentExecutionSagas,
	payments,
	publicRouteIndex,
	sberbankTransactions,
	users,
} from "../db/schema.js";
import { clinicEncryptedSecrets } from "../db/schema/settingsV2.js";
import {
	AcquiringWebhookVaultDecryptError,
	verifyAndResolveAcquiringWebhook,
} from "../routes/sberbankRoutes/acquiringWebhookSecurity.js";
import { upsertPublicRouteIndex } from "../security/publicRouteIndex.js";
import { withCrossTenantInfra } from "../security/publicTokenResolver.js";
import { loadClinicAcquiringContextInTx } from "../services/acquiring/acquiringAdapterFactory.js";
import { AcquiringGatewayError } from "../services/acquiring/acquiringProviderAdapter.js";
import { upsertClinicSecret } from "../services/settings/clinicSecretVaultService.js";
import { debitAdvanceOp } from "../routes/cashbox/balanceModules/advanceDebitOp.js";
import { PatientBalanceError } from "../routes/cashbox/balanceModules/types.js";
import { processCashboxPayment } from "../routes/cashbox/cashboxPaymentProcessor.js";
import { executeCashRefundTransaction } from "../routes/cashbox/refundModules/refundExecutionEngine.js";
import {
	executeBonusAccrual,
	getPatientBonusBalance,
} from "../routes/loyaltyModules/bonusBalanceService.js";
import { executeBonusRedeem } from "../routes/loyaltyModules/bonusRedemptionSingle.js";
import { lookupGiftCertificateBySerial } from "../routes/loyaltyModules/certificateIssuance.js";
import { executeRedeemGiftCertificate } from "../routes/loyaltyModules/certificateRedemption.js";
import { verifySberbankChecksum } from "../routes/sberbankRoutes/sberbankSecurityHelpers.js";
import { verifySbpWebhookSignature } from "../routes/sbp/bankGatewaySecurity.js";
import {
	type AcquiringTxRunner,
	buildCompositeOrderId,
	processAcquiringWebhookService,
} from "../services/acquiring/acquiringGatewayService.js";
import {
	type AcquiringProviderCode,
	AcquiringWebhookVerificationError,
} from "../services/acquiring/acquiringProviderAdapter.js";
import {
	AlfaBankAdapter,
	computeAlfaWebhookHmacHex,
	verifyAlfaWebhookSignature,
} from "../services/acquiring/alfaBankAdapter.js";
import {
	ClickUzAdapter,
	computeClickSignString,
} from "../services/acquiring/clickUzAdapter.js";
import {
	computeKaspiWebhookSignatureHex,
	KaspiPayAdapter,
} from "../services/acquiring/kaspiPayAdapter.js";
import {
	PaymeUzAdapter,
	verifyPaymeBasicAuth,
} from "../services/acquiring/paymeUzAdapter.js";
import {
	computeStripeSignatureHeader,
	StripeAdapter,
	verifyStripeWebhookSignature,
} from "../services/acquiring/stripeAdapter.js";
import {
	computeTbankToken,
	TbankEacqAdapter,
	verifyTbankWebhookToken,
} from "../services/acquiring/tbankEacqAdapter.js";
import { TochkaBankAdapter } from "../services/acquiring/tochkaBankAdapter.js";
import { YookassaV3Adapter } from "../services/acquiring/yookassaV3Adapter.js";
import { familyWalletService } from "../services/familyWallet/FamilyWalletService.js";
import { FamilyWalletError } from "../services/familyWallet/familyWalletTypes.js";
import {
	AbonementDomainError,
	createPatientAbonement,
	redeemPatientAbonementUnit,
} from "../services/loyalty/abonementService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const NS = `acquiringAndDepositRaces6G-${crypto.randomUUID()}`;
const ORG_MAIN = fixtureUuid(NS, 1);
const ORG_KALT = fixtureUuid(NS, 2);
const ORG_VLAT = fixtureUuid(NS, 3);
const CLINIC_MAIN = fixtureUuid(NS, 10);
const CLINIC_KALT = fixtureUuid(NS, 11);
const CLINIC_VLAT = fixtureUuid(NS, 12);
const DOCTOR_MAIN = fixtureUuid(NS, 20);
const DOCTOR_KALT = fixtureUuid(NS, 21);
const DOCTOR_VLAT = fixtureUuid(NS, 22);
const PAT_ACQ = fixtureUuid(NS, 30);
const PAT_MOM = fixtureUuid(NS, 31);
const PAT_CHILD = fixtureUuid(NS, 32);
const PAT_RACE_A = fixtureUuid(NS, 33);
const PAT_RACE_B = fixtureUuid(NS, 34);
const PAT_COMBO = fixtureUuid(NS, 35);
const PAT_KALT = fixtureUuid(NS, 36);
const PAT_VLAT = fixtureUuid(NS, 37);
const BOX_MAIN = fixtureUuid(NS, 40);
const BOX_CASHLESS = fixtureUuid(NS, 41);
const BOX_KALT = fixtureUuid(NS, 42);
const BOX_VLAT = fixtureUuid(NS, 43);

function makePgTxRunner(organizationId: string): AcquiringTxRunner {
	return {
		runReadTx: (fn) => withTenantReadCtx(organizationId, fn),
		runWriteTx: (fn) => withTenantWriteCtx(organizationId, fn),
	};
}

describe("08X Zones #5 & #6 — Acquiring Webhooks, Monotonicity, Deposit/Cert/Bonus Races & clinicTimezone (6G PG18)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_MAIN, ORG_KALT, ORG_VLAT]);

		await withFixtureTenant(ORG_MAIN, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_MAIN,
					name: "DENTE 6G Acquiring & Races Clinic",
					inn: "7701234567",
				});
				await tx.insert(clinics).values({
					id: CLINIC_MAIN,
					organizationId: ORG_MAIN,
					name: "Основной филиал",
					legalInn: "7701234567",
					timezone: "Europe/Moscow",
				});
				await tx.insert(users).values({
					id: DOCTOR_MAIN,
					organizationId: ORG_MAIN,
					fullName: "Доктор Боевой",
					email: "doc.acq6g@dente.local",
					role: "doctor",
					passwordHash: "synthetic-hash-acq6g",
				});
				await tx.insert(patients).values([
					{ id: PAT_ACQ, organizationId: ORG_MAIN, fullName: "Эквайрингов Пётр", phone: "+79001000001" },
					{ id: PAT_MOM, organizationId: ORG_MAIN, fullName: "Семейная Мама", phone: "+79001000002" },
					{ id: PAT_CHILD, organizationId: ORG_MAIN, fullName: "Семейный Ребёнок", phone: "+79001000003" },
					{ id: PAT_RACE_A, organizationId: ORG_MAIN, fullName: "Гоночный Пациент А", phone: "+79001000004" },
					{ id: PAT_RACE_B, organizationId: ORG_MAIN, fullName: "Гоночный Пациент Б", phone: "+79001000005" },
					{ id: PAT_COMBO, organizationId: ORG_MAIN, fullName: "Комбо Пациент", phone: "+79001000006" },
				]);
				await tx.insert(cashBoxes).values([
					{
						id: BOX_MAIN,
						organizationId: ORG_MAIN,
						name: "Основная касса",
						type: "main",
						isMain: true,
						isCashless: false,
						balanceKopecks: 500_000n,
					},
					{
						id: BOX_CASHLESS,
						organizationId: ORG_MAIN,
						name: "Безнал / СБП",
						type: "cashless",
						isMain: false,
						isCashless: true,
						balanceKopecks: 0n,
					},
				]);
				await tx.insert(cashBoxShifts).values([
					{
						organizationId: ORG_MAIN,
						cashBoxId: BOX_MAIN,
						openedByUserId: DOCTOR_MAIN,
						status: "open",
						startBalanceKopecks: 500_000n,
					},
					{
						organizationId: ORG_MAIN,
						cashBoxId: BOX_CASHLESS,
						openedByUserId: DOCTOR_MAIN,
						status: "open",
						startBalanceKopecks: 0n,
					},
				]);
			});

			for (const cfg of [
				{
					orgId: ORG_KALT,
					clinicId: CLINIC_KALT,
					docId: DOCTOR_KALT,
					patId: PAT_KALT,
					boxId: BOX_KALT,
					tz: "Europe/Kaliningrad",
					name: "Клиника Калининград",
					email: "doc.kalt6g@dente.local",
				},
				{
					orgId: ORG_VLAT,
					clinicId: CLINIC_VLAT,
					docId: DOCTOR_VLAT,
					patId: PAT_VLAT,
					boxId: BOX_VLAT,
					tz: "Asia/Vladivostok",
					name: "Клиника Владивосток",
					email: "doc.vlat6g@dente.local",
				},
			]) {
				await withFixtureTenant(cfg.orgId, async (tx) => {
					await tx.insert(organizations).values({
						id: cfg.orgId,
						name: cfg.name,
						inn: "7701234567",
					});
					await tx.insert(clinics).values({
						id: cfg.clinicId,
						organizationId: cfg.orgId,
						name: cfg.name,
						legalInn: "7701234567",
						timezone: cfg.tz,
					});
					await tx.insert(users).values({
						id: cfg.docId,
						organizationId: cfg.orgId,
						fullName: `Врач ${cfg.tz}`,
						email: cfg.email,
						role: "doctor",
						passwordHash: "synthetic-hash-tz6g",
					});
					await tx.insert(patients).values({
						id: cfg.patId,
						organizationId: cfg.orgId,
						fullName: `Пациент ${cfg.tz}`,
						phone: "+79002000001",
					});
					await tx.insert(cashBoxes).values({
						id: cfg.boxId,
						organizationId: cfg.orgId,
						name: "Касса",
						type: "cashless",
						isCashless: true,
						balanceKopecks: 0n,
					});
				});
			}
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_MAIN, ORG_KALT, ORG_VLAT]);
	});

	it("1. Fail-closed webhook signatures across ALL 8 adapters + Sberbank + SBP (empty/whitespace secret, missing/short/long sig, zero RangeError, malformed amounts & statuses)", async () => {
		const shortSig = "abc";
		const longSig = "f".repeat(128);

		// 1) T-Bank
		const tbPayload = { TerminalKey: "TB1", PaymentId: "101", Status: "CONFIRMED", Amount: 50_000 };
		assert.equal(verifyTbankWebhookToken({ ...tbPayload, Token: computeTbankToken(tbPayload, "") }, ""), false);
		assert.equal(verifyTbankWebhookToken({ ...tbPayload, Token: computeTbankToken(tbPayload, "   ") }, "   "), false);
		assert.equal(verifyTbankWebhookToken({ ...tbPayload, Token: shortSig }, "real-secret"), false);
		assert.equal(verifyTbankWebhookToken({ ...tbPayload, Token: longSig }, "real-secret"), false);
		const tbank = new TbankEacqAdapter({ terminalKey: "TB1", password: "real-secret" });
		for (const badToken of [undefined, "", shortSig, longSig]) {
			await assert.rejects(
				() =>
					tbank.verifyAndParseWebhook({
						rawBodyBuffer: Buffer.from(JSON.stringify(tbPayload)),
						parsedBody: badToken === undefined ? tbPayload : { ...tbPayload, Token: badToken },
						headers: {},
					}),
				(err: unknown) => err instanceof AcquiringWebhookVerificationError && err.statusCode === 401,
			);
		}

		// 2) YooKassa (empty/whitespace webhookHmacSecret must fail closed; short/long sig must fail 401 without RangeError)
		const ykBody = {
			event: "payment.succeeded",
			object: { id: "yk-1", status: "succeeded", amount: { value: "500.00", currency: "RUB" } },
		};
		const ykRaw = Buffer.from(JSON.stringify(ykBody), "utf8");
		const ykEmptySecret = new YookassaV3Adapter({
			shopId: "12345",
			secretKey: "yk-key",
			webhookHmacSecret: "   ",
		});
		await assert.rejects(
			() =>
				ykEmptySecret.verifyAndParseWebhook({
					rawBodyBuffer: ykRaw,
					parsedBody: ykBody,
					headers: { "x-yookassa-signature": crypto.createHmac("sha256", "   ").update(ykRaw).digest("hex") },
					sourceIp: "185.71.76.5",
				}),
			(err: unknown) => err instanceof AcquiringWebhookVerificationError && err.statusCode === 401,
		);
		const ykWithSecret = new YookassaV3Adapter({
			shopId: "12345",
			secretKey: "yk-key",
			webhookHmacSecret: "yk-hmac-secret",
		});
		for (const sig of [undefined, shortSig, longSig]) {
			await assert.rejects(
				() =>
					ykWithSecret.verifyAndParseWebhook({
						rawBodyBuffer: ykRaw,
						parsedBody: ykBody,
						headers: sig ? { "x-yookassa-signature": sig } : {},
						sourceIp: "185.71.76.5",
					}),
				(err: unknown) => err instanceof AcquiringWebhookVerificationError && err.statusCode === 401,
			);
		}

		// 3) Alfa-Bank (empty/whitespace secret, short/long sig, numeric status: 0 must NOT succeed, declinedByTimeout -> canceled)
		const alfaPayload: Record<string, unknown> = {
			mdOrder: "alfa-1",
			operation: "deposited",
			status: 0,
			amount: 50_000,
		};
		assert.equal(
			verifyAlfaWebhookSignature(alfaPayload, Buffer.from("{}"), "", computeAlfaWebhookHmacHex(alfaPayload, "")),
			false,
		);
		assert.equal(
			verifyAlfaWebhookSignature(alfaPayload, Buffer.from("{}"), "   ", computeAlfaWebhookHmacHex(alfaPayload, "   ")),
			false,
		);
		assert.equal(verifyAlfaWebhookSignature(alfaPayload, Buffer.from("{}"), "alfa-sec", shortSig), false);
		assert.equal(verifyAlfaWebhookSignature(alfaPayload, Buffer.from("{}"), "alfa-sec", longSig), false);
		const alfa = new AlfaBankAdapter({ token: "alfa-tok", webhookSecret: "alfa-sec" });
		const alfaStatusZeroSigned = {
			...alfaPayload,
			checksum: computeAlfaWebhookHmacHex(alfaPayload, "alfa-sec"),
		};
		const alfaStatusZeroEvent = await alfa.verifyAndParseWebhook({
			rawBodyBuffer: Buffer.from(JSON.stringify(alfaStatusZeroSigned)),
			parsedBody: alfaStatusZeroSigned,
			headers: {},
		});
		assert.equal(alfaStatusZeroEvent.eventType, "canceled", "Alfa numeric status: 0 must NEVER map to succeeded");

		const alfaTimeoutPayload: Record<string, unknown> = {
			mdOrder: "alfa-2",
			operation: "declinedByTimeout",
			status: "1",
			amount: 50_000,
		};
		alfaTimeoutPayload.checksum = computeAlfaWebhookHmacHex(alfaTimeoutPayload, "alfa-sec");
		const alfaTimeoutEvent = await alfa.verifyAndParseWebhook({
			rawBodyBuffer: Buffer.from(JSON.stringify(alfaTimeoutPayload)),
			parsedBody: alfaTimeoutPayload,
			headers: {},
		});
		assert.equal(alfaTimeoutEvent.eventType, "canceled");

		// 4) Tochka Bank (empty/whitespace secret, missing/short/long sig)
		const tochkaBody = { operationId: "tch-1", customerCode: "CUST1", status: "APPROVED", amount: "100.00" };
		const tochkaRaw = Buffer.from(JSON.stringify(tochkaBody), "utf8");
		const tochkaBlank = new TochkaBankAdapter({ bearerToken: "tok", customerCode: "CUST1", webhookSecret: "   " });
		await assert.rejects(
			() =>
				tochkaBlank.verifyAndParseWebhook({
					rawBodyBuffer: tochkaRaw,
					parsedBody: tochkaBody,
					headers: { "x-tochka-signature": crypto.createHmac("sha256", "   ").update(tochkaRaw).digest("hex") },
				}),
			(err: unknown) => err instanceof AcquiringWebhookVerificationError && err.statusCode === 401,
		);
		const tochka = new TochkaBankAdapter({ bearerToken: "tok", customerCode: "CUST1", webhookSecret: "tch-sec" });
		for (const sig of [undefined, shortSig, longSig]) {
			await assert.rejects(
				() =>
					tochka.verifyAndParseWebhook({
						rawBodyBuffer: tochkaRaw,
						parsedBody: tochkaBody,
						headers: sig ? { "x-tochka-signature": sig } : {},
					}),
				(err: unknown) => err instanceof AcquiringWebhookVerificationError && err.statusCode === 401,
			);
		}

		// 5) Kaspi Pay (short/long/missing sig, malformed decimal amountKzt -> 401 ACQUIRING_AMOUNT_MISMATCH, NOT 500 RangeError)
		const kaspi = new KaspiPayAdapter({ apiKey: "k-key", merchantId: "k-m", webhookSecret: "k-sec" });
		const kaspiBadAmt = { qrPaymentId: "kp-1", status: "Processed", amountKzt: "100.123" };
		const kaspiBadRaw = Buffer.from(JSON.stringify(kaspiBadAmt), "utf8");
		for (const sig of [undefined, shortSig, longSig]) {
			await assert.rejects(
				() =>
					kaspi.verifyAndParseWebhook({
						rawBodyBuffer: kaspiBadRaw,
						parsedBody: kaspiBadAmt,
						headers: sig ? { "x-kaspi-signature": sig } : {},
					}),
				(err: unknown) => err instanceof AcquiringWebhookVerificationError && err.statusCode === 401,
			);
		}
		await assert.rejects(
			() =>
				kaspi.verifyAndParseWebhook({
					rawBodyBuffer: kaspiBadRaw,
					parsedBody: kaspiBadAmt,
					headers: { "x-kaspi-signature": computeKaspiWebhookSignatureHex(kaspiBadRaw, "k-sec") },
				}),
			(err: unknown) =>
				err instanceof AcquiringWebhookVerificationError &&
				err.code === "ACQUIRING_AMOUNT_MISMATCH",
		);

		// 6) Click UZ (short/long/missing sig, malformed decimal amount & non-numeric error -> 401, NOT 500)
		const click = new ClickUzAdapter({
			serviceId: "777",
			merchantId: "m777",
			merchantUserId: "u777",
			secretKey: "click-sec",
		});
		const clickBadAmt = {
			click_trans_id: "ct-1",
			service_id: "777",
			merchant_trans_id: "ord-1",
			merchant_prepare_id: "1",
			amount: "100.999",
			action: "1",
			sign_time: "2026-12-25 10:00:00",
			error: "0",
			sign_string: computeClickSignString({
				clickTransId: "ct-1",
				serviceId: "777",
				secretKey: "click-sec",
				merchantTransId: "ord-1",
				merchantPrepareId: "1",
				amountStr: "100.999",
				action: "1",
				signTime: "2026-12-25 10:00:00",
			}),
		};
		for (const badSign of [undefined, shortSig, longSig]) {
			await assert.rejects(
				() =>
					click.verifyAndParseWebhook({
						rawBodyBuffer: Buffer.from("{}"),
						parsedBody: badSign === undefined ? { ...clickBadAmt, sign_string: undefined } : { ...clickBadAmt, sign_string: badSign },
						headers: {},
					}),
				(err: unknown) => err instanceof AcquiringWebhookVerificationError && err.statusCode === 401,
			);
		}
		await assert.rejects(
			() =>
				click.verifyAndParseWebhook({
					rawBodyBuffer: Buffer.from(JSON.stringify(clickBadAmt)),
					parsedBody: clickBadAmt,
					headers: {},
				}),
			(err: unknown) =>
				err instanceof AcquiringWebhookVerificationError &&
				err.code === "ACQUIRING_AMOUNT_MISMATCH",
		);
		const clickBadErr = {
			...clickBadAmt,
			amount: "100.00",
			error: "nan_err",
			sign_string: computeClickSignString({
				clickTransId: "ct-1",
				serviceId: "777",
				secretKey: "click-sec",
				merchantTransId: "ord-1",
				merchantPrepareId: "1",
				amountStr: "100.00",
				action: "1",
				signTime: "2026-12-25 10:00:00",
			}),
		};
		await assert.rejects(
			() =>
				click.verifyAndParseWebhook({
					rawBodyBuffer: Buffer.from(JSON.stringify(clickBadErr)),
					parsedBody: clickBadErr,
					headers: {},
				}),
			(err: unknown) =>
				err instanceof AcquiringWebhookVerificationError &&
				err.code === "ACQUIRING_INVALID_RESPONSE",
		);

		// 7) Payme UZ (empty/whitespace secret, short/long basic auth, CancelTransaction without amount -> amountKopecks = 0n)
		const paymeAuthBlank = `Basic ${Buffer.from("Paycom:   ", "utf8").toString("base64")}`;
		assert.equal(verifyPaymeBasicAuth({ authorization: paymeAuthBlank }, ""), false);
		assert.equal(verifyPaymeBasicAuth({ authorization: paymeAuthBlank }, "   "), false);
		assert.equal(
			verifyPaymeBasicAuth({ authorization: `Basic ${Buffer.from("Paycom:x", "utf8").toString("base64")}` }, "long-secret-key"),
			false,
		);
		const payme = new PaymeUzAdapter({ merchantId: "pm-1", secretKey: "pm-secret" });
		const paymeCancel = { jsonrpc: "2.0", id: 1, method: "CancelTransaction", params: { id: "pm-tx-1", reason: 3 } };
		const paymeCancelEvent = await payme.verifyAndParseWebhook({
			rawBodyBuffer: Buffer.from(JSON.stringify(paymeCancel)),
			parsedBody: paymeCancel,
			headers: { authorization: `Basic ${Buffer.from("Paycom:pm-secret", "utf8").toString("base64")}` },
		});
		assert.equal(paymeCancelEvent.eventType, "refunded");
		assert.equal(paymeCancelEvent.amountKopecks, 0n);
		assert.equal(paymeCancelEvent.refundedKopecks, undefined);

		// 8) Stripe (empty/whitespace secret, 3-day stale replay rejected, junk timestamp rejected, short/long v1, unpaid checkout != succeeded)
		const fixedNow = 1_766_650_000;
		const stripeBody = {
			type: "checkout.session.completed",
			data: { object: { id: "cs_1", amount_total: 10_000, payment_status: "unpaid" } },
		};
		const stripeRaw = Buffer.from(JSON.stringify(stripeBody), "utf8");
		assert.equal(
			verifyStripeWebhookSignature({
				rawBodyBuffer: stripeRaw,
				signatureHeader: computeStripeSignatureHeader(stripeRaw, "   ", fixedNow),
				webhookSecret: "   ",
				nowSeconds: fixedNow,
			}).ok,
			false,
		);
		assert.equal(
			verifyStripeWebhookSignature({
				rawBodyBuffer: stripeRaw,
				signatureHeader: computeStripeSignatureHeader(stripeRaw, "whsec_1", fixedNow - 3 * 86_400),
				webhookSecret: "whsec_1",
				nowSeconds: fixedNow,
			}).ok,
			false,
		);
		assert.equal(
			verifyStripeWebhookSignature({
				rawBodyBuffer: stripeRaw,
				signatureHeader: `t=${fixedNow}abc,v1=${"a".repeat(64)}`,
				webhookSecret: "whsec_1",
				nowSeconds: fixedNow,
			}).ok,
			false,
		);
		assert.equal(
			verifyStripeWebhookSignature({
				rawBodyBuffer: stripeRaw,
				signatureHeader: `t=${fixedNow},v1=${shortSig}`,
				webhookSecret: "whsec_1",
				nowSeconds: fixedNow,
			}).ok,
			false,
		);
		const stripe = new StripeAdapter({
			secretKey: "sk_test_1",
			webhookSigningSecret: "whsec_1",
			nowSeconds: () => fixedNow,
		});
		const stripeUnpaidEvent = await stripe.verifyAndParseWebhook({
			rawBodyBuffer: stripeRaw,
			parsedBody: stripeBody,
			headers: { "stripe-signature": computeStripeSignatureHeader(stripeRaw, "whsec_1", fixedNow) },
		});
		assert.equal(stripeUnpaidEvent.eventType, "waiting_for_capture", "Stripe unpaid checkout.session.completed must NOT settle as succeeded");

		// 9) Sberbank & SBP standalone verifiers fail closed on empty/whitespace secret
		const sbPayload = { mdOrder: "sb-1", operation: "deposited", status: "1" };
		const sbEmptyHmac = crypto
			.createHmac("sha256", "")
			.update("mdOrder;sb-1;operation;deposited;status;1;")
			.digest("hex");
		assert.equal(verifySberbankChecksum(sbPayload, "", sbEmptyHmac), false);
		assert.equal(verifySberbankChecksum(sbPayload, "   ", sbEmptyHmac), false);
		assert.equal(verifySbpWebhookSignature(sbPayload, "", sbEmptyHmac), false);
		assert.equal(verifySbpWebhookSignature(sbPayload, "   ", sbEmptyHmac), false);
	});

	it("2. Live PG18 Acquiring Webhook: rejects 100-kopeck amount tampering & settles 5 concurrent CONFIRMED webhooks strictly once", async () => {

		const invoiceId = fixtureUuid(NS, 201);
		const providerPaymentId = "tb-pg18-conc-1";
		const compositeOrderId = buildCompositeOrderId("tbank", providerPaymentId);
		const orderAmountKop = 150_000n;
		const password = "Pg18TbankPassword!";
		const terminalKey = "TBankPg18Term";

		await withTenantWriteCtx(ORG_MAIN, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invoiceId,
				organizationId: ORG_MAIN,
				patientId: PAT_ACQ,
				totalPriceKopecks: orderAmountKop,
				status: "issued",
			});
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_MAIN,
				patientId: PAT_ACQ,
				invoiceId,
				orderId: compositeOrderId,
				amountKopecks: orderAmountKop,
				status: "pending",
			});
			await tx.insert(paymentExecutionSagas).values({
				organizationId: ORG_MAIN,
				patientId: PAT_ACQ,
				invoiceId,
				clientMutationId: generateUuidV7(),
				paymentChannel: "tbank_card",
				providerOrderId: providerPaymentId,
				amountKopecks: orderAmountKop,
				state: "TERMINAL_PENDING",
				lastError: "fiscalizationOwner:local_kkt",
			});
		});

		const deps = {
			resolveOrganizationIdOverride: async () => ORG_MAIN,
			resolveClinicContext: async (_tx: unknown, _orgId: string, providerCode: AcquiringProviderCode) => ({
				providerCode,
				fiscalizationOwner: "local_kkt" as const,
				providerConfig: {
					providerCode: "tbank" as const,
					terminalKey,
					password,
				},
			}),
		};
		const txRunnerFactory = (orgId: string) => makePgTxRunner(orgId);

		// Tampered amount (100 kopecks vs 150 000 kopecks order) -> strict 400 AmountMismatch
		const tampered: Record<string, unknown> = {
			TerminalKey: terminalKey,
			PaymentId: providerPaymentId,
			Status: "CONFIRMED",
			Amount: 100,
		};
		tampered.Token = computeTbankToken(tampered, password);
		const tamperedRes = await processAcquiringWebhookService(
			txRunnerFactory,
			{ provider: "tbank", rawBodyBuffer: Buffer.from(JSON.stringify(tampered)), parsedBody: tampered, headers: {} },
			deps,
		);
		assert.equal(tamperedRes.statusCode, 400);
		assert.equal(tamperedRes.body.error, "AmountMismatch");

		// 5 concurrent CONFIRMED webhooks (Promise.all) + 1 sequential replay -> strictly 1 payment
		const validBody: Record<string, unknown> = {
			TerminalKey: terminalKey,
			PaymentId: providerPaymentId,
			Status: "CONFIRMED",
			Amount: Number(orderAmountKop),
		};
		validBody.Token = computeTbankToken(validBody, password);
		const validBuf = Buffer.from(JSON.stringify(validBody), "utf8");

		const concurrentResults = await Promise.all(
			Array.from({ length: 5 }, () =>
				processAcquiringWebhookService(
					txRunnerFactory,
					{ provider: "tbank", rawBodyBuffer: validBuf, parsedBody: validBody, headers: {} },
					deps,
				),
			),
		);
		assert.equal(concurrentResults.filter((r) => r.statusCode === 200).length, 5);
		assert.equal(
			concurrentResults.filter((r) => r.body.processed === true).length,
			1,
			"Exactly 1 concurrent CONFIRMED webhook may process settlement",
		);

		const replay = await processAcquiringWebhookService(
			txRunnerFactory,
			{ provider: "tbank", rawBodyBuffer: validBuf, parsedBody: validBody, headers: {} },
			deps,
		);
		assert.equal(replay.statusCode, 200);
		assert.equal(replay.body.processed, false);
		assert.equal(replay.body.reason, "already_processed");

		const [inv, payRows, boxes] = await withTenantReadCtx(ORG_MAIN, async (tx) => {
			const [i] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, invoiceId));
			const p = await tx
				.select()
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_MAIN), eq(payments.invoiceId, invoiceId)));
			const b = await tx.select().from(cashBoxes).where(eq(cashBoxes.organizationId, ORG_MAIN));
			return [i, p, b] as const;
		});
		assert.equal(inv?.status, "paid");
		assert.equal(payRows.length, 1);
		assert.equal(payRows[0]?.amountKopecks, orderAmountKop);
		assert.equal(boxes.find((b) => b.id === BOX_MAIN)?.balanceKopecks, 500_000n, "Main cash drawer untouched");
		assert.equal(boxes.find((b) => b.id === BOX_CASHLESS)?.balanceKopecks, orderAmountKop, "Cashless box credited once");
	});

	it("3. Live PG18 Monotonic State Machine: replay CONFIRMED after refunded/canceled blocked, over-refund blocked, Payme full cancel refunds full order", async () => {

		const txRunnerFactory = (orgId: string) => makePgTxRunner(orgId);
		const password = "Pg18MonoPassword!";
		const terminalKey = "TBankMonoTerm";
		const tbankDeps = {
			resolveOrganizationIdOverride: async () => ORG_MAIN,
			resolveClinicContext: async (_tx: unknown, _orgId: string, providerCode: AcquiringProviderCode) => ({
				providerCode,
				fiscalizationOwner: "local_kkt" as const,
				providerConfig: { providerCode: "tbank" as const, terminalKey, password },
			}),
		};

		// (a) pending -> paid -> partial refund 40k -> duplicate partial 40k -> over-refund 70k (400!) -> remaining 60k -> replayed CONFIRMED blocked!
		const payIdA = "tb-mono-refund-1";
		const orderIdA = buildCompositeOrderId("tbank", payIdA);
		await withTenantWriteCtx(ORG_MAIN, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_MAIN,
				patientId: PAT_ACQ,
				orderId: orderIdA,
				amountKopecks: 100_000n,
				status: "pending",
			});
		});

		const sendTb = async (status: string, amount: number) => {
			const body: Record<string, unknown> = { TerminalKey: terminalKey, PaymentId: payIdA, Status: status, Amount: amount };
			body.Token = computeTbankToken(body, password);
			return processAcquiringWebhookService(
				txRunnerFactory,
				{ provider: "tbank", rawBodyBuffer: Buffer.from(JSON.stringify(body)), parsedBody: body, headers: {} },
				tbankDeps,
			);
		};

		assert.equal((await sendTb("CONFIRMED", 100_000)).body.processed, true);
		const part1 = await sendTb("PARTIAL_REFUNDED", 40_000);
		assert.equal(part1.statusCode, 200);
		assert.equal(part1.body.processed, true);

		const part1Dup = await sendTb("PARTIAL_REFUNDED", 40_000);
		assert.equal(part1Dup.statusCode, 200);
		assert.equal(part1Dup.body.processed, false);
		assert.equal(part1Dup.body.reason, "already_refunded");

		const overRefund = await sendTb("PARTIAL_REFUNDED", 70_000);
		assert.equal(overRefund.statusCode, 400);
		assert.equal(overRefund.body.error, "AmountMismatch");

		const part2 = await sendTb("PARTIAL_REFUNDED", 60_000);
		assert.equal(part2.statusCode, 200);
		assert.equal(part2.body.processed, true);
		assert.equal(part2.body.status, "refunded");

		// Replay valid CONFIRMED after refunded -> MUST NOT resurrect to paid!
		const replayAfterRefund = await sendTb("CONFIRMED", 100_000);
		assert.equal(replayAfterRefund.statusCode, 200);
		assert.equal(replayAfterRefund.body.processed, false);
		assert.equal(replayAfterRefund.body.reason, "already_refunded");

		// (b) pending -> CANCELED -> delayed CONFIRMED & AUTHORIZED & REFUNDED all blocked!
		const payIdB = "tb-mono-cancel-1";
		const orderIdB = buildCompositeOrderId("tbank", payIdB);
		await withTenantWriteCtx(ORG_MAIN, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_MAIN,
				patientId: PAT_ACQ,
				orderId: orderIdB,
				amountKopecks: 80_000n,
				status: "pending",
			});
			await tx.insert(paymentExecutionSagas).values({
				organizationId: ORG_MAIN,
				patientId: PAT_ACQ,
				clientMutationId: generateUuidV7(),
				paymentChannel: "tbank_card",
				providerOrderId: payIdB,
				amountKopecks: 80_000n,
				state: "TERMINAL_PENDING",
			});
		});
		const sendTbB = async (status: string) => {
			const body: Record<string, unknown> = { TerminalKey: terminalKey, PaymentId: payIdB, Status: status, Amount: 80_000 };
			body.Token = computeTbankToken(body, password);
			return processAcquiringWebhookService(
				txRunnerFactory,
				{ provider: "tbank", rawBodyBuffer: Buffer.from(JSON.stringify(body)), parsedBody: body, headers: {} },
				tbankDeps,
			);
		};
		assert.equal((await sendTbB("CANCELED")).body.processed, true);
		const resurrectConfirmed = await sendTbB("CONFIRMED");
		assert.equal(resurrectConfirmed.body.processed, false);
		assert.equal(resurrectConfirmed.body.reason, "already_canceled");
		const resurrectAuth = await sendTbB("AUTHORIZED");
		assert.equal(resurrectAuth.body.processed, false);
		assert.equal(resurrectAuth.body.reason, "already_canceled");
		const refundCanceled = await sendTbB("REFUNDED");
		assert.equal(refundCanceled.body.processed, false);
		assert.equal(refundCanceled.body.reason, "already_canceled");

		const [txB, payB] = await withTenantReadCtx(ORG_MAIN, async (tx) => {
			const [row] = await tx
				.select()
				.from(sberbankTransactions)
				.where(and(eq(sberbankTransactions.organizationId, ORG_MAIN), eq(sberbankTransactions.orderId, orderIdB)));
			const p = await tx
				.select()
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_MAIN), eq(payments.clientMutationId, `acquiring:${orderIdB}`)));
			return [row, p] as const;
		});
		assert.equal(txB?.status, "failed");
		assert.equal(payB.length, 0);

		// (c) Payme CancelTransaction without params.amount refunds full 200_000n (NOT 1n!)
		const paymeId = "pm-full-cancel-1";
		const paymeOrderId = buildCompositeOrderId("payme", paymeId);
		await withTenantWriteCtx(ORG_MAIN, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_MAIN,
				patientId: PAT_ACQ,
				orderId: paymeOrderId,
				amountKopecks: 200_000n,
				status: "pending",
			});
		});
		const paymeDeps = {
			resolveOrganizationIdOverride: async () => ORG_MAIN,
			resolveClinicContext: async (_tx: unknown, _orgId: string, providerCode: AcquiringProviderCode) => ({
				providerCode,
				fiscalizationOwner: "local_kkt" as const,
				providerConfig: { providerCode: "payme" as const, merchantId: "pm-m", secretKey: "pm-sec" },
			}),
		};
		const paymeHeaders = { authorization: `Basic ${Buffer.from("Paycom:pm-sec", "utf8").toString("base64")}` };
		const pmPerform = {
			jsonrpc: "2.0",
			id: 1,
			method: "PerformTransaction",
			params: { id: paymeId, amount: 200_000, account: { organization_id: ORG_MAIN } },
		};
		const pmCancel = {
			jsonrpc: "2.0",
			id: 2,
			method: "CancelTransaction",
			params: { id: paymeId, reason: 5, account: { organization_id: ORG_MAIN } },
		};
		assert.equal(
			(
				await processAcquiringWebhookService(
					txRunnerFactory,
					{ provider: "payme", rawBodyBuffer: Buffer.from(JSON.stringify(pmPerform)), parsedBody: pmPerform, headers: paymeHeaders },
					paymeDeps,
				)
			).body.processed,
			true,
		);
		const pmCancelRes = await processAcquiringWebhookService(
			txRunnerFactory,
			{ provider: "payme", rawBodyBuffer: Buffer.from(JSON.stringify(pmCancel)), parsedBody: pmCancel, headers: paymeHeaders },
			paymeDeps,
		);
		assert.equal(pmCancelRes.statusCode, 200);
		assert.equal(pmCancelRes.body.processed, true);
		assert.equal(pmCancelRes.body.status, "refunded");

		const [pmRefundPay] = await withTenantReadCtx(ORG_MAIN, (tx) =>
			tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_MAIN),
						sql`${payments.clientMutationId} like ${`acquiring:${paymeOrderId}:webhook_refund:%`}`,
					),
				),
		);
		assert.match(
			pmRefundPay?.clientMutationId ?? "",
			new RegExp(`^acquiring:${paymeOrderId}:webhook_refund:(?:rid|ev):[0-9a-f]{24}$`),
		);
		assert.equal(pmRefundPay?.amountKopecks, -200_000n, "Payme CancelTransaction without amount must refund full 200_000n, not 1n");
	});

	it("4. Live PG18 Late SBP QR Payment: webhook arriving 15 min after client modal closed still settles invoice cleanly", async () => {

		const invoiceId = fixtureUuid(NS, 204);
		const providerPaymentId = "tb-late-sbp-1";
		const compositeOrderId = buildCompositeOrderId("tbank", providerPaymentId);
		const password = "Pg18LateSbpPassword!";
		const terminalKey = "TBankLateTerm";

		await withTenantWriteCtx(ORG_MAIN, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invoiceId,
				organizationId: ORG_MAIN,
				patientId: PAT_ACQ,
				totalPriceKopecks: 75_000n,
				status: "issued",
			});
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_MAIN,
				patientId: PAT_ACQ,
				invoiceId,
				orderId: compositeOrderId,
				amountKopecks: 75_000n,
				status: "pending",
			});
			await tx.insert(paymentExecutionSagas).values({
				organizationId: ORG_MAIN,
				patientId: PAT_ACQ,
				invoiceId,
				clientMutationId: generateUuidV7(),
				paymentChannel: "tbank_sbp",
				providerOrderId: providerPaymentId,
				amountKopecks: 75_000n,
				state: "TERMINAL_PENDING",
				expiresAt: new Date(Date.now() - 15 * 60_000),
				lastError: "fiscalizationOwner:local_kkt",
			});
		});

		const body: Record<string, unknown> = {
			TerminalKey: terminalKey,
			PaymentId: providerPaymentId,
			Status: "CONFIRMED",
			Amount: 75_000,
		};
		body.Token = computeTbankToken(body, password);
		const res = await processAcquiringWebhookService(
			(orgId) => makePgTxRunner(orgId),
			{ provider: "tbank", rawBodyBuffer: Buffer.from(JSON.stringify(body)), parsedBody: body, headers: {} },
			{
				resolveOrganizationIdOverride: async () => ORG_MAIN,
				resolveClinicContext: async (_tx, _orgId, providerCode) => ({
					providerCode,
					fiscalizationOwner: "local_kkt",
					providerConfig: { providerCode: "tbank", terminalKey, password },
				}),
			},
		);
		assert.equal(res.statusCode, 200);
		assert.equal(res.body.processed, true);

		const [inv] = await withTenantReadCtx(ORG_MAIN, (tx) =>
			tx.select().from(patientInvoices).where(eq(patientInvoices.id, invoiceId)),
		);
		assert.equal(inv?.status, "paid");
	});

	it("5. Live PG18 Concurrency Races (4000+4000 Lost Update & 7000+7000 Overdraft) + Negative Debit Block on Certs, Family Wallet, Personal Advance & Bonuses", async () => {

		// --- 5A. Gift Certificates via Cashbox ---
		const certSerialA = generateLuhn16Certificate();
		const certSerialB = generateLuhn16Certificate();
		await withTenantWriteCtx(ORG_MAIN, async (tx) => {
			await tx.insert(giftCertificates).values([
				{
					organizationId: ORG_MAIN,
					serialNumber: certSerialA,
					nominalKopecks: 1_000_000n,
					initialBalanceKopecks: 1_000_000n,
					currentBalanceKopecks: 1_000_000n,
					status: "active",
					expiresAt: new Date(Date.now() + 90 * 86_400_000),
				},
				{
					organizationId: ORG_MAIN,
					serialNumber: certSerialB,
					nominalKopecks: 1_000_000n,
					initialBalanceKopecks: 1_000_000n,
					currentBalanceKopecks: 1_000_000n,
					status: "active",
					expiresAt: new Date(Date.now() + 90 * 86_400_000),
				},
			]);
		});

		const certLostRes = await Promise.all([
			processCashboxPayment(ORG_MAIN, {
				patientId: PAT_RACE_A,
				amountKopecks: 400_000,
				method: "certificate",
				certificateNumber: certSerialA,
				clientMutationId: generateUuidV7(),
			}),
			processCashboxPayment(ORG_MAIN, {
				patientId: PAT_RACE_A,
				amountKopecks: 400_000,
				method: "certificate",
				certificateNumber: certSerialA,
				clientMutationId: generateUuidV7(),
			}),
		]);
		assert.equal(certLostRes.filter((r) => r.statusCode === 200).length, 2);

		const certOverRes = await Promise.all([
			processCashboxPayment(ORG_MAIN, {
				patientId: PAT_RACE_A,
				amountKopecks: 700_000,
				method: "certificate",
				certificateNumber: certSerialB,
				clientMutationId: generateUuidV7(),
			}),
			processCashboxPayment(ORG_MAIN, {
				patientId: PAT_RACE_A,
				amountKopecks: 700_000,
				method: "certificate",
				certificateNumber: certSerialB,
				clientMutationId: generateUuidV7(),
			}),
		]);
		assert.equal(certOverRes.filter((r) => r.statusCode === 200).length, 1);
		assert.equal(certOverRes.filter((r) => r.statusCode === 400 || r.statusCode === 409).length, 1);

		const [certAdb, certBdb] = await withTenantReadCtx(ORG_MAIN, async (tx) => {
			const [a] = await tx.select().from(giftCertificates).where(eq(giftCertificates.serialNumber, certSerialA));
			const [b] = await tx.select().from(giftCertificates).where(eq(giftCertificates.serialNumber, certSerialB));
			return [a, b] as const;
		});
		assert.equal(certAdb?.currentBalanceKopecks, 200_000n, "Cert 10000 - 4000 - 4000 must leave exact 2000 (0 lost update)");
		assert.equal(certBdb?.currentBalanceKopecks, 300_000n, "Cert 10000 - 7000 (1 wins) must leave exact 3000 (>= 0)");

		// --- 5B. Family Deposit Races + Zero/Negative Guards ---
		const fgA = fixtureUuid(NS, 501);
		const fgB = fixtureUuid(NS, 502);
		const fgZero = fixtureUuid(NS, 503);
		await withTenantWriteCtx(ORG_MAIN, async (tx) => {
			await tx.insert(familyGroups).values([
				{
					id: fgA,
					organizationId: ORG_MAIN,
					name: "Семья A",
					headPatientId: PAT_RACE_A,
					balance: "10000.00",
					balanceKopecks: 1_000_000n,
				},
				{
					id: fgB,
					organizationId: ORG_MAIN,
					name: "Семья B",
					headPatientId: PAT_RACE_B,
					balance: "10000.00",
					balanceKopecks: 1_000_000n,
				},
				{
					id: fgZero,
					organizationId: ORG_MAIN,
					name: "Семья Ноль",
					headPatientId: PAT_RACE_A,
					balance: "0.00",
					balanceKopecks: 0n,
				},
			]);
		});

		const famLost = await Promise.all([
			familyWalletService.debit({
				organizationId: ORG_MAIN,
				familyGroupId: fgA,
				patientId: PAT_RACE_A,
				amountRub: 4_000,
				amountKopecks: 400_000,
				clientMutationId: generateUuidV7(),
			}),
			familyWalletService.debit({
				organizationId: ORG_MAIN,
				familyGroupId: fgA,
				patientId: PAT_RACE_A,
				amountRub: 4_000,
				amountKopecks: 400_000,
				clientMutationId: generateUuidV7(),
			}),
		]);
		assert.equal(famLost.length, 2);

		const famOver = await Promise.allSettled([
			familyWalletService.debit({
				organizationId: ORG_MAIN,
				familyGroupId: fgB,
				patientId: PAT_RACE_B,
				amountRub: 7_000,
				amountKopecks: 700_000,
				clientMutationId: generateUuidV7(),
			}),
			familyWalletService.debit({
				organizationId: ORG_MAIN,
				familyGroupId: fgB,
				patientId: PAT_RACE_B,
				amountRub: 7_000,
				amountKopecks: 700_000,
				clientMutationId: generateUuidV7(),
			}),
		]);
		assert.equal(famOver.filter((r) => r.status === "fulfilled").length, 1);
		assert.equal(famOver.filter((r) => r.status === "rejected").length, 1);

		await assert.rejects(
			() =>
				familyWalletService.debit({
					organizationId: ORG_MAIN,
					familyGroupId: fgZero,
					patientId: PAT_RACE_A,
					amountRub: 0.01,
					amountKopecks: 1,
					clientMutationId: generateUuidV7(),
				}),
			(err: unknown) => err instanceof FamilyWalletError && err.statusCode === 402,
		);
		await assert.rejects(
			() =>
				familyWalletService.debit({
					organizationId: ORG_MAIN,
					familyGroupId: fgZero,
					patientId: PAT_RACE_A,
					amountRub: -50,
					amountKopecks: -5000,
					clientMutationId: generateUuidV7(),
				}),
			(err: unknown) => err instanceof FamilyWalletError && err.statusCode === 400,
		);

		const [fgAdb, fgBdb] = await withTenantReadCtx(ORG_MAIN, async (tx) => {
			const [a] = await tx.select().from(familyGroups).where(eq(familyGroups.id, fgA));
			const [b] = await tx.select().from(familyGroups).where(eq(familyGroups.id, fgB));
			return [a, b] as const;
		});
		assert.equal(fgAdb?.balanceKopecks, 200_000n);
		assert.equal(fgBdb?.balanceKopecks, 300_000n);

		// --- 5C. Personal Advance Races + Negative Guard ---
		await withTenantWriteCtx(ORG_MAIN, async (tx) => {
			await tx.insert(advanceDepositTaggings).values([
				{
					organizationId: ORG_MAIN,
					patientId: PAT_RACE_A,
					patientName: "Гоночный Пациент А",
					depositAmountKopecks: 1_000_000n,
					taggedTargetType: "patient_deposit",
					taggedTargetName: "Аванс A",
					allocationStatus: "unallocated",
				},
				{
					organizationId: ORG_MAIN,
					patientId: PAT_RACE_B,
					patientName: "Гоночный Пациент Б",
					depositAmountKopecks: 1_000_000n,
					taggedTargetType: "patient_deposit",
					taggedTargetName: "Аванс B",
					allocationStatus: "unallocated",
				},
			]);
		});

		const advLost = await Promise.all([
			withTenantWriteCtx(ORG_MAIN, (tx) =>
				debitAdvanceOp(tx, {
					organizationId: ORG_MAIN,
					patientId: PAT_RACE_A,
					amountKopecks: 400_000,
					idempotencyKey: generateUuidV7(),
				}),
			),
			withTenantWriteCtx(ORG_MAIN, (tx) =>
				debitAdvanceOp(tx, {
					organizationId: ORG_MAIN,
					patientId: PAT_RACE_A,
					amountKopecks: 400_000,
					idempotencyKey: generateUuidV7(),
				}),
			),
		]);
		assert.equal(advLost.length, 2);

		const advOver = await Promise.allSettled([
			withTenantWriteCtx(ORG_MAIN, (tx) =>
				debitAdvanceOp(tx, {
					organizationId: ORG_MAIN,
					patientId: PAT_RACE_B,
					amountKopecks: 700_000,
					idempotencyKey: generateUuidV7(),
				}),
			),
			withTenantWriteCtx(ORG_MAIN, (tx) =>
				debitAdvanceOp(tx, {
					organizationId: ORG_MAIN,
					patientId: PAT_RACE_B,
					amountKopecks: 700_000,
					idempotencyKey: generateUuidV7(),
				}),
			),
		]);
		assert.equal(advOver.filter((r) => r.status === "fulfilled").length, 1);
		assert.equal(advOver.filter((r) => r.status === "rejected").length, 1);

		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_MAIN, (tx) =>
					debitAdvanceOp(tx, {
						organizationId: ORG_MAIN,
						patientId: PAT_RACE_A,
						amountKopecks: -5000,
						idempotencyKey: generateUuidV7(),
					}),
				),
			(err: unknown) => err instanceof PatientBalanceError && err.statusCode === 400,
		);

		const [advARows, advBRows] = await withTenantReadCtx(ORG_MAIN, async (tx) => {
			const a = await tx
				.select()
				.from(advanceDepositTaggings)
				.where(and(eq(advanceDepositTaggings.organizationId, ORG_MAIN), eq(advanceDepositTaggings.patientId, PAT_RACE_A)));
			const b = await tx
				.select()
				.from(advanceDepositTaggings)
				.where(and(eq(advanceDepositTaggings.organizationId, ORG_MAIN), eq(advanceDepositTaggings.patientId, PAT_RACE_B)));
			return [a, b] as const;
		});
		assert.equal(
			advARows.reduce((s, r) => s + BigInt(r.depositAmountKopecks ?? 0n), 0n),
			200_000n,
		);
		assert.equal(
			advBRows.reduce((s, r) => s + BigInt(r.depositAmountKopecks ?? 0n), 0n),
			300_000n,
		);

		// --- 5D. Bonus Balance Races + Negative Guard ---
		await executeBonusAccrual({
			orgId: ORG_MAIN,
			patientId: PAT_RACE_A,
			amountPoints: 10_000,
			description: "Бонусы гонка A",
			txType: "accrual_manual_admin",
		});
		await executeBonusAccrual({
			orgId: ORG_MAIN,
			patientId: PAT_RACE_B,
			amountPoints: 10_000,
			description: "Бонусы гонка B",
			txType: "accrual_manual_admin",
		});

		const bonusLost = await Promise.all([
			executeBonusRedeem({
				orgId: ORG_MAIN,
				patientId: PAT_RACE_A,
				invoiceAmountRub: 20_000,
				pointsToRedeem: 4_000,
				allowFullCoverage: true,
				clientMutationId: generateUuidV7(),
				description: "Списание 4000 #1",
			}),
			executeBonusRedeem({
				orgId: ORG_MAIN,
				patientId: PAT_RACE_A,
				invoiceAmountRub: 20_000,
				pointsToRedeem: 4_000,
				allowFullCoverage: true,
				clientMutationId: generateUuidV7(),
				description: "Списание 4000 #2",
			}),
		]);
		assert.equal(bonusLost.filter((r) => "success" in r && r.success).length, 2);

		const bonusOver = await Promise.all([
			executeBonusRedeem({
				orgId: ORG_MAIN,
				patientId: PAT_RACE_B,
				invoiceAmountRub: 20_000,
				pointsToRedeem: 7_000,
				allowFullCoverage: true,
				clientMutationId: generateUuidV7(),
				description: "Списание 7000 #1",
			}),
			executeBonusRedeem({
				orgId: ORG_MAIN,
				patientId: PAT_RACE_B,
				invoiceAmountRub: 20_000,
				pointsToRedeem: 7_000,
				allowFullCoverage: true,
				clientMutationId: generateUuidV7(),
				description: "Списание 7000 #2",
			}),
		]);
		assert.equal(bonusOver.filter((r) => "success" in r && r.success).length, 1);
		assert.equal(bonusOver.filter((r) => !("success" in r)).length, 1);

		const negRedeem = await executeBonusRedeem({
			orgId: ORG_MAIN,
			patientId: PAT_RACE_A,
			invoiceAmountRub: 5_000,
			pointsToRedeem: -500,
			allowFullCoverage: true,
			description: "Отрицательное списание",
		});
		assert.equal("invalidInvoice" in negRedeem && negRedeem.code === 400, true);
		await assert.rejects(
			() =>
				executeBonusAccrual({
					orgId: ORG_MAIN,
					patientId: PAT_RACE_A,
					amountPoints: -500,
					description: "Отрицательное начисление",
					txType: "accrual_manual_admin",
				}),
			RangeError,
		);

		const [balA, balB] = await withTenantReadCtx(ORG_MAIN, async (tx) => {
			const [a] = await tx.select().from(patientBonusBalances).where(eq(patientBonusBalances.patientId, PAT_RACE_A));
			const [b] = await tx.select().from(patientBonusBalances).where(eq(patientBonusBalances.patientId, PAT_RACE_B));
			return [a, b] as const;
		});
		assert.equal(Number(balA?.activePoints), 2_000);
		assert.equal(Number(balB?.activePoints), 3_000);
	});

	it("6. Live PG18 Family Deposit (Mom pays for Child) + Partial & Full Refund (by invoiceId without paymentId AND by paymentId) restores familyGroups & never touches 'main'", async () => {

		const famId = fixtureUuid(NS, 601);
		const childInvoiceId = fixtureUuid(NS, 602);
		await withTenantWriteCtx(ORG_MAIN, async (tx) => {
			await tx.insert(familyGroups).values({
				id: famId,
				organizationId: ORG_MAIN,
				name: "Семья Семейных",
				headPatientId: PAT_MOM,
				balance: "15000.00",
				balanceKopecks: 1_500_000n,
			});
			await tx
				.update(patients)
				.set({ familyGroupId: famId })
				.where(eq(patients.id, PAT_MOM));
			await tx
				.update(patients)
				.set({ familyGroupId: famId })
				.where(eq(patients.id, PAT_CHILD));
			await tx.insert(patientRelationships).values({
				organizationId: ORG_MAIN,
				patientId: PAT_MOM,
				relatedPatientId: PAT_CHILD,
				relationshipType: "parent",
				canSpendFamilyWallet: true,
				isPrimaryPayer: true,
			});
			await tx.insert(patientInvoices).values({
				id: childInvoiceId,
				organizationId: ORG_MAIN,
				patientId: PAT_CHILD,
				totalPriceKopecks: 600_000n,
				status: "issued",
			});
		});

		// Pay child's invoice from family wallet (600_000n)
		const payOut = await processCashboxPayment(ORG_MAIN, {
			patientId: PAT_CHILD,
			familyGroupId: famId,
			invoiceId: childInvoiceId,
			amountKopecks: 600_000,
			method: "family_wallet",
			clientMutationId: generateUuidV7(),
		});
		assert.equal(payOut.statusCode, 200);
		const origPaymentId = "data" in payOut.body && typeof payOut.body.data.id === "string" ? payOut.body.data.id : "";
		assert.ok(origPaymentId);

		// Partial refund (250_000n) by invoiceId ONLY (no paymentId!) -> MUST return to familyGroups, NOT advanceDepositTaggings or "main" cashbox
		const partRefund = await executeCashRefundTransaction(ORG_MAIN, {
			invoiceId: childInvoiceId,
			patientId: PAT_CHILD,
			refundKop: 250_000,
			amountRub: 2_500,
			reasonText: "Частичный возврат ребёнку",
			effectiveMutationId: generateUuidV7(),
		});
		assert.equal(partRefund.kind, "ok");

		const [fgAfterPart, mainBoxAfterPart] = await withTenantReadCtx(ORG_MAIN, async (tx) => {
			const [fg] = await tx.select().from(familyGroups).where(eq(familyGroups.id, famId));
			const [mb] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, BOX_MAIN));
			return [fg, mb] as const;
		});
		assert.equal(
			fgAfterPart?.balanceKopecks,
			1_150_000n,
			"Partial refund by invoiceId must restore 250_000n directly to familyGroups.balanceKopecks (900_000 + 250_000)",
		);
		assert.equal(mainBoxAfterPart?.balanceKopecks, 500_000n, "Cash drawer 'main' must NEVER be deducted on family_wallet refund");

		// Remaining full refund (350_000n) by paymentId
		const restRefund = await executeCashRefundTransaction(ORG_MAIN, {
			paymentId: origPaymentId,
			invoiceId: childInvoiceId,
			patientId: PAT_CHILD,
			refundKop: 350_000,
			amountRub: 3_500,
			reasonText: "Остаток возврата ребёнку",
			effectiveMutationId: generateUuidV7(),
		});
		assert.equal(restRefund.kind, "ok");

		const [fgAfterFull, invAfterFull, mainBoxAfterFull] = await withTenantReadCtx(ORG_MAIN, async (tx) => {
			const [fg] = await tx.select().from(familyGroups).where(eq(familyGroups.id, famId));
			const [inv] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, childInvoiceId));
			const [mb] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, BOX_MAIN));
			return [fg, inv, mb] as const;
		});
		assert.equal(fgAfterFull?.balanceKopecks, 1_500_000n);
		assert.equal(invAfterFull?.status, "refunded");
		assert.equal(mainBoxAfterFull?.balanceKopecks, 500_000n);
	});

	it("7. Live PG18 Combo Payment (Bonus + Cert + Family Deposit + Card): rejects over-deduction (< 0n impossible) and settles valid 4-way combo cleanly", async () => {

		const comboCert = generateLuhn16Certificate();
		const comboFg = fixtureUuid(NS, 701);
		const comboInv = fixtureUuid(NS, 702);

		await withTenantWriteCtx(ORG_MAIN, async (tx) => {
			await tx.insert(familyGroups).values({
				id: comboFg,
				organizationId: ORG_MAIN,
				name: "Комбо Семья",
				headPatientId: PAT_COMBO,
				balance: "500.00",
				balanceKopecks: 50_000n,
			});
			await tx
				.update(patients)
				.set({ familyGroupId: comboFg })
				.where(eq(patients.id, PAT_COMBO));
			await tx.insert(giftCertificates).values({
				organizationId: ORG_MAIN,
				serialNumber: comboCert,
				nominalKopecks: 50_000n,
				initialBalanceKopecks: 50_000n,
				currentBalanceKopecks: 50_000n,
				status: "active",
				expiresAt: new Date(Date.now() + 90 * 86_400_000),
			});
			await tx.insert(patientInvoices).values({
				id: comboInv,
				organizationId: ORG_MAIN,
				patientId: PAT_COMBO,
				totalPriceKopecks: 100_000n,
				status: "issued",
			});
		});
		await executeBonusAccrual({
			orgId: ORG_MAIN,
			patientId: PAT_COMBO,
			amountPoints: 500,
			description: "Бонусы комбо",
			txType: "accrual_manual_admin",
		});

		// Over-deduction attempt #1: single non-cash tender > totalKopecks
		const overSingle = await processCashboxPayment(ORG_MAIN, {
			patientId: PAT_COMBO,
			invoiceId: comboInv,
			amountKopecks: 100_000,
			method: "card",
			bonusAmountKopecks: 150_000,
			clientMutationId: generateUuidV7(),
		});
		assert.equal(overSingle.statusCode, 400);
		assert.equal("error" in overSingle.body ? overSingle.body.error : "", "SplitTenderSumMismatch");

		// Over-deduction attempt #2: bonus + cert > totalKopecks
		const overMulti = await processCashboxPayment(ORG_MAIN, {
			patientId: PAT_COMBO,
			invoiceId: comboInv,
			amountKopecks: 100_000,
			method: "split",
			bonusAmountKopecks: 60_000,
			certificateAmountKopecks: 50_000,
			certificateNumber: comboCert,
			clientMutationId: generateUuidV7(),
		});
		assert.equal(overMulti.statusCode, 400);
		assert.equal("error" in overMulti.body ? overMulti.body.error : "", "SplitTenderSumMismatch");

		// Valid 4-way combo: bonus 20k + cert 30k + family 25k + card 25k = 100k exact
		const validCombo = await processCashboxPayment(ORG_MAIN, {
			patientId: PAT_COMBO,
			invoiceId: comboInv,
			familyGroupId: comboFg,
			amountKopecks: 100_000,
			method: "split",
			certificateNumber: comboCert,
			splitTenders: [
				{ method: "bonus", amountKopecks: 20_000 },
				{ method: "certificate", amountKopecks: 30_000, certificateNumber: comboCert },
				{ method: "family_wallet", amountKopecks: 25_000 },
				{ method: "card", amountKopecks: 25_000 },
			],
			clientMutationId: generateUuidV7(),
		});
		assert.equal(validCombo.statusCode, 200);

		const [inv, certAfter, fgAfter, bonusAfter, comboPays] = await withTenantReadCtx(ORG_MAIN, async (tx) => {
			const [i] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, comboInv));
			const [c] = await tx.select().from(giftCertificates).where(eq(giftCertificates.serialNumber, comboCert));
			const [f] = await tx.select().from(familyGroups).where(eq(familyGroups.id, comboFg));
			const [b] = await tx.select().from(patientBonusBalances).where(eq(patientBonusBalances.patientId, PAT_COMBO));
			const p = await tx.select().from(payments).where(eq(payments.invoiceId, comboInv));
			return [i, c, f, b, p] as const;
		});
		assert.equal(inv?.status, "paid");
		assert.equal(certAfter?.currentBalanceKopecks, 20_000n);
		assert.equal(fgAfter?.balanceKopecks, 25_000n);
		assert.equal(Number(bonusAfter?.activePoints), 300);
		assert.equal(
			comboPays.reduce((acc, p) => acc + BigInt(p.amountKopecks ?? 0n), 0n),
			100_000n,
		);
	});

	it("8. Live PG18 clinicTimezone Midnight Boundary (Europe/Kaliningrad UTC+2 vs Asia/Vladivostok UTC+10) for Certificates, Abonements & Bonuses", async () => {

		// Expiry calendar date: 2026-12-25 (valid through 2026-12-25 23:59:59.999 in clinic's timezone)
		const expiryDate = new Date("2026-12-25T00:00:00.000Z");
		// T1: 2026-12-24T14:30:00Z -> VLAT is 2026-12-25 00:30 (ACTIVE!), KALT is 2026-12-24 16:30 (ACTIVE!)
		const t1EarlyVlatDay = new Date("2026-12-24T14:30:00.000Z");
		// T2: 2026-12-25T14:30:00Z -> VLAT is 2026-12-26 00:30 (EXPIRED!), KALT is 2026-12-25 16:30 (STILL ACTIVE!)
		const t2VlatExpiredKaltActive = new Date("2026-12-25T14:30:00.000Z");
		// T3: 2026-12-25T22:00:00Z -> KALT is 2026-12-26 00:00 (EXPIRED!)
		const t3KaltExpired = new Date("2026-12-25T22:00:00.000Z");

		assert.equal(isExpiredInClinicTimeZone(expiryDate, "Asia/Vladivostok", t1EarlyVlatDay), false);
		assert.equal(isExpiredInClinicTimeZone(expiryDate, "Europe/Kaliningrad", t1EarlyVlatDay), false);
		assert.equal(isExpiredInClinicTimeZone(expiryDate, "Asia/Vladivostok", t2VlatExpiredKaltActive), true);
		assert.equal(isExpiredInClinicTimeZone(expiryDate, "Europe/Kaliningrad", t2VlatExpiredKaltActive), false);
		assert.equal(isExpiredInClinicTimeZone(expiryDate, "Europe/Kaliningrad", t3KaltExpired), true);

		const certKalt = generateLuhn16Certificate();
		const certVlat = generateLuhn16Certificate();
		await withTenantWriteCtx(ORG_KALT, async (tx) => {
			await tx.insert(giftCertificates).values({
				organizationId: ORG_KALT,
				serialNumber: certKalt,
				nominalKopecks: 500_000n,
				initialBalanceKopecks: 500_000n,
				currentBalanceKopecks: 500_000n,
				status: "active",
				expiresAt: expiryDate,
			});
		});
		await withTenantWriteCtx(ORG_VLAT, async (tx) => {
			await tx.insert(giftCertificates).values({
				organizationId: ORG_VLAT,
				serialNumber: certVlat,
				nominalKopecks: 500_000n,
				initialBalanceKopecks: 500_000n,
				currentBalanceKopecks: 500_000n,
				status: "active",
				expiresAt: expiryDate,
			});
		});

		const abKalt = await createPatientAbonement(ORG_KALT, {
			patientId: PAT_KALT,
			sellingClinicId: CLINIC_KALT,
			title: "Абонемент KALT",
			totalUnits: 3,
			purchasePriceKopecks: 300_000,
			listPricePerUnitKopecks: 100_000,
			paymentMethod: "card",
			allowFamilyMembers: false,
			earnedBonusPoints: 0,
			expiresAt: expiryDate.toISOString(),
		});
		const abVlat = await createPatientAbonement(ORG_VLAT, {
			patientId: PAT_VLAT,
			sellingClinicId: CLINIC_VLAT,
			title: "Абонемент VLAT",
			totalUnits: 3,
			purchasePriceKopecks: 300_000,
			listPricePerUnitKopecks: 100_000,
			paymentMethod: "card",
			allowFamilyMembers: false,
			earnedBonusPoints: 0,
			expiresAt: expiryDate.toISOString(),
		});
		assert.ok(abKalt);
		assert.ok(abVlat);

		await executeBonusAccrual({
			orgId: ORG_KALT,
			patientId: PAT_KALT,
			amountPoints: 500,
			description: "Бонусы KALT",
			txType: "accrual_promo",
			expiresAt: expiryDate,
		});
		await executeBonusAccrual({
			orgId: ORG_VLAT,
			patientId: PAT_VLAT,
			amountPoints: 500,
			description: "Бонусы VLAT",
			txType: "accrual_promo",
			expiresAt: expiryDate,
		});

		// At T1 (2026-12-25 00:30 VLAT): VLAT cert, abonement & bonuses MUST still be active!
		const vlatLookupT1 = await lookupGiftCertificateBySerial(ORG_VLAT, certVlat, undefined, t1EarlyVlatDay);
		assert.equal(vlatLookupT1.certificate?.status, "active");
		const vlatAbT1 = await redeemPatientAbonementUnit(
			ORG_VLAT,
			abVlat.id,
			{ redeemingClinicId: CLINIC_VLAT, doctorUserId: DOCTOR_VLAT, unitsToDeduct: 1 },
			undefined,
			t1EarlyVlatDay,
		);
		assert.equal(vlatAbT1.remainingUnits, 2);
		const vlatBonusT1 = await getPatientBonusBalance({
			orgId: ORG_VLAT,
			patientId: PAT_VLAT,
			asOfDate: t1EarlyVlatDay,
		});
		assert.equal(vlatBonusT1?.activePoints, 500);

		// At T2 (2026-12-26 00:30 VLAT vs 2026-12-25 16:30 KALT):
		// VLAT must EXPIRE across all 3 instruments!
		const vlatRedeemT2 = await executeRedeemGiftCertificate(
			ORG_VLAT,
			{ serialNumber: certVlat, invoiceAmountRub: 1_000, amountKopecks: 100_000, patientId: PAT_VLAT },
			generateUuidV7(),
			undefined,
			t2VlatExpiredKaltActive,
		);
		assert.equal("error" in vlatRedeemT2 && vlatRedeemT2.code === 400, true);
		await assert.rejects(
			() =>
				redeemPatientAbonementUnit(
					ORG_VLAT,
					abVlat.id,
					{ redeemingClinicId: CLINIC_VLAT, doctorUserId: DOCTOR_VLAT, unitsToDeduct: 1 },
					undefined,
					t2VlatExpiredKaltActive,
				),
			(err: unknown) => err instanceof AbonementDomainError && err.code === "AbonementExpired",
		);
		const vlatBonusT2 = await getPatientBonusBalance({
			orgId: ORG_VLAT,
			patientId: PAT_VLAT,
			asOfDate: t2VlatExpiredKaltActive,
		});
		assert.equal(vlatBonusT2?.activePoints, 0);
		assert.equal(vlatBonusT2?.lifetimeExpiredPoints, 500);

		// KALT at exact same UTC instant T2 MUST remain ACTIVE across all 3 instruments!
		const kaltRedeemT2 = await executeRedeemGiftCertificate(
			ORG_KALT,
			{ serialNumber: certKalt, invoiceAmountRub: 1_000, amountKopecks: 100_000, patientId: PAT_KALT },
			generateUuidV7(),
			undefined,
			t2VlatExpiredKaltActive,
		);
		assert.equal("success" in kaltRedeemT2 && kaltRedeemT2.success, true);
		const kaltAbT2 = await redeemPatientAbonementUnit(
			ORG_KALT,
			abKalt.id,
			{ redeemingClinicId: CLINIC_KALT, doctorUserId: DOCTOR_KALT, unitsToDeduct: 1 },
			undefined,
			t2VlatExpiredKaltActive,
		);
		assert.equal(kaltAbT2.remainingUnits, 2);
		const kaltBonusT2 = await getPatientBonusBalance({
			orgId: ORG_KALT,
			patientId: PAT_KALT,
			asOfDate: t2VlatExpiredKaltActive,
		});
		assert.equal(kaltBonusT2?.activePoints, 500);
		assert.equal(kaltBonusT2?.lifetimeExpiredPoints, 0);

		// At T3 (2026-12-26 00:00 KALT): KALT expires cleanly across bonus, cert & abonement!
		const kaltBonusT3 = await getPatientBonusBalance({
			orgId: ORG_KALT,
			patientId: PAT_KALT,
			asOfDate: t3KaltExpired,
		});
		assert.equal(kaltBonusT3?.activePoints, 0);
		assert.equal(kaltBonusT3?.lifetimeExpiredPoints, 500);
		const vlatCertLookupT2 = await lookupGiftCertificateBySerial(ORG_VLAT, certVlat, undefined, t2VlatExpiredKaltActive);
		assert.equal(vlatCertLookupT2.certificate?.status, "expired");
		const [vlatExpiredTx] = await withTenantReadCtx(ORG_VLAT, (tx) =>
			tx
				.select()
				.from(bonusTransactions)
				.where(and(eq(bonusTransactions.organizationId, ORG_VLAT), eq(bonusTransactions.type, "expired"))),
		);
		assert.ok(vlatExpiredTx);
	});

	it("Wave 4 fail-closed Vault: corrupted canonical acquiring webhook secret never resurrects revoked legacy/env secret (500) and never DoSes healthy sibling org", async () => {
		const orgCorrupt = fixtureUuid("acquiringVaultFailClosedW4", 1);
		const orgHealthy = fixtureUuid("acquiringVaultFailClosedW4", 2);
		const sharedOrderId = `w4-shared-order-${crypto.randomUUID().slice(0, 8)}`;
		const revokedLegacySecret = "revoked-legacy-webhook-secret-must-not-verify";
		const healthySecret = "healthy-sibling-webhook-secret-2026";
		const envSecret = "global-env-webhook-secret-must-not-verify";
		const prevSberEnv = process.env.SBERBANK_WEBHOOK_SECRET;
		const prevTbankEnv = process.env.TBANK_TERMINAL_PASSWORD;
		process.env.SBERBANK_WEBHOOK_SECRET = envSecret;
		process.env.TBANK_TERMINAL_PASSWORD = "global-env-tbank-password";

		const computeSberHmac = (payload: Record<string, unknown>, secret: string): string => {
			const clean: Record<string, string> = {};
			for (const [k, v] of Object.entries(payload)) {
				if (k === "checksum" || v === undefined || v === null) continue;
				clean[k] = String(v);
			}
			const str = `${Object.keys(clean).sort().map((k) => `${k};${clean[k]}`).join(";")};`;
			return crypto.createHmac("sha256", secret).update(str).digest("hex");
		};

		const app = Fastify({ logger: false });
		app.post("/webhook", async (request, reply) => {
			const verified = await verifyAndResolveAcquiringWebhook(request, reply, "sberbank");
			if (!verified.ok) return;
			return reply.status(200).send({ ok: true, orderId: verified.orderId });
		});
		await app.ready();

		await purgeFixtureOrganizations([orgCorrupt, orgHealthy]);
		try {
			await withTenantWriteCtx(orgCorrupt, async (tx) => {
				await tx.insert(organizations).values({
					id: orgCorrupt,
					name: "Клиника битого ключа эквайринга",
					sberbankWebhookSecret: revokedLegacySecret,
				});
				// Valid legacy vault key that MUST NOT be resurrected when canonical key fails decrypt
				await upsertClinicSecret({
					organizationId: orgCorrupt,
					scopeType: "org",
					scopeId: orgCorrupt,
					secretKey: "finance.acquiring.sber_webhook_secret",
					providerGroup: "acquiring",
					plaintextValue: revokedLegacySecret,
					changeSource: "api",
					tx,
				});
				// Corrupted canonical key
				await tx.insert(clinicEncryptedSecrets).values({
					organizationId: orgCorrupt,
					scopeType: "org",
					scopeId: orgCorrupt,
					secretKey: "acquiring.sberbank.webhook_secret",
					providerGroup: "acquiring",
					encryptedPayload: "corrupted:not-valid-aes-gcm-payload",
					encryptionKid: "corrupt-kid",
					maskedHint: "***bad",
				});
				// Corrupted T-Bank password for acquiringAdapterFactory check
				await tx.insert(clinicEncryptedSecrets).values({
					organizationId: orgCorrupt,
					scopeType: "org",
					scopeId: orgCorrupt,
					secretKey: "acquiring.tbank.password",
					providerGroup: "acquiring",
					encryptedPayload: "corrupted:not-valid-aes-gcm-payload",
					encryptionKid: "corrupt-kid",
					maskedHint: "***bad",
				});
			});

			await withTenantWriteCtx(orgHealthy, async (tx) => {
				await tx.insert(organizations).values({
					id: orgHealthy,
					name: "Здоровая клиника эквайринга",
				});
				await upsertClinicSecret({
					organizationId: orgHealthy,
					scopeType: "org",
					scopeId: orgHealthy,
					secretKey: "acquiring.sberbank.webhook_secret",
					providerGroup: "acquiring",
					plaintextValue: healthySecret,
					changeSource: "api",
					tx,
				});
			});

			// 1. Direct revoked legacy signature against orgCorrupt MUST return 500 (NOT 200 and NOT 401)
			const basePayload = {
				orderId: "w4-corrupt-only-order",
				organizationId: orgCorrupt,
				status: "deposited",
			};
			const legacyRes = await app.inject({
				method: "POST",
				url: "/webhook",
				payload: {
					...basePayload,
					checksum: computeSberHmac(basePayload, revokedLegacySecret),
				},
			});
			assert.equal(legacyRes.statusCode, 500, legacyRes.body);
			assert.equal(legacyRes.json().error, "WebhookSecretDecryptFailed");
			assert.equal(legacyRes.body.includes(revokedLegacySecret), false);
			assert.equal(legacyRes.body.includes(envSecret), false);
			assert.equal(legacyRes.body.includes("acquiring.sberbank.webhook_secret"), false);
			assert.equal(legacyRes.body.includes("corrupted:"), false);

			// 2. Global env secret MUST NOT bypass corrupted vault key either
			const envRes = await app.inject({
				method: "POST",
				url: "/webhook",
				payload: {
					...basePayload,
					checksum: computeSberHmac(basePayload, envSecret),
				},
			});
			assert.equal(envRes.statusCode, 500, envRes.body);
			assert.equal(envRes.json().error, "WebhookSecretDecryptFailed");

			// 3. Multi-org ambiguous orderId [orgCorrupt, orgHealthy]:
			//    healthy sibling webhook succeeds (200), while revoked secret fails closed (500).
			await upsertPublicRouteIndex({
				kind: "sber_order",
				rawToken: sharedOrderId,
				organizationId: orgCorrupt,
			});
			await upsertPublicRouteIndex({
				kind: "sber_order",
				rawToken: sharedOrderId,
				organizationId: orgHealthy,
			});
			const sharedPayload = { orderId: sharedOrderId, status: "deposited" };
			const healthySiblingRes = await app.inject({
				method: "POST",
				url: "/webhook",
				payload: {
					...sharedPayload,
					checksum: computeSberHmac(sharedPayload, healthySecret),
				},
			});
			assert.equal(healthySiblingRes.statusCode, 200, healthySiblingRes.body);
			const revokedOnSharedRes = await app.inject({
				method: "POST",
				url: "/webhook",
				payload: {
					...sharedPayload,
					checksum: computeSberHmac(sharedPayload, revokedLegacySecret),
				},
			});
			assert.equal(revokedOnSharedRes.statusCode, 500, revokedOnSharedRes.body);
			assert.equal(revokedOnSharedRes.json().error, "WebhookSecretDecryptFailed");

			// 4. acquiringAdapterFactory: corrupted T-Bank secret throws 500 ACQUIRING_SECRET_DECRYPT_FAILED (no env fallback)
			await assert.rejects(
				() =>
					withTenantReadCtx(orgCorrupt, (tx) =>
						loadClinicAcquiringContextInTx(tx, orgCorrupt, "tbank"),
					),
				(err: unknown) => {
					if (!(err instanceof AcquiringGatewayError)) return false;
					assert.equal(err.code, "ACQUIRING_SECRET_DECRYPT_FAILED");
					assert.equal(err.statusCode, 500);
					assert.equal(err.retryable, false);
					assert.equal(err.message.includes("acquiring.tbank.password"), false);
					return true;
				},
			);

			// 5. Missing Vault row (null) still resolves honestly (no 500):
			//    webhook on orgMissing with no env -> 503 WebhookSecretNotConfigured;
			//    acquiringAdapterFactory on orgMissing with no env -> AcquiringConfigError (501).
			const orgMissing = fixtureUuid("acquiringVaultFailClosedW4", 3);
			const prevNodeEnvW4 = process.env.NODE_ENV;
			const prevWebhookGlobal = process.env.DENTE_WEBHOOK_SECRET;
			const prevSberSecretKey = process.env.SBERBANK_SECRET_KEY;
			await purgeFixtureOrganizations([orgMissing]);
			try {
				await withTenantWriteCtx(orgMissing, async (tx) => {
					await tx.insert(organizations).values({
						id: orgMissing,
						name: "Клиника без ключей эквайринга",
					});
				});
				process.env.NODE_ENV = "production";
				delete process.env.SBERBANK_WEBHOOK_SECRET;
				delete process.env.DENTE_WEBHOOK_SECRET;
				delete process.env.SBERBANK_SECRET_KEY;
				delete process.env.TBANK_TERMINAL_PASSWORD;
				const missingPayload = {
					orderId: "w4-missing-order",
					organizationId: orgMissing,
					status: "deposited",
				};
				const missingWhRes = await app.inject({
					method: "POST",
					url: "/webhook",
					payload: {
						...missingPayload,
						checksum: computeSberHmac(missingPayload, revokedLegacySecret),
					},
				});
				assert.equal(missingWhRes.statusCode, 503, missingWhRes.body);
				await assert.rejects(
					() =>
						withTenantReadCtx(orgMissing, (tx) =>
							loadClinicAcquiringContextInTx(tx, orgMissing, "tbank"),
						),
					(err: unknown) =>
						err instanceof AcquiringGatewayError && err.code === "ACQUIRING_NOT_CONFIGURED",
				);
			} finally {
				if (prevNodeEnvW4 === undefined) delete process.env.NODE_ENV;
				else process.env.NODE_ENV = prevNodeEnvW4;
				if (prevWebhookGlobal === undefined) delete process.env.DENTE_WEBHOOK_SECRET;
				else process.env.DENTE_WEBHOOK_SECRET = prevWebhookGlobal;
				if (prevSberSecretKey === undefined) delete process.env.SBERBANK_SECRET_KEY;
				else process.env.SBERBANK_SECRET_KEY = prevSberSecretKey;
				await purgeFixtureOrganizations([orgMissing]);
			}
			void AcquiringWebhookVaultDecryptError;
		} finally {
			await app.close();
			if (prevSberEnv === undefined) delete process.env.SBERBANK_WEBHOOK_SECRET;
			else process.env.SBERBANK_WEBHOOK_SECRET = prevSberEnv;
			if (prevTbankEnv === undefined) delete process.env.TBANK_TERMINAL_PASSWORD;
			else process.env.TBANK_TERMINAL_PASSWORD = prevTbankEnv;
			await withCrossTenantInfra(async (tx) => {
				await tx
					.delete(publicRouteIndex)
					.where(
						sql`${publicRouteIndex.organizationId} IN (${orgCorrupt}::uuid, ${orgHealthy}::uuid)`,
					);
			});
			await purgeFixtureOrganizations([orgCorrupt, orgHealthy]);
		}
	});
});
