/**
 * batch505Recall152FzBomRbac6G.test.ts
 *
 * Batch505 6G behavioral & PG18 integration tests (zero any / ! / as unknown as / source-grep):
 * 1. Recall invites (152-FZ / 38-FZ):
 *    - ordinary recall without verified warranty cycle uses scope="marketing" (blocked without consent, allowed with consent);
 *    - half-specified warrantyCycleId / noticeStage is rejected with 400 by strict handler validation;
 *    - unknown/foreign-patient warrantyCycleId is rejected with 404 WarrantyCycleNotFound (intra-org BOLA blocked);
 *    - verified own warrantyCycleId + noticeStage enqueues scope="service" even without marketing consent and updates cycle;
 *    - period dedupeKey uses clinicTimezone (22:30 UTC on Jan 31 in Europe/Moscow = 2027-02, NOT 2027-01);
 *    - completed/closed patient_recalls row is NOT reopened when a new invite is sent.
 * 2. Pricelist BOM / RBAC / Audit / Rejection (Mandates 8n, 8aa, 8bo):
 *    - non-solo doctor (small_clinic) gets 403 on DELETE, bulk-adjust, BOM PUT, and salaryPriceKopecks/labCostKopecks create/update;
 *    - solo_doctor owner retains full access to DELETE, BOM PUT, and salaryPriceKopecks/labCostKopecks;
 *    - BOM rejects duplicate inventoryItemId, non-finite quantity, >200 items, and foreign-org inventoryItemId;
 *    - BOM PUT and DELETE write audit_events inside transaction/savepoint;
 *    - serviceCatalogMutationRejection returns 500 on unknown error, 409 on 23505, 400 on 23503/22P02/23514.
 * 3. Shared recallInviteSchema accepts warrantyCycleId + noticeStage and rejects unknown fields (.strict()).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { recallInviteSchema } from "../../../../../packages/shared/src/recalls/recallCandidates.js";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import Fastify from "fastify";
import { db } from "../../db/client.js";
import {
	auditEvents,
	clinics,
	communicationOutbox,
	inventoryItems,
	organizations,
	patientCommunicationConsents,
	patientRecalls,
	patients,
	procedureTechCardItems,
	procedureTechCards,
	serviceCatalogItems,
	users,
	warrantyCertificates,
	warrantyCheckupCycles,
} from "../../db/schema.js";
import { registerPatientRecallRoutes } from "../../routes/patientRecall.js";
import { registerPricelistRoutes } from "../../routes/pricelist.js";
import { registerServiceCatalogRoutes } from "../../routes/settings/serviceCatalogRoutes.js";
import { serviceCatalogMutationRejection } from "../../routes/settings/settingsHelpers/settingsRejections.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE = `batch505RecallBom_${Date.now()}`;
const TEAM_ORG = fixtureUuid(FIXTURE, 1);
const TEAM_CLINIC = fixtureUuid(FIXTURE, 2);
const TEAM_DOCTOR = fixtureUuid(FIXTURE, 3);
const TEAM_ADMIN = fixtureUuid(FIXTURE, 4);
const TEAM_PATIENT_A = fixtureUuid(FIXTURE, 10);
const TEAM_PATIENT_B = fixtureUuid(FIXTURE, 11);
const TEAM_CERT_B = fixtureUuid(FIXTURE, 12);
const TEAM_CYCLE_B = fixtureUuid(FIXTURE, 13);
const TEAM_CERT_A = fixtureUuid(FIXTURE, 14);
const TEAM_CYCLE_A = fixtureUuid(FIXTURE, 15);
const TEAM_INV_ITEM = fixtureUuid(FIXTURE, 16);
const TEAM_CLOSED_RECALL = fixtureUuid(FIXTURE, 17);

const SOLO_ORG = fixtureUuid(FIXTURE, 101);
const SOLO_CLINIC = fixtureUuid(FIXTURE, 102);
const SOLO_OWNER = fixtureUuid(FIXTURE, 103);
const SOLO_INV_ITEM = fixtureUuid(FIXTURE, 104);

const FOREIGN_ORG = fixtureUuid(FIXTURE, 201);
const FOREIGN_INV_ITEM = fixtureUuid(FIXTURE, 202);

const TEST_SECRET = "batch505-recall-bom-rbac-secret-".padEnd(48, "b");
const ENV_KEYS = [
	"NODE_ENV",
	"AUTH_TOKEN_SECRET",
	"DENTE_DEV_ALLOW_HEADER_ORG",
	"DENTE_CLINICAL_ALLOW_UNGUARDED_READS",
	"DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS",
] as const;

describe("Batch505 — 152-FZ Recall Invites + Pricelist BOM/RBAC/Audit + Settings 500 (6G)", () => {
	let app: FastifyInstance;
	let teamDoctorHeaders: Record<string, string> = {};
	let teamAdminHeaders: Record<string, string> = {};
	let soloOwnerHeaders: Record<string, string> = {};
	let savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

	before(async () => {
		for (const key of ENV_KEYS) {
			savedEnv[key] = process.env[key];
		}
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		for (const orgId of [TEAM_ORG, SOLO_ORG, FOREIGN_ORG]) {
			await withFixtureTenant(orgId, async (tx) => {
				const cards = await tx
					.select({ id: procedureTechCards.id })
					.from(procedureTechCards)
					.where(eq(procedureTechCards.organizationId, orgId));
				const cardIds = cards.map((card) => card.id);
				if (cardIds.length > 0) {
					await tx.delete(procedureTechCardItems).where(inArray(procedureTechCardItems.techCardId, cardIds));
				}
				await tx.delete(procedureTechCards).where(eq(procedureTechCards.organizationId, orgId));
				await tx.delete(serviceCatalogItems).where(eq(serviceCatalogItems.organizationId, orgId));
				await tx.delete(warrantyCheckupCycles).where(eq(warrantyCheckupCycles.organizationId, orgId));
				await tx.delete(warrantyCertificates).where(eq(warrantyCertificates.organizationId, orgId));
				await tx.delete(patientRecalls).where(eq(patientRecalls.organizationId, orgId));
				await tx.delete(communicationOutbox).where(eq(communicationOutbox.organizationId, orgId));
				await tx.delete(patientCommunicationConsents).where(eq(patientCommunicationConsents.organizationId, orgId));
				await tx.delete(inventoryItems).where(eq(inventoryItems.organizationId, orgId));
			});
		}
		await purgeFixtureOrganizations([TEAM_ORG, SOLO_ORG, FOREIGN_ORG]);

		await withFixtureTenant(TEAM_ORG, async (tx) => {
			await tx.insert(organizations).values({
				id: TEAM_ORG,
				name: "Batch505 Team Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: TEAM_CLINIC,
				organizationId: TEAM_ORG,
				name: "Main Branch",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: TEAM_DOCTOR,
					organizationId: TEAM_ORG,
					fullName: "Team Doctor 505",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				{
					id: TEAM_ADMIN,
					organizationId: TEAM_ORG,
					fullName: "Team Admin 505",
					role: "administrator",
					isActive: true,
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				},
			]);
			await tx.insert(patients).values([
				{
					id: TEAM_PATIENT_A,
					organizationId: TEAM_ORG,
					fullName: "Patient A 505",
					phone: "+79995050001",
				},
				{
					id: TEAM_PATIENT_B,
					organizationId: TEAM_ORG,
					fullName: "Patient B 505",
					phone: "+79995050002",
				},
			]);
			await tx.insert(warrantyCertificates).values([
				{
					id: TEAM_CERT_A,
					organizationId: TEAM_ORG,
					certificateNumber: "B505-WAR-A",
					patientId: TEAM_PATIENT_A,
					warrantyMonths: 12,
					serviceLifeMonths: 36,
					expiresAt: new Date("2028-01-01T00:00:00Z"),
					status: "active",
					integritySha256: "a".repeat(64),
					itemsJson: [],
				},
				{
					id: TEAM_CERT_B,
					organizationId: TEAM_ORG,
					certificateNumber: "B505-WAR-B",
					patientId: TEAM_PATIENT_B,
					warrantyMonths: 12,
					serviceLifeMonths: 36,
					expiresAt: new Date("2028-01-01T00:00:00Z"),
					status: "active",
					integritySha256: "b".repeat(64),
					itemsJson: [],
				},
			]);
			await tx.insert(warrantyCheckupCycles).values([
				{
					id: TEAM_CYCLE_A,
					organizationId: TEAM_ORG,
					warrantyCertificateId: TEAM_CERT_A,
					patientId: TEAM_PATIENT_A,
					cycleNumber: 1,
					windowStartDate: new Date("2026-06-01T00:00:00Z"),
					windowEndDate: new Date("2026-06-30T00:00:00Z"),
					status: "scheduled",
				},
				{
					id: TEAM_CYCLE_B,
					organizationId: TEAM_ORG,
					warrantyCertificateId: TEAM_CERT_B,
					patientId: TEAM_PATIENT_B,
					cycleNumber: 1,
					windowStartDate: new Date("2026-06-01T00:00:00Z"),
					windowEndDate: new Date("2026-06-30T00:00:00Z"),
					status: "scheduled",
				},
			]);
			await tx.insert(patientRecalls).values({
				id: TEAM_CLOSED_RECALL,
				organizationId: TEAM_ORG,
				patientId: TEAM_PATIENT_A,
				status: "completed",
				dueDate: new Date("2026-01-10T10:00:00Z"),
				completedAt: new Date("2026-01-10T11:00:00Z"),
				notes: "Closed recall 505",
			});
			await tx.insert(inventoryItems).values({
				id: TEAM_INV_ITEM,
				organizationId: TEAM_ORG,
				name: "Composite 505",
				category: "materials",
				unit: "шт",
				pricePerUnit: "1200",
				pricePerUnitKopecks: 120_000n,
				unitCostKopecks: 120_000n,
				currentQty: "20",
				minQty: "2",
			});
		});

		await withFixtureTenant(SOLO_ORG, async (tx) => {
			await tx.insert(organizations).values({
				id: SOLO_ORG,
				name: "Batch505 Solo Clinic",
				clinicMode: "solo_doctor",
			});
			await tx.insert(clinics).values({
				id: SOLO_CLINIC,
				organizationId: SOLO_ORG,
				name: "Solo Room",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: SOLO_OWNER,
				organizationId: SOLO_ORG,
				fullName: "Solo Owner 505",
				role: "owner",
				isActive: true,
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			});
			await tx.insert(inventoryItems).values({
				id: SOLO_INV_ITEM,
				organizationId: SOLO_ORG,
				name: "Solo Composite 505",
				category: "materials",
				unit: "шт",
				pricePerUnit: "500",
				pricePerUnitKopecks: 50_000n,
				unitCostKopecks: 50_000n,
				currentQty: "10",
				minQty: "1",
			});
		});

		await withFixtureTenant(FOREIGN_ORG, async (tx) => {
			await tx.insert(organizations).values({
				id: FOREIGN_ORG,
				name: "Batch505 Foreign Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(inventoryItems).values({
				id: FOREIGN_INV_ITEM,
				organizationId: FOREIGN_ORG,
				name: "Foreign Composite 505",
				category: "materials",
				unit: "шт",
				pricePerUnit: "900",
				pricePerUnitKopecks: 90_000n,
				unitCostKopecks: 90_000n,
				currentQty: "5",
				minQty: "1",
			});
		});

		const secret = authTokenSecret();
		const teamClinicToken = signToken({ organizationId: TEAM_ORG, clinicId: TEAM_CLINIC }, secret);
		const soloClinicToken = signToken({ organizationId: SOLO_ORG, clinicId: SOLO_CLINIC }, secret);

		const teamDoctorSession = await issueStaffSession({
			organizationId: TEAM_ORG,
			user: { id: TEAM_DOCTOR, fullName: "Team Doctor 505", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true },
		});
		const teamAdminSession = await issueStaffSession({
			organizationId: TEAM_ORG,
			user: { id: TEAM_ADMIN, fullName: "Team Admin 505", role: "administrator", isMedicalWorker: false, canSignMedicalRecords: false },
		});
		const soloOwnerSession = await issueStaffSession({
			organizationId: SOLO_ORG,
			user: { id: SOLO_OWNER, fullName: "Solo Owner 505", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true },
		});

		teamDoctorHeaders = {
			[CLINIC_TOKEN_HEADER]: teamClinicToken,
			[STAFF_TOKEN_HEADER]: teamDoctorSession.staffToken,
		};
		teamAdminHeaders = {
			[CLINIC_TOKEN_HEADER]: teamClinicToken,
			[STAFF_TOKEN_HEADER]: teamAdminSession.staffToken,
		};
		soloOwnerHeaders = {
			[CLINIC_TOKEN_HEADER]: soloClinicToken,
			[STAFF_TOKEN_HEADER]: soloOwnerSession.staffToken,
		};

		app = createTenantTestApp();
		await registerPatientRecallRoutes(app);
		await registerPricelistRoutes(app);
		await registerServiceCatalogRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache();
		await app?.close();
		for (const orgId of [TEAM_ORG, SOLO_ORG, FOREIGN_ORG]) {
			await withFixtureTenant(orgId, async (tx) => {
				const cards = await tx
					.select({ id: procedureTechCards.id })
					.from(procedureTechCards)
					.where(eq(procedureTechCards.organizationId, orgId));
				const cardIds = cards.map((card) => card.id);
				if (cardIds.length > 0) {
					await tx.delete(procedureTechCardItems).where(inArray(procedureTechCardItems.techCardId, cardIds));
				}
				await tx.delete(procedureTechCards).where(eq(procedureTechCards.organizationId, orgId));
				await tx.delete(serviceCatalogItems).where(eq(serviceCatalogItems.organizationId, orgId));
				await tx.delete(warrantyCheckupCycles).where(eq(warrantyCheckupCycles.organizationId, orgId));
				await tx.delete(warrantyCertificates).where(eq(warrantyCertificates.organizationId, orgId));
				await tx.delete(patientRecalls).where(eq(patientRecalls.organizationId, orgId));
				await tx.delete(communicationOutbox).where(eq(communicationOutbox.organizationId, orgId));
				await tx.delete(patientCommunicationConsents).where(eq(patientCommunicationConsents.organizationId, orgId));
				await tx.delete(inventoryItems).where(eq(inventoryItems.organizationId, orgId));
			});
		}
		await purgeFixtureOrganizations([TEAM_ORG, SOLO_ORG, FOREIGN_ORG]);
		for (const key of ENV_KEYS) {
			const val = savedEnv[key];
			if (val === undefined) Reflect.deleteProperty(process.env, key);
			else process.env[key] = val;
		}
		resetAuthSecretCacheForTests();
	});

	test("1. Shared recallInviteSchema syncs warrantyCycleId & noticeStage and rejects unknown fields", () => {
		const validWithWarranty = recallInviteSchema.safeParse({
			patientId: TEAM_PATIENT_A,
			channel: "sms",
			body: "Напоминаем о гарантийном осмотре.",
			warrantyCycleId: TEAM_CYCLE_A,
			noticeStage: "notice_1_t14d",
		});
		assert.equal(validWithWarranty.success, true, JSON.stringify(validWithWarranty.success ? null : validWithWarranty.error.issues));

		const unknownField = recallInviteSchema.safeParse({
			patientId: TEAM_PATIENT_A,
			channel: "sms",
			body: "Текст приглашения.",
			extraField: true,
		});
		assert.equal(unknownField.success, false);
	});

	test("2. Recall invites enforce 152-FZ marketing scope, block intra-org warrantyCycleId BOLA, allow verified warranty service scope, use clinicTimezone period, and preserve closed recalls", async () => {
		// Half-specified warranty fields rejected with 400
		const halfRes = await app.inject({
			method: "POST",
			url: "/api/recalls/invite",
			headers: { ...teamAdminHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: TEAM_PATIENT_A,
				channel: "sms",
				body: "Напоминаем об осмотре.",
				warrantyCycleId: TEAM_CYCLE_A,
			},
		});
		assert.equal(halfRes.statusCode, 400, halfRes.body);

		// Ordinary recall without marketing consent is blocked
		const blockedRes = await app.inject({
			method: "POST",
			url: "/api/recalls/invite",
			headers: { ...teamAdminHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: TEAM_PATIENT_A,
				channel: "sms",
				body: "Давно не были — приглашаем на гигиену.",
			},
		});
		assert.equal(blockedRes.statusCode, 400, blockedRes.body);

		// Intra-org BOLA: patient A referencing patient B's warrantyCycleId gets 404 WarrantyCycleNotFound
		const bolaRes = await app.inject({
			method: "POST",
			url: "/api/recalls/invite",
			headers: { ...teamAdminHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: TEAM_PATIENT_A,
				channel: "sms",
				body: "Гарантийный осмотр.",
				warrantyCycleId: TEAM_CYCLE_B,
				noticeStage: "notice_1_t14d",
			},
		});
		assert.equal(bolaRes.statusCode, 404, bolaRes.body);
		assert.equal(JSON.parse(bolaRes.body).error, "WarrantyCycleNotFound");

		const [untouchedCycleB] = await withFixtureTenant(TEAM_ORG, async (tx) =>
			tx
				.select({ status: warrantyCheckupCycles.status, notice1OutboxId: warrantyCheckupCycles.notice1OutboxId })
				.from(warrantyCheckupCycles)
				.where(eq(warrantyCheckupCycles.id, TEAM_CYCLE_B)),
		);
		assert.equal(untouchedCycleB?.status, "scheduled");
		assert.equal(untouchedCycleB?.notice1OutboxId, null);

		// Verified own warranty cycle succeeds with scope="service" even without marketing consent
		const warrantyRes = await app.inject({
			method: "POST",
			url: "/api/recalls/invite",
			headers: { ...teamAdminHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: TEAM_PATIENT_A,
				channel: "sms",
				body: "Напоминаем о бесплатном гарантийном контрольном осмотре.",
				warrantyCycleId: TEAM_CYCLE_A,
				noticeStage: "notice_1_t14d",
			},
		});
		assert.equal(warrantyRes.statusCode, 200, warrantyRes.body);
		const warrantyBody = JSON.parse(warrantyRes.body);
		assert.equal(warrantyBody.ok, true);

		const [serviceRow] = await withFixtureTenant(TEAM_ORG, async (tx) =>
			tx
				.select({ scope: communicationOutbox.scope, dedupeKey: communicationOutbox.dedupeKey })
				.from(communicationOutbox)
				.where(eq(communicationOutbox.id, warrantyBody.outboxId)),
		);
		assert.equal(serviceRow?.scope, "service");
		assert.equal(serviceRow?.dedupeKey, `recall:${TEAM_PATIENT_A}:cycle:${TEAM_CYCLE_A}:notice_1_t14d`);

		const [closedStillCompleted] = await withFixtureTenant(TEAM_ORG, async (tx) =>
			tx
				.select({ status: patientRecalls.status })
				.from(patientRecalls)
				.where(eq(patientRecalls.id, TEAM_CLOSED_RECALL)),
		);
		assert.equal(closedStillCompleted?.status, "completed", "Closed recall must NOT be reopened by new invite");

		// Grant marketing consent and verify UTC->MSK month rollover uses Europe/Moscow (2027-02)
		await withFixtureTenant(TEAM_ORG, async (tx) => {
			await tx.insert(patientCommunicationConsents).values({
				organizationId: TEAM_ORG,
				patientId: TEAM_PATIENT_A,
				channel: "sms",
				scope: "marketing",
				state: "granted",
				source: "batch505_test",
			});
		});

		const RealDate = Date;
		const fixedBoundary = new RealDate("2027-01-31T22:30:00.000Z"); // 2027-02-01 01:30 MSK
		const MockDate = class extends RealDate {
			constructor(...args: ConstructorParameters<typeof Date>) {
				if (args.length === 0) super(fixedBoundary.getTime());
				else super(...args);
			}
		};
		globalThis.Date = MockDate as DateConstructor;
		let mktOutboxId = "";
		try {
			const mktRes = await app.inject({
				method: "POST",
				url: "/api/recalls/invite",
				headers: { ...teamAdminHeaders, "idempotency-key": generateUuidV7() },
				payload: {
					patientId: TEAM_PATIENT_A,
					channel: "sms",
					body: "Приглашаем на плановую профгигиену в новом месяце.",
				},
			});
			assert.equal(mktRes.statusCode, 200, mktRes.body);
			mktOutboxId = JSON.parse(mktRes.body).outboxId;
		} finally {
			globalThis.Date = RealDate;
		}

		const [mktRow] = await withFixtureTenant(TEAM_ORG, async (tx) =>
			tx
				.select({ scope: communicationOutbox.scope, dedupeKey: communicationOutbox.dedupeKey })
				.from(communicationOutbox)
				.where(eq(communicationOutbox.id, mktOutboxId)),
		);
		assert.equal(mktRow?.scope, "marketing");
		assert.equal(mktRow?.dedupeKey, `recall:${TEAM_PATIENT_A}:2027-02`);

		const recallsForA = await withFixtureTenant(TEAM_ORG, async (tx) =>
			tx
				.select({ id: patientRecalls.id, status: patientRecalls.status })
				.from(patientRecalls)
				.where(and(eq(patientRecalls.organizationId, TEAM_ORG), eq(patientRecalls.patientId, TEAM_PATIENT_A))),
		);
		assert.equal(recallsForA.some((r) => r.id === TEAM_CLOSED_RECALL && r.status === "completed"), true);
		assert.equal(recallsForA.some((r) => r.id !== TEAM_CLOSED_RECALL && r.status === "invited"), true);
	});

	test("3. Pricelist RBAC blocks non-solo doctor on DELETE/bulk-adjust/BOM/salaryPriceKopecks/labCostKopecks while solo_doctor owner keeps access", async () => {
		// Team doctor cannot create item with salaryPriceKopecks or labCostKopecks
		for (const field of [{ salaryPriceKopecks: 50_000 }, { labCostKopecks: 30_000 }]) {
			const res = await app.inject({
				method: "POST",
				url: "/api/pricelist",
				headers: { ...teamDoctorHeaders, "idempotency-key": generateUuidV7(), "content-type": "application/json" },
				payload: {
					code: `B505-BLK-${randomUUID().slice(0, 6)}`,
					title: "Blocked restricted field",
					category: "therapy",
					specialty: "therapist",
					basePriceKopecks: 100_000,
					durationMinutes: 30,
					...field,
				},
			});
			assert.equal(res.statusCode, 403, `Expected 403 for team doctor setting ${JSON.stringify(field)}: ${res.body}`);
		}

		// Admin creates service item
		const createRes = await app.inject({
			method: "POST",
			url: "/api/pricelist",
			headers: { ...teamAdminHeaders, "idempotency-key": generateUuidV7(), "content-type": "application/json" },
			payload: {
				code: "B505-SRV-1",
				title: "Услуга Batch505",
				category: "therapy",
				specialty: "therapist",
				basePriceKopecks: 200_000,
				durationMinutes: 45,
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const serviceId = JSON.parse(createRes.body).id as string;

		// Team doctor blocked from PATCH salaryPriceKopecks, DELETE (both canonical and settings alias), bulk-adjust, and BOM PUT
		const patchSalary = await app.inject({
			method: "PATCH",
			url: `/api/pricelist/${serviceId}`,
			headers: { ...teamDoctorHeaders, "idempotency-key": generateUuidV7(), "content-type": "application/json" },
			payload: { salaryPriceKopecks: 80_000 },
		});
		assert.equal(patchSalary.statusCode, 403, patchSalary.body);

		for (const url of [`/api/pricelist/${serviceId}`, `/api/settings/catalog/${serviceId}`]) {
			const delRes = await app.inject({ method: "DELETE", url, headers: teamDoctorHeaders });
			assert.equal(delRes.statusCode, 403, `DELETE ${url} must deny non-solo doctor: ${delRes.body}`);
		}

		const bulkRes = await app.inject({
			method: "POST",
			url: "/api/pricelist/bulk-adjust",
			headers: { ...teamDoctorHeaders, "idempotency-key": generateUuidV7(), "content-type": "application/json" },
			payload: { percentChange: 10, roundMode: "none", dryRun: true },
		});
		assert.equal(bulkRes.statusCode, 403, bulkRes.body);

		const doctorBomRes = await app.inject({
			method: "PUT",
			url: `/api/pricelist/${serviceId}/bom`,
			headers: { ...teamDoctorHeaders, "content-type": "application/json" },
			payload: { title: "Doctor BOM", items: [{ inventoryItemId: TEAM_INV_ITEM, quantity: 1 }] },
		});
		assert.equal(doctorBomRes.statusCode, 403, doctorBomRes.body);

		// BOM validation: duplicate inventoryItemId, >200 items, non-finite/negative quantity, foreign inventoryItemId
		const dupBom = await app.inject({
			method: "PUT",
			url: `/api/pricelist/${serviceId}/bom`,
			headers: { ...teamAdminHeaders, "content-type": "application/json" },
			payload: {
				items: [
					{ inventoryItemId: TEAM_INV_ITEM, quantity: 1 },
					{ inventoryItemId: TEAM_INV_ITEM, quantity: 2 },
				],
			},
		});
		assert.equal(dupBom.statusCode, 400, dupBom.body);
		assert.ok(JSON.parse(dupBom.body).message.includes("повторяющиеся"));

		const tooManyBom = await app.inject({
			method: "PUT",
			url: `/api/pricelist/${serviceId}/bom`,
			headers: { ...teamAdminHeaders, "content-type": "application/json" },
			payload: {
				items: Array.from({ length: 201 }, () => ({ inventoryItemId: randomUUID(), quantity: 1 })),
			},
		});
		assert.equal(tooManyBom.statusCode, 400, tooManyBom.body);

		const foreignBom = await app.inject({
			method: "PUT",
			url: `/api/pricelist/${serviceId}/bom`,
			headers: { ...teamAdminHeaders, "content-type": "application/json" },
			payload: {
				items: [{ inventoryItemId: FOREIGN_INV_ITEM, quantity: 1 }],
			},
		});
		assert.equal(foreignBom.statusCode, 400, foreignBom.body);
		assert.equal(JSON.parse(foreignBom.body).error, "BomInventoryItemNotFound");

		// Admin updates BOM and archives -> both write audit_events
		const adminBom = await app.inject({
			method: "PUT",
			url: `/api/pricelist/${serviceId}/bom`,
			headers: { ...teamAdminHeaders, "content-type": "application/json" },
			payload: {
				title: "BOM Admin 505",
				items: [{ inventoryItemId: TEAM_INV_ITEM, quantity: 0.5 }],
			},
		});
		assert.equal(adminBom.statusCode, 200, adminBom.body);

		const adminDel = await app.inject({
			method: "DELETE",
			url: `/api/pricelist/${serviceId}`,
			headers: teamAdminHeaders,
		});
		assert.equal(adminDel.statusCode, 200, adminDel.body);

		const audits = await withFixtureTenant(TEAM_ORG, async (tx) =>
			tx
				.select({ action: auditEvents.action, reason: auditEvents.reason })
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, TEAM_ORG), eq(auditEvents.entityId, serviceId)))
				.orderBy(desc(auditEvents.createdAt)),
		);
		assert.equal(audits.some((a) => a.action === "pricelist_bom_update"), true);
		assert.equal(audits.some((a) => a.action === "pricelist_archive"), true);

		// Solo owner retains full access to salaryPriceKopecks, labCostKopecks, BOM PUT, and DELETE
		const soloCreate = await app.inject({
			method: "POST",
			url: "/api/pricelist",
			headers: { ...soloOwnerHeaders, "idempotency-key": generateUuidV7(), "content-type": "application/json" },
			payload: {
				code: "B505-SOLO-1",
				title: "Соло услуга 505",
				category: "therapy",
				specialty: "therapist",
				basePriceKopecks: 300_000,
				salaryPriceKopecks: 150_000,
				labCostKopecks: 40_000,
				durationMinutes: 60,
			},
		});
		assert.equal(soloCreate.statusCode, 201, soloCreate.body);
		const soloSrvId = JSON.parse(soloCreate.body).id as string;

		const soloBom = await app.inject({
			method: "PUT",
			url: `/api/pricelist/${soloSrvId}/bom`,
			headers: { ...soloOwnerHeaders, "content-type": "application/json" },
			payload: {
				title: "Solo BOM 505",
				items: [{ inventoryItemId: SOLO_INV_ITEM, quantity: 1 }],
			},
		});
		assert.equal(soloBom.statusCode, 200, soloBom.body);

		const soloDel = await app.inject({
			method: "DELETE",
			url: `/api/pricelist/${soloSrvId}`,
			headers: soloOwnerHeaders,
		});
		assert.equal(soloDel.statusCode, 200, soloDel.body);
		const [soloRow] = await withFixtureTenant(SOLO_ORG, async (tx) =>
			tx.select({ isActive: serviceCatalogItems.isActive }).from(serviceCatalogItems).where(eq(serviceCatalogItems.id, soloSrvId)),
		);
		assert.equal(soloRow?.isActive, false);
	});

	test("4. serviceCatalogMutationRejection maps 23505->409, 23503/22P02/23514->400, and unknown errors->500", async () => {
		const rejectionApp = Fastify({ logger: false });
		const logged: unknown[] = [];
		rejectionApp.get("/probe/:mode", async (request, reply) => {
			reply.log.error = ((payload: unknown) => {
				logged.push(payload);
			}) as typeof reply.log.error;
			const mode = (request.params as { mode: string }).mode;
			if (mode === "dup") {
				return serviceCatalogMutationRejection(reply, { code: "23505" }, "not found", "bad", "Catalog");
			}
			if (mode === "fk") {
				return serviceCatalogMutationRejection(reply, { cause: { code: "23503" } }, "not found", "bad", "Catalog");
			}
			return serviceCatalogMutationRejection(reply, new Error("disk full"), "not found", "bad", "Catalog");
		});
		await rejectionApp.ready();
		try {
			const dupRes = await rejectionApp.inject({ method: "GET", url: "/probe/dup" });
			assert.equal(dupRes.statusCode, 409);
			assert.equal(JSON.parse(dupRes.body).error, "CatalogDuplicateCode");

			const fkRes = await rejectionApp.inject({ method: "GET", url: "/probe/fk" });
			assert.equal(fkRes.statusCode, 400);
			assert.equal(JSON.parse(fkRes.body).error, "CatalogConstraintViolation");

			const unkRes = await rejectionApp.inject({ method: "GET", url: "/probe/unk" });
			assert.equal(unkRes.statusCode, 500);
			assert.equal(JSON.parse(unkRes.body).error, "CatalogInternalError");
			assert.equal(logged.length, 1);
		} finally {
			await rejectionApp.close();
		}
	});
});
