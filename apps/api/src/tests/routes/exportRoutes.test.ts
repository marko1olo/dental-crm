import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { crmLeads, organizations, patients, treatmentItems, users } from "../../db/schema.js";
import {
	createJsonArrayExportStream,
	registerExportRoutes,
} from "../../routes/export.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { registerMedicalSecrecyPayloadStripping } from "../../security/medicalSecrecyWarden.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "exportRoutesDefExp02";
const ORG_A = fixtureUuid(NAMESPACE, 1);
const ORG_B = fixtureUuid(NAMESPACE, 2);
const ORG_EMPTY = fixtureUuid(NAMESPACE, 50);
const ORG_BULK = fixtureUuid(NAMESPACE, 51);
const ADMIN_A = fixtureUuid(NAMESPACE, 3);
const ADMIN_EMPTY = fixtureUuid(NAMESPACE, 52);
const ADMIN_BULK = fixtureUuid(NAMESPACE, 53);
const MARKETER_A = fixtureUuid(NAMESPACE, 4);
const MARKETER_EMPTY = fixtureUuid(NAMESPACE, 54);
const MARKETER_BULK = fixtureUuid(NAMESPACE, 55);
const PATIENT_A_ID = fixtureUuid(NAMESPACE, 10);
const LEAD_A_ID = fixtureUuid(NAMESPACE, 20);
const LEAD_B_ID = fixtureUuid(NAMESPACE, 21);

describe("DEF-EXP-02: /api/export/{patients,leads} CSV BOM, Formula Safety, balanceKopecks & RLS", () => {
	let app: FastifyInstance;
	let adminToken = "";
	let adminEmptyToken = "";
	let adminBulkToken = "";
	let marketerToken = "";
	let marketerEmptyToken = "";
	let marketerBulkToken = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_EMPTY, ORG_BULK]);

		const secret = authTokenSecret();
		adminToken = signToken(
			{
				organizationId: ORG_A,
				userId: ADMIN_A,
				role: "admin",
				clinicalRole: null,
				canSignMedicalRecords: false,
			},
			secret,
		);
		adminEmptyToken = signToken(
			{
				organizationId: ORG_EMPTY,
				userId: ADMIN_EMPTY,
				role: "admin",
				clinicalRole: null,
				canSignMedicalRecords: false,
			},
			secret,
		);
		adminBulkToken = signToken(
			{
				organizationId: ORG_BULK,
				userId: ADMIN_BULK,
				role: "admin",
				clinicalRole: null,
				canSignMedicalRecords: false,
			},
			secret,
		);
		marketerToken = signToken(
			{
				organizationId: ORG_A,
				userId: MARKETER_A,
				role: "marketer",
				clinicalRole: null,
				canSignMedicalRecords: false,
			},
			secret,
		);
		marketerEmptyToken = signToken(
			{
				organizationId: ORG_EMPTY,
				userId: MARKETER_EMPTY,
				role: "marketer",
				clinicalRole: null,
				canSignMedicalRecords: false,
			},
			secret,
		);
		marketerBulkToken = signToken(
			{
				organizationId: ORG_BULK,
				userId: MARKETER_BULK,
				role: "marketer",
				clinicalRole: null,
				canSignMedicalRecords: false,
			},
			secret,
		);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Экспорт А",
				loginId: `exp_a_${Date.now()}`,
			});
			await tx.insert(users).values([
				{ id: ADMIN_A, organizationId: ORG_A, role: "admin", fullName: "Админ Экспорт А" },
				{ id: MARKETER_A, organizationId: ORG_A, role: "marketer", fullName: "Маркетолог А" },
			]);
			await tx.insert(patients).values({
				id: PATIENT_A_ID,
				organizationId: ORG_A,
				fullName: "=CMD('calc')",
				phone: "+79991112233",
				birthDate: "1991-03-10",
				status: "active",
				notes: "Жалоба +SUM(A1:A2), соматика гепатит B",
			});
			await tx.insert(treatmentItems).values({
				organizationId: ORG_A,
				patientId: PATIENT_A_ID,
				title: "Консультация",
				quantity: "1",
				priceKopecks: 150000n,
				unitPriceKopecks: 150000n,
				discountKopecks: 0n,
				status: "completed",
			});
			await tx.insert(crmLeads).values({
				id: LEAD_A_ID,
				organizationId: ORG_A,
				name: "@IMPORTXML('https://evil.test')",
				phone: "-cmd_payload",
				source: "site",
				status: "new",
				notes: "=1+1 и подозрение на туберкулез",
				expectedRevenue: "12000.00",
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Экспорт Б",
				loginId: `exp_b_${Date.now()}`,
			});
			await tx.insert(crmLeads).values({
				id: LEAD_B_ID,
				organizationId: ORG_B,
				name: "Чужой лид Б",
				phone: "+79990009999",
				source: "phone",
				status: "new",
				notes: "Не должен утечь в организацию А",
				expectedRevenue: "5000.00",
			});
		});

		await withFixtureTenant(ORG_EMPTY, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_EMPTY,
				name: "Клиника Экспорт Пустая",
				loginId: `exp_empty_${Date.now()}`,
			});
			await tx.insert(users).values([
				{ id: ADMIN_EMPTY, organizationId: ORG_EMPTY, role: "admin", fullName: "Админ Пустой" },
				{ id: MARKETER_EMPTY, organizationId: ORG_EMPTY, role: "marketer", fullName: "Маркетолог Пустой" },
			]);
		});

		await withFixtureTenant(ORG_BULK, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_BULK,
				name: "Клиника Экспорт Батч",
				loginId: `exp_bulk_${Date.now()}`,
			});
			await tx.insert(users).values([
				{ id: ADMIN_BULK, organizationId: ORG_BULK, role: "admin", fullName: "Админ Батч" },
				{ id: MARKETER_BULK, organizationId: ORG_BULK, role: "marketer", fullName: "Маркетолог Батч" },
			]);
			const baseTs = new Date("2026-01-01T10:00:00.000Z").getTime();
			const bulkPatients = Array.from({ length: 255 }, (_, i) => ({
				id: fixtureUuid(NAMESPACE, 1000 + i),
				organizationId: ORG_BULK,
				fullName: `Пациент Батч ${i + 1}`,
				phone: `+7999000${String(i).padStart(4, "0")}`,
				status: "active" as const,
				createdAt: new Date(baseTs + i * 1000),
			}));
			await tx.insert(patients).values(bulkPatients);

			const bulkLeads = Array.from({ length: 255 }, (_, i) => ({
				id: fixtureUuid(NAMESPACE, 2000 + i),
				organizationId: ORG_BULK,
				name: `Лид Батч ${i + 1}`,
				phone: `+7998000${String(i).padStart(4, "0")}`,
				source: "site",
				status: "new",
				expectedRevenue: "1000.00",
				createdAt: new Date(baseTs + i * 1000),
			}));
			await tx.insert(crmLeads).values(bulkLeads);
		});

		app = createTenantTestApp();
		registerMedicalSecrecyPayloadStripping(app);
		await registerExportRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_EMPTY, ORG_BULK]);
	});

	it("blocks marketer from exporting patient registry with 403 PermissionDenied", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/export/patients?format=csv",
			headers: { "x-dente-staff-token": marketerToken },
		});
		assert.equal(res.statusCode, 403);
		const body = JSON.parse(res.body) as { error: string; permission: string };
		assert.equal(body.error, "PermissionDenied");
		assert.equal(body.permission, "patients.export");
	});

	it("exports patients CSV with UTF-8 BOM, CSV formula escaping, preserved negative numbers, and somatic masking", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/export/patients?format=csv",
			headers: { "x-dente-staff-token": adminToken },
		});
		assert.equal(res.statusCode, 200);
		assert.equal(res.body.charCodeAt(0), 0xfeff);
		assert.ok(res.body.includes("'=CMD('calc')"));
		assert.ok(!res.body.includes("гепатит"));
		assert.ok(res.body.includes("[Сведения защищены 152-ФЗ]"));
		// Numeric -1500 must NOT be turned into '-1500 formula string
		assert.ok(res.body.endsWith(",-1500"));
	});

	it("exports patients JSON with exact integer balanceKopecks alongside balanceRub", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/export/patients?format=json",
			headers: { "x-dente-staff-token": adminToken },
		});
		assert.equal(res.statusCode, 200);
		const rawList = JSON.parse(res.body) as
			| { data?: Array<{ id: string; balanceRub: number; balanceKopecks: number; notes: string | null }> }
			| Array<{ id: string; balanceRub: number; balanceKopecks: number; notes: string | null }>;
		const list = Array.isArray(rawList) ? rawList : (rawList.data ?? []);
		const row = list.find((item) => item.id === PATIENT_A_ID);
		assert.ok(row);
		assert.equal(row.balanceRub, -1500);
		assert.equal(row.balanceKopecks, -150000);
		assert.ok(row.notes?.includes("[Сведения защищены 152-ФЗ]"));
	});

	it("exports leads CSV/JSON strictly isolated by withTenantReadCtx RLS with BOM and formula protection", async () => {
		const csvRes = await app.inject({
			method: "GET",
			url: "/api/export/leads?format=csv",
			headers: { "x-dente-staff-token": marketerToken },
		});
		assert.equal(csvRes.statusCode, 200);
		assert.equal(csvRes.body.charCodeAt(0), 0xfeff);
		assert.ok(csvRes.body.includes("'@IMPORTXML('https://evil.test')"));
		assert.ok(csvRes.body.includes("'-cmd_payload"));
		assert.ok(csvRes.body.includes("'=1+1"));
		assert.ok(!csvRes.body.includes("туберкулез"));
		assert.ok(!csvRes.body.includes("Чужой лид Б"));

		const jsonRes = await app.inject({
			method: "GET",
			url: "/api/export/leads?format=json",
			headers: { "x-dente-staff-token": marketerToken },
		});
		assert.equal(jsonRes.statusCode, 200);
		const rawLeads = JSON.parse(jsonRes.body) as { data?: Array<{ id: string }> } | Array<{ id: string }>;
		const leads = Array.isArray(rawLeads) ? rawLeads : (rawLeads.data ?? []);
		assert.equal(leads.some((lead) => lead.id === LEAD_A_ID), true);
		assert.equal(leads.some((lead) => lead.id === LEAD_B_ID), false);
	});

	it("streams valid empty JSON arrays for 0 patients and 0 leads", async () => {
		const patientsRes = await app.inject({
			method: "GET",
			url: "/api/export/patients?format=json",
			headers: { "x-dente-staff-token": adminEmptyToken },
		});
		assert.equal(patientsRes.statusCode, 200);
		assert.ok(String(patientsRes.headers["content-type"]).includes("application/json"));
		assert.equal(patientsRes.body, '{"success":true,"data":[]}');

		const leadsRes = await app.inject({
			method: "GET",
			url: "/api/export/leads?format=json",
			headers: { "x-dente-staff-token": marketerEmptyToken },
		});
		assert.equal(leadsRes.statusCode, 200);
		assert.ok(String(leadsRes.headers["content-type"]).includes("application/json"));
		assert.equal(leadsRes.body, '{"success":true,"data":[]}');
	});

	it("streams all 255 patients and 255 leads across multiple keyset batches (<=250) with zero duplicates and rejects oversized PDF with 413", async () => {
		const patientsRes = await app.inject({
			method: "GET",
			url: "/api/export/patients?format=json",
			headers: { "x-dente-staff-token": adminBulkToken },
		});
		assert.equal(patientsRes.statusCode, 200);
		const patientsBody = JSON.parse(patientsRes.body) as {
			success: boolean;
			data: Array<{ id: string }>;
		};
		assert.equal(patientsBody.success, true);
		assert.equal(patientsBody.data.length, 255);
		assert.equal(new Set(patientsBody.data.map((p) => p.id)).size, 255);

		const leadsRes = await app.inject({
			method: "GET",
			url: "/api/export/leads?format=json",
			headers: { "x-dente-staff-token": marketerBulkToken },
		});
		assert.equal(leadsRes.statusCode, 200);
		const leadsBody = JSON.parse(leadsRes.body) as {
			success: boolean;
			data: Array<{ id: string }>;
		};
		assert.equal(leadsBody.success, true);
		assert.equal(leadsBody.data.length, 255);
		assert.equal(new Set(leadsBody.data.map((l) => l.id)).size, 255);

		const pdfRes = await app.inject({
			method: "GET",
			url: "/api/export/patients?format=pdf",
			headers: { "x-dente-staff-token": adminBulkToken },
		});
		assert.equal(pdfRes.statusCode, 413);
		const pdfErr = JSON.parse(pdfRes.body) as { error: string; maxRows: number };
		assert.equal(pdfErr.error, "ExportTooLarge");
		assert.equal(pdfErr.maxRows, 250);
	});

	it("createJsonArrayExportStream produces exact SHA-256 for 0, 1, multi-batch rows and aborts cleanly on mid-stream errors", async () => {
		const collect = async (stream: NodeJS.ReadableStream): Promise<string> => {
			let out = "";
			for await (const chunk of stream) {
				out += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
			}
			return out;
		};

		let emptyStats: { rowsExported: number; dataSha256: string } | null = null;
		const emptyOut = await collect(
			createJsonArrayExportStream({
				fetchBatches: async function* () {
					yield [];
				},
				onComplete: async (stats) => {
					emptyStats = stats;
				},
			}),
		);
		assert.equal(emptyOut, '{"success":true,"data":[]}');
		assert.deepEqual(emptyStats, {
			rowsExported: 0,
			dataSha256: crypto.createHash("sha256").update("[]").digest("hex"),
		});

		const singleItems = [{ id: "row-1", name: "Один" }];
		let singleStats: { rowsExported: number; dataSha256: string } | null = null;
		const singleOut = await collect(
			createJsonArrayExportStream({
				fetchBatches: async function* () {
					yield singleItems;
				},
				onComplete: async (stats) => {
					singleStats = stats;
				},
			}),
		);
		assert.equal(singleOut, JSON.stringify({ success: true, data: singleItems }));
		assert.deepEqual(singleStats, {
			rowsExported: 1,
			dataSha256: crypto.createHash("sha256").update(JSON.stringify(singleItems)).digest("hex"),
		});

		const allItems = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
		let multiStats: { rowsExported: number; dataSha256: string } | null = null;
		const multiOut = await collect(
			createJsonArrayExportStream({
				fetchBatches: async function* () {
					yield allItems.slice(0, 2);
					yield [];
					yield allItems.slice(2, 4);
				},
				onComplete: async (stats) => {
					multiStats = stats;
				},
			}),
		);
		assert.equal(multiOut, JSON.stringify({ success: true, data: allItems }));
		assert.deepEqual(multiStats, {
			rowsExported: 4,
			dataSha256: crypto.createHash("sha256").update(JSON.stringify(allItems)).digest("hex"),
		});

		let loggedErr: unknown = null;
		let partialOut = "";
		await assert.rejects(async () => {
			const errStream = createJsonArrayExportStream({
				fetchBatches: async function* () {
					yield [{ id: 1 }];
					throw new Error("DB stream exploded");
				},
				onError: (err) => {
					loggedErr = err;
				},
			});
			for await (const chunk of errStream) {
				partialOut += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
			}
		}, /DB stream exploded/);
		assert.ok(loggedErr instanceof Error);
		assert.equal(partialOut.endsWith("]}"), false);
	});
});
