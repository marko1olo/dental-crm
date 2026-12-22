import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
	computeAuditEventEntryHash,
	verifyAuditHashChain,
} from "../db/auditHashChain.js";
import { pool } from "../db/client.js";
import { encodeTimestampIdCursor } from "../db/keysetPagination.js";
import { getPatientsFromDb } from "../db/patientsQuery.js";
import { forEachActiveOrganization } from "../db/tenantIterator.js";
import {
	auditEvents,
	clinicalAuditLogs,
	crmLeads,
	organizations,
	patients,
	users,
} from "../db/schema.js";
import {
	registerSlowQueryObserver,
	type SlowQueryLogEvent,
} from "../observability/dbTelemetry.js";
import { requestLoggingPlugin } from "../observability/requestLoggingPlugin.js";
import { registerExportRoutes } from "../routes/export.js";
import { registerPatientCrudRoutes } from "../routes/patients/crudRoutes.js";
import { authTokenSecret } from "../security/authSecret.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { mergePatients } from "../services/patients/patientMergeModules/patientMergeExecutor.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import {
	closeAllTenantTestApps,
	createTenantTestApp,
} from "./support/tenantTestApp.js";

const FIXTURE_ORG_SEARCH = fixtureUuid(import.meta.url, 0);
const FIXTURE_ORG_AUDIT = fixtureUuid(import.meta.url, 2);

const explainPlanNodeSchema = z
	.object({
		"Node Type": z.string(),
		"Relation Name": z.string().optional(),
		"Index Name": z.string().optional(),
		Plans: z.array(z.unknown()).optional(),
	})
	.passthrough();

const explainOutputSchema = z.array(
	z
		.object({
			Plan: explainPlanNodeSchema,
			"Execution Time": z.number(),
		})
		.passthrough(),
);

function collectExplainNodes(
	rawNode: unknown,
	out: Array<{ nodeType: string; relationName?: string; indexName?: string }> = [],
): Array<{ nodeType: string; relationName?: string; indexName?: string }> {
	const parsed = explainPlanNodeSchema.safeParse(rawNode);
	if (!parsed.success) return out;
	out.push({
		nodeType: parsed.data["Node Type"],
		...(parsed.data["Relation Name"] !== undefined
			? { relationName: parsed.data["Relation Name"] }
			: {}),
		...(parsed.data["Index Name"] !== undefined
			? { indexName: parsed.data["Index Name"] }
			: {}),
	});
	if (Array.isArray(parsed.data.Plans)) {
		for (const child of parsed.data.Plans) {
			collectExplainNodes(child, out);
		}
	}
	return out;
}

function makeClinicToken(organizationId: string): string {
	return signToken({ organizationId, role: "admin" }, authTokenSecret(), 3600);
}

function rowCountFromResult(res: unknown): number {
	if (typeof res === "object" && res !== null) {
		const rc = Reflect.get(res, "rowCount");
		if (typeof rc === "number") return rc;
		const rows = Reflect.get(res, "rows");
		if (Array.isArray(rows)) return rows.length;
	}
	return 0;
}

class BenchmarkRollbackSentinel extends Error {
	constructor() {
		super("Intentional benchmark transaction rollback");
	}
}

async function deletePatientsInBatches(organizationId: string, batchSize = 2000): Promise<void> {
	while (true) {
		const deleted = await withFixtureTenant(organizationId, async (tx) => {
			const res = await tx.execute(sql`
				DELETE FROM patients
				WHERE id IN (
					SELECT id FROM patients
					WHERE organization_id = ${organizationId}::uuid
					LIMIT ${batchSize}
				)
			`);
			return rowCountFromResult(res);
		});
		if (deleted < batchSize) break;
	}
}

function matchesAppendOnlyRejection(err: unknown): boolean {
	const msg = err instanceof Error ? err.message : String(err);
	const causeMsg =
		err instanceof Error && "cause" in err && err.cause !== undefined
			? String(err.cause)
			: "";
	return /append-only|permission denied|изменять запрещено|удалять запрещено|запрещен[ао]|только на дозапись/i.test(
		`${msg} ${causeMsg}`,
	);
}

describe("Wave B7A: pg_trgm 50k search, audit hash-chain & partitions, keyset tie-breakers, and DB telemetry", () => {
	let dbAvailable = false;

	before(async () => {
		try {
			await pool.query("SELECT 1");
			dbAvailable = true;

			await deletePatientsInBatches(FIXTURE_ORG_SEARCH);
			await purgeFixtureOrganizations([FIXTURE_ORG_SEARCH, FIXTURE_ORG_AUDIT]);
			for (const [orgId, name] of [
				[FIXTURE_ORG_SEARCH, "Wave B7A Search & Keyset Clinic"],
				[FIXTURE_ORG_AUDIT, "Wave B7A Audit HashChain Clinic"],
			] as const) {
				await withFixtureTenant(orgId, async (tx) => {
					await tx
						.insert(organizations)
						.values({ id: orgId, name })
						.onConflictDoNothing();
				});
			}
		} catch (err: unknown) {
			if (isDatabaseUnavailable(err)) {
				dbAvailable = false;
			} else {
				throw err;
			}
		}
	});

	after(async () => {
		await closeAllTenantTestApps();
		if (dbAvailable) {
			try {
				await deletePatientsInBatches(FIXTURE_ORG_SEARCH);
				await purgeFixtureOrganizations([FIXTURE_ORG_SEARCH, FIXTURE_ORG_AUDIT]);
			} catch (err: unknown) {
				console.warn("[waveB7ScaleAndPartitioning] cleanup warning:", err);
			}
		}
	});

	test("50k patients pg_trgm search uses Bitmap Index Scan in < 15ms without Seq Scan", async () => {
		assert.equal(dbAvailable, true, "PostgreSQL 18 must be available for Wave B7A pg_trgm search test");

		const targetPhoneLast4 = "7788";
		const targetNameNeedle = "Петров-Уникальный";
		const targetId = generateUuidV7();

		// Run 50k seed + ANALYZE + EXPLAIN + SUT search in one isolated TX and roll back in <1ms
		// so WAL/FK/GIN deletes never bloat or hit 20s statement timeouts on 5400 RPM HDD.
		try {
			await withFixtureTenant(FIXTURE_ORG_SEARCH, async (tx) => {
				await tx.execute(sql`SET LOCAL statement_timeout = 90000`);
				await tx.execute(sql`
					INSERT INTO patients (id, organization_id, status, full_name, phone, created_at)
					SELECT
						uuidv7(),
						${FIXTURE_ORG_SEARCH}::uuid,
						'active'::patient_status,
						'Сидоров Пациент ' || g::text,
						'+7900' || lpad((g % 9999999)::text, 7, '0'),
						now() - (g || ' seconds')::interval
					FROM generate_series(1, 49999) AS g
				`);

				await tx.insert(patients).values({
					id: targetId,
					organizationId: FIXTURE_ORG_SEARCH,
					status: "active",
					fullName: `${targetNameNeedle} Алексей Сергеевич`,
					phone: `+7 (999) 314-${targetPhoneLast4}`,
				});

				await tx.execute(sql`ANALYZE patients`);

				const phoneExplainRaw = await tx.execute(sql`
					EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
					SELECT id, full_name, phone, created_at
					FROM patients
					WHERE organization_id = ${FIXTURE_ORG_SEARCH}::uuid
						AND merged_into_patient_id IS NULL
						AND regexp_replace(coalesce(phone, ''), '\\D', '', 'g') ILIKE ${`%${targetPhoneLast4}%`}
					ORDER BY created_at DESC, id DESC
					LIMIT 50
				`);
				const phoneParsed = explainOutputSchema.parse(
					Reflect.get(phoneExplainRaw.rows[0] ?? {}, "QUERY PLAN"),
				);
				const phonePlan = phoneParsed[0];
				assert.ok(phonePlan, "Expected phone EXPLAIN plan");
				const phoneNodes = collectExplainNodes(phonePlan.Plan);
				const phoneUsesBitmapIndex = phoneNodes.some(
					(node) =>
						(node.nodeType === "Bitmap Index Scan" || node.nodeType === "Index Scan") &&
						node.indexName === "idx_patients_phone_digits_trgm",
				);
				const phoneUsesSeqScan = phoneNodes.some(
					(node) => node.nodeType === "Seq Scan" && node.relationName === "patients",
				);
				assert.equal(
					phoneUsesBitmapIndex,
					true,
					`Expected Bitmap Index Scan on idx_patients_phone_digits_trgm, got: ${JSON.stringify(phoneNodes)}`,
				);
				assert.equal(phoneUsesSeqScan, false, "Phone search must NOT Seq Scan patients");
				assert.ok(
					phonePlan["Execution Time"] < 15,
					`Expected phone search < 15ms on 50k rows, got ${phonePlan["Execution Time"]}ms`,
				);

				const nameExplainRaw = await tx.execute(sql`
					EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
					SELECT id, full_name, phone, created_at
					FROM patients
					WHERE organization_id = ${FIXTURE_ORG_SEARCH}::uuid
						AND merged_into_patient_id IS NULL
						AND (
							coalesce(full_name, '') || ' ' ||
							coalesce(phone, '') || ' ' ||
							regexp_replace(coalesce(phone, ''), '\\D', '', 'g') || ' ' ||
							coalesce(email, '') || ' ' ||
							coalesce(public.dente_date_iso_immutable(birth_date), '') || ' ' ||
							coalesce(administrative_profile->>'snils', '') || ' ' ||
							coalesce(administrative_profile->>'insurancePolicyNumber', '') || ' ' ||
							coalesce(administrative_profile->>'cardNumber', '') || ' ' ||
							cast(id as text)
						) ILIKE ${`%${targetNameNeedle}%`}
					ORDER BY created_at DESC, id DESC
					LIMIT 50
				`);
				const nameParsed = explainOutputSchema.parse(
					Reflect.get(nameExplainRaw.rows[0] ?? {}, "QUERY PLAN"),
				);
				const namePlan = nameParsed[0];
				assert.ok(namePlan, "Expected name EXPLAIN plan");
				const nameNodes = collectExplainNodes(namePlan.Plan);
				const nameUsesBitmapIndex = nameNodes.some(
					(node) =>
						(node.nodeType === "Bitmap Index Scan" || node.nodeType === "Index Scan") &&
						node.indexName === "idx_patients_search_trgm_gin",
				);
				const nameUsesSeqScan = nameNodes.some(
					(node) => node.nodeType === "Seq Scan" && node.relationName === "patients",
				);
				assert.equal(
					nameUsesBitmapIndex,
					true,
					`Expected Bitmap Index Scan on idx_patients_search_trgm_gin, got: ${JSON.stringify(nameNodes)}`,
				);
				assert.equal(nameUsesSeqScan, false, "Name search must NOT Seq Scan patients");
				assert.ok(
					namePlan["Execution Time"] < 15,
					`Expected name search < 15ms on 50k rows, got ${namePlan["Execution Time"]}ms`,
				);

				// Real SUT calls through getPatientsFromDb
				const byDigits = await getPatientsFromDb(
					FIXTURE_ORG_SEARCH,
					{ search: targetPhoneLast4, limit: 20 },
					tx,
				);
				assert.ok(
					byDigits.some((row) => row.id === targetId),
					"getPatientsFromDb must find patient by 4 phone digits via pg_trgm path",
				);

				const byName = await getPatientsFromDb(
					FIXTURE_ORG_SEARCH,
					{ search: targetNameNeedle, limit: 20 },
					tx,
				);
				assert.equal(byName.length, 1);
				assert.equal(byName[0]?.id, targetId);

				throw new BenchmarkRollbackSentinel();
			});
		} catch (err: unknown) {
			if (!(err instanceof BenchmarkRollbackSentinel)) {
				throw err;
			}
		}
	});

	test("PG18 partitions, pg_trgm, redundant index cleanup, SHA-256 hash-chain, 0161 append-only & patient merge compatibility", async () => {
		assert.equal(dbAvailable, true, "PostgreSQL 18 must be available for Wave B7A partitions test");

		// 1. Live PG18 catalog verification: pg_trgm + partitioned audit tables + cleaned indexes
		const extRes = await pool.query<{ extname: string }>(
			"SELECT extname FROM pg_extension WHERE extname = 'pg_trgm'",
		);
		assert.equal(extRes.rows.length, 1, "pg_trgm extension must be installed in live PG18");

		const relRes = await pool.query<{ relname: string; relkind: string }>(
			"SELECT relname, relkind FROM pg_class WHERE relname IN ('audit_events', 'clinical_audit_logs') ORDER BY relname",
		);
		assert.deepEqual(relRes.rows, [
			{ relname: "audit_events", relkind: "p" },
			{ relname: "clinical_audit_logs", relkind: "p" },
		]);

		const partRes = await pool.query<{ child: string; parent: string }>(
			`SELECT c.relname AS child, p.relname AS parent
			 FROM pg_inherits i
			 JOIN pg_class c ON c.oid = i.inhrelid
			 JOIN pg_class p ON p.oid = i.inhparent
			 WHERE p.relname IN ('audit_events', 'clinical_audit_logs')
			 ORDER BY child`,
		);
		const auditParts = partRes.rows.filter((r) => r.parent === "audit_events").map((r) => r.child);
		const clinicalParts = partRes.rows
			.filter((r) => r.parent === "clinical_audit_logs")
			.map((r) => r.child);
		assert.ok(auditParts.includes("audit_events_y2026q1"));
		assert.ok(auditParts.includes("audit_events_y2027q4"));
		assert.ok(auditParts.includes("audit_events_default"));
		assert.ok(clinicalParts.includes("clinical_audit_logs_y2026q1"));
		assert.ok(clinicalParts.includes("clinical_audit_logs_y2027q4"));
		assert.ok(clinicalParts.includes("clinical_audit_logs_default"));

		const idxRes = await pool.query<{ indexname: string }>(
			`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname IN (
				'idx_patients_org_created',
				'idx_patients_merged_into',
				'idx_patients_search_tsv_gin',
				'appointments_patient_id_idx',
				'appointments_doctor_user_id_idx',
				'appointments_assistant_user_id_idx',
				'appointments_chair_id_idx',
				'appointments_org_patient_starts_idx',
				'idx_appointments_org_patient',
				'idx_appointments_org_starts_at',
				'payments_patientId_idx',
				'payments_visitId_idx',
				'payments_org_patient_idx',
				'idx_payments_org_patient',
				'cash_operations_org_patient_idx',
				'cash_operations_org_idx',
				'cash_operations_created_at_idx',
				'idx_clinical_audit_logs_meta_gin',
				'clinical_audit_logs_organizationId_idx',
				'audit_events_actorUserId_idx',
				'idx_audit_events_org_entity_created_desc',
				'idx_clinical_audit_org_created'
			)`,
		);
		const presentIdx = new Set(idxRes.rows.map((r) => r.indexname));
		assert.equal(presentIdx.has("idx_audit_events_org_entity_created_desc"), true);
		assert.equal(presentIdx.has("idx_clinical_audit_org_created"), true);
		for (const dropped of [
			"idx_patients_org_created",
			"idx_patients_merged_into",
			"idx_patients_search_tsv_gin",
			"appointments_patient_id_idx",
			"payments_patientId_idx",
			"cash_operations_org_idx",
			"idx_clinical_audit_logs_meta_gin",
			"audit_events_actorUserId_idx",
		]) {
			assert.equal(presentIdx.has(dropped), false, `Dropped redundant index still exists: ${dropped}`);
		}

		// 2. Insert multi-row audit_events + clinical_audit_logs + real patient merge + verify chain
		const primaryPatientId = generateUuidV7();
		const duplicatePatientId = generateUuidV7();
		const eventId1 = generateUuidV7();
		const eventId2 = generateUuidV7();
		const clinId1 = generateUuidV7();
		const clinId2 = generateUuidV7();

		await withFixtureTenant(FIXTURE_ORG_AUDIT, async (tx) => {
			await tx.insert(patients).values([
				{
					id: primaryPatientId,
					organizationId: FIXTURE_ORG_AUDIT,
					status: "active",
					fullName: "Основная Карта Аудита",
					phone: "+79001110001",
				},
				{
					id: duplicatePatientId,
					organizationId: FIXTURE_ORG_AUDIT,
					status: "active",
					fullName: "Дубликат Карта Аудита",
					phone: "+79001110002",
				},
			]);

			// Batch insert multiple rows in one INSERT statement to prove trigger chains within same TX
			await tx.insert(auditEvents).values([
				{
					id: eventId1,
					organizationId: FIXTURE_ORG_AUDIT,
					actorUserId: null,
					entityType: "patient",
					entityId: primaryPatientId,
					action: "wave_b7a_create",
					reason: "test_1",
				},
				{
					id: eventId2,
					organizationId: FIXTURE_ORG_AUDIT,
					actorUserId: null,
					entityType: "patient",
					entityId: duplicatePatientId,
					action: "wave_b7a_update",
					reason: "test_2",
				},
			]);

			await tx.insert(clinicalAuditLogs).values([
				{
					id: clinId1,
					organizationId: FIXTURE_ORG_AUDIT,
					patientId: duplicatePatientId,
					action: "clinical.view",
					eventType: "clinical.view",
					entityType: "patient",
					entityId: duplicatePatientId,
					resourceType: "patient",
					resourceId: duplicatePatientId,
				},
				{
					id: clinId2,
					organizationId: FIXTURE_ORG_AUDIT,
					patientId: primaryPatientId,
					action: "clinical.update",
					eventType: "clinical.update",
					entityType: "patient",
					entityId: primaryPatientId,
					resourceType: "patient",
					resourceId: primaryPatientId,
				},
			]);
		});

		await new Promise((resolve) => setTimeout(resolve, 15));

		// Perform real patient merge: updates clinical_audit_logs.patient_id under 0161 merge_guard
		// AND appends merge row to audit_events
		const mergeResult = await mergePatients({
			organizationId: FIXTURE_ORG_AUDIT,
			primaryPatientId,
			duplicatePatientId,
			reason: "Wave B7A merge hash-chain verification",
		});
		assert.equal(mergeResult.ok, true, `Expected merge to succeed: ${JSON.stringify(mergeResult)}`);

		await withFixtureTenant(FIXTURE_ORG_AUDIT, async (tx) => {
			// Reassigned clinical_audit_logs row now points to primaryPatientId
			const [reassigned] = await tx
				.select()
				.from(clinicalAuditLogs)
				.where(eq(clinicalAuditLogs.id, clinId1))
				.limit(1);
			assert.equal(reassigned?.patientId, primaryPatientId);

			// Both cryptographic chains remain 100% valid AFTER patient merge!
			const auditVerify = await verifyAuditHashChain(tx, {
				table: "audit_events",
				organizationId: FIXTURE_ORG_AUDIT,
				maxRows: 50_000,
			});
			assert.equal(auditVerify.valid, true, `audit_events chain invalid: ${auditVerify.reason}`);
			assert.ok(auditVerify.checkedCount >= 3);

			const clinicalVerify = await verifyAuditHashChain(tx, {
				table: "clinical_audit_logs",
				organizationId: FIXTURE_ORG_AUDIT,
				maxRows: 50_000,
			});
			assert.equal(
				clinicalVerify.valid,
				true,
				`clinical_audit_logs chain invalid after merge: ${clinicalVerify.reason}`,
			);
			assert.ok(clinicalVerify.checkedCount >= 2);

			// Negative tamper check against recomputed digest
			const [evRow] = await tx
				.select()
				.from(auditEvents)
				.where(eq(auditEvents.id, eventId1))
				.limit(1);
			assert.ok(evRow?.entryHash);
			const tamperedDigest = computeAuditEventEntryHash({
				prevHash: evRow.prevHash,
				id: evRow.id,
				organizationId: evRow.organizationId,
				actorUserId: evRow.actorUserId,
				entityType: evRow.entityType,
				entityId: evRow.entityId,
				action: "tampered_action",
				reason: evRow.reason,
				createdAt: evRow.createdAt,
			});
			assert.notEqual(tamperedDigest, evRow.entryHash);

		});

		// Verify 0161 append-only trigger still blocks mutation of non-patient columns / DELETE
		await assert.rejects(
			async () => {
				await withFixtureTenant(FIXTURE_ORG_AUDIT, async (tx) => {
					await tx.execute(sql`
						UPDATE clinical_audit_logs SET action = 'hacked' WHERE id = ${clinId1}::uuid
					`);
				});
			},
			matchesAppendOnlyRejection,
		);
		await assert.rejects(
			async () => {
				await withFixtureTenant(FIXTURE_ORG_AUDIT, async (tx) => {
					await tx.execute(sql`
						DELETE FROM audit_events WHERE id = ${eventId1}::uuid
					`);
				});
			},
			matchesAppendOnlyRejection,
		);

		// Verify tenantIterator iterates active organizations without exposing bypass leaks
		let sawAuditOrg = false;
		await forEachActiveOrganization(
			async (orgId, tx) => {
				if (orgId === FIXTURE_ORG_AUDIT) {
					const [found] = await tx
						.select({ id: patients.id })
						.from(patients)
						.where(eq(patients.id, primaryPatientId))
						.limit(1);
					if (found) sawAuditOrg = true;
				}
			},
			{ mode: "read_only", shouldStop: () => sawAuditOrg },
		);
		assert.equal(sawAuditOrg, true, "forEachActiveOrganization must iterate active orgs under tenant RLS");
	});

	test("Keyset tie-breakers on identical created_at prevent duplicates/skips in patients & export CSV", async () => {
		assert.equal(dbAvailable, true, "PostgreSQL 18 must be available for Wave B7A keyset tie-breaker test");

		const identicalTs = new Date("2026-10-15T12:00:00.000Z");
		const patientIds = Array.from({ length: 5 }, () => generateUuidV7());
		const leadIds = Array.from({ length: 5 }, () => generateUuidV7());

		try {
			await withFixtureTenant(FIXTURE_ORG_SEARCH, async (tx) => {
				await tx.insert(patients).values(
					patientIds.map((id, idx) => ({
						id,
						organizationId: FIXTURE_ORG_SEARCH,
						status: "active" as const,
						fullName: `Тайбрейкер Пациент ${idx + 1}`,
						phone: `+7901000000${idx}`,
						createdAt: identicalTs,
					})),
				);
				await tx.insert(crmLeads).values(
					leadIds.map((id, idx) => ({
						id,
						organizationId: FIXTURE_ORG_SEARCH,
						name: `Тайбрейкер Лид ${idx + 1}`,
						phone: `+7902000000${idx}`,
						status: "new",
						createdAt: identicalTs,
					})),
				);
			});

			// Page through all 5 identical-timestamp patients with limit=2 via getPatientsFromDb
			const collectedPatientIds: string[] = [];
			let cursor: { createdAt: Date | string; id: string } | undefined;
			for (let page = 0; page < 10; page++) {
				const rows = await withFixtureTenant(FIXTURE_ORG_SEARCH, async (tx) =>
					getPatientsFromDb(FIXTURE_ORG_SEARCH, { limit: 2, cursor }, tx),
				);
				if (rows.length === 0) break;
				for (const row of rows) {
					collectedPatientIds.push(row.id);
				}
				const last = rows[rows.length - 1];
				if (!last || rows.length < 2) break;
				cursor = { createdAt: last.createdAt, id: last.id };
			}
			assert.equal(collectedPatientIds.length, 5);
			assert.equal(new Set(collectedPatientIds).size, 5);
			assert.deepEqual(
				[...collectedPatientIds].sort(),
				[...patientIds].sort(),
				"Keyset pagination on identical timestamps must visit every row once",
			);

			// Verify HTTP CSV export + keyset HTTP /api/patients
			const app = createTenantTestApp();
			await app.register(requestLoggingPlugin);
			registerExportRoutes(app);
			registerPatientCrudRoutes(app);

			const token = makeClinicToken(FIXTURE_ORG_SEARCH);
			const exportOwnerId = fixtureUuid(import.meta.url, 99);
			await withFixtureTenant(FIXTURE_ORG_SEARCH, async (tx) => {
				await tx
					.insert(users)
					.values({
						id: exportOwnerId,
						organizationId: FIXTURE_ORG_SEARCH,
						fullName: "Владелец Экспорт Б7",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					})
					.onConflictDoNothing();
			});
			const exportOwnerSession = await issueStaffSession({
				organizationId: FIXTURE_ORG_SEARCH,
				user: {
					id: exportOwnerId,
					fullName: "Владелец Экспорт Б7",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			});
			const exportStaffHeaders = {
				"x-dente-clinic-token": token,
				"x-dente-staff-token": exportOwnerSession.staffToken,
			};

			const patientPageItemSchema = z
				.object({
					id: z.string(),
					createdAt: z.string(),
				})
				.passthrough();

			const firstHttpPage = await app.inject({
				method: "GET",
				url: "/api/patients?limit=2",
				headers: { "x-dente-clinic-token": token },
			});
			assert.equal(firstHttpPage.statusCode, 200);
			const page1Json = z
				.array(patientPageItemSchema)
				.parse(JSON.parse(firstHttpPage.body));
			assert.equal(page1Json.length, 2);
			const page1CursorItem = page1Json[1];
			assert.ok(page1CursorItem, "Expected 2nd item on page 1 for keyset cursor");

			const secondCursor = encodeTimestampIdCursor(
				new Date(page1CursorItem.createdAt),
				page1CursorItem.id,
			);
			const secondHttpPage = await app.inject({
				method: "GET",
				url: `/api/patients?limit=2&cursor=${encodeURIComponent(secondCursor)}`,
				headers: { "x-dente-clinic-token": token },
			});
			assert.equal(secondHttpPage.statusCode, 200);
			const page2Json = z
				.array(patientPageItemSchema)
				.parse(JSON.parse(secondHttpPage.body));
			assert.equal(page2Json.length, 2);
			assert.equal(
				page2Json.some((r) => page1Json.some((p1) => p1.id === r.id)),
				false,
				"HTTP cursor page 2 must not overlap page 1 even when created_at matches",
			);

			const patientsCsvRes = await app.inject({
				method: "GET",
				url: "/api/export/patients?format=csv",
				headers: exportStaffHeaders,
			});
			assert.equal(patientsCsvRes.statusCode, 200);
			const patientCsvLines = patientsCsvRes.body.trim().split("\n");
			assert.equal(patientCsvLines.length, 6, "Expected 1 CSV header + 5 exported patient rows");

			const leadsCsvRes = await app.inject({
				method: "GET",
				url: "/api/export/leads?format=csv",
				headers: exportStaffHeaders,
			});
			assert.equal(leadsCsvRes.statusCode, 200);
			const leadCsvLines = leadsCsvRes.body.trim().split("\n");
			assert.equal(leadCsvLines.length, 6, "Expected 1 CSV header + 5 exported crm_leads rows");

			await app.close();
		} finally {
			await withFixtureTenant(FIXTURE_ORG_SEARCH, async (tx) => {
				await tx.delete(crmLeads).where(eq(crmLeads.organizationId, FIXTURE_ORG_SEARCH));
				await tx.delete(patients).where(eq(patients.organizationId, FIXTURE_ORG_SEARCH));
			});
		}
	});

	test("requestLoggingPlugin tracks request.dbQueryCount and Slow Query Logger redacts PII", async () => {
		assert.equal(dbAvailable, true, "PostgreSQL 18 must be available for Wave B7A telemetry test");

		const observedSlowEvents: SlowQueryLogEvent[] = [];
		const prevSlowThreshold = process.env.DENTE_SLOW_QUERY_MS;
		process.env.DENTE_SLOW_QUERY_MS = "50";
		const unsubscribe = registerSlowQueryObserver((event) => {
			observedSlowEvents.push(event);
		});

		const observedDbCounts: number[] = [];
		const app = createTenantTestApp();
		await app.register(requestLoggingPlugin);
		app.addHook("onResponse", async (request) => {
			observedDbCounts.push(request.dbQueryCount ?? 0);
		});

		registerPatientCrudRoutes(app);

		app.get("/api/test-slow-query-telemetry", async () => {
			await pool.query(
				"SELECT pg_sleep(0.08), '+7 (999) 123-45-67' AS patient_phone, 'patient@example.com' AS patient_email",
			);
			return { ok: true };
		});

		try {
			const token = makeClinicToken(FIXTURE_ORG_SEARCH);
			const resPatients = await app.inject({
				method: "GET",
				url: "/api/patients?limit=5",
				headers: {
					"x-dente-clinic-token": token,
					"x-correlation-id": "req-b7a-count-check",
				},
			});
			assert.equal(resPatients.statusCode, 200);
			assert.equal(resPatients.headers["x-correlation-id"], "req-b7a-count-check");
			assert.ok(
				(observedDbCounts[0] ?? 0) > 0,
				`Expected request.dbQueryCount > 0 on DB route, got ${observedDbCounts[0]}`,
			);

			const resSlow = await app.inject({
				method: "GET",
				url: "/api/test-slow-query-telemetry",
				headers: {
					"x-dente-clinic-token": token,
					"x-correlation-id": "req-b7a-slow-check",
				},
			});
			assert.equal(resSlow.statusCode, 200);
			const slowEvent = observedSlowEvents.find(
				(ev) => ev.correlationId === "req-b7a-slow-check",
			);
			assert.ok(slowEvent, "Expected SLOW_DB_QUERY event tagged with request correlationId");
			assert.equal(slowEvent.event, "SLOW_DB_QUERY");
			assert.ok(slowEvent.durationMs >= 50);
			assert.equal(slowEvent.organizationId, FIXTURE_ORG_SEARCH);
			assert.equal(slowEvent.sql.includes("999"), false, "Phone digits must be redacted from slow query SQL");
			assert.equal(slowEvent.sql.includes("patient@example.com"), false, "Email must be redacted from slow query SQL");
			assert.equal(slowEvent.sql.includes("'?'"), true, "SQL string literals must be redacted");
		} finally {
			unsubscribe();
			if (prevSlowThreshold === undefined) {
				delete process.env.DENTE_SLOW_QUERY_MS;
			} else {
				process.env.DENTE_SLOW_QUERY_MS = prevSlowThreshold;
			}
			await app.close();
		}
	});
});
