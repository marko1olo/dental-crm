/**
 * @file pre-commit.mjs
 * @description Железный автоматический pre-commit барьер DENTE CRM.
 *
 * Блокирует любой git commit, если:
 * 1. Есть файлы с некорректной кодировкой / UTF-8 BOM.
 * 2. Есть битые динамические импорты.
 * 3. Нарушен потолок храповика типов или санитарных норм (any / biome-ignore / /100 / uppercase).
 * 4. Захардкожены вымышленные пациенты в дефолтных пропсах UI.
 * 5. Нарушены красные линии медизделий (РЗН), лицензии моделей, паритет i18n, дрейф миграций,
 *    фабрики роутов / FORCE RLS, обход withSuperuserBypass, stub-переопределения, русский текст UI (copy-slop)
 *    или лимиты безопасности тестов.
 */

import { execSync } from "node:child_process";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

const CHECKS = [
	{ id: "DIFF_SAFETY", name: "Diff Safety Guard (Anti-Blind-Kitten Gate)", cmd: "node --max-old-space-size=2048 scripts/check-staged-safety.mjs" },
	{ id: "ENCODING_UTF8", name: "UTF-8 Encoding", cmd: "node --max-old-space-size=2048 scripts/check-encoding.mjs" },
	{ id: "DYNAMIC_IMPORTS", name: "Dynamic Imports", cmd: "node --max-old-space-size=2048 scripts/check-dynamic-imports.mjs" },
	{ id: "TYPE_RATCHET", name: "Type Ratchet (Mandate 8bh)", cmd: "node --max-old-space-size=2048 scripts/check-type-ratchet.mjs" },
	{ id: "TYPE_RATCHET", name: "Quality Ratchet v2 (AST: prod + tests + floors)", cmd: "node --max-old-space-size=2048 scripts/quality-ratchet.mjs --no-tighten" },
	{ id: "BUTTON_STYLES", name: "Canonical Button Styles", cmd: "node --max-old-space-size=2048 scripts/check-button-styles.mjs" },
	{ id: "UI_COPY_AND_BUTTON_PURITY", name: "Frontend AST UI Purity & Copy Ratchet", cmd: "node --max-old-space-size=2048 scripts/check-ui-purity.mjs --ratchet --no-tighten" },
	{ id: "UI_COPY_AND_BUTTON_PURITY", name: "Russian Copy-Slop AST Gate (staged)", cmd: "node --max-old-space-size=1024 scripts/check-copy-slop.mjs --staged" },
	{ id: "SINGLE_DOORS", name: "Single-Door SSOT Guardian", cmd: "node --max-old-space-size=2048 scripts/check-single-doors.mjs" },
	{ id: "SINGLE_DOORS", name: "AppLogic Stub Overrides", cmd: "node --max-old-space-size=1024 scripts/check-applogic-stub-overrides.mjs" },
	{ id: "SECURITY_AND_MED_REDLINES", name: "Med-Device RZN Redlines (MINE-10)", cmd: "node --max-old-space-size=1024 scripts/check-med-device-redlines.mjs" },
	{ id: "SECURITY_AND_MED_REDLINES", name: "ML Model Licenses (MINE-11)", cmd: "node --max-old-space-size=1024 scripts/check-model-licenses.mjs" },
	{ id: "I18N_PARITY", name: "I18N Key/ICU & Clinical Copy Parity", cmd: "node --max-old-space-size=1024 scripts/check-i18n.mjs" },
	{ id: "MIGRATION_DRIFT", name: "PG18 Schema & Drizzle Migration Drift", cmd: "node --max-old-space-size=1024 scripts/check-migration-drift.mjs" },
	{ id: "ROUTE_FACTORIES_AND_RLS", name: "Superuser Bypass Guard", cmd: "node --max-old-space-size=1024 scripts/check-superuser-bypass.mjs" },
	{ id: "ROUTE_FACTORIES_AND_RLS", name: "Route Factories & FORCE RLS Guard", cmd: "node --max-old-space-size=1024 scripts/check-route-factories.mjs" },
	{ id: "TEST_SAFETY_AND_HOST_LIMITS", name: "Test Safety & Host Memory Ceiling (Mandate 8wx)", cmd: "node --max-old-space-size=2048 scripts/check-test-safety.mjs" },
	{ id: "DICE_AUDIT", name: "Monte Carlo Dice Reality Audit (Кубик Тимаэрта)", cmd: "node --max-old-space-size=2048 scripts/dice-audit.mjs" },
];

console.log("🛡️ [PRE-COMMIT GATE] Запуск автоматических машинных замков...");

let failed = false;
let failedCheck = null;

for (const check of CHECKS) {
	try {
		console.log(`\n⏳ Проверка: ${check.name}...`);
		execSync(check.cmd, { stdio: "inherit", encoding: "utf8" });
	} catch (e) {
		console.error(`\n❌ [FAILED] Проверка '${check.name}' завершилась с ошибкой!`);
		failed = true;
		failedCheck = check;
		break;
	}
}

if (failed && failedCheck) {
	printFailureManifesto(failedCheck.id, {
		details: `Провалился обязательный этап прекоммита: '${failedCheck.name}'. Команда: ${failedCheck.cmd}`,
	});
	process.exit(1);
}

console.log("\n✅ [PRE-COMMIT PASSED] Все машинные проверки успешно пройдены. Коммит разрешен.\n");
