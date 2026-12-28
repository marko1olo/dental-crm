import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { todayDateKeyInTimeZone } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	cashBoxShifts,
	cashBoxes,
	clinics,
	corporateServiceContracts,
	familyGroups,
	idempotencyKeys,
	organizations,
	patientAbonements,
	patientAbonementUsages,
	patients,
	payments,
	serviceCatalogItems,
	users,
} from "../../db/schema.js";
import { clearInMemoryIdempotencyCache } from "../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { registerBankStatementsRoutes } from "../../routes/bankStatements.js";
import { registerInstallationRoute } from "../../routes/clinicalImplants/installationRoute.js";
import { registerFamilyWalletOperationsRoutes } from "../../routes/family/familyWalletOperationsRoutes.js";
import { registerFamilyWalletRoutes } from "../../routes/family/familyWalletRoutes.js";
import { registerW18FiscalClearingRoutes } from "../../routes/finance/fiscalSagaClearingAcquiringRoutes.js";
import { registerLoyaltyAbonementRoutes } from "../../routes/loyaltyModules/abonementRoutes.js";
import { registerLoyaltyCertificateRoutes } from "../../routes/loyaltyModules/loyaltyCertificateRoutes.js";
import { registerPlanPriceFreezeRoutes } from "../../routes/odontogram/planPriceFreezeRoutes.js";
import { registerDmsAndCorporateRoutes } from "../../routes/v3b4/dmsAndCorporateRoutes.js";
import { registerFinancialArmorRoutes } from "../../routes/v3b6/financialArmorRoutes.js";
import { registerFraudAuditRoutes } from "../../routes/v3b6/fraudAuditRoutes.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `tenantMutationRollbackBatch2-${crypto.randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 10);
const OWNER_ID = fixtureUuid(NS, 20);
const DOCTOR_ID = fixtureUuid(NS, 21);
const SESSION_OWNER_ID = fixtureUuid(NS, 30);
const SESSION_DOCTOR_ID = fixtureUuid(NS, 31);
const PATIENT_ID = fixtureUuid(NS, 40);
const LATE_PATIENT_ID = fixtureUuid(NS, 41);
const MISSING_PLAN_ID = fixtureUuid(NS, 50);
const MISSING_CLINIC_ID = fixtureUuid(NS, 51);
const MISSING_FAMILY_ID = fixtureUuid(NS, 52);
const FAMILY_GROUP_ID = fixtureUuid(NS, 60);
const SERVICE_ID = fixtureUuid(NS, 61);
const CASHBOX_ID = fixtureUuid(NS, 70);
const SHIFT_ID = fixtureUuid(NS, 71);
const ABONEMENT_EXPIRED_ID = fixtureUuid(NS, 80);

function headers(token: string, idempotencyKey?: string): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		"content-type": "application/json",
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

async function countIdempotencyKeyRows(key: string): Promise<number> {
	return withTenantReadCtx(ORG_ID, async (tx) => {
		const rows = await tx
			.select({ id: idempotencyKeys.id })
			.from(idempotencyKeys)
			.where(
				and(
					eq(idempotencyKeys.clinicId, ORG_ID),
					eq(idempotencyKeys.key, key),
				),
			);
		return rows.length;
	});
}

describe("Batch 2 — defineTenantMutation spec.onHandlerError rollback & idempotency_keys hygiene (PG18)", () => {
	let app: FastifyInstance;
	let ownerToken = "";
	let doctorToken = "";

	before(async () => {
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_ID]);

		app = await createIdempotentTenantTestApp();
		await app.register(registerBankStatementsRoutes);
		registerW18FiscalClearingRoutes(app);
		registerFamilyWalletOperationsRoutes(app);
		registerFamilyWalletRoutes(app);
		await registerLoyaltyAbonementRoutes(app);
		await registerLoyaltyCertificateRoutes(app);
		registerPlanPriceFreezeRoutes(app);
		await registerDmsAndCorporateRoutes(app);
		await registerFinancialArmorRoutes(app);
		await registerFraudAuditRoutes(app);
		registerInstallationRoute(app);
		await app.ready();

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Тестовая клиника Rollback Batch 2",
				inn: "7701234567",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Основной",
				legalInn: "7701234567",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_ID,
					organizationId: ORG_ID,
					email: `owner-${ORG_ID.slice(0, 8)}@dente.local`,
					fullName: "Владелец Тестовый",
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					email: `doctor-${ORG_ID.slice(0, 8)}@dente.local`,
					fullName: "Доктор Тестовый",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
			]);
			await tx.insert(familyGroups).values({
				id: FAMILY_GROUP_ID,
				organizationId: ORG_ID,
				name: "Семья Тестовая",
				balance: "100000.00",
				balanceKopecks: 10_000_000n,
			});
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Основной",
				phone: "+79005550101",
				familyGroupId: FAMILY_GROUP_ID,
			});
			await tx.insert(serviceCatalogItems).values({
				id: SERVICE_ID,
				organizationId: ORG_ID,
				code: "A16.07.002",
				title: "Тестовая терапевтическая услуга",
				basePriceKopecks: 500_000n,
				priceKopecks: 500_000n,
				isActive: true,
			});
			await tx.insert(cashBoxes).values({
				id: CASHBOX_ID,
				organizationId: ORG_ID,
				name: "Касса основная",
				type: "main",
				isMain: true,
				isCashless: false,
				balanceKopecks: 500_000n,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_ID,
				organizationId: ORG_ID,
				cashBoxId: CASHBOX_ID,
				openedByUserId: OWNER_ID,
				status: "open",
				startBalanceKopecks: 500_000n,
			});
			await tx.insert(patientAbonements).values({
				id: ABONEMENT_EXPIRED_ID,
				organizationId: ORG_ID,
				sellingClinicId: CLINIC_ID,
				sellingLegalInn: "7701234567",
				patientId: PATIENT_ID,
				title: "Абонемент с истёкшим сроком",
				totalUnits: 3,
				remainingUnits: 3,
				purchasePriceKopecks: 300_000n,
				unitAllocatedKopecks: 100_000n,
				lastUnitAllocatedKopecks: 100_000n,
				listPricePerUnitKopecks: 120_000n,
				paymentMethod: "card",
				earnedBonusPoints: 0n,
				allowFamilyMembers: false,
				status: "active",
				expiresAt: new Date("2020-01-01T00:00:00.000Z"),
			});
		});

		ownerToken = (
			await issueStaffSession({
				sessionId: SESSION_OWNER_ID,
				organizationId: ORG_ID,
				user: { id: OWNER_ID, fullName: "Владелец Тестовый", role: "owner" },
			})
		).staffToken;
		doctorToken = (
			await issueStaffSession({
				sessionId: SESSION_DOCTOR_ID,
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Доктор Тестовый",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		await app.close();
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. POST /api/corporate-contracts rolls back INSERT corporate_service_contracts on step-2 PatientNotFound (404) and allows replay with same Idempotency-Key", async () => {
		const idemKey = crypto.randomUUID();
		const today = todayDateKeyInTimeZone("Europe/Moscow");
		const payload = {
			companyName: "ООО Тест Откат",
			companyInn: "7701234567",
			depositBalanceKopecks: 1_000_000,
			defaultEmployeeLimitKopecks: 500_000,
			defaultCopayCompanyBps: 7000,
			validFrom: today,
			validTo: "2028-12-31",
			isActive: true,
			members: [
				{
					patientId: LATE_PATIENT_ID,
					personalLimitKopecks: 300_000,
					isActive: true,
				},
			],
		};

		const failRes = await app.inject({
			method: "POST",
			url: "/api/corporate-contracts",
			headers: headers(ownerToken, idemKey),
			payload,
		});
		assert.equal(failRes.statusCode, 404, failRes.body);
		assert.equal(failRes.json().error, "PatientNotFound");

		const contractsAfterFail = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: corporateServiceContracts.id })
				.from(corporateServiceContracts)
				.where(eq(corporateServiceContracts.organizationId, ORG_ID)),
		);
		assert.equal(
			contractsAfterFail.length,
			0,
			"INSERT corporate_service_contracts MUST be rolled back when member patient validation fails",
		);
		assert.equal(await countIdempotencyKeyRows(idemKey), 0, "404 MUST NOT be cached in idempotency_keys");

		// Create the missing patient and retry with exact same Idempotency-Key
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(patients).values({
				id: LATE_PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Добавленный Позже",
				phone: "+79005550102",
			});
		});

		const retryRes = await app.inject({
			method: "POST",
			url: "/api/corporate-contracts",
			headers: headers(ownerToken, idemKey),
			payload,
		});
		assert.equal(retryRes.statusCode, 201, `Retry with same key must succeed, got ${retryRes.statusCode}: ${retryRes.body}`);
		const contractsAfterRetry = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: corporateServiceContracts.id })
				.from(corporateServiceContracts)
				.where(eq(corporateServiceContracts.organizationId, ORG_ID)),
		);
		assert.equal(contractsAfterRetry.length, 1);
	});

	it("2. POST /api/loyalty/abonements/:id/redeem rolls back UPDATE status='expired' on AbonementExpired (409) with 0 usages & 0 idempotency_keys and allows replay with same Idempotency-Key", async () => {
		const idemKey = crypto.randomUUID();
		const res = await app.inject({
			method: "POST",
			url: `/api/loyalty/abonements/${ABONEMENT_EXPIRED_ID}/redeem`,
			headers: headers(ownerToken, idemKey),
			payload: {
				redeemingClinicId: CLINIC_ID,
				doctorUserId: DOCTOR_ID,
				unitsToDeduct: 1,
			},
		});
		assert.equal(res.statusCode, 409, res.body);
		assert.equal(res.json().error, "AbonementExpired");

		const [abRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({
					status: patientAbonements.status,
					remainingUnits: patientAbonements.remainingUnits,
				})
				.from(patientAbonements)
				.where(eq(patientAbonements.id, ABONEMENT_EXPIRED_ID)),
		);
		assert.equal(
			abRow?.status,
			"active",
			"UPDATE patient_abonements SET status='expired' MUST be rolled back on 409 AbonementExpired",
		);
		assert.equal(abRow?.remainingUnits, 3);

		const usages = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: patientAbonementUsages.id })
				.from(patientAbonementUsages)
				.where(eq(patientAbonementUsages.abonementId, ABONEMENT_EXPIRED_ID)),
		);
		assert.equal(usages.length, 0);
		assert.equal(await countIdempotencyKeyRows(idemKey), 0, "409 MUST NOT be cached in idempotency_keys");

		// Extend validity and retry with the exact same Idempotency-Key -> must succeed cleanly
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.update(patientAbonements)
				.set({ expiresAt: new Date("2099-01-01T00:00:00.000Z") })
				.where(eq(patientAbonements.id, ABONEMENT_EXPIRED_ID));
		});

		const retryRes = await app.inject({
			method: "POST",
			url: `/api/loyalty/abonements/${ABONEMENT_EXPIRED_ID}/redeem`,
			headers: headers(ownerToken, idemKey),
			payload: {
				redeemingClinicId: CLINIC_ID,
				doctorUserId: DOCTOR_ID,
				unitsToDeduct: 1,
			},
		});
		assert.equal(retryRes.statusCode, 200, `Retry with same key must succeed, got ${retryRes.statusCode}: ${retryRes.body}`);

		const [abAfterRetry] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({
					status: patientAbonements.status,
					remainingUnits: patientAbonements.remainingUnits,
				})
				.from(patientAbonements)
				.where(eq(patientAbonements.id, ABONEMENT_EXPIRED_ID)),
		);
		assert.equal(abAfterRetry?.status, "active");
		assert.equal(abAfterRetry?.remainingUnits, 2);

		const usagesAfterRetry = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: patientAbonementUsages.id })
				.from(patientAbonementUsages)
				.where(eq(patientAbonementUsages.abonementId, ABONEMENT_EXPIRED_ID)),
		);
		assert.equal(usagesAfterRetry.length, 1);
	});

	it("3. planPriceFreezeRoutes keeps onTenantTxCommit=0 and idempotency_keys=0 on 404 errors", async () => {
		let wsBroadcastCount = 0;
		const origBroadcast = wsBroker.broadcastToOrganization.bind(wsBroker);
		wsBroker.broadcastToOrganization = (...args: Parameters<typeof origBroadcast>) => {
			wsBroadcastCount += 1;
			return origBroadcast(...args);
		};
		try {
			const freezeKey = crypto.randomUUID();
			const freezeRes = await app.inject({
				method: "POST",
				url: `/api/patients/${PATIENT_ID}/treatment-plans/${MISSING_PLAN_ID}/price-freeze`,
				headers: headers(doctorToken, freezeKey),
				payload: { policyKind: "standard_30_days" },
			});
			assert.equal(freezeRes.statusCode, 404, freezeRes.body);
			assert.equal(freezeRes.json().error, "PriceFreezeError");
			assert.equal(await countIdempotencyKeyRows(freezeKey), 0);

			const discountKey = crypto.randomUUID();
			const discountRes = await app.inject({
				method: "POST",
				url: `/api/patients/${PATIENT_ID}/treatment-plans/${MISSING_PLAN_ID}/discount-mode`,
				headers: headers(doctorToken, discountKey),
				payload: { discountMode: "none" },
			});
			assert.equal(discountRes.statusCode, 404, discountRes.body);
			assert.equal(discountRes.json().error, "DiscountModeError");
			assert.equal(await countIdempotencyKeyRows(discountKey), 0);

			assert.equal(wsBroadcastCount, 0, "onTenantTxCommit WS broadcast MUST NOT fire on rolled-back mutation");
		} finally {
			wsBroker.broadcastToOrganization = origBroadcast;
		}
	});

	it("4. Zero idempotency_keys caching on domain 400/404/422 errors across remaining Batch 2 routes", async () => {
		const bankKey = crypto.randomUUID();
		const bankRes = await app.inject({
			method: "POST",
			url: "/api/finance/bank-statements/upload",
			headers: headers(ownerToken, bankKey),
			payload: { content: "NOT_A_1C_STATEMENT" },
		});
		assert.equal(bankRes.statusCode, 400, bankRes.body);
		assert.equal(bankRes.json().error, "InvalidBankStatement");
		assert.equal(await countIdempotencyKeyRows(bankKey), 0);

		const clearingKey = crypto.randomUUID();
		const clearingRes = await app.inject({
			method: "POST",
			url: "/api/v1/finance/clearing/entries",
			headers: headers(ownerToken, clearingKey),
			payload: {
				fromClinicId: CLINIC_ID,
				toClinicId: CLINIC_ID,
				amountKopecks: "50000",
				kind: "cross_branch_treatment",
			},
		});
		assert.equal(clearingRes.statusCode, 422, clearingRes.body);
		assert.equal(clearingRes.json().error, "SAME_CLINIC_CLEARING");
		assert.equal(await countIdempotencyKeyRows(clearingKey), 0);

		const certKey = crypto.randomUUID();
		const certRes = await app.inject({
			method: "POST",
			url: "/api/loyalty/certificates/issue",
			headers: headers(ownerToken, certKey),
			payload: { nominalKopecks: 0, purchaserPatientId: PATIENT_ID },
		});
		assert.equal(certRes.statusCode, 400, certRes.body);
		assert.equal(await countIdempotencyKeyRows(certKey), 0);

		const acqKey = crypto.randomUUID();
		const acqRes = await app.inject({
			method: "POST",
			url: `/api/cashbox/shifts/${SHIFT_ID}/acquiring-reconcile`,
			headers: headers(ownerToken, acqKey),
			payload: {
				provider: "sberbank",
				terminalItems: [
					{
						rrn: "123456789012",
						grossAmountKopecks: 1000,
						transactedAt: "not-a-valid-date",
					},
				],
			},
		});
		assert.equal(acqRes.statusCode, 400, acqRes.body);
		assert.equal(acqRes.json().error, "InvalidAcquiringRegistryPayload");
		assert.equal(await countIdempotencyKeyRows(acqKey), 0);

		const fraudKey = crypto.randomUUID();
		const fraudRes = await app.inject({
			method: "POST",
			url: "/api/analytics/fraud-audit/scan",
			headers: headers(ownerToken, fraudKey),
			payload: { clinicId: MISSING_CLINIC_ID, lookbackDays: 7 },
		});
		assert.equal(fraudRes.statusCode, 404, fraudRes.body);
		assert.equal(fraudRes.json().error, "ClinicNotFound");
		assert.equal(await countIdempotencyKeyRows(fraudKey), 0);

		const implantKey = crypto.randomUUID();
		const implantRes = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/installations",
			headers: headers(doctorToken, implantKey),
			payload: {
				patientId: PATIENT_ID,
				toothNumberFdi: 36,
				implantDiameterMm: 4.0,
				implantLengthMm: 10.0,
				finalInsertionTorqueNcm: 35,
			},
		});
		assert.equal(implantRes.statusCode, 400, implantRes.body);
		assert.equal(implantRes.json().error, "ImplantInstallationValidationError");
		assert.equal(await countIdempotencyKeyRows(implantKey), 0);
	});

	it("5. Family wallet topup/pay roll back via onHandlerError without creating partial payments", async () => {
		const topupRes = await app.inject({
			method: "POST",
			url: "/api/finance/family/topup",
			headers: headers(ownerToken, crypto.randomUUID()),
			payload: {
				familyGroupId: MISSING_FAMILY_ID,
				patientId: PATIENT_ID,
				amountRub: 1000,
				method: "cash",
			},
		});
		assert.equal(topupRes.statusCode, 400, topupRes.body);
		assert.equal(topupRes.json().error, "TopupFailed");

		const payRes = await app.inject({
			method: "POST",
			url: "/api/finance/family/pay",
			headers: headers(ownerToken, crypto.randomUUID()),
			payload: {
				familyGroupId: FAMILY_GROUP_ID,
				patientId: PATIENT_ID,
				serviceId: SERVICE_ID,
				amountRub: 9000,
			},
		});
		assert.equal(payRes.statusCode, 400, payRes.body);
		assert.equal(payRes.json().error, "PaymentFailed");

		const paymentRows = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: payments.id })
				.from(payments)
				.where(eq(payments.organizationId, ORG_ID)),
		);
		assert.equal(paymentRows.length, 0);
	});
});
