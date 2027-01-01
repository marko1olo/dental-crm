/**
 * importDataHelpers.ts — Хелперы обработки и вставки записей прейскуранта и пациентов.
 * Мандаты: 8b (<= 120 строк), 8n (соло-врач), 8x (живой клинический язык).
 */

import { kopecksToRubles, parseStrictRublesToKopecks } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { withSavepoint } from "../../../db/rls.js";
import { patients, serviceCatalogItems } from "../../../db/schema.js";
import { aiLogger } from "../../aiLogger.js";
import type { ToolDbClient } from "./dbTypes.js";

function isToolDbClient(client: DbClient): client is ToolDbClient {
	return "transaction" in client && typeof client.transaction === "function";
}

async function runInOptionalSavepoint<T>(
	activeDb: DbClient,
	fn: (db: DbClient) => Promise<T>,
): Promise<T> {
	if (isToolDbClient(activeDb)) {
		return await withSavepoint(activeDb, async (spTx) => fn(spTx));
	}
	return await fn(activeDb);
}

const TRAILING_RUB_CURRENCY_RE = /\s*(?:₽|руб\.?|р\.?)$/i;

function parsePricelistRowPriceKopecks(rawValue: unknown): number | null {
	if (rawValue === undefined || rawValue === null) return null;
	if (typeof rawValue === "number") {
		const kopecks = parseStrictRublesToKopecks(rawValue);
		return kopecks !== null && kopecks >= 0 ? kopecks : null;
	}
	if (typeof rawValue !== "string") return null;
	const stripped = rawValue.trim().replace(TRAILING_RUB_CURRENCY_RE, "").trim();
	if (stripped.length === 0) return null;
	const kopecks = parseStrictRublesToKopecks(stripped);
	return kopecks !== null && kopecks >= 0 ? kopecks : null;
}

export interface ImportInsertDbLike {
	insert: (table: unknown) => {
		values: (rows: unknown) => Promise<unknown>;
	};
}

type DbClient = ToolDbClient | ImportInsertDbLike;

export async function importPricelistRows(activeDb: DbClient, orgId: string, records: Array<Record<string, unknown>>, dryRun: boolean) {
	let importedCount = 0;
	let skippedCount = 0;
	const errors: string[] = [];
	const sampleImported: Array<Record<string, unknown>> = [];
	const validItems: Array<{
		rowIndex: number;
		title: string;
		values: typeof serviceCatalogItems.$inferInsert;
		sample: Record<string, unknown>;
	}> = [];

	for (let rIdx = 0; rIdx < records.length; rIdx++) {
		const row = records[rIdx];
		if (!row) continue;
		const code = String(row.code ?? row.код ?? row.код_услуги ?? row.артикул ?? `SERV-${rIdx + 1}`).trim();
		const title = String(row.title ?? row.наименование ?? row.название ?? row.услуга ?? row.процедура ?? "").trim();
		const rawPriceInput = row.price ?? row.цена ?? row.стоимость ?? row.price_rub ?? row.руб;
		const parsedPriceKopecks = parsePricelistRowPriceKopecks(rawPriceInput);
		const categoryStr = String(row.category ?? row.категория ?? row.раздел ?? "therapy").toLowerCase();

		let validCategory: "therapy" | "surgery" | "prosthetics" | "orthodontics" | "hygiene" | "consultation" | "other" = "therapy";
		if (categoryStr.includes("хирург") || categoryStr.includes("surg")) validCategory = "surgery";
		else if (categoryStr.includes("ортопед") || categoryStr.includes("протез") || categoryStr.includes("prosthet")) validCategory = "prosthetics";
		else if (categoryStr.includes("ортодонт") || categoryStr.includes("ortho")) validCategory = "orthodontics";
		else if (categoryStr.includes("гигиен") || categoryStr.includes("чистк") || categoryStr.includes("hygiene")) validCategory = "hygiene";
		else if (categoryStr.includes("консульт") || categoryStr.includes("осмотр")) validCategory = "consultation";

		if (!title) {
			skippedCount++;
			errors.push(`Строка ${rIdx + 1}: пропущена (отсутствует название услуги).`);
			continue;
		}

		if (parsedPriceKopecks === null) {
			skippedCount++;
			errors.push(
				`Строка ${rIdx + 1} ('${title}'): пропущена (некорректная цена «${String(rawPriceInput ?? "")}»).`,
			);
			continue;
		}

		const priceKopecks = requireSafeKopecksNumber(parsedPriceKopecks, "priceKopecks");
		const priceNum = kopecksToRubles(priceKopecks);

		validItems.push({
			rowIndex: rIdx,
			title,
			values: {
				organizationId: orgId,
				code,
				title,
				category: validCategory,
				specialty: "universal",
				basePriceKopecks: BigInt(priceKopecks),
				priceKopecks: BigInt(priceKopecks),
				durationMinutes: 30,
				order804nCode: code.startsWith("A") || code.startsWith("B") ? code : null,
				isActive: true,
			},
			sample: { code, title, priceRub: priceNum, priceKopecks, category: validCategory },
		});
	}

	if (dryRun) {
		for (const item of validItems) {
			importedCount++;
			if (sampleImported.length < 5) sampleImported.push(item.sample);
		}
		return { importedCount, skippedCount, errors, sampleImported };
	}

	if (validItems.length > 0) {
		try {
			await runInOptionalSavepoint(activeDb, async (spDb) => {
				await spDb.insert(serviceCatalogItems).values(validItems.map((item) => item.values));
			});
			for (const item of validItems) {
				importedCount++;
				if (sampleImported.length < 5) sampleImported.push(item.sample);
			}
		} catch (batchErr) {
			aiLogger.warn("ImportDataHelpers", "Batch pricelist insert failed, falling back to per-row savepoint inserts", batchErr, { orgId, rowCount: validItems.length });
			for (const item of validItems) {
				try {
					await runInOptionalSavepoint(activeDb, async (spDb) => {
						await spDb.insert(serviceCatalogItems).values(item.values);
					});
					importedCount++;
					if (sampleImported.length < 5) sampleImported.push(item.sample);
				} catch (dbErr) {
					skippedCount++;
					const msg = dbErr instanceof Error ? dbErr.message : String(dbErr);
					errors.push(`Строка ${item.rowIndex + 1} ('${item.title}'): ошибка записи: ${msg}`);
				}
			}
		}
	}

	return { importedCount, skippedCount, errors, sampleImported };
}

export async function importPatientsRows(activeDb: DbClient, orgId: string, records: Array<Record<string, unknown>>, dryRun: boolean) {
	let importedCount = 0;
	let skippedCount = 0;
	const errors: string[] = [];
	const sampleImported: Array<Record<string, unknown>> = [];
	const validItems: Array<{
		rowIndex: number;
		fullName: string;
		values: typeof patients.$inferInsert;
		sample: Record<string, unknown>;
	}> = [];

	for (let rIdx = 0; rIdx < records.length; rIdx++) {
		const row = records[rIdx];
		if (!row) continue;
		const fullName = String(row.fullname ?? row.full_name ?? row.фио ?? row.пациент ?? row.имя ?? "").trim();
		const phone = String(row.phone ?? row.телефон ?? row.тел ?? row.номер ?? "").trim();
		const birthDate = String(row.birthdate ?? row.birth_date ?? row.дата_рождения ?? row.др ?? "").trim();
		const email = String(row.email ?? row.почта ?? row.электронная_почта ?? "").trim();
		const notes = String(row.notes ?? row.комментарий ?? row.заметки ?? row.примечание ?? "").trim();

		if (!fullName || fullName.length < 2) {
			skippedCount++;
			errors.push(`Строка ${rIdx + 1}: пропущена (не указано корректное ФИО пациента).`);
			continue;
		}

		validItems.push({
			rowIndex: rIdx,
			fullName,
			values: {
				organizationId: orgId,
				fullName,
				phone: phone || null,
				birthDate: birthDate || null,
				email: email || null,
				notes: notes || null,
				status: "active",
			},
			sample: { fullName, phone, birthDate },
		});
	}

	if (dryRun) {
		for (const item of validItems) {
			importedCount++;
			if (sampleImported.length < 5) sampleImported.push(item.sample);
		}
		return { importedCount, skippedCount, errors, sampleImported };
	}

	if (validItems.length > 0) {
		try {
			await runInOptionalSavepoint(activeDb, async (spDb) => {
				await spDb.insert(patients).values(validItems.map((item) => item.values));
			});
			for (const item of validItems) {
				importedCount++;
				if (sampleImported.length < 5) sampleImported.push(item.sample);
			}
		} catch (batchErr) {
			aiLogger.warn("ImportDataHelpers", "Batch patients insert failed, falling back to per-row savepoint inserts", batchErr, { orgId, rowCount: validItems.length });
			for (const item of validItems) {
				try {
					await runInOptionalSavepoint(activeDb, async (spDb) => {
						await spDb.insert(patients).values(item.values);
					});
					importedCount++;
					if (sampleImported.length < 5) sampleImported.push(item.sample);
				} catch (dbErr) {
					skippedCount++;
					const msg = dbErr instanceof Error ? dbErr.message : String(dbErr);
					errors.push(`Строка ${item.rowIndex + 1} ('${item.fullName}'): ошибка сохранения: ${msg}`);
				}
			}
		}
	}

	return { importedCount, skippedCount, errors, sampleImported };
}
