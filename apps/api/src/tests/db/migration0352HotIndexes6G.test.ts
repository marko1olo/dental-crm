/**
 * migration0352HotIndexes6G.test.ts — Real PG18 6G verification suite for migration 0352
 * (hot-path composite & partial indexes), FORCE RLS non-regression, portal HTML-blob
 * stripping in timelineRoutes.ts, and SVG XXE validator regression in iconSlicerService.ts.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { z } from "zod";
import { pool } from "../../db/client.js";
import {
	advanceDepositTaggings,
	crmLeads,
	generatedDocuments,
	organizations,
	patientInvoices,
	patients,
	preSterilizationCleaningLogs,
	sterilizationLogs,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { registerPatientTimelineRoutes } from "../../routes/patients/timelineRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { WhiteLabelDomainError } from "../../services/whitelabel/errors.js";
import { sanitizeIconSourceBuffer } from "../../services/whitelabel/iconSlicerService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE = "migration0352HotIndexes6G";
const ORG_A = fixtureUuid(FIXTURE, 1);
const ORG_B = fixtureUuid(FIXTURE, 2);
const PATIENT_A = fixtureUuid(FIXTURE, 3);
const VISIT_A = fixtureUuid(FIXTURE, 4);
const INVOICE_A = fixtureUuid(FIXTURE, 5);
const DOC_A = fixtureUuid(FIXTURE, 6);

const EXPECTED_0352_INDEXES: ReadonlyArray<{
	readonly table: string;
	readonly indexName: string;
	readonly expectedPredicateFragment: string | null;
}> = [
	{
		table: "patient_invoices",
		indexName: "idx_patient_invoices_org_visit_partial",
		expectedPredicateFragment: "visit_id IS NOT NULL",
	},
	{
		table: "advance_deposit_taggings",
		indexName: "idx_advance_deposit_taggings_org_patient_open",
		expectedPredicateFragment: "allocation_status",
	},
	{
		table: "stock_batches",
		indexName: "idx_stock_batches_org_item_exp_active",
		expectedPredicateFragment: "status = 'active'",
	},
	{
		table: "sterilization_logs",
		indexName: "idx_sterilization_logs_org_timestamp",
		expectedPredicateFragment: null,
	},
	{
		table: "pre_sterilization_cleaning_logs",
		indexName: "idx_pre_sterilization_cleaning_logs_org_timestamp",
		expectedPredicateFragment: null,
	},
	{
		table: "visit_diaries",
		indexName: "idx_visit_diaries_org_patient_created",
		expectedPredicateFragment: null,
	},
	{
		table: "crm_leads",
		indexName: "idx_crm_leads_org_status_created",
		expectedPredicateFragment: null,
	},
	{
		table: "treatment_items",
		indexName: "idx_treatment_items_org_invoice_partial",
		expectedPredicateFragment: "invoice_id IS NOT NULL",
	},
];

function collectIndexNamesFromExplainNode(node: unknown, out: Set<string>): void {
	if (!node || typeof node !== "object") return;
	if (Array.isArray(node)) {
		for (const item of node) collectIndexNamesFromExplainNode(item, out);
		return;
	}
	const idxName = Reflect.get(node, "Index Name");
	if (typeof idxName === "string" && idxName.length > 0) {
		out.add(idxName);
	}
	const plan = Reflect.get(node, "Plan");
	if (plan !== undefined) {
		collectIndexNamesFromExplainNode(plan, out);
	}
	const plans = Reflect.get(node, "Plans");
	if (Array.isArray(plans)) {
		for (const child of plans) collectIndexNamesFromExplainNode(child, out);
	}
}

describe("Migration 0352 — Hot-Path Composite Indexes, FORCE RLS & Portal Blob Stripping (6G)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Индексов 0352 А",
			});
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Тестов Индекс Петрович",
				phone: "+79990003521",
				status: "active",
			});
			await tx.insert(visits).values({
				id: VISIT_A,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				status: "draft",
			});
			await tx.insert(visitDiaries).values({
				organizationId: ORG_A,
				visitId: VISIT_A,
				patientId: PATIENT_A,
				content: "Первичный осмотр без осложнений",
			});
			await tx.insert(patientInvoices).values({
				id: INVOICE_A,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				visitId: VISIT_A,
				totalPriceKopecks: 500_000n,
				status: "issued",
			});
			await tx.insert(advanceDepositTaggings).values({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				patientName: "Тестов Индекс Петрович",
				depositAmountKopecks: 200_000n,
				taggedTargetType: "doctor",
				taggedTargetName: "Терапия",
				allocationStatus: "pinned",
			});
			await tx.insert(sterilizationLogs).values({
				organizationId: ORG_A,
				deviceName: "Автоклав 0352",
				cycleNumber: 1,
				status: "passed",
				passedIndicator: true,
			});
			await tx.insert(preSterilizationCleaningLogs).values({
				organizationId: ORG_A,
				batchItemCount: 10,
				testedSampleCount: 3,
				isAzopyramNegative: true,
				isPhenolphthaleinNegative: true,
				isBatchApproved: true,
			});
			await tx.insert(crmLeads).values({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				patientName: "Тестов Индекс Петрович",
				status: "new",
			});
			await tx.insert(generatedDocuments).values({
				id: DOC_A,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				visitId: VISIT_A,
				kind: "informed_consent",
				status: "issued",
				title: "ИДС на терапевтическое лечение",
				payloadJson: `<html><body>${"X".repeat(65_536)}</body></html>`,
				signatureSvg: `<svg>${"M0,0".repeat(1024)}</svg>`,
				cryptoSignaturePkcs7: "MIIFakePkcs7SignatureBlob".repeat(256),
				cdaXmlSnapshot: `<ClinicalDocument>${"Y".repeat(16_384)}</ClinicalDocument>`,
				issuedAt: new Date(),
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Индексов 0352 Б",
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	test("1. All 8 indexes from migration 0352 exist in pg_indexes, are valid/ready, and have expected predicates", async () => {
		const indexNames = EXPECTED_0352_INDEXES.map((entry) => entry.indexName);
		const client = await pool.connect();
		try {
			const res = await client.query<{
				tablename: string;
				indexname: string;
				indexdef: string;
				indisvalid: boolean;
				indisready: boolean;
			}>(
				`SELECT
					pi.tablename,
					pi.indexname,
					pi.indexdef,
					ix.indisvalid,
					ix.indisready
				FROM pg_indexes pi
				JOIN pg_class c ON c.relname = pi.indexname
				JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = pi.schemaname
				JOIN pg_index ix ON ix.indexrelid = c.oid
				WHERE pi.schemaname = 'public'
					AND pi.indexname = ANY($1::text[])
				ORDER BY pi.indexname`,
				[indexNames],
			);

			const byName = new Map(res.rows.map((r) => [r.indexname, r]));
			assert.equal(
				byName.size,
				EXPECTED_0352_INDEXES.length,
				`Expected all ${EXPECTED_0352_INDEXES.length} indexes from 0352 to exist in pg_indexes, found: ${[...byName.keys()].join(", ")}`,
			);

			for (const spec of EXPECTED_0352_INDEXES) {
				const row = byName.get(spec.indexName);
				assert.ok(row, `Missing index ${spec.indexName} on ${spec.table}`);
				assert.equal(row.tablename, spec.table);
				assert.equal(row.indisvalid, true, `Index ${spec.indexName} must be indisvalid=true`);
				assert.equal(row.indisready, true, `Index ${spec.indexName} must be indisready=true`);
				if (spec.expectedPredicateFragment) {
					assert.ok(
						row.indexdef.includes(spec.expectedPredicateFragment),
						`Index ${spec.indexName} must include predicate "${spec.expectedPredicateFragment}", got: ${row.indexdef}`,
					);
				}
			}
		} finally {
			client.release();
		}
	});

	test("2. Default PG18 planner (no enable_seqscan=off) naturally selects 0352 composite/partial indexes under realistic volume", async () => {
		const client = await pool.connect();
		const benchOrgId = fixtureUuid(FIXTURE, 70);
		const benchPatId = fixtureUuid(FIXTURE, 71);
		const benchOtherPatId = fixtureUuid(FIXTURE, 72);
		const benchVisitId = fixtureUuid(FIXTURE, 73);
		try {
			await client.query("BEGIN");
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [benchOrgId]);
			await client.query("SELECT set_config('app.current_organization_id', $1, true)", [benchOrgId]);

			await client.query(
				"INSERT INTO organizations (id, name) VALUES ($1::uuid, 'Bench 0352 Default Planner')",
				[benchOrgId],
			);
			await client.query(
				`INSERT INTO patients (id, organization_id, full_name, phone, status) VALUES
				 ($1::uuid, $3::uuid, 'Целевой Пациент', '+79990003522', 'active'),
				 ($2::uuid, $3::uuid, 'Прочий Пациент', '+79990003523', 'active')`,
				[benchPatId, benchOtherPatId, benchOrgId],
			);
			await client.query(
				"INSERT INTO visits (id, organization_id, patient_id, status) VALUES ($1::uuid, $2::uuid, $3::uuid, 'draft')",
				[benchVisitId, benchOrgId, benchPatId],
			);
			await client.query(
				`INSERT INTO patient_invoices (id, organization_id, patient_id, visit_id, total_price_kopecks, status)
				 SELECT uuidv7(), $1::uuid, $2::uuid, CASE WHEN g <= 2 THEN $3::uuid ELSE NULL END, 100000, 'issued'
				 FROM generate_series(1, 1500) g`,
				[benchOrgId, benchPatId, benchVisitId],
			);
			await client.query(
				`INSERT INTO sterilization_logs (id, organization_id, device_name, cycle_number, status, passed_indicator, "timestamp")
				 SELECT uuidv7(), $1::uuid, 'Автоклав', g, 'passed', true, NOW() - (g || ' minutes')::interval
				 FROM generate_series(1, 1500) g`,
				[benchOrgId],
			);
			await client.query(
				`INSERT INTO crm_leads (id, organization_id, patient_id, patient_name, status, created_at)
				 SELECT uuidv7(), $1::uuid, $2::uuid, 'Лид ' || g, CASE WHEN g <= 25 THEN 'new' ELSE 'won' END, NOW() - (g || ' minutes')::interval
				 FROM generate_series(1, 1500) g`,
				[benchOrgId, benchOtherPatId],
			);
			await client.query('ANALYZE "patient_invoices"');
			await client.query('ANALYZE "sterilization_logs"');
			await client.query('ANALYZE "crm_leads"');

			const defaultPlannerCases: ReadonlyArray<{
				readonly expectedIndex: string;
				readonly queryText: string;
				readonly params: ReadonlyArray<string>;
			}> = [
				{
					expectedIndex: "idx_patient_invoices_org_visit_partial",
					queryText:
						"SELECT id, status FROM patient_invoices WHERE organization_id = $1::uuid AND visit_id = $2::uuid",
					params: [benchOrgId, benchVisitId],
				},
				{
					expectedIndex: "idx_sterilization_logs_org_timestamp",
					queryText:
						'SELECT id, status, "timestamp" FROM sterilization_logs WHERE organization_id = $1::uuid ORDER BY "timestamp" DESC LIMIT 50',
					params: [benchOrgId],
				},
				{
					expectedIndex: "idx_crm_leads_org_status_created",
					queryText:
						"SELECT id, status, created_at FROM crm_leads WHERE organization_id = $1::uuid AND status = 'new' ORDER BY created_at DESC LIMIT 50",
					params: [benchOrgId],
				},
			];

			for (const entry of defaultPlannerCases) {
				const explainRes = await client.query<{ "QUERY PLAN": unknown }>(
					`EXPLAIN (FORMAT JSON) ${entry.queryText}`,
					[...entry.params],
				);
				const planJson = explainRes.rows[0]?.["QUERY PLAN"];
				const planText = JSON.stringify(planJson);
				assert.ok(
					!planText.includes('"Seq Scan"'),
					`Default planner must NOT use Seq Scan for ${entry.expectedIndex}: ${planText}`,
				);
				const usedIndexes = new Set<string>();
				collectIndexNamesFromExplainNode(planJson, usedIndexes);
				assert.ok(
					usedIndexes.has(entry.expectedIndex),
					`Expected default PG18 planner to select ${entry.expectedIndex}, got [${[...usedIndexes].join(", ")}]`,
				);
			}
		} finally {
			await client.query("ROLLBACK");
			client.release();
		}
	});

	test("2b. All 8 indexes from 0352 are planner-compatible (enable_seqscan=off smoke check)", async () => {
		const dummyItemId = fixtureUuid(FIXTURE, 99);
		const cases: ReadonlyArray<{
			readonly expectedIndex: string;
			readonly queryText: string;
			readonly params: ReadonlyArray<string>;
		}> = [
			{
				expectedIndex: "idx_patient_invoices_org_visit_partial",
				queryText:
					"SELECT id, status FROM patient_invoices WHERE organization_id = $1::uuid AND visit_id = $2::uuid",
				params: [ORG_A, VISIT_A],
			},
			{
				expectedIndex: "idx_advance_deposit_taggings_org_patient_open",
				queryText:
					"SELECT id, deposit_amount_kopecks FROM advance_deposit_taggings WHERE organization_id = $1::uuid AND patient_id = $2::uuid AND allocation_status IN ('unallocated', 'pinned') ORDER BY id ASC",
				params: [ORG_A, PATIENT_A],
			},
			{
				expectedIndex: "idx_stock_batches_org_item_exp_active",
				queryText:
					"SELECT id, remaining_qty FROM stock_batches WHERE organization_id = $1::uuid AND inventory_item_id = $2::uuid AND status = 'active' ORDER BY expiration_date ASC",
				params: [ORG_A, dummyItemId],
			},
			{
				expectedIndex: "idx_sterilization_logs_org_timestamp",
				queryText:
					'SELECT id, status, "timestamp" FROM sterilization_logs WHERE organization_id = $1::uuid AND "timestamp" >= NOW() - INTERVAL \'30 days\' ORDER BY "timestamp" DESC LIMIT 50',
				params: [ORG_A],
			},
			{
				expectedIndex: "idx_pre_sterilization_cleaning_logs_org_timestamp",
				queryText:
					'SELECT id, is_azopyram_negative, "timestamp" FROM pre_sterilization_cleaning_logs WHERE organization_id = $1::uuid AND "timestamp" >= NOW() - INTERVAL \'30 days\' ORDER BY "timestamp" DESC LIMIT 50',
				params: [ORG_A],
			},
			{
				expectedIndex: "idx_visit_diaries_org_patient_created",
				queryText:
					"SELECT id, created_at FROM visit_diaries WHERE organization_id = $1::uuid AND patient_id = $2::uuid ORDER BY created_at DESC LIMIT 50",
				params: [ORG_A, PATIENT_A],
			},
			{
				expectedIndex: "idx_crm_leads_org_status_created",
				queryText:
					"SELECT id, status, created_at FROM crm_leads WHERE organization_id = $1::uuid AND status = 'new' ORDER BY created_at DESC LIMIT 50",
				params: [ORG_A],
			},
			{
				expectedIndex: "idx_treatment_items_org_invoice_partial",
				queryText:
					"SELECT id, status FROM treatment_items WHERE organization_id = $1::uuid AND invoice_id = $2::uuid",
				params: [ORG_A, INVOICE_A],
			},
		];

		const client = await pool.connect();
		try {
			await client.query("BEGIN READ ONLY");
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [ORG_A]);
			await client.query("SELECT set_config('app.current_organization_id', $1, true)", [ORG_A]);
			await client.query("SET LOCAL enable_seqscan = off");

			for (const entry of cases) {
				const explainRes = await client.query<{ "QUERY PLAN": unknown }>(
					`EXPLAIN (FORMAT JSON) ${entry.queryText}`,
					[...entry.params],
				);
				const planJson = explainRes.rows[0]?.["QUERY PLAN"];
				const usedIndexes = new Set<string>();
				collectIndexNamesFromExplainNode(planJson, usedIndexes);
				assert.ok(
					usedIndexes.has(entry.expectedIndex),
					`Expected PG18 planner to use ${entry.expectedIndex}, got indexes: [${[...usedIndexes].join(", ")}]`,
				);
			}

			await client.query("COMMIT");
		} finally {
			client.release();
		}
	});

	test("3. FORCE RLS and tenant_isolation policies remain enforced on all 8 indexed tables and block cross-tenant reads under NOSUPERUSER NOBYPASSRLS", async () => {
		const targetTables = EXPECTED_0352_INDEXES.map((entry) => entry.table);
		const client = await pool.connect();
		try {
			const rlsRes = await client.query<{
				relname: string;
				relrowsecurity: boolean;
				relforcerowsecurity: boolean;
			}>(
				`SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
				FROM pg_class c
				JOIN pg_namespace n ON n.oid = c.relnamespace
				WHERE n.nspname = 'public'
					AND c.relname = ANY($1::text[])
				ORDER BY c.relname`,
				[targetTables],
			);

			assert.equal(rlsRes.rows.length, targetTables.length);
			for (const row of rlsRes.rows) {
				assert.equal(row.relrowsecurity, true, `RLS must remain enabled on ${row.relname}`);
				assert.equal(
					row.relforcerowsecurity,
					true,
					`FORCE RLS must remain enabled on ${row.relname}`,
				);
			}

			// Verify every table has a PERMISSIVE policy with explicit non-bypass WITH CHECK
			const polRes = await client.query<{
				tablename: string;
				policyname: string;
				permissive: string;
				with_check: string | null;
			}>(
				`SELECT tablename, policyname, permissive, with_check
				FROM pg_policies
				WHERE schemaname = 'public'
					AND tablename = ANY($1::text[])`,
				[targetTables],
			);
			const polsByTable = new Map<string, Array<{ permissive: string; with_check: string | null }>>();
			for (const row of polRes.rows) {
				const list = polsByTable.get(row.tablename) ?? [];
				list.push({ permissive: row.permissive, with_check: row.with_check });
				polsByTable.set(row.tablename, list);
			}
			for (const table of targetTables) {
				const list = polsByTable.get(table) ?? [];
				assert.ok(
					list.some((p) => p.permissive === "PERMISSIVE"),
					`Table ${table} must have at least one PERMISSIVE RLS policy`,
				);
				for (const p of list) {
					assert.ok(
						typeof p.with_check === "string" && p.with_check.trim().length > 0,
						`Table ${table} policy must have explicit WITH CHECK`,
					);
					assert.ok(
						!p.with_check.includes("superuser_bypass"),
						`Table ${table} WITH CHECK must NOT allow superuser_bypass escape: ${p.with_check}`,
					);
				}
			}

			// Prove actual runtime RLS enforcement under an unprivileged NOSUPERUSER NOBYPASSRLS role
			// (even when the pool connects as a superuser dev role like 'dental').
			const tempRole = `dente_rls_probe_0352_${process.pid}`;
			await client.query("BEGIN");
			try {
				await client.query(`CREATE ROLE "${tempRole}" NOLOGIN NOSUPERUSER NOBYPASSRLS`);
				await client.query(`GRANT USAGE ON SCHEMA public TO "${tempRole}"`);
				await client.query(
					`GRANT SELECT ON public.patient_invoices, public.advance_deposit_taggings, public.visit_diaries, public.crm_leads TO "${tempRole}"`,
				);
				await client.query(`SET LOCAL ROLE "${tempRole}"`);

				// ORG_B sees 0 rows of ORG_A
				await client.query("SELECT set_config('app.current_tenant', $1, true)", [ORG_B]);
				const bInv = await client.query(
					"SELECT id FROM patient_invoices WHERE id = $1::uuid",
					[INVOICE_A],
				);
				assert.equal(bInv.rows.length, 0, "ORG_B must not read ORG_A patient_invoices under RLS");

				const bDep = await client.query(
					"SELECT id FROM advance_deposit_taggings WHERE patient_id = $1::uuid",
					[PATIENT_A],
				);
				assert.equal(bDep.rows.length, 0, "ORG_B must not read ORG_A advance_deposit_taggings under RLS");

				const bDiary = await client.query(
					"SELECT id FROM visit_diaries WHERE patient_id = $1::uuid",
					[PATIENT_A],
				);
				assert.equal(bDiary.rows.length, 0, "ORG_B must not read ORG_A visit_diaries under RLS");

				const bLead = await client.query(
					"SELECT id FROM crm_leads WHERE patient_id = $1::uuid",
					[PATIENT_A],
				);
				assert.equal(bLead.rows.length, 0, "ORG_B must not read ORG_A crm_leads under RLS");

				// ORG_A sees its own row (proves policy is not simply denying everything)
				await client.query("SELECT set_config('app.current_tenant', $1, true)", [ORG_A]);
				const aInv = await client.query(
					"SELECT id FROM patient_invoices WHERE id = $1::uuid",
					[INVOICE_A],
				);
				assert.equal(aInv.rows.length, 1, "ORG_A must read its own patient_invoices row under RLS");
			} finally {
				await client.query("ROLLBACK");
			}
		} finally {
			client.release();
		}
	});

	test("4. GET /api/patients/:patientId/portal returns document metadata without heavy HTML/SVG/PKCS7/XML blobs", async () => {
		const app = createTenantTestApp();
		registerPatientTimelineRoutes(app);
		await app.ready();

		try {
			const clinicToken = signToken({ organizationId: ORG_A }, authTokenSecret(), 3600);
			const res = await app.inject({
				method: "GET",
				url: `/api/patients/${PATIENT_A}/portal`,
				headers: { "x-dente-clinic-token": clinicToken },
			});

			assert.equal(res.statusCode, 200, res.body);
			const parsed = z
				.object({
					success: z.boolean(),
					visits: z.array(z.record(z.string(), z.unknown())),
					documents: z.array(z.record(z.string(), z.unknown())),
				})
				.parse(res.json());

			assert.equal(parsed.success, true);
			assert.ok(parsed.visits.length >= 1, "Visit metadata must be returned");
			assert.equal(
				parsed.visits[0]?.cryptoSignaturePkcs7,
				undefined,
				"visitDiaries cryptoSignaturePkcs7 blob must be omitted",
			);
			const doc = parsed.documents.find((d) => d.id === DOC_A);
			assert.ok(doc, "Issued document metadata must be returned");
			assert.equal(doc.title, "ИДС на терапевтическое лечение");
			assert.equal(doc.kind, "informed_consent");
			assert.equal(doc.status, "issued");

			// Heavy blobs MUST NOT be projected in list response
			assert.equal(doc.payloadJson, undefined, "payloadJson HTML blob must be omitted");
			assert.equal(doc.signatureSvg, undefined, "signatureSvg blob must be omitted");
			assert.equal(doc.cryptoSignaturePkcs7, undefined, "cryptoSignaturePkcs7 blob must be omitted");
			assert.equal(doc.cdaXmlSnapshot, undefined, "cdaXmlSnapshot XML blob must be omitted");
			assert.equal(doc.doctorSignaturePkcs7, undefined, "doctorSignaturePkcs7 blob must be omitted");
			assert.equal(doc.moSignaturePkcs7, undefined, "moSignaturePkcs7 blob must be omitted");
		} finally {
			await app.close();
		}
	});

	test("5. sanitizeIconSourceBuffer classifies <!DOCTYPE svg> XXE payload as UNSAFE_SVG_CONTENT, not UNSUPPORTED_ICON_FORMAT", () => {
		const xxeSvgBuf = Buffer.from(
			'<!DOCTYPE svg [<!ENTITY xxe "boom">]><svg xmlns="http://www.w3.org/2000/svg"></svg>',
			"utf8",
		);
		assert.throws(
			() => sanitizeIconSourceBuffer(xxeSvgBuf),
			(err: unknown) =>
				err instanceof WhiteLabelDomainError &&
				err.statusCode === 400 &&
				err.code === "UNSAFE_SVG_CONTENT",
		);

		const plainJunkBuf = Buffer.from("not an image at all", "utf8");
		assert.throws(
			() => sanitizeIconSourceBuffer(plainJunkBuf),
			(err: unknown) =>
				err instanceof WhiteLabelDomainError &&
				err.statusCode === 400 &&
				err.code === "UNSUPPORTED_ICON_FORMAT",
		);
	});
});
