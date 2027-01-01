import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateLuhn16Certificate, generateUuidV7 } from "@dental/shared";
import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	calculateMixedFiscalReceipt,
	isRetailCommodityItem,
} from "../../../../../packages/shared/src/fiscal/mixedFiscalReceipt.js";
import {
	bonusTransactions,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	clinics,
	clinicTaxProfiles,
	familyGroups,
	fiscalReceiptQueue,
	giftCertificates,
	organizations,
	patientBonusBalances,
	patientInvoices,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import { registerLoyaltyRoutes } from "../../routes/loyalty.js";
import { executeBonusAccrual } from "../../routes/loyaltyModules/bonusBalanceService.js";
import { executeFamilyBonusRedeem } from "../../routes/loyaltyModules/bonusRedemptionFamily.js";
import { executeBonusRedeem } from "../../routes/loyaltyModules/bonusRedemptionSingle.js";
import {
	executeIssueGiftCertificate,
	lookupGiftCertificateBySerial,
	resolveEndOfDayAfterDaysInClinicTz,
} from "../../routes/loyaltyModules/certificateIssuance.js";
import {
	executeRedeemGiftCertificate,
	listGiftCertificates,
} from "../../routes/loyaltyModules/certificateRedemption.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { invalidateStaffSessionCache, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch496MixedVatCertBonus";

const ORG_OSN = fixtureUuid(NS, 1);
const ORG_USN5 = fixtureUuid(NS, 2);
const ORG_KALT = fixtureUuid(NS, 3);
const ORG_VLAT = fixtureUuid(NS, 4);

const CLINIC_OSN = fixtureUuid(NS, 11);
const CLINIC_USN5 = fixtureUuid(NS, 12);
const CLINIC_KALT = fixtureUuid(NS, 13);
const CLINIC_VLAT = fixtureUuid(NS, 14);

const OWNER_OSN = fixtureUuid(NS, 21);
const PAT_OSN = fixtureUuid(NS, 31);
const PAT_SPONSOR = fixtureUuid(NS, 32);
const PAT_RELATIVE = fixtureUuid(NS, 33);
const PAT_OTHER_FAM = fixtureUuid(NS, 34);
const PAT_KALT = fixtureUuid(NS, 35);
const PAT_VLAT = fixtureUuid(NS, 36);
const PAT_SINGLE_A = fixtureUuid(NS, 37);
const PAT_SINGLE_B = fixtureUuid(NS, 38);

const FAM_GROUP_1 = fixtureUuid(NS, 41);

const BOX_MAIN = fixtureUuid(NS, 51);
const BOX_CASHLESS = fixtureUuid(NS, 52);
const BOX_SBP = fixtureUuid(NS, 53);
const SHIFT_MAIN = fixtureUuid(NS, 61);
const SHIFT_CASHLESS = fixtureUuid(NS, 62);
const SHIFT_SBP = fixtureUuid(NS, 63);

const INV_FAM_CAP = fixtureUuid(NS, 71);
const INV_CERT_REDEEM = fixtureUuid(NS, 72);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readFirstItem(payload: unknown): Record<string, unknown> {
	assert.ok(isRecord(payload), "payloadJson must be an object");
	const items = payload.items;
	assert.ok(Array.isArray(items) && items.length >= 1, "payloadJson.items must be non-empty");
	const first = items[0];
	assert.ok(isRecord(first), "payloadJson.items[0] must be an object");
	return first;
}

describe("Batch496 — mixedFiscalReceipt 2026 VAT, Gift Certificates FFD 1.2 & Family Bonus Safety (6G PG18)", () => {
	let app: FastifyInstance;
	let osnHeaders: Record<string, string> = {};

	before(async () => {
		await purgeFixtureOrganizations([ORG_OSN, ORG_USN5, ORG_KALT, ORG_VLAT]);

		await withFixtureTenant(ORG_OSN, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_OSN, name: "Клиника ОСН 2026" });
			await tx.insert(clinics).values({
				id: CLINIC_OSN,
				organizationId: ORG_OSN,
				name: "Главный филиал",
				timezone: "Europe/Moscow",
			});
			await tx.insert(clinicTaxProfiles).values({
				organizationId: ORG_OSN,
				clinicId: CLINIC_OSN,
				taxSystem: "osn",
				usnVatRegime: "standard_10_22",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_22",
				effectiveFrom: "2026-01-01",
			});
			await tx.insert(users).values({
				id: OWNER_OSN,
				organizationId: ORG_OSN,
				fullName: "Смирнов Алексей Викторович",
				email: `b496-owner-${OWNER_OSN.slice(0, 8)}@example.test`,
				role: "owner",
				isActive: true,
			});
			await tx.insert(familyGroups).values({
				id: FAM_GROUP_1,
				organizationId: ORG_OSN,
				name: "Семья Тестовая",
				headPatientId: null,
			});
			await tx.insert(patients).values([
				{ id: PAT_OSN, organizationId: ORG_OSN, fullName: "Пациент Основной", phone: "+79001110001", status: "active" },
				{ id: PAT_SPONSOR, organizationId: ORG_OSN, fullName: "Спонсор Семьи", phone: "+79001110002", status: "active", familyGroupId: FAM_GROUP_1 },
				{ id: PAT_RELATIVE, organizationId: ORG_OSN, fullName: "Родственник Семьи", phone: "+79001110003", status: "active", familyGroupId: FAM_GROUP_1 },
				{ id: PAT_OTHER_FAM, organizationId: ORG_OSN, fullName: "Чужая Семья", phone: "+79001110004", status: "active" },
				{ id: PAT_SINGLE_A, organizationId: ORG_OSN, fullName: "Бонус Пациент А", phone: "+79001110005", status: "active" },
				{ id: PAT_SINGLE_B, organizationId: ORG_OSN, fullName: "Бонус Пациент Б", phone: "+79001110006", status: "active" },
			]);
			await tx.insert(cashBoxes).values([
				{ id: BOX_MAIN, organizationId: ORG_OSN, name: "Наличные", type: "main", isMain: true, isCashless: false, balanceKopecks: 50_000n },
				{ id: BOX_CASHLESS, organizationId: ORG_OSN, name: "Эквайринг", type: "cashless", isMain: false, isCashless: true, balanceKopecks: 10_000n },
				{ id: BOX_SBP, organizationId: ORG_OSN, name: "СБП QR", type: "sbp", isMain: false, isCashless: true, balanceKopecks: 20_000n },
			]);
			await tx.insert(cashBoxShifts).values([
				{ id: SHIFT_MAIN, organizationId: ORG_OSN, cashBoxId: BOX_MAIN, openedByUserId: OWNER_OSN, status: "open", incomeTotalKopecks: 0n, expenseTotalKopecks: 0n },
				{ id: SHIFT_CASHLESS, organizationId: ORG_OSN, cashBoxId: BOX_CASHLESS, openedByUserId: OWNER_OSN, status: "open", incomeTotalKopecks: 0n, expenseTotalKopecks: 0n },
				{ id: SHIFT_SBP, organizationId: ORG_OSN, cashBoxId: BOX_SBP, openedByUserId: OWNER_OSN, status: "open", incomeTotalKopecks: 0n, expenseTotalKopecks: 0n },
			]);
		});

		await withFixtureTenant(ORG_USN5, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_USN5, name: "Клиника УСН 5%" });
			await tx.insert(clinics).values({
				id: CLINIC_USN5,
				organizationId: ORG_USN5,
				name: "Филиал УСН 5",
				timezone: "Europe/Moscow",
			});
			await tx.insert(clinicTaxProfiles).values({
				organizationId: ORG_USN5,
				clinicId: CLINIC_USN5,
				taxSystem: "usn_income",
				usnVatRegime: "usn_5",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_5",
				effectiveFrom: "2026-01-01",
			});
		});

		await withFixtureTenant(ORG_KALT, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_KALT, name: "Клиника Калининград" });
			await tx.insert(clinics).values({
				id: CLINIC_KALT,
				organizationId: ORG_KALT,
				name: "Филиал KALT",
				timezone: "Europe/Kaliningrad",
			});
			await tx.insert(patients).values({ id: PAT_KALT, organizationId: ORG_KALT, fullName: "Пациент KALT", phone: "+79002220001", status: "active" });
		});

		await withFixtureTenant(ORG_VLAT, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_VLAT, name: "Клиника Владивосток" });
			await tx.insert(clinics).values({
				id: CLINIC_VLAT,
				organizationId: ORG_VLAT,
				name: "Филиал VLAT",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(patients).values({ id: PAT_VLAT, organizationId: ORG_VLAT, fullName: "Пациент VLAT", phone: "+79002220002", status: "active" });
		});

		const session = await issueStaffSession({
			organizationId: ORG_OSN,
			user: {
				id: OWNER_OSN,
				role: "owner",
				fullName: "Смирнов Алексей Викторович",
			},
		});
		const clinicToken = signToken(
			{ organizationId: ORG_OSN, role: "clinic" },
			authTokenSecret(),
			3600,
		);
		osnHeaders = {
			"x-dente-clinic-token": clinicToken,
			"x-organization-id": ORG_OSN,
			[STAFF_TOKEN_HEADER]: session.staffToken,
			authorization: `Bearer ${session.staffToken}`,
		};

		app = createTenantTestApp();
		await registerLoyaltyRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_OSN);
		await app?.close();
		await purgeFixtureOrganizations([ORG_OSN, ORG_USN5, ORG_KALT, ORG_VLAT]);
	});

	test("1. [Critical #3] mixedFiscalReceipt: 2026 VAT 22%/5%/7%/calculated, cert isolated from medical, no substring match on 'сертификат'", () => {
		// isRetailCommodityItem recognizes all 2026 taxable rates & respects explicit medical_service kind
		for (const rate of ["vat_22", "vat_22_122", "vat_20", "vat_20_120", "vat_10", "vat_10_110", "vat_7", "vat_7_107", "vat_5", "vat_5_105"] as const) {
			assert.equal(isRetailCommodityItem({ name: "Средство ухода", vatRate: rate }), true, `Expected retail for ${rate}`);
		}
		assert.equal(isRetailCommodityItem({ name: "Товар", paymentSubject: "goods_with_marking" }), true);
		assert.equal(isRetailCommodityItem({ name: "Товар", paymentSubject: "goods_without_marking" }), true);
		assert.equal(isRetailCommodityItem({ name: "Паста стоматологическая", itemKind: "medical_service", vatRate: "vat_22" }), false);
		assert.equal(isRetailCommodityItem({ name: "Подарочный номинал", itemKind: "certificate" }), true);

		// Default 2026 mixed 3-way receipt: medical service mentioning "сертификат" + retail good (defaults to vat_22) + real certificate
		const mixed22 = calculateMixedFiscalReceipt({
			items: [
				{
					id: "med-cert-word",
					name: "Медицинский сертификат осмотра полости рта",
					category: "therapy",
					priceRub: 2000,
					quantity: 1,
				},
				{
					id: "ret-1",
					name: "Гель для домашнего ухода",
					category: "retail",
					priceRub: 1220,
					quantity: 1,
				},
				{
					id: "cert-1",
					name: "Подарочный сертификат 5000",
					itemKind: "certificate",
					priceRub: 5000,
					quantity: 1,
				},
			],
			tenders: { cardRub: 3220, certificateRub: 5000 },
		});

		const medLine = mixed22.items[0];
		const retLine = mixed22.items[1];
		const certLine = mixed22.items[2];
		assert.ok(medLine && retLine && certLine);

		assert.equal(medLine.isCertificate, false, "Medical service containing word 'сертификат' must NOT become certificate");
		assert.equal(medLine.isRetail, false);
		assert.equal(medLine.tag1212_paymentSubject, 4);
		assert.equal(medLine.tag1199_vatRate, 6);
		assert.equal(medLine.taxDeductionCategory, "1");

		assert.equal(retLine.isRetail, true);
		assert.equal(retLine.vatRate, "vat_22");
		assert.equal(retLine.tag1199_vatRate, 11);
		assert.equal(retLine.vatKopecks, 22_000, "1220.00 ₽ * 22 / 122 = 220.00 ₽ exact");

		assert.equal(certLine.isCertificate, true);
		assert.equal(certLine.isRetail, false);
		assert.equal(certLine.tag1212_paymentSubject, 10);
		assert.equal(certLine.tag1199_vatRate, 6);
		assert.equal(certLine.taxDeductionCategory, undefined);

		assert.equal(mixed22.totals.medicalServicesKopecks, 200_000);
		assert.equal(mixed22.totals.retailGoodsKopecks, 122_000);
		assert.equal(mixed22.totals.certificatesKopecks, 500_000);
		assert.equal(mixed22.totals.medicalServicesKopecks + mixed22.totals.retailGoodsKopecks + mixed22.totals.certificatesKopecks, mixed22.totals.totalKopecks);
		assert.equal(mixed22.totals.medicalItemsCount, 1);
		assert.equal(mixed22.totals.retailItemsCount, 1);
		assert.equal(mixed22.totals.certificateItemsCount, 1);
		assert.equal(mixed22.totals.hasCertificates, true);
		assert.equal(mixed22.totals.hasMixedItems, true);
		assert.equal(mixed22.totals.vatTotalKopecks, 22_000);
		assert.equal(mixed22.totals.vatByRateKopecks.vat_22, 22_000);
		assert.equal(mixed22.totals.vat20Kopecks, 0, "vat_22 must not pollute legacy vat20Kopecks");
		assert.equal(mixed22.ofdVerificationPayload.vatTotalRubFormatted, "220.00");

		// Explicit USN 5% and 7% profiles + calculated 22/122, 5/105, 7/107
		const usn5 = calculateMixedFiscalReceipt({
			retailDefaultVatRate: "vat_5",
			items: [{ id: "r5", name: "Ирригатор", category: "retail", priceRub: 1050, quantity: 1 }],
		});
		assert.equal(usn5.items[0]?.tag1199_vatRate, 7);
		assert.equal(usn5.items[0]?.vatKopecks, 5_000, "1050 * 5 / 105 = 50.00 ₽");
		assert.equal(usn5.totals.vatByRateKopecks.vat_5, 5_000);

		const usn7 = calculateMixedFiscalReceipt({
			retailDefaultVatRate: "vat_7",
			items: [{ id: "r7", name: "Набор ухода", category: "retail", priceRub: 1070, quantity: 1 }],
		});
		assert.equal(usn7.items[0]?.tag1199_vatRate, 8);
		assert.equal(usn7.items[0]?.vatKopecks, 7_000, "1070 * 7 / 107 = 70.00 ₽");
		assert.equal(usn7.totals.vatByRateKopecks.vat_7, 7_000);
	});

	test("2. [Critical #12] Anonymous card/SBP cert sale posts to cashless/SBP box + FFD 1.2 payload, no fake CERT- receipt number, strict redeem & replay", async () => {
		// HTTP issuance via card without purchaserPatientId -> verifies principal.fullName wired cleanly
		const cardIssueRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/issue",
			headers: { ...osnHeaders, "Idempotency-Key": generateUuidV7() },
			payload: {
				nominalRub: 3000,
				nominalKopecks: 300_000,
				paymentMethod: "card",
				recipientName: "Покупатель Карта",
			},
		});
		assert.equal(cardIssueRes.statusCode, 201, cardIssueRes.body);
		const cardCert = cardIssueRes.json().certificate;

		// Anonymous SBP issuance directly
		const sbpCert = await executeIssueGiftCertificate(
			ORG_OSN,
			{
				nominalRub: 4000,
				nominalKopecks: 400_000,
				expiresInDays: 365,
				paymentMethod: "sbp",
			},
			generateUuidV7(),
			undefined,
			"Петрова Елена Сергеевна",
		);
		assert.ok(sbpCert);

		// Verify ORG_USN5 tax profile resolves tag1199 = 9 (vat_5_105) for advance_deposit
		const usn5Cert = await executeIssueGiftCertificate(
			ORG_USN5,
			{ nominalRub: 1000, nominalKopecks: 100_000, expiresInDays: 90, paymentMethod: "card" },
			generateUuidV7(),
		);
		assert.ok(usn5Cert);

		await withFixtureTenant(ORG_OSN, async (tx) => {
			const [mainBox] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, BOX_MAIN));
			const [cashlessBox] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, BOX_CASHLESS));
			const [sbpBox] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, BOX_SBP));
			const [cashlessShift] = await tx.select().from(cashBoxShifts).where(eq(cashBoxShifts.id, SHIFT_CASHLESS));
			const [sbpShift] = await tx.select().from(cashBoxShifts).where(eq(cashBoxShifts.id, SHIFT_SBP));

			assert.equal(mainBox?.balanceKopecks, 50_000n, "Card/SBP must NEVER touch main cash drawer");
			assert.equal(cashlessBox?.balanceKopecks, 310_000n, "Card cert sale must increment cashless box");
			assert.equal(cashlessShift?.incomeTotalKopecks, 300_000n, "Card cert sale must increment cashless shift");
			assert.equal(sbpBox?.balanceKopecks, 420_000n, "SBP cert sale must increment SBP box");
			assert.equal(sbpShift?.incomeTotalKopecks, 400_000n, "SBP cert sale must increment SBP shift");

			// No synthetic "Розничный покупатель" patient created
			const retailPatients = await tx.select().from(patients).where(and(eq(patients.organizationId, ORG_OSN), eq(patients.fullName, "Розничный покупатель")));
			assert.equal(retailPatients.length, 0);

			// Check FFD 1.2 queue payload on card sale
			const queueRows = await tx.select().from(fiscalReceiptQueue).where(eq(fiscalReceiptQueue.organizationId, ORG_OSN));
			const cardQueue = queueRows.find((q) => isRecord(q.payloadJson) && q.payloadJson.certificateNumber === cardCert.serialNumber);
			assert.ok(cardQueue && isRecord(cardQueue.payloadJson));
			assert.equal(cardQueue.payloadJson.fiscalReceiptNumber, undefined, "Must not forge CERT-* fiscalReceiptNumber");
			assert.doesNotMatch(JSON.stringify(cardQueue.payloadJson), /CERT-\d{10,}/);
			assert.equal(cardQueue.payloadJson.tag1054_operationType, 1);
			assert.equal(cardQueue.payloadJson.tag1055_taxationSystem, 1, "OSN tag 1055 must be 1");
			assert.equal(cardQueue.payloadJson.tag1021_cashierName, "Смирнов Алексей Викторович");
			const item = readFirstItem(cardQueue.payloadJson);
			assert.equal(item.tag1212_paymentSubject, 10);
			assert.equal(item.tag1214_paymentMethod, 3);
			assert.equal(item.tag1199_vatRate, 12, "OSN 2026 advance_deposit must use vat_22_122 (tag 1199 = 12)");

			// Check cash operation operatorName resolved (not empty "")
			const ops = await tx.select().from(cashOperations).where(eq(cashOperations.organizationId, ORG_OSN));
			const cardOp = ops.find((o) => o.cashBoxId === BOX_CASHLESS);
			assert.equal(cardOp?.operatorName, "Смирнов Алексей Викторович");
		});

		await withFixtureTenant(ORG_USN5, async (tx) => {
			const [qUsn] = await tx.select().from(fiscalReceiptQueue).where(eq(fiscalReceiptQueue.organizationId, ORG_USN5));
			assert.ok(qUsn && isRecord(qUsn.payloadJson));
			assert.equal(qUsn.payloadJson.tag1055_taxationSystem, 2, "USN income tag 1055 must be 2");
			const item = readFirstItem(qUsn.payloadJson);
			assert.equal(item.tag1199_vatRate, 9, "USN 5% advance_deposit must use vat_5_105 (tag 1199 = 9)");
		});

		// Anonymous redemption WITHOUT patientId and invoiceId must return 400 and leave balance untouched
		const badRedeem = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/redeem",
			headers: { ...osnHeaders, "Idempotency-Key": generateUuidV7() },
			payload: {
				serialNumber: cardCert.serialNumber,
				invoiceAmountRub: 1000,
				amountToRedeemRub: 1000,
			},
		});
		assert.equal(badRedeem.statusCode, 400, badRedeem.body);
		const afterBadLookup = await lookupGiftCertificateBySerial(ORG_OSN, cardCert.serialNumber);
		assert.equal(afterBadLookup.certificate?.currentBalanceKop, 300_000, "Rejected redemption must not burn balance");

		// Valid redemption 1 (1000 ₽ -> balance 3000 -> 2000), then redemption 2 (500 ₽ -> balance 2000 -> 1500)
		await withFixtureTenant(ORG_OSN, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: INV_CERT_REDEEM,
				organizationId: ORG_OSN,
				patientId: PAT_OSN,
				totalPriceKopecks: 100_000n,
				status: "issued",
			});
		});

		const redeemKey1 = generateUuidV7();
		const redeemRes1 = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/redeem",
			headers: { ...osnHeaders, "Idempotency-Key": redeemKey1 },
			payload: {
				serialNumber: cardCert.serialNumber,
				invoiceId: INV_CERT_REDEEM,
				invoiceAmountRub: 1000,
				amountToRedeemRub: 1000,
				patientId: PAT_OSN,
			},
		});
		assert.equal(redeemRes1.statusCode, 200, redeemRes1.body);
		assert.equal(redeemRes1.json().previousBalanceRub, 3000);
		assert.equal(redeemRes1.json().newBalanceRub, 2000);

		const redeemRes2 = await executeRedeemGiftCertificate(
			ORG_OSN,
			{
				serialNumber: cardCert.serialNumber,
				invoiceAmountRub: 500,
				amountToRedeemRub: 500,
				patientId: PAT_OSN,
			},
			generateUuidV7(),
		);
		assert.ok("success" in redeemRes2 && redeemRes2.newBalanceRub === 1500);

		// Replay of redemption 1 AFTER redemption 2 must return ORIGINAL previousBalanceRub (3000, NOT 1500+1000=2500!)
		const replay1 = await executeRedeemGiftCertificate(
			ORG_OSN,
			{
				serialNumber: cardCert.serialNumber,
				invoiceAmountRub: 1000,
				amountToRedeemRub: 1000,
				patientId: PAT_OSN,
			},
			redeemKey1,
		);
		assert.ok("success" in replay1 && replay1.replayed === true);
		assert.equal(replay1.previousBalanceRub, 3000, "Replay must read original previousBalanceKopecks from queue");
		assert.equal(replay1.newBalanceRub, 1500);

		// Replay with DIFFERENT serialNumber must return 409
		const wrongSerialReplay = await executeRedeemGiftCertificate(
			ORG_OSN,
			{
				serialNumber: sbpCert.serialNumber,
				invoiceAmountRub: 1000,
				amountToRedeemRub: 1000,
				patientId: PAT_OSN,
			},
			redeemKey1,
		);
		assert.ok("error" in wrongSerialReplay && wrongSerialReplay.code === 409);

		// Replay colliding with a non-certificate payment must return 409
		const nonCertKey = generateUuidV7();
		await withFixtureTenant(ORG_OSN, async (tx) => {
			await tx.insert(payments).values({
				organizationId: ORG_OSN,
				patientId: PAT_OSN,
				amountKopecks: 100_000n,
				method: "card",
				status: "paid",
				clientMutationId: nonCertKey,
			});
		});
		const wrongMethodReplay = await executeRedeemGiftCertificate(
			ORG_OSN,
			{
				serialNumber: cardCert.serialNumber,
				invoiceAmountRub: 1000,
				amountToRedeemRub: 1000,
				patientId: PAT_OSN,
			},
			nonCertKey,
		);
		assert.ok("error" in wrongMethodReplay && wrongMethodReplay.code === 409);

		// Check redeem FFD 1.2 queue payload & non-CERT fiscalReceiptNumber
		await withFixtureTenant(ORG_OSN, async (tx) => {
			const qRows = await tx.select().from(fiscalReceiptQueue).where(eq(fiscalReceiptQueue.organizationId, ORG_OSN));
			const redeemQueue = qRows.find((q) => q.paymentId === redeemRes1.json().paymentId);
			assert.ok(redeemQueue && isRecord(redeemQueue.payloadJson));
			assert.equal(redeemQueue.payloadJson.fiscalReceiptNumber, undefined);
			assert.doesNotMatch(JSON.stringify(redeemQueue.payloadJson), /CERT-\d{10,}/);
			assert.equal(redeemQueue.payloadJson.tag1021_cashierName, "Смирнов Алексей Викторович");
			const item = readFirstItem(redeemQueue.payloadJson);
			assert.equal(item.tag1212_paymentSubject, 4);
			assert.equal(item.tag1214_paymentMethod, 4);
			assert.equal(item.tag1199_vatRate, 6);
			assert.equal(redeemQueue.payloadJson.previousBalanceKopecks, 300_000);
		});

		// lookupGiftCertificateBySerial: no DB mutation on read & no "123---" on short serial
		const shortLookup = await lookupGiftCertificateBySerial(ORG_OSN, "123");
		assert.equal(shortLookup.found, false);

		const expiredSerial = generateLuhn16Certificate();
		await withFixtureTenant(ORG_OSN, async (tx) => {
			await tx.insert(giftCertificates).values({
				organizationId: ORG_OSN,
				serialNumber: expiredSerial,
				nominalKopecks: 100_000n,
				initialBalanceKopecks: 100_000n,
				currentBalanceKopecks: 100_000n,
				status: "active",
				expiresAt: new Date("2025-01-01T20:59:59.999Z"),
			});
		});
		const expiredLookup = await lookupGiftCertificateBySerial(ORG_OSN, expiredSerial, undefined, new Date("2026-06-01T12:00:00Z"));
		assert.equal(expiredLookup.found, true);
		assert.equal(expiredLookup.certificate?.status, "expired");
		const [rawExpiredRow] = await withFixtureTenant(ORG_OSN, (tx) =>
			tx.select({ status: giftCertificates.status }).from(giftCertificates).where(eq(giftCertificates.serialNumber, expiredSerial)),
		);
		assert.equal(rawExpiredRow?.status, "active", "lookupGiftCertificateBySerial must NOT mutate status on read");

		const listed = await listGiftCertificates(ORG_OSN, undefined, new Date("2026-06-01T12:00:00Z"));
		assert.equal(listed.find((c) => c.serialNumber === expiredSerial)?.status, "expired");

		// clinicTimezone end-of-day boundary helper: 2026-12-25T20:30:00Z is Dec 25 in KALT (UTC+2) vs Dec 26 in VLAT (UTC+10)
		const borderNow = new Date("2026-12-25T20:30:00.000Z");
		const kaltExp = resolveEndOfDayAfterDaysInClinicTz(10, "Europe/Kaliningrad", borderNow);
		const vlatExp = resolveEndOfDayAfterDaysInClinicTz(10, "Asia/Vladivostok", borderNow);
		const kaltParts = getClinicWallClockParts(kaltExp, "Europe/Kaliningrad");
		const vlatParts = getClinicWallClockParts(vlatExp, "Asia/Vladivostok");
		assert.equal(`${kaltParts.year}-${String(kaltParts.month).padStart(2, "0")}-${String(kaltParts.day).padStart(2, "0")}`, "2027-01-04");
		assert.equal(`${vlatParts.year}-${String(vlatParts.month).padStart(2, "0")}-${String(vlatParts.day).padStart(2, "0")}`, "2027-01-05");
		assert.equal(kaltParts.hour, 23);
		assert.equal(kaltParts.minute, 59);
		assert.equal(kaltParts.second, 59);
		assert.equal(vlatParts.hour, 23);
		assert.equal(vlatParts.minute, 59);
		assert.equal(vlatParts.second, 59);
	});

	test("3. [Major #14] Family bonus maxCoverage, replay remainingPoolPoints, 0.001->400, single replay isolation & bonus expiresAt in clinicTimezone", async () => {
		// Seed family balances: sponsor 500 + relative 1500 = 2000 active points
		await executeBonusAccrual({
			orgId: ORG_OSN,
			patientId: PAT_SPONSOR,
			amountPoints: 500,
			description: "Стартовые спонсору",
			txType: "accrual_manual_admin",
			expiresInDays: 180,
		});
		await executeBonusAccrual({
			orgId: ORG_OSN,
			patientId: PAT_RELATIVE,
			amountPoints: 1500,
			description: "Стартовые родственнику",
			txType: "accrual_manual_admin",
			expiresInDays: 180,
		});

		await withFixtureTenant(ORG_OSN, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: INV_FAM_CAP,
				organizationId: ORG_OSN,
				patientId: PAT_RELATIVE,
				totalPriceKopecks: 100_000n, // 1000 ₽ -> family cap 50% = 500 points max
				status: "issued",
			});
		});

		// Sub-kopeck 0.001 must return 400 (never { success: true, redeemedPoints: 0 })
		const tinyRes = await executeFamilyBonusRedeem({
			orgId: ORG_OSN,
			sponsorPatientId: PAT_SPONSOR,
			targetPatientId: PAT_RELATIVE,
			pointsToRedeem: 0.001,
			description: "Мини-списание",
		});
		assert.ok("invalidInvoice" in tinyRes && tinyRes.code === 400);

		// Exceeding family tier maxCoverage (600 > 50% of 1000 ₽) must fail with 400
		const overCapRes = await executeFamilyBonusRedeem({
			orgId: ORG_OSN,
			sponsorPatientId: PAT_SPONSOR,
			targetPatientId: PAT_RELATIVE,
			invoiceId: INV_FAM_CAP,
			pointsToRedeem: 600,
			description: "Попытка превысить лимит семьи",
		});
		assert.ok("invalidInvoice" in overCapRes && overCapRes.code === 400);

		// Within family tier cap (400 <= 500) succeeds -> pool drops 2000 -> 1600
		const famKey1 = generateUuidV7();
		const famOk1 = await executeFamilyBonusRedeem({
			orgId: ORG_OSN,
			sponsorPatientId: PAT_SPONSOR,
			targetPatientId: PAT_RELATIVE,
			invoiceId: INV_FAM_CAP,
			pointsToRedeem: 400,
			clientMutationId: famKey1,
			description: "Оплата в лимите семьи",
		});
		assert.ok("success" in famOk1 && famOk1.remainingPoolPoints === 1600);

		// Subsequent debit of 100 -> pool drops 1600 -> 1500
		const famOk2 = await executeFamilyBonusRedeem({
			orgId: ORG_OSN,
			sponsorPatientId: PAT_SPONSOR,
			targetPatientId: PAT_RELATIVE,
			pointsToRedeem: 100,
			clientMutationId: generateUuidV7(),
			description: "Повторное списание из пула",
		});
		assert.ok("success" in famOk2 && famOk2.remainingPoolPoints === 1500);

		// Replay of famKey1 returns CURRENT live remainingPoolPoints (1500, NOT 0!)
		const famReplay = await executeFamilyBonusRedeem({
			orgId: ORG_OSN,
			sponsorPatientId: PAT_SPONSOR,
			targetPatientId: PAT_RELATIVE,
			pointsToRedeem: 400,
			clientMutationId: famKey1,
			description: "Replay",
		});
		assert.ok("success" in famReplay && famReplay.replayed === true);
		assert.equal(famReplay.remainingPoolPoints, 1500);

		// Replay of famKey1 from a DIFFERENT family must return 409
		const crossFamilyReplay = await executeFamilyBonusRedeem({
			orgId: ORG_OSN,
			sponsorPatientId: PAT_OTHER_FAM,
			targetPatientId: PAT_OTHER_FAM,
			pointsToRedeem: 400,
			clientMutationId: famKey1,
			description: "Чужой replay",
		});
		assert.ok("invalidInvoice" in crossFamilyReplay && crossFamilyReplay.code === 409);

		// Single bonus redemption replay MUST filter by type === "redemption_payment" AND patientId
		await executeBonusAccrual({
			orgId: ORG_OSN,
			patientId: PAT_SINGLE_A,
			amountPoints: 1000,
			description: "А старт",
			txType: "accrual_manual_admin",
		});
		await executeBonusAccrual({
			orgId: ORG_OSN,
			patientId: PAT_SINGLE_B,
			amountPoints: 1000,
			description: "Б старт",
			txType: "accrual_manual_admin",
		});

		const holdCollisionKey = generateUuidV7();
		await withFixtureTenant(ORG_OSN, async (tx) => {
			await tx.insert(bonusTransactions).values({
				organizationId: ORG_OSN,
				patientId: PAT_SINGLE_A,
				amountPoints: "-200.00",
				balanceAfterPoints: "800.00",
				type: "hold_payment",
				clientMutationId: holdCollisionKey,
				description: "Холд",
			});
		});

		// Must NOT replay the hold_payment transaction as a completed redemption (returns 409 conflict instead of replay or 23505!)
		const notReplayedHold = await executeBonusRedeem({
			orgId: ORG_OSN,
			patientId: PAT_SINGLE_A,
			invoiceAmountRub: 500,
			pointsToRedeem: 100,
			allowFullCoverage: false,
			clientMutationId: holdCollisionKey,
			description: "Списание не должно спутать с холдом",
		});
		assert.ok("invalidInvoice" in notReplayedHold && notReplayedHold.code === 409);

		// Patient B using Patient A's redemption clientMutationId must NOT replay Patient A's redemption (returns 409!)
		const singleKeyA = generateUuidV7();
		const redeemA = await executeBonusRedeem({
			orgId: ORG_OSN,
			patientId: PAT_SINGLE_A,
			invoiceAmountRub: 500,
			pointsToRedeem: 50,
			allowFullCoverage: false,
			clientMutationId: singleKeyA,
			description: "Списание А",
		});
		assert.ok("success" in redeemA && redeemA.redeemedPoints === 50);

		const redeemAReplay = await executeBonusRedeem({
			orgId: ORG_OSN,
			patientId: PAT_SINGLE_A,
			invoiceAmountRub: 500,
			pointsToRedeem: 50,
			allowFullCoverage: false,
			clientMutationId: singleKeyA,
			description: "Повтор А",
		});
		assert.ok("success" in redeemAReplay && redeemAReplay.replayed === true && redeemAReplay.redeemedPoints === 50);

		const redeemB = await executeBonusRedeem({
			orgId: ORG_OSN,
			patientId: PAT_SINGLE_B,
			invoiceAmountRub: 500,
			pointsToRedeem: 75,
			allowFullCoverage: false,
			clientMutationId: singleKeyA,
			description: "Списание Б с тем же ключом",
		});
		assert.ok("invalidInvoice" in redeemB && redeemB.code === 409, "Single redeem replay must not leak across patientId");

		// executeBonusAccrual expiresAt uses end-of-day in clinicTimezone (23:59:59.999 local)
		const kaltAccrual = await executeBonusAccrual({
			orgId: ORG_KALT,
			patientId: PAT_KALT,
			amountPoints: 200,
			description: "Бонус KALT",
			txType: "accrual_manual_admin",
			expiresInDays: 30,
		});
		const vlatAccrual = await executeBonusAccrual({
			orgId: ORG_VLAT,
			patientId: PAT_VLAT,
			amountPoints: 200,
			description: "Бонус VLAT",
			txType: "accrual_manual_admin",
			expiresInDays: 30,
		});
		assert.ok("success" in kaltAccrual && "transaction" in kaltAccrual && kaltAccrual.transaction);
		assert.ok("success" in vlatAccrual && "transaction" in vlatAccrual && vlatAccrual.transaction);
		const kaltBonusExp = new Date(kaltAccrual.transaction.expiresAt);
		const vlatBonusExp = new Date(vlatAccrual.transaction.expiresAt);
		const kbParts = getClinicWallClockParts(kaltBonusExp, "Europe/Kaliningrad");
		const vbParts = getClinicWallClockParts(vlatBonusExp, "Asia/Vladivostok");
		assert.equal(kbParts.hour, 23);
		assert.equal(kbParts.minute, 59);
		assert.equal(kbParts.second, 59);
		assert.equal(kaltBonusExp.getUTCMilliseconds(), 999);
		assert.equal(vbParts.hour, 23);
		assert.equal(vbParts.minute, 59);
		assert.equal(vbParts.second, 59);
		assert.equal(vlatBonusExp.getUTCMilliseconds(), 999);
		assert.notEqual(kaltBonusExp.getTime(), vlatBonusExp.getTime(), "KALT and VLAT end-of-day UTC instants must differ");
		const [balCheck] = await withFixtureTenant(ORG_OSN, (tx) =>
			tx.select({ activePoints: patientBonusBalances.activePoints }).from(patientBonusBalances).where(eq(patientBonusBalances.patientId, PAT_RELATIVE)),
		);
		assert.ok(Number(balCheck?.activePoints) >= 0);
	});
});
