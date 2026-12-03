/**
 * apps/api/src/tests/routes/hardwareWorkstationIsolation.test.ts
 *
 * Wave S5-A Live PostgreSQL 18 Verification:
 * - Strict workstationId isolation in /api/hardware/devices* (GAP-05)
 * - Preservation of neighboring workstations & clinic-shared devices on /sync
 * - Cross-tenant workstationId / deviceId rejection (FORCE RLS + explicit org check)
 * - RBAC enforcement (doctor/registrar read-only vs owner settings.write)
 * - Vendor ProgramData/Program Files subfolder allowance (HW-14) vs OS system root block
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import {
	clinicHardwareDevices,
	clinics,
	organizations,
	users,
	workstationProfiles,
} from "../../db/schema.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { registerHardwareRoutes } from "../../routes/hardware.js";
import { registerSettingsV2Routes } from "../../routes/settingsV2/index.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";
import { eq } from "drizzle-orm";

const NAMESPACE = "hardwareWorkstationIsolationS5A";
const ORG_A = fixtureUuid(NAMESPACE, 1);
const CLINIC_A = fixtureUuid(NAMESPACE, 2);
const OWNER_A = fixtureUuid(NAMESPACE, 3);
const DOCTOR_A = fixtureUuid(NAMESPACE, 4);

const ORG_B = fixtureUuid(NAMESPACE, 11);
const CLINIC_B = fixtureUuid(NAMESPACE, 12);
const OWNER_B = fixtureUuid(NAMESPACE, 13);

const TEST_SECRET = "s5a-hardware-workstation-isolation-secret-".padEnd(48, "x");
const SESSION_OWNER_A = crypto.randomUUID();
const SESSION_DOCTOR_A = crypto.randomUUID();
const SESSION_OWNER_B = crypto.randomUUID();

function buildHeaders(
	organizationId: string,
	userId: string,
	role: string,
	sessionId: string,
): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId }, TEST_SECRET, 3600),
		[STAFF_TOKEN_HEADER]: signToken(
			{ organizationId, userId, role, sessionId },
			TEST_SECRET,
			3600,
		),
		"content-type": "application/json",
	};
}

describe("Wave S5-A Hardware Workstation Isolation (Live PG18 + FORCE RLS)", () => {
	const originalEnv = { ...process.env };
	let app: FastifyInstance;

	before(async () => {
		process.env.NODE_ENV = "development";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A, name: "Клиника S5-A Альфа", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({ id: CLINIC_A, organizationId: ORG_A, name: "Филиал Альфа" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_A,
						organizationId: ORG_A,
						fullName: "Владелец Альфа",
						role: "owner",
						currentSessionId: SESSION_OWNER_A,
						isActive: true,
					},
					{
						id: DOCTOR_A,
						organizationId: ORG_A,
						fullName: "Врач Альфа",
						role: "doctor",
						currentSessionId: SESSION_DOCTOR_A,
						isActive: true,
					},
				])
				.onConflictDoNothing();
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B, name: "Клиника S5-A Бета", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({ id: CLINIC_B, organizationId: ORG_B, name: "Филиал Бета" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OWNER_B,
					organizationId: ORG_B,
					fullName: "Владелец Бета",
					role: "owner",
					currentSessionId: SESSION_OWNER_B,
					isActive: true,
				})
				.onConflictDoNothing();
		});

		// Raw Fastify without legacy onRoute hook — verifies routeFactories self-managed PG18 RLS
		app = Fastify({ logger: false });
		await registerHardwareRoutes(app);
		registerSettingsV2Routes(app);
		await app.ready();
	});

	after(async () => {
		process.env = { ...originalEnv };
		resetAuthSecretCacheForTests();
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.delete(clinicHardwareDevices).where(eq(clinicHardwareDevices.organizationId, ORG_A));
			await tx.delete(workstationProfiles).where(eq(workstationProfiles.organizationId, ORG_A));
		});
		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.delete(clinicHardwareDevices).where(eq(clinicHardwareDevices.organizationId, ORG_B));
			await tx.delete(workstationProfiles).where(eq(workstationProfiles.organizationId, ORG_B));
		});
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		if (app) {
			await app.close();
		}
	});

	it("isolates hardware devices per workstationId without wiping other chairs or shared clinic devices", async () => {
		const ownerAHeaders = buildHeaders(ORG_A, OWNER_A, "owner", SESSION_OWNER_A);
		const ownerBHeaders = buildHeaders(ORG_B, OWNER_B, "owner", SESSION_OWNER_B);
		const doctorAHeaders = buildHeaders(ORG_A, DOCTOR_A, "doctor", SESSION_DOCTOR_A);

		// 1. Register 2 workstations in ORG_A and 1 workstation in ORG_B via heartbeat
		const ws1Res = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: ownerAHeaders,
			payload: {
				deviceFingerprint: "fp-reception-01",
				displayName: "Ресепшен №1",
				platform: "electron_win",
				nodeRole: "server_host",
				lowSpecOverride: "force_full",
			},
		});
		assert.equal(ws1Res.statusCode, 200, ws1Res.payload);
		const ws1Id = JSON.parse(ws1Res.payload).workstation.id as string;

		const ws2Res = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: ownerAHeaders,
			payload: {
				deviceFingerprint: "fp-cabinet-02",
				displayName: "Кабинет 2 — Терапия",
				platform: "electron_win",
				nodeRole: "client_workstation",
				lowSpecOverride: "force_low_spec",
			},
		});
		assert.equal(ws2Res.statusCode, 200, ws2Res.payload);
		const ws2Id = JSON.parse(ws2Res.payload).workstation.id as string;

		const wsBRes = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: ownerBHeaders,
			payload: {
				deviceFingerprint: "fp-orgb-01",
				displayName: "Соседняя клиника ПК",
				platform: "electron_win",
			},
		});
		assert.equal(wsBRes.statusCode, 200, wsBRes.payload);
		const wsBId = JSON.parse(wsBRes.payload).workstation.id as string;

		// 2. Create a clinic-shared device (workstationId = null)
		const sharedCreate = await app.inject({
			method: "POST",
			url: "/api/hardware/devices",
			headers: ownerAHeaders,
			payload: {
				presetId: "network_mfu",
				name: "Общее сетевое МФУ",
				vendor: "Kyocera",
				category: "document_scanner",
				hotFolderPath: "C:\\DentalScans\\SharedMfu",
				protocol: "smb_scan",
			},
		});
		assert.equal(sharedCreate.statusCode, 201, sharedCreate.payload);
		const sharedDeviceId = JSON.parse(sharedCreate.payload).device.id as string;

		// 3. Sync device for Workstation #1 (Reception KKT)
		const syncWs1 = await app.inject({
			method: "POST",
			url: "/api/hardware/devices/sync",
			headers: ownerAHeaders,
			payload: {
				workstationId: ws1Id,
				devices: [
					{
						presetId: "atol_27f",
						name: "АТОЛ 27Ф Ресепшен",
						vendor: "АТОЛ",
						category: "document_scanner",
						hotFolderPath: "C:\\DentalScans\\Atol",
						protocol: "hot_folder",
					},
				],
			},
		});
		assert.equal(syncWs1.statusCode, 200, syncWs1.payload);

		// 4. Sync device for Workstation #2 (Cabinet 2 Visiograph in Program Files vendor dir)
		const vendorSubfolder =
			process.platform === "win32"
				? "C:\\Program Files (x86)\\Carestream\\CSImaging\\Data"
				: "/tmp/dente-carestream-data";
		const syncWs2 = await app.inject({
			method: "POST",
			url: "/api/hardware/devices/sync",
			headers: ownerAHeaders,
			payload: {
				workstationId: ws2Id,
				devices: [
					{
						presetId: "carestream_cs",
						name: "Carestream RVG Кабинет 2",
						vendor: "Carestream",
						category: "radiography_2d",
						hotFolderPath: vendorSubfolder,
						protocol: "hot_folder",
					},
				],
			},
		});
		assert.equal(syncWs2.statusCode, 200, syncWs2.payload);

		// 5. Re-sync Workstation #1 and confirm Workstation #2 AND shared clinic device remain intact!
		const resyncWs1 = await app.inject({
			method: "POST",
			url: "/api/hardware/devices/sync",
			headers: ownerAHeaders,
			payload: {
				workstationId: ws1Id,
				devices: [
					{
						presetId: "atol_27f",
						name: "АТОЛ 27Ф Обновлённый",
						vendor: "АТОЛ",
						category: "document_scanner",
						hotFolderPath: "C:\\DentalScans\\Atol2",
						protocol: "hot_folder",
					},
				],
			},
		});
		assert.equal(resyncWs1.statusCode, 200, resyncWs1.payload);

		// Check WS1 scoped fetch (with shared)
		const getWs1 = await app.inject({
			method: "GET",
			url: `/api/hardware/devices?scope=configured&workstationId=${ws1Id}`,
			headers: doctorAHeaders,
		});
		assert.equal(getWs1.statusCode, 200, getWs1.payload);
		const ws1Devices = JSON.parse(getWs1.payload).devices as Array<{
			id: string;
			name: string;
			workstationId: string | null;
		}>;
		assert.equal(ws1Devices.some((d) => d.name === "АТОЛ 27Ф Обновлённый" && d.workstationId === ws1Id), true);
		assert.equal(ws1Devices.some((d) => d.id === sharedDeviceId && d.workstationId === null), true);
		assert.equal(ws1Devices.some((d) => d.name === "Carestream RVG Кабинет 2"), false);

		// Check WS2 strict fetch (includeClinicShared=false)
		const getWs2Strict = await app.inject({
			method: "GET",
			url: `/api/hardware/devices?scope=configured&workstationId=${ws2Id}&includeClinicShared=false`,
			headers: doctorAHeaders,
		});
		assert.equal(getWs2Strict.statusCode, 200, getWs2Strict.payload);
		const ws2Devices = JSON.parse(getWs2Strict.payload).devices as Array<{
			name: string;
			workstationId: string | null;
		}>;
		assert.equal(ws2Devices.length, 1);
		assert.equal(ws2Devices[0]?.name, "Carestream RVG Кабинет 2");
		assert.equal(ws2Devices[0]?.workstationId, ws2Id);

		// 6. RBAC: Doctor cannot mutate devices (settings.write required -> 403)
		const doctorMutate = await app.inject({
			method: "POST",
			url: "/api/hardware/devices/sync",
			headers: doctorAHeaders,
			payload: { workstationId: ws2Id, devices: [] },
		});
		assert.equal(doctorMutate.statusCode, 403, doctorMutate.payload);

		// 7. Cross-tenant isolation: ORG_A cannot attach devices to ORG_B's workstationId
		const crossTenantCreate = await app.inject({
			method: "POST",
			url: "/api/hardware/devices",
			headers: ownerAHeaders,
			payload: {
				workstationId: wsBId,
				name: "Чужой сканер",
			},
		});
		assert.equal(crossTenantCreate.statusCode, 404, crossTenantCreate.payload);
		assert.equal(JSON.parse(crossTenantCreate.payload).error, "WorkstationNotFound");

		// ORG_B cannot see, update, or delete ORG_A's devices
		const orgBList = await app.inject({
			method: "GET",
			url: `/api/hardware/devices?scope=configured&workstationId=${ws1Id}`,
			headers: ownerBHeaders,
		});
		assert.equal(orgBList.statusCode, 200);
		assert.equal((JSON.parse(orgBList.payload).devices as unknown[]).length, 0);

		const orgBDeleteShared = await app.inject({
			method: "DELETE",
			url: `/api/hardware/devices/${sharedDeviceId}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: ownerBHeaders[CLINIC_TOKEN_HEADER] ?? "",
				[STAFF_TOKEN_HEADER]: ownerBHeaders[STAFF_TOKEN_HEADER] ?? "",
			},
		});
		assert.equal(orgBDeleteShared.statusCode, 404);

		// 8. System root path still blocked even on Windows
		const blockedRoot = process.platform === "win32" ? "C:\\Program Files\\Microsoft\\Shared" : "/etc/ssh";
		const blockedRes = await app.inject({
			method: "POST",
			url: "/api/hardware/devices",
			headers: ownerAHeaders,
			payload: {
				workstationId: ws1Id,
				name: "Blocked",
				hotFolderPath: blockedRoot,
			},
		});
		assert.equal(blockedRes.statusCode, 400);
		assert.equal(JSON.parse(blockedRes.payload).error, "InvalidHotFolderPath");
	});
});
