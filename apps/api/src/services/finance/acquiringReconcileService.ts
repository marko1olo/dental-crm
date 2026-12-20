/**
 * acquiringReconcileService.ts — Wave W18 (DDL 0344)
 *
 * True streaming bank acquiring statement reconciliation (CSV, XLSX, JSON):
 * - ZERO `readFileSync` on statement payloads (4 GB RAM / HDD safe):
 *   - CSV -> `readline.createInterface` over Node `Readable`
 *   - XLSX -> temp stream + `streamXlsxSheetBatches` (`yauzl` + SAX)
 *   - JSON -> incremental UTF-8 chunked object/NDJSON parser
 * - Zero float money arithmetic (`parseDecimalRublesStringToKopecksBigInt` in pure BigInt)
 * - Exact matching rule: `RRN + Amount +- 0 kopecks + Date +- 1 calendar day` in `clinic.timezone`
 * - Tracks `grossKopecks`, `feeKopecks`, `netKopecks` and discrepancy statuses:
 *   `matched`, `missing_in_crm_bank_has_money`, `missing_in_bank_crm_fake_paid`, `amount_mismatch`
 */

import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import {
	formatDateKeyInTimeZone,
	resolveValidIanaTimeZone,
	shiftCalendarDay,
	todayDateKeyInTimeZone,
	type W18AcquiringFormat,
} from "@dental/shared";
import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import type { TenantTxRunner } from "../../core/routeFactories.js";
import {
	acquiringReconcileBatches,
	acquiringReconcileRows,
	type AcquiringReconcileDiscrepancyStatus,
	clinics,
	paymentExecutionSagas,
	payments,
} from "../../db/schema.js";
import { streamXlsxSheetBatches } from "../../migration/parsers/spreadsheet.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { toBigIntKopecks } from "../../lib/moneyBigint.js";

const logger = createApiLogger("acquiringReconcileService");

export class AcquiringReconcileError extends Error {
	readonly statusCode: number;
	readonly code: string;

	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "AcquiringReconcileError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

export interface ParsedBankAcquiringRow {
	readonly rowIndex: number;
	readonly rrn: string;
	readonly authCode: string | null;
	readonly terminalId: string | null;
	readonly grossKopecks: bigint;
	readonly feeKopecks: bigint;
	readonly netKopecks: bigint;
	readonly transactedDate: string | null;
	readonly transactedAtIso: string | null;
}

/**
 * Pure BigInt decimal-to-kopecks parser (zero IEEE-754 float math / zero `* 100`).
 * Examples: `"12 500,50 ₽"` -> `1250050n`, `"750.5"` -> `75050n`, `"-100"` -> `-10000n`.
 */
export function parseDecimalRublesStringToKopecksBigInt(raw: string): bigint {
	const cleaned = raw
		.replace(/\u00A0/g, "")
		.replace(/\s+/g, "")
		.replace(/(?:₽|RUB|RUR)/gi, "")
		.trim();

	if (cleaned.length === 0) return 0n;

	const normalized = cleaned.replace(/,/g, ".");
	const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(normalized);
	if (!match) {
		throw new AcquiringReconcileError(
			422,
			"INVALID_BANK_AMOUNT",
			`Некорректная сумма в банковском реестре: ${JSON.stringify(raw)}`,
		);
	}
	const sign = match[1] === "-" ? -1n : 1n;
	const wholePart = BigInt(match[2] ?? "0");
	const fracRaw = match[3] ?? "";
	const fracTwo = fracRaw.slice(0, 2).padEnd(2, "0");
	const baseKopecks = wholePart * 100n + BigInt(fracTwo);

	// Half-up round if 3rd fractional digit >= 5
	const thirdDigit = fracRaw.length > 2 ? Number(fracRaw[2]) : 0;
	const rounded = thirdDigit >= 5 ? baseKopecks + 1n : baseKopecks;
	return sign * rounded;
}

function normalizeRrn(raw: string | null | undefined): string {
	return (raw ?? "").trim().toUpperCase();
}

function parseBankDate(
	raw: string | null | undefined,
	timeZone: string,
): { readonly dateKey: string | null; readonly iso: string | null } {
	if (!raw) return { dateKey: null, iso: null };
	const trimmed = raw.trim();
	if (!trimmed) return { dateKey: null, iso: null };

	// DD.MM.YYYY or DD.MM.YYYY HH:mm:ss
	const ruMatch = /^(\d{2})\.(\d{2})\.(\d{4})(?:[\sT](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(
		trimmed,
	);
	if (ruMatch) {
		const fallbackYear = getClinicWallClockParts(
			new Date(),
			resolveValidIanaTimeZone(timeZone),
		).year;
		const yyyy = ruMatch[3] ?? String(fallbackYear);
		const mm = ruMatch[2] ?? "01";
		const dd = ruMatch[1] ?? "01";
		const dateKey = `${yyyy}-${mm}-${dd}`;
		const hh = ruMatch[4] ?? "12";
		const min = ruMatch[5] ?? "00";
		const ss = ruMatch[6] ?? "00";
		return { dateKey, iso: `${dateKey}T${hh}:${min}:${ss}Z` };
	}

	// YYYY-MM-DD exact date
	const isoDateOnly = /^(\d{4}-\d{2}-\d{2})$/.exec(trimmed);
	if (isoDateOnly) {
		return { dateKey: isoDateOnly[1] ?? null, iso: `${isoDateOnly[1]}T12:00:00Z` };
	}

	const parsed = new Date(trimmed);
	if (!Number.isNaN(parsed.getTime())) {
		return {
			dateKey: formatDateKeyInTimeZone(parsed, timeZone),
			iso: parsed.toISOString(),
		};
	}
	return { dateKey: null, iso: null };
}

function splitCsvLine(line: string, delimiter: string): string[] {
	const cells: string[] = [];
	let current = "";
	let inQuotes = false;
	for (let i = 0; i < line.length; i += 1) {
		const ch = line[i];
		if (ch === '"') {
			if (inQuotes && line[i + 1] === '"') {
				current += '"';
				i += 1;
			} else {
				inQuotes = !inQuotes;
			}
		} else if (ch === delimiter && !inQuotes) {
			cells.push(current.trim());
			current = "";
		} else {
			current += ch;
		}
	}
	cells.push(current.trim());
	return cells;
}

interface ColumnMap {
	readonly rrnIdx: number;
	readonly authIdx: number;
	readonly terminalIdx: number;
	readonly grossIdx: number;
	readonly feeIdx: number;
	readonly netIdx: number;
	readonly dateIdx: number;
}

function resolveColumnMap(headers: readonly string[]): ColumnMap {
	const find = (patterns: readonly RegExp[]): number =>
		headers.findIndex((h) => {
			const clean = h.replace(/^\uFEFF/, "").trim().toLowerCase();
			return patterns.some((re) => re.test(clean));
		});

	return {
		rrnIdx: find([/\brrn\b/, /^номер\s*rrn/, /^ссылка/, /^ref/, /^retrieval/]),
		authIdx: find([/auth/, /код\s*авториз/, /approval/]),
		terminalIdx: find([/terminal/, /терминал/, /tid/]),
		grossIdx: find([/gross/, /^сумма/, /amount/, /оборот/, /total/]),
		feeIdx: find([/fee/, /комис/, /commission/, /tariff/]),
		netIdx: find([/\bnet\b/, /к\s*зачисл/, /зачисл/, /payout/, /settlement/]),
		dateIdx: find([/^дата/, /date/, /transact/, /время/, /timestamp/]),
	};
}

function buildRowFromCells(
	cells: readonly string[],
	cols: ColumnMap,
	rowIndex: number,
	timeZone: string,
): ParsedBankAcquiringRow | null {
	const rrn = normalizeRrn(cols.rrnIdx >= 0 ? cells[cols.rrnIdx] : "");
	if (!rrn) return null;

	const rawGross = cols.grossIdx >= 0 ? (cells[cols.grossIdx] ?? "0") : "0";
	const rawFee = cols.feeIdx >= 0 ? (cells[cols.feeIdx] ?? "") : "";
	const rawNet = cols.netIdx >= 0 ? (cells[cols.netIdx] ?? "") : "";

	let gross = parseDecimalRublesStringToKopecksBigInt(rawGross);
	let fee = rawFee ? parseDecimalRublesStringToKopecksBigInt(rawFee) : 0n;
	let net = rawNet ? parseDecimalRublesStringToKopecksBigInt(rawNet) : gross - fee;

	if (!rawGross && rawNet) {
		gross = net + fee;
	} else if (rawNet && !rawFee) {
		fee = gross - net;
	} else if (rawFee && !rawNet) {
		net = gross - fee;
	}

	const rawDate = cols.dateIdx >= 0 ? cells[cols.dateIdx] : "";
	const parsedDate = parseBankDate(rawDate, timeZone);

	const rawAuth = cols.authIdx >= 0 ? cells[cols.authIdx] : undefined;
	const rawTerminal = cols.terminalIdx >= 0 ? cells[cols.terminalIdx] : undefined;
	return {
		rowIndex,
		rrn,
		authCode: rawAuth ? rawAuth.trim() : null,
		terminalId: rawTerminal ? rawTerminal.trim() : null,
		grossKopecks: gross,
		feeKopecks: fee,
		netKopecks: net,
		transactedDate: parsedDate.dateKey,
		transactedAtIso: parsedDate.iso,
	};
}

function parseJsonRecord(
	obj: unknown,
	rowIndex: number,
	timeZone: string,
): ParsedBankAcquiringRow | null {
	if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
	const getField = (keys: readonly string[]): string => {
		for (const k of keys) {
			const val = Reflect.get(obj, k);
			if (typeof val === "string" || typeof val === "number") {
				return String(val);
			}
		}
		return "";
	};

	const rrn = normalizeRrn(getField(["rrn", "RRN", "externalRrn", "referenceNumber"]));
	if (!rrn) return null;

	const grossKopecksRaw = Reflect.get(obj, "grossKopecks");
	const feeKopecksRaw = Reflect.get(obj, "feeKopecks");
	const netKopecksRaw = Reflect.get(obj, "netKopecks");

	const gross =
		typeof grossKopecksRaw === "number" || typeof grossKopecksRaw === "string"
			? toBigIntKopecks(grossKopecksRaw)
			: parseDecimalRublesStringToKopecksBigInt(
					getField(["gross", "amount", "sum", "grossRub"]),
				);
	const fee =
		typeof feeKopecksRaw === "number" || typeof feeKopecksRaw === "string"
			? toBigIntKopecks(feeKopecksRaw)
			: parseDecimalRublesStringToKopecksBigInt(getField(["fee", "commission", "feeRub"]));
	const net =
		typeof netKopecksRaw === "number" || typeof netKopecksRaw === "string"
			? toBigIntKopecks(netKopecksRaw)
			: getField(["net", "payout", "netRub"])
				? parseDecimalRublesStringToKopecksBigInt(getField(["net", "payout", "netRub"]))
				: gross - fee;

	const parsedDate = parseBankDate(
		getField(["transactedAt", "date", "transactedDate", "operationDate"]),
		timeZone,
	);

	const authCode = getField(["authCode", "approvalCode"]) || null;
	const terminalId = getField(["terminalId", "terminal"]) || null;

	return {
		rowIndex,
		rrn,
		authCode,
		terminalId,
		grossKopecks: gross,
		feeKopecks: fee,
		netKopecks: net,
		transactedDate: parsedDate.dateKey,
		transactedAtIso: parsedDate.iso,
	};
}

async function* streamCsvRows(
	stream: Readable,
	timeZone: string,
): AsyncGenerator<ParsedBankAcquiringRow, void, undefined> {
	const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
	let delimiter = ";";
	let cols: ColumnMap | null = null;
	let rowIndex = 0;

	try {
		for await (const rawLine of rl) {
			const clean = rawLine.replace(/^\uFEFF/, "").trim();
			if (!clean) continue;

			if (!cols) {
				const semiCount = (clean.match(/;/g) ?? []).length;
				const commaCount = (clean.match(/,/g) ?? []).length;
				const tabCount = (clean.match(/\t/g) ?? []).length;
				if (tabCount >= semiCount && tabCount >= commaCount && tabCount > 0) {
					delimiter = "\t";
				} else if (commaCount > semiCount) {
					delimiter = ",";
				} else {
					delimiter = ";";
				}
				const headers = splitCsvLine(clean, delimiter);
				cols = resolveColumnMap(headers);
				if (cols.rrnIdx < 0) {
					throw new AcquiringReconcileError(
						422,
						"MISSING_RRN_COLUMN",
						"В CSV-реестре не найдена колонка RRN.",
					);
				}
				continue;
			}

			rowIndex += 1;
			const cells = splitCsvLine(clean, delimiter);
			const parsed = buildRowFromCells(cells, cols, rowIndex, timeZone);
			if (parsed) yield parsed;
		}
	} finally {
		rl.close();
	}
}

async function* streamJsonObjectsFromReadable(
	stream: Readable,
	timeZone: string,
): AsyncGenerator<ParsedBankAcquiringRow, void, undefined> {
	stream.setEncoding("utf8");
	let inString = false;
	let escaped = false;
	let braceDepth = 0;
	let currentObj = "";
	let rowIndex = 0;
	const MAX_OBJ_CHARS = 256 * 1024;

	for await (const rawChunk of stream) {
		const chunk = typeof rawChunk === "string" ? rawChunk : String(rawChunk);
		for (let i = 0; i < chunk.length; i += 1) {
			const ch = chunk.charAt(i);
			if (!ch) continue;
			if (braceDepth > 0) {
				currentObj += ch;
				if (currentObj.length > MAX_OBJ_CHARS) {
					throw new AcquiringReconcileError(
						422,
						"JSON_OBJECT_TOO_LARGE",
						"Элемент JSON-реестра превышает допустимый лимит размера.",
					);
				}
			}

			if (inString) {
				if (escaped) {
					escaped = false;
				} else if (ch === "\\") {
					escaped = true;
				} else if (ch === '"') {
					inString = false;
				}
				continue;
			}

			if (ch === '"') {
				inString = true;
				continue;
			}

			if (ch === "{") {
				if (braceDepth === 0) {
					currentObj = "{";
				}
				braceDepth += 1;
			} else if (ch === "}") {
				if (braceDepth > 0) {
					braceDepth -= 1;
					if (braceDepth === 0) {
						let obj: unknown;
						try {
							obj = JSON.parse(currentObj);
						} catch (err) {
							logger.warn(
								{ err: safeLogError(err) },
								"Failed to parse JSON acquiring row",
							);
							throw new AcquiringReconcileError(
								422,
								"INVALID_JSON_STATEMENT",
								"Некорректный JSON-объект в банковском реестре.",
							);
						}
						currentObj = "";
						// Unwrap envelope `{ rows: [...] }` only if outer root object contains rows array without rrn
						const rrnDirect =
							obj && typeof obj === "object" ? Reflect.get(obj, "rrn") ?? Reflect.get(obj, "RRN") : undefined;
						if (rrnDirect === undefined && obj && typeof obj === "object") {
							const nestedRows = Reflect.get(obj, "rows") ?? Reflect.get(obj, "transactions");
							if (Array.isArray(nestedRows)) {
								for (const item of nestedRows) {
									rowIndex += 1;
									const parsedNested = parseJsonRecord(item, rowIndex, timeZone);
									if (parsedNested) yield parsedNested;
								}
								continue;
							}
						}
						rowIndex += 1;
						const parsed = parseJsonRecord(obj, rowIndex, timeZone);
						if (parsed) yield parsed;
					}
				}
			}
		}
	}
}

async function* streamXlsxRowsFromStreamOrPath(
	source: { readonly filePath?: string | undefined; readonly stream?: Readable | undefined },
	timeZone: string,
): AsyncGenerator<ParsedBankAcquiringRow, void, undefined> {
	let targetPath = source.filePath;
	let tempFileCreated = false;
	if (!targetPath) {
		if (!source.stream) {
			throw new AcquiringReconcileError(422, "EMPTY_XLSX_STREAM", "Пустой поток XLSX");
		}
		targetPath = path.join(os.tmpdir(), `dente-acq-${randomUUID()}.xlsx`);
		tempFileCreated = true;
		await pipeline(source.stream, createWriteStream(targetPath));
	}

	try {
		let cols: ColumnMap | null = null;
		let rowIndex = 0;
		for await (const batch of streamXlsxSheetBatches(targetPath, {
			batchRows: 250,
			sheetIndex: 0,
		})) {
			if (!cols) {
				cols = resolveColumnMap(batch.columns);
				if (cols.rrnIdx < 0) {
					throw new AcquiringReconcileError(
						422,
						"MISSING_RRN_COLUMN",
						"В XLSX-реестре не найдена колонка RRN.",
					);
				}
			}
			for (const cells of batch.rows) {
				rowIndex += 1;
				const parsed = buildRowFromCells(cells, cols, rowIndex, timeZone);
				if (parsed) yield parsed;
			}
		}
	} finally {
		if (tempFileCreated && targetPath) {
			await unlink(targetPath).catch((err) => {
				logger.warn(
					{ err: safeLogError(err), targetPath },
					"Failed to cleanup temp acquiring XLSX file",
				);
			});
		}
	}
}

export interface ReconcileAcquiringBatchResult {
	readonly batchId: string;
	readonly replayed: boolean;
	readonly bankProvider: string;
	readonly sourceFormat: W18AcquiringFormat;
	readonly sourceFilename: string;
	readonly sourceSha256: string;
	readonly reconciliationDate: string;
	readonly totalRows: number;
	readonly matchedCount: number;
	readonly missingInCrmCount: number;
	readonly missingInBankCount: number;
	readonly amountMismatchCount: number;
	readonly grossTotalKopecks: bigint;
	readonly feeTotalKopecks: bigint;
	readonly netTotalKopecks: bigint;
	readonly discrepancyTotalKopecks: bigint;
	readonly rows: ReadonlyArray<{
		readonly id: string;
		readonly rowIndex: number;
		readonly externalRrn: string | null;
		readonly grossKopecks: bigint;
		readonly feeKopecks: bigint;
		readonly netKopecks: bigint;
		readonly transactedDate: string | null;
		readonly matchedPaymentId: string | null;
		readonly crmAmountKopecks: bigint | null;
		readonly amountDeltaKopecks: bigint;
		readonly discrepancyStatus: AcquiringReconcileDiscrepancyStatus;
		readonly details: string | null;
	}>;
}

function isDateWithinOneCalendarDay(
	bankDateKey: string | null,
	crmDateKey: string,
): boolean {
	if (!bankDateKey) return true;
	const prevDay = shiftCalendarDay(crmDateKey, -1);
	const nextDay = shiftCalendarDay(crmDateKey, 1);
	return bankDateKey === crmDateKey || bankDateKey === prevDay || bankDateKey === nextDay;
}

function extractRrnFromFiscalJson(fiscalReceipt: unknown): string {
	if (!fiscalReceipt || typeof fiscalReceipt !== "object") return "";
	const raw =
		Reflect.get(fiscalReceipt, "rrn") ??
		Reflect.get(fiscalReceipt, "RRN") ??
		Reflect.get(fiscalReceipt, "externalRrn");
	return typeof raw === "string" ? normalizeRrn(raw) : "";
}

/**
 * Reconciles a streaming CSV/XLSX/JSON bank statement against CRM card/online payments
 * using short read/write DB transactions (zero TX held while streaming/parsing).
 */
export async function reconcileAcquiringStatementStream(params: {
	readonly runReadTx: TenantTxRunner;
	readonly runWriteTx: TenantTxRunner;
	readonly organizationId: string;
	readonly clinicId: string;
	readonly userId?: string | null | undefined;
	readonly bankProvider: string;
	readonly sourceFormat: W18AcquiringFormat;
	readonly sourceFilename: string;
	readonly reconciliationDate?: string | undefined;
	readonly stream?: Readable | undefined;
	readonly filePath?: string | undefined;
}): Promise<ReconcileAcquiringBatchResult> {
	// Step 1 (Short READ TX): get clinic timezone
	const clinicMeta = await params.runReadTx(async (tx) => {
		const [clinic] = await tx
			.select({ id: clinics.id, timezone: clinics.timezone })
			.from(clinics)
			.where(
				and(
					eq(clinics.organizationId, params.organizationId),
					eq(clinics.id, params.clinicId),
				),
			)
			.limit(1);
		return clinic ?? null;
	});

	if (!clinicMeta) {
		throw new AcquiringReconcileError(
			404,
			"CLINIC_NOT_FOUND",
			"Филиал не найден в текущей организации.",
		);
	}
	const timeZone = resolveValidIanaTimeZone(clinicMeta.timezone);
	const fallbackDateKey =
		params.reconciliationDate ?? todayDateKeyInTimeZone(timeZone);

	// Step 2 (STRICTLY OFF-TX): Stream + hash + parse bank statement
	const hasher = createHash("sha256");
	const resolvedStream = params.filePath
		? createReadStream(params.filePath)
		: params.stream;
	if (!resolvedStream) {
		throw new AcquiringReconcileError(
			422,
			"MISSING_STREAM",
			"Не передан поток файла банковского реестра.",
		);
	}
	const nonNullStream: Readable = resolvedStream;

	// Tee hashed bytes cleanly without full-file buffering
	async function* hashedIterable(): AsyncGenerator<Buffer, void, undefined> {
		for await (const chunk of nonNullStream) {
			const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
			hasher.update(buf);
			yield buf;
		}
	}

	const hashedReadable = Readable.from(hashedIterable());
	const parsedRows: ParsedBankAcquiringRow[] = [];

	if (params.sourceFormat === "csv") {
		for await (const row of streamCsvRows(hashedReadable, timeZone)) {
			parsedRows.push(row);
		}
	} else if (params.sourceFormat === "json") {
		for await (const row of streamJsonObjectsFromReadable(hashedReadable, timeZone)) {
			parsedRows.push(row);
		}
	} else {
		// XLSX: stream into temp file via hashedReadable (unless already filePath, still compute hash via stream first)
		const tmpXlsx = path.join(os.tmpdir(), `dente-acq-in-${randomUUID()}.xlsx`);
		await pipeline(hashedReadable, createWriteStream(tmpXlsx));
		try {
			for await (const row of streamXlsxRowsFromStreamOrPath({ filePath: tmpXlsx }, timeZone)) {
				parsedRows.push(row);
			}
		} finally {
			await unlink(tmpXlsx).catch((err) => {
				logger.warn(
					{ err: safeLogError(err), tmpXlsx },
					"Failed to cleanup temp hashed XLSX",
				);
			});
		}
	}

	const sourceSha256 = hasher.digest("hex");

	// Compute date window across bank rows (+-1 calendar day)
	let minDate = fallbackDateKey;
	let maxDate = fallbackDateKey;
	for (const r of parsedRows) {
		if (r.transactedDate) {
			if (r.transactedDate < minDate) minDate = r.transactedDate;
			if (r.transactedDate > maxDate) maxDate = r.transactedDate;
		}
	}
	const windowStartStr = `${shiftCalendarDay(minDate, -2)}T00:00:00Z`;
	const windowEndStr = `${shiftCalendarDay(maxDate, 2)}T23:59:59Z`;

	// Step 3 (Short READ TX): check idempotent SHA-256 & load CRM card/online payments
	const lookupResult = await params.runReadTx(async (tx) => {
		const [existingBatch] = await tx
			.select()
			.from(acquiringReconcileBatches)
			.where(
				and(
					eq(acquiringReconcileBatches.organizationId, params.organizationId),
					eq(acquiringReconcileBatches.clinicId, params.clinicId),
					eq(acquiringReconcileBatches.sourceSha256, sourceSha256),
				),
			)
			.limit(1);

		if (existingBatch) {
			const existingRows = await tx
				.select()
				.from(acquiringReconcileRows)
				.where(
					and(
						eq(acquiringReconcileRows.organizationId, params.organizationId),
						eq(acquiringReconcileRows.batchId, existingBatch.id),
					),
				)
				.orderBy(acquiringReconcileRows.rowIndex);
			return { existingBatch, existingRows, candidates: [] };
		}

		const candidates = await tx
			.select({
				paymentId: payments.id,
				amountKopecks: payments.amountKopecks,
				paidAt: payments.paidAt,
				fiscalReceipt: payments.fiscalReceipt,
				sagaRrn: paymentExecutionSagas.rrn,
				sagaAuthCode: paymentExecutionSagas.authCode,
			})
			.from(payments)
			.leftJoin(
				paymentExecutionSagas,
				and(
					eq(paymentExecutionSagas.organizationId, params.organizationId),
					eq(paymentExecutionSagas.paymentId, payments.id),
				),
			)
			.where(
				and(
					eq(payments.organizationId, params.organizationId),
					eq(payments.clinicId, params.clinicId),
					inArray(payments.method, ["card", "online", "split"]),
					eq(payments.status, "paid"),
					gte(payments.paidAt, new Date(windowStartStr)),
					lte(payments.paidAt, new Date(windowEndStr)),
				),
			);

		return { existingBatch: null, existingRows: [], candidates };
	});

	if (lookupResult.existingBatch) {
		const b = lookupResult.existingBatch;
		return {
			batchId: b.id,
			replayed: true,
			bankProvider: b.bankProvider,
			sourceFormat: b.sourceFormat,
			sourceFilename: b.sourceFilename,
			sourceSha256: b.sourceSha256,
			reconciliationDate: b.reconciliationDate,
			totalRows: b.totalRows,
			matchedCount: b.matchedCount,
			missingInCrmCount: b.missingInCrmCount,
			missingInBankCount: b.missingInBankCount,
			amountMismatchCount: lookupResult.existingRows.filter(
				(r) => r.discrepancyStatus === "amount_mismatch",
			).length,
			grossTotalKopecks: b.grossTotalKopecks,
			feeTotalKopecks: b.feeTotalKopecks,
			netTotalKopecks: b.netTotalKopecks,
			discrepancyTotalKopecks: b.discrepancyTotalKopecks,
			rows: lookupResult.existingRows.map((r) => ({
				id: r.id,
				rowIndex: r.rowIndex,
				externalRrn: r.externalRrn,
				grossKopecks: r.grossKopecks,
				feeKopecks: r.feeKopecks,
				netKopecks: r.netKopecks,
				transactedDate: r.transactedDate,
				matchedPaymentId: r.matchedPaymentId,
				crmAmountKopecks: r.crmAmountKopecks,
				amountDeltaKopecks: r.amountDeltaKopecks,
				discrepancyStatus: r.discrepancyStatus,
				details: r.details,
			})),
		};
	}

	// Step 4 (Pure in-memory BigInt matching: RRN + Amount +-0 kop + Date +-1d in clinicTimezone)
	interface CrmCandidate {
		readonly paymentId: string;
		readonly amountKopecks: bigint;
		readonly dateKey: string;
		readonly rrn: string;
		matched: boolean;
	}

	const crmByRrn = new Map<string, CrmCandidate[]>();
	const allCandidates: CrmCandidate[] = [];

	for (const cand of lookupResult.candidates) {
		const rrn = normalizeRrn(cand.sagaRrn) || extractRrnFromFiscalJson(cand.fiscalReceipt);
		const dateKey = formatDateKeyInTimeZone(cand.paidAt, timeZone);
		const entry: CrmCandidate = {
			paymentId: cand.paymentId,
			amountKopecks: toBigIntKopecks(cand.amountKopecks),
			dateKey,
			rrn,
			matched: false,
		};
		allCandidates.push(entry);
		if (rrn) {
			const bucket = crmByRrn.get(rrn);
			if (bucket) {
				bucket.push(entry);
			} else {
				crmByRrn.set(rrn, [entry]);
			}
		}
	}

	let matchedCount = 0;
	let missingInCrmCount = 0;
	let missingInBankCount = 0;
	let amountMismatchCount = 0;
	let grossTotalKopecks = 0n;
	let feeTotalKopecks = 0n;
	let netTotalKopecks = 0n;
	let discrepancyTotalKopecks = 0n;

	interface PreparedReconcileRow {
		readonly rowIndex: number;
		readonly externalRrn: string | null;
		readonly authCode: string | null;
		readonly terminalId: string | null;
		readonly grossKopecks: bigint;
		readonly feeKopecks: bigint;
		readonly netKopecks: bigint;
		readonly transactedAt: Date | null;
		readonly transactedDate: string | null;
		readonly matchedPaymentId: string | null;
		readonly crmAmountKopecks: bigint | null;
		readonly amountDeltaKopecks: bigint;
		readonly discrepancyStatus: AcquiringReconcileDiscrepancyStatus;
		readonly details: string | null;
	}

	const preparedRows: PreparedReconcileRow[] = [];

	for (const row of parsedRows) {
		grossTotalKopecks += row.grossKopecks;
		feeTotalKopecks += row.feeKopecks;
		netTotalKopecks += row.netKopecks;

		const rrnCandidates = (crmByRrn.get(row.rrn) ?? []).filter(
			(c) => !c.matched && isDateWithinOneCalendarDay(row.transactedDate, c.dateKey),
		);

		const exactMatch = rrnCandidates.find((c) => c.amountKopecks === row.grossKopecks);
		if (exactMatch) {
			exactMatch.matched = true;
			matchedCount += 1;
			preparedRows.push({
				rowIndex: row.rowIndex,
				externalRrn: row.rrn,
				authCode: row.authCode,
				terminalId: row.terminalId,
				grossKopecks: row.grossKopecks,
				feeKopecks: row.feeKopecks,
				netKopecks: row.netKopecks,
				transactedAt: row.transactedAtIso ? new Date(row.transactedAtIso) : null,
				transactedDate: row.transactedDate,
				matchedPaymentId: exactMatch.paymentId,
				crmAmountKopecks: exactMatch.amountKopecks,
				amountDeltaKopecks: 0n,
				discrepancyStatus: "matched",
				details: "Совпадение по коду операции, сумме и дате (±1 дн.)",
			});
			continue;
		}

		const mismatchMatch = rrnCandidates[0];
		if (mismatchMatch) {
			mismatchMatch.matched = true;
			amountMismatchCount += 1;
			const delta = row.grossKopecks - mismatchMatch.amountKopecks;
			discrepancyTotalKopecks += delta < 0n ? -delta : delta;
			preparedRows.push({
				rowIndex: row.rowIndex,
				externalRrn: row.rrn,
				authCode: row.authCode,
				terminalId: row.terminalId,
				grossKopecks: row.grossKopecks,
				feeKopecks: row.feeKopecks,
				netKopecks: row.netKopecks,
				transactedAt: row.transactedAtIso ? new Date(row.transactedAtIso) : null,
				transactedDate: row.transactedDate,
				matchedPaymentId: mismatchMatch.paymentId,
				crmAmountKopecks: mismatchMatch.amountKopecks,
				amountDeltaKopecks: delta,
				discrepancyStatus: "amount_mismatch",
				details: `Расхождение суммы по коду операции ${row.rrn}: банк=${row.grossKopecks.toString()} коп., касса=${mismatchMatch.amountKopecks.toString()} коп.`,
			});
			continue;
		}

		missingInCrmCount += 1;
		discrepancyTotalKopecks += row.grossKopecks < 0n ? -row.grossKopecks : row.grossKopecks;
		preparedRows.push({
			rowIndex: row.rowIndex,
			externalRrn: row.rrn,
			authCode: row.authCode,
			terminalId: row.terminalId,
			grossKopecks: row.grossKopecks,
			feeKopecks: row.feeKopecks,
			netKopecks: row.netKopecks,
			transactedAt: row.transactedAtIso ? new Date(row.transactedAtIso) : null,
			transactedDate: row.transactedDate,
			matchedPaymentId: null,
			crmAmountKopecks: null,
			amountDeltaKopecks: row.grossKopecks,
			discrepancyStatus: "missing_in_crm_bank_has_money",
			details: `Деньги поступили по банку (код операции ${row.rrn}), но оплата не проведена в кассе`,
		});
	}

	// CRM card/online payments inside the bank statement's active date range with no bank match
	let syntheticRowIndex = parsedRows.length;
	for (const cand of allCandidates) {
		if (cand.matched) continue;
		if (cand.dateKey < minDate || cand.dateKey > maxDate) continue;
		syntheticRowIndex += 1;
		missingInBankCount += 1;
		discrepancyTotalKopecks += cand.amountKopecks;
		preparedRows.push({
			rowIndex: syntheticRowIndex,
			externalRrn: cand.rrn || null,
			authCode: null,
			terminalId: null,
			grossKopecks: 0n,
			feeKopecks: 0n,
			netKopecks: 0n,
			transactedAt: null,
			transactedDate: cand.dateKey,
			matchedPaymentId: cand.paymentId,
			crmAmountKopecks: cand.amountKopecks,
			amountDeltaKopecks: -cand.amountKopecks,
			discrepancyStatus: "missing_in_bank_crm_fake_paid",
			details: "Оплата отмечена в кассе, но не найдена в выписке банка",
		});
	}

	// Step 5 (Short WRITE TX): persist batch + chunked rows (<= 250 rows/insert)
	const persisted = await params.runWriteTx(async (tx) => {
		const [batch] = await tx
			.insert(acquiringReconcileBatches)
			.values({
				organizationId: params.organizationId,
				clinicId: params.clinicId,
				bankProvider: params.bankProvider,
				sourceFormat: params.sourceFormat,
				sourceFilename: params.sourceFilename,
				sourceSha256,
				reconciliationDate: fallbackDateKey,
				totalRows: preparedRows.length,
				matchedCount,
				missingInCrmCount,
				missingInBankCount,
				grossTotalKopecks,
				feeTotalKopecks,
				netTotalKopecks,
				discrepancyTotalKopecks,
				status: "completed",
				uploadedByUserId: params.userId ?? null,
			})
			.returning();

		if (!batch) {
			throw new Error("Не удалось сохранить батч сверки эквайринга");
		}

		const insertedRows: Array<typeof acquiringReconcileRows.$inferSelect> = [];
		const CHUNK_SIZE = 250;
		for (let i = 0; i < preparedRows.length; i += CHUNK_SIZE) {
			const chunk = preparedRows.slice(i, i + CHUNK_SIZE);
			const rowsChunk = await tx
				.insert(acquiringReconcileRows)
				.values(
					chunk.map((r) => ({
						organizationId: params.organizationId,
						clinicId: params.clinicId,
						batchId: batch.id,
						rowIndex: r.rowIndex,
						externalRrn: r.externalRrn,
						authCode: r.authCode,
						terminalId: r.terminalId,
						grossKopecks: r.grossKopecks,
						feeKopecks: r.feeKopecks,
						netKopecks: r.netKopecks,
						transactedAt: r.transactedAt,
						transactedDate: r.transactedDate,
						matchedPaymentId: r.matchedPaymentId,
						crmAmountKopecks: r.crmAmountKopecks,
						amountDeltaKopecks: r.amountDeltaKopecks,
						discrepancyStatus: r.discrepancyStatus,
						details: r.details,
					})),
				)
				.returning();
			insertedRows.push(...rowsChunk);
		}

		return { batch, insertedRows };
	});

	return {
		batchId: persisted.batch.id,
		replayed: false,
		bankProvider: persisted.batch.bankProvider,
		sourceFormat: persisted.batch.sourceFormat,
		sourceFilename: persisted.batch.sourceFilename,
		sourceSha256: persisted.batch.sourceSha256,
		reconciliationDate: persisted.batch.reconciliationDate,
		totalRows: persisted.batch.totalRows,
		matchedCount: persisted.batch.matchedCount,
		missingInCrmCount: persisted.batch.missingInCrmCount,
		missingInBankCount: persisted.batch.missingInBankCount,
		amountMismatchCount,
		grossTotalKopecks: persisted.batch.grossTotalKopecks,
		feeTotalKopecks: persisted.batch.feeTotalKopecks,
		netTotalKopecks: persisted.batch.netTotalKopecks,
		discrepancyTotalKopecks: persisted.batch.discrepancyTotalKopecks,
		rows: persisted.insertedRows.map((r) => ({
			id: r.id,
			rowIndex: r.rowIndex,
			externalRrn: r.externalRrn,
			grossKopecks: r.grossKopecks,
			feeKopecks: r.feeKopecks,
			netKopecks: r.netKopecks,
			transactedDate: r.transactedDate,
			matchedPaymentId: r.matchedPaymentId,
			crmAmountKopecks: r.crmAmountKopecks,
			amountDeltaKopecks: r.amountDeltaKopecks,
			discrepancyStatus: r.discrepancyStatus,
			details: r.details,
		})),
	};
}

export async function listAcquiringReconcileBatchesInTx(
	tx: TenantDb,
	organizationId: string,
	clinicId?: string | undefined,
	limit = 20,
): Promise<{
	readonly batches: ReadonlyArray<typeof acquiringReconcileBatches.$inferSelect>;
	readonly latestRows: ReadonlyArray<typeof acquiringReconcileRows.$inferSelect>;
}> {
	const batches = await tx
		.select()
		.from(acquiringReconcileBatches)
		.where(
			clinicId
				? and(
						eq(acquiringReconcileBatches.organizationId, organizationId),
						eq(acquiringReconcileBatches.clinicId, clinicId),
					)
				: eq(acquiringReconcileBatches.organizationId, organizationId),
		)
		.orderBy(desc(acquiringReconcileBatches.createdAt))
		.limit(Math.max(1, Math.min(limit, 50)));

	const latestBatchId = batches[0]?.id;
	const latestRows = latestBatchId
		? await tx
				.select()
				.from(acquiringReconcileRows)
				.where(
					and(
						eq(acquiringReconcileRows.organizationId, organizationId),
						eq(acquiringReconcileRows.batchId, latestBatchId),
					),
				)
				.orderBy(acquiringReconcileRows.rowIndex)
				.limit(200)
		: [];

	return { batches, latestRows };
}
