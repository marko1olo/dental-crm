#!/usr/bin/env node
/**
 * Тест-раннер @dental/website (N3): node v20 --test не умеет раскрывать glob-шаблоны
 * и молча запускает 0 тестов, если шаблон не матчится. Здесь мы сами собираем
 * тестовые файлы и падаем, если их нет — тихий «зелёный прогон без тестов» невозможен.
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(__filename), "..", "src");

function collectTestFiles(dir) {
	const out = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			out.push(...collectTestFiles(full));
		} else if (/\.test\.(ts|tsx)$/.test(entry.name)) {
			out.push(full);
		}
	}
	return out;
}

const testFiles = collectTestFiles(ROOT_DIR);
if (testFiles.length === 0) {
	console.error("[website-tests] Тестовые файлы (*.test.ts/tsx) не найдены в src/ — прогон невозможен.");
	process.exit(1);
}

const result = spawnSync(
	process.execPath,
	["--max-old-space-size=1024", "--test-timeout=10000", "--import", "tsx", "--test", ...testFiles],
	{ stdio: "inherit" },
);

if (result.status !== 0) {
	console.error(`[website-tests] Прогон упал с кодом ${result.status ?? "signal"}.`);
}
process.exit(result.status ?? 1);
