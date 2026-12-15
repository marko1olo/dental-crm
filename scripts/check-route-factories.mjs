#!/usr/bin/env node
/**
 * scripts/check-route-factories.mjs
 *
 * AST-инспектор периметра маршрутов Wave B2 (`apps/api/src/routes/**`).
 * Работает строго на базе TypeScript Compiler API (без регулярок по комментариям и строкам).
 *
 * Отслеживает 5 целевых метрик миграции Wave B2:
 *   1) rawHttpRoutes: сырые вызовы app.get/post/put/patch/delete/head/options/all/route вне routeFactories
 *   2) tenantTxSelfManaged: legacy-флаг конфига `tenantTxSelfManaged`
 *   3) publicInTenantFactories: `permission: "public"` внутри `defineTenantQuery`/`defineTenantMutation`/`defineStreamRoute`
 *   4) withTenantCtxCalls: устаревшие вызовы `withTenantCtx(...)` (write TX по умолчанию)
 *   5) accessGuardImports: импорты legacy `accessGuard` вместо `unifiedAuthPerimeter`
 *
 * Использование:
 *   node scripts/check-route-factories.mjs              # --report режим (живая статистика, Exit 0)
 *   node scripts/check-route-factories.mjs --strict     # Exit 1 при любом остатке > 0
 *   node scripts/check-route-factories.mjs --list <cat> # Список [ФАЙЛ:СТРОКА] (raw|self-managed|public-permission|with-tenant-ctx|access-guard)
 *   node scripts/check-route-factories.mjs --json       # Машиночитаемый JSON-отчёт
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const DEFAULT_ROUTES_DIR = path.join(REPO_ROOT, "apps", "api", "src", "routes");

const HTTP_VERBS = new Set([
	"get",
	"post",
	"put",
	"patch",
	"delete",
	"head",
	"options",
	"all",
]);

const NON_FASTIFY_RECEIVERS = new Set([
	"db",
	"tx",
	"trx",
	"cache",
	"map",
	"store",
	"headers",
	"params",
	"query",
	"searchParams",
	"cookie",
	"cookies",
	"session",
	"Promise",
	"http",
	"https",
	"axios",
	"fetch",
	"client",
]);

const TENANT_FACTORY_NAMES = new Set([
	"defineTenantQuery",
	"defineTenantMutation",
	"defineStreamRoute",
]);

const ALL_FACTORY_NAMES = new Set([
	"defineTenantQuery",
	"defineTenantMutation",
	"defineStreamRoute",
	"definePublicRoute",
	"defineWebhookRoute",
]);

const SKIP_DIRS = new Set(["node_modules", "dist", "tests", "__tests__"]);

function collectRouteFiles(dir) {
	const results = [];
	if (!existsSync(dir)) return results;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (!SKIP_DIRS.has(entry.name)) {
				results.push(...collectRouteFiles(fullPath));
			}
		} else if (
			entry.isFile() &&
			entry.name.endsWith(".ts") &&
			!entry.name.endsWith(".test.ts") &&
			!entry.name.endsWith(".spec.ts") &&
			!entry.name.endsWith(".d.ts")
		) {
			results.push(fullPath);
		}
	}
	return results.sort();
}

function lineNumberOf(sourceFile, node) {
	return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

function literalStringValue(node, constants) {
	if (!node) return null;
	if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
		return node.text;
	}
	if (ts.isIdentifier(node)) {
		return constants.get(node.text) ?? null;
	}
	if (ts.isTemplateExpression(node)) {
		let text = node.head.text;
		for (const span of node.templateSpans) {
			const resolved = ts.isIdentifier(span.expression)
				? constants.get(span.expression.text)
				: undefined;
			text += `${resolved ?? "${}"}${span.literal.text}`;
		}
		return text;
	}
	return null;
}

function getPropertyAssignment(objectLiteral, propName) {
	for (const prop of objectLiteral.properties) {
		if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === propName) {
			return prop;
		}
		if (!ts.isPropertyAssignment(prop)) continue;
		const key =
			ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name)
				? prop.name.text
				: null;
		if (key === propName) return prop;
	}
	return null;
}

/**
 * Разбирает один TypeScript-файл через AST и возвращает точные находки Wave B2.
 * Экспортируется для прямого юнит-тестирования без source-grep.
 */
export function inspectRouteFactorySource(filePath, sourceText) {
	const normalizedFile = filePath.replace(/\\/g, "/");
	const sourceFile = ts.createSourceFile(
		normalizedFile,
		sourceText,
		ts.ScriptTarget.Latest,
		false,
		ts.ScriptKind.TS,
	);

	const moduleConstants = new Map();
	for (const statement of sourceFile.statements) {
		if (!ts.isVariableStatement(statement)) continue;
		for (const decl of statement.declarationList.declarations) {
			if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
			const val = literalStringValue(decl.initializer, moduleConstants);
			if (val !== null) {
				moduleConstants.set(decl.name.text, val);
			}
		}
	}

	const rawHttpRoutes = [];
	const tenantTxSelfManaged = [];
	const publicInTenantFactories = [];
	const withTenantCtxCalls = [];
	const accessGuardImports = [];
	const factoryCounts = {
		defineTenantQuery: 0,
		defineTenantMutation: 0,
		defineStreamRoute: 0,
		definePublicRoute: 0,
		defineWebhookRoute: 0,
	};

	const visit = (node) => {
		if (
			ts.isImportDeclaration(node) &&
			ts.isStringLiteralLike(node.moduleSpecifier)
		) {
			const spec = node.moduleSpecifier.text;
			if (/(?:^|\/)accessGuard(?:\.js|\.ts)?$/.test(spec)) {
				accessGuardImports.push({
					file: normalizedFile,
					line: lineNumberOf(sourceFile, node),
					specifier: spec,
				});
			}
		}

		if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
			const name =
				ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name)
					? node.name.text
					: null;
			if (name === "tenantTxSelfManaged") {
				tenantTxSelfManaged.push({
					file: normalizedFile,
					line: lineNumberOf(sourceFile, node),
				});
			}
		}

		if (ts.isCallExpression(node)) {
			if (ts.isIdentifier(node.expression)) {
				const fnName = node.expression.text;
				if (fnName === "withTenantCtx") {
					withTenantCtxCalls.push({
						file: normalizedFile,
						line: lineNumberOf(sourceFile, node),
					});
				}

				if (ALL_FACTORY_NAMES.has(fnName)) {
					factoryCounts[fnName] += 1;
					const specArg = node.arguments[1];
					if (
						TENANT_FACTORY_NAMES.has(fnName) &&
						specArg &&
						ts.isObjectLiteralExpression(specArg)
					) {
						const permProp = getPropertyAssignment(specArg, "permission");
						if (permProp && ts.isPropertyAssignment(permProp)) {
							const permValue = literalStringValue(
								permProp.initializer,
								moduleConstants,
							);
							if (permValue === "public") {
								const pathProp =
									getPropertyAssignment(specArg, "path") ??
									getPropertyAssignment(specArg, "url");
								const routePath =
									pathProp && ts.isPropertyAssignment(pathProp)
										? literalStringValue(pathProp.initializer, moduleConstants)
										: null;
								publicInTenantFactories.push({
									file: normalizedFile,
									line: lineNumberOf(sourceFile, permProp),
									factory: fnName,
									path: routePath,
								});
							}
						}
					}
				}
			} else if (ts.isPropertyAccessExpression(node.expression)) {
				const verb = node.expression.name.text;
				const receiver = ts.isIdentifier(node.expression.expression)
					? node.expression.expression.text
					: null;

				if (receiver && !NON_FASTIFY_RECEIVERS.has(receiver)) {
					if (verb === "route" && node.arguments.length >= 1) {
						const opts = node.arguments[0];
						if (opts && ts.isObjectLiteralExpression(opts)) {
							const urlProp =
								getPropertyAssignment(opts, "url") ??
								getPropertyAssignment(opts, "path");
							const handlerProp = getPropertyAssignment(opts, "handler");
							if (urlProp && handlerProp) {
								const methodProp = getPropertyAssignment(opts, "method");
								const methodVal =
									methodProp && ts.isPropertyAssignment(methodProp)
										? literalStringValue(methodProp.initializer, moduleConstants)
										: null;
								const routePath = ts.isPropertyAssignment(urlProp)
									? literalStringValue(urlProp.initializer, moduleConstants)
									: null;
								rawHttpRoutes.push({
									file: normalizedFile,
									line: lineNumberOf(sourceFile, node),
									receiver,
									method: (methodVal ?? "ROUTE").toUpperCase(),
									path: routePath,
								});
							}
						}
					} else if (HTTP_VERBS.has(verb) && node.arguments.length >= 2) {
						const arg0 = node.arguments[0];
						const resolvedPath = literalStringValue(arg0, moduleConstants);
						const startsWithSlash =
							resolvedPath !== null
								? resolvedPath.startsWith("/")
								: ts.isTemplateExpression(arg0) && arg0.head.text.startsWith("/");
						const looksLikeRouteHandler =
							startsWithSlash ||
							(ts.isObjectLiteralExpression(node.arguments[1]) &&
								!/http|fetch|axios|client/i.test(receiver));
						if (looksLikeRouteHandler && !/http|fetch|axios|client/i.test(receiver)) {
							rawHttpRoutes.push({
								file: normalizedFile,
								line: lineNumberOf(sourceFile, node),
								receiver,
								method: verb.toUpperCase(),
								path: resolvedPath,
							});
						}
					}
				}
			}
		}

		ts.forEachChild(node, visit);
	};

	ts.forEachChild(sourceFile, visit);

	return {
		file: normalizedFile,
		rawHttpRoutes,
		tenantTxSelfManaged,
		publicInTenantFactories,
		withTenantCtxCalls,
		accessGuardImports,
		factoryCounts,
	};
}

/**
 * Сканирует дерево роутов `apps/api/src/routes/**`.
 */
export function scanRouteFactoriesTree(
	routesDir = DEFAULT_ROUTES_DIR,
	baseRoot = REPO_ROOT,
) {
	const files = collectRouteFiles(routesDir);
	const rawHttpRoutes = [];
	const tenantTxSelfManaged = [];
	const publicInTenantFactories = [];
	const withTenantCtxCalls = [];
	const accessGuardImports = [];

	const rawFiles = new Set();
	const selfManagedFiles = new Set();
	const publicPermissionFiles = new Set();
	const withTenantCtxFiles = new Set();
	const accessGuardFiles = new Set();

	const factories = {
		defineTenantQuery: 0,
		defineTenantMutation: 0,
		defineStreamRoute: 0,
		definePublicRoute: 0,
		defineWebhookRoute: 0,
	};

	const byDomainMap = new Map();
	const ensureDomain = (relFile) => {
		const afterRoutes = relFile.replace(/^apps\/api\/src\/routes\//, "");
		const domain = afterRoutes.includes("/")
			? afterRoutes.split("/")[0]
			: "(root)";
		let entry = byDomainMap.get(domain);
		if (!entry) {
			entry = {
				domain,
				rawHttpRoutes: 0,
				tenantTxSelfManaged: 0,
				publicInTenantFactories: 0,
				withTenantCtxCalls: 0,
				accessGuardImports: 0,
			};
			byDomainMap.set(domain, entry);
		}
		return entry;
	};

	for (const absPath of files) {
		const relPath = path.relative(baseRoot, absPath).replace(/\\/g, "/");
		const sourceText = readFileSync(absPath, "utf8");
		const result = inspectRouteFactorySource(relPath, sourceText);
		const dom = ensureDomain(relPath);

		for (const key of Object.keys(factories)) {
			factories[key] += result.factoryCounts[key];
		}

		if (result.rawHttpRoutes.length > 0) {
			rawFiles.add(relPath);
			rawHttpRoutes.push(...result.rawHttpRoutes);
			dom.rawHttpRoutes += result.rawHttpRoutes.length;
		}
		if (result.tenantTxSelfManaged.length > 0) {
			selfManagedFiles.add(relPath);
			tenantTxSelfManaged.push(...result.tenantTxSelfManaged);
			dom.tenantTxSelfManaged += result.tenantTxSelfManaged.length;
		}
		if (result.publicInTenantFactories.length > 0) {
			publicPermissionFiles.add(relPath);
			publicInTenantFactories.push(...result.publicInTenantFactories);
			dom.publicInTenantFactories += result.publicInTenantFactories.length;
		}
		if (result.withTenantCtxCalls.length > 0) {
			withTenantCtxFiles.add(relPath);
			withTenantCtxCalls.push(...result.withTenantCtxCalls);
			dom.withTenantCtxCalls += result.withTenantCtxCalls.length;
		}
		if (result.accessGuardImports.length > 0) {
			accessGuardFiles.add(relPath);
			accessGuardImports.push(...result.accessGuardImports);
			dom.accessGuardImports += result.accessGuardImports.length;
		}
	}

	const byDomain = [...byDomainMap.values()]
		.filter(
			(d) =>
				d.rawHttpRoutes +
					d.tenantTxSelfManaged +
					d.publicInTenantFactories +
					d.withTenantCtxCalls +
					d.accessGuardImports >
				0,
		)
		.sort(
			(a, b) =>
				b.rawHttpRoutes +
				b.publicInTenantFactories +
				b.withTenantCtxCalls +
				b.accessGuardImports -
				(a.rawHttpRoutes +
					a.publicInTenantFactories +
					a.withTenantCtxCalls +
					a.accessGuardImports),
		);

	return {
		scannedFiles: files.length,
		totals: {
			rawHttpRoutes: rawHttpRoutes.length,
			rawHttpRouteFiles: rawFiles.size,
			tenantTxSelfManaged: tenantTxSelfManaged.length,
			tenantTxSelfManagedFiles: selfManagedFiles.size,
			publicInTenantFactories: publicInTenantFactories.length,
			publicInTenantFactoryFiles: publicPermissionFiles.size,
			withTenantCtxCalls: withTenantCtxCalls.length,
			withTenantCtxFiles: withTenantCtxFiles.size,
			accessGuardImports: accessGuardImports.length,
			accessGuardFiles: accessGuardFiles.size,
			factories,
		},
		findings: {
			rawHttpRoutes,
			tenantTxSelfManaged,
			publicInTenantFactories,
			withTenantCtxCalls,
			accessGuardImports,
		},
		byDomain,
	};
}

function main() {
	const args = process.argv.slice(2);
	const isStrict = args.includes("--strict");
	const isJson = args.includes("--json");
	const listIdx = args.indexOf("--list");
	const listCategory = listIdx >= 0 ? args[listIdx + 1] : null;

	const startMs = Date.now();
	const report = scanRouteFactoriesTree();
	const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(2);

	if (isJson) {
		process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
		if (isStrict) {
			const debtTotal =
				report.totals.rawHttpRoutes +
				report.totals.tenantTxSelfManaged +
				report.totals.publicInTenantFactories +
				report.totals.withTenantCtxCalls +
				report.totals.accessGuardImports;
			if (debtTotal > 0) process.exit(1);
		}
		return;
	}

	if (listCategory) {
		const map = {
			raw: report.findings.rawHttpRoutes,
			"self-managed": report.findings.tenantTxSelfManaged,
			"public-permission": report.findings.publicInTenantFactories,
			"with-tenant-ctx": report.findings.withTenantCtxCalls,
			"access-guard": report.findings.accessGuardImports,
		};
		const rows = map[listCategory];
		if (!rows) {
			process.stderr.write(
				`Неизвестная категория "${listCategory}". Доступны: raw, self-managed, public-permission, with-tenant-ctx, access-guard\n`,
			);
			process.exit(1);
		}
		process.stdout.write(`\n=== WAVE B2 ROUTE FACTORIES: ${listCategory} (${rows.length}) ===\n`);
		for (const item of rows) {
			const detail =
				"method" in item
					? `${item.receiver}.${item.method.toLowerCase()} ${item.path ?? ""}`
					: "factory" in item
						? `${item.factory}(permission: "public") ${item.path ?? ""}`
						: "specifier" in item
							? `import "${item.specifier}"`
							: "";
			process.stdout.write(`  - ${item.file}:${item.line}${detail ? ` -> ${detail}` : ""}\n`);
		}
		return;
	}

	const { totals } = report;
	const totalFactories =
		totals.factories.defineTenantQuery +
		totals.factories.defineTenantMutation +
		totals.factories.defineStreamRoute +
		totals.factories.definePublicRoute +
		totals.factories.defineWebhookRoute;

	process.stdout.write("\n================================================================================\n");
	process.stdout.write("DENTE CRM — WAVE B2 ROUTE FACTORIES & PERIMETER AST INSPECTOR\n");
	process.stdout.write("================================================================================\n");
	process.stdout.write(
		`Scanned route files: ${report.scannedFiles} | Total factory calls: ${totalFactories} | Time: ${elapsedSec}s\n`,
	);
	process.stdout.write(
		`  Factories breakdown: Query=${totals.factories.defineTenantQuery}, Mutation=${totals.factories.defineTenantMutation}, Stream=${totals.factories.defineStreamRoute}, Public=${totals.factories.definePublicRoute}, Webhook=${totals.factories.defineWebhookRoute}\n`,
	);
	process.stdout.write("--------------------------------------------------------------------------------\n");
	process.stdout.write(
		`  rawHttpRoutes (app.get/post/...):       ${String(totals.rawHttpRoutes).padStart(5)} (${totals.rawHttpRouteFiles} files)\n`,
	);
	process.stdout.write(
		`  tenantTxSelfManaged flags:              ${String(totals.tenantTxSelfManaged).padStart(5)} (${totals.tenantTxSelfManagedFiles} files)\n`,
	);
	process.stdout.write(
		`  permission: "public" in tenant factory: ${String(totals.publicInTenantFactories).padStart(5)} (${totals.publicInTenantFactoryFiles} files)\n`,
	);
	process.stdout.write(
		`  legacy withTenantCtx(...) calls:        ${String(totals.withTenantCtxCalls).padStart(5)} (${totals.withTenantCtxFiles} files)\n`,
	);
	process.stdout.write(
		`  legacy accessGuard imports:             ${String(totals.accessGuardImports).padStart(5)} (${totals.accessGuardFiles} files)\n`,
	);
	process.stdout.write("--------------------------------------------------------------------------------\n");
	process.stdout.write("Top domains for Wave B2 Phase 2:\n");
	for (const d of report.byDomain.slice(0, 15)) {
		process.stdout.write(
			`  ${d.domain.padEnd(24)} raw=${String(d.rawHttpRoutes).padStart(3)} | selfManaged=${String(d.tenantTxSelfManaged).padStart(3)} | pub=${String(d.publicInTenantFactories).padStart(3)} | withCtx=${String(d.withTenantCtxCalls).padStart(3)} | accessGuard=${String(d.accessGuardImports).padStart(3)}\n`,
		);
	}
	process.stdout.write("================================================================================\n");

	const debtTotal =
		totals.rawHttpRoutes +
		totals.tenantTxSelfManaged +
		totals.publicInTenantFactories +
		totals.withTenantCtxCalls +
		totals.accessGuardImports;

	if (isStrict && debtTotal > 0) {
		process.stderr.write(
			`\n🚨 [STRICT FAIL] Осталось ${debtTotal} нарушений периметра routeFactories / legacy guards.\n`,
		);
		printFailureManifesto("ROUTE_FACTORIES_AND_RLS", {
			details: `rawHttpRoutes=${totals.rawHttpRoutes}, tenantTxSelfManaged=${totals.tenantTxSelfManaged}, publicInTenant=${totals.publicInTenantFactories}, withTenantCtx=${totals.withTenantCtxCalls}, accessGuard=${totals.accessGuardImports}`,
		});
		process.exit(1);
	}
	process.stdout.write("\n✅ [ROUTE FACTORIES REPORT OK]\n\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
	main();
}
