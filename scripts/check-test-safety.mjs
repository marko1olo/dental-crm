/**
 * scripts/check-test-safety.mjs
 *
 * THE ANTI-RAM-HOG & HOST PROTECTION GATE (Mandate 8wx & Rule 16 — AST 2.0)
 *
 * Uses TypeScript Compiler API (ts.createSourceFile) AST traversal instead of fragile
 * regex matching to detect real host/RAM hazards across all test files and package.json:
 * 1. Recursive/cyclic handmade mock-DOM implementations (setupMockDom, createMockElement —
 *    including aliased imports, namespace member calls, arrow/function expressions)
 * 2. createRoot mounting in Node test runners (including named aliases, default/namespace
 *    ReactDOMClient/ReactDOM imports, Reflect.apply(..., [createRoot]), react-dom/client imports)
 * 3. Infinite / excessive test timeouts (--test-timeout=0, --test-timeout > 60000, or missing)
 * 4. Unbounded V8 memory allocations (missing --max-old-space-size in test scripts)
 * 5. Stale entries in TEST_SAFETY_ALLOWLIST (files missing on disk or already clean)
 *
 * Flags:
 *   --self-test         Run synthetic positive/negative AST fixture tests and exit
 *   --strict-allowlist  Fail if any allowlisted entry still exists or if any entry is stale
 *   --json              Emit machine-readable summary JSON
 *
 * Returns exit code 1 if any violation or stale allowlist entry is found.
 */

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
	scanSilentDbEarlyReturns,
	scanTestGlobalMutationNoCleanup,
	scanTestHttpStatusBroadRange,
	scanTestSource,
} from "./lib/code-health-ast.mjs";
export { scanSilentDbEarlyReturns };
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

const ANTI_FAKE_TEST_RULES = new Set([
	"test-tautology",
	"test-length-nonneg-tautology",
	"test-unreached-catch-pass",
	"test-unawaited-rejects",
	"test-no-assertion",
	"test-swallowed-assertion",
	"test-source-grep",
	"test-phantom-no-sut",
	"test-weak-only",
	"test-self-mock",
	"test-skipped",
	"test-only-left",
]);

/**
 * Monotonic anti-fake-test ceilings for repo-wide `runTestSafetyAudit`.
 * Every rule starts at exact current repo debt (never higher) and only tightens to 0.
 * All legacy `test-source-grep` hits (`apps/api/test/diaryRevisionAutonomyWave48.test.ts`) are burned to 0.
 */
export const ANTI_FAKE_TEST_CEILINGS = {
	"test-tautology": 0,
	"test-length-nonneg-tautology": 0,
	"test-unreached-catch-pass": 0,
	"test-unawaited-rejects": 0,
	"test-no-assertion": 0,
	"test-swallowed-assertion": 0,
	"test-source-grep": 0,
	"test-phantom-no-sut": 0,
	"test-weak-only": 0,
	"test-self-mock": 0,
	"test-skipped": 0,
	"test-only-left": 0,
};

const ANTI_FAKE_TEST_MESSAGES = {
	"test-tautology": "Tautological assertion (e.g. assert.ok(true), expect(1).toBe(1), assert.deepEqual({}, {})) cannot catch real bugs (Part 6G).",
	"test-length-nonneg-tautology": "Length/size >= 0 tautology (arr.length >= 0 / set.size >= 0 / toBeGreaterThanOrEqual(0)) is always true and cannot catch regressions (ROT-058).",
	"test-unreached-catch-pass": "try { ... } catch { assert... } without assert.fail()/throw or post-try caught assertion silently passes green when SUT stops throwing (ROT-058).",
	"test-unawaited-rejects": "Floating assert.rejects/assert.doesNotReject/expect().rejects without await or return silently passes or crashes unrelated tests (ROT-058).",
	"test-no-assertion": "Test block executes with zero assertions (assert.*/expect/t.assert) and passes even when SUT is broken (Part 6G).",
	"test-swallowed-assertion": "Silent try/catch swallows assertion or SUT failure inside test without rethrowing or asserting error (Part 6G).",
	"test-source-grep": "Test greps production source text via fs.readFileSync/readFile (including aliases) instead of executing SUT (Part 6G).",
	"test-phantom-no-sut": "Phantom test executes zero imported project code and only asserts JS literals (Part 6G).",
	"test-weak-only": "Test relies exclusively on weak assertions (toBeDefined/typeof/fn.name/status<500) without verifying business values (Part 6G).",
	"test-self-mock": "Test mocks the module under test (vi.mock/jest.mock on SUT) instead of testing real implementation (Part 6G).",
	"test-skipped": "Skipped/todo test (.skip/.todo/.skipIf/.runIf/{ skip }/t.todo) is hard-zero forbidden (Part 6G).",
	"test-only-left": "Focused test (.only / { only: true }) silently disables all sibling tests and is hard-zero forbidden (Part 6G).",
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DEFAULT_ROOT = resolve(__dirname, "..");

const SCAN_DIRS = ["apps", "packages", "scripts"];
const MAX_ALLOWED_TEST_TIMEOUT_MS = 60_000;

/**
 * Guard-Hardener V9 monotonic ceilings (tightened from 16/6 and 79/27 after PrivacyCritic+SilentDb e87eebb981).
 */
export const CONDITIONAL_DB_SKIP_MAX_HITS = 2;
export const CONDITIONAL_DB_SKIP_MAX_FILES = 1;
export const SILENT_DB_EARLY_RETURN_MAX_HITS = 3;
export const SILENT_DB_EARLY_RETURN_MAX_FILES = 3;
export const GLOBAL_MUTATION_NO_CLEANUP_MAX_HITS = 0;
export const GLOBAL_MUTATION_NO_CLEANUP_MAX_FILES = 0;
export const HTTP_STATUS_BROAD_RANGE_MAX_HITS = 0;
export const HTTP_STATUS_BROAD_RANGE_MAX_FILES = 0;

/**
 * Files permitted to use createRoot / setupMockDom / createMockElement.
 *
 * Each entry was audited against Mandate 8wx (bounded mock DOM + bounded timeout).
 * Note: stale/clean entries are flagged automatically so this debt list only shrinks.
 */
export const TEST_SAFETY_ALLOWLIST = new Set([
	// Historic zero: all tests migrated off mock-DOM/createRoot to SSR + pure logic (ROT-022D).
]);

function scriptKindFor(fileName) {
	if (/\.tsx$/.test(fileName)) return ts.ScriptKind.TSX;
	if (/\.jsx$/.test(fileName)) return ts.ScriptKind.JSX;
	if (/\.[cm]?js$/.test(fileName)) return ts.ScriptKind.JS;
	return ts.ScriptKind.TS;
}

function lineOf(sf, pos) {
	return sf.getLineAndCharacterOfPosition(pos).line + 1;
}

function snippet(sf, node) {
	const t = node.getText(sf).replace(/\s+/g, " ");
	return t.length > 140 ? `${t.slice(0, 137)}...` : t;
}

function walkAst(node, visit) {
	visit(node);
	ts.forEachChild(node, (child) => walkAst(child, visit));
}

function isFunctionLikeNode(node) {
	return (
		ts.isFunctionExpression(node) ||
		ts.isArrowFunction(node)
	);
}

function unwrapExpr(node) {
	let cur = node;
	while (cur && (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isNonNullExpression(cur))) {
		cur = cur.expression;
	}
	return cur;
}

function isReactDomDynamicImport(expr) {
	const inner = ts.isAwaitExpression(expr) ? unwrapExpr(expr.expression) : unwrapExpr(expr);
	if (!inner || !ts.isCallExpression(inner) || inner.expression.kind !== ts.SyntaxKind.ImportKeyword) return false;
	const modArg = inner.arguments[0];
	return Boolean(modArg && ts.isStringLiteral(modArg) && (modArg.text === "react-dom/client" || modArg.text === "react-dom"));
}

/**
 * Scan a TypeScript/JavaScript source string with TypeScript Compiler AST.
 * Ignores comments and string literals automatically because only AST syntax nodes
 * (ImportDeclaration, CallExpression, FunctionDeclaration, VariableDeclaration, MethodDeclaration, PropertyAssignment) are inspected.
 * Also enforces Part 6G anti-fake-test AST guards (tautology, zero-assertion, silent catch, aliased source-grep, skip/only).
 */
export function scanTestFileAst(content, filePath = "test.tsx", options = {}) {
	const sf = ts.createSourceFile(
		filePath,
		content,
		ts.ScriptTarget.Latest,
		true,
		scriptKindFor(filePath),
	);

	const findings = [];
	const createRootAliases = new Set(["createRoot"]);
	const reactDomNamespaces = new Set();
	const setupMockDomAliases = new Set(["setupMockDom"]);
	const mockDomModuleNamespaces = new Set();

	const addFinding = (kind, node, rule) => {
		findings.push({
			kind,
			file: filePath,
			line: lineOf(sf, node.getStart(sf)),
			text: snippet(sf, node),
			rule,
		});
	};

	const isCreateRootRef = (expr) => {
		const e = unwrapExpr(expr);
		if (!e) return false;
		if (ts.isIdentifier(e)) return createRootAliases.has(e.text);
		if (ts.isPropertyAccessExpression(e) && e.name.text === "createRoot") {
			const obj = unwrapExpr(e.expression);
			if (ts.isIdentifier(obj) && (reactDomNamespaces.has(obj.text) || /^(ReactDOM|ReactDom|ReactDOMClient)$/i.test(obj.text))) {
				return true;
			}
			if (isReactDomDynamicImport(obj)) return true;
		}
		return false;
	};

	const isSetupMockDomRef = (expr) => {
		const e = unwrapExpr(expr);
		if (!e) return false;
		if (ts.isIdentifier(e)) return setupMockDomAliases.has(e.text);
		if (ts.isPropertyAccessExpression(e) && e.name.text.toLowerCase() === "setupmockdom") {
			return true;
		}
		return false;
	};

	walkAst(sf, (node) => {
		if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
			const mod = node.moduleSpecifier.text;
			const clause = node.importClause;
			if (clause) {
				const isReactDomClient = mod === "react-dom/client" || mod === "react-dom";
				const isMockDomHelper = /mockDom|TestDomHarness|scheduleMockDomHarness|mockDomForRescue/i.test(mod);

				if (clause.name && isReactDomClient) {
					reactDomNamespaces.add(clause.name.text);
				}

				const bindings = clause.namedBindings;
				if (bindings) {
					if (ts.isNamespaceImport(bindings)) {
						if (isReactDomClient) reactDomNamespaces.add(bindings.name.text);
						if (isMockDomHelper) mockDomModuleNamespaces.add(bindings.name.text);
					} else if (ts.isNamedImports(bindings)) {
						for (const spec of bindings.elements) {
							const importedName = spec.propertyName ? spec.propertyName.text : spec.name.text;
							const localName = spec.name.text;
							if (importedName === "createRoot" && (isReactDomClient || mod.includes("react-dom"))) {
								createRootAliases.add(localName);
							}
							if (importedName === "setupMockDom") {
								setupMockDomAliases.add(localName);
							}
						}
					}
				}
			}
			return;
		}

		// Local aliasing / destructuring: const cr = createRoot; const mod = await import("react-dom/client"); const { createRoot: cr } = ReactDOM;
		if (ts.isVariableDeclaration(node) && node.initializer) {
			if (ts.isIdentifier(node.name)) {
				const varName = node.name.text;
				const init = unwrapExpr(node.initializer);
				// Variable-assigned function/arrow factory: const createMockElement = (...) => ...
				if (varName.toLowerCase() === "createmockelement" && isFunctionLikeNode(init)) {
					addFinding(
						"createMockElement",
						node,
						"Handmade cyclic mock DOM node factory (createMockElement) is forbidden (Mandate 8wx).",
					);
				}
				if (isReactDomDynamicImport(init)) {
					reactDomNamespaces.add(varName);
				} else if (ts.isIdentifier(init)) {
					if (createRootAliases.has(init.text)) createRootAliases.add(varName);
					if (setupMockDomAliases.has(init.text)) setupMockDomAliases.add(varName);
					if (reactDomNamespaces.has(init.text)) reactDomNamespaces.add(varName);
				} else if (
					ts.isPropertyAccessExpression(init) &&
					init.name.text === "createRoot" &&
					(isReactDomDynamicImport(init.expression) ||
						(ts.isIdentifier(init.expression) && reactDomNamespaces.has(init.expression.text)))
				) {
					createRootAliases.add(varName);
				} else if (
					ts.isPropertyAccessExpression(init) &&
					init.name.text === "setupMockDom"
				) {
					setupMockDomAliases.add(varName);
				} else if (
					ts.isCallExpression(init) &&
					ts.isPropertyAccessExpression(init.expression) &&
					ts.isIdentifier(init.expression.expression) &&
					init.expression.expression.text === "Reflect" &&
					init.expression.name.text === "get" &&
					init.arguments.length >= 2 &&
					ts.isStringLiteral(init.arguments[1])
				) {
					if (init.arguments[1].text === "createRoot") createRootAliases.add(varName);
					if (init.arguments[1].text === "setupMockDom") setupMockDomAliases.add(varName);
				}
			} else if (ts.isObjectBindingPattern(node.name)) {
				for (const el of node.name.elements) {
					if (!ts.isIdentifier(el.name)) continue;
					const propName = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.name.text;
					if (propName === "createRoot") createRootAliases.add(el.name.text);
					if (propName === "setupMockDom") setupMockDomAliases.add(el.name.text);
				}
			}
		}

		// Function declaration: function createMockElement(...) {}
		if (ts.isFunctionDeclaration(node) && node.name && node.name.text.toLowerCase() === "createmockelement") {
			addFinding(
				"createMockElement",
				node,
				"Handmade cyclic mock DOM node factory (createMockElement) is forbidden (Mandate 8wx).",
			);
		}

		// Call expressions
		if (ts.isCallExpression(node)) {
			const expr = unwrapExpr(node.expression);

			// Direct identifier call: createRoot(...), cr(...), setupMockDom(...), dom(...)
			if (ts.isIdentifier(expr)) {
				if (createRootAliases.has(expr.text)) {
					addFinding(
						"createRoot",
						node,
						"createRoot in Node test runner triggers infinite Fiber allocations on mock DOMs. Use SSR renderToStaticMarkup/renderToString from react-dom/server or pure logic tests (Mandate 8wx).",
					);
				} else if (setupMockDomAliases.has(expr.text)) {
					addFinding(
						"setupMockDom",
						node,
						"Handmade recursive mock-DOM (setupMockDom) is strictly forbidden. Use SSR renderToStaticMarkup or pure logic tests (Mandate 8wx).",
					);
				}
			}

			// Computed member call: ReactDOM["createRoot"](el), (await import("react-dom/client"))["createRoot"](el), harness["setupMockDom"]()
			if (ts.isElementAccessExpression(expr) && expr.argumentExpression && ts.isStringLiteralLike(expr.argumentExpression)) {
				const propName = expr.argumentExpression.text;
				const obj = unwrapExpr(expr.expression);
				if (propName === "createRoot") {
					const objName = ts.isIdentifier(obj) ? obj.text : "";
					if (
						reactDomNamespaces.has(objName) ||
						/^(ReactDOM|ReactDom|ReactDOMClient|globalThis)$/i.test(objName) ||
						isReactDomDynamicImport(obj)
					) {
						addFinding(
							"createRoot",
							node,
							'Computed ReactDOM["createRoot"](...) bypass is forbidden (Mandate 8wx).',
						);
					}
				} else if (propName.toLowerCase() === "setupmockdom") {
					addFinding(
						"setupMockDom",
						node,
						'Computed harness["setupMockDom"](...) bypass is forbidden (Mandate 8wx).',
					);
				}
			}

			// Member call: ReactDOM.createRoot(...), (await import("react-dom/client")).createRoot(...), createRoot.call(...), harness.setupMockDom(...)
			if (ts.isPropertyAccessExpression(expr)) {
				const propName = expr.name.text;
				const obj = unwrapExpr(expr.expression);
				if (propName === "createRoot") {
					const objName = ts.isIdentifier(obj) ? obj.text : "";
					if (
						reactDomNamespaces.has(objName) ||
						/^(ReactDOM|ReactDom|ReactDOMClient)$/i.test(objName) ||
						isReactDomDynamicImport(obj)
					) {
						addFinding(
							"createRoot",
							node,
							"createRoot in Node test runner triggers infinite Fiber allocations on mock DOMs. Use SSR renderToStaticMarkup/renderToString from react-dom/server or pure logic tests (Mandate 8wx).",
						);
					}
				} else if ((propName === "call" || propName === "apply" || propName === "bind") && isCreateRootRef(obj)) {
					addFinding(
						"createRoot",
						node,
						`Indirect createRoot.${propName}(...) bypass is forbidden (Mandate 8wx).`,
					);
				} else if ((propName === "call" || propName === "apply" || propName === "bind") && isSetupMockDomRef(obj)) {
					addFinding(
						"setupMockDom",
						node,
						`Indirect setupMockDom.${propName}(...) bypass is forbidden (Mandate 8wx).`,
					);
				} else if (propName.toLowerCase() === "setupmockdom") {
					addFinding(
						"setupMockDom",
						node,
						"Handmade recursive mock-DOM (setupMockDom) is strictly forbidden. Use SSR renderToStaticMarkup or pure logic tests (Mandate 8wx).",
					);
				} else if (
					ts.isIdentifier(obj) &&
					obj.text === "Reflect" &&
					propName === "apply" &&
					node.arguments.length >= 1
				) {
					const targetArg = node.arguments[0];
					if (isCreateRootRef(targetArg)) {
						addFinding(
							"createRoot",
							node,
							"Reflect.apply(createRoot, ...) is forbidden — do not bypass createRoot restriction (Mandate 8wx).",
						);
					} else if (isSetupMockDomRef(targetArg)) {
						addFinding(
							"setupMockDom",
							node,
							"Reflect.apply(setupMockDom, ...) is forbidden (Mandate 8wx).",
						);
					}
				} else if (
					ts.isIdentifier(obj) &&
					obj.text === "Reflect" &&
					propName === "get" &&
					node.arguments.length >= 1 &&
					node.arguments[0]
				) {
					if (ts.isObjectLiteralExpression(node.arguments[0])) {
						for (const prop of node.arguments[0].properties) {
							if (ts.isShorthandPropertyAssignment(prop) && createRootAliases.has(prop.name.text)) {
								addFinding(
									"createRoot",
									node,
									"Indirect createRoot wrapper via Reflect.get({ createRoot }, ...) is forbidden (Mandate 8wx).",
								);
							}
						}
					} else if (
						node.arguments.length >= 2 &&
						ts.isStringLiteral(node.arguments[1]) &&
						node.arguments[1].text === "createRoot" &&
						ts.isIdentifier(node.arguments[0]) &&
						(reactDomNamespaces.has(node.arguments[0].text) || /^(ReactDOM|ReactDom|ReactDOMClient)$/i.test(node.arguments[0].text))
					) {
						addFinding(
							"createRoot",
							node,
							"Indirect createRoot wrapper via Reflect.get(ReactDOM, \"createRoot\") is forbidden (Mandate 8wx).",
						);
					}
				}
			}
		}
	});

	if (options.includeAntiFakeTests !== false) {
		const astTestScan = scanTestSource(content, filePath);
		for (const f of astTestScan.findings) {
			if (ANTI_FAKE_TEST_RULES.has(f.rule)) {
				findings.push({
					kind: f.rule,
					file: filePath,
					line: f.line,
					text: f.text,
					rule: ANTI_FAKE_TEST_MESSAGES[f.rule] ?? f.rule,
				});
			}
		}
	}

	return findings;
}

export function auditPackageJsonContent(pkgPath, rawJson) {
	const findings = [];
	try {
		const pkg = JSON.parse(rawJson);
		const scripts = pkg.scripts || {};
		for (const [name, cmd] of Object.entries(scripts)) {
			if (typeof cmd !== "string") continue;
			if (!(name === "test" || name.startsWith("test:"))) continue;

			const timeoutMatches = [...cmd.matchAll(/--test-timeout=(\d+)/g)];
			for (const m of timeoutMatches) {
				const val = Number(m[1]);
				if (val === 0) {
					findings.push({
						kind: "pkg-timeout-zero",
						file: pkgPath,
						line: 0,
						text: `"${name}": "${cmd}"`,
						rule: "Infinite test timeout (--test-timeout=0) is strictly forbidden (Mandate 8wx).",
					});
				} else if (val > MAX_ALLOWED_TEST_TIMEOUT_MS) {
					findings.push({
						kind: "pkg-timeout-excessive",
						file: pkgPath,
						line: 0,
						text: `"${name}": "${cmd}"`,
						rule: `Excessive test timeout (--test-timeout=${val} > ${MAX_ALLOWED_TEST_TIMEOUT_MS}ms) is forbidden (Mandate 8wx).`,
					});
				}
			}

			if (cmd.includes("node ") && cmd.includes("--test")) {
				if (!cmd.includes("--max-old-space-size")) {
					findings.push({
						kind: "pkg-missing-heap",
						file: pkgPath,
						line: 0,
						text: `"${name}": "${cmd}"`,
						rule: "Node test script must enforce a V8 memory ceiling (--max-old-space-size=1024..2048) (Mandate 8wx).",
					});
				}
				if (!cmd.includes("--test-timeout")) {
					findings.push({
						kind: "pkg-missing-timeout",
						file: pkgPath,
						line: 0,
						text: `"${name}": "${cmd}"`,
						rule: "Node test script must enforce an explicit timeout ceiling (--test-timeout=10000) (Mandate 8wx).",
					});
				}
			}
		}
	} catch (err) {
		findings.push({
			kind: "pkg-parse-error",
			file: pkgPath,
			line: 0,
			text: "Failed to parse JSON",
			rule: String(err),
		});
	}
	return findings;
}

function collectTestFiles(dir, rootDir) {
	const out = [];
	const absDir = join(rootDir, dir);
	if (!existsSync(absDir)) return out;
	for (const entry of readdirSync(absDir)) {
		if (entry === "node_modules" || entry === "dist" || entry === ".git" || entry === ".data") continue;
		const full = join(absDir, entry);
		const stat = statSync(full);
		if (stat.isDirectory()) {
			out.push(...collectTestFiles(relative(rootDir, full), rootDir));
		} else if (/\.test\.[tj]sx?$/.test(entry)) {
			out.push(relative(rootDir, full).replace(/\\/g, "/"));
		}
	}
	return out;
}

const CONDITIONAL_DB_SKIP_COND_RE = /(?:!\s*(?:db|database|pg|ready|available|databaseReady|databaseAvailable|dbReady|dbAvailable|isDbReady)\b)/;

/**
 * AST counter for legacy `if (!db|!database|!pg|!ready|!available|!databaseReady) return t.skip(...)`
 * guards (ROT-043). Reported on `--all`/default runs as informational debt (BEFORE count),
 * while `check-staged-safety.mjs` strictly blocks adding any new `t.skip()`/`ctx.skip()` in diffs.
 */
export function scanConditionalDbSkips(content, filePath = "test.ts") {
	const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKindFor(filePath));
	const hits = [];
	const hasSkipCall = (branch) => {
		let found = false;
		const inspect = (cur) => {
			if (found) return;
			if (cur !== branch && ts.isFunctionLike(cur)) return;
			if (
				ts.isCallExpression(cur) &&
				ts.isPropertyAccessExpression(cur.expression) &&
				cur.expression.name.text === "skip" &&
				ts.isIdentifier(cur.expression.expression) &&
				/^(?:t|ctx|context|tc|testCtx)$/.test(cur.expression.expression.text)
			) {
				found = true;
				return;
			}
			ts.forEachChild(cur, inspect);
		};
		inspect(branch);
		return found;
	};
	walkAst(sf, (node) => {
		if (!ts.isIfStatement(node)) return;
		const condText = node.expression.getText(sf);
		if (!CONDITIONAL_DB_SKIP_COND_RE.test(condText)) return;
		if (hasSkipCall(node.thenStatement)) {
			hits.push({
				file: filePath,
				line: lineOf(sf, node.getStart(sf)),
				text: snippet(sf, node),
			});
		}
	});
	return hits;
}

export function runTestSafetyAudit(rootDir = DEFAULT_ROOT, options = {}) {
	const strictAllowlist = Boolean(options.strictAllowlist);
	const strictAntiFake = Boolean(options.strictAntiFake);
	const ceilings = options.antiFakeCeilings ?? ANTI_FAKE_TEST_CEILINGS;
	const testFiles = SCAN_DIRS.flatMap((dir) => collectTestFiles(dir, rootDir));
	const violations = [];
	const antiFakeFindingsByRule = Object.fromEntries([...ANTI_FAKE_TEST_RULES].map((r) => [r, []]));
	const staleAllowlist = [];
	const activeAllowlist = [];
	const conditionalDbSkipHits = [];
	const conditionalDbSkipFiles = new Set();
	const silentDbEarlyReturnHits = [];
	const silentDbEarlyReturnFiles = new Set();
	const globalMutationNoCleanupHits = [];
	const globalMutationNoCleanupFiles = new Set();
	const httpStatusBroadRangeHits = [];
	const httpStatusBroadRangeFiles = new Set();

	for (const relPath of testFiles) {
		const content = readFileSync(join(rootDir, relPath), "utf-8");
		const hits = scanTestFileAst(content, relPath);
		const condSkips = scanConditionalDbSkips(content, relPath);
		if (condSkips.length > 0) {
			conditionalDbSkipFiles.add(relPath);
			conditionalDbSkipHits.push(...condSkips);
		}
		const silentDbReturns = scanSilentDbEarlyReturns(content, relPath);
		if (silentDbReturns.length > 0) {
			silentDbEarlyReturnFiles.add(relPath);
			silentDbEarlyReturnHits.push(...silentDbReturns);
		}
		const mutLeaks = scanTestGlobalMutationNoCleanup(content, relPath);
		if (mutLeaks.length > 0) {
			globalMutationNoCleanupFiles.add(relPath);
			globalMutationNoCleanupHits.push(...mutLeaks.map((m) => ({ ...m, file: relPath })));
		}
		const broadStatus = scanTestHttpStatusBroadRange(content, relPath);
		if (broadStatus.length > 0) {
			httpStatusBroadRangeFiles.add(relPath);
			httpStatusBroadRangeHits.push(...broadStatus.map((m) => ({ ...m, file: relPath })));
		}
		const ramHits = hits.filter((h) => !ANTI_FAKE_TEST_RULES.has(h.kind));
		const fakeHits = hits.filter((h) => ANTI_FAKE_TEST_RULES.has(h.kind));

		for (const fh of fakeHits) {
			antiFakeFindingsByRule[fh.kind]?.push(fh);
		}

		if (TEST_SAFETY_ALLOWLIST.has(relPath)) {
			if (ramHits.length === 0) {
				staleAllowlist.push({ relPath, reason: "already clean (0 forbidden patterns)" });
			} else {
				activeAllowlist.push({ relPath, hits: ramHits.length });
				if (strictAllowlist) {
					violations.push({
						kind: "strict-allowlist",
						file: relPath,
						line: ramHits[0].line,
						text: ramHits[0].text,
						rule: `Allowlisted file still contains forbidden pattern (${ramHits.length} hits) under --strict-allowlist.`,
					});
				}
			}
			continue;
		}
		violations.push(...ramHits);
	}

	const antiFakeSummary = {};
	for (const [rule, list] of Object.entries(antiFakeFindingsByRule)) {
		const limit = strictAntiFake ? 0 : (ceilings[rule] ?? 0);
		antiFakeSummary[rule] = { count: list.length, limit };
		if (list.length > limit) {
			violations.push(...list);
		}
	}

	const testFileSet = new Set(testFiles);
	for (const allowPath of TEST_SAFETY_ALLOWLIST) {
		if (!testFileSet.has(allowPath)) {
			staleAllowlist.push({ relPath: allowPath, reason: "missing or renamed on disk" });
		}
	}

	const packageJsonFiles = [
		"package.json",
		"apps/web/package.json",
		"apps/api/package.json",
		"packages/shared/package.json",
	].filter((p) => existsSync(join(rootDir, p)));

	for (const pkgPath of packageJsonFiles) {
		const raw = readFileSync(join(rootDir, pkgPath), "utf-8");
		violations.push(...auditPackageJsonContent(pkgPath, raw));
	}

	const maxCondHits = options.conditionalDbSkipMaxHits ?? CONDITIONAL_DB_SKIP_MAX_HITS;
	const maxCondFiles = options.conditionalDbSkipMaxFiles ?? CONDITIONAL_DB_SKIP_MAX_FILES;
	if (conditionalDbSkipHits.length > maxCondHits || conditionalDbSkipFiles.size > maxCondFiles) {
		violations.push({
			kind: "conditional-db-skip-ratchet",
			file: conditionalDbSkipHits[0]?.file ?? "apps/api/src/tests",
			line: conditionalDbSkipHits[0]?.line ?? 0,
			text: `hits=${conditionalDbSkipHits.length}/${maxCondHits}, files=${conditionalDbSkipFiles.size}/${maxCondFiles}`,
			rule: `conditional_db_skip_debt exceeded V9 ratchet ceiling (${conditionalDbSkipHits.length}/${maxCondHits} hits, ${conditionalDbSkipFiles.size}/${maxCondFiles} files).`,
		});
	}

	const maxSilentHits = options.silentDbEarlyReturnMaxHits ?? SILENT_DB_EARLY_RETURN_MAX_HITS;
	const maxSilentFiles = options.silentDbEarlyReturnMaxFiles ?? SILENT_DB_EARLY_RETURN_MAX_FILES;
	if (silentDbEarlyReturnHits.length > maxSilentHits || silentDbEarlyReturnFiles.size > maxSilentFiles) {
		violations.push({
			kind: "silent-db-early-return-ratchet",
			file: silentDbEarlyReturnHits[0]?.file ?? "apps/api/src/tests",
			line: silentDbEarlyReturnHits[0]?.line ?? 0,
			text: `hits=${silentDbEarlyReturnHits.length}/${maxSilentHits}, files=${silentDbEarlyReturnFiles.size}/${maxSilentFiles}`,
			rule: `silent_db_early_return_debt exceeded V9 ratchet ceiling (${silentDbEarlyReturnHits.length}/${maxSilentHits} hits, ${silentDbEarlyReturnFiles.size}/${maxSilentFiles} files).`,
		});
	}

	const maxGlobalMutHits = options.globalMutationNoCleanupMaxHits ?? GLOBAL_MUTATION_NO_CLEANUP_MAX_HITS;
	const maxGlobalMutFiles = options.globalMutationNoCleanupMaxFiles ?? GLOBAL_MUTATION_NO_CLEANUP_MAX_FILES;
	if (globalMutationNoCleanupHits.length > maxGlobalMutHits || globalMutationNoCleanupFiles.size > maxGlobalMutFiles) {
		violations.push({
			kind: "global-mutation-no-cleanup-ratchet",
			file: globalMutationNoCleanupHits[0]?.file ?? "apps/api/src/tests",
			line: globalMutationNoCleanupHits[0]?.line ?? 0,
			text: `hits=${globalMutationNoCleanupHits.length}/${maxGlobalMutHits}, files=${globalMutationNoCleanupFiles.size}/${maxGlobalMutFiles}`,
			rule: `global_mutation_no_cleanup_debt exceeded hard-zero ratchet ceiling (${globalMutationNoCleanupHits.length}/${maxGlobalMutHits} hits, ${globalMutationNoCleanupFiles.size}/${maxGlobalMutFiles} files).`,
		});
	}

	const maxBroadHttpHits = options.httpStatusBroadRangeMaxHits ?? HTTP_STATUS_BROAD_RANGE_MAX_HITS;
	const maxBroadHttpFiles = options.httpStatusBroadRangeMaxFiles ?? HTTP_STATUS_BROAD_RANGE_MAX_FILES;
	if (httpStatusBroadRangeHits.length > maxBroadHttpHits || httpStatusBroadRangeFiles.size > maxBroadHttpFiles) {
		violations.push({
			kind: "http-status-broad-range-ratchet",
			file: httpStatusBroadRangeHits[0]?.file ?? "apps/api/src/tests",
			line: httpStatusBroadRangeHits[0]?.line ?? 0,
			text: `hits=${httpStatusBroadRangeHits.length}/${maxBroadHttpHits}, files=${httpStatusBroadRangeFiles.size}/${maxBroadHttpFiles}`,
			rule: `http_status_broad_range_debt exceeded hard-zero ratchet ceiling (${httpStatusBroadRangeHits.length}/${maxBroadHttpHits} hits, ${httpStatusBroadRangeFiles.size}/${maxBroadHttpFiles} files).`,
		});
	}

	return {
		totalTestFiles: testFiles.length,
		totalPackageJsonFiles: packageJsonFiles.length,
		allowlistDebt: TEST_SAFETY_ALLOWLIST.size,
		activeAllowlistCount: activeAllowlist.length,
		antiFakeSummary,
		conditionalDbSkipDebt: {
			hits: conditionalDbSkipHits.length,
			files: conditionalDbSkipFiles.size,
			samples: conditionalDbSkipHits.slice(0, 20),
		},
		silentDbEarlyReturnDebt: {
			hits: silentDbEarlyReturnHits.length,
			files: silentDbEarlyReturnFiles.size,
			samples: silentDbEarlyReturnHits.slice(0, 20),
		},
		globalMutationNoCleanupDebt: {
			hits: globalMutationNoCleanupHits.length,
			files: globalMutationNoCleanupFiles.size,
			samples: globalMutationNoCleanupHits.slice(0, 20),
		},
		httpStatusBroadRangeDebt: {
			hits: httpStatusBroadRangeHits.length,
			files: httpStatusBroadRangeFiles.size,
			samples: httpStatusBroadRangeHits.slice(0, 20),
		},
		staleAllowlist,
		violations,
	};
}

export function runSelfTest() {
	const cases = [
		{
			name: "aliased createRoot import from react-dom/client",
			code: `import { createRoot as cr } from "react-dom/client"; const r = cr(el);`,
			expectKinds: ["createRoot"],
		},
		{
			name: "namespace ReactDOMClient.createRoot call",
			code: `import * as ReactDOMClient from "react-dom/client"; ReactDOMClient.createRoot(el);`,
			expectKinds: ["createRoot"],
		},
		{
			name: "default ReactDOM.createRoot call",
			code: `import ReactDOM from "react-dom/client"; ReactDOM.createRoot(el);`,
			expectKinds: ["createRoot"],
		},
		{
			name: "Reflect.apply(createRoot, ...) bypass",
			code: `import { createRoot } from "react-dom/client"; Reflect.apply(createRoot, undefined, [el]);`,
			expectKinds: ["createRoot"],
		},
		{
			name: "dynamic import react-dom/client createRoot bypass",
			code: `const mod = await import("react-dom/client"); mod.createRoot(el);`,
			expectKinds: ["createRoot"],
		},
		{
			name: "createRoot.call(...) and Reflect.apply(ReactDOM.createRoot, ...) bypass",
			code: `import * as ReactDOM from "react-dom/client"; ReactDOM.createRoot.call(undefined, el); Reflect.apply(ReactDOM.createRoot, undefined, [el]);`,
			expectKinds: ["createRoot", "createRoot"],
		},
		{
			name: 'computed member ReactDOM["createRoot"](el) and harness["setupMockDom"]() bypass',
			code: `import * as ReactDOM from "react-dom/client"; ReactDOM["createRoot"](el); harness["setupMockDom"]();`,
			expectKinds: ["createRoot", "setupMockDom"],
		},
		{
			name: "anti-fake-test AST guard catches tautology, phantom, zero-assertion, weak-only, silent catch, aliased source-grep",
			code: `
				import assert from "node:assert/strict";
				import { readFileSync as rf } from "node:fs";
				import { test } from "node:test";
				import { runBilling } from "../billing";
				test("tautology", () => { assert.strictEqual(1, 1); });
				test("zero assert", () => { runBilling(100); });
				test("weak only", () => { assert.equal(typeof runBilling, "function"); });
				test("silent sut catch", () => { try { runBilling(100); } catch {} assert.equal(runBilling(1), 1); });
				test("aliased grep", () => { const s = rf("apps/api/src/billing.ts", "utf8"); assert.ok(s.includes("runBilling")); });
			`,
			expectKinds: ["test-tautology", "test-phantom-no-sut", "test-no-assertion", "test-weak-only", "test-swallowed-assertion", "test-source-grep"],
		},
		{
			name: "ROT-058 AST guards catch unreached-catch-pass, unawaited-rejects, length-nonneg-tautology, { only: true }, shorthand { skip }, t.todo(), and spare proper await/assert.fail",
			code: `
				import assert from "node:assert/strict";
				import { test } from "node:test";
				import { runBilling } from "../billing";
				test("unreached catch pass", async () => {
					try { await runBilling(-1); } catch (e) { assert.match(String(e), /invalid/); }
				});
				test("unawaited rejects", async () => {
					assert.rejects(() => runBilling(-1));
				});
				test("length nonneg tautology", () => {
					const items = runBilling(100);
					assert.ok(items.length >= 0);
					assert.equal(items.id, "ok");
				});
				test("opt only bypass", { only: true }, () => { assert.equal(runBilling(1), 1); });
				const skip = true;
				test("shorthand skip bypass", { skip }, () => { assert.equal(runBilling(1), 1); });
				test("t.todo bypass", (t) => { t.todo("later"); assert.equal(runBilling(1), 1); });
				test("clean proper tests", async () => {
					await assert.rejects(() => runBilling(-1), /invalid/);
					try { await runBilling(-1); assert.fail("expected throw"); } catch (e) { assert.match(String(e), /invalid/); }
					let caught = false;
					try { await runBilling(-1); } catch (e) { caught = true; assert.match(String(e), /invalid/); }
					assert.equal(caught, true);
					const ok = runBilling(100);
					assert.ok(ok.length > 0);
				});
			`,
			expectKinds: [
				"test-unreached-catch-pass",
				"test-unawaited-rejects",
				"test-length-nonneg-tautology",
				"test-only-left",
				"test-skipped",
				"test-skipped",
			],
		},
		{
			name: "const createMockElement arrow expression",
			code: `const createMockElement = (tag: string) => ({ tagName: tag });`,
			expectKinds: ["createMockElement"],
		},
		{
			name: "let createMockElement function expression",
			code: `let createMockElement = function(tag: string) { return { tagName: tag }; };`,
			expectKinds: ["createMockElement"],
		},
		{
			name: "aliased setupMockDom import",
			code: `import { setupMockDom as dom } from "./scheduleMockDomHarness"; dom();`,
			expectKinds: ["setupMockDom"],
		},
		{
			name: "namespace mockDom helper setupMockDom call",
			code: `import * as H from "./scheduleMockDomHarness"; H.setupMockDom();`,
			expectKinds: ["setupMockDom"],
		},
		{
			name: "comments and string literals must be ignored (0 false positives)",
			code: `// createRoot(el) setupMockDom() function createMockElement() {}
			const doc = "Zero createRoot / setupMockDom / createMockElement in this file";
			const desc = \`avoid setupMockDom() and createMockElement\`;
			assert.equal(typeof createMockElementName, "undefined");`,
			expectKinds: [],
		},
		{
			name: "scanConditionalDbSkips catches conditional DB skip and spares non-DB asserts/comments",
			condSkipCases: [
				{
					code: `// if (!db) return t.skip("ignored");\nfunction run(t: any, db: unknown, databaseReady: boolean) {\n  if (!db) return t.skip("no db");\n  if (!databaseReady) { return ctx.skip("no pg"); }\n  if (!otherFlag) return false;\n  return true;\n}`,
					expectCount: 2,
				},
			],
		},
		{
			name: "scanSilentDbEarlyReturns catches silent DB early-returns and spares throw/return false/t.skip/non-DB",
			silentDbReturnCases: [
				{
					code: `// if (!dbAvailable) return;\nfunction suite(t: any, db: unknown, dbAvailable: boolean, databaseAvailable: boolean, dbReachable: boolean, isOpen: boolean) {\n  if (!dbAvailable) return;\n  if (!databaseAvailable) { console.warn("skip"); return; }\n  if (!dbReachable) return undefined;\n  if (!db) throw new Error("PG required");\n  if (!db) return false;\n  if (!db) return t.skip("tracked separately");\n  if (!isOpen) return;\n}`,
					expectCount: 3,
				},
			],
		},
		{
			name: "ROT-062 global mutation cleanup (t.afterEach, nested after, anti-cheat empty hook) and test-http-status-broad-range",
			rot062AstCases: [
				{
					fn: "globalMut",
					code: `
						import { test, before, after } from "node:test";
						test("suite with t.afterEach restoring env", async (t) => {
							const orig = { ...process.env };
							t.afterEach(() => { process.env = { ...orig }; });
							await t.test("mutates env safely", () => { process.env.A = "1"; });
						});
						test("suite with nested after restoring env", async () => {
							before(() => { process.env.B = "1"; });
							after(() => { delete process.env.B; });
						});
						test("cheat with empty afterEach MUST fail", async (t) => {
							t.afterEach(() => {});
							await t.test("leaks env", () => { process.env.LEAK = "1"; });
						});
					`,
					expectCount: 1,
				},
				{
					fn: "broadHttp",
					code: `
						import assert from "node:assert/strict";
						import { test } from "node:test";
						test("fake broad <500", () => { assert.ok(res.statusCode < 500); });
						test("fake mixed 200+401", () => { assert.ok([200, 400, 401, 403, 404].includes(res.statusCode)); });
						test("clean narrow 4xx", () => { assert.ok([400, 422].includes(res.statusCode)); });
						test("clean exact 200", () => { assert.equal(res.statusCode, 200); });
					`,
					expectCount: 2,
				},
			],
		},
		{
			name: "package.json rejects >60000ms or =0 timeouts and missing heap ceiling",
			pkgTests: [
				{
					pkg: JSON.stringify({
						scripts: {
							"test:zero": "node --max-old-space-size=1024 --test-timeout=0 --test foo.test.ts",
							"test:huge": "node --max-old-space-size=1024 --test-timeout=90000 --test foo.test.ts",
							"test:noheap": "node --test-timeout=10000 --test foo.test.ts",
							"test:ok": "node --max-old-space-size=1024 --test-timeout=10000 --test foo.test.ts",
						},
					}),
					expectKinds: ["pkg-timeout-zero", "pkg-timeout-excessive", "pkg-missing-heap"],
				},
			],
		},
	];

	const failures = [];
	for (const tc of cases) {
		if (tc.code !== undefined) {
			const hits = scanTestFileAst(tc.code, "self-test.tsx").map((h) => h.kind);
			const expected = tc.expectKinds;
			if (JSON.stringify(hits) !== JSON.stringify(expected)) {
				failures.push(`${tc.name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(hits)}`);
			}
		}
		if (tc.condSkipCases) {
			for (const cc of tc.condSkipCases) {
				const hits = scanConditionalDbSkips(cc.code, "self-test-db.test.ts");
				if (hits.length !== cc.expectCount) {
					failures.push(`${tc.name}: expected ${cc.expectCount} conditional skips, got ${hits.length} (${JSON.stringify(hits)})`);
				}
			}
		}
		if (tc.silentDbReturnCases) {
			for (const sc of tc.silentDbReturnCases) {
				const hits = scanSilentDbEarlyReturns(sc.code, "self-test-silent-db.test.ts");
				if (hits.length !== sc.expectCount) {
					failures.push(`${tc.name}: expected ${sc.expectCount} silent DB early returns, got ${hits.length} (${JSON.stringify(hits)})`);
				}
			}
		}
		if (tc.rot062AstCases) {
			for (const rc of tc.rot062AstCases) {
				const hits =
					rc.fn === "globalMut"
						? scanTestGlobalMutationNoCleanup(rc.code, "self-test-rot062.test.ts")
						: scanTestHttpStatusBroadRange(rc.code, "self-test-rot062.test.ts");
				if (hits.length !== rc.expectCount) {
					failures.push(`${tc.name} (${rc.fn}): expected ${rc.expectCount}, got ${hits.length} (${JSON.stringify(hits)})`);
				}
			}
		}
		if (tc.pkgTests) {
			for (const pt of tc.pkgTests) {
				const hits = auditPackageJsonContent("package.json", pt.pkg).map((h) => h.kind);
				if (JSON.stringify(hits) !== JSON.stringify(pt.expectKinds)) {
					failures.push(`${tc.name}: expected ${JSON.stringify(pt.expectKinds)}, got ${JSON.stringify(hits)}`);
				}
			}
		}
	}

	if (failures.length > 0) {
		console.error("❌ [check:test-safety --self-test] FAILED:");
		for (const f of failures) console.error("  -", f);
		process.exit(1);
	}
	console.log(`✅ [check:test-safety --self-test] ${cases.length}/${cases.length} AST & package.json fixture checks passed.`);
	process.exit(0);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
	const args = new Set(process.argv.slice(2));
	if (args.has("--self-test")) {
		runSelfTest();
	}

	const strictAllowlist = args.has("--strict-allowlist");
	const jsonMode = args.has("--json");
	const showAll = args.has("--all");
	const result = runTestSafetyAudit(DEFAULT_ROOT, { strictAllowlist });

	if (jsonMode) {
		console.log(JSON.stringify(result, null, 2));
	} else {
		console.log(`[check:test-safety] Проверено тестовых файлов: ${result.totalTestFiles}`);
		console.log(`[check:test-safety] Проверено package.json файлов: ${result.totalPackageJsonFiles}`);
		console.log(`[check:test-safety] allowlist_debt=${result.allowlistDebt} (active=${result.activeAllowlistCount}, stale=${result.staleAllowlist.length})`);
		const fakeLine = Object.entries(result.antiFakeSummary ?? {})
			.map(([k, v]) => `${k}=${v.count}/${v.limit}`)
			.join(", ");
		if (fakeLine) console.log(`[check:test-safety] anti_fake_tests: ${fakeLine}`);
		if (result.conditionalDbSkipDebt) {
			console.log(
				`[check:test-safety] conditional_db_skip_debt=${result.conditionalDbSkipDebt.hits}/${CONDITIONAL_DB_SKIP_MAX_HITS} hits in ${result.conditionalDbSkipDebt.files}/${CONDITIONAL_DB_SKIP_MAX_FILES} files (ROT-043 V9 ratchet — new t.skip/ctx.skip blocked)`,
			);
			if (showAll && result.conditionalDbSkipDebt.samples.length > 0) {
				for (const s of result.conditionalDbSkipDebt.samples) {
					console.log(`  • ${s.file}:${s.line} — ${s.text}`);
				}
			}
		}
		if (result.silentDbEarlyReturnDebt) {
			console.log(
				`[check:test-safety] silent_db_early_return_debt=${result.silentDbEarlyReturnDebt.hits}/${SILENT_DB_EARLY_RETURN_MAX_HITS} hits in ${result.silentDbEarlyReturnDebt.files}/${SILENT_DB_EARLY_RETURN_MAX_FILES} files (ROT-043 W3 V9 ratchet — new silent DB returns blocked)`,
			);
			if (showAll && result.silentDbEarlyReturnDebt.samples.length > 0) {
				for (const s of result.silentDbEarlyReturnDebt.samples) {
					console.log(`  • ${s.file}:${s.line} — ${s.text}`);
				}
			}
		}
		if (result.globalMutationNoCleanupDebt) {
			console.log(
				`[check:test-safety] global_mutation_no_cleanup_debt=${result.globalMutationNoCleanupDebt.hits}/${GLOBAL_MUTATION_NO_CLEANUP_MAX_HITS} hits in ${result.globalMutationNoCleanupDebt.files}/${GLOBAL_MUTATION_NO_CLEANUP_MAX_FILES} files (ROT-062 hard-zero ratchet — Batch155)`,
			);
			if (showAll && result.globalMutationNoCleanupDebt.samples.length > 0) {
				for (const s of result.globalMutationNoCleanupDebt.samples) {
					console.log(`  • ${s.file}:${s.line} — ${s.text}`);
				}
			}
		}
		if (result.httpStatusBroadRangeDebt) {
			console.log(
				`[check:test-safety] http_status_broad_range_debt=${result.httpStatusBroadRangeDebt.hits}/${HTTP_STATUS_BROAD_RANGE_MAX_HITS} hits in ${result.httpStatusBroadRangeDebt.files}/${HTTP_STATUS_BROAD_RANGE_MAX_FILES} files (ROT-062 hard-zero ratchet — Batch155)`,
			);
			if (showAll && result.httpStatusBroadRangeDebt.samples.length > 0) {
				for (const s of result.httpStatusBroadRangeDebt.samples) {
					console.log(`  • ${s.file}:${s.line} — ${s.text}`);
				}
			}
		}
	}

	const hasProblems = result.violations.length > 0 || result.staleAllowlist.length > 0;
	if (hasProblems) {
		if (result.staleAllowlist.length > 0) {
			console.error(`\n❌ УСТАРЕВШИЕ ЗАПИСИ В TEST_SAFETY_ALLOWLIST (${result.staleAllowlist.length}):`);
			for (const stale of result.staleAllowlist) {
				console.error(`  - ${stale.relPath} (${stale.reason}) — удали из allowlist!`);
			}
		}
		if (result.violations.length > 0) {
			console.error(`\n❌ НАЙДЕНО ${result.violations.length} НАРУШЕНИЙ МАНДАТА 8wx (ЗАЩИТА ОТ ЖОРА ОЗУ И ЗАВИСАНИЯ ХОСТА):`);
			for (const v of result.violations) {
				console.error(`  - ${v.file}${v.line > 0 ? `:${v.line}` : ""}`);
				console.error(`    Фрагмент: ${v.text}`);
				console.error(`    Правило:  ${v.rule}\n`);
			}
		}
		printFailureManifesto("TEST_SAFETY_AND_HOST_LIMITS", {
			details: `Нарушений защиты памяти/таймаутов тестов: ${result.violations.length}, устаревших allowlist-записей: ${result.staleAllowlist.length}.`,
		});
		process.exit(1);
	}

	console.log("✅ Все тесты и конфигурации соответствуют Мандату 8wx (AST 2.0). Жор ОЗУ и зависания исключены.");
	process.exit(0);
}
