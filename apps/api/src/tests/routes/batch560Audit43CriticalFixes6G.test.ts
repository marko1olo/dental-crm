/**
 * batch560Audit43CriticalFixes6G.test.ts
 * Real PG18 + FORCE RLS + Fastify + loopback TCP behavioral verification for Batch560 (Audit43-RO).
 * Zero `any`, zero `!`, zero source-grep, zero mocks on DB.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import net from "node:net";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { renderAnamnesisSectionHtml } from "../../../../../packages/shared/src/emr/recordPrint/recordAnamnesisHtml.js";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { endPool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	cashBoxes,
	chairs,
	clinicSettingsV2,
	clinics,
	communicationOutbox,
	communicationSettings,
	countryFiscalCodes,
	denteTelegramBotConfigs,
	familyGroups,
	fiscalReceiptQueue,
	organizations,
	patientCommunicationConsents,
	patientRelationships,
	patients,
	payments,
	serviceCatalogItems,
	treatmentItems,
	uisSmsChatQuotas,
	userInvitations,
	users,
	visits,
} from "../../db/schema.js";
import { registerBootstrapRoutes } from "../../routes/bootstrapRoutes.js";
import { registerFamilyGroupWriteRoutes } from "../../routes/family/familyGroupWriteRoutes.js";
import {
	bufferPendingFiscalReceipt,
	finalizeKktPrintAndBuffer,
	handleFiscalReceipt,
} from "../../routes/fiscal/receiptRoutes/receiptFiscalizeHandlers.js";
import { registerLanNetworkRoutes } from "../../routes/lanNetwork.js";
import { clearAutoJoinRateLimitsForTest, clearPairingNoncesForTest } from "../../routes/lanNetworkModules/lanPairingStoreAndRoutes.js";
import { registerOnboardingRoutes } from "../../routes/onboarding/index.js";
import { registerPhotoBridgeSessionRoutes } from "../../routes/photoBridgeModules/photoBridgeSessionRoutes.js";
import { registerSecretsVaultRoutes } from "../../routes/settingsV2/secretsVaultRoutes.js";
import { registerWorkstationsRoutes } from "../../routes/settingsV2/workstationsRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession, revokeStaffSession } from "../../security/staffSessionService.js";
import {
	processRow,
} from "../../services/communications/dispatch/dispatcherCore.js";
import { DEFAULT_COMMUNICATION_SETTINGS } from "../../services/communications/dispatch/types.js";
import { NdflTaxService } from "../../services/documents/ndflTaxService.js";
import { evaluateTelephonyGatewayStatus } from "../../services/telephony/gatewayModules/telephonyGatewayConfig.js";
import { LanKktDriverService } from "../../services/hardware/index.js";
import {
	encodeWindows1251,
	formatShtrikhMCommandPacket,
	MAX_SHTRIKH_DATA_BYTES,
	MAX_SHTRIKH_RX_BYTES,
	sendShtrikhCommand,
} from "../../services/hardware/kktModules/kktProtocolFraming.js";
import { FiscalReceiptFactory } from "../../services/kkt/FiscalReceiptFactory.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import {
	closeAllTenantTestApps,
	createIdempotentTenantTestApp,
} from "../support/tenantTestApp.js";

const NS = `batch560Audit43_${crypto.randomUUID().slice(0, 8)}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_ONB_V2 = fixtureUuid(NS, 3);
const ORG_ONB_V1 = fixtureUuid(NS, 4);
const ORG_ONB_DAY1 = fixtureUuid(NS, 5);
const CLINIC_A1 = fixtureUuid(NS, 10);
const CLINIC_A2 = fixtureUuid(NS, 11);
const CLINIC_B1 = fixtureUuid(NS, 12);
const CHAIR_A1 = fixtureUuid(NS, 20);
const CHAIR_A2 = fixtureUuid(NS, 21);
const CHAIR_B1 = fixtureUuid(NS, 22);
const OWNER_A = fixtureUuid(NS, 30);
const OWNER_ONB_V2 = fixtureUuid(NS, 31);
const OWNER_ONB_V1 = fixtureUuid(NS, 32);
const OWNER_ONB_DAY1 = fixtureUuid(NS, 33);
const FAM_ID = fixtureUuid(NS, 40);
const PAT_HEAD = fixtureUuid(NS, 41);
const PAT_ADULT = fixtureUuid(NS, 42);
const PAT_MINOR = fixtureUuid(NS, 43);
const PAT_REVOKED = fixtureUuid(NS, 44);
const PAT_PHOTO_A = fixtureUuid(NS, 45);
const PAT_PHOTO_B = fixtureUuid(NS, 46);
const PAT_NDFL = fixtureUuid(NS, 47);
const PAT_FAM2_HEAD = fixtureUuid(NS, 48);
const PAT_FAM2_CHILD = fixtureUuid(NS, 49);
const PAT_FAM2_ADULT = fixtureUuid(NS, 52);
const VISIT_B = fixtureUuid(NS, 50);
const VISIT_A = fixtureUuid(NS, 51);
const BOX_A_MAIN = fixtureUuid(NS, 60);
const SVC_A_NDFL = fixtureUuid(NS, 70);
const TEST_SECRET = "batch560-audit43-synthetic-secret-48chars-padded!";
const TEST_ENC_KEY = "batch560-vault-key-32bytes-exact";

function staffHeaders(
	clinicToken: string,
	staffToken: string,
	extra?: Record<string, string>,
	withJson = true,
): Record<string, string> {
	return {
		...(withJson ? { "content-type": "application/json" } : {}),
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		...extra,
	};
}

describe("Batch560 — Audit43-RO Critical/Major Security, Family, KKT, Dispatcher, Onboarding (6G PG18)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		CLINIC_ENCRYPTION_KEY: process.env.CLINIC_ENCRYPTION_KEY,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
	};

	let app: FastifyInstance;
	let clinicTokenA = "";
	let ownerTokenA = "";
	let ownerSessionIdA = "";
	let clinicTokenOnbV2 = "";
	let ownerTokenOnbV2 = "";
	let clinicTokenOnbV1 = "";
	let ownerTokenOnbV1 = "";
	let clinicTokenOnbDay1 = "";
	let ownerTokenOnbDay1 = "";
	const allOrgs = [ORG_A, ORG_B, ORG_ONB_V2, ORG_ONB_V1, ORG_ONB_DAY1];

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENC_KEY;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();
		clearPairingNoncesForTest();
		clearAutoJoinRateLimitsForTest();

		await purgeFixtureOrganizations(allOrgs);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Б560 A",
				inn: "7701234567",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values([
				{ id: CLINIC_A1, organizationId: ORG_A, name: "Филиал A1", timezone: "Europe/Moscow" },
				{ id: CLINIC_A2, organizationId: ORG_A, name: "Филиал A2", timezone: "Europe/Moscow" },
			]);
			await tx.insert(chairs).values([
				{ id: CHAIR_A1, organizationId: ORG_A, clinicId: CLINIC_A1, name: "Кресло A1", isActive: true },
				{ id: CHAIR_A2, organizationId: ORG_A, clinicId: CLINIC_A2, name: "Кресло A2", isActive: true },
			]);
			await tx.insert(cashBoxes).values({
				id: BOX_A_MAIN,
				organizationId: ORG_A,
				name: "Основная Б560",
				type: "main",
				isMain: true,
				isCashless: false,
				balanceKopecks: 0n,
				kkmActive: true,
			});
			await tx.insert(users).values({
				id: OWNER_A,
				organizationId: ORG_A,
				fullName: "Владелец Б560 A",
				email: "owner-b560-a@test.local",
				role: "owner",
				isActive: true,
				isMedicalWorker: true,
			});
			await tx.insert(familyGroups).values({
				id: FAM_ID,
				organizationId: ORG_A,
				name: "Семья Б560",
				headPatientId: PAT_HEAD,
				primaryPatientId: PAT_HEAD,
				balance: "0.00",
				balanceKopecks: 0n,
			});
			await tx.insert(patients).values([
				{
					id: PAT_HEAD,
					organizationId: ORG_A,
					fullName: "Глава Б560",
					phone: "+79005600001",
					birthDate: "1980-01-01",
					familyGroupId: FAM_ID,
					createdAt: new Date("2025-01-01T00:00:00Z"),
				},
				{
					id: PAT_ADULT,
					organizationId: ORG_A,
					fullName: "Взрослый Б560",
					phone: "+79005600002",
					birthDate: "1985-05-05",
					familyGroupId: FAM_ID,
					createdAt: new Date("2025-01-02T00:00:00Z"),
				},
				{
					id: PAT_MINOR,
					organizationId: ORG_A,
					fullName: "Ребёнок Б560",
					phone: "+79005600003",
					birthDate: "2018-06-15",
					familyGroupId: FAM_ID,
					createdAt: new Date("2025-01-03T00:00:00Z"),
				},
				{
					id: PAT_REVOKED,
					organizationId: ORG_A,
					fullName: "Запрещённый Б560",
					phone: "+79005600004",
					birthDate: "1990-02-02",
					familyGroupId: FAM_ID,
					createdAt: new Date("2025-01-04T00:00:00Z"),
				},
				{
					id: PAT_PHOTO_A,
					organizationId: ORG_A,
					fullName: "Фото Пациент A",
					phone: "+79005600005",
				},
				{
					id: PAT_PHOTO_B,
					organizationId: ORG_A,
					fullName: "Фото Пациент B",
					phone: "+79005600006",
				},
				{
					id: PAT_NDFL,
					organizationId: ORG_A,
					fullName: "Налоговый Пациент Б560",
					phone: "+79005600007",
				},
				{
					id: PAT_FAM2_HEAD,
					organizationId: ORG_A,
					fullName: "Новая Глава Б560",
					phone: "+79005600008",
					birthDate: "1982-03-03",
				},
				{
					id: PAT_FAM2_CHILD,
					organizationId: ORG_A,
					fullName: "Новый Ребёнок Б560",
					phone: "+79005600009",
					birthDate: "2019-07-07",
				},
				{
					id: PAT_FAM2_ADULT,
					organizationId: ORG_A,
					fullName: "Новый Взрослый Б560",
					phone: "+79005600010",
					birthDate: "1984-04-04",
				},
			]);
			await tx.insert(patientRelationships).values([
				{
					organizationId: ORG_A,
					patientId: PAT_HEAD,
					relatedPatientId: PAT_ADULT,
					relationshipType: "spouse",
					canSpendFamilyWallet: true,
				},
				{
					organizationId: ORG_A,
					patientId: PAT_HEAD,
					relatedPatientId: PAT_MINOR,
					relationshipType: "child",
					canSpendFamilyWallet: false,
				},
				{
					organizationId: ORG_A,
					patientId: PAT_ADULT,
					relatedPatientId: PAT_REVOKED,
					relationshipType: "sibling",
					canSpendFamilyWallet: false,
				},
			]);
			await tx.insert(visits).values([
				{
					id: VISIT_A,
					organizationId: ORG_A,
					patientId: PAT_PHOTO_A,
					status: "draft",
				},
				{
					id: VISIT_B,
					organizationId: ORG_A,
					patientId: PAT_PHOTO_B,
					status: "draft",
				},
			]);
			await tx.insert(serviceCatalogItems).values({
				id: SVC_A_NDFL,
				organizationId: ORG_A,
				code: "B560.IMPL.01",
				title: "Обычная услуга Б560",
				priceKopecks: 200_000n,
				basePriceKopecks: 200_000n,
			});
			await tx.insert(countryFiscalCodes).values({
				organizationId: ORG_A,
				serviceCatalogItemId: SVC_A_NDFL,
				countryCode: "RU",
				fiscalCode: "B560.IMPL.01",
				taxDeductionCode: "2",
			});
			await tx.insert(payments).values({
				organizationId: ORG_A,
				patientId: PAT_NDFL,
				amountKopecks: 200_000n,
				method: "card",
				status: "paid",
				paidAt: new Date("2026-06-15T10:00:00Z"),
				note: "Оплата услуги",
				fiscalReceipt: {
					items: [{ name: "Обычная услуга Б560", code804n: "B560.IMPL.01", amountKopecks: 200_000 }],
				},
			});
			await tx.insert(treatmentItems).values({
				organizationId: ORG_A,
				patientId: PAT_NDFL,
				serviceId: SVC_A_NDFL,
				title: "Обычная услуга Б560",
				quantity: "1.00",
				priceKopecks: 350_000n,
				unitPriceKopecks: 350_000n,
				discountKopecks: 0n,
				status: "completed",
			});
			await tx.insert(denteTelegramBotConfigs).values({
				organizationId: ORG_A,
				botConfigId: "default",
				mode: "disabled",
				isActive: false,
			});
			await tx.insert(communicationSettings).values({
				organizationId: ORG_A,
				timezone: "Europe/Moscow",
				channelFallbackJson: JSON.stringify(["telegram", "sms", "telegram"]),
			});
			await tx.insert(patientCommunicationConsents).values([
				{
					organizationId: ORG_A,
					patientId: PAT_PHOTO_A,
					channel: "telegram",
					scope: "service",
					state: "granted",
					source: "test_fixture",
				},
				{
					organizationId: ORG_A,
					patientId: PAT_PHOTO_A,
					channel: "sms",
					scope: "service",
					state: "granted",
					source: "test_fixture",
				},
			]);
			await tx.insert(clinicSettingsV2).values({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				settingKey: "integrations.telephony.provider",
				valueJson: "mango",
			});
			await tx.insert(uisSmsChatQuotas).values({
				organizationId: ORG_A,
				monthYear: "2026-10-06",
				smsSentCount: 0,
				smsQuotaLimit: 50,
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Чужая Клиника Б560 B",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B1,
				organizationId: ORG_B,
				name: "Чужой Филиал B1",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: CHAIR_B1,
				organizationId: ORG_B,
				clinicId: CLINIC_B1,
				name: "Чужое Кресло B1",
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_ONB_V2, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ONB_V2,
				name: "Онбординг V2 Б560",
				clinicMode: "one_chair",
				workspaceFeatureFlags: {
					onboardingCompleted: true,
					hasDentalLab: false,
					hasMarketingModule: false,
				},
			});
			await tx.insert(users).values({
				id: OWNER_ONB_V2,
				organizationId: ORG_ONB_V2,
				fullName: "Владелец OnbV2",
				role: "owner",
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_ONB_V1, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ONB_V1,
				name: "Онбординг V1 Б560",
				clinicMode: "small_clinic",
				clinicSchedule: {
					workdayStart: "08:30",
					workdayEnd: "19:30",
					workingDays: [1, 2, 3, 4, 5, 6],
					appointmentBufferMinutes: 10,
				},
				workspaceFeatureFlags: {
					onboardingCompleted: true,
					hasDentalLab: false,
					hasPayrollModule: false,
				},
			});
			await tx.insert(users).values({
				id: OWNER_ONB_V1,
				organizationId: ORG_ONB_V1,
				fullName: "Владелец OnbV1",
				role: "owner",
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_ONB_DAY1, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ONB_DAY1,
				name: "Онбординг День 1 Б560",
				clinicMode: "solo_doctor",
				workspaceFeatureFlags: {
					onboardingCompleted: false,
					hasMultipleChairs: false,
					hasAssistants: false,
					hasDentalLab: false,
					hasPayrollModule: false,
					hasMarketingModule: false,
					hasAnalyticsModule: false,
					hasInventoryModule: false,
				},
			});
			await tx.insert(users).values({
				id: OWNER_ONB_DAY1,
				organizationId: ORG_ONB_DAY1,
				fullName: "Владелец OnbDay1",
				role: "owner",
				isActive: true,
			});
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A, role: "clinic" }, secret, 3600);
		clinicTokenOnbV2 = signToken({ organizationId: ORG_ONB_V2, role: "clinic" }, secret, 3600);
		clinicTokenOnbV1 = signToken({ organizationId: ORG_ONB_V1, role: "clinic" }, secret, 3600);
		clinicTokenOnbDay1 = signToken({ organizationId: ORG_ONB_DAY1, role: "clinic" }, secret, 3600);

		const sessionA = await issueStaffSession({
			organizationId: ORG_A,
			user: { id: OWNER_A, fullName: "Владелец Б560 A", role: "owner", isMedicalWorker: true },
		});
		ownerTokenA = sessionA.staffToken;
		ownerSessionIdA = sessionA.sessionId;

		ownerTokenOnbV2 = (
			await issueStaffSession({
				organizationId: ORG_ONB_V2,
				user: { id: OWNER_ONB_V2, fullName: "Владелец OnbV2", role: "owner" },
			})
		).staffToken;
		ownerTokenOnbV1 = (
			await issueStaffSession({
				organizationId: ORG_ONB_V1,
				user: { id: OWNER_ONB_V1, fullName: "Владелец OnbV1", role: "owner" },
			})
		).staffToken;
		ownerTokenOnbDay1 = (
			await issueStaffSession({
				organizationId: ORG_ONB_DAY1,
				user: { id: OWNER_ONB_DAY1, fullName: "Владелец OnbDay1", role: "owner" },
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		registerFamilyGroupWriteRoutes(app);
		registerPhotoBridgeSessionRoutes(app);
		registerWorkstationsRoutes(app);
		registerBootstrapRoutes(app);
		registerSecretsVaultRoutes(app);
		await registerLanNetworkRoutes(app);
		await registerOnboardingRoutes(app);
		app.post("/api/fiscal/receipts", handleFiscalReceipt);
		await app.ready();
	});

	after(async () => {
		clearPairingNoncesForTest();
		clearAutoJoinRateLimitsForTest();
		invalidateStaffSessionCache();
		await closeAllTenantTestApps();
		await purgeFixtureOrganizations(allOrgs);
		process.env.NODE_ENV = savedEnv.NODE_ENV;
		process.env.AUTH_TOKEN_SECRET = savedEnv.AUTH_TOKEN_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = savedEnv.CLINIC_ENCRYPTION_KEY;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = savedEnv.DENTE_DEV_ALLOW_HEADER_ORG;
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = savedEnv.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		resetAuthSecretCacheForTests();
		await endPool();
	});

	it("1. ROT-AUDIT43-02: deleting family head does NOT auto-grant canSpendFamilyWallet=true to minor or revoked sibling", async () => {
		const res = await app.inject({
			method: "DELETE",
			url: `/api/finance/family/${FAM_ID}/members/${PAT_HEAD}`,
			headers: staffHeaders(clinicTokenA, ownerTokenA, { "idempotency-key": generateUuidV7() }, false),
		});
		assert.equal(res.statusCode, 200, res.body);

		const [famAfter] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ headPatientId: familyGroups.headPatientId })
				.from(familyGroups)
				.where(and(eq(familyGroups.id, FAM_ID), eq(familyGroups.organizationId, ORG_A)))
				.limit(1),
		);
		assert.equal(famAfter?.headPatientId, PAT_ADULT);

		const rels = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(patientRelationships)
				.where(eq(patientRelationships.organizationId, ORG_A)),
		);
		const adultMinorRel = rels.find(
			(r) =>
				(r.patientId === PAT_ADULT && r.relatedPatientId === PAT_MINOR) ||
				(r.patientId === PAT_MINOR && r.relatedPatientId === PAT_ADULT),
		);
		assert.equal(
			adultMinorRel?.canSpendFamilyWallet ?? false,
			false,
			"Minor MUST NOT receive auto-granted canSpendFamilyWallet=true on head reassignment",
		);
		const adultRevokedRel = rels.find(
			(r) =>
				(r.patientId === PAT_ADULT && r.relatedPatientId === PAT_REVOKED) ||
				(r.patientId === PAT_REVOKED && r.relatedPatientId === PAT_ADULT),
		);
		assert.equal(
			adultRevokedRel?.canSpendFamilyWallet,
			false,
			"Previously revoked member MUST stay canSpendFamilyWallet=false on head reassignment",
		);

		// Creating a new family group must NOT auto-grant canSpendFamilyWallet=true
		const createRes = await app.inject({
			method: "POST",
			url: "/api/finance/family",
			headers: staffHeaders(clinicTokenA, ownerTokenA, { "idempotency-key": generateUuidV7() }),
			payload: {
				name: "Семья 2 Б560",
				headPatientId: PAT_FAM2_HEAD,
				memberPatientIds: [PAT_FAM2_CHILD, PAT_FAM2_ADULT],
			},
		});
		assert.equal(createRes.statusCode, 200, createRes.body);
		const fam2Id = createRes.json<{ id: string }>().id;

		const fam2RelsBefore = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, ORG_A),
						eq(patientRelationships.patientId, PAT_FAM2_HEAD),
					),
				),
		);
		assert.equal(
			fam2RelsBefore.find((r) => r.relatedPatientId === PAT_FAM2_CHILD)?.canSpendFamilyWallet,
			false,
			"Child MUST NOT receive auto-granted canSpendFamilyWallet=true on family create",
		);
		assert.equal(
			fam2RelsBefore.find((r) => r.relatedPatientId === PAT_FAM2_ADULT)?.canSpendFamilyWallet,
			false,
			"Adult member MUST default to canSpendFamilyWallet=false on family create",
		);

		// Explicitly allow adult, then rename family group — existing flags must be preserved!
		await withTenantWriteCtx(ORG_A, (tx) =>
			tx
				.update(patientRelationships)
				.set({ canSpendFamilyWallet: true })
				.where(
					and(
						eq(patientRelationships.organizationId, ORG_A),
						eq(patientRelationships.patientId, PAT_FAM2_HEAD),
						eq(patientRelationships.relatedPatientId, PAT_FAM2_ADULT),
					),
				),
		);
		const renameRes = await app.inject({
			method: "PUT",
			url: `/api/finance/family/${fam2Id}`,
			headers: staffHeaders(clinicTokenA, ownerTokenA, { "idempotency-key": generateUuidV7() }),
			payload: { name: "Семья 2 Обновлена" },
		});
		assert.equal(renameRes.statusCode, 200, renameRes.body);

		const fam2RelsAfter = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, ORG_A),
						eq(patientRelationships.patientId, PAT_FAM2_HEAD),
					),
				),
		);
		assert.equal(
			fam2RelsAfter.find((r) => r.relatedPatientId === PAT_FAM2_CHILD)?.canSpendFamilyWallet,
			false,
			"Renaming family MUST NOT auto-grant canSpendFamilyWallet=true to child",
		);
		assert.equal(
			fam2RelsAfter.find((r) => r.relatedPatientId === PAT_FAM2_ADULT)?.canSpendFamilyWallet,
			true,
			"Renaming family MUST preserve explicit canSpendFamilyWallet=true for adult",
		);
	});

	it("2. ROT-AUDIT43-01: photoBridge rejects mismatched visitId, workstations verify clinicId/chairId ownership, bootstrap hides org.inn on clinic_token", async () => {
		const wrongVisitRes = await app.inject({
			method: "POST",
			url: "/api/photo-bridge/session",
			headers: staffHeaders(clinicTokenA, ownerTokenA, { "idempotency-key": generateUuidV7() }),
			payload: { patientId: PAT_PHOTO_A, visitId: VISIT_B, presetId: "orthodontic" },
		});
		assert.equal(wrongVisitRes.statusCode, 404, wrongVisitRes.body);
		assert.equal(wrongVisitRes.json<{ error: string }>().error, "VisitNotFound");

		const okVisitRes = await app.inject({
			method: "POST",
			url: "/api/photo-bridge/session",
			headers: staffHeaders(clinicTokenA, ownerTokenA, { "idempotency-key": generateUuidV7() }),
			payload: { patientId: PAT_PHOTO_A, visitId: VISIT_A, presetId: "orthodontic" },
		});
		assert.equal(okVisitRes.statusCode, 201, okVisitRes.body);

		const foreignClinicWs = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: staffHeaders(clinicTokenA, ownerTokenA, { "idempotency-key": generateUuidV7() }),
			payload: {
				deviceFingerprint: "fp-b560-foreign-clinic",
				displayName: "Станция",
				platform: "web_desktop",
				clinicId: CLINIC_B1,
			},
		});
		assert.equal(foreignClinicWs.statusCode, 403, foreignClinicWs.body);

		const foreignChairWs = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: staffHeaders(clinicTokenA, ownerTokenA, { "idempotency-key": generateUuidV7() }),
			payload: {
				deviceFingerprint: "fp-b560-foreign-chair",
				displayName: "Станция",
				platform: "web_desktop",
				chairId: CHAIR_B1,
			},
		});
		assert.equal(foreignChairWs.statusCode, 403, foreignChairWs.body);

		const mismatchedChairWs = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: staffHeaders(clinicTokenA, ownerTokenA, { "idempotency-key": generateUuidV7() }),
			payload: {
				deviceFingerprint: "fp-b560-mismatch",
				displayName: "Станция",
				platform: "web_desktop",
				clinicId: CLINIC_A1,
				chairId: CHAIR_A2,
			},
		});
		assert.equal(mismatchedChairWs.statusCode, 400, mismatchedChairWs.body);

		const okWs = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: staffHeaders(clinicTokenA, ownerTokenA, { "idempotency-key": generateUuidV7() }),
			payload: {
				deviceFingerprint: "fp-b560-valid",
				displayName: "Станция OK",
				platform: "web_desktop",
				clinicId: CLINIC_A1,
				chairId: CHAIR_A1,
			},
		});
		assert.equal(okWs.statusCode, 200, okWs.body);

		const bootBare = await app.inject({
			method: "GET",
			url: "/api/bootstrap",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA },
		});
		assert.equal(bootBare.statusCode, 200, bootBare.body);
		assert.equal(bootBare.json<{ organization: { inn: string | null } }>().organization.inn, null);

		const bootStaff = await app.inject({
			method: "GET",
			url: "/api/bootstrap",
			headers: staffHeaders(clinicTokenA, ownerTokenA),
		});
		assert.equal(bootStaff.statusCode, 200, bootStaff.body);
		assert.equal(
			bootStaff.json<{ organization: { inn: string | null } }>().organization.inn,
			"7701234567",
		);
	});

	it("3. ROT-AUDIT43-01 LAN: lan-info mints nothing, pair/verify creates isolated sessionId, discover & standby heartbeat deny bare clinic_token", async () => {
		const lanInfoRes = await app.inject({
			method: "GET",
			url: "/api/network/lan-info",
			headers: staffHeaders(clinicTokenA, ownerTokenA),
		});
		assert.equal(lanInfoRes.statusCode, 200);
		assert.equal(lanInfoRes.json<{ pairingToken: string | null }>().pairingToken, null);
		assert.equal(lanInfoRes.json<{ pairingPin: string | null }>().pairingPin, null);

		const bareDiscover = await app.inject({
			method: "POST",
			url: "/api/network/lan-mesh/discover",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, "idempotency-key": generateUuidV7() },
		});
		assert.equal(bareDiscover.statusCode, 401);

		const bareStandbyHb = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/heartbeat",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA },
			payload: { nodeId: "standby-1", fencingEpoch: 1, lastSyncedSeqId: 0 },
		});
		assert.equal(bareStandbyHb.statusCode, 401);

		const genRes = await app.inject({
			method: "POST",
			url: "/api/network/pair/generate",
			headers: staffHeaders(clinicTokenA, ownerTokenA, { "idempotency-key": generateUuidV7() }),
			payload: { role: "doctor", staffUserId: OWNER_A },
		});
		assert.equal(genRes.statusCode, 200, genRes.body);
		const gen = genRes.json<{ pairingToken: string; pairingPin: string }>();

		const verifyRes = await app.inject({
			method: "POST",
			url: "/api/network/pair/verify",
			headers: { "content-type": "application/json", "idempotency-key": generateUuidV7() },
			payload: { token: gen.pairingToken, pin: gen.pairingPin, deviceName: "Tablet B560" },
		});
		assert.equal(verifyRes.statusCode, 200, verifyRes.body);
		const paired = verifyRes.json<{ staffToken: string }>();
		const payloadSegment = paired.staffToken.split(".")[0] ?? "";
		const decoded = JSON.parse(
			Buffer.from(payloadSegment, "base64url").toString("utf8"),
		) as { sessionId?: string };
		assert.ok(decoded.sessionId);
		assert.notEqual(decoded.sessionId, ownerSessionIdA, "Tablet sessionId MUST NOT reuse desktop sessionId");

		// Prove tablet staffToken passes verifyActiveStaffSession concurrently with desktop session
		const tabletLanInfo = await app.inject({
			method: "GET",
			url: "/api/network/lan-info",
			headers: staffHeaders(clinicTokenA, paired.staffToken),
		});
		assert.equal(tabletLanInfo.statusCode, 200, tabletLanInfo.body);

		await revokeStaffSession({
			organizationId: ORG_A,
			userId: OWNER_A,
			sessionId: decoded.sessionId,
			token: paired.staffToken,
			reason: "cleanup",
		});
	});

	it("4. ROT-AUDIT43-09: onboardingV2 hashes inviteToken, keeps one_chair and custom flags; onboarding v1 preserves custom schedule/flags", async () => {
		const resV2 = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: staffHeaders(clinicTokenOnbV2, ownerTokenOnbV2, { "idempotency-key": generateUuidV7() }),
			payload: {
				profile: { name: "Онбординг V2 Б560", timezone: "Europe/Moscow" },
				mode: "one_chair",
				chairs: [{ name: "Кабинет 1" }],
				staff: [{ fullName: "Новый Доктор Б560", role: "doctor", email: "newdoc-b560@test.local" }],
			},
		});
		assert.equal(resV2.statusCode, 200, resV2.body);
		const bodyV2 = resV2.json<{
			mode: string;
			pendingInvites?: Array<{ email: string; role: string; inviteLink: string; expiresAt: string }>;
		}>();
		assert.equal(bodyV2.mode, "one_chair");
		const createdInvite = bodyV2.pendingInvites?.find((i) => i.email === "newdoc-b560@test.local");
		assert.ok(createdInvite, "onboardingV2/complete must return pendingInvites with usable inviteLink");
		const rawTokenMatch = /[?&]token=([0-9a-f-]{36})$/i.exec(createdInvite.inviteLink);
		assert.ok(rawTokenMatch?.[1], "inviteLink must contain raw UUID invite token");
		const expectedHash = crypto.createHash("sha256").update(rawTokenMatch[1], "utf8").digest("hex");

		const [inviteRow] = await withTenantReadCtx(ORG_ONB_V2, (tx) =>
			tx
				.select({ inviteToken: userInvitations.inviteToken })
				.from(userInvitations)
				.where(
					and(
						eq(userInvitations.organizationId, ORG_ONB_V2),
						eq(userInvitations.email, "newdoc-b560@test.local"),
					),
				)
				.limit(1),
		);
		assert.ok(inviteRow?.inviteToken);
		assert.match(inviteRow.inviteToken, /^[0-9a-f]{64}$/, "inviteToken MUST be SHA-256 hex, not plaintext UUID");
		assert.equal(inviteRow.inviteToken, expectedHash, "Stored hash MUST match returned pendingInvites token");

		const [orgV2] = await withTenantReadCtx(ORG_ONB_V2, (tx) =>
			tx
				.select({ clinicMode: organizations.clinicMode, flags: organizations.workspaceFeatureFlags })
				.from(organizations)
				.where(eq(organizations.id, ORG_ONB_V2))
				.limit(1),
		);
		assert.equal(orgV2?.clinicMode, "one_chair");
		const flagsV2 =
			orgV2?.flags && typeof orgV2.flags === "object" && !Array.isArray(orgV2.flags)
				? (orgV2.flags as Record<string, unknown>)
				: {};
		assert.equal(flagsV2.hasDentalLab, false, "Existing false flag must NOT be overwritten");

		const resV1 = await app.inject({
			method: "POST",
			url: "/api/onboarding/complete",
			headers: staffHeaders(clinicTokenOnbV1, ownerTokenOnbV1, { "idempotency-key": generateUuidV7() }),
			payload: {
				preset: "small_clinic",
				schedule: { defaultVisitMinutes: 45 },
			},
		});
		assert.equal(resV1.statusCode, 200, resV1.body);

		const [orgV1] = await withTenantReadCtx(ORG_ONB_V1, (tx) =>
			tx
				.select({ schedule: organizations.clinicSchedule, flags: organizations.workspaceFeatureFlags })
				.from(organizations)
				.where(eq(organizations.id, ORG_ONB_V1))
				.limit(1),
		);
		const schedV1 =
			orgV1?.schedule && typeof orgV1.schedule === "object" && !Array.isArray(orgV1.schedule)
				? (orgV1.schedule as Record<string, unknown>)
				: {};
		assert.equal(schedV1.workdayStart, "08:30");
		assert.equal(schedV1.workdayEnd, "19:30");
		assert.deepEqual(schedV1.workingDays, [1, 2, 3, 4, 5, 6]);
		const flagsV1 =
			orgV1?.flags && typeof orgV1.flags === "object" && !Array.isArray(orgV1.flags)
				? (orgV1.flags as Record<string, unknown>)
				: {};
		assert.equal(flagsV1.hasDentalLab, false);
		assert.equal(flagsV1.hasPayrollModule, false);

		// Day 1 (onboardingCompleted !== true): prefilled false flags MUST NOT block computing flags from mode + chairs.length
		const resDay1 = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: staffHeaders(clinicTokenOnbDay1, ownerTokenOnbDay1, { "idempotency-key": generateUuidV7() }),
			payload: {
				profile: { name: "Клиника День 1 Б560", timezone: "Europe/Moscow" },
				mode: "clinic",
				chairs: [
					{ name: "Кресло 1" },
					{ name: "Кресло 2" },
					{ name: "Кресло 3" },
					{ name: "Кресло 4" },
				],
			},
		});
		assert.equal(resDay1.statusCode, 200, resDay1.body);
		const [orgDay1] = await withTenantReadCtx(ORG_ONB_DAY1, (tx) =>
			tx
				.select({ flags: organizations.workspaceFeatureFlags })
				.from(organizations)
				.where(eq(organizations.id, ORG_ONB_DAY1))
				.limit(1),
		);
		const flagsDay1 =
			orgDay1?.flags && typeof orgDay1.flags === "object" && !Array.isArray(orgDay1.flags)
				? (orgDay1.flags as Record<string, unknown>)
				: {};
		assert.equal(flagsDay1.onboardingCompleted, true);
		assert.equal(flagsDay1.hasMultipleChairs, true, "Day 1 with 4 chairs must enable hasMultipleChairs");
		assert.equal(flagsDay1.hasAssistants, true, "Day 1 clinic mode must enable hasAssistants");
		assert.equal(flagsDay1.hasDentalLab, true, "Day 1 clinic mode must enable hasDentalLab");
		assert.equal(flagsDay1.hasPayrollModule, true, "Day 1 clinic mode must enable hasPayrollModule");
		assert.equal(flagsDay1.hasMarketingModule, true, "Day 1 clinic mode must enable hasMarketingModule");
		assert.equal(flagsDay1.hasAnalyticsModule, true, "Day 1 clinic mode must enable hasAnalyticsModule");
		assert.equal(flagsDay1.hasInventoryModule, true, "Day 1 clinic mode must enable hasInventoryModule");
	});

	it("5. ROT-AUDIT43-05: receiptKktSender persists externalRequestId, retryCount=0 + offlineAttempts=1 + nextRetryAt; Phase 2 throw is caught", async () => {
		const mutId = `b560-kkt-${generateUuidV7()}`;
		const payload = {
			operationType: "income" as const,
			taxationSystem: "usn_income" as const,
			cashierName: "Кассир Б560",
			customerContact: "test@example.invalid",
			items: [
				{
					name: "Консультация",
					priceKopecks: 150_000,
					quantity: 1,
					amountKopecks: 150_000,
					paymentSubject: "service" as const,
					paymentMethod: "full_payment" as const,
					vatRate: "vat_none" as const,
				},
			],
			cashKopecks: 150_000,
			electronicCardKopecks: 0,
			sbpKopecks: 0,
			prepaidKopecks: 0,
			creditKopecks: 0,
			totalKopecks: 150_000,
			clientMutationId: mutId,
			cashBoxId: BOX_A_MAIN,
		};
		const compiled = FiscalReceiptFactory.buildFfd12Receipt(payload);

		const queued = await withTenantWriteCtx(ORG_A, (tx) =>
			bufferPendingFiscalReceipt(tx, ORG_A, payload, compiled),
		);
		assert.ok(queued.externalRequestId, "Phase 1 must persist externalRequestId");

		await withTenantWriteCtx(ORG_A, (tx) =>
			finalizeKktPrintAndBuffer(
				tx,
				ORG_A,
				queued.id,
				payload,
				compiled,
				{
					status: "hardware_offline",
					errorMessage: "KKT unreachable",
				},
				{ timeZone: "Europe/Moscow" },
			),
		);

		const [afterOffline] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(fiscalReceiptQueue)
				.where(and(eq(fiscalReceiptQueue.id, queued.id), eq(fiscalReceiptQueue.organizationId, ORG_A)))
				.limit(1),
		);
		assert.equal(afterOffline?.retryCount, 0, "Primary offline receipt MUST keep retryCount=0");
		const offlinePayload = afterOffline?.payloadJson as Record<string, unknown>;
		assert.equal(offlinePayload.offlineAttempts, 1);
		assert.equal(typeof offlinePayload.nextRetryAt, "string");
		assert.ok(Date.parse(String(offlinePayload.nextRetryAt)) > Date.now());

		// Phase 2 throw in handleFiscalReceipt must transition to hardware_offline instead of pending_print
		const origPrint = LanKktDriverService.printFiscalReceipt;
		let receivedExternalRequestId: string | undefined;
		LanKktDriverService.printFiscalReceipt = async (_rec, cfg) => {
			receivedExternalRequestId = cfg?.externalRequestId;
			throw new Error("Simulated ATOL socket crash");
		};
		try {
			const throwMutId = generateUuidV7();
			const res = await app.inject({
				method: "POST",
				url: "/api/fiscal/receipts",
				headers: staffHeaders(clinicTokenA, ownerTokenA, { "idempotency-key": throwMutId }),
				payload: {
					patientId: PAT_PHOTO_A,
					operationType: "income",
					taxationSystem: "usn_income",
					customerContact: "test@example.invalid",
					items: [
						{
							name: "Консультация",
							priceKopecks: 150_000,
							quantity: 1,
							amountKopecks: 150_000,
							subject: "service",
							method: "full_payment",
							vatRate: "vat_none",
						},
					],
					cashKopecks: 150_000,
					electronicCardKopecks: 0,
					sbpKopecks: 0,
					prepaidKopecks: 0,
					creditKopecks: 0,
					totalKopecks: 150_000,
					clientMutationId: throwMutId,
					cashBoxId: BOX_A_MAIN,
				},
			});
			assert.equal(res.statusCode, 201, res.body);
			const body = res.json<{ queueId: string; status: string }>();
			assert.equal(body.status, "hardware_offline");
			assert.ok(receivedExternalRequestId, "Phase 2 must receive persisted externalRequestId");

			const [row] = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select()
					.from(fiscalReceiptQueue)
					.where(eq(fiscalReceiptQueue.id, body.queueId))
					.limit(1),
			);
			assert.equal(row?.retryCount, 0);
			assert.equal((row?.payloadJson as Record<string, unknown>).offlineAttempts, 1);
			assert.match(row?.lastError ?? "", /Simulated ATOL socket crash/);
		} finally {
			LanKktDriverService.printFiscalReceipt = origPrint;
		}
	});

	it("6. ROT-AUDIT43-06: dispatcherCore cascade guards status/lockedBy, keeps attempts, dedups channelFallback", async () => {
		const outboxId = generateUuidV7();
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(communicationOutbox).values({
				id: outboxId,
				organizationId: ORG_A,
				patientId: PAT_PHOTO_A,
				channel: "telegram",
				intent: "appointment_confirmation",
				scope: "service",
				recipientAddress: "123456",
				body: "Ждём вас завтра.",
				status: "sending",
				attempts: 1,
				maxAttempts: 5,
				lockedBy: "worker-a",
				lockedAt: new Date("2026-10-06T09:00:00Z"),
				dedupeKey: `b560-cascade-${generateUuidV7()}`,
				scheduledAt: new Date("2026-10-06T09:00:00Z"),
				nextAttemptAt: new Date("2026-10-06T09:00:00Z"),
			});
		});

		const [row] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(communicationOutbox)
				.where(eq(communicationOutbox.id, outboxId))
				.limit(1),
		);
		assert.ok(row);

		// First: stale lock owner must NOT mutate row and MUST return "lost_lock" (never inflate "retried")
		const staleOutcome = await processRow(
			{ ...row, lockedBy: "stale-worker-x" },
			{
				credentials: {
					sms: { provider: "smsc", login: "test", password: "secret", sender: "DENTE" },
					smtp: null,
					whatsapp: null,
					telegramBotToken: null,
					maxBotToken: null,
					vkGroupToken: null,
				},
				settings: {
					...DEFAULT_COMMUNICATION_SETTINGS,
					timezone: "Europe/Moscow",
					channelFallback: ["telegram", "sms", "telegram"],
				},
				consents: new Map([
					[
						PAT_PHOTO_A,
						[
							{ channel: "telegram", scope: "service", state: "granted" },
							{ channel: "sms", scope: "service", state: "granted" },
						],
					],
				]),
				sentToday: new Map(),
				now: new Date("2026-10-06T09:00:00Z"),
				smsQuotaRemaining: 10,
				autopilotEnabled: true,
			},
		);
		assert.equal(staleOutcome, "lost_lock", "Stale lock cascade must return honest 'lost_lock'");

		const [afterStale] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(communicationOutbox)
				.where(eq(communicationOutbox.id, outboxId))
				.limit(1),
		);
		assert.equal(afterStale?.channel, "telegram", "Stale lockedBy MUST NOT overwrite active worker row");
		assert.equal(afterStale?.status, "sending");

		// Second: valid owner cascades to sms even when free-text receiptDetail contains "sms: bounce"
		await processRow(
			{ ...row, receiptDetail: "Провайдер вернул max: 160 chars, sms: bounce" },
			{
			credentials: {
				sms: { provider: "smsc", login: "test", password: "secret", sender: "DENTE" },
				smtp: null,
				whatsapp: null,
				telegramBotToken: null,
				maxBotToken: null,
				vkGroupToken: null,
			},
			settings: {
				...DEFAULT_COMMUNICATION_SETTINGS,
				timezone: "Europe/Moscow",
				channelFallback: ["telegram", "sms", "telegram"],
			},
			consents: new Map([
				[
					PAT_PHOTO_A,
					[
						{ channel: "telegram", scope: "service", state: "granted" },
						{ channel: "sms", scope: "service", state: "granted" },
					],
				],
			]),
			sentToday: new Map(),
			now: new Date("2026-10-06T09:00:00Z"),
			smsQuotaRemaining: 10,
			autopilotEnabled: true,
		});

		const [afterCascade] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(communicationOutbox)
				.where(eq(communicationOutbox.id, outboxId))
				.limit(1),
		);
		assert.equal(afterCascade?.channel, "sms", "Free-text error 'sms: bounce' must NOT skip live sms fallback");
		assert.equal(afterCascade?.status, "queued");
		assert.equal(afterCascade?.attempts, 2, "Cascade MUST preserve attempt count (not reset to 0)");
		assert.match(afterCascade?.receiptDetail ?? "", /^\[visited:telegram\]/);
	});

	it("7. ROT-AUDIT43-10: kktProtocolFraming enforces dataBuffer <= 250, warns/throws on non-CP1251, caps rx <= 64 KiB", async () => {
		assert.equal(
			formatShtrikhMCommandPacket(0x80, Buffer.alloc(MAX_SHTRIKH_DATA_BYTES)).length,
			MAX_SHTRIKH_DATA_BYTES + 8,
		);
		assert.throws(
			() => formatShtrikhMCommandPacket(0x80, Buffer.alloc(MAX_SHTRIKH_DATA_BYTES + 1)),
			RangeError,
		);

		let capturedUnsupported: string[] = [];
		const encoded = encodeWindows1251("Қазақ", {
			onUnsupportedChars: (chars) => {
				capturedUnsupported = chars;
			},
		});
		assert.deepEqual(capturedUnsupported, ["Қ", "қ"]);
		assert.equal(encoded[0], 0x3f);
		assert.throws(() => encodeWindows1251("Қазақ", { strict: true }), RangeError);

		const floodServer = net.createServer((socket) => {
			socket.on("data", () => {
				// Flood > 64 KiB burst without STX frame
				socket.write(Buffer.alloc(MAX_SHTRIKH_RX_BYTES + 1024, 0xaa));
			});
		});
		await new Promise<void>((resolve) => floodServer.listen(0, "127.0.0.1", () => resolve()));
		const addr = floodServer.address();
		const port = typeof addr === "object" && addr ? addr.port : 0;
		try {
			const res = await sendShtrikhCommand(
				"127.0.0.1",
				port,
				formatShtrikhMCommandPacket(0x20),
				2000,
			);
			assert.equal(res.success, false);
			assert.match(res.errorMessage ?? "", new RegExp(String(MAX_SHTRIKH_RX_BYTES)));
		} finally {
			floodServer.close();
		}
	});

	it("8. secretsVaultRoutes invalidates telephony cache, ndflTaxService loads country_fiscal_codes without tx & uses formatMinorMoney, recordAnamnesisHtml uses 'приём'", async () => {
		const beforeSecret = await evaluateTelephonyGatewayStatus(ORG_A);
		assert.equal(beforeSecret.cloudWebhookActive, false);

		const putSecretRes = await app.inject({
			method: "PUT",
			url: "/api/settings/v2/secrets",
			headers: staffHeaders(clinicTokenA, ownerTokenA, { "idempotency-key": generateUuidV7() }),
			payload: {
				scopeType: "org",
				secretKey: "integrations.telephony.api_key",
				providerGroup: "telephony",
				plaintextValue: "synthetic-b560-telephony-key",
			},
		});
		assert.equal(putSecretRes.statusCode, 200, putSecretRes.body);
		const secretId = putSecretRes.json<{ secret: { id: string } }>().secret.id;

		const afterPut = await evaluateTelephonyGatewayStatus(ORG_A);
		assert.equal(
			afterPut.cloudWebhookActive,
			true,
			"Saving telephony secret MUST immediately invalidate cloudConfigCache",
		);

		const delSecretRes = await app.inject({
			method: "DELETE",
			url: `/api/settings/v2/secrets/${secretId}`,
			headers: staffHeaders(clinicTokenA, ownerTokenA, { "idempotency-key": generateUuidV7() }, false),
		});
		assert.equal(delSecretRes.statusCode, 200, delSecretRes.body);

		const afterDelete = await evaluateTelephonyGatewayStatus(ORG_A);
		assert.equal(
			afterDelete.cloudWebhookActive,
			false,
			"Deleting telephony secret MUST immediately invalidate cloudConfigCache",
		);

		// Call calculatePreview WITHOUT tx — must still pick up country_fiscal_codes override = "2"
		const preview = await NdflTaxService.calculatePreview(ORG_A, PAT_NDFL, {
			taxYear: 2026,
		});
		assert.equal(preview.code2TotalKopecks, "200000");
		const debtIssue = preview.validationIssues.find((i) => i.field === "patient.debt");
		assert.ok(
			debtIssue,
			`Expected patient.debt warning, got debtRub=${preview.debtRub} issues=${JSON.stringify(preview.validationIssues)}`,
		);
		assert.match(debtIssue.message, /1[\s\u00a0\u202f]500,00[\s\u00a0\u202f]₽/);

		const html = renderAnamnesisSectionHtml({
			chiefComplaint: "Нет",
			historyOfPresentIllness: "Нет",
			medicalHistoryVitae: "Нет",
			allergologicalHistory: "Нет",
			concomitantSomaticDiseases: "Нет",
			currentSystemicMedications: "Нет",
			pregnancyLactationStatus: "Нет",
			pastDentalInterventions: "Норма",
		});
		assert.ok(html.includes("Постоянный приём препаратов:"));
		assert.ok(!html.includes("Постоянный прием препаратов:"));
	});
});
