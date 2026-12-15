import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { findRecordArray, recordsToTable } from "./structuredTableUtils.js";
import type { StructuredParseResult } from "./structuredTypes.js";

const logger = createApiLogger("migrationJsonSyncParser");

export function parseJsonSource(text: string): StructuredParseResult {
	const warnings: string[] = [];
	const trimmed = text.trim();
	if (!trimmed) {
		return {
			columns: [],
			rows: [],
			recordPath: "",
			warnings: ["Источник JSON пуст."],
		};
	}

	const lines = trimmed
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);
	const looksLikeJsonl =
		lines.length > 1 &&
		lines.every((line) => line.startsWith("{") && line.endsWith("}"));

	if (looksLikeJsonl) {
		const records: unknown[] = [];
		const brokenLines: number[] = [];
		lines.forEach((line, index) => {
			try {
				records.push(JSON.parse(line));
			} catch (err: unknown) {
				logger.debug(
					{ err: safeLogError(err), lineNumber: index + 1 },
					"[structured] Invalid JSONL line skipped",
				);
				brokenLines.push(index + 1);
			}
		});
		if (brokenLines.length > 0) {
			warnings.push(
				`${brokenLines.length} строк(и) JSONL не разобраны (первая — строка ${brokenLines[0]}). Остальные записи прочитаны.`,
			);
		}
		const table = recordsToTable(records);
		return {
			...table,
			recordPath: "",
			warnings: [...warnings, ...table.warnings],
		};
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(trimmed);
	} catch (error) {
		throw new Error(
			`JSON не разобран: ${error instanceof Error ? error.message : "неизвестная ошибка"}. Проверьте, что файл не обрезан.`,
		);
	}

	if (Array.isArray(parsed)) {
		const table = recordsToTable(parsed);
		return {
			...table,
			recordPath: "",
			warnings: [...warnings, ...table.warnings],
		};
	}

	const found = findRecordArray(parsed);
	if (found.records.length === 0) {
		const table = recordsToTable([parsed]);
		warnings.push(
			"В JSON не найдено массива записей; файл обработан как одна запись.",
		);
		return {
			...table,
			recordPath: "",
			warnings: [...warnings, ...table.warnings],
		};
	}

	if (found.path) warnings.push(`Записи найдены по пути «${found.path}».`);
	const table = recordsToTable(found.records);
	return {
		...table,
		recordPath: found.path,
		warnings: [...warnings, ...table.warnings],
	};
}
