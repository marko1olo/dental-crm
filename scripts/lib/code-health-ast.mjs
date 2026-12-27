/**
 * code-health-ast.mjs — exact (AST based) detectors for the quality ratchet and dice audit.
 *
 * Why AST and not regex: regex ratchets only see the exact spelling their author thought
 * of and quietly report "IDEAL: 0" while arbitrary any-types, double casts, non-null
 * assertions, compiler suppressions, swallowed promises, empty catch blocks, Zod any-schemas,
 * constant-true assertions and phantom tests thrive.
 * A metric with blind spots becomes a Goodhart target — debt simply moves into the shadows.
 *
 * Two families of detectors:
 *   scanProductionSource — type laundering, suppressions, swallowed errors, z.any(),
 *                          production code that sniffs the test runner or imports tests.
 *   scanTestSource       — tests that cannot fail, never touch project code (phantom),
 *                          silently bail out on missing files/DB, or only grep source text.
 *
 * Every detector returns { rule, line, text } findings.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import ts from "typescript";

/* ------------------------------------------------------------------ files */

export function isTestFile(relPath) {
	const norm = relPath.replace(/\\/g, "/");
	if (/\.test\.[cm]?[jt]sx?$/.test(norm)) return true;
	if (/\.spec\.[cm]?[jt]sx?$/.test(norm)) return true;
	if (/[Tt]estHelpers?\.[cm]?[jt]sx?$/.test(norm)) return true;
	if (/\/__tests__\//.test(norm)) return true;
	if (/(^|\/)tests\//.test(norm)) return true;
	if (/\/__mocks__\//.test(norm)) return true;
	if (/\/testUtils\.[cm]?[jt]sx?$/.test(norm)) return true;
	if (/\/setupTests\.[cm]?[jt]sx?$/.test(norm)) return true;
	if (/vitest\.d\.ts$/.test(norm)) return true;
	return false;
}

const SKIP_DIRS = new Set(["node_modules", "dist", ".git", ".data", ".vite", "build", "scratch", "coverage"]);

export function collectFiles(dir, extensions = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]) {
	const files = [];
	if (!existsSync(dir)) return files;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (!SKIP_DIRS.has(entry.name)) files.push(...collectFiles(full, extensions));
		} else if (entry.isFile() && extensions.some((ext) => entry.name.endsWith(ext)) && !entry.name.endsWith(".d.ts")) {
			files.push(full);
		}
	}
	return files;
}

/* ------------------------------------------------------------------ parse */

function scriptKindFor(fileName) {
	if (/\.tsx$/.test(fileName)) return ts.ScriptKind.TSX;
	if (/\.jsx$/.test(fileName)) return ts.ScriptKind.JSX;
	if (/\.[cm]?js$/.test(fileName)) return ts.ScriptKind.JS;
	return ts.ScriptKind.TS;
}

export function parseSource(text, fileName) {
	return ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, scriptKindFor(fileName));
}

function lineOf(sf, pos) {
	return sf.getLineAndCharacterOfPosition(pos).line + 1;
}

function snippet(sf, node) {
	const t = node.getText(sf).replace(/\s+/g, " ");
	return t.length > 120 ? `${t.slice(0, 117)}...` : t;
}

function walk(node, visit) {
	visit(node);
	ts.forEachChild(node, (child) => walk(child, visit));
}

function unwrap(expr) {
	let e = expr;
	while (e && (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e))) e = e.expression;
	return e;
}

function rootIdentifier(expr) {
	let e = expr;
	for (;;) {
		if (!e) return null;
		if (ts.isIdentifier(e)) return e.text;
		if (
			ts.isPropertyAccessExpression(e) ||
			ts.isElementAccessExpression(e) ||
			ts.isCallExpression(e) ||
			ts.isNonNullExpression(e) ||
			ts.isParenthesizedExpression(e)
		) {
			e = e.expression;
		} else return null;
	}
}

/** Names of every property segment in a call chain: expect(x).not.toBe -> ["not","toBe"]. */
function chainNames(expr) {
	const names = [];
	let e = expr;
	for (;;) {
		if (ts.isPropertyAccessExpression(e)) {
			names.unshift(e.name.text);
			e = e.expression;
		} else if (ts.isCallExpression(e) || ts.isNonNullExpression(e) || ts.isParenthesizedExpression(e)) {
			e = e.expression;
		} else break;
	}
	return names;
}

/* ------------------------------------------------- production-code rules */

const TEST_ENV_NAMES = new Set(["VITEST", "VITEST_WORKER_ID", "JEST_WORKER_ID", "NODE_TEST_CONTEXT"]);
const SILENT_FALLBACK_BODY = new Set(["undefined"]);
const CONSOLE_NOISE = new Set(["log", "debug", "trace", "info"]);
const DIRECTIVE_RE = /(?:\/\/|\/\*)[^\n]*?(@ts-ignore|@ts-expect-error|@ts-nocheck|biome-ignore|eslint-disable)/;
const SWALLOW_OK_RE = /swallow-ok:\s*\S.{14,}/;
const MONEY_NAME_RE = /kop|amount|price|sum\b|total|cost|rub|balance|debt|paid|fee|salary|payout|revenue|tariff|invoice|payment/i;

const DEMO_ACTOR_EXEMPT_PATH_RE =
	/(?:^|\/)(?:demo|demoModeModules|sampleData|deepSeeder|seeds?|showcase|benchmarks)(?:\/|$)|deepSeeder|demoSeed|demoData|canonicalDemo/i;
const DEMO_CLINICAL_EXEMPT_PATH_RE =
	/(?:^|\/)(?:demo|demoModeModules|sampleData|deepSeeder|seeds?|showcase|presets|catalogData|benchmarks)(?:\/|$)|deepSeeder|demoSeed|demoData|canonicalDemo|CatalogData|Presets?\.[cm]?[jt]sx?$|clinical\/bundles\/bundleRegistry\.ts$|clinical\/implants\/catalog\.ts$|clinical\/soap\/|outpatient\/stomt|radiology\/boneQuality\/constants\.ts$|odontogram\/gate0\/teeth\/tooth\d+\/|components\/help\/|HygieneStudioOhisSection\.tsx$/i;

const PHANTOM_ACTOR_SET = new Set([
	"лечащий врач",
	"администратор",
	"главный врач",
	"дежурный врач",
	"врач клиники",
	"медсестра цсо",
	"дежурная медсестра цсо",
	"дежурная медсестра",
	"кассир-администратор",
	"дежурный зубной техник",
	"зубной техник",
	"техник",
	"пациент",
	"неизвестный пациент",
	"клиника",
	"без имени",
	"не указан",
]);
const TEMPLATE_PHANTOM_ACTOR_RE =
	/(?:^|[·•—–\-|:,]\s*)(?:лечащий\s+врач|главный\s+врач|дежурный\s+врач|медсестра\s+цсо|дежурная\s+медсестра(?:\s+цсо)?|кассир-администратор|дежурный\s+зубной\s+техник)\s*$/i;
const ACTOR_VALUE_PROP_RE =
	/^(?:defaultValue|defaultDoctor|defaultPatient|defaultAuthor|defaultSigner|defaultClinic|doctorName|doctorFullName|attendingDoctor|physicianName|specialistName|nurseName|cashierName|technicianName|responsibleStaffName|responsibleName|patientName|patientFullName|patientFirstName|clientName|signerName|authorName|operatorName|adminStaffName|staffName|clinicName|orgName|executorName)$/i;
const STAFF_PERSON_NAME_PROP_RE =
	/^(?:operatorName|doctorName|doctorFullName|attendingDoctor|physicianName|specialistName|nurseName|cashierName|technicianName|responsibleStaffName|responsibleName|staffName|executorName|signerName|adminStaffName)$/i;
const PROFILE_AS_STAFF_EXPR_RE =
	/\b(?:activeProfile\s*\??\.\s*(?:title|name|label)|activeWorkspaceProfile(?:\s*\??\.\s*(?:title|name|label))?|clinicMode|cabinetName)\b/;
const ACTOR_CONTEXT_FOR_UNSPECIFIED_RE =
	/(?:doctor|patient|client|staff|user|author|signer|operator|clinic|org|name|fio|fullName|supplier|врач|пациент|клиник)/i;
const NON_ACTOR_FIELD_RE =
	/\b(?:phone|tel|email|mail|inn|kpp|ogrn|snils|passport|address|birth|dob|policy|diagnosis|uid|guid|tooth|date|time|header|vasoconstrictor|letter|number|code|comment|notes?)\b/i;
const ROLE_POSITION_EXPR_RE =
	/\b(?:position|chiefExecutivePosition|approvedByPositionRu|specialty|recipientRole|payerRelationship|relationship|role|roleLabel|roleName|roleTitle)\b/i;

const PHANTOM_FAKE_ID_SET = new Set(["doc-1", "patient-1", "pat-1", "clinic-1"]);
const PHANTOM_TOOTH_SET = new Set(["16", "36", "48", "11", "21"]);
const PHANTOM_VITA_SHADE_SET = new Set(["A2", "A3"]);
const PHANTOM_BONE_DENSITY_SET = new Set(["D1", "D2", "D3", "D4"]);
const PHANTOM_PRICE_SET = new Set(["15000"]);
const PHANTOM_ICD10_SET = new Set(["K02.1", "K04.0"]);
const ICD10_CTX_RE = /icd|mkb|мкб|diag|диагноз/i;
const BIOMETRIC_STATE_PROP_RE =
	/^(?:sumUpper\d*|sumLower\d*|upper\d+|lower\d+|apicalUpper|apicalLower|measPremolars|measMolars|bolton\w*|tonn\w*|pont\w*|snagina\w*|overjet|overbite|boneDensity|boneClass|boneQuality|misch|healingCap|sutureMaterial)$/i;
const TOOTH_CTX_RE = /tooth|fdi|implant|crown|restoration|canal|endo|зуб/i;
const GEOMETRY_DIM_CTX_RE = /workingLength|lengthMm|height|width|diameter|radius|depth|angle|box|bounding|mm\b|px\b/i;
const SHADE_CTX_RE = /shade|vita|color|tint|stump|ceram|zircon|crown|veneer|оттен/i;
const BONE_CTX_RE = /bone|density|misch|quality/i;
const PRICE_CTX_RE = /price|cost|amount|sum|fee|salary|budget|total|rub/i;
const TIME_LIMIT_CTX_RE = /timeout|delay|interval|ms\b|ttl|maxLen|limit|token/i;

export const PRODUCTION_RULES = [
	"explicit-any",
	"z-any",
	"double-cast",
	"as-never",
	"record-cast",
	"type-assertion",
	"non-null-assertion",
	"ts-suppression",
	"linter-suppression",
	"empty-catch",
	"documented-swallow",
	"silent-catch",
	"masked-silent-catch",
	"swallowed-promise",
	"console-noise",
	"prod-imports-test-code",
	"test-env-sniff",
	"float-money-division",
	"phantom-clinical-default",
	"phantom-actor-fallback",
	"silent-number-zero-fallback",
];

function stringLiteralText(expr) {
	const e = unwrap(expr);
	if (!e) return null;
	if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
	return null;
}

function isProfileAsStaffExpr(expr, sf) {
	const e = unwrap(expr);
	if (!e) return false;
	return PROFILE_AS_STAFF_EXPR_RE.test(e.getText(sf));
}

function getBindingTargetLeafName(node, sf) {
	let p = node.parent;
	for (let depth = 0; depth < 3 && p; depth++) {
		if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
		if (ts.isPropertyAssignment(p)) return p.name.getText(sf).replace(/^["']|["']$/g, "");
		if (ts.isParameter(p) && ts.isIdentifier(p.name)) return p.name.text;
		if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
			return p.left.getText(sf).split(".").pop() ?? "";
		}
		if (ts.isJsxAttribute(p) && ts.isIdentifier(p.name)) return p.name.text;
		p = p.parent;
	}
	return "";
}

function numericLiteralText(expr) {
	const e = unwrap(expr);
	if (!e) return null;
	if (ts.isNumericLiteral(e)) return e.text;
	return null;
}

const MATH_WRAP_METHODS = new Set(["round", "floor", "ceil", "trunc", "abs"]);

function isRawNumberCoercion(expr) {
	const e = unwrap(expr);
	if (!e) return false;
	if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.PlusToken) {
		const op = unwrap(e.operand);
		if (op && ts.isNumericLiteral(op)) return false;
		return true;
	}
	if (!ts.isCallExpression(e)) return false;
	const callee = unwrap(e.expression);
	if (!callee) return false;
	if (ts.isIdentifier(callee)) {
		return callee.text === "Number" || callee.text === "parseInt" || callee.text === "parseFloat";
	}
	if (ts.isPropertyAccessExpression(callee)) {
		const name = callee.name.text;
		const root = rootIdentifier(callee.expression);
		if (root === "Math" && MATH_WRAP_METHODS.has(name) && e.arguments.length === 1) {
			return isRawNumberCoercion(e.arguments[0]);
		}
		if (name !== "parseInt" && name !== "parseFloat" && name !== "Number") return false;
		return root === "Number" || root === "globalThis" || root === "window";
	}
	return false;
}

function isStrictCleanedNumberCoercion(expr, sf) {
	const e = unwrap(expr);
	if (!e) return false;
	return /\.replace\s*\(/.test(e.getText(sf));
}

function unwrapLazyInitializer(expr) {
	const e = unwrap(expr);
	if (!e) return expr;
	if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) {
		if (!ts.isBlock(e.body)) return e.body;
		const stmts = e.body.statements.filter((s) => !ts.isEmptyStatement(s));
		if (stmts.length === 1 && ts.isReturnStatement(stmts[0]) && stmts[0].expression) {
			return stmts[0].expression;
		}
	}
	return expr;
}

function isZeroNumericLiteral(expr) {
	return numericLiteralText(expr) === "0";
}

function extractFiniteOrNanArg(condExpr, sf) {
	const cond = unwrap(condExpr);
	if (!cond) return null;
	const inner =
		ts.isPrefixUnaryExpression(cond) && cond.operator === ts.SyntaxKind.ExclamationToken
			? unwrap(cond.operand)
			: cond;
	if (!inner || !ts.isCallExpression(inner) || inner.arguments.length < 1) return null;
	const calleeText = inner.expression.getText(sf);
	if (!/^(?:Number\.)?(?:isFinite|isNaN)$/.test(calleeText)) return null;
	return unwrap(inner.arguments[0]);
}

function isUseStateCall(node) {
	if (!ts.isCallExpression(node)) return false;
	const callee = unwrap(node.expression);
	if (!callee) return false;
	if (ts.isIdentifier(callee)) return callee.text === "useState";
	if (ts.isPropertyAccessExpression(callee)) {
		return callee.name.text === "useState" && rootIdentifier(callee.expression) === "React";
	}
	return false;
}

function isInsideDemoShowcaseConditional(node, sf) {
	let cur = node;
	for (let depth = 0; depth < 12 && cur && cur.parent; depth++) {
		const p = cur.parent;
		if (ts.isConditionalExpression(p)) {
			const condText = p.condition.getText(sf);
			if (/\bisDemoShowcaseMode\s*\(\s*\)/.test(condText)) {
				const negated = /^\s*!/.test(condText);
				if (!negated && cur === p.whenTrue) return true;
				if (negated && cur === p.whenFalse) return true;
			}
		}
		cur = p;
	}
	return false;
}

function getBindingContextText(node, sf, extraExpr = null) {
	const parts = [];
	if (extraExpr) parts.push(extraExpr.getText(sf));
	let p = node.parent;
	for (let i = 0; i < 4 && p; i++) {
		if (ts.isVariableDeclaration(p)) {
			parts.push(p.name.getText(sf));
			if (p.type) parts.push(p.type.getText(sf));
			break;
		}
		if (ts.isPropertyAssignment(p)) {
			parts.push(p.name.getText(sf));
			break;
		}
		if (ts.isParameter(p)) {
			parts.push(p.name.getText(sf));
			if (p.type) parts.push(p.type.getText(sf));
			break;
		}
		if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
			parts.push(p.left.getText(sf));
			break;
		}
		if (ts.isJsxAttribute(p)) {
			parts.push(p.name.getText(sf));
			break;
		}
		p = p.parent;
	}
	if (ts.isCallExpression(node) && node.typeArguments?.length) {
		parts.push(node.typeArguments.map((t) => t.getText(sf)).join(" "));
	}
	return parts.join(" ");
}

function isEqualityCondition(expr) {
	const e = unwrap(expr);
	if (!e || !ts.isBinaryExpression(e)) return false;
	const op = e.operatorToken.kind;
	return (
		op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
		op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
		op === ts.SyntaxKind.EqualsEqualsToken ||
		op === ts.SyntaxKind.ExclamationEqualsToken ||
		op === ts.SyntaxKind.InKeyword
	);
}

function matchPhantomClinicalValue(expr, ctxText, allowBareUseState) {
	const str = stringLiteralText(expr);
	const num = numericLiteralText(expr);
	if (str !== null) {
		const trimmed = str.trim();
		if (PHANTOM_FAKE_ID_SET.has(trimmed)) return true;
		if (PHANTOM_TOOTH_SET.has(trimmed) && TOOTH_CTX_RE.test(ctxText)) return true;
		if (PHANTOM_BONE_DENSITY_SET.has(trimmed) && (BONE_CTX_RE.test(ctxText) || allowBareUseState)) return true;
		if (PHANTOM_VITA_SHADE_SET.has(trimmed) && SHADE_CTX_RE.test(ctxText)) return true;
		if (PHANTOM_ICD10_SET.has(trimmed) && ICD10_CTX_RE.test(ctxText)) return true;
		if (PHANTOM_PRICE_SET.has(trimmed) && !TIME_LIMIT_CTX_RE.test(ctxText) && (PRICE_CTX_RE.test(ctxText) || allowBareUseState)) return true;
		return false;
	}
	if (num !== null) {
		if (!num.includes(".") && PHANTOM_TOOTH_SET.has(num) && TOOTH_CTX_RE.test(ctxText) && !GEOMETRY_DIM_CTX_RE.test(ctxText)) return true;
		if (PHANTOM_PRICE_SET.has(num) && !TIME_LIMIT_CTX_RE.test(ctxText) && PRICE_CTX_RE.test(ctxText)) return true;
	}
	return false;
}

function isPhantomActorFallbackText(litText, ctxText) {
	const norm = litText.trim().toLowerCase();
	if (!PHANTOM_ACTOR_SET.has(norm)) return false;
	if (norm === "не указан") {
		return ACTOR_CONTEXT_FOR_UNSPECIFIED_RE.test(ctxText) && !NON_ACTOR_FIELD_RE.test(ctxText);
	}
	if (ROLE_POSITION_EXPR_RE.test(ctxText)) return false;
	return true;
}

const PLACEHOLDER_LABEL_DICT_NAME_RE =
	/^[A-Z0-9_]*_(?:PLACEHOLDER_CHIPS|PLACEHOLDER_LABELS|TEMPLATE_PLACEHOLDERS|VARIABLE_LABELS)$/;

/**
 * Exempts static ALL_CAPS placeholder-chip label dictionaries (e.g. `TEMPLATE_PLACEHOLDER_CHIPS:
 * Readonly<Record<string, string>> = { clinicname: "Клиника" }`) where every value is a plain
 * string literal describing template variable labels, NOT a runtime actor fallback.
 */
function isStaticPlaceholderChipLabelEntry(node, sf) {
	if (!ts.isPropertyAssignment(node) || !node.parent || !ts.isObjectLiteralExpression(node.parent)) {
		return false;
	}
	const obj = node.parent;
	let container = obj.parent;
	while (container && (ts.isAsExpression(container) || ts.isSatisfiesExpression(container) || ts.isParenthesizedExpression(container))) {
		container = container.parent;
	}
	if (!container || !ts.isVariableDeclaration(container) || !ts.isIdentifier(container.name)) {
		return false;
	}
	if (!PLACEHOLDER_LABEL_DICT_NAME_RE.test(container.name.text)) return false;
	const typeText = container.type ? container.type.getText(sf) : "";
	const isRecordType = /\bRecord\s*<\s*string\s*,\s*string\s*>/.test(typeText);
	const isConstAsserted =
		node.parent.parent &&
		(ts.isAsExpression(node.parent.parent) || ts.isSatisfiesExpression(node.parent.parent)) &&
		/\bconst\b|\bRecord\s*<\s*string\s*,\s*string\s*>/.test(node.parent.parent.getText(sf));
	if (!isRecordType && !isConstAsserted) return false;
	return obj.properties.every(
		(prop) => ts.isPropertyAssignment(prop) && stringLiteralText(prop.initializer) !== null,
	);
}

function isUnknownOrAnyOrNever(typeNode) {
	return (
		typeNode.kind === ts.SyntaxKind.UnknownKeyword ||
		typeNode.kind === ts.SyntaxKind.AnyKeyword ||
		typeNode.kind === ts.SyntaxKind.NeverKeyword
	);
}

function isRecordOfUnknown(typeNode) {
	if (ts.isTypeReferenceNode(typeNode) && typeNode.typeName.getText() === "Record") {
		const args = typeNode.typeArguments ?? [];
		return args.length === 2 && args[1].kind === ts.SyntaxKind.UnknownKeyword;
	}
	if (ts.isTypeLiteralNode(typeNode) && typeNode.members.length === 1) {
		const m = typeNode.members[0];
		return ts.isIndexSignatureDeclaration(m) && m.type?.kind === ts.SyntaxKind.UnknownKeyword;
	}
	return false;
}

function blockHasCall(block) {
	let found = false;
	walk(block, (n) => {
		if (ts.isCallExpression(n) || ts.isThrowStatement(n) || ts.isNewExpression(n)) found = true;
	});
	return found;
}

function isSilentFallbackExpr(expr) {
	const e = unwrap(expr);
	if (!e) return true;
	if (e.kind === ts.SyntaxKind.NullKeyword || e.kind === ts.SyntaxKind.FalseKeyword) return true;
	if (ts.isIdentifier(e) && SILENT_FALLBACK_BODY.has(e.text)) return true;
	if (ts.isVoidExpression(e)) return true;
	if (ts.isArrayLiteralExpression(e) && e.elements.length === 0) return true;
	if (ts.isObjectLiteralExpression(e) && e.properties.length === 0) return true;
	if (ts.isNumericLiteral(e) && e.text === "0") return true;
	if ((ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) && e.text === "") return true;
	return false;
}

const PURE_NOOP_VOID_CALL_RE = /^(?:String|Boolean|Number|Object|Array|BigInt|Symbol)$/;

function isNoopVoidExpr(expr) {
	const e = unwrap(expr);
	if (!e || !ts.isVoidExpression(e)) return false;
	const inner = unwrap(e.expression);
	if (!inner) return true;
	if (!blockHasCall(inner)) return true;
	if (ts.isCallExpression(inner)) {
		const ce = unwrap(inner.expression);
		if (ce && ts.isIdentifier(ce) && PURE_NOOP_VOID_CALL_RE.test(ce.text)) return true;
	}
	return false;
}

function isSilentFallbackBody(body) {
	if (ts.isBlock(body)) {
		if (body.statements.length === 0) return true;
		if (blockHasCall(body)) {
			// Catch masked blocks whose ONLY call is a pure no-op `void String(e);` / `void Boolean(e);` + optional silent return
			let onlyVoidOrSilent = true;
			for (const st of body.statements) {
				if (ts.isEmptyStatement(st)) continue;
				if (ts.isExpressionStatement(st) && isNoopVoidExpr(st.expression)) continue;
				if (ts.isReturnStatement(st) && (!st.expression || isSilentFallbackExpr(st.expression))) continue;
				onlyVoidOrSilent = false;
				break;
			}
			return onlyVoidOrSilent;
		}
		for (const st of body.statements) {
			if (ts.isEmptyStatement(st)) continue;
			if (ts.isExpressionStatement(st)) {
				const ex = unwrap(st.expression);
				if (ex && (ts.isVoidExpression(ex) || ts.isIdentifier(ex))) continue;
			}
			if (ts.isReturnStatement(st) && (!st.expression || isSilentFallbackExpr(st.expression))) continue;
			return false;
		}
		return true;
	}
	return isSilentFallbackExpr(body);
}

function isMaskedVoidOnlyCatchBlock(block) {
	if (block.statements.length === 0) return false;
	let sawNoopVoidCall = false;
	for (const st of block.statements) {
		if (ts.isEmptyStatement(st)) continue;
		if (ts.isExpressionStatement(st)) {
			const ex = unwrap(st.expression);
			if (ex && isNoopVoidExpr(ex)) {
				if (blockHasCall(ex)) sawNoopVoidCall = true;
				continue;
			}
			if (ex && ts.isIdentifier(ex)) continue;
		}
		if (ts.isReturnStatement(st) && (!st.expression || isSilentFallbackExpr(st.expression))) continue;
		return false;
	}
	return sawNoopVoidCall;
}

/**
 * @param {string} text
 * @param {string} fileName   repo-relative path with forward slashes
 * @param {{ isWeb?: boolean, allowConsole?: boolean, allowFloatMoney?: boolean }} [opts]
 */
export function scanProductionSource(text, fileName, opts = {}) {
	const sf = parseSource(text, fileName);
	const findings = [];
	const add = (rule, node, extra) => findings.push({ rule, line: lineOf(sf, node.getStart(sf)), text: extra ?? snippet(sf, node) });
	const normFile = fileName.replace(/\\/g, "/");
	const skipActorRule = DEMO_ACTOR_EXEMPT_PATH_RE.test(normFile);
	const skipClinicalRule = DEMO_CLINICAL_EXEMPT_PATH_RE.test(normFile);

	walk(sf, (node) => {
		if (node.kind === ts.SyntaxKind.AnyKeyword) add("explicit-any", node, snippet(sf, node.parent));

		if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
			const typeNode = node.type;
			const isConst = ts.isTypeReferenceNode(typeNode) && typeNode.typeName.getText() === "const";
			if (!isConst) {
				const inner = unwrap(node.expression);
				const innerIsCast = inner && (ts.isAsExpression(inner) || ts.isTypeAssertionExpression(inner));
				if (innerIsCast && isUnknownOrAnyOrNever(inner.type)) add("double-cast", node);
				else if (typeNode.kind === ts.SyntaxKind.NeverKeyword) add("as-never", node);
				else if (isRecordOfUnknown(typeNode)) add("record-cast", node);
				if (typeNode.kind !== ts.SyntaxKind.UnknownKeyword) add("type-assertion", node);
			}
		}

		if (ts.isNonNullExpression(node)) add("non-null-assertion", node);

		if (ts.isCatchClause(node)) {
			const block = node.block;
			const blockText = block.getText(sf);
			if (block.statements.length === 0) {
				add(SWALLOW_OK_RE.test(blockText) ? "documented-swallow" : "empty-catch", node);
			} else if (!blockHasCall(block)) {
				add(SWALLOW_OK_RE.test(blockText) ? "documented-swallow" : "silent-catch", node);
			} else if (isMaskedVoidOnlyCatchBlock(block)) {
				add(SWALLOW_OK_RE.test(blockText) ? "documented-swallow" : "masked-silent-catch", node);
			}
		}

		if (ts.isCallExpression(node)) {
			const callee = node.expression;
			if (ts.isPropertyAccessExpression(callee)) {
				// z.any() in Zod contracts
				if (ts.isIdentifier(callee.expression) && callee.expression.text === "z" && callee.name.text === "any") {
					add("z-any", node);
				}
				// .catch(() => {}) / .catch(() => null) / .catch(() => { return null; }) / .catch((e) => { void e; return []; })
				if (callee.name.text === "catch" && node.arguments.length === 1) {
					const arg = unwrap(node.arguments[0]);
					if (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) {
						if (isSilentFallbackBody(arg.body)) add("swallowed-promise", node);
					} else if (ts.isIdentifier(arg) && /^(noop|_noop|ignore|swallow)$/i.test(arg.text)) {
						add("swallowed-promise", node);
					}
				}
				// .then(onFulfilled, () => null / {}) when onFulfilled is real work (spares mutex-tail .then(() => undefined, () => undefined))
				if (callee.name.text === "then" && node.arguments.length === 2) {
					const arg0 = unwrap(node.arguments[0]);
					const arg1 = unwrap(node.arguments[1]);
					const firstIsSilentTail =
						arg0 && (ts.isArrowFunction(arg0) || ts.isFunctionExpression(arg0)) && isSilentFallbackBody(arg0.body);
					if (!firstIsSilentTail) {
						if (arg1 && (ts.isArrowFunction(arg1) || ts.isFunctionExpression(arg1)) && isSilentFallbackBody(arg1.body)) {
							add("swallowed-promise", node);
						} else if (arg1 && ts.isIdentifier(arg1) && /^(noop|_noop|ignore|swallow)$/i.test(arg1.text)) {
							add("swallowed-promise", node);
						}
					}
				}
				// console.log / debug / info / trace
				if (
					!opts.allowConsole &&
					ts.isIdentifier(callee.expression) &&
					callee.expression.text === "console" &&
					CONSOLE_NOISE.has(callee.name.text)
				) {
					add("console-noise", node);
				}
			}
		}

		if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
			if (/(^|\/)(__tests__|__mocks__|tests?)(\/|$)|\.(test|spec)(\.|$)/.test(node.moduleSpecifier.text)) {
				add("prod-imports-test-code", node);
			}
		}

		if (ts.isPropertyAccessExpression(node) && TEST_ENV_NAMES.has(node.name.text) && /process\.env$/.test(node.expression.getText(sf))) {
			add("test-env-sniff", node);
		}
		if (ts.isBinaryExpression(node)) {
			const op = node.operatorToken.kind;
			const isEquality =
				op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
				op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
				op === ts.SyntaxKind.EqualsEqualsToken ||
				op === ts.SyntaxKind.ExclamationEqualsToken;
			if (isEquality) {
				const sides = [node.left, node.right].map((n) => n.getText(sf));
				const hasNodeEnv = sides.some((s) => /process\.env\.NODE_ENV$|process\.env\[["']NODE_ENV["']\]$/.test(s));
				const hasTestLiteral = sides.some((s) => /^["']test["']$/.test(s));
				if (hasNodeEnv && hasTestLiteral) add("test-env-sniff", node);
			}
			if (opts.isWeb && !opts.allowFloatMoney) {
				const r = node.right;
				const l = node.left;
				const other = (lit) => (lit === r ? l : r).getText(sf);
				const isLit = (n, v) => ts.isNumericLiteral(n) && n.text === v;
				if (op === ts.SyntaxKind.SlashToken && isLit(r, "100") && MONEY_NAME_RE.test(other(r))) add("float-money-division", node);
				if (op === ts.SyntaxKind.AsteriskToken) {
					const lit = isLit(r, "0.01") ? r : isLit(l, "0.01") ? l : null;
					if (lit && MONEY_NAME_RE.test(other(lit))) add("float-money-division", node);
				}
			}

			// silent-number-zero-fallback: Number(x) || 0, parseInt(x) || 0, parseFloat(x) || 0, +x || 0
			if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
				if (isZeroNumericLiteral(node.right) && isRawNumberCoercion(node.left)) {
					add("silent-number-zero-fallback", node);
				}

				if (!isInsideDemoShowcaseConditional(node, sf)) {
					const rightStr = stringLiteralText(node.right);
					if (!skipActorRule && rightStr !== null) {
						const actorCtx = getBindingContextText(node, sf, node.left);
						if (isPhantomActorFallbackText(rightStr, actorCtx)) {
							add("phantom-actor-fallback", node);
						}
					} else if (!skipActorRule && isProfileAsStaffExpr(node.right, sf)) {
						const leafName = getBindingTargetLeafName(node, sf);
						if (STAFF_PERSON_NAME_PROP_RE.test(leafName)) {
							add("phantom-actor-fallback", node);
						}
					}

					if (!skipClinicalRule) {
						const ctxText = getBindingContextText(node, sf, node.left);
						if (matchPhantomClinicalValue(node.right, ctxText, false)) {
							add("phantom-clinical-default", node);
						}
					}
				}
			}

			// Direct assignment to actor / fake-ID variable: doctorName = "Лечащий врач" or nurseName = activeProfile.title
			if (op === ts.SyntaxKind.EqualsToken && !isInsideDemoShowcaseConditional(node, sf)) {
				const leftText = node.left.getText(sf);
				const rightStr = stringLiteralText(node.right);
				const leafName = leftText.split(".").pop() ?? "";
				if (!skipActorRule && rightStr !== null && PHANTOM_ACTOR_SET.has(rightStr.trim().toLowerCase())) {
					if (ACTOR_VALUE_PROP_RE.test(leafName)) {
						add("phantom-actor-fallback", node);
					}
				} else if (!skipActorRule && STAFF_PERSON_NAME_PROP_RE.test(leafName) && isProfileAsStaffExpr(node.right, sf)) {
					add("phantom-actor-fallback", node);
				}
				if (!skipClinicalRule && rightStr !== null && PHANTOM_FAKE_ID_SET.has(rightStr.trim())) {
					add("phantom-clinical-default", node);
				}
			}
		}

		// Disguised ternary silent-number-zero-fallback: Number.isFinite(Number(x)) ? Number(x) : 0 / isNaN(parseFloat(x)) ? 0 : ...
		if (ts.isConditionalExpression(node)) {
			if (isZeroNumericLiteral(node.whenTrue) || isZeroNumericLiteral(node.whenFalse)) {
				const finiteArg = extractFiniteOrNanArg(node.condition, sf);
				if (finiteArg && isRawNumberCoercion(finiteArg) && !isStrictCleanedNumberCoercion(finiteArg, sf)) {
					add("silent-number-zero-fallback", node);
				}
			}
		}

		// Two-step silent-number-zero-fallback in the same block:
		// `const n = Number(raw); ... Number.isFinite(n) ? n : 0` or `const n = parseFloat(raw); ... n || 0`
		if (ts.isBlock(node) || ts.isSourceFile(node)) {
			const rawNumVars = new Set();
			for (const st of node.statements) {
				if (ts.isVariableStatement(st)) {
					for (const d of st.declarationList.declarations) {
						if (
							ts.isIdentifier(d.name) &&
							d.initializer &&
							isRawNumberCoercion(d.initializer) &&
							!isStrictCleanedNumberCoercion(d.initializer, sf)
						) {
							rawNumVars.add(d.name.text);
						}
					}
				}
				if (rawNumVars.size === 0) continue;
				const scanTwoStep = (cur) => {
					if (cur !== st && (ts.isFunctionLike(cur) || ts.isClassDeclaration(cur))) return;
					if (
						ts.isBinaryExpression(cur) &&
						(cur.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
							cur.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
					) {
						const leftId = unwrap(cur.left);
						if (leftId && ts.isIdentifier(leftId) && rawNumVars.has(leftId.text) && isZeroNumericLiteral(cur.right)) {
							add("silent-number-zero-fallback", cur);
						}
					} else if (
						ts.isConditionalExpression(cur) &&
						(isZeroNumericLiteral(cur.whenTrue) || isZeroNumericLiteral(cur.whenFalse))
					) {
						const finiteArg = extractFiniteOrNanArg(cur.condition, sf);
						if (finiteArg && ts.isIdentifier(finiteArg) && rawNumVars.has(finiteArg.text)) {
							add("silent-number-zero-fallback", cur);
						}
					}
					ts.forEachChild(cur, scanTwoStep);
				};
				scanTwoStep(st);
			}
		}

		// Ternary fallback: x ? x : "16" / doctorName ? doctorName : "Лечащий врач"
		if (ts.isConditionalExpression(node) && !isInsideDemoShowcaseConditional(node, sf)) {
			const condText = node.condition.getText(sf);
			const isDemoGuard = /\bisDemoShowcaseMode\s*\(\s*\)/.test(condText);
			if (!isDemoGuard) {
				const falseStr = stringLiteralText(node.whenFalse);
				const trueStr = stringLiteralText(node.whenTrue);
				const condUnwrapped = unwrap(node.condition);
				const isNegatedCond = Boolean(condUnwrapped && ts.isPrefixUnaryExpression(condUnwrapped) && condUnwrapped.operator === ts.SyntaxKind.ExclamationToken);
				const isRoleEqualityCond = isEqualityCondition(node.condition);

				if (!skipActorRule) {
					const actorCtx = getBindingContextText(node, sf, node.condition);
					if (falseStr !== null && isPhantomActorFallbackText(falseStr, actorCtx) && trueStr === null && !isRoleEqualityCond) {
						add("phantom-actor-fallback", node);
					} else if (isNegatedCond && trueStr !== null && isPhantomActorFallbackText(trueStr, actorCtx) && falseStr === null) {
						add("phantom-actor-fallback", node);
					}
				}
				if (!skipClinicalRule && !isRoleEqualityCond) {
					const ctxText = getBindingContextText(node, sf, node.condition);
					if (trueStr === null && matchPhantomClinicalValue(node.whenFalse, ctxText, false)) {
						add("phantom-clinical-default", node);
					} else if (isNegatedCond && falseStr === null && matchPhantomClinicalValue(node.whenTrue, ctxText, false)) {
						add("phantom-clinical-default", node);
					}
				}
			}
		}

		// Template literals smuggling phantom actors: `${patientName} · Лечащий врач`
		if (ts.isTemplateExpression(node) && !skipActorRule && !isInsideDemoShowcaseConditional(node, sf)) {
			const tailText = node.templateSpans.map((sp) => sp.literal.text).join(" ");
			if (TEMPLATE_PHANTOM_ACTOR_RE.test(tailText)) {
				const ctxText = getBindingContextText(node, sf);
				if (!ROLE_POSITION_EXPR_RE.test(ctxText)) {
					add("phantom-actor-fallback", node);
				}
			}
		}

		// useState("16" / "48" / "D2" / "D3" / "15000" / "doc-1" / "Лечащий врач") and object clinical forms useState({ sumUpper4: "31", boneDensity: "D2" })
		if (isUseStateCall(node) && node.arguments.length >= 1 && !isInsideDemoShowcaseConditional(node, sf)) {
			const arg0 = unwrapLazyInitializer(node.arguments[0]);
			const argStr = stringLiteralText(arg0);
			if (!skipActorRule && argStr !== null && PHANTOM_ACTOR_SET.has(argStr.trim().toLowerCase())) {
				add("phantom-actor-fallback", node);
			}
			if (!skipClinicalRule) {
				const ctxText = getBindingContextText(node, sf);
				if (matchPhantomClinicalValue(arg0, ctxText, true)) {
					add("phantom-clinical-default", node);
				}
				const unwrappedObj = unwrap(arg0);
				if (unwrappedObj && ts.isObjectLiteralExpression(unwrappedObj)) {
					for (const prop of unwrappedObj.properties) {
						if (!ts.isPropertyAssignment(prop)) continue;
						const propName = prop.name.getText(sf).replace(/^["']|["']$/g, "");
						if (!BIOMETRIC_STATE_PROP_RE.test(propName)) continue;
						const valStr = stringLiteralText(prop.initializer);
						const valNum = numericLiteralText(prop.initializer);
						const isNonZeroNumStr = valStr !== null && /^\s*\d+(?:[.,]\d+)?\s*$/.test(valStr) && Number(valStr.replace(",", ".")) > 0;
						const isNonZeroNum = valNum !== null && Number(valNum) > 0;
						const isBone = valStr !== null && PHANTOM_BONE_DENSITY_SET.has(valStr.trim());
						if (isNonZeroNumStr || isNonZeroNum || isBone) {
							add("phantom-clinical-default", prop);
						}
					}
				}
			}
		}

		// Destructuring defaults: `const { tooth = "16", shade = "A2", doctorName = "Лечащий врач" } = props`
		if (ts.isBindingElement(node) && node.initializer && !isInsideDemoShowcaseConditional(node, sf)) {
			const propName = node.propertyName ? node.propertyName.getText(sf).replace(/^["']|["']$/g, "") : "";
			const bindName = node.name.getText(sf).replace(/^["']|["']$/g, "");
			const ctxText = `${propName} ${bindName} ${getBindingContextText(node, sf)}`;
			const initStr = stringLiteralText(node.initializer);
			if (!skipActorRule && initStr !== null && isPhantomActorFallbackText(initStr, ctxText)) {
				add("phantom-actor-fallback", node);
			}
			if (!skipClinicalRule && matchPhantomClinicalValue(node.initializer, ctxText, false)) {
				add("phantom-clinical-default", node);
			}
		}

		// PropertyAssignment / VariableDeclaration / Parameter defaults for actors & clinical/ID fakes
		if (
			(ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node) || ts.isParameter(node)) &&
			node.initializer &&
			!isInsideDemoShowcaseConditional(node, sf)
		) {
			const rawName = node.name.getText(sf).replace(/^["']|["']$/g, "");
			const initStr = stringLiteralText(node.initializer);
			if (
				!skipActorRule &&
				initStr !== null &&
				PHANTOM_ACTOR_SET.has(initStr.trim().toLowerCase()) &&
				ACTOR_VALUE_PROP_RE.test(rawName) &&
				!isStaticPlaceholderChipLabelEntry(node, sf)
			) {
				add("phantom-actor-fallback", node);
			} else if (!skipActorRule && STAFF_PERSON_NAME_PROP_RE.test(rawName) && isProfileAsStaffExpr(node.initializer, sf)) {
				// Avoid double-reporting when initializer is itself a binary `x || activeProfile.title` (caught above)
				const initUnwrapped = unwrap(node.initializer);
				const isBinFallback =
					initUnwrapped &&
					ts.isBinaryExpression(initUnwrapped) &&
					(initUnwrapped.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
						initUnwrapped.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken);
				if (!isBinFallback) {
					add("phantom-actor-fallback", node);
				}
			}
			if (!skipClinicalRule) {
				if (initStr !== null && PHANTOM_FAKE_ID_SET.has(initStr.trim())) {
					add("phantom-clinical-default", node);
				} else if (/^(?:defaultValue|defaultTooth|defaultShade|defaultBoneDensity|boneDensity|boneClass|boneQuality|densityClass|misch)$/i.test(rawName)) {
					// Do not false-positive on a real HU/Misch classification branch returning `{ boneClass: "D1" }` inside an `if (...) return { ... }`
					let inConditionalReturn = false;
					if (ts.isPropertyAssignment(node) && !/^default/i.test(rawName)) {
						let anc = node.parent;
						let sawReturn = false;
						for (let d = 0; d < 8 && anc; d++) {
							if (ts.isReturnStatement(anc)) sawReturn = true;
							if (sawReturn && (ts.isIfStatement(anc) || ts.isCaseClause(anc))) {
								inConditionalReturn = true;
								break;
							}
							if (ts.isFunctionLike(anc)) break;
							anc = anc.parent;
						}
					}
					if (!inConditionalReturn) {
						const ctxText = `${rawName} ${getBindingContextText(node, sf)}`;
						if (matchPhantomClinicalValue(node.initializer, ctxText, false)) {
							add("phantom-clinical-default", node);
						}
					}
				}
			}
		}
	});

	const lines = text.split("\n");
	for (let i = 0; i < lines.length; i++) {
		const m = DIRECTIVE_RE.exec(lines[i]);
		if (!m) continue;
		const rule = m[1].startsWith("@ts-") ? "ts-suppression" : "linter-suppression";
		findings.push({ rule, line: i + 1, text: lines[i].trim().slice(0, 120) });
	}
	return findings;
}

/* ---------------------------------------------------------- test rules */

export const TEST_RULES = [
	"test-no-assertion",
	"test-sut-verify-as-assertion",
	"test-weak-only",
	"test-masked-weak-only",
	"test-tautology",
	"test-length-nonneg-tautology",
	"test-unreached-catch-pass",
	"test-unawaited-rejects",
	"test-phantom-no-sut",
	"test-phantom-html-only",
	"test-skipped",
	"test-only-left",
	"test-size-assertion",
	"test-source-grep",
	"test-swallowed-assertion",
	"test-self-mock",
	"test-early-return-guard",
	"test-unsafe-double-cast",
];

const TEST_ROOTS = new Set(["it", "test"]);
const SUITE_ROOTS = new Set(["describe", "suite"]);
const ALLOWED_TEST_CHAIN = new Set(["skip", "only", "todo", "each", "concurrent", "sequential", "skipIf", "runIf", "fails"]);
const ASSERT_ROOTS = new Set(["assert", "expect", "should", "expectTypeOf", "assertType"]);
const HELPER_ASSERT_RE = /^(assert|expect|verify|ensure|must|check)[A-Z0-9_]/;
const WEAK_MATCHERS = new Set(["toBeDefined", "toBeTruthy", "toBeFalsy", "doesNotThrow", "doesNotReject", "toBeTypeOf"]);
const NEGATED_WEAK = new Set(["toBeNull", "toBeUndefined", "toThrow", "toBeNaN"]);
const EQUALITY_MATCHERS = new Set(["equal", "strictEqual", "deepEqual", "deepStrictEqual", "toBe", "toEqual", "toStrictEqual"]);
const NON_SUT_SPECIFIER = /^(?:node:|vitest$|@vitest\/|assert$|fs$|path$|os$|url$|crypto$|zlib$|child_process$|stream$|events$|http$|https$|util$|timers$|react$|react-dom|@testing-library\/|jsdom$|happy-dom$|pino$|zod$)/;
const FS_MODULE_SPECIFIER_RE = /^(?:node:)?fs(?:\/promises)?$/;
const FS_READ_METHODS = new Set(["readFileSync", "readFile", "readdirSync"]);
const CONTENT_ASSERT_METHODS = new Set(["includes", "match", "test", "toMatch", "toContain", "search"]);
const SIZE_VAR_NAMES = new Set(["lineCount", "countLines", "linesCount"]);
const SOURCE_PATH_HINT_RE = /\.(?:[cm]?[jt]sx?)\b|(?:^|[\\/])src(?:[\\/]|$)|SRC_|_DIR\b|__dirname/;
const NON_SOURCE_FIXTURE_EXT_RE = /\.(?:json|sql|dcm|csv|txt|xml|html|css|webmanifest|png|jpe?g|webp|pdf|zip|gz|bin|wav|mp3|ogg|pem|crt|key|log)\b/i;
const BINARY_OR_TMP_PATH_RE = /(?:dicom|cbct|demo_cbct|temp|tmp|fixture)/i;

function describeTestCall(call) {
	const callee = call.expression;
	const root = rootIdentifier(callee);
	if (!root) return null;
	const isTest = TEST_ROOTS.has(root);
	const isSuite = SUITE_ROOTS.has(root);
	if (!isTest && !isSuite) return null;
	if (!ts.isIdentifier(callee) && !ts.isPropertyAccessExpression(callee) && !ts.isCallExpression(callee)) return null;

	const names = chainNames(callee);
	// Reject non-test APIs such as `test.mock.method(...)`, `test.mock.restoreAll()`, `test.beforeEach(...)`.
	if (names.length > 0 && !names.every((n) => ALLOWED_TEST_CHAIN.has(n))) return null;

	const callback = [...call.arguments].reverse().find((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a));
	const optionsArg = call.arguments.find((a) => ts.isObjectLiteralExpression(a));
	let skipped = names.includes("skip") || names.includes("todo") || names.includes("skipIf") || names.includes("runIf");
	let only = names.includes("only");
	if (optionsArg) {
		for (const p of optionsArg.properties) {
			if (ts.isPropertyAssignment(p)) {
				const propName = p.name.getText().replace(/^["']|["']$/g, "");
				if (["skip", "todo"].includes(propName) && p.initializer.kind !== ts.SyntaxKind.FalseKeyword) skipped = true;
				if (propName === "only" && p.initializer.kind !== ts.SyntaxKind.FalseKeyword) only = true;
			} else if (ts.isShorthandPropertyAssignment(p)) {
				const propName = p.name.text;
				if (propName === "skip" || propName === "todo") skipped = true;
				if (propName === "only") only = true;
			}
		}
	}
	return { isTest, isSuite, only, skipped, callback };
}

function isNullishLiteral(node) {
	const e = unwrap(node);
	if (!e) return false;
	return e.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(e) && e.text === "undefined");
}

function isBooleanLiteral(node) {
	const e = unwrap(node);
	return Boolean(e && (e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword));
}

/** Explicit weak predicate expressions (used to catch masked `expect(Boolean(x)).toBe(true)`, `expect(typeof f === "function").toBe(true)`, `assert.equal(arr.length >= 0, true)` without false-positiving `assert.equal(res.success, true)`). */
function isMaskedWeakPredicate(arg) {
	const e = unwrap(arg);
	if (!e) return false;
	if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) {
		const inner = unwrap(e.operand);
		if (inner && ts.isPrefixUnaryExpression(inner) && inner.operator === ts.SyntaxKind.ExclamationToken) return true;
		return isMaskedWeakPredicate(inner);
	}
	if (ts.isCallExpression(e)) {
		const ce = unwrap(e.expression);
		if (ce && ts.isIdentifier(ce) && ce.text === "Boolean") return true;
		if (/Array\.isArray$/.test(e.expression.getText())) return true;
	}
	if (ts.isBinaryExpression(e)) {
		const op = e.operatorToken.kind;
		const left = unwrap(e.left);
		const right = unwrap(e.right);
		if (
			(op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) &&
			(isNullishLiteral(right) || isNullishLiteral(left))
		) {
			return true;
		}
		if (
			(ts.isTypeOfExpression(left) || ts.isTypeOfExpression(right)) &&
			(op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken)
		) {
			return true;
		}
		if (op === ts.SyntaxKind.GreaterThanToken && /\.length$/.test(e.left.getText()) && ts.isNumericLiteral(right) && right.text === "0") return true;
		if (op === ts.SyntaxKind.GreaterThanEqualsToken && /\.length$/.test(e.left.getText()) && ts.isNumericLiteral(right) && right.text === "0") return true;
		if (op === ts.SyntaxKind.LessThanToken && /\bstatus(?:Code)?$/i.test(e.left.getText()) && ts.isNumericLiteral(right) && Number(right.text) >= 500) return true;
	}
	return false;
}

function isWeakOkArgument(arg) {
	const e = unwrap(arg);
	if (!e) return false;
	if (e.kind === ts.SyntaxKind.TrueKeyword) return true;
	if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) return true;
	if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) return isWeakOkArgument(e.operand);
	if (ts.isCallExpression(e) && /Array\.isArray$/.test(e.expression.getText())) return true;
	if (ts.isBinaryExpression(e)) {
		const op = e.operatorToken.kind;
		const right = unwrap(e.right);
		const rightIsNullish = right.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(right) && right.text === "undefined");
		if ((op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) && rightIsNullish) return true;
		if (ts.isTypeOfExpression(unwrap(e.left)) && (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken)) return true;
		if (op === ts.SyntaxKind.GreaterThanToken && /\.length$/.test(e.left.getText()) && ts.isNumericLiteral(right) && right.text === "0") return true;
		if (op === ts.SyntaxKind.GreaterThanEqualsToken && /\.length$/.test(e.left.getText()) && ts.isNumericLiteral(right) && right.text === "0") return true;
		if (op === ts.SyntaxKind.LessThanToken && /\bstatus(?:Code)?$/i.test(e.left.getText()) && ts.isNumericLiteral(right) && Number(right.text) >= 500) return true;
	}
	return false;
}

function isMaskedWeakOkArgument(arg) {
	if (isWeakOkArgument(arg)) return false;
	const e = unwrap(arg);
	if (!e) return false;
	if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) {
		return isMaskedWeakPredicate(e.operand);
	}
	return isMaskedWeakPredicate(e);
}

function containsCall(node) {
	let found = false;
	walk(node, (n) => {
		if (ts.isCallExpression(n) || ts.isNewExpression(n)) found = true;
	});
	return found;
}

function isAtomicLiteral(node) {
	const e = unwrap(node);
	if (!e) return false;
	return (
		e.kind === ts.SyntaxKind.TrueKeyword ||
		e.kind === ts.SyntaxKind.FalseKeyword ||
		e.kind === ts.SyntaxKind.NullKeyword ||
		ts.isNumericLiteral(e) ||
		ts.isStringLiteral(e) ||
		ts.isNoSubstitutionTemplateLiteral(e)
	);
}

function isPureLiteralExpr(node) {
	const e = unwrap(node);
	if (!e) return false;
	if (isAtomicLiteral(e)) return true;
	if (ts.isPrefixUnaryExpression(e) && (e.operator === ts.SyntaxKind.MinusToken || e.operator === ts.SyntaxKind.PlusToken)) {
		return isPureLiteralExpr(e.operand);
	}
	if (ts.isBinaryExpression(e)) return isPureLiteralExpr(e.left) && isPureLiteralExpr(e.right);
	return false;
}

function isMutationOp(kind) {
	return (
		kind === ts.SyntaxKind.EqualsToken ||
		kind === ts.SyntaxKind.PlusEqualsToken ||
		kind === ts.SyntaxKind.MinusEqualsToken ||
		kind === ts.SyntaxKind.AsteriskEqualsToken ||
		kind === ts.SyntaxKind.SlashEqualsToken ||
		kind === ts.SyntaxKind.PercentEqualsToken ||
		kind === ts.SyntaxKind.BarEqualsToken ||
		kind === ts.SyntaxKind.AmpersandEqualsToken ||
		kind === ts.SyntaxKind.BarBarEqualsToken ||
		kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken ||
		kind === ts.SyntaxKind.QuestionQuestionEqualsToken
	);
}

function isLengthOrSizeProp(expr, sf) {
	const e = unwrap(expr);
	if (!e || !ts.isPropertyAccessExpression(e)) return false;
	return e.name.text === "length" || e.name.text === "size";
}

function isLengthOrSizeNonNegExpr(expr, sf) {
	const e = unwrap(expr);
	if (!e || !ts.isBinaryExpression(e)) return false;
	const op = e.operatorToken.kind;
	const l = unwrap(e.left);
	const r = unwrap(e.right);
	if (!l || !r) return false;
	if (op === ts.SyntaxKind.GreaterThanEqualsToken && isLengthOrSizeProp(l, sf) && ts.isNumericLiteral(r) && r.text === "0") return true;
	if (op === ts.SyntaxKind.LessThanEqualsToken && ts.isNumericLiteral(l) && l.text === "0" && isLengthOrSizeProp(r, sf)) return true;
	return false;
}

function isZeroNumericArg(expr) {
	const e = unwrap(expr);
	return Boolean(e && ts.isNumericLiteral(e) && e.text === "0");
}

function isUnawaitedRejectsCall(call, sf, body) {
	if (!ts.isPropertyAccessExpression(call.expression)) return false;
	const names = chainNames(call.expression);
	const lastName = call.expression.name.text;
	const root = rootIdentifier(call.expression);
	const isNodeAssertRejects =
		(lastName === "rejects" || lastName === "doesNotReject") &&
		(root === "assert" || (names.length >= 2 && names[0] === "assert"));
	const isVitestAsyncMatcher =
		(root === "expect" || root === "should") &&
		(names.includes("rejects") || names.includes("resolves")) &&
		lastName !== "rejects" &&
		lastName !== "resolves";
	if (!isNodeAssertRejects && !isVitestAsyncMatcher) return false;

	let cur = call;
	while (cur.parent && ts.isParenthesizedExpression(cur.parent)) cur = cur.parent;
	const p = cur.parent;
	if (!p) return true;
	if (ts.isAwaitExpression(p) || ts.isReturnStatement(p)) return false;
	if (ts.isArrowFunction(p) && p.body === cur) return false;
	if (ts.isArrayLiteralExpression(p) || ts.isCallExpression(p) || ts.isPropertyAccessExpression(p)) return false;

	// Assigned to a variable that is later awaited, returned, or passed into Promise.all/allSettled/race
	if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) {
		const varName = p.name.text;
		let handled = false;
		walk(body, (u) => {
			if (handled) return;
			if (ts.isAwaitExpression(u)) {
				const a = unwrap(u.expression);
				if (a && ts.isIdentifier(a) && a.text === varName) handled = true;
			} else if (ts.isReturnStatement(u) && u.expression) {
				const r = unwrap(u.expression);
				if (r && ts.isIdentifier(r) && r.text === varName) handled = true;
			} else if (ts.isCallExpression(u) && u.arguments.some((arg) => {
				const ua = unwrap(arg);
				if (ua && ts.isIdentifier(ua) && ua.text === varName) return true;
				if (ua && ts.isArrayLiteralExpression(ua)) {
					return ua.elements.some((el) => {
						const ue = unwrap(el);
						return Boolean(ue && ts.isIdentifier(ue) && ue.text === varName);
					});
				}
				return false;
			})) {
				handled = true;
			}
		});
		if (handled) return false;
	}
	return true;
}

function analyzeAssertion(call, sf, localLiteralVars, sutSymbols = null, importedSutSymbols = null) {
	const callee = call.expression;
	let matcher = null;
	let negated = false;
	let subject = null;
	let expected = null;
	let root = null;

	if (ts.isIdentifier(callee)) {
		if (callee.text === "assert") {
			root = "assert";
			matcher = "ok";
			subject = call.arguments[0];
		} else if (HELPER_ASSERT_RE.test(callee.text)) {
			const isSutVerify = Boolean(importedSutSymbols?.has(callee.text));
			return { kind: isSutVerify ? "sut-helper" : "helper", weak: false, maskedWeak: false, tautology: false };
		} else return null;
	} else if (ts.isPropertyAccessExpression(callee)) {
		root = rootIdentifier(callee);
		const names = chainNames(callee);
		if (ASSERT_ROOTS.has(root)) {
			if (root === "expect" || root === "should" || root === "expectTypeOf" || root === "assertType") {
				if (!ts.isCallExpression(callee.expression) && !ts.isPropertyAccessExpression(callee.expression)) return null;
				matcher = callee.name.text;
				negated = names.includes("not");
				const inner = (() => {
					let e = callee.expression;
					while (ts.isPropertyAccessExpression(e)) e = e.expression;
					return ts.isCallExpression(e) ? e : null;
				})();
				subject = inner?.arguments[0] ?? null;
				expected = call.arguments[0] ?? null;
			} else {
				matcher = callee.name.text;
				subject = call.arguments[0] ?? null;
				expected = call.arguments[1] ?? null;
			}
		} else if (names.length >= 2 && names[0] === "assert") {
			// Node.js 22+ `test("...", (t) => { t.assert.strictEqual(a, b); t.assert.ok(true); })`
			root = "assert";
			matcher = callee.name.text;
			subject = call.arguments[0] ?? null;
			expected = call.arguments[1] ?? null;
		} else if (names.length === 1 && names[0] === "assert") {
			root = "assert";
			matcher = "ok";
			subject = call.arguments[0] ?? null;
		} else if (HELPER_ASSERT_RE.test(callee.name.text)) {
			const isSutVerify = Boolean(root && importedSutSymbols?.has(root));
			return { kind: isSutVerify ? "sut-helper" : "helper", weak: false, maskedWeak: false, tautology: false };
		} else return null;
	} else return null;

	let weak = false;
	let maskedWeak = false;
	if (root === "assert" && matcher === "ok") {
		weak = subject ? isWeakOkArgument(subject) : true;
		if (!weak && subject && isMaskedWeakOkArgument(subject)) maskedWeak = true;
	} else if (root === "assert" && (matcher === "notEqual" || matcher === "notStrictEqual")) {
		weak = !!expected && /^(undefined|null)$/.test(expected.getText(sf));
		if (!weak && subject && isNullishLiteral(subject)) maskedWeak = true;
	} else if (EQUALITY_MATCHERS.has(matcher) && subject && ts.isTypeOfExpression(unwrap(subject))) weak = true;
	else if (
		EQUALITY_MATCHERS.has(matcher) &&
		subject &&
		ts.isPropertyAccessExpression(unwrap(subject)) &&
		unwrap(subject).name.text === "name" &&
		ts.isIdentifier(unwrap(subject).expression) &&
		sutSymbols?.has(unwrap(subject).expression.text)
	) {
		weak = true;
	} else if (
		matcher === "toBeGreaterThanOrEqual" &&
		subject &&
		/\.length$/.test(subject.getText(sf)) &&
		expected &&
		ts.isNumericLiteral(unwrap(expected)) &&
		unwrap(expected).text === "0"
	) {
		weak = true;
	} else if (
		matcher === "toBeLessThan" &&
		subject &&
		/\bstatus(?:Code)?$/i.test(subject.getText(sf)) &&
		expected &&
		ts.isNumericLiteral(unwrap(expected)) &&
		Number(unwrap(expected).text) >= 500
	) {
		weak = true;
	} else if (WEAK_MATCHERS.has(matcher)) weak = true;
	else if (negated && NEGATED_WEAK.has(matcher)) weak = true;

	if (!weak && EQUALITY_MATCHERS.has(matcher)) {
		if (negated && ((expected && isNullishLiteral(expected)) || (subject && isNullishLiteral(subject)))) {
			maskedWeak = true;
		} else if (expected && ts.isTypeOfExpression(unwrap(expected))) {
			maskedWeak = true;
		} else if (!negated && subject && expected && isBooleanLiteral(expected) && isMaskedWeakPredicate(subject)) {
			maskedWeak = true;
		} else if (!negated && subject && expected && isBooleanLiteral(subject) && isMaskedWeakPredicate(expected)) {
			maskedWeak = true;
		}
	}

	let lengthNonNegTautology = false;
	if (root === "assert" && matcher === "ok" && subject && isLengthOrSizeNonNegExpr(subject, sf)) {
		lengthNonNegTautology = true;
	} else if (
		EQUALITY_MATCHERS.has(matcher) &&
		!negated &&
		subject &&
		expected &&
		((isLengthOrSizeNonNegExpr(subject, sf) && isBooleanLiteral(expected)) ||
			(isLengthOrSizeNonNegExpr(expected, sf) && isBooleanLiteral(subject)))
	) {
		lengthNonNegTautology = true;
	} else if (
		!negated &&
		matcher === "toBeGreaterThanOrEqual" &&
		subject &&
		isLengthOrSizeProp(subject, sf) &&
		expected &&
		isZeroNumericArg(expected)
	) {
		lengthNonNegTautology = true;
	}

	let tautology = false;
	if (root === "assert" && matcher === "ok" && subject) {
		const sNode = unwrap(subject);
		if (
			sNode.kind === ts.SyntaxKind.TrueKeyword ||
			(ts.isNumericLiteral(sNode) && Number(sNode.text) !== 0) ||
			(ts.isStringLiteral(sNode) && sNode.text.length > 0) ||
			(ts.isNoSubstitutionTemplateLiteral(sNode) && sNode.text.length > 0)
		) {
			tautology = true;
		}
		// Constant comparison inside assert.ok(1 === 1) / assert.ok(x === x) / assert.ok("a" === "a") / assert.ok(1 <= 2)
		if (
			!tautology &&
			ts.isBinaryExpression(sNode) &&
			(sNode.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
				sNode.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken ||
				sNode.operatorToken.kind === ts.SyntaxKind.GreaterThanEqualsToken ||
				sNode.operatorToken.kind === ts.SyntaxKind.LessThanEqualsToken)
		) {
			const lNode = unwrap(sNode.left);
			const rNode = unwrap(sNode.right);
			const isEqOp =
				sNode.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
				sNode.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken;
			if (!containsCall(lNode) && !containsCall(rNode)) {
				if (lNode.getText(sf).trim() === rNode.getText(sf).trim()) tautology = true;
				if (isAtomicLiteral(lNode) && isAtomicLiteral(rNode)) tautology = true;
				if (isEqOp && ts.isIdentifier(lNode) && localLiteralVars.has(lNode.text) && isAtomicLiteral(rNode)) tautology = true;
				if (isEqOp && ts.isIdentifier(rNode) && localLiteralVars.has(rNode.text) && isAtomicLiteral(lNode)) tautology = true;
			}
		}
	}
	if ((root === "expect" || root === "should") && matcher === "toBeTruthy" && subject && !negated) {
		const sNode = unwrap(subject);
		if (
			sNode.kind === ts.SyntaxKind.TrueKeyword ||
			(ts.isNumericLiteral(sNode) && Number(sNode.text) !== 0) ||
			(ts.isStringLiteral(sNode) && sNode.text.length > 0)
		) {
			tautology = true;
		}
	}
	if (EQUALITY_MATCHERS.has(matcher) && subject && expected && !negated) {
		const sNode = unwrap(subject);
		const eNode = unwrap(expected);
		// Same expression with NO function calls (e.g. `expect(true).toBe(true)`, `assert.equal(x, x)`, `assert.deepEqual({}, {})`).
		// Determinism checks like `assert.equal(fn(x), fn(x))` DO invoke `fn` and are NOT tautologies.
		if (!containsCall(sNode) && !containsCall(eNode)) {
			if (sNode.getText(sf).trim() === eNode.getText(sf).trim()) tautology = true;
			// Local unmutated literal constant compared to an atomic literal: `const blocked = false; assert.equal(blocked, false);`
			if (ts.isIdentifier(sNode) && localLiteralVars.has(sNode.text) && isAtomicLiteral(eNode)) tautology = true;
			if (ts.isIdentifier(eNode) && localLiteralVars.has(eNode.text) && isAtomicLiteral(sNode)) tautology = true;
		}
	}
	return { kind: "matcher", weak, maskedWeak, tautology, lengthNonNegTautology };
}

/** Collect identifiers imported from the project (not stdlib / test framework), including `createRequire(import.meta.url)` CJS imports, plus local helpers/fixtures referencing them. */
function collectSutSymbols(sf) {
	const sutNames = new Set();
	const importedSutNames = new Set();
	const createRequireAliases = new Set();
	const moduleNamespaceAliases = new Set();
	const requireFnNames = new Set();
	const isLocalProjectRequireSpec = (spec) => {
		if (!spec || NON_SUT_SPECIFIER.test(spec)) return false;
		if (!/^(?:\.\.?\/|@dental\/)/.test(spec)) return false;
		if (NON_SOURCE_FIXTURE_EXT_RE.test(spec)) return false;
		const base = basename(spec);
		if (base.includes(".") && !/\.(?:cjs|js|mjs|cts|mts|ts|tsx)$/i.test(base)) return false;
		return true;
	};
	const isTestHelperSpec = (spec) => /[Tt]estHelper|testUtils|__tests__|__mocks__|assertHelper|testAssert|Suite\//i.test(spec);
	const addSutBinding = (nm, spec) => {
		sutNames.add(nm);
		if (!isTestHelperSpec(spec)) importedSutNames.add(nm);
	};

	for (const stmt of sf.statements) {
		if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
		const spec = stmt.moduleSpecifier.text;
		const clause = stmt.importClause;
		if (!clause || clause.isTypeOnly) continue;
		if (spec === "node:module" || spec === "module") {
			if (clause.namedBindings) {
				if (ts.isNamespaceImport(clause.namedBindings)) {
					moduleNamespaceAliases.add(clause.namedBindings.name.text);
				} else {
					for (const el of clause.namedBindings.elements) {
						if (el.isTypeOnly) continue;
						const importedName = el.propertyName ? el.propertyName.text : el.name.text;
						if (importedName === "createRequire") createRequireAliases.add(el.name.text);
					}
				}
			}
			continue;
		}
		if (NON_SUT_SPECIFIER.test(spec)) continue;
		if (clause.name) addSutBinding(clause.name.text, spec);
		if (clause.namedBindings) {
			if (ts.isNamespaceImport(clause.namedBindings)) addSutBinding(clause.namedBindings.name.text, spec);
			else {
				for (const el of clause.namedBindings.elements) {
					if (!el.isTypeOnly) addSutBinding(el.name.text, spec);
				}
			}
		}
	}

	const isCreateRequireFactoryCall = (expr) => {
		const e = unwrap(expr);
		if (!e || !ts.isCallExpression(e)) return false;
		const callee = e.expression;
		if (ts.isIdentifier(callee) && createRequireAliases.has(callee.text)) return true;
		if (
			ts.isPropertyAccessExpression(callee) &&
			ts.isIdentifier(callee.expression) &&
			moduleNamespaceAliases.has(callee.expression.text) &&
			callee.name.text === "createRequire"
		) {
			return true;
		}
		return false;
	};

	const getProjectRequireSpec = (expr) => {
		const e = unwrap(expr);
		if (!e || !ts.isCallExpression(e)) return null;
		if (!ts.isIdentifier(e.expression) || !requireFnNames.has(e.expression.text)) return null;
		const arg0 = e.arguments[0] ? unwrap(e.arguments[0]) : null;
		if (!arg0 || !ts.isStringLiteralLike(arg0)) return null;
		return isLocalProjectRequireSpec(arg0.text) ? arg0.text : null;
	};

	// Discover `const req = createRequire(import.meta.url);` declarations (top-level or suite-level)
	const isInsideTestCase = (n) => {
		let p = n.parent;
		while (p) {
			if (ts.isCallExpression(p)) {
				const info = describeTestCall(p);
				if (info?.isTest) return true;
			}
			p = p.parent;
		}
		return false;
	};

	if (createRequireAliases.size > 0 || moduleNamespaceAliases.size > 0) {
		walk(sf, (n) => {
			if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && isCreateRequireFactoryCall(n.initializer)) {
				requireFnNames.add(n.name.text);
			}
		});
	}

	if (requireFnNames.size > 0) {
		walk(sf, (n) => {
			if (!ts.isVariableDeclaration(n) || !n.initializer || isInsideTestCase(n)) return;
			const spec = getProjectRequireSpec(n.initializer);
			if (!spec) return;
			if (ts.isIdentifier(n.name)) {
				addSutBinding(n.name.text, spec);
			} else if (ts.isObjectBindingPattern(n.name) || ts.isArrayBindingPattern(n.name)) {
				for (const el of n.name.elements) {
					if (ts.isBindingElement(el) && ts.isIdentifier(el.name)) {
						addSutBinding(el.name.text, spec);
					}
				}
			}
		});
	}

	// Propagate to top-level / describe-level helpers, fixtures, dynamic destructured imports, and `let app;` assigned in before/beforeEach.
	const decls = [];
	walk(sf, (n) => {
		if (ts.isFunctionDeclaration(n) && n.name && !isInsideTestCase(n)) {
			decls.push({ name: n.name.text, node: n });
		} else if (ts.isVariableDeclaration(n) && n.initializer && !isInsideTestCase(n)) {
			if (ts.isIdentifier(n.name)) {
				decls.push({ name: n.name.text, node: n.initializer });
			} else if (ts.isObjectBindingPattern(n.name) || ts.isArrayBindingPattern(n.name)) {
				for (const el of n.name.elements) {
					if (ts.isBindingElement(el) && ts.isIdentifier(el.name)) {
						decls.push({ name: el.name.text, node: n.initializer });
					}
				}
			}
		} else if (
			ts.isForOfStatement(n) ||
			ts.isForInStatement(n)
		) {
			if (!isInsideTestCase(n) && ts.isVariableDeclarationList(n.initializer)) {
				for (const decl of n.initializer.declarations) {
					if (ts.isIdentifier(decl.name)) decls.push({ name: decl.name.text, node: n.expression });
					else if (ts.isObjectBindingPattern(decl.name) || ts.isArrayBindingPattern(decl.name)) {
						for (const el of decl.name.elements) {
							if (ts.isBindingElement(el) && ts.isIdentifier(el.name)) decls.push({ name: el.name.text, node: n.expression });
						}
					}
				}
			}
		} else if (
			ts.isBinaryExpression(n) &&
			n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
			ts.isIdentifier(n.left) &&
			!isInsideTestCase(n)
		) {
			decls.push({ name: n.left.text, node: n.right });
		}
	});
	// Fixed-point propagation (max 5 hops)
	for (let pass = 0; pass < 5; pass++) {
		let grew = false;
		for (const d of decls) {
			if (sutNames.has(d.name)) continue;
			let touches = false;
			walk(d.node, (n) => {
				if (ts.isIdentifier(n) && sutNames.has(n.text)) touches = true;
				if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) touches = true;
				if (requireFnNames.size > 0 && getProjectRequireSpec(n)) touches = true;
			});
			if (touches) { sutNames.add(d.name); grew = true; }
		}
		if (!grew) break;
	}
	return { sutSymbols: sutNames, importedSutSymbols: importedSutNames, getProjectRequireSpec };
}

/** Collect aliased fs read functions (`import { readFileSync as rf } from "node:fs"`, `const read = fs.readFileSync`) and module-level source path variables. */
function collectFsReadAliasesAndSourcePaths(sf) {
	const fsReadAliases = new Set(FS_READ_METHODS);
	const fsModuleNamespaces = new Set(["fs", "fsp", "fsPromises"]);
	const sourcePathVars = new Set();

	for (const stmt of sf.statements) {
		if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
		const mod = stmt.moduleSpecifier.text;
		if (!FS_MODULE_SPECIFIER_RE.test(mod)) continue;
		const clause = stmt.importClause;
		if (!clause || clause.isTypeOnly) continue;
		if (clause.name) fsModuleNamespaces.add(clause.name.text);
		const bindings = clause.namedBindings;
		if (!bindings) continue;
		if (ts.isNamespaceImport(bindings)) {
			fsModuleNamespaces.add(bindings.name.text);
		} else if (ts.isNamedImports(bindings)) {
			for (const spec of bindings.elements) {
				if (spec.isTypeOnly) continue;
				const imported = spec.propertyName ? spec.propertyName.text : spec.name.text;
				if (FS_READ_METHODS.has(imported)) fsReadAliases.add(spec.name.text);
				if (imported === "promises") fsModuleNamespaces.add(spec.name.text);
			}
		}
	}

	const isFsReadExpr = (expr) => {
		const e = unwrap(expr);
		if (!e) return false;
		if (ts.isIdentifier(e) && fsReadAliases.has(e.text)) return true;
		if (ts.isPropertyAccessExpression(e) && FS_READ_METHODS.has(e.name.text)) {
			const root = rootIdentifier(e.expression);
			if (!root || fsModuleNamespaces.has(root)) return true;
		}
		return false;
	};

	const looksLikeProjectSourcePathExpr = (expr) => {
		const txt = expr.getText(sf);
		if (NON_SOURCE_FIXTURE_EXT_RE.test(txt)) return false;
		if (SOURCE_PATH_HINT_RE.test(txt)) return true;
		if (ts.isIdentifier(expr) && sourcePathVars.has(expr.text)) return true;
		if (ts.isCallExpression(expr)) {
			const callee = ts.isIdentifier(expr.expression)
				? expr.expression.text
				: ts.isPropertyAccessExpression(expr.expression)
					? expr.expression.name.text
					: "";
			if (callee === "resolve" || callee === "join") {
				const joinedArgs = expr.arguments.map((a) => a.getText(sf)).join(" ");
				if (NON_SOURCE_FIXTURE_EXT_RE.test(joinedArgs)) return false;
				return (
					expr.arguments.some((a) => SOURCE_PATH_HINT_RE.test(a.getText(sf)) || (ts.isIdentifier(a) && sourcePathVars.has(a.text)))
				);
			}
		}
		return false;
	};

	// Propagate local aliases (`const rf = fs.readFileSync`, `const { readFileSync: rf } = fs`, `const targetFile = path.resolve(__dirname, "../foo.ts")`)
	walk(sf, (n) => {
		if (!ts.isVariableDeclaration(n) || !n.initializer) return;
		if (ts.isIdentifier(n.name)) {
			if (isFsReadExpr(n.initializer)) {
				fsReadAliases.add(n.name.text);
			}
			if (looksLikeProjectSourcePathExpr(n.initializer)) {
				sourcePathVars.add(n.name.text);
			}
		} else if (ts.isObjectBindingPattern(n.name)) {
			const initUnwrapped = ts.isAwaitExpression(n.initializer) ? unwrap(n.initializer.expression) : unwrap(n.initializer);
			const initRoot = rootIdentifier(initUnwrapped);
			const isDynamicFsImport =
				initUnwrapped &&
				ts.isCallExpression(initUnwrapped) &&
				initUnwrapped.expression.kind === ts.SyntaxKind.ImportKeyword &&
				initUnwrapped.arguments[0] &&
				ts.isStringLiteral(initUnwrapped.arguments[0]) &&
				FS_MODULE_SPECIFIER_RE.test(initUnwrapped.arguments[0].text);
			if (isDynamicFsImport || (initRoot && fsModuleNamespaces.has(initRoot))) {
				for (const el of n.name.elements) {
					if (!ts.isIdentifier(el.name)) continue;
					const prop = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.name.text;
					if (FS_READ_METHODS.has(prop)) fsReadAliases.add(el.name.text);
					if (prop === "promises") fsModuleNamespaces.add(el.name.text);
				}
			}
		}
	});

	return { fsReadAliases, fsModuleNamespaces, sourcePathVars, looksLikeProjectSourcePathExpr };
}

/**
 * @param {string} text
 * @param {string} fileName
 */
export function scanTestSource(text, fileName) {
	const sf = parseSource(text, fileName);
	const findings = [];
	let tests = 0;
	const { sutSymbols, importedSutSymbols, getProjectRequireSpec } = collectSutSymbols(sf);
	const { fsReadAliases, sourcePathVars, looksLikeProjectSourcePathExpr } = collectFsReadAliasesAndSourcePaths(sf);
	const baseStem = basename(fileName).replace(/\.(test|spec)\.[cm]?[jt]sx?$/, "");

	// Check for self-mocking (`vi.mock("./foo")` inside `foo.test.ts`) and unsafe fake stub double-casts (`as unknown as` / `as any`).
	walk(sf, (node) => {
		if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
			const typeNode = node.type;
			const isConst = ts.isTypeReferenceNode(typeNode) && typeNode.typeName.getText() === "const";
			if (!isConst) {
				const inner = unwrap(node.expression);
				const innerIsCast = inner && (ts.isAsExpression(inner) || ts.isTypeAssertionExpression(inner));
				if (
					(innerIsCast && isUnknownOrAnyOrNever(inner.type)) ||
					typeNode.kind === ts.SyntaxKind.AnyKeyword
				) {
					findings.push({ rule: "test-unsafe-double-cast", line: lineOf(sf, node.getStart(sf)), text: snippet(sf, node) });
				}
			}
		}
		if (!ts.isCallExpression(node)) return;
		const callee = node.expression;
		if (
			ts.isPropertyAccessExpression(callee) &&
			ts.isIdentifier(callee.expression) &&
			(callee.expression.text === "vi" || callee.expression.text === "jest") &&
			callee.name.text === "mock" &&
			node.arguments.length >= 1 &&
			ts.isStringLiteral(node.arguments[0])
		) {
			const target = node.arguments[0].text;
			const targetStem = basename(target).replace(/\.[cm]?[jt]sx?$/, "");
			if (targetStem === baseStem && baseStem.length > 2) {
				findings.push({ rule: "test-self-mock", line: lineOf(sf, node.getStart(sf)), text: snippet(sf, node) });
			}
		}
	});

	walk(sf, (node) => {
		if (!ts.isCallExpression(node)) return;
		// Do not double-count curried calls like `it.skipIf(cond)("name", fn)` when visiting inner `it.skipIf(cond)`
		if (node.parent && ts.isCallExpression(node.parent) && node.parent.expression === node) return;
		const info = describeTestCall(node);
		if (!info) return;
		const at = (rule, extra) => findings.push({ rule, line: lineOf(sf, node.getStart(sf)), text: extra ?? snippet(sf, node.arguments[0] ?? node).slice(0, 100) });

		if (info.only) at("test-only-left");
		if (info.skipped) at("test-skipped");
		if (!info.isTest || !info.callback) return;
		tests++;
		if (info.skipped) return;

		const body = info.callback.body;

		// Track local variables assigned pure literal arithmetic (`const remaining = 2.0 - 5.0; const blocked = false;`)
		const localLiteralVars = new Set();
		const reassignedVars = new Set();
		walk(body, (n) => {
			if (ts.isBinaryExpression(n) && isMutationOp(n.operatorToken.kind) && ts.isIdentifier(n.left)) {
				reassignedVars.add(n.left.text);
			} else if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && ts.isIdentifier(n.operand)) {
				if (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken) {
					reassignedVars.add(n.operand.text);
				}
			}
		});
		walk(body, (n) => {
			if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && !reassignedVars.has(n.name.text)) {
				if (isAtomicLiteral(n.initializer)) localLiteralVars.add(n.name.text);
			}
		});

		const assertions = [];
		let touchesSut = false;
		let touchesHtmlJsxOnly = false;
		let hasDynamicImportOrFetch = false;
		let hasNestedTests = false;
		let hasFsReadCall = false;
		let hasFsExistsCall = false;
		let hasSizeAstNode = false;
		let hasContentAssertAstNode = false;
		let hasSourcePathArg = false;
		let hasVmExecution = false;
		const localRequireDeclVars = new Map();
		walk(body, (n) => {
			if (ts.isVariableDeclaration(n) && n.initializer && getProjectRequireSpec(n.initializer)) {
				if (ts.isIdentifier(n.name)) localRequireDeclVars.set(n.name.text, n.name);
				else if (ts.isObjectBindingPattern(n.name) || ts.isArrayBindingPattern(n.name)) {
					for (const el of n.name.elements) {
						if (ts.isBindingElement(el) && ts.isIdentifier(el.name)) localRequireDeclVars.set(el.name.text, el.name);
					}
				}
			}
		});
		walk(body, (n) => {
			if (ts.isCallExpression(n)) {
				if (getProjectRequireSpec(n)) {
					const parent = n.parent;
					if (
						parent &&
						(ts.isPropertyAccessExpression(parent) ||
							ts.isElementAccessExpression(parent) ||
							(ts.isCallExpression(parent) && parent.expression === n))
					) {
						touchesSut = true;
					}
				}
				if (n !== node && describeTestCall(n)?.isTest) hasNestedTests = true;
				const a = analyzeAssertion(n, sf, localLiteralVars, sutSymbols, importedSutSymbols);
				if (a) assertions.push(a);
				if (isUnawaitedRejectsCall(n, sf, body)) {
					findings.push({
						rule: "test-unawaited-rejects",
						line: lineOf(sf, n.getStart(sf)),
						text: snippet(sf, n),
					});
				}
				// Red-Team closure: t.todo(...) or unconditional top-level t.skip(...) inside test body
				if (ts.isPropertyAccessExpression(n.expression)) {
					const skipObj = unwrap(n.expression.expression);
					const skipMethod = n.expression.name.text;
					if (skipObj && ts.isIdentifier(skipObj) && /^(?:t|ctx|context|tc|testCtx)$/.test(skipObj.text)) {
						if (skipMethod === "todo") {
							findings.push({
								rule: "test-skipped",
								line: lineOf(sf, n.getStart(sf)),
								text: snippet(sf, n),
							});
						} else if (skipMethod === "skip") {
							let curParent = n.parent;
							let insideGuard = false;
							while (curParent && curParent !== body) {
								if (ts.isIfStatement(curParent) || ts.isCatchClause(curParent)) {
									insideGuard = true;
									break;
								}
								curParent = curParent.parent;
							}
							if (!insideGuard) {
								findings.push({
									rule: "test-skipped",
									line: lineOf(sf, n.getStart(sf)),
									text: snippet(sf, n),
								});
							}
						}
					}
				}
				if (n.expression.kind === ts.SyntaxKind.ImportKeyword) hasDynamicImportOrFetch = true;
				const calleeText = ts.isIdentifier(n.expression) ? n.expression.text : ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : "";
				if (["fetch", "spawnSync", "execSync", "execFileSync"].includes(calleeText)) hasDynamicImportOrFetch = true;
				if (["runInContext", "runInNewContext", "runInThisContext"].includes(calleeText)) hasVmExecution = true;
				if (FS_READ_METHODS.has(calleeText) || fsReadAliases.has(calleeText)) {
					hasFsReadCall = true;
					const firstArg = n.arguments[0];
					const argText = firstArg ? firstArg.getText(sf) : "";
					if (
						!NON_SOURCE_FIXTURE_EXT_RE.test(argText) &&
						!BINARY_OR_TMP_PATH_RE.test(argText) &&
						(n.arguments.some(
							(arg) =>
								looksLikeProjectSourcePathExpr(arg) ||
								(!NON_SOURCE_FIXTURE_EXT_RE.test(arg.getText(sf)) &&
									!BINARY_OR_TMP_PATH_RE.test(arg.getText(sf)) &&
									/Path|File|Dir/i.test(arg.getText(sf))),
						) ||
							(firstArg && ts.isIdentifier(firstArg) && sourcePathVars.has(firstArg.text)))
					) {
						hasSourcePathArg = true;
					}
				}
				if (calleeText === "existsSync") hasFsExistsCall = true;
				if (calleeText === "resolve" || calleeText === "join") {
					const allArgsText = n.arguments.map((arg) => arg.getText(sf)).join(" ");
					if (
						!NON_SOURCE_FIXTURE_EXT_RE.test(allArgsText) &&
						n.arguments.some((arg) => SOURCE_PATH_HINT_RE.test(arg.getText(sf)) || (ts.isIdentifier(arg) && sourcePathVars.has(arg.text)))
					) {
						hasSourcePathArg = true;
					}
				}
				if (CONTENT_ASSERT_METHODS.has(calleeText)) hasContentAssertAstNode = true;
				if (ts.isPropertyAccessExpression(n.expression) && n.expression.getText(sf) === "assert.match") hasContentAssertAstNode = true;
			}
			if (ts.isPropertyAccessExpression(n) && n.name.text === "length") {
				const tgt = n.expression;
				if (ts.isCallExpression(tgt) && ts.isPropertyAccessExpression(tgt.expression) && tgt.expression.name.text === "split") {
					hasSizeAstNode = true;
				}
			}
			if (ts.isIdentifier(n)) {
				if (sutSymbols.has(n.text)) touchesSut = true;
				if (localRequireDeclVars.has(n.text) && localRequireDeclVars.get(n.text) !== n) touchesSut = true;
				if (SIZE_VAR_NAMES.has(n.text)) hasSizeAstNode = true;
			}
			if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
				const tag = n.tagName;
				const isSutJsx =
					(ts.isIdentifier(tag) && /^[A-Z]/.test(tag.text) && sutSymbols.has(tag.text)) ||
					(ts.isPropertyAccessExpression(tag) && Boolean(rootIdentifier(tag) && sutSymbols.has(rootIdentifier(tag))));
				if (isSutJsx) touchesSut = true;
				else touchesHtmlJsxOnly = true;
			}
		});

		const readsProjectSource = hasFsReadCall && hasSourcePathArg;
		const checksExistenceOfProjectFile = hasFsExistsCall && hasSourcePathArg;
		const realAssertions = assertions.filter((a) => a.kind !== "sut-helper");

		if (assertions.length === 0 && !hasNestedTests) at("test-no-assertion");
		else if (realAssertions.length === 0 && assertions.length > 0 && !hasNestedTests) at("test-sut-verify-as-assertion");
		else if (assertions.length > 0 && assertions.every((a) => a.weak)) at("test-weak-only");
		else if (realAssertions.length > 0 && realAssertions.every((a) => a.weak || a.maskedWeak)) at("test-masked-weak-only");
		for (const a of assertions) {
			if (a.tautology) at("test-tautology");
			if (a.lengthNonNegTautology) at("test-length-nonneg-tautology");
		}

		// Phantom test: has assertions, does NOT touch any project import, does NOT render SUT JSX,
		// does NOT read/check source, does NOT run a CLI/fetch/import — it is testing JS literals against JS literals.
		if (!hasNestedTests && !touchesSut && !hasDynamicImportOrFetch && !readsProjectSource && !checksExistenceOfProjectFile && assertions.length > 0) {
			at(touchesHtmlJsxOnly ? "test-phantom-html-only" : "test-phantom-no-sut");
		}

		const bodyTextForDistCheck = body.getText(sf);
		const inspectsBuiltDistOutputOnly =
			/(?:\bdistDir\b|["'`][^"'`]*[\\/]dist(?:[\\/]|["'`]))/i.test(bodyTextForDistCheck) &&
			!/\.(?:[cm]?[jt]sx?)\b|(?:^|[\\/"'`])src[\\/]/.test(bodyTextForDistCheck);
		if (readsProjectSource && hasSizeAstNode) at("test-size-assertion");
		else if (readsProjectSource && hasContentAssertAstNode && !hasVmExecution && !inspectsBuiltDistOutputOnly) at("test-source-grep");

		// Early return guard: `if (!row) return;` / `if (!isDbReady) return ctx.skip(...);` inside test flow without prior narrowing assertion
		const branchHasAssertOrThrow = (branchNode) => {
			let hasCheck = false;
			const scanBranch = (cur) => {
				if (hasCheck) return;
				if (ts.isThrowStatement(cur)) {
					hasCheck = true;
					return;
				}
				if (ts.isCallExpression(cur) && analyzeAssertion(cur, sf, localLiteralVars, sutSymbols, importedSutSymbols)?.kind !== "sut-helper" && analyzeAssertion(cur, sf, localLiteralVars, sutSymbols, importedSutSymbols)) {
					hasCheck = true;
					return;
				}
				if (cur !== branchNode && (ts.isFunctionLike(cur) || ts.isClassDeclaration(cur))) {
					return;
				}
				ts.forEachChild(cur, scanBranch);
			};
			scanBranch(branchNode);
			return hasCheck;
		};
		const hasPrecedingAssertionForCondition = (ifNode) => {
			const parent = ifNode.parent;
			if (!parent || !ts.isBlock(parent)) return false;
			const idx = parent.statements.indexOf(ifNode);
			if (idx <= 0) return false;
			const prev = parent.statements[idx - 1];
			let foundAssert = false;
			walk(prev, (n) => {
				const a = ts.isCallExpression(n) ? analyzeAssertion(n, sf, localLiteralVars, sutSymbols, importedSutSymbols) : null;
				if (a && a.kind !== "sut-helper") {
					foundAssert = true;
				}
			});
			return foundAssert;
		};
		const scanIfReturnGuards = (cur) => {
			if (cur !== body && (ts.isFunctionLike(cur) || ts.isClassDeclaration(cur))) {
				return;
			}
			if (ts.isIfStatement(cur)) {
				const narrowedByPrevAssert = hasPrecedingAssertionForCondition(cur);
				for (const branch of [cur.thenStatement, cur.elseStatement].filter(Boolean)) {
					let hasBareReturn = false;
					let hasSkipCall = false;
					const findRet = (bNode) => {
						if (bNode !== branch && (ts.isFunctionLike(bNode) || ts.isClassDeclaration(bNode))) {
							return;
						}
						if (ts.isCallExpression(bNode) && /\.\bskip$/.test(bNode.expression.getText(sf))) {
							hasSkipCall = true;
						}
						if (
							ts.isReturnStatement(bNode) &&
							(!bNode.expression ||
								(ts.isIdentifier(bNode.expression) && bNode.expression.text === "undefined") ||
								(ts.isCallExpression(bNode.expression) && /\.\bskip$/.test(bNode.expression.expression.getText(sf))))
						) {
							hasBareReturn = true;
						}
						ts.forEachChild(bNode, findRet);
					};
					findRet(branch);
					if ((hasBareReturn || hasSkipCall) && (hasSkipCall || (!narrowedByPrevAssert && !branchHasAssertOrThrow(branch)))) {
						findings.push({
							rule: "test-early-return-guard",
							line: lineOf(sf, cur.getStart(sf)),
							text: snippet(sf, cur),
						});
					}
				}
			}
			ts.forEachChild(cur, scanIfReturnGuards);
		};
		scanIfReturnGuards(body);

		walk(body, (n) => {
			if (!ts.isTryStatement(n) || !n.catchClause) return;
			let tryHasAssert = false;
			let tryCallsSut = false;
			let tryFailsOrThrows = false;
			const tryAssignedVars = new Set();
			walk(n.tryBlock, (c) => {
				if (ts.isThrowStatement(c)) {
					tryFailsOrThrows = true;
					return;
				}
				if (ts.isBinaryExpression(c) && isMutationOp(c.operatorToken.kind) && ts.isIdentifier(c.left)) {
					tryAssignedVars.add(c.left.text);
				}
				if (ts.isCallExpression(c)) {
					const callTxt = c.expression.getText(sf);
					if (/(?:^|\.)fail$|expect\.unreachable$/.test(callTxt)) {
						tryFailsOrThrows = true;
					}
					const a = analyzeAssertion(c, sf, localLiteralVars, sutSymbols, importedSutSymbols);
					if (a && a.kind !== "sut-helper") {
						tryHasAssert = true;
						return;
					}
					const callRoot = rootIdentifier(c.expression);
					if (callRoot && sutSymbols.has(callRoot)) {
						tryCallsSut = true;
					}
				}
			});
			const catchBlock = n.catchClause.block;
			let catchRethrowsOrAsserts = false;
			let catchHasNonFailAssert = false;
			let catchHasMeaningfulSideEffect = false;
			const catchAssignedVars = new Set();
			walk(catchBlock, (c) => {
				if (ts.isThrowStatement(c)) catchRethrowsOrAsserts = true;
				const ca = ts.isCallExpression(c) ? analyzeAssertion(c, sf, localLiteralVars, sutSymbols, importedSutSymbols) : null;
				if (ts.isCallExpression(c) && ((ca && ca.kind !== "sut-helper") || /assert\.fail$|\bfail$/.test(c.expression.getText(sf)))) {
					catchRethrowsOrAsserts = true;
					if (ca && ca.kind !== "sut-helper" && !/(?:^|\.)fail$/.test(c.expression.getText(sf))) {
						catchHasNonFailAssert = true;
					}
				}
				if (ts.isBinaryExpression(c) && isMutationOp(c.operatorToken.kind)) {
					catchHasMeaningfulSideEffect = true;
					if (ts.isIdentifier(c.left)) catchAssignedVars.add(c.left.text);
				}
				if (ts.isCallExpression(c)) {
					catchHasMeaningfulSideEffect = true;
				}
			});
			if (tryHasAssert && !catchRethrowsOrAsserts) {
				findings.push({ rule: "test-swallowed-assertion", line: lineOf(sf, n.getStart(sf)), text: "try { assertion } catch { swallowed }" });
			} else if (tryCallsSut && !catchRethrowsOrAsserts && !catchHasMeaningfulSideEffect) {
				findings.push({ rule: "test-swallowed-assertion", line: lineOf(sf, n.getStart(sf)), text: "try { sutCall } catch { silent swallow }" });
			} else if (catchHasNonFailAssert && !tryHasAssert && !tryFailsOrThrows) {
				// `try { sut(); } catch (e) { assert... }` without `assert.fail()` / `throw` or post-try flag/outcome assertion:
				// if SUT stops throwing, catch never runs and the test silently passes!
				const trackedOutcomeVars = new Set([...catchAssignedVars, ...tryAssignedVars]);
				let hasPostFlagAssert = false;
				if (trackedOutcomeVars.size > 0 && n.parent && ts.isBlock(n.parent)) {
					const idx = n.parent.statements.indexOf(n);
					let returnedFlag = false;
					for (let i = idx + 1; i < n.parent.statements.length && !hasPostFlagAssert; i++) {
						const st = n.parent.statements[i];
						let stHasAssert = false;
						let stRefsFlag = false;
						walk(st, (c) => {
							if (ts.isIdentifier(c) && trackedOutcomeVars.has(c.text)) stRefsFlag = true;
							if (ts.isCallExpression(c)) {
								const pa = analyzeAssertion(c, sf, localLiteralVars, sutSymbols, importedSutSymbols);
								if (pa && pa.kind !== "sut-helper") stHasAssert = true;
							}
						});
						if (stHasAssert && stRefsFlag) hasPostFlagAssert = true;
						if (ts.isReturnStatement(st) && stRefsFlag) returnedFlag = true;
					}
					if (!hasPostFlagAssert && returnedFlag) {
						// Enclosing helper/tx callback returned `{ ..., caughtFlag }`; verify outer test body asserts on that flag/outcome name
						walk(body, (c) => {
							if (hasPostFlagAssert || !ts.isCallExpression(c)) return;
							const pa = analyzeAssertion(c, sf, localLiteralVars, sutSymbols, importedSutSymbols);
							if (!pa || pa.kind === "sut-helper") return;
							walk(c, (argNode) => {
								if (ts.isIdentifier(argNode) && trackedOutcomeVars.has(argNode.text)) hasPostFlagAssert = true;
							});
						});
					}
				}
				if (!hasPostFlagAssert) {
					findings.push({
						rule: "test-unreached-catch-pass",
						line: lineOf(sf, n.getStart(sf)),
						text: "try { ... } catch { assert } without assert.fail() or post-try caught assertion",
					});
				}
			}
		});
	});

	return { tests, findings };
}

/**
 * AST detector for tests mutating process.env / globalThis.fetch / global.fetch / Date.now without
 * real cleanup (`try/finally`, `t.after`/`t.afterEach`, `suite.after`/`suite.afterEach`, or enclosing
 * `after`/`afterEach`/`afterAll`) that ACTUALLY restores/deletes the mutated global root.
 * Empty cleanup hooks (`afterEach(() => {})`) or unrelated `finally { close(); }` do NOT bypass!
 */
export function scanTestGlobalMutationNoCleanup(text, fileName) {
	const sf = parseSource(text, fileName);
	const findings = [];

	const classifyGlobalRoot = (exprText) => {
		const t = exprText.trim();
		if (/^process\.env(?:\.|\[|$)/.test(t)) return "process.env";
		if (/^globalThis\.fetch$/.test(t)) return "globalThis.fetch";
		if (/^global\.fetch$/.test(t)) return "global.fetch";
		if (/^Date\.now$/.test(t)) return "Date.now";
		return null;
	};

	const collectRestoredRoots = (rootNode, helperRootsMap = null) => {
		const restored = new Set();
		const inspect = (n) => {
			if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
				const r = classifyGlobalRoot(n.left.getText(sf));
				if (r) restored.add(r);
			} else if (ts.isDeleteExpression(n)) {
				const r = classifyGlobalRoot(n.expression.getText(sf));
				if (r) restored.add(r);
			} else if (ts.isCallExpression(n)) {
				// Object.assign(process.env, ...) or Reflect.deleteProperty(process.env, ...)
				const callee = n.expression.getText(sf).trim();
				if (
					(callee === "Object.assign" || callee === "Reflect.deleteProperty" || callee === "Reflect.set") &&
					n.arguments[0]
				) {
					const r = classifyGlobalRoot(n.arguments[0].getText(sf));
					if (r) restored.add(r);
				} else if (helperRootsMap && ts.isIdentifier(n.expression)) {
					const viaHelper = helperRootsMap.get(n.expression.text);
					if (viaHelper) {
						for (const r of viaHelper) restored.add(r);
					}
				}
			}
			ts.forEachChild(n, inspect);
		};
		inspect(rootNode);
		return restored;
	};

	// Collect file-level helper functions that restore globals (e.g. `t.after(restoreEnv)` or `afterEach(() => restoreEnv())`)
	const helperRestoredRoots = new Map();
	walk(sf, (n) => {
		if (ts.isFunctionDeclaration(n) && n.name && n.body) {
			const roots = collectRestoredRoots(n.body);
			if (roots.size > 0) helperRestoredRoots.set(n.name.text, roots);
		} else if (
			ts.isVariableDeclaration(n) &&
			ts.isIdentifier(n.name) &&
			n.initializer &&
			(ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))
		) {
			const roots = collectRestoredRoots(n.initializer.body);
			if (roots.size > 0) helperRestoredRoots.set(n.name.text, roots);
		}
	});

	const getHookRestoredRoots = (callNode) => {
		const expr = callNode.expression;
		const hookName = ts.isIdentifier(expr)
			? expr.text
			: ts.isPropertyAccessExpression(expr)
				? expr.name.text
				: "";
		if (hookName !== "after" && hookName !== "afterEach" && hookName !== "afterAll") return null;
		const cbArg = callNode.arguments.find(
			(a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a) || ts.isIdentifier(a),
		);
		if (!cbArg) return new Set();
		if (ts.isIdentifier(cbArg)) {
			return new Set(helperRestoredRoots.get(cbArg.text) ?? []);
		}
		return collectRestoredRoots(cbArg.body, helperRestoredRoots);
	};

	const findEnclosingScopeBody = (n) => {
		let p = n.parent;
		while (p) {
			if (ts.isCallExpression(p)) {
				const info = describeTestCall(p);
				if (info?.callback) return info.callback.body;
			}
			p = p.parent;
		}
		return sf;
	};

	// Map each scope container (SourceFile or describe/suite/test callback body) -> Set of restored global roots from direct hooks in that scope
	const scopeHookRestored = new Map();
	walk(sf, (n) => {
		if (!ts.isCallExpression(n)) return;
		const restored = getHookRestoredRoots(n);
		if (!restored || restored.size === 0) return;
		const scopeBody = findEnclosingScopeBody(n);
		if (!scopeHookRestored.has(scopeBody)) scopeHookRestored.set(scopeBody, new Set());
		const bag = scopeHookRestored.get(scopeBody);
		for (const r of restored) bag.add(r);
	});

	const findInnermostTestCall = (n) => {
		let p = n.parent;
		while (p) {
			if (ts.isCallExpression(p)) {
				const info = describeTestCall(p);
				if (info?.isTest) return p;
			}
			p = p.parent;
		}
		return null;
	};

	const isCleanedInEnclosingFinally = (mutNode, root) => {
		let p = mutNode.parent;
		while (p) {
			if (ts.isTryStatement(p) && p.finallyBlock) {
				const restored = collectRestoredRoots(p.finallyBlock, helperRestoredRoots);
				if (restored.has(root)) return true;
			}
			if (ts.isCallExpression(p)) {
				const info = describeTestCall(p);
				if (info?.isTest) break;
			}
			p = p.parent;
		}
		return false;
	};

	const isCleanedByAnyEnclosingHook = (testCallNode, root) => {
		let p = testCallNode;
		while (p) {
			if (ts.isCallExpression(p)) {
				const info = describeTestCall(p);
				if (info?.callback && scopeHookRestored.get(info.callback.body)?.has(root)) {
					return true;
				}
			}
			p = p.parent;
		}
		return Boolean(scopeHookRestored.get(sf)?.has(root));
	};

	const isInsideCleanupHook = (n) => {
		let p = n.parent;
		while (p) {
			if (ts.isCallExpression(p) && getHookRestoredRoots(p) !== null) return true;
			if (ts.isTryStatement(p) && p.finallyBlock && n.getStart(sf) >= p.finallyBlock.getStart(sf)) {
				return true;
			}
			p = p.parent;
		}
		return false;
	};

	walk(sf, (node) => {
		if (!ts.isCallExpression(node)) return;
		const info = describeTestCall(node);
		if (!info?.isTest || !info.callback || info.skipped) return;
		const body = info.callback.body;

		const mutations = [];
		walk(body, (n) => {
			if (isInsideCleanupHook(n)) return;
			let root = null;
			if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
				root = classifyGlobalRoot(n.left.getText(sf));
			} else if (ts.isDeleteExpression(n)) {
				const r = classifyGlobalRoot(n.expression.getText(sf));
				if (r === "process.env") root = r;
			}
			if (!root) return;
			// Attribute each mutation strictly to its innermost test case (prevents outer suite wrapper double-counting inner t.test)
			if (findInnermostTestCall(n) !== node) return;
			mutations.push({ node: n, root });
		});
		if (mutations.length === 0) return;

		// Also allow a try/finally sibling inside the same test body that restores the same root
		const bodyFinallyRestored = new Set();
		walk(body, (n) => {
			if (ts.isTryStatement(n) && n.finallyBlock && findInnermostTestCall(n) === node) {
				for (const r of collectRestoredRoots(n.finallyBlock, helperRestoredRoots)) {
					bodyFinallyRestored.add(r);
				}
			}
		});

		const leaked = mutations.find(
			(m) =>
				!isCleanedInEnclosingFinally(m.node, m.root) &&
				!bodyFinallyRestored.has(m.root) &&
				!isCleanedByAnyEnclosingHook(node, m.root),
		);
		if (leaked) {
			findings.push({
				rule: "test-global-mutation-no-cleanup",
				line: lineOf(sf, leaked.node.getStart(sf)),
				text: snippet(sf, leaked.node),
			});
		}
	});
	return findings;
}

/**
 * ROT-062 Rule #11 (`test-http-status-broad-range`):
 * AST anti-fake detector for sloppy API tests that accept both success and error HTTP statuses:
 *  a) `res.statusCode < 500` / `expect(res.statusCode).toBeLessThan(500)` without also asserting an exact
 *     status or a narrow 4xx client-error band (`>= 400`);
 *  b) `[200, 400, 401, 403, 404].includes(res.statusCode)` / `new Set([201, 401]).has(res.statusCode)`
 *     mixing 2xx success (`200..299`) with 4xx/5xx error (`>= 400`) codes!
 */
export function scanTestHttpStatusBroadRange(text, fileName) {
	const sf = parseSource(text, fileName);
	const findings = [];

	const isStatusExpr = (expr) => {
		if (!expr) return false;
		let e = expr;
		while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
		if (ts.isPropertyAccessExpression(e)) {
			return e.name.text === "statusCode" || e.name.text === "status";
		}
		if (ts.isIdentifier(e)) {
			return /^(?:statusCode|httpStatus|resStatus)$/i.test(e.text);
		}
		return false;
	};

	const extractNumericArray = (expr, localSets) => {
		if (!expr) return null;
		let e = expr;
		while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
		if (ts.isArrayLiteralExpression(e)) {
			const nums = [];
			for (const el of e.elements) {
				if (ts.isNumericLiteral(el)) nums.push(Number(el.text));
			}
			return nums;
		}
		if (ts.isNewExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "Set" && e.arguments?.[0]) {
			return extractNumericArray(e.arguments[0], localSets);
		}
		if (ts.isIdentifier(e) && localSets.has(e.text)) {
			return localSets.get(e.text);
		}
		return null;
	};

	const mixesSuccessAndErrorStatus = (nums) => {
		if (!nums || nums.length < 2) return false;
		const has2xx = nums.some((n) => n >= 200 && n < 300);
		const has4xxOr5xx = nums.some((n) => n >= 400 && n < 600);
		return has2xx && has4xxOr5xx;
	};

	const fileLocalStatusSets = new Map();
	walk(sf, (n) => {
		if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
			const nums = extractNumericArray(n.initializer, fileLocalStatusSets);
			if (nums && nums.length >= 2) fileLocalStatusSets.set(n.name.text, nums);
		}
	});

	walk(sf, (node) => {
		if (!ts.isCallExpression(node)) return;
		const info = describeTestCall(node);
		if (!info?.isTest || !info.callback || info.skipped) return;
		const body = info.callback.body;
		const seenLines = new Set();

		const pushHit = (n) => {
			const ln = lineOf(sf, n.getStart(sf));
			if (seenLines.has(ln)) return;
			seenLines.add(ln);
			findings.push({
				rule: "test-http-status-broad-range",
				line: ln,
				text: snippet(sf, n),
			});
		};

		// Track status expressions that also have an exact equality or `>= 400` bound in the same test
		const tightenedStatusTexts = new Set();
		walk(body, (n) => {
			if (ts.isBinaryExpression(n)) {
				const op = n.operatorToken.kind;
				if (
					op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
					op === ts.SyntaxKind.EqualsEqualsToken ||
					op === ts.SyntaxKind.GreaterThanEqualsToken ||
					op === ts.SyntaxKind.GreaterThanToken
				) {
					if (isStatusExpr(n.left) && ts.isNumericLiteral(n.right)) {
						const val = Number(n.right.text);
						if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken || val >= 300) {
							tightenedStatusTexts.add(n.left.getText(sf).trim());
						}
					} else if (isStatusExpr(n.right) && ts.isNumericLiteral(n.left)) {
						const val = Number(n.left.text);
						if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken) {
							tightenedStatusTexts.add(n.right.getText(sf).trim());
						}
					}
				}
			} else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
				const fn = n.expression.name.text;
				if ((fn === "equal" || fn === "strictEqual") && n.arguments.length >= 2) {
					if (isStatusExpr(n.arguments[0]) && ts.isNumericLiteral(n.arguments[1])) {
						tightenedStatusTexts.add(n.arguments[0].getText(sf).trim());
					}
				}
			}
		});

		walk(body, (n) => {
			// Pattern A: `[200, 400, 401, 403, 404].includes(res.statusCode)` or `allowed.has(res.statusCode)`
			if (
				ts.isCallExpression(n) &&
				ts.isPropertyAccessExpression(n.expression) &&
				(n.expression.name.text === "includes" || n.expression.name.text === "has") &&
				n.arguments.length >= 1 &&
				isStatusExpr(n.arguments[0])
			) {
				const nums = extractNumericArray(n.expression.expression, fileLocalStatusSets);
				if (mixesSuccessAndErrorStatus(nums)) {
					pushHit(n);
				}
			}

			// Pattern B: `res.statusCode < 500` / `res.statusCode <= 499` inside assertion without `>= 400` or exact status check
			if (
				ts.isBinaryExpression(n) &&
				(n.operatorToken.kind === ts.SyntaxKind.LessThanToken || n.operatorToken.kind === ts.SyntaxKind.LessThanEqualsToken) &&
				isStatusExpr(n.left) &&
				ts.isNumericLiteral(n.right)
			) {
				const bound = Number(n.right.text);
				if (bound >= 499 && !tightenedStatusTexts.has(n.left.getText(sf).trim())) {
					// Ensure this comparison is inside an assert/expect call (not an `if (res.statusCode < 500)` control guard)
					let p = n.parent;
					let inAssert = false;
					for (let d = 0; d < 5 && p; d++) {
						if (ts.isCallExpression(p) && /(?:assert|expect)/i.test(p.expression.getText(sf))) {
							inAssert = true;
							break;
						}
						p = p.parent;
					}
					if (inAssert) pushHit(n);
				}
			}

			// Pattern C: `expect(res.statusCode).toBeLessThan(500)`
			if (
				ts.isCallExpression(n) &&
				ts.isPropertyAccessExpression(n.expression) &&
				(n.expression.name.text === "toBeLessThan" || n.expression.name.text === "toBeLessThanOrEqual") &&
				ts.isCallExpression(n.expression.expression) &&
				ts.isIdentifier(n.expression.expression.expression) &&
				n.expression.expression.expression.text === "expect" &&
				n.expression.expression.arguments.length >= 1 &&
				isStatusExpr(n.expression.expression.arguments[0]) &&
				n.arguments.length >= 1 &&
				ts.isNumericLiteral(n.arguments[0]) &&
				Number(n.arguments[0].text) >= 499
			) {
				if (!tightenedStatusTexts.has(n.expression.expression.arguments[0].getText(sf).trim())) {
					pushHit(n);
				}
			}
		});
	});
	return findings;
}

const SILENT_DB_EARLY_RETURN_COND_RE =
	/(?:!\s*(?:db|database|pg|dbAvailable|databaseAvailable|dbReachable|databaseReady|dbReady|isDbReady|pgAvailable|pgReady|hasDb|hasDatabase)\b)/;

/**
 * Guard-Hardener V7 (`test-silent-db-early-return`, ROT-043 W3):
 * Detects silent DB early-returns (`if (!dbAvailable) return;`, `if (!databaseAvailable) return;`,
 * `if (!dbReachable) return;`, `if (!dbReady) { return; }`) inside test files that bypass `*.skip()`
 * bans and falsely report green when PostgreSQL is unavailable.
 * Zero false positives on:
 *   - `if (!db) throw new Error(...)`
 *   - `if (!db) return false;` / `return null;` (prod helper functions returning a value)
 *   - `if (!db) return t.skip(...)` (tracked separately by `scanConditionalDbSkips`)
 *   - non-DB flags like `if (!isModalOpen) return;`
 */
export function scanSilentDbEarlyReturns(text, fileName = "test.ts") {
	if (
		!text ||
		!/!\s*(?:db|database|pg|dbAvailable|databaseAvailable|dbReachable|databaseReady|dbReady|isDbReady|pgAvailable|pgReady|hasDb|hasDatabase)\b/.test(
			text,
		)
	) {
		return [];
	}
	const sf = parseSource(text, fileName);
	const findings = [];

	const isBareReturn = (stmt) => {
		if (!ts.isReturnStatement(stmt)) return false;
		if (!stmt.expression) return true;
		return ts.isIdentifier(stmt.expression) && stmt.expression.text === "undefined";
	};

	const isSilentReturnBranch = (branch) => {
		if (isBareReturn(branch)) return true;
		if (!ts.isBlock(branch) || branch.statements.length === 0) return false;
		const last = branch.statements[branch.statements.length - 1];
		if (!isBareReturn(last)) return false;
		let hasThrowOrSkipOrAssert = false;
		const inspect = (cur) => {
			if (hasThrowOrSkipOrAssert) return;
			if (cur !== branch && ts.isFunctionLike(cur)) return;
			if (ts.isThrowStatement(cur)) {
				hasThrowOrSkipOrAssert = true;
				return;
			}
			if (ts.isCallExpression(cur)) {
				if (
					ts.isPropertyAccessExpression(cur.expression) &&
					cur.expression.name.text === "skip" &&
					ts.isIdentifier(cur.expression.expression) &&
					/^(?:t|ctx|context|tc|testCtx)$/.test(cur.expression.expression.text)
				) {
					hasThrowOrSkipOrAssert = true;
					return;
				}
				const calleeTxt = cur.expression.getText(sf);
				if (/^(?:assert|expect)(?:\.|$)/.test(calleeTxt)) {
					hasThrowOrSkipOrAssert = true;
					return;
				}
			}
			ts.forEachChild(cur, inspect);
		};
		inspect(branch);
		return !hasThrowOrSkipOrAssert;
	};

	walk(sf, (node) => {
		if (!ts.isIfStatement(node)) return;
		const condText = node.expression.getText(sf);
		if (!SILENT_DB_EARLY_RETURN_COND_RE.test(condText)) return;
		if (isSilentReturnBranch(node.thenStatement)) {
			findings.push({
				rule: "test-silent-db-early-return",
				file: fileName,
				line: lineOf(sf, node.getStart(sf)),
				text: snippet(sf, node),
			});
		}
	});
	return findings;
}

const META_GRAPH_API_SUNSET_RE = /graph\.facebook\.com\/v(?:1[0-9]|2[0-4])\.\d/i;

/**
 * Guard-Hardener V11 (`meta_graph_api_sunset_v21`):
 * Detects Meta Graph API v10..v24 string/template literals (Meta v21.0 sunsets 2027-01-21;
 * canonical target is v25.0+) outside test files and comments. Also resolves simple module-level
 * `const` version literals interpolated into `` `https://graph.facebook.com/${VERSION}/...` ``.
 */
export function scanMetaGraphApiSunsetV21(text, fileName = "file.ts") {
	const norm = String(fileName || "").replace(/\\/g, "/");
	if (isTestFile(norm) || !text || !/graph\.facebook\.com/i.test(text)) {
		return [];
	}
	const sf = parseSource(text, norm);
	const constStringVars = new Map();
	walk(sf, (n) => {
		if (
			ts.isVariableDeclaration(n) &&
			ts.isIdentifier(n.name) &&
			n.initializer &&
			(ts.isStringLiteralLike(n.initializer) || ts.isNoSubstitutionTemplateLiteral(n.initializer))
		) {
			constStringVars.set(n.name.text, n.initializer.text);
		}
	});
	const findings = [];
	const seenLines = new Set();
	const pushHit = (node, sample) => {
		const ln = lineOf(sf, node.getStart(sf));
		if (seenLines.has(ln)) return;
		seenLines.add(ln);
		findings.push({
			rule: "meta_graph_api_sunset_v21",
			file: norm,
			line: ln,
			text: String(sample).replace(/\s+/g, " ").trim().slice(0, 120),
		});
	};
	walk(sf, (node) => {
		if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
			if (META_GRAPH_API_SUNSET_RE.test(node.text)) {
				pushHit(node, node.text);
			}
		} else if (ts.isTemplateExpression(node)) {
			const rebuilt = [
				node.head.text,
				...node.templateSpans.map((sp) => {
					const expr = unwrap(sp.expression);
					const resolved =
						expr && ts.isIdentifier(expr) && constStringVars.has(expr.text)
							? constStringVars.get(expr.text)
							: expr && (ts.isStringLiteralLike(expr) || ts.isNoSubstitutionTemplateLiteral(expr))
								? expr.text
								: "${...}";
					return `${resolved}${sp.literal.text}`;
				}),
			].join("");
			if (META_GRAPH_API_SUNSET_RE.test(rebuilt)) {
				pushHit(node, rebuilt);
			}
		}
	});
	return findings;
}

const LOCAL_BRAND_CLONE_RE = /(?:Ультракаин|Скандонест|Септонест|Osstem|Straumann|Dentium|Filtek|Estelite|Philips\s+ZOOM)/i;
const LOCAL_BRAND_EXEMPT_PATH_RE =
	/(?:^|\/)(?:__tests__|tests|migrations|drizzle|seeds?|bomSeeds?|sampleData|demo|demoModeModules|deepSeeder|speech|grammar|pricelist\/analyzer)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$|dentalSpeechPostProcessor\.ts$|dentalStylesAndPhonetics\.ts$|dentalVocabulary\.ts$|dentalPrompt\.ts$|clinicalSynonyms|inventoryItemMatcher\.ts$|somaticTextParser\.ts$|aiPrivacyFirewall\.ts$|prescriptionValidationService\.ts$|mdlpOutboxService\.ts$|receiptItemMapper\.ts$|patientFriendlyBilling\.ts$|patientDualNamingEngine\.ts$|invoiceWarrantyRules\.ts$|patientCareInstructionsEngine\.ts$|treatmentEstimatorReconciler\.ts$|diaryParserHeuristicsTherapy\.ts$|anesthesiaAndConsumablesDictionary\.ts$|anestheticConfigs\.ts$|somaticNorm\.ts$|triageServiceClass\.ts$|digestOpsFormatters\.pure\.ts$|DoctorVoiceStyleCard\.tsx$|WarrantyItemFormInputs\.tsx$|pricelistUiMeta\.ts$|bm25ToolDiscovery\.ts$|domainCatalog\.ts$|clinicalProtocolsTables\.ts$|deductImplantScrew\.ts$|inventoryDeductionRunner\.ts$|seedTemplates\.ts$|warmupStatutoryCatalogs\.ts$|demoDoctorVisits\.ts$|demoClinicalCases|demoBooking\.ts$|demoInvoices\.ts$|demoServicesAndUpcoming\.ts$|demoTreatmentPlan\.ts$|demoVisits\.ts$|marketingArchivedPromosPresets\.ts$|loyaltyCatalogData\.ts$/i;

/**
 * Guard-Hardener V12 (`local_brand_preset_clone_outside_shared`):
 * Detects hardcoded dental material/implant brands (`Ультракаин`, `Скандонест`, `Септонест`,
 * `Osstem`, `Straumann`, `Dentium`, `Filtek`, `Estelite`, `Philips ZOOM`) inside production
 * presets/components outside `packages/shared/src/**`.
 * Zero false positives on tests, migrations/drizzle, seeds, demo data, pricelist classifiers,
 * and STT/NLP speech recognition dictionaries (`dentalSpeechPostProcessor.ts`, `dentalStylesAndPhonetics.ts`).
 */
export function scanLocalBrandPresetCloneOutsideShared(text, fileName = "file.ts") {
	const norm = String(fileName || "").replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/web/src/") || norm.startsWith("apps/api/src/")) ||
		!/\.(?:tsx?|jsx?|mjs)$/.test(norm) ||
		isTestFile(norm) ||
		LOCAL_BRAND_EXEMPT_PATH_RE.test(norm) ||
		!text ||
		!LOCAL_BRAND_CLONE_RE.test(text)
	) {
		return [];
	}
	const sf = parseSource(text, norm);
	const findings = [];
	const seenLines = new Set();
	const pushHit = (node, sample) => {
		const ln = lineOf(sf, node.getStart(sf));
		if (seenLines.has(ln)) return;
		seenLines.add(ln);
		findings.push({
			rule: "local_brand_preset_clone_outside_shared",
			file: norm,
			line: ln,
			text: String(sample).replace(/\s+/g, " ").trim().slice(0, 120),
			snippet: String(sample).replace(/\s+/g, " ").trim().slice(0, 120),
			message:
				"Хардкод стоматологического бренда вне `packages/shared/src/**` (Мандат 8x/8ap)! Используй брендонезависимое описание (например «Артикаин 4%», «Нанокомпозит», «Имплантат») или канонический справочник `packages/shared/src/`.",
		});
	};
	walk(sf, (node) => {
		if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
			if (LOCAL_BRAND_CLONE_RE.test(node.text)) pushHit(node, node.text);
		} else if (ts.isJsxText(node)) {
			if (LOCAL_BRAND_CLONE_RE.test(node.text)) pushHit(node, node.text);
		} else if (ts.isTemplateExpression(node)) {
			const raw = node.getText(sf);
			if (LOCAL_BRAND_CLONE_RE.test(raw)) pushHit(node, raw);
		}
	});
	return findings;
}

const ORDER_804N_FAKE_SUBCODE_RE =
	/(?<![0-9A-Za-z._])(?:A16\.07\.030\.00[45]|A16\.07\.008\.00[45]|A16\.07\.011\.001|A16\.07\.002\.099)(?![0-9A-Za-z._])/g;

const ORDER_804N_SEMANTIC_RULES = [
	{
		codeRe: /(?<![0-9A-Za-z._])A16\.07\.027(?:\.\d{3})?(?![0-9A-Za-z._])/,
		badRe: /(?<![а-яёa-z])(?:карман[а-яё]*|пародонт[а-яё]*|кюретаж[а-яё]*|гигиен[а-яё]*|анестез[а-яё]*)/i,
		meaning: "остеотомия челюсти",
		hint: "для обработки карманов/кюретажа/гигиены/анестезии используйте верный код 804н (A16.07.039 / A16.07.051 / B01.003.004.*)",
	},
	{
		codeRe: /(?<![0-9A-Za-z._])A16\.07\.050(?:\.\d{3})?(?![0-9A-Za-z._])/,
		badRe: /(?<![а-яёa-z])(?:герметиз[а-яё]*|фиссур[а-яё]*|профгигиен[а-яё]*|чистк[а-яё]*)/i,
		meaning: "профессиональное отбеливание зубов",
		hint: "для профгигиены/чистки используйте A16.07.051, для герметизации фиссур — A16.07.057",
	},
	{
		codeRe: /(?<![0-9A-Za-z._])A16\.07\.018(?:\.\d{3})?(?![0-9A-Za-z._])/,
		badRe: /(?<![а-яёa-z])(?:кюретаж[а-яё]*|пародонт[а-яё]*)/i,
		meaning: "ортодонтическое скрепление металлической проволокой",
		hint: "для закрытого кюретажа используйте A16.07.039",
	},
	{
		codeRe: /(?<![0-9A-Za-z._])A16\.07\.002\.001(?![0-9A-Za-z._])/,
		badRe: /(?<![а-яёa-z])(?:фотополимер[а-яё]*|светоотверждаем[а-яё]*|коффердам[а-яё]*)/i,
		meaning: "восстановление зуба пломбой с использованием стоматологических цементов",
		hint: "для фотополимеров используйте A16.07.002.010/.011/.012, для коффердама — CLINIC.COFFERDAM или A16.07.002",
	},
	{
		codeRe: /(?<![0-9A-Za-z._])A16\.07\.057(?:\.\d{3})?(?![0-9A-Za-z._])/,
		badRe: /(?<![а-яёa-z])(?:серебр[а-яё]*|sdf|диаминфторид[а-яё]*)/i,
		meaning: "запечатывание фиссуры зуба герметиком",
		hint: "для метода серебрения используйте A11.07.023",
	},
	{
		codeRe: /(?<![0-9A-Za-z._])A16\.07\.091(?:\.\d{3})?(?![0-9A-Za-z._])/,
		badRe: /(?<![а-яёa-z])(?:гидроксид[а-яё]*|ca\s*\(\s*oh\s*\)\s*2|лекарств[а-яё]*|временн[а-яё]*\s+пломбирован[а-яё]*)/i,
		meaning: "снятие временной пломбы",
		hint: "для временного пломбирования канала лекарством используйте A16.07.030.003 (не A16.07.091)",
	},
	{
		codeRe: /(?<![0-9A-Za-z._])A11\.07\.012(?:\.\d{3})?(?![0-9A-Za-z._])/,
		badRe: /(?<![а-яёa-z])(?:анестез[а-яё]*|артикаин[а-яё]*|профгигиен[а-яё]*|air-?flow)/i,
		meaning: "глубокое фторирование эмали зуба",
		hint: "для анестезии используйте B01.003.004.001/.002/.004/.005, для профгигиены — A16.07.051",
	},
	{
		codeRe: /(?<![0-9A-Za-z._])A06\.07\.004(?:\.\d{3})?(?![0-9A-Za-z._])/,
		badRe: /(?<![а-яёa-z])(?:клкт|3d|конусно-луч[а-яё]*)/i,
		meaning: "ортопантомография (ОПТГ)",
		hint: "для КЛКТ 3D используйте A06.07.013 (или A06.07.012 по показаниям), не ОПТГ A06.07.004",
	},
	{
		codeRe: /(?<![0-9A-Za-z._])A16\.07\.006(?:\.\d{3})?(?![0-9A-Za-z._])/,
		badRe: /(?<![а-яёa-z])(?:гигиен[а-яё]*|чистк[а-яё]*|периостотом[а-яё]*)/i,
		meaning: "протезирование зуба с использованием имплантата",
		hint: "для гигиены используйте A16.07.051, для периостотомии — A16.07.017",
	},
	{
		codeRe: /(?<![0-9A-Za-z._])A16\.07\.053(?:\.\d{3})?(?![0-9A-Za-z._])/,
		badRe: /(?<![а-яёa-z])(?:фторирован[а-яё]*)/i,
		meaning: "снятие несъемной ортопедической конструкции",
		hint: "для глубокого фторирования эмали используйте A11.07.012",
	},
];

const ORDER_804N_CODE_ANY_RE = /(?<![0-9A-Za-z._])[AB]\d{2}\.\d{2,3}\.\d{3}(?:\.\d{3})?(?![0-9A-Za-z._])/i;
const ORDER_804N_MIGRATION_RE = /\b(?:MIGRATION|LEGACY_804N_MAP|DEPRECATED_804N_MAP|OLD_TO_NEW_804N)\b|804N_LOCAL_CLINIC_CODE/;
const ORDER_804N_EXEMPT_PATH_RE =
	/(?:^|\/)(?:__tests__|tests|migrations|drizzle)(?:\/|$)|\.(?:test|spec|d)\.[cm]?[jt]sx?$/i;
const ORDER_804N_TITLE_PROP_RE =
	/^(?:title|name|nameRu|label|serviceName|procedureName|description|descriptionRu|patientTitle|medicalTitle|materialsDefault|category|messageRu|statutoryTitle804n|commercialTitle)$/i;

function getOrder804nObjectScope(node, sf) {
	let cur = node.parent;
	for (let d = 0; d < 6 && cur; d++) {
		if (ts.isObjectLiteralExpression(cur)) {
			const txt = cur.getText(sf);
			if (txt.length <= 1200) return { node: cur, text: txt, kind: "obj" };
			break;
		}
		if (ts.isPropertyAssignment(cur)) {
			const parentObj = cur.parent;
			if (ts.isObjectLiteralExpression(parentObj) && parentObj.getText(sf).length <= 1200) {
				return { node: parentObj, text: parentObj.getText(sf), kind: "obj" };
			}
			const txt = cur.getText(sf);
			if (txt.length <= 600) return { node: cur, text: txt, kind: "prop" };
		}
		if (ts.isCallExpression(cur) && cur.getText(sf).length <= 360) {
			return { node: cur, text: cur.getText(sf), kind: "call" };
		}
		if (ts.isIfStatement(cur)) {
			const thenTxt = cur.thenStatement.getText(sf);
			if (thenTxt.length <= 360) {
				return { node: cur, text: `${cur.expression.getText(sf)} ${thenTxt}`, kind: "if" };
			}
			break;
		}
		cur = cur.parent;
	}
	return null;
}

/**
 * Guard-Hardener Wave 9 (`order_804n_fake_subcode`, `order_804n_semantic_mismatch`):
 * Detects invented/non-existent Minzdrav Order 804n subcodes (Class A) and clear
 * code <-> title semantic mismatches inside the same object literal, call, or branch (Class B).
 * Exempts tests, comments, migration/drizzle folders, and explicit migration/local-code markers.
 */
export function scanOrder804nSemanticErrors(text, fileName = "file.ts") {
	const norm = String(fileName || "").replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/web/src/") || norm.startsWith("apps/api/src/") || norm.startsWith("packages/shared/src/")) ||
		!/\.(?:tsx?|jsx?|mjs)$/.test(norm) ||
		ORDER_804N_EXEMPT_PATH_RE.test(norm) ||
		!text ||
		!/[AB]\d{2}\.\d{2,3}\.\d{3}/i.test(text)
	) {
		return [];
	}
	const sf = parseSource(text, norm);
	const lines = text.split(/\r?\n/);
	const findings = [];
	const seen = new Set();

	const pushHit = (rule, node, sample, message) => {
		const ln = lineOf(sf, node.getStart(sf));
		const clean = String(sample).replace(/\s+/g, " ").trim().slice(0, 120);
		const dedupKey = `${rule}:${ln}:${clean.slice(0, 48)}`;
		if (seen.has(dedupKey)) return;
		seen.add(dedupKey);
		findings.push({ rule, file: norm, line: ln, text: clean, snippet: clean, message });
	};

	const checkLiteral = (node, literalText) => {
		if (!ORDER_804N_CODE_ANY_RE.test(literalText)) return;
		const ln = lineOf(sf, node.getStart(sf));
		const nearComments = lines.slice(Math.max(0, ln - 3), Math.min(lines.length, ln + 1)).join("\n");
		if (ORDER_804N_MIGRATION_RE.test(nearComments)) return;

		ORDER_804N_FAKE_SUBCODE_RE.lastIndex = 0;
		for (const m of literalText.matchAll(ORDER_804N_FAKE_SUBCODE_RE)) {
			const fakeCode = m[0];
			pushHit(
				"order_804n_fake_subcode",
				node,
				`${fakeCode}`,
				`Несуществующий/выдуманный подкод 804н \`${fakeCode}\`! Удали подкод или замени на реальный код Номенклатуры (например A16.07.030.001/.002/.003 с quantity, либо локальный код клиники с маркером 804N_LOCAL_CLINIC_CODE).`,
			);
		}

		for (const rule of ORDER_804N_SEMANTIC_RULES) {
			const cm = literalText.match(rule.codeRe);
			if (!cm) continue;

			if (rule.badRe.test(literalText)) {
				const htmlTagScoped = /<tr\b[\s\S]*?<\/tr>/i;
				const matchRow = htmlTagScoped.test(literalText)
					? literalText
							.match(/<tr\b[\s\S]*?<\/tr>/gi)
							?.find((row) => rule.codeRe.test(row) && rule.badRe.test(row))
					: literalText;
				if (!matchRow) continue;
				const bm = matchRow.match(rule.badRe);
				pushHit(
					"order_804n_semantic_mismatch",
					node,
					`${cm[0]} <-> ${bm?.[0] ?? ""}`,
					`Перекос кода 804н \`${cm[0]}\` (${rule.meaning}) с описанием «${bm?.[0] ?? ""}»! ${rule.hint}.`,
				);
				continue;
			}

			if (
				node.parent &&
				ts.isArrayLiteralExpression(node.parent) &&
				node.parent.parent &&
				ts.isPropertyAssignment(node.parent.parent) &&
				/(?:Prefixes|Alternatives|Codes|Whitelist|Allowlist)/i.test(node.parent.parent.name.getText(sf))
			) {
				continue;
			}

			const scope = getOrder804nObjectScope(node, sf);
			if (!scope || ORDER_804N_MIGRATION_RE.test(scope.text)) continue;

			let semanticText = scope.text.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
			if (scope.kind === "obj" && ts.isObjectLiteralExpression(scope.node)) {
				const propParts = [];
				for (const prop of scope.node.properties) {
					if (!ts.isPropertyAssignment(prop)) continue;
					const pname = prop.name.getText(sf).replace(/^["']|["']$/g, "");
					if (ORDER_804N_TITLE_PROP_RE.test(pname)) {
						propParts.push(prop.initializer.getText(sf));
					}
				}
				if (propParts.length === 0) continue;
				semanticText = propParts.join(" ");
			}

			if (rule.badRe.test(semanticText)) {
				const bm = semanticText.match(rule.badRe);
				pushHit(
					"order_804n_semantic_mismatch",
					node,
					`${cm[0]} <-> ${bm?.[0] ?? ""}`,
					`Перекос кода 804н \`${cm[0]}\` (${rule.meaning}) с контекстом «${bm?.[0] ?? ""}»! ${rule.hint}.`,
				);
			}
		}
	};

	const handleCodePrefixCheck = (node) => {
		if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
		if (node.expression.name.text !== "startsWith" || node.arguments.length !== 1) return;
		const argText = stringLiteralText(node.arguments[0]);
		if (!argText || !ORDER_804N_CODE_ANY_RE.test(argText)) return;
		const ln = lineOf(sf, node.getStart(sf));
		const nearComments = lines.slice(Math.max(0, ln - 3), Math.min(lines.length, ln + 1)).join("\n");
		if (ORDER_804N_MIGRATION_RE.test(nearComments)) return;
		// Class A fake subcodes are already caught by checkLiteral on the string literal argument;
		// only emit here for semantic branch mismatches in if / variable / return conditions.
		const condRoot = (() => {
			let cur = node.parent;
			for (let d = 0; d < 8 && cur; d++) {
				if (ts.isIfStatement(cur)) return cur.expression.getText(sf);
				if (ts.isVariableDeclaration(cur)) return cur.name.getText(sf);
				if (ts.isReturnStatement(cur)) return cur.expression?.getText(sf) ?? "";
				cur = cur.parent;
			}
			return "";
		})();
		if (!condRoot || ORDER_804N_MIGRATION_RE.test(condRoot)) return;
		for (const rule of ORDER_804N_SEMANTIC_RULES) {
			const cm = argText.match(rule.codeRe);
			if (!cm) continue;
			if (rule.badRe.test(condRoot)) {
				const bm = condRoot.match(rule.badRe);
				pushHit(
					"order_804n_semantic_mismatch",
					node,
					`startsWith("${cm[0]}") <-> ${bm?.[0] ?? ""}`,
					`Перекос кода 804н \`${cm[0]}\` (${rule.meaning}) в ветке \`startsWith(...)\` с контекстом «${bm?.[0] ?? ""}»! ${rule.hint}.`,
				);
			}
		}
	};

	walk(sf, (node) => {
		if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
			checkLiteral(node, node.text);
		} else if (ts.isTemplateExpression(node)) {
			checkLiteral(node, node.getText(sf));
		} else if (ts.isCallExpression(node)) {
			handleCodePrefixCheck(node);
		}
	});
	return findings;
}

export const SUPPORTED_CLINIC_TZ_FORMAT_PATTERNS = new Set([
	"YYYY-MM-DD",
	"DD.MM.YYYY",
	"HH:mm",
	"HH:mm:ss",
	"DD.MM.YYYY HH:mm",
	"YYYY-MM-DD HH:mm",
	"ISO_LOCAL",
]);

/**
 * Guard-Hardener V17 (`unsupported_clinic_tz_format`):
 * Catches literal 3rd arguments passed to `formatInClinicTz(instant, tz, pattern)` that are NOT
 * in `ClinicDateFormatPattern` (`packages/shared/src/time/clinicTime.ts`), because the switch has
 * no `default:` branch and silently returns `undefined` (precedent: `"DD.MM HH:mm"` -> `"Начат undefined"`).
 */
export function scanUnsupportedClinicTzFormat(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!content ||
		!/\.(?:tsx?|jsx?|mts|cts|mjs|cjs)$/.test(norm) ||
		isTestFile(norm) ||
		norm.endsWith("packages/shared/src/time/clinicTime.ts") ||
		!content.includes("formatInClinicTz")
	) {
		return [];
	}
	const sf = parseSource(content, norm);
	const findings = [];
	const unwrapFormatArg = (node) => {
		let cur = node;
		while (
			cur &&
			(ts.isParenthesizedExpression(cur) ||
				ts.isAsExpression(cur) ||
				ts.isTypeAssertionExpression(cur) ||
				(typeof ts.isSatisfiesExpression === "function" && ts.isSatisfiesExpression(cur)))
		) {
			cur = cur.expression;
		}
		return cur;
	};
	walk(sf, (node) => {
		if (!ts.isCallExpression(node) || node.arguments.length < 3) return;
		const callee = node.expression;
		const isDirect = ts.isIdentifier(callee) && callee.text === "formatInClinicTz";
		const isMember = ts.isPropertyAccessExpression(callee) && callee.name.text === "formatInClinicTz";
		if (!isDirect && !isMember) return;
		const arg2 = unwrapFormatArg(node.arguments[2]);
		if (!arg2 || !(ts.isStringLiteralLike(arg2) || ts.isNoSubstitutionTemplateLiteral(arg2))) return;
		if (SUPPORTED_CLINIC_TZ_FORMAT_PATTERNS.has(arg2.text)) return;
		findings.push({
			rule: "unsupported_clinic_tz_format",
			file: norm,
			line: lineOf(sf, arg2.getStart(sf)),
			snippet: snippet(sf, node),
			message:
				`Неподдерживаемый шаблон формата "${arg2.text}" в \`formatInClinicTz(...)\` — \`clinicTime.ts\` не имеет \`default:\` ветки и молча вернёт \`undefined\`! ` +
				`Используй один из ${[...SUPPORTED_CLINIC_TZ_FORMAT_PATTERNS].map((p) => `"${p}"`).join(", ")} либо собирай строку через \`getClinicWallClockParts\`.`,
		});
	});
	return findings;
}

export function readText(file) {
	return readFileSync(file, "utf8");
}
