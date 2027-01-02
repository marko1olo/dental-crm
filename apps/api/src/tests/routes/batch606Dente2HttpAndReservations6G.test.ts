/**
 * batch606Dente2HttpAndReservations6G.test.ts
 *
 * Batch606 real PG18 + Fastify HTTP + FORCE RLS tests:
 * 1. ROT-AUDIT55-01 HTTP end-to-end: `POST /api/licensing/offline-certificate` accepts trimmed
 *    `DENTE2.<payload>.<sig>` string tokens (Control Plane `issueLicenseTokenV2`) AND legacy JSON v1
 *    certificates, persists to PG18 + `audit_events`, preserves pre-PIN field stripping (B596),
 *    enforces RBAC / `requireStaffToken` / `.strict()` / max length DoS guard / prefix validation,
 *    and rejects tampered sig/payload, cross-org (403), and legacy `DENTE1.` (400 UnsupportedLicenseVersion).
 * 2. B593 leftover — `appointmentErrors.findSuggestedAvailableSlots`: bounded date window + deterministic
 *    ORDER BY + `SCHEDULE_RESERVATIONS_QUERY_LIMIT` (2000) despite >2000 stale 2024 rows, wildcard
 *    `"*"` / `"Все кресла"` / `"ALL"`, 3 timezones around midnight (`Europe/Moscow`, `Europe/Samara`,
 *    `Asia/Vladivostok`), and `logger.warn` on truncation.
 * 3. B593 leftover — `networkCallcenterScheduleService.findNetworkAvailableSlotsInTx`: bounded date window
 *    + `SCHEDULE_RESERVATIONS_QUERY_LIMIT` despite >2000 stale 2024 rows, wildcard matching even when
 *    clinic has 0 chairs (`chairName === null`), case-insensitive chair matching, and `parseReservationInstant`
 *    for ISO + offset-less local timestamps across 3 timezones.
 */

import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	computeGraceUntilIso,
	getPlanEntitlements,
	issueLicenseTokenV1Legacy,
	issueLicenseTokenV2,
} from "../../../../control-plane/src/services/licenseTokenV2.js";
import { SCHEDULE_RESERVATIONS_QUERY_LIMIT } from "../../db/appointmentsQueryModules/scheduleReservationLockHelpers.js";
import { endPool } from "../../db/client.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	auditEvents,
	chairs,
	clinics,
	organizations,
	organizationSubscriptions,
	scheduleTimeReservations,
	users,
} from "../../db/schema.js";
import { findSuggestedAvailableSlots } from "../../routes/appointmentErrors.js";
import { registerLicensingRoutes } from "../../routes/licensingRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signOfflineLicenseCertificate } from "../../services/licensing/index.js";
import { findNetworkAvailableSlotsInTx } from "../../services/network/networkCallcenterScheduleService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const RUN_NONCE = randomUUID().slice(0, 8);
const NS = `batch606_${RUN_NONCE}`;

const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_SCHED = fixtureUuid(NS, 3);
const ORG_CHAIRLESS = fixtureUuid(NS, 4);
const ORG_TRUNC = fixtureUuid(NS, 5);

const OWNER_A = fixtureUuid(NS, 11);
const DOCTOR_A = fixtureUuid(NS, 12);
const OWNER_B = fixtureUuid(NS, 13);

const SCHED_CLINIC_MSK = fixtureUuid(NS, 21);
const SCHED_CLINIC_SAM = fixtureUuid(NS, 22);
const SCHED_CLINIC_VLAD = fixtureUuid(NS, 23);
const SCHED_CHAIR_MSK = fixtureUuid(NS, 24);
const SCHED_CHAIR_SAM = fixtureUuid(NS, 25);
const SCHED_CHAIR_VLAD = fixtureUuid(NS, 26);
const SCHED_DOC_MSK = fixtureUuid(NS, 27);
const SCHED_DOC_SAM = fixtureUuid(NS, 28);
const SCHED_DOC_VLAD = fixtureUuid(NS, 29);

const CHAIRLESS_CLINIC = fixtureUuid(NS, 41);
const CHAIRLESS_DOC = fixtureUuid(NS, 42);

const TRUNC_CLINIC = fixtureUuid(NS, 51);
const TRUNC_CHAIR = fixtureUuid(NS, 52);
const TRUNC_DOC = fixtureUuid(NS, 53);

const ALL_ORGS = [ORG_A, ORG_B, ORG_SCHED, ORG_CHAIRLESS, ORG_TRUNC] as const;

const WORKING_HOURS_ALL_WEEK = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
	weekday,
	enabled: true,
	start: "00:00",
	end: "23:59",
}));

const CLINIC_SCHEDULE_FULL_DAY = {
	workdayStart: "00:00",
	workdayEnd: "23:00",
	workingDays: [0, 1, 2, 3, 4, 5, 6],
	appointmentBufferMinutes: 0,
	days: Object.fromEntries(
		[0, 1, 2, 3, 4, 5, 6].map((d) => [
			String(d),
			{ enabled: true, start: "00:00", end: "23:00" },
		]),
	),
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseJsonObject(payload: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(payload);
	assert.ok(isRecord(parsed), "Expected JSON object response");
	return parsed;
}

function tamperTokenPayload(
	token: string,
	mutate: (payload: Record<string, unknown>) => void,
): string {
	const parts = token.split(".");
	const decoded: unknown = JSON.parse(
		Buffer.from(parts[1] ?? "", "base64url").toString("utf8"),
	);
	assert.ok(isRecord(decoded));
	mutate(decoded);
	const tamperedB64 = Buffer.from(JSON.stringify(decoded), "utf8").toString("base64url");
	return `${parts[0]}.${tamperedB64}.${parts[2]}`;
}

async function seedStaleReservations(
	orgId: string,
	count: number,
	chairName: string,
	startTime: string,
	endTime: string,
): Promise<void> {
	const chunkSize = 250;
	await withFixtureTenant(orgId, async (tx) => {
		for (let offset = 0; offset < count; offset += chunkSize) {
			const batch = Array.from(
				{ length: Math.min(chunkSize, count - offset) },
				(_, idx) => ({
					organizationId: orgId,
					chairName,
					reservationType: "maintenance",
					startTime,
					endTime,
					bookingLocked: true,
					note: `b606-row-${offset + idx}`,
				}),
			);
			await tx.insert(scheduleTimeReservations).values(batch);
		}
	});
}

describe("Batch606 — DENTE2 HTTP door, bounded reservations & 3-TZ midnight", { concurrency: 1 }, () => {
	const keyPairA = generateKeyPairSync("ed25519");
	const pubPemA = keyPairA.publicKey.export({ type: "spki", format: "pem" }).toString();
	const privPemA = keyPairA.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
	const keyRing = new Map<string, string>([["cp-b606-k1", pubPemA]]);

	let simulatedNow = new Date("2026-12-15T12:00:00.000Z");
	let app: FastifyInstance;
	let clinicTokenA = "";
	let ownerTokenA = "";
	let doctorTokenA = "";
	let clinicTokenB = "";
	let ownerTokenB = "";

	before(async () => {
		await purgeFixtureOrganizations([...ALL_ORGS]);

		// Licensing fixture orgs
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника B606 A",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values([
				{
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Владелец B606 A",
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Врач B606 A",
					role: "doctor",
					isActive: true,
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника B606 B",
				clinicMode: "solo_doctor",
			});
			await tx.insert(users).values({
				id: OWNER_B,
				organizationId: ORG_B,
				fullName: "Владелец B606 B",
				role: "owner",
				isActive: true,
			});
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A }, secret, 3600);
		clinicTokenB = signToken({ organizationId: ORG_B }, secret, 3600);
		ownerTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: OWNER_A, fullName: "Владелец B606 A", role: "owner" },
			})
		).staffToken;
		doctorTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: DOCTOR_A, fullName: "Врач B606 A", role: "doctor" },
			})
		).staffToken;
		ownerTokenB = (
			await issueStaffSession({
				organizationId: ORG_B,
				user: { id: OWNER_B, fullName: "Владелец B606 B", role: "owner" },
			})
		).staffToken;

		// Multi-TZ schedule org (Moscow UTC+3, Samara UTC+4, Vladivostok UTC+10)
		await withFixtureTenant(ORG_SCHED, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SCHED,
				name: "Сеть B606 3-TZ",
				clinicMode: "network_clinic",
				clinicSchedule: CLINIC_SCHEDULE_FULL_DAY,
			});
			await tx.insert(clinics).values([
				{
					id: SCHED_CLINIC_MSK,
					organizationId: ORG_SCHED,
					name: "Филиал Москва",
					timezone: "Europe/Moscow",
				},
				{
					id: SCHED_CLINIC_SAM,
					organizationId: ORG_SCHED,
					name: "Филиал Самара",
					timezone: "Europe/Samara",
				},
				{
					id: SCHED_CLINIC_VLAD,
					organizationId: ORG_SCHED,
					name: "Филиал Владивосток",
					timezone: "Asia/Vladivostok",
				},
			]);
			await tx.insert(chairs).values([
				{
					id: SCHED_CHAIR_MSK,
					organizationId: ORG_SCHED,
					clinicId: SCHED_CLINIC_MSK,
					name: "Кресло 1",
					isActive: true,
				},
				{
					id: SCHED_CHAIR_SAM,
					organizationId: ORG_SCHED,
					clinicId: SCHED_CLINIC_SAM,
					name: "Кресло 1",
					isActive: true,
				},
				{
					id: SCHED_CHAIR_VLAD,
					organizationId: ORG_SCHED,
					clinicId: SCHED_CLINIC_VLAD,
					name: "Кресло 1",
					isActive: true,
				},
			]);
			await tx.insert(users).values([
				{
					id: SCHED_DOC_MSK,
					organizationId: ORG_SCHED,
					fullName: "Врач Москва",
					role: "doctor",
					specialties: ["therapy"],
					allowedClinicIds: [SCHED_CLINIC_MSK],
					isMedicalWorker: true,
					isActive: true,
					workingHours: WORKING_HOURS_ALL_WEEK,
				},
				{
					id: SCHED_DOC_SAM,
					organizationId: ORG_SCHED,
					fullName: "Врач Самара",
					role: "doctor",
					specialties: ["therapy"],
					allowedClinicIds: [SCHED_CLINIC_SAM],
					isMedicalWorker: true,
					isActive: true,
					workingHours: WORKING_HOURS_ALL_WEEK,
				},
				{
					id: SCHED_DOC_VLAD,
					organizationId: ORG_SCHED,
					fullName: "Врач Владивосток",
					role: "doctor",
					specialties: ["therapy"],
					allowedClinicIds: [SCHED_CLINIC_VLAD],
					isMedicalWorker: true,
					isActive: true,
					workingHours: WORKING_HOURS_ALL_WEEK,
				},
			]);
		});

		// >2000 stale 2024 rows — strictly exceeds SCHEDULE_RESERVATIONS_QUERY_LIMIT (2000)
		await seedStaleReservations(
			ORG_SCHED,
			SCHEDULE_RESERVATIONS_QUERY_LIMIT + 50,
			"Кресло 1",
			"2024-01-01T01:00:00.000Z",
			"2024-01-01T02:00:00.000Z",
		);

		// Target date window around 2027-06-15 midnight in 3 timezones
		await withFixtureTenant(ORG_SCHED, async (tx) => {
			await tx.insert(scheduleTimeReservations).values([
				// Wildcard "*" at 2027-06-14T22:00Z..23:30Z:
				// - Moscow (+3): 01:00..02:30 on 2027-06-15
				// - Samara (+4): 02:00..03:30 on 2027-06-15
				// - Vladivostok (+10): 08:00..09:30 on 2027-06-15 (previous UTC day!)
				{
					organizationId: ORG_SCHED,
					chairName: "*",
					reservationType: "maintenance",
					startTime: "2027-06-14T22:00:00.000Z",
					endTime: "2027-06-14T23:30:00.000Z",
					bookingLocked: true,
					note: "midnight-star",
				},
				// Wildcard "Все кресла" as local offset-less timestamp (interpreted in each clinic's TZ!)
				// Blocks 09:30..10:30 local in EVERY clinic's own timezone!
				{
					organizationId: ORG_SCHED,
					chairName: "Все кресла",
					reservationType: "meeting",
					startTime: "2027-06-15 09:30",
					endTime: "2027-06-15 10:30",
					bookingLocked: true,
					note: "local-all-chairs-ru",
				},
				// Wildcard "ALL" at 2027-06-15T11:00:00+03:00..12:00:00+03:00 (08:00Z..09:00Z)
				{
					organizationId: ORG_SCHED,
					chairName: "ALL",
					reservationType: "sanitation",
					startTime: "2027-06-15T11:00:00+03:00",
					endTime: "2027-06-15T12:00:00+03:00",
					bookingLocked: true,
					note: "offset-all-en",
				},
				// Case-insensitive specific chair match ("кресло 1" vs "Кресло 1")
				{
					organizationId: ORG_SCHED,
					chairName: "кресло 1",
					reservationType: "maintenance",
					startTime: "2027-06-15T12:00:00+03:00",
					endTime: "2027-06-15T13:00:00+03:00",
					bookingLocked: true,
					note: "lowercase-chair",
				},
			]);
		});

		// Chair-less org (chairName === null in networkCallcenterScheduleService!)
		await withFixtureTenant(ORG_CHAIRLESS, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_CHAIRLESS,
				name: "Клиника без кресел B606",
				clinicMode: "small_clinic",
				clinicSchedule: CLINIC_SCHEDULE_FULL_DAY,
			});
			await tx.insert(clinics).values({
				id: CHAIRLESS_CLINIC,
				organizationId: ORG_CHAIRLESS,
				name: "Филиал без кресел",
				timezone: "Europe/Samara",
			});
			await tx.insert(users).values({
				id: CHAIRLESS_DOC,
				organizationId: ORG_CHAIRLESS,
				fullName: "Врач без кресла",
				role: "doctor",
				specialties: ["therapy"],
				isMedicalWorker: true,
				isActive: true,
				workingHours: WORKING_HOURS_ALL_WEEK,
			});
			await tx.insert(scheduleTimeReservations).values([
				{
					organizationId: ORG_CHAIRLESS,
					chairName: "*",
					reservationType: "maintenance",
					startTime: "2027-06-15T10:00:00+04:00",
					endTime: "2027-06-15T11:00:00+04:00",
					bookingLocked: true,
					note: "chairless-wildcard",
				},
				{
					organizationId: ORG_CHAIRLESS,
					chairName: "Кресло 99",
					reservationType: "maintenance",
					startTime: "2027-06-15T11:00:00+04:00",
					endTime: "2027-06-15T12:00:00+04:00",
					bookingLocked: true,
					note: "other-chair-only",
				},
			]);
		});

		// Truncation-warning org: exactly 2000 rows inside the date window
		await withFixtureTenant(ORG_TRUNC, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_TRUNC,
				name: "Клиника Truncation B606",
				clinicMode: "small_clinic",
				clinicSchedule: CLINIC_SCHEDULE_FULL_DAY,
			});
			await tx.insert(clinics).values({
				id: TRUNC_CLINIC,
				organizationId: ORG_TRUNC,
				name: "Филиал Trunc",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: TRUNC_CHAIR,
				organizationId: ORG_TRUNC,
				clinicId: TRUNC_CLINIC,
				name: "Кресло T1",
				isActive: true,
			});
			await tx.insert(users).values({
				id: TRUNC_DOC,
				organizationId: ORG_TRUNC,
				fullName: "Врач Trunc",
				role: "doctor",
				specialties: ["therapy"],
				isMedicalWorker: true,
				isActive: true,
				workingHours: WORKING_HOURS_ALL_WEEK,
			});
		});
		await seedStaleReservations(
			ORG_TRUNC,
			SCHEDULE_RESERVATIONS_QUERY_LIMIT,
			"Кресло T9",
			"2027-06-15T06:00:00.000Z",
			"2027-06-15T06:15:00.000Z",
		);

		app = await createIdempotentTenantTestApp();
		await registerLicensingRoutes(app, {
			publicKeysByKid: keyRing,
			nowProvider: () => simulatedNow,
		});
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_A, ORG_A);
		invalidateStaffSessionCache(DOCTOR_A, ORG_A);
		invalidateStaffSessionCache(OWNER_B, ORG_B);
		await app?.close();
		try {
			await purgeFixtureOrganizations([...ALL_ORGS]);
		} catch (cleanupErr) {
			// FSTEC append-only audit_events retain FK references to test orgs
			const msg = cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr);
			const cause =
				typeof cleanupErr === "object" && cleanupErr !== null && "cause" in cleanupErr
					? cleanupErr.cause
					: undefined;
			const causeCode =
				typeof cause === "object" && cause !== null && "code" in cause ? String(cause.code) : "";
			const causeMsg =
				typeof cause === "object" && cause !== null && "message" in cause ? String(cause.message) : "";
			if (!`${msg} ${causeCode} ${causeMsg}`.includes("23503")) {
				throw cleanupErr;
			}
		}
		await endPool();
	});

	it("1. POST /api/licensing/offline-certificate accepts trimmed DENTE2. string, persists to PG18 + audit, and preserves B596 pre-PIN status stripping", async () => {
		simulatedNow = new Date("2026-12-15T12:00:00.000Z");
		const orderId = randomUUID();
		const issuedAt = "2026-12-01T00:00:00.000Z";
		const expiresAt = "2026-12-31T00:00:00.000Z";
		const graceUntil = computeGraceUntilIso(expiresAt, 14);
		const ents = getPlanEntitlements("clinic");
		const validDente2 = issueLicenseTokenV2(
			{
				schemaVersion: 2,
				kid: "cp-b606-k1",
				tenantId: ORG_A,
				orderId,
				clinicName: "Клиника B606 A",
				inn: "7707083893",
				planCode: "clinic",
				chairsLimit: 6,
				issuedAt,
				expiresAt,
				graceUntil,
				features: [...ents.features],
				monthlyAiTokenQuota: ents.monthlyAiTokenQuota,
			},
			privPemA,
		);

		// Leading/trailing whitespace & newlines must be trimmed transparently
		const activateRes = await app.inject({
			method: "POST",
			url: "/api/licensing/offline-certificate",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: { certificate: `  \n ${validDente2} \n  ` },
		});
		assert.equal(activateRes.statusCode, 200, activateRes.payload);
		const json = parseJsonObject(activateRes.payload);
		assert.equal(json.success, true);
		const lic = json.license;
		assert.ok(isRecord(lic));
		assert.equal(lic.status, "active");
		assert.equal(lic.planTier, "small_clinic");
		assert.equal(lic.isOfflineVerified, true);
		assert.equal(lic.signatureValid, true);
		assert.equal(lic.licenseId, orderId);
		assert.equal(lic.keyId, "cp-b606-k1");
		assert.equal(lic.maxChairs, 6);
		assert.equal(lic.maxStaff, 30);

		// Persisted in PG18 with trimmed token & audit event
		await withTenantReadCtx(ORG_A, async (tx) => {
			const [subRow] = await tx
				.select()
				.from(organizationSubscriptions)
				.where(eq(organizationSubscriptions.organizationId, ORG_A))
				.limit(1);
			assert.ok(subRow);
			assert.ok(isRecord(subRow.offlineCertificateJson));
			assert.equal(subRow.offlineCertificateJson.format, "DENTE2");
			assert.equal(subRow.offlineCertificateJson.token, validDente2);

			const audits = await tx
				.select({ action: auditEvents.action, reason: auditEvents.reason })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_A),
						eq(auditEvents.action, "offline_certificate_activated"),
					),
				);
			assert.ok(audits.length >= 1);
			assert.ok(audits.some((a) => a.reason?.includes("cp-b606-k1")));
		});

		// B596: pre-PIN clinic_token MUST NOT leak commercial/limit fields
		const prePinRes = await app.inject({
			method: "GET",
			url: "/api/licensing/status",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA },
		});
		assert.equal(prePinRes.statusCode, 200, prePinRes.payload);
		const prePinLic = parseJsonObject(prePinRes.payload).license;
		assert.ok(isRecord(prePinLic));
		assert.equal(prePinLic.status, "active");
		assert.equal(prePinLic.planTier, "small_clinic");
		assert.equal(prePinLic.maxChairs, undefined);
		assert.equal(prePinLic.maxStaff, undefined);
		assert.equal(prePinLic.monthlyPriceKopecks, undefined);
		assert.equal(prePinLic.features, undefined);
		assert.equal(prePinLic.licenseId, undefined);
		assert.equal(prePinLic.keyId, undefined);

		// Expired past grace: soft warning, never locks clinical/cashbox (Mandate 8e)
		simulatedNow = new Date("2027-01-25T12:00:00.000Z");
		const expiredRes = await app.inject({
			method: "POST",
			url: "/api/licensing/offline-certificate",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: { certificate: validDente2 },
		});
		assert.equal(expiredRes.statusCode, 200, expiredRes.payload);
		const expiredLic = parseJsonObject(expiredRes.payload).license;
		assert.ok(isRecord(expiredLic));
		assert.equal(expiredLic.status, "expired_soft_warning");
		assert.equal(expiredLic.cloudSyncEnabled, false);
		assert.equal(expiredLic.aiCloudEnabled, false);
		assert.equal(expiredLic.canReadClinical, true);
		assert.equal(expiredLic.canWriteClinical, true);
		assert.equal(expiredLic.canCheckoutCashbox, true);
	});

	it("2. POST /api/licensing/offline-certificate rejects forged, cross-org, DENTE1, empty, malformed, oversized, extra-key, and unauthorized calls", async () => {
		simulatedNow = new Date("2026-12-15T12:00:00.000Z");
		const ents = getPlanEntitlements("solo");
		const baseToken = issueLicenseTokenV2(
			{
				schemaVersion: 2,
				kid: "cp-b606-k1",
				tenantId: ORG_A,
				orderId: randomUUID(),
				clinicName: "Клиника B606 A",
				inn: "7707083893",
				planCode: "solo",
				chairsLimit: 2,
				issuedAt: "2026-12-01T00:00:00.000Z",
				expiresAt: "2026-12-31T00:00:00.000Z",
				graceUntil: computeGraceUntilIso("2026-12-31T00:00:00.000Z", 14),
				features: [...ents.features],
				monthlyAiTokenQuota: ents.monthlyAiTokenQuota,
			},
			privPemA,
		);

		const authA = {
			[CLINIC_TOKEN_HEADER]: clinicTokenA,
			[STAFF_TOKEN_HEADER]: ownerTokenA,
		};

		// Tampered payload
		const tamperedPayload = tamperTokenPayload(baseToken, (p) => {
			p.chairsLimit = 99;
		});
		const tamperedPayloadRes = await app.inject({
			method: "POST",
			url: "/api/licensing/offline-certificate",
			headers: { ...authA, "idempotency-key": generateUuidV7() },
			payload: { certificate: tamperedPayload },
		});
		assert.equal(tamperedPayloadRes.statusCode, 400, tamperedPayloadRes.payload);
		assert.equal(parseJsonObject(tamperedPayloadRes.payload).error, "InvalidLicenseSignature");

		// Tampered signature
		const parts = baseToken.split(".");
		const sigBuf = Buffer.from(parts[2] ?? "", "base64url");
		sigBuf[0] = (sigBuf[0] ?? 0) ^ 0xff;
		const flippedSigRes = await app.inject({
			method: "POST",
			url: "/api/licensing/offline-certificate",
			headers: { ...authA, "idempotency-key": generateUuidV7() },
			payload: { certificate: `${parts[0]}.${parts[1]}.${sigBuf.toString("base64url")}` },
		});
		assert.equal(flippedSigRes.statusCode, 400, flippedSigRes.payload);
		assert.equal(parseJsonObject(flippedSigRes.payload).error, "InvalidLicenseSignature");

		// Cross-tenant (ORG_B activating ORG_A token) -> 403
		const crossOrgRes = await app.inject({
			method: "POST",
			url: "/api/licensing/offline-certificate",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenB,
				[STAFF_TOKEN_HEADER]: ownerTokenB,
				"idempotency-key": generateUuidV7(),
			},
			payload: { certificate: baseToken },
		});
		assert.equal(crossOrgRes.statusCode, 403, crossOrgRes.payload);
		assert.equal(parseJsonObject(crossOrgRes.payload).error, "LicenseTenantMismatch");

		// Legacy DENTE1 -> 400 UnsupportedLicenseVersion
		const legacyV1 = issueLicenseTokenV1Legacy(
			{
				tenantId: ORG_A,
				orderId: randomUUID(),
				clinicName: "Клиника B606 A",
				inn: "7707083893",
				planCode: "solo",
				chairsLimit: 2,
				issuedAt: "2026-12-01T00:00:00.000Z",
				expiresAt: "2026-12-31T00:00:00.000Z",
			},
			privPemA,
		);
		const v1TokenRes = await app.inject({
			method: "POST",
			url: "/api/licensing/offline-certificate",
			headers: { ...authA, "idempotency-key": generateUuidV7() },
			payload: { certificate: legacyV1 },
		});
		assert.equal(v1TokenRes.statusCode, 400, v1TokenRes.payload);
		assert.equal(parseJsonObject(v1TokenRes.payload).error, "UnsupportedLicenseVersion");

		// Empty, whitespace, wrong prefix, oversized (>16KB), and extra property (.strict())
		for (const badPayload of [
			{ certificate: "" },
			{ certificate: "   \n  " },
			{ certificate: "UNKNOWN.abc.def" },
			{ certificate: `DENTE2.${"A".repeat(16_400)}.BBBB` },
			{ certificate: baseToken, extraField: true },
		]) {
			const res = await app.inject({
				method: "POST",
				url: "/api/licensing/offline-certificate",
				headers: { ...authA, "idempotency-key": generateUuidV7() },
				payload: badPayload,
			});
			assert.equal(res.statusCode, 400, `Expected 400 for ${JSON.stringify(badPayload).slice(0, 80)}`);
		}
		// Explicitly assert Zod route schema rejects unknown prefix BEFORE hitting LicenseServiceError
		const unknownPrefixRes = await app.inject({
			method: "POST",
			url: "/api/licensing/offline-certificate",
			headers: { ...authA, "idempotency-key": generateUuidV7() },
			payload: { certificate: "UNKNOWN.abc.def" },
		});
		assert.equal(unknownPrefixRes.statusCode, 400);
		assert.equal(
			parseJsonObject(unknownPrefixRes.payload).error,
			"ValidationError",
			`Expected ValidationError from route schema, got ${unknownPrefixRes.payload}`,
		);

		// RBAC: doctor rejected with 403
		const doctorRes = await app.inject({
			method: "POST",
			url: "/api/licensing/offline-certificate",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: doctorTokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: { certificate: baseToken },
		});
		assert.equal(doctorRes.statusCode, 403, doctorRes.payload);

		// Pre-PIN clinic_token without staffToken rejected
		const prePinMutRes = await app.inject({
			method: "POST",
			url: "/api/licensing/offline-certificate",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: { certificate: baseToken },
		});
		assert.ok(prePinMutRes.statusCode === 401 || prePinMutRes.statusCode === 403, prePinMutRes.payload);
	});

	it("3. POST /api/licensing/offline-certificate remains backward-compatible with legacy JSON v1 Ed25519 certificate", async () => {
		simulatedNow = new Date("2026-12-15T12:00:00.000Z");
		const v1Cert = signOfflineLicenseCertificate(
			{
				version: 1,
				licenseId: randomUUID(),
				organizationId: ORG_A,
				keyId: "cp-b606-k1",
				planTier: "network",
				maxChairs: 12,
				maxStaff: 60,
				features: ["multi_branch", "cloud_sync"],
				issuedAt: "2026-12-01T00:00:00.000Z",
				expiresAt: "2027-01-15T00:00:00.000Z",
				gracePeriodDays: 14,
				issuer: "DENTE SaaS Control Plane",
			},
			privPemA,
		);

		const res = await app.inject({
			method: "POST",
			url: "/api/licensing/offline-certificate",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: { certificate: v1Cert },
		});
		assert.equal(res.statusCode, 200, res.payload);
		const lic = parseJsonObject(res.payload).license;
		assert.ok(isRecord(lic));
		assert.equal(lic.planTier, "network");
		assert.equal(lic.maxChairs, 12);
		assert.equal(lic.isOfflineVerified, true);
		assert.equal(lic.signatureValid, true);
	});

	it("4. appointmentErrors.findSuggestedAvailableSlots bounds reservations by date window despite >2000 stale rows, honors wildcards/3-TZ, and warns on truncation", async () => {
		// In ORG_SCHED, readClinicWorkdayWindow picks first clinic ordered by (createdAt, id).
		// Check Vladivostok 2027-06-15 directly via slot suggestion around 08:00..12:00 in all 3 TZs.
		// First check against ORG_SCHED (2050 stale 2024 rows must NOT evict active locks!).
		const suggested = await findSuggestedAvailableSlots(ORG_SCHED, {
			doctorUserId: SCHED_DOC_MSK,
			chairId: SCHED_CHAIR_MSK,
			startsAt: "2027-06-15T08:00:00.000Z", // 11:00 MSK (blocked by "ALL" 11:00-12:00+03, then "кресло 1" 12:00-13:00+03)
			endsAt: "2027-06-15T08:30:00.000Z",
		});
		assert.ok(suggested.length > 0, "Expected suggested free slots");
		// 11:30, 12:00, 12:30 MSK are all locked by "ALL" and lowercase "кресло 1"!
		assert.equal(suggested.includes("11:30"), false, `Unexpected blocked slot in ${JSON.stringify(suggested)}`);
		assert.equal(suggested.includes("12:00"), false, `Unexpected blocked slot in ${JSON.stringify(suggested)}`);
		assert.equal(suggested.includes("12:30"), false, `Unexpected blocked slot in ${JSON.stringify(suggested)}`);
		assert.equal(suggested[0], "13:00", `First free MSK slot should be 13:00, got ${JSON.stringify(suggested)}`);

		// Also verify midnight rollover wildcard "*" (2027-06-14T22:00Z..23:30Z) across 3 timezones
		for (const tzCase of [
			{ tz: "Europe/Moscow", start: "2027-06-14T21:30:00.000Z", end: "2027-06-14T22:00:00.000Z", expectedFirst: "02:30" },
			{ tz: "Europe/Samara", start: "2027-06-14T21:30:00.000Z", end: "2027-06-14T22:00:00.000Z", expectedFirst: "03:30" },
			{ tz: "Asia/Vladivostok", start: "2027-06-14T21:30:00.000Z", end: "2027-06-14T22:00:00.000Z", expectedFirst: "10:30" },
		] as const) {
			await withFixtureTenant(ORG_SCHED, async (tx) => {
				await tx
					.update(clinics)
					.set({ timezone: tzCase.tz })
					.where(eq(clinics.organizationId, ORG_SCHED));
			});
			const tzSuggested = await findSuggestedAvailableSlots(ORG_SCHED, {
				doctorUserId: SCHED_DOC_MSK,
				chairId: SCHED_CHAIR_MSK,
				startsAt: tzCase.start,
				endsAt: tzCase.end,
			});
			assert.equal(
				tzSuggested[0],
				tzCase.expectedFirst,
				`Expected first free slot ${tzCase.expectedFirst} in ${tzCase.tz}, got ${JSON.stringify(tzSuggested)}`,
			);
		}
		// Restore original 3 clinic timezones
		await withFixtureTenant(ORG_SCHED, async (tx) => {
			await tx
				.update(clinics)
				.set({ timezone: "Europe/Moscow" })
				.where(eq(clinics.id, SCHED_CLINIC_MSK));
			await tx
				.update(clinics)
				.set({ timezone: "Europe/Samara" })
				.where(eq(clinics.id, SCHED_CLINIC_SAM));
			await tx
				.update(clinics)
				.set({ timezone: "Asia/Vladivostok" })
				.where(eq(clinics.id, SCHED_CLINIC_VLAD));
		});

		// Truncation logger.warn when query hits SCHEDULE_RESERVATIONS_QUERY_LIMIT
		const warnings: Array<{ payload: unknown; msg: string | undefined }> = [];
		const truncSuggested = await findSuggestedAvailableSlots(ORG_TRUNC, {
			doctorUserId: TRUNC_DOC,
			chairId: TRUNC_CHAIR,
			startsAt: "2027-06-15T06:00:00.000Z",
			endsAt: "2027-06-15T06:30:00.000Z",
			logger: {
				error: () => {},
				warn: (obj, msg) => {
					warnings.push({ payload: obj, msg });
				},
			},
		});
		assert.ok(truncSuggested.length > 0);
		assert.equal(warnings.length, 1, "Expected truncation warning when hitting limit=2000");
		assert.ok(isRecord(warnings[0]?.payload));
		assert.equal(warnings[0].payload.limit, SCHEDULE_RESERVATIONS_QUERY_LIMIT);
	});

	it("5. networkCallcenterScheduleService.findNetworkAvailableSlotsInTx bounds reservations, honors wildcards (incl. chairName=null), and parses instants across 3 timezones", async () => {
		const res = await withTenantReadCtx(ORG_SCHED, (tx) =>
			findNetworkAvailableSlotsInTx(tx, {
				organizationId: ORG_SCHED,
				principalUserId: null,
				query: {
					from: "2027-06-15",
					to: "2027-06-15",
					durationMinutes: 30,
					limit: 500,
				},
			}),
		);

		const timesForClinic = (clinicId: string): Set<string> =>
			new Set(res.slots.filter((s) => s.clinicId === clinicId).map((s) => s.localTime));

		const mskTimes = timesForClinic(SCHED_CLINIC_MSK);
		// Moscow (+3):
		// - 2027-06-14T22:00Z..23:30Z ("*") = 01:00..02:30 MSK blocked, 02:30 open
		assert.equal(mskTimes.has("01:00"), false);
		assert.equal(mskTimes.has("02:00"), false);
		assert.equal(mskTimes.has("02:30"), true);
		// - "2027-06-15 09:30".."10:30" ("Все кресла") = 09:30..10:30 MSK blocked, 09:00 & 10:30 open
		assert.equal(mskTimes.has("09:00"), true);
		assert.equal(mskTimes.has("09:30"), false);
		assert.equal(mskTimes.has("10:00"), false);
		assert.equal(mskTimes.has("10:30"), true);
		// - "2027-06-15T11:00:00+03:00".."12:00:00+03:00" ("ALL") & lowercase "кресло 1" 12:00..13:00 blocked, 13:00 open
		assert.equal(mskTimes.has("11:00"), false);
		assert.equal(mskTimes.has("11:30"), false);
		assert.equal(mskTimes.has("12:00"), false);
		assert.equal(mskTimes.has("12:30"), false);
		assert.equal(mskTimes.has("13:00"), true);

		const samTimes = timesForClinic(SCHED_CLINIC_SAM);
		// Samara (+4):
		// - 2027-06-14T22:00Z..23:30Z ("*") = 02:00..03:30 SAM blocked, 03:30 open
		assert.equal(samTimes.has("02:00"), false);
		assert.equal(samTimes.has("03:00"), false);
		assert.equal(samTimes.has("03:30"), true);
		// - Local "2027-06-15 09:30".."10:30" interpreted in Samara (+4)!
		assert.equal(samTimes.has("09:30"), false);
		assert.equal(samTimes.has("10:00"), false);
		assert.equal(samTimes.has("10:30"), true);
		// - Offset 11:00..13:00+03:00 = 12:00..14:00 SAM blocked, 14:00 open
		assert.equal(samTimes.has("11:30"), true);
		assert.equal(samTimes.has("12:00"), false);
		assert.equal(samTimes.has("13:30"), false);
		assert.equal(samTimes.has("14:00"), true);

		const vladTimes = timesForClinic(SCHED_CLINIC_VLAD);
		// Vladivostok (+10):
		// - 2027-06-14T22:00Z..23:30Z ("*", previous UTC day!) = 08:00..09:30 VLAD blocked, 07:30 open
		assert.equal(vladTimes.has("07:30"), true);
		assert.equal(vladTimes.has("08:00"), false);
		assert.equal(vladTimes.has("09:00"), false);
		// - Local "2027-06-15 09:30".."10:30" interpreted in Vladivostok (+10)!
		assert.equal(vladTimes.has("09:30"), false);
		assert.equal(vladTimes.has("10:00"), false);
		assert.equal(vladTimes.has("10:30"), true);
		// - Offset 11:00..13:00+03:00 = 18:00..20:00 VLAD blocked, 20:00 open
		assert.equal(vladTimes.has("17:30"), true);
		assert.equal(vladTimes.has("18:00"), false);
		assert.equal(vladTimes.has("19:30"), false);
		assert.equal(vladTimes.has("20:00"), true);

		// Chair-less clinic (chairName === null): wildcard "*" blocks 10:00..11:00 SAM, specific "Кресло 99" does NOT!
		const chairlessRes = await withTenantReadCtx(ORG_CHAIRLESS, (tx) =>
			findNetworkAvailableSlotsInTx(tx, {
				organizationId: ORG_CHAIRLESS,
				principalUserId: null,
				query: {
					from: "2027-06-15",
					to: "2027-06-15",
					durationMinutes: 30,
					limit: 100,
				},
			}),
		);
		const chairlessTimes = new Set(chairlessRes.slots.map((s) => s.localTime));
		assert.equal(chairlessTimes.has("09:30"), true);
		assert.equal(chairlessTimes.has("10:00"), false, "Wildcard '*' MUST block even when clinic has 0 chairs");
		assert.equal(chairlessTimes.has("10:30"), false, "Wildcard '*' MUST block even when clinic has 0 chairs");
		assert.equal(chairlessTimes.has("11:00"), true, "Specific chair reservation must NOT block chair-less clinic");
	});
});
