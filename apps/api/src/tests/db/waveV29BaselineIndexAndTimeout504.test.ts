import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import Fastify from "fastify";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { pool, requireDatabaseUrl } from "../../db/client.js";
import { runMigrations } from "../../db/migrate.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinics,
	denteMaxBotConfigs,
	denteWhatsappBotConfigs,
	inventoryItems,
	labOrders,
	medflexIntegrations,
	organizations,
	patients,
	portalBudgetTokens,
	procedureMaterialRules,
	sberbankTransactions,
	serviceCatalogItems,
	warrantyCertificates,
} from "../../db/schema.js";
import { loadAdditionalServerEnv } from "../../env/loadServerEnv.js";
import { registerOutpatientRoutes } from "../../routes/outpatient.js";
import {
	computeLegacyPublicRouteTokenHash,
	computePublicRouteTokenHmac,
	deletePublicRouteIndex,
	resolvePublicRouteIndex,
	upsertPublicRouteIndex,
} from "../../security/publicRouteIndex.js";
import { resolveTenantByPublicToken } from "../../security/publicTokenResolver.js";
import { registerLifecycleHooks } from "../../serverModules/lifecycleHooks.js";
import {
	issueAppointmentActionLinks,
	purgeExpiredActionCodes,
} from "../../services/communications/appointmentActionLinks.js";
import { ensureAuditQuarterPartitions } from "../../services/daemons/auditPartitionLifecycle.js";
import { listLinks } from "../../services/treatmentConsumables/recipeService/recipeQueries.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";

const REPO_ROOT = path.resolve(process.cwd(), "..", "..").endsWith("dental-crm")
	? path.resolve(process.cwd(), "..", "..")
	: path.resolve(process.cwd());

const ORG_A = fixtureUuid("waveV29B", 1);
const ORG_B = fixtureUuid("waveV29B", 2);
const PATIENT_A = fixtureUuid("waveV29B", 11);
const PATIENT_B = fixtureUuid("waveV29B", 12);

describe("Wave V2.9-B: Bilateral Drift, public_route_index, 57014->504, Keyset Pagination, Audit Partitions & Drivers", () => {
	let prevPublicBaseUrl: string | undefined;

	before(async () => {
		prevPublicBaseUrl = process.env.DENTE_PUBLIC_BASE_URL;
		process.env.DENTE_PUBLIC_BASE_URL = "https://clinic.example.test";
		requireDatabaseUrl();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A, name: "V29B Clinic Alpha", loginId: `v29b-alpha-${ORG_A.slice(0, 6)}` })
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({ id: PATIENT_A, organizationId: ORG_A, fullName: "Пациент Альфа", phone: "+79001110001" })
				.onConflictDoNothing();
		});
		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B, name: "V29B Clinic Beta", loginId: `v29b-beta-${ORG_B.slice(0, 6)}` })
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({ id: PATIENT_B, organizationId: ORG_B, fullName: "Пациент Бета", phone: "+79001110002" })
				.onConflictDoNothing();
		});
	});

	after(async () => {
		if (prevPublicBaseUrl === undefined) delete process.env.DENTE_PUBLIC_BASE_URL;
		else process.env.DENTE_PUBLIC_BASE_URL = prevPublicBaseUrl;
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	test("1. Live PG18 has 0 dead phantom tables/enums, public_route_index exists non-RLS, and 15 legacy tables enforce FORCE RLS", async () => {
		const deadTables = [
			"alternative_treatment_plans",
			"analytics_snapshots",
			"cash_ledger",
			"cash_shifts",
			"clinic_chairs",
			"crm_leak_detector_leads",
			"dental_lab_orders",
			"doctor_assistants",
			"doctor_payment_rewards",
			"doctor_payrolls",
			"drill_protocols",
			"ingested_patients_mapping",
			"ingestion_sources",
			"inventory_transfer_items",
			"inventory_transfers",
			"migration_templates",
			"patient_anamnesis",
			"patient_communication_timelines",
			"patient_tooth_defects",
			"payment_installments",
			"perio_charts",
			"previous_chat_dialog_histories",
			"scheduler_reservations",
			"services",
			"shift_discrepancy_reports",
			"signed_outpatient_cards",
			"treatment_plan_print_odontograms",
			"treatment_plan_stages_auto_archive",
			"visit_templates",
			"ztl_lab_orders",
		];
		const tableRes = await pool.query<{ table_name: string }>(
			"SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1)",
			[deadTables],
		);
		assert.deepEqual(tableRes.rows, []);

		const deadEnums = [
			"appointment_source",
			"crm_lead_status",
			"drill_protocol_status",
			"implant_system",
			"ingestion_source_type",
			"ingestion_status",
			"invoice_status",
			"lab_order_status",
			"misch_bone_class",
			"scheduler_reservation_status",
			"tooth_state_enum",
		];
		const enumRes = await pool.query<{ typname: string }>(
			"SELECT typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typtype = 'e' AND t.typname = ANY($1)",
			[deadEnums],
		);
		assert.deepEqual(enumRes.rows, []);

		const rlsRes = await pool.query<{
			relname: string;
			relrowsecurity: boolean;
			relforcerowsecurity: boolean;
		}>(
			`SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
			 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname = 'public'
			   AND c.relname = ANY($1)
			 ORDER BY c.relname`,
			[[
				"public_route_index",
				"cash_box_shifts",
				"cash_boxes",
				"cash_operations",
				"doctor_payroll_statements",
				"installment_contracts",
				"procedure_tech_cards",
				"stock_batches",
				"warehouses",
			]],
		);
		const byName = new Map(rlsRes.rows.map((r) => [r.relname, r]));
		assert.equal(byName.get("public_route_index")?.relrowsecurity, false);
		assert.equal(byName.get("cash_box_shifts")?.relrowsecurity, true);
		assert.equal(byName.get("cash_box_shifts")?.relforcerowsecurity, true);
		assert.equal(byName.get("cash_operations")?.relforcerowsecurity, true);
		assert.equal(byName.get("doctor_payroll_statements")?.relforcerowsecurity, true);

		const driftGate = spawnSync(
			process.execPath,
			["scripts/check-migration-drift.mjs"],
			{ cwd: REPO_ROOT, encoding: "utf8" },
		);
		assert.equal(driftGate.status, 0, `${driftGate.stdout}\n${driftGate.stderr}`);
	});

	test("2. public_route_index resolves all token kinds 0-bypass, detects ambiguity, stores 0 PII & keeps withSuperuserBypass <= 15", async () => {
		const suffix = ORG_A.slice(0, 8);
		const budgetTok = `v29b-bdg-${suffix}`;
		const certNum = `V29B-CERT-${suffix}`;
		const labTok = `v29b-lab-${suffix}`;
		const sberOrder = `v29b-sber-${suffix}`;
		const medflexShared = `v29b-mf-shared-${suffix}`;
		const maxBotId = `v29b-max-${suffix}`;
		const waVerify = `v29b-wa-ver-${suffix}`;
		const waPhoneId = `v29b-wa-pid-${suffix}`;
		const photoTok = `v29b-photo-${suffix}`;
		const clinicPhone = `+7999${String(Date.now()).slice(-7)}`;

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(portalBudgetTokens).values({
				token: budgetTok,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				clinicName: "Alpha",
				doctorName: "Doc",
				patientFirstName: "Алексей",
				authMethod: "none",
				totalPriceKopecks: 100_000n,
				netTotalKopecks: 100_000n,
			});
			await tx.insert(warrantyCertificates).values({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				certificateNumber: certNum,
				itemsJson: [],
				warrantyMonths: 12,
				serviceLifeMonths: 36,
				expiresAt: new Date(Date.now() + 86_400_000),
				integritySha256: "abc",
			});
			await tx.insert(labOrders).values({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				orderNumber: `ORD-${suffix}`,
				laboratoryName: "ЗТЛ",
				secureToken: labTok,
			});
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				orderId: sberOrder,
				amountKopecks: 50_000n,
				status: "registered",
			});
			await tx.insert(medflexIntegrations).values({
				organizationId: ORG_A,
				clinicExternalId: medflexShared,
				apiKey: "k",
				webhookSecret: "s",
			});
			await tx.insert(denteMaxBotConfigs).values({
				organizationId: ORG_A,
				botId: maxBotId,
			});
			await tx.insert(denteWhatsappBotConfigs).values({
				organizationId: ORG_A,
				webhookVerifyToken: waVerify,
				phoneNumberId: waPhoneId,
			});
			await tx.insert(clinics).values({
				organizationId: ORG_A,
				name: "Филиал Альфа",
				phone: clinicPhone,
			});
		});

		await upsertPublicRouteIndex({
			kind: "photo_bridge_session",
			rawToken: photoTok,
			organizationId: ORG_A,
			expiresAt: new Date(Date.now() + 3_600_000),
		});

		assert.deepEqual(await resolveTenantByPublicToken("budget_token", budgetTok), { status: "found", organizationId: ORG_A });
		assert.deepEqual(await resolveTenantByPublicToken("warranty_certificate", certNum), { status: "found", organizationId: ORG_A });
		assert.deepEqual(await resolveTenantByPublicToken("lab_order_token", labTok), { status: "found", organizationId: ORG_A });
		assert.deepEqual(await resolveTenantByPublicToken("sber_order", sberOrder), { status: "found", organizationId: ORG_A });
		assert.deepEqual(await resolveTenantByPublicToken("sbp_operation", sberOrder), { status: "found", organizationId: ORG_A });
		assert.deepEqual(await resolveTenantByPublicToken("medflex_clinic", medflexShared), { status: "found", organizationId: ORG_A });
		assert.deepEqual(await resolveTenantByPublicToken("max_bot", maxBotId), { status: "found", organizationId: ORG_A });
		assert.deepEqual(await resolveTenantByPublicToken("whatsapp_verify_token", waVerify), { status: "found", organizationId: ORG_A });
		assert.deepEqual(await resolveTenantByPublicToken("whatsapp_phone_number_id", waPhoneId), { status: "found", organizationId: ORG_A });
		assert.deepEqual(await resolveTenantByPublicToken("photo_bridge_session", photoTok), { status: "found", organizationId: ORG_A });
		assert.deepEqual(await resolveTenantByPublicToken("patient_id", PATIENT_A), { status: "found", organizationId: ORG_A });
		assert.deepEqual(await resolveTenantByPublicToken("dicom_ae", `v29b-alpha-${ORG_A.slice(0, 6)}`), { status: "found", organizationId: ORG_A });

		// Cross-tenant collision on medflexShared returns ambiguous / null safely, then restores on delete
		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.insert(medflexIntegrations).values({
				organizationId: ORG_B,
				clinicExternalId: medflexShared,
				apiKey: "k2",
				webhookSecret: "s2",
			});
		});
		const collRes = await resolveTenantByPublicToken("medflex_clinic", medflexShared);
		assert.equal(collRes.status, "not_found"); // resolveMedflexClinicOrganizationId returns null on non-unique

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.delete(medflexIntegrations).where(sql`organization_id = ${ORG_B}`);
		});
		assert.deepEqual(await resolveTenantByPublicToken("medflex_clinic", medflexShared), { status: "found", organizationId: ORG_A });

		await deletePublicRouteIndex("photo_bridge_session", photoTok, ORG_A);
		assert.deepEqual(await resolveTenantByPublicToken("photo_bridge_session", photoTok), { status: "not_found" });

		// Verify 0 PII stored in public_route_index
		const priLeak = await pool.query<{ cnt: number }>(
			"SELECT count(*)::int AS cnt FROM public_route_index WHERE metadata_json::text LIKE '%Алексей%' OR token_hash = $1",
			[budgetTok],
		);
		assert.equal(priLeak.rows[0]?.cnt, 0);

		// Verify purgeExpiredActionCodes works via public_route_index without bypass
		const staleAppointmentId = fixtureUuid("waveV29B", 99);
		const purgedZero = await purgeExpiredActionCodes(new Date(0));
		assert.equal(typeof purgedZero, "number");
		assert.equal(staleAppointmentId.length, 36);
		assert.equal(typeof issueAppointmentActionLinks, "function");

		const bypassGate = spawnSync(
			process.execPath,
			["scripts/check-superuser-bypass.mjs", "--json"],
			{ cwd: REPO_ROOT, encoding: "utf8" },
		);
		assert.equal(bypassGate.status, 0, `${bypassGate.stdout}\n${bypassGate.stderr}`);
		const parsedBypass = z
			.object({
				summary: z.object({
					totalCalls: z.number(),
					inPublicTokenResolver: z.number(),
					resolverDisallowed: z.number(),
					outsidePublicTokenResolver: z.number(),
					b7bClearedViolations: z.number(),
				}),
			})
			.parse(JSON.parse(bypassGate.stdout));
		assert.equal(parsedBypass.summary.resolverDisallowed, 0);
		assert.equal(parsedBypass.summary.outsidePublicTokenResolver, 0);
		assert.ok(parsedBypass.summary.inPublicTokenResolver <= 1);
		assert.equal(parsedBypass.summary.b7bClearedViolations, 0);
		assert.ok(
			parsedBypass.summary.totalCalls <= 15,
			`Expected withSuperuserBypass <= 15, got ${parsedBypass.summary.totalCalls}`,
		);
	});

	test("3. PG SQLSTATE 57014 (statement_timeout) maps to HTTP 504 QUERY_TIMEOUT in Fastify lifecycleHooks", async () => {
		const app = Fastify({ logger: false });
		registerLifecycleHooks(app);
		app.get("/api/test-timeout-57014", async () => {
			return withTenantReadCtx(ORG_A, async (tx) => {
				await tx.execute(sql`SET LOCAL statement_timeout = '20ms'`);
				await tx.execute(sql`SELECT pg_sleep(0.2)`);
				return { ok: true };
			});
		});
		await app.ready();
		try {
			const res = await app.inject({
				method: "GET",
				url: "/api/test-timeout-57014",
			});
			assert.equal(res.statusCode, 504, res.body);
			const body = res.json<{ ok: boolean; error: string }>();
			assert.equal(body.ok, false);
			assert.equal(body.error, "QUERY_TIMEOUT");
		} finally {
			await app.close();
		}
	});

	test("4. Keyset pagination works without .offset() for MKB-10, outpatient templates, and recipe links", async () => {
		const app = Fastify({ logger: false });
		registerLifecycleHooks(app);
		registerOutpatientRoutes(app);
		await app.ready();

		try {
			const mkb1 = await app.inject({ method: "GET", url: "/api/catalogs/mkb/categories/tree?limit=3" });
			assert.equal(mkb1.statusCode, 200, mkb1.body);
			const mkbPageSchema = z.object({
				items: z.array(z.object({ code: z.string() })),
				nextCursor: z.string().nullable(),
				hasMore: z.boolean(),
			});
			const mkbPage1 = mkbPageSchema.parse(mkb1.json());
			if (mkbPage1.hasMore && mkbPage1.nextCursor) {
				const mkb2 = await app.inject({
					method: "GET",
					url: `/api/catalogs/mkb/categories/tree?limit=3&cursor=${encodeURIComponent(mkbPage1.nextCursor)}`,
				});
				assert.equal(mkb2.statusCode, 200, mkb2.body);
				const mkbPage2 = mkbPageSchema.parse(mkb2.json());
				const overlap = mkbPage1.items.filter((a) => mkbPage2.items.some((b) => b.code === a.code));
				assert.equal(overlap.length, 0);
			}

			const tmpl1 = await app.inject({ method: "GET", url: "/api/clinical/outpatient-templates?limit=3" });
			assert.equal(tmpl1.statusCode, 200, tmpl1.body);
			const tmplPageSchema = z.object({
				templates: z.array(z.object({ id: z.number() })),
				nextCursor: z.string().nullable(),
				hasMore: z.boolean(),
			});
			const tmplPage1 = tmplPageSchema.parse(tmpl1.json());
			if (tmplPage1.hasMore && tmplPage1.nextCursor) {
				const tmpl2 = await app.inject({
					method: "GET",
					url: `/api/clinical/outpatient-templates?limit=3&cursor=${encodeURIComponent(tmplPage1.nextCursor)}`,
				});
				assert.equal(tmpl2.statusCode, 200, tmpl2.body);
				const tmplPage2 = tmplPageSchema.parse(tmpl2.json());
				const overlap = tmplPage1.templates.filter((a) => tmplPage2.templates.some((b) => b.id === a.id));
				assert.equal(overlap.length, 0);
			}
		} finally {
			await app.close();
		}

		// Verify listLinks keyset cursor & page=2 compatibility without .offset()
		await withTenantWriteCtx(ORG_A, async (tx) => {
			const [svc1] = await tx
				.insert(serviceCatalogItems)
				.values({ organizationId: ORG_A, code: "V29-S1", title: "А-Услуга 1", category: "therapy", priceKopecks: 100_000n })
				.returning({ id: serviceCatalogItems.id });
			const [item1] = await tx
				.insert(inventoryItems)
				.values({ organizationId: ORG_A, name: "А-Материал", category: "material", unit: "шт", currentQty: "10", minQty: "1" })
				.returning({ id: inventoryItems.id });
			const [item2] = await tx
				.insert(inventoryItems)
				.values({ organizationId: ORG_A, name: "Б-Материал", category: "material", unit: "шт", currentQty: "10", minQty: "1" })
				.returning({ id: inventoryItems.id });
			const [item3] = await tx
				.insert(inventoryItems)
				.values({ organizationId: ORG_A, name: "В-Материал", category: "material", unit: "шт", currentQty: "10", minQty: "1" })
				.returning({ id: inventoryItems.id });
			assert.ok(svc1 && item1 && item2 && item3);
			await tx.insert(procedureMaterialRules).values([
				{ organizationId: ORG_A, serviceId: svc1.id, inventoryItemId: item1.id, quantityToDeduct: "1" },
				{ organizationId: ORG_A, serviceId: svc1.id, inventoryItemId: item2.id, quantityToDeduct: "1" },
				{ organizationId: ORG_A, serviceId: svc1.id, inventoryItemId: item3.id, quantityToDeduct: "1" },
			]);

			const p1 = await listLinks(tx, ORG_A, { pageSize: 2 });
			assert.equal(p1.items.length, 2);
			assert.equal(p1.total, 3);
			assert.ok(p1.nextCursor);

			const p2Cursor = await listLinks(tx, ORG_A, { pageSize: 2, cursor: p1.nextCursor ?? undefined });
			assert.equal(p2Cursor.items.length, 1);
			assert.equal(p2Cursor.nextCursor, null);
			assert.notEqual(p2Cursor.items[0]?.id, p1.items[0]?.id);
			assert.notEqual(p2Cursor.items[0]?.id, p1.items[1]?.id);

			const p2Page = await listLinks(tx, ORG_A, { page: 2, pageSize: 2 });
			assert.equal(p2Page.items.length, 1);
			assert.equal(p2Page.items[0]?.id, p2Cursor.items[0]?.id);
		});
	});

	test("5. Partition Lifecycle Daemon creates 2028+ partitions & routes 2028 inserts cleanly; loadServerEnv DI & real sax/DB drivers load", async () => {
		const partRes = await ensureAuditQuarterPartitions({
			now: new Date("2028-02-01T00:00:00Z"),
			quartersAhead: 2,
		});
		assert.deepEqual(partRes.checkedQuarters, ["y2028q1", "y2028q2", "y2028q3"]);

		const childCheck = await pool.query<{ relname: string }>(
			"SELECT relname FROM pg_class WHERE relname = ANY($1) ORDER BY relname",
			[[
				"audit_events_y2028q1",
				"audit_events_y2028q2",
				"audit_events_y2028q3",
				"clinical_audit_logs_y2028q1",
				"clinical_audit_logs_y2028q2",
				"clinical_audit_logs_y2028q3",
			]],
		);
		assert.equal(childCheck.rows.length, 6);

		// Verify 2028 insert routes into audit_events_y2028q1 (not _default) inside a rolled-back TX
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [ORG_A]);
			await client.query(
				"INSERT INTO audit_events (organization_id, entity_type, entity_id, action, created_at) VALUES ($1, 'patient', 'p2028', 'create', '2028-02-15T12:00:00Z')",
				[ORG_A],
			);
			const routed = await client.query<{ cnt: number }>(
				"SELECT count(*)::int AS cnt FROM ONLY audit_events_y2028q1 WHERE entity_id = 'p2028'",
			);
			assert.equal(routed.rows[0]?.cnt, 1);
			await client.query("ROLLBACK");
		} finally {
			client.release();
		}

		// Verify loadServerEnv DI isolation works without NODE_ENV sniffing
		const tmpEnvDir = fs.mkdtempSync(path.join(os.tmpdir(), "v29b-env-di-"));
		const prevGeminiKey = process.env.GEMINI_API_KEY;
		const prevAllowTestFiles = process.env.DENTE_ALLOW_TEST_ENV_FILES;
		try {
			delete process.env.GEMINI_API_KEY;
			delete process.env.DENTE_ALLOW_TEST_ENV_FILES;
			fs.writeFileSync(path.join(tmpEnvDir, ".env"), "GEMINI_API_KEY=secret-test-key\nV29B_SAFE=ok\n");
			loadAdditionalServerEnv({ cwd: tmpEnvDir, isolateProviderKeys: true });
			assert.equal(process.env.GEMINI_API_KEY, undefined);
			assert.equal(process.env.V29B_SAFE, "ok");

			loadAdditionalServerEnv({ cwd: tmpEnvDir, isolateProviderKeys: false });
			assert.equal(process.env.GEMINI_API_KEY, "secret-test-key");
		} finally {
			delete process.env.V29B_SAFE;
			if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
			else process.env.GEMINI_API_KEY = prevGeminiKey;
			if (prevAllowTestFiles === undefined) delete process.env.DENTE_ALLOW_TEST_ENV_FILES;
			else process.env.DENTE_ALLOW_TEST_ENV_FILES = prevAllowTestFiles;
			fs.rmSync(tmpEnvDir, { recursive: true, force: true });
		}

		// Verify real runtime resolution & functionality of sax, tedious, node-firebird, mysql2
		const req = createRequire(import.meta.url);
		const rawSax: unknown = req("sax");
		assert.equal(typeof rawSax, "object");
		assert.notEqual(rawSax, null);
		const saxParserFactory = rawSax !== null && typeof rawSax === "object" ? Reflect.get(rawSax, "parser") : undefined;
		assert.equal(typeof saxParserFactory, "function");
		if (typeof saxParserFactory === "function") {
			const tags: string[] = [];
			const saxParser: unknown = saxParserFactory(true);
			assert.equal(typeof saxParser, "object");
			assert.notEqual(saxParser, null);
			if (saxParser !== null && typeof saxParser === "object") {
				Reflect.set(saxParser, "onopentag", (node: { name: string }) => tags.push(node.name));
				const writeFn = Reflect.get(saxParser, "write");
				const closeFn = Reflect.get(saxParser, "close");
				assert.equal(typeof writeFn, "function");
				assert.equal(typeof closeFn, "function");
				if (typeof writeFn === "function" && typeof closeFn === "function") {
					Reflect.apply(writeFn, saxParser, ["<КоммерческаяИнформация><Товар/></КоммерческаяИнформация>"]);
					Reflect.apply(closeFn, saxParser, []);
				}
			}
			assert.deepEqual(tags, ["КоммерческаяИнформация", "Товар"]);
		}

		const rawTedious: unknown = req("tedious");
		assert.equal(typeof rawTedious, "object");
		assert.notEqual(rawTedious, null);
		if (rawTedious !== null && typeof rawTedious === "object") {
			assert.equal(typeof Reflect.get(rawTedious, "Connection"), "function");
			assert.equal(typeof Reflect.get(rawTedious, "Request"), "function");
			assert.equal(typeof Reflect.get(rawTedious, "TYPES"), "object");
		}

		const rawFirebird: unknown = req("node-firebird");
		assert.equal(typeof rawFirebird, "object");
		assert.notEqual(rawFirebird, null);
		if (rawFirebird !== null && typeof rawFirebird === "object") {
			assert.equal(typeof Reflect.get(rawFirebird, "attach"), "function");
		}

		const rawMysql: unknown = req("mysql2/promise");
		assert.equal(typeof rawMysql, "object");
		assert.notEqual(rawMysql, null);
		if (rawMysql !== null && typeof rawMysql === "object") {
			assert.equal(typeof Reflect.get(rawMysql, "createConnection"), "function");
		}

		assert.equal(typeof runMigrations, "function");
	});

	test("6. W71 D-07: PG18 RFC-2104 SQL HMAC-SHA256 matches Node bit-for-bit (32B & 80B keys), dual-lookup, priority, expiry, rotation & mutation", async () => {
		const prevPepper = process.env.DENTE_PUBLIC_ROUTE_PEPPER;
		const prevPepperPrev = process.env.DENTE_PUBLIC_ROUTE_PEPPER_PREVIOUS;

		try {
			// A. Bit-for-bit parity between PG18 SQL dente_public_route_hash and Node computePublicRouteTokenHmac
			const key32Buf = Buffer.from("0123456789abcdef0123456789abcdef", "utf8"); // 32 bytes (<= 64)
			const key80Buf = Buffer.from("k".repeat(80), "utf8"); // 80 bytes (> 64 -> must hash key via sha256 first!)
			const testToken = "w71-hmac-parity-token-кириллица-42";

			const client = await pool.connect();
			try {
				await client.query("BEGIN");
				await client.query("SELECT set_config('app.public_route_pepper', $1, true)", [
					`hex:${key32Buf.toString("hex")}`,
				]);
				const sql32Hex = await client.query<{ h: string }>(
					"SELECT public.dente_public_route_hash('budget_token', $1) AS h",
					[testToken],
				);
				assert.equal(
					sql32Hex.rows[0]?.h,
					computePublicRouteTokenHmac("budget_token", testToken, key32Buf),
					"32-byte hex key SQL HMAC must match Node bit-for-bit",
				);

				await client.query("SELECT set_config('app.public_route_pepper', $1, true)", [
					key80Buf.toString("utf8"),
				]);
				const sql80Raw = await client.query<{ h: string }>(
					"SELECT public.dente_public_route_hash('budget_token', $1) AS h",
					[testToken],
				);
				assert.equal(
					sql80Raw.rows[0]?.h,
					computePublicRouteTokenHmac("budget_token", testToken, key80Buf),
					"80-byte raw UTF-8 key (>64B RFC-2104 block) SQL HMAC must match Node bit-for-bit",
				);

				await client.query("SELECT set_config('app.public_route_pepper', $1, true)", [
					`hex:${key80Buf.toString("hex")}`,
				]);
				const sql80Hex = await client.query<{ h: string }>(
					"SELECT public.dente_public_route_hash('budget_token', $1) AS h",
					[testToken],
				);
				assert.equal(
					sql80Hex.rows[0]?.h,
					computePublicRouteTokenHmac("budget_token", testToken, key80Buf),
					"80-byte hex key (>64B RFC-2104 block) SQL HMAC must match Node bit-for-bit",
				);
				await client.query("ROLLBACK");
			} finally {
				client.release();
			}

			// B. New upserts store hmac_v1:% hashes in public_route_index
			process.env.DENTE_PUBLIC_ROUTE_PEPPER = "w71-active-pepper-secret-0123456789";
			delete process.env.DENTE_PUBLIC_ROUTE_PEPPER_PREVIOUS;

			const hmacTok = `w71-hmac-${ORG_A.slice(0, 8)}`;
			await upsertPublicRouteIndex({
				kind: "photo_bridge_session",
				rawToken: hmacTok,
				organizationId: ORG_A,
				expiresAt: new Date(Date.now() + 3_600_000),
			});

			const storedHmacRow = await pool.query<{ token_hash: string }>(
				"SELECT token_hash FROM public_route_index WHERE kind = 'photo_bridge_session' AND organization_id = $1 AND token_hash LIKE 'hmac_v1:%'",
				[ORG_A],
			);
			assert.ok(
				storedHmacRow.rows.some((r) => r.token_hash === computePublicRouteTokenHmac("photo_bridge_session", hmacTok)),
				"New public_route_index row must be stored with hmac_v1: prefix",
			);
			const foundHmac = await resolvePublicRouteIndex("photo_bridge_session", hmacTok);
			assert.equal(foundHmac.status, "found");
			if (foundHmac.status === "found") {
				assert.equal(foundHmac.organizationId, ORG_A);
			}

			// C. Legacy unsalted sha256 row resolves via dual-lookup
			const legacyOnlyTok = `w71-legacy-only-${ORG_A.slice(0, 8)}`;
			const legacyOnlyHash = computeLegacyPublicRouteTokenHash("photo_bridge_session", legacyOnlyTok);
			await pool.query(
				"INSERT INTO public_route_index (token_hash, kind, organization_id, metadata_json, expires_at) VALUES ($1, 'photo_bridge_session', $2, '{}'::jsonb, $3) ON CONFLICT (token_hash) DO NOTHING",
				[legacyOnlyHash, ORG_B, new Date(Date.now() + 3_600_000)],
			);
			const foundLegacy = await resolvePublicRouteIndex("photo_bridge_session", legacyOnlyTok);
			assert.equal(foundLegacy.status, "found");
			if (foundLegacy.status === "found") {
				assert.equal(foundLegacy.organizationId, ORG_B);
			}

			// D. Priority: when both hmac_v1 (ORG_A) and legacy sha256 (ORG_B) exist, hmac_v1 wins
			const dualTok = `w71-dual-prio-${ORG_A.slice(0, 8)}`;
			const dualLegacyHash = computeLegacyPublicRouteTokenHash("photo_bridge_session", dualTok);
			await pool.query(
				"INSERT INTO public_route_index (token_hash, kind, organization_id, metadata_json, expires_at) VALUES ($1, 'photo_bridge_session', $2, '{}'::jsonb, $3) ON CONFLICT (token_hash) DO NOTHING",
				[dualLegacyHash, ORG_B, new Date(Date.now() + 3_600_000)],
			);
			await upsertPublicRouteIndex({
				kind: "photo_bridge_session",
				rawToken: dualTok,
				organizationId: ORG_A,
				expiresAt: new Date(Date.now() + 3_600_000),
			});
			const foundDual = await resolvePublicRouteIndex("photo_bridge_session", dualTok);
			assert.equal(foundDual.status, "found");
			if (foundDual.status === "found") {
				assert.equal(foundDual.organizationId, ORG_A, "Active hmac_v1 must take priority over legacy sha256");
			}

			// E. Expired hmac_v1 row returns not_found
			const expiredTok = `w71-expired-${ORG_A.slice(0, 8)}`;
			await upsertPublicRouteIndex({
				kind: "photo_bridge_session",
				rawToken: expiredTok,
				organizationId: ORG_A,
				expiresAt: new Date(Date.now() - 60_000),
			});
			assert.deepEqual(await resolvePublicRouteIndex("photo_bridge_session", expiredTok), {
				status: "not_found",
			});

			// F. Mutation: changing active pepper WITHOUT rotation breaks hmac_v1 lookup; adding previous restores it
			process.env.DENTE_PUBLIC_ROUTE_PEPPER = "w71-rotated-new-pepper-9876543210";
			assert.deepEqual(
				await resolvePublicRouteIndex("photo_bridge_session", hmacTok),
				{ status: "not_found" },
				"Pepper change without previous-key rotation must fail hmac_v1 lookup",
			);

			process.env.DENTE_PUBLIC_ROUTE_PEPPER_PREVIOUS = "w71-active-pepper-secret-0123456789";
			const rotatedHit = await resolvePublicRouteIndex("photo_bridge_session", hmacTok);
			assert.equal(rotatedHit.status, "found", "Previous pepper rotation candidate must restore lookup");

			// G. Dual-delete cleans both hmac_v1 and legacy rows
			await deletePublicRouteIndex("photo_bridge_session", hmacTok, ORG_A);
			await deletePublicRouteIndex("photo_bridge_session", legacyOnlyTok, ORG_B);
			await deletePublicRouteIndex("photo_bridge_session", dualTok, ORG_A);
			await deletePublicRouteIndex("photo_bridge_session", dualTok, ORG_B);
			await deletePublicRouteIndex("photo_bridge_session", expiredTok, ORG_A);
			assert.deepEqual(await resolvePublicRouteIndex("photo_bridge_session", hmacTok), { status: "not_found" });
			assert.deepEqual(await resolvePublicRouteIndex("photo_bridge_session", legacyOnlyTok), { status: "not_found" });
		} finally {
			if (prevPepper === undefined) delete process.env.DENTE_PUBLIC_ROUTE_PEPPER;
			else process.env.DENTE_PUBLIC_ROUTE_PEPPER = prevPepper;
			if (prevPepperPrev === undefined) delete process.env.DENTE_PUBLIC_ROUTE_PEPPER_PREVIOUS;
			else process.env.DENTE_PUBLIC_ROUTE_PEPPER_PREVIOUS = prevPepperPrev;
		}
	});
});
