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
const DRIZZLE_SQL_DIR = path.join(REPO_ROOT, "apps", "api", "drizzle");

/**
 * Единственная историческая миграция до 0351 с `WITH CHECK (... bypass_rls ...)`,
 * уже перекрытая forward-fix миграцией `0351_fix_0320_bypass_rls_policies.sql`.
 */
const LEGACY_HISTORICAL_SQL_WITH_CHECK_ALLOWLIST = new Set([
	"apps/api/drizzle/0320_v3_b3b_implants_ortho_zozpp_and_legacy_advance.sql",
]);

/** Минимальный номер миграции, с которого строго обязателен PG18 initPlan `(SELECT ...)` вокруг `current_setting(...)`. */
const SQL_INITPLAN_ENFORCE_FROM_NUM = 352;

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
	// Never allow WITH CHECK (... app.superuser_bypass ...) even inside TS strings
	if (/\bwith\s+check\b[\s\S]*app\.superuser_bypass/i.test(raw)) {
		return true;
	}
	const hasSetConfig = /set_config\s*\(\s*['"]app\.superuser_bypass['"]/i.test(raw);
	const hasSetStmt = /\bset\s+(?:local\s+)?["']?app\.superuser_bypass["']?\s*(?:=|to)/i.test(raw);
	// Allow read-only inspection via current_setting('app.superuser_bypass', ...) ONLY when no SET/set_config/WITH CHECK is present
	if (/current_setting\s*\(\s*['"]app\.superuser_bypass['"]/i.test(raw) && !hasSetConfig && !hasSetStmt) {
		return false;
	}
	// For set_config('app.superuser_bypass', <val>, ...): ONLY literal 'off' is allowed.
	const setConfigMatches = [...raw.matchAll(/set_config\s*\(\s*['"]app\.superuser_bypass['"]\s*,\s*([^,)]+)/gi)];
	if (setConfigMatches.length > 0) {
		if (setConfigMatches.some((m) => !/^['"]off['"]$/i.test(m[1].trim()))) return true;
		if (!hasSetStmt) return false;
	}
	// For SET [LOCAL] ["]app.superuser_bypass["] = <val> / TO <val>: ONLY literal 'off'/off is allowed.
	const setMatches = [...raw.matchAll(/\bset\s+(?:local\s+)?["']?app\.superuser_bypass["']?\s*(?:=|to)\s*([^\s;,]+)/gi)];
	if (setMatches.length > 0) {
		return setMatches.some((m) => !/^['"]?off['"]?$/i.test(m[1].trim()));
	}
	// Any other string mentioning app.superuser_bypass outside diagnostic metadata is suspicious.
	return true;
}

function unwrapExpr(node) {
	let cur = node;
	while (
		cur &&
		(ts.isParenthesizedExpression(cur) ||
			ts.isAsExpression(cur) ||
			ts.isTypeAssertionExpression(cur) ||
			ts.isNonNullExpression(cur))
	) {
		cur = cur.expression;
	}
	return cur;
}

function resolveStaticString(node, constStrings, depth = 0) {
	if (!node || depth > 8) return null;
	const inner = unwrapExpr(node);
	if (ts.isStringLiteralLike(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) {
		return inner.text;
	}
	if (ts.isIdentifier(inner) && constStrings.has(inner.text)) {
		return constStrings.get(inner.text);
	}
	if (ts.isBinaryExpression(inner) && inner.operatorToken.kind === ts.SyntaxKind.PlusToken) {
		const left = resolveStaticString(inner.left, constStrings, depth + 1);
		const right = resolveStaticString(inner.right, constStrings, depth + 1);
		if (left !== null && right !== null) return left + right;
		return null;
	}
	if (ts.isTemplateExpression(inner)) {
		let out = inner.head.text;
		for (const sp of inner.templateSpans) {
			const val = resolveStaticString(sp.expression, constStrings, depth + 1);
			out += val !== null ? val : "${}";
			out += sp.literal.text;
		}
		return out;
	}
	return null;
}

/**
 * AST-сканер, ловящий ВСЕ формы вызова/переэкспорта `withSuperuserBypass` и обходы GUC:
 *  - прямой вызов `withSuperuserBypass(...)`
 *  - алиас импорта `import { withSuperuserBypass as bypass }` -> `bypass(...)`
 *  - локальный алиас / деструктуризация (`const fn = withSuperuserBypass`, `const { withSuperuserBypass: run } = await import(...)`)
 *  - namespace-импорт / member-вызов `rls.withSuperuserBypass(...)`, `.call(...)` / `.apply(...)` / `.bind(...)`
 *  - динамическое свойство `rls["withSuperuserBypass"](...)` и конкатенация `rls["with" + "SuperuserBypass"](...)`
 *  - переэкспорт `export { withSuperuserBypass } from ...`
 *  - сырой GUC `app.superuser_bypass` включая конкатенацию `"app." + "superuser_bypass"` и `` `app.${"superuser_bypass"}` ``
 */
export function scanSourceForSuperuserBypass(rel, content) {
	if (EXCLUDED_FILES.has(rel)) return [];
	if (
		!content.includes("SuperuserBypass") &&
		!content.includes("superuser_bypass")
	) {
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
	const constStrings = new Map();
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

	function collectBindingsAndConsts(node) {
		if (ts.isImportDeclaration(node) && node.importClause?.namedBindings) {
			const bindings = node.importClause.namedBindings;
			if (ts.isNamedImports(bindings)) {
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
		} else if (ts.isVariableDeclaration(node) && node.initializer) {
			const init = unwrapExpr(node.initializer);
			if (ts.isIdentifier(node.name)) {
				if (ts.isStringLiteralLike(init) || ts.isNoSubstitutionTemplateLiteral(init)) {
					constStrings.set(node.name.text, init.text);
				} else if (ts.isIdentifier(init) && aliases.has(init.text)) {
					aliases.add(node.name.text);
				} else if (ts.isPropertyAccessExpression(init) && init.name.text === "withSuperuserBypass") {
					aliases.add(node.name.text);
				} else if (ts.isElementAccessExpression(init)) {
					const key = resolveStaticString(init.argumentExpression, constStrings);
					if (key === "withSuperuserBypass") {
						aliases.add(node.name.text);
					}
				}
			} else if (ts.isObjectBindingPattern(node.name)) {
				for (const el of node.name.elements) {
					const prop = el.propertyName
						? ts.isIdentifier(el.propertyName) || ts.isStringLiteralLike(el.propertyName)
							? el.propertyName.text
							: ""
						: ts.isIdentifier(el.name)
							? el.name.text
							: "";
					if (prop === "withSuperuserBypass" && ts.isIdentifier(el.name)) {
						aliases.add(el.name.text);
					}
				}
			}
		}
		ts.forEachChild(node, collectBindingsAndConsts);
	}

	collectBindingsAndConsts(sf);

	const reportedExprs = new WeakSet();

	function visit(node) {
		if (ts.isCallExpression(node)) {
			const expr = unwrapExpr(node.expression);
			if (ts.isIdentifier(expr) && aliases.has(expr.text)) {
				pushHit(expr, expr.text === "withSuperuserBypass" ? "direct" : "alias");
			} else if (ts.isPropertyAccessExpression(expr)) {
				const target = unwrapExpr(expr.expression);
				if (expr.name.text === "withSuperuserBypass") {
					pushHit(expr, "member");
				} else if (
					(expr.name.text === "call" || expr.name.text === "apply" || expr.name.text === "bind") &&
					((ts.isIdentifier(target) && aliases.has(target.text)) ||
						(ts.isPropertyAccessExpression(target) && target.name.text === "withSuperuserBypass"))
				) {
					pushHit(expr, "indirect_call");
				}
			} else if (ts.isElementAccessExpression(expr)) {
				const propKey = resolveStaticString(expr.argumentExpression, constStrings);
				if (propKey === "withSuperuserBypass") {
					pushHit(expr, "computed_member");
				}
			}
		} else if (
			ts.isBinaryExpression(node) &&
			node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
			!(ts.isBinaryExpression(node.parent) && node.parent.operatorToken.kind === ts.SyntaxKind.PlusToken)
		) {
			const resolved = resolveStaticString(node, constStrings);
			if (resolved && isUnsafeSuperuserBypassGucString({ text: resolved, parent: node.parent })) {
				reportedExprs.add(node);
				pushHit(node, "raw_guc_concat");
				return;
			}
		} else if (
			(ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
			!reportedExprs.has(node.parent) &&
			isUnsafeSuperuserBypassGucString(node)
		) {
			pushHit(node, "raw_guc");
		} else if (ts.isTemplateExpression(node)) {
			const resolved = resolveStaticString(node, constStrings);
			if (resolved && isUnsafeSuperuserBypassGucString({ text: resolved, parent: node.parent })) {
				pushHit(node, "raw_guc_template");
				return;
			}
		}
		ts.forEachChild(node, visit);
	}

	visit(sf);
	return hits;
}

function stripSqlCommentsPreserveNewlines(sql) {
	return sql
		.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
		.replace(/--[^\r\n]*/g, (m) => " ".repeat(m.length));
}

function extractBalancedParens(text, openParenIdx) {
	if (text[openParenIdx] !== "(") return null;
	let depth = 0;
	let inSingle = false;
	for (let i = openParenIdx; i < text.length; i++) {
		const ch = text[i];
		if (inSingle) {
			if (ch === "'" && text[i + 1] === "'") {
				i++;
				continue;
			}
			if (ch === "'") inSingle = false;
			continue;
		}
		if (ch === "'") {
			inSingle = true;
			continue;
		}
		if (ch === "(") depth++;
		else if (ch === ")") {
			depth--;
			if (depth === 0) {
				return { inner: text.slice(openParenIdx + 1, i), endIdx: i };
			}
		}
	}
	return null;
}

function isCurrentSettingInsideInitPlanSelect(clauseText, csStartIdx) {
	// Walk backwards from current_setting(...) tracking unmatched opening parens.
	// If any enclosing '(' begins a scalar subquery `(SELECT ...`, PG18 executes it as an InitPlan.
	let depth = 0;
	let inSingle = false;
	for (let i = csStartIdx - 1; i >= 0; i--) {
		const ch = clauseText[i];
		if (inSingle) {
			if (ch === "'") {
				if (i > 0 && clauseText[i - 1] === "'") {
					i--;
					continue;
				}
				inSingle = false;
			}
			continue;
		}
		if (ch === "'") {
			inSingle = true;
			continue;
		}
		if (ch === ")") depth++;
		else if (ch === "(") {
			if (depth === 0) {
				if (/^\s*SELECT\b/i.test(clauseText.slice(i + 1, csStartIdx))) {
					return true;
				}
			} else {
				depth--;
			}
		}
	}
	return false;
}

/**
 * Разворачивает только строковые конкатенации внутри `EXECUTE format(...)` / `DO $$ ... $$`,
 * сохраняя пустые SQL-строки `''` (как в `COALESCE(..., '')` и `NULLIF(..., '')`) нетронутыми!
 * Прим.: `.replace(/''/g, "'")` глобально по всему SQL превращал `''` в незакрытую кавычку `'`.
 */
function normalizeDynamicFormatSql(sql) {
	return sql.replace(
		/\bEXECUTE\s+format\s*\(([\s\S]*?)\)\s*;/gi,
		(fullMatch) => {
			if (!/\b(?:CREATE|ALTER)\s+POLICY\b/i.test(fullMatch)) return fullMatch;
			return fullMatch
				.replace(/'\s*\|\|\s*\r?\n\s*'/g, "\n")
				.replace(/'\s*\|\|\s*'/g, "")
				.replace(/''''/g, "\u0000EMPTY\u0000")
				.replace(/''/g, "'")
				.replace(/\u0000EMPTY\u0000/g, "''");
		},
	);
}

/**
 * Сканер SQL-миграций RLS (`apps/api/drizzle/*.sql`):
 *  1. Проверяет И `CREATE POLICY`, И `ALTER POLICY` (включая `EXECUTE format(...)`).
 *  2. Жёстко блокирует `WITH CHECK (... superuser_bypass | bypass_rls | is_superuser ...)`
 *     и любое `USING (... app.is_superuser / is_superuser ...)` (однострочные, многострочные, вложенные).
 *  3. Жёстко блокирует опасный откат RLS в миграциях (`DISABLE ROW LEVEL SECURITY`,
 *     `NO FORCE ROW LEVEL SECURITY`, `SET [LOCAL] session_replication_role = 'replica'`).
 *  4. При `enforceInitPlan: true` (по умолчанию; для репо — миграции >= 0352) блокирует
 *     сырой `current_setting('app.current_tenant' | 'app.current_organization_id', ...)`
 *     внутри `USING (...)` или `WITH CHECK (...)` БЕЗ обёртки `(SELECT ...)` (PG18 initPlan).
 */
export function scanSqlForUnsafeRlsPolicies(rel, sqlContent, { enforceInitPlan = true, enforceRlsDisable = true } = {}) {
	if (!sqlContent) return [];
	const stripped = stripSqlCommentsPreserveNewlines(sqlContent);
	const normalized = normalizeDynamicFormatSql(stripped);
	const hits = [];

	const lineAt = (idx) => normalized.slice(0, idx).split("\n").length;

	if (enforceRlsDisable) {
		const disableRlsRe = /\b(?:DISABLE\s+ROW\s+LEVEL\s+SECURITY|NO\s+FORCE\s+ROW\s+LEVEL\s+SECURITY)\b/gi;
		let dm;
		while ((dm = disableRlsRe.exec(normalized)) !== null) {
			hits.push({
				file: rel,
				line: lineAt(dm.index),
				column: 1,
				kind: "sql_disable_rls",
				fn: null,
				snippet: dm[0].replace(/\s+/g, " "),
			});
		}

		const replicaRoleRe = /\bSET\s+(?:LOCAL\s+)?session_replication_role\s*(?:=|TO)\s*['"]?replica['"]?/gi;
		let rm;
		while ((rm = replicaRoleRe.exec(normalized)) !== null) {
			hits.push({
				file: rel,
				line: lineAt(rm.index),
				column: 1,
				kind: "sql_replica_session_role",
				fn: null,
				snippet: rm[0].replace(/\s+/g, " "),
			});
		}
	}

	const policyRe = /\b(?:CREATE|ALTER)\s+POLICY\b/gi;
	let pm;
	while ((pm = policyRe.exec(normalized)) !== null) {
		const startIdx = pm.index;
		// Find statement terminator `;` (outside single-quoted SQL literals, handling '' escapes)
		let endIdx = normalized.length;
		let inSingle = false;
		for (let i = startIdx; i < normalized.length; i++) {
			const ch = normalized[i];
			if (inSingle) {
				if (ch === "'" && normalized[i + 1] === "'") {
					i++;
					continue;
				}
				if (ch === "'") inSingle = false;
				continue;
			}
			if (ch === "'") {
				inSingle = true;
				continue;
			}
			if (ch === ";") {
				endIdx = i + 1;
				break;
			}
		}
		const stmt = normalized.slice(startIdx, endIdx);

		// 1. Check WITH CHECK (...) clause for superuser_bypass / bypass_rls
		const withCheckMatch = /\bWITH\s+CHECK\s*\(/i.exec(stmt);
		if (withCheckMatch) {
			const openIdx = withCheckMatch.index + withCheckMatch[0].length - 1;
			const balanced = extractBalancedParens(stmt, openIdx);
			const wcBody = balanced ? balanced.inner : stmt.slice(openIdx + 1);
			if (/\b(?:app\.)?(?:superuser_bypass|bypass_rls|is_superuser)\b/i.test(wcBody)) {
				hits.push({
					file: rel,
					line: lineAt(startIdx + withCheckMatch.index),
					column: 1,
					kind: "sql_with_check_superuser_bypass",
					fn: null,
					snippet: `WITH CHECK (${wcBody.replace(/\s+/g, " ").trim().slice(0, 110)})`,
				});
			}

			if (enforceInitPlan) {
				const csRe = /\bcurrent_setting\s*\(\s*'app\.(?:current_tenant|current_organization_id)'/gi;
				let cm;
				while ((cm = csRe.exec(wcBody)) !== null) {
					if (!isCurrentSettingInsideInitPlanSelect(wcBody, cm.index)) {
						hits.push({
							file: rel,
							line: lineAt(startIdx + openIdx + 1 + cm.index),
							column: 1,
							kind: "sql_raw_current_setting_no_initplan",
							fn: null,
							snippet: `WITH CHECK: raw ${cm[0]} without (SELECT ...)`,
						});
						break;
					}
				}
			}
		}

		// 2. Check USING (...) clause for forbidden app.is_superuser GUC and raw current_setting(...) without (SELECT ...)
		const usingMatch = /\bUSING\s*\(/i.exec(stmt);
		if (usingMatch) {
			const openIdx = usingMatch.index + usingMatch[0].length - 1;
			const balanced = extractBalancedParens(stmt, openIdx);
			const usingBody = balanced ? balanced.inner : stmt.slice(openIdx + 1);
			if (/\b(?:app\.)?is_superuser\b/i.test(usingBody)) {
				hits.push({
					file: rel,
					line: lineAt(startIdx + usingMatch.index),
					column: 1,
					kind: "sql_using_is_superuser",
					fn: null,
					snippet: `USING (${usingBody.replace(/\s+/g, " ").trim().slice(0, 110)})`,
				});
			}
			if (enforceInitPlan) {
				const csRe = /\bcurrent_setting\s*\(\s*'app\.(?:current_tenant|current_organization_id)'/gi;
				let cm;
				while ((cm = csRe.exec(usingBody)) !== null) {
					if (!isCurrentSettingInsideInitPlanSelect(usingBody, cm.index)) {
						hits.push({
							file: rel,
							line: lineAt(startIdx + openIdx + 1 + cm.index),
							column: 1,
							kind: "sql_raw_current_setting_no_initplan",
							fn: null,
							snippet: `USING: raw ${cm[0]} without (SELECT ...)`,
						});
						break;
					}
				}
			}
		}
	}

	return hits;
}

function walkActiveDrizzleSqlFiles(dir) {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true })
		.filter((ent) => ent.isFile() && ent.name.endsWith(".sql"))
		.map((ent) => path.join(dir, ent.name))
		.sort();
}

function extractMigrationNumber(relPosix) {
	const base = path.posix.basename(relPosix);
	const m = base.match(/^(\d{4})_/);
	return m ? Number.parseInt(m[1], 10) : null;
}

function scanSqlMigrationFile(filePath) {
	const rel = toRelPosix(filePath);
	const num = extractMigrationNumber(rel);
	const enforceInitPlan = num !== null && num >= SQL_INITPLAN_ENFORCE_FROM_NUM;
	const rawHits = scanSqlForUnsafeRlsPolicies(rel, readFileSync(filePath, "utf8"), { enforceInitPlan });
	if (LEGACY_HISTORICAL_SQL_WITH_CHECK_ALLOWLIST.has(rel)) {
		return rawHits.filter((h) => h.kind !== "sql_with_check_superuser_bypass");
	}
	return rawHits;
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
		(h) => h.kind === "raw_guc" || h.kind === "raw_guc_template" || h.kind === "raw_guc_concat",
	);
	const sqlRlsViolations = allHits.filter(
		(h) =>
			h.kind === "sql_with_check_superuser_bypass" ||
			h.kind === "sql_using_is_superuser" ||
			h.kind === "sql_raw_current_setting_no_initplan" ||
			h.kind === "sql_disable_rls" ||
			h.kind === "sql_replica_session_role",
	);

	const summary = {
		totalCalls: allHits.length,
		uniqueFiles: Object.keys(byFile).length,
		inPublicTokenResolver: resolverAllHits.length,
		resolverDisallowed: resolverDisallowedHits.length,
		resolverExists,
		outsidePublicTokenResolver: outsideResolverHits.length,
		rawGucViolations: rawGucViolations.length,
		sqlRlsViolations: sqlRlsViolations.length,
		b7bClearedViolations:
			b7bViolations.length + resolverDisallowedHits.length + rawGucViolations.length + sqlRlsViolations.length,
		byFile,
	};

	return {
		summary,
		b7bViolations,
		resolverAllHits,
		resolverDisallowedHits,
		outsideResolverHits,
		rawGucViolations,
		sqlRlsViolations,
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
	const sqlFiles = walkActiveDrizzleSqlFiles(DRIZZLE_SQL_DIR);
	for (const sfPath of sqlFiles) {
		allHits.push(...scanSqlMigrationFile(sfPath));
	}

	const resolverExists = existsSync(path.join(REPO_ROOT, SINGLE_DOOR_RESOLVER_FILE));
	const {
		summary,
		b7bViolations,
		resolverDisallowedHits,
		outsideResolverHits,
		rawGucViolations,
		sqlRlsViolations,
	} = evaluateSuperuserBypassHits(allHits, { resolverExists });

	if (isJson) {
		console.log(JSON.stringify({ summary, hits: allHits }, null, 2));
	} else {
		console.log(
			`[check-superuser-bypass] selfTest=OK total=${summary.totalCalls} files=${summary.uniqueFiles} sqlChecked=${sqlFiles.length} (inResolver=${summary.inPublicTokenResolver}, resolverDisallowed=${summary.resolverDisallowed}, outsideResolver=${summary.outsidePublicTokenResolver}, rawGuc=${summary.rawGucViolations}, sqlRls=${summary.sqlRlsViolations}, b7bClearedViolations=${summary.b7bClearedViolations})`,
		);
		if (isList) {
			for (const hit of allHits) {
				console.log(`  - ${hit.file}:${hit.line} [${hit.kind}${hit.fn ? ` in ${hit.fn}` : ""}]`);
			}
		} else if (
			b7bViolations.length > 0 ||
			resolverDisallowedHits.length > 0 ||
			rawGucViolations.length > 0 ||
			sqlRlsViolations.length > 0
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
			for (const v of sqlRlsViolations) {
				console.error(`  [VIOLATION:SQL_RLS] ${v.file}:${v.line} [${v.kind}] ${v.snippet ?? ""}`);
			}
		}
	}

	if (isReport) return;
	if (!resolverExists || summary.b7bClearedViolations > 0) {
		if (!isJson) {
			printFailureManifesto("ROUTE_FACTORIES_AND_RLS", {
				details: !resolverExists
					? `Исчез файл единой двери ${SINGLE_DOOR_RESOLVER_FILE}`
					: `Нарушение периметра withSuperuserBypass/GUC/SQL-RLS: ${summary.b7bClearedViolations} (B7B=${b7bViolations.length}, resolverScope=${resolverDisallowedHits.length}, rawGuc=${rawGucViolations.length}, sqlRls=${sqlRlsViolations.length}).`,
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
