import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	handleAtolCall,
	handleShtrihCall,
} from "../../ai/dentalTools/desktopModules/mcpFiscalHandlers.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	cashBoxes,
	cashBoxShifts,
	clinics,
	fiscalReceiptQueue,
	organizations,
	patientInvoices,
	patients,
	paymentExecutionSagas,
	payments,
	users,
} from "../../db/schema.js";
import { registerShiftLifecycleRoutes } from "../../routes/cashbox/cashboxShiftModules/shiftLifecycleRoutes.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { Fiscal54FzService } from "../../services/billing/fiscal54fzService.js";
import { executePaymentFiscalSaga } from "../../services/finance/paymentFiscalSaga.js";
import { upsertClinicTaxProfileInTx } from "../../services/fiscal/taxProfileResolver.js";
import { FiscalRetryPolicy } from "../../services/fiscalResilience/fiscalRetryPolicy.js";
import { printKktFiscalReceipt } from "../../services/hardware/kktModules/kktReceiptPrinter.js";
import {
	closeKktShift,
	openKktShift,
	printKktXReport,
} from "../../services/hardware/kktModules/kktShiftOperations.js";
import { LanKktDriverService } from "../../services/hardware/lanKktDriverService.js";
import { FiscalQueueRetryWorker } from "../../services/hardware/queueModules/fiscalQueueWorker.js";
import type {
	KktLanConfig,
	KktPrintResult,
	KktShiftParams,
	KktShiftResult,
} from "../../services/hardware/types.js";
import { reconcilePaymentSaga } from "../../services/payments/paymentSagaEngine.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch280KktTimeZoneBlastRadius6G";
const TEST_SECRET = "batch280-synthetic-jwt-secret-key-at-least-32-chars!!";

const ORG_VLAD = fixtureUuid(NS, 1);
const ORG_SAMARA = fixtureUuid(NS, 2);

const CLINIC_VLAD = fixtureUuid(NS, 11);
const CLINIC_VLAD_SAMARA_BRANCH = fixtureUuid(NS, 12);
const CLINIC_SAMARA = fixtureUuid(NS, 13);

const USER_VLAD = fixtureUuid(NS, 21);
const USER_SAMARA = fixtureUuid(NS, 22);

const PAT_VLAD = fixtureUuid(NS, 31);
const PAT_SAMARA = fixtureUuid(NS, 32);

const INV_VLAD = fixtureUuid(NS, 41);
const INV_VLAD_SAMARA = fixtureUuid(NS, 42);
const INV_SAMARA = fixtureUuid(NS, 43);

const PAY_RETRY_VLAD = fixtureUuid(NS, 51);
const PAY_RETRY_BRANCH_SAMARA = fixtureUuid(NS, 52);
const PAY_RETRY_SAMARA = fixtureUuid(NS, 53);
const PAY_RETRY_OVERRIDE = fixtureUuid(NS, 54);
const PAY_QUEUE_VLAD = fixtureUuid(NS, 55);
const PAY_QUEUE_BRANCH_SAMARA = fixtureUuid(NS, 56);
const PAY_QUEUE_FLUSH_VLAD = fixtureUuid(NS, 57);
const PAY_QUEUE_FLUSH_SAMARA = fixtureUuid(NS, 58);
const PAY_SAGA_VLAD = fixtureUuid(NS, 59);
const PAY_SAGA_SAMARA_BRANCH = fixtureUuid(NS, 60);
const PAY_ENGINE_VLAD = fixtureUuid(NS, 61);

const Q_RETRY_VLAD = fixtureUuid(NS, 71);
const Q_RETRY_BRANCH_SAMARA = fixtureUuid(NS, 72);
const Q_RETRY_SAMARA = fixtureUuid(NS, 73);
const Q_RETRY_OVERRIDE = fixtureUuid(NS, 74);
const Q_QUEUE_VLAD = fixtureUuid(NS, 75);
const Q_QUEUE_BRANCH_SAMARA = fixtureUuid(NS, 76);
const Q_QUEUE_FLUSH_VLAD = fixtureUuid(NS, 77);
const Q_QUEUE_FLUSH_SAMARA = fixtureUuid(NS, 78);
const Q_ENGINE_VLAD = fixtureUuid(NS, 79);

const CASHBOX_SAMARA = fixtureUuid(NS, 81);
const SHIFT_SAMARA = fixtureUuid(NS, 82);
const SAGA_ENGINE_VLAD = fixtureUuid(NS, 83);

const VLAD_MIDNIGHT_UTC = new Date("2026-12-31T14:30:00.000Z"); // Vlad (+10) = 2027-01-01 00:30, Samara (+4) = 2026-12-31 18:30
const SAMARA_MIDNIGHT_UTC = new Date("2026-12-31T20:30:00.000Z"); // Samara (+4) = 2027-01-01 00:30, Moscow (+3) = 2026-12-31 23:30

function makeQueuedPayload(patientId: string, amountKopecks: number, title: string) {
	return {
		operationType: "income",
		tag1054_operationType: 1,
		tag1055_taxationSystem: 2,
		cashierFullName: "Кассирова Ольга Игоревна",
		tag1021_cashierName: "Кассирова Ольга Игоревна",
		patientId,
		totalKopecks: amountKopecks,
		cashKopecks: 0,
		electronicCardKopecks: amountKopecks,
		sbpKopecks: 0,
		prepaidKopecks: 0,
		payments: {
			cashKopecks: 0,
			electronicCardKopecks: amountKopecks,
			sbpKopecks: 0,
			prepaidKopecks: 0,
		},
		items: [
			{
				name: title,
				tag1030_subjectName: title,
				priceKopecks: amountKopecks,
				quantity: 1,
				amountKopecks,
				tag1212_paymentSubject: 4,
				tag1214_paymentMethod: 4,
				tag1199_vatRate: 6,
				tag2108_quantityMeasure: 0,
			},
		],
	};
}

function makeOkPrintResult(qrString?: string): KktPrintResult {
	return {
		success: true,
		status: "printed",
		fnSerial: "0000000000000001",
		fiscalDocumentNumber: "2801",
		fiscalSign: "1234567890",
		ofdVerificationUrl: "https://check.ofd.test/2801",
		...(qrString ? { qrString } : {}),
		receiptIssuedAt: new Date().toISOString(),
	};
}

describe("Batch280: KKT clinicTimeZone Blast Radius (PG18 + FORCE RLS) & UNSUPPORTED_KKT_MODEL RU Copy", () => {
	let app: FastifyInstance | undefined;
	let samaraHeaders: Record<string, string> = {};
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		KKT_MODEL: process.env.KKT_MODEL,
		KKT_FN_SERIAL: process.env.KKT_FN_SERIAL,
		KKM_FORCE_OFFLINE: process.env.KKM_FORCE_OFFLINE,
		KKM_OUT_OF_PAPER: process.env.KKM_OUT_OF_PAPER,
	};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.KKT_MODEL = "emulator";
		process.env.KKT_FN_SERIAL = "0000000000000001";
		delete process.env.KKM_FORCE_OFFLINE;
		delete process.env.KKM_OUT_OF_PAPER;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_VLAD, ORG_SAMARA]);

		await withFixtureTenant(ORG_VLAD, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_VLAD,
				name: "Клиника Восток Б280",
				inn: "2501000280",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values([
				{
					id: CLINIC_VLAD,
					organizationId: ORG_VLAD,
					name: "Филиал Владивосток",
					timezone: "Asia/Vladivostok",
				},
				{
					id: CLINIC_VLAD_SAMARA_BRANCH,
					organizationId: ORG_VLAD,
					name: "Филиал Самара",
					timezone: "Europe/Samara",
				},
			]);
			await upsertClinicTaxProfileInTx(tx, ORG_VLAD, {
				clinicId: CLINIC_VLAD,
				taxSystem: "usn_income",
				usnVatRegime: "exempt",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_none",
				effectiveFrom: "2026-01-01",
			});
			await upsertClinicTaxProfileInTx(tx, ORG_VLAD, {
				clinicId: CLINIC_VLAD_SAMARA_BRANCH,
				taxSystem: "usn_income",
				usnVatRegime: "exempt",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_none",
				effectiveFrom: "2026-01-01",
			});
			await tx.insert(users).values({
				id: USER_VLAD,
				organizationId: ORG_VLAD,
				fullName: "Кассирова Ольга Игоревна",
				role: "admin",
				passwordHash: "synthetic-hash-b280-vlad",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_VLAD,
				organizationId: ORG_VLAD,
				fullName: "Дальневосточный Пациент Тест",
				birthDate: "1990-02-10",
				phone: "+79141112233",
			});
			await tx.insert(patientInvoices).values([
				{
					id: INV_VLAD,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD,
					patientId: PAT_VLAD,
					totalPriceKopecks: 200_000n,
					status: "issued",
				},
				{
					id: INV_VLAD_SAMARA,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD_SAMARA_BRANCH,
					patientId: PAT_VLAD,
					totalPriceKopecks: 200_000n,
					status: "issued",
				},
			]);
			await tx.insert(payments).values([
				{
					id: PAY_RETRY_VLAD,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD,
					patientId: PAT_VLAD,
					amountKopecks: 120_000n,
					method: "card",
					status: "paid",
					clientMutationId: "b280-retry-vlad",
				},
				{
					id: PAY_RETRY_BRANCH_SAMARA,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD_SAMARA_BRANCH,
					patientId: PAT_VLAD,
					amountKopecks: 120_000n,
					method: "card",
					status: "paid",
					clientMutationId: "b280-retry-branch-samara",
				},
				{
					id: PAY_RETRY_OVERRIDE,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD,
					patientId: PAT_VLAD,
					amountKopecks: 120_000n,
					method: "card",
					status: "paid",
					clientMutationId: "b280-retry-override",
				},
				{
					id: PAY_QUEUE_VLAD,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD,
					patientId: PAT_VLAD,
					amountKopecks: 130_000n,
					method: "card",
					status: "paid",
					clientMutationId: "b280-queue-vlad",
				},
				{
					id: PAY_QUEUE_BRANCH_SAMARA,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD_SAMARA_BRANCH,
					patientId: PAT_VLAD,
					amountKopecks: 130_000n,
					method: "card",
					status: "paid",
					clientMutationId: "b280-queue-branch-samara",
				},
				{
					id: PAY_QUEUE_FLUSH_VLAD,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD,
					patientId: PAT_VLAD,
					amountKopecks: 140_000n,
					method: "card",
					status: "paid",
					clientMutationId: "b280-flush-vlad",
				},
				{
					id: PAY_QUEUE_FLUSH_SAMARA,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD_SAMARA_BRANCH,
					patientId: PAT_VLAD,
					amountKopecks: 140_000n,
					method: "card",
					status: "paid",
					clientMutationId: "b280-flush-samara",
				},
				{
					id: PAY_SAGA_VLAD,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD,
					patientId: PAT_VLAD,
					invoiceId: INV_VLAD,
					amountKopecks: 200_000n,
					method: "card",
					status: "paid",
					clientMutationId: "b280-saga-vlad",
				},
				{
					id: PAY_SAGA_SAMARA_BRANCH,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD_SAMARA_BRANCH,
					patientId: PAT_VLAD,
					invoiceId: INV_VLAD_SAMARA,
					amountKopecks: 200_000n,
					method: "card",
					status: "paid",
					clientMutationId: "b280-saga-samara-branch",
				},
				{
					id: PAY_ENGINE_VLAD,
					organizationId: ORG_VLAD,
					clinicId: CLINIC_VLAD,
					patientId: PAT_VLAD,
					invoiceId: INV_VLAD,
					amountKopecks: 150_000n,
					method: "card",
					status: "paid",
					clientMutationId: "b280-engine-vlad",
				},
			]);
			await tx.insert(fiscalReceiptQueue).values([
				{
					id: Q_RETRY_VLAD,
					organizationId: ORG_VLAD,
					paymentId: PAY_RETRY_VLAD,
					receiptType: "income",
					status: "hardware_offline",
					payloadJson: makeQueuedPayload(PAT_VLAD, 120_000, "Консультация"),
					retryCount: 0,
				},
				{
					id: Q_RETRY_BRANCH_SAMARA,
					organizationId: ORG_VLAD,
					paymentId: PAY_RETRY_BRANCH_SAMARA,
					receiptType: "income",
					status: "hardware_offline",
					payloadJson: makeQueuedPayload(PAT_VLAD, 120_000, "Консультация"),
					retryCount: 0,
				},
				{
					id: Q_RETRY_OVERRIDE,
					organizationId: ORG_VLAD,
					paymentId: PAY_RETRY_OVERRIDE,
					receiptType: "income",
					status: "hardware_offline",
					payloadJson: makeQueuedPayload(PAT_VLAD, 120_000, "Консультация"),
					retryCount: 0,
				},
				{
					id: Q_QUEUE_VLAD,
					organizationId: ORG_VLAD,
					paymentId: PAY_QUEUE_VLAD,
					receiptType: "income",
					status: "printed",
					payloadJson: makeQueuedPayload(PAT_VLAD, 130_000, "Консультация"),
					retryCount: 0,
				},
				{
					id: Q_QUEUE_BRANCH_SAMARA,
					organizationId: ORG_VLAD,
					paymentId: PAY_QUEUE_BRANCH_SAMARA,
					receiptType: "income",
					status: "printed",
					payloadJson: makeQueuedPayload(PAT_VLAD, 130_000, "Консультация"),
					retryCount: 0,
				},
				{
					id: Q_QUEUE_FLUSH_VLAD,
					organizationId: ORG_VLAD,
					paymentId: PAY_QUEUE_FLUSH_VLAD,
					receiptType: "income",
					status: "printed",
					payloadJson: makeQueuedPayload(PAT_VLAD, 140_000, "Осмотр"),
					retryCount: 0,
				},
				{
					id: Q_QUEUE_FLUSH_SAMARA,
					organizationId: ORG_VLAD,
					paymentId: PAY_QUEUE_FLUSH_SAMARA,
					receiptType: "income",
					status: "printed",
					payloadJson: makeQueuedPayload(PAT_VLAD, 140_000, "Осмотр"),
					retryCount: 0,
				},
				{
					id: Q_ENGINE_VLAD,
					organizationId: ORG_VLAD,
					paymentId: PAY_ENGINE_VLAD,
					receiptType: "income",
					status: "pending_print",
					payloadJson: makeQueuedPayload(PAT_VLAD, 150_000, "Гигиена"),
					retryCount: 0,
				},
			]);
			await tx.insert(paymentExecutionSagas).values({
				id: SAGA_ENGINE_VLAD,
				organizationId: ORG_VLAD,
				patientId: PAT_VLAD,
				invoiceId: INV_VLAD,
				clientMutationId: "b280-engine-saga-vlad",
				operationKind: "sale",
				paymentChannel: "card",
				amountKopecks: 150_000n,
				state: "FISCAL_DEFERRED",
				paymentId: PAY_ENGINE_VLAD,
				fiscalQueueId: Q_ENGINE_VLAD,
			});
		});

		await withFixtureTenant(ORG_SAMARA, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SAMARA,
				name: "Клиника Самара Б280",
				inn: "6301000280",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_SAMARA,
				organizationId: ORG_SAMARA,
				name: "Главный филиал Самара",
				timezone: "Europe/Samara",
			});
			await upsertClinicTaxProfileInTx(tx, ORG_SAMARA, {
				clinicId: CLINIC_SAMARA,
				taxSystem: "usn_income",
				usnVatRegime: "exempt",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_none",
				effectiveFrom: "2026-01-01",
			});
			await tx.insert(users).values({
				id: USER_SAMARA,
				organizationId: ORG_SAMARA,
				fullName: "Смирнова Анна Сергеевна",
				role: "admin",
				passwordHash: "synthetic-hash-b280-samara",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_SAMARA,
				organizationId: ORG_SAMARA,
				fullName: "Волжский Пациент Тест",
				birthDate: "1985-06-20",
				phone: "+79271112233",
			});
			await tx.insert(patientInvoices).values({
				id: INV_SAMARA,
				organizationId: ORG_SAMARA,
				clinicId: CLINIC_SAMARA,
				patientId: PAT_SAMARA,
				totalPriceKopecks: 100_000n,
				status: "issued",
			});
			await tx.insert(payments).values({
				id: PAY_RETRY_SAMARA,
				organizationId: ORG_SAMARA,
				clinicId: CLINIC_SAMARA,
				patientId: PAT_SAMARA,
				amountKopecks: 100_000n,
				method: "card",
				status: "paid",
				clientMutationId: "b280-retry-samara",
			});
			await tx.insert(fiscalReceiptQueue).values({
				id: Q_RETRY_SAMARA,
				organizationId: ORG_SAMARA,
				paymentId: PAY_RETRY_SAMARA,
				receiptType: "income",
				status: "hardware_offline",
				payloadJson: makeQueuedPayload(PAT_SAMARA, 100_000, "Консультация"),
				retryCount: 0,
			});
			await tx.insert(cashBoxes).values({
				id: CASHBOX_SAMARA,
				organizationId: ORG_SAMARA,
				name: "Главная касса Самара",
				type: "main",
				isMain: true,
				balanceKopecks: 100_000n,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_SAMARA,
				organizationId: ORG_SAMARA,
				cashBoxId: CASHBOX_SAMARA,
				openedByUserId: USER_SAMARA,
				startBalanceKopecks: 100_000n,
				status: "open",
				shiftNumber: 7,
			});
		});

		const sessionTtl = 86400 * 30;
		const samaraSession = await issueStaffSession({
			organizationId: ORG_SAMARA,
			ttlSeconds: sessionTtl,
			user: {
				id: USER_SAMARA,
				fullName: "Смирнова Анна Сергеевна",
				role: "admin",
			},
		});
		const samaraClinicToken = signToken(
			{ organizationId: ORG_SAMARA },
			TEST_SECRET,
			sessionTtl,
		);
		samaraHeaders = {
			[CLINIC_TOKEN_HEADER]: samaraClinicToken,
			[STAFF_TOKEN_HEADER]: samaraSession.staffToken,
		};

		app = await createIdempotentTenantTestApp();
		registerShiftLifecycleRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_VLAD, ORG_SAMARA]);
		const restoreKey = (key: keyof typeof savedEnv) => {
			const val = savedEnv[key];
			if (val === undefined) Reflect.deleteProperty(process.env, key);
			else process.env[key] = val;
		};
		restoreKey("NODE_ENV");
		restoreKey("AUTH_TOKEN_SECRET");
		restoreKey("DENTE_DEV_ALLOW_HEADER_ORG");
		restoreKey("KKT_MODEL");
		restoreKey("KKT_FN_SERIAL");
		restoreKey("KKM_FORCE_OFFLINE");
		restoreKey("KKM_OUT_OF_PAPER");
		resetAuthSecretCacheForTests();
	});

	it("1. kktShiftOperations returns localized Russian UNSUPPORTED_KKT_MODEL without raw action names", async () => {
		const openRes = await openKktShift({ cashierName: "Тест Кассир" }, { model: "kkm_server" });
		assert.equal(openRes.success, false);
		assert.equal(openRes.errorCode, "UNSUPPORTED_KKT_MODEL");
		assert.equal(openRes.errorMessage?.includes("openShift"), false, openRes.errorMessage);
		assert.equal(
			openRes.errorMessage,
			"Модель ККТ 'kkm_server' не поддерживает открытие смены.",
		);

		const closeRes = await closeKktShift({ cashierName: "Тест Кассир" }, { model: "evotor_local" });
		assert.equal(closeRes.success, false);
		assert.equal(closeRes.errorCode, "UNSUPPORTED_KKT_MODEL");
		assert.equal(closeRes.errorMessage?.includes("closeShift"), false, closeRes.errorMessage);
		assert.equal(
			closeRes.errorMessage,
			"Модель ККТ 'evotor_local' не поддерживает закрытие смены.",
		);

		const xRes = await printKktXReport({ cashierName: "Тест Кассир" }, { model: "kkm_server" });
		assert.equal(xRes.success, false);
		assert.equal(xRes.errorCode, "UNSUPPORTED_KKT_MODEL");
		assert.equal(xRes.errorMessage?.includes("reportX"), false, xRes.errorMessage);
		assert.equal(
			xRes.errorMessage,
			"Модель ККТ 'kkm_server' не поддерживает печать X-отчёта.",
		);
	});

	it("2. paymentFiscalSaga propagates exact branch clinicTimeZone into closeShift, openShift, and printFiscalReceipt", async (t) => {
		t.mock.timers.enable({ apis: ["Date"], now: VLAD_MIDNIGHT_UTC });
		const observedCalls: Array<{
			op: "closeShift" | "openShift" | "printFiscalReceipt";
			timeZone: string | undefined;
			qrString: string | undefined;
		}> = [];
		const origCloseShift = LanKktDriverService.closeShift.bind(LanKktDriverService);
		const origOpenShift = LanKktDriverService.openShift.bind(LanKktDriverService);
		t.mock.method(
			LanKktDriverService,
			"closeShift",
			async (params?: KktShiftParams, config?: Partial<KktLanConfig>): Promise<KktShiftResult> => {
				const res = await origCloseShift(params, { ...config, model: "emulator" });
				observedCalls.push({
					op: "closeShift",
					timeZone: config?.timeZone,
					qrString: res.qrString,
				});
				return res;
			},
		);
		t.mock.method(
			LanKktDriverService,
			"openShift",
			async (params?: KktShiftParams, config?: Partial<KktLanConfig>): Promise<KktShiftResult> => {
				const res = await origOpenShift(params, { ...config, model: "emulator" });
				observedCalls.push({
					op: "openShift",
					timeZone: config?.timeZone,
					qrString: res.qrString,
				});
				return res;
			},
		);
		t.mock.method(
			LanKktDriverService,
			"printFiscalReceipt",
			async (
				receipt: Parameters<typeof printKktFiscalReceipt>[0],
				config?: Partial<KktLanConfig>,
			): Promise<KktPrintResult> => {
				const res = await printKktFiscalReceipt(receipt, { ...config, model: "emulator" });
				observedCalls.push({
					op: "printFiscalReceipt",
					timeZone: config?.timeZone,
					qrString: res.qrString,
				});
				return res;
			},
		);

		const expiredShiftAt = new Date(VLAD_MIDNIGHT_UTC.getTime() - (23 * 60 + 56) * 60_000).toISOString();
		const vladRes = await executePaymentFiscalSaga({
			runReadTx: (fn) => withTenantReadCtx(ORG_VLAD, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_VLAD, fn),
			organizationId: ORG_VLAD,
			input: {
				clinicId: CLINIC_VLAD,
				paymentId: PAY_SAGA_VLAD,
				invoiceId: INV_VLAD,
				idempotencyKey: generateUuidV7(),
				operationType: "income",
				shiftOpenedAt: expiredShiftAt,
				autoRotateShift: true,
				globalDiscountKopecks: 0,
				loyaltyBonusKopecks: 0,
				tenders: {
					cashKopecks: 0,
					cardKopecks: 200_000,
					sbpKopecks: 0,
					advanceKopecks: 0,
					creditKopecks: 0,
				},
				items: [
					{
						lineId: "b280-vlad-1",
						name: "Терапия",
						fiscalCategory: "medical_service",
						unitPriceKopecks: 200_000,
						quantity: 1,
						lineDiscountKopecks: 0,
						allowCheckDiscount: true,
						isMedicalTaxDeductible: true,
					},
				],
			},
		});
		assert.equal(vladRes.job.state, "FISCAL_CONFIRMED");
		assert.equal(vladRes.shiftGuard.shiftAutoRotated, true);
		assert.deepEqual(
			observedCalls.map((c) => ({ op: c.op, timeZone: c.timeZone })),
			[
				{ op: "closeShift", timeZone: "Asia/Vladivostok" },
				{ op: "openShift", timeZone: "Asia/Vladivostok" },
				{ op: "printFiscalReceipt", timeZone: "Asia/Vladivostok" },
			],
		);
		assert.ok(observedCalls[0]?.qrString?.startsWith("t=20270101T0030&"), observedCalls[0]?.qrString);
		assert.ok(observedCalls[2]?.qrString?.startsWith("t=20270101T0030&"), observedCalls[2]?.qrString);

		observedCalls.length = 0;
		const samaraBranchRes = await executePaymentFiscalSaga({
			runReadTx: (fn) => withTenantReadCtx(ORG_VLAD, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_VLAD, fn),
			organizationId: ORG_VLAD,
			input: {
				clinicId: CLINIC_VLAD_SAMARA_BRANCH,
				paymentId: PAY_SAGA_SAMARA_BRANCH,
				invoiceId: INV_VLAD_SAMARA,
				idempotencyKey: generateUuidV7(),
				operationType: "income",
				autoRotateShift: false,
				globalDiscountKopecks: 0,
				loyaltyBonusKopecks: 0,
				tenders: {
					cashKopecks: 0,
					cardKopecks: 200_000,
					sbpKopecks: 0,
					advanceKopecks: 0,
					creditKopecks: 0,
				},
				items: [
					{
						lineId: "b280-samara-1",
						name: "Терапия",
						fiscalCategory: "medical_service",
						unitPriceKopecks: 200_000,
						quantity: 1,
						lineDiscountKopecks: 0,
						allowCheckDiscount: true,
						isMedicalTaxDeductible: true,
					},
				],
			},
		});
		assert.equal(samaraBranchRes.job.state, "FISCAL_CONFIRMED");
		assert.equal(observedCalls.length, 1);
		assert.equal(observedCalls[0]?.timeZone, "Europe/Samara");
		assert.ok(observedCalls[0]?.qrString?.startsWith("t=20261231T1830&"), observedCalls[0]?.qrString);
	});

	it("3. FiscalRetryPolicy forwards branch/clinic timezone across midnight rollover and preserves explicit kktConfig.timeZone", async (t) => {
		t.mock.timers.enable({ apis: ["Date"], now: VLAD_MIDNIGHT_UTC });
		const seen: Array<{ timeZone: string | undefined; qrString: string | undefined }> = [];
		t.mock.method(
			LanKktDriverService,
			"printFiscalReceipt",
			async (
				receipt: Parameters<typeof printKktFiscalReceipt>[0],
				config?: Partial<KktLanConfig>,
			): Promise<KktPrintResult> => {
				const res = await printKktFiscalReceipt(receipt, { ...config, model: "emulator" });
				seen.push({ timeZone: config?.timeZone, qrString: res.qrString });
				return res;
			},
		);

		const rVlad = await FiscalRetryPolicy.retryFiscalizeTransaction(ORG_VLAD, PAY_RETRY_VLAD);
		assert.equal(rVlad.success, true);
		assert.equal(seen[0]?.timeZone, "Asia/Vladivostok");
		assert.ok(seen[0]?.qrString?.startsWith("t=20270101T0030&"), seen[0]?.qrString);

		const rBranchSamara = await FiscalRetryPolicy.retryFiscalizeTransaction(
			ORG_VLAD,
			PAY_RETRY_BRANCH_SAMARA,
		);
		assert.equal(rBranchSamara.success, true);
		assert.equal(seen[1]?.timeZone, "Europe/Samara");
		assert.ok(seen[1]?.qrString?.startsWith("t=20261231T1830&"), seen[1]?.qrString);

		const rOverride = await FiscalRetryPolicy.retryFiscalizeTransaction(
			ORG_VLAD,
			PAY_RETRY_OVERRIDE,
			{ kktConfig: { timeZone: "Europe/Moscow" } },
		);
		assert.equal(rOverride.success, true);
		assert.equal(seen[2]?.timeZone, "Europe/Moscow");
		assert.ok(seen[2]?.qrString?.startsWith("t=20261231T1730&"), seen[2]?.qrString);

		t.mock.timers.setTime(SAMARA_MIDNIGHT_UTC.getTime());
		const rSamara = await FiscalRetryPolicy.retryFiscalizeTransaction(ORG_SAMARA, PAY_RETRY_SAMARA);
		assert.equal(rSamara.success, true);
		assert.equal(seen[3]?.timeZone, "Europe/Samara");
		assert.ok(seen[3]?.qrString?.startsWith("t=20270101T0030&"), seen[3]?.qrString);
	});

	it("4. FiscalQueueRetryWorker forwards exact branch timezone in retrySingleReceipt and batched flushOrganizationQueue", async (t) => {
		t.mock.timers.enable({ apis: ["Date"], now: VLAD_MIDNIGHT_UTC });
		const seenByAmount = new Map<number, { timeZone: string | undefined; qrString: string | undefined }>();
		const seenList: Array<{ total: number; timeZone: string | undefined; qrString: string | undefined }> = [];
		t.mock.method(
			LanKktDriverService,
			"printFiscalReceipt",
			async (
				receipt: Parameters<typeof printKktFiscalReceipt>[0],
				config?: Partial<KktLanConfig>,
			): Promise<KktPrintResult> => {
				const res = await printKktFiscalReceipt(receipt, { ...config, model: "emulator" });
				seenByAmount.set(receipt.totalKopecks, { timeZone: config?.timeZone, qrString: res.qrString });
				seenList.push({
					total: receipt.totalKopecks,
					timeZone: config?.timeZone,
					qrString: res.qrString,
				});
				return res;
			},
		);

		await withFixtureTenant(ORG_VLAD, async (tx) => {
			await tx
				.update(fiscalReceiptQueue)
				.set({ status: "hardware_offline" })
				.where(eq(fiscalReceiptQueue.id, Q_QUEUE_VLAD));
			await tx
				.update(fiscalReceiptQueue)
				.set({ status: "hardware_offline" })
				.where(eq(fiscalReceiptQueue.id, Q_QUEUE_BRANCH_SAMARA));
		});

		const singleVlad = await FiscalQueueRetryWorker.retrySingleReceipt(ORG_VLAD, Q_QUEUE_VLAD);
		assert.equal(singleVlad.success, true);
		assert.equal(seenList[0]?.timeZone, "Asia/Vladivostok");
		assert.ok(seenList[0]?.qrString?.startsWith("t=20270101T0030&"), seenList[0]?.qrString);

		const singleSamara = await FiscalQueueRetryWorker.retrySingleReceipt(
			ORG_VLAD,
			Q_QUEUE_BRANCH_SAMARA,
		);
		assert.equal(singleSamara.success, true);
		assert.equal(seenList[1]?.timeZone, "Europe/Samara");
		assert.ok(seenList[1]?.qrString?.startsWith("t=20261231T1830&"), seenList[1]?.qrString);

		// Reset only the two flush items to hardware_offline inside ORG_VLAD
		seenList.length = 0;
		await withFixtureTenant(ORG_VLAD, async (tx) => {
			await tx
				.update(fiscalReceiptQueue)
				.set({ status: "printed" })
				.where(eq(fiscalReceiptQueue.id, Q_ENGINE_VLAD));
			await tx
				.update(fiscalReceiptQueue)
				.set({ status: "hardware_offline", retryCount: 0, payloadJson: makeQueuedPayload(PAT_VLAD, 140_001, "Осмотр Владивосток") })
				.where(eq(fiscalReceiptQueue.id, Q_QUEUE_FLUSH_VLAD));
			await tx
				.update(fiscalReceiptQueue)
				.set({ status: "hardware_offline", retryCount: 0, payloadJson: makeQueuedPayload(PAT_VLAD, 140_002, "Осмотр Самара") })
				.where(eq(fiscalReceiptQueue.id, Q_QUEUE_FLUSH_SAMARA));
		});

		const flushRes = await FiscalQueueRetryWorker.flushOrganizationQueue(ORG_VLAD, undefined, {
			ignoreBackoff: true,
		});
		assert.equal(flushRes.printedCount, 2);
		assert.equal(flushRes.failedCount, 0);
		assert.equal(seenByAmount.get(140_001)?.timeZone, "Asia/Vladivostok");
		assert.ok(seenByAmount.get(140_001)?.qrString?.startsWith("t=20270101T0030&"));
		assert.equal(seenByAmount.get(140_002)?.timeZone, "Europe/Samara");
		assert.ok(seenByAmount.get(140_002)?.qrString?.startsWith("t=20261231T1830&"));

		// Restore Q_ENGINE_VLAD for test 6
		await withFixtureTenant(ORG_VLAD, async (tx) => {
			await tx
				.update(fiscalReceiptQueue)
				.set({ status: "pending_print", retryCount: 0 })
				.where(eq(fiscalReceiptQueue.id, Q_ENGINE_VLAD));
		});
	});

	it("5. mcpFiscalHandlers propagates clinic/branch timeZone across open_shift, print_receipt, close_z_report, and shtrih fiscal_sale", async (t) => {
		t.mock.timers.enable({ apis: ["Date"], now: VLAD_MIDNIGHT_UTC });
		const origOpen = LanKktDriverService.openShift.bind(LanKktDriverService);
		const origClose = LanKktDriverService.closeShift.bind(LanKktDriverService);
		const shiftSeen: Array<{ op: string; timeZone: string | undefined; qrString: string | undefined }> = [];
		t.mock.method(
			LanKktDriverService,
			"openShift",
			async (params?: KktShiftParams, config?: Partial<KktLanConfig>): Promise<KktShiftResult> => {
				const res = await origOpen(params, { ...config, model: "emulator" });
				shiftSeen.push({ op: "open_shift", timeZone: config?.timeZone, qrString: res.qrString });
				return res;
			},
		);
		t.mock.method(
			LanKktDriverService,
			"closeShift",
			async (params?: KktShiftParams, config?: Partial<KktLanConfig>): Promise<KktShiftResult> => {
				const res = await origClose(params, { ...config, model: "emulator" });
				shiftSeen.push({ op: "close_z_report", timeZone: config?.timeZone, qrString: res.qrString });
				return res;
			},
		);

		const vladCtx = {
			organizationId: ORG_VLAD,
			branchId: CLINIC_VLAD,
			patientId: PAT_VLAD,
			runtimeMode: "desktop_native" as const,
			allowLocalExecution: true,
		};
		const samaraBranchCtx = {
			organizationId: ORG_VLAD,
			branchId: CLINIC_VLAD_SAMARA_BRANCH,
			patientId: PAT_VLAD,
			runtimeMode: "desktop_native" as const,
			allowLocalExecution: true,
		};

		const openRes = await handleAtolCall("open_shift", {}, vladCtx);
		assert.equal(openRes?.success, true);
		assert.equal(shiftSeen[0]?.timeZone, "Asia/Vladivostok");

		// (a) Implicit DB taxation path (single TX supplies timeZone)
		const atolImplicitCalls: Array<{ timeZone: string | undefined; qrString: string | undefined }> = [];
		const atolImplicit = await handleAtolCall(
			"print_receipt",
			{
				totalKopecks: 150_000,
				paymentType: "card",
				items: [{ name: "Консультация", priceKopecks: 150_000, quantity: 1 }],
			},
			vladCtx,
			{
				printFiscalReceiptFn: async (receipt, cfg) => {
					const res = await printKktFiscalReceipt(receipt, { ...cfg, model: "emulator" });
					atolImplicitCalls.push({ timeZone: cfg?.timeZone, qrString: res.qrString });
					return res;
				},
			},
		);
		assert.equal(atolImplicit?.success, true);
		assert.equal(atolImplicitCalls[0]?.timeZone, "Asia/Vladivostok");
		assert.ok(atolImplicitCalls[0]?.qrString?.startsWith("t=20270101T0030&"));

		// (b) Explicit taxation + vatRate path (fallback resolver supplies timeZone)
		const atolExplicitCalls: Array<{ timeZone: string | undefined; qrString: string | undefined }> = [];
		const atolExplicit = await handleAtolCall(
			"print_receipt",
			{
				totalKopecks: 150_000,
				paymentType: "cash",
				taxationSystem: "usn_income",
				vatRate: "vat_none",
				items: [{ name: "Консультация", priceKopecks: 150_000, quantity: 1 }],
			},
			samaraBranchCtx,
			{
				printFiscalReceiptFn: async (receipt, cfg) => {
					const res = await printKktFiscalReceipt(receipt, { ...cfg, model: "emulator" });
					atolExplicitCalls.push({ timeZone: cfg?.timeZone, qrString: res.qrString });
					return res;
				},
			},
		);
		assert.equal(atolExplicit?.success, true);
		assert.equal(atolExplicitCalls[0]?.timeZone, "Europe/Samara");
		assert.ok(atolExplicitCalls[0]?.qrString?.startsWith("t=20261231T1830&"));

		// (c) Shtrih fiscal_sale passes BOTH model: "shtrikh_m_tcp" AND branch timeZone
		const shtrihCalls: Array<{ model: string | undefined; timeZone: string | undefined }> = [];
		const shtrihRes = await handleShtrihCall(
			"fiscal_sale",
			{ totalKopecks: 180_000 },
			samaraBranchCtx,
			{
				printFiscalReceiptFn: async (_receipt, cfg) => {
					shtrihCalls.push({ model: cfg?.model, timeZone: cfg?.timeZone });
					return makeOkPrintResult();
				},
			},
		);
		assert.equal(shtrihRes?.success, true);
		assert.deepEqual(shtrihCalls, [{ model: "shtrikh_m_tcp", timeZone: "Europe/Samara" }]);

		// (d) close_z_report across Samara midnight rollover (2026-12-31T20:30Z = 2027-01-01 00:30 Samara)
		t.mock.timers.setTime(SAMARA_MIDNIGHT_UTC.getTime());
		const closeRes = await handleAtolCall(
			"close_z_report",
			{},
			{
				organizationId: ORG_SAMARA,
				patientId: PAT_SAMARA,
				runtimeMode: "desktop_native" as const,
				allowLocalExecution: true,
			},
		);
		assert.equal(closeRes?.success, true);
		assert.equal(shiftSeen[1]?.timeZone, "Europe/Samara");
		assert.ok(shiftSeen[1]?.qrString?.startsWith("t=20270101T0030&"), shiftSeen[1]?.qrString);
	});

	it("6. shiftCloseHandler (POST /api/cashbox/shift/close), paymentSagaEngine auto-rotate, and FORCE RLS isolation", async (t) => {
		// Verify FORCE RLS cross-tenant isolation via non-superuser tester role
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_VLAD, selectTables: ["clinics", "payments", "fiscal_receipt_queue"] },
			async (tx) => {
				const seenClinics = await tx.select({ id: clinics.id }).from(clinics);
				assert.equal(seenClinics.length, 2);
				assert.equal(
					seenClinics.some((c) => c.id === CLINIC_SAMARA),
					false,
					"ORG_VLAD must not see ORG_SAMARA clinics under FORCE RLS",
				);
			},
		);

		t.mock.timers.enable({ apis: ["Date"], now: SAMARA_MIDNIGHT_UTC });
		const origClose = LanKktDriverService.closeShift.bind(LanKktDriverService);
		const closeSeen: Array<{ timeZone: string | undefined; qrString: string | undefined }> = [];
		t.mock.method(
			LanKktDriverService,
			"closeShift",
			async (params?: KktShiftParams, config?: Partial<KktLanConfig>): Promise<KktShiftResult> => {
				const res = await origClose(params, { ...config, model: "emulator" });
				closeSeen.push({ timeZone: config?.timeZone, qrString: res.qrString });
				return res;
			},
		);

		if (!app) assert.fail("Fastify test app was not initialized");
		const httpRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/shift/close",
			headers: { ...samaraHeaders, "idempotency-key": generateUuidV7() },
			payload: { countedCashRub: 1000 },
		});
		assert.equal(httpRes.statusCode, 200, httpRes.body);
		const parsedBody = z
			.object({
				zReportData: z
					.object({
						qrString: z.string().optional(),
					})
					.optional(),
			})
			.safeParse(httpRes.json());
		assert.equal(parsedBody.success, true, httpRes.body);
		assert.equal(closeSeen[0]?.timeZone, "Europe/Samara");
		assert.ok(closeSeen[0]?.qrString?.startsWith("t=20270101T0030&"), closeSeen[0]?.qrString);
		assert.ok(
			parsedBody.data.zReportData?.qrString?.startsWith("t=20270101T0030&"),
			parsedBody.data.zReportData?.qrString,
		);

		// paymentSagaEngine auto-rotate path (MINE-27) forwards clinicTimeZone to closeKktShift & retrySingleReceipt
		t.mock.timers.setTime(VLAD_MIDNIGHT_UTC.getTime());
		const origQr = Fiscal54FzService.generate54FzQrString.bind(Fiscal54FzService);
		const qrTimeZones: Array<string | null | undefined> = [];
		t.mock.method(
			Fiscal54FzService,
			"generate54FzQrString",
			(params: Parameters<typeof Fiscal54FzService.generate54FzQrString>[0]) => {
				qrTimeZones.push(params.timeZone);
				return origQr(params);
			},
		);
		const statusSeenTz: Array<string | undefined> = [];
		const sagaOut = await reconcilePaymentSaga(ORG_VLAD, SAGA_ENGINE_VLAD, {
			autoRotateExpiredShift: true,
			checkDeviceStatusFn: async (cfg) => {
				statusSeenTz.push(cfg?.timeZone);
				return {
					online: true,
					paperOk: true,
					coverClosed: true,
					fnPresent: true,
					fnFiscalized: true,
					shiftExceeded24h: true,
					modelName: "Emulator",
					fnSerial: "0000000000000001",
					kktSerialNumber: "",
					lastCheckAt: new Date().toISOString(),
					latencyMs: 1,
				};
			},
		});
		assert.equal(sagaOut.state, "COMPLETED");
		assert.deepEqual(statusSeenTz, ["Asia/Vladivostok"]);
		assert.deepEqual(qrTimeZones, ["Asia/Vladivostok", "Asia/Vladivostok"]);
	});
});
