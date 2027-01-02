/**
 * apps/api/src/tests/routes/settingsHardening.test.ts
 *
 * Red Team Hardening Integration Tests for DENTE CRM Settings:
 * 1. PUT /api/settings/clinic/profile persists logoUrl and stampUrl into PostgreSQL 18
 *    (organizations.workspace_feature_flags) and GET /api/settings/clinic returns them.
 * 2. PUT /api/settings/doctor-preferences persists digital signature & doctor autonomy standards.
 * 3. POST /api/hardware/test-print executes direct ESC/POS test print.
 *
 * Mandate 8b: Strictly <= 800 lines.
 * Mandate 8e: Zero mocks, real PostgreSQL 18 persistence.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { db } from "../../db/client.js";
import { clinics, doctorPreferences, organizations, users } from "../../db/schema.js";
import { registerSettingsRoutes } from "../../routes/settings.js";
import { registerDoctorPreferencesRoutes } from "../../routes/doctorPreferencesRoutes.js";
import { registerHardwareRoutes } from "../../routes/hardware.js";
import { HardwareDiscoveryService } from "../../services/hardwareDiscoveryService.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { fixtureUuid, withFixtureTenant } from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const ORG_ID = fixtureUuid("settingsHardening", 1);
const OWNER_USER_ID = fixtureUuid("settingsHardening", 2);
const CLINIC_ID = fixtureUuid("settingsHardening", 3);
const TEST_AUTH_SECRET = "settings-hardening-test-secret-value-".padEnd(48, "x");
const ADMIN_SECRET = "settings-hardening-admin-secret-".padEnd(32, "y");

function authHeaders(organizationId: string, role = "owner"): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId }, TEST_AUTH_SECRET, 3600),
		[STAFF_TOKEN_HEADER]: signToken(
			{ organizationId, userId: OWNER_USER_ID, role },
			TEST_AUTH_SECRET,
			3600,
		),
		"x-dente-admin-secret": ADMIN_SECRET,
		"content-type": "application/json",
	};
}

describe("Settings & Branch Hardening Integration Suite", () => {
	const originalEnv = { ...process.env };
	let app: FastifyInstance;

	before(async () => {
		process.env.NODE_ENV = "development";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_SECRET;
		process.env.DENTE_CLINICAL_ADMIN_SECRET = ADMIN_SECRET;
		delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		resetAuthSecretCacheForTests();

		await withFixtureTenant(ORG_ID, async () => {
			await db.delete(doctorPreferences).where(sql`organization_id = ${ORG_ID}`);
			const existingAudit = await db.execute(
				sql`SELECT 1 FROM audit_events WHERE organization_id = ${ORG_ID} LIMIT 1`,
			);
			if (existingAudit.rows.length === 0) {
				await db.delete(clinics).where(sql`organization_id = ${ORG_ID}`);
				await db.delete(users).where(sql`organization_id = ${ORG_ID}`);
				await db.delete(organizations).where(sql`id = ${ORG_ID}`);
			}

			await db
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника Dente Харденинг",
				})
				.onConflictDoNothing();
			await db
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Клиника Dente Харденинг",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: OWNER_USER_ID,
					organizationId: ORG_ID,
					fullName: "Главный Врач Владелец",
					role: "owner",
				})
				.onConflictDoNothing();
		});

		app = createTenantTestApp();
		await registerSettingsRoutes(app);
		await registerDoctorPreferencesRoutes(app);
		await registerHardwareRoutes(app);
		await app.ready();
	});

	after(async () => {
		process.env = { ...originalEnv };
		resetAuthSecretCacheForTests();

		await withFixtureTenant(ORG_ID, async () => {
			await db.delete(doctorPreferences).where(sql`organization_id = ${ORG_ID}`);
			const existingAudit = await db.execute(
				sql`SELECT 1 FROM audit_events WHERE organization_id = ${ORG_ID} LIMIT 1`,
			);
			if (existingAudit.rows.length === 0) {
				await db.delete(clinics).where(sql`organization_id = ${ORG_ID}`);
				await db.delete(users).where(sql`organization_id = ${ORG_ID}`);
				await db.delete(organizations).where(sql`id = ${ORG_ID}`);
			}
		});

		if (app) {
			await app.close();
		}
	});

	it("1. PUT /api/settings/clinic/profile persists logoUrl and stampUrl to DB and GET /api/settings/clinic returns them", async () => {
		const testLogoUrl = "https://cdn.clinic.ru/assets/logo-dente.png";
		const testStampUrl = "https://cdn.clinic.ru/assets/stamp-facsimile.png";

		// 1. Update clinic profile with logo and facsimile stamp
		const putResponse = await app.inject({
			method: "PUT",
			url: "/api/settings/clinic/profile",
			headers: authHeaders(ORG_ID),
			payload: {
				clinicName: "Клиника Dente Харденинг Плюс",
				inn: "7701234567",
				kpp: "770101001",
				logoUrl: testLogoUrl,
				stampUrl: testStampUrl,
			},
		});

		assert.equal(putResponse.statusCode, 200, `Expected 200, got ${putResponse.statusCode}: ${putResponse.payload}`);
		const putBody = JSON.parse(putResponse.payload);
		assert.equal(putBody.profile.logoUrl, testLogoUrl);
		assert.equal(putBody.profile.stampUrl, testStampUrl);

		// 2. Query GET /api/settings/clinic/profile to verify fail-closed persistence
		const getResponse = await app.inject({
			method: "GET",
			url: "/api/settings/clinic/profile",
			headers: authHeaders(ORG_ID),
		});

		assert.equal(getResponse.statusCode, 200, `Expected 200, got ${getResponse.statusCode}: ${getResponse.payload}`);
		const getBody = JSON.parse(getResponse.payload);
		assert.equal(getBody.clinicName, "Клиника Dente Харденинг Плюс");
		assert.equal(getBody.inn, "7701234567");
		assert.equal(getBody.kpp, "770101001");
		assert.equal(getBody.logoUrl, testLogoUrl);
		assert.equal(getBody.stampUrl, testStampUrl);
	});

	it("2. PUT /api/settings/doctor-preferences persists digital signature and autonomy preferences into PostgreSQL", async () => {
		const putResponse = await app.inject({
			method: "PUT",
			url: "/api/settings/doctor-preferences",
			headers: authHeaders(ORG_ID, "doctor"),
			payload: {
				specialty: "therapist",
				preferences: {
					digitalSignatureMode: "ukep",
					signatureTitle: "Врач-стоматолог-терапевт высшей квалификационной категории",
					autoStampEmkOnClose: true,
					autoMkb10: true,
					somaticWarnings: true,
				},
			},
		});

		assert.equal(putResponse.statusCode, 200, `Expected 200, got ${putResponse.statusCode}: ${putResponse.payload}`);
		const putBody = JSON.parse(putResponse.payload);
		assert.equal(putBody.success, true);
		assert.equal(putBody.preferences.digitalSignatureMode, "ukep");
		assert.equal(putBody.preferences.signatureTitle, "Врач-стоматолог-терапевт высшей квалификационной категории");
		assert.equal(putBody.preferences.autoStampEmkOnClose, true);

		// Verify retrieval
		const getResponse = await app.inject({
			method: "GET",
			url: "/api/settings/doctor-preferences",
			headers: authHeaders(ORG_ID, "doctor"),
		});

		assert.equal(getResponse.statusCode, 200);
		const getBody = JSON.parse(getResponse.payload);
		assert.equal(getBody.preferences.digitalSignatureMode, "ukep");
		assert.equal(getBody.preferences.signatureTitle, "Врач-стоматолог-терапевт высшей квалификационной категории");
		assert.equal(getBody.preferences.autoStampEmkOnClose, true);
	});

	it("3. POST /api/hardware/test-print fails closed with 502 without printer and dispatches bytes via DI spoolerTransport", async () => {
		const missingPrinterResponse = await app.inject({
			method: "POST",
			url: "/api/hardware/test-print",
			headers: authHeaders(ORG_ID),
			payload: {
				deviceType: "thermal_receipt",
				interface: "system_spooler",
				paperWidthMm: 58,
				systemPrinterName: "DENTE_NONEXISTENT_SPOOLER_XP58",
				customMessage: "DENTE CRM TEST PRINT",
			},
		});

		assert.equal(
			missingPrinterResponse.statusCode,
			502,
			`Expected fail-closed 502 without real printer, got ${missingPrinterResponse.statusCode}: ${missingPrinterResponse.payload}`,
		);
		const missingBody = JSON.parse(missingPrinterResponse.payload);
		assert.equal(missingBody.success, false);
		assert.equal(missingBody.result.success, false);

		const dispatchedJobs: Array<{ printerName: string; bytes: Uint8Array }> = [];
		const diApp = createTenantTestApp();
		await registerHardwareRoutes(diApp, {
			hardwareService: new HardwareDiscoveryService({
				spoolerTransport: {
					isPrinterInstalled: async (printerName) => printerName === "Xprinter XP-58",
					sendRawBytes: async (printerName, payloadBytes) => {
						dispatchedJobs.push({ printerName, bytes: payloadBytes });
					},
				},
			}),
		});
		await diApp.ready();

		try {
			const printResponse = await diApp.inject({
				method: "POST",
				url: "/api/hardware/test-print",
				headers: authHeaders(ORG_ID),
				payload: {
					deviceType: "thermal_receipt",
					interface: "system_spooler",
					paperWidthMm: 58,
					systemPrinterName: "Xprinter XP-58",
					customMessage: "DENTE CRM TEST PRINT",
				},
			});

			assert.equal(
				printResponse.statusCode,
				200,
				`Expected 200 via DI spoolerTransport, got ${printResponse.statusCode}: ${printResponse.payload}`,
			);
			const printBody = JSON.parse(printResponse.payload);
			assert.equal(printBody.success, true);
			assert.equal(dispatchedJobs.length, 1);
			assert.equal(dispatchedJobs[0]?.printerName, "Xprinter XP-58");
			assert.equal(printBody.result.bytesSent, dispatchedJobs[0]?.bytes.length);
			assert.ok(printBody.result.bytesSent > 0);
			assert.ok(printBody.result.rawHexPreview);
		} finally {
			await diApp.close();
		}
	});

	it("4. Settings routes (branches & tenant-scoped backup) work under PG18 FORCE RLS without createTenantTestApp onRoute hook", async () => {
		const rawApp = Fastify();
		await registerSettingsRoutes(rawApp);
		let createdFilePath: string | undefined;
		try {
			const branchesRes = await rawApp.inject({
				method: "GET",
				url: "/api/branches",
				headers: authHeaders(ORG_ID),
			});
			assert.equal(branchesRes.statusCode, 200, branchesRes.payload);
			const branchesBody = JSON.parse(branchesRes.payload) as {
				success: boolean;
				data: unknown[];
				total: number;
			};
			assert.equal(branchesBody.success, true);
			assert.ok(Array.isArray(branchesBody.data));
			assert.ok(branchesBody.total >= 1);

			const backupRes = await rawApp.inject({
				method: "POST",
				url: "/api/settings/backup/create",
				headers: authHeaders(ORG_ID),
				payload: {},
			});
			assert.equal(backupRes.statusCode, 200, backupRes.payload);
			const backupBody = JSON.parse(backupRes.payload) as {
				success: boolean;
				filename: string;
				sizeBytes: number;
			};
			assert.equal(backupBody.success, true);
			assert.equal("filePath" in backupBody, false);
			assert.ok(backupBody.filename.startsWith(`org_${ORG_ID}_backup_`));
			assert.ok(backupBody.filename.endsWith(".dentalbackup"));
			assert.ok(backupBody.sizeBytes > 0);
			createdFilePath = path.join(
				process.env.DENTE_BACKUP_DIR?.trim() || path.resolve(process.cwd(), "../../backups"),
				backupBody.filename,
			);
		} finally {
			if (createdFilePath && fs.existsSync(createdFilePath)) {
				fs.unlinkSync(createdFilePath);
			}
			await rawApp.close();
		}
	});
});
