import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { dbRaw } from "../db/client.js";
import { egiszOutbox, organizations, patients, users, visits } from "../db/schema.js";
import { fixtureUuid, purgeFixtureOrganizations } from "./support/fixtureOrganizations.js";
import { registerN3HealthRoutes } from "../routes/egisz/n3HealthRoutes.js";
import { registerEgiszOutboxRoutes } from "../routes/egisz/outboxRoutes.js";
import { registerVisitCdaExportRoute } from "../routes/egisz/visitCdaExport.js";
import { batchTrackingRoutes } from "../routes/inventory/batchTrackingRoutes.js";
import { registerTechCardNormHandlers } from "../routes/inventory/consumables/techCardNormHandlers.js";
import { registerItemCatalogMutations } from "../routes/inventory/itemCatalog/itemCatalogMutationRoutes.js";
import { procedureRuleRoutes } from "../routes/inventory/procedureRuleRoutes.js";
import { registerSupplierInvoiceQueries } from "../routes/inventory/supplierInvoices/invoiceDraftAndItems.js";
import { registerAuditTrailRoutes } from "../routes/inventory/writeOffModules/writeOffAuditTrail.js";
import { registerFefoPartiesRoutes } from "../routes/inventory/writeOffModules/writeOffFefoParties.js";
import { registerSoftOverdraftRoutes } from "../routes/inventory/writeOffModules/writeOffSoftOverdraft.js";
import { registerMarketingRoutes } from "../routes/marketing.js";
import { requireMarketingReadAccess } from "../routes/marketingModules/marketingAccessGuard.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	getRequestIdentity,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { signToken } from "../utils/cryptoHelper.js";

const FIXTURE_NS = `h211-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const OWNER_USER_ID = fixtureUuid(FIXTURE_NS, 3);
const OWNER_SESSION_ID = randomUUID();
const REVOKED_USER_ID = fixtureUuid(FIXTURE_NS, 4);
const REVOKED_SESSION_ID = randomUUID();
const FOREIGN_DOCTOR_ID = fixtureUuid(FIXTURE_NS, 5);
const FOREIGN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 6);
const FOREIGN_VISIT_ID = fixtureUuid(FIXTURE_NS, 7);
const FOREIGN_OUTBOX_ID = fixtureUuid(FIXTURE_NS, 8);
const DUMMY_UUID = "00000000-0000-4000-8000-000000000211";
const ADMIN_SECRET = "h211-production-admin-secret-regression-0123456789";
const TEST_AUTH_TOKEN_SECRET = "h211-prod-auth-token-secret-synthetic-fixture-0123456789";

interface RouteProbe {
	readonly label: string;
	readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
	readonly payload?: Record<string, unknown>;
}

const HARDENED_PROBES: readonly RouteProbe[] = [
	// inventory/batchTrackingRoutes.ts (2 flags)
	{ label: "inventory batches org", method: "GET", url: `/api/inventory/${ORG_ID}/batches` },
	{ label: "inventory batches", method: "GET", url: "/api/inventory/batches" },
	{ label: "inventory batches expiring org", method: "GET", url: `/api/inventory/${ORG_ID}/batches/expiring` },
	{ label: "inventory batches expiring", method: "GET", url: "/api/inventory/batches/expiring" },
	{ label: "inventory receive-batch org", method: "POST", url: `/api/inventory/${ORG_ID}/receive-batch`, payload: {} },
	{ label: "inventory receive-batch", method: "POST", url: "/api/inventory/receive-batch", payload: {} },
	// inventory/consumables/techCardNormHandlers.ts (2 flags)
	{ label: "consumables list", method: "GET", url: "/api/treatment-consumables" },
	{ label: "consumables create", method: "POST", url: "/api/treatment-consumables", payload: {} },
	{ label: "consumables delete", method: "DELETE", url: `/api/treatment-consumables/${DUMMY_UUID}` },
	{ label: "consumables reorder-suggestions", method: "GET", url: "/api/treatment-consumables/reorder-suggestions" },
	{ label: "consumables service recipe", method: "GET", url: `/api/treatment-consumables/${ORG_ID}/service/${DUMMY_UUID}` },
	// inventory/itemCatalog/itemCatalogMutationRoutes.ts (1 flag)
	{ label: "inventory item create org", method: "POST", url: `/api/inventory/${ORG_ID}`, payload: {} },
	{ label: "inventory item create org items", method: "POST", url: `/api/inventory/${ORG_ID}/items`, payload: {} },
	{ label: "inventory item create", method: "POST", url: "/api/inventory/items", payload: {} },
	{ label: "inventory item put org", method: "PUT", url: `/api/inventory/${ORG_ID}/${DUMMY_UUID}`, payload: {} },
	{ label: "inventory item put org items", method: "PUT", url: `/api/inventory/${ORG_ID}/items/${DUMMY_UUID}`, payload: {} },
	{ label: "inventory item put", method: "PUT", url: `/api/inventory/items/${DUMMY_UUID}`, payload: {} },
	{ label: "inventory item delete org", method: "DELETE", url: `/api/inventory/${ORG_ID}/${DUMMY_UUID}` },
	{ label: "inventory item delete org items", method: "DELETE", url: `/api/inventory/${ORG_ID}/items/${DUMMY_UUID}` },
	{ label: "inventory item delete", method: "DELETE", url: `/api/inventory/items/${DUMMY_UUID}` },
	{ label: "inventory item patch org items", method: "PATCH", url: `/api/inventory/${ORG_ID}/items/${DUMMY_UUID}`, payload: {} },
	{ label: "inventory item patch org", method: "PATCH", url: `/api/inventory/${ORG_ID}/${DUMMY_UUID}`, payload: {} },
	{ label: "inventory item patch", method: "PATCH", url: `/api/inventory/items/${DUMMY_UUID}`, payload: {} },
	// inventory/procedureRuleRoutes.ts (2 flags)
	{ label: "inventory tech-cards", method: "GET", url: `/api/inventory/${ORG_ID}/tech-cards` },
	{ label: "inventory rules list", method: "GET", url: `/api/inventory/${ORG_ID}/rules` },
	{ label: "inventory rules seed-defaults", method: "POST", url: `/api/inventory/${ORG_ID}/rules/seed-defaults`, payload: {} },
	{ label: "inventory rules by service", method: "GET", url: `/api/inventory/${ORG_ID}/rules/${DUMMY_UUID}` },
	{ label: "inventory rules create", method: "POST", url: `/api/inventory/${ORG_ID}/rules`, payload: {} },
	{ label: "inventory rules delete", method: "DELETE", url: `/api/inventory/${ORG_ID}/rules/${DUMMY_UUID}` },
	{ label: "inventory rules delete service", method: "DELETE", url: `/api/inventory/${ORG_ID}/rules/service/${DUMMY_UUID}` },
	// inventory/supplierInvoices/invoiceDraftAndItems.ts (1 flag)
	{ label: "inventory waybills org", method: "GET", url: `/api/inventory/${ORG_ID}/waybills` },
	{ label: "inventory waybills", method: "GET", url: "/api/inventory/waybills" },
	{ label: "inventory invoices org", method: "GET", url: `/api/inventory/${ORG_ID}/invoices` },
	{ label: "inventory invoices", method: "GET", url: "/api/inventory/invoices" },
	// inventory/writeOffModules/writeOffAuditTrail.ts (1 flag)
	{ label: "inventory auto-bom-deduct org", method: "POST", url: `/api/inventory/${ORG_ID}/auto-bom-deduct`, payload: {} },
	{ label: "inventory auto-bom-deduct", method: "POST", url: "/api/inventory/auto-bom-deduct", payload: {} },
	{ label: "inventory deduct visit org", method: "POST", url: `/api/inventory/${ORG_ID}/deduct/visit`, payload: {} },
	{ label: "inventory deduct visit", method: "POST", url: "/api/inventory/deduct/visit", payload: {} },
	// inventory/writeOffModules/writeOffFefoParties.ts (1 flag)
	{ label: "inventory deduct org", method: "POST", url: `/api/inventory/${ORG_ID}/deduct`, payload: {} },
	{ label: "inventory deduct", method: "POST", url: "/api/inventory/deduct", payload: {} },
	{ label: "inventory write-off org", method: "POST", url: `/api/inventory/${ORG_ID}/write-off`, payload: {} },
	{ label: "inventory write-off", method: "POST", url: "/api/inventory/write-off", payload: {} },
	{ label: "inventory nested write-off org", method: "POST", url: `/api/inventory/${ORG_ID}/inventory/write-off`, payload: {} },
	{ label: "inventory nested write-off", method: "POST", url: "/api/inventory/inventory/write-off", payload: {} },
	{ label: "inventory writeoff org", method: "POST", url: `/api/inventory/${ORG_ID}/writeoff`, payload: {} },
	{ label: "inventory writeoff", method: "POST", url: "/api/inventory/writeoff", payload: {} },
	{ label: "inventory transactions org", method: "POST", url: `/api/inventory/${ORG_ID}/transactions`, payload: {} },
	{ label: "inventory transactions", method: "POST", url: "/api/inventory/transactions", payload: {} },
	{ label: "inventory quick-deduct-surgical org", method: "POST", url: `/api/inventory/${ORG_ID}/quick-deduct-surgical`, payload: {} },
	{ label: "inventory quick-deduct-surgical", method: "POST", url: "/api/inventory/quick-deduct-surgical", payload: {} },
	// inventory/writeOffModules/writeOffSoftOverdraft.ts (1 flag)
	{ label: "inventory soft-overdraft-deduct org", method: "POST", url: `/api/inventory/${ORG_ID}/soft-overdraft-deduct`, payload: {} },
	{ label: "inventory soft-overdraft-deduct", method: "POST", url: "/api/inventory/soft-overdraft-deduct", payload: {} },
	// marketing.ts (1 flag)
	{ label: "marketing attribution", method: "GET", url: "/api/marketing/attribution" },
	{ label: "marketing romi", method: "GET", url: "/api/marketing/romi" },
	{ label: "marketing funnel", method: "GET", url: "/api/marketing/online-booking/funnel" },
	{ label: "marketing cohort-segments", method: "GET", url: "/api/marketing/cohort-segments" },
	{ label: "marketing field-reqs get", method: "GET", url: "/api/marketing/patient-field-requirements" },
	{ label: "marketing field-reqs put", method: "PUT", url: "/api/marketing/patient-field-requirements", payload: {} },
	{ label: "marketing reports", method: "GET", url: "/api/marketing/reports" },
	// marketingModules/promos/marketingPromoHandlers.ts (1 flag)
	{ label: "marketing promos get", method: "GET", url: "/api/marketing/promos" },
	{ label: "marketing promos post", method: "POST", url: "/api/marketing/promos", payload: {} },
	{ label: "marketing promos patch status", method: "PATCH", url: `/api/marketing/promos/${DUMMY_UUID}/status`, payload: {} },
	// marketingModules/promos/marketingChannelRoutes.ts (1 flag)
	{ label: "marketing romi-channels get", method: "GET", url: "/api/marketing/romi-channels" },
	{ label: "marketing campaigns post", method: "POST", url: "/api/marketing/campaigns", payload: {} },
	{ label: "marketing romi-channels post", method: "POST", url: "/api/marketing/romi-channels", payload: {} },
	{ label: "marketing romi-channels reset", method: "POST", url: "/api/marketing/romi-channels/reset", payload: {} },
	// egisz/n3/n3EmkRoutes.ts (1 flag)
	{ label: "egisz n3 emk add-document", method: "POST", url: "/api/egisz/n3health/emk/add-document", payload: {} },
	{ label: "egisz n3 emk send-document", method: "POST", url: "/api/egisz/n3health/emk/send-document", payload: {} },
	{ label: "egisz n3 emk close-case", method: "POST", url: "/api/egisz/n3health/emk/close-case", payload: {} },
	// egisz/n3/n3EventLogAndNsiRoutes.ts (1 flag)
	{ label: "egisz n3 eventlog status", method: "GET", url: `/api/egisz/n3health/eventlog/status/${DUMMY_UUID}` },
	{ label: "egisz n3 eventlog reexport", method: "POST", url: "/api/egisz/n3health/eventlog/reexport", payload: {} },
	{ label: "egisz n3 eventlog queues", method: "GET", url: "/api/egisz/n3health/eventlog/queues" },
	{ label: "egisz n3 nsi codesystem", method: "GET", url: "/api/egisz/n3health/nsi/codesystem" },
	{ label: "egisz n3 nsi valueset", method: "GET", url: "/api/egisz/n3health/nsi/valueset" },
	// egisz/n3/n3PixRoutes.ts (1 flag)
	{ label: "egisz n3 pix add-patient", method: "POST", url: "/api/egisz/n3health/pix/add-patient", payload: {} },
	{ label: "egisz n3 pix find-patients", method: "POST", url: "/api/egisz/n3health/pix/find-patients", payload: {} },
	// egisz/n3HealthRoutes.ts (1 flag)
	{ label: "egisz n3 status", method: "GET", url: "/api/egisz/n3health/status" },
	{ label: "egisz n3 config", method: "POST", url: "/api/egisz/n3health/config", payload: {} },
	// egisz/outboxRoutes.ts (1 flag)
	{ label: "egisz outbox dispatch", method: "POST", url: "/api/egisz/outbox/dispatch", payload: {} },
	{ label: "egisz outbox sync-status", method: "POST", url: "/api/egisz/outbox/sync-status", payload: {} },
	{ label: "egisz outbox status", method: "GET", url: "/api/egisz/outbox/status" },
	{ label: "clinical egisz outbox", method: "GET", url: "/api/clinical/egisz/outbox" },
	{ label: "egisz outbox list", method: "GET", url: "/api/egisz/outbox" },
	{ label: "egisz journal list", method: "GET", url: "/api/egisz/journal" },
	{ label: "egisz outbox receipt", method: "GET", url: `/api/egisz/outbox/${DUMMY_UUID}/receipt` },
	// egisz/visitCdaExport.ts (1 flag)
	{ label: "egisz visit cda", method: "GET", url: `/api/egisz/visits/${DUMMY_UUID}/cda` },
];

const MARKETING_STAFF_REQUIRED_WRITES: readonly RouteProbe[] = [
	{ label: "marketing promos post", method: "POST", url: "/api/marketing/promos", payload: {} },
	{ label: "marketing promos patch status", method: "PATCH", url: `/api/marketing/promos/${DUMMY_UUID}/status`, payload: {} },
	{ label: "marketing campaigns post", method: "POST", url: "/api/marketing/campaigns", payload: {} },
	{ label: "marketing romi-channels post", method: "POST", url: "/api/marketing/romi-channels", payload: {} },
	{ label: "marketing romi-channels reset", method: "POST", url: "/api/marketing/romi-channels/reset", payload: {} },
];

const FOREIGN_TENANT_PROBES: readonly RouteProbe[] = [
	{ label: "foreign batches", method: "GET", url: `/api/inventory/${FOREIGN_ORG_ID}/batches` },
	{ label: "foreign batches expiring", method: "GET", url: `/api/inventory/${FOREIGN_ORG_ID}/batches/expiring` },
	{ label: "foreign receive-batch", method: "POST", url: `/api/inventory/${FOREIGN_ORG_ID}/receive-batch`, payload: {} },
	{ label: "foreign consumables service recipe", method: "GET", url: `/api/treatment-consumables/${FOREIGN_ORG_ID}/service/${DUMMY_UUID}` },
	{ label: "foreign item create", method: "POST", url: `/api/inventory/${FOREIGN_ORG_ID}`, payload: {} },
	{ label: "foreign tech-cards", method: "GET", url: `/api/inventory/${FOREIGN_ORG_ID}/tech-cards` },
	{ label: "foreign rules", method: "GET", url: `/api/inventory/${FOREIGN_ORG_ID}/rules` },
	{ label: "foreign waybills", method: "GET", url: `/api/inventory/${FOREIGN_ORG_ID}/waybills` },
	{ label: "foreign auto-bom-deduct", method: "POST", url: `/api/inventory/${FOREIGN_ORG_ID}/auto-bom-deduct`, payload: {} },
	{ label: "foreign deduct", method: "POST", url: `/api/inventory/${FOREIGN_ORG_ID}/deduct`, payload: {} },
	{ label: "foreign soft-overdraft-deduct", method: "POST", url: `/api/inventory/${FOREIGN_ORG_ID}/soft-overdraft-deduct`, payload: {} },
	{ label: "foreign egisz visit cda", method: "GET", url: `/api/egisz/visits/${FOREIGN_VISIT_ID}/cda` },
	{ label: "foreign egisz outbox receipt", method: "GET", url: `/api/egisz/outbox/${FOREIGN_OUTBOX_ID}/receipt` },
	{ label: "foreign egisz eventlog status", method: "GET", url: `/api/egisz/n3health/eventlog/status/${FOREIGN_OUTBOX_ID}` },
	{
		label: "foreign egisz eventlog reexport",
		method: "POST",
		url: "/api/egisz/n3health/eventlog/reexport",
		payload: { idDocumentMis: FOREIGN_OUTBOX_ID, queue: "REMD" },
	},
];

describe("Helium-211 allowAdminSecretBypass Batch 4 regression (PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
	let revokedStaffToken = "";
	const prevNodeEnv = process.env.NODE_ENV;
	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevSecret = process.env.DENTE_CLINICAL_ADMIN_SECRET;
	const prevSettingsSecret = process.env.DENTE_SETTINGS_ADMIN_SECRET;

	before(async () => {
		process.env.NODE_ENV = "production";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_TOKEN_SECRET;
		process.env.DENTE_CLINICAL_ADMIN_SECRET = ADMIN_SECRET;
		process.env.DENTE_SETTINGS_ADMIN_SECRET = ADMIN_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
		await dbRaw.insert(organizations).values([
			{ id: ORG_ID, name: "Helium-211 Batch 4 Clinic", inn: "7700000211", clinicMode: "small_clinic" },
			{ id: FOREIGN_ORG_ID, name: "Helium-211 Foreign Clinic", inn: "7700000212", clinicMode: "small_clinic" },
		]);
		await dbRaw.insert(users).values([
			{
				id: OWNER_USER_ID,
				organizationId: ORG_ID,
				fullName: "Владелец Тестовый Б4",
				role: "owner",
				loginId: `h211-owner-${OWNER_USER_ID.slice(0, 8)}`,
				currentSessionId: OWNER_SESSION_ID,
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			},
			{
				id: REVOKED_USER_ID,
				organizationId: ORG_ID,
				fullName: "Отозванная Сессия Б4",
				role: "owner",
				loginId: `h211-revoked-${REVOKED_USER_ID.slice(0, 8)}`,
				currentSessionId: randomUUID(),
				isActive: true,
			},
			{
				id: FOREIGN_DOCTOR_ID,
				organizationId: FOREIGN_ORG_ID,
				fullName: "Врач Чужой Клиники Б4",
				role: "doctor",
				loginId: `h211-foreign-${FOREIGN_DOCTOR_ID.slice(0, 8)}`,
				currentSessionId: randomUUID(),
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			},
		]);
		await dbRaw.insert(patients).values({
			id: FOREIGN_PATIENT_ID,
			organizationId: FOREIGN_ORG_ID,
			fullName: "Пациент Чужой Клиники Б4",
			phone: "+79000000211",
		});
		await dbRaw.insert(visits).values({
			id: FOREIGN_VISIT_ID,
			organizationId: FOREIGN_ORG_ID,
			patientId: FOREIGN_PATIENT_ID,
			status: "signed",
		});
		await dbRaw.insert(egiszOutbox).values({
			id: FOREIGN_OUTBOX_ID,
			organizationId: FOREIGN_ORG_ID,
			visitId: FOREIGN_VISIT_ID,
			patientId: FOREIGN_PATIENT_ID,
			doctorId: FOREIGN_DOCTOR_ID,
			docTypeNsiCode: "105",
			status: "ready_for_dispatch",
			payloadXml: "<ClinicalDocument/>",
			payloadHashSha256: "0000000000000000000000000000000000000000000000000000000000000211",
			doctorSignaturePkcs7: "MIIBagYJKoZIhvcNAQcCoIIBWzCCAVcCAQExDzAN",
			doctorCertSerial: "00A1B2C3D4E5F211",
			doctorCertSubject: "Тест Б4",
			doctorSignedAt: new Date("2026-12-22T10:00:00Z"),
			dedupeKey: `h211-foreign-${FOREIGN_OUTBOX_ID}`,
		});

		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());
		staffToken = signToken(
			{
				userId: OWNER_USER_ID,
				organizationId: ORG_ID,
				role: "owner",
				clinicalRole: "doctor",
				canSignMedicalRecords: true,
				isMedicalWorker: true,
				sessionId: OWNER_SESSION_ID,
			},
			authTokenSecret(),
		);
		revokedStaffToken = signToken(
			{
				userId: REVOKED_USER_ID,
				organizationId: ORG_ID,
				role: "owner",
				sessionId: REVOKED_SESSION_ID,
			},
			authTokenSecret(),
		);

		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});
		await app.register(async (instance) => {
			await instance.register(batchTrackingRoutes);
			await instance.register(procedureRuleRoutes);
			registerItemCatalogMutations(instance);
			registerSupplierInvoiceQueries(instance);
			await registerAuditTrailRoutes(instance);
			await registerFefoPartiesRoutes(instance);
			await registerSoftOverdraftRoutes(instance);
		}, { prefix: "/api/inventory" });
		await app.register(async (instance) => {
			await registerTechCardNormHandlers(instance);
		}, { prefix: "/api/treatment-consumables" });
		await registerMarketingRoutes(app);
		await registerN3HealthRoutes(app);
		registerEgiszOutboxRoutes(app);
		registerVisitCdaExportRoute(app);
		// Direct probe for exported requireMarketingReadAccess guard
		app.get("/__test/marketing-read-guard", async (request, reply) => {
			const orgId = await requireMarketingReadAccess(request, reply, "probe");
			if (!orgId) return;
			return reply.code(200).send({ ok: true, orgId });
		});
		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache(OWNER_USER_ID, ORG_ID);
		invalidateStaffSessionCache(REVOKED_USER_ID, ORG_ID);
		await dbRaw.delete(egiszOutbox).where(eq(egiszOutbox.organizationId, FOREIGN_ORG_ID));
		await dbRaw.delete(visits).where(eq(visits.organizationId, FOREIGN_ORG_ID));
		await dbRaw.delete(patients).where(eq(patients.organizationId, FOREIGN_ORG_ID));
		await dbRaw.delete(users).where(eq(users.organizationId, FOREIGN_ORG_ID));
		await dbRaw.delete(users).where(eq(users.organizationId, ORG_ID));
		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevSecret === undefined) delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		else process.env.DENTE_CLINICAL_ADMIN_SECRET = prevSecret;
		if (prevSettingsSecret === undefined) delete process.env.DENTE_SETTINGS_ADMIN_SECRET;
		else process.env.DENTE_SETTINGS_ADMIN_SECRET = prevSettingsSecret;
		resetAuthSecretCacheForTests();
	});

	test("NODE_ENV=production: missing staffToken with forged/valid x-dente-admin-secret returns 401/403 on every route and guard", async () => {
		const probes: readonly RouteProbe[] = [
			...HARDENED_PROBES,
			{ label: "marketingAccessGuard direct", method: "GET", url: "/__test/marketing-read-guard" },
		];
		for (const probe of probes) {
			for (const secretHeader of ["forged-secret", ADMIN_SECRET]) {
				const res = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: {
						...(probe.payload ? { "content-type": "application/json" } : {}),
						"x-dente-admin-secret": secretHeader,
					},
					...(probe.payload ? { payload: probe.payload } : {}),
				});
				assert.equal(
					res.statusCode === 401 || res.statusCode === 403,
					true,
					`${probe.label} (${secretHeader}): expected 401/403, got ${res.statusCode} (${res.body})`,
				);
				assert.equal(
					res.body.includes("OrgRequired"),
					false,
					`${probe.label}: admin secret bypassed AuthRequired into OrgRequired`,
				);
			}
		}
	});

	test("NODE_ENV=production: clinicToken + x-dente-admin-secret without staffToken never grants admin_secret bypass on marketing write routes", async () => {
		for (const probe of MARKETING_STAFF_REQUIRED_WRITES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					"x-dente-admin-secret": ADMIN_SECRET,
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode === 401 || res.statusCode === 403,
				true,
				`${probe.label}: expected 401/403 without staffToken, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("NODE_ENV=production: revoked staff session returns 401 across hardened domains even with valid admin secret", async () => {
		const sampleProbes: readonly RouteProbe[] = [
			{ label: "inventory batches", method: "GET", url: "/api/inventory/batches" },
			{ label: "consumables list", method: "GET", url: "/api/treatment-consumables" },
			{ label: "inventory item create", method: "POST", url: "/api/inventory/items", payload: {} },
			{ label: "inventory rules", method: "GET", url: `/api/inventory/${ORG_ID}/rules` },
			{ label: "inventory waybills", method: "GET", url: "/api/inventory/waybills" },
			{ label: "inventory auto-bom-deduct", method: "POST", url: "/api/inventory/auto-bom-deduct", payload: {} },
			{ label: "inventory deduct", method: "POST", url: "/api/inventory/deduct", payload: {} },
			{ label: "inventory soft-overdraft", method: "POST", url: "/api/inventory/soft-overdraft-deduct", payload: {} },
			{ label: "marketing attribution", method: "GET", url: "/api/marketing/attribution" },
			{ label: "marketing promos", method: "GET", url: "/api/marketing/promos" },
			{ label: "marketing romi-channels", method: "GET", url: "/api/marketing/romi-channels" },
			{ label: "marketingAccessGuard direct", method: "GET", url: "/__test/marketing-read-guard" },
			{ label: "egisz n3 status", method: "GET", url: "/api/egisz/n3health/status" },
			{ label: "egisz n3 emk add", method: "POST", url: "/api/egisz/n3health/emk/add-document", payload: {} },
			{ label: "egisz n3 pix add", method: "POST", url: "/api/egisz/n3health/pix/add-patient", payload: {} },
			{ label: "egisz n3 eventlog queues", method: "GET", url: "/api/egisz/n3health/eventlog/queues" },
			{ label: "egisz outbox list", method: "GET", url: "/api/egisz/outbox" },
			{ label: "egisz visit cda", method: "GET", url: `/api/egisz/visits/${DUMMY_UUID}/cda` },
		];
		for (const probe of sampleProbes) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: revokedStaffToken,
					"x-dente-admin-secret": ADMIN_SECRET,
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				401,
				`${probe.label}: revoked session must return 401, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("NODE_ENV=production: foreign organizationId params and foreign resources return 403 or 404", async () => {
		for (const probe of FOREIGN_TENANT_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": "01940000-0000-7000-8000-000000000211",
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode === 403 || res.statusCode === 404,
				true,
				`${probe.label}: expected 403/404 for foreign tenant, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("NODE_ENV=production: active staffToken + clinicToken pass authentication on every hardened route", async () => {
		const probes: readonly RouteProbe[] = [
			...HARDENED_PROBES,
			{ label: "marketingAccessGuard direct", method: "GET", url: "/__test/marketing-read-guard" },
		];
		for (const probe of probes) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": "01940000-0000-7000-8000-000000000212",
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.notEqual(
				res.statusCode,
				401,
				`${probe.label}: valid active staffToken returned 401 (${res.body})`,
			);
			assert.equal(
				res.body.includes("StaffAuthRequired"),
				false,
				`${probe.label}: valid active staffToken hit StaffAuthRequired`,
			);
			assert.equal(
				res.body.includes("AuthRequired"),
				false,
				`${probe.label}: valid active staffToken hit AuthRequired`,
			);
		}
	});
});
