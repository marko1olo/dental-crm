/**
 * apps/web/src/router/__tests__/routingRatchetScanner.ts
 *
 * Инспектор-храповик для W69 / S2-01 (на базе TypeScript AST):
 * сканирует `apps/web/src` на все 5 видов сырого обхода единой шины `hashRouteBus.ts`:
 * 1. `addEventListener("hashchange" | 'hashchange' | \`hashchange\`, ...)`
 * 2. `window.onhashchange =`, `globalThis.onhashchange =`, `self.onhashchange =`, `onhashchange =`
 * 3. `window.location.hash =`, `globalThis.location.hash =`, `self.location.hash =`, `location.hash =`
 *    (включая compound-присваивания `+=` и обращение по строковому ключу `location["hash"] =`).
 *
 * Использует `ts.createSourceFile`, поэтому гарантированно не даёт ложных срабатываний на:
 * - строковых/шаблонных литералах,
 * - однострочных и многострочных комментариях,
 * - регулярных выражениях (например, `/Диагностика\s+'[^']+'/`),
 * - JSX-тексте с апострофами,
 * - операторах сравнения `===`, `==`, `!==`, `!=` и стрелочных функциях `=>`.
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const WEB_SRC_ROOT = join(CURRENT_DIR, "..", "..");

export interface SourceRoutingBypassReport {
	readonly hashchangeListenerCount: number;
	readonly onhashchangeAssignCount: number;
	readonly locationHashAssignCount: number;
}

export interface HashchangeRatchetScanResult {
	readonly totalOutsideRouter: number;
	readonly filesOutsideRouter: readonly string[];
	readonly totalRawOnhashchangeOutsideRouter: number;
	readonly filesWithRawOnhashchangeOutsideRouter: readonly string[];
	readonly routerFilesWithHashchange: readonly string[];
	readonly routerHashchangeCallCount: number;
	readonly totalRawLocationHashAssignOutsideRouter: number;
	readonly filesWithRawLocationHashAssignOutsideRouter: readonly string[];
	readonly routerFilesWithRawLocationHashAssign: readonly string[];
	readonly routerLocationHashAssignCallCount: number;
}

function unwrapParens(node: ts.Expression): ts.Expression {
	let current = node;
	while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isNonNullExpression(current)) {
		current = current.expression;
	}
	return current;
}

function getPropertyName(node: ts.PropertyAccessExpression | ts.ElementAccessExpression): string | null {
	if (ts.isPropertyAccessExpression(node)) {
		return node.name.text;
	}
	const arg = node.argumentExpression;
	if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
		return arg.text;
	}
	return null;
}

function isLocationExpr(node: ts.Expression): boolean {
	const unwrapped = unwrapParens(node);
	if (ts.isIdentifier(unwrapped)) {
		return unwrapped.text === "location";
	}
	if (ts.isPropertyAccessExpression(unwrapped) || ts.isElementAccessExpression(unwrapped)) {
		return getPropertyName(unwrapped) === "location";
	}
	return false;
}

function isLocationHashTarget(node: ts.Expression): boolean {
	const unwrapped = unwrapParens(node);
	if (ts.isPropertyAccessExpression(unwrapped) || ts.isElementAccessExpression(unwrapped)) {
		return getPropertyName(unwrapped) === "hash" && isLocationExpr(unwrapped.expression);
	}
	return false;
}

function isOnhashchangeTarget(node: ts.Expression): boolean {
	const unwrapped = unwrapParens(node);
	if (ts.isIdentifier(unwrapped)) {
		return unwrapped.text === "onhashchange";
	}
	if (ts.isPropertyAccessExpression(unwrapped) || ts.isElementAccessExpression(unwrapped)) {
		return getPropertyName(unwrapped) === "onhashchange";
	}
	return false;
}

function isAssignmentOperatorKind(kind: ts.SyntaxKind): boolean {
	return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
}

function isHashchangeEventCall(node: ts.CallExpression): boolean {
	const callee = unwrapParens(node.expression);
	let methodName: string | null = null;
	if (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) {
		methodName = getPropertyName(callee);
	} else if (ts.isIdentifier(callee)) {
		methodName = callee.text;
	}
	if (methodName !== "addEventListener") return false;
	const firstArg = node.arguments[0];
	if (!firstArg) return false;
	const unwrappedArg = unwrapParens(firstArg);
	return (
		(ts.isStringLiteral(unwrappedArg) || ts.isNoSubstitutionTemplateLiteral(unwrappedArg)) &&
		unwrappedArg.text === "hashchange"
	);
}

/**
 * Чистый анализатор строки исходного кода TS/TSX через TypeScript AST.
 * Экспортируется напрямую для честных unit-тестов без `fs.readFileSync`.
 */
export function analyzeSourceForRoutingBypasses(
	source: string,
	fileName = "snippet.tsx",
): SourceRoutingBypassReport {
	const scriptKind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
	const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, scriptKind);

	let hashchangeListenerCount = 0;
	let onhashchangeAssignCount = 0;
	let locationHashAssignCount = 0;

	const visit = (node: ts.Node): void => {
		if (ts.isCallExpression(node) && isHashchangeEventCall(node)) {
			hashchangeListenerCount += 1;
		} else if (ts.isBinaryExpression(node) && isAssignmentOperatorKind(node.operatorToken.kind)) {
			if (isLocationHashTarget(node.left)) {
				locationHashAssignCount += 1;
			} else if (isOnhashchangeTarget(node.left)) {
				onhashchangeAssignCount += 1;
			}
		}
		ts.forEachChild(node, visit);
	};

	visit(sourceFile);

	return {
		hashchangeListenerCount,
		onhashchangeAssignCount,
		locationHashAssignCount,
	};
}

function walkSourceFiles(dir: string, out: string[]): void {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "__tests__") {
			continue;
		}
		const fullPath = join(dir, entry.name);
		if (entry.isDirectory()) {
			walkSourceFiles(fullPath, out);
			continue;
		}
		if (!entry.name.endsWith(".ts") && !entry.name.endsWith(".tsx")) {
			continue;
		}
		if (entry.name.endsWith(".test.ts") || entry.name.endsWith(".test.tsx")) {
			continue;
		}
		out.push(fullPath);
	}
}

export function scanRawHashchangeListeners(): HashchangeRatchetScanResult {
	const files: string[] = [];
	walkSourceFiles(WEB_SRC_ROOT, files);

	const filesOutsideRouter: string[] = [];
	const filesWithRawOnhashchangeOutsideRouter: string[] = [];
	const routerFilesWithHashchange: string[] = [];
	const filesWithRawLocationHashAssignOutsideRouter: string[] = [];
	const routerFilesWithRawLocationHashAssign: string[] = [];
	let routerHashchangeCallCount = 0;
	let routerLocationHashAssignCallCount = 0;

	for (const filePath of files) {
		const rawContent = readFileSync(filePath, "utf8");
		// Гарантированный fast-path: любой из 5 шаблонов обхода содержит подстроку "hash".
		if (!rawContent.includes("hash")) continue;
		const rel = relative(WEB_SRC_ROOT, filePath).replace(/\\/g, "/");
		const report = analyzeSourceForRoutingBypasses(rawContent, rel);
		const isRouterFile = rel.startsWith("router/");

		if (report.hashchangeListenerCount > 0) {
			if (isRouterFile) {
				routerFilesWithHashchange.push(rel);
				routerHashchangeCallCount += report.hashchangeListenerCount;
			} else {
				filesOutsideRouter.push(rel);
			}
		}

		if (report.onhashchangeAssignCount > 0 && !isRouterFile) {
			filesWithRawOnhashchangeOutsideRouter.push(rel);
		}

		if (report.locationHashAssignCount > 0) {
			if (isRouterFile) {
				routerFilesWithRawLocationHashAssign.push(rel);
				routerLocationHashAssignCallCount += report.locationHashAssignCount;
			} else {
				filesWithRawLocationHashAssignOutsideRouter.push(rel);
			}
		}
	}

	filesOutsideRouter.sort();
	filesWithRawOnhashchangeOutsideRouter.sort();
	routerFilesWithHashchange.sort();
	filesWithRawLocationHashAssignOutsideRouter.sort();
	routerFilesWithRawLocationHashAssign.sort();

	return {
		totalOutsideRouter: filesOutsideRouter.length,
		filesOutsideRouter,
		totalRawOnhashchangeOutsideRouter: filesWithRawOnhashchangeOutsideRouter.length,
		filesWithRawOnhashchangeOutsideRouter,
		routerFilesWithHashchange,
		routerHashchangeCallCount,
		totalRawLocationHashAssignOutsideRouter: filesWithRawLocationHashAssignOutsideRouter.length,
		filesWithRawLocationHashAssignOutsideRouter,
		routerFilesWithRawLocationHashAssign,
		routerLocationHashAssignCallCount,
	};
}
