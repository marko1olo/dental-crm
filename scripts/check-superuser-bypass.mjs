#!/usr/bin/env node
/**
 * scripts/check-superuser-bypass.mjs
 *
 * AST-инспектор использования `withSuperuserBypass(...)` в `apps/api/src/**`.
 * Отслеживает сокращение `withSuperuserBypass` (Волна B7) и гарантирует 0 возвратов
 * в зачищенных маршрутах/вебхуках/каталогах (Категории A, B, C -> `publicTokenResolver.ts` + `withTenant*Ctx`).
 *
 * Использование:
 *   node scripts/check-superuser-bypass.mjs          # Проверка B7B инвариантов + потолка
 *   node scripts/check-superuser-bypass.mjs --report # Отчёт без Exit 1
 *   node scripts/check-superuser-bypass.mjs --list   # Полный список [ФАЙЛ:СТРОКА]
 *   node scripts/check-superuser-bypass.mjs --json   # JSON-отчёт
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const API_SRC_DIR = path.join(REPO_ROOT, "apps", "api", "src");

const SKIP_DIRS = new Set(["node_modules", "dist", "tests", "__tests__", "seeds"]);

const EXCLUDED_FILES = new Set([
	"apps/api/src/db/rls.ts",
]);

/**
 * Файлы периметра B7B, которые обязаны иметь строго 0 вызовов `withSuperuserBypass`.
 */
const B7B_ZERO_BYPASS_FILES = new Set([
	"apps/api/src/routes/outpatient/outpatientCatalogsHandlers.ts",
	"apps/api/src/routes/outpatient/outpatientMkbHandlers.ts",
	"apps/api/src/routes/outpatient/outpatientTemplatesHandlers.ts",
	"apps/api/src/routes/publicBudgetRoutes.ts",
	"apps/api/src/routes/consents/index.ts",
	"apps/api/src/routes/yandexCalendar.ts",
	"apps/api/src/routes/demo/demoRoutes.ts",
	"apps/api/src/routes/warranty/readCertificateRoutes.ts",
	"apps/api/src/db/labQuery.ts",
	"apps/api/src/routes/photoBridgeRoutes.ts",
	"apps/api/src/routes/publicBooking/publicBookingHandlers.ts",
	"apps/api/src/routes/publicBooking/smsVerificationAndSpamGate.ts",
	"apps/api/src/routes/portal/kiosk/kioskPatientLookupHandlers.ts",
	"apps/api/src/routes/portal/portalAuthRoutes.ts",
	"apps/api/src/routes/portal/portalAuthStore.ts",
	"apps/api/src/routes/portal/portalTelegramAuthRoutes.ts",
	"apps/api/src/routes/settings/settingsHelpers/settingsGuards.ts",
	"apps/api/src/routes/sberbankRoutes/acquiringWebhookSecurity.ts",
	"apps/api/src/routes/sberbankRoutes/sberbankWebhookHandlers.ts",
	"apps/api/src/routes/payments/sberWebhook/paymentStateTransition.ts",
	"apps/api/src/routes/sbp/sbpWebhookContext.ts",
	"apps/api/src/routes/integrations/diagnocat.ts",
	"apps/api/src/routes/integrations/flexbe.ts",
	"apps/api/src/routes/integrations/prodoctorov/medflexIntegrationService.ts",
	"apps/api/src/routes/max.ts",
	"apps/api/src/routes/whatsappWebhookRoutes.ts",
	"apps/api/src/routes/telephony/telephonyEngine.ts",
	"apps/api/src/services/telephony/telephonySecurity.ts",
	"apps/api/src/services/dicom/cstoreScp/scpServerEngine.ts",
]);

function walkTsFiles(dir, out = []) {
	if (!existsSync(dir)) return out;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (SKIP_DIRS.has(entry.name)) continue;
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			walkTsFiles(full, out);
			continue;
		}
		if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
		if (entry.name.endsWith(".test.ts") || entry.name.endsWith(".spec.ts")) continue;
		out.push(full);
	}
	return out;
}

function toRelPosix(absPath) {
	return path.relative(REPO_ROOT, absPath).replace(/\\/g, "/");
}

function scanFileForSuperuserBypass(filePath) {
	const rel = toRelPosix(filePath);
	if (EXCLUDED_FILES.has(rel)) return [];
	const content = readFileSync(filePath, "utf8");
	if (!content.includes("withSuperuserBypass")) return [];

	const sf = ts.createSourceFile(
		filePath,
		content,
		ts.ScriptTarget.Latest,
		true,
		ts.ScriptKind.TS,
	);
	const hits = [];

	function visit(node) {
		if (ts.isCallExpression(node)) {
			const expr = node.expression;
			if (ts.isIdentifier(expr) && expr.text === "withSuperuserBypass") {
				const { line, character } = sf.getLineAndCharacterOfPosition(
					expr.getStart(sf),
				);
				hits.push({
					file: rel,
					line: line + 1,
					column: character + 1,
				});
			}
		}
		ts.forEachChild(node, visit);
	}

	visit(sf);
	return hits;
}

function main() {
	const args = new Set(process.argv.slice(2));
	const isReport = args.has("--report");
	const isJson = args.has("--json");
	const isList = args.has("--list");
	const isStrict = args.has("--strict");

	const files = walkTsFiles(API_SRC_DIR).sort();
	const allHits = [];
	for (const f of files) {
		allHits.push(...scanFileForSuperuserBypass(f));
	}

	const byFile = {};
	for (const hit of allHits) {
		if (!byFile[hit.file]) byFile[hit.file] = [];
		byFile[hit.file].push(hit.line);
	}

	const b7bViolations = allHits.filter((h) => B7B_ZERO_BYPASS_FILES.has(h.file));
	const actionLinksHits =
		byFile["apps/api/src/services/communications/appointmentActionLinks.ts"] ?? [];
	const actionLinksViolation = actionLinksHits.filter((line) => line < 230);
	const resolverHits =
		byFile["apps/api/src/security/publicTokenResolver.ts"] ?? [];
	const outsideResolverHits = allHits.filter(
		(h) => h.file !== "apps/api/src/security/publicTokenResolver.ts",
	);

	const summary = {
		totalCalls: allHits.length,
		uniqueFiles: Object.keys(byFile).length,
		inPublicTokenResolver: resolverHits.length,
		outsidePublicTokenResolver: outsideResolverHits.length,
		b7bClearedViolations: b7bViolations.length + actionLinksViolation.length,
		byFile,
	};

	if (isJson) {
		console.log(JSON.stringify({ summary, hits: allHits }, null, 2));
	} else {
		console.log(
			`[check-superuser-bypass] total=${summary.totalCalls} files=${summary.uniqueFiles} (inResolver=${summary.inPublicTokenResolver}, outsideResolver=${summary.outsidePublicTokenResolver}, b7bClearedViolations=${summary.b7bClearedViolations})`,
		);
		if (isList) {
			for (const hit of allHits) {
				console.log(`  - ${hit.file}:${hit.line}`);
			}
		} else if (b7bViolations.length > 0 || actionLinksViolation.length > 0) {
			for (const v of b7bViolations) {
				console.error(`  [VIOLATION] ${v.file}:${v.line}`);
			}
			for (const l of actionLinksViolation) {
				console.error(
					`  [VIOLATION] apps/api/src/services/communications/appointmentActionLinks.ts:${l}`,
				);
			}
		}
	}

	if (isReport) return;
	if (b7bViolations.length > 0 || actionLinksViolation.length > 0) {
		if (!isJson) {
			printFailureManifesto("ROUTE_FACTORIES_AND_RLS", {
				details: `Возврат withSuperuserBypass в зачищенный периметр B7B: нарушений ${b7bViolations.length + actionLinksViolation.length}.`,
			});
		}
		process.exitCode = 1;
		return;
	}
	if (isStrict && outsideResolverHits.length > 0) {
		if (!isJson) {
			printFailureManifesto("ROUTE_FACTORIES_AND_RLS", {
				details: `--strict: найдено ${outsideResolverHits.length} вызовов withSuperuserBypass вне publicTokenResolver.ts.`,
			});
		}
		process.exitCode = 1;
	}
}

main();
