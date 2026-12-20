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
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DEFAULT_ROOT = resolve(__dirname, "..");

const SCAN_DIRS = ["apps", "packages", "scripts"];
const MAX_ALLOWED_TEST_TIMEOUT_MS = 60_000;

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

/**
 * Scan a TypeScript/JavaScript source string with TypeScript Compiler AST.
 * Ignores comments and string literals automatically because only AST syntax nodes
 * (ImportDeclaration, CallExpression, FunctionDeclaration, VariableDeclaration, MethodDeclaration, PropertyAssignment) are inspected.
 */
export function scanTestFileAst(content, filePath = "test.tsx") {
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

		// Local aliasing / destructuring: const cr = createRoot; const { createRoot: cr } = ReactDOM;
		if (ts.isVariableDeclaration(node) && node.initializer) {
			if (ts.isIdentifier(node.name)) {
				const varName = node.name.text;
				const init = node.initializer;
				// Variable-assigned function/arrow factory: const createMockElement = (...) => ...
				if (varName.toLowerCase() === "createmockelement" && isFunctionLikeNode(init)) {
					addFinding(
						"createMockElement",
						node,
						"Handmade cyclic mock DOM node factory (createMockElement) is forbidden (Mandate 8wx).",
					);
				}
				if (ts.isIdentifier(init)) {
					if (createRootAliases.has(init.text)) createRootAliases.add(varName);
					if (setupMockDomAliases.has(init.text)) setupMockDomAliases.add(varName);
				} else if (
					ts.isPropertyAccessExpression(init) &&
					init.name.text === "createRoot" &&
					ts.isIdentifier(init.expression) &&
					reactDomNamespaces.has(init.expression.text)
				) {
					createRootAliases.add(varName);
				} else if (
					ts.isPropertyAccessExpression(init) &&
					init.name.text === "setupMockDom"
				) {
					setupMockDomAliases.add(varName);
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
			const expr = node.expression;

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

			// Member call: ReactDOM.createRoot(...), ReactDOMClient.createRoot(...), harness.setupMockDom(...)
			if (ts.isPropertyAccessExpression(expr)) {
				const propName = expr.name.text;
				const obj = expr.expression;
				if (propName === "createRoot") {
					const objName = ts.isIdentifier(obj) ? obj.text : "";
					if (reactDomNamespaces.has(objName) || /^(ReactDOM|ReactDom|ReactDOMClient)$/i.test(objName)) {
						addFinding(
							"createRoot",
							node,
							"createRoot in Node test runner triggers infinite Fiber allocations on mock DOMs. Use SSR renderToStaticMarkup/renderToString from react-dom/server or pure logic tests (Mandate 8wx).",
						);
					}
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
					if (ts.isIdentifier(targetArg) && createRootAliases.has(targetArg.text)) {
						addFinding(
							"createRoot",
							node,
							"Reflect.apply(createRoot, ...) is forbidden — do not bypass createRoot restriction (Mandate 8wx).",
						);
					} else if (ts.isIdentifier(targetArg) && setupMockDomAliases.has(targetArg.text)) {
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
					node.arguments[0] &&
					ts.isObjectLiteralExpression(node.arguments[0])
				) {
					for (const prop of node.arguments[0].properties) {
						if (ts.isShorthandPropertyAssignment(prop) && createRootAliases.has(prop.name.text)) {
							addFinding(
								"createRoot",
								node,
								"Indirect createRoot wrapper via Reflect.get({ createRoot }, ...) is forbidden (Mandate 8wx).",
							);
						}
					}
				}
			}
		}
	});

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

export function runTestSafetyAudit(rootDir = DEFAULT_ROOT, options = {}) {
	const strictAllowlist = Boolean(options.strictAllowlist);
	const testFiles = SCAN_DIRS.flatMap((dir) => collectTestFiles(dir, rootDir));
	const violations = [];
	const staleAllowlist = [];
	const activeAllowlist = [];

	for (const relPath of testFiles) {
		const content = readFileSync(join(rootDir, relPath), "utf-8");
		const hits = scanTestFileAst(content, relPath);
		if (TEST_SAFETY_ALLOWLIST.has(relPath)) {
			if (hits.length === 0) {
				staleAllowlist.push({ relPath, reason: "already clean (0 forbidden patterns)" });
			} else {
				activeAllowlist.push({ relPath, hits: hits.length });
				if (strictAllowlist) {
					violations.push({
						kind: "strict-allowlist",
						file: relPath,
						line: hits[0].line,
						text: hits[0].text,
						rule: `Allowlisted file still contains forbidden pattern (${hits.length} hits) under --strict-allowlist.`,
					});
				}
			}
			continue;
		}
		violations.push(...hits);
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

	return {
		totalTestFiles: testFiles.length,
		totalPackageJsonFiles: packageJsonFiles.length,
		allowlistDebt: TEST_SAFETY_ALLOWLIST.size,
		activeAllowlistCount: activeAllowlist.length,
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
	const result = runTestSafetyAudit(DEFAULT_ROOT, { strictAllowlist });

	if (jsonMode) {
		console.log(JSON.stringify(result, null, 2));
	} else {
		console.log(`[check:test-safety] Проверено тестовых файлов: ${result.totalTestFiles}`);
		console.log(`[check:test-safety] Проверено package.json файлов: ${result.totalPackageJsonFiles}`);
		console.log(`[check:test-safety] allowlist_debt=${result.allowlistDebt} (active=${result.activeAllowlistCount}, stale=${result.staleAllowlist.length})`);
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
