// Гвардейский тест F-01 (S08): enum провайдеров эквайринга в n8n-ноде Dente
// обязан совпадать с SSOT ACQUIRING_PROVIDER_CODES (acquiringProviderAdapter).
// Нода не зависит от @dental/shared (осознанное решение, 0 runtime-зависимостей),
// поэтому дублирование держится под гвардейским тестом — как и для webhook-событий.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";
import { ACQUIRING_PROVIDER_CODES } from "../services/acquiring/acquiringProviderCodes.js";

const NODE_SOURCE_PATH = join(
	dirname(fileURLToPath(import.meta.url)),
	"../../../../",
	"packages/n8n-nodes-dente/nodes/Dente/Dente.node.ts",
);

/** Извлекает значения опций провайдера из описания поля `name: "provider"`. */
function extractNodeProviderValues(source: string): string[] {
	const fieldStart = source.indexOf('name: "provider"');
	assert.notEqual(fieldStart, -1, 'поле name: "provider" не найдено в Dente.node.ts');
	const slice = source.slice(fieldStart, fieldStart + 4000);
	const optionsStart = slice.indexOf("options: [");
	assert.notEqual(optionsStart, -1, "блок options провайдера не найден");
	const optionsSlice = slice.slice(optionsStart, slice.indexOf("]", optionsStart));
	return [...optionsSlice.matchAll(/value: "([a-z0-9_]+)"/g)].map((m) => m[1]!);
}

describe("Гвардейский контракт F-01: провайдеры эквайринга n8n-ноды vs SSOT API", () => {
	test("нода Dente предлагает ровно те же провайдеры, что принимает API", () => {
		const source = readFileSync(NODE_SOURCE_PATH, "utf8");
		const nodeValues = extractNodeProviderValues(source);
		assert.deepEqual(
			[...nodeValues].sort(),
			[...ACQUIRING_PROVIDER_CODES].sort(),
			"enum провайдеров n8n-ноды дрейфует от ACQUIRING_PROVIDER_CODES",
		);
	});

	test("каждый провайдер SSOT присутствует в ноде без пропусков", () => {
		const source = readFileSync(NODE_SOURCE_PATH, "utf8");
		const nodeValues = new Set(extractNodeProviderValues(source));
		const missing = ACQUIRING_PROVIDER_CODES.filter((code) => !nodeValues.has(code));
		assert.deepEqual(missing, [], "провайдеры API, невидимые в UI n8n-ноды");
	});
});
