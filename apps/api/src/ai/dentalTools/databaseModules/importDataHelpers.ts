/**
 * importDataHelpers.ts — Хелперы обработки и вставки записей прейскуранта и пациентов.
 * Мандаты: 8b (<= 120 строк), 8n (соло-врач), 8x (живой клинический язык).
 */

import crypto from "node:crypto";
import {
	findCountryCompliancePack,
	isOrder804nCode,
	kopecksToRubles,
	normalize804nCode,
	normalizeDateOnlyString,
	normalizeInternationalPhoneToE164,
	parseStrictRublesToKopecks,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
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
const AUTO_CODE_PREFIX_RE = /^[A-Z0-9][A-Z0-9_-]{0,24}$/;
const SAFE_PHONE_CHARS_RE = /^\+?[\d\s().-]+$/;

const SERVICE_CODE_KEYS = ["code", "код", "код_услуги", "артикул"] as const;
const SERVICE_TITLE_KEYS = ["title", "наименование", "название", "услуга", "процедура"] as const;
const PATIENT_NAME_KEYS = ["fullName", "fullname", "full_name", "фио", "пациент", "имя"] as const;
const PATIENT_PHONE_KEYS = ["phone", "телефон", "тел", "номер"] as const;
const PATIENT_BIRTH_DATE_KEYS = ["birthDate", "birthdate", "birth_date", "дата_рождения", "др"] as const;
const PATIENT_EMAIL_KEYS = ["email", "почта", "электронная_почта"] as const;
const PATIENT_NOTES_KEYS = ["notes", "комментарий", "заметки", "примечание"] as const;

export interface ImportPricelistOptions {
	readonly codePrefix?: string | undefined;
	readonly existingCodes?: ReadonlySet<string> | undefined;
}

export interface ImportPatientsOptions {
	readonly defaultCountryCode?: string | null | undefined;
	readonly timeZone?: string | null | undefined;
}

function resolveFirstNonEmptyString(row: Record<string, unknown>, keys: readonly string[]): string {
	for (const key of keys) {
		const raw = row[key];
		if (raw === undefined || raw === null) continue;
		const trimmed = String(raw).trim();
		if (trimmed.length > 0) return trimmed;
	}
	return "";
}

function generateUniqueAutoServiceCode(
	prefix: string,
	counter: { value: number },
	usedCodes: Set<string>,
): string {
	while (true) {
		counter.value += 1;
		const candidate = `${prefix}-${counter.value}`;
		const key = candidate.toUpperCase();
		if (!usedCodes.has(key)) {
			usedCodes.add(key);
			return candidate;
		}
	}
}

function normalizeImportedPhone(
	rawPhone: string,
	defaultCountryCode?: string | null | undefined,
): string | null {
	const trimmed = rawPhone.trim();
	if (!trimmed) return null;
	if (!SAFE_PHONE_CHARS_RE.test(trimmed)) return null;
	if (trimmed.startsWith("+") && trimmed.indexOf("+", 1) !== -1) return null;

	const explicitCountry = defaultCountryCode?.trim().toUpperCase() || null;
	if (explicitCountry && findCountryCompliancePack(explicitCountry)) {
		return normalizeInternationalPhoneToE164(trimmed, explicitCountry);
	}

	// Without a known clinic country pack: accept only explicit international forms (+... or 00...),
	// never coercing bare 10-digit or leading-8 numbers into +7. Rewrite 00->+ so invalid lengths
	// fail closed inside validateInternationalDigits instead of falling through to RU defaults.
	const digits = trimmed.replace(/\D/g, "");
	if (trimmed.startsWith("+")) {
		return normalizeInternationalPhoneToE164(trimmed);
	}
	if (digits.startsWith("00") && digits.length >= 9) {
		return normalizeInternationalPhoneToE164(`+${digits.slice(2)}`);
	}
	return null;
}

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

const SERVICE_CATEGORY_RULES: ReadonlyArray<{
	readonly category: "surgery" | "prosthetics" | "orthodontics" | "hygiene" | "consultation";
	readonly pattern: RegExp;
}> = [
	{ category: "surgery", pattern: /хирург|surg/ },
	{ category: "prosthetics", pattern: /ортопед|протез|prosthet/ },
	{ category: "orthodontics", pattern: /ортодонт|ortho/ },
	{ category: "hygiene", pattern: /гигиен|чистк|hygiene/ },
	{ category: "consultation", pattern: /консульт|осмотр/ },
];

const SERVICE_CATEGORY_CACHE_MAX = 256;

function resolveServiceCategory(
	rawCategory: unknown,
	cache: Map<string, "therapy" | "surgery" | "prosthetics" | "orthodontics" | "hygiene" | "consultation" | "other">,
): "therapy" | "surgery" | "prosthetics" | "orthodontics" | "hygiene" | "consultation" | "other" {
	const categoryStr = String(rawCategory ?? "therapy").toLowerCase();
	const cached = cache.get(categoryStr);
	if (cached !== undefined) return cached;
	let validCategory: "therapy" | "surgery" | "prosthetics" | "orthodontics" | "hygiene" | "consultation" | "other" = "therapy";
	for (const rule of SERVICE_CATEGORY_RULES) {
		if (rule.pattern.test(categoryStr)) {
			validCategory = rule.category;
			break;
		}
	}
	if (cache.size < SERVICE_CATEGORY_CACHE_MAX) {
		cache.set(categoryStr, validCategory);
	}
	return validCategory;
}

export async function importPricelistRows(
	activeDb: DbClient,
	orgId: string,
	records: Array<Record<string, unknown>>,
	dryRun: boolean,
	options?: ImportPricelistOptions,
) {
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
	const categoryCache = new Map<string, "therapy" | "surgery" | "prosthetics" | "orthodontics" | "hygiene" | "consultation" | "other">();

	const rawPrefix = options?.codePrefix?.trim().toUpperCase();
	const autoPrefix =
		rawPrefix && AUTO_CODE_PREFIX_RE.test(rawPrefix)
			? rawPrefix
			: `SERV-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
	const usedCodes = new Set<string>();
	if (options?.existingCodes) {
		for (const existing of options.existingCodes) {
			const norm = existing.trim().toUpperCase();
			if (norm) usedCodes.add(norm);
		}
	}
	// Предвычисление явных кодов за 1 проход исключает коллизии автокодов с явными кодами внутри батча.
	const explicitCodesByRow = new Array<string>(records.length);
	for (let rIdx = 0; rIdx < records.length; rIdx++) {
		const row = records[rIdx];
		if (!row) continue;
		const explicitCode = resolveFirstNonEmptyString(row, SERVICE_CODE_KEYS);
		if (explicitCode) {
			explicitCodesByRow[rIdx] = explicitCode;
			usedCodes.add(explicitCode.toUpperCase());
		}
	}
	const autoCounter = { value: 0 };

	for (let rIdx = 0; rIdx < records.length; rIdx++) {
		const row = records[rIdx];
		if (!row) continue;
		const explicitCode = explicitCodesByRow[rIdx] || "";
		const code = explicitCode || generateUniqueAutoServiceCode(autoPrefix, autoCounter, usedCodes);
		const title = resolveFirstNonEmptyString(row, SERVICE_TITLE_KEYS);
		const rawPriceInput = row.price ?? row.цена ?? row.стоимость ?? row.price_rub ?? row.руб;
		const parsedPriceKopecks = parsePricelistRowPriceKopecks(rawPriceInput);
		const validCategory = resolveServiceCategory(row.category ?? row.категория ?? row.раздел, categoryCache);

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
				order804nCode: isOrder804nCode(code) ? normalize804nCode(code) : null,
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

export async function importPatientsRows(
	activeDb: DbClient,
	orgId: string,
	records: Array<Record<string, unknown>>,
	dryRun: boolean,
	options?: ImportPatientsOptions,
) {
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
	const todayYmd = todayDateKeyInTimeZone(options?.timeZone ?? DEFAULT_CLINIC_TIMEZONE);

	for (let rIdx = 0; rIdx < records.length; rIdx++) {
		const row = records[rIdx];
		if (!row) continue;
		const fullName = resolveFirstNonEmptyString(row, PATIENT_NAME_KEYS);
		const rawPhone = resolveFirstNonEmptyString(row, PATIENT_PHONE_KEYS);
		const rawBirthDate = resolveFirstNonEmptyString(row, PATIENT_BIRTH_DATE_KEYS);
		const email = resolveFirstNonEmptyString(row, PATIENT_EMAIL_KEYS);
		const notes = resolveFirstNonEmptyString(row, PATIENT_NOTES_KEYS);

		if (!fullName || fullName.length < 2) {
			skippedCount++;
			errors.push(`Строка ${rIdx + 1}: пропущена (не указано корректное ФИО пациента).`);
			continue;
		}

		let normalizedPhone: string | null = null;
		if (rawPhone) {
			normalizedPhone = normalizeImportedPhone(rawPhone, options?.defaultCountryCode);
			if (!normalizedPhone) {
				skippedCount++;
				errors.push(
					`Строка ${rIdx + 1} ('${fullName}'): пропущена (некорректный номер телефона «${rawPhone}», укажите международный формат с + и кодом страны).`,
				);
				continue;
			}
		}

		let normalizedBirthDate: string | null = null;
		if (rawBirthDate) {
			normalizedBirthDate = normalizeDateOnlyString(rawBirthDate);
			if (!normalizedBirthDate) {
				skippedCount++;
				errors.push(
					`Строка ${rIdx + 1} ('${fullName}'): пропущена (некорректная дата рождения «${rawBirthDate}»).`,
				);
				continue;
			}
			if (normalizedBirthDate > todayYmd) {
				skippedCount++;
				errors.push(
					`Строка ${rIdx + 1} ('${fullName}'): пропущена (дата рождения «${rawBirthDate}» не может быть в будущем).`,
				);
				continue;
			}
		}

		validItems.push({
			rowIndex: rIdx,
			fullName,
			values: {
				organizationId: orgId,
				fullName,
				phone: normalizedPhone,
				birthDate: normalizedBirthDate,
				email: email || null,
				notes: notes || null,
				status: "active",
			},
			sample: { fullName, phone: normalizedPhone ?? "", birthDate: normalizedBirthDate ?? "" },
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
