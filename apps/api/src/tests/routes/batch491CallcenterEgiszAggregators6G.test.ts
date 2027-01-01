/**
 * Batch491 — 6G PG18 + FORCE RLS + cross-package Electron HMAC handshake regression suite:
 * 1. `networkCallcenterScheduleService` (`findNetworkAvailableSlotsInTx`): excludes accountant,
 *    marketer, admin, call_center (even with PG18 `is_medical_worker DEFAULT true`), investor owner,
 *    and non-medical doctor; keeps active `doctor`/`head_doctor` and `solo_doctor` `owner`.
 * 2. `egiszRoutes` (`resolveEgiszDoctorIdInTx` via `POST /api/egisz/send` & `POST /api/egisz/packages`):
 *    never attributes to `accountant`, `marketer`, or bare `admin` (`isMedicalWorker: true` default)
 *    via either `lockedByUserId` or `principal`; keeps legal `doctor`, `owner` (dentist), and medical locker.
 * 3. Aggregators (`publicSlotsCalculator`, `webhookDoctorResolver`, `yandexMedicineYmlFeed`):
 *    use `BOOKABLE_CLINICAL_ROLES` + `isBookableClinician` + `isMedicalWorker !== false` so
 *    `solo_doctor` `owner` IS bookable/listed, while investor `owner`, `accountant`, `marketer`, and
 *    non-medical `doctor` are excluded (including explicit UUID bookings and >2 rows fallback).
 * 4. Real Electron `warmLanStandbyDaemon.cjs` (with `hmacSecret`, NO `authToken`) completes
 *    HMAC-SHA256 `register` -> `heartbeat` -> `promote` (`forceEmergency: false`) against real Fastify
 *    `registerWarmLanStandbyRoutes` with `DENTE_WARM_STANDBY_REQUIRE_HMAC=1`.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { formatDateKeyInTimeZone, generateUuidV7, shiftCalendarDay } from "@dental/shared";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	chairs,
	clinics,
	generatedDocuments,
	organizations,
	patients,
	serviceCatalogItems,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { registerEgiszModularRoutes } from "../../routes/egiszModules/egiszRoutes.js";
import { calculatePublicSlotsForAggregatorInTx } from "../../routes/integrations/aggregators/slotCoordinatorModules/publicSlotsCalculator.js";
import { resolveDoctorForWebhookInTx } from "../../routes/integrations/aggregators/slotCoordinatorModules/webhookDoctorResolver.js";
import {
	generateYandexMedicineYmlFeed,
	invalidateYandexMedicineYmlCache,
} from "../../routes/integrations/aggregators/yandexMedicineYmlFeed.js";
import { registerWarmLanStandbyRoutes } from "../../routes/lanNetworkModules/warmLanStandbyRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { clearStandbyHmacReplayCacheForTest } from "../../security/standbyHmacAuth.js";
import { findNetworkAvailableSlotsInTx } from "../../services/network/networkCallcenterScheduleService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const requireFromRoot = createRequire(path.join(REPO_ROOT, "noop.js"));
const { createWarmLanStandbyDaemon } = requireFromRoot(
	path.join(REPO_ROOT, "electron/src/daemons/warmLanStandbyDaemon.cjs"),
) as {
	createWarmLanStandbyDaemon: (options: Record<string, unknown>) => {
		syncOnce: (overrides?: Record<string, unknown>) => Promise<{
			ok: boolean;
			heartbeat?: { ok?: boolean; statusCode?: number; error?: string };
			error?: string;
		}>;
		promoteViaApi: (options?: Record<string, unknown>) => Promise<{
			ok: boolean;
			statusCode?: number;
			error?: string;
			payload?: { ok?: boolean; newFencingEpoch?: number };
		}>;
		stop: () => void;
	};
};

const NS = `batch491_${crypto.randomBytes(4).toString("hex")}`;
const ORG_NET = fixtureUuid(NS, 1);
const ORG_SOLO = fixtureUuid(NS, 2);
const ORG_EGISZ = fixtureUuid(NS, 3);
const ORG_HMAC = fixtureUuid(NS, 4);

const CLINIC_NET = fixtureUuid(NS, 10);
const CLINIC_SOLO = fixtureUuid(NS, 11);
const CLINIC_EGISZ = fixtureUuid(NS, 12);

const CHAIR_NET = fixtureUuid(NS, 20);
const CHAIR_SOLO = fixtureUuid(NS, 21);

// Force investor/non-medical UUIDs lexicographically earlier than real head_doctor to catch .limit(2) regressions.
const NET_ACCOUNTANT = fixtureUuid(NS, 31);
const NET_MARKETER = fixtureUuid(NS, 32);
const NET_ADMIN = fixtureUuid(NS, 33);
const NET_CALLCENTER = fixtureUuid(NS, 34);
const NET_DOCTOR_NON_MED = fixtureUuid(NS, 35);
const NET_DOCTOR = fixtureUuid(NS, 36);
const NET_HEAD_DOCTOR = fixtureUuid(NS, 37);

const SOLO_OWNER = fixtureUuid(NS, 40);
const SOLO_ACCOUNTANT = fixtureUuid(NS, 41);
const SOLO_MARKETER = fixtureUuid(NS, 42);
const SOLO_DOCTOR_NON_MED = fixtureUuid(NS, 43);

const EG_OWNER_INVESTOR = fixtureUuid(NS, 50);
const EG_OWNER_DENTIST = fixtureUuid(NS, 51);
const EG_ACCOUNTANT = fixtureUuid(NS, 52);
const EG_MARKETER = fixtureUuid(NS, 53);
const EG_BARE_ADMIN = fixtureUuid(NS, 54);
const EG_DOCTOR_REAL = fixtureUuid(NS, 55);
const EG_DOCTOR_NON_MED = fixtureUuid(NS, 56);
const EG_PATIENT = fixtureUuid(NS, 60);
const EG_VISIT_ACC_LOCKER = fixtureUuid(NS, 61);
const EG_VISIT_MKT_LOCKER = fixtureUuid(NS, 62);
const EG_VISIT_ADMIN_LOCKER = fixtureUuid(NS, 63);
const EG_VISIT_DOC_LOCKER = fixtureUuid(NS, 64);
const EG_VISIT_NO_LOCKER = fixtureUuid(NS, 65);
const EG_DOC_MKT = fixtureUuid(NS, 66);

const HMAC_SECRET = "batch491-cross-pkg-hmac-secret-0123456789";
const TEST_ENCRYPTION_KEY = "batch491-backup-enc-key-32bytes!";
const FULL_WEEK_HOURS = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
	weekday,
	enabled: true,
	start: "09:00",
	end: "18:00",
}));

function buildFutureDateYmd(offsetDays = 2): string {
	return shiftCalendarDay(formatDateKeyInTimeZone(new Date(), "UTC"), offsetDays);
}

describe("Batch491 — P1 Callcenter, EGISZ, Aggregators & Electron HMAC Parity (6G)", { concurrency: 1 }, () => {
	let egiszApp: FastifyInstance;
	let hmacServer: FastifyInstance;
	let hmacBaseUrl = "";
	let tempDir = "";
	let orgNetInv1Id = "";
	let orgNetInv2Id = "";

	let headersOwnerInvestor: Record<string, string> = {};
	let headersOwnerDentist: Record<string, string> = {};
	let headersDoctorReal: Record<string, string> = {};
	let headersDoctorNonMed: Record<string, string> = {};
	let headersStaleOwnerInv: Record<string, string> = {};

	const savedEnv: Record<string, string | undefined> = {};

	before(async () => {
		for (const k of [
			"DENTE_DEV_ALLOW_HEADER_ORG",
			"EGISZ_CLINIC_OID",
			"DENTE_WARM_STANDBY_HMAC_SECRET",
			"DENTE_WARM_STANDBY_REQUIRE_HMAC",
			"DENTE_WARM_STANDBY_ORGANIZATION_ID",
			"DENTE_WARM_STANDBY_PULL_TOKEN",
			"CLINIC_ENCRYPTION_KEY",
		]) {
			savedEnv[k] = process.env[k];
		}

		// Ensure deterministic UUIDs unique per run for global uniqueness safety
		orgNetInv1Id = `00000000-0000-4000-8000-${crypto.randomBytes(6).toString("hex")}`;
		orgNetInv2Id = `00000000-0000-4000-8000-${crypto.randomBytes(6).toString("hex")}`;

		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.EGISZ_CLINIC_OID = "1.2.643.5.1.13.13.12.2.77.49101";
		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
		process.env.DENTE_WARM_STANDBY_HMAC_SECRET = HMAC_SECRET;
		process.env.DENTE_WARM_STANDBY_REQUIRE_HMAC = "1";
		process.env.DENTE_WARM_STANDBY_ORGANIZATION_ID = ORG_HMAC;
		delete process.env.DENTE_WARM_STANDBY_PULL_TOKEN;

		clearStandbyHmacReplayCacheForTest();
		tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-b491-"));

		await purgeFixtureOrganizations([ORG_NET, ORG_SOLO, ORG_EGISZ, ORG_HMAC]);

		await withFixtureTenant(ORG_NET, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_NET,
				name: "Batch491 Multi Clinic",
				loginId: `b491-net-${Date.now()}`,
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_NET,
				organizationId: ORG_NET,
				name: "Филиал Сеть 491",
				address: "г. Казань, ул. Баумана, 10",
				phone: "+78432001020",
				timezone: "UTC",
			});
			await tx.insert(chairs).values({
				id: CHAIR_NET,
				organizationId: ORG_NET,
				clinicId: CLINIC_NET,
				name: "Кабинет 1",
				isActive: true,
			});
			await tx.insert(users).values([
				{
					id: orgNetInv1Id,
					organizationId: ORG_NET,
					fullName: "Инвестор Первый 491",
					role: "owner",
					isActive: true,
					isMedicalWorker: false,
					specialties: [],
					workingHours: FULL_WEEK_HOURS,
				},
				{
					id: orgNetInv2Id,
					organizationId: ORG_NET,
					fullName: "Инвестор Второй 491",
					role: "owner",
					isActive: true,
					isMedicalWorker: false,
					specialties: [],
					workingHours: FULL_WEEK_HOURS,
				},
				{
					id: NET_ACCOUNTANT,
					organizationId: ORG_NET,
					fullName: "Бухгалтер По умолчанию 491",
					role: "accountant",
					isActive: true,
					// Omit isMedicalWorker to exercise PG18 DEFAULT true directly
					workingHours: FULL_WEEK_HOURS,
				},
				{
					id: NET_MARKETER,
					organizationId: ORG_NET,
					fullName: "Маркетолог По умолчанию 491",
					role: "marketer",
					isActive: true,
					workingHours: FULL_WEEK_HOURS,
				},
				{
					id: NET_ADMIN,
					organizationId: ORG_NET,
					fullName: "Админ Без Спец 491",
					role: "admin",
					isActive: true,
					specialties: [],
					workingHours: FULL_WEEK_HOURS,
				},
				{
					id: NET_CALLCENTER,
					organizationId: ORG_NET,
					fullName: "Оператор КЦ 491",
					role: "call_center",
					isActive: true,
					workingHours: FULL_WEEK_HOURS,
				},
				{
					id: NET_DOCTOR_NON_MED,
					organizationId: ORG_NET,
					fullName: "Врач НеМед 491",
					role: "doctor",
					isActive: true,
					isMedicalWorker: false,
					specialties: ["therapist"],
					workingHours: FULL_WEEK_HOURS,
				},
				{
					id: NET_DOCTOR,
					organizationId: ORG_NET,
					fullName: "Врач Терапевт 491",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
					specialties: ["therapist"],
					workingHours: FULL_WEEK_HOURS,
				},
				{
					id: NET_HEAD_DOCTOR,
					organizationId: ORG_NET,
					fullName: "Главврач 491",
					role: "head_doctor",
					isActive: true,
					isMedicalWorker: true,
					specialties: ["surgeon"],
					workingHours: FULL_WEEK_HOURS,
				},
			]);
			await tx.insert(serviceCatalogItems).values({
				id: fixtureUuid(NS, 70),
				organizationId: ORG_NET,
				code: "B491-CONS",
				title: "Консультация 491",
				category: "consultation",
				specialty: "therapist",
				priceKopecks: 200_000n,
				basePriceKopecks: 200_000n,
				durationMinutes: 30,
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO,
				name: "Batch491 Solo Clinic",
				loginId: `b491-solo-${Date.now()}`,
				clinicMode: "solo_doctor",
			});
			await tx.insert(clinics).values({
				id: CLINIC_SOLO,
				organizationId: ORG_SOLO,
				name: "Кабинет Соло 491",
				address: "г. Самара, ул. Ленина, 5",
				phone: "+78462001020",
				timezone: "UTC",
			});
			await tx.insert(chairs).values({
				id: CHAIR_SOLO,
				organizationId: ORG_SOLO,
				clinicId: CLINIC_SOLO,
				name: "Кресло 1",
				isActive: true,
			});
			await tx.insert(users).values([
				{
					id: SOLO_OWNER,
					organizationId: ORG_SOLO,
					fullName: "Владелец Соло Стоматолог 491",
					role: "owner",
					isActive: true,
					isMedicalWorker: true,
					specialties: [],
					workingHours: FULL_WEEK_HOURS,
				},
				{
					id: SOLO_ACCOUNTANT,
					organizationId: ORG_SOLO,
					fullName: "Соло Бухгалтер 491",
					role: "accountant",
					isActive: true,
					workingHours: FULL_WEEK_HOURS,
				},
				{
					id: SOLO_MARKETER,
					organizationId: ORG_SOLO,
					fullName: "Соло Маркетолог 491",
					role: "marketer",
					isActive: true,
					workingHours: FULL_WEEK_HOURS,
				},
				{
					id: SOLO_DOCTOR_NON_MED,
					organizationId: ORG_SOLO,
					fullName: "Соло НеМед Врач 491",
					role: "doctor",
					isActive: true,
					isMedicalWorker: false,
					specialties: ["therapist"],
					workingHours: FULL_WEEK_HOURS,
				},
			]);
			await tx.insert(serviceCatalogItems).values({
				id: fixtureUuid(NS, 71),
				organizationId: ORG_SOLO,
				code: "B491-SOLO-CONS",
				title: "Консультация соло 491",
				category: "consultation",
				specialty: "universal",
				priceKopecks: 150_000n,
				basePriceKopecks: 150_000n,
				durationMinutes: 30,
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_EGISZ, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_EGISZ,
				name: "Batch491 EGISZ Clinic",
				loginId: `b491-egisz-${Date.now()}`,
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_EGISZ,
				organizationId: ORG_EGISZ,
				name: "Филиал ЕГИСЗ 491",
				timezone: "UTC",
			});
			await tx.insert(users).values([
				{
					id: EG_OWNER_INVESTOR,
					organizationId: ORG_EGISZ,
					fullName: "Владелец Инвестор 491",
					role: "owner",
					isActive: true,
					isMedicalWorker: false,
					specialties: [],
				},
				{
					id: EG_OWNER_DENTIST,
					organizationId: ORG_EGISZ,
					fullName: "Владелец Стоматолог 491",
					role: "owner",
					isActive: true,
					isMedicalWorker: true,
					specialties: ["therapist"],
				},
				{
					id: EG_ACCOUNTANT,
					organizationId: ORG_EGISZ,
					fullName: "Бухгалтер ЕГИСЗ 491",
					role: "accountant",
					isActive: true,
					// PG18 default is_medical_worker = true
				},
				{
					id: EG_MARKETER,
					organizationId: ORG_EGISZ,
					fullName: "Маркетолог ЕГИСЗ 491",
					role: "marketer",
					isActive: true,
					// PG18 default is_medical_worker = true
				},
				{
					id: EG_BARE_ADMIN,
					organizationId: ORG_EGISZ,
					fullName: "Админ Без Клин Роли 491",
					role: "admin",
					isActive: true,
					canSignMedicalRecords: false,
					specialties: [],
				},
				{
					id: EG_DOCTOR_REAL,
					organizationId: ORG_EGISZ,
					fullName: "Врач Лечащий 491",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					specialties: ["therapist"],
				},
				{
					id: EG_DOCTOR_NON_MED,
					organizationId: ORG_EGISZ,
					fullName: "Врач Флаг False 491",
					role: "doctor",
					isActive: true,
					isMedicalWorker: false,
					canSignMedicalRecords: true,
					specialties: ["therapist"],
				},
			]);
			await tx.insert(patients).values({
				id: EG_PATIENT,
				organizationId: ORG_EGISZ,
				fullName: "Пациент Егисз 491",
				birthDate: "1992-03-14",
				phone: "+79004910001",
				administrativeProfile: { snils: "112-233-445 95", gender: "male" },
			});
			await tx.insert(visits).values([
				{ id: EG_VISIT_ACC_LOCKER, organizationId: ORG_EGISZ, patientId: EG_PATIENT },
				{ id: EG_VISIT_MKT_LOCKER, organizationId: ORG_EGISZ, patientId: EG_PATIENT },
				{ id: EG_VISIT_ADMIN_LOCKER, organizationId: ORG_EGISZ, patientId: EG_PATIENT },
				{ id: EG_VISIT_DOC_LOCKER, organizationId: ORG_EGISZ, patientId: EG_PATIENT },
				{ id: EG_VISIT_NO_LOCKER, organizationId: ORG_EGISZ, patientId: EG_PATIENT },
			]);
			await tx.insert(visitDiaries).values([
				{
					organizationId: ORG_EGISZ,
					visitId: EG_VISIT_ACC_LOCKER,
					patientId: EG_PATIENT,
					doctorId: null,
					lockedByUserId: EG_ACCOUNTANT,
					isLocked: true,
				},
				{
					organizationId: ORG_EGISZ,
					visitId: EG_VISIT_MKT_LOCKER,
					patientId: EG_PATIENT,
					doctorId: null,
					lockedByUserId: EG_MARKETER,
					isLocked: true,
				},
				{
					organizationId: ORG_EGISZ,
					visitId: EG_VISIT_ADMIN_LOCKER,
					patientId: EG_PATIENT,
					doctorId: null,
					lockedByUserId: EG_BARE_ADMIN,
					isLocked: true,
				},
				{
					organizationId: ORG_EGISZ,
					visitId: EG_VISIT_DOC_LOCKER,
					patientId: EG_PATIENT,
					doctorId: null,
					lockedByUserId: EG_DOCTOR_REAL,
					isLocked: true,
				},
			]);
			await tx.insert(generatedDocuments).values({
				id: EG_DOC_MKT,
				organizationId: ORG_EGISZ,
				patientId: EG_PATIENT,
				visitId: EG_VISIT_MKT_LOCKER,
				kind: "informed_consent",
				title: "СЭМД Маркетолог 491",
				status: "draft",
			});
		});

		await withFixtureTenant(ORG_HMAC, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_HMAC,
				name: "Batch491 Standby HMAC Clinic",
				loginId: `b491-hmac-${Date.now()}`,
			});
		});

		const secret = authTokenSecret();
		const clinicTokEgisz = signToken({ organizationId: ORG_EGISZ }, secret, 3600);
		const sessOwnerInv = await issueStaffSession({
			organizationId: ORG_EGISZ,
			user: { id: EG_OWNER_INVESTOR, fullName: "Владелец Инвестор 491", role: "owner", isMedicalWorker: false },
		});
		const sessOwnerDentist = await issueStaffSession({
			organizationId: ORG_EGISZ,
			user: { id: EG_OWNER_DENTIST, fullName: "Владелец Стоматолог 491", role: "owner", isMedicalWorker: true },
		});
		const sessDocReal = await issueStaffSession({
			organizationId: ORG_EGISZ,
			user: { id: EG_DOCTOR_REAL, fullName: "Врач Лечащий 491", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true },
		});
		const sessDocNonMed = await issueStaffSession({
			organizationId: ORG_EGISZ,
			user: { id: EG_DOCTOR_NON_MED, fullName: "Врач Флаг False 491", role: "doctor", isMedicalWorker: false, canSignMedicalRecords: true },
		});
		// Simulate a stale JWT issued before isMedicalWorker was revoked to false in DB
		const sessStaleOwnerInv = await issueStaffSession({
			organizationId: ORG_EGISZ,
			user: { id: EG_OWNER_INVESTOR, fullName: "Владелец Инвестор 491", role: "owner", isMedicalWorker: true },
		});

		headersOwnerInvestor = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: clinicTokEgisz,
			[STAFF_TOKEN_HEADER]: sessOwnerInv.staffToken,
		};
		headersOwnerDentist = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: clinicTokEgisz,
			[STAFF_TOKEN_HEADER]: sessOwnerDentist.staffToken,
		};
		headersDoctorReal = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: clinicTokEgisz,
			[STAFF_TOKEN_HEADER]: sessDocReal.staffToken,
		};
		headersDoctorNonMed = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: clinicTokEgisz,
			[STAFF_TOKEN_HEADER]: sessDocNonMed.staffToken,
		};
		headersStaleOwnerInv = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: clinicTokEgisz,
			[STAFF_TOKEN_HEADER]: sessStaleOwnerInv.staffToken,
		};

		egiszApp = createTenantTestApp();
		await registerEgiszModularRoutes(egiszApp);
		await egiszApp.ready();

		hmacServer = Fastify();
		await registerWarmLanStandbyRoutes(hmacServer);
		await hmacServer.ready();
		const addr = await hmacServer.listen({ port: 0, host: "127.0.0.1" });
		hmacBaseUrl = addr.replace("[::]", "127.0.0.1");
	});

	after(async () => {
		invalidateYandexMedicineYmlCache(ORG_NET);
		invalidateYandexMedicineYmlCache(ORG_SOLO);
		invalidateStaffSessionCache(EG_OWNER_INVESTOR, ORG_EGISZ);
		invalidateStaffSessionCache(EG_OWNER_DENTIST, ORG_EGISZ);
		invalidateStaffSessionCache(EG_DOCTOR_REAL, ORG_EGISZ);
		invalidateStaffSessionCache(EG_DOCTOR_NON_MED, ORG_EGISZ);
		await egiszApp?.close();
		await hmacServer?.close();
		clearStandbyHmacReplayCacheForTest();
		await purgeFixtureOrganizations([ORG_NET, ORG_SOLO, ORG_EGISZ, ORG_HMAC]);
		if (tempDir) {
			await fsp.rm(tempDir, { recursive: true, force: true });
		}
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	});

	it("1. networkCallcenterScheduleService excludes non-clinical roles with DEFAULT isMedicalWorker=true and includes solo_doctor owner", async () => {
		const targetDate = buildFutureDateYmd(2);

		const netRes = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_NET,
				selectTables: [
					"organizations",
					"clinics",
					"chairs",
					"users",
					"doctor_shift_rosters",
					"appointments",
					"patients",
					"schedule_slot_leases",
					"schedule_time_reservations",
				],
			},
			(tx) =>
				findNetworkAvailableSlotsInTx(tx, {
					organizationId: ORG_NET,
					principalUserId: null,
					query: {
						from: targetDate,
						to: targetDate,
						durationMinutes: 30,
						limit: 200,
					},
				}),
		);

		const netDoctorIds = new Set(netRes.slots.map((s) => s.doctorId));
		assert.equal(netDoctorIds.has(NET_DOCTOR), true, "active doctor must appear");
		assert.equal(netDoctorIds.has(NET_HEAD_DOCTOR), true, "active head_doctor must appear");
		assert.equal(netDoctorIds.has(NET_ACCOUNTANT), false, "accountant with default isMedicalWorker=true must NOT appear");
		assert.equal(netDoctorIds.has(NET_MARKETER), false, "marketer with default isMedicalWorker=true must NOT appear");
		assert.equal(netDoctorIds.has(NET_ADMIN), false, "bare admin with default isMedicalWorker=true must NOT appear");
		assert.equal(netDoctorIds.has(NET_CALLCENTER), false, "call_center with default isMedicalWorker=true must NOT appear");
		assert.equal(netDoctorIds.has(orgNetInv1Id), false, "investor owner must NOT appear");
		assert.equal(netDoctorIds.has(NET_DOCTOR_NON_MED), false, "doctor with isMedicalWorker=false must NOT appear");

		const soloRes = await withTenantReadCtx(ORG_SOLO, (tx) =>
			findNetworkAvailableSlotsInTx(tx, {
				organizationId: ORG_SOLO,
				principalUserId: null,
				query: {
					from: targetDate,
					to: targetDate,
					durationMinutes: 30,
					limit: 100,
				},
			}),
		);
		const soloDoctorIds = new Set(soloRes.slots.map((s) => s.doctorId));
		assert.deepEqual([...soloDoctorIds], [SOLO_OWNER]);
	});

	it("2. egiszRoutes rejects non-clinical locker & non-medical principal even when PG18 isMedicalWorker defaults true", async () => {
		const accLockerRes = await egiszApp.inject({
			method: "POST",
			url: "/api/egisz/send",
			headers: headersOwnerInvestor,
			payload: { patientId: EG_PATIENT, visitId: EG_VISIT_ACC_LOCKER },
		});
		assert.equal(accLockerRes.statusCode, 409, accLockerRes.body);
		assert.equal(accLockerRes.json().error, "DoctorRequired");

		const adminLockerRes = await egiszApp.inject({
			method: "POST",
			url: "/api/egisz/send",
			headers: headersOwnerInvestor,
			payload: { patientId: EG_PATIENT, visitId: EG_VISIT_ADMIN_LOCKER },
		});
		assert.equal(adminLockerRes.statusCode, 409, adminLockerRes.body);
		assert.equal(adminLockerRes.json().error, "DoctorRequired");

		const mktPkgRes = await egiszApp.inject({
			method: "POST",
			url: "/api/egisz/packages",
			headers: { ...headersOwnerInvestor, "idempotency-key": generateUuidV7() },
			payload: {
				visitId: EG_VISIT_MKT_LOCKER,
				documentId: EG_DOC_MKT,
				documentVersion: 1,
				xmlCanonicalPayload:
					'<?xml version="1.0" encoding="UTF-8"?><ClinicalDocument xmlns="urn:hl7-org:v3"/>',
				doctorSignature: {
					signatureBase64: "MIIBagYJKoZIhvcNAQcCoIIBWzCCAVcCAQEx",
					certificateSerialNumber: "20267704911",
					certificateSubject: "Врач Тест",
					signedAt: "2026-12-20T10:00:00.000Z",
					algorithmOid: "1.2.643.7.1.1.1.1",
				},
				metadata: {
					patientSnils: "11223344595",
					clinicOid: "1.2.643.5.1.13.13.12.2.77.49101",
					docTypeNsiCode: "108",
				},
			},
		});
		assert.equal(mktPkgRes.statusCode, 409, mktPkgRes.body);
		assert.equal(mktPkgRes.json().error, "DoctorRequired");

		// Positive locker: locked by real doctor -> passes doctor attribution check (reaches 422 DiagnosisIcd10Required)
		const docLockerRes = await egiszApp.inject({
			method: "POST",
			url: "/api/egisz/send",
			headers: headersOwnerInvestor,
			payload: { patientId: EG_PATIENT, visitId: EG_VISIT_DOC_LOCKER },
		});
		assert.equal(docLockerRes.statusCode, 422, docLockerRes.body);
		assert.equal(docLockerRes.json().error, "DiagnosisIcd10Required");

		// Principal checks when visit has no diary/appointment doctor:
		const invPrincipalRes = await egiszApp.inject({
			method: "POST",
			url: "/api/egisz/send",
			headers: headersOwnerInvestor,
			payload: { patientId: EG_PATIENT, visitId: EG_VISIT_NO_LOCKER },
		});
		assert.equal(invPrincipalRes.statusCode, 409, invPrincipalRes.body);
		assert.equal(invPrincipalRes.json().error, "DoctorRequired");

		const nonMedDocPrincipalRes = await egiszApp.inject({
			method: "POST",
			url: "/api/egisz/send",
			headers: headersDoctorNonMed,
			payload: { patientId: EG_PATIENT, visitId: EG_VISIT_NO_LOCKER },
		});
		assert.equal(nonMedDocPrincipalRes.statusCode, 409, nonMedDocPrincipalRes.body);
		assert.equal(nonMedDocPrincipalRes.json().error, "DoctorRequired");

		const staleInvPrincipalRes = await egiszApp.inject({
			method: "POST",
			url: "/api/egisz/send",
			headers: headersStaleOwnerInv,
			payload: { patientId: EG_PATIENT, visitId: EG_VISIT_NO_LOCKER },
		});
		assert.equal(staleInvPrincipalRes.statusCode, 409, staleInvPrincipalRes.body);
		assert.equal(staleInvPrincipalRes.json().error, "DoctorRequired");

		// Legal owner-dentist and real doctor pass doctor attribution check (-> 422 SignedDiaryRequired)
		const ownerDentistRes = await egiszApp.inject({
			method: "POST",
			url: "/api/egisz/send",
			headers: headersOwnerDentist,
			payload: { patientId: EG_PATIENT, visitId: EG_VISIT_NO_LOCKER },
		});
		assert.equal(ownerDentistRes.statusCode, 422, ownerDentistRes.body);
		assert.equal(ownerDentistRes.json().error, "SignedDiaryRequired");

		const doctorRealRes = await egiszApp.inject({
			method: "POST",
			url: "/api/egisz/send",
			headers: headersDoctorReal,
			payload: { patientId: EG_PATIENT, visitId: EG_VISIT_NO_LOCKER },
		});
		assert.equal(doctorRealRes.statusCode, 422, doctorRealRes.body);
		assert.equal(doctorRealRes.json().error, "SignedDiaryRequired");
	});

	it("3. Aggregators (publicSlotsCalculator, webhookDoctorResolver, yandexMedicineYmlFeed) use BOOKABLE_CLINICAL_ROLES + isBookableClinician", async () => {
		const dateYmd = buildFutureDateYmd(2);

		// SOLO: owner with empty specialties is bookable/listed; accountant/marketer/non-med doctor excluded
		const soloSlots = await withTenantReadCtx(ORG_SOLO, (tx) =>
			calculatePublicSlotsForAggregatorInTx(tx, {
				organizationId: ORG_SOLO,
				channel: "yandex_maps",
				query: { startDate: dateYmd, endDate: dateYmd, durationMinutes: 30 },
			}),
		);
		assert.deepEqual(
			soloSlots.doctors.map((d) => d.doctorId),
			[SOLO_OWNER],
		);
		assert.ok(soloSlots.totalAvailableSlots > 0);

		const soloWebhookFallback = await withTenantReadCtx(ORG_SOLO, (tx) =>
			resolveDoctorForWebhookInTx(tx, ORG_SOLO, undefined),
		);
		assert.deepEqual(soloWebhookFallback, { ok: true, doctorId: SOLO_OWNER });

		const soloWebhookAcc = await withTenantReadCtx(ORG_SOLO, (tx) =>
			resolveDoctorForWebhookInTx(tx, ORG_SOLO, SOLO_ACCOUNTANT),
		);
		assert.equal(soloWebhookAcc.ok, false);
		if (!soloWebhookAcc.ok) {
			assert.equal(soloWebhookAcc.statusCode, 404);
			assert.equal(soloWebhookAcc.error, "DoctorNotFound");
		}

		const soloWebhookNonMedDoc = await withTenantReadCtx(ORG_SOLO, (tx) =>
			resolveDoctorForWebhookInTx(tx, ORG_SOLO, SOLO_DOCTOR_NON_MED),
		);
		assert.equal(soloWebhookNonMedDoc.ok, false);
		if (!soloWebhookNonMedDoc.ok) {
			assert.equal(soloWebhookNonMedDoc.statusCode, 404);
			assert.equal(soloWebhookNonMedDoc.error, "DoctorNotFound");
		}

		const soloYml = await withTenantReadCtx(ORG_SOLO, (tx) =>
			generateYandexMedicineYmlFeed(tx, {
				organizationId: ORG_SOLO,
				orgSlug: "b491-solo",
				bypassCache: true,
			}),
		);
		assert.ok(soloYml.xml.includes(`id="doc-${SOLO_OWNER}"`));
		assert.equal(soloYml.xml.includes(`doc-${SOLO_ACCOUNTANT}`), false);
		assert.equal(soloYml.xml.includes(`doc-${SOLO_MARKETER}`), false);
		assert.equal(soloYml.xml.includes(`doc-${SOLO_DOCTOR_NON_MED}`), false);

		// MULTI: 2 investor owners sort before real doctor/head_doctor; both investors & non-clinical roles excluded
		const netSlots = await withTenantReadCtx(ORG_NET, (tx) =>
			calculatePublicSlotsForAggregatorInTx(tx, {
				organizationId: ORG_NET,
				channel: "yandex_maps",
				query: { startDate: dateYmd, endDate: dateYmd, durationMinutes: 30 },
			}),
		);
		const netSlotIds = new Set(netSlots.doctors.map((d) => d.doctorId));
		assert.equal(netSlotIds.has(NET_DOCTOR), true);
		assert.equal(netSlotIds.has(NET_HEAD_DOCTOR), true);
		assert.equal(netSlotIds.has(orgNetInv1Id), false);
		assert.equal(netSlotIds.has(orgNetInv2Id), false);
		assert.equal(netSlotIds.has(NET_ACCOUNTANT), false);
		assert.equal(netSlotIds.has(NET_MARKETER), false);
		assert.equal(netSlotIds.has(NET_ADMIN), false);
		assert.equal(netSlotIds.has(NET_CALLCENTER), false);
		assert.equal(netSlotIds.has(NET_DOCTOR_NON_MED), false);

		const netInvExplicitSlots = await withTenantReadCtx(ORG_NET, (tx) =>
			calculatePublicSlotsForAggregatorInTx(tx, {
				organizationId: ORG_NET,
				channel: "yandex_maps",
				query: { startDate: dateYmd, endDate: dateYmd, durationMinutes: 30, doctorId: orgNetInv1Id },
			}),
		);
		assert.equal(netInvExplicitSlots.doctors.length, 0);
		assert.equal(netInvExplicitSlots.totalAvailableSlots, 0);

		// Explicit UUID to investor owner rejected by webhookDoctorResolver
		const netWebhookInv = await withTenantReadCtx(ORG_NET, (tx) =>
			resolveDoctorForWebhookInTx(tx, ORG_NET, orgNetInv1Id),
		);
		assert.equal(netWebhookInv.ok, false);
		if (!netWebhookInv.ok) assert.equal(netWebhookInv.statusCode, 404);

		// Deactivate NET_DOCTOR temporarily: with 2 investor owners sorting first + 1 real head_doctor,
		// fallback MUST still resolve NET_HEAD_DOCTOR (proves no .limit(2) truncation before filtering).
		await withFixtureTenant(ORG_NET, async (tx) => {
			await tx
				.update(users)
				.set({ isActive: false })
				.where(eqUserId(NET_DOCTOR));
		});
		try {
			const netFallbackOne = await withTenantReadCtx(ORG_NET, (tx) =>
				resolveDoctorForWebhookInTx(tx, ORG_NET, undefined),
			);
			assert.deepEqual(netFallbackOne, { ok: true, doctorId: NET_HEAD_DOCTOR });
		} finally {
			await withFixtureTenant(ORG_NET, async (tx) => {
				await tx
					.update(users)
					.set({ isActive: true })
					.where(eqUserId(NET_DOCTOR));
			});
		}

		const netYml = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_NET,
				selectTables: ["organizations", "clinics", "users", "service_catalog_items"],
			},
			(tx) =>
				generateYandexMedicineYmlFeed(tx, {
					organizationId: ORG_NET,
					orgSlug: "b491-net",
					bypassCache: true,
				}),
		);
		assert.ok(netYml.xml.includes(`id="doc-${NET_DOCTOR}"`));
		assert.ok(netYml.xml.includes(`id="doc-${NET_HEAD_DOCTOR}"`));
		assert.equal(netYml.xml.includes(`doc-${orgNetInv1Id}`), false);
		assert.equal(netYml.xml.includes(`doc-${NET_ACCOUNTANT}`), false);
		assert.equal(netYml.xml.includes(`doc-${NET_DOCTOR_NON_MED}`), false);
		assert.equal(netYml.xml.includes(`doc-${SOLO_OWNER}`), false, "FORCE RLS must isolate ORG_SOLO from ORG_NET YML");
	});

	it("4. Real Electron warmLanStandbyDaemon HMAC client handshakes end-to-end with Fastify REQUIRE_HMAC=1", async () => {
		const nodeId = "b491-standby-node-01";
		const primaryNodeId = "b491-primary-node-01";
		const daemon = createWarmLanStandbyDaemon({
			userDataDir: path.join(tempDir, "standby-hmac-e2e"),
			primaryServerUrl: hmacBaseUrl,
			nodeId,
			hmacSecret: HMAC_SECRET,
			organizationId: ORG_HMAC,
			displayName: "Резервный ПК 491",
		});

		try {
			// Register an offline primary (heartbeat aged 120s in the past) so non-emergency promote succeeds
			await withTenantWriteCtx(ORG_HMAC, async (tx) => {
				const { registerWarmStandbyNodeInTx } = await import("../../services/sync/warmLanStandbyService.js");
				await registerWarmStandbyNodeInTx(
					tx,
					ORG_HMAC,
					{
						nodeId: primaryNodeId,
						displayName: "Главный ПК 491",
						lanOrigin: "https://192.168.10.20:4443",
						role: "primary",
						lastSyncedSeqId: 0,
					},
					null,
					Date.now() - 120_000,
				);
			});

			// 1. Register + heartbeat via real HMAC client (no authToken!)
			const promoteBeforeReg = await daemon.promoteViaApi({
				clusterApiUrl: hmacBaseUrl,
				standbyNodeId: nodeId,
				expectedFencingEpoch: 1,
				reason: "primary_down_before_reg",
			});
			assert.equal(promoteBeforeReg.ok, false);
			assert.equal(promoteBeforeReg.statusCode, 404, "automatic promote must send forceEmergency=false (not 403!)");

			// Register standby via daemon heartbeat autoRegister flow
			const snapRes = await fetch(`${hmacBaseUrl}/api/network/lan-standby/status`);
			assert.equal(snapRes.status, 401);

			// Real daemon calls promoteViaApi with explicit forceEmergency:true -> server MUST reject 403 STANDBY_EMERGENCY_REQUIRES_STAFF
			const emergencyRes = await daemon.promoteViaApi({
				clusterApiUrl: hmacBaseUrl,
				standbyNodeId: nodeId,
				expectedFencingEpoch: 1,
				reason: "attempt_emergency_via_hmac",
				forceEmergency: true,
			});
			assert.equal(emergencyRes.ok, false);
			assert.equal(emergencyRes.statusCode, 403);

			// Register standby node via real daemon register flow by using fake backup GET handler wrapped around real Fastify routes
			const origFetch = globalThis.fetch;
			const snapBytes = Buffer.concat([Buffer.from("DENTETB2\x00\x01"), crypto.randomBytes(64)]);
			const snapSha = crypto.createHash("sha256").update(snapBytes).digest("hex");
			const e2eDaemon = createWarmLanStandbyDaemon({
				userDataDir: path.join(tempDir, "standby-hmac-full"),
				primaryServerUrl: hmacBaseUrl,
				nodeId,
				hmacSecret: HMAC_SECRET,
				organizationId: ORG_HMAC,
				displayName: "Резервный ПК 491",
				fetchFn: async (input: RequestInfo | URL, init?: RequestInit) => {
					const url = String(input);
					if (url.includes("/api/backup/snapshot")) {
						return new Response(snapBytes, {
							status: 200,
							headers: {
								"content-type": "application/octet-stream",
								"x-dente-snapshot-sha256": snapSha,
								"x-dente-fencing-epoch": "1",
								"x-dente-db-change-log-seq-id": "0",
							},
						});
					}
					if (url.includes("/api/backup/media-vault/delta")) {
						return new Response(JSON.stringify({ nextSeqId: 0, hasMore: false, items: [] }), {
							status: 200,
							headers: { "content-type": "application/json" },
						});
					}
					return origFetch(input, init);
				},
			});
			try {
				const syncRes = await e2eDaemon.syncOnce();
				assert.equal(syncRes.ok, true, syncRes.error ?? "");
				assert.equal(syncRes.heartbeat?.ok, true, JSON.stringify(syncRes.heartbeat));

				const promoteRes = await e2eDaemon.promoteViaApi({
					clusterApiUrl: hmacBaseUrl,
					standbyNodeId: nodeId,
					expectedFencingEpoch: 1,
					reason: "primary_unreachable_auto_failover",
				});
				assert.equal(promoteRes.ok, true, JSON.stringify(promoteRes));
				assert.equal(promoteRes.payload?.newFencingEpoch, 2);
			} finally {
				e2eDaemon.stop();
			}
		} finally {
			daemon.stop();
		}
	});
});

function eqUserId(id: string) {
	return eq(users.id, id);
}
