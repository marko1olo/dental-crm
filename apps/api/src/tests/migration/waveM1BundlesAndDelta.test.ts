import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import yazl from "yazl";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	migrationBundles,
	migrationBundleSources,
	migrationDeltaWatermarks,
	migrationEntityLinks,
	migrationQuarantineRecords,
	migrationReconciliations,
	migrationRuns,
	migrationStagingRecords,
	organizations,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import { idempotencyKeys } from "../../db/schema/idempotency.js";
import {
	createMigrationBundle,
	getMigrationBundleDetail,
	registerBundleSources,
} from "../../migration/bundleEngine.js";
import {
	evaluateDeltaDecisions,
	getDeltaWatermark,
	upsertDeltaWatermark,
} from "../../migration/deltaWatermarkStore.js";
import { postgresErrorFields } from "../../migration/loader/batchPipeline.js";
import { extractPersistedSourceMoneyBigInt } from "../../migration/sourceMoney.js";
import { registerMigrationRoutes } from "../../routes/migration.js";
import { registerMigrationRunRoutes } from "../../routes/migrationRunRoutes/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import {
	closeAllTenantTestApps,
	createIdempotentTenantTestApp,
} from "../support/tenantTestApp.js";

const NS = "m1Bundles";
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);
const ADMIN_A_ID = fixtureUuid(NS, 10);
const ASSISTANT_A_ID = fixtureUuid(NS, 11);
const ADMIN_B_ID = fixtureUuid(NS, 12);
const SESSION_ID = "m1-bundles-session-active";

function staffHeaders(token: string, extra?: Record<string, string>) {
	return {
		"x-dente-clinic-token": token,
		"x-dente-staff-token": token,
		...extra,
	};
}

function parseJsonObject(body: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(body);
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		throw new Error(`Expected JSON object, got: ${body}`);
	}
	return Object.fromEntries(Object.entries(parsed));
}

async function buildZipBuffer(
	entries: ReadonlyArray<{ readonly name: string; readonly content: string }>,
): Promise<Buffer> {
	return new Promise<Buffer>((resolve, reject) => {
		const zip = new yazl.ZipFile();
		const chunks: Buffer[] = [];
		zip.outputStream.on("data", (chunk: Buffer) => {
			chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
		});
		zip.outputStream.on("error", reject);
		zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
		for (const entry of entries) {
			zip.addBuffer(Buffer.from(entry.content, "utf8"), entry.name, {
				compress: true,
			});
		}
		zip.end();
	});
}

describe("Wave M1-DDL & Multi-Table Bundles (DDL 0311, FORCE RLS, BigInt, Delta Watermarks)", () => {
	let app: FastifyInstance;
	let adminAToken = "";
	let assistantAToken = "";
	let adminBToken = "";
	let uploadTempDir = "";
	let previousUploadDir: string | undefined;

	before(async () => {
		process.env.NODE_ENV = "test";
		previousUploadDir = process.env.DENTAL_MIGRATION_UPLOAD_DIR;
		uploadTempDir = await mkdtemp(path.join(tmpdir(), "dente-m1-bundle-up-"));
		process.env.DENTAL_MIGRATION_UPLOAD_DIR = uploadTempDir;

		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		for (const orgId of [ORG_A_ID, ORG_B_ID]) {
			await withFixtureTenant(orgId, async (tx) => {
				await tx
					.delete(idempotencyKeys)
					.where(eq(idempotencyKeys.clinicId, orgId));
				await tx
					.delete(migrationDeltaWatermarks)
					.where(eq(migrationDeltaWatermarks.organizationId, orgId));
				await tx
					.delete(migrationBundleSources)
					.where(eq(migrationBundleSources.organizationId, orgId));
				await tx
					.delete(migrationReconciliations)
					.where(eq(migrationReconciliations.organizationId, orgId));
				await tx
					.delete(migrationEntityLinks)
					.where(eq(migrationEntityLinks.organizationId, orgId));
				await tx
					.delete(migrationQuarantineRecords)
					.where(eq(migrationQuarantineRecords.organizationId, orgId));
				await tx
					.delete(migrationStagingRecords)
					.where(eq(migrationStagingRecords.organizationId, orgId));
				await tx
					.delete(migrationRuns)
					.where(eq(migrationRuns.organizationId, orgId));
				await tx
					.delete(migrationBundles)
					.where(eq(migrationBundles.organizationId, orgId));
				await tx.delete(payments).where(eq(payments.organizationId, orgId));
				await tx.delete(patients).where(eq(patients.organizationId, orgId));
			});
		}

		await withFixtureTenant(ORG_A_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A_ID, name: "Клиника Bundles A" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ADMIN_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Владелец A",
					role: "admin",
					currentSessionId: SESSION_ID,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: { role: "admin", currentSessionId: SESSION_ID },
				});
			await tx
				.insert(users)
				.values({
					id: ASSISTANT_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Ассистент A",
					role: "assistant",
					currentSessionId: SESSION_ID,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: { role: "assistant", currentSessionId: SESSION_ID },
				});
		});

		await withFixtureTenant(ORG_B_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B_ID, name: "Клиника Bundles B" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ADMIN_B_ID,
					organizationId: ORG_B_ID,
					fullName: "Владелец B",
					role: "admin",
					currentSessionId: SESSION_ID,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: { role: "admin", currentSessionId: SESSION_ID },
				});
		});

		const secret = authTokenSecret();
		adminAToken = signToken(
			{
				organizationId: ORG_A_ID,
				userId: ADMIN_A_ID,
				role: "admin",
				sessionId: SESSION_ID,
			},
			secret,
		);
		assistantAToken = signToken(
			{
				organizationId: ORG_A_ID,
				userId: ASSISTANT_A_ID,
				role: "assistant",
				sessionId: SESSION_ID,
			},
			secret,
		);
		adminBToken = signToken(
			{
				organizationId: ORG_B_ID,
				userId: ADMIN_B_ID,
				role: "admin",
				sessionId: SESSION_ID,
			},
			secret,
		);

		app = await createIdempotentTenantTestApp();
		await registerMigrationRoutes(app);
		await registerMigrationRunRoutes(app);
		await app.ready();
	});

	after(async () => {
		await closeAllTenantTestApps();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		if (previousUploadDir === undefined) {
			delete process.env.DENTAL_MIGRATION_UPLOAD_DIR;
		} else {
			process.env.DENTAL_MIGRATION_UPLOAD_DIR = previousUploadDir;
		}
		if (uploadTempDir) {
			await rm(uploadTempDir, { recursive: true, force: true });
		}
	});

	test("1. DDL 0311 FORCE RLS: полная изоляция migration_bundles, migration_bundle_sources и migration_delta_watermarks между тенантами", async () => {
		const bundleA = await createMigrationBundle({
			organizationId: ORG_A_ID,
			startedByUserId: ADMIN_A_ID,
			title: "RLS Test Bundle Org A",
			connectorKind: "file_bundle",
			detectedVendorCode: "ident",
			syncMode: "initial",
		});

		await registerBundleSources({
			bundleId: bundleA.id,
			organizationId: ORG_A_ID,
			startedByUserId: ADMIN_A_ID,
			createRuns: false,
			sources: [
				{
					sourceKey: "rls_patients.csv",
					sourceKind: "table",
					detectedEntityKind: "patients",
					estimatedRows: 10,
					columns: ["id", "fio", "phone"],
				},
			],
		});

		await upsertDeltaWatermark({
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			sourceTable: "rls_patients.csv",
			entityKind: "patient",
			lastBundleId: bundleA.id,
			highWatermarkTs: new Date("2026-06-01T12:00:00.000Z"),
			highWatermarkId: "10",
			syncedRowCountDelta: 10,
		});

		// Обеспечиваем проверку под tx-local не-superuser ролью
		const rlsTables = [
			"migration_bundles",
			"migration_bundle_sources",
			"migration_delta_watermarks",
		] as const;
		const rlsFlags = await withFixtureTenant(ORG_B_ID, async (tx) => {
			const res = await tx.execute(sql`
				SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
				FROM pg_class c
				WHERE c.relname IN ('migration_bundles', 'migration_bundle_sources', 'migration_delta_watermarks')
				ORDER BY c.relname
			`);
			return res.rows;
		});

		assert.equal(rlsFlags.length, 3);
		for (const row of rlsFlags) {
			assert.equal(row.relrowsecurity, true);
			assert.equal(row.relforcerowsecurity, true);
		}

		// Positive control: ORG_A sees its own bundle, source, and watermark under tx-local FORCE RLS role
		const ownRead = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A_ID, selectTables: rlsTables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				return {
					bundles: (await tx.select().from(migrationBundles).where(eq(migrationBundles.id, bundleA.id))).length,
					sources: (await tx.select().from(migrationBundleSources).where(eq(migrationBundleSources.bundleId, bundleA.id))).length,
					watermarks: (await tx.select().from(migrationDeltaWatermarks).where(eq(migrationDeltaWatermarks.organizationId, ORG_A_ID))).length,
				};
			},
		);
		assert.equal(ownRead.bundles, 1);
		assert.ok(ownRead.sources >= 1);
		assert.ok(ownRead.watermarks >= 1);

		// Empty tenant context fails closed (0 rows)
		const unscopedRead = await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: rlsTables },
			async (tx) =>
				(await tx.select().from(migrationBundles).where(eq(migrationBundles.id, bundleA.id))).length,
		);
		assert.equal(unscopedRead, 0);

		// Под контекстом ORG_B и без bypass FORCE RLS обязан скрывать все записи ORG_A и запрещать INSERT от имени ORG_A
		const crossRead = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B_ID, selectTables: rlsTables },
			async (tx) => {
				const bundles = await tx
					.select()
					.from(migrationBundles)
					.where(eq(migrationBundles.id, bundleA.id));
				const sources = await tx
					.select()
					.from(migrationBundleSources)
					.where(eq(migrationBundleSources.bundleId, bundleA.id));
				const watermarks = await tx
					.select()
					.from(migrationDeltaWatermarks)
					.where(eq(migrationDeltaWatermarks.organizationId, ORG_A_ID));
				return { bundles, sources, watermarks };
			},
		);

		assert.equal(crossRead.bundles.length, 0);
		assert.equal(crossRead.sources.length, 0);
		assert.equal(crossRead.watermarks.length, 0);

		await assert.rejects(
			async () =>
				withTxLocalRlsTesterRole(
					{ tenantId: ORG_B_ID, selectTables: rlsTables, insertTables: ["migration_bundles"] },
					async (tx) => {
						await tx.insert(migrationBundles).values({
							organizationId: ORG_A_ID,
							title: "Cross-tenant hijack",
							connectorKind: "file_bundle",
						});
					},
				),
			(err: unknown) => postgresErrorFields(err).code === "42501",
		);

		const detailB = await getMigrationBundleDetail(bundleA.id, ORG_B_ID);
		assert.equal(detailB, null);
	});

	test("2. D-05 + D-04: регистрация 4 таблиц строит топологический FK-граф и сохраняет BigInt деньги/авансы/долги на migration_runs", async () => {
		const bundle = await createMigrationBundle({
			organizationId: ORG_A_ID,
			startedByUserId: ADMIN_A_ID,
			title: "Полный переезд ДенталПРО (4 таблицы)",
			connectorKind: "file_bundle",
			detectedVendorCode: "dentalpro",
			syncMode: "initial",
		});

		// Регистрируем в обратном порядке (payments -> appointments -> patients -> services)
		const detail = await registerBundleSources({
			bundleId: bundle.id,
			organizationId: ORG_A_ID,
			startedByUserId: ADMIN_A_ID,
			createRuns: true,
			sources: [
				{
					sourceKey: "payments.csv",
					sourceKind: "table",
					detectedEntityKind: "payments",
					estimatedRows: 40,
					columns: ["id", "patient_id", "amount", "paid_at"],
					sourceMoneyTotalKopecks: "1234500",
					sourceAdvancesKopecks: "50000",
					sourceDebtsKopecks: "25000",
				},
				{
					sourceKey: "appointments.csv",
					sourceKind: "table",
					detectedEntityKind: "appointments",
					estimatedRows: 25,
					columns: ["id", "patient_id", "service_id", "starts_at"],
				},
				{
					sourceKey: "patients.csv",
					sourceKind: "table",
					detectedEntityKind: "patients",
					estimatedRows: 15,
					columns: ["id", "full_name", "phone", "birth_date"],
				},
				{
					sourceKey: "services.csv",
					sourceKind: "table",
					detectedEntityKind: "services",
					estimatedRows: 5,
					columns: ["id", "code", "title", "price"],
				},
			],
		});

		assert.equal(detail.bundle.status, "ready_for_commit");
		assert.equal(detail.bundle.confidenceRoute, "autopilot");
		assert.equal(detail.sources.length, 4);

		const orderKeys = detail.sources.map((s) => s.sourceKey);
		assert.ok(
			orderKeys.indexOf("services.csv") < orderKeys.indexOf("patients.csv"),
			`services.csv должен идти раньше patients.csv: ${orderKeys.join(" -> ")}`,
		);
		assert.ok(
			orderKeys.indexOf("patients.csv") < orderKeys.indexOf("appointments.csv"),
			`patients.csv должен идти раньше appointments.csv: ${orderKeys.join(" -> ")}`,
		);
		assert.ok(
			orderKeys.indexOf("appointments.csv") < orderKeys.indexOf("payments.csv"),
			`appointments.csv должен идти раньше payments.csv: ${orderKeys.join(" -> ")}`,
		);
		assert.ok((detail.bundle.fkGraph?.edges.length ?? 0) >= 3);

		const paySource = detail.sources.find((s) => s.sourceKey === "payments.csv");
		assert.ok(paySource?.runId);
		assert.equal(paySource.sourceMoneyTotalKopecks, "1234500");
		assert.equal(paySource.sourceAdvancesKopecks, "50000");
		assert.equal(paySource.sourceDebtsKopecks, "25000");

		const runRow = await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const [found] = await tx
				.select()
				.from(migrationRuns)
				.where(eq(migrationRuns.id, paySource.runId ?? ""));
			return found;
		});
		assert.ok(runRow);
		assert.equal(runRow.bundleId, bundle.id);
		assert.equal(runRow.sourceMoneyTotalKopecks, 1234500n);
		assert.equal(runRow.sourceAdvancesKopecks, 50000n);
		assert.equal(runRow.sourceDebtsKopecks, 25000n);
		assert.equal(extractPersistedSourceMoneyBigInt(runRow), 1234500n);
	});

	test("3. HTTP Bundle Upload (.zip с patients + payments) -> Execute -> BigInt Сверка -> Reverse Rollback", async () => {
		const createKey = randomUUID();
		const createPayload = {
			title: "ZIP Переезд с оплатами",
			connectorKind: "file_bundle",
			syncMode: "initial",
		};
		const createRes = await app.inject({
			method: "POST",
			url: "/api/migration/bundles",
			headers: staffHeaders(adminAToken, { "idempotency-key": createKey }),
			payload: createPayload,
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const createdBody = parseJsonObject(createRes.body);
		const bundleObj = createdBody.bundle as { id: string };
		const bundleId = bundleObj.id;

		// Проверка идемпотентного повтора POST /api/migration/bundles
		const replayRes = await app.inject({
			method: "POST",
			url: "/api/migration/bundles",
			headers: staffHeaders(adminAToken, { "idempotency-key": createKey }),
			payload: createPayload,
		});
		assert.equal(replayRes.statusCode, 201, replayRes.body);
		assert.equal(
			(parseJsonObject(replayRes.body).bundle as { id: string }).id,
			bundleId,
		);

		const patientsCsv = [
			"external_id;ФИО;Телефон;Дата рождения",
			"pat-101;Смирнов Андрей Петрович;+79995550101;1988-03-15",
			"pat-102;Кузнецова Елена Сергеевна;+79995550102;1992-07-22",
		].join("\n");

		const paymentsCsv = [
			"external_id;patient_ref;Сумма;Дата оплаты;Способ",
			"pay-201;pat-101;1500.50;2026-05-10;карта",
			"pay-202;pat-102;2499.75;2026-05-11;нал",
		].join("\n");

		const zipBuffer = await buildZipBuffer([
			{ name: "02_payments.csv", content: paymentsCsv },
			{ name: "01_patients.csv", content: patientsCsv },
		]);

		const uploadRes = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${bundleId}/upload`,
			headers: staffHeaders(adminAToken, {
				"content-type": "application/octet-stream",
				"x-migration-file-name": encodeURIComponent("clinic_export.zip"),
				"idempotency-key": randomUUID(),
			}),
			payload: zipBuffer,
		});
		assert.equal(uploadRes.statusCode, 201, uploadRes.body);
		const uploaded = parseJsonObject(uploadRes.body);
		const uploadedSources = uploaded.sources as Array<{
			sourceKey: string;
			detectedEntityKind: string;
			loadOrder: number;
			sourceMoneyTotalKopecks: string | null;
		}>;
		assert.equal(uploadedSources.length, 2);
		assert.equal(uploadedSources[0]?.detectedEntityKind, "patients");
		assert.equal(uploadedSources[1]?.detectedEntityKind, "payments");
		assert.ok(uploadedSources[0].loadOrder < uploadedSources[1].loadOrder);
		assert.equal(uploadedSources[1]?.sourceMoneyTotalKopecks, "400025");

		// Выполняем перенос всего пакета через HTTP
		const execRes = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${bundleId}/execute`,
			headers: staffHeaders(adminAToken, { "idempotency-key": randomUUID() }),
			payload: { dryRun: false },
		});
		assert.equal(execRes.statusCode, 200, execRes.body);
		const execBody = parseJsonObject(execRes.body);
		const execBundle = execBody.bundle as { status: string };
		assert.equal(execBundle.status, "completed");
		assert.equal((execBody.executedRunIds as string[]).length, 2);

		// Проверяем живые данные в PG18: пациенты, платежи, BigInt на run и сверка, watermarks и last_synced_hash
		const dbCheck = await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const patRows = await tx
				.select()
				.from(patients)
				.where(eq(patients.organizationId, ORG_A_ID));
			const payRows = await tx
				.select()
				.from(payments)
				.where(eq(payments.organizationId, ORG_A_ID));
			const linkRows = await tx
				.select()
				.from(migrationEntityLinks)
				.where(eq(migrationEntityLinks.organizationId, ORG_A_ID));
			const recRows = await tx
				.select()
				.from(migrationReconciliations)
				.where(eq(migrationReconciliations.organizationId, ORG_A_ID));
			return { patRows, payRows, linkRows, recRows };
		});

		assert.ok(dbCheck.patRows.length >= 2);
		assert.ok(dbCheck.payRows.length >= 2);
		const totalPaidKopecks = dbCheck.payRows.reduce(
			(sum, p) => sum + BigInt(p.amountKopecks),
			0n,
		);
		assert.equal(totalPaidKopecks, 400025n);
		assert.ok(
			dbCheck.linkRows.some(
				(l) => Boolean(l.lastSyncedHash) && Boolean(l.lastSyncedAt),
			),
			"migration_entity_links должен фиксировать lastSyncedHash и lastSyncedAt",
		);
		assert.ok(
			dbCheck.recRows.some(
				(r) => r.balanced === true && r.sourceMoneyTotalKopecks === 400025n,
			),
			"Сверка должна сходиться до копейки с BigInt sourceMoneyTotalKopecks = 400025",
		);

		const watermark = await getDeltaWatermark(
			ORG_A_ID,
			`bundle:${bundleId}`,
			"clinic_export.zip#02_payments.csv",
		);
		assert.ok(watermark);
		assert.equal(watermark.syncedRowCount, 2);

		// Обратный откат пакета: платежи удаляются ДО пациентов
		const rollbackRes = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${bundleId}/rollback`,
			headers: staffHeaders(adminAToken, { "idempotency-key": randomUUID() }),
			payload: { confirm: true },
		});
		assert.equal(rollbackRes.statusCode, 200, rollbackRes.body);
		const rbBody = parseJsonObject(rollbackRes.body);
		assert.equal(rbBody.status, "rolled_back");
		assert.equal((rbBody.rolledBackRunIds as string[]).length, 2);

		const afterRollback = await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const payLeft = await tx
				.select()
				.from(payments)
				.where(eq(payments.organizationId, ORG_A_ID));
			const patLeft = await tx
				.select()
				.from(patients)
				.where(eq(patients.organizationId, ORG_A_ID));
			return { payLeft, patLeft };
		});
		assert.equal(afterRollback.payLeft.length, 0);
		assert.equal(afterRollback.patLeft.length, 0);
	});

	test("4. D-16 Delta Cutover: неизменённый rawHash пропускается (skip_unchanged), изменённый обновляется (update), новый создаётся (insert)", async () => {
		const initialBundle = await createMigrationBundle({
			organizationId: ORG_A_ID,
			startedByUserId: ADMIN_A_ID,
			title: "Delta Base Bundle",
			connectorKind: "file_bundle",
			detectedVendorCode: "ident",
			syncMode: "initial",
		});

		const baseCsv = [
			"external_id;ФИО;Телефон;Дата рождения",
			"d-1;Волков Денис Олегович;+79997770101;1990-01-10",
			"d-2;Морозова Ольга Игоревна;+79997770102;1985-04-20",
		].join("\n");

		const up1 = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${initialBundle.id}/upload`,
			headers: staffHeaders(adminAToken, {
				"content-type": "application/octet-stream",
				"x-migration-file-name": encodeURIComponent("delta_patients_v1.csv"),
				"idempotency-key": randomUUID(),
			}),
			payload: Buffer.from(baseCsv, "utf8"),
		});
		assert.equal(up1.statusCode, 201, up1.body);

		const run1Res = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${initialBundle.id}/execute`,
			headers: staffHeaders(adminAToken, { "idempotency-key": randomUUID() }),
			payload: { dryRun: false },
		});
		assert.equal(run1Res.statusCode, 200, run1Res.body);

		const initialLinks = await withTenantReadCtx(ORG_A_ID, async (tx) =>
			tx
				.select()
				.from(migrationEntityLinks)
				.where(
					and(
						eq(migrationEntityLinks.organizationId, ORG_A_ID),
						eq(migrationEntityLinks.sourceSystem, "ident"),
					),
				),
		);
		const d1Link = initialLinks.find((l) => l.sourceEntityId === "id:d-1");
		const d2Link = initialLinks.find((l) => l.sourceEntityId === "id:d-2");
		assert.ok(d1Link?.lastSyncedHash);
		assert.ok(d2Link?.lastSyncedHash);

		// Проверяем классификацию delta diff до загрузки
		const decisions = await evaluateDeltaDecisions({
			organizationId: ORG_A_ID,
			sourceSystem: "ident",
			entityKind: "patient",
			items: [
				{ sourceEntityId: "id:d-1", rawHash: d1Link.lastSyncedHash },
				{ sourceEntityId: "id:d-2", rawHash: "changed-hash-v2" },
				{ sourceEntityId: "id:d-3", rawHash: "brand-new-hash" },
			],
		});
		assert.deepEqual(
			decisions.map((d) => d.decision),
			["skip_unchanged", "update", "insert"],
		);

		// Запускаем реальный delta_cutover пакет: d-1 без изменений, d-2 с новым телефоном, d-3 новый пациент
		const deltaBundle = await createMigrationBundle({
			organizationId: ORG_A_ID,
			startedByUserId: ADMIN_A_ID,
			title: "Delta Weekend Cutover",
			connectorKind: "file_bundle",
			detectedVendorCode: "ident",
			syncMode: "delta_cutover",
			parentBundleId: initialBundle.id,
		});

		const deltaCsv = [
			"external_id;ФИО;Телефон;Дата рождения",
			"d-1;Волков Денис Олегович;+79997770101;1990-01-10",
			"d-2;Морозова Ольга Игоревна;+79997779999;1985-04-20",
			"d-3;Новиков Сергей Иванович;+79997770103;1995-11-05",
		].join("\n");

		const up2 = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${deltaBundle.id}/upload`,
			headers: staffHeaders(adminAToken, {
				"content-type": "application/octet-stream",
				"x-migration-file-name": encodeURIComponent("delta_patients_v2.csv"),
				"idempotency-key": randomUUID(),
			}),
			payload: Buffer.from(deltaCsv, "utf8"),
		});
		assert.equal(up2.statusCode, 201, up2.body);

		const deltaExecRes = await app.inject({
			method: "POST",
			url: `/api/migration/bundles/${deltaBundle.id}/execute`,
			headers: staffHeaders(adminAToken, { "idempotency-key": randomUUID() }),
			payload: { dryRun: false, syncMode: "delta_cutover" },
		});
		assert.equal(deltaExecRes.statusCode, 200, deltaExecRes.body);
		const deltaBody = parseJsonObject(deltaExecRes.body);
		const deltaRunId = (deltaBody.executedRunIds as string[])[0] ?? "";

		const afterDelta = await withTenantReadCtx(ORG_A_ID, async (tx) => {
			const allPatients = await tx
				.select()
				.from(patients)
				.where(eq(patients.organizationId, ORG_A_ID));
			const runRow = (
				await tx
					.select()
					.from(migrationRuns)
					.where(eq(migrationRuns.id, deltaRunId))
			)[0];
			const linksAfter = await tx
				.select()
				.from(migrationEntityLinks)
				.where(
					and(
						eq(migrationEntityLinks.organizationId, ORG_A_ID),
						eq(migrationEntityLinks.sourceSystem, "ident"),
					),
				);
			return { allPatients, runRow, linksAfter };
		});

		// Всего 3 пациента (без дублей!), d-1 не перезаписан старым прогоном, d-2 обновлён, d-3 создан
		assert.equal(afterDelta.allPatients.length, 3);
		assert.equal(afterDelta.runRow?.syncMode, "delta_cutover");
		assert.equal(afterDelta.runRow?.loadedRows, 1);
		assert.equal(afterDelta.runRow?.updatedRows, 1);
		assert.equal(afterDelta.runRow?.duplicateRows, 1);

		const d2Patient = afterDelta.allPatients.find((p) =>
			p.fullName.includes("Морозова"),
		);
		assert.equal(d2Patient?.phone, "+79997779999");

		const d1After = afterDelta.linksAfter.find(
			(l) => l.sourceEntityId === "id:d-1",
		);
		const d2After = afterDelta.linksAfter.find(
			(l) => l.sourceEntityId === "id:d-2",
		);
		assert.notEqual(d1After?.lastUpdatedByRunId, deltaRunId);
		assert.equal(d2After?.lastUpdatedByRunId, deltaRunId);
	});

	test("5. RouteFactories RBAC, Cross-Tenant 404 и .strict() 400 на новых и переведённых маршрутах migration*", async () => {
		const unauthBundles = await app.inject({
			method: "GET",
			url: "/api/migration/bundles",
		});
		assert.equal(unauthBundles.statusCode, 401);

		const unauthRuns = await app.inject({
			method: "GET",
			url: "/api/migration/runs",
		});
		assert.equal(unauthRuns.statusCode, 401);

		const unauthWorker = await app.inject({
			method: "GET",
			url: "/api/migration/worker/status",
		});
		assert.equal(unauthWorker.statusCode, 401);

		const assistantCreate = await app.inject({
			method: "POST",
			url: "/api/migration/bundles",
			headers: staffHeaders(assistantAToken, { "idempotency-key": randomUUID() }),
			payload: { title: "Запрещено ассистенту", connectorKind: "file_bundle" },
		});
		assert.equal(assistantCreate.statusCode, 403);

		const assistantWatermarks = await app.inject({
			method: "GET",
			url: "/api/migration/watermarks",
			headers: staffHeaders(assistantAToken),
		});
		assert.equal(assistantWatermarks.statusCode, 403);

		const strictReject = await app.inject({
			method: "POST",
			url: "/api/migration/bundles",
			headers: staffHeaders(adminAToken, { "idempotency-key": randomUUID() }),
			payload: {
				title: "Лишнее поле",
				connectorKind: "file_bundle",
				__extraSmuggledField: "x",
			},
		});
		assert.equal(strictReject.statusCode, 400);

		const createRes = await app.inject({
			method: "POST",
			url: "/api/migration/bundles",
			headers: staffHeaders(adminAToken, { "idempotency-key": randomUUID() }),
			payload: { title: "Tenant Isolation Check", connectorKind: "file_bundle" },
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const createdBundleId = (
			parseJsonObject(createRes.body).bundle as { id: string }
		).id;

		const crossTenantGet = await app.inject({
			method: "GET",
			url: `/api/migration/bundles/${createdBundleId}`,
			headers: staffHeaders(adminBToken),
		});
		assert.equal(crossTenantGet.statusCode, 404);
	});
});
