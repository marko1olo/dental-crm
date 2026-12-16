#!/usr/bin/env node
/**
 * @file implicit-any-ratchet.mjs
 * @description Храповик noImplicitAny: замер TS7006 (неявный any) по воркспейсам и запрет роста.
 *
 * ЗАЧЕМ. tsconfig.base.json держит noImplicitAny: false — под этим прикрытием
 * накопился долг ~1800 TS7006 (замер 2026-12-16, S65): apps/api 368 (прод) +
 * 567 (тесты), apps/web 861 (прод+тесты). Пакеты shared, cloud-relay,
 * control-plane, n8n-nodes-dente, services/cloud-relay держат флаг включённым
 * и дают 0.
 *
 * КАК РАБОТАЕТ. Для каждого скоупа запускается tsc --noEmit --noImplicitAny
 * поверх соответствующего tsconfig, из stderr/stdout считаются строки
 * "error TS7006". Если в каком-то скоупе счётчик ВЫШЕ базового — гейт падает
 * с манифестом. Ниже базового — не падает (только подсказка обновить базу).
 * Новые ошибки неявного any блокируются, существующие гасятся волнами.
 *
 * ГОНЯТЬ: npm run check:implicit-any
 * ОБНОВИТЬ БАЗУ (после гашения волны): npm run check:implicit-any -- --update
 */

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_PATH = join(ROOT, "scripts", "implicit-any-ratchet.baseline.json");

// Каждый скоуп — свой tsconfig: замер идёт по программе конфига.
// tsc выводит ошибки в stdout; --pretty false — чтобы строки были разборными.
const SCOPES = [
	{ name: "apps/api (prod)", cwd: "apps/api", tsconfig: "tsconfig.json" },
	{ name: "apps/api (tests)", cwd: "apps/api", tsconfig: "tsconfig.tests.json" },
	{ name: "apps/web (prod)", cwd: "apps/web", tsconfig: "tsconfig.json" },
	{ name: "apps/web (tests)", cwd: "apps/web", tsconfig: "tsconfig.tests.json" },
	{ name: "packages/shared", cwd: "packages/shared", tsconfig: "tsconfig.json" },
	{ name: "apps/cloud-relay", cwd: "apps/cloud-relay", tsconfig: "tsconfig.json" },
	{ name: "apps/control-plane", cwd: "apps/control-plane", tsconfig: "tsconfig.json" },
	{ name: "packages/n8n-nodes-dente", cwd: "packages/n8n-nodes-dente", tsconfig: "tsconfig.json" },
	{ name: "services/cloud-relay", cwd: "services/cloud-relay", tsconfig: "tsconfig.json" },
];

const TSC = join(ROOT, "node_modules", "typescript", "bin", "tsc");

function countTs7006(scope) {
	const result = spawnSync(
		process.execPath,
		[
			"--max-old-space-size=6144",
			TSC,
			"-p",
			scope.tsconfig,
			"--noEmit",
			"--noImplicitAny",
			"--pretty",
			"false",
		],
		{ cwd: join(ROOT, scope.cwd), encoding: "utf8", shell: false },
	);
	const output = `${result.stdout || ""}${result.stderr || ""}`;
	if (result.error) {
		console.error(`❌ Не удалось запустить tsc для '${scope.name}': ${result.error.message}`);
		process.exit(1);
	}
	// TS7006 — неявный any. Прочие коды ошибок (TS2xxx и т.п.) в замер не входят:
	// они ломают обычный typecheck и до храповика не должны доходить.
	const matches = output.match(/error TS7006:/g);
	const count = matches ? matches.length : 0;
	// Крах tsc (OOM, сигнал) с пустым выводом НЕ равен «0 ошибок» — иначе храповик
	// молча пропустит воркспейс. tsc: 0 — чисто, 1 — ошибки компиляции, 2 — ошибки
	// флагов; всё прочее (или OOM в выводе) — фейл loudly.
	const crashed =
		result.status === null ||
		(result.status !== 0 && result.status !== 1 && result.status !== 2) ||
		output.includes("heap out of memory");
	if (crashed && count === 0) {
		console.error(
			`❌ tsc завершился аварийно для '${scope.name}' (status=${result.status}). ` +
				`Пустой ответ ≠ 0 ошибок. Последние строки вывода:\n${output.split("\n").slice(-6).join("\n")}`,
		);
		process.exit(1);
	}
	return count;
}

const updateMode = process.argv.includes("--update");

const baseline = existsSync(BASELINE_PATH)
	? JSON.parse(readFileSync(BASELINE_PATH, "utf8"))
	: null;
if (baseline === null && !updateMode) {
	console.error(`❌ Нет файла базы: ${BASELINE_PATH}. Первый замер: npm run check:implicit-any -- --update`);
	process.exit(1);
}
const baselineScopes = baseline === null ? {} : baseline.scopes;

console.log("📐 [IMPLICIT-ANY RATCHET] Замер TS7006 (неявный any) по воркспейсам...\n");

const measured = {};
let grew = [];

for (const scope of SCOPES) {
	const count = countTs7006(scope);
	measured[scope.name] = count;
	const base = Object.hasOwn(baselineScopes, scope.name) ? baselineScopes[scope.name] : null;
	const verdict =
		base === null
			? "НОВЫЙ СКОУП — обнови базу"
			: count > base
				? `❌ РОСТ +${count - base}`
				: count < base
					? `✅ СПАД ${base} → ${count} (обнови базу через --update)`
					: "✅ на базе";
	console.log(`  ${scope.name}: ${count}${base !== null ? ` (база ${base})` : ""} — ${verdict}`);
	if (base !== null && count > base) grew.push({ name: scope.name, count, base });
}

if (updateMode) {
	const next = {
		$comment:
			"Храповик noImplicitAny (TS7006). Запрет роста: scripts/implicit-any-ratchet.mjs. Обновлять только после гашения волны — счётчик может только уменьшаться.",
		measuredAt: new Date().toISOString().slice(0, 10),
		scopes: measured,
	};
	writeFileSync(BASELINE_PATH, `${JSON.stringify(next, null, "\t")}\n`);
	console.log(`\n💾 База обновлена: ${BASELINE_PATH}`);
	process.exit(0);
}

if (grew.length > 0) {
	console.error("");
	printFailureManifesto("TYPESCRIPT_COMPILER", {
		details:
			`Храповик noImplicitAny: счётчик TS7006 вырос: ` +
			grew.map((g) => `${g.name} ${g.base} → ${g.count}`).join("; ") +
			`. Явные типы обязательны: noImplicitAny запрещает неявный any. Новых TS7006 быть не должно — типизируй параметры/возвраты явно.`,
	});
	process.exit(1);
}

console.log("\n✅ [IMPLICIT-ANY RATCHET: EXIT 0] Роста TS7006 нет.");
