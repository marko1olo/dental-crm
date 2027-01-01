/**
 * importClinicDataFileTool.ts — Пакетный импорт данных клиники (прейскурант или пациенты) из CSV/JSON на локальном ПК.
 * Мандаты: 8b, 8e (2-фазный Guard), 8n (соло-практика), 8x (живой язык), 8bs (переиспользование encoding/parsers из migration/).
 */

import { asc, eq } from "drizzle-orm";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { withSavepoint } from "../../../db/rls.js";
import { clinics, organizations } from "../../../db/schema.js";
import { decodeSourceBuffer } from "../../../migration/encoding.js";
import { parseDelimited } from "../../../migration/parsers/delimited.js";
import { parseJsonSource } from "../../../migration/parsers/structured.js";
import { aiLogger } from "../../aiLogger.js";
import { isPathSafeAsync } from "../desktopSystemTools.js";
import { type DentalToolContext, type DentalToolEntry, createOpenAIToolDefinition } from "../types.js";
import { withToolTenantDb } from "./dbTypes.js";
import { checkToolPermissionWithOverrides } from "./domainToolGuards.js";
import { importPatientsRows, importPricelistRows } from "./importDataHelpers.js";

export * from "./csvParser.js";

export const MAX_IMPORT_FILE_BYTES = 50 * 1024 * 1024; // 50 MiB hard cap

class ImportFileSizeLimitError extends Error {
	readonly actualBytes: number;
	readonly maxBytes: number;

	constructor(actualBytes: number, maxBytes: number) {
		super(`File exceeds ${maxBytes} bytes (read ${actualBytes})`);
		this.name = "ImportFileSizeLimitError";
		this.actualBytes = actualBytes;
		this.maxBytes = maxBytes;
	}
}

export const importClinicDataFileSchema = z.object({
	filePath: z
		.string()
		.min(1, "Укажите путь к файлу")
		.describe("Абсолютный путь к файлу данных на локальном ПК (CSV, JSON, JSONL; до 50 МБ)"),
	entityType: z.enum(["pricelist", "patients"]).describe("Тип данных ('pricelist' или 'patients')"),
	fileFormat: z.enum(["csv", "json", "auto"]).default("auto").describe("Формат файла"),
	delimiter: z.string().optional().describe("Разделитель колонок CSV"),
	dryRun: z.boolean().default(false).describe("Проверка строк без записи в базу"),
});

export type ImportClinicDataFileInput = z.input<typeof importClinicDataFileSchema>;

async function readFileBufferWithLimit(filePath: string, maxBytes: number): Promise<Buffer> {
	const chunks: Buffer[] = [];
	let totalBytes = 0;
	const stream = fs.createReadStream(filePath);
	try {
		for await (const rawChunk of stream) {
			const buf = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
			totalBytes += buf.byteLength;
			if (totalBytes > maxBytes) {
				stream.destroy();
				throw new ImportFileSizeLimitError(totalBytes, maxBytes);
			}
			chunks.push(buf);
		}
		return Buffer.concat(chunks, totalBytes);
	} finally {
		if (!stream.destroyed) {
			stream.destroy();
		}
	}
}

function tableRowsToRecords(
	columns: readonly string[],
	rows: readonly (readonly string[])[],
): Array<Record<string, unknown>> {
	const out: Array<Record<string, unknown>> = [];
	for (const row of rows) {
		const record: Record<string, unknown> = {};
		for (let i = 0; i < columns.length; i += 1) {
			const col = columns[i];
			if (!col) continue;
			const val = (row[i] ?? "").trim();
			record[col] = val;
			record[col.toLowerCase()] = val;
		}
		out.push(record);
	}
	return out;
}

function formatSizeMb(bytes: number): string {
	return (bytes / (1024 * 1024)).toFixed(1);
}

export async function handleImportClinicDataFile(args: ImportClinicDataFileInput, context: DentalToolContext) {
	if (context.runtimeMode !== undefined && context.runtimeMode !== "desktop_native") {
		return {
			success: false,
			code: "DESKTOP_DENIED",
			error:
				"Импорт по пути файла на ПК доступен только в настольной версии DENTE Desktop. В браузере загрузите файл через раздел «Настройки → Перенос данных».",
			availableInWeb: false,
			availableInAndroid: false,
		};
	}

	const parsedArgs = importClinicDataFileSchema.parse(args);
	const denied = await checkToolPermissionWithOverrides(
		context,
		parsedArgs.entityType === "pricelist" ? "settings.write" : "patients.write",
		{ allowSoloDoctorOverride: true },
	);
	if (denied) return denied;
	const normalizedPath = path.normalize(parsedArgs.filePath);

	if (!(await isPathSafeAsync(normalizedPath))) {
		return {
			success: false,
			error: "Отказ безопасности: доступ к этой папке запрещён. Выберите файл в рабочей папке клиники.",
		};
	}

	let stat: fs.Stats;
	try {
		stat = await fs.promises.stat(normalizedPath);
	} catch (err) {
		const code = typeof err === "object" && err !== null && "code" in err ? String(err.code) : "";
		if (code === "ENOENT" || code === "ENOTDIR") {
			return {
				success: false,
				error: `Файл для импорта не найден по пути: '${normalizedPath}'. Проверьте путь и повторите.`,
			};
		}
		const message = err instanceof Error ? err.message : String(err);
		aiLogger.warn("ImportClinicDataFileTool", "Failed to stat clinic import file", err, { filePath: normalizedPath });
		return { success: false, error: `Не удалось открыть файл импорта: ${message}` };
	}

	if (!stat.isFile()) {
		return { success: false, error: "Указанный путь не является обычным файлом. Выберите файл CSV или JSON." };
	}
	if (stat.size > MAX_IMPORT_FILE_BYTES) {
		return {
			success: false,
			error: `Файл слишком большой (${formatSizeMb(stat.size)} МБ). Прямой импорт принимает файлы до 50 МБ — разделите выгрузку или откройте мастер переноса данных.`,
		};
	}

	const orgId = context.organizationId;
	const ext = path.extname(normalizedPath).toLowerCase();
	const isJson =
		parsedArgs.fileFormat === "json" ||
		(parsedArgs.fileFormat === "auto" && (ext === ".json" || ext === ".jsonl" || ext === ".ndjson"));

	let rawBuffer: Buffer;
	try {
		rawBuffer = await readFileBufferWithLimit(normalizedPath, MAX_IMPORT_FILE_BYTES);
	} catch (err) {
		if (err instanceof ImportFileSizeLimitError) {
			return {
				success: false,
				error: "Файл превысил ограничение 50 МБ во время чтения. Разделите выгрузку или откройте мастер переноса данных.",
			};
		}
		const message = err instanceof Error ? err.message : String(err);
		aiLogger.warn("ImportClinicDataFileTool", "Failed to stream clinic import file", err, { filePath: normalizedPath });
		return { success: false, error: `Не удалось прочитать файл импорта: ${message}` };
	}

	const decoded = decodeSourceBuffer(rawBuffer);
	const warnings: string[] = [...decoded.warnings];
	let records: Array<Record<string, unknown>> = [];
	let raggedRowNumbers: number[] = [];

	if (isJson) {
		try {
			const parsed = parseJsonSource(decoded.text);
			warnings.push(...parsed.warnings);
			records = tableRowsToRecords(parsed.columns, parsed.rows);
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			aiLogger.warn("ImportClinicDataFileTool", "Failed to parse JSON clinic import file", err, { filePath: normalizedPath });
			return { success: false, error: `Не удалось разобрать JSON: ${message}` };
		}
	} else {
		const parsed = parseDelimited(decoded.text, parsedArgs.delimiter);
		warnings.push(...parsed.warnings);
		raggedRowNumbers = parsed.raggedRowNumbers;
		records = tableRowsToRecords(parsed.columns, parsed.rows);
	}

	if (records.length === 0) {
		return {
			success: false,
			detectedEncoding: decoded.encoding,
			warnings: warnings.slice(0, 10),
			error: "Файл пуст или в нём нет строк для загрузки.",
		};
	}

	const res = await withToolTenantDb(context, async (activeDb) => {
		if (parsedArgs.entityType === "pricelist") {
			return await importPricelistRows(activeDb, orgId, records, parsedArgs.dryRun);
		}
		let defaultCountryCode: string | null = null;
		let timeZone: string | null = null;
		if ("select" in activeDb && typeof activeDb.select === "function") {
			try {
				const orgRows = await withSavepoint(activeDb, async (spTx) =>
					spTx
						.select({ countryCode: organizations.countryCode })
						.from(organizations)
						.where(eq(organizations.id, orgId))
						.limit(1),
				);
				defaultCountryCode = orgRows[0]?.countryCode ?? null;
			} catch (err) {
				aiLogger.warn("ImportClinicDataFileTool", "Failed to load organization countryCode for patient phone import", err, { orgId });
			}
			try {
				const clinicRows = await withSavepoint(activeDb, async (spTx) =>
					spTx
						.select({ timezone: clinics.timezone })
						.from(clinics)
						.where(eq(clinics.organizationId, orgId))
						.orderBy(asc(clinics.createdAt), asc(clinics.id))
						.limit(1),
				);
				timeZone = clinicRows[0]?.timezone ?? null;
			} catch (err) {
				aiLogger.warn("ImportClinicDataFileTool", "Failed to load clinic timezone for patient birthDate import", err, { orgId });
			}
		}
		return await importPatientsRows(activeDb, orgId, records, parsedArgs.dryRun, {
			defaultCountryCode,
			timeZone,
		});
	});

	return {
		success: true,
		entityType: parsedArgs.entityType,
		filePath: normalizedPath,
		dryRun: parsedArgs.dryRun,
		detectedEncoding: decoded.encoding,
		encodingConfidence: decoded.confidence,
		totalRowsRead: records.length,
		importedCount: res.importedCount,
		skippedCount: res.skippedCount,
		errors: res.errors.slice(0, 10),
		warnings: warnings.slice(0, 10),
		...(raggedRowNumbers.length > 0 ? { raggedRowNumbers: raggedRowNumbers.slice(0, 20) } : {}),
		sampleImported: res.sampleImported,
		message: parsedArgs.dryRun
			? `Проверка завершена: ${res.importedCount} записей готовы к загрузке, ${res.skippedCount} строк с ошибками.`
			: `Импорт завершён: добавлено ${res.importedCount} записей, пропущено ${res.skippedCount}.`,
	};
}

export const importClinicDataFileTool: DentalToolEntry<typeof importClinicDataFileSchema> = {
	name: "import_clinic_data_file",
	description:
		"Пакетная загрузка прейскуранта или списка пациентов из локального файла на ПК (CSV, JSON, JSONL; до 50 МБ, автоопределение кодировок UTF-8 / Windows-1251 / cp866).",
	schema: importClinicDataFileSchema,
	destructive: true,
	titleRu: "Импорт данных клиники из файла на ПК",
	supportedModes: ["desktop_native"],
	definition: createOpenAIToolDefinition(
		"import_clinic_data_file",
		"Пакетная загрузка прейскуранта услуг или списка пациентов из локального файла CSV/JSON/JSONL на ПК (до 50 МБ, UTF-8 / Windows-1251 / cp866).",
		importClinicDataFileSchema,
	),
	handler: handleImportClinicDataFile,
};
