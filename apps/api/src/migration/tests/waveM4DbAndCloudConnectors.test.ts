import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import type { UniversalRowChunk } from "@dental/shared";
import {
	assertReadOnlySql,
	DentalProApiConnector,
	EMPTY_1C_GUID,
	FirebirdReadOnlyConnector,
	MissingDriverPackageError,
	MsSqlReadOnlyConnector,
	MysqlReadOnlyConnector,
	OData1cReadOnlyConnector,
	PostgresReadOnlyConnector,
	ReadOnlySqlViolationError,
	RenovatioApiConnector,
	RenovatioApiError,
	SqnsApiConnector,
	StomxApiConnector,
	TokenBucketRateLimiter,
	YclientsAltegioConnector,
	readPullCursor,
	streamCachedNdjsonBatches,
} from "../connectors/index.js";
import { sql } from "drizzle-orm";
import { withSuperuserBypass } from "../../db/rls.js";

async function collectAllRows(
	gen: AsyncGenerator<UniversalRowChunk, void, void>,
): Promise<Array<Record<string, string | null>>> {
	const out: Array<Record<string, string | null>> = [];
	for await (const chunk of gen) {
		assert.ok(chunk.rows.length <= 250, "Chunk size must never exceed 250");
		out.push(...chunk.rows);
	}
	return out;
}

async function withEphemeralHttpServer(
	handler: (
		req: http.IncomingMessage,
		bodyText: string,
		res: http.ServerResponse,
	) => void,
	fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
	const server = http.createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => chunks.push(chunk));
		req.on("end", () => {
			handler(req, Buffer.concat(chunks).toString("utf8"), res);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const addr = server.address();
	const port = typeof addr === "object" && addr ? addr.port : 0;
	try {
		await fn(`http://127.0.0.1:${port}`);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
}

describe("Wave M4 — Read-Only DB, 1C OData & Crash-Resumable Cloud API Connectors", () => {
	let tmpDir = "";

	before(async () => {
		tmpDir = await mkdtemp(path.join(tmpdir(), "dente-m4-api-"));
	});

	after(async () => {
		if (tmpDir) {
			await rm(tmpDir, { recursive: true, force: true });
		}
	});

	test("1) SQL Read-Only Guard blocks mutations/DDL/stacked statements and MissingDriverPackageError fires cleanly", async () => {
		for (const forbidden of [
			"INSERT INTO Patients (id) VALUES (1)",
			"UPDATE Patients SET name = 'x'",
			"DELETE FROM Patients",
			"DROP TABLE Patients",
			"ALTER TABLE Patients ADD x INT",
			"EXEC sp_who",
			"SELECT * FROM Patients; DROP TABLE Patients;",
		]) {
			assert.throws(
				() => assertReadOnlySql(forbidden),
				ReadOnlySqlViolationError,
			);
		}

		assert.equal(
			assertReadOnlySql("  SELECT id, name FROM dbo.Patients ORDER BY id ASC  "),
			"SELECT id, name FROM dbo.Patients ORDER BY id ASC",
		);

		const mssql = new MsSqlReadOnlyConnector({
			server: "127.0.0.1",
			database: "IDENT",
			requestTimeoutMs: 500,
		});
		const mssqlProbe = await mssql.probe();
		assert.equal(mssqlProbe.ok, false);
		assert.ok((mssqlProbe.warnings[0] ?? "").length > 0);

		const fb = new FirebirdReadOnlyConnector({
			database: "C:\\Infodent\\BASE.FDB",
		});
		const fbProbe = await fb.probe();
		assert.equal(fbProbe.ok, false);
		assert.ok((fbProbe.warnings[0] ?? "").length > 0);

		const mysql = new MysqlReadOnlyConnector({
			database: "dentalpro",
			user: "ro_user",
			connectTimeoutMs: 500,
		});
		const mysqlProbe = await mysql.probe();
		assert.equal(mysqlProbe.ok, false);
		assert.ok((mysqlProbe.warnings[0] ?? "").length > 0);

		// Verify MissingDriverPackageError surfaces when an optional driver loader rejects
		const missingMssql = new MsSqlReadOnlyConnector({
			server: "127.0.0.1",
			database: "IDENT",
			driverLoader: () => {
				throw new MissingDriverPackageError("tedious");
			},
		});
		const missingMssqlProbe = await missingMssql.probe();
		assert.equal(missingMssqlProbe.ok, false);
		assert.match(missingMssqlProbe.warnings[0] ?? "", /tedious/);

		const err = new MissingDriverPackageError("tedious");
		assert.equal(err.code, "MISSING_DRIVER_PACKAGE");
	});

	test("2) PostgresReadOnlyConnector runs real READ ONLY probe + keyset streaming against live PG18", async () => {
		const schemaName = `m4_ro_probe_${Date.now()}`;
		const dbUrl =
			process.env.DATABASE_URL ??
			"postgres://postgres:postgres@127.0.0.1:5432/dental_crm";

		await withSuperuserBypass(async (tx) => {
			await tx.execute(sql.raw(`CREATE SCHEMA "${schemaName}"`));
			await tx.execute(
				sql.raw(
					`CREATE TABLE "${schemaName}".legacy_patients (id INT PRIMARY KEY, fio TEXT NOT NULL, updated_at TEXT)`,
				),
			);
			await tx.execute(
				sql.raw(
					`CREATE TABLE "${schemaName}".legacy_payments (id INT PRIMARY KEY, patient_id INT REFERENCES "${schemaName}".legacy_patients(id), amount_kopecks BIGINT)`,
				),
			);
			await tx.execute(
				sql.raw(
					`INSERT INTO "${schemaName}".legacy_patients (id, fio, updated_at) VALUES (1, 'Смирнова Е.В.', '2026-01-10'), (2, 'Иванов П.С.', '2026-01-11'), (3, 'Козлов А.И.', '2026-01-12')`,
				),
			);
		});

		try {
			const parsedUrl = new URL(dbUrl);
			const connector = new PostgresReadOnlyConnector({
				host: parsedUrl.hostname,
				port: Number(parsedUrl.port || 5432),
				database: parsedUrl.pathname.replace(/^\//, "") || "dental_crm",
				user: decodeURIComponent(parsedUrl.username || "postgres"),
				password: decodeURIComponent(parsedUrl.password || ""),
				schemaFilter: [schemaName],
			});

			const probeRes = await connector.probe();
			assert.equal(probeRes.ok, true, probeRes.warnings.join("; "));
			assert.equal(probeRes.tables.length, 2);
			assert.equal(probeRes.foreignKeys.length, 1);
			assert.equal(
				probeRes.foreignKeys[0]?.fromTable,
				`${schemaName}.legacy_payments`,
			);
			assert.equal(
				probeRes.foreignKeys[0]?.toTable,
				`${schemaName}.legacy_patients`,
			);

			const rows = await collectAllRows(
				connector.streamTable({
					sourceKey: `${schemaName}.legacy_patients`,
					batchSize: 2,
					signal: new AbortController().signal,
				}),
			);
			assert.equal(rows.length, 3);
			assert.equal(rows[0]?.fio, "Смирнова Е.В.");
			assert.equal(rows[2]?.id, "3");

			// Delta sinceId
			const deltaRows = await collectAllRows(
				connector.streamTable({
					sourceKey: `${schemaName}.legacy_patients`,
					batchSize: 2,
					sinceId: "2",
					signal: new AbortController().signal,
				}),
			);
			assert.equal(deltaRows.length, 1);
			assert.equal(deltaRows[0]?.fio, "Козлов А.И.");

			await connector.close();
		} finally {
			await withSuperuserBypass(async (tx) => {
				await tx.execute(sql.raw(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`));
			});
		}
	});

	test("3) MS SQL (IDENT), Firebird (Infodent WIN1251) & MySQL (DentalPRO) connectors introspect catalogs and stream keyset", async () => {
		const mssqlQueries: string[] = [];
		const mssql = new MsSqlReadOnlyConnector({
			server: "127.0.0.1",
			database: "IDENT",
			executorFactory: async () => ({
				query: async (sqlText, params) => {
					assertReadOnlySql(sqlText);
					mssqlQueries.push(sqlText);
					if (sqlText.includes("@@VERSION")) {
						return [{ server_version: "Microsoft SQL Server 2022" }];
					}
					if (sqlText.includes("INFORMATION_SCHEMA.TABLES")) {
						return [
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Persons" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Orders" },
						];
					}
					if (sqlText.includes("INFORMATION_SCHEMA.COLUMNS")) {
						return [
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Persons", COLUMN_NAME: "ID", DATA_TYPE: "int", IS_NULLABLE: "NO" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Persons", COLUMN_NAME: "FullName", DATA_TYPE: "nvarchar", IS_NULLABLE: "NO" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Orders", COLUMN_NAME: "ID", DATA_TYPE: "int", IS_NULLABLE: "NO" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Orders", COLUMN_NAME: "PersonID", DATA_TYPE: "int", IS_NULLABLE: "NO" },
						];
					}
					if (sqlText.includes("TABLE_CONSTRAINTS")) {
						return [
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Persons", COLUMN_NAME: "ID" },
							{ TABLE_SCHEMA: "dbo", TABLE_NAME: "Orders", COLUMN_NAME: "ID" },
						];
					}
					if (sqlText.includes("sys.foreign_keys")) {
						return [
							{
								from_schema: "dbo",
								from_table: "Orders",
								from_column: "PersonID",
								to_schema: "dbo",
								to_table: "Persons",
								to_column: "ID",
							},
						];
					}
					const cursor = params?.find((p) => p.name === "cursorVal")?.value;
					if (cursor === undefined) {
						return [
							{ ID: 1, FullName: "Петров П.П." },
							{ ID: 2, FullName: "Сидоров А.А." },
						];
					}
					return [{ ID: 3, FullName: "Орлова М.И." }];
				},
				close: async () => {},
			}),
		});

		const mssqlProbe = await mssql.probe();
		assert.equal(mssqlProbe.ok, true);
		assert.equal(mssqlProbe.vendorHint, "ident");
		assert.equal(mssqlProbe.foreignKeys.length, 1);
		const mssqlRows = await collectAllRows(
			mssql.streamTable({
				sourceKey: "dbo.Persons",
				batchSize: 2,
				signal: new AbortController().signal,
			}),
		);
		assert.equal(mssqlRows.length, 3);
		assert.equal(mssqlRows[2]?.FullName, "Орлова М.И.");

		const fb = new FirebirdReadOnlyConnector({
			database: "C:\\Infodent\\CLINIC.FDB",
			charset: "WIN1251",
			executorFactory: async () => ({
				query: async (sqlText) => {
					assertReadOnlySql(sqlText);
					if (sqlText.includes("FROM RDB$RELATIONS")) {
						return [{ RELATION_NAME: "CLIENTS" }, { RELATION_NAME: "TREAT" }];
					}
					if (sqlText.includes("FROM RDB$RELATION_FIELDS")) {
						return [
							{ RELATION_NAME: "CLIENTS", FIELD_NAME: "PCODE", NULL_FLAG: 1, FIELD_TYPE: 8 },
							{ RELATION_NAME: "CLIENTS", FIELD_NAME: "FAM", NULL_FLAG: 0, FIELD_TYPE: 37 },
						];
					}
					if (sqlText.includes("PRIMARY KEY")) {
						return [{ RELATION_NAME: "CLIENTS", FIELD_NAME: "PCODE" }];
					}
					if (sqlText.includes("RDB$REF_CONSTRAINTS")) {
						return [{ FROM_TABLE: "TREAT", FROM_COLUMN: "PCODE", TO_TABLE: "CLIENTS", TO_COLUMN: "PCODE" }];
					}
					return [{ PCODE: 101, FAM: "Волкова" }];
				},
				close: async () => {},
			}),
		});
		const fbProbe = await fb.probe();
		assert.equal(fbProbe.ok, true);
		assert.equal(fbProbe.vendorHint, "infodent");
		assert.equal(fbProbe.tables[0]?.detectedEncoding, "WIN1251");
		const fbRows = await collectAllRows(
			fb.streamTable({
				sourceKey: "CLIENTS",
				batchSize: 50,
				signal: new AbortController().signal,
			}),
		);
		assert.equal(fbRows[0]?.FAM, "Волкова");

		const mysql = new MysqlReadOnlyConnector({
			database: "dentalpro",
			user: "ro",
			executorFactory: async () => ({
				query: async (sqlText) => {
					assertReadOnlySql(sqlText);
					if (sqlText.includes("VERSION()")) return [{ server_version: "8.0.36" }];
					if (sqlText.includes("information_schema.TABLES")) {
						return [{ TABLE_SCHEMA: "dentalpro", TABLE_NAME: "simpleplan", TABLE_ROWS: 1 }];
					}
					if (sqlText.includes("information_schema.COLUMNS")) {
						return [
							{ TABLE_NAME: "simpleplan", COLUMN_NAME: "id", DATA_TYPE: "int", IS_NULLABLE: "NO", COLUMN_KEY: "PRI" },
							{ TABLE_NAME: "simpleplan", COLUMN_NAME: "title", DATA_TYPE: "varchar", IS_NULLABLE: "YES", COLUMN_KEY: "" },
						];
					}
					if (sqlText.includes("KEY_COLUMN_USAGE")) return [];
					return [{ id: 7, title: "Имплантация" }];
				},
				close: async () => {},
			}),
		});
		const mysqlProbe = await mysql.probe();
		assert.equal(mysqlProbe.ok, true);
		assert.equal(mysqlProbe.vendorHint, "dentalpro");
		const mysqlRows = await collectAllRows(
			mysql.streamTable({
				sourceKey: "dentalpro.simpleplan",
				batchSize: 10,
				signal: new AbortController().signal,
			}),
		);
		assert.equal(mysqlRows[0]?.title, "Имплантация");
	});

	test("4) OData1cReadOnlyConnector parses $metadata, enforces DeletionMark eq false & maps zero GUID to null", async () => {
		const seenUrls: string[] = [];
		await withEphemeralHttpServer(
			(req, _body, res) => {
				seenUrls.push(req.url ?? "");
				if (req.url === "/odata/standard.odata/$metadata") {
					res.writeHead(200, { "content-type": "application/xml" });
					res.end(`<?xml version="1.0" encoding="utf-8"?>
						<edmx:Edmx xmlns:edmx="http://schemas.microsoft.com/ado/2007/06/edmx">
							<Schema Namespace="StandardODATA">
								<EntityType Name="Catalog_Пациенты">
									<Key><PropertyRef Name="Ref_Key" /></Key>
									<Property Name="Ref_Key" Type="Edm.Guid" Nullable="false" />
									<Property Name="Description" Type="Edm.String" />
									<Property Name="DeletionMark" Type="Edm.Boolean" />
									<Property Name="Parent_Key" Type="Edm.Guid" />
									<NavigationProperty Name="Parent" ToRole="Catalog_Пациенты" />
								</EntityType>
							</Schema>
						</edmx:Edmx>`);
					return;
				}
				if (req.url?.startsWith("/odata/standard.odata/Catalog_")) {
					res.writeHead(200, { "content-type": "application/json" });
					res.end(
						JSON.stringify({
							value: [
								{
									Ref_Key: "11111111-1111-1111-1111-111111111111",
									Description: "Кузнецова Ольга",
									DeletionMark: false,
									Parent_Key: EMPTY_1C_GUID,
								},
							],
						}),
					);
					return;
				}
				res.writeHead(404);
				res.end();
			},
			async (baseUrl) => {
				const odata = new OData1cReadOnlyConnector({
					baseUrl,
					username: "1c_ro",
					password: "secret",
					sleepFn: async () => {},
				});
				const probe = await odata.probe();
				assert.equal(probe.ok, true);
				assert.equal(probe.vendorHint, "onec");
				assert.equal(probe.tables.length, 1);

				const rows = await collectAllRows(
					odata.streamTable({
						sourceKey: "Catalog_Пациенты",
						batchSize: 50,
						signal: new AbortController().signal,
					}),
				);
				assert.equal(rows.length, 1);
				assert.equal(rows[0]?.Description, "Кузнецова Ольга");
				assert.equal(
					rows[0]?.Parent_Key,
					null,
					"1C zero GUID 00000000-0000-0000-0000-000000000000 must become null",
				);
				const dataUrl = seenUrls.find((u) => u.includes("Catalog_"));
				assert.ok(dataUrl);
				const parsedUrl = new URL(dataUrl, "http://127.0.0.1");
				assert.equal(
					parsedUrl.searchParams.get("$filter"),
					"DeletionMark eq false",
				);
			},
		);
	});

	test("5) Cloud API Pull supports crash-resume via cursor.json + NDJSON cache, 429 retry, and Renovatio error:1", async () => {
		const bundleDir = path.join(tmpDir, "cloud-resume-bundle");
		let page1Calls = 0;
		let page2Calls = 0;
		let page3Calls = 0;
		let page2Attempt = 0;

		await withEphemeralHttpServer(
			(req, _body, res) => {
				const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
				if (parsed.pathname === "/api/v1/clients/77") {
					const page = Number(parsed.searchParams.get("page") || "1");
					if (page === 1) {
						page1Calls += 1;
						res.writeHead(200, { "content-type": "application/json" });
						res.end(
							JSON.stringify({
								success: true,
								data: [
									{ id: 1, name: "Алина" },
									{ id: 2, name: "Борис" },
								],
								meta: { total_count: 5 },
							}),
						);
						return;
					}
					if (page === 2) {
						page2Attempt += 1;
						if (page2Attempt === 1) {
							res.writeHead(429, { "retry-after": "0" });
							res.end(JSON.stringify({ error: "rate_limited" }));
							return;
						}
						page2Calls += 1;
						res.writeHead(200, { "content-type": "application/json" });
						res.end(
							JSON.stringify({
								success: true,
								data: [
									{ id: 3, name: "Виктор" },
									{ id: 4, name: "Галина" },
								],
								meta: { total_count: 5 },
							}),
						);
						return;
					}
					if (page === 3) {
						page3Calls += 1;
						if (page3Calls === 1) {
							res.writeHead(500, { "content-type": "application/json" });
							res.end(JSON.stringify({ error: "transient_crash" }));
							return;
						}
						res.writeHead(200, { "content-type": "application/json" });
						res.end(
							JSON.stringify({
								success: true,
								data: [{ id: 5, name: "Дарья" }],
								meta: { total_count: 5 },
							}),
						);
						return;
					}
				}
				res.writeHead(404);
				res.end();
			},
			async (baseUrl) => {
				const yc = new YclientsAltegioConnector({
					platform: "yclients",
					companyId: "77",
					partnerToken: "p-secret",
					userToken: "u-secret",
					baseUrl: `${baseUrl}/api/v1`,
					bundleDir,
					rateLimitPerSec: 20, // connector clamps internally to <= 4
					sleepFn: async () => {},
				});

				// First run crashes on page 3 after writing pages 1 & 2 to NDJSON + cursor.json
				await assert.rejects(
					() =>
						collectAllRows(
							yc.streamTable({
								sourceKey: "clients",
								batchSize: 2,
								signal: new AbortController().signal,
							}),
						),
					/HTTP 500/,
				);

				const midCursor = await readPullCursor(bundleDir, "clients");
				assert.ok(midCursor);
				assert.equal(midCursor.completed, false);
				assert.equal(midCursor.nextPage, 3);
				assert.equal(midCursor.fetchedRows, 4);

				// Second run resumes strictly from page 3 without re-fetching pages 1 & 2
				const resumedRows = await collectAllRows(
					yc.streamTable({
						sourceKey: "clients",
						batchSize: 2,
						signal: new AbortController().signal,
					}),
				);
				assert.equal(resumedRows.length, 5);
				assert.equal(page1Calls, 1, "Page 1 must NOT be re-fetched on resume");
				assert.equal(page2Calls, 1, "Page 2 must NOT be re-fetched on resume");
				assert.equal(page3Calls, 2);

				const doneCursor = await readPullCursor(bundleDir, "clients");
				assert.equal(doneCursor?.completed, true);
				assert.equal(doneCursor?.fetchedRows, 5);

				const cachedRows = await collectAllRows(
					streamCachedNdjsonBatches({
						bundleDir,
						entity: "clients",
						batchSize: 2,
						signal: new AbortController().signal,
					}),
				);
				assert.deepEqual(
					cachedRows.map((r) => r.id),
					["1", "2", "3", "4", "5"],
				);
			},
		);

		// Renovatio 200 OK { error: 1 } & DentalPRO / StomX / SQNS contract checks
		await withEphemeralHttpServer(
			(req, bodyText, res) => {
				if (req.url === "/api/public/getPatients") {
					assert.equal(req.method, "POST");
					if (bodyText.includes("bad_key")) {
						res.writeHead(200, { "content-type": "application/json" });
						res.end(JSON.stringify({ error: 1, data: { desc: "Invalid API key" } }));
						return;
					}
					res.writeHead(200, { "content-type": "application/json" });
					res.end(
						JSON.stringify({
							error: 0,
							data: [{ patient_id: 11, last_name: "Романов" }],
							has_more: false,
						}),
					);
					return;
				}
				if (req.url?.startsWith("/api/mobile/schedule")) {
					res.writeHead(200, { "content-type": "application/json" });
					res.end(
						JSON.stringify({
							data: [
								{ id: 1, type: "service", comment: "Обед" },
								{ id: 2, type: "record", patient_id: 99 },
							],
							meta: { hasMore: false },
						}),
					);
					return;
				}
				if (req.url?.startsWith("/api/cash/operation-list")) {
					res.writeHead(200, { "content-type": "application/json" });
					res.end(
						JSON.stringify({
							data: [
								{ id: 10, account_name: "Основная касса", operation_type: "payment", amount: 5000 },
								{ id: 11, account_name: "Касса расходов", operation_type: "incassation", amount: 5000 },
							],
							meta: { current_page: 1, last_page: 1 },
						}),
					);
					return;
				}
				if (req.url?.startsWith("/api/v2/client")) {
					assert.ok(
						!req.url.startsWith("/api/v2/clients"),
						"SQNS API v2 client endpoint must be singular /api/v2/client",
					);
					res.writeHead(200, { "content-type": "application/json" });
					res.end(
						JSON.stringify({
							data: [{ id: 501, firstname: "Елена", lastname: "Тестова" }],
							_meta: { currentPage: 1, pageCount: 1 },
						}),
					);
					return;
				}
				res.writeHead(404);
				res.end();
			},
			async (baseUrl) => {
				const badRenovatio = new RenovatioApiConnector({
					baseUrl,
					apiKey: "bad_key",
					bundleDir: path.join(tmpDir, "ren-bad"),
					sleepFn: async () => {},
				});
				const badProbe = await badRenovatio.probe();
				assert.equal(badProbe.ok, false);
				assert.match(badProbe.warnings[0] ?? "", /Invalid API key/);

				await assert.rejects(
					() =>
						collectAllRows(
							badRenovatio.streamTable({
								sourceKey: "patients",
								batchSize: 50,
								signal: new AbortController().signal,
							}),
						),
					RenovatioApiError,
				);

				const goodRenovatio = new RenovatioApiConnector({
					baseUrl,
					apiKey: "valid_key",
					bundleDir: path.join(tmpDir, "ren-good"),
					sleepFn: async () => {},
				});
				const renRows = await collectAllRows(
					goodRenovatio.streamTable({
						sourceKey: "patients",
						batchSize: 50,
						signal: new AbortController().signal,
					}),
				);
				assert.equal(renRows[0]?.last_name, "Романов");

				const dp = new DentalProApiConnector({
					baseUrl,
					apiToken: "dp-tok",
					bundleDir: path.join(tmpDir, "dp"),
					sleepFn: async () => {},
				});
				const dpRows = await collectAllRows(
					dp.streamTable({
						sourceKey: "schedule",
						batchSize: 50,
						signal: new AbortController().signal,
					}),
				);
				assert.equal(dpRows[0]?.isServiceBlock, "true");
				assert.equal(dpRows[1]?.isServiceBlock, "false");

				const stomx = new StomxApiConnector({
					baseUrl,
					apiToken: "stx-tok",
					bundleDir: path.join(tmpDir, "stomx"),
					sleepFn: async () => {},
				});
				const stomxRows = await collectAllRows(
					stomx.streamTable({
						sourceKey: "cash_operations",
						batchSize: 50,
						signal: new AbortController().signal,
					}),
				);
				assert.equal(stomxRows[0]?.isInternalTransfer, "false");
				assert.equal(stomxRows[1]?.isInternalTransfer, "true");

				const sqns = new SqnsApiConnector({
					baseUrl,
					apiKey: "sqns-tok",
					bundleDir: path.join(tmpDir, "sqns"),
					sleepFn: async () => {},
				});
				const sqnsRows = await collectAllRows(
					sqns.streamTable({
						sourceKey: "clients",
						batchSize: 200, // internally capped to perPage <= 100
						signal: new AbortController().signal,
					}),
				);
				assert.equal(sqnsRows[0]?.firstname, "Елена");
			},
		);

		// TokenBucketRateLimiter respects capacity and abort
		const sleeps: number[] = [];
		let fakeTime = 1000;
		const limiter = new TokenBucketRateLimiter({
			capacity: 2,
			refillPerSecond: 2,
			nowFn: () => fakeTime,
			sleepFn: async (ms) => {
				sleeps.push(ms);
				fakeTime += ms;
			},
		});
		await limiter.acquire();
		await limiter.acquire();
		await limiter.acquire();
		assert.ok(sleeps.length >= 1, "3rd acquire beyond capacity=2 must wait");
	});
});
