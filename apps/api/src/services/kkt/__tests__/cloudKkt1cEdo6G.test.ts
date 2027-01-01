/**
 * cloudKkt1cEdo6G.test.ts — 6G Verification Suite for H-25 (W51):
 * - Tier-2 RF Cloud KKT Providers (CloudKassir, Komtet Kassa, ModulKassa, LifePay)
 *   with Hamilton-Hare FFD 1.2 mixed VAT allocation (Art. 149 + USN 5%/7%),
 *   real local `http.createServer` stub, zero PG TX open during HTTP, webhook HMAC verification
 * - 1C:Accounting EnterpriseData 1.15+ XML exporter & validator (pure BigInt kopecks,
 *   Дт === Кт, anonymized & legal counterparties, imbalance 422, XXE 400)
 * - EDO Kontur.Diadoc & SBIS UPD 5.03 adapter + XXE-hardened parser (`edoDocumentsAdapter`
 *   & `edoUpdSaxParser` sliding chunk-boundary overlap)
 * - Fastify routes via `app.inject()` (fail-closed 401, Idempotency-Key 400, replay 200,
 *   forged webhook 401, valid webhook 200)
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { Readable } from "node:stream";
import { generateUuidV7 } from "@dental/shared";
import { drizzle } from "drizzle-orm/node-postgres";
import Fastify from "fastify";
import pg from "pg";
import type { TenantDb } from "../../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import { clinicEncryptedSecrets } from "../../../db/schema/settingsV2.js";
import { issueStaffSession } from "../../../security/staffSessionService.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../../../tests/support/fixtureOrganizations.js";
import { registerEnterpriseData1cRoutes } from "../../../routes/finance/enterpriseData1cRoutes.js";
import { registerCloudKktRoutes } from "../../../routes/fiscal/cloudKktRoutes.js";
import { registerEdoGatewayRoutes } from "../../../routes/supplyEdo/edoGatewayRoutes.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../../security/identity.js";
import { signToken } from "../../../utils/cryptoHelper.js";
import {
	DiadocEdoAdapter,
	EdoDocumentError,
	generateUpd503Xml,
	loadClinicEdoAdapterInTx,
	SbisEdoAdapter,
	validateAndParseInboundUpd503,
} from "../../edo/edoDocumentsAdapter.js";
import {
	EnterpriseData1cError,
	exportEnterpriseData1cInTx,
	generateEnterpriseData1cXml,
	parseAndValidateEnterpriseDataXml,
} from "../../finance/enterpriseData1cExporter.js";
import {
	parseEdoUpdXmlStream,
	SupplyEdoDomainError,
} from "../../supplyEdo/index.js";
import {
	CloudKassirAdapter,
	CloudKktConfigError,
	CloudKktGatewayError,
	CloudKktWebhookAuthError,
	type CloudKktTxRunner,
	computeCloudKassirHmacBase64,
	computeKomtetHmacMd5,
	dispatchCloudKktReceiptWithTxSplit,
	isPlainRecord,
	KomtetKassaAdapter,
	LifePayAdapter,
	loadClinicCloudKktContextInTx,
	mapVatRateToCloudKassirVat,
	mapVatRateToEvotorTax,
	mapVatRateToFermaVat,
	mapVatRateToKomtetVat,
	mapVatRateToLifePayTax,
	mapVatRateToModulKassaTag,
	mapVatRateToOrangeDataTax,
	EvotorCloudGatewayError,
	OfdRuFermaGatewayError,
	OrangeDataGatewayError,
	ModulKassaAdapter,
} from "../providers/index.js";
import {
	dispatchCloudOrMiddlewareReceipt,
	mapTag1199ToKkmServerTax,
} from "../cloudFiscalProviders.js";
import { FiscalReceiptFactory } from "../FiscalReceiptFactory.js";

const ORG_ID = "11111111-1111-7111-8111-111111111111";
const VISIT_ID = "22222222-2222-7222-8222-222222222222";
const PAYMENT_ID = "33333333-3333-7333-8333-333333333333";

interface RecordedHttpCall {
	readonly method: string;
	readonly url: string;
	readonly headers: http.IncomingHttpHeaders;
	readonly rawBody: string;
	readonly txDepthAtHttpArrival: number;
}

interface StubStore {
	activeTxDepth: number;
	fiscalReceiptQueue: Array<Record<string, unknown>>;
	clinicSettingsV2: Array<Record<string, unknown>>;
	organizations: Array<Record<string, unknown>>;
	clinics: Array<Record<string, unknown>>;
	payments: Array<Record<string, unknown>>;
	treatmentItems: Array<Record<string, unknown>>;
	doctorPayrollStatements: Array<Record<string, unknown>>;
	users: Array<Record<string, unknown>>;
	inventorySupplierInvoices: Array<Record<string, unknown>>;
	labSettlementActs: Array<Record<string, unknown>>;
	dentalLabPartners: Array<Record<string, unknown>>;
}

function snakeToCamel(col: string): string {
	return col.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
}

function readRowField(row: Record<string, unknown>, colName: string): unknown {
	if (colName in row) return row[colName];
	const camel = snakeToCamel(colName);
	if (camel in row) return row[camel];
	return null;
}

function extractQuotedColumns(fragment: string): string[] {
	const cols: string[] = [];
	const parts = fragment.split(",");
	for (const part of parts) {
		const quoted = [...part.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? "");
		const lastQuoted = quoted[quoted.length - 1];
		if (lastQuoted) {
			cols.push(lastQuoted);
		}
	}
	return cols;
}

function resolveRowsForTable(
	store: StubStore,
	tableName: string,
): Array<Record<string, unknown>> {
	switch (tableName) {
		case "fiscal_receipt_queue":
			return store.fiscalReceiptQueue;
		case "clinic_settings_v2":
			return store.clinicSettingsV2;
		case "organizations":
			return store.organizations;
		case "clinics":
			return store.clinics;
		case "payments":
			return store.payments;
		case "treatment_items":
			return store.treatmentItems;
		case "doctor_payroll_statements":
			return store.doctorPayrollStatements;
		case "users":
			return store.users;
		case "inventory_supplier_invoices":
			return store.inventorySupplierInvoices;
		case "lab_settlement_acts":
			return store.labSettlementActs;
		case "dental_lab_partners":
			return store.dentalLabPartners;
		default:
			return [];
	}
}

function createDrizzleTxHarness(store: StubStore): CloudKktTxRunner {
	const pool = new pg.Pool({
		connectionString: "postgres://stub:stub@127.0.0.1:1/stub",
	});

	const executeQuery = async (
		configOrText: unknown,
		argValues?: unknown,
	): Promise<{
		rows: unknown[];
		rowCount: number;
		command: string;
		oid: number;
		fields: Array<{ name: string }>;
	}> => {
		const text =
			typeof configOrText === "string"
				? configOrText
				: isPlainRecord(configOrText) && typeof configOrText.text === "string"
					? configOrText.text
					: "";
		const values = Array.isArray(argValues)
			? argValues
			: isPlainRecord(configOrText) && Array.isArray(configOrText.values)
				? configOrText.values
				: [];
		const rowMode =
			isPlainRecord(configOrText) && configOrText.rowMode === "array"
				? "array"
				: "object";

		const normalized = text.replace(/\s+/g, " ").trim();
		const lower = normalized.toLowerCase();

		if (lower.startsWith("insert into ")) {
			const tableMatch = /insert into\s+"([^"]+)"\s*\(([^)]+)\)/i.exec(normalized);
			const tableName = tableMatch?.[1] ?? "";
			const insertCols = extractQuotedColumns(tableMatch?.[2] ?? "");
			const valsMatch = /\bvalues\s*\(([^)]+)\)/i.exec(normalized);
			const valTokens = valsMatch
				? (valsMatch[1] ?? "").split(",").map((t) => t.trim())
				: [];
			const returningSplit = /\breturning\s+(.+)$/i.exec(normalized);
			const returningCols = returningSplit
				? extractQuotedColumns(returningSplit[1] ?? "")
				: [];

			const rowObj: Record<string, unknown> = {
				id: generateUuidV7(),
				createdAt: new Date("2026-06-15T10:00:00.000Z"),
				updatedAt: new Date("2026-06-15T10:00:00.000Z"),
				printedAt: null,
			};
			for (let idx = 0; idx < insertCols.length; idx += 1) {
				const col = insertCols[idx];
				const tok = valTokens[idx] ?? "";
				if (!col) continue;
				const phMatch = /^\$(\d+)$/.exec(tok);
				if (!phMatch) continue;
				const val = values[Number(phMatch[1]) - 1];
				rowObj[col] = val;
				rowObj[snakeToCamel(col)] = val;
			}
			const target = resolveRowsForTable(store, tableName);
			if (
				tableName === "fiscal_receipt_queue" &&
				/\bon conflict\b[\s\S]*\bdo nothing\b/i.test(normalized)
			) {
				const orgIdVal = readRowField(rowObj, "organization_id");
				const extReqVal = readRowField(rowObj, "external_request_id");
				if (
					extReqVal !== null &&
					extReqVal !== undefined &&
					target.some(
						(existing) =>
							readRowField(existing, "organization_id") === orgIdVal &&
							readRowField(existing, "external_request_id") === extReqVal,
					)
				) {
					return {
						rows: [],
						rowCount: 0,
						command: "INSERT",
						oid: 0,
						fields: returningCols.map((name) => ({ name })),
					};
				}
			}
			target.push(rowObj);

			const rows =
				returningCols.length > 0
					? [
							rowMode === "array"
								? returningCols.map((c) => readRowField(rowObj, c))
								: rowObj,
						]
					: [];

			return {
				rows,
				rowCount: 1,
				command: "INSERT",
				oid: 0,
				fields: returningCols.map((name) => ({ name })),
			};
		}

		if (lower.startsWith("update ")) {
			const tableMatch = /update\s+"([^"]+)"\s+set\s+(.+?)(?:\s+where\s+(.+))?$/i.exec(
				normalized,
			);
			const tableName = tableMatch?.[1] ?? "";
			const setClause = tableMatch?.[2] ?? "";
			const whereClause = tableMatch?.[3] ?? "";
			const target = resolveRowsForTable(store, tableName);

			const idWhereMatch = /"id"\s*=\s*\$(\d+)/i.exec(whereClause);
			const reqWhereMatch = /"external_request_id"\s*=\s*\$(\d+)/i.exec(whereClause);
			const filterId = idWhereMatch ? values[Number(idWhereMatch[1]) - 1] : undefined;
			const filterReq = reqWhereMatch ? values[Number(reqWhereMatch[1]) - 1] : undefined;

			let updatedCount = 0;
			const setAssigns = [...setClause.matchAll(/"([^"]+)"\s*=\s*\$(\d+)/g)];
			for (const row of target) {
				if (filterId !== undefined && readRowField(row, "id") !== filterId) {
					continue;
				}
				if (
					filterReq !== undefined &&
					readRowField(row, "external_request_id") !== filterReq
				) {
					continue;
				}
				for (const m of setAssigns) {
					const col = m[1];
					const valIdx = Number(m[2]) - 1;
					if (!col || valIdx < 0 || valIdx >= values.length) continue;
					row[col] = values[valIdx];
					row[snakeToCamel(col)] = values[valIdx];
				}
				updatedCount += 1;
			}

			return {
				rows: [],
				rowCount: updatedCount,
				command: "UPDATE",
				oid: 0,
				fields: [],
			};
		}

		if (lower.startsWith("select ")) {
			const fromIdx = lower.indexOf(" from ");
			const selectFragment = fromIdx > 7 ? normalized.slice(7, fromIdx) : "";
			const afterFrom = fromIdx >= 0 ? normalized.slice(fromIdx + 6) : "";
			const baseTableMatch = /^"([^"]+)"/.exec(afterFrom.trim());
			const tableName = baseTableMatch?.[1] ?? "";

			const joinMatches = [
				...afterFrom.matchAll(/(?:inner|left)\s+join\s+"([^"]+)"/gi),
			].map((m) => m[1] ?? "");

			const selectedPairs: Array<{ table: string | null; col: string }> = [];
			for (const part of selectFragment.split(",")) {
				const quoted = [...part.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? "");
				if (quoted.length >= 2) {
					selectedPairs.push({
						table: quoted[0] ?? null,
						col: quoted[quoted.length - 1] ?? "",
					});
				} else if (quoted.length === 1) {
					selectedPairs.push({ table: null, col: quoted[0] ?? "" });
				}
			}

			const baseRows = resolveRowsForTable(store, tableName);
			let matched = baseRows.filter((row) => {
				if (tableName === "fiscal_receipt_queue") {
					const extMatch = /"external_request_id"\s*=\s*\$(\d+)/i.exec(afterFrom);
					if (extMatch) {
						const expected = values[Number(extMatch[1]) - 1];
						if (readRowField(row, "external_request_id") !== expected) return false;
					}
				}
				if (tableName === "clinic_settings_v2") {
					const keyInMatch = /"setting_key"\s+in\s*\(([^)]+)\)/i.exec(afterFrom);
					if (keyInMatch) {
						const phIndices = [...(keyInMatch[1] ?? "").matchAll(/\$(\d+)/g)].map(
							(m) => Number(m[1]) - 1,
						);
						const allowedKeys = phIndices.map((idx) => values[idx]);
						const rowKey = readRowField(row, "setting_key");
						if (!allowedKeys.includes(rowKey)) return false;
					}
					const scopeInMatch = /"scope_id"\s+in\s*\(([^)]+)\)/i.exec(afterFrom);
					if (scopeInMatch) {
						const phIndices = [...(scopeInMatch[1] ?? "").matchAll(/\$(\d+)/g)].map(
							(m) => Number(m[1]) - 1,
						);
						const allowedScopes = phIndices.map((idx) => values[idx]);
						const rowScope = readRowField(row, "scope_id");
						if (!allowedScopes.includes(rowScope)) return false;
					}
				}
				return true;
			});

			const limitMatch = /\blimit\s+(?:\$(\d+)|(\d+))/i.exec(afterFrom);
			if (limitMatch) {
				const limitVal = limitMatch[1]
					? Number(values[Number(limitMatch[1]) - 1])
					: Number(limitMatch[2]);
				if (Number.isFinite(limitVal) && limitVal >= 0) {
					matched = matched.slice(0, limitVal);
				}
			}

			const outRows = matched.map((row) => {
				const joinedLookup = new Map<string, Record<string, unknown>>();
				joinedLookup.set(tableName, row);
				for (const jt of joinMatches) {
					const joinRows = resolveRowsForTable(store, jt);
					const found =
						joinRows.find((jr) => {
							if (jt === "users") {
								return jr.id === readRowField(row, "doctor_id");
							}
							if (jt === "dental_lab_partners") {
								return jr.id === readRowField(row, "lab_partner_id");
							}
							return true;
						}) ?? joinRows[0];
					if (found) joinedLookup.set(jt, found);
				}

				if (rowMode === "array") {
					return selectedPairs.map(({ table, col }) => {
						const src = table ? joinedLookup.get(table) ?? row : row;
						return readRowField(src, col);
					});
				}
				return row;
			});

			return {
				rows: outRows,
				rowCount: outRows.length,
				command: "SELECT",
				oid: 0,
				fields: selectedPairs.map((p) => ({ name: p.col })),
			};
		}

		return { rows: [], rowCount: 0, command: "OK", oid: 0, fields: [] };
	};

	Object.defineProperty(pool, "query", {
		value: executeQuery,
		configurable: true,
		writable: true,
	});

	const txDb: TenantDb = drizzle(pool, { schema });

	return {
		runReadTx: async <T>(fn: (tx: TenantDb) => Promise<T>): Promise<T> => {
			store.activeTxDepth += 1;
			try {
				return await fn(txDb);
			} finally {
				store.activeTxDepth -= 1;
			}
		},
		runWriteTx: async <T>(fn: (tx: TenantDb) => Promise<T>): Promise<T> => {
			store.activeTxDepth += 1;
			try {
				return await fn(txDb);
			} finally {
				store.activeTxDepth -= 1;
			}
		},
	};
}

function createSampleStore(baseUrl: string): StubStore {
	return {
		activeTxDepth: 0,
		fiscalReceiptQueue: [],
		clinicSettingsV2: [
			{
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				settingKey: "hardware.kkt.cloud.cloud_kassir.public_id",
				valueJson: "pk_test_cloudkassir",
			},
			{
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				settingKey: "hardware.kkt.cloud.cloud_kassir.base_url",
				valueJson: `${baseUrl}/cloudkassir`,
			},
			{
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				settingKey: "hardware.kkt.cloud.komtet.shop_id",
				valueJson: "komtet-shop-77",
			},
			{
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				settingKey: "hardware.kkt.cloud.komtet.queue_id",
				valueJson: "queue-main-1",
			},
			{
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				settingKey: "hardware.kkt.cloud.komtet.base_url",
				valueJson: `${baseUrl}/komtet`,
			},
			{
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				settingKey: "hardware.kkt.cloud.modul.username",
				valueJson: "modul_user",
			},
			{
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				settingKey: "hardware.kkt.cloud.modul.base_url",
				valueJson: `${baseUrl}/modulkassa`,
			},
			{
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				settingKey: "hardware.kkt.cloud.lifepay.login",
				valueJson: "lifepay_clinic",
			},
			{
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				settingKey: "hardware.kkt.cloud.lifepay.base_url",
				valueJson: `${baseUrl}/lifepay`,
			},
			{
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				settingKey: "integrations.edo.diadoc.api_client_id",
				valueJson: "diadoc-client-dente",
			},
			{
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				settingKey: "integrations.edo.diadoc.box_id",
				valueJson: "box-clinic-001@diadoc.ru",
			},
			{
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				settingKey: "integrations.edo.diadoc.base_url",
				valueJson: `${baseUrl}/diadoc`,
			},
			{
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				settingKey: "integrations.edo.sbis.inn",
				valueJson: "7707083893",
			},
			{
				organizationId: ORG_ID,
				scopeType: "org",
				scopeId: ORG_ID,
				settingKey: "integrations.edo.sbis.base_url",
				valueJson: `${baseUrl}/sbis`,
			},
		],
		organizations: [
			{
				id: ORG_ID,
				name: "ООО Денте Клиника",
				inn: "7707083893",
				kpp: "770701001",
				email: "billing@dente.local",
				website: "https://dente-clinic.ru",
				taxationSystem: "usn_income",
				defaultFiscalProvider: "cloud_kassir",
				createdAt: new Date("2026-06-15T10:00:00.000Z"),
				updatedAt: new Date("2026-06-15T10:00:00.000Z"),
			},
		],
		clinics: [
			{
				id: "44444444-4444-7444-8444-444444444444",
				organizationId: ORG_ID,
				timezone: "Asia/Yekaterinburg",
				legalInn: "7707083893",
				createdAt: new Date("2026-06-15T10:00:00.000Z"),
				updatedAt: new Date("2026-06-15T10:00:00.000Z"),
			},
		],
		payments: [
			{
				id: "pay-cash-1",
				organizationId: ORG_ID,
				method: "cash",
				status: "paid",
				amountKopecks: 250_005,
				paidAt: new Date("2026-06-15T12:00:00.000Z"),
				note: "Наличная оплата приёма",
			},
			{
				id: "pay-cash-refund-1",
				organizationId: ORG_ID,
				method: "cash",
				status: "refunded",
				amountKopecks: 50_000,
				paidAt: new Date("2026-06-15T13:00:00.000Z"),
				note: "Возврат аванса",
			},
			{
				id: "pay-card-1",
				organizationId: ORG_ID,
				method: "card",
				status: "paid",
				amountKopecks: 1_000_000,
				paidAt: new Date("2026-06-15T14:00:00.000Z"),
				note: "Эквайринг карта",
			},
		],
		treatmentItems: [
			{
				id: "tr-1",
				organizationId: ORG_ID,
				title: "Имплантация зуба",
				quantity: 1,
				priceKopecks: 1_200_005,
				discountKopecks: 0,
				performedAt: new Date("2026-06-15T11:00:00.000Z"),
				status: "completed",
			},
		],
		doctorPayrollStatements: [
			{
				id: "pr-1",
				organizationId: ORG_ID,
				doctorId: "doc-1",
				period: "2026-06",
				totalAccruedKopecks: 1_000_000,
				ndfl13Kopecks: 130_000,
				netPayoutKopecks: 870_000,
			},
		],
		users: [
			{
				id: "doc-1",
				fullName: "Иванов Сергей Петрович",
				role: "doctor",
			},
		],
		inventorySupplierInvoices: [
			{
				id: "sup-inv-1",
				organizationId: ORG_ID,
				invoiceNumber: "УПД-771",
				invoiceDate: "2026-06-15",
				supplierName: "ООО МедДентСнаб",
				supplierInn: "7701234567",
				totalAmountKopecks: 360_000,
				vatAmountKopecks: 60_000,
			},
		],
		labSettlementActs: [
			{
				id: "lab-act-1",
				organizationId: ORG_ID,
				labPartnerId: "lab-p-1",
				actNumber: "ЗТЛ-44",
				periodYm: "2026-06",
				netPayableKopecks: 450_000,
			},
		],
		dentalLabPartners: [
			{
				id: "lab-p-1",
				name: "ООО ОртоЛаб",
				inn: "7709876543",
			},
		],
	};
}

function parseJsonBodySafe(raw: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(raw);
	return isPlainRecord(parsed) ? parsed : {};
}

describe("H-25 (W51) 6G Inquisition Suite: Cloud KKT + 1C EnterpriseData 1.15 + EDO UPD 5.03", () => {
	let server: http.Server;
	let baseUrl = "";
	let recordedCalls: RecordedHttpCall[] = [];
	let currentTxDepthRef = { depth: 0 };
	let inboundSbisCustomXml: string | null = null;

	const envBackup: Record<string, string | undefined> = {};

	before(async () => {
		resetAuthSecretCacheForTests();
		const testEnv: Record<string, string> = {
			CLOUDKASSIR_API_SECRET: "ck-secret-test-2026",
			KOMTET_SECRET_KEY: "komtet-secret-test-2026",
			MODULKASSA_PASSWORD: "modul-pass-test-2026",
			LIFEPAY_API_KEY: "lifepay-key-test-2026",
			DIADOC_AUTH_TOKEN: "diadoc-token-test-2026",
			SBIS_SESSION_ID: "sbis-session-test-2026",
		};
		for (const [k, v] of Object.entries(testEnv)) {
			envBackup[k] = process.env[k];
			process.env[k] = v;
		}

		server = http.createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (c: Buffer) => chunks.push(c));
			req.on("end", () => {
				const rawBody = Buffer.concat(chunks).toString("utf8");
				const url = req.url ?? "/";
				recordedCalls.push({
					method: req.method ?? "GET",
					url,
					headers: req.headers,
					rawBody,
					txDepthAtHttpArrival: currentTxDepthRef.depth,
				});

				res.setHeader("Content-Type", "application/json; charset=utf-8");

				if (url.startsWith("/cloudkassir/kkt/receipt/status/get")) {
					res.writeHead(200);
					res.end(
						JSON.stringify({
							Success: true,
							Model: {
								ReceiptId: "ck-rcpt-1001",
								Status: "Processed",
								FnNumber: "9960440300112233",
								FiscalNumber: "1204",
								DocumentNumber: 1204,
								FiscalSign: "3344556677",
							},
						}),
					);
					return;
				}
				if (url.startsWith("/cloudkassir/kkt/receipt")) {
					res.writeHead(200);
					res.end(
						JSON.stringify({
							Success: true,
							Model: {
								Id: "ck-rcpt-1001",
								Status: "Processed",
								FnNumber: "9960440300112233",
								FiscalNumber: "1204",
								DocumentNumber: 1204,
								FiscalSign: "3344556677",
							},
						}),
					);
					return;
				}
				if (url.startsWith("/cloudkassir/test")) {
					res.writeHead(200);
					res.end(JSON.stringify({ Success: true }));
					return;
				}

				if (url.startsWith("/komtet/api/shop/v1/queues/") && url.endsWith("/task")) {
					res.writeHead(200);
					res.end(
						JSON.stringify({
							id: "komtet-task-55",
							state: "done",
							fiscal_data: {
								fn_number: "9960440300223344",
								i: "889",
								fp: "1122334455",
							},
						}),
					);
					return;
				}
				if (url.startsWith("/komtet/api/shop/v1/tasks/")) {
					res.writeHead(200);
					res.end(
						JSON.stringify({
							id: "komtet-task-55",
							state: "done",
							fiscal_data: {
								fn_number: "9960440300223344",
								i: "889",
								fp: "1122334455",
							},
						}),
					);
					return;
				}
				if (url.startsWith("/komtet/api/shop/v1/queues")) {
					res.writeHead(200);
					res.end(JSON.stringify([{ id: "queue-main-1" }]));
					return;
				}

				if (url === "/modulkassa/doc") {
					res.writeHead(200);
					res.end(
						JSON.stringify({
							status: "COMPLETED",
							fiscalInfo: {
								fnNumber: "9960440300334455",
								fnDocNumber: 441,
								fnDocMark: "9988776655",
							},
						}),
					);
					return;
				}
				if (url.startsWith("/modulkassa/doc/") && url.endsWith("/status")) {
					res.writeHead(200);
					res.end(
						JSON.stringify({
							status: "COMPLETED",
							fiscalInfo: {
								fnNumber: "9960440300334455",
								fnDocNumber: 441,
								fnDocMark: "9988776655",
							},
						}),
					);
					return;
				}
				if (url === "/modulkassa/associate" || url === "/modulkassa/status") {
					res.writeHead(200);
					res.end(JSON.stringify({ associated: true, status: "READY" }));
					return;
				}

				if (url.startsWith("/lifepay/cloud-print/create-receipt")) {
					res.writeHead(200);
					res.end(
						JSON.stringify({
							code: 0,
							data: {
								uuid: "lp-uuid-9001",
								status: "printed",
								fn_number: "9960440300445566",
								fd_number: 512,
								fpd: "4455667788",
							},
						}),
					);
					return;
				}
				if (url.startsWith("/lifepay/cloud-print/receipt-status")) {
					res.writeHead(200);
					res.end(
						JSON.stringify({
							code: 0,
							data: {
								uuid: "lp-uuid-9001",
								status: "printed",
								fn_number: "9960440300445566",
								fd_number: 512,
								fpd: "4455667788",
							},
						}),
					);
					return;
				}

				if (url.startsWith("/diadoc/V3/PostMessage")) {
					// Verify Kontur.Diadoc V3/PostMessage DocumentAttachments contract:
					// https://developer.kontur.ru/doc/diadoc-api/http/PostMessage.html
					const parsed = parseJsonBodySafe(rawBody);
					const attachments = Array.isArray(parsed.DocumentAttachments)
						? parsed.DocumentAttachments
						: [];
					const first = attachments[0] as Record<string, unknown> | undefined;
					if (
						!first ||
						first.TypeNamedId !== "UniversalTransferDocument" ||
						first.Version !== "utd970_05_03_01" ||
						!first.SignedContent
					) {
						res.writeHead(400);
						res.end(
							JSON.stringify({
								error: "InvalidDocumentAttachments",
								receivedKeys: Object.keys(parsed),
							}),
						);
						return;
					}
					res.writeHead(200);
					res.end(
						JSON.stringify({
							MessageId: "diadoc-msg-01",
							Entities: [{ EntityId: "diadoc-doc-01" }],
						}),
					);
					return;
				}
				if (url.startsWith("/diadoc/V3/GetDocuments")) {
					res.writeHead(200);
					res.end(
						JSON.stringify({
							Documents: [
								{
									MessageId: "diadoc-msg-in-1",
									EntityId: "diadoc-in-1",
									Title: "УПД № УПД-IN-1",
								},
							],
						}),
					);
					return;
				}
				if (url.startsWith("/diadoc/V4/GetEntityContent")) {
					// Real Kontur.Diadoc V4/GetEntityContent returns raw XML bytes (often windows-1251):
					// https://developer.kontur.ru/doc/diadoc-api/http/GetEntityContent.html
					const cleanUpd = generateUpd503Xml({
						documentFunction: "СЧФДОП",
						documentNumber: "УПД-IN-1",
						documentDateIso: "2026-06-15",
						seller: {
							kind: "legal",
							name: "ООО Поставщик Стомат",
							inn: "7701112233",
							kpp: "770101001",
						},
						buyer: {
							kind: "legal",
							name: "ООО Денте Клиника",
							inn: "7707083893",
							kpp: "770701001",
						},
						signatoryName: "Петров П.П.",
						lines: [
							{
								name: "Артикаин Ультракаин 100 шт",
								quantity: 2,
								unitPriceExclVatKopecks: 150_000n,
								netExclVatKopecks: 300_000n,
								vatRateLabel: "без НДС",
								vatAmountKopecks: 0n,
								totalWithVatKopecks: 300_000n,
							},
						],
					}).xml;
					res.writeHead(200, { "Content-Type": "application/xml; charset=utf-8" });
					res.end(Buffer.from(cleanUpd, "utf8"));
					return;
				}
				if (url.startsWith("/diadoc/GetBox")) {
					res.writeHead(200);
					res.end(JSON.stringify({ BoxId: "box-clinic-001@diadoc.ru" }));
					return;
				}

				if (url.startsWith("/sbis")) {
					const rpc = parseJsonBodySafe(rawBody);
					const method = typeof rpc.method === "string" ? rpc.method : "";
					if (method === "СБИС.ЗаписатьДокумент") {
						res.writeHead(200);
						res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { Идентификатор: "sbis-doc-99" } }));
						return;
					}
					if (method === "СБИС.СписокДокументов") {
						const xmlPayload =
							inboundSbisCustomXml ??
							generateUpd503Xml({
								documentFunction: "СЧФДОП",
								documentNumber: "СБИС-101",
								documentDateIso: "2026-06-15",
								seller: {
									kind: "legal",
									name: "ООО ИмплантРус",
									inn: "7705556677",
									kpp: "770501001",
								},
								buyer: {
									kind: "legal",
									name: "ООО Денте Клиника",
									inn: "7707083893",
									kpp: "770701001",
								},
								signatoryName: "Сидоров С.С.",
								lines: [
									{
										name: "Титановый абатмент",
										quantity: 1,
										unitPriceExclVatKopecks: 450_000n,
										netExclVatKopecks: 450_000n,
										vatRateLabel: "5%",
										vatAmountKopecks: 21_429n,
										totalWithVatKopecks: 471_429n,
									},
								],
							}).xml;
						res.writeHead(200);
						res.end(
							JSON.stringify({
								jsonrpc: "2.0",
								id: 1,
								result: {
									Документ: [
										{
											Идентификатор: "sbis-in-101",
											Название: "УПД СБИС-101",
											Вложение: [{ Файл: { XmlContent: xmlPayload } }],
										},
									],
								},
							}),
						);
						return;
					}
					res.writeHead(200);
					res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { Организация: [] } }));
					return;
				}

				res.writeHead(404);
				res.end(JSON.stringify({ error: "NotFoundStub", url }));
			});
		});

		await new Promise<void>((resolve) => {
			server.listen(0, "127.0.0.1", () => resolve());
		});
		const addr = server.address();
		assert.ok(addr && typeof addr === "object");
		baseUrl = `http://127.0.0.1:${addr.port}`;
	});

	after(async () => {
		for (const [k, v] of Object.entries(envBackup)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
		await new Promise<void>((resolve) => {
			server.close(() => resolve());
		});
	});

	it("1. All 4 Cloud KKT adapters (CloudKassir, Komtet HMAC-MD5, ModulKassa clinicTz, LifePay) send Hamilton-allocated Art.149 + USN 5%/7% mixed receipt with zero float drift", async () => {
		recordedCalls = [];
		const transport = { allowTestLoopback: true, timeoutMs: 5000 };

		const mixedReceiptInput = {
			organizationId: ORG_ID,
			externalRequestId: generateUuidV7(),
			operationType: "income" as const,
			taxSystem: "usn_income" as const,
			companyInn: "7707083893",
			companyEmail: "billing@dente.local",
			paymentAddress: "г. Москва, ул. Тверская, д. 1",
			paymentPlace: "Кабинет 2",
			cashierName: "Администратор",
			customerContact: "patient@clinic.ru",
			clinicTimeZone: "Asia/Yekaterinburg",
			globalDiscountKopecks: 1_000n,
			tenders: {
				cashKopecks: 500_005n,
				cardKopecks: 800_000n,
				sbpKopecks: 749_000n,
				advanceKopecks: 0n,
				creditKopecks: 0n,
			},
			items: [
				{
					lineId: "med-art149",
					name: "Имплантация зуба (мед. услуга ст. 149)",
					unitPriceKopecks: 1_500_005n,
					quantity: 1n,
					vatRate: "vat_none" as const,
					isMedicalArt149: true,
					paymentSubject: "service" as const,
				},
				{
					lineId: "ortho-5",
					name: "Ирригатор стоматологический (УСН 5%)",
					unitPriceKopecks: 150_000n,
					quantity: 2n,
					vatRate: "vat_5" as const,
					paymentSubject: "commodity" as const,
				},
				{
					lineId: "gel-7",
					name: "Реминерализующий гель (УСН 7%)",
					unitPriceKopecks: 250_000n,
					quantity: 1n,
					vatRate: "vat_7" as const,
					paymentSubject: "commodity" as const,
				},
			],
		};

		const cloudKassir = new CloudKassirAdapter({
			publicId: "pk_test_ck",
			apiSecret: "ck-secret-test-2026",
			baseUrl: `${baseUrl}/cloudkassir`,
			transport,
		});
		const komtet = new KomtetKassaAdapter({
			shopId: "komtet-shop-77",
			secretKey: "komtet-secret-test-2026",
			queueId: "queue-main-1",
			baseUrl: `${baseUrl}/komtet`,
			transport,
		});
		const modul = new ModulKassaAdapter({
			username: "modul_user",
			password: "modul-pass-test-2026",
			webhookSecret: "modul-wh-secret-2026",
			baseUrl: `${baseUrl}/modulkassa`,
			transport,
		});
		const lifepay = new LifePayAdapter({
			apiKey: "lifepay-key-test-2026",
			login: "lifepay_clinic",
			webhookSecret: "lifepay-wh-secret-2026",
			baseUrl: `${baseUrl}/lifepay`,
			transport,
		});

		const ckRes = await cloudKassir.createReceipt(mixedReceiptInput);
		assert.equal(ckRes.success, true);
		assert.equal(ckRes.status, "printed");
		assert.equal(ckRes.totalNetKopecks, 2_049_005n);
		assert.ok(ckRes.withoutVatArt149Kopecks > 0n);

		const komtetRes = await komtet.createReceipt(mixedReceiptInput);
		assert.equal(komtetRes.success, true);
		assert.equal(komtetRes.fnSerial, "9960440300223344");
		assert.equal(komtetRes.totalNetKopecks, 2_049_005n);

		const modulRes = await modul.createReceipt(mixedReceiptInput);
		assert.equal(modulRes.success, true);
		assert.equal(modulRes.fiscalDocumentNumber, "441");
		assert.equal(modulRes.totalNetKopecks, 2_049_005n);

		const lpRes = await lifepay.createReceipt(mixedReceiptInput);
		assert.equal(lpRes.success, true);
		assert.equal(lpRes.providerReceiptId, "lp-uuid-9001");
		assert.equal(lpRes.totalNetKopecks, 2_049_005n);

		// Verify wire payloads sent over real HTTP
		const ckCall = recordedCalls.find((c) => c.url.includes("/cloudkassir/kkt/receipt"));
		assert.ok(ckCall);
		assert.ok(String(ckCall.headers.authorization).startsWith("Basic "));
		const ckBody = parseJsonBodySafe(ckCall.rawBody);
		const ckReceipt = isPlainRecord(ckBody.CustomerReceipt) ? ckBody.CustomerReceipt : {};
		const ckAmounts = isPlainRecord(ckReceipt.Amounts) ? ckReceipt.Amounts : {};
		// 5000.05 cash + 15490.00 electronic (8000 card + 7490 SBP)
		assert.equal(ckAmounts.Cash, 5000.05);
		assert.equal(ckAmounts.Electronic, 15490);

		const komtetCall = recordedCalls.find((c) => c.url.includes("/komtet/api/shop/v1/queues/"));
		assert.ok(komtetCall);
		const expectedKomtetSig = computeKomtetHmacMd5(
			"POST",
			`${baseUrl}/komtet${komtetCall.url.replace("/komtet", "")}`,
			komtetCall.rawBody,
			"komtet-secret-test-2026",
		);
		assert.equal(komtetCall.headers["x-hmac-signature"], expectedKomtetSig);
		const komtetPayload = parseJsonBodySafe(komtetCall.rawBody);
		const positions = Array.isArray(komtetPayload.positions) ? komtetPayload.positions : [];
		assert.equal(positions.length, 3);
		const p0 = isPlainRecord(positions[0]) ? positions[0] : {};
		const p1 = isPlainRecord(positions[1]) ? positions[1] : {};
		const p2 = isPlainRecord(positions[2]) ? positions[2] : {};
		assert.equal(p0.vat, "no");
		assert.equal(p1.vat, "5");
		assert.equal(p2.vat, "7");

		const modulCall = recordedCalls.find((c) => c.url === "/modulkassa/doc");
		assert.ok(modulCall);
		const modulBody = parseJsonBodySafe(modulCall.rawBody);
		assert.match(String(modulBody.checkoutDateTime), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);

		// Verify health probes + status polling
		assert.equal((await cloudKassir.healthProbe()).ok, true);
		assert.equal((await komtet.healthProbe()).ok, true);
		assert.equal((await modul.healthProbe()).ok, true);
		assert.equal((await lifepay.healthProbe()).ok, true);
		assert.equal((await cloudKassir.getReceiptStatus("ck-rcpt-1001")).status, "printed");
		assert.equal((await komtet.getReceiptStatus("komtet-task-55")).status, "printed");
		assert.equal((await modul.getReceiptStatus("doc-1")).status, "printed");
		assert.equal((await lifepay.getReceiptStatus("lp-uuid-9001")).status, "printed");
	});

	it("2. TX-Split & Idempotency: zero open PG18 transactions during external HTTP call (`activeTxDepth === 0`) + deduplication", async () => {
		const store = createSampleStore(baseUrl);
		const txRunner = createDrizzleTxHarness(store);
		recordedCalls = [];

		// Wrap txRunner to propagate depth to HTTP stub observer
		const trackedRunner: CloudKktTxRunner = {
			runReadTx: async (fn) =>
				txRunner.runReadTx(async (tx) => {
					currentTxDepthRef.depth = store.activeTxDepth;
					try {
						return await fn(tx);
					} finally {
						currentTxDepthRef.depth = store.activeTxDepth - 1;
					}
				}),
			runWriteTx: async (fn) =>
				txRunner.runWriteTx(async (tx) => {
					currentTxDepthRef.depth = store.activeTxDepth;
					try {
						return await fn(tx);
					} finally {
						currentTxDepthRef.depth = store.activeTxDepth - 1;
					}
				}),
		};

		const externalReqId = generateUuidV7();
		const first = await dispatchCloudKktReceiptWithTxSplit(
			trackedRunner,
			{
				organizationId: ORG_ID,
				providerCode: "cloud_kassir",
				visitId: VISIT_ID,
				paymentId: PAYMENT_ID,
				receiptInput: {
					organizationId: ORG_ID,
					externalRequestId: externalReqId,
					operationType: "income",
					customerContact: "patient@dente.ru",
					tenders: {
						cashKopecks: 0n,
						cardKopecks: 200_000n,
						sbpKopecks: 0n,
						advanceKopecks: 0n,
						creditKopecks: 0n,
					},
					items: [
						{
							lineId: "consult",
							name: "Консультация врача-стоматолога",
							unitPriceKopecks: 200_000n,
							quantity: 1n,
							vatRate: "vat_none",
							isMedicalArt149: true,
						},
					],
				},
			},
			{
				transport: { allowTestLoopback: true, timeoutMs: 5000 },
				allowEnvFallback: true,
			},
		);

		assert.equal(first.deduplicated, false);
		assert.equal(first.dispatch.status, "printed");
		assert.equal(store.fiscalReceiptQueue.length, 1);
		assert.equal(store.fiscalReceiptQueue[0]?.status, "printed");

		const ckHttpCall = recordedCalls.find((c) => c.url.includes("/cloudkassir/kkt/receipt"));
		assert.ok(ckHttpCall);
		assert.equal(ckHttpCall.txDepthAtHttpArrival, 0);

		// Second call with identical externalRequestId must deduplicate without HTTP call
		const beforeCount = recordedCalls.length;
		const second = await dispatchCloudKktReceiptWithTxSplit(
			trackedRunner,
			{
				organizationId: ORG_ID,
				providerCode: "cloud_kassir",
				receiptInput: {
					organizationId: ORG_ID,
					externalRequestId: externalReqId,
					operationType: "income",
					customerContact: "patient@dente.ru",
					tenders: {
						cashKopecks: 0n,
						cardKopecks: 200_000n,
						sbpKopecks: 0n,
						advanceKopecks: 0n,
						creditKopecks: 0n,
					},
					items: [
						{
							lineId: "consult",
							name: "Консультация врача-стоматолога",
							unitPriceKopecks: 200_000n,
							quantity: 1n,
							vatRate: "vat_none",
							isMedicalArt149: true,
						},
					],
				},
			},
			{
				transport: { allowTestLoopback: true, timeoutMs: 5000 },
				allowEnvFallback: true,
			},
		);
		assert.equal(second.deduplicated, true);
		assert.equal(recordedCalls.length, beforeCount);
	});

	it("3. Cloud KKT Webhook HMAC & SSRF Guard: rejects forged signature (401) and blocks 169.254.169.254 SSRF before fetch", async () => {
		const rawPayload = JSON.stringify({
			Id: "ck-rcpt-555",
			InvoiceId: "ext-req-555",
			FnNumber: "9960440300999999",
			FiscalNumber: "777",
			FiscalSign: "123456789",
			Amount: 1500.5,
			Status: "Processed",
		});
		const rawBuf = Buffer.from(rawPayload, "utf8");
		const validHmac = computeCloudKassirHmacBase64(rawBuf, "ck-secret-test-2026");

		const adapter = new CloudKassirAdapter({
			publicId: "pk_test",
			apiSecret: "ck-secret-test-2026",
			baseUrl: `${baseUrl}/cloudkassir`,
		});

		const verified = adapter.verifyWebhook({
			rawBodyBuffer: rawBuf,
			parsedBody: parseJsonBodySafe(rawPayload),
			headers: { "content-hmac": validHmac },
		});
		assert.equal(verified.status, "printed");
		assert.equal(verified.providerReceiptId, "ck-rcpt-555");
		assert.equal(verified.fnSerial, "9960440300999999");
		assert.equal(verified.fiscalSign, "123456789");

		assert.throws(
			() =>
				adapter.verifyWebhook({
					rawBodyBuffer: rawBuf,
					parsedBody: parseJsonBodySafe(rawPayload),
					headers: { "content-hmac": Buffer.from("forged").toString("base64") },
				}),
			(err: unknown) => err instanceof CloudKktWebhookAuthError && err.statusCode === 401,
		);

		// SSRF guard must reject cloud metadata IP before any network attempt
		let ssrfFetchCalled = false;
		const ssrfAdapter = new CloudKassirAdapter({
			publicId: "pk_ssrf",
			apiSecret: "secret",
			baseUrl: "http://169.254.169.254/latest/meta-data",
			transport: {
				fetchFn: async () => {
					ssrfFetchCalled = true;
					return new Response("{}", { status: 200 });
				},
			},
		});
		await assert.rejects(
			() => ssrfAdapter.getReceiptStatus("123"),
			(err: unknown) =>
				err instanceof CloudKktGatewayError && err.code === "CLOUD_KKT_SSRF_BLOCKED",
		);
		assert.equal(ssrfFetchCalled, false);
	});

	it("4. 1C EnterpriseData 1.15+ XML: generates Дт=Кт balanced package (0n delta, BigInt precision), exports from PG18 TX, rejects imbalance (422) & XXE (400)", async () => {
		const store = createSampleStore(baseUrl);
		const txRunner = createDrizzleTxHarness(store);

		const exportedFromTx = await txRunner.runReadTx((tx) =>
			exportEnterpriseData1cInTx(tx, ORG_ID, {
				startDateIso: "2026-06-15",
				endDateIso: "2026-06-15",
				anonymizePatients: true,
				includeCashOrders: true,
				includeAcquiring: true,
				includeRetailSales: true,
				includePayroll: true,
				includeReceipts: true,
			}),
		);

		assert.equal(exportedFromTx.formatVersion, "1.15");
		assert.equal(exportedFromTx.summary.balanceDeltaKopecks, 0n);
		assert.equal(
			exportedFromTx.summary.debitTotalKopecks,
			exportedFromTx.summary.creditTotalKopecks,
		);
		assert.ok(exportedFromTx.summary.documentsCount >= 6);
		assert.ok(exportedFromTx.xml.includes("<ed:Обезличен>true</ed:Обезличен>"));
		assert.ok(exportedFromTx.xml.includes("2500.05"));

		const roundTrip = parseAndValidateEnterpriseDataXml(exportedFromTx.xml);
		assert.equal(roundTrip.valid, true);
		assert.equal(roundTrip.balanceDeltaKopecks, 0n);
		assert.equal(roundTrip.debitTotalKopecks, exportedFromTx.summary.debitTotalKopecks);

		// Large multi-billion kopeck precision check (beyond JS float comfort zone)
		const bigPkg = generateEnterpriseData1cXml({
			organizationId: ORG_ID,
			organizationName: "Крупная клиника",
			organizationInn: "7707083893",
			periodStartIso: "2026-06-01",
			periodEndIso: "2026-06-30",
			createdAtIso: "2026-06-30T23:59:59Z",
			counterparties: [
				{
					refId: "cp-1",
					name: "Розничный покупатель",
					kind: "ФизическоеЛицо",
					anonymized: true,
				},
			],
			cashOrders: [
				{
					kind: "PKO",
					refId: "pko-big",
					docNumber: "ПКО-999",
					dateIso: "2026-06-30",
					counterpartyRefId: "cp-1",
					amountKopecks: 199_999_999_999_97n,
					operationType: "ОплатаПокупателя",
					debitAccount: "50.01",
					creditAccount: "62.01",
					purpose: "Тест большой копеечной суммы",
				},
			],
			acquiringOps: [],
			retailSalesDocs: [],
			payrollDocs: [],
			supplierReceipts: [],
		});
		assert.ok(bigPkg.xml.includes("199999999999.97"));
		const parsedBig = parseAndValidateEnterpriseDataXml(bigPkg.xml);
		assert.equal(parsedBig.debitTotalKopecks, 199_999_999_999_97n);
		assert.equal(parsedBig.balanceDeltaKopecks, 0n);

		// Imbalance rejection -> 422
		const imbalancedXml = exportedFromTx.xml.replace(
			/<ed:СуммаКт>2500\.05<\/ed:СуммаКт>/,
			"<ed:СуммаКт>2500.04</ed:СуммаКт>",
		);
		assert.throws(
			() => parseAndValidateEnterpriseDataXml(imbalancedXml),
			(err: unknown) =>
				err instanceof EnterpriseData1cError &&
				err.code === "ACCOUNTING_IMBALANCE" &&
				err.statusCode === 422,
		);

		// XXE rejection -> 400
		const xxeEnterpriseXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>
<x:EnterpriseData xmlns:x="http://v8.1c.ru/edi/edi_stnd/EnterpriseData/1.15"><x:Data>&xxe;</x:Data></x:EnterpriseData>`;
		assert.throws(
			() => parseAndValidateEnterpriseDataXml(xxeEnterpriseXml),
			(err: unknown) =>
				err instanceof EnterpriseData1cError && err.statusCode === 400,
		);
	});

	it("5. EDO Kontur.Diadoc & SBIS UPD 5.03 + Hardened XXE Rejection (including chunk-split DOCTYPE & inbound XXE smuggling)", async () => {
		const store = createSampleStore(baseUrl);
		const txRunner = createDrizzleTxHarness(store);

		const generated = generateUpd503Xml({
			documentFunction: "СЧФДОП",
			documentNumber: "УПД-503-2026",
			documentDateIso: "2026-06-15",
			seller: {
				kind: "legal",
				name: "ООО СтоматСнаб",
				inn: "7701234567",
				kpp: "770101001",
			},
			buyer: {
				kind: "legal",
				name: "ООО Денте Клиника",
				inn: "7707083893",
				kpp: "770701001",
			},
			signatoryName: "Соколов А.А.",
			lines: [
				{
					lineNumber: 1,
					name: "Имплантат дентальный (KIZ)",
					sku: "IMP-42",
					unitCode: "796",
					unitName: "шт",
					quantity: 2,
					unitPriceExclVatKopecks: 500_005n,
					netExclVatKopecks: 1_000_010n,
					vatRateLabel: "без НДС",
					vatAmountKopecks: 0n,
					totalWithVatKopecks: 1_000_010n,
					kizCodes: ["010460049400001121abc123"],
				},
			],
		});

		assert.equal(generated.formatVersion, "5.03");
		assert.equal(generated.totalWithVatKopecks, 1_000_010n);

		// Round-trip through edoDocumentsAdapter AND supplyEdo SAX parser
		const parsedUpd = validateAndParseInboundUpd503(generated.xml);
		assert.equal(parsedUpd.documentNumber, "УПД-503-2026");
		assert.equal(parsedUpd.totalWithVatKopecks, 1_000_010n);
		assert.equal(parsedUpd.lines[0]?.kizCodes[0], "010460049400001121abc123");

		const parsedStream = await parseEdoUpdXmlStream(
			Readable.from([generated.xml]),
		);
		assert.equal(parsedStream.updNumber, "УПД-503-2026");
		assert.equal(parsedStream.totalWithVatKopecks, 1_000_010);

		// RED XXE TEST 1: classic file:///etc/passwd entity injection
		const xxeUpd = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>
<Файл ИдФайл="test" ВерсФорм="5.03"><Документ КНД="1115131" Функция="СЧФДОП"><СвСчФакт НомерДок="&xxe;" ДатаДок="15.06.2026"/></Документ></Файл>`;
		assert.throws(
			() => validateAndParseInboundUpd503(xxeUpd),
			(err: unknown) =>
				err instanceof EdoDocumentError &&
				err.code === "XXE_FORBIDDEN" &&
				err.statusCode === 400,
		);

		await assert.rejects(
			() => parseEdoUpdXmlStream(Readable.from([xxeUpd])),
			(err: unknown) =>
				err instanceof SupplyEdoDomainError &&
				err.code === "ForbiddenXmlEntity" &&
				err.statusCode === 400,
		);

		// RED XXE TEST 2: chunk-boundary split <!DOC + TYPE across stream chunks
		const splitChunks = Readable.from([
			`<?xml version="1.0" encoding="UTF-8"?>\n<!DOC`,
			`TYPE upd [ <!ENT`,
			`ITY evil SYSTEM "http://169.254.169.254/secret"> ]><Файл/>`,
		]);
		await assert.rejects(
			() => parseEdoUpdXmlStream(splitChunks),
			(err: unknown) =>
				err instanceof SupplyEdoDomainError &&
				err.code === "ForbiddenXmlEntity" &&
				err.statusCode === 400,
		);

		// Diadoc & SBIS real HTTP dispatch + inbound + healthProbe
		const diadoc = await txRunner.runReadTx((tx) =>
			loadClinicEdoAdapterInTx(tx, ORG_ID, "diadoc", {
				allowTestLoopback: true,
			}),
		);
		assert.ok(diadoc instanceof DiadocEdoAdapter);
		const diadocSent = await diadoc.sendUpd503({
			organizationId: ORG_ID,
			counterpartyBoxId: "box-supplier@diadoc.ru",
			updXml: generated.xml,
			idempotencyKey: generateUuidV7(),
		});
		assert.equal(diadocSent.messageId, "diadoc-msg-01");
		const diadocInbound = await diadoc.fetchInboundUpd503({ organizationId: ORG_ID });
		assert.equal(diadocInbound.length, 1);
		assert.equal(diadocInbound[0]?.parsedUpd.documentNumber, "УПД-IN-1");
		assert.equal((await diadoc.healthProbe(ORG_ID)).ok, true);

		const sbis = await txRunner.runReadTx((tx) =>
			loadClinicEdoAdapterInTx(tx, ORG_ID, "sbis", {
				allowTestLoopback: true,
			}),
		);
		assert.ok(sbis instanceof SbisEdoAdapter);
		const sbisSent = await sbis.sendUpd503({
			organizationId: ORG_ID,
			counterpartyBoxId: "7701234567",
			updXml: generated.xml,
		});
		assert.equal(sbisSent.documentId, "sbis-doc-99");
		const sbisInbound = await sbis.fetchInboundUpd503({ organizationId: ORG_ID });
		assert.equal(sbisInbound.length, 1);
		assert.equal(sbisInbound[0]?.parsedUpd.totalWithVatKopecks, 471_429n);

		// Diadoc binary decoding check: windows-1251 XML prolog + UTF-8 Content-Type + maxResponseBytes ceiling
		const { decodeXmlBytesWithDeclaredEncoding, readResponseBytesBounded } = await import(
			"../../edo/edoModules/edoHttpTransport.js"
		);
		const win1251XmlBytes = Buffer.concat([
			Buffer.from('<?xml version="1.0" encoding="windows-1251"?><file id="', "ascii"),
			Buffer.from([0xd2, 0xe5, 0xf1, 0xf2]), // "Тест" in windows-1251
			Buffer.from('"/>', "ascii"),
		]);
		const decodedWin1251 = decodeXmlBytesWithDeclaredEncoding(win1251XmlBytes, "application/octet-stream");
		assert.ok(decodedWin1251.includes('id="Тест"'));

		const utf8Bytes = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Файл ИдФайл="ТестUTF8"/>', "utf8");
		assert.ok(
			decodeXmlBytesWithDeclaredEncoding(utf8Bytes, "application/xml; charset=utf-8").includes('ИдФайл="ТестUTF8"'),
		);

		const oversizedResp = new Response(new Uint8Array(2048), {
			headers: { "Content-Length": "2048" },
		});
		await assert.rejects(
			() => readResponseBytesBounded(oversizedResp, 1024),
			(err: unknown) => err instanceof EdoDocumentError && err.code === "EDO_RESPONSE_TOO_LARGE",
		);

		// RED TEST: SBIS returns XXE-infected attachment -> adapter MUST reject
		inboundSbisCustomXml = xxeUpd;
		try {
			await assert.rejects(
				() => sbis.fetchInboundUpd503({ organizationId: ORG_ID }),
				(err: unknown) =>
					err instanceof EdoDocumentError && err.code === "XXE_FORBIDDEN",
			);
		} finally {
			inboundSbisCustomXml = null;
		}
	});

	it("6. Fastify Routes via inject: fail-closed 401, Idempotency-Key 400, Cloud KKT TX-Split 201 + 200 replay, forged webhook 401 vs valid 200", async () => {
		const store = createSampleStore(baseUrl);
		const txRunner = createDrizzleTxHarness(store);
		const app = Fastify({ logger: false });

		await registerCloudKktRoutes(app, {
			txRunnerFactory: () => txRunner,
			serviceDeps: {
				transport: { allowTestLoopback: true, timeoutMs: 5000 },
				allowEnvFallback: true,
			},
		});
		await registerEnterpriseData1cRoutes(app, {
			runReadTx: (_orgId, fn) => txRunner.runReadTx(fn),
		});
		await registerEdoGatewayRoutes(app, {
			runReadTx: (_orgId, fn) => txRunner.runReadTx(fn),
			transport: { allowTestLoopback: true, timeoutMs: 5000 },
		});

		const clinicToken = signToken(
			{ organizationId: ORG_ID, type: "clinic" },
			authTokenSecret(),
			3600,
		);
		const staffToken = signToken(
			{
				organizationId: ORG_ID,
				userId: "cloud-kkt-test-owner",
				role: "owner",
			},
			authTokenSecret(),
			3600,
		);
		const clinicHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			Authorization: `Bearer ${staffToken}`,
		};

		// Unauthenticated endpoints MUST fail closed (401)
		const unauthKkt = await app.inject({
			method: "POST",
			url: "/api/fiscal/cloud/receipts",
			payload: {},
		});
		assert.equal(unauthKkt.statusCode, 401);

		const unauth1c = await app.inject({
			method: "POST",
			url: "/api/v1/integrations/1c/enterprise-data/validate",
			payload: { xml: "<root/>" },
		});
		assert.equal(unauth1c.statusCode, 401);

		const unauthEdo = await app.inject({
			method: "POST",
			url: "/api/supply/edo/upd/validate",
			payload: { xml: "<Файл/>" },
		});
		assert.equal(unauthEdo.statusCode, 401);

		// Missing Idempotency-Key -> 400
		const receiptBody = {
			provider: "cloud_kassir",
			operationType: "income",
			customerContact: "patient@clinic.ru",
			tenders: {
				cashKopecks: 100_000,
				cardKopecks: 50_000,
				sbpKopecks: 0,
				advanceKopecks: 0,
				creditKopecks: 0,
			},
			items: [
				{
					name: "Лечение кариеса (ст. 149)",
					unitPriceKopecks: 100_000,
					quantity: 1,
					vatRate: "vat_none",
					isMedicalArt149: true,
				},
				{
					name: "Зубная паста (УСН 5%)",
					unitPriceKopecks: 50_000,
					quantity: 1,
					vatRate: "vat_5",
				},
			],
		};

		const missingIdemp = await app.inject({
			method: "POST",
			url: "/api/fiscal/cloud/receipts",
			headers: clinicHeaders,
			payload: receiptBody,
		});
		assert.equal(missingIdemp.statusCode, 400);

		const idempKey = generateUuidV7();
		const createdRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/cloud/receipts",
			headers: {
				...clinicHeaders,
				"idempotency-key": idempKey,
			},
			payload: receiptBody,
		});
		assert.equal(createdRes.statusCode, 201);
		const createdJson = parseJsonBodySafe(createdRes.body);
		assert.equal(createdJson.success, true);
		assert.equal(createdJson.deduplicated, false);
		assert.equal(createdJson.totalNetKopecksString, "150000");

		// Replay same Idempotency-Key -> 200 deduplicated
		const replayRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/cloud/receipts",
			headers: {
				...clinicHeaders,
				"idempotency-key": idempKey,
			},
			payload: receiptBody,
		});
		assert.equal(replayRes.statusCode, 200);
		assert.equal(parseJsonBodySafe(replayRes.body).deduplicated, true);

		// Probe endpoint via inject -> 200 ok
		const probeRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/cloud/komtet_kassa/probe",
			headers: clinicHeaders,
		});
		assert.equal(probeRes.statusCode, 200);
		assert.equal(parseJsonBodySafe(probeRes.body).ok, true);

		// Webhook: forged HMAC -> 401, valid HMAC -> 200
		const webhookPayload = JSON.stringify({
			Id: "ck-wh-888",
			InvoiceId: idempKey,
			FiscalNumber: "9960440300112233",
			DocumentNumber: "1205",
			FiscalSign: "5566778899",
			Status: "Processed",
		});
		const forgedWh = await app.inject({
			method: "POST",
			url: `/api/fiscal/cloud/webhooks/cloud_kassir?organizationId=${ORG_ID}`,
			headers: {
				"content-type": "application/json",
				"content-hmac": Buffer.from("bad-signature").toString("base64"),
			},
			payload: webhookPayload,
		});
		assert.equal(forgedWh.statusCode, 401);

		const validHmac = computeCloudKassirHmacBase64(
			Buffer.from(webhookPayload, "utf8"),
			"ck-secret-test-2026",
		);
		const validWh = await app.inject({
			method: "POST",
			url: `/api/fiscal/cloud/webhooks/cloud_kassir?organizationId=${ORG_ID}`,
			headers: {
				"content-type": "application/json",
				"content-hmac": validHmac,
			},
			payload: webhookPayload,
		});
		assert.equal(validWh.statusCode, 200);
		assert.equal(parseJsonBodySafe(validWh.body).received, true);

		await app.close();
	});

	it("7. WebTruth VAT 2026 & Fail-Closed Protocols: ModulKassa, CloudKassir, LifePay, kkmserver & OFD.ru/OrangeData/Evotor", async () => {
		// ModulKassa official vatTag enum: https://support.modulkassa.ru/ (api/fn/v1/doc)
		// 1102=20%, 1103=10%, 1104=0%, 1105=NONE, 1106=20/120, 1107=10/110, 1109=5%, 1110=7%, 1111=5/105, 1112=7/107, 1113=22%, 1114=22/122
		assert.deepEqual(mapVatRateToModulKassaTag("none"), { vatTag: 1105, vatCode: "NONE" });
		assert.deepEqual(mapVatRateToModulKassaTag("vat5"), { vatTag: 1109, vatCode: "VAT5" });
		assert.deepEqual(mapVatRateToModulKassaTag("vat7"), { vatTag: 1110, vatCode: "VAT7" });
		assert.deepEqual(mapVatRateToModulKassaTag("vat5_105"), { vatTag: 1111, vatCode: "VAT5_105" });
		assert.deepEqual(mapVatRateToModulKassaTag("vat7_107"), { vatTag: 1112, vatCode: "VAT7_107" });
		assert.deepEqual(mapVatRateToModulKassaTag("vat22"), { vatTag: 1113, vatCode: "VAT22" });
		assert.deepEqual(mapVatRateToModulKassaTag("vat22_122"), { vatTag: 1114, vatCode: "VAT22_122" });
		assert.throws(() => mapVatRateToModulKassaTag("vat12"), CloudKktGatewayError);
		assert.throws(() => mapVatRateToModulKassaTag("vat12_112"), CloudKktGatewayError);

		// CloudKassir RF API (effective 01.01.2026): https://cloudkassir.ru/
		assert.equal(mapVatRateToCloudKassirVat("none"), null);
		assert.equal(mapVatRateToCloudKassirVat("vat22"), 22);
		assert.equal(mapVatRateToCloudKassirVat("vat22_122"), 122);
		assert.throws(
			() => mapVatRateToCloudKassirVat("vat12"),
			(err: unknown) => err instanceof CloudKktGatewayError && err.code === "CLOUD_KKT_FISCAL_INVARIANT_ERROR",
		);
		assert.throws(
			() => mapVatRateToCloudKassirVat("vat12_112"),
			(err: unknown) => err instanceof CloudKktGatewayError && err.code === "CLOUD_KKT_FISCAL_INVARIANT_ERROR",
		);

		// LifePay RF: https://life-pay.ru/cloud-print
		assert.equal(mapVatRateToLifePayTax("none"), "none");
		assert.equal(mapVatRateToLifePayTax("vat22"), "vat22");
		assert.equal(mapVatRateToLifePayTax("vat22_122"), "vat122");
		assert.throws(() => mapVatRateToLifePayTax("vat12"), CloudKktGatewayError);

		// Komtet Kassa RF: https://kassa.komtet.ru/
		assert.equal(mapVatRateToKomtetVat("none"), "no");
		assert.equal(mapVatRateToKomtetVat("vat5"), "5");
		assert.equal(mapVatRateToKomtetVat("vat7_107"), "107");
		assert.equal(mapVatRateToKomtetVat("vat22"), "22");
		assert.equal(mapVatRateToKomtetVat("vat22_122"), "122");
		assert.throws(() => mapVatRateToKomtetVat("vat12"), CloudKktGatewayError);
		assert.throws(() => mapVatRateToKomtetVat("vat12_112"), CloudKktGatewayError);

		// SSOT declarative mapper preserves provider-specific error subclasses and rejects prototype keys
		const all7Mappers: ReadonlyArray<{
			readonly name: string;
			readonly fn: (r: Parameters<typeof mapVatRateToCloudKassirVat>[0]) => unknown;
			readonly errClassName: string;
			readonly isExpectedError: (err: unknown) => err is CloudKktGatewayError;
		}> = [
			{ name: "cloud_kassir", fn: mapVatRateToCloudKassirVat, errClassName: "CloudKktGatewayError", isExpectedError: (err): err is CloudKktGatewayError => err instanceof CloudKktGatewayError },
			{ name: "evotor_cloud", fn: mapVatRateToEvotorTax, errClassName: "EvotorCloudGatewayError", isExpectedError: (err): err is CloudKktGatewayError => err instanceof EvotorCloudGatewayError },
			{ name: "komtet_kassa", fn: mapVatRateToKomtetVat, errClassName: "CloudKktGatewayError", isExpectedError: (err): err is CloudKktGatewayError => err instanceof CloudKktGatewayError },
			{ name: "life_pay", fn: mapVatRateToLifePayTax, errClassName: "CloudKktGatewayError", isExpectedError: (err): err is CloudKktGatewayError => err instanceof CloudKktGatewayError },
			{ name: "modul_kassa", fn: mapVatRateToModulKassaTag, errClassName: "CloudKktGatewayError", isExpectedError: (err): err is CloudKktGatewayError => err instanceof CloudKktGatewayError },
			{ name: "ofd_ru_ferma", fn: mapVatRateToFermaVat, errClassName: "OfdRuFermaGatewayError", isExpectedError: (err): err is CloudKktGatewayError => err instanceof OfdRuFermaGatewayError },
			{ name: "orange_data", fn: mapVatRateToOrangeDataTax, errClassName: "OrangeDataGatewayError", isExpectedError: (err): err is CloudKktGatewayError => err instanceof OrangeDataGatewayError },
		];
		for (const entry of all7Mappers) {
			for (const badRate of ["vat12", "vat12_112", "toString", "constructor"] as const) {
				assert.throws(
					() => entry.fn(badRate as Parameters<typeof mapVatRateToCloudKassirVat>[0]),
					(err: unknown) =>
						entry.isExpectedError(err) &&
						err.code === "CLOUD_KKT_FISCAL_INVARIANT_ERROR" &&
						err.statusCode === 400,
					`${entry.name} must reject ${badRate} with ${entry.errClassName}`,
				);
			}
		}

		// kkmserver RegisterCheck Tax percentages: https://kkmserver.ru/
		assert.equal(mapTag1199ToKkmServerTax(6), -1);
		assert.equal(mapTag1199ToKkmServerTax(5), 0);
		assert.equal(mapTag1199ToKkmServerTax(7), 5);
		assert.equal(mapTag1199ToKkmServerTax(8), 7);
		assert.equal(mapTag1199ToKkmServerTax(2), 10);
		assert.equal(mapTag1199ToKkmServerTax(1), 20);
		assert.equal(mapTag1199ToKkmServerTax(11), 22);
		assert.equal(mapTag1199ToKkmServerTax(9), 105);
		assert.equal(mapTag1199ToKkmServerTax(10), 107);
		assert.equal(mapTag1199ToKkmServerTax(4), 110);
		assert.equal(mapTag1199ToKkmServerTax(3), 120);
		assert.equal(mapTag1199ToKkmServerTax(12), 122);
		assert.throws(() => mapTag1199ToKkmServerTax(99), RangeError);

		// Fail-closed: OFD.ru Ferma, OrangeData (mTLS + X-Signature), Evotor, and CloudKassir without credentials
		// must reject locally without firing HTTP requests with mismatched payloads.
		const sampleReceipt = FiscalReceiptFactory.buildFfd12Receipt({
			patientId: "11111111-1111-1111-1111-111111111111",
			operationType: "income",
			taxationSystem: "usn_income",
			cashierFullName: "Кассир",
			cashKopecks: 100_000,
			electronicCardKopecks: 0,
			sbpKopecks: 0,
			prepaidKopecks: 0,
			creditKopecks: 0,
			totalKopecks: 100_000,
			taxDeductionSummaryCode: "code_1_standard",
			isCorrection: false,
			addendumConfirmed: false,
			items: [
				{
					name: "Консультация",
					priceKopecks: 100_000,
					quantity: 1,
					amountKopecks: 100_000,
					method: "full_payment",
					subject: "service",
					vatRate: "vat_none",
					measure: "piece",
					taxDeductionCode: "code_1_standard",
					medicalServiceCode804n: "B01.065.001",
					isUpsell: false,
					requiresAddendum: false,
					addendumConfirmed: false,
				},
			],
		});
		const callsBefore = recordedCalls.length;
		// Missing organizationId fails closed for wired OFD.ru Ferma & OrangeData without HTTP calls.
		for (const provider of ["ofd_ferma", "orange_data"] as const) {
			const res = await dispatchCloudOrMiddlewareReceipt(sampleReceipt, {
				provider,
				baseUrl,
				companyInn: "7707083893",
				externalRequestId: generateUuidV7(),
				allowTestLoopback: true,
			});
			assert.equal(res.success, false, `${provider} must fail closed without organizationId`);
			assert.equal(res.errorCode, "CLOUD_KKT_MISSING_ORGANIZATION_ID");
		}
		// With organizationId but missing credentials/mTLS PEMs -> CLOUD_KKT_NOT_CONFIGURED (0 HTTP calls).
		for (const provider of ["ofd_ferma", "orange_data"] as const) {
			const res = await dispatchCloudOrMiddlewareReceipt(sampleReceipt, {
				provider,
				baseUrl,
				organizationId: ORG_ID,
				companyInn: "7707083893",
				externalRequestId: generateUuidV7(),
				allowTestLoopback: true,
			});
			assert.equal(res.success, false, `${provider} must fail closed without credentials`);
			assert.equal(res.errorCode, "CLOUD_KKT_NOT_CONFIGURED");
		}
		// Evotor (read-only / MobCashier preorder) and unconfigured CloudKassir fail closed with UNSUPPORTED_PROVIDER_PROTOCOL.
		for (const provider of ["evotor", "evotor_cloud", "cloud_kassir"] as const) {
			const res = await dispatchCloudOrMiddlewareReceipt(sampleReceipt, {
				provider,
				baseUrl,
				companyInn: "7707083893",
				externalRequestId: generateUuidV7(),
				allowTestLoopback: true,
			});
			assert.equal(res.success, false, `${provider} must fail closed`);
			assert.equal(res.errorCode, "UNSUPPORTED_PROVIDER_PROTOCOL");
			assert.ok((res.errorMessage ?? "").length > 10);
		}
		assert.equal(recordedCalls.length, callsBefore, "No HTTP call may be sent for unconfigured or unsupported direct protocols");
	});

	it("8. Fail-closed Cloud KKT Vault decryption on real PG18: rejects corrupted ciphertext with 500 KKT_SECRET_DECRYPT_FAILED (zero env fallback/leak), and blocks process.env fallback unless explicitly opted in", async () => {
		const orgCorrupt = fixtureUuid("cloudKktVaultFailClosed", 1);
		const orgMissing = fixtureUuid("cloudKktVaultFailClosed", 2);
		const ownerUserId = fixtureUuid("cloudKktVaultFailClosed", 21);
		const prevPubId = process.env.CLOUDKASSIR_PUBLIC_ID;
		const prevSecret = process.env.CLOUDKASSIR_API_SECRET;
		const envSecret = "global-env-cloudkassir-must-not-bypass";
		process.env.CLOUDKASSIR_PUBLIC_ID = "pk_env_fallback";
		process.env.CLOUDKASSIR_API_SECRET = envSecret;

		await purgeFixtureOrganizations([orgCorrupt, orgMissing]);
		const probeApp = Fastify({ logger: false });
		await registerCloudKktRoutes(probeApp, {
			txRunnerFactory: (orgId) => ({
				runReadTx: (fn) => withTenantReadCtx(orgId, fn),
				runWriteTx: (fn) => withTenantWriteCtx(orgId, fn),
			}),
		});
		await probeApp.ready();

		try {
			for (const [orgId, name] of [
				[orgCorrupt, "Клиника битого ключа ККТ"],
				[orgMissing, "Клиника без ключа ККТ в сейфе"],
			] as const) {
				await withTenantWriteCtx(orgId, async (tx) => {
					await tx.insert(schema.organizations).values({
						id: orgId,
						name,
						inn: "7707083893",
					});
					await tx.insert(schema.clinics).values({
						id: fixtureUuid("cloudKktVaultFailClosed", orgId === orgCorrupt ? 11 : 12),
						organizationId: orgId,
						name,
						legalInn: "7707083893",
						timezone: "Europe/Moscow",
					});
				});
			}

			let staffToken = "";
			await withTenantWriteCtx(orgCorrupt, async (tx) => {
				await tx.insert(schema.users).values({
					id: ownerUserId,
					organizationId: orgCorrupt,
					fullName: "Владелец ККТ Тест",
					role: "owner",
					isActive: true,
				});
				const issued = await issueStaffSession({
					organizationId: orgCorrupt,
					user: {
						id: ownerUserId,
						fullName: "Владелец ККТ Тест",
						role: "owner",
					},
					tx,
				});
				staffToken = issued.staffToken;
				await tx.insert(clinicEncryptedSecrets).values({
					organizationId: orgCorrupt,
					scopeType: "org",
					scopeId: orgCorrupt,
					secretKey: "kkt.cloud_kassir.api_secret",
					providerGroup: "kkt",
					encryptedPayload: "corrupted:not-valid-aes-gcm-payload",
					encryptionKid: "corrupt-kid",
					maskedHint: "***bad",
				});
			});

			// Direct factory check: corrupted Vault row MUST throw KKT_SECRET_DECRYPT_FAILED (500, retryable: false)
			await assert.rejects(
				() =>
					withTenantReadCtx(orgCorrupt, (tx) =>
						loadClinicCloudKktContextInTx(tx, orgCorrupt, "cloud_kassir"),
					),
				(err: unknown) => {
					if (!(err instanceof CloudKktGatewayError)) return false;
					assert.equal(err instanceof CloudKktConfigError, false);
					assert.equal(err.code, "KKT_SECRET_DECRYPT_FAILED");
					assert.equal(err.statusCode, 500);
					assert.equal(err.retryable, false);
					assert.equal(err.message.includes(envSecret), false);
					assert.equal(err.message.includes("kkt.cloud_kassir.api_secret"), false);
					assert.equal(err.message.includes("corrupted:"), false);
					return true;
				},
			);

			// Route check: POST /api/fiscal/cloud/cloud_kassir/probe MUST return 500 KKT_SECRET_DECRYPT_FAILED
			const clinicToken = signToken(
				{ organizationId: orgCorrupt, type: "clinic" },
				authTokenSecret(),
				3600,
			);
			const probeRes = await probeApp.inject({
				method: "POST",
				url: "/api/fiscal/cloud/cloud_kassir/probe",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					Authorization: `Bearer ${staffToken}`,
				},
			});
			assert.equal(probeRes.statusCode, 500, probeRes.body);
			const probeJson = parseJsonBodySafe(probeRes.body);
			assert.equal(probeJson.ok, false);
			assert.equal(probeJson.errorCode, "KKT_SECRET_DECRYPT_FAILED");
			assert.equal(probeRes.body.includes(envSecret), false);
			assert.equal(probeRes.body.includes("kkt.cloud_kassir.api_secret"), false);

			// Missing Vault row (null) MUST fail closed by default (zero cross-tenant process.env leak).
			await assert.rejects(
				() =>
					withTenantReadCtx(orgMissing, (tx) =>
						loadClinicCloudKktContextInTx(tx, orgMissing, "cloud_kassir"),
					),
				(err: unknown) => err instanceof CloudKktConfigError,
			);
			// Explicit single-tenant dev/test DI opt-in (`allowEnvFallback: true`) keeps env fallback available.
			const missingCtx = await withTenantReadCtx(orgMissing, (tx) =>
				loadClinicCloudKktContextInTx(tx, orgMissing, "cloud_kassir", {
					allowEnvFallback: true,
				}),
			);
			assert.equal(missingCtx.providerCode, "cloud_kassir");
			if (missingCtx.providerConfig.providerCode === "cloud_kassir") {
				assert.equal(missingCtx.providerConfig.apiSecret, envSecret);
			}
		} finally {
			invalidateStaffSessionCache(ownerUserId, orgCorrupt);
			await probeApp.close();
			if (prevPubId === undefined) delete process.env.CLOUDKASSIR_PUBLIC_ID;
			else process.env.CLOUDKASSIR_PUBLIC_ID = prevPubId;
			if (prevSecret === undefined) delete process.env.CLOUDKASSIR_API_SECRET;
			else process.env.CLOUDKASSIR_API_SECRET = prevSecret;
			await purgeFixtureOrganizations([orgCorrupt, orgMissing]);
		}
	});

	it("returns honest DB paymentAddress (real address or undefined, never fabricated) for komtet_kassa, modul_kassa, ofd_ru_ferma, orange_data, and evotor_cloud", async () => {
		const orgWithAddr = fixtureUuid("cloudKktPaymentAddr", 1);
		const orgEmptyAddr = fixtureUuid("cloudKktPaymentAddr", 2);
		const envVars = {
			KOMTET_SHOP_ID: "synth-shop",
			KOMTET_SECRET_KEY: "synth-secret",
			KOMTET_QUEUE_ID: "synth-queue",
			MODULKASSA_USERNAME: "synth-user",
			MODULKASSA_PASSWORD: "synth-password",
			OFD_RU_FERMA_LOGIN: "synth-login",
			OFD_RU_FERMA_PASSWORD: "synth-ferma-password",
			ORANGE_DATA_CLIENT_CERT_PEM: "SYNTH-CERT",
			ORANGE_DATA_CLIENT_KEY_PEM: "SYNTH-KEY",
			ORANGE_DATA_SIGNATURE_PRIVATE_KEY_PEM: "SYNTH-SIG-KEY",
			EVOTOR_CLOUD_TOKEN: "synth-evotor-token",
			EVOTOR_STORE_UUID: "00000000-0000-4000-8000-000000000099",
		} as const;
		const savedEnv: Record<string, string | undefined> = {};
		for (const [k, v] of Object.entries(envVars)) {
			savedEnv[k] = process.env[k];
			process.env[k] = v;
		}
		try {
			await purgeFixtureOrganizations([orgWithAddr, orgEmptyAddr]);
			await withTenantWriteCtx(orgWithAddr, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: orgWithAddr,
					name: "Клиника с адресом ККТ",
					inn: "7707083893",
					legalAddress: "г. Казань, ул. Баумана, д. 10",
				});
				await tx.insert(schema.clinics).values({
					id: fixtureUuid("cloudKktPaymentAddr", 11),
					organizationId: orgWithAddr,
					name: "Филиал Казань",
					legalInn: "7707083893",
					address: "г. Казань, пр. Победы, д. 25",
					timezone: "Europe/Moscow",
				});
			});
			await withTenantWriteCtx(orgEmptyAddr, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: orgEmptyAddr,
					name: "Клиника без адреса ККТ",
					inn: "7707083893",
				});
				await tx.insert(schema.clinics).values({
					id: fixtureUuid("cloudKktPaymentAddr", 12),
					organizationId: orgEmptyAddr,
					name: "Филиал Без Адреса",
					legalInn: "7707083893",
					timezone: "Europe/Moscow",
				});
			});

			for (const provider of [
				"komtet_kassa",
				"modul_kassa",
				"ofd_ru_ferma",
				"orange_data",
				"evotor_cloud",
			] as const) {
				const ctxWithAddr = await withTenantReadCtx(orgWithAddr, (tx) =>
					loadClinicCloudKktContextInTx(tx, orgWithAddr, provider, {
						allowEnvFallback: true,
					}),
				);
				assert.equal(ctxWithAddr.paymentAddress, "г. Казань, пр. Победы, д. 25", provider);
				const ctxEmptyAddr = await withTenantReadCtx(orgEmptyAddr, (tx) =>
					loadClinicCloudKktContextInTx(tx, orgEmptyAddr, provider, {
						allowEnvFallback: true,
					}),
				);
				assert.equal(ctxEmptyAddr.paymentAddress, undefined, `${provider} must keep paymentAddress undefined when DB has no address`);
			}
		} finally {
			for (const k of Object.keys(envVars)) {
				const prev = savedEnv[k];
				if (prev === undefined) delete process.env[k];
				else process.env[k] = prev;
			}
			await purgeFixtureOrganizations([orgWithAddr, orgEmptyAddr]);
		}
	});

	it("9. Sanitizes 502 CLOUD_KKT_HTTP_ERROR (dispatch & status) and 400 INVALID_XML_SYNTAX without leaking internal details or XML PHI", async () => {
		const store = createSampleStore(baseUrl);
		const txRunner = createDrizzleTxHarness(store);
		const rawSecretErr = "ECONNREFUSED 10.0.0.5:8080 secret-kkt-token-999";
		const rawCyrillicSecretErr = "Ошибка связи: ECONNREFUSED 10.0.0.5:8080 secret-ru";
		let createCallIdx = 0;

		const app = Fastify({ logger: false });
		await registerCloudKktRoutes(app, {
			txRunnerFactory: () => txRunner,
			serviceDeps: {
				transport: { allowTestLoopback: true, timeoutMs: 5000 },
				allowEnvFallback: true,
				adapterFactory: () => ({
					providerCode: "cloud_kassir",
					createReceipt: async () => {
						createCallIdx += 1;
						throw new Error(createCallIdx === 1 ? rawSecretErr : rawCyrillicSecretErr);
					},
					getReceiptStatus: async () => {
						throw new Error(rawSecretErr);
					},
					healthProbe: async () => ({
						providerCode: "cloud_kassir",
						ok: true,
						latencyMs: 1,
						humanMessageRu: "OK",
					}),
				}),
			},
		});
		await registerEnterpriseData1cRoutes(app, {
			runReadTx: (_orgId, fn) => txRunner.runReadTx(fn),
		});

		const clinicToken = signToken(
			{ organizationId: ORG_ID, type: "clinic" },
			authTokenSecret(),
			3600,
		);
		const staffToken = signToken(
			{
				organizationId: ORG_ID,
				userId: "cloud-kkt-sanitize-owner",
				role: "owner",
			},
			authTokenSecret(),
			3600,
		);
		const headers = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			Authorization: `Bearer ${staffToken}`,
		};
		const receiptBody = {
			provider: "cloud_kassir",
			operationType: "income",
			customerContact: "patient@clinic.ru",
			tenders: {
				cashKopecks: 100_000,
				cardKopecks: 0,
				sbpKopecks: 0,
				advanceKopecks: 0,
				creditKopecks: 0,
			},
			items: [
				{
					name: "Консультация",
					unitPriceKopecks: 100_000,
					quantity: 1,
					vatRate: "vat_none",
					isMedicalArt149: true,
				},
			],
		};

		try {
			for (const attempt of [1, 2]) {
				const dispatchRes = await app.inject({
					method: "POST",
					url: "/api/fiscal/cloud/receipts",
					headers: { ...headers, "idempotency-key": generateUuidV7() },
					payload: receiptBody,
				});
				assert.equal(dispatchRes.statusCode, 502, `attempt ${attempt}: ${dispatchRes.body}`);
				const body = parseJsonBodySafe(dispatchRes.body);
				assert.equal(body.error, "CLOUD_KKT_HTTP_ERROR");
				assert.equal(typeof body.message, "string");
				assert.equal(dispatchRes.body.includes("ECONNREFUSED"), false);
				assert.equal(dispatchRes.body.includes("10.0.0.5"), false);
				assert.equal(dispatchRes.body.includes("8080"), false);
				assert.equal(dispatchRes.body.includes("secret"), false);
			}

			const statusRes = await app.inject({
				method: "GET",
				url: "/api/fiscal/cloud/cloud_kassir/status/rcpt-err-1",
				headers,
			});
			assert.equal(statusRes.statusCode, 502, statusRes.body);
			const statusBody = parseJsonBodySafe(statusRes.body);
			assert.equal(statusBody.error, "CLOUD_KKT_HTTP_ERROR");
			assert.equal(statusRes.body.includes("ECONNREFUSED"), false);
			assert.equal(statusRes.body.includes("10.0.0.5"), false);
			assert.equal(statusRes.body.includes("secret"), false);

			const xmlRes = await app.inject({
				method: "POST",
				url: "/api/v1/integrations/1c/enterprise-data/validate",
				headers,
				payload: {
					xml: "<broken><tag>C:\\secret\\patient.xml SECRET_PHI_TOKEN</wrong>",
				},
			});
			assert.equal(xmlRes.statusCode, 400, xmlRes.body);
			const xmlBody = parseJsonBodySafe(xmlRes.body);
			assert.equal(xmlBody.error, "INVALID_XML_SYNTAX");
			assert.equal(xmlBody.message, "Некорректный формат XML-файла.");
			assert.equal(xmlRes.body.includes("SECRET_PHI_TOKEN"), false);
			assert.equal(xmlRes.body.includes("patient.xml"), false);
			assert.equal(xmlRes.body.includes("Line:"), false);
			assert.equal(xmlRes.body.includes("Column:"), false);
		} finally {
			await app.close();
		}
	});
});
