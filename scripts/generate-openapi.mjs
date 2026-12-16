#!/usr/bin/env node
/**
 * scripts/generate-openapi.mjs
 *
 * AST + Zod Introspection OpenAPI 3.1.0 Generator & Typed SDK Client Builder.
 * - Traverses routeRegistrar.ts -> apps/api/src/routes/** with prefix propagation
 * - Extracts all routeFactories (Query, Mutation, Stream, Public, Webhook) + WS endpoints
 * - Converts Zod schemas (local AST + @dental/shared runtime Zod defs) to OpenAPI 3.1 JSON Schema
 * - Detects & flags duplicate routes (/api/v1/X <-> /api/X and mounted prefix aliases)
 * - Validates the generated OpenAPI 3.1.0 document (0 warnings target)
 * - Emits apps/api/openapi.generated.json & packages/shared/src/apiClient/generatedClient.ts
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const DEFAULT_OPENAPI_OUT = path.join(REPO_ROOT, "apps", "api", "openapi.generated.json");
const DEFAULT_SDK_OUT = path.join(REPO_ROOT, "packages", "shared", "src", "apiClient", "generatedClient.ts");
const ROUTE_REGISTRAR_PATH = path.join(REPO_ROOT, "apps", "api", "src", "serverModules", "routeRegistrar.ts");
const ROUTES_ROOT_DIR = path.join(REPO_ROOT, "apps", "api", "src", "routes");
const SHARED_DIST_ENTRY = path.join(REPO_ROOT, "packages", "shared", "dist", "index.js");

const ROUTE_FACTORIES = new Map([
	["defineTenantQuery", "tenant_query"],
	["defineTenantMutation", "tenant_mutation"],
	["defineStreamRoute", "stream_route"],
	["definePublicRoute", "public_route"],
	["defineWebhookRoute", "webhook_route"],
]);

const HTTP_VERBS = new Set(["get", "post", "put", "patch", "delete", "head", "options"]);
const SKIP_DIRS = new Set(["node_modules", "dist", "tests", "__tests__"]);

function collectTsFiles(dir) {
	const results = [];
	if (!existsSync(dir)) return results;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (!SKIP_DIRS.has(entry.name)) {
				results.push(...collectTsFiles(fullPath));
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

function normalizePosix(p) {
	return p.replace(/\\/g, "/");
}

function resolveImportTarget(fromFileAbs, specifier) {
	if (!specifier.startsWith(".")) return null;
	const raw = specifier.replace(/\.js$/, ".ts");
	const direct = path.resolve(path.dirname(fromFileAbs), raw);
	if (existsSync(direct)) return direct;
	const indexTs = path.resolve(path.dirname(fromFileAbs), specifier.replace(/\.js$/, ""), "index.ts");
	if (existsSync(indexTs)) return indexTs;
	return null;
}

function unwrapParens(node) {
	let curr = node;
	while (curr && (ts.isParenthesizedExpression(curr) || ts.isAsExpression(curr))) {
		curr = curr.expression;
	}
	return curr;
}

function evalStringExpr(node, consts) {
	if (!node) return null;
	const expr = unwrapParens(node);
	if (ts.isStringLiteralLike(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
		return expr.text;
	}
	if (ts.isIdentifier(expr)) {
		return consts.get(expr.text) ?? null;
	}
	if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
		const left = evalStringExpr(expr.left, consts);
		const right = evalStringExpr(expr.right, consts);
		if (left !== null && right !== null) return left + right;
	}
	if (ts.isTemplateExpression(expr)) {
		let out = expr.head.text;
		for (const span of expr.templateSpans) {
			const val = evalStringExpr(span.expression, consts);
			out += `${val ?? ":param"}${span.literal.text}`;
		}
		return out;
	}
	return null;
}

function getObjProp(obj, propName) {
	if (!obj || !ts.isObjectLiteralExpression(obj)) return null;
	for (const prop of obj.properties) {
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

function getPropValueNode(obj, propName) {
	const prop = getObjProp(obj, propName);
	if (!prop) return null;
	if (ts.isShorthandPropertyAssignment(prop)) return prop.name;
	if (ts.isPropertyAssignment(prop)) return prop.initializer;
	return null;
}

function isZodChainRoot(node) {
	let curr = unwrapParens(node);
	while (curr) {
		if (ts.isIdentifier(curr) && curr.text === "z") return true;
		if (ts.isPropertyAccessExpression(curr)) {
			curr = unwrapParens(curr.expression);
			continue;
		}
		if (ts.isCallExpression(curr)) {
			curr = unwrapParens(curr.expression);
			continue;
		}
		return false;
	}
	return false;
}

function zodAstToJsonSchema(node, moduleAstIndex, absFile, sharedExports, depth = 0, cache = new Map()) {
	if (!node || depth > 14) return {};
	const expr = unwrapParens(node);

	if (ts.isIdentifier(expr)) {
		const cacheKey = `${absFile}::${expr.text}`;
		const cached = cache.get(cacheKey);
		if (cached) return cached;
		const localInfo = moduleAstIndex.get(absFile);
		if (localInfo) {
			const localVar = localInfo.varDecls.get(expr.text);
			if (localVar) {
				const resolved = zodAstToJsonSchema(localVar, moduleAstIndex, absFile, sharedExports, depth + 1, cache);
				cache.set(cacheKey, resolved);
				return resolved;
			}
			const imp = localInfo.imports.get(expr.text);
			if (imp) {
				if (imp.from === "@dental/shared" && sharedExports && imp.importedName in sharedExports) {
					const resolved = zodRuntimeToJsonSchema(sharedExports[imp.importedName], depth + 1, imp.importedName);
					cache.set(cacheKey, resolved);
					return resolved;
				}
				if (imp.targetAbsFile && moduleAstIndex.has(imp.targetAbsFile)) {
					const resolved = zodAstToJsonSchema(
						ts.factory.createIdentifier(imp.importedName),
						moduleAstIndex,
						imp.targetAbsFile,
						sharedExports,
						depth + 1,
						cache,
					);
					cache.set(cacheKey, resolved);
					return resolved;
				}
			}
		}
		return {};
	}

	if (!ts.isCallExpression(expr)) {
		return {};
	}

	const callee = unwrapParens(expr.expression);
	if (!ts.isPropertyAccessExpression(callee)) {
		return {};
	}

	const methodName = callee.name.text;
	const target = unwrapParens(callee.expression);

	if (ts.isIdentifier(target) && target.text === "z") {
		switch (methodName) {
			case "string":
				return { type: "string" };
			case "number":
				return { type: "number" };
			case "boolean":
				return { type: "boolean" };
			case "date":
				return { type: "string", format: "date-time" };
			case "unknown":
			case "any":
				return {};
			case "null":
				return { type: "null" };
			case "literal": {
				const arg0 = expr.arguments[0] ? unwrapParens(expr.arguments[0]) : null;
				if (arg0 && ts.isStringLiteralLike(arg0)) return { type: "string", const: arg0.text };
				if (arg0 && ts.isNumericLiteral(arg0)) return { type: "number", const: Number(arg0.text) };
				if (arg0 && arg0.kind === ts.SyntaxKind.TrueKeyword) return { type: "boolean", const: true };
				if (arg0 && arg0.kind === ts.SyntaxKind.FalseKeyword) return { type: "boolean", const: false };
				return {};
			}
			case "enum": {
				const arg0 = expr.arguments[0] ? unwrapParens(expr.arguments[0]) : null;
				if (arg0 && ts.isArrayLiteralExpression(arg0)) {
					const values = [];
					for (const el of arg0.elements) {
						const lit = unwrapParens(el);
						if (ts.isStringLiteralLike(lit)) values.push(lit.text);
					}
					if (values.length > 0) return { type: "string", enum: values };
				}
				return { type: "string" };
			}
			case "array": {
				const itemSchema = expr.arguments[0]
					? zodAstToJsonSchema(expr.arguments[0], moduleAstIndex, absFile, sharedExports, depth + 1)
					: {};
				return { type: "array", items: itemSchema };
			}
			case "record": {
				const valArg = expr.arguments.length >= 2 ? expr.arguments[1] : expr.arguments[0];
				const valSchema = valArg
					? zodAstToJsonSchema(valArg, moduleAstIndex, absFile, sharedExports, depth + 1)
					: {};
				return { type: "object", additionalProperties: valSchema };
			}
			case "union": {
				const arg0 = expr.arguments[0] ? unwrapParens(expr.arguments[0]) : null;
				if (arg0 && ts.isArrayLiteralExpression(arg0)) {
					const variants = arg0.elements.map((el) =>
						zodAstToJsonSchema(el, moduleAstIndex, absFile, sharedExports, depth + 1),
					);
					return { anyOf: variants };
				}
				return {};
			}
			case "discriminatedUnion": {
				const arg1 = expr.arguments[1] ? unwrapParens(expr.arguments[1]) : null;
				if (arg1 && ts.isArrayLiteralExpression(arg1)) {
					const variants = arg1.elements.map((el) =>
						zodAstToJsonSchema(el, moduleAstIndex, absFile, sharedExports, depth + 1),
					);
					return { anyOf: variants };
				}
				return {};
			}
			case "object": {
				const arg0 = expr.arguments[0] ? unwrapParens(expr.arguments[0]) : null;
				const properties = {};
				const required = [];
				if (arg0 && ts.isObjectLiteralExpression(arg0)) {
					for (const prop of arg0.properties) {
						if (!ts.isPropertyAssignment(prop)) continue;
						const key =
							ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name)
								? prop.name.text
								: null;
						if (!key) continue;
						const propSchema = zodAstToJsonSchema(
							prop.initializer,
							moduleAstIndex,
							absFile,
							sharedExports,
							depth + 1,
						);
						const isOpt = Boolean(propSchema["x-optional"]);
						const cleanProp = { ...propSchema };
						delete cleanProp["x-optional"];
						properties[key] = cleanProp;
						if (!isOpt) {
							required.push(key);
						}
					}
				}
				return {
					type: "object",
					properties,
					...(required.length > 0 ? { required } : {}),
				};
			}
			default:
				return {};
		}
	}

	if (!isZodChainRoot(expr) && !ts.isCallExpression(target) && !ts.isIdentifier(target)) {
		return {};
	}

	const base = zodAstToJsonSchema(target, moduleAstIndex, absFile, sharedExports, depth + 1);
	const cloned = { ...base };

	switch (methodName) {
		case "strict":
			if (cloned.type === "object") cloned.additionalProperties = false;
			return cloned;
		case "passthrough":
			if (cloned.type === "object") cloned.additionalProperties = true;
			return cloned;
		case "partial":
			if (cloned.type === "object") delete cloned.required;
			return cloned;
		case "optional":
			cloned["x-optional"] = true;
			return cloned;
		case "default":
			cloned["x-optional"] = true;
			return cloned;
		case "nullable": {
			if (typeof cloned.type === "string") {
				cloned.type = [cloned.type, "null"];
				return cloned;
			}
			return { anyOf: [cloned, { type: "null" }] };
		}
		case "uuid":
			cloned.format = "uuid";
			return cloned;
		case "email":
			cloned.format = "email";
			return cloned;
		case "url":
			cloned.format = "uri";
			return cloned;
		case "datetime":
			cloned.format = "date-time";
			return cloned;
		case "int":
			cloned.type = "integer";
			return cloned;
		case "positive":
			cloned.exclusiveMinimum = 0;
			return cloned;
		case "nonnegative":
			cloned.minimum = 0;
			return cloned;
		case "min": {
			const arg0 = expr.arguments[0] ? unwrapParens(expr.arguments[0]) : null;
			if (arg0 && ts.isNumericLiteral(arg0)) {
				const val = Number(arg0.text);
				if (cloned.type === "string") cloned.minLength = val;
				else if (cloned.type === "number" || cloned.type === "integer") cloned.minimum = val;
				else if (cloned.type === "array") cloned.minItems = val;
			}
			return cloned;
		}
		case "max": {
			const arg0 = expr.arguments[0] ? unwrapParens(expr.arguments[0]) : null;
			if (arg0 && ts.isNumericLiteral(arg0)) {
				const val = Number(arg0.text);
				if (cloned.type === "string") cloned.maxLength = val;
				else if (cloned.type === "number" || cloned.type === "integer") cloned.maximum = val;
				else if (cloned.type === "array") cloned.maxItems = val;
			}
			return cloned;
		}
		case "extend":
		case "merge": {
			const arg0 = expr.arguments[0] ? unwrapParens(expr.arguments[0]) : null;
			let extSchema = {};
			if (arg0 && ts.isObjectLiteralExpression(arg0)) {
				const fakeCall = ts.factory.createCallExpression(
					ts.factory.createPropertyAccessExpression(ts.factory.createIdentifier("z"), "object"),
					undefined,
					[arg0],
				);
				extSchema = zodAstToJsonSchema(fakeCall, moduleAstIndex, absFile, sharedExports, depth + 1);
			} else if (arg0) {
				extSchema = zodAstToJsonSchema(arg0, moduleAstIndex, absFile, sharedExports, depth + 1);
			}
			if (cloned.type === "object" || extSchema.type === "object") {
				const mergedProps = { ...(cloned.properties ?? {}), ...(extSchema.properties ?? {}) };
				const mergedReq = Array.from(new Set([...(cloned.required ?? []), ...(extSchema.required ?? [])]));
				return {
					type: "object",
					properties: mergedProps,
					...(mergedReq.length > 0 ? { required: mergedReq } : {}),
				};
			}
			return cloned;
		}
		case "refine":
		case "superRefine":
		case "transform":
		case "describe":
			return cloned;
		default:
			return cloned;
	}
}

export const zodRuntimeDegradations = [];

export function zodRuntimeToJsonSchema(zodSchema, depth = 0, label = "?") {
	if (!zodSchema || typeof zodSchema !== "object" || !("_def" in zodSchema) || depth > 12) {
		zodRuntimeDegradations.push(
			`${label}: guard miss (${!zodSchema ? "falsy" : typeof zodSchema !== "object" ? "non-object" : "_def" in zodSchema ? "depth>12" : "no _def"}), depth=${depth}`,
		);
		return {};
	}
	const def = zodSchema._def;
	const typeName = def?.typeName;
	switch (typeName) {
		case "ZodString":
			return { type: "string" };
		case "ZodNumber":
			return { type: "number" };
		case "ZodBoolean":
			return { type: "boolean" };
		case "ZodDate":
			return { type: "string", format: "date-time" };
		case "ZodNull":
			return { type: "null" };
		case "ZodEnum":
			return { type: "string", enum: Array.isArray(def.values) ? [...def.values] : [] };
		case "ZodLiteral":
			return { const: def.value };
		case "ZodOptional":
		case "ZodDefault": {
			const inner = zodRuntimeToJsonSchema(def.innerType, depth + 1, label);
			return { ...inner, "x-optional": true };
		}
		case "ZodNullable": {
			const inner = zodRuntimeToJsonSchema(def.innerType, depth + 1, label);
			if (typeof inner.type === "string") {
				return { ...inner, type: [inner.type, "null"] };
			}
			return { anyOf: [inner, { type: "null" }] };
		}
		case "ZodEffects":
			return zodRuntimeToJsonSchema(def.schema, depth + 1, label);
		case "ZodArray":
			return { type: "array", items: zodRuntimeToJsonSchema(def.type, depth + 1, label) };
		case "ZodRecord":
			return { type: "object", additionalProperties: zodRuntimeToJsonSchema(def.valueType, depth + 1, label) };
		case "ZodUnion":
		case "ZodDiscriminatedUnion": {
			const opts = Array.isArray(def.options)
				? def.options
				: def.options instanceof Map
					? Array.from(def.options.values())
					: [];
			return { anyOf: opts.map((o) => zodRuntimeToJsonSchema(o, depth + 1, label)) };
		}
		case "ZodObject": {
			const shapeFn = typeof def.shape === "function" ? def.shape : null;
			const shapeObj = shapeFn ? shapeFn() : def.shape ?? {};
			const properties = {};
			const required = [];
			for (const [k, fieldSchema] of Object.entries(shapeObj)) {
				const converted = zodRuntimeToJsonSchema(fieldSchema, depth + 1, `${label}.${k}`);
				const isOpt = Boolean(converted["x-optional"]);
				const clean = { ...converted };
				delete clean["x-optional"];
				properties[k] = clean;
				if (!isOpt) required.push(k);
			}
			return {
				type: "object",
				properties,
				...(required.length > 0 ? { required } : {}),
				...(def.unknownKeys === "strict" ? { additionalProperties: false } : {}),
			};
		}
		// Free-form schemas: an empty schema in OpenAPI 3.1 means "any value".
		case "ZodAny":
		case "ZodUnknown":
			return {};
		case "ZodTuple": {
			const items = Array.isArray(def.items) ? def.items.map((o) => zodRuntimeToJsonSchema(o, depth + 1, label)) : [];
			return {
				type: "array",
				...(items.length > 0 ? { prefixItems: items } : {}),
				...(def.rest ? { items: zodRuntimeToJsonSchema(def.rest, depth + 1, label) } : {}),
			};
		}
		case "ZodBigInt":
			return { type: "integer" };
		case "ZodNativeEnum": {
			const values = def.values instanceof Map ? Array.from(def.values.values()) : Object.values(def.values ?? {});
			return { type: "string", enum: values.filter((v) => typeof v !== "object") };
		}
		case "ZodSet":
			return { type: "array", items: zodRuntimeToJsonSchema(def.valueType, depth + 1, label), uniqueItems: true };
		case "ZodMap":
			return { type: "object", additionalProperties: zodRuntimeToJsonSchema(def.valueType, depth + 1, label) };
		case "ZodIntersection":
			return {
				allOf: [zodRuntimeToJsonSchema(def.left, depth + 1, label), zodRuntimeToJsonSchema(def.right, depth + 1, label)],
			};
		case "ZodLazy":
			return typeof def.getter === "function" ? zodRuntimeToJsonSchema(def.getter(), depth + 1, label) : {};
		case "ZodReadonly":
		case "ZodBranded":
			return zodRuntimeToJsonSchema(def.innerType, depth + 1, label);
		default: {
			zodRuntimeDegradations.push(`${label}: unhandled typeName=${typeName ?? "<none>"}`);
			return {};
		}
	}
}

export function cleanInternalSchemaFlags(schema) {
	// Primitives (type names, enum values, required entries) must pass through
	// unchanged — only x-optional flags are stripped from objects.
	if (schema === null || typeof schema !== "object") return schema;
	if (Array.isArray(schema)) return schema.map(cleanInternalSchemaFlags);
	const out = {};
	for (const [k, v] of Object.entries(schema)) {
		if (k === "x-optional") continue;
		out[k] = cleanInternalSchemaFlags(v);
	}
	return out;
}

function analyzeTsModule(absFile) {
	const sourceText = readFileSync(absFile, "utf8");
	const sourceFile = ts.createSourceFile(
		normalizePosix(absFile),
		sourceText,
		ts.ScriptTarget.Latest,
		false,
		ts.ScriptKind.TS,
	);

	const consts = new Map();
	const varDecls = new Map();
	const imports = new Map();
	const exportsMap = new Map();
	const starReexports = [];
	const fnBodies = new Map();
	let defaultExportExpr = null;

	for (const stmt of sourceFile.statements) {
		if (ts.isImportDeclaration(stmt) && ts.isStringLiteralLike(stmt.moduleSpecifier)) {
			const spec = stmt.moduleSpecifier.text;
			const targetAbsFile = resolveImportTarget(absFile, spec);
			const clause = stmt.importClause;
			if (clause?.name) {
				imports.set(clause.name.text, {
					from: spec,
					importedName: "default",
					targetAbsFile,
				});
			}
			if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
				for (const el of clause.namedBindings.elements) {
					imports.set(el.name.text, {
						from: spec,
						importedName: (el.propertyName ?? el.name).text,
						targetAbsFile,
					});
				}
			}
			continue;
		}

		if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteralLike(stmt.moduleSpecifier)) {
			const spec = stmt.moduleSpecifier.text;
			const targetAbsFile = resolveImportTarget(absFile, spec);
			if (!stmt.exportClause && targetAbsFile) {
				starReexports.push(targetAbsFile);
			} else if (stmt.exportClause && ts.isNamedExports(stmt.exportClause) && targetAbsFile) {
				for (const el of stmt.exportClause.elements) {
					exportsMap.set(el.name.text, {
						kind: "reexport",
						targetAbsFile,
						importedName: (el.propertyName ?? el.name).text,
					});
				}
			}
			continue;
		}

		if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
			defaultExportExpr = unwrapParens(stmt.expression);
			if (ts.isIdentifier(defaultExportExpr)) {
				exportsMap.set("default", { kind: "local", localName: defaultExportExpr.text });
			}
			continue;
		}

		const isExported = Boolean(stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
		const isDefault = Boolean(stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword));

		if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
			fnBodies.set(stmt.name.text, stmt.body);
			if (isExported) {
				exportsMap.set(isDefault ? "default" : stmt.name.text, {
					kind: "local",
					localName: stmt.name.text,
				});
			}
			continue;
		}

		if (ts.isVariableStatement(stmt)) {
			for (const decl of stmt.declarationList.declarations) {
				if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
				const init = unwrapParens(decl.initializer);
				varDecls.set(decl.name.text, init);
				const strVal = evalStringExpr(init, consts);
				if (strVal !== null) {
					consts.set(decl.name.text, strVal);
				}
				if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
					fnBodies.set(decl.name.text, init.body);
				}
				if (isExported) {
					exportsMap.set(decl.name.text, { kind: "local", localName: decl.name.text });
				}
			}
		}
	}

	return {
		absFile,
		relFile: normalizePosix(path.relative(REPO_ROOT, absFile)),
		rawText: sourceText,
		sourceFile,
		consts,
		varDecls,
		imports,
		exportsMap,
		starReexports,
		fnBodies,
	};
}

function resolveExportedTarget(moduleAstIndex, absFile, exportName, seen = new Set()) {
	const key = `${absFile}::${exportName}`;
	if (seen.has(key)) return null;
	seen.add(key);

	const info = moduleAstIndex.get(absFile);
	if (!info) return null;

	const exp = info.exportsMap.get(exportName);
	if (exp) {
		if (exp.kind === "local") {
			if (info.fnBodies.has(exp.localName)) {
				return { absFile, fnName: exp.localName };
			}
			const imp = info.imports.get(exp.localName);
			if (imp?.targetAbsFile) {
				return resolveExportedTarget(moduleAstIndex, imp.targetAbsFile, imp.importedName, seen);
			}
		}
		if (exp.kind === "reexport" && exp.targetAbsFile) {
			return resolveExportedTarget(moduleAstIndex, exp.targetAbsFile, exp.importedName, seen);
		}
	}

	if (exportName !== "default" && info.fnBodies.has(exportName)) {
		return { absFile, fnName: exportName };
	}

	for (const starTarget of info.starReexports) {
		const res = resolveExportedTarget(moduleAstIndex, starTarget, exportName, seen);
		if (res) return res;
	}
	return null;
}

function extractPermissionSummary(permNode, consts) {
	if (!permNode) return undefined;
	const expr = unwrapParens(permNode);
	const literal = evalStringExpr(expr, consts);
	if (literal) return literal;
	if (ts.isObjectLiteralExpression(expr)) {
		if (getPropValueNode(expr, "customCheck")) return "customCheck";
		const anyOfNode = getPropValueNode(expr, "anyOf");
		if (anyOfNode && ts.isArrayLiteralExpression(anyOfNode)) {
			const perms = anyOfNode.elements.map((e) => evalStringExpr(e, consts)).filter(Boolean);
			if (perms.length > 0) return `anyOf(${perms.join("|")})`;
		}
		const allOfNode = getPropValueNode(expr, "allOf");
		if (allOfNode && ts.isArrayLiteralExpression(allOfNode)) {
			const perms = allOfNode.elements.map((e) => evalStringExpr(e, consts)).filter(Boolean);
			if (perms.length > 0) return `allOf(${perms.join("&")})`;
		}
	}
	return "dynamic";
}

function joinRoutePrefix(prefix, subPath) {
	const cleanPrefix = prefix ? (prefix.endsWith("/") ? prefix.slice(0, -1) : prefix) : "";
	const cleanSub = subPath.startsWith("/") ? subPath : `/${subPath}`;
	if (!cleanPrefix) return cleanSub;
	if (cleanSub === "/") return cleanPrefix || "/";
	return `${cleanPrefix}${cleanSub}`;
}

function toOpenApiPath(fastifyPath) {
	const withoutQuery = fastifyPath.split("?")[0] ?? fastifyPath;
	let out = withoutQuery.replace(/:([A-Za-z0-9_]+)\?/g, "{$1}");
	out = out.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
	if (out.includes("*")) {
		out = out.replace(/\*$/g, "{wildcard}").replace(/\*/g, "{wildcard}");
	}
	if (!out.startsWith("/")) out = `/${out}`;
	if (out.length > 1 && out.endsWith("/")) out = out.slice(0, -1);
	return out;
}

function extractPathParamNames(openApiPath) {
	const names = [];
	const re = /\{([^}]+)\}/g;
	let match = re.exec(openApiPath);
	while (match) {
		if (match[1] && !names.includes(match[1])) {
			names.push(match[1]);
		}
		match = re.exec(openApiPath);
	}
	return names;
}

function deriveDomainTag(openApiPath, relFile) {
	const parts = openApiPath.split("/").filter(Boolean);
	if (parts[0] === "api") {
		if (parts[1] === "v1" && parts[2]) return parts[2];
		if (parts[1]) return parts[1];
	}
	const fileParts = relFile.replace(/^apps\/api\/src\/routes\//, "").split("/");
	return fileParts[0]?.replace(/\.ts$/, "") || "api";
}

function sanitizeOperationId(method, openApiPath, usedIds) {
	const raw = `${method.toLowerCase()}_${openApiPath}`
		.replace(/[{}]/g, "by_")
		.replace(/[^A-Za-z0-9]+/g, "_")
		.replace(/^_+|_+$/g, "");
	let candidate = raw || `${method.toLowerCase()}_root`;
	let counter = 2;
	while (usedIds.has(candidate)) {
		candidate = `${raw}_${counter}`;
		counter++;
	}
	usedIds.add(candidate);
	return candidate;
}

function collectRoutesFromAstRoot(
	absFile,
	astNode,
	prefix,
	moduleAstIndex,
	sharedExports,
	collectedRoutes,
	mountedFnKeys,
	callStack,
	schemaCache = new Map(),
) {
	const mod = moduleAstIndex.get(absFile);
	if (!mod || !astNode) return;

	const localConsts = new Map(mod.consts);

	const visit = (node) => {
		if (ts.isVariableStatement(node)) {
			for (const decl of node.declarationList.declarations) {
				if (ts.isIdentifier(decl.name) && decl.initializer) {
					const val = evalStringExpr(decl.initializer, localConsts);
					if (val !== null) localConsts.set(decl.name.text, val);
				}
			}
		}

		if (ts.isCallExpression(node)) {
			if (ts.isIdentifier(node.expression)) {
				const fnName = node.expression.text;
				const factoryKind = ROUTE_FACTORIES.get(fnName);
				if (factoryKind && node.arguments.length >= 2) {
					const specArg = unwrapParens(node.arguments[1]);
					if (specArg && ts.isObjectLiteralExpression(specArg)) {
						const pathNode = getPropValueNode(specArg, "path") ?? getPropValueNode(specArg, "url");
						const rawPath = evalStringExpr(pathNode, localConsts);
						if (rawPath !== null) {
							const methodNode = getPropValueNode(specArg, "method");
							const method = (evalStringExpr(methodNode, localConsts) ?? "GET").toUpperCase();
							const permNode = getPropValueNode(specArg, "permission");
							const idemNode = getPropValueNode(specArg, "idempotency");
							const paramsNode = getPropValueNode(specArg, "paramsSchema");
							const queryNode = getPropValueNode(specArg, "querySchema");
							const bodyNode = getPropValueNode(specArg, "bodySchema");

							const fullFastifyPath = joinRoutePrefix(prefix, rawPath);
							const line = mod.sourceFile.getLineAndCharacterOfPosition(node.getStart(mod.sourceFile)).line + 1;
							collectedRoutes.push({
								method,
								fastifyPath: fullFastifyPath,
								openApiPath: toOpenApiPath(fullFastifyPath),
								factoryKind,
								factoryName: fnName,
								permission: extractPermissionSummary(permNode, localConsts),
								idempotency: evalStringExpr(idemNode, localConsts) ?? (factoryKind === "tenant_mutation" ? "required_header" : undefined),
								paramsSchema: paramsNode
									? cleanInternalSchemaFlags(zodAstToJsonSchema(paramsNode, moduleAstIndex, absFile, sharedExports, 0, schemaCache))
									: undefined,
								querySchema: queryNode
									? cleanInternalSchemaFlags(zodAstToJsonSchema(queryNode, moduleAstIndex, absFile, sharedExports, 0, schemaCache))
									: undefined,
								bodySchema: bodyNode
									? cleanInternalSchemaFlags(zodAstToJsonSchema(bodyNode, moduleAstIndex, absFile, sharedExports, 0, schemaCache))
									: undefined,
								file: mod.relFile,
								line,
								mounted: true,
							});
						}
					}
				} else {
					// Direct helper invocation: await registerFooRoutes(app)
					const target = resolveTargetForCallIdentifier(moduleAstIndex, absFile, fnName);
					if (target) {
						const targetMod = moduleAstIndex.get(target.absFile);
						const targetBody = targetMod?.fnBodies.get(target.fnName);
						const stackKey = `${target.absFile}::${target.fnName}::${prefix}`;
						if (targetBody && !callStack.has(stackKey)) {
							mountedFnKeys.add(`${target.absFile}::${target.fnName}`);
							callStack.add(stackKey);
							collectRoutesFromAstRoot(
								target.absFile,
								targetBody,
								prefix,
								moduleAstIndex,
								sharedExports,
								collectedRoutes,
								mountedFnKeys,
								callStack,
								schemaCache,
							);
							callStack.delete(stackKey);
						}
					}
				}
			} else if (ts.isPropertyAccessExpression(node.expression)) {
				const propName = node.expression.name.text;
				const receiver = unwrapParens(node.expression.expression);
				const receiverName = ts.isIdentifier(receiver) ? receiver.text : null;

				if (propName === "register" && node.arguments.length >= 1) {
					const pluginArg = unwrapParens(node.arguments[0]);
					let nextPrefix = prefix;
					if (node.arguments.length >= 2) {
						const opts = unwrapParens(node.arguments[1]);
						if (opts && ts.isObjectLiteralExpression(opts)) {
							const prefixVal = evalStringExpr(getPropValueNode(opts, "prefix"), localConsts);
							if (prefixVal !== null) {
								nextPrefix = joinRoutePrefix(prefix, prefixVal);
							}
						}
					}
					if (pluginArg && ts.isIdentifier(pluginArg)) {
						const target = resolveTargetForCallIdentifier(moduleAstIndex, absFile, pluginArg.text);
						if (target) {
							const targetMod = moduleAstIndex.get(target.absFile);
							const targetBody = targetMod?.fnBodies.get(target.fnName);
							const stackKey = `${target.absFile}::${target.fnName}::${nextPrefix}`;
							if (targetBody && !callStack.has(stackKey)) {
								mountedFnKeys.add(`${target.absFile}::${target.fnName}`);
								callStack.add(stackKey);
								collectRoutesFromAstRoot(
									target.absFile,
									targetBody,
									nextPrefix,
									moduleAstIndex,
									sharedExports,
									collectedRoutes,
									mountedFnKeys,
									callStack,
									schemaCache,
								);
								callStack.delete(stackKey);
							}
						}
					}
				} else if (
					HTTP_VERBS.has(propName) &&
					receiverName &&
					(receiverName === "app" || receiverName === "server" || receiverName === "fastify") &&
					node.arguments.length >= 2
				) {
					const rawPath = evalStringExpr(node.arguments[0], localConsts);
					if (rawPath && rawPath.startsWith("/")) {
						const opts = unwrapParens(node.arguments[1]);
						const isWs = Boolean(opts && ts.isObjectLiteralExpression(opts) && getPropValueNode(opts, "websocket"));
						const fullFastifyPath = joinRoutePrefix(prefix, rawPath);
						const line = mod.sourceFile.getLineAndCharacterOfPosition(node.getStart(mod.sourceFile)).line + 1;
						collectedRoutes.push({
							method: propName.toUpperCase(),
							fastifyPath: fullFastifyPath,
							openApiPath: toOpenApiPath(fullFastifyPath),
							factoryKind: isWs ? "websocket_upgrade" : "raw_http",
							factoryName: isWs ? "websocket" : `app.${propName}`,
							permission: undefined,
							idempotency: undefined,
							paramsSchema: undefined,
							querySchema: undefined,
							bodySchema: undefined,
							file: mod.relFile,
							line,
							mounted: true,
						});
					}
				}
			}
		}

		ts.forEachChild(node, visit);
	};

	ts.forEachChild(astNode, visit);
}

function resolveTargetForCallIdentifier(moduleAstIndex, absFile, identName) {
	const mod = moduleAstIndex.get(absFile);
	if (!mod) return null;
	if (mod.fnBodies.has(identName)) {
		return { absFile, fnName: identName };
	}
	const imp = mod.imports.get(identName);
	if (imp?.targetAbsFile) {
		return resolveExportedTarget(moduleAstIndex, imp.targetAbsFile, imp.importedName);
	}
	return null;
}

/**
 * Finds `/api/v1/X <-> /api/X` and mounted prefix duplicate pairs across collected endpoints.
 */
export function findDuplicateRoutePairs(endpoints) {
	const byMethodAndPath = new Map();
	for (const ep of endpoints) {
		const key = `${ep.method} ${ep.openApiPath}`;
		if (!byMethodAndPath.has(key)) {
			byMethodAndPath.set(key, ep);
		}
	}

	const duplicates = [];
	const seenDupKeys = new Set();

	for (const ep of endpoints) {
		if (!ep.openApiPath.startsWith("/api/v1/")) continue;
		const rest = ep.openApiPath.slice("/api/v1".length);
		const candidates = [`/api${rest}`];
		if (rest.startsWith("/integrations/1c/commerceml/")) {
			candidates.push(`/api/commerceml/${rest.slice("/integrations/1c/commerceml/".length)}`);
		}

		for (const canonicalPath of candidates) {
			const canonicalKey = `${ep.method} ${canonicalPath}`;
			if (byMethodAndPath.has(canonicalKey)) {
				const dupKey = `${ep.method} ${ep.openApiPath} -> ${canonicalPath}`;
				if (!seenDupKeys.has(dupKey)) {
					seenDupKeys.add(dupKey);
					duplicates.push({
						method: ep.method,
						legacyPath: ep.openApiPath,
						canonicalPath,
						kind: "api_v1_duplicate",
						file: ep.file,
						line: ep.line,
					});
				}
				break;
			}
		}
	}

	// Prefix mount aliases (e.g. /api/warehouse/* -> /api/inventory/*, /api/public-booking/* -> /api/public/booking/*)
	for (const ep of endpoints) {
		let canonicalPath = null;
		if (ep.openApiPath.startsWith("/api/warehouse")) {
			canonicalPath = `/api/inventory${ep.openApiPath.slice("/api/warehouse".length)}`;
		} else if (ep.openApiPath.startsWith("/api/public-booking")) {
			canonicalPath = `/api/public/booking${ep.openApiPath.slice("/api/public-booking".length)}`;
		}
		if (canonicalPath && byMethodAndPath.has(`${ep.method} ${canonicalPath}`)) {
			const dupKey = `${ep.method} ${ep.openApiPath} -> ${canonicalPath}`;
			if (!seenDupKeys.has(dupKey)) {
				seenDupKeys.add(dupKey);
				duplicates.push({
					method: ep.method,
					legacyPath: ep.openApiPath,
					canonicalPath,
					kind: "prefix_alias_duplicate",
					file: ep.file,
					line: ep.line,
				});
			}
		}
	}

	return duplicates;
}

/**
 * Strictly validates an OpenAPI 3.1.0 document, returning zero warnings on valid specs.
 */
export function validateOpenApi31Document(doc) {
	const warnings = [];
	if (!doc || typeof doc !== "object") {
		return ["Root OpenAPI document must be an object"];
	}
	if (doc.openapi !== "3.1.0") {
		warnings.push(`Expected openapi "3.1.0", got "${String(doc.openapi)}"`);
	}
	if (!doc.info?.title || !doc.info?.version) {
		warnings.push("Missing info.title or info.version");
	}
	if (!doc.paths || typeof doc.paths !== "object" || Object.keys(doc.paths).length === 0) {
		warnings.push("OpenAPI paths object must contain at least one path");
		return warnings;
	}

	const operationIds = new Set();
	for (const [pathKey, pathItem] of Object.entries(doc.paths)) {
		if (!pathKey.startsWith("/")) {
			warnings.push(`Path "${pathKey}" must start with "/"`);
		}
		if (/:[A-Za-z0-9_]+/.test(pathKey)) {
			warnings.push(`Path "${pathKey}" contains raw Fastify :param instead of OpenAPI {param}`);
		}
		const pathParams = extractPathParamNames(pathKey);

		for (const [methodKey, op] of Object.entries(pathItem)) {
			const lower = methodKey.toLowerCase();
			if (!HTTP_VERBS.has(lower)) continue;
			if (!op || typeof op !== "object") {
				warnings.push(`Operation ${methodKey.toUpperCase()} ${pathKey} is not an object`);
				continue;
			}
			if (!op.operationId || typeof op.operationId !== "string") {
				warnings.push(`Missing operationId for ${methodKey.toUpperCase()} ${pathKey}`);
			} else if (operationIds.has(op.operationId)) {
				warnings.push(`Duplicate operationId "${op.operationId}"`);
			} else {
				operationIds.add(op.operationId);
			}

			if (!op.responses || Object.keys(op.responses).length === 0) {
				warnings.push(`Missing responses on ${op.operationId ?? pathKey}`);
			}

			const declaredPathParams = new Set(
				(Array.isArray(op.parameters) ? op.parameters : [])
					.filter((p) => p && p.in === "path" && p.required === true)
					.map((p) => p.name),
			);
			for (const paramName of pathParams) {
				if (!declaredPathParams.has(paramName)) {
					warnings.push(`Missing required path parameter "{${paramName}}" in ${methodKey.toUpperCase()} ${pathKey}`);
				}
			}
		}
	}

	const checkOpenApi30Legacy = (node, loc) => {
		if (!node || typeof node !== "object") return;
		if (Array.isArray(node)) {
			node.forEach((item, idx) => checkOpenApi30Legacy(item, `${loc}[${idx}]`));
			return;
		}
		if ("nullable" in node) {
			warnings.push(`OpenAPI 3.0 legacy "nullable" keyword found at ${loc}`);
		}
		for (const [k, v] of Object.entries(node)) {
			if (k.startsWith("x-")) continue;
			checkOpenApi30Legacy(v, `${loc}.${k}`);
		}
	};
	checkOpenApi30Legacy(doc.paths, "paths");

	return warnings;
}

function buildGeneratedSdkSource(operations, stats) {
	const sortedOps = [...operations].sort((a, b) => a.operationId.localeCompare(b.operationId));
	const compactOps = sortedOps.map((op) => ({
		operationId: op.operationId,
		method: op.method,
		path: op.openApiPath,
		factoryKind: op.factoryKind,
		permission: op.permission ?? null,
		idempotency: op.idempotency ?? null,
		deprecated: op.deprecated,
		duplicateOf: op.duplicateOf ?? null,
		tag: op.tag,
		hasParams: op.pathParamNames.length > 0,
		hasQuery: Boolean(op.querySchema && Object.keys(op.querySchema).length > 0),
		hasBody: Boolean(op.bodySchema && Object.keys(op.bodySchema).length > 0),
	}));

	return `/**
 * AUTO-GENERATED FILE — DO NOT EDIT MANUALLY.
 * Generated by scripts/generate-openapi.mjs from DENTE CRM routeFactories & Zod schemas.
 */

import {
	DenteApiClient,
	type DenteApiClientConfig,
	type HttpMethod,
	type ResponseValidator,
} from "./httpClient.js";

export const OPENAPI_SPEC_META = ${JSON.stringify(
		{
			openapi: "3.1.0",
			totalOperations: stats.totalOperations,
			uniquePaths: stats.uniquePaths,
			duplicateCount: stats.duplicateCount,
			factoryBreakdown: stats.factoryBreakdown,
		},
		null,
		"\t",
	)} as const;

export interface GeneratedApiOperationMeta {
	readonly operationId: string;
	readonly method: HttpMethod;
	readonly path: string;
	readonly factoryKind: string;
	readonly permission: string | null;
	readonly idempotency: string | null;
	readonly deprecated: boolean;
	readonly duplicateOf: string | null;
	readonly tag: string;
	readonly hasParams: boolean;
	readonly hasQuery: boolean;
	readonly hasBody: boolean;
}

export const DENTE_API_OPERATIONS = ${JSON.stringify(compactOps, null, "\t")} as const satisfies readonly GeneratedApiOperationMeta[];

export type DenteApiOperationEntry = (typeof DENTE_API_OPERATIONS)[number];
export type DenteApiOperationId = DenteApiOperationEntry["operationId"];
export type DenteApiPath = DenteApiOperationEntry["path"];

const OPERATION_INDEX = new Map<string, DenteApiOperationEntry>(
	DENTE_API_OPERATIONS.map((entry) => [entry.operationId, entry]),
);

export interface SdkInvocationOptions<TResponse = unknown> {
	readonly params?: Readonly<Record<string, string | number | boolean>> | undefined;
	readonly query?: Readonly<Record<string, string | number | boolean | undefined | null>> | undefined;
	readonly body?: unknown;
	readonly headers?: Readonly<Record<string, string>> | undefined;
	readonly idempotencyKey?: string | undefined;
	readonly unwrapEnvelope?: boolean | undefined;
	readonly timeoutMs?: number | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly validate?: ResponseValidator<TResponse> | undefined;
}

export interface DirectPathCallOptions<TResponse = unknown> extends SdkInvocationOptions<TResponse> {}

export class GeneratedApiClient {
	public readonly http: DenteApiClient;

	constructor(config: DenteApiClientConfig | DenteApiClient) {
		this.http = config instanceof DenteApiClient ? config : new DenteApiClient(config);
	}

	public getOperationMeta(operationId: DenteApiOperationId): DenteApiOperationEntry | undefined {
		return OPERATION_INDEX.get(operationId);
	}

	public async invokeOperation<TResponse>(
		operationId: DenteApiOperationId,
		options: SdkInvocationOptions<TResponse> & { readonly validate: ResponseValidator<TResponse> },
	): Promise<TResponse>;
	public async invokeOperation(
		operationId: DenteApiOperationId,
		options?: SdkInvocationOptions<unknown>,
	): Promise<unknown>;
	public async invokeOperation<TResponse>(
		operationId: DenteApiOperationId,
		options: SdkInvocationOptions<TResponse> = {},
	): Promise<unknown> {
		const op = OPERATION_INDEX.get(operationId);
		if (!op) {
			throw new Error(\`Unknown OpenAPI operationId: \${String(operationId)}\`);
		}
		const requiresIdempotency =
			op.idempotency === "required_header" ||
			(op.factoryKind === "tenant_mutation" && op.idempotency !== "exempt_idempotent_put_or_delete");

		const baseReq = {
			method: op.method,
			path: op.path,
			params: options.params,
			query: options.query,
			body: options.body,
			headers: options.headers,
			idempotencyKey: options.idempotencyKey,
			requiresIdempotency,
			unwrapEnvelope: options.unwrapEnvelope,
			timeoutMs: options.timeoutMs,
			signal: options.signal,
		};
		if (options.validate) {
			return this.http.request({ ...baseReq, validate: options.validate });
		}
		return this.http.request(baseReq);
	}

	public get<TResponse>(
		path: DenteApiPath | (string & {}),
		options: DirectPathCallOptions<TResponse> & { readonly validate: ResponseValidator<TResponse> },
	): Promise<TResponse>;
	public get(path: DenteApiPath | (string & {}), options?: DirectPathCallOptions<unknown>): Promise<unknown>;
	public get<TResponse>(
		path: DenteApiPath | (string & {}),
		options: DirectPathCallOptions<TResponse> = {},
	): Promise<unknown> {
		if (options.validate) {
			return this.http.request({ ...options, method: "GET", path, validate: options.validate });
		}
		return this.http.request({ ...options, method: "GET", path });
	}

	public post<TResponse>(
		path: DenteApiPath | (string & {}),
		options: DirectPathCallOptions<TResponse> & { readonly validate: ResponseValidator<TResponse> },
	): Promise<TResponse>;
	public post(path: DenteApiPath | (string & {}), options?: DirectPathCallOptions<unknown>): Promise<unknown>;
	public post<TResponse>(
		path: DenteApiPath | (string & {}),
		options: DirectPathCallOptions<TResponse> = {},
	): Promise<unknown> {
		if (options.validate) {
			return this.http.request({ ...options, method: "POST", path, validate: options.validate });
		}
		return this.http.request({ ...options, method: "POST", path });
	}

	public put<TResponse>(
		path: DenteApiPath | (string & {}),
		options: DirectPathCallOptions<TResponse> & { readonly validate: ResponseValidator<TResponse> },
	): Promise<TResponse>;
	public put(path: DenteApiPath | (string & {}), options?: DirectPathCallOptions<unknown>): Promise<unknown>;
	public put<TResponse>(
		path: DenteApiPath | (string & {}),
		options: DirectPathCallOptions<TResponse> = {},
	): Promise<unknown> {
		if (options.validate) {
			return this.http.request({ ...options, method: "PUT", path, validate: options.validate });
		}
		return this.http.request({ ...options, method: "PUT", path });
	}

	public patch<TResponse>(
		path: DenteApiPath | (string & {}),
		options: DirectPathCallOptions<TResponse> & { readonly validate: ResponseValidator<TResponse> },
	): Promise<TResponse>;
	public patch(path: DenteApiPath | (string & {}), options?: DirectPathCallOptions<unknown>): Promise<unknown>;
	public patch<TResponse>(
		path: DenteApiPath | (string & {}),
		options: DirectPathCallOptions<TResponse> = {},
	): Promise<unknown> {
		if (options.validate) {
			return this.http.request({ ...options, method: "PATCH", path, validate: options.validate });
		}
		return this.http.request({ ...options, method: "PATCH", path });
	}

	public delete<TResponse>(
		path: DenteApiPath | (string & {}),
		options: DirectPathCallOptions<TResponse> & { readonly validate: ResponseValidator<TResponse> },
	): Promise<TResponse>;
	public delete(path: DenteApiPath | (string & {}), options?: DirectPathCallOptions<unknown>): Promise<unknown>;
	public delete<TResponse>(
		path: DenteApiPath | (string & {}),
		options: DirectPathCallOptions<TResponse> = {},
	): Promise<unknown> {
		if (options.validate) {
			return this.http.request({ ...options, method: "DELETE", path, validate: options.validate });
		}
		return this.http.request({ ...options, method: "DELETE", path });
	}
}

export function createGeneratedApiClient(config: DenteApiClientConfig | DenteApiClient): GeneratedApiClient {
	return new GeneratedApiClient(config);
}
`;
}

export async function generateOpenApiArtifacts() {
	let sharedExports = null;
	// Determinism guard: the runtime Zod reflection reads @dental/shared/dist.
	// Generating without it silently degrades every shared-import schema, so the
	// artifacts would depend on local build state. CI builds shared first — demand it.
	if (!existsSync(SHARED_DIST_ENTRY)) {
		process.stderr.write(
			`[generate-openapi] FATAL: packages/shared/dist/index.js is missing.\n` +
				`Build @dental/shared first (npm run build -w @dental/shared) — without it the runtime Zod reflection degrades every shared schema silently.\n`,
		);
		process.exit(1);
	}
	try {
		sharedExports = await import(pathToFileURL(SHARED_DIST_ENTRY).href);
	} catch (err) {
		process.stderr.write(`[generate-openapi] FATAL: could not load @dental/shared dist for runtime Zod reflection: ${String(err)}\n`);
		process.exit(1);
	}

	const routeFiles = collectTsFiles(ROUTES_ROOT_DIR);
	const allFiles = [ROUTE_REGISTRAR_PATH, ...routeFiles].filter((f) => existsSync(f));
	const moduleAstIndex = new Map();
	for (const f of allFiles) {
		moduleAstIndex.set(f, analyzeTsModule(f));
	}

	const collectedRoutes = [];
	const mountedFnKeys = new Set();
	const schemaCache = new Map();
	const registrarMod = moduleAstIndex.get(ROUTE_REGISTRAR_PATH);
	const rootFnBody = registrarMod?.fnBodies.get("registerAllRoutes");
	if (rootFnBody) {
		mountedFnKeys.add(`${ROUTE_REGISTRAR_PATH}::registerAllRoutes`);
		collectRoutesFromAstRoot(
			ROUTE_REGISTRAR_PATH,
			rootFnBody,
			"",
			moduleAstIndex,
			sharedExports,
			collectedRoutes,
			mountedFnKeys,
			new Set(),
			schemaCache,
		);
	}

	// Fallback sweep: collect any routeFactories in files not directly traced via routeRegistrar
	const tracedLocationKeys = new Set(collectedRoutes.map((r) => `${r.file}:${r.line}`));
	for (const f of routeFiles) {
		const mod = moduleAstIndex.get(f);
		if (!mod) continue;
		if (!/define(?:TenantQuery|TenantMutation|StreamRoute|PublicRoute|WebhookRoute)/.test(mod.rawText)) {
			continue;
		}
		const tempRoutes = [];
		collectRoutesFromAstRoot(
			f,
			mod.sourceFile,
			"",
			moduleAstIndex,
			sharedExports,
			tempRoutes,
			mountedFnKeys,
			new Set([`${f}::__sweep`]),
			schemaCache,
		);
		for (const item of tempRoutes) {
			const locKey = `${item.file}:${item.line}`;
			if (!tracedLocationKeys.has(locKey)) {
				tracedLocationKeys.add(locKey);
				collectedRoutes.push({ ...item, mounted: false });
			}
		}
	}

	// Deduplicate identical method + path keeping first mounted registration
	const dedupedRoutes = [];
	const seenMethodPath = new Set();
	for (const r of collectedRoutes) {
		const key = `${r.method} ${r.openApiPath}`;
		if (seenMethodPath.has(key)) continue;
		seenMethodPath.add(key);
		dedupedRoutes.push(r);
	}

	const duplicates = findDuplicateRoutePairs(dedupedRoutes);
	const dupMap = new Map(
		duplicates.map((d) => [`${d.method} ${d.legacyPath}`, d.canonicalPath]),
	);

	const usedOperationIds = new Set();
	const paths = {};
	const sdkOperations = [];
	const factoryBreakdown = {
		tenant_query: 0,
		tenant_mutation: 0,
		stream_route: 0,
		public_route: 0,
		webhook_route: 0,
		websocket_upgrade: 0,
		raw_http: 0,
	};

	for (const route of dedupedRoutes) {
		factoryBreakdown[route.factoryKind] = (factoryBreakdown[route.factoryKind] ?? 0) + 1;
		const methodLower = route.method.toLowerCase();
		const pathParamNames = extractPathParamNames(route.openApiPath);
		const operationId = sanitizeOperationId(route.method, route.openApiPath, usedOperationIds);
		const tag = deriveDomainTag(route.openApiPath, route.file);
		const duplicateOf = dupMap.get(`${route.method} ${route.openApiPath}`) ?? null;
		const deprecated = duplicateOf !== null;

		const parameters = [];
		const paramsProps = route.paramsSchema?.properties ?? {};
		for (const pName of pathParamNames) {
			const schemaFromZod = paramsProps[pName];
			parameters.push({
				name: pName,
				in: "path",
				required: true,
				schema:
					schemaFromZod && typeof schemaFromZod === "object" && Object.keys(schemaFromZod).length > 0
						? schemaFromZod
						: { type: "string" },
			});
		}

		if (route.querySchema && route.querySchema.type === "object" && route.querySchema.properties) {
			const reqSet = new Set(Array.isArray(route.querySchema.required) ? route.querySchema.required : []);
			for (const [qName, qSchema] of Object.entries(route.querySchema.properties)) {
				parameters.push({
					name: qName,
					in: "query",
					required: reqSet.has(qName),
					schema:
						qSchema && typeof qSchema === "object" && Object.keys(qSchema).length > 0
							? qSchema
							: { type: "string" },
				});
			}
		}

		if (route.factoryKind === "tenant_mutation" && route.idempotency !== "exempt_idempotent_put_or_delete") {
			parameters.push({
				name: "Idempotency-Key",
				in: "header",
				required: route.idempotency === "required_header",
				schema: { type: "string", format: "uuid" },
				description: "RFC 9562 UUIDv7 idempotency key for atomic mutation deduplication.",
			});
		}

		const isTenantProtected =
			route.factoryKind === "tenant_query" ||
			route.factoryKind === "tenant_mutation" ||
			route.factoryKind === "stream_route";

		const responses = {
			"200": {
				description: "Successful operation response",
				content: {
					"application/json": {
						schema: { type: "object" },
					},
				},
			},
			"400": {
				description: "Validation or request contract error",
			},
		};
		if (isTenantProtected) {
			responses["401"] = { description: "Authentication required or session revoked" };
			responses["403"] = { description: "Insufficient RBAC permission or tenant mismatch" };
		}
		if (route.factoryKind === "tenant_mutation") {
			responses["409"] = { description: "Idempotency conflict or closed accounting period" };
		}

		const operationObj = {
			operationId,
			tags: [tag],
			summary: `${route.method} ${route.openApiPath}`,
			...(deprecated ? { deprecated: true } : {}),
			...(parameters.length > 0 ? { parameters } : {}),
			...(route.bodySchema && ["post", "put", "patch", "delete"].includes(methodLower)
				? {
						requestBody: {
							required: true,
							content: {
								"application/json": {
									schema:
										Object.keys(route.bodySchema).length > 0
											? route.bodySchema
											: { type: "object" },
								},
							},
						},
				  }
				: {}),
			...(isTenantProtected
				? { security: [{ bearerAuth: [] }, { staffTokenHeader: [] }] }
				: {}),
			responses,
			"x-dente-factory": route.factoryKind,
			"x-dente-source": `${route.file}:${route.line}`,
			"x-dente-mounted": route.mounted,
			...(route.permission ? { "x-dente-permission": route.permission } : {}),
			...(duplicateOf ? { "x-dente-duplicate-of": duplicateOf } : {}),
		};

		if (!paths[route.openApiPath]) {
			paths[route.openApiPath] = {};
		}
		paths[route.openApiPath][methodLower] = operationObj;

		sdkOperations.push({
			...route,
			operationId,
			tag,
			deprecated,
			duplicateOf,
			pathParamNames,
		});
	}

	const sortedPaths = {};
	for (const p of Object.keys(paths).sort()) {
		sortedPaths[p] = paths[p];
	}

	const openapiDoc = {
		openapi: "3.1.0",
		jsonSchemaDialect: "https://spec.openapis.org/oas/3.1/dialect/base",
		info: {
			title: "DENTE Dental CRM API",
			version: "1.0.0",
			summary: "Auto-generated OpenAPI 3.1.0 contract from Fastify routeFactories and Zod schemas.",
		},
		servers: [{ url: "http://127.0.0.1:4100", description: "Local Clinic API Server" }],
		paths: sortedPaths,
		components: {
			securitySchemes: {
				bearerAuth: {
					type: "http",
					scheme: "bearer",
					bearerFormat: "HMAC-SHA256 Token",
					description: "Primary token (`staffToken || clinicToken`).",
				},
				staffTokenHeader: {
					type: "apiKey",
					in: "header",
					name: "x-dente-staff-token",
					description: "Staff session verification token.",
				},
			},
		},
		"x-dente-api-audit": {
			scannedRouteFiles: routeFiles.length,
			totalOperations: dedupedRoutes.length,
			uniquePaths: Object.keys(sortedPaths).length,
			duplicateCount: duplicates.length,
			factoryBreakdown,
			duplicates,
		},
	};

	const validationWarnings = validateOpenApi31Document(openapiDoc);
	const stats = {
		scannedRouteFiles: routeFiles.length,
		totalOperations: dedupedRoutes.length,
		uniquePaths: Object.keys(sortedPaths).length,
		duplicateCount: duplicates.length,
		factoryBreakdown,
		validationWarningsCount: validationWarnings.length,
	};

	const generatedClientSource = buildGeneratedSdkSource(sdkOperations, stats);

	return {
		openapiDoc,
		duplicateReport: duplicates,
		generatedClientSource,
		stats,
		validationWarnings,
	};
}

async function main() {
	const args = process.argv.slice(2);
	const outIdx = args.indexOf("--out");
	const sdkOutIdx = args.indexOf("--sdk-out");
	const isCheck = args.includes("--check");
	const outPath = outIdx >= 0 && args[outIdx + 1] ? path.resolve(REPO_ROOT, args[outIdx + 1]) : DEFAULT_OPENAPI_OUT;
	const sdkOutPath = sdkOutIdx >= 0 && args[sdkOutIdx + 1] ? path.resolve(REPO_ROOT, args[sdkOutIdx + 1]) : DEFAULT_SDK_OUT;

	const startMs = Date.now();
	const result = await generateOpenApiArtifacts();
	const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(2);

	if (zodRuntimeDegradations.length > 0) {
		const byReason = new Map();
		for (const d of zodRuntimeDegradations) {
			const key = d.split(": ").slice(1).join(": ");
			byReason.set(key, (byReason.get(key) ?? 0) + 1);
		}
		process.stderr.write(`[generate-openapi] FATAL: ${zodRuntimeDegradations.length} Zod schemas degraded to an empty schema (fail-loud):\n`);
		for (const [reason, count] of [...byReason.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
			process.stderr.write(`  ${count}x ${reason}\n`);
		}
		for (const d of zodRuntimeDegradations.slice(0, 15)) {
			process.stderr.write(`  sample: ${d}\n`);
		}
		process.exit(1);
	}

	if (result.validationWarnings.length > 0) {
		process.stderr.write(`OpenAPI 3.1 validation failed with ${result.validationWarnings.length} warnings:\n`);
		for (const w of result.validationWarnings.slice(0, 20)) {
			process.stderr.write(`  - ${w}\n`);
		}
		process.exit(1);
	}

	const openApiJson = `${JSON.stringify(result.openapiDoc, null, 2)}\n`;
	if (isCheck) {
		const existingSpec = existsSync(outPath) ? readFileSync(outPath, "utf8") : "";
		const existingSdk = existsSync(sdkOutPath) ? readFileSync(sdkOutPath, "utf8") : "";
		if (existingSpec !== openApiJson || existingSdk !== result.generatedClientSource) {
			process.stderr.write("OpenAPI or SDK artifacts are out of date. Run node scripts/generate-openapi.mjs\n");
			process.exit(1);
		}
	} else {
		mkdirSync(path.dirname(outPath), { recursive: true });
		mkdirSync(path.dirname(sdkOutPath), { recursive: true });
		writeFileSync(outPath, openApiJson, "utf8");
		writeFileSync(sdkOutPath, result.generatedClientSource, "utf8");
	}

	process.stdout.write("\n================================================================================\n");
	process.stdout.write("DENTE CRM — OPENAPI 3.1.0 & TYPED SDK GENERATOR\n");
	process.stdout.write("================================================================================\n");
	process.stdout.write(
		`Scanned route files: ${result.stats.scannedRouteFiles} | Operations: ${result.stats.totalOperations} | Unique paths: ${result.stats.uniquePaths} | Time: ${elapsedSec}s\n`,
	);
	process.stdout.write(
		`  Factories: Query=${result.stats.factoryBreakdown.tenant_query}, Mutation=${result.stats.factoryBreakdown.tenant_mutation}, Stream=${result.stats.factoryBreakdown.stream_route}, Public=${result.stats.factoryBreakdown.public_route}, Webhook=${result.stats.factoryBreakdown.webhook_route}, WS=${result.stats.factoryBreakdown.websocket_upgrade}\n`,
	);
	process.stdout.write(
		`  Duplicate /api/v1 <-> /api & alias routes flagged: ${result.stats.duplicateCount}\n`,
	);
	process.stdout.write(`  OpenAPI 3.1.0 validation warnings: ${result.stats.validationWarningsCount}\n`);
	process.stdout.write(`  Artifacts: ${normalizePosix(path.relative(REPO_ROOT, outPath))} & ${normalizePosix(path.relative(REPO_ROOT, sdkOutPath))}\n`);
	process.stdout.write("================================================================================\n\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
	main().catch((err) => {
		process.stderr.write(`Fatal error in generate-openapi.mjs: ${String(err)}\n`);
		process.exit(1);
	});
}
