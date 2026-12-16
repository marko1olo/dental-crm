/**
 * apps/api/src/tests/architecture/apiWebLayerBoundary.test.ts
 *
 * Тест-граница слоёв (S21-1): apps/api не имеет ни одного кодового импорта из apps/web.
 * Написан как воспроизводящий тест ДО фикса D3: единственный реальный импорт API→web
 * (clinicalEmrLifecycle.test.ts → clinicalDiaryMath.js) валит этот тест до переноса
 * цепи печати ЭМК 043/у в @dental/shared.
 *
 * Разрешённые небудетные ссылки: комментарии и пути к манифесту PWA (не кодовые импорты).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const API_SRC = path.resolve(import.meta.dirname, "..", "..");

function collectTsFiles(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules" || entry.name === "dist") continue;
			collectTsFiles(full, out);
		} else if (/\.(ts|tsx)$/.test(entry.name)) {
			out.push(full);
		}
	}
	return out;
}

/**
 * Кодовые import/require(…) из apps/web: относительный путь, выходящий за корень api.
 * Исключение: чтения статических ассетов (*.json, например public/manifest.json в
 * tier1-feature-coverage.test.ts) — это не кодовый импорт, а отдельный устоявшийся
 * паттерн; запрет кодовых импортов не расширяется на ассеты без отдельного решения.
 */
const WEB_IMPORT_RE = /(?:import\s[^;'"]*from\s*|import\s*\(\s*|require\s*\(\s*)["'](?:[^"']*\.\.\/)+apps\/web\/[^"']+\.(?:ts|tsx|js|jsx)["']/g;

describe("Архитектура: граница слоёв api → web (S21-1)", () => {
	it("ни один файл apps/api не импортирует код из apps/web", () => {
		const files = collectTsFiles(API_SRC);
		assert.ok(files.length > 1000, `ожидали реальный объём кода api, нашли ${files.length}`);

		const violations: string[] = [];
		for (const file of files) {
			const src = readFileSync(file, "utf8");
			const stripped = src
				.replace(/\/\*[\s\S]*?\*\//g, "")
				.split("\n")
				.map((l) => l.replace(/\/\/.*$/, ""))
				.join("\n");
			for (const match of stripped.matchAll(WEB_IMPORT_RE)) {
				violations.push(`${path.relative(API_SRC, file)}: ${match[0].slice(0, 120)}`);
			}
		}
		assert.deepEqual(
			violations,
			[],
			`Найдены кодовые импорты API→web (перенесите общий модуль в @dental/shared):\n${violations.join("\n")}`,
		);
	});
});
