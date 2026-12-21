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
	"apps/api/src/services/communications/appointmentActionLinks.ts",
]);

const SINGLE_DOOR_RESOLVER_FILE = "apps/api/src/security/publicTokenResolver.ts";
const SINGLE_DOOR_ALLOWED_FUNCTION = "withCrossTenantInfra";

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

function enclosingFunctionName(node) {
	let current = node.parent;
	while (current) {
		if (ts.isFunctionDeclaration(current) && current.name) {
			return current.name.text;
		}
		if (
			(ts.isArrowFunction(current) || ts.isFunctionExpression(current)) &&
			ts.isVariableDeclaration(current.parent) &&
			ts.isIdentifier(current.parent.name)
		) {
			return current.parent.name.text;
		}
		current = current.parent;
	}
	return null;
}

function isUnsafeSuperuserBypassGucString(node) {
	const raw = node.text;
	if (!raw.includes("app.superuser_bypass")) return false;
	if (ts.isImportDeclaration(node.parent)) return false;
	// Allow structured diagnostic log metadata (`setting: "app.superuser_bypass"`)
	if (ts.isPropertyAssignment(node.parent) && node.parent.initializer === node) {
		const propName = ts.isIdentifier(node.parent.name) ? node.parent.name.text : "";
		if (propName === "setting") return false;
	}
	// Allow read-only inspection via current_setting('app.superuser_bypass', ...)
	if (/current_setting\s*\(\s*['"]app\.superuser_bypass['"]/i.test(raw) && !/set_config|\bset\s+(?:local\s+)?app\.superuser_bypass/i.test(raw)) {
		return false;
	}
	// For set_config('app.superuser_bypass', <val>, ...): ONLY literal 'off' is allowed.
	const setConfigMatches = [...raw.matchAll(/set_config\s*\(\s*['"]app\.superuser_bypass['"]\s*,\s*([^,)]+)/gi)];
	if (setConfigMatches.length > 0) {
		return setConfigMatches.some((m) => !/^['"]off['"]$/i.test(m[1].trim()));
	}
	// For SET [LOCAL] app.superuser_bypass = <val> / TO <val>: ONLY literal 'off'/off is allowed.
	const setMatches = [...raw.matchAll(/\bset\s+(?:local\s+)?app\.superuser_bypass\s*(?:=|to)\s*([^\s;,]+)/gi)];
	if (setMatches.length > 0) {
		return setMatches.some((m) => !/^['"]?off['"]?$/i.test(m[1].trim()));
	}
	// Any other string mentioning app.superuser_bypass outside diagnostic metadata is suspicious.
	return true;
}

/**
 * AST-сканер, ловящий ВСЕ формы вызова/переэкспорта `withSuperuserBypass`:
 *  - прямой вызов `withSuperuserBypass(...)`
 *  - алиас импорта `import { withSuperuserBypass as bypass }` -> `bypass(...)`
 *  - namespace-импорт `import * as rls` -> `rls.withSuperuserBypass(...)`
 *  - динамическое свойство `rls["withSuperuserBypass"](...)`
 *  - переэкспорт `export { withSuperuserBypass } from ...`
 */
export function scanSourceForSuperuserBypass(rel, content) {
	if (EXCLUDED_FILES.has(rel)) return [];
	if (!content.includes("withSuperuserBypass") && !content.includes("app.superuser_bypass")) {
		return [];
	}

	const sf = ts.createSourceFile(
		rel,
		content,
		ts.ScriptTarget.Latest,
		true,
		ts.ScriptKind.TS,
	);
	const aliases = new Set(["withSuperuserBypass"]);
	const namespaceAliases = new Set();
	const hits = [];

	const pushHit = (node, kind, extra = {}) => {
		const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
		hits.push({
			file: rel,
			line: line + 1,
			column: character + 1,
			kind,
			fn: enclosingFunctionName(node),
			...extra,
		});
	};

	function collectImports(node) {
		if (ts.isImportDeclaration(node) && node.importClause?.namedBindings) {
			const bindings = node.importClause.namedBindings;
			if (ts.isNamespaceImport(bindings)) {
				const spec = ts.isStringLiteralLike(node.moduleSpecifier) ? node.moduleSpecifier.text : "";
				if (/rls(?:\.js)?$/.test(spec)) {
					namespaceAliases.add(bindings.name.text);
				}
			} else if (ts.isNamedImports(bindings)) {
				for (const el of bindings.elements) {
					const imported = el.propertyName?.text ?? el.name.text;
					if (imported === "withSuperuserBypass") {
						aliases.add(el.name.text);
					}
				}
			}
		} else if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause)) {
			for (const el of node.exportClause.elements) {
				const imported = el.propertyName?.text ?? el.name.text;
				if (imported === "withSuperuserBypass") {
					pushHit(el, "reexport");
				}
			}
		}
		ts.forEachChild(node, collectImports);
	}

	collectImports(sf);

	function visit(node) {
		if (ts.isCallExpression(node)) {
			const expr = node.expression;
			if (ts.isIdentifier(expr) && aliases.has(expr.text)) {
				pushHit(expr, expr.text === "withSuperuserBypass" ? "direct" : "alias");
			} else if (
				ts.isPropertyAccessExpression(expr) &&
				expr.name.text === "withSuperuserBypass" &&
				(!ts.isIdentifier(expr.expression) || namespaceAliases.size === 0 || namespaceAliases.has(expr.expression.text))
			) {
				pushHit(expr, "member");
			} else if (
				ts.isElementAccessExpression(expr) &&
				ts.isStringLiteralLike(expr.argumentExpression) &&
				expr.argumentExpression.text === "withSuperuserBypass"
			) {
				pushHit(expr, "computed_member");
			}
		} else if (
			(ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
			isUnsafeSuperuserBypassGucString(node)
		) {
			pushHit(node, "raw_guc");
		} else if (ts.isTemplateExpression(node)) {
			const joined = [node.head.text, ...node.templateSpans.map((sp) => `\${}${sp.literal.text}`)].join("");
			if (isUnsafeSuperuserBypassGucString({ text: joined, parent: node.parent })) {
				pushHit(node, "raw_guc_template");
			}
		}
		ts.forEachChild(node, visit);
	}

	visit(sf);
	return hits;
}

function scanFileForSuperuserBypass(filePath) {
	const rel = toRelPosix(filePath);
	if (EXCLUDED_FILES.has(rel)) return [];
	return scanSourceForSuperuserBypass(rel, readFileSync(filePath, "utf8"));
}

export function evaluateSuperuserBypassHits(allHits, { resolverExists = true } = {}) {
	const byFile = {};
	for (const hit of allHits) {
		if (!byFile[hit.file]) byFile[hit.file] = [];
		byFile[hit.file].push(hit.line);
	}

	const b7bViolations = allHits.filter((h) => B7B_ZERO_BYPASS_FILES.has(h.file));
	const resolverAllHits = allHits.filter((h) => h.file === SINGLE_DOOR_RESOLVER_FILE);
	const resolverDisallowedHits = resolverAllHits.filter(
		(h) => h.fn !== SINGLE_DOOR_ALLOWED_FUNCTION || h.kind !== "direct",
	);
	const outsideResolverHits = allHits.filter(
		(h) => h.file !== SINGLE_DOOR_RESOLVER_FILE,
	);
	const rawGucViolations = allHits.filter(
		(h) => h.kind === "raw_guc" || h.kind === "raw_guc_template",
	);

	const summary = {
		totalCalls: allHits.length,
		uniqueFiles: Object.keys(byFile).length,
		inPublicTokenResolver: resolverAllHits.length,
		resolverDisallowed: resolverDisallowedHits.length,
		resolverExists,
		outsidePublicTokenResolver: outsideResolverHits.length,
		rawGucViolations: rawGucViolations.length,
		b7bClearedViolations:
			b7bViolations.length + resolverDisallowedHits.length + rawGucViolations.length,
		byFile,
	};

	return {
		summary,
		b7bViolations,
		resolverAllHits,
		resolverDisallowedHits,
		outsideResolverHits,
		rawGucViolations,
	};
}

function runSelfTests() {
	const cases = [
		{
			name: "catches direct call",
			code: 'import { withSuperuserBypass } from "../db/rls.js"; export const f = () => withSuperuserBypass(async (tx) => tx);',
			expectedMin: 1,
		},
		{
			name: "catches aliased import call",
			code: 'import { withSuperuserBypass as bypass } from "../db/rls.js"; export const f = () => bypass(async (tx) => tx);',
			expectedMin: 1,
		},
		{
			name: "catches namespace member call",
			code: 'import * as rls from "../db/rls.js"; export const f = () => rls.withSuperuserBypass(async (tx) => tx);',
			expectedMin: 1,
		},
		{
			name: "catches computed member call",
			code: 'import * as rls from "../db/rls.js"; export const f = () => rls["withSuperuserBypass"](async (tx) => tx);',
			expectedMin: 1,
		},
		{
			name: "catches re-export smuggling",
			code: 'export { withSuperuserBypass } from "../db/rls.js";',
			expectedMin: 1,
		},
		{
			name: "catches raw app.superuser_bypass GUC enable string outside rls.ts",
			code: 'export const q = "SET LOCAL app.superuser_bypass = \'on\'";',
			expectedMin: 1,
		},
		{
			name: "catches interpolated template literal app.superuser_bypass GUC smuggling",
			code: 'export const q = (v: string) => `SET LOCAL app.superuser_bypass = \'${v}\'`;',
			expectedMin: 1,
		},
		{
			name: "catches parameterized set_config app.superuser_bypass",
			code: 'export const q = "SELECT set_config(\'app.superuser_bypass\', $1, true)";',
			expectedMin: 1,
		},
		{
			name: "allows explicit defensive set_config app.superuser_bypass off",
			code: 'export const q = "SELECT set_config(\'app.superuser_bypass\', \'off\', true)";',
			expectedMin: 0,
			expectedExact: 0,
		},
		{
			name: "allows read-only current_setting probe",
			code: 'export const q = "SELECT current_setting(\'app.superuser_bypass\', true) AS flag";',
			expectedMin: 0,
			expectedExact: 0,
		},
		{
			name: "ignores comments mentioning withSuperuserBypass",
			code: '// Never call withSuperuserBypass() here!\n/* rls.withSuperuserBypass() */\nexport const ok = 1;',
			expectedMin: 0,
			expectedExact: 0,
		},
	];
	for (const tc of cases) {
		const res = scanSourceForSuperuserBypass("apps/api/src/routes/__selftest.ts", tc.code);
		if (tc.expectedExact !== undefined) {
			if (res.length !== tc.expectedExact) {
				throw new Error(`self-test failed (${tc.name}): expected ${tc.expectedExact}, got ${res.length}`);
			}
		} else if (res.length < tc.expectedMin) {
			throw new Error(`self-test failed (${tc.name}): expected >=${tc.expectedMin}, got ${res.length}`);
		}
	}
	// Verify evaluation pipeline fails closed on interpolated template GUC smuggling (prevents filter drift)
	const tplHits = scanSourceForSuperuserBypass(
		"apps/api/src/routes/__selftest.ts",
		'export const q = (v: string) => `SET LOCAL app.superuser_bypass = \'${v}\'`;',
	);
	const tplEval = evaluateSuperuserBypassHits(tplHits, { resolverExists: true });
	if (tplEval.rawGucViolations.length !== 1 || tplEval.summary.b7bClearedViolations !== 1) {
		throw new Error(
			`self-test failed (raw_guc_template enforcement): expected rawGuc=1 & b7bCleared=1, got rawGuc=${tplEval.rawGucViolations.length}, b7bCleared=${tplEval.summary.b7bClearedViolations}`,
		);
	}
}

function main() {
	const args = new Set(process.argv.slice(2));
	const isReport = args.has("--report");
	const isJson = args.has("--json");
	const isList = args.has("--list");
	const isStrict = args.has("--strict");

	runSelfTests();

	const files = walkTsFiles(API_SRC_DIR).sort();
	const allHits = [];
	for (const f of files) {
		allHits.push(...scanFileForSuperuserBypass(f));
	}

	const resolverExists = existsSync(path.join(REPO_ROOT, SINGLE_DOOR_RESOLVER_FILE));
	const {
		summary,
		b7bViolations,
		resolverDisallowedHits,
		outsideResolverHits,
		rawGucViolations,
	} = evaluateSuperuserBypassHits(allHits, { resolverExists });

	if (isJson) {
		console.log(JSON.stringify({ summary, hits: allHits }, null, 2));
	} else {
		console.log(
			`[check-superuser-bypass] selfTest=OK total=${summary.totalCalls} files=${summary.uniqueFiles} (inResolver=${summary.inPublicTokenResolver}, resolverDisallowed=${summary.resolverDisallowed}, outsideResolver=${summary.outsidePublicTokenResolver}, rawGuc=${summary.rawGucViolations}, b7bClearedViolations=${summary.b7bClearedViolations})`,
		);
		if (isList) {
			for (const hit of allHits) {
				console.log(`  - ${hit.file}:${hit.line} [${hit.kind}${hit.fn ? ` in ${hit.fn}` : ""}]`);
			}
		} else if (
			b7bViolations.length > 0 ||
			resolverDisallowedHits.length > 0 ||
			rawGucViolations.length > 0
		) {
			for (const v of b7bViolations) {
				console.error(`  [VIOLATION:B7B] ${v.file}:${v.line} [${v.kind}]`);
			}
			for (const v of resolverDisallowedHits) {
				console.error(
					`  [VIOLATION:RESOLVER_SCOPE] ${v.file}:${v.line} [${v.kind} in ${v.fn ?? "<top-level>"}] (разрешён только прямой вызов внутри ${SINGLE_DOOR_ALLOWED_FUNCTION})`,
				);
			}
			for (const v of rawGucViolations) {
				console.error(`  [VIOLATION:RAW_GUC] ${v.file}:${v.line} [${v.kind}]`);
			}
		}
	}

	if (isReport) return;
	if (!resolverExists || summary.b7bClearedViolations > 0) {
		if (!isJson) {
			printFailureManifesto("ROUTE_FACTORIES_AND_RLS", {
				details: !resolverExists
					? `Исчез файл единой двери ${SINGLE_DOOR_RESOLVER_FILE}`
					: `Нарушение периметра withSuperuserBypass/GUC: ${summary.b7bClearedViolations} (B7B=${b7bViolations.length}, resolverScope=${resolverDisallowedHits.length}, rawGuc=${rawGucViolations.length}).`,
			});
		}
		process.exitCode = 1;
		return;
	}
	if (isStrict && outsideResolverHits.length > 0) {
		if (!isJson) {
			printFailureManifesto("ROUTE_FACTORIES_AND_RLS", {
				details: `--strict: найдено ${outsideResolverHits.length} вызовов/переэкспортов withSuperuserBypass вне ${SINGLE_DOOR_RESOLVER_FILE}.`,
			});
		}
		process.exitCode = 1;
	}
}

const isDirectCli =
	process.argv[1] &&
	path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectCli) {
	main();
}
