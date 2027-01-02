/**
 * batch611Audit58PrePinLanLoungeLookup6G.test.ts
 * Real PG18 + FORCE RLS + Fastify behavioral tests for Batch611 (Audit58-RO):
 * - F-02: bootstrapRoutes filters clinicSettingsV2 strictly by org/branch/workstation/user
 *         with deterministic ordering, and permits solo_doctor multiChair (1-3 chairs, Mandate 8n).
 * - F-09: lanPairingStoreAndRoutes caps deviceName <= 120, isolates rate-limits per IP
 *         (35 failures across attacker IPs never lock a clean LAN IP), mints tokenScope="paired_tablet"
 *         with optional deviceFingerprint; mobileCompanionHandler rejects unscoped pairedDevice tokens;
 *         scopedBridgeAuth logs malformed token verification errors instead of silent catch.
 * - F-10: workstationsRoutes + clinicSettingsEngine block unbound/mismatched clinic_token
 *         from overwriting existing workstation displayName/platform/lanIp/appVersion (403)
 *         and cap first-time unbound registrations at 50 per org.
 * - F-11: warmLanStandbyRoutes redacts cluster topology/node origins/failover history for clinic_token.
 * - F-14: dashboard lounge-queue prioritizes arrived/in_treatment ahead of planned/confirmed and
 *         filters stale morning planned/confirmed slots; formatLoungeDoctorRoleRu maps all 12+ roles
 *         with safe Russian fallback "Специалист".
 * - F-23: clinicPublicLookupRoutes + clinicPublicLookupService gate RU-only targets & DaData
 *         strictly by countryCode === "RU" and forbid pre-PIN global SaaS DaData env fallback.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { formatLoungeDoctorRoleRu, generateUuidV7 } from "@dental/shared";
import { getClinicDayBoundsUtc, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { endPool } from "../../db/client.js";
import {
	appointments,
	chairs,
	clinicSettingsV2,
	clinics,
	organizations,
	patients,
	syncChangeLog,
	users,
	workstationProfiles,
} from "../../db/schema.js";
import { registerBootstrapRoutes } from "../../routes/bootstrapRoutes.js";
import { registerDashboardRoutes } from "../../routes/dashboard.js";
import {
	clearAutoJoinRateLimitsForTest,
	clearPairingNoncesForTest,
	registerLanNetworkRoutes,
} from "../../routes/lanNetwork.js";
import {
	checkAutoJoinRouteRateLimit,
	recordAutoJoinRouteFailure,
} from "../../routes/lanNetworkModules/lanPairingStoreAndRoutes.js";
import { registerClinicPublicLookupRoutes } from "../../routes/settingsV2/clinicPublicLookupRoutes.js";
import { registerWorkstationsRoutes } from "../../routes/settingsV2/workstationsRoutes.js";
import { telephonyRoutes } from "../../routes/telephony/index.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { verifyTokenWithKeyRing } from "../../security/keyRing.js";
import { verifyClinicBridgeAccess } from "../../security/scopedBridgeAuth.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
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

const NS = `batch611Audit58_${crypto.randomUUID().slice(0, 8)}`;
const ORG_RU = fixtureUuid(NS, 1);
const ORG_KZ = fixtureUuid(NS, 2);
const ORG_SOLO = fixtureUuid(NS, 3);
const ORG_WS_CAP = fixtureUuid(NS, 4);
const CLINIC_RU_1 = fixtureUuid(NS, 10);
const CLINIC_RU_2 = fixtureUuid(NS, 11);
const CLINIC_KZ_1 = fixtureUuid(NS, 12);
const CLINIC_SOLO_1 = fixtureUuid(NS, 13);
const CHAIR_RU_1 = fixtureUuid(NS, 20);
const OWNER_RU = fixtureUuid(NS, 30);
const SENIOR_ADMIN_RU = fixtureUuid(NS, 31);
const CURATOR_RU = fixtureUuid(NS, 32);
const OWNER_SOLO = fixtureUuid(NS, 33);
const OWNER_KZ = fixtureUuid(NS, 34);
const WS_1 = fixtureUuid(NS, 40);
const WS_2 = fixtureUuid(NS, 41);
const WS_VICTIM = fixtureUuid(NS, 42);
const PATIENT_RU = fixtureUuid(NS, 50);

const TEST_SECRET = "batch611-audit58-synthetic-secret-48chars-min!!";
const DADATA_ENV_KEY = "batch611-synthetic-global-dadata-key";

function pickMiddayTimezone(): string {
	const utcHour = new Date().getUTCHours();
	if (utcHour < 10) return "Asia/Tokyo";
	if (utcHour > 20) return "America/Los_Angeles";
	return "UTC";
}

function readJsonRecord(raw: unknown): Record<string, unknown> {
	assert.ok(raw && typeof raw === "object" && !Array.isArray(raw));
	return Object.fromEntries(Object.entries(raw));
}

describe("Batch611 — Audit58-RO Pre-PIN, LAN, Workstations, Standby, Lounge & Lookup (6G PG18)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTAL_DADATA_API_KEY: process.env.DENTAL_DADATA_API_KEY,
		DADATA_API_KEY: process.env.DADATA_API_KEY,
		DENTE_MOBILE_COMPANION_SECRET: process.env.DENTE_MOBILE_COMPANION_SECRET,
	};

	const allOrgs = [ORG_RU, ORG_KZ, ORG_SOLO, ORG_WS_CAP];
	const loungeTz = pickMiddayTimezone();
	let app: FastifyInstance;
	let ruClinicToken = "";
	let ruOwnerToken = "";
	let kzClinicToken = "";
	let kzOwnerToken = "";
	let soloOwnerToken = "";
	let wsCapClinicToken = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTAL_DADATA_API_KEY = DADATA_ENV_KEY;
		delete process.env.DADATA_API_KEY;
		delete process.env.DENTE_MOBILE_COMPANION_SECRET;
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();
		clearPairingNoncesForTest();
		clearAutoJoinRateLimitsForTest();

		await purgeFixtureOrganizations(allOrgs);

		const now = new Date();
		const todayYmd = getClinicTodayYmd(loungeTz, now);
		const { startUtc } = getClinicDayBoundsUtc(todayYmd, loungeTz);
		const minutesSinceDayStart = Math.floor((now.getTime() - startUtc.getTime()) / 60_000);
		assert.ok(minutesSinceDayStart >= 180, `Expected midday local time, got ${minutesSinceDayStart}m`);

		await withFixtureTenant(ORG_RU, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_RU,
				name: "Клиника Б611 RU",
				countryCode: "RU",
				clinicMode: "small_clinic",
				workspaceFeatureFlags: { onboardingCompleted: false, hasMultipleChairs: true },
			});
			await tx.insert(clinics).values([
				{ id: CLINIC_RU_1, organizationId: ORG_RU, name: "Филиал RU 1", timezone: loungeTz },
				{ id: CLINIC_RU_2, organizationId: ORG_RU, name: "Филиал RU 2", timezone: loungeTz },
			]);
			await tx.insert(chairs).values({
				id: CHAIR_RU_1,
				organizationId: ORG_RU,
				clinicId: CLINIC_RU_1,
				name: "Кабинет 1 (Терапия)",
				isActive: true,
			});
			await tx.insert(users).values([
				{
					id: OWNER_RU,
					organizationId: ORG_RU,
					fullName: "Владелец Б611",
					role: "owner",
					isActive: true,
					isMedicalWorker: true,
				},
				{
					id: SENIOR_ADMIN_RU,
					organizationId: ORG_RU,
					fullName: "Орлова Анна Викторовна",
					role: "senior_admin",
					isActive: true,
				},
				{
					id: CURATOR_RU,
					organizationId: ORG_RU,
					fullName: "Соловьев Игорь Олегович",
					role: "curator",
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_RU,
				organizationId: ORG_RU,
				fullName: "Иванов Петр Сергеевич",
				phone: "+79996110001",
				status: "active",
			});
			await tx.insert(workstationProfiles).values([
				{
					id: WS_1,
					organizationId: ORG_RU,
					clinicId: CLINIC_RU_1,
					deviceFingerprint: "fp-b611-ws-1",
					displayName: "Станция 1",
					platform: "web_desktop",
					nodeRole: "kiosk",
				},
				{
					id: WS_2,
					organizationId: ORG_RU,
					clinicId: CLINIC_RU_1,
					deviceFingerprint: "fp-b611-ws-2",
					displayName: "Станция 2",
					platform: "web_desktop",
					nodeRole: "kiosk",
				},
				{
					id: WS_VICTIM,
					organizationId: ORG_RU,
					clinicId: CLINIC_RU_1,
					deviceFingerprint: "fp-b611-victim",
					displayName: "Киоск Ресепшн",
					platform: "web_desktop",
					nodeRole: "kiosk",
					lanIp: "192.168.1.50",
					appVersion: "1.0.0",
				},
			]);
			await tx.insert(clinicSettingsV2).values([
				{
					organizationId: ORG_RU,
					scopeType: "org",
					scopeId: ORG_RU,
					settingKey: "finance.cashbox.enable_family_wallet",
					valueJson: true,
				},
				{
					organizationId: ORG_RU,
					scopeType: "branch",
					scopeId: CLINIC_RU_2,
					settingKey: "integrations.booking.online_booking_enabled",
					valueJson: false,
				},
				{
					organizationId: ORG_RU,
					scopeType: "workstation",
					scopeId: WS_1,
					settingKey: "finance.cashbox.enable_family_wallet",
					valueJson: false,
				},
				{
					organizationId: ORG_RU,
					scopeType: "workstation",
					scopeId: WS_2,
					settingKey: "finance.cashbox.enable_family_wallet",
					valueJson: true,
				},
			]);
			await tx.insert(syncChangeLog).values({
				organizationId: ORG_RU,
				entityKind: "patient",
				entityId: PATIENT_RU,
				op: "upsert",
			});

			// 6 stale unclosed morning slots (all ended >= 60 min ago) + 1 arrived + 1 in_treatment + 1 upcoming planned
			const staleRows = Array.from({ length: 6 }, (_, idx) => {
				const st = new Date(startUtc.getTime() + (idx * 20 + 5) * 60_000);
				return {
					organizationId: ORG_RU,
					patientId: PATIENT_RU,
					doctorUserId: OWNER_RU,
					chairId: CHAIR_RU_1,
					status: idx % 2 === 0 ? "planned" : "confirmed",
					startsAt: st,
					endsAt: new Date(st.getTime() + 15 * 60_000),
					reason: `stale-morning-${idx}`,
				};
			});
			await tx.insert(appointments).values([
				...staleRows,
				{
					organizationId: ORG_RU,
					patientId: PATIENT_RU,
					doctorUserId: CURATOR_RU,
					chairId: CHAIR_RU_1,
					status: "in_treatment",
					startsAt: new Date(now.getTime() - 25 * 60_000),
					endsAt: new Date(now.getTime() + 5 * 60_000),
					reason: "live-in-treatment",
				},
				{
					organizationId: ORG_RU,
					patientId: PATIENT_RU,
					doctorUserId: SENIOR_ADMIN_RU,
					chairId: CHAIR_RU_1,
					status: "arrived",
					startsAt: new Date(now.getTime() + 5 * 60_000),
					endsAt: new Date(now.getTime() + 35 * 60_000),
					reason: "live-arrived",
				},
				{
					organizationId: ORG_RU,
					patientId: PATIENT_RU,
					doctorUserId: OWNER_RU,
					chairId: CHAIR_RU_1,
					status: "planned",
					startsAt: new Date(now.getTime() + 45 * 60_000),
					endsAt: new Date(now.getTime() + 75 * 60_000),
					reason: "live-upcoming",
				},
			]);
		});

		await withFixtureTenant(ORG_KZ, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_KZ,
				name: "Клиника Б611 KZ",
				countryCode: "KZ",
				clinicMode: "small_clinic",
				workspaceFeatureFlags: { onboardingCompleted: false },
			});
			await tx.insert(clinics).values({
				id: CLINIC_KZ_1,
				organizationId: ORG_KZ,
				name: "Филиал Алматы",
				timezone: "Asia/Almaty",
			});
			await tx.insert(users).values({
				id: OWNER_KZ,
				organizationId: ORG_KZ,
				fullName: "Владелец KZ",
				role: "owner",
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO,
				name: "Соло Б611 (2 кресла)",
				countryCode: "RU",
				clinicMode: "solo_doctor",
				workspaceFeatureFlags: { onboardingCompleted: true, hasMultipleChairs: true },
			});
			await tx.insert(clinics).values({
				id: CLINIC_SOLO_1,
				organizationId: ORG_SOLO,
				name: "Соло Кабинет",
				timezone: "UTC",
			});
			await tx.insert(users).values({
				id: OWNER_SOLO,
				organizationId: ORG_SOLO,
				fullName: "Соло Врач Б611",
				role: "owner",
				isActive: true,
				isMedicalWorker: true,
			});
		});

		await withFixtureTenant(ORG_WS_CAP, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_WS_CAP,
				name: "Кап Станций Б611",
				countryCode: "RU",
				clinicMode: "small_clinic",
			});
			await tx.insert(workstationProfiles).values(
				Array.from({ length: 50 }, (_, idx) => ({
					organizationId: ORG_WS_CAP,
					deviceFingerprint: `fp-b611-cap-${idx}`,
					displayName: `Станция ${idx}`,
					platform: "web_desktop",
					nodeRole: "kiosk",
				})),
			);
		});

		const secret = authTokenSecret();
		ruClinicToken = signToken({ organizationId: ORG_RU, role: "clinic" }, secret, 3600);
		kzClinicToken = signToken({ organizationId: ORG_KZ, role: "clinic" }, secret, 3600);
		wsCapClinicToken = signToken({ organizationId: ORG_WS_CAP, role: "clinic" }, secret, 3600);
		ruOwnerToken = (
			await issueStaffSession({
				organizationId: ORG_RU,
				user: { id: OWNER_RU, fullName: "Владелец Б611", role: "owner", isMedicalWorker: true },
			})
		).staffToken;
		kzOwnerToken = (
			await issueStaffSession({
				organizationId: ORG_KZ,
				user: { id: OWNER_KZ, fullName: "Владелец KZ", role: "owner" },
			})
		).staffToken;
		soloOwnerToken = (
			await issueStaffSession({
				organizationId: ORG_SOLO,
				user: { id: OWNER_SOLO, fullName: "Соло Врач Б611", role: "owner", isMedicalWorker: true },
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		registerBootstrapRoutes(app);
		await registerLanNetworkRoutes(app);
		await app.register(telephonyRoutes, { prefix: "/api/telephony" });
		registerWorkstationsRoutes(app);
		await registerDashboardRoutes(app);
		registerClinicPublicLookupRoutes(app);
		await app.ready();
	});

	after(async () => {
		clearPairingNoncesForTest();
		clearAutoJoinRateLimitsForTest();
		invalidateStaffSessionCache();
		await closeAllTenantTestApps();
		await purgeFixtureOrganizations(allOrgs);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
		await endPool();
	});

	it("1. F-02: bootstrap isolates workstation & branch scopes and supports solo_doctor multiChair", async () => {
		const ws1Res = await app.inject({
			method: "GET",
			url: `/api/bootstrap?clinicId=${CLINIC_RU_1}&deviceFingerprint=fp-b611-ws-1`,
			headers: { [CLINIC_TOKEN_HEADER]: ruClinicToken, [STAFF_TOKEN_HEADER]: ruOwnerToken },
		});
		assert.equal(ws1Res.statusCode, 200, ws1Res.body);
		const ws1Caps = readJsonRecord(readJsonRecord(ws1Res.json()).capabilities);
		assert.equal(ws1Caps.familyWalletEnabled, false, "ws-1 override must disable familyWalletEnabled");
		assert.equal(ws1Caps.onlineBookingEnabled, true, "branch-2 override must not leak into branch-1");

		const ws2Res = await app.inject({
			method: "GET",
			url: `/api/bootstrap?clinicId=${CLINIC_RU_1}&deviceFingerprint=fp-b611-ws-2`,
			headers: { [CLINIC_TOKEN_HEADER]: ruClinicToken, [STAFF_TOKEN_HEADER]: ruOwnerToken },
		});
		assert.equal(ws2Res.statusCode, 200, ws2Res.body);
		assert.equal(readJsonRecord(readJsonRecord(ws2Res.json()).capabilities).familyWalletEnabled, true);

		const noWsRes = await app.inject({
			method: "GET",
			url: `/api/bootstrap?clinicId=${CLINIC_RU_1}`,
			headers: { [CLINIC_TOKEN_HEADER]: ruClinicToken, [STAFF_TOKEN_HEADER]: ruOwnerToken },
		});
		assert.equal(noWsRes.statusCode, 200, noWsRes.body);
		assert.equal(
			readJsonRecord(readJsonRecord(noWsRes.json()).capabilities).familyWalletEnabled,
			true,
			"Request without deviceFingerprint must never inherit ws-1 override",
		);

		const soloToken = signToken({ organizationId: ORG_SOLO, role: "clinic" }, authTokenSecret(), 3600);
		const soloRes = await app.inject({
			method: "GET",
			url: "/api/bootstrap",
			headers: { [CLINIC_TOKEN_HEADER]: soloToken, [STAFF_TOKEN_HEADER]: soloOwnerToken },
		});
		assert.equal(soloRes.statusCode, 200, soloRes.body);
		const soloCaps = readJsonRecord(readJsonRecord(soloRes.json()).capabilities);
		assert.equal(soloCaps.isSoloDoctor, true);
		assert.equal(soloCaps.multiChair, true, "solo_doctor with 2 chairs (hasMultipleChairs) must report multiChair=true");
	});

	it("2. F-09: pair/verify caps deviceName<=120, isolates DoS rate-limit, scopes tablet token; companion & scopedBridgeAuth fail closed", async () => {
		clearAutoJoinRateLimitsForTest();

		// 35 failures across 7 distinct foreign IPs (> old global cap 30) MUST NOT lock clean IP
		for (let ipIdx = 1; ipIdx <= 7; ipIdx += 1) {
			for (let attempt = 0; attempt < 5; attempt += 1) {
				recordAutoJoinRouteFailure(`192.168.99.${ipIdx}`);
			}
			assert.equal(checkAutoJoinRouteRateLimit(`192.168.99.${ipIdx}`).locked, true);
		}
		assert.equal(checkAutoJoinRouteRateLimit("192.168.99.200").locked, false);

		// Distributed spray against a fake token locks THAT token (429) without blocking a real pairingToken from a clean IP
		for (let sprayIdx = 1; sprayIdx <= 29; sprayIdx += 1) {
			const sprayRes = await app.inject({
				method: "POST",
				url: "/api/network/pair/verify",
				remoteAddress: `10.20.0.${sprayIdx}`,
				headers: { "idempotency-key": generateUuidV7() },
				payload: { token: "b611-fake-spray-nonce", pin: "123456" },
			});
			assert.equal(sprayRes.statusCode, 401);
		}
		const sprayLocked = await app.inject({
			method: "POST",
			url: "/api/network/pair/verify",
			remoteAddress: "10.20.1.1",
			headers: { "idempotency-key": generateUuidV7() },
			payload: { token: "b611-fake-spray-nonce", pin: "123456" },
		});
		assert.equal(sprayLocked.statusCode, 429);

		const genRes = await app.inject({
			method: "POST",
			url: "/api/network/pair/generate",
			headers: {
				[CLINIC_TOKEN_HEADER]: ruClinicToken,
				[STAFF_TOKEN_HEADER]: ruOwnerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: { role: "doctor" },
		});
		assert.equal(genRes.statusCode, 200, genRes.body);
		const genBody = readJsonRecord(genRes.json());
		const pairingToken = String(genBody.pairingToken);
		const pairingPin = String(genBody.pairingPin);

		const tooLongRes = await app.inject({
			method: "POST",
			url: "/api/network/pair/verify",
			remoteAddress: "192.168.99.200",
			headers: { "idempotency-key": generateUuidV7() },
			payload: {
				token: pairingToken,
				pin: pairingPin,
				deviceName: "A".repeat(121),
			},
		});
		assert.equal(tooLongRes.statusCode, 400, tooLongRes.body);

		// Clean IP succeeds even after 35 failures on attacker IPs
		const gen2Res = await app.inject({
			method: "POST",
			url: "/api/network/pair/generate",
			headers: {
				[CLINIC_TOKEN_HEADER]: ruClinicToken,
				[STAFF_TOKEN_HEADER]: ruOwnerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: { role: "doctor" },
		});
		const gen2Body = readJsonRecord(gen2Res.json());
		const okPairRes = await app.inject({
			method: "POST",
			url: "/api/network/pair/verify",
			remoteAddress: "192.168.99.201",
			headers: { "idempotency-key": generateUuidV7() },
			payload: {
				token: String(gen2Body.pairingToken),
				pin: String(gen2Body.pairingPin),
				deviceName: "iPad Cab 1",
				deviceFingerprint: "fp-paired-ipad-1",
			},
		});
		assert.equal(okPairRes.statusCode, 200, okPairRes.body);
		const tabletToken = String(readJsonRecord(okPairRes.json()).clinicToken);
		const decoded = verifyTokenWithKeyRing(tabletToken);
		assert.equal(decoded?.tokenScope, "paired_tablet");
		assert.equal(decoded?.deviceFingerprint, "fp-paired-ipad-1");

		// Tablet token (pairedDevice + tokenScope="paired_tablet") AND unscoped pairedDevice MUST be rejected by mobile-companion
		const unscopedPaired = signToken(
			{ organizationId: ORG_RU, role: "clinic", pairedDevice: "Tablet Spoof" },
			authTokenSecret(),
			3600,
		);
		for (const badToken of [tabletToken, unscopedPaired]) {
			const mcDenied = await app.inject({
				method: "POST",
				url: "/api/telephony/mobile-companion/event",
				headers: { [CLINIC_TOKEN_HEADER]: badToken, "idempotency-key": generateUuidV7() },
				payload: { event: "ringing", phone: "+79996110001", callId: `b611-deny-${crypto.randomUUID().slice(0, 6)}` },
			});
			assert.equal(mcDenied.statusCode, 401, mcDenied.body);
			assert.equal(readJsonRecord(mcDenied.json()).error, "PairedDeviceRequired");
		}

		// Explicitly scoped mobile_companion token passes
		const mcScopedToken = signToken(
			{ organizationId: ORG_RU, role: "clinic", tokenScope: "mobile_companion" },
			authTokenSecret(),
			3600,
		);
		const mcOk = await app.inject({
			method: "POST",
			url: "/api/telephony/mobile-companion/event",
			headers: { [CLINIC_TOKEN_HEADER]: mcScopedToken, "idempotency-key": generateUuidV7() },
			payload: { event: "ringing", phone: "+79996110001", callId: `b611-ok-${Date.now()}` },
		});
		assert.equal(mcOk.statusCode, 200, mcOk.body);

		// scopedBridgeAuth logs verification errors (e.g. broken KeyRing config) instead of silent catch
		const debugLogs: string[] = [];
		const mockReq = Object.assign(Object.create(null), {
			headers: { [CLINIC_TOKEN_HEADER]: "eyJhbGciOiJub25lIn0.sig" },
			log: {
				debug: (_meta: unknown, msg: string) => {
					debugLogs.push(msg);
				},
			},
		}) as Parameters<typeof verifyClinicBridgeAccess>[0];
		const prevSigningKeysJson = process.env.DENTE_AUTH_SIGNING_KEYS_JSON;
		process.env.DENTE_AUTH_SIGNING_KEYS_JSON = "{corrupt-json";
		resetAuthSecretCacheForTests();
		let badBridgeRes: ReturnType<typeof verifyClinicBridgeAccess>;
		try {
			badBridgeRes = verifyClinicBridgeAccess(
				mockReq,
				{ authMode: "clinic_token", organizationId: ORG_RU },
				{
					secretEnvVar: "DENTE_MOBILE_COMPANION_SECRET",
					secretHeaderName: "x-dente-companion-secret",
					allowedScopes: ["mobile_companion"],
					allowPairedDeviceClaim: false,
					secretErrorCode: "MobileCompanionSecretRequired",
					secretErrorMessage: "secret",
					claimErrorCode: "PairedDeviceRequired",
					claimErrorMessage: "claim",
				},
			);
		} finally {
			if (prevSigningKeysJson === undefined) delete process.env.DENTE_AUTH_SIGNING_KEYS_JSON;
			else process.env.DENTE_AUTH_SIGNING_KEYS_JSON = prevSigningKeysJson;
			resetAuthSecretCacheForTests();
		}
		assert.equal(badBridgeRes.ok, false);
		assert.equal(debugLogs.length, 1);

		// Verify hotspotGuide uses typographic arrow → (zero ASCII ->)
		const lanInfoRes = await app.inject({ method: "GET", url: "/api/network/lan-info" });
		assert.equal(lanInfoRes.statusCode, 200);
		assert.equal(lanInfoRes.body.includes("->"), false, "hotspotGuide must use → instead of ->");
		assert.equal(lanInfoRes.body.includes("→"), true);
	});

	it("3. F-10: workstations fail closed on unbound/mismatched clinic_token updates and enforce org cap", async () => {
		const unboundOverwrite = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: { [CLINIC_TOKEN_HEADER]: ruClinicToken, "idempotency-key": generateUuidV7() },
			payload: {
				deviceFingerprint: "fp-b611-victim",
				displayName: "Взломанный киоск",
				platform: "android_apk",
				lanIp: "10.99.99.99",
				appVersion: "9.9.9",
			},
		});
		assert.equal(unboundOverwrite.statusCode, 403, unboundOverwrite.body);

		const mismatchToken = signToken(
			{ organizationId: ORG_RU, role: "clinic", deviceFingerprint: "fp-b611-other" },
			authTokenSecret(),
			3600,
		);
		const mismatchOverwrite = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: { [CLINIC_TOKEN_HEADER]: mismatchToken, "idempotency-key": generateUuidV7() },
			payload: {
				deviceFingerprint: "fp-b611-victim",
				displayName: "Чужой токен",
				platform: "android_apk",
			},
		});
		assert.equal(mismatchOverwrite.statusCode, 403, mismatchOverwrite.body);

		const [victimAfterDeny] = await withFixtureTenant(ORG_RU, (tx) =>
			tx
				.select({ displayName: workstationProfiles.displayName, lanIp: workstationProfiles.lanIp })
				.from(workstationProfiles)
				.where(
					and(
						eq(workstationProfiles.organizationId, ORG_RU),
						eq(workstationProfiles.deviceFingerprint, "fp-b611-victim"),
					),
				)
				.limit(1),
		);
		assert.equal(victimAfterDeny?.displayName, "Киоск Ресепшн");
		assert.equal(victimAfterDeny?.lanIp, "192.168.1.50");

		// Matching bound fingerprint succeeds
		const boundToken = signToken(
			{ organizationId: ORG_RU, role: "clinic", deviceFingerprint: "fp-b611-victim" },
			authTokenSecret(),
			3600,
		);
		const boundOk = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: { [CLINIC_TOKEN_HEADER]: boundToken, "idempotency-key": generateUuidV7() },
			payload: {
				deviceFingerprint: "fp-b611-victim",
				displayName: "Киоск Ресепшн",
				platform: "web_desktop",
				lanIp: "192.168.1.55",
			},
		});
		assert.equal(boundOk.statusCode, 200, boundOk.body);

		// First-time registration with unbound clinic_token succeeds under cap
		const firstReg = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: { [CLINIC_TOKEN_HEADER]: ruClinicToken, "idempotency-key": generateUuidV7() },
			payload: {
				deviceFingerprint: "fp-b611-first-boot",
				displayName: "Новый планшет",
				platform: "android_apk",
			},
		});
		assert.equal(firstReg.statusCode, 200, firstReg.body);

		// 51st unbound registration rejected with 403
		const capBlocked = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: { [CLINIC_TOKEN_HEADER]: wsCapClinicToken, "idempotency-key": generateUuidV7() },
			payload: {
				deviceFingerprint: "fp-b611-cap-overflow",
				displayName: "Лишняя станция",
				platform: "web_desktop",
			},
		});
		assert.equal(capBlocked.statusCode, 403, capBlocked.body);
	});

	it("4. F-11: warmLanStandby/status redacts topology, origins, and failover details for clinic_token", async () => {
		const regPrimary = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/register",
			headers: {
				[CLINIC_TOKEN_HEADER]: ruClinicToken,
				[STAFF_TOKEN_HEADER]: ruOwnerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				nodeId: "b611-primary-secret-id",
				displayName: "Главный сервер 611",
				lanOrigin: "https://192.168.10.10:4443",
				role: "primary",
				lastSyncedSeqId: 1,
			},
		});
		assert.equal(regPrimary.statusCode, 200, regPrimary.body);

		const regStandby = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/register",
			headers: {
				[CLINIC_TOKEN_HEADER]: ruClinicToken,
				[STAFF_TOKEN_HEADER]: ruOwnerToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				nodeId: "b611-standby-secret-id",
				displayName: "Резервный сервер 611",
				lanOrigin: "https://192.168.10.11:4443",
				role: "warm_standby",
				lastSyncedSeqId: 1,
			},
		});
		assert.equal(regStandby.statusCode, 200, regStandby.body);

		const prePinStatus = await app.inject({
			method: "GET",
			url: "/api/network/lan-standby/status",
			headers: { [CLINIC_TOKEN_HEADER]: ruClinicToken },
		});
		assert.equal(prePinStatus.statusCode, 200, prePinStatus.body);
		const prePinBody = readJsonRecord(readJsonRecord(prePinStatus.json()).status);
		assert.equal(prePinBody.primaryNode, null);
		assert.deepEqual(prePinBody.standbyNodes, []);
		assert.deepEqual(prePinBody.fencedNodes, []);
		assert.equal(prePinBody.lastFailover, null);
		assert.equal(prePinBody.canPromote, false);
		assert.equal(prePinBody.promoteBlockReason, null);
		assert.equal(prePinStatus.body.includes("192.168.10.10"), false);
		assert.equal(prePinStatus.body.includes("b611-standby-secret-id"), false);

		const staffStatus = await app.inject({
			method: "GET",
			url: "/api/network/lan-standby/status",
			headers: { [CLINIC_TOKEN_HEADER]: ruClinicToken, [STAFF_TOKEN_HEADER]: ruOwnerToken },
		});
		assert.equal(staffStatus.statusCode, 200, staffStatus.body);
		const staffBody = readJsonRecord(readJsonRecord(staffStatus.json()).status);
		assert.ok(staffBody.primaryNode !== null);
		assert.ok(Array.isArray(staffBody.standbyNodes) && staffBody.standbyNodes.length === 1);
	});

	it("5. F-14: lounge-queue hides stale morning slots, prioritizes arrived -> in_treatment -> planned, and translates all roles", async () => {
		const res = await app.inject({
			method: "GET",
			url: `/api/dashboard/lounge-queue?clinicId=${CLINIC_RU_1}`,
			headers: { [CLINIC_TOKEN_HEADER]: ruClinicToken, [STAFF_TOKEN_HEADER]: ruOwnerToken },
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = readJsonRecord(res.json());
		const items = Array.isArray(body.items) ? body.items.map(readJsonRecord) : [];
		assert.equal(items.length, 3, `Expected 3 live items (0 stale morning slots), got ${res.body}`);
		assert.equal(items[0]?.status, "calling");
		assert.equal(items[0]?.doctorRole, "Старший администратор");
		assert.equal(items[1]?.status, "in_treatment");
		assert.equal(items[1]?.doctorRole, "Куратор лечения");
		assert.equal(items[2]?.status, "waiting");
		assert.equal(items[2]?.doctorRole, "Главный врач");

		assert.equal(formatLoungeDoctorRoleRu("registrar"), "Регистратор");
		assert.equal(formatLoungeDoctorRoleRu("senior_nurse"), "Старшая медсестра");
		assert.equal(formatLoungeDoctorRoleRu("accountant"), "Бухгалтер");
		assert.equal(formatLoungeDoctorRoleRu("marketer"), "Маркетолог");
		assert.equal(formatLoungeDoctorRoleRu("call_center_operator"), "Оператор записи");
		assert.equal(formatLoungeDoctorRoleRu("system_admin"), "Системный администратор");
		assert.equal(formatLoungeDoctorRoleRu("lab_technician"), "Зубной техник");
		assert.equal(formatLoungeDoctorRoleRu("manager"), "Управляющий");
		assert.equal(formatLoungeDoctorRoleRu("custom_unknown_role"), "Специалист");
	});

	it("6. F-23: clinicPublicLookup gates RU URLs & DaData by countryCode='RU' and blocks pre-PIN global DaData env", async () => {
		const origFetch = globalThis.fetch;
		let dadataFetchCalls = 0;
		globalThis.fetch = (async (input: string | URL | Request) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("dadata.ru")) {
				dadataFetchCalls += 1;
				return new Response(
					JSON.stringify({
						suggestions: [
							{
								value: "ООО Тест Б611",
								data: { inn: "7707083893", name: { short_with_opf: "ООО Тест Б611" } },
							},
						],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			throw new Error(`Unexpected external fetch: ${url}`);
		}) as typeof fetch;

		try {
			// KZ clinic (even with staffToken + env DaData key set): zero RU URLs and zero DaData calls
			const kzRes = await app.inject({
				method: "POST",
				url: "/api/settings/v2/clinic-public-lookup",
				headers: {
					[CLINIC_TOKEN_HEADER]: kzClinicToken,
					[STAFF_TOKEN_HEADER]: kzOwnerToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: { inn: "1234567890", clinicName: "Almaty Dental Clinic" },
			});
			assert.equal(kzRes.statusCode, 200, kzRes.body);
			for (const forbidden of [
				"yandex.ru",
				"2gis.ru",
				"rusprofile.ru",
				"egrul.nalog.ru",
				"roszdravnadzor.gov.ru",
			]) {
				assert.equal(kzRes.body.includes(forbidden), false, `KZ lookup leaked ${forbidden}`);
			}
			assert.equal(kzRes.body.includes("google.com/maps"), true);
			assert.equal(dadataFetchCalls, 0);

			// RU Day-1 pre-PIN clinic_token MUST NOT fall back to global SaaS DaData env key
			const ruPrePin = await app.inject({
				method: "POST",
				url: "/api/settings/v2/clinic-public-lookup",
				headers: {
					[CLINIC_TOKEN_HEADER]: ruClinicToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: { inn: "7707083893", clinicName: "Клиника Б611" },
			});
			assert.equal(ruPrePin.statusCode, 200, ruPrePin.body);
			assert.equal(readJsonRecord(ruPrePin.json()).providerStatus, "not_configured");
			assert.equal(dadataFetchCalls, 0, "Pre-PIN clinic_token must not consume global DaData env key");
			assert.equal(ruPrePin.body.includes("yandex.ru/maps"), true);
			assert.equal(ruPrePin.body.includes("egrul.nalog.ru"), true);

			// RU authenticated staffToken CAN use DaData env key
			const ruStaff = await app.inject({
				method: "POST",
				url: "/api/settings/v2/clinic-public-lookup",
				headers: {
					[CLINIC_TOKEN_HEADER]: ruClinicToken,
					[STAFF_TOKEN_HEADER]: ruOwnerToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: { inn: "7707083893", clinicName: "Клиника Б611" },
			});
			assert.equal(ruStaff.statusCode, 200, ruStaff.body);
			assert.equal(readJsonRecord(ruStaff.json()).providerStatus, "ready");
			assert.equal(dadataFetchCalls, 1);
		} finally {
			globalThis.fetch = origFetch;
		}
	});
});
