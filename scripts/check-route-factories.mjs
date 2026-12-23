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

const MUTATING_HTTP_METHODS = new Set(["PUT", "PATCH", "DELETE"]);
const DB_WRITE_METHODS = new Set(["insert", "update", "delete"]);
const DB_EXECUTOR_NAMES = new Set(["tx", "db", "trx", "executor", "bypassTx"]);
const FINANCIAL_DOMAIN_RE = /(?:^|\/)(?:cashbox\/|billingRoutes\/|payroll(?:\.ts|\/))/;
const LEGACY_ADMIN_SECRET_BYPASS_FILES = new Set([
	"apps/api/src/routes/licensingRoutes.ts",
	"apps/api/src/routes/pharmacology.ts",
	"apps/api/src/routes/prescriptions.ts",
]);

/**
 * Монотонные потолки периметра Wave B2 (только вниз до 0!).
 * Превышение любого потолка в дефолтном запуске `npm run check:route-factories` = Exit 1!
 */
export const ROUTE_FACTORY_CEILINGS = {
	/** 0 не-WebSocket сырых маршрутов (app.post/put/patch/delete/get мимо 5 фабрик). */
	nonWsRawHttpRoutes: 0,
	/** Текущий потолок всех rawHttpRoutes (3 WebSocket upgrade-хэндлера: speechLive + 2× websocket). */
	rawHttpRoutes: 3,
	tenantTxSelfManaged: 0,
	publicInTenantFactories: 0,
	withTenantCtxCalls: 0,
	accessGuardImports: 0,
	/** PUT/PATCH/DELETE запрещены в defineTenantQuery (PG18 READ ONLY), включая массивы и константы. */
	mutatingMethodInQuery: 0,
	/** tx.insert/update/delete запрещены внутри defineTenantQuery (PG18 25006). */
	writeInTenantQuery: 0,
	/** Жёсткий потолок на legacy `allowAdminSecretBypass: true` (5 в licensingRoutes/pharmacology/prescriptions). */
	allowAdminSecretBypassTrue: 5,
	/** 0 `allowAdminSecretBypass: true` за пределами 3 legacy-файлов (анти-подмена). */
	unauthorizedAdminSecretBypass: 0,
	/** Монотонный потолок на `idempotency: "optional_header"` в финансовых доменах (cashbox/billingRoutes/payroll: осталось 2 в payroll.ts). */
	financialOptionalIdempotency: 2,
};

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

function unwrapNode(node) {
	let cur = node;
	while (cur && (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isNonNullExpression(cur))) {
		cur = cur.expression;
	}
	return cur;
}

function extractMethodValues(node, constants) {
	if (!node) return [];
	const unwrapped = unwrapNode(node);
	if (!unwrapped) return [];
	if (ts.isArrayLiteralExpression(unwrapped)) {
		const out = [];
		for (const el of unwrapped.elements) {
			const v = literalStringValue(unwrapNode(el), constants);
			if (v) out.push(v.toUpperCase());
		}
		return out;
	}
	const single = literalStringValue(unwrapped, constants);
	return single ? [single.toUpperCase()] : [];
}

function isTrueBooleanExpr(node, moduleBooleans) {
	const unwrapped = unwrapNode(node);
	if (!unwrapped) return false;
	if (unwrapped.kind === ts.SyntaxKind.TrueKeyword) return true;
	if (ts.isIdentifier(unwrapped) && moduleBooleans.get(unwrapped.text) === true) return true;
	if (
		ts.isPrefixUnaryExpression(unwrapped) &&
		unwrapped.operator === ts.SyntaxKind.ExclamationToken &&
		unwrapNode(unwrapped.operand)?.kind === ts.SyntaxKind.FalseKeyword
	) {
		return true;
	}
	return false;
}

function resolveReceiverName(expr) {
	const unwrapped = unwrapNode(expr);
	if (!unwrapped) return null;
	if (ts.isIdentifier(unwrapped)) return unwrapped.text;
	if (ts.isPropertyAccessExpression(unwrapped)) return unwrapped.name.text;
	return null;
}

function isWebSocketOptionsArg(node) {
	if (!node || !ts.isObjectLiteralExpression(node)) return false;
	const wsProp = getPropertyAssignment(node, "websocket");
	return Boolean(wsProp && ts.isPropertyAssignment(wsProp) && wsProp.initializer.kind === ts.SyntaxKind.TrueKeyword);
}

function handlerContainsDbWrite(handlerNode) {
	if (!handlerNode) return null;
	let found = null;
	const scan = (n) => {
		if (found) return;
		if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
			const method = n.expression.name.text;
			const target = unwrapNode(n.expression.expression);
			if (DB_WRITE_METHODS.has(method) && target && ts.isIdentifier(target) && DB_EXECUTOR_NAMES.has(target.text)) {
				found = { node: n, target: target.text, method };
				return;
			}
		}
		ts.forEachChild(n, scan);
	};
	scan(handlerNode);
	return found;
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
	const moduleBooleans = new Map();
	const factoryAliases = new Map(); // localName -> canonical factory name
	const factoryNamespaces = new Set();
	const withTenantCtxAliases = new Set(["withTenantCtx"]);
	for (const fn of ALL_FACTORY_NAMES) factoryAliases.set(fn, fn);

	for (const statement of sourceFile.statements) {
		if (ts.isImportDeclaration(statement) && ts.isStringLiteralLike(statement.moduleSpecifier)) {
			const spec = statement.moduleSpecifier.text;
			const clause = statement.importClause;
			if (clause && !clause.isTypeOnly && clause.namedBindings) {
				if (ts.isNamespaceImport(clause.namedBindings) && /routeFactories/.test(spec)) {
					factoryNamespaces.add(clause.namedBindings.name.text);
				} else if (ts.isNamedImports(clause.namedBindings)) {
					for (const el of clause.namedBindings.elements) {
						if (el.isTypeOnly) continue;
						const orig = el.propertyName ? el.propertyName.text : el.name.text;
						const local = el.name.text;
						if (ALL_FACTORY_NAMES.has(orig)) factoryAliases.set(local, orig);
						if (orig === "withTenantCtx") withTenantCtxAliases.add(local);
					}
				}
			}
		}
		if (!ts.isVariableStatement(statement)) continue;
		for (const decl of statement.declarationList.declarations) {
			if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
			const val = literalStringValue(decl.initializer, moduleConstants);
			if (val !== null) {
				moduleConstants.set(decl.name.text, val);
			} else if (isTrueBooleanExpr(decl.initializer, moduleBooleans)) {
				moduleBooleans.set(decl.name.text, true);
			}
		}
	}

	const rawHttpRoutes = [];
	const nonWsRawHttpRoutes = [];
	const tenantTxSelfManaged = [];
	const publicInTenantFactories = [];
	const withTenantCtxCalls = [];
	const accessGuardImports = [];
	const mutatingMethodInQuery = [];
	const writeInTenantQuery = [];
	const allowAdminSecretBypassTrue = [];
	const unauthorizedAdminSecretBypass = [];
	const financialOptionalIdempotency = [];
	const isFinancialFile = FINANCIAL_DOMAIN_RE.test(normalizedFile);
	const isLegacyAdminBypassAllowed = LEGACY_ADMIN_SECRET_BYPASS_FILES.has(normalizedFile);
	const factoryCounts = {
		defineTenantQuery: 0,
		defineTenantMutation: 0,
		defineStreamRoute: 0,
		definePublicRoute: 0,
		defineWebhookRoute: 0,
	};

	const inspectFactoryCall = (fnName, node) => {
		factoryCounts[fnName] += 1;
		const specArg = node.arguments[1];
		if (!specArg || !ts.isObjectLiteralExpression(specArg)) return;

		const pathProp =
			getPropertyAssignment(specArg, "path") ??
			getPropertyAssignment(specArg, "url");
		const routePath =
			pathProp && ts.isPropertyAssignment(pathProp)
				? literalStringValue(pathProp.initializer, moduleConstants)
				: null;

		if (TENANT_FACTORY_NAMES.has(fnName)) {
			const permProp = getPropertyAssignment(specArg, "permission");
			if (permProp && ts.isPropertyAssignment(permProp)) {
				const permValue = literalStringValue(
					permProp.initializer,
					moduleConstants,
				);
				if (permValue === "public") {
					publicInTenantFactories.push({
						file: normalizedFile,
						line: lineNumberOf(sourceFile, permProp),
						factory: fnName,
						path: routePath,
					});
				}
			}
		}

		if (fnName === "defineTenantQuery") {
			const methodProp = getPropertyAssignment(specArg, "method");
			if (methodProp && ts.isPropertyAssignment(methodProp)) {
				const methods = extractMethodValues(methodProp.initializer, moduleConstants);
				for (const upperMethod of methods) {
					if (MUTATING_HTTP_METHODS.has(upperMethod)) {
						mutatingMethodInQuery.push({
							file: normalizedFile,
							line: lineNumberOf(sourceFile, methodProp),
							method: upperMethod,
							path: routePath,
						});
					}
				}
			}
			const handlerProp =
				getPropertyAssignment(specArg, "handler") ??
				getPropertyAssignment(specArg, "query");
			if (handlerProp && ts.isPropertyAssignment(handlerProp)) {
				const writeHit = handlerContainsDbWrite(handlerProp.initializer);
				if (writeHit) {
					writeInTenantQuery.push({
						file: normalizedFile,
						line: lineNumberOf(sourceFile, writeHit.node),
						op: `${writeHit.target}.${writeHit.method}`,
						path: routePath,
					});
				}
			}
		}

		if (fnName === "defineTenantMutation" && isFinancialFile) {
			const idempProp = getPropertyAssignment(specArg, "idempotency");
			if (idempProp && ts.isPropertyAssignment(idempProp)) {
				const idempVal = literalStringValue(idempProp.initializer, moduleConstants);
				if (idempVal === "optional_header") {
					financialOptionalIdempotency.push({
						file: normalizedFile,
						line: lineNumberOf(sourceFile, idempProp),
						path: routePath,
					});
				}
			}
		}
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
			if (
				name === "allowAdminSecretBypass" &&
				ts.isPropertyAssignment(node) &&
				isTrueBooleanExpr(node.initializer, moduleBooleans)
			) {
				const hit = {
					file: normalizedFile,
					line: lineNumberOf(sourceFile, node),
				};
				allowAdminSecretBypassTrue.push(hit);
				if (!isLegacyAdminBypassAllowed) {
					unauthorizedAdminSecretBypass.push(hit);
				}
			}
		}

		if (ts.isCallExpression(node)) {
			const callee = unwrapNode(node.expression);
			if (callee && ts.isIdentifier(callee)) {
				const fnName = callee.text;
				if (withTenantCtxAliases.has(fnName)) {
					withTenantCtxCalls.push({
						file: normalizedFile,
						line: lineNumberOf(sourceFile, node),
					});
				}

				const canonicalFactory = factoryAliases.get(fnName);
				if (canonicalFactory) {
					inspectFactoryCall(canonicalFactory, node);
				}
			} else if (callee && (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee))) {
				const verb = ts.isPropertyAccessExpression(callee)
					? callee.name.text
					: ts.isStringLiteralLike(callee.argumentExpression)
						? callee.argumentExpression.text
						: null;
				const receiver = resolveReceiverName(callee.expression);

				if (verb && receiver && factoryNamespaces.has(receiver) && ALL_FACTORY_NAMES.has(verb)) {
					inspectFactoryCall(verb, node);
				} else if (verb && receiver && !NON_FASTIFY_RECEIVERS.has(receiver)) {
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
								const isWebSocket = isWebSocketOptionsArg(opts);
								const item = {
									file: normalizedFile,
									line: lineNumberOf(sourceFile, node),
									receiver,
									method: (methodVal ?? "ROUTE").toUpperCase(),
									path: routePath,
									isWebSocket,
								};
								rawHttpRoutes.push(item);
								if (!isWebSocket) nonWsRawHttpRoutes.push(item);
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
							const isWebSocket = verb === "get" && isWebSocketOptionsArg(node.arguments[1]);
							const item = {
								file: normalizedFile,
								line: lineNumberOf(sourceFile, node),
								receiver,
								method: verb.toUpperCase(),
								path: resolvedPath,
								isWebSocket,
							};
							rawHttpRoutes.push(item);
							if (!isWebSocket) nonWsRawHttpRoutes.push(item);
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
		nonWsRawHttpRoutes,
		tenantTxSelfManaged,
		publicInTenantFactories,
		withTenantCtxCalls,
		accessGuardImports,
		mutatingMethodInQuery,
		writeInTenantQuery,
		allowAdminSecretBypassTrue,
		unauthorizedAdminSecretBypass,
		financialOptionalIdempotency,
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
	const nonWsRawHttpRoutes = [];
	const tenantTxSelfManaged = [];
	const publicInTenantFactories = [];
	const withTenantCtxCalls = [];
	const accessGuardImports = [];
	const mutatingMethodInQuery = [];
	const writeInTenantQuery = [];
	const allowAdminSecretBypassTrue = [];
	const unauthorizedAdminSecretBypass = [];
	const financialOptionalIdempotency = [];

	const rawFiles = new Set();
	const nonWsRawFiles = new Set();
	const selfManagedFiles = new Set();
	const publicPermissionFiles = new Set();
	const withTenantCtxFiles = new Set();
	const accessGuardFiles = new Set();
	const mutatingQueryFiles = new Set();
	const writeQueryFiles = new Set();
	const adminSecretBypassFiles = new Set();
	const unauthorizedAdminBypassFiles = new Set();
	const financialOptionalIdempFiles = new Set();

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
				mutatingMethodInQuery: 0,
				writeInTenantQuery: 0,
				allowAdminSecretBypassTrue: 0,
				financialOptionalIdempotency: 0,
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
		if (result.nonWsRawHttpRoutes.length > 0) {
			nonWsRawFiles.add(relPath);
			nonWsRawHttpRoutes.push(...result.nonWsRawHttpRoutes);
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
		if (result.mutatingMethodInQuery.length > 0) {
			mutatingQueryFiles.add(relPath);
			mutatingMethodInQuery.push(...result.mutatingMethodInQuery);
			dom.mutatingMethodInQuery += result.mutatingMethodInQuery.length;
		}
		if (result.writeInTenantQuery.length > 0) {
			writeQueryFiles.add(relPath);
			writeInTenantQuery.push(...result.writeInTenantQuery);
			dom.writeInTenantQuery += result.writeInTenantQuery.length;
		}
		if (result.allowAdminSecretBypassTrue.length > 0) {
			adminSecretBypassFiles.add(relPath);
			allowAdminSecretBypassTrue.push(...result.allowAdminSecretBypassTrue);
			dom.allowAdminSecretBypassTrue += result.allowAdminSecretBypassTrue.length;
		}
		if (result.unauthorizedAdminSecretBypass.length > 0) {
			unauthorizedAdminBypassFiles.add(relPath);
			unauthorizedAdminSecretBypass.push(...result.unauthorizedAdminSecretBypass);
		}
		if (result.financialOptionalIdempotency.length > 0) {
			financialOptionalIdempFiles.add(relPath);
			financialOptionalIdempotency.push(...result.financialOptionalIdempotency);
			dom.financialOptionalIdempotency += result.financialOptionalIdempotency.length;
		}
	}

	const byDomain = [...byDomainMap.values()]
		.filter(
			(d) =>
				d.rawHttpRoutes +
					d.tenantTxSelfManaged +
					d.publicInTenantFactories +
					d.withTenantCtxCalls +
					d.accessGuardImports +
					d.mutatingMethodInQuery +
					d.writeInTenantQuery +
					d.allowAdminSecretBypassTrue +
					d.financialOptionalIdempotency >
				0,
		)
		.sort(
			(a, b) =>
				b.rawHttpRoutes +
				b.publicInTenantFactories +
				b.withTenantCtxCalls +
				b.accessGuardImports +
				b.mutatingMethodInQuery +
				b.writeInTenantQuery +
				b.allowAdminSecretBypassTrue -
				(a.rawHttpRoutes +
					a.publicInTenantFactories +
					a.withTenantCtxCalls +
					a.accessGuardImports +
					a.mutatingMethodInQuery +
					a.writeInTenantQuery +
					a.allowAdminSecretBypassTrue),
		);

	return {
		scannedFiles: files.length,
		totals: {
			rawHttpRoutes: rawHttpRoutes.length,
			rawHttpRouteFiles: rawFiles.size,
			nonWsRawHttpRoutes: nonWsRawHttpRoutes.length,
			nonWsRawHttpRouteFiles: nonWsRawFiles.size,
			tenantTxSelfManaged: tenantTxSelfManaged.length,
			tenantTxSelfManagedFiles: selfManagedFiles.size,
			publicInTenantFactories: publicInTenantFactories.length,
			publicInTenantFactoryFiles: publicPermissionFiles.size,
			withTenantCtxCalls: withTenantCtxCalls.length,
			withTenantCtxFiles: withTenantCtxFiles.size,
			accessGuardImports: accessGuardImports.length,
			accessGuardFiles: accessGuardFiles.size,
			mutatingMethodInQuery: mutatingMethodInQuery.length,
			mutatingMethodInQueryFiles: mutatingQueryFiles.size,
			writeInTenantQuery: writeInTenantQuery.length,
			writeInTenantQueryFiles: writeQueryFiles.size,
			allowAdminSecretBypassTrue: allowAdminSecretBypassTrue.length,
			allowAdminSecretBypassTrueFiles: adminSecretBypassFiles.size,
			unauthorizedAdminSecretBypass: unauthorizedAdminSecretBypass.length,
			unauthorizedAdminSecretBypassFiles: unauthorizedAdminBypassFiles.size,
			financialOptionalIdempotency: financialOptionalIdempotency.length,
			financialOptionalIdempotencyFiles: financialOptionalIdempFiles.size,
			factories,
		},
		findings: {
			rawHttpRoutes,
			nonWsRawHttpRoutes,
			tenantTxSelfManaged,
			publicInTenantFactories,
			withTenantCtxCalls,
			accessGuardImports,
			mutatingMethodInQuery,
			writeInTenantQuery,
			allowAdminSecretBypassTrue,
			unauthorizedAdminSecretBypass,
			financialOptionalIdempotency,
		},
		byDomain,
	};
}

/**
 * Оценивает отчёт по монотонным потолкам ROUTE_FACTORY_CEILINGS.
 * Возвращает список нарушений при превышении любого потолка (или > 0 в --strict).
 */
export function evaluateRouteFactoryCeilings(report, options = {}) {
	const strict = Boolean(options.strict);
	const ceilings = options.ceilings ?? ROUTE_FACTORY_CEILINGS;
	const violations = [];
	const { totals } = report;

	for (const [metric, ceiling] of Object.entries(ceilings)) {
		const current = totals[metric] ?? 0;
		const limit = strict ? 0 : ceiling;
		if (current > limit) {
			violations.push({
				metric,
				current,
				limit,
				delta: current - limit,
			});
		}
	}
	return { ok: violations.length === 0, violations };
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
	const ceilingCheck = evaluateRouteFactoryCeilings(report, { strict: isStrict });

	if (isJson) {
		process.stdout.write(`${JSON.stringify({ ...report, ceilings: ROUTE_FACTORY_CEILINGS, ceilingCheck }, null, 2)}\n`);
		if (!ceilingCheck.ok) process.exit(1);
		return;
	}

	if (listCategory) {
		const map = {
			raw: report.findings.rawHttpRoutes,
			"non-ws-raw": report.findings.nonWsRawHttpRoutes,
			"self-managed": report.findings.tenantTxSelfManaged,
			"public-permission": report.findings.publicInTenantFactories,
			"with-tenant-ctx": report.findings.withTenantCtxCalls,
			"access-guard": report.findings.accessGuardImports,
			"mutating-query": report.findings.mutatingMethodInQuery,
			"write-in-query": report.findings.writeInTenantQuery,
			"admin-secret-bypass": report.findings.allowAdminSecretBypassTrue,
			"unauthorized-admin-bypass": report.findings.unauthorizedAdminSecretBypass,
			"financial-optional-idempotency": report.findings.financialOptionalIdempotency,
		};
		const rows = map[listCategory];
		if (!rows) {
			process.stderr.write(
				`Неизвестная категория "${listCategory}". Доступны: ${Object.keys(map).join(", ")}\n`,
			);
			process.exit(1);
		}
		process.stdout.write(`\n=== WAVE B2 ROUTE FACTORIES: ${listCategory} (${rows.length}) ===\n`);
		for (const item of rows) {
			const detail =
				"method" in item && "receiver" in item
					? `${item.receiver}.${item.method.toLowerCase()} ${item.path ?? ""}${item.isWebSocket ? " [ws]" : ""}`
					: "method" in item
						? `defineTenantQuery(method: "${item.method}") ${item.path ?? ""}`
						: "op" in item
							? `defineTenantQuery -> ${item.op}() ${item.path ?? ""}`
							: "factory" in item
								? `${item.factory}(permission: "public") ${item.path ?? ""}`
								: "specifier" in item
									? `import "${item.specifier}"`
									: "path" in item && item.path
										? `${item.path}`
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
		`  rawHttpRoutes (all app.get/post/...):   ${String(totals.rawHttpRoutes).padStart(5)} / ${ROUTE_FACTORY_CEILINGS.rawHttpRoutes} (${totals.rawHttpRouteFiles} files, non-WS=${totals.nonWsRawHttpRoutes}/${ROUTE_FACTORY_CEILINGS.nonWsRawHttpRoutes})\n`,
	);
	process.stdout.write(
		`  tenantTxSelfManaged flags:              ${String(totals.tenantTxSelfManaged).padStart(5)} / ${ROUTE_FACTORY_CEILINGS.tenantTxSelfManaged} (${totals.tenantTxSelfManagedFiles} files)\n`,
	);
	process.stdout.write(
		`  permission: "public" in tenant factory: ${String(totals.publicInTenantFactories).padStart(5)} / ${ROUTE_FACTORY_CEILINGS.publicInTenantFactories} (${totals.publicInTenantFactoryFiles} files)\n`,
	);
	process.stdout.write(
		`  legacy withTenantCtx(...) calls:        ${String(totals.withTenantCtxCalls).padStart(5)} / ${ROUTE_FACTORY_CEILINGS.withTenantCtxCalls} (${totals.withTenantCtxFiles} files)\n`,
	);
	process.stdout.write(
		`  legacy accessGuard imports:             ${String(totals.accessGuardImports).padStart(5)} / ${ROUTE_FACTORY_CEILINGS.accessGuardImports} (${totals.accessGuardFiles} files)\n`,
	);
	process.stdout.write(
		`  mutating method in defineTenantQuery:   ${String(totals.mutatingMethodInQuery).padStart(5)} / ${ROUTE_FACTORY_CEILINGS.mutatingMethodInQuery} (${totals.mutatingMethodInQueryFiles} files)\n`,
	);
	process.stdout.write(
		`  DB write inside defineTenantQuery:      ${String(totals.writeInTenantQuery).padStart(5)} / ${ROUTE_FACTORY_CEILINGS.writeInTenantQuery} (${totals.writeInTenantQueryFiles} files)\n`,
	);
	process.stdout.write(
		`  allowAdminSecretBypass: true (ceiling): ${String(totals.allowAdminSecretBypassTrue).padStart(5)} / ${ROUTE_FACTORY_CEILINGS.allowAdminSecretBypassTrue} (${totals.allowAdminSecretBypassTrueFiles} files, unauthorized=${totals.unauthorizedAdminSecretBypass}/${ROUTE_FACTORY_CEILINGS.unauthorizedAdminSecretBypass})\n`,
	);
	process.stdout.write(
		`  financial optional_header idempotency:  ${String(totals.financialOptionalIdempotency).padStart(5)} / ${ROUTE_FACTORY_CEILINGS.financialOptionalIdempotency} (${totals.financialOptionalIdempotencyFiles} files)\n`,
	);
	process.stdout.write("--------------------------------------------------------------------------------\n");
	process.stdout.write("Top domains for Wave B2 Phase 2:\n");
	for (const d of report.byDomain.slice(0, 15)) {
		process.stdout.write(
			`  ${d.domain.padEnd(24)} raw=${String(d.rawHttpRoutes).padStart(3)} | selfManaged=${String(d.tenantTxSelfManaged).padStart(3)} | pub=${String(d.publicInTenantFactories).padStart(3)} | withCtx=${String(d.withTenantCtxCalls).padStart(3)} | adminBypass=${String(d.allowAdminSecretBypassTrue).padStart(2)} | finOptIdemp=${String(d.financialOptionalIdempotency).padStart(2)}\n`,
		);
	}
	process.stdout.write("================================================================================\n");

	if (!ceilingCheck.ok) {
		const summary = ceilingCheck.violations
			.map((v) => `${v.metric}=${v.current} > limit ${v.limit} (+${v.delta})`)
			.join(", ");
		process.stderr.write(
			`\n🚨 [${isStrict ? "STRICT FAIL" : "RATCHET CEILING BREACHED"}] Нарушение периметра routeFactories: ${summary}\n`,
		);
		printFailureManifesto("ROUTE_FACTORIES_AND_RLS", {
			details: summary,
		});
		process.exit(1);
	}
	process.stdout.write("\n✅ [ROUTE FACTORIES PERIMETER & RATCHET OK]\n\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
	main();
}
