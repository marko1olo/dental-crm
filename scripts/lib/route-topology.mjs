/**
 * route-topology.mjs — топология «маршрут сервера ↔ вызывающий его код клиента».
 *
 * ЗАЧЕМ ОТДЕЛЬНЫЙ МОДУЛЬ. Перечислять маршруты и вызовы приходится уже третьему
 * гейту, и каждый раз это делается своим разбором. Разъехавшиеся копии разбора —
 * известный способ получить проверку, которая на одном наборе краснеет, а на
 * другом молчит: `apps/api/src/tests/webCallsExistingRoutes.test.ts` держит один
 * разбор, `scripts/check-guarded-route-headers.mjs` — второй, и они уже видят
 * РАЗНОЕ. Здесь лежит третий и он единственный, кто разбирает обе стороны
 * компилятором.
 *
 * ЧТО ЗДЕСЬ РАЗБИРАЕТСЯ КОМПИЛЯТОРОМ, А НЕ РЕГУЛЯРНЫМ ВЫРАЖЕНИЕМ, И ПОЧЕМУ ЭТО
 * НЕ ВКУСОВЩИНА. Оба существующих разбора измеренно теряют живой код:
 *
 *  1. `check-guarded-route-headers.mjs` ищет регистрации выражением
 *     `app\.(get|post|put|patch|delete)\s*\(`. Получатель прибит к имени `app`,
 *     поэтому две ЖИВЫЕ регистрации в дерево не попадают:
 *     `wsApp.get("/api/ws/schedule", …)` (routes/websocket.ts:96) и
 *     `webhookScope.post("/api/whatsapp/webhook", …)` (routes/whatsapp.ts:334).
 *  2. `webCallsExistingRoutes.test.ts` разбирает СЕРВЕР компилятором (и в своём
 *     докстринге объясняет, почему свой лексер там провалился дважды), но
 *     держит закрытый список получателей `{app, fastify, server, instance}` —
 *     те же две регистрации вне набора, — а КЛИЕНТА разбирает своим посимвольным
 *     лексером и сам называет цену: один потерянный адрес из двухсот и три файла,
 *     на которых разбор доходит до конца с незакрытой кавычкой.
 *
 * Для проверки «маршрут есть, а звать его некому» потеря живой регистрации не
 * страшна (маршрут просто не проверяется), но потеря вызова — страшна прямо:
 * невидимый вызов превращает работающий маршрут в «мёртвый», и гейт отправляет
 * человека удалять живой код. Поэтому обе стороны разбираются `typescript`.
 *
 * ЧЕГО ЭТОТ МОДУЛЬ НЕ УМЕЕТ — названо здесь, а не спрятано:
 *  - `app.route({ method, url })`, `app.all`, регистрация массивом методов и
 *    регистрация через помощника, получившего экземпляр параметром, в набор
 *    маршрутов не попадают. В дереве таких нет (проверено поиском), появятся —
 *    маршрут окажется вне набора и в отчёт не попадёт вовсе.
 *  - Адрес запроса, собранный вне вызова (`fetch(url)`, где `url` пришёл
 *    аргументом), разобрать нельзя. Такие вызовы возвращаются отдельным списком
 *    `unresolved` и ОБЯЗАНЫ быть напечатаны: молча посчитать их отсутствующими
 *    значит объявить живой маршрут мёртвым.
 *
 * Только чтение. Ни одна функция здесь ничего не пишет и не запускает.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const repositoryRoot = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"..",
	"..",
);

export const apiSourceRoot = path.join(repositoryRoot, "apps", "api", "src");
export const webSourceRoot = path.join(repositoryRoot, "apps", "web", "src");
export const electronRoot = path.join(repositoryRoot, "electron");
export const androidRoot = path.join(repositoryRoot, "android");
export const cloudRelaySourceRoot = path.join(repositoryRoot, "apps", "cloud-relay", "src");
export const binRoot = path.join(repositoryRoot, "bin");
export const n8nNodesRoot = path.join(repositoryRoot, "packages", "n8n-nodes-dente", "nodes");
export const apiRoutesRoot = path.join(apiSourceRoot, "routes");
export const apiServerFile = path.join(apiSourceRoot, "server.ts");

const URL_WRAPPER_NAMES = new Set([
	"resolveApiUrl",
	"apiPath",
	"buildUrl",
	"resolveTargetUrl",
]);

const HTTP_FETCH_CALLEES = new Set(["fetch", "fetchImpl", "fetchFn"]);

const VALID_HTTP_METHODS = new Set([
	"GET",
	"POST",
	"PUT",
	"PATCH",
	"DELETE",
	"HEAD",
	"OPTIONS",
]);

/** Глаголы, которыми Fastify регистрирует маршрут. */
const ROUTE_METHODS = new Set([
	"get",
	"post",
	"put",
	"patch",
	"delete",
	"head",
	"options",
]);

/** Типизированные фабрики из `apps/api/src/core/routeFactories.ts`. */
const ROUTE_FACTORY_DEFAULT_METHOD = new Map([
	["defineTenantQuery", "GET"],
	["defineTenantMutation", null],
	["defineStreamRoute", null],
	["definePublicRoute", null],
	["defineWebhookRoute", null],
]);

/**
 * Получатели, которых заведомо НЕ надо считать экземпляром Fastify.
 *
 * Список запретный, а не разрешительный, и это осознанно. Разрешительный список
 * уже стоит в двух существующих разборах и оба раза пропустил живой маршрут
 * (`wsApp`, `webhookScope`). Ложное срабатывание разрешительного списка тихое —
 * маршрут просто исчезает; ложное срабатывание запретного громкое — в отчёте
 * появляется лишний «маршрут», и его видно. Плюс отсечка по форме вызова:
 * регистрация маршрута — это минимум два аргумента (путь и обработчик), а
 * `map.get("/x")` — один.
 */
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
]);

function relative(filePath) {
	return path.relative(repositoryRoot, filePath).replaceAll("\\", "/");
}

/** Рекурсивный обход исходников. Сборка и зависимости не читаются. */
export function sourceFiles(directory, extensions, { excludeDirPaths = [] } = {}) {
	if (!existsSync(directory)) return [];
	const normalizedExcludes = excludeDirPaths.map((p) => path.resolve(p));
	const collected = [];
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const full = path.join(directory, entry.name);
		if (entry.isDirectory()) {
			if (
				entry.name === "node_modules" ||
				entry.name === "dist" ||
				entry.name === "build" ||
				entry.name === ".gradle"
			) {
				continue;
			}
			const resolvedFull = path.resolve(full);
			if (normalizedExcludes.some((ex) => resolvedFull === ex)) continue;
			collected.push(...sourceFiles(full, extensions, { excludeDirPaths }));
			continue;
		}
		if (!entry.isFile()) continue;
		if (extensions.some((extension) => entry.name.endsWith(extension)))
			collected.push(full);
	}
	return collected;
}

/**
 * Извлечение `/api/...` ссылок из не-JS файлов (Android Java/Kotlin/XML/JSON).
 * Игнорирует однострочные и блочные комментарии.
 */
export function extractNonJsApiReferences(
	file,
	source,
	{ fromTest = false, label = file } = {},
) {
	const references = [];
	if (!source.includes("/api/")) return { calls: [], references, unresolved: [] };
	const stripped = source.replace(
		/(?:"(?:\\.|[^"\\\n\r])*"|'(?:\\.|[^'\\\n\r])*')|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
		(match) => {
			if (match.startsWith('"') || match.startsWith("'")) return match;
			return match.replace(/[^\n]/g, " ");
		},
	);
	const lines = stripped.split("\n");
	const pattern = /["']([^"'\n\r]*\/api\/[^"'\s<>]*)["']/g;
	for (let idx = 0; idx < lines.length; idx += 1) {
		const lineText = lines[idx] ?? "";
		if (!lineText.includes("/api/")) continue;
		pattern.lastIndex = 0;
		let match = pattern.exec(lineText);
		while (match) {
			const raw = match[1];
			const found = apiPathInside(raw);
			if (found !== null) {
				references.push({
					file: label,
					line: idx + 1,
					fromTest,
					path: normalizeRoutePath(found),
				});
			}
			match = pattern.exec(lineText);
		}
	}
	return { calls: [], references, unresolved: [] };
}

function parseSource(file, source) {
	const kind = file.endsWith(".tsx")
		? ts.ScriptKind.TSX
		: file.endsWith(".ts")
			? ts.ScriptKind.TS
			: ts.ScriptKind.JS;
	return ts.createSourceFile(
		file,
		source,
		ts.ScriptTarget.Latest,
		/* setParentNodes */ false,
		kind,
	);
}

function lineOf(parsed, node) {
	return parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1;
}

function unwrapTypeExpr(node) {
	let cur = node;
	while (
		cur &&
		(ts.isParenthesizedExpression(cur) ||
			ts.isAsExpression(cur) ||
			ts.isTypeAssertionExpression(cur) ||
			ts.isSatisfiesExpression(cur) ||
			ts.isNonNullExpression(cur))
	) {
		cur = cur.expression;
	}
	return cur;
}

function combineCandidateLists(leftList, rightList, maxItems = 16) {
	const out = [];
	const seen = new Set();
	for (const l of leftList) {
		for (const r of rightList) {
			const combined = `${l}${r}`;
			if (!seen.has(combined)) {
				seen.add(combined);
				out.push(combined);
				if (out.length >= maxItems) return out;
			}
		}
	}
	return out;
}

function uniqueStrings(items) {
	const out = [];
	const seen = new Set();
	for (const item of items) {
		if (!seen.has(item)) {
			seen.add(item);
			out.push(item);
		}
	}
	return out;
}

/**
 * Resolves all candidate string values for an AST expression using scoped variables
 * and optional same-file URL helper functions.
 */
function resolveExprCandidates(node, resolve, localUrlFns = null, depth = 0) {
	if (node === undefined || depth > 8) return [];
	const cur = unwrapTypeExpr(node);
	if (cur === undefined) return [];

	if (ts.isStringLiteralLike(cur)) return [cur.text];

	if (ts.isIdentifier(cur)) {
		const bound = resolve?.get(cur.text);
		if (!bound) return [];
		return Array.isArray(bound) ? bound : [bound];
	}

	if (ts.isArrayLiteralExpression(cur)) {
		const collected = [];
		for (const el of cur.elements) {
			collected.push(...resolveExprCandidates(el, resolve, localUrlFns, depth + 1));
		}
		return uniqueStrings(collected);
	}

	if (ts.isTemplateExpression(cur)) {
		let acc = [cur.head.text];
		for (const span of cur.templateSpans) {
			const spanCands = resolveExprCandidates(
				span.expression,
				resolve,
				localUrlFns,
				depth + 1,
			);
			const shouldSubstitute =
				spanCands.length > 0 &&
				spanCands.every(
					(c) =>
						c.length > 0 &&
						!c.startsWith("?") &&
						!c.startsWith("#") &&
						(!c.includes("${}") || c.includes("/api")),
				);
			const segs = shouldSubstitute ? spanCands : ["${}"];
			acc = combineCandidateLists(
				acc,
				segs.map((s) => `${s}${span.literal.text}`),
			);
		}
		return acc;
	}

	if (
		ts.isBinaryExpression(cur) &&
		cur.operatorToken.kind === ts.SyntaxKind.PlusToken
	) {
		const left = resolveExprCandidates(cur.left, resolve, localUrlFns, depth + 1);
		const right = resolveExprCandidates(cur.right, resolve, localUrlFns, depth + 1);
		if (left.length === 0 && right.length === 0) return [];
		return combineCandidateLists(
			left.length > 0 ? left : ["${}"],
			right.length > 0 ? right : ["${}"],
		);
	}

	if (
		ts.isBinaryExpression(cur) &&
		(cur.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
			cur.operatorToken.kind === ts.SyntaxKind.BarBarToken)
	) {
		const right = resolveExprCandidates(cur.right, resolve, localUrlFns, depth + 1);
		const left = resolveExprCandidates(cur.left, resolve, localUrlFns, depth + 1);
		if (left.length > 0 && right.length > 0) {
			const bothApi =
				left.some((c) => c.includes("/api")) &&
				right.some((c) => c.includes("/api"));
			return bothApi ? uniqueStrings([...left, ...right]) : left;
		}
		return right.length > 0 ? right : left;
	}

	if (ts.isConditionalExpression(cur)) {
		const whenTrue = resolveExprCandidates(
			cur.whenTrue,
			resolve,
			localUrlFns,
			depth + 1,
		);
		const whenFalse = resolveExprCandidates(
			cur.whenFalse,
			resolve,
			localUrlFns,
			depth + 1,
		);
		return uniqueStrings([...whenTrue, ...whenFalse]);
	}

	if (
		ts.isNewExpression(cur) &&
		ts.isIdentifier(cur.expression) &&
		cur.expression.text === "URL" &&
		cur.arguments &&
		cur.arguments.length > 0
	) {
		return resolveExprCandidates(cur.arguments[0], resolve, localUrlFns, depth + 1);
	}

	if (ts.isCallExpression(cur)) {
		const name = calleeName(cur.expression);
		if (name !== null && URL_WRAPPER_NAMES.has(name) && cur.arguments.length > 0) {
			return resolveExprCandidates(cur.arguments[0], resolve, localUrlFns, depth + 1);
		}
		if (name === "String" && cur.arguments.length > 0) {
			return resolveExprCandidates(cur.arguments[0], resolve, localUrlFns, depth + 1);
		}
		if (
			ts.isPropertyAccessExpression(cur.expression) &&
			cur.expression.name.text === "toString" &&
			cur.arguments.length === 0
		) {
			const target = resolveExprCandidates(
				cur.expression.expression,
				resolve,
				localUrlFns,
				depth + 1,
			);
			if (target.length > 0) return target;
		}
		if ((name === "useMemo" || name === "useCallback") && cur.arguments.length > 0) {
			const cb = unwrapTypeExpr(cur.arguments[0]);
			if (cb && (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb))) {
				const innerConsts = [];
				const innerReturns = [];
				if (ts.isBlock(cb.body)) {
					const scanMemo = (n) => {
						if (
							n !== cb.body &&
							(ts.isArrowFunction(n) ||
								ts.isFunctionExpression(n) ||
								ts.isFunctionDeclaration(n))
						) {
							return;
						}
						if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
							innerConsts.push([n.name.text, n.initializer]);
						}
						if (ts.isReturnStatement(n) && n.expression) {
							innerReturns.push(n.expression);
						}
						ts.forEachChild(n, scanMemo);
					};
					scanMemo(cb.body);
				} else if (cb.body) {
					innerReturns.push(cb.body);
				}
				const memoScope = new Map(resolve ?? []);
				for (const [k, initExpr] of innerConsts) {
					const val = resolveExprCandidates(initExpr, memoScope, localUrlFns, depth + 1);
					if (val.length > 0) memoScope.set(k, val);
				}
				const memoCollected = [];
				for (const ret of innerReturns) {
					memoCollected.push(
						...resolveExprCandidates(ret, memoScope, localUrlFns, depth + 1),
					);
				}
				if (memoCollected.length > 0) return uniqueStrings(memoCollected);
			}
		}
		if (name !== null && localUrlFns?.has(name)) {
			const helper = localUrlFns.get(name);
			const callScope = new Map([
				...(helper.fileConstants ?? []),
				...(resolve ?? []),
			]);
			helper.params.forEach((paramName, idx) => {
				if (!paramName) return;
				const argNode = cur.arguments[idx];
				if (argNode !== undefined) {
					const argCands = resolveExprCandidates(argNode, resolve, localUrlFns, depth + 1);
					if (argCands.length > 0) {
						callScope.set(paramName, argCands);
					} else {
						callScope.delete(paramName);
					}
				}
			});
			if (helper.localConsts) {
				for (const [varName, initExpr] of helper.localConsts) {
					const val = resolveExprCandidates(initExpr, callScope, localUrlFns, depth + 1);
					if (val.length > 0) callScope.set(varName, val);
				}
			}
			const collected = [];
			for (const retExpr of helper.returnExprs) {
				collected.push(...resolveExprCandidates(retExpr, callScope, localUrlFns, depth + 1));
			}
			return uniqueStrings(collected);
		}
	}

	return [];
}

function resolveUrlArgCandidates(node, resolve, localUrlFns) {
	const direct = resolveExprCandidates(node, resolve, localUrlFns);
	if (direct.length > 0) return direct;
	const cur = unwrapTypeExpr(node);
	if (!cur || (!ts.isArrowFunction(cur) && !ts.isFunctionExpression(cur))) return [];
	const fnScope = new Map(resolve ?? []);
	for (const p of cur.parameters) {
		if (ts.isIdentifier(p.name)) fnScope.delete(p.name.text);
	}
	const innerReturns = [];
	if (ts.isBlock(cur.body)) {
		const scan = (n) => {
			if (
				n !== cur.body &&
				(ts.isArrowFunction(n) ||
					ts.isFunctionExpression(n) ||
					ts.isFunctionDeclaration(n))
			) {
				return;
			}
			if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
				const v = resolveExprCandidates(n.initializer, fnScope, localUrlFns);
				if (v.length > 0) fnScope.set(n.name.text, v);
			}
			if (ts.isReturnStatement(n) && n.expression) {
				innerReturns.push(n.expression);
			}
			ts.forEachChild(n, scan);
		};
		scan(cur.body);
	} else if (cur.body) {
		innerReturns.push(cur.body);
	}
	const out = [];
	for (const ret of innerReturns) {
		out.push(...resolveExprCandidates(ret, fnScope, localUrlFns));
	}
	return uniqueStrings(out);
}

/**
 * Текст строкового или шаблонного литерала. Подстановка отдаётся как `${}`:
 * что именно внутри неё, для сведения адресов не значит ничего, а вид `${}`
 * `normalizeRoutePath` превращает в `:param`.
 *
 * `null` означает «утверждать нечего»: выражение не литерал.
 */
function literalText(node, resolve) {
	if (node === undefined) return null;
	const candidates = resolveExprCandidates(node, resolve);
	return candidates.length > 0 ? candidates[0] : null;
}

/**
 * Приведение адреса к сравнимому виду. Форма `:param` выбрана та же, что в
 * `apps/api/src/tests/webCallsExistingRoutes.test.ts`, чтобы отчёты двух гейтов
 * читались как один язык.
 *
 * Хвост, приклеенный подстановкой без косой черты, отрезается: в коде живёт
 * `/api/communications/outbox${query}`, где в переменной уже лежит «?…», и без
 * отрезания сегмент «outbox:param» не сведётся с «outbox» ни с чем.
 */
export function normalizeRoutePath(raw) {
	const withoutQuery = (raw.split("?")[0] ?? "").split("#")[0] ?? "";
	const collapsed = withoutQuery.replace(/(^|[^:])\/{2,}/g, "$1/");
	const withParams = collapsed
		.replace(/\$\{\}/g, ":param")
		.replace(/\$\{[^}]*\}/g, ":param")
		.replace(
			/:[A-Za-z_][A-Za-z0-9_]*(?:\|:[A-Za-z_][A-Za-z0-9_]*)*/g,
			":param",
		)
		.replace(/\/+$/, "");
	const segments = withParams.split("/");
	const glued = segments.findIndex(
		(segment) => segment.includes(":param") && segment !== ":param",
	);
	if (glued === -1) return withParams;
	const head = segments.slice(0, glued);
	const truncated = segments[glued]?.replace(/:param.*$/, "") ?? "";
	const joined = [...head, truncated].filter(Boolean).join("/");
	return `/${joined}`;
}

/** Ключ маршрута: Fastify маршрутизирует по паре метод+путь, а не по пути. */
export function routeKey(method, routePath) {
	return `${method} ${routePath}`;
}

/**
 * Сведение двух нормализованных адресов посегментно. `:param` с любой стороны
 * принимает любой сегмент; число сегментов обязано совпадать.
 */
export function pathsMatch(left, right) {
	if (left === right) return true;
	const leftSegments = left.split("/");
	const rightSegments = right.split("/");
	if (leftSegments.length !== rightSegments.length) return false;
	return leftSegments.every(
		(segment, index) =>
			segment === rightSegments[index] ||
			segment === ":param" ||
			rightSegments[index] === ":param",
	);
}

/**
 * Насколько точно адрес вызова сел на маршрут. Нужно, чтобы вызов приписывался
 * САМОМУ подходящему маршруту: иначе `/api/patients/:param` сядет на литеральный
 * `/api/patients/duplicates` (подстановка формально совпадает с любым словом) и
 * оба маршрута получат неверный список вызывающих.
 *
 * ПОЧЕМУ НЕ ПРОСТО «СКОЛЬКО СЕГМЕНТОВ СОВПАЛО», как было в первой редакции. На
 * подсчёте одних совпадений оценки СРАВНИВАЮТСЯ ВНИЧЬЮ, и это измерено на живом
 * дереве: упоминание `/api/settings/staff/:param` даёт по 4 совпавших сегмента и
 * маршруту `/api/settings/staff/:param`, и маршруту
 * `/api/settings/staff/commissions`, — после чего упоминание приписывалось обоим,
 * и `GET /api/settings/staff/commissions` выглядел вызываемым, хотя его не зовёт
 * никто. Ничья в пользу неверного кандидата ПРЯЧЕТ находку, а спрятанная находка
 * и есть то, ради чего гейт написан.
 *
 * Поэтому за мост через подстановку начисляется штраф: совпадение «подстановка
 * против литерала» слабее совпадения двух литералов и слабее совпадения двух
 * подстановок.
 */
export function matchPrecision(routePath, callPath) {
	const routeSegments = routePath.split("/");
	const callSegments = callPath.split("/");
	let score = 0;
	for (let index = 0; index < routeSegments.length; index += 1) {
		const routeSegment = routeSegments[index];
		const callSegment = callSegments[index];
		if (routeSegment === callSegment) {
			score += 1;
			continue;
		}
		/* Сведено только подстановкой — это догадка, а не совпадение. */
		if (routeSegment === ":param" || callSegment === ":param") score -= 1;
	}
	return score;
}

// ─── Сторона сервера ─────────────────────────────────────────────────────────

/**
 * Префиксы плагинов: `app.register(inventoryRoutes, { prefix: "/api/inventory" })`
 * и их дочерние суб-плагины / реэкспорты barrel-файлов.
 *
 * Возвращает `Map<absFile, string[]>`, чтобы файл, зарегистрированный под несколькими
 * префиксами (например `/api/public/booking` и `/api/public-booking`), не терял ни один.
 * Распространение идёт строго по TS AST:
 *  - реэкспорты `export { name } from "./..."` / `export * from "./..."`
 *  - вызовы `appParam.register(subPlugin, { prefix? })`
 *  - прямые вызовы `registerSubRoutes(appParam, ...)` только когда первый аргумент —
 *    параметр Fastify текущего плагина.
 */
function resolveTsModuleTarget(fromFile, specifier) {
	if (!specifier.startsWith(".")) return null;
	const base = path.resolve(path.dirname(fromFile), specifier);
	const candidates = [
		base.replace(/\.js$/, ".ts"),
		`${base}.ts`,
		path.join(base, "index.ts"),
	];
	return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function collectModuleImportsAndExports(file, parsed, resolveTarget = resolveTsModuleTarget) {
	const importedByName = new Map();
	const reexportByName = new Map();
	const reexportAll = [];
	const localExportTarget = new Map();
	let defaultExportTarget = null;

	ts.forEachChild(parsed, (node) => {
		if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
			const target = resolveTarget(file, node.moduleSpecifier.text);
			if (!target) return;
			const clause = node.importClause;
			if (clause?.isTypeOnly) return;
			if (clause?.name) {
				importedByName.set(clause.name.text, { file: target, origName: "default" });
			}
			if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
				for (const el of clause.namedBindings.elements) {
					if (el.isTypeOnly) continue;
					const origName = el.propertyName ? el.propertyName.text : el.name.text;
					importedByName.set(el.name.text, { file: target, origName });
				}
			}
		} else if (ts.isExportDeclaration(node) && !node.isTypeOnly) {
			if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
				const target = resolveTarget(file, node.moduleSpecifier.text);
				if (!target) return;
				if (!node.exportClause) {
					reexportAll.push(target);
				} else if (ts.isNamedExports(node.exportClause)) {
					for (const el of node.exportClause.elements) {
						if (el.isTypeOnly) continue;
						const origName = el.propertyName ? el.propertyName.text : el.name.text;
						reexportByName.set(el.name.text, { file: target, origName });
					}
				}
			} else if (node.exportClause && ts.isNamedExports(node.exportClause)) {
				for (const el of node.exportClause.elements) {
					if (el.isTypeOnly) continue;
					const localName = el.propertyName ? el.propertyName.text : el.name.text;
					const imp = importedByName.get(localName);
					if (imp) localExportTarget.set(el.name.text, imp);
				}
			}
		} else if (ts.isExportAssignment(node) && !node.isExportEquals) {
			const expr = unwrapTypeExpr(node.expression);
			if (expr && ts.isIdentifier(expr) && importedByName.has(expr.text)) {
				defaultExportTarget = importedByName.get(expr.text);
			}
		}
	});

	return {
		importedByName,
		reexportByName,
		reexportAll,
		localExportTarget,
		defaultExportTarget,
	};
}

function readRegisterPrefixOption(optionsNode) {
	if (optionsNode === undefined || !ts.isObjectLiteralExpression(optionsNode)) return null;
	for (const property of optionsNode.properties) {
		if (!ts.isPropertyAssignment(property)) continue;
		const key =
			ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)
				? property.name.text
				: null;
		if (key !== "prefix") continue;
		const val = literalText(property.initializer);
		if (val !== null && val !== "") return val;
	}
	return null;
}

function findLocalPluginDefInfo(parsed, localName) {
	let matched = null;
	ts.forEachChild(parsed, (node) => {
		if (matched) return;
		if (ts.isFunctionDeclaration(node) && node.name?.text === localName && node.body) {
			matched = { fnNode: node, localName };
		} else if (ts.isVariableStatement(node)) {
			for (const decl of node.declarationList.declarations) {
				if (ts.isIdentifier(decl.name) && decl.name.text === localName && decl.initializer) {
					const init = unwrapTypeExpr(decl.initializer);
					if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
						matched = { fnNode: init, localName };
						return;
					}
				}
			}
		}
	});
	return matched;
}

function findExportedPluginDefInfo(parsed, exportName) {
	let matched = null;
	const isDef = exportName === "default";
	ts.forEachChild(parsed, (node) => {
		if (matched) return;
		if (ts.isFunctionDeclaration(node) && node.body) {
			const isExp = hasMod(node, ts.SyntaxKind.ExportKeyword);
			const nodeIsDef = hasMod(node, ts.SyntaxKind.DefaultKeyword);
			if ((isDef && nodeIsDef) || (!isDef && isExp && node.name?.text === exportName)) {
				matched = { fnNode: node, localName: node.name?.text ?? "default" };
			}
		} else if (ts.isVariableStatement(node) && hasMod(node, ts.SyntaxKind.ExportKeyword) && !isDef) {
			for (const decl of node.declarationList.declarations) {
				if (ts.isIdentifier(decl.name) && decl.name.text === exportName && decl.initializer) {
					const init = unwrapTypeExpr(decl.initializer);
					if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
						matched = { fnNode: init, localName: decl.name.text };
						return;
					}
				}
			}
		} else if (ts.isExportDeclaration(node) && !node.isTypeOnly && !node.moduleSpecifier && node.exportClause && ts.isNamedExports(node.exportClause) && !isDef) {
			for (const el of node.exportClause.elements) {
				if (el.isTypeOnly) continue;
				if (el.name.text !== exportName) continue;
				const localName = el.propertyName ? el.propertyName.text : el.name.text;
				const localInfo = findLocalPluginDefInfo(parsed, localName);
				if (localInfo) {
					matched = localInfo;
					return;
				}
			}
		} else if (ts.isExportAssignment(node) && !node.isExportEquals && isDef) {
			const expr = unwrapTypeExpr(node.expression);
			if (expr && (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr))) {
				matched = { fnNode: expr, localName: "default" };
			} else if (expr && ts.isIdentifier(expr)) {
				matched = findLocalPluginDefInfo(parsed, expr.text);
			}
		}
	});
	return matched;
}

function appendUniquePrefix(map, key, prefix) {
	let list = map.get(key);
	if (!list) {
		list = [];
		map.set(key, list);
	}
	if (!list.includes(prefix)) list.push(prefix);
}

export function propagatePluginPrefixesByExport(roots, { readFile = (f) => readFileSync(f, "utf8"), fileExists = existsSync, resolveTarget = resolveTsModuleTarget } = {}) {
	const parsedCache = new Map();
	const metaCache = new Map();
	const prefixesByFile = new Map();
	const prefixesByExport = new Map();
	const visited = new Set();
	const queue = [];

	const getParsed = (file) => {
		if (!parsedCache.has(file)) {
			parsedCache.set(file, parseSource(file, readFile(file)));
		}
		return parsedCache.get(file);
	};
	const getMeta = (file) => {
		if (!metaCache.has(file)) {
			metaCache.set(file, collectModuleImportsAndExports(file, getParsed(file), resolveTarget));
		}
		return metaCache.get(file);
	};

	const recordExportPrefix = (normFile, exportKey, prefix) => {
		if (!exportKey) return;
		let exportMap = prefixesByExport.get(normFile);
		if (!exportMap) {
			exportMap = new Map();
			prefixesByExport.set(normFile, exportMap);
		}
		appendUniquePrefix(exportMap, exportKey, prefix);
	};

	const enqueue = (file, exportName, prefix, isLocal = false) => {
		if (!fileExists(file)) return;
		const normFile = path.resolve(file);
		const visitKey = `${normFile}\0${isLocal ? "L" : "E"}\0${exportName ?? "*"}\0${prefix}`;
		if (visited.has(visitKey)) return;
		visited.add(visitKey);
		appendUniquePrefix(prefixesByFile, normFile, prefix);
		recordExportPrefix(normFile, exportName, prefix);
		queue.push({ file: normFile, exportName, prefix, isLocal });
	};

	for (const root of roots) {
		enqueue(root.file, root.exportName ?? "default", root.prefix, false);
	}

	const isWithinRoutes = (absFile) => {
		const rel = path.relative(apiRoutesRoot, absFile);
		return !rel.startsWith("..") && !path.isAbsolute(rel);
	};

	for (let head = 0; head < queue.length; head += 1) {
		const { file, exportName, prefix, isLocal } = queue[head];
		if (!isWithinRoutes(file) && fileExists(apiRoutesRoot)) continue;
		const parsed = getParsed(file);
		const meta = getMeta(file);

		// 1. Resolve plugin definition (or follow exact re-export target if exported symbol is a re-export)
		const fnInfo = exportName
			? isLocal
				? findLocalPluginDefInfo(parsed, exportName)
				: findExportedPluginDefInfo(parsed, exportName)
			: null;
		if (!fnInfo) {
			if (isLocal) continue;
			const exactReexport =
				(exportName === "default" ? meta.defaultExportTarget : null) ??
				(exportName ? meta.reexportByName.get(exportName) : null) ??
				(exportName ? meta.localExportTarget.get(exportName) : null);
			if (exactReexport) {
				enqueue(exactReexport.file, exactReexport.origName, prefix, false);
				continue;
			}
			for (const starFile of meta.reexportAll) {
				enqueue(starFile, exportName, prefix, false);
			}
			continue;
		}
		if (fnInfo.localName && fnInfo.localName !== exportName) {
			recordExportPrefix(file, fnInfo.localName, prefix);
		}
		const fnNode = fnInfo.fnNode;

		// 2. Inside the plugin function, propagate strictly along `appParam.register(subPlugin, { prefix? })`
		//    and direct helper calls `subRegisterFn(appParam, ...)` (imported OR same-file) where `appParam` is the 1st Fastify param.
		const firstParam = fnNode.parameters[0];
		const appParamName = firstParam && ts.isIdentifier(firstParam.name) ? firstParam.name.text : null;
		if (!appParamName || !fnNode.body) continue;

		const scanBody = (node) => {
			if (ts.isCallExpression(node)) {
				if (
					ts.isPropertyAccessExpression(node.expression) &&
					node.expression.name.text === "register" &&
					ts.isIdentifier(node.expression.expression) &&
					node.expression.expression.text === appParamName
				) {
					const plugin = node.arguments[0];
					const childPrefix = readRegisterPrefixOption(node.arguments[1]);
					const nextPrefix = childPrefix
						? collapseRouteSlashes(`${prefix}${childPrefix}`)
						: prefix;
					if (plugin && ts.isIdentifier(plugin)) {
						if (meta.importedByName.has(plugin.text)) {
							const target = meta.importedByName.get(plugin.text);
							enqueue(target.file, target.origName, nextPrefix, false);
						} else if (findLocalPluginDefInfo(parsed, plugin.text)) {
							enqueue(file, plugin.text, nextPrefix, true);
						}
					}
				} else if (
					ts.isIdentifier(node.expression) &&
					node.arguments.length >= 1 &&
					ts.isIdentifier(node.arguments[0]) &&
					node.arguments[0].text === appParamName
				) {
					const calleeId = node.expression.text;
					if (meta.importedByName.has(calleeId)) {
						const target = meta.importedByName.get(calleeId);
						enqueue(target.file, target.origName, prefix, false);
					} else if (calleeId !== fnInfo.localName && findLocalPluginDefInfo(parsed, calleeId)) {
						enqueue(file, calleeId, prefix, true);
					}
				}
			}
			ts.forEachChild(node, scanBody);
		};
		ts.forEachChild(fnNode.body, scanBody);
	}

	return { byFile: prefixesByFile, byExport: prefixesByExport };
}

export function propagatePluginPrefixes(roots, options = {}) {
	return propagatePluginPrefixesByExport(roots, options).byFile;
}

function prefixByRouteFile() {
	const filesToCheck = [
		apiServerFile,
		path.join(apiSourceRoot, "serverModules", "routeRegistrar.ts"),
	].filter(existsSync);

	if (filesToCheck.length === 0)
		return { prefixes: new Map(), prefixesByExport: new Map(), unresolved: [] };

	const rootRegistrations = [];
	const unresolved = [];

	for (const file of filesToCheck) {
		const source = readFileSync(file, "utf8");
		const parsed = parseSource(file, source);
		const meta = collectModuleImportsAndExports(file, parsed);

		const visit = (node) => {
			if (
				ts.isCallExpression(node) &&
				ts.isPropertyAccessExpression(node.expression) &&
				node.expression.name.text === "register"
			) {
				const plugin = node.arguments[0];
				const prefix = readRegisterPrefixOption(node.arguments[1]);
				if (prefix !== null && prefix !== "") {
					if (
						plugin !== undefined &&
						ts.isIdentifier(plugin) &&
						meta.importedByName.has(plugin.text)
					) {
						const target = meta.importedByName.get(plugin.text);
						rootRegistrations.push({
							file: target.file,
							exportName: target.origName,
							prefix,
						});
					} else {
						/* Префикс есть, а файл по имени не найден: молчать нельзя. */
						unresolved.push({
							prefix,
							where: `${relative(file)}:${lineOf(parsed, node)}`,
							plugin:
								plugin !== undefined && ts.isIdentifier(plugin)
									? plugin.text
									: "<не идентификатор>",
						});
					}
				}
			}
			ts.forEachChild(node, visit);
		};
		ts.forEachChild(parsed, visit);
	}
	const { byFile: prefixes, byExport: prefixesByExport } = propagatePluginPrefixesByExport(rootRegistrations);
	return { prefixes, prefixesByExport, unresolved };
}

function collapseRouteSlashes(rawPath) {
	return rawPath.replace(/\/{2,}/g, "/");
}

function objectLiteralPropertyValue(objectNode, propertyName, resolve) {
	for (const property of objectNode.properties) {
		if (ts.isShorthandPropertyAssignment(property)) {
			if (property.name.text === propertyName) {
				return resolve?.get(property.name.text) ?? null;
			}
			continue;
		}
		if (!ts.isPropertyAssignment(property)) continue;
		const key =
			ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)
				? property.name.text
				: null;
		if (key !== propertyName) continue;
		return literalText(property.initializer, resolve);
	}
	return null;
}

const MAX_ROUTE_LOOP_ITEMS = 64;
const MAX_ROUTE_EXPANSIONS_PER_FILE = 512;

function extractStaticLoopRow(elementNode, scalarScope) {
	const cur = unwrapTypeExpr(elementNode);
	if (cur === undefined) return null;

	// Check array/tuple and object literals BEFORE literalText, because resolveExprCandidates
	// flattens array literals to candidates[0] and would misclassify tuples as scalar strings.
	if (ts.isArrayLiteralExpression(cur)) {
		const values = cur.elements.map((el) => {
			if (ts.isSpreadElement(el)) return null;
			return literalText(el, scalarScope);
		});
		return { kind: "tuple", values };
	}

	if (ts.isObjectLiteralExpression(cur)) {
		const props = new Map();
		for (const prop of cur.properties) {
			if (ts.isShorthandPropertyAssignment(prop)) {
				const bound = scalarScope.get(prop.name.text);
				if (typeof bound === "string") props.set(prop.name.text, bound);
				continue;
			}
			if (!ts.isPropertyAssignment(prop)) continue;
			const key =
				ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name)
					? prop.name.text
					: null;
			if (key === null) continue;
			const val = literalText(prop.initializer, scalarScope);
			if (val !== null) props.set(key, val);
		}
		return props.size > 0 ? { kind: "object", props } : null;
	}

	const scalarVal = literalText(cur, scalarScope);
	if (scalarVal !== null) {
		return { kind: "value", value: scalarVal };
	}

	return null;
}

function resolveRouteLoopRows(expr, scalarScope, arrayScope, depth = 0) {
	if (expr === undefined || depth > 4) return [];
	const cur = unwrapTypeExpr(expr);
	if (cur === undefined) return [];
	if (ts.isIdentifier(cur)) {
		return arrayScope.get(cur.text) ?? [];
	}
	if (!ts.isArrayLiteralExpression(cur)) return [];

	const rows = [];
	for (const el of cur.elements) {
		if (rows.length >= MAX_ROUTE_LOOP_ITEMS) break;
		if (ts.isSpreadElement(el)) {
			const nested = resolveRouteLoopRows(el.expression, scalarScope, arrayScope, depth + 1);
			for (const item of nested) {
				rows.push(item);
				if (rows.length >= MAX_ROUTE_LOOP_ITEMS) break;
			}
			continue;
		}
		const row = extractStaticLoopRow(el, scalarScope);
		if (row !== null) rows.push(row);
	}
	return rows;
}

function collectBindingNames(bindingName, out = []) {
	if (ts.isIdentifier(bindingName)) {
		out.push(bindingName.text);
	} else if (ts.isArrayBindingPattern(bindingName)) {
		for (const el of bindingName.elements) {
			if (ts.isBindingElement(el)) collectBindingNames(el.name, out);
		}
	} else if (ts.isObjectBindingPattern(bindingName)) {
		for (const el of bindingName.elements) {
			if (ts.isBindingElement(el)) collectBindingNames(el.name, out);
		}
	}
	return out;
}

function bindLoopRowIntoScope(bindingName, row, scalarScope, arrayScope) {
	const boundNames = collectBindingNames(bindingName);
	for (const name of boundNames) {
		scalarScope.delete(name);
		arrayScope.delete(name);
	}
	if (row === null) return;

	if (ts.isIdentifier(bindingName)) {
		if (row.kind === "value") scalarScope.set(bindingName.text, row.value);
		return;
	}
	if (ts.isArrayBindingPattern(bindingName) && row.kind === "tuple") {
		bindingName.elements.forEach((el, idx) => {
			if (!ts.isBindingElement(el) || !ts.isIdentifier(el.name)) return;
			const val = row.values[idx];
			if (typeof val === "string") scalarScope.set(el.name.text, val);
		});
		return;
	}
	if (ts.isObjectBindingPattern(bindingName) && row.kind === "object") {
		for (const el of bindingName.elements) {
			if (!ts.isBindingElement(el) || !ts.isIdentifier(el.name)) continue;
			const propKey =
				el.propertyName === undefined
					? el.name.text
					: ts.isIdentifier(el.propertyName) || ts.isStringLiteralLike(el.propertyName)
						? el.propertyName.text
						: null;
			if (propKey === null) continue;
			const val = row.props.get(propKey);
			if (typeof val === "string") scalarScope.set(el.name.text, val);
		}
	}
}

function recordVariableDeclaration(declaration, scalarScope, arrayScope) {
	if (!ts.isIdentifier(declaration.name)) return;
	const varName = declaration.name.text;
	if (declaration.initializer === undefined) {
		scalarScope.delete(varName);
		arrayScope.delete(varName);
		return;
	}
	const unwrappedInit = unwrapTypeExpr(declaration.initializer);
	if (unwrappedInit && ts.isArrayLiteralExpression(unwrappedInit)) {
		const rows = resolveRouteLoopRows(unwrappedInit, scalarScope, arrayScope);
		scalarScope.delete(varName);
		if (rows.length > 0) arrayScope.set(varName, rows);
		else arrayScope.delete(varName);
		return;
	}
	const value = literalText(declaration.initializer, scalarScope);
	arrayScope.delete(varName);
	if (value !== null) scalarScope.set(varName, value);
	else scalarScope.delete(varName);
}

/**
 * Анализирует AST-тело обработчика маршрута и возвращает `true` СТРОГО когда
 * обработчик является безусловным HTTP-403 immutability guard (152-ФЗ и т.п.):
 *  - не содержит обращений к БД / транзакциям / записи (`tx.`, `db.`, `dbRaw.`, `withTenant*`),
 *  - не содержит ни одного ответа с успешным статусом (200/201/204/2xx) или «голого» `return <expr>`,
 *  - содержит хотя бы один явный `reply.status(403)` / `reply.code(403)` в конечном возврате,
 *  - прочие ранние выходы допускаются только как fail-closed отказ `400`/`401`/`403`/`404`/`405`.
 */
const GUARD_ONLY_FAILURE_STATUSES = new Set([400, 401, 403, 404, 405]);
const DB_MUTATION_CALLEE_RE = /^(?:tx|db|dbRaw|trx)$|^withTenant/;

function extractReplyStatusCode(node) {
	let cur = unwrapTypeExpr(node);
	if (!cur) return null;
	if (ts.isAwaitExpression(cur)) cur = unwrapTypeExpr(cur.expression);
	if (!cur || !ts.isCallExpression(cur)) return null;
	// reply.status(403).send(...) or reply.code(403).send(...)
	if (ts.isPropertyAccessExpression(cur.expression) && cur.expression.name.text === "send") {
		const inner = unwrapTypeExpr(cur.expression.expression);
		if (inner && ts.isCallExpression(inner) && ts.isPropertyAccessExpression(inner.expression)) {
			const m = inner.expression.name.text;
			if ((m === "status" || m === "code") && inner.arguments.length >= 1) {
				const arg = unwrapTypeExpr(inner.arguments[0]);
				if (arg && ts.isNumericLiteral(arg)) return Number(arg.text);
			}
		}
		return 200; // reply.send(...) without explicit status defaults to 200
	}
	if (ts.isPropertyAccessExpression(cur.expression)) {
		const m = cur.expression.name.text;
		if ((m === "status" || m === "code") && cur.arguments.length >= 1) {
			const arg = unwrapTypeExpr(cur.arguments[0]);
			if (arg && ts.isNumericLiteral(arg)) return Number(arg.text);
		}
	}
	return null;
}

function isUnconditional403GuardFn(fnNode, localFns, seen = new Set()) {
	if (!fnNode || !fnNode.body) return false;
	if (seen.has(fnNode)) return false;
	seen.add(fnNode);

	if (!ts.isBlock(fnNode.body)) {
		const delegated = unwrapTypeExpr(fnNode.body);
		if (delegated && ts.isCallExpression(delegated) && ts.isIdentifier(delegated.expression)) {
			const targetFn = localFns.get(delegated.expression.text);
			if (targetFn) return isUnconditional403GuardFn(targetFn, localFns, seen);
		}
		return extractReplyStatusCode(fnNode.body) === 403;
	}

	let hasDbCall = false;
	let hasForbiddenReturn = false;
	let hasUnsafeReturn = false;
	let hasTail403 = false;

	const checkCallForDb = (call) => {
		if (ts.isPropertyAccessExpression(call.expression) && ts.isIdentifier(call.expression.expression)) {
			if (DB_MUTATION_CALLEE_RE.test(call.expression.expression.text)) hasDbCall = true;
		} else if (ts.isIdentifier(call.expression) && DB_MUTATION_CALLEE_RE.test(call.expression.text)) {
			hasDbCall = true;
		}
	};

	const scan = (n) => {
		if (hasDbCall || hasUnsafeReturn) return;
		if (n !== fnNode.body && (ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n))) {
			return;
		}
		if (ts.isCallExpression(n)) checkCallForDb(n);
		if (ts.isReturnStatement(n)) {
			if (!n.expression) {
				hasUnsafeReturn = true;
				return;
			}
			const retExpr = unwrapTypeExpr(n.expression);
			if (retExpr && ts.isCallExpression(retExpr) && ts.isIdentifier(retExpr.expression)) {
				const targetFn = localFns.get(retExpr.expression.text);
				if (targetFn) {
					if (isUnconditional403GuardFn(targetFn, localFns, seen)) {
						hasForbiddenReturn = true;
						return;
					}
					hasUnsafeReturn = true;
					return;
				}
			}
			const code = extractReplyStatusCode(n.expression);
			if (code === 403) {
				hasForbiddenReturn = true;
				return;
			}
			if (code !== null && GUARD_ONLY_FAILURE_STATUSES.has(code)) {
				return;
			}
			hasUnsafeReturn = true;
			return;
		}
		ts.forEachChild(n, scan);
	};
	scan(fnNode.body);

	const stmts = fnNode.body.statements;
	if (stmts.length > 0) {
		const last = stmts[stmts.length - 1];
		if (ts.isReturnStatement(last) && last.expression) {
			const retExpr = unwrapTypeExpr(last.expression);
			if (retExpr && ts.isCallExpression(retExpr) && ts.isIdentifier(retExpr.expression)) {
				const targetFn = localFns.get(retExpr.expression.text);
				if (targetFn && isUnconditional403GuardFn(targetFn, localFns, new Set(seen))) {
					hasTail403 = true;
				}
			} else if (extractReplyStatusCode(last.expression) === 403) {
				hasTail403 = true;
			}
		}
	}

	return !hasDbCall && !hasUnsafeReturn && hasForbiddenReturn && hasTail403;
}

function collectLocalFunctionDefs(parsed) {
	const localFns = new Map();
	const walk = (n) => {
		if (ts.isFunctionDeclaration(n) && n.name && n.body) {
			localFns.set(n.name.text, n);
		} else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
			const init = unwrapTypeExpr(n.initializer);
			if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
				localFns.set(n.name.text, init);
			}
		}
		ts.forEachChild(n, walk);
	};
	ts.forEachChild(parsed, walk);
	return localFns;
}

function extractHandlerFnFromRouteCall(callNode) {
	if (callNode.arguments.length >= 2 && ts.isObjectLiteralExpression(callNode.arguments[1])) {
		for (const prop of callNode.arguments[1].properties) {
			if (!ts.isPropertyAssignment(prop)) continue;
			const key =
				ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name)
					? prop.name.text
					: null;
			if (key !== "handler" && key !== "execute") continue;
			const init = unwrapTypeExpr(prop.initializer);
			if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
				return init;
			}
		}
	}
	if (callNode.arguments.length >= 2) {
		const lastArg = unwrapTypeExpr(callNode.arguments[callNode.arguments.length - 1]);
		if (lastArg && (ts.isArrowFunction(lastArg) || ts.isFunctionExpression(lastArg))) {
			return lastArg;
		}
	}
	return null;
}

function nodeContainsRouteRegistration(fnNode) {
	if (!fnNode.body) return false;
	let hit = false;
	const walk = (n) => {
		if (hit) return;
		if (ts.isCallExpression(n)) {
			const cname = calleeName(n.expression);
			if (cname !== null && ROUTE_FACTORY_DEFAULT_METHOD.has(cname)) {
				hit = true;
				return;
			}
			if (
				ts.isPropertyAccessExpression(n.expression) &&
				ts.isIdentifier(n.expression.expression) &&
				!NON_FASTIFY_RECEIVERS.has(n.expression.expression.text) &&
				ROUTE_METHODS.has(n.expression.name.text) &&
				n.arguments.length >= 2
			) {
				hit = true;
				return;
			}
		}
		ts.forEachChild(n, walk);
	};
	ts.forEachChild(fnNode.body, walk);
	return hit;
}

/**
 * Регистрации маршрутов в одном файле. Экспортируется, чтобы самопроверка гоняла
 * ТОТ ЖЕ код, что и дерево, на фикстурах, а не проверяла разбор пересказом.
 */
export function routeRegistrationsIn(file, source) {
	const parsed = parseSource(file, source);
	const localFns = collectLocalFunctionDefs(parsed);
	const rootScalars = new Map();
	const rootArrays = new Map();
	const rootHelpers = new Map();
	for (const statement of parsed.statements) {
		if (!ts.isVariableStatement(statement)) continue;
		for (const declaration of statement.declarationList.declarations) {
			recordVariableDeclaration(declaration, rootScalars, rootArrays);
		}
	}

	const found = [];
	const seenKeys = new Set();
	let expansionsRemaining = MAX_ROUTE_EXPANSIONS_PER_FILE;

	const pushRegistration = (receiver, method, rawDeclaredPath, line, callNode, ownerFn) => {
		const normalizedPath = collapseRouteSlashes(rawDeclaredPath);
		const dedupKey = `${line}:${receiver}:${method}:${normalizedPath}`;
		if (seenKeys.has(dedupKey)) return;
		seenKeys.add(dedupKey);
		const handlerFn = callNode ? extractHandlerFnFromRouteCall(callNode) : null;
		const isImmutabilityGuard = handlerFn
			? isUnconditional403GuardFn(handlerFn, localFns)
			: false;
		found.push({
			receiver,
			method,
			declaredPath: normalizedPath,
			line,
			...(ownerFn ? { ownerFn } : {}),
			...(isImmutabilityGuard ? { surface: "immutability_guard" } : {}),
		});
	};

	const registerHelperDef = (helperMap, helperName, fnNode, defScalars, defArrays, ownerFn) => {
		if (!helperName || !fnNode.body || fnNode.parameters.length === 0) return;
		if (!nodeContainsRouteRegistration(fnNode)) return;
		helperMap.set(helperName, {
			fnNode,
			defScalars: new Map(defScalars),
			defArrays: new Map(defArrays),
			defHelpers: helperMap,
			ownerFn,
		});
	};

	const clearParamNames = (fnNode, scalars, arrays) => {
		for (const param of fnNode.parameters) {
			for (const name of collectBindingNames(param.name)) {
				scalars.delete(name);
				arrays.delete(name);
			}
		}
	};

	const visit = (node, scalarScope, arrayScope, helperScope, activeHelpers, ownerFn, overrideLine) => {
		if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer)) {
			const decl = node.initializer.declarations[0];
			if (decl) {
				const rows = resolveRouteLoopRows(node.expression, scalarScope, arrayScope);
				if (rows.length === 0) {
					const nextScalars = new Map(scalarScope);
					const nextArrays = new Map(arrayScope);
					bindLoopRowIntoScope(decl.name, null, nextScalars, nextArrays);
					visit(node.statement, nextScalars, nextArrays, helperScope, activeHelpers, ownerFn, overrideLine);
				} else {
					for (const row of rows) {
						if (expansionsRemaining <= 0) break;
						expansionsRemaining -= 1;
						const nextScalars = new Map(scalarScope);
						const nextArrays = new Map(arrayScope);
						bindLoopRowIntoScope(decl.name, row, nextScalars, nextArrays);
						visit(node.statement, nextScalars, nextArrays, helperScope, activeHelpers, ownerFn, overrideLine);
					}
				}
				return;
			}
		}

		if (ts.isBlock(node) || ts.isSourceFile(node)) {
			const isRoot = ts.isSourceFile(node);
			const nextScalars = isRoot ? rootScalars : new Map(scalarScope);
			const nextArrays = isRoot ? rootArrays : new Map(arrayScope);
			const nextHelpers = isRoot ? rootHelpers : new Map(helperScope);

			// First pass: hoist FunctionDeclarations so helpers called before declaration still resolve.
			for (const stmt of node.statements) {
				if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
					const stmtOwner = isRoot ? stmt.name.text : ownerFn;
					registerHelperDef(nextHelpers, stmt.name.text, stmt, nextScalars, nextArrays, stmtOwner);
				}
			}

			for (const stmt of node.statements) {
				let stmtOwner = ownerFn;
				if (ts.isFunctionDeclaration(stmt) && stmt.body && isRoot) {
					stmtOwner = stmt.name?.text ?? (hasMod(stmt, ts.SyntaxKind.DefaultKeyword) ? "default" : null);
				} else if (ts.isVariableStatement(stmt)) {
					for (const decl of stmt.declarationList.declarations) {
						recordVariableDeclaration(decl, nextScalars, nextArrays);
						if (ts.isIdentifier(decl.name) && decl.initializer) {
							const init = unwrapTypeExpr(decl.initializer);
							if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
								const declOwner = isRoot ? decl.name.text : ownerFn;
								registerHelperDef(nextHelpers, decl.name.text, init, nextScalars, nextArrays, declOwner);
								if (isRoot) {
									visit(init, nextScalars, nextArrays, nextHelpers, activeHelpers, declOwner, overrideLine);
								}
							}
						}
					}
					if (isRoot) {
						for (const decl of stmt.declarationList.declarations) {
							const init = decl.initializer ? unwrapTypeExpr(decl.initializer) : null;
							if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) continue;
							if (decl.initializer) {
								visit(decl.initializer, nextScalars, nextArrays, nextHelpers, activeHelpers, ownerFn, overrideLine);
							}
						}
						continue;
					}
				} else if (ts.isExportAssignment(stmt) && !stmt.isExportEquals && isRoot) {
					const expr = unwrapTypeExpr(stmt.expression);
					if (expr && (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr))) {
						visit(expr, nextScalars, nextArrays, nextHelpers, activeHelpers, "default", overrideLine);
						continue;
					}
				}
				visit(stmt, nextScalars, nextArrays, nextHelpers, activeHelpers, stmtOwner, overrideLine);
			}
			return;
		}

		if (
			ts.isFunctionDeclaration(node) ||
			ts.isArrowFunction(node) ||
			ts.isFunctionExpression(node)
		) {
			const nextScalars = new Map(scalarScope);
			const nextArrays = new Map(arrayScope);
			clearParamNames(node, nextScalars, nextArrays);
			if (node.body) {
				visit(node.body, nextScalars, nextArrays, helperScope, activeHelpers, ownerFn, overrideLine);
			}
			return;
		}

		if (ts.isCallExpression(node)) {
			if (ts.isPropertyAccessExpression(node.expression)) {
				const callee = node.expression;
				const receiver = ts.isIdentifier(callee.expression)
					? callee.expression.text
					: null;
				const verb = callee.name.text;
				if (
					receiver !== null &&
					!NON_FASTIFY_RECEIVERS.has(receiver) &&
					ROUTE_METHODS.has(verb) &&
					node.arguments.length >= 2
				) {
					const declared = literalText(node.arguments[0], scalarScope);
					if (declared !== null && declared.startsWith("/")) {
						pushRegistration(
							receiver,
							verb.toUpperCase(),
							declared,
							overrideLine ?? lineOf(parsed, node),
							node,
							ownerFn,
						);
					}
				}
			}

			const factoryName = calleeName(node.expression);
			if (
				factoryName !== null &&
				ROUTE_FACTORY_DEFAULT_METHOD.has(factoryName) &&
				node.arguments.length >= 2 &&
				ts.isObjectLiteralExpression(node.arguments[1])
			) {
				const spec = node.arguments[1];
				const declared =
					objectLiteralPropertyValue(spec, "path", scalarScope) ??
					objectLiteralPropertyValue(spec, "url", scalarScope);
				const defaultMethod = ROUTE_FACTORY_DEFAULT_METHOD.get(factoryName);
				const rawMethod =
					objectLiteralPropertyValue(spec, "method", scalarScope) ??
					defaultMethod;
				const normalizedMethod =
					typeof rawMethod === "string" ? rawMethod.trim().toUpperCase() : null;
				const appArg = node.arguments[0];
				const receiver = ts.isIdentifier(appArg) ? appArg.text : factoryName;
				if (
					declared !== null &&
					declared.startsWith("/") &&
					normalizedMethod !== null &&
					ROUTE_METHODS.has(normalizedMethod.toLowerCase())
				) {
					pushRegistration(
						receiver,
						normalizedMethod,
						declared,
						overrideLine ?? lineOf(parsed, node),
						node,
						ownerFn,
					);
				}
			} else if (
				ts.isIdentifier(node.expression) &&
				helperScope.has(node.expression.text) &&
				node.arguments.length >= 1
			) {
				const helper = helperScope.get(node.expression.text);
				if (!activeHelpers.has(helper.fnNode) && expansionsRemaining > 0) {
					const callScalars = new Map(helper.defScalars);
					const callArrays = new Map(helper.defArrays);
					let hasBoundArg = false;
					helper.fnNode.parameters.forEach((param, idx) => {
						const arg = node.arguments[idx];
						if (!arg) {
							bindLoopRowIntoScope(param.name, null, callScalars, callArrays);
							return;
						}
						const unwrappedArg = unwrapTypeExpr(arg);
						if (
							unwrappedArg &&
							ts.isArrayLiteralExpression(unwrappedArg) &&
							ts.isIdentifier(param.name)
						) {
							const rows = resolveRouteLoopRows(unwrappedArg, scalarScope, arrayScope);
							if (rows.length > 0) {
								callScalars.delete(param.name.text);
								callArrays.set(param.name.text, rows);
								hasBoundArg = true;
								return;
							}
						}
						const row = extractStaticLoopRow(arg, scalarScope);
						bindLoopRowIntoScope(param.name, row, callScalars, callArrays);
						if (row !== null) hasBoundArg = true;
					});
					if (hasBoundArg && helper.fnNode.body) {
						expansionsRemaining -= 1;
						const nextActive = new Set(activeHelpers);
						nextActive.add(helper.fnNode);
						visit(
							helper.fnNode.body,
							callScalars,
							callArrays,
							helper.defHelpers,
							nextActive,
							helper.ownerFn ?? ownerFn,
							overrideLine ?? lineOf(parsed, node),
						);
					}
				}
			}
		}

		ts.forEachChild(node, (child) =>
			visit(child, scalarScope, arrayScope, helperScope, activeHelpers, ownerFn, overrideLine),
		);
	};
	visit(parsed, rootScalars, rootArrays, rootHelpers, new Set(), null, null);
	return found;
}

/**
 * Все маршруты сервера, собранные из исходников.
 *
 * ЭТО НЕ ТАБЛИЦА МАРШРУТОВ ЖИВОГО FASTIFY, и подменять одно другим нельзя.
 * Настоящая таблица доступна через `scripts/lib/api-route-census.mjs`
 * (`printRoutes()` собранного приложения) и она авторитетнее — но требует
 * свежего `apps/api/dist`, то есть сборки, а сборка это общее состояние с
 * другими прогонами. Поэтому здесь статический разбор, а сверка с живой
 * таблицей вынесена в необязательный шаг гейта.
 */
export function collectServerRoutes() {
	const { prefixes, prefixesByExport, unresolved: unresolvedPrefixes } = prefixByRouteFile();
	const files = [
		...sourceFiles(apiRoutesRoot, [".ts"]).filter(
			(file) =>
				!file.endsWith(".test.ts") &&
				!file.includes(`${path.sep}tests${path.sep}`),
		),
		...(existsSync(apiServerFile) ? [apiServerFile] : []),
	];

	const routes = [];
	const ambiguous = [];
	const nonApi = [];
	const receivers = new Map();

	for (const file of files) {
		const absFile = path.resolve(file);
		const exportMap = prefixesByExport.get(absFile);
		const fallbackFilePrefixes = prefixes.get(absFile) ?? [""];
		for (const registration of routeRegistrationsIn(
			file,
			readFileSync(file, "utf8"),
		)) {
			const routePrefixes = !exportMap
				? [""]
				: registration.ownerFn
					? exportMap.get(registration.ownerFn) ?? [""]
					: fallbackFilePrefixes;
			receivers.set(
				registration.receiver,
				(receivers.get(registration.receiver) ?? 0) + 1,
			);
			const where = `${relative(file)}:${registration.line}`;
			for (const prefix of routePrefixes) {
				let fullPath = registration.declaredPath;
				if (prefix !== "") {
					if (registration.declaredPath.startsWith("/api/")) {
						/*
						 * Файл зарегистрирован с префиксом, а маршрут внутри уже написан от
						 * `/api/`. Fastify склеил бы их в `/api/inventory/api/…`, но это
						 * может быть и второй экспорт того же файла, зарегистрированный без
						 * префикса. Догадка здесь стоит выдуманного адреса в отчёте, поэтому
						 * случай выносится в отдельный список и в набор не идёт.
						 */
						ambiguous.push({
							where,
							prefix,
							declaredPath: registration.declaredPath,
							method: registration.method,
						});
						continue;
					}
					fullPath = collapseRouteSlashes(`${prefix}${registration.declaredPath}`);
				}
				const normalized = normalizeRoutePath(fullPath);
				if (!normalized.startsWith("/api/")) {
					nonApi.push({ where, method: registration.method, path: normalized });
					continue;
				}
				routes.push({
					method: registration.method,
					path: normalized,
					declaredPath: registration.declaredPath,
					prefix,
					receiver: registration.receiver,
					where,
					file: relative(file),
					...(registration.surface ? { surface: registration.surface } : {}),
				});
			}
		}
	}

	return {
		routes,
		ambiguous,
		nonApi,
		unresolvedPrefixes,
		prefixedFiles: [...prefixes.entries()].flatMap(([file, prefixList]) =>
			prefixList.map((prefix) => ({
				file: relative(file),
				prefix,
			})),
		),
		receivers: [...receivers.entries()].sort(
			(left, right) => right[1] - left[1],
		),
		fileCount: files.length,
	};
}

// ─── Сторона клиента ─────────────────────────────────────────────────────────

/** Файл проверки, а не рабочий экран. Вызов из теста — не пользователь маршрута. */
export function isTestFile(file) {
	const norm = file.replaceAll("\\", "/");
	return (
		norm.endsWith(".test.ts") ||
		norm.endsWith(".test.tsx") ||
		norm.endsWith(".test.mjs") ||
		norm.endsWith(".test.cjs") ||
		norm.endsWith(".test.js") ||
		norm.includes("/tests/") ||
		norm.includes("/__tests__/")
	);
}

/**
 * Адрес своего сервера внутри текста литерала.
 *
 * Ищется ПОДСТРОКОЙ, а не с начала литерала, и это не мелочь: живой маршрут
 * `/api/ws/schedule` зовут как `"ws://localhost:4100/api/ws/schedule"` и как
 * `` `${protocol}//${window.location.host}/api/ws/schedule` ``. Разбор,
 * требующий `/api/` в начале литерала, ни одного из четырёх вызывающих не
 * увидит и объявит работающий эндпоинт живых обновлений мёртвым.
 */
function apiPathInside(text) {
	const at = text.indexOf("/api/");
	if (at < 0) return null;
	const tail = text.slice(at);
	const stop = tail.search(/[\s"'`<>\\]/);
	return stop < 0 ? tail : tail.slice(0, stop);
}

function spreadCanContainMethod(expr) {
	const cur = unwrapTypeExpr(expr);
	if (!cur) return true;
	if (ts.isObjectLiteralExpression(cur)) {
		for (const prop of cur.properties) {
			if (ts.isSpreadAssignment(prop)) {
				if (spreadCanContainMethod(prop.expression)) return true;
				continue;
			}
			if (ts.isShorthandPropertyAssignment(prop)) {
				if (prop.name.text === "method") return true;
				continue;
			}
			if (ts.isPropertyAssignment(prop)) {
				const key =
					ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name)
						? prop.name.text
						: null;
				if (key === "method") return true;
			}
		}
		return false;
	}
	if (ts.isConditionalExpression(cur)) {
		return spreadCanContainMethod(cur.whenTrue) || spreadCanContainMethod(cur.whenFalse);
	}
	if (
		ts.isBinaryExpression(cur) &&
		cur.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
	) {
		return spreadCanContainMethod(cur.right);
	}
	return true;
}

function methodsFromInitCandidates(node, resolve, initScope, localUrlFns) {
	if (node === undefined) return ["GET"];
	let cur = unwrapTypeExpr(node);
	if (ts.isIdentifier(cur) && initScope?.has(cur.text)) {
		cur = unwrapTypeExpr(initScope.get(cur.text));
	}
	if (!cur) return null;
	if (ts.isConditionalExpression(cur)) {
		const whenTrue = methodsFromInitCandidates(cur.whenTrue, resolve, initScope, localUrlFns);
		const whenFalse = methodsFromInitCandidates(cur.whenFalse, resolve, initScope, localUrlFns);
		if (whenTrue && whenTrue.length > 0 && whenFalse && whenFalse.length > 0) {
			return uniqueStrings([...whenTrue, ...whenFalse]);
		}
		return null;
	}
	if (!ts.isObjectLiteralExpression(cur)) return null;

	let hasUnsafeSpread = false;
	for (const property of cur.properties) {
		if (ts.isSpreadAssignment(property)) {
			if (spreadCanContainMethod(property.expression)) {
				hasUnsafeSpread = true;
			}
			continue;
		}
		if (ts.isShorthandPropertyAssignment(property)) {
			if (property.name.text === "method") {
				const resolved = resolveExprCandidates(property.name, resolve, localUrlFns)
					.map((v) => v.trim().toUpperCase())
					.filter((v) => VALID_HTTP_METHODS.has(v));
				return resolved.length > 0 ? uniqueStrings(resolved) : null;
			}
			continue;
		}
		if (!ts.isPropertyAssignment(property)) continue;
		const key =
			ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)
				? property.name.text
				: null;
		if (key !== "method") continue;
		const resolved = resolveExprCandidates(property.initializer, resolve, localUrlFns)
			.map((v) => v.trim().toUpperCase())
			.filter((v) => VALID_HTTP_METHODS.has(v));
		return resolved.length > 0 ? uniqueStrings(resolved) : null;
	}
	return hasUnsafeSpread ? null : ["GET"];
}

/** Метод из второго аргумента `fetch`. `null` — утверждать нельзя. */
function methodFromInit(node, resolve, initScope, localUrlFns) {
	const methods = methodsFromInitCandidates(node, resolve, initScope, localUrlFns);
	return methods && methods.length > 0 ? methods[0] : null;
}

function normalizeConditionBranchKey(condNode, sourceFile) {
	let cur = unwrapTypeExpr(condNode);
	let negated = false;
	while (
		cur &&
		ts.isPrefixUnaryExpression(cur) &&
		cur.operator === ts.SyntaxKind.ExclamationToken
	) {
		negated = !negated;
		cur = unwrapTypeExpr(cur.operand);
	}
	if (!cur) return null;
	const text = cur.getText(sourceFile).replace(/\s+/g, "");
	return text ? { condKey: text, negated } : null;
}

function extractCorrelatedConditional(node, exprScope, sourceFile, depth = 0) {
	if (!node || depth > 4) return null;
	const cur = unwrapTypeExpr(node);
	if (!cur) return null;
	if (ts.isIdentifier(cur)) {
		const next = exprScope?.get(cur.text);
		return next ? extractCorrelatedConditional(next, exprScope, sourceFile, depth + 1) : null;
	}
	if (!ts.isConditionalExpression(cur)) return null;
	const keyInfo = normalizeConditionBranchKey(cur.condition, sourceFile);
	if (!keyInfo) return null;
	return {
		condKey: keyInfo.condKey,
		whenTrue: keyInfo.negated ? cur.whenFalse : cur.whenTrue,
		whenFalse: keyInfo.negated ? cur.whenTrue : cur.whenFalse,
	};
}

function extractMethodExprFromInit(node, initScope) {
	if (node === undefined) return null;
	let cur = unwrapTypeExpr(node);
	if (cur && ts.isIdentifier(cur) && initScope?.has(cur.text)) {
		cur = unwrapTypeExpr(initScope.get(cur.text));
	}
	if (!cur || !ts.isObjectLiteralExpression(cur)) return null;
	for (const property of cur.properties) {
		if (ts.isShorthandPropertyAssignment(property) && property.name.text === "method") {
			return property.name;
		}
		if (!ts.isPropertyAssignment(property)) continue;
		const key =
			ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)
				? property.name.text
				: null;
		if (key === "method") return property.initializer;
	}
	return null;
}

function sameStringSet(left, right) {
	if (left.length === 0 || right.length === 0) return false;
	const ls = new Set(left);
	const rs = new Set(right);
	if (ls.size !== rs.size) return false;
	for (const v of ls) if (!rs.has(v)) return false;
	return true;
}

function resolveCorrelatedFetchBranches(urlArg, initArg, scope, initScope, scopeExprs, localUrlFns, sourceFile) {
	const urlBranch = extractCorrelatedConditional(urlArg, scopeExprs, sourceFile);
	if (!urlBranch) return null;
	const allUrlCands = resolveExprCandidates(urlArg, scope, localUrlFns);
	const trueUrls = resolveExprCandidates(urlBranch.whenTrue, scope, localUrlFns);
	const falseUrls = resolveExprCandidates(urlBranch.whenFalse, scope, localUrlFns);
	if (
		trueUrls.length === 0 ||
		falseUrls.length === 0 ||
		!sameStringSet(allUrlCands, uniqueStrings([...trueUrls, ...falseUrls]))
	) {
		return null;
	}

	// Case 1: conditional init object (`fetch(url, cond ? { method: "PUT" } : { method: "POST" })`)
	const initBranch = extractCorrelatedConditional(initArg, initScope, sourceFile)
		?? extractCorrelatedConditional(initArg, scopeExprs, sourceFile);
	if (initBranch && initBranch.condKey === urlBranch.condKey) {
		const trueMethods = methodsFromInitCandidates(initBranch.whenTrue, scope, initScope, localUrlFns);
		const falseMethods = methodsFromInitCandidates(initBranch.whenFalse, scope, initScope, localUrlFns);
		if (trueMethods?.length && falseMethods?.length) {
			return [
				{ rawCandidates: trueUrls, methods: trueMethods },
				{ rawCandidates: falseUrls, methods: falseMethods },
			];
		}
	}

	// Case 2: conditional method expression (`const method = cond ? "PUT" : "POST"; fetch(url, { method })`)
	const methodExpr = extractMethodExprFromInit(initArg, initScope);
	const methodBranch = extractCorrelatedConditional(methodExpr, scopeExprs, sourceFile);
	if (!methodBranch || methodBranch.condKey !== urlBranch.condKey) return null;
	const allMethods = methodsFromInitCandidates(initArg, scope, initScope, localUrlFns);
	const normalizeMethods = (expr) =>
		uniqueStrings(
			resolveExprCandidates(expr, scope, localUrlFns)
				.map((v) => v.trim().toUpperCase())
				.filter((v) => VALID_HTTP_METHODS.has(v)),
		);
	const trueMethods = normalizeMethods(methodBranch.whenTrue);
	const falseMethods = normalizeMethods(methodBranch.whenFalse);
	if (
		!allMethods?.length ||
		trueMethods.length === 0 ||
		falseMethods.length === 0 ||
		!sameStringSet(allMethods, uniqueStrings([...trueMethods, ...falseMethods]))
	) {
		return null;
	}
	return [
		{ rawCandidates: trueUrls, methods: trueMethods },
		{ rawCandidates: falseUrls, methods: falseMethods },
	];
}

function calleeName(expression) {
	if (ts.isIdentifier(expression)) return expression.text;
	if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
	return null;
}

function isHttpFetchCallee(expression, scopedFetchNames = null) {
	if (ts.isIdentifier(expression)) {
		return (
			HTTP_FETCH_CALLEES.has(expression.text) ||
			Boolean(scopedFetchNames?.has(expression.text))
		);
	}
	if (ts.isPropertyAccessExpression(expression)) {
		const prop = expression.name.text;
		if (prop === "fetchImpl" || prop === "fetchFn") return true;
		if (prop === "fetch" && ts.isIdentifier(expression.expression)) {
			const obj = expression.expression.text;
			return obj === "window" || obj === "globalThis" || obj === "self";
		}
	}
	return false;
}

function isFnBodyPureFetchPassthrough(fnNode, scopedFetchNames) {
	if (!fnNode.body || fnNode.parameters.length === 0) return false;
	const firstParam = fnNode.parameters[0];
	if (!ts.isIdentifier(firstParam.name)) return false;
	const urlParamName = firstParam.name.text;
	// Fast bailout: huge functions (> 120 lines / > 8KB) are never simple fetch passthrough wrappers
	if (fnNode.end - fnNode.pos > 6000) return false;
	let hasAnyFetchCall = false;
	let hasLiteralApiFetch = false;
	const fetchArgIdentifiers = [];
	const scanFetch = (n) => {
		if (hasLiteralApiFetch) return;
		if (ts.isCallExpression(n) && isHttpFetchCallee(n.expression, scopedFetchNames)) {
			hasAnyFetchCall = true;
			const arg0 = unwrapTypeExpr(n.arguments[0]);
			if (arg0 && ts.isIdentifier(arg0)) {
				fetchArgIdentifiers.push(arg0.text);
			} else if (arg0) {
				const cands = resolveExprCandidates(arg0, new Map());
				if (cands.some((c) => c.includes("/api/"))) hasLiteralApiFetch = true;
			}
		}
		ts.forEachChild(n, scanFetch);
	};
	scanFetch(fnNode.body);
	if (!hasAnyFetchCall || hasLiteralApiFetch || fetchArgIdentifiers.length === 0) return false;
	if (fetchArgIdentifiers.includes(urlParamName)) return true;

	// Track identifiers derived from `urlParamName` (e.g. `urlStr = input.toString()`, `targetUrl = urlStr...`)
	const derivedNames = new Set([urlParamName]);
	const exprReferencesDerived = (expr) => {
		if (!expr) return false;
		let hit = false;
		const sub = (n) => {
			if (hit) return;
			if (ts.isIdentifier(n) && derivedNames.has(n.text)) {
				hit = true;
				return;
			}
			ts.forEachChild(n, sub);
		};
		sub(expr);
		return hit;
	};
	const collectDerived = (n) => {
		if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
			if (exprReferencesDerived(n.initializer)) {
				derivedNames.add(n.name.text);
			}
		}
		ts.forEachChild(n, collectDerived);
	};
	collectDerived(fnNode.body);
	collectDerived(fnNode.body);
	return fetchArgIdentifiers.some((id) => derivedNames.has(id));
}

function isBoundFetchExpression(expr, scopedFetchNames = null) {
	const cur = unwrapTypeExpr(expr);
	if (!cur) return false;
	if (isHttpFetchCallee(cur, scopedFetchNames)) return true;
	if (
		ts.isCallExpression(cur) &&
		ts.isPropertyAccessExpression(cur.expression) &&
		cur.expression.name.text === "bind" &&
		isHttpFetchCallee(cur.expression.expression, scopedFetchNames)
	) {
		return true;
	}
	if (
		ts.isBinaryExpression(cur) &&
		(cur.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
			cur.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
	) {
		const left = unwrapTypeExpr(cur.left);
		const right = unwrapTypeExpr(cur.right);
		const rightBound = right ? isBoundFetchExpression(right, scopedFetchNames) : false;
		const leftBound = left ? isBoundFetchExpression(left, scopedFetchNames) : false;
		// Match `customFetch || window.fetch.bind(window)` and `baseFetch ?? (typeof fetch !== "undefined" ? fetch : undefined)`.
		// Reject `fn || (() => {})` or `fn || otherHelper`.
		return Boolean(rightBound || leftBound) &&
			(rightBound ? !left || ts.isIdentifier(left) || ts.isPropertyAccessExpression(left) || ts.isConditionalExpression(left) || leftBound : true) &&
			(leftBound ? !right || ts.isIdentifier(right) || ts.isPropertyAccessExpression(right) || ts.isConditionalExpression(right) || rightBound : true);
	}
	if (ts.isConditionalExpression(cur)) {
		const whenTrue = unwrapTypeExpr(cur.whenTrue);
		const whenFalse = unwrapTypeExpr(cur.whenFalse);
		const tBound = whenTrue ? isBoundFetchExpression(whenTrue, scopedFetchNames) : false;
		const fBound = whenFalse ? isBoundFetchExpression(whenFalse, scopedFetchNames) : false;
		if (tBound && fBound) return true;
		if (tBound || fBound) {
			const other = tBound ? whenFalse : whenTrue;
			return (
				!other ||
				other.kind === ts.SyntaxKind.UndefinedKeyword ||
				other.kind === ts.SyntaxKind.NullKeyword ||
				(ts.isIdentifier(other) && other.text === "undefined")
			);
		}
		return false;
	}
	return false;
}

function isIdentifierValueRef(parent, child) {
	if (!parent) return true;
	if (ts.isPropertyAccessExpression(parent) && parent.name === child) return false;
	if (ts.isPropertyAssignment(parent) && parent.name === child) return false;
	if (ts.isPropertySignature(parent) && parent.name === child) return false;
	if (ts.isMethodDeclaration(parent) && parent.name === child) return false;
	if (ts.isMethodSignature(parent) && parent.name === child) return false;
	if (ts.isVariableDeclaration(parent) && parent.name === child) return false;
	if (ts.isParameter(parent) && parent.name === child) return false;
	if (ts.isFunctionDeclaration(parent) && parent.name === child) return false;
	if (ts.isFunctionExpression(parent) && parent.name === child) return false;
	if (ts.isClassDeclaration(parent) && parent.name === child) return false;
	if (ts.isClassExpression(parent) && parent.name === child) return false;
	if (ts.isBindingElement(parent) && (parent.name === child || parent.propertyName === child)) return false;
	if (ts.isImportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent)) return false;
	if (ts.isExportSpecifier(parent)) return false;
	if (ts.isTypeReferenceNode(parent) || ts.isTypeQueryNode(parent) || ts.isInterfaceDeclaration(parent) || ts.isTypeAliasDeclaration(parent)) return false;
	if (ts.isLabeledStatement(parent) && parent.label === child) return false;
	if ((ts.isBreakStatement(parent) || ts.isContinueStatement(parent)) && parent.label === child) return false;
	return true;
}

function collectLexicalDeclaredNamesInBlock(blockNode) {
	const names = new Set();
	for (const stmt of blockNode.statements) {
		if (ts.isVariableStatement(stmt)) {
			for (const decl of stmt.declarationList.declarations) {
				for (const name of collectBindingNames(decl.name)) names.add(name);
			}
		} else if (ts.isFunctionDeclaration(stmt) && stmt.name) {
			names.add(stmt.name.text);
		} else if (ts.isClassDeclaration(stmt) && stmt.name) {
			names.add(stmt.name.text);
		}
	}
	return names;
}

/**
 * Returns `[pos, end]` initializer spans for `const <id> = <expr>` bindings inside `scopeNode`
 * whose value is NEVER reassigned and is consumed EXCLUSIVELY as the URL argument of a
 * recognized HTTP fetch/wrapper call in the same lexical scope.
 * Only scans scopes that actually contain at least one `fetch` or API wrapper identifier —
 * keeping full-repo runs O(N) with zero overhead on unrelated blocks.
 */
function collectFetchOnlyConstInitSpans(scopeNode, baseFetchNames, allWrappers) {
	if (!scopeNode.statements || scopeNode.statements.length === 0) return [];
	const candidates = new Map();
	const blockFetchNames = new Set(baseFetchNames);

	for (const stmt of scopeNode.statements) {
		if (!ts.isVariableStatement(stmt)) continue;
		const isConst = (stmt.declarationList.flags & ts.NodeFlags.Const) !== 0;
		for (const decl of stmt.declarationList.declarations) {
			if (!ts.isIdentifier(decl.name) || decl.initializer === undefined) continue;
			const name = decl.name.text;
			if (isBoundFetchExpression(decl.initializer, blockFetchNames)) {
				blockFetchNames.add(name);
			} else {
				blockFetchNames.delete(name);
			}
			if (!isConst) continue;
			const unwrappedInit = unwrapTypeExpr(decl.initializer);
			if (
				!unwrappedInit ||
				ts.isArrowFunction(unwrappedInit) ||
				ts.isFunctionExpression(unwrappedInit) ||
				ts.isObjectLiteralExpression(unwrappedInit)
			) {
				continue;
			}
			// Only track initializers that can actually contain an `/api` path string or API URL expression
			const initText = decl.initializer.end - decl.initializer.pos <= 400
				? decl.initializer
				: null;
			if (!initText) continue;
			candidates.set(name, {
				decl,
				span: [decl.initializer.pos, decl.initializer.end],
				fetchUses: 0,
				escaped: false,
			});
		}
	}

	if (candidates.size === 0) return [];

	const candidateNames = new Set(candidates.keys());
	const isConsoleCall = (callNode) =>
		ts.isPropertyAccessExpression(callNode.expression) &&
		ts.isIdentifier(callNode.expression.expression) &&
		callNode.expression.expression.text === "console";

	const walk = (node, parent, activeTracked, activeFetchNames, inConsole) => {
		if (activeTracked.size === 0 || ts.isTypeNode(node)) return;

		if (
			(ts.isBlock(node) || ts.isSourceFile(node)) &&
			node !== scopeNode
		) {
			const declared = collectLexicalDeclaredNamesInBlock(node);
			const nextTracked = new Set(activeTracked);
			const nextFetch = new Set(activeFetchNames);
			for (const name of declared) {
				nextTracked.delete(name);
			}
			if (nextTracked.size === 0) return;
			for (const stmt of node.statements) {
				if (ts.isVariableStatement(stmt)) {
					for (const decl of stmt.declarationList.declarations) {
						if (ts.isIdentifier(decl.name) && decl.initializer !== undefined) {
							const isConst = (stmt.declarationList.flags & ts.NodeFlags.Const) !== 0;
							const rhsHasFetch = isBoundFetchExpression(decl.initializer, nextFetch);
							if (isConst && rhsHasFetch) nextFetch.add(decl.name.text);
							else if (rhsHasFetch && !decl.name.text.startsWith("_")) nextFetch.add(decl.name.text);
							else nextFetch.delete(decl.name.text);
						} else {
							for (const nm of collectBindingNames(decl.name)) nextFetch.delete(nm);
						}
					}
				}
				walk(stmt, node, nextTracked, nextFetch, inConsole);
			}
			return;
		}

		if (
			ts.isFunctionDeclaration(node) ||
			ts.isFunctionExpression(node) ||
			ts.isArrowFunction(node) ||
			ts.isMethodDeclaration(node) ||
			ts.isConstructorDeclaration(node)
		) {
			const nextTracked = new Set(activeTracked);
			const nextFetch = new Set(activeFetchNames);
			if (node.name && ts.isIdentifier(node.name)) {
				nextTracked.delete(node.name.text);
				nextFetch.delete(node.name.text);
			}
			for (const param of node.parameters) {
				for (const nm of collectBindingNames(param.name)) {
					nextTracked.delete(nm);
					if (
						ts.isIdentifier(param.name) &&
						param.initializer &&
						isBoundFetchExpression(param.initializer, nextFetch)
					) {
						nextFetch.add(nm);
					} else {
						nextFetch.delete(nm);
					}
				}
			}
			if (node.body) {
				walk(node.body, node, nextTracked, nextFetch, inConsole);
			}
			return;
		}

		if (ts.isCatchClause(node) && node.variableDeclaration) {
			const nextTracked = new Set(activeTracked);
			const nextFetch = new Set(activeFetchNames);
			for (const nm of collectBindingNames(node.variableDeclaration.name)) {
				nextTracked.delete(nm);
				nextFetch.delete(nm);
			}
			walk(node.block, node, nextTracked, nextFetch, inConsole);
			return;
		}

		if (ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node)) {
			const nextTracked = new Set(activeTracked);
			const nextFetch = new Set(activeFetchNames);
			if (node.initializer && ts.isVariableDeclarationList(node.initializer)) {
				for (const decl of node.initializer.declarations) {
					for (const nm of collectBindingNames(decl.name)) {
						nextTracked.delete(nm);
						nextFetch.delete(nm);
					}
				}
			}
			ts.forEachChild(node, (child) => {
				if (child === node.initializer) {
					walk(child, node, activeTracked, activeFetchNames, inConsole);
				} else {
					walk(child, node, nextTracked, nextFetch, inConsole);
				}
			});
			return;
		}

		if (ts.isCallExpression(node)) {
			const callConsole = inConsole || isConsoleCall(node);
			const cname = calleeName(node.expression);
			const isFetch = isHttpFetchCallee(node.expression, activeFetchNames);
			const wrapper = !isFetch && cname !== null ? allWrappers.get(cname) : null;
			const directUrlArg = isFetch
				? node.arguments[0]
				: wrapper
					? extractWrapperUrlArgNode(node, wrapper)
					: undefined;
			const unwrappedUrlArg = directUrlArg !== undefined ? unwrapTypeExpr(directUrlArg) : undefined;
			if (
				unwrappedUrlArg &&
				ts.isIdentifier(unwrappedUrlArg) &&
				activeTracked.has(unwrappedUrlArg.text)
			) {
				const entry = candidates.get(unwrappedUrlArg.text);
				if (entry) entry.fetchUses += 1;
				ts.forEachChild(node, (child) => {
					if (child === directUrlArg) return;
					walk(child, node, activeTracked, activeFetchNames, callConsole);
				});
				return;
			}
			// Also recognize `const url = ...; fetch(resolveApiUrl(url))`
			if (
				unwrappedUrlArg &&
				ts.isCallExpression(unwrappedUrlArg) &&
				unwrappedUrlArg.arguments.length >= 1 &&
				URL_WRAPPER_NAMES.has(calleeName(unwrappedUrlArg.expression) ?? "")
			) {
				const innerArg = unwrapTypeExpr(unwrappedUrlArg.arguments[0]);
				if (innerArg && ts.isIdentifier(innerArg) && activeTracked.has(innerArg.text)) {
					const entry = candidates.get(innerArg.text);
					if (entry) entry.fetchUses += 1;
					ts.forEachChild(node, (child) => {
						if (child === directUrlArg) return;
						walk(child, node, activeTracked, activeFetchNames, callConsole);
					});
					return;
				}
			}
			ts.forEachChild(node, (child) =>
				walk(child, node, activeTracked, activeFetchNames, callConsole),
			);
			return;
		}

		if (ts.isIdentifier(node) && activeTracked.has(node.text) && isIdentifierValueRef(parent, node)) {
			if (!inConsole) {
				const entry = candidates.get(node.text);
				if (entry) entry.escaped = true;
			}
			return;
		}

		if (ts.isVariableDeclaration(node)) {
			const entry = ts.isIdentifier(node.name) ? candidates.get(node.name.text) : null;
			if (entry && entry.decl === node) {
				// MUST still walk the initializer! Otherwise `const res = await fetch(url, ...)`
				// (<= 400 chars) hides the `fetch(url)` call and `const alias = url` hides the escape.
				if (node.initializer) {
					walk(node.initializer, node, activeTracked, activeFetchNames, inConsole);
				}
				return;
			}
		}

		ts.forEachChild(node, (child) => walk(child, node, activeTracked, activeFetchNames, inConsole));
	};

	const walkFetchNames = new Set(baseFetchNames);
	for (const stmt of scopeNode.statements) {
		if (ts.isVariableStatement(stmt)) {
			for (const decl of stmt.declarationList.declarations) {
				if (ts.isIdentifier(decl.name) && decl.initializer !== undefined) {
					if (isBoundFetchExpression(decl.initializer, walkFetchNames)) {
						walkFetchNames.add(decl.name.text);
					} else {
						walkFetchNames.delete(decl.name.text);
					}
				}
			}
		}
		walk(stmt, scopeNode, candidateNames, walkFetchNames, false);
	}

	const spans = [];
	for (const entry of candidates.values()) {
		if (entry.fetchUses > 0 && !entry.escaped) {
			spans.push(entry.span);
		}
	}
	return spans;
}

/**
 * Вызовы клиента к своему серверу.
 *
 * Возвращает три набора, и все три обязаны попасть в отчёт:
 *  - `calls` — разобранные вызовы `fetch` с методом и адресом;
 *  - `references` — любое другое упоминание адреса в коде (не в комментарии):
 *    `<a href={…}>` на выгрузку, `new WebSocket(…)`, `window.open(…)`. Это
 *    настоящие пользователи маршрута, и считать такой маршрут мёртвым нельзя;
 *  - `unresolved` — вызовы `fetch`, чей адрес собран вне вызова. Про них
 *    сказать нельзя НИЧЕГО, и они печатаются как НЕИЗВЕСТНО, а не приписываются
 *    к «никто не зовёт».
 */
const resolvedImportCache = new Map();

function resolveImportTarget(fromFile, specifier) {
	if (!specifier.startsWith(".")) return null;
	const cacheKey = `${fromFile}\0${specifier}`;
	if (resolvedImportCache.has(cacheKey)) {
		return resolvedImportCache.get(cacheKey);
	}
	const base = path.resolve(path.dirname(fromFile), specifier);
	const stripped = base.replace(/\.(js|mjs|cjs|ts|tsx)$/, "");
	const candidates = [
		base,
		`${stripped}.ts`,
		`${stripped}.tsx`,
		`${stripped}.js`,
		`${stripped}.mjs`,
		`${stripped}.cjs`,
		path.join(base, "index.ts"),
		path.join(base, "index.tsx"),
		path.join(base, "index.js"),
	];
	const resolved =
		candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile()) ??
		null;
	resolvedImportCache.set(cacheKey, resolved);
	return resolved;
}

function extractLocalUrlHelpers(parsed, fileConstants = null) {
	const helpers = new Map();
	const registerFn = (name, params, body, isExported = false) => {
		if (!name || !body) return;
		const returnExprs = [];
		const localConsts = [];
		if (ts.isBlock(body)) {
			const collectBlock = (node) => {
				if (
					node !== body &&
					(ts.isFunctionDeclaration(node) ||
						ts.isArrowFunction(node) ||
						ts.isFunctionExpression(node))
				) {
					return;
				}
				if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
					localConsts.push([node.name.text, node.initializer]);
				}
				if (ts.isReturnStatement(node) && node.expression) {
					returnExprs.push(node.expression);
				}
				ts.forEachChild(node, collectBlock);
			};
			collectBlock(body);
		} else {
			returnExprs.push(body);
		}
		if (returnExprs.length === 0) return;
		const fullBodyText = body.getText(parsed);
		if (
			!fullBodyText.includes("/api") &&
			!fullBodyText.includes("PATH") &&
			!fullBodyText.includes("URL") &&
			!URL_WRAPPER_NAMES.has(name) &&
			!name.toLowerCase().includes("url") &&
			!name.toLowerCase().includes("endpoint") &&
			!name.toLowerCase().includes("path")
		) {
			return;
		}
		const paramNames = params.map((p) => (ts.isIdentifier(p.name) ? p.name.text : null));
		const objPropReturnExprs = new Map();
		for (const retExpr of returnExprs) {
			const unwrappedRet = unwrapTypeExpr(retExpr);
			if (unwrappedRet && ts.isObjectLiteralExpression(unwrappedRet)) {
				for (const prop of unwrappedRet.properties) {
					if (ts.isShorthandPropertyAssignment(prop)) {
						const arr = objPropReturnExprs.get(prop.name.text) ?? [];
						arr.push(prop.name);
						objPropReturnExprs.set(prop.name.text, arr);
					} else if (ts.isPropertyAssignment(prop) && (ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name))) {
						const key = prop.name.text;
						const arr = objPropReturnExprs.get(key) ?? [];
						arr.push(prop.initializer);
						objPropReturnExprs.set(key, arr);
					}
				}
			}
		}
		helpers.set(name, {
			params: paramNames,
			returnExprs,
			objPropReturnExprs,
			localConsts,
			fileConstants,
			exported: isExported,
			hasFixedApiLiteral: fullBodyText.includes("/api/"),
		});
	};

	const visit = (node) => {
		if (ts.isFunctionDeclaration(node) && node.name && node.body) {
			registerFn(node.name.text, node.parameters, node.body, isExportedStatement(node));
		} else if (ts.isVariableStatement(node)) {
			const isExp = isExportedStatement(node);
			for (const decl of node.declarationList.declarations) {
				if (
					ts.isIdentifier(decl.name) &&
					decl.initializer &&
					(ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
				) {
					registerFn(decl.name.text, decl.initializer.parameters, decl.initializer.body, isExp);
				}
			}
		}
		ts.forEachChild(node, visit);
	};
	ts.forEachChild(parsed, visit);
	return helpers;
}

function isExportedStatement(node) {
	return Boolean(
		node.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword),
	);
}

function matchParamRef(expr, paramRefsByName, localUrlFns, localVarExprs, depth = 0) {
	if (depth > 8) return null;
	const cur = unwrapTypeExpr(expr);
	if (!cur) return null;
	if (ts.isIdentifier(cur)) {
		if (paramRefsByName.has(cur.text)) {
			return paramRefsByName.get(cur.text);
		}
		if (localVarExprs?.has(cur.text)) {
			return matchParamRef(localVarExprs.get(cur.text), paramRefsByName, localUrlFns, localVarExprs, depth + 1);
		}
		return null;
	}
	if (ts.isPropertyAccessExpression(cur)) {
		if (cur.name.text === "current") {
			return matchParamRef(cur.expression, paramRefsByName, localUrlFns, localVarExprs, depth + 1);
		}
		const baseRef = matchParamRef(cur.expression, paramRefsByName, localUrlFns, localVarExprs, depth + 1);
		if (baseRef?.kind === "param") {
			return { kind: "paramProp", index: baseRef.index, propPath: [cur.name.text] };
		}
		if (baseRef?.kind === "paramProp") {
			return {
				kind: "paramProp",
				index: baseRef.index,
				propPath: [...baseRef.propPath, cur.name.text],
			};
		}
	}
	// Keep this guard tightly scoped to avoid misclassifying orchestration functions
	// as pass-through HTTP wrappers when a concrete `/api/` fallback argument is present.
	if (ts.isCallExpression(cur)) {
		const name = calleeName(cur.expression);
		const urlFn = name !== null ? localUrlFns?.get(name) : undefined;
		const hasConcreteApiFallbackArg =
			cur.arguments.length > 1 &&
			cur.arguments.slice(1).some((arg) =>
				resolveExprCandidates(arg, null, localUrlFns).some((c) => c.includes("/api/")),
			);
		if (
			name !== null &&
			(name === "useRef" ||
				URL_WRAPPER_NAMES.has(name) ||
				name === "rewriteApiRequestInput" ||
				(urlFn && !urlFn.hasFixedApiLiteral && !hasConcreteApiFallbackArg)) &&
			cur.arguments.length > 0
		) {
			return matchParamRef(cur.arguments[0], paramRefsByName, localUrlFns, localVarExprs, depth + 1);
		}
		const calleeRef = matchParamRef(cur.expression, paramRefsByName, localUrlFns, localVarExprs, depth + 1);
		if (calleeRef) return calleeRef;
	}
	if (ts.isConditionalExpression(cur)) {
		return (
			matchParamRef(cur.whenTrue, paramRefsByName, localUrlFns, localVarExprs, depth + 1) ??
			matchParamRef(cur.whenFalse, paramRefsByName, localUrlFns, localVarExprs, depth + 1)
		);
	}
	if (
		ts.isTemplateExpression(cur) &&
		cur.head.text === "" &&
		cur.templateSpans.length === 2 &&
		cur.templateSpans[0].literal.text === "" &&
		cur.templateSpans[1].literal.text === ""
	) {
		const tailRef = matchParamRef(
			cur.templateSpans[1].expression,
			paramRefsByName,
			localUrlFns,
			localVarExprs,
			depth + 1,
		);
		if (tailRef) return tailRef;
	}
	return null;
}

function inferMethodSpecFromInit(initNode, paramRefsByName, localUrlFns, localVarExprs) {
	if (initNode === undefined) return { kind: "fixed", methods: ["GET"] };
	const cur = unwrapTypeExpr(initNode);
	if (!cur) return { kind: "unknown" };
	if (ts.isIdentifier(cur)) {
		const ref = paramRefsByName.get(cur.text);
		if (ref?.kind === "param") {
			return { kind: "initParam", index: ref.index };
		}
		if (localVarExprs?.has(cur.text)) {
			return inferMethodSpecFromInit(localVarExprs.get(cur.text), paramRefsByName, localUrlFns, localVarExprs);
		}
		return { kind: "unknown" };
	}
	if (ts.isObjectLiteralExpression(cur)) {
		let hasUnsafeSpread = false;
		let spreadInitParamIndex = null;
		for (const prop of cur.properties) {
			if (ts.isSpreadAssignment(prop)) {
				const spreadRef = matchParamRef(
					prop.expression,
					paramRefsByName,
					localUrlFns,
					localVarExprs,
				);
				if (spreadRef?.kind === "param") {
					if (spreadInitParamIndex === null) {
						spreadInitParamIndex = spreadRef.index;
					} else {
						hasUnsafeSpread = true;
					}
					continue;
				}
				if (spreadCanContainMethod(prop.expression)) hasUnsafeSpread = true;
				continue;
			}
			let key = null;
			let valExpr = null;
			if (ts.isShorthandPropertyAssignment(prop)) {
				key = prop.name.text;
				valExpr = prop.name;
			} else if (ts.isPropertyAssignment(prop)) {
				key =
					ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name)
						? prop.name.text
						: null;
				valExpr = prop.initializer;
			}
			if (key !== "method" || !valExpr) continue;
			const paramRef = matchParamRef(valExpr, paramRefsByName, localUrlFns, localVarExprs);
			if (paramRef?.kind === "param") {
				return { kind: "methodParam", index: paramRef.index };
			}
			if (paramRef?.kind === "paramProp") {
				return { kind: "initProp", index: paramRef.index, propPath: paramRef.propPath };
			}
			const fixed = resolveExprCandidates(valExpr, null, localUrlFns)
				.map((v) => v.trim().toUpperCase())
				.filter((v) => VALID_HTTP_METHODS.has(v));
			if (fixed.length > 0) {
				return { kind: "fixed", methods: uniqueStrings(fixed) };
			}
			return { kind: "unknown" };
		}
		if (hasUnsafeSpread) return { kind: "unknown" };
		if (spreadInitParamIndex !== null) {
			return { kind: "initParam", index: spreadInitParamIndex };
		}
		return { kind: "fixed", methods: ["GET"] };
	}
	return { kind: "unknown" };
}

function collectFunctionWrappersInFile(file, parsed, importedWrappers = new Map()) {
	const localUrlFns = extractLocalUrlHelpers(parsed);
	const wrappers = new Map();
	const exportedNames = new Set();

	const analyzeFn = (name, fnNode, isExported) => {
		if (!name || !fnNode.body) return;
		if (isExported) exportedNames.add(name);
		const paramRefsByName = new Map();
		fnNode.parameters.forEach((param, idx) => {
			if (ts.isIdentifier(param.name)) {
				paramRefsByName.set(param.name.text, { kind: "param", index: idx });
			} else if (ts.isObjectBindingPattern(param.name)) {
				for (const el of param.name.elements) {
					if (ts.isIdentifier(el.name)) {
						const propName =
							el.propertyName && ts.isIdentifier(el.propertyName)
								? el.propertyName.text
								: el.name.text;
						paramRefsByName.set(el.name.text, {
							kind: "paramProp",
							index: idx,
							propPath: [propName],
						});
					}
				}
			}
		});
		if (paramRefsByName.size === 0) return;

		const localVarExprs = new Map();
		let detected = null;

		const scanBody = (node) => {
			if (detected) return;
			if (
				node !== fnNode &&
				(ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node))
			) {
				return;
			}
			if (
				node !== fnNode &&
				(ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
				node.parameters.length > 0
			) {
				const shadowsParam = node.parameters.some(
					(p) => ts.isIdentifier(p.name) && paramRefsByName.has(p.name.text),
				);
				if (shadowsParam) return;
			}
			if (ts.isVariableDeclaration(node) && node.initializer) {
				if (ts.isIdentifier(node.name)) {
					localVarExprs.set(node.name.text, node.initializer);
				} else if (ts.isObjectBindingPattern(node.name)) {
					const baseRef = matchParamRef(node.initializer, paramRefsByName, localUrlFns, localVarExprs);
					for (const el of node.name.elements) {
						if (ts.isIdentifier(el.name)) {
							const srcProp =
								el.propertyName && ts.isIdentifier(el.propertyName)
									? el.propertyName.text
									: el.name.text;
							if (baseRef?.kind === "param") {
								paramRefsByName.set(el.name.text, {
									kind: "paramProp",
									index: baseRef.index,
									propPath: [srcProp],
								});
							} else if (baseRef?.kind === "paramProp") {
								paramRefsByName.set(el.name.text, {
									kind: "paramProp",
									index: baseRef.index,
									propPath: [...baseRef.propPath, srcProp],
								});
							}
						}
					}
				}
			}
			if (ts.isCallExpression(node)) {
				const callee = calleeName(node.expression);
				if (isHttpFetchCallee(node.expression) && node.arguments.length >= 1) {
					const urlParam = matchParamRef(
						node.arguments[0],
						paramRefsByName,
						localUrlFns,
						localVarExprs,
					);
					if (urlParam) {
						detected = {
							name,
							file,
							exported: isExported,
							urlParam,
							methodSpec: inferMethodSpecFromInit(
								node.arguments[1],
								paramRefsByName,
								localUrlFns,
								localVarExprs,
							),
						};
						return;
					}
				} else if (callee !== null && (wrappers.has(callee) || importedWrappers.has(callee))) {
					const inner = wrappers.get(callee) ?? importedWrappers.get(callee);
					const innerUrlRes = extractWrapperUrlArgWithRemainder(node, inner);
					let urlParam = innerUrlRes
						? matchParamRef(innerUrlRes.node, paramRefsByName, localUrlFns, localVarExprs)
						: null;
					if (urlParam && innerUrlRes?.remainingPath?.length) {
						urlParam =
							urlParam.kind === "param"
								? {
										kind: "paramProp",
										index: urlParam.index,
										propPath: innerUrlRes.remainingPath,
									}
								: {
										kind: "paramProp",
										index: urlParam.index,
										propPath: [...urlParam.propPath, ...innerUrlRes.remainingPath],
									};
					}
					if (urlParam) {
						let methodSpec = inner.methodSpec;
						if (inner.methodSpec.kind === "methodParam") {
							const mArg = node.arguments[inner.methodSpec.index];
							const mParam = mArg
								? matchParamRef(mArg, paramRefsByName, localUrlFns, localVarExprs)
								: null;
							if (mParam?.kind === "param") {
								methodSpec = { kind: "methodParam", index: mParam.index };
							} else if (mParam?.kind === "paramProp") {
								methodSpec = { kind: "initProp", index: mParam.index, propPath: mParam.propPath };
							}
						} else if (inner.methodSpec.kind === "initProp") {
							const mRes = extractObjectPropPathWithRemainder(
								node.arguments[inner.methodSpec.index],
								inner.methodSpec.propPath,
							);
							const mParam = mRes
								? matchParamRef(mRes.node, paramRefsByName, localUrlFns, localVarExprs)
								: null;
							if (mParam) {
								if (mRes.remainingPath.length > 0) {
									methodSpec = {
										kind: "initProp",
										index: mParam.index,
										propPath:
											mParam.kind === "param"
												? mRes.remainingPath
												: [...mParam.propPath, ...mRes.remainingPath],
									};
								} else if (mParam.kind === "param") {
									methodSpec = { kind: "methodParam", index: mParam.index };
								} else if (mParam.kind === "paramProp") {
									methodSpec = { kind: "initProp", index: mParam.index, propPath: mParam.propPath };
								}
							}
						} else if (inner.methodSpec.kind === "initParam") {
							methodSpec = inferMethodSpecFromInit(
								node.arguments[inner.methodSpec.index],
								paramRefsByName,
								localUrlFns,
								localVarExprs,
							);
						}
						detected = {
							name,
							file,
							exported: isExported,
							urlParam,
							methodSpec,
						};
						return;
					}
				}
			}
			ts.forEachChild(node, scanBody);
		};
		scanBody(fnNode.body);
		if (detected) {
			wrappers.set(name, detected);
		}
	};

	const walkTop = (node) => {
		if (ts.isFunctionDeclaration(node) && node.name) {
			analyzeFn(node.name.text, node, isExportedStatement(node));
		} else if (ts.isVariableStatement(node)) {
			const isExp = isExportedStatement(node);
			for (const decl of node.declarationList.declarations) {
				if (
					ts.isIdentifier(decl.name) &&
					decl.initializer &&
					(ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
				) {
					analyzeFn(decl.name.text, decl.initializer, isExp);
				}
			}
		} else if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
			const init = unwrapTypeExpr(node.initializer);
			if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
				analyzeFn(node.name.text, init, false);
			}
		}
		ts.forEachChild(node, walkTop);
	};
	ts.forEachChild(parsed, walkTop);

	return { wrappers, exportedNames };
}

function extractObjectPropPathWithRemainder(rootExpr, propPath) {
	let cur = unwrapTypeExpr(rootExpr);
	if (!cur) return undefined;
	for (let i = 0; i < propPath.length; i++) {
		const keyName = propPath[i];
		if (!cur || !ts.isObjectLiteralExpression(cur)) {
			return { node: cur, remainingPath: propPath.slice(i) };
		}
		let found = undefined;
		for (const prop of cur.properties) {
			if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === keyName) {
				found = prop.name;
				break;
			}
			if (ts.isPropertyAssignment(prop)) {
				const key =
					ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name)
						? prop.name.text
						: null;
				if (key === keyName) {
					found = prop.initializer;
					break;
				}
			}
		}
		if (found === undefined) return undefined;
		cur = unwrapTypeExpr(found);
	}
	return { node: cur, remainingPath: [] };
}

function extractObjectPropPath(rootExpr, propPath) {
	const res = extractObjectPropPathWithRemainder(rootExpr, propPath);
	if (!res || res.remainingPath.length > 0) return undefined;
	return res.node;
}

function extractWrapperUrlArgWithRemainder(callNode, wrapper) {
	const arg = callNode.arguments[wrapper.urlParam.index];
	if (!arg) return undefined;
	if (wrapper.urlParam.kind === "param") {
		return { node: arg, remainingPath: [] };
	}
	return extractObjectPropPathWithRemainder(arg, wrapper.urlParam.propPath);
}

function extractWrapperUrlArgNode(callNode, wrapper) {
	const arg = callNode.arguments[wrapper.urlParam.index];
	if (!arg) return undefined;
	if (wrapper.urlParam.kind === "param") return arg;
	return extractObjectPropPath(arg, wrapper.urlParam.propPath);
}

function resolveWrapperMethods(callNode, wrapper, resolve, initScope, localUrlFns) {
	const spec = wrapper.methodSpec;
	if (spec.kind === "fixed") return spec.methods;
	if (spec.kind === "methodParam") {
		const mArg = callNode.arguments[spec.index];
		const resolved = resolveExprCandidates(mArg, resolve, localUrlFns)
			.map((v) => v.trim().toUpperCase())
			.filter((v) => VALID_HTTP_METHODS.has(v));
		return resolved.length > 0 ? uniqueStrings(resolved) : null;
	}
	if (spec.kind === "initParam") {
		return methodsFromInitCandidates(
			callNode.arguments[spec.index],
			resolve,
			initScope,
			localUrlFns,
		);
	}
	if (spec.kind === "initProp") {
		const val = extractObjectPropPath(callNode.arguments[spec.index], spec.propPath);
		if (val) {
			const resolved = resolveExprCandidates(val, resolve, localUrlFns)
				.map((v) => v.trim().toUpperCase())
				.filter((v) => VALID_HTTP_METHODS.has(v));
			return resolved.length > 0 ? uniqueStrings(resolved) : null;
		}
		return null;
	}
	return null;
}

export function collectClientUsage() {
	const webFiles = sourceFiles(webSourceRoot, [".ts", ".tsx"]);
	const electronFiles = sourceFiles(electronRoot, [
		".ts",
		".tsx",
		".js",
		".mjs",
		".cjs",
	]);
	const cloudRelayFiles = sourceFiles(cloudRelaySourceRoot, [
		".ts",
		".tsx",
		".js",
		".mjs",
		".cjs",
	]);
	const binFiles = sourceFiles(binRoot, [".ts", ".js", ".mjs", ".cjs"]);
	const n8nFiles = sourceFiles(n8nNodesRoot, [".ts", ".js", ".mjs"]);
	// Native Android Capacitor sources only — exclude compiled web bundle copy in assets/public
	const androidPublicAssetsDir = path.join(
		androidRoot,
		"app",
		"src",
		"main",
		"assets",
		"public",
	);
	const androidNativeFiles = sourceFiles(
		path.join(androidRoot, "app", "src", "main"),
		[".java", ".kt", ".xml", ".json"],
		{ excludeDirPaths: [androidPublicAssetsDir] },
	);

	const files = [
		...webFiles,
		...electronFiles,
		...cloudRelayFiles,
		...binFiles,
		...n8nFiles,
	];
	const parsedEntries = [];
	const skippedEntries = [];
	const exportedWrappersByFile = new Map();
	const exportedConstantsByFile = new Map();
	const exportedUrlFnsByFile = new Map();

	for (const file of files) {
		const source = readFileSync(file, "utf8");
		const hasFastSignal =
			source.includes("/api") ||
			source.includes("fetch") ||
			source.includes("settingsGet") ||
			source.includes("settingsMutate") ||
			source.includes("settingsDownload") ||
			source.includes("settingsRequest") ||
			source.includes("settingsOpenEventStream") ||
			source.includes("postDocumentMutation") ||
			source.includes("postLoyaltyJson") ||
			source.includes("requestStaffMutation");
		const hasPotentialExportOrWrapper =
			hasFastSignal ||
			/export\s+(?:\*|\{)/.test(source) ||
			/\b(?:requestJson|apiFetch|apiRequest|useClinicMutation|useClinicQuery|fetchJson|httpGet|httpPost|httpPut|httpPatch|httpDelete)\b/.test(source) ||
			/(?:Api|Client|Transport|Http|Service)\.[cm]?[jt]sx?$/.test(file);
		if (!hasPotentialExportOrWrapper) {
			skippedEntries.push({ file, source });
			continue;
		}
		const parsed = parseSource(file, source);
		parsedEntries.push({ file, source, parsed });
	}

	// Pass 0: exported constants & URL helper functions (plus local file constants)
	for (const entry of parsedEntries) {
		const modConsts = new Map();
		const expConsts = new Map();
		const preUrlFns = extractLocalUrlHelpers(entry.parsed, modConsts);
		for (const stmt of entry.parsed.statements) {
			if (!ts.isVariableStatement(stmt)) continue;
			const isExp = isExportedStatement(stmt);
			for (const decl of stmt.declarationList.declarations) {
				if (!ts.isIdentifier(decl.name) || decl.initializer === undefined) continue;
				const cands = resolveExprCandidates(decl.initializer, modConsts, preUrlFns);
				if (cands.length > 0) {
					modConsts.set(decl.name.text, cands);
					if (isExp && cands.some((c) => c.includes("/api"))) {
						expConsts.set(decl.name.text, cands);
					}
				}
			}
		}
		if (expConsts.size > 0) exportedConstantsByFile.set(entry.file, expConsts);

		const expUrlFns = new Map();
		for (const [fnName, desc] of preUrlFns) {
			if (desc.exported) expUrlFns.set(fnName, desc);
		}
		if (expUrlFns.size > 0) exportedUrlFnsByFile.set(entry.file, expUrlFns);
	}

	// Propagate barrel re-exports (export { ... } from "...", export * from "...", or import+export { ... }) up to 5 hops
	for (let hop = 0; hop < 5; hop++) {
		let changed = false;
		for (const entry of parsedEntries) {
			for (const stmt of entry.parsed.statements) {
				if (!ts.isExportDeclaration(stmt)) continue;
				if (!stmt.moduleSpecifier) {
					if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
						const propagateLocalReexport = (registry) => {
							const imported = collectImportedMap(entry.file, entry.parsed, registry);
							if (imported.size === 0) return;
							let dstMap = registry.get(entry.file);
							for (const el of stmt.exportClause.elements) {
								const orig = el.propertyName ? el.propertyName.text : el.name.text;
								const expName = el.name.text;
								const val = imported.get(orig);
								if (val !== undefined) {
									if (!dstMap) {
										dstMap = new Map();
										registry.set(entry.file, dstMap);
									}
									if (!dstMap.has(expName)) {
										dstMap.set(expName, val);
										changed = true;
									}
								}
							}
						};
						propagateLocalReexport(exportedConstantsByFile);
						propagateLocalReexport(exportedUrlFnsByFile);
					}
					continue;
				}
				if (!ts.isStringLiteral(stmt.moduleSpecifier)) continue;
				const target = resolveImportTarget(entry.file, stmt.moduleSpecifier.text);
				if (!target) continue;
				const propagateMap = (registry) => {
					const srcMap = registry.get(target);
					if (!srcMap) return;
					let dstMap = registry.get(entry.file);
					if (!dstMap) {
						dstMap = new Map();
						registry.set(entry.file, dstMap);
					}
					if (!stmt.exportClause) {
						for (const [k, v] of srcMap) {
							if (!dstMap.has(k)) {
								dstMap.set(k, v);
								changed = true;
							}
						}
					} else if (ts.isNamedExports(stmt.exportClause)) {
						for (const el of stmt.exportClause.elements) {
							const orig = el.propertyName ? el.propertyName.text : el.name.text;
							const expName = el.name.text;
							const val = srcMap.get(orig);
							if (val !== undefined && !dstMap.has(expName)) {
								dstMap.set(expName, val);
								changed = true;
							}
						}
					}
				};
				propagateMap(exportedConstantsByFile);
				propagateMap(exportedUrlFnsByFile);
			}
		}
		if (!changed) break;
	}

	for (const entry of parsedEntries) {
		const { wrappers } = collectFunctionWrappersInFile(entry.file, entry.parsed);
		if (wrappers.size > 0) {
			const expMap = new Map();
			for (const [name, desc] of wrappers) {
				if (desc.exported) expMap.set(name, desc);
			}
			if (expMap.size > 0) exportedWrappersByFile.set(entry.file, expMap);
		}
	}

	for (const entry of parsedEntries) {
		const imported = collectImportedMap(entry.file, entry.parsed, exportedWrappersByFile);
		const { wrappers } = collectFunctionWrappersInFile(entry.file, entry.parsed, imported);
		if (wrappers.size > 0) {
			const expMap = exportedWrappersByFile.get(entry.file) ?? new Map();
			for (const [name, desc] of wrappers) {
				if (desc.exported && !expMap.has(name)) expMap.set(name, desc);
			}
			if (expMap.size > 0) exportedWrappersByFile.set(entry.file, expMap);
		}
	}

	// Propagate barrel re-exports for wrappers
	for (let hop = 0; hop < 3; hop++) {
		let changed = false;
		for (const entry of parsedEntries) {
			for (const stmt of entry.parsed.statements) {
				if (!ts.isExportDeclaration(stmt) || !stmt.moduleSpecifier || !ts.isStringLiteral(stmt.moduleSpecifier)) {
					continue;
				}
				const target = resolveImportTarget(entry.file, stmt.moduleSpecifier.text);
				if (!target) continue;
				const srcMap = exportedWrappersByFile.get(target);
				if (!srcMap) continue;
				let dstMap = exportedWrappersByFile.get(entry.file);
				if (!dstMap) {
					dstMap = new Map();
					exportedWrappersByFile.set(entry.file, dstMap);
				}
				if (!stmt.exportClause) {
					for (const [k, v] of srcMap) {
						if (!dstMap.has(k)) {
							dstMap.set(k, v);
							changed = true;
						}
					}
				} else if (ts.isNamedExports(stmt.exportClause)) {
					for (const el of stmt.exportClause.elements) {
						const orig = el.propertyName ? el.propertyName.text : el.name.text;
						const expName = el.name.text;
						const val = srcMap.get(orig);
						if (val !== undefined && !dstMap.has(expName)) {
							dstMap.set(expName, val);
							changed = true;
						}
					}
				}
			}
		}
		if (!changed) break;
	}

	// Phase 2 (soundness closure): pull in any skipped file that imports/references a discovered
	// exported wrapper, API constant, or URL helper (e.g. `warmAtmosphereAssetCache(activeAvifUrl)`).
	if (skippedEntries.length > 0) {
		const knownSymbols = new Set();
		for (const registry of [exportedWrappersByFile, exportedConstantsByFile, exportedUrlFnsByFile]) {
			for (const map of registry.values()) {
				for (const name of map.keys()) {
					if (name.length >= 4) knownSymbols.add(name);
				}
			}
		}
		if (knownSymbols.size > 0) {
			const escaped = [...knownSymbols]
				.sort((a, b) => b.length - a.length)
				.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
			const symRe = new RegExp(`\\b(?:${escaped.join("|")})\\b`);
			for (const skipped of skippedEntries) {
				if (skipped.source.includes("import") && symRe.test(skipped.source)) {
					parsedEntries.push({
						file: skipped.file,
						source: skipped.source,
						parsed: parseSource(skipped.file, skipped.source),
					});
				}
			}
		}
	}

	// Collect exported function/hook call-site /api/ parameter hints across 2 hops (e.g., apiBaseUrl = "/api/public/booking")
	const fnParamDefaultsByFile = new Map();
	for (const entry of parsedEntries) {
		const modConsts = new Map([
			...(exportedConstantsByFile.get(entry.file) ?? []),
			...collectImportedMap(entry.file, entry.parsed, exportedConstantsByFile),
		]);
		const fnDefaults = new Map();
		const registerDefaults = (fnName, fnNode) => {
			if (!fnName) return;
			const paramMap = new Map();
			for (const p of fnNode.parameters) {
				if (ts.isIdentifier(p.name) && p.initializer) {
					const vals = resolveExprCandidates(p.initializer, modConsts);
					if (vals.some((v) => v.includes("/api/"))) paramMap.set(p.name.text, vals);
				} else if (ts.isObjectBindingPattern(p.name)) {
					for (const el of p.name.elements) {
						if (ts.isIdentifier(el.name) && el.initializer) {
							const propName =
								el.propertyName && ts.isIdentifier(el.propertyName)
									? el.propertyName.text
									: el.name.text;
							const vals = resolveExprCandidates(el.initializer, modConsts);
							if (vals.some((v) => v.includes("/api/"))) paramMap.set(propName, vals);
						}
					}
				}
			}
			if (fnNode.body && ts.isBlock(fnNode.body)) {
				for (const stmt of fnNode.body.statements) {
					if (!ts.isVariableStatement(stmt)) continue;
					for (const decl of stmt.declarationList.declarations) {
						if (ts.isObjectBindingPattern(decl.name)) {
							for (const el of decl.name.elements) {
								if (ts.isIdentifier(el.name) && el.initializer) {
									const propName =
										el.propertyName && ts.isIdentifier(el.propertyName)
											? el.propertyName.text
											: el.name.text;
									const vals = resolveExprCandidates(el.initializer, modConsts);
									if (vals.some((v) => v.includes("/api/"))) paramMap.set(propName, vals);
								}
							}
						}
					}
				}
			}
			if (paramMap.size > 0) fnDefaults.set(fnName, paramMap);
		};
		for (const stmt of entry.parsed.statements) {
			if (ts.isFunctionDeclaration(stmt) && stmt.name && isExportedStatement(stmt)) {
				registerDefaults(stmt.name.text, stmt);
			} else if (ts.isVariableStatement(stmt) && isExportedStatement(stmt)) {
				for (const decl of stmt.declarationList.declarations) {
					if (
						ts.isIdentifier(decl.name) &&
						decl.initializer &&
						(ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
					) {
						registerDefaults(decl.name.text, decl.initializer);
					}
				}
			}
		}
		if (fnDefaults.size > 0) fnParamDefaultsByFile.set(entry.file, fnDefaults);
	}

	const importedFnMapByFile = new Map();
	const fnSignatureParamsByKey = new Map();
	for (const entry of parsedEntries) {
		const importedFnTargets = new Map();
		for (const stmt of entry.parsed.statements) {
			if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
			const target = resolveImportTarget(entry.file, stmt.moduleSpecifier.text);
			if (!target) continue;
			const named = stmt.importClause?.namedBindings;
			if (named && ts.isNamedImports(named)) {
				for (const el of named.elements) {
					const orig = el.propertyName ? el.propertyName.text : el.name.text;
					importedFnTargets.set(el.name.text, { file: target, name: orig });
				}
			}
		}
		importedFnMapByFile.set(entry.file, importedFnTargets);
		for (const stmt of entry.parsed.statements) {
			const recordSig = (fnName, fnNode) => {
				if (!fnName) return;
				const paramNames = fnNode.parameters.map((p) =>
					ts.isIdentifier(p.name) ? p.name.text : null,
				);
				fnSignatureParamsByKey.set(`${entry.file}::${fnName}`, paramNames);
			};
			if (ts.isFunctionDeclaration(stmt) && stmt.name && isExportedStatement(stmt)) {
				recordSig(stmt.name.text, stmt);
			} else if (ts.isVariableStatement(stmt) && isExportedStatement(stmt)) {
				for (const decl of stmt.declarationList.declarations) {
					if (
						ts.isIdentifier(decl.name) &&
						decl.initializer &&
						(ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
					) {
						recordSig(decl.name.text, decl.initializer);
					}
				}
			}
		}
	}

	const fnApiParamHintsByKey = new Map();
	const fnApiParamHintsByFile = new Map();
	const setFnHintMap = (file, fnName, map) => {
		fnApiParamHintsByKey.set(`${file}::${fnName}`, map);
		let byFile = fnApiParamHintsByFile.get(file);
		if (!byFile) {
			byFile = new Map();
			fnApiParamHintsByFile.set(file, byFile);
		}
		byFile.set(fnName, map);
	};
	for (const [file, fnMap] of fnParamDefaultsByFile) {
		for (const [fnName, pMap] of fnMap) {
			setFnHintMap(file, fnName, new Map(pMap));
		}
	}
	for (let hop = 0; hop < 2; hop++) {
		for (const entry of parsedEntries) {
			if (isTestFile(entry.file)) continue;
			const importedFns = importedFnMapByFile.get(entry.file);
			if (!importedFns || importedFns.size === 0) continue;
			const modConsts = new Map([
				...(exportedConstantsByFile.get(entry.file) ?? []),
				...collectImportedMap(entry.file, entry.parsed, exportedConstantsByFile),
			]);
			const scanCalls = (node, scope, activeFnHints) => {
				if (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
					const fnName =
						ts.isFunctionDeclaration(node) && node.name ? node.name.text : null;
					const nextScope = new Map(scope);
					const selfHints = fnName ? fnApiParamHintsByKey.get(`${entry.file}::${fnName}`) : null;
					if (selfHints) {
						for (const [k, v] of selfHints) nextScope.set(k, v);
					}
					for (const p of node.parameters) {
						if (ts.isIdentifier(p.name) && p.initializer) {
							const v = resolveExprCandidates(p.initializer, nextScope);
							if (v.length > 0) nextScope.set(p.name.text, v);
						} else if (ts.isObjectBindingPattern(p.name)) {
							for (const el of p.name.elements) {
								if (ts.isIdentifier(el.name) && el.initializer) {
									const v = resolveExprCandidates(el.initializer, nextScope);
									if (v.length > 0) nextScope.set(el.name.text, v);
								}
							}
						}
					}
					ts.forEachChild(node, (c) => scanCalls(c, nextScope, selfHints ?? activeFnHints));
					return;
				}
				if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name)) {
					for (const el of node.name.elements) {
						if (ts.isIdentifier(el.name) && el.initializer) {
							const v = resolveExprCandidates(el.initializer, scope);
							if (v.length > 0) scope.set(el.name.text, v);
						}
					}
				} else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
					const init = unwrapTypeExpr(node.initializer);
					if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
						const selfHints = fnApiParamHintsByKey.get(`${entry.file}::${node.name.text}`);
						const nextScope = new Map(scope);
						if (selfHints) {
							for (const [k, v] of selfHints) nextScope.set(k, v);
						}
						for (const p of init.parameters) {
							if (ts.isIdentifier(p.name) && p.initializer) {
								const v = resolveExprCandidates(p.initializer, nextScope);
								if (v.length > 0) nextScope.set(p.name.text, v);
							} else if (ts.isObjectBindingPattern(p.name)) {
								for (const el of p.name.elements) {
									if (ts.isIdentifier(el.name) && el.initializer) {
										const v = resolveExprCandidates(el.initializer, nextScope);
										if (v.length > 0) nextScope.set(el.name.text, v);
									}
								}
							}
						}
						ts.forEachChild(init, (c) => scanCalls(c, nextScope, selfHints ?? activeFnHints));
						return;
					}
				}
				if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
					const target = importedFns.get(node.expression.text);
					if (target) {
						const targetKey = `${target.file}::${target.name}`;
						const sigParams = fnSignatureParamsByKey.get(targetKey);
						let hintMap = fnApiParamHintsByKey.get(targetKey);
						const recordHint = (paramKey, vals) => {
							if (!vals.some((v) => v.includes("/api/"))) return;
							if (!hintMap) {
								hintMap = new Map();
								setFnHintMap(target.file, target.name, hintMap);
							}
							const prev = hintMap.get(paramKey) ?? [];
							hintMap.set(paramKey, uniqueStrings([...prev, ...vals]));
						};
						node.arguments.forEach((arg, idx) => {
							const pName = sigParams?.[idx];
							if (pName) {
								recordHint(pName, resolveExprCandidates(arg, scope));
							}
							const unwrapped = unwrapTypeExpr(arg);
							if (unwrapped && ts.isObjectLiteralExpression(unwrapped)) {
								for (const prop of unwrapped.properties) {
									if (ts.isShorthandPropertyAssignment(prop)) {
										recordHint(prop.name.text, resolveExprCandidates(prop.name, scope));
									} else if (
										ts.isPropertyAssignment(prop) &&
										(ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name))
									) {
										recordHint(prop.name.text, resolveExprCandidates(prop.initializer, scope));
									}
								}
							}
						});
					}
				}
				ts.forEachChild(node, (c) => scanCalls(c, scope, activeFnHints));
			};
			ts.forEachChild(entry.parsed, (c) => scanCalls(c, new Map(modConsts), null));
		}
	}

	const calls = [];
	const references = [];
	const unresolved = [];

	for (const entry of parsedEntries) {
		const importedWrappers = collectImportedMap(
			entry.file,
			entry.parsed,
			exportedWrappersByFile,
		);
		const importedConstants = collectImportedMap(
			entry.file,
			entry.parsed,
			exportedConstantsByFile,
		);
		const importedUrlFns = collectImportedMap(
			entry.file,
			entry.parsed,
			exportedUrlFnsByFile,
		);
		const fileFnHints = fnApiParamHintsByFile.get(entry.file) ?? new Map();
		const found = clientUsageIn(entry.file, entry.source, {
			fromTest: isTestFile(entry.file),
			label: relative(entry.file),
			parsed: entry.parsed,
			importedWrappers,
			importedConstants,
			importedUrlFns,
			fileFnHints,
		});
		calls.push(...found.calls);
		references.push(...found.references);
		unresolved.push(...found.unresolved);
	}

	for (const file of androidNativeFiles) {
		const source = readFileSync(file, "utf8");
		const found = extractNonJsApiReferences(file, source, {
			fromTest: isTestFile(file),
			label: relative(file),
		});
		calls.push(...found.calls);
		references.push(...found.references);
		unresolved.push(...found.unresolved);
	}

	return {
		calls,
		references,
		unresolved,
		fileCount: files.length + androidNativeFiles.length,
		surfaceCounts: {
			web: webFiles.length,
			electron: electronFiles.length,
			android: androidNativeFiles.length,
			cloudRelay: cloudRelayFiles.length,
			cliAndPackages: binFiles.length + n8nFiles.length,
		},
	};
}

function collectImportedMap(file, parsed, exportedByFile) {
	const imported = new Map();
	for (const stmt of parsed.statements) {
		if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
		const target = resolveImportTarget(file, stmt.moduleSpecifier.text);
		if (!target) continue;
		const expMap = exportedByFile.get(target);
		if (!expMap) continue;
		const named = stmt.importClause?.namedBindings;
		if (named && ts.isNamedImports(named)) {
			for (const el of named.elements) {
				const origName = el.propertyName ? el.propertyName.text : el.name.text;
				const localName = el.name.text;
				const desc = expMap.get(origName);
				if (desc) imported.set(localName, desc);
			}
		}
	}
	return imported;
}

/**
 * Разбор одного клиентского файла. Отдельной функцией — чтобы самопроверка гейта
 * гоняла ТОТ ЖЕ код, что и дерево, на образце, а не проверяла разбор пересказом.
 */
export function clientUsageIn(
	file,
	source,
	{
		fromTest = false,
		label = file,
		parsed: preParsed = undefined,
		importedWrappers = new Map(),
		importedConstants = new Map(),
		importedUrlFns = new Map(),
		fileFnHints = new Map(),
	} = {},
) {
	const calls = [];
	const references = [];
	const unresolved = [];
	{
		const parsed = preParsed ?? parseSource(file, source);
		const where = label;
		const localUrlFns = new Map([
			...importedUrlFns,
			...extractLocalUrlHelpers(parsed),
		]);
		const { wrappers: localWrappers } = collectFunctionWrappersInFile(
			file,
			parsed,
			importedWrappers,
		);
		const allWrappers = new Map([...importedWrappers, ...localWrappers]);

		const moduleConstants = new Map(importedConstants);
		const moduleInitExprs = new Map();
		const moduleScopeExprs = new Map();
		const moduleScopedFetchNames = new Set();
		for (const statement of parsed.statements) {
			if (!ts.isVariableStatement(statement)) continue;
			for (const declaration of statement.declarationList.declarations) {
				if (
					!ts.isIdentifier(declaration.name) ||
					declaration.initializer === undefined
				)
					continue;
				if (isBoundFetchExpression(declaration.initializer, moduleScopedFetchNames)) {
					moduleScopedFetchNames.add(declaration.name.text);
				} else {
					moduleScopedFetchNames.delete(declaration.name.text);
				}
				moduleScopeExprs.set(declaration.name.text, declaration.initializer);
				if (ts.isObjectLiteralExpression(declaration.initializer)) {
					moduleInitExprs.set(declaration.name.text, declaration.initializer);
					continue;
				}
				const cands = resolveExprCandidates(
					declaration.initializer,
					moduleConstants,
					localUrlFns,
				);
				if (cands.length > 0) {
					moduleConstants.set(declaration.name.text, cands);
				}
			}
		}

		const fetchSpans = [];
		const consoleSpans = [];
		const propertyKeyPositions = new Set();
		const collectSpans = (node) => {
			if (ts.isCallExpression(node)) {
				const name = calleeName(node.expression);
				if (
					isHttpFetchCallee(node.expression) ||
					(name !== null && allWrappers.has(name))
				) {
					fetchSpans.push([node.pos, node.end]);
				}
				if (
					ts.isPropertyAccessExpression(node.expression) &&
					ts.isIdentifier(node.expression.expression) &&
					node.expression.expression.text === "console"
				) {
					consoleSpans.push([node.pos, node.end]);
				}
			}
			if (
				(ts.isPropertyAssignment(node) || ts.isPropertySignature(node)) &&
				ts.isStringLiteralLike(node.name)
			) {
				propertyKeyPositions.add(node.name.pos);
			}
			ts.forEachChild(node, collectSpans);
		};
		ts.forEachChild(parsed, collectSpans);
		const insideAnySpan = (node, spans) =>
			spans.some(([start, end]) => node.pos >= start && node.end <= end);
		const insideFetchCall = (node, extraSpans) =>
			insideAnySpan(node, fetchSpans) || insideAnySpan(node, extraSpans);
		const isNotARequest = (node) =>
			propertyKeyPositions.has(node.pos) ||
			insideAnySpan(node, consoleSpans);
		const fileHasApiOrFetch =
			source.includes("/api") ||
			source.includes("fetch") ||
			importedWrappers.size > 0;
		const moduleSuppressedSpans = fileHasApiOrFetch
			? collectFetchOnlyConstInitSpans(parsed, new Set(), allWrappers)
			: [];

		const isWrapperParamRef = (expr, wrapperParamNames, scopeExprs, depth = 0) => {
			if (!wrapperParamNames || wrapperParamNames.size === 0 || depth > 8) return false;
			const cur = unwrapTypeExpr(expr);
			if (!cur) return false;
			if (ts.isIdentifier(cur)) {
				if (wrapperParamNames.has(cur.text)) return true;
				if (scopeExprs?.has(cur.text)) {
					return isWrapperParamRef(
						scopeExprs.get(cur.text),
						wrapperParamNames,
						scopeExprs,
						depth + 1,
					);
				}
				return false;
			}
			if (ts.isPropertyAccessExpression(cur)) {
				if (cur.name.text === "current") {
					return isWrapperParamRef(cur.expression, wrapperParamNames, scopeExprs, depth + 1);
				}
				return isWrapperParamRef(cur.expression, wrapperParamNames, scopeExprs, depth + 1);
			}
			if (ts.isCallExpression(cur)) {
				const cname = calleeName(cur.expression);
				const hasConcreteApiFallbackArg =
					cur.arguments.length > 1 &&
					cur.arguments.slice(1).some((arg) =>
						resolveExprCandidates(arg, null, localUrlFns).some((c) => c.includes("/api/")),
					);
				if (
					cname !== null &&
					(cname === "useRef" ||
						URL_WRAPPER_NAMES.has(cname) ||
						cname === "rewriteApiRequestInput" ||
						(localUrlFns.has(cname) &&
							!localUrlFns.get(cname)?.hasFixedApiLiteral &&
							!hasConcreteApiFallbackArg)) &&
					cur.arguments.length > 0
				) {
					return isWrapperParamRef(
						cur.arguments[0],
						wrapperParamNames,
						scopeExprs,
						depth + 1,
					);
				}
				if (isWrapperParamRef(cur.expression, wrapperParamNames, scopeExprs, depth + 1)) {
					return true;
				}
			}
			if (ts.isConditionalExpression(cur)) {
				return (
					isWrapperParamRef(cur.whenTrue, wrapperParamNames, scopeExprs, depth + 1) ||
					isWrapperParamRef(cur.whenFalse, wrapperParamNames, scopeExprs, depth + 1)
				);
			}
			if (ts.isTemplateExpression(cur)) {
				return cur.templateSpans.some((span) =>
					isWrapperParamRef(
						span.expression,
						wrapperParamNames,
						scopeExprs,
						depth + 1,
					),
				);
			}
			return false;
		};

		const emitCallCandidates = (line, rawCandidates, methods, argNodeForUnresolved) => {
			const apiHits = [];
			let hasUnresolvedPlaceholder = false;
			for (const raw of rawCandidates) {
				const found = apiPathInside(raw);
				if (found !== null) {
					apiHits.push(found);
				} else if (raw.includes("${}")) {
					const isStaticNonApiLiteral =
						(raw.startsWith("/") &&
							!raw.startsWith("/api") &&
							!raw.startsWith("/${}") &&
							!raw.includes("/api")) ||
						/^https?:\/\/\$\{\}(?::\$\{\})?\/?$/.test(raw) ||
						raw.includes("/odata/");
					if (!isStaticNonApiLiteral) {
						hasUnresolvedPlaceholder = true;
					}
				}
			}
			if (apiHits.length > 0) {
				const methodList = methods && methods.length > 0 ? methods : [null];
				const seenEmit = new Set();
				for (const found of apiHits) {
					const normPath = normalizeRoutePath(found);
					for (const method of methodList) {
						const emitKey = `${method ?? "NULL"} ${normPath}`;
						if (seenEmit.has(emitKey)) continue;
						seenEmit.add(emitKey);
						calls.push({
							file: where,
							line,
							fromTest,
							method,
							path: normPath,
							raw: found,
						});
					}
				}
				return;
			}
			if (rawCandidates.length === 0 || hasUnresolvedPlaceholder) {
				unresolved.push({
					file: where,
					line,
					fromTest,
					expression:
						argNodeForUnresolved === undefined
							? "<без аргумента>"
							: argNodeForUnresolved
									.getText(parsed)
									.replace(/\s+/g, " ")
									.slice(0, 120),
				});
			}
		};

		const dynamicMutationVars = new Map();

		const visit = (
			node,
			scope,
			initScope,
			scopeExprs,
			activeWrapperParams,
			assignedFnName = null,
			fetchEventNames = new Set(),
			scopedFetchNames = new Set(),
			suppressedSpans = [],
		) => {
			if (ts.isBlock(node)) {
				const blockFetchNames = new Set(scopedFetchNames);
				// Fast O(N) guard: only run fetch-only const span analysis on blocks that actually
				// contain at least one fetch/wrapper call or /api literal.
				let blockNeedsConstScan = false;
				if (fileHasApiOrFetch && node.statements.length >= 2 && node.end - node.pos <= 25000) {
					const hasConst = node.statements.some(
						(s) => ts.isVariableStatement(s) && (s.declarationList.flags & ts.NodeFlags.Const) !== 0,
					);
					if (hasConst) {
						const slice = source.slice(node.pos, node.end);
						blockNeedsConstScan =
							slice.includes("fetch") ||
							slice.includes("Fetch") ||
							(allWrappers.size > 0 && slice.includes("/api"));
					}
				}
				const blockSuppressed = blockNeedsConstScan
					? [
							...suppressedSpans,
							...collectFetchOnlyConstInitSpans(node, blockFetchNames, allWrappers),
						]
					: suppressedSpans;
				for (const stmt of node.statements) {
					if (ts.isVariableStatement(stmt)) {
						for (const decl of stmt.declarationList.declarations) {
							if (ts.isIdentifier(decl.name) && decl.initializer !== undefined) {
								if (isBoundFetchExpression(decl.initializer, blockFetchNames)) {
									blockFetchNames.add(decl.name.text);
								} else {
									blockFetchNames.delete(decl.name.text);
								}
							} else {
								for (const nm of collectBindingNames(decl.name)) {
									blockFetchNames.delete(nm);
								}
							}
						}
					}
					visit(
						stmt,
						scope,
						initScope,
						scopeExprs,
						activeWrapperParams,
						null,
						fetchEventNames,
						blockFetchNames,
						blockSuppressed,
					);
				}
				return;
			}

			if (
				ts.isFunctionDeclaration(node) ||
				ts.isFunctionExpression(node) ||
				ts.isArrowFunction(node) ||
				ts.isMethodDeclaration(node) ||
				ts.isConstructorDeclaration(node)
			) {
				const nextScope = new Map(scope);
				const nextInitScope = new Map(initScope);
				const nextScopeExprs = new Map(scopeExprs);
				let nextWrapperParams = activeWrapperParams;
				const nextFetchEventNames = new Set(fetchEventNames);
				const nextScopedFetchNames = new Set(scopedFetchNames);

				const fnName =
					ts.isFunctionDeclaration(node) && node.name
						? node.name.text
						: assignedFnName;
				if (fnName) nextScopedFetchNames.delete(fnName);
				if (
					ts.isMethodDeclaration(node) &&
					ts.isIdentifier(node.name) &&
					node.name.text === "fetch" &&
					node.parameters.length > 0 &&
					ts.isIdentifier(node.parameters[0].name)
				) {
					nextWrapperParams = new Set(activeWrapperParams);
					nextWrapperParams.add(node.parameters[0].name.text);
				}
				if (fnName && localWrappers.has(fnName)) {
					const w = localWrappers.get(fnName);
					const pNode = node.parameters[w.urlParam.index];
					if (pNode) {
						nextWrapperParams = new Set(activeWrapperParams);
						if (ts.isIdentifier(pNode.name)) {
							nextWrapperParams.add(pNode.name.text);
						} else if (ts.isObjectBindingPattern(pNode.name)) {
							for (const el of pNode.name.elements) {
								if (ts.isIdentifier(el.name)) {
									nextWrapperParams.add(el.name.text);
								}
							}
						}
					}
				} else if (fnName && fileFnHints.has(fnName)) {
					for (const [hintKey, hintVals] of fileFnHints.get(fnName)) {
						nextScope.set(hintKey, hintVals);
					}
				}

				const paramDefaultWrappers = new Set();
				for (const param of node.parameters) {
					if (ts.isIdentifier(param.name)) {
						if (param.initializer) {
							if (isBoundFetchExpression(param.initializer, nextScopedFetchNames)) {
								nextScopedFetchNames.add(param.name.text);
							} else {
								nextScopedFetchNames.delete(param.name.text);
							}
							const unwrappedParamInit = unwrapTypeExpr(param.initializer);
							if (
								unwrappedParamInit &&
								(ts.isArrowFunction(unwrappedParamInit) ||
									ts.isFunctionExpression(unwrappedParamInit)) &&
								unwrappedParamInit.parameters.length > 0 &&
								ts.isIdentifier(unwrappedParamInit.parameters[0].name)
							) {
								paramDefaultWrappers.add(param);
								const defaultParamWrapperSet = new Set(nextWrapperParams);
								defaultParamWrapperSet.add(
									unwrappedParamInit.parameters[0].name.text,
								);
								visit(
									unwrappedParamInit,
									nextScope,
									nextInitScope,
									nextScopeExprs,
									defaultParamWrapperSet,
									null,
									nextFetchEventNames,
									nextScopedFetchNames,
									suppressedSpans,
								);
								continue;
							}
							const cands = resolveExprCandidates(
								param.initializer,
								nextScope,
								localUrlFns,
							);
							if (cands.length > 0) nextScope.set(param.name.text, cands);
						} else {
							nextScopedFetchNames.delete(param.name.text);
							if (!fnName || !fileFnHints.get(fnName)?.has(param.name.text)) {
								nextScope.delete(param.name.text);
							}
						}
					} else if (ts.isObjectBindingPattern(param.name)) {
						for (const el of param.name.elements) {
							if (ts.isIdentifier(el.name)) {
								if (el.initializer) {
									if (isBoundFetchExpression(el.initializer, nextScopedFetchNames)) {
										nextScopedFetchNames.add(el.name.text);
									} else {
										nextScopedFetchNames.delete(el.name.text);
									}
									const cands = resolveExprCandidates(
										el.initializer,
										nextScope,
										localUrlFns,
									);
									if (cands.length > 0) nextScope.set(el.name.text, cands);
								} else {
									nextScopedFetchNames.delete(el.name.text);
									if (!fnName || !fileFnHints.get(fnName)?.has(el.name.text)) {
										nextScope.delete(el.name.text);
									}
								}
							}
						}
					}
				}
				ts.forEachChild(node, (child) => {
					if (paramDefaultWrappers.has(child)) return;
					visit(
						child,
						nextScope,
						nextInitScope,
						nextScopeExprs,
						nextWrapperParams,
						null,
						nextFetchEventNames,
						nextScopedFetchNames,
						suppressedSpans,
					);
				});
				return;
			}

			if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
				const unwrappedInit = unwrapTypeExpr(node.initializer);
				if (
					unwrappedInit &&
					(ts.isArrowFunction(unwrappedInit) || ts.isFunctionExpression(unwrappedInit))
				) {
					visit(
						unwrappedInit,
						scope,
						initScope,
						scopeExprs,
						activeWrapperParams,
						node.name.text,
						fetchEventNames,
						scopedFetchNames,
						suppressedSpans,
					);
					return;
				}
			}

		if (ts.isVariableDeclaration(node) && node.initializer) {
			if (ts.isIdentifier(node.name)) {
				const unwrappedInit = unwrapTypeExpr(node.initializer);
				if (
					unwrappedInit &&
					(ts.isArrowFunction(unwrappedInit) || ts.isFunctionExpression(unwrappedInit))
				) {
					// Detect local pass-through fetch wrappers (`const wrapped = async (input, init) => resolvedFetch(input, init)`)
					// so their own forwarded parameter calls don't show up as bogus `unresolved` entries.
					let fnWrapperParams = activeWrapperParams;
					if (
						unwrappedInit.parameters.length >= 1 &&
						ts.isIdentifier(unwrappedInit.parameters[0].name) &&
						unwrappedInit.body &&
						isFnBodyPureFetchPassthrough(unwrappedInit, scopedFetchNames)
					) {
						fnWrapperParams = new Set(activeWrapperParams);
						fnWrapperParams.add(unwrappedInit.parameters[0].name.text);
					}
					visit(
						unwrappedInit,
						scope,
						initScope,
						scopeExprs,
						fnWrapperParams,
						node.name.text,
						fetchEventNames,
						scopedFetchNames,
						suppressedSpans,
					);
					return;
				}
					if (
						ts.isPropertyAccessExpression(unwrappedInit) &&
						ts.isIdentifier(unwrappedInit.expression) &&
						fetchEventNames.has(unwrappedInit.expression.text) &&
						unwrappedInit.name.text === "request"
					) {
						fetchEventNames.add(node.name.text);
					}
					scopeExprs.set(node.name.text, node.initializer);
					if (
						unwrappedInit &&
						(ts.isObjectLiteralExpression(unwrappedInit) ||
							ts.isConditionalExpression(unwrappedInit))
					) {
						initScope.set(node.name.text, unwrappedInit);
					}
					if (
						unwrappedInit &&
						ts.isCallExpression(unwrappedInit) &&
						calleeName(unwrappedInit.expression) === "useClinicMutation" &&
						allWrappers.has("useClinicMutation")
					) {
						const wrapper = allWrappers.get("useClinicMutation");
						const urlArg = extractWrapperUrlArgNode(unwrappedInit, wrapper);
						const unwrappedUrlArg = unwrapTypeExpr(urlArg);
						if (
							unwrappedUrlArg &&
							(ts.isArrowFunction(unwrappedUrlArg) ||
								ts.isFunctionExpression(unwrappedUrlArg)) &&
							unwrappedUrlArg.parameters.length > 0 &&
							ts.isIdentifier(unwrappedUrlArg.parameters[0].name)
						) {
							const paramName = unwrappedUrlArg.parameters[0].name.text;
							const bodyExpr = unwrapTypeExpr(unwrappedUrlArg.body);
							if (
								bodyExpr &&
								ts.isPropertyAccessExpression(bodyExpr) &&
								ts.isIdentifier(bodyExpr.expression) &&
								bodyExpr.expression.text === paramName
							) {
								const methods = resolveWrapperMethods(
									unwrappedInit,
									wrapper,
									scope,
									initScope,
									localUrlFns,
								);
								dynamicMutationVars.set(node.name.text, {
									propName: bodyExpr.name.text,
									methods,
								});
								return;
							}
						}
					}
					if (!unwrappedInit || !ts.isObjectLiteralExpression(unwrappedInit)) {
						const cands = resolveExprCandidates(
							node.initializer,
							scope,
							localUrlFns,
						);
						if (cands.length > 0) {
							scope.set(node.name.text, cands);
						}
					}
				} else if (ts.isObjectBindingPattern(node.name)) {
					const unwrappedInit = unwrapTypeExpr(node.initializer);
					let objHelperProps = null;
					if (unwrappedInit && ts.isCallExpression(unwrappedInit)) {
						const hName = calleeName(unwrappedInit.expression);
						if (hName && localUrlFns.has(hName)) {
							objHelperProps = localUrlFns.get(hName).objPropReturnExprs ?? null;
						}
					}
					for (const el of node.name.elements) {
						if (!ts.isIdentifier(el.name)) continue;
						const propName =
							el.propertyName && ts.isIdentifier(el.propertyName)
								? el.propertyName.text
								: el.name.text;
						if (objHelperProps?.has(propName)) {
							const propExprs = objHelperProps.get(propName);
							const helper = localUrlFns.get(calleeName(unwrappedInit.expression));
							const callScope = new Map([...(helper.fileConstants ?? []), ...scope]);
							helper.params.forEach((pName, idx) => {
								if (!pName) return;
								const argNode = unwrappedInit.arguments[idx];
								if (argNode) {
									const v = resolveExprCandidates(argNode, scope, localUrlFns);
									if (v.length > 0) callScope.set(pName, v);
									else callScope.delete(pName);
								}
							});
							if (helper.localConsts) {
								for (const [k, initExpr] of helper.localConsts) {
									const v = resolveExprCandidates(initExpr, callScope, localUrlFns);
									if (v.length > 0) callScope.set(k, v);
								}
							}
							const resolvedProps = uniqueStrings(
								propExprs.flatMap((expr) => resolveExprCandidates(expr, callScope, localUrlFns)),
							);
							if (resolvedProps.length > 0) scope.set(el.name.text, resolvedProps);
						}
						if (el.initializer) {
							const cands = resolveExprCandidates(el.initializer, scope, localUrlFns);
							if (cands.length > 0) scope.set(el.name.text, cands);
						}
						if (ts.isIdentifier(node.initializer)) {
							scopeExprs.set(el.name.text, node.initializer);
						}
					}
				}
			}

			if (
				ts.isBinaryExpression(node) &&
				node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
				ts.isIdentifier(node.left)
			) {
				const cands = resolveExprCandidates(node.right, scope, localUrlFns);
				if (cands.length > 0) {
					const prev = scope.get(node.left.text) ?? [];
					scope.set(node.left.text, uniqueStrings([...prev, ...cands]));
				}
			}

			if (ts.isForOfStatement(node)) {
				const loopScope = new Map(scope);
				const loopInitScope = new Map(initScope);
				const loopScopeExprs = new Map(scopeExprs);
				if (ts.isVariableDeclarationList(node.initializer)) {
					const decl = node.initializer.declarations[0];
					if (decl && ts.isIdentifier(decl.name)) {
						const cands = resolveExprCandidates(
							node.expression,
							scope,
							localUrlFns,
						);
						if (cands.length > 0) loopScope.set(decl.name.text, cands);
					}
				}
				visit(
					node.statement,
					loopScope,
					loopInitScope,
					loopScopeExprs,
					activeWrapperParams,
					null,
					fetchEventNames,
					scopedFetchNames,
					suppressedSpans,
				);
				return;
			}

			let nextLocalSuppressed = suppressedSpans;
			if (ts.isCallExpression(node)) {
				const name = calleeName(node.expression);
				if (
					name === "addEventListener" &&
					node.arguments.length >= 2 &&
					ts.isStringLiteralLike(node.arguments[0]) &&
					node.arguments[0].text === "fetch"
				) {
					const cb = unwrapTypeExpr(node.arguments[1]);
					if (
						cb &&
						(ts.isArrowFunction(cb) || ts.isFunctionExpression(cb)) &&
						cb.parameters.length > 0 &&
						ts.isIdentifier(cb.parameters[0].name)
					) {
						const swEventNames = new Set(fetchEventNames);
						swEventNames.add(cb.parameters[0].name.text);
						visit(
							cb,
							scope,
							initScope,
							scopeExprs,
							activeWrapperParams,
							null,
							swEventNames,
							scopedFetchNames,
							suppressedSpans,
						);
						return;
					}
				}
				if (isHttpFetchCallee(node.expression, scopedFetchNames)) {
					nextLocalSuppressed = [...suppressedSpans, [node.pos, node.end]];
					const arg0 = node.arguments[0];
					const unwrappedArg0 = unwrapTypeExpr(arg0);
					const isFetchEventPassthrough =
						unwrappedArg0 &&
						((ts.isIdentifier(unwrappedArg0) && fetchEventNames.has(unwrappedArg0.text)) ||
							(ts.isPropertyAccessExpression(unwrappedArg0) &&
								ts.isIdentifier(unwrappedArg0.expression) &&
								fetchEventNames.has(unwrappedArg0.expression.text) &&
								unwrappedArg0.name.text === "request"));
					if (!isFetchEventPassthrough && !isWrapperParamRef(arg0, activeWrapperParams, scopeExprs)) {
						const line = lineOf(parsed, node);
						const correlatedBranches = resolveCorrelatedFetchBranches(
							arg0,
							node.arguments[1],
							scope,
							initScope,
							scopeExprs,
							localUrlFns,
							parsed,
						);
						if (correlatedBranches) {
							for (const branch of correlatedBranches) {
								emitCallCandidates(line, branch.rawCandidates, branch.methods, arg0);
							}
						} else {
							const rawCandidates = resolveExprCandidates(arg0, scope, localUrlFns);
							const methods = methodsFromInitCandidates(
								node.arguments[1],
								scope,
								initScope,
								localUrlFns,
							);
							emitCallCandidates(line, rawCandidates, methods, arg0);
						}
					}
				} else if (
					ts.isPropertyAccessExpression(node.expression) &&
					ts.isIdentifier(node.expression.expression) &&
					(node.expression.name.text === "mutate" ||
						node.expression.name.text === "mutateAsync") &&
					dynamicMutationVars.has(node.expression.expression.text) &&
					node.arguments.length >= 1
				) {
					const dynSpec = dynamicMutationVars.get(node.expression.expression.text);
					const propExpr = extractObjectPropPath(node.arguments[0], [dynSpec.propName]);
					if (propExpr) {
						const line = lineOf(parsed, node);
						const rawCandidates = resolveExprCandidates(propExpr, scope, localUrlFns);
						emitCallCandidates(line, rawCandidates, dynSpec.methods, propExpr);
					}
				} else if (name !== null && allWrappers.has(name)) {
					const wrapper = allWrappers.get(name);
					const urlArg = extractWrapperUrlArgNode(node, wrapper);
					if (urlArg !== undefined && !isWrapperParamRef(urlArg, activeWrapperParams, scopeExprs)) {
						const line = lineOf(parsed, node);
						const rawCandidates = resolveUrlArgCandidates(urlArg, scope, localUrlFns);
						const methods = resolveWrapperMethods(
							node,
							wrapper,
							scope,
							initScope,
							localUrlFns,
						);
						emitCallCandidates(line, rawCandidates, methods, urlArg);
					}
				}
			}

			if (
				(ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) &&
				!insideFetchCall(node, nextLocalSuppressed) &&
				!isNotARequest(node)
			) {
				const rawCandidates = resolveExprCandidates(node, scope, localUrlFns);
				for (const raw of rawCandidates) {
					const found = apiPathInside(raw);
					if (found !== null) {
						references.push({
							file: where,
							line: lineOf(parsed, node),
							fromTest,
							path: normalizeRoutePath(found),
						});
					}
				}
			}
			ts.forEachChild(node, (child) =>
				visit(
					child,
					scope,
					initScope,
					scopeExprs,
					activeWrapperParams,
					null,
					fetchEventNames,
					scopedFetchNames,
					nextLocalSuppressed,
				),
			);
		};
		ts.forEachChild(parsed, (child) =>
			visit(
				child,
				moduleConstants,
				moduleInitExprs,
				moduleScopeExprs,
				new Set(),
				null,
				new Set(),
				moduleScopedFetchNames,
				moduleSuppressedSpans,
			),
		);
	}

	return { calls, references, unresolved };
}

/**
 * Свод: для каждого маршрута — кто его зовёт.
 *
 * Вызов приписывается САМОМУ подходящему маршруту того же метода. Вызов с
 * неразобранным методом (`method === null`) приписывается по пути ко всем
 * методам этого пути: утверждать про него метод нельзя, а объявить маршрут
 * мёртвым из-за неразобранного метода — та же ложь, что и молчание.
 */
export function buildTopology({ routes, calls, references }) {
	const byKey = new Map();
	for (const route of routes) {
		const key = routeKey(route.method, route.path);
		if (!byKey.has(key))
			byKey.set(key, {
				...route,
				key,
				callers: [],
				referrers: [],
				methodUnknownCallers: [],
			});
		else byKey.get(key).duplicateRegistration = true;
	}
	const entries = [...byKey.values()];

	/*
	 * НИЧЬЯ ПРИПИСЫВАЕТСЯ ВСЕМ, А НЕ ОДНОМУ. Прежний `bestFor` брал ЕДИНСТВЕННОГО
	 * победителя, и это давало ЛОЖНЫЕ находки «маршрут есть, звать некому».
	 *
	 * Замер 2026-08-09. Фронт зовёт адрес шаблоном с двумя подстановками:
	 *     fetch(`/api/documents/${documentId}/${action}`, { method: "POST" })
	 * где `action: "issue" | "void"` (useDocumentWorkflowModule.ts:3091,3103).
	 * Вызов нормализуется в `/api/documents/:param/:param`, и `pathsMatch`
	 * засчитывает его КАЖДОМУ из маршрутов-братьев: POST .../issue, POST
	 * .../void, POST .../sign. Счёт сведения у всех троих одинаков — различие
	 * спрятано в подстановке и из адреса не видно. Победитель забирал вызов
	 * себе, остальные попадали в «звать некому», хотя `void` заведомо живой и
	 * вызывается именно этой строкой.
	 *
	 * Поэтому при РАВНОМ счёте вызов приписывается всем кандидатам сразу. Это
	 * отказ в безопасную сторону с названной ценой: настоящий мёртвый маршрут,
	 * у которого есть живой брат с тем же числом сегментов, спрячется за ним.
	 * Обратный выбор дороже — он объявляет мёртвым работающий код, а список,
	 * оправдывающий виновных вперемешку с невиновными, перестают читать вовсе.
	 *
	 * Ровно этот приём уже узаконен ниже для упоминаний без метода, с тем же
	 * обоснованием. Здесь он приведён к тому же виду.
	 */
	const allBestFor = (candidates, callPath) => {
		if (candidates.length === 0) return [];
		const best = Math.max(
			...candidates.map((entry) => matchPrecision(entry.path, callPath)),
		);
		return candidates.filter(
			(entry) => matchPrecision(entry.path, callPath) === best,
		);
	};

	for (const call of calls) {
		if (call.fromTest) continue;
		if (call.method === null) {
			const candidates = entries.filter((entry) =>
				pathsMatch(entry.path, call.path),
			);
			for (const target of allBestFor(candidates, call.path))
				target.methodUnknownCallers.push(call);
			continue;
		}
		const candidates = entries.filter(
			(entry) =>
				entry.method === call.method && pathsMatch(entry.path, call.path),
		);
		for (const target of allBestFor(candidates, call.path))
			target.callers.push(call);
	}

	/*
	 * Упоминание адреса вне `fetch` МЕТОДА НЕ НЕСЁТ — ни `<a href>`, ни
	 * `new WebSocket`, ни свойство `url:` у общего помощника запросов его не
	 * называют. Поэтому упоминание приписывается всем маршрутам с САМЫМ высоким
	 * счётом сведения, то есть всем методам одного и того же пути, а не всем
	 * подходящим путям.
	 *
	 * Это отказ в безопасную сторону с названной ценой: `PUT` и `DELETE` одного
	 * пути получат одно и то же упоминание, и если живой у него только `PUT`, то
	 * `DELETE` не попадёт в находку «звать некому». Такой маршрут выйдет в
	 * отдельный список «адрес упомянут, вызова нет» — там он виден, а не потерян.
	 */
	for (const reference of references) {
		if (reference.fromTest) continue;
		const candidates = entries.filter((entry) =>
			pathsMatch(entry.path, reference.path),
		);
		if (candidates.length === 0) continue;
		const best = Math.max(
			...candidates.map((entry) => matchPrecision(entry.path, reference.path)),
		);
		for (const candidate of candidates) {
			if (matchPrecision(candidate.path, reference.path) === best)
				candidate.referrers.push(reference);
		}
	}

	return entries;
}

/**
 * Места, обращающиеся к маршруту, — вызовы `fetch` плюс упоминания адреса вне
 * `fetch`. Второе обязательно: в дереве уже стоит общий помощник запросов
 * (`components/settings/staffMutationRequest.ts`), которому адрес передают
 * свойством `url:`, и такое обращение через `fetch` не видно вовсе. Считать
 * реализации только по `fetch` значит не увидеть ровно тот случай, ради которого
 * НАХОДКА 2 написана: `POST /api/settings/staff` даёт два `fetch` и три
 * настоящих обращения.
 */
export function callSitesOf(entry) {
	const seen = new Set();
	const sites = [];
	for (const call of [...entry.callers, ...entry.methodUnknownCallers]) {
		const key = `${call.file}:${call.line}`;
		if (seen.has(key)) continue;
		seen.add(key);
		sites.push({ file: call.file, line: call.line, via: "fetch" });
	}
	for (const reference of entry.referrers) {
		const key = `${reference.file}:${reference.line}`;
		if (seen.has(key)) continue;
		seen.add(key);
		sites.push({
			file: reference.file,
			line: reference.line,
			via: "адрес вне fetch",
		});
	}
	return sites;
}

/**
 * Поверхность маршрута. НЕ список исключений: классификация считается из самого
 * адреса, поэтому новый вебхук попадает в свою группу сам, без правки скрипта.
 *
 * Зачем это вообще нужно: у части маршрутов клиента в `apps/web` нет и быть не
 * должно. Вебхук зовёт чужая система (АТС, Telegram, оператор SMS), публичную
 * запись — виджет на сайте клиники, портал пациента — приложение пациента,
 * которого в этом репозитории нет вовсе. Свалить их в один список с мёртвым
 * маршрутом настроек значит утопить настоящую находку в шуме, а список, в
 * котором тонет находка, перестают читать.
 */
export function classifySurface(routePath, routeMeta = null) {
	if (routeMeta?.surface === "immutability_guard") return "immutability_guard";
	if (/\/webhook(\/|$)|\/webhooks(\/|$)|\/receipts\/|\/telephony\/asterisk\/ami-event$/.test(routePath))
		return "вебхук (зовёт чужая система)";
	if (routePath.startsWith("/api/public/") || routePath.startsWith("/api/v1/public/"))
		return "публичная поверхность (виджет на сайте)";
	if (routePath.startsWith("/api/portal/"))
		return "портал пациента (клиента нет в этом репозитории)";
	if (routePath.startsWith("/api/ws/")) return "живые обновления (WebSocket)";
	if (routePath.startsWith("/api/dicomweb/"))
		return "DICOMweb (зовёт внешняя станция)";
	if (
		/^\/api\/(?:health|health\/ready|healthz|ready|metrics|version|system\/(?:health\/detailed|metrics|local-bridges\/readiness|resource-governor(?:\/(?:acquire|release))?|single-session-enforcements|support-bundle)|hardware\/health|telegram\/health|pharmacology\/warmup-status)$/.test(
			routePath,
		)
	)
		return "служебный (health / metrics / diagnostics)";
	if (
		routePath.startsWith("/api/telegram/supervisor/") ||
		routePath === "/api/telegram/surveys/evaluate-post-op"
	)
		return "control_plane / internal_ops (Telegram supervisor & post-op evaluator)";
	if (
		routePath.startsWith("/api/telegram/webapp/") ||
		routePath.startsWith("/api/telegram/family/") ||
		/^\/api\/telegram\/loyalty\/(?:nps|process-referral|referral-link\/:param)$/.test(
			routePath,
		) ||
		/^\/api\/(?:p|g)\/:param$/.test(routePath) ||
		/^\/api\/(?:p|g)\//.test(routePath)
	)
		return "внешний клиент (Mini App / Telegram Bot / короткая ссылка)";
	if (routePath.startsWith("/api/photo-bridge/"))
		return "внешний клиент (Photo Bridge / смартфон-камера)";
	if (
		routePath.startsWith("/api/v1/integrations/") ||
		routePath.startsWith("/api/open/") ||
		routePath.startsWith("/api/lab-exchange/partner/") ||
		routePath === "/api/licensing/subscription"
	)
		return "внешняя интеграция / S2S (1C, OpenAPI, партнёр ЗТЛ)";
	if (/^\/api\/integrations\/(?:prodoctorov|medflex)\/(?::param\/)?(?:pricelist\.xml|slots)$/.test(routePath))
		return "внешняя интеграция / агрегатор (ProDoctorov / MedFlex pull-фид)";
	if (routePath.startsWith("/api/schedule/ical/") || routePath.startsWith("/api/schedule/caldav/"))
		return "внешний календарь (CalDAV / iCal)";
	if (/^\/api\/mobile\/(?:bundle\.zip|health|version\.json|publish)$/.test(routePath))
		return "мобильное приложение / OTA";
	if (routePath.startsWith("/api/fleet/"))
		return "fleet / Zero-Brick агент узлов";
	if (
		routePath.startsWith("/api/network/lan-mesh/") ||
		routePath === "/api/network/lan-standby/heartbeat"
	)
		return "LAN Mesh / Warm Standby (узел ↔ узел)";
	if (
		routePath.startsWith("/api/demo/") ||
		routePath === "/api/auth/demo/seed" ||
		routePath === "/api/bots/test-incoming"
	)
		return "демо / песочница (showcase / CI)";
	if (/^\/api\/(?:models|radiology)\/\*$/.test(routePath))
		return "публичные статические ассеты (ONNX / демо-снимки)";
	return "внутренний экран";
}

export const surfaceInternal = "внутренний экран";

// ─── Анти-Потёмкинский AST-граф достижимости `*Api.ts` / `*ApiClient.ts` (ROT-034) ──

const toPosixPath = (p) => p.replaceAll("\\", "/");
const isSpecOrTestWebFile = (rel) =>
	isTestFile(rel) ||
	/^(?:__tests__|tests|__mocks__)\//i.test(rel) ||
	/\/__mocks__\//i.test(rel) ||
	/\.spec\.[cm]?[jt]sx?$/.test(rel);

export function isApiServiceModulePath(
	relPosixPath,
	{ includeApiClients = true, scope = "all" } = {},
) {
	const norm = toPosixPath(relPosixPath).replace(/^\/+/, "");
	if (isSpecOrTestWebFile(norm)) return false;
	if (/(?:^|\/)queryClient\.ts$/i.test(norm)) return false;
	if (scope === "services" && !norm.startsWith("services/")) return false;
	return includeApiClients ? /(?:Api|ApiClient|Client)\.ts$/.test(norm) : /Api\.ts$/.test(norm);
}

const hasMod = (node, kind) => Boolean(node.modifiers?.some((m) => m.kind === kind));
const isFnInit = (node) => {
	const u = unwrapTypeExpr(node);
	return Boolean(u && (ts.isArrowFunction(u) || ts.isFunctionExpression(u)));
};

/**
 * Извлекает все экспортированные runtime-функции и функциональные `const` из `*Api.ts` / `*ApiClient.ts`.
 * Игнорирует `export type`, `export interface`, `export { type Foo }`, overload signatures и не-функциональные `const`.
 */
export function extractExportedApiFunctions(filePath, content, preParsed = undefined) {
	const parsed = preParsed ?? parseSource(filePath, content);
	const localFns = new Map();
	for (const stmt of parsed.statements) {
		if (hasMod(stmt, ts.SyntaxKind.DeclareKeyword)) continue;
		if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
			localFns.set(stmt.name.text, lineOf(parsed, stmt));
		} else if (ts.isVariableStatement(stmt)) {
			for (const d of stmt.declarationList.declarations) {
				if (ts.isIdentifier(d.name) && d.initializer && isFnInit(d.initializer)) {
					localFns.set(d.name.text, lineOf(parsed, d));
				}
			}
		}
	}

	const out = [];
	const seen = new Set();
	const add = (name, localName, line) => {
		if (seen.has(name)) return;
		seen.add(name);
		out.push({ name, localName, line });
	};

	for (const stmt of parsed.statements) {
		if (hasMod(stmt, ts.SyntaxKind.DeclareKeyword)) continue;
		const isExp = hasMod(stmt, ts.SyntaxKind.ExportKeyword);
		const isDef = hasMod(stmt, ts.SyntaxKind.DefaultKeyword);
		if (ts.isFunctionDeclaration(stmt) && isExp && stmt.body) {
			if (isDef) add("default", stmt.name?.text ?? "default", lineOf(parsed, stmt));
			else if (stmt.name) add(stmt.name.text, stmt.name.text, lineOf(parsed, stmt));
		} else if (ts.isVariableStatement(stmt) && isExp) {
			for (const d of stmt.declarationList.declarations) {
				if (ts.isIdentifier(d.name) && localFns.has(d.name.text)) {
					add(d.name.text, d.name.text, lineOf(parsed, d));
				}
			}
		} else if (ts.isExportDeclaration(stmt) && !stmt.isTypeOnly && !stmt.moduleSpecifier) {
			if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
				for (const el of stmt.exportClause.elements) {
					if (el.isTypeOnly) continue;
					const localName = el.propertyName ? el.propertyName.text : el.name.text;
					if (localFns.has(localName)) add(el.name.text, localName, localFns.get(localName));
				}
			}
		} else if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
			const expr = unwrapTypeExpr(stmt.expression);
			if (expr && ts.isIdentifier(expr) && localFns.has(expr.text)) {
				add("default", expr.text, localFns.get(expr.text));
			} else if (expr && isFnInit(expr)) {
				add("default", "default", lineOf(parsed, stmt));
			}
		}
	}
	return out;
}

function resolveWebModuleRel(fromRel, specifier, universe) {
	if (!specifier) return null;
	const base = specifier.startsWith("@/")
		? path.posix.normalize(specifier.slice(2))
		: specifier.startsWith(".")
			? path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), specifier))
			: null;
	if (!base || base === ".." || base.startsWith("../")) return null;
	const stem = base.replace(/\.(?:jsx?|mjs|cjs|tsx?)$/, "");
	for (const c of [
		`${stem}.ts`,
		`${stem}.tsx`,
		`${stem}/index.ts`,
		`${stem}/index.tsx`,
		base,
		`${stem}.js`,
		`${stem}.mjs`,
		`${stem}.cjs`,
		`${stem}/index.js`,
	]) {
		if (universe.has(c)) return c;
	}
	return null;
}

const BLOCK_COMMENT_RE = /\/\*[\s\S]*?\*\//g;
function fastWalkWebRelFiles(rootDir) {
	const out = [];
	const stack = [[rootDir, ""]];
	while (stack.length > 0) {
		const [dir, prefix] = stack.pop();
		let entries;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch (err) {
			if (err?.code === "ENOENT") continue;
			throw err;
		}
		for (const entry of entries) {
			const name = entry.name;
			if (entry.isDirectory()) {
				if (name === "node_modules" || name === "dist" || name === "build" || name === ".gradle") continue;
				stack.push([`${dir}${path.sep}${name}`, prefix ? `${prefix}/${name}` : name]);
			} else if (entry.isFile()) {
				if ((name.endsWith(".ts") || name.endsWith(".tsx")) && !name.endsWith(".d.ts")) {
					out.push(prefix ? `${prefix}/${name}` : name);
				}
			}
		}
	}
	return out;
}
const FAST_SPEC_RE = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["']((?:\.\.?\/|@\/)[^"'\r\n]{1,200})["']/g;
const MAY_REEXPORT_RE = /(?:^|[\r\n;])\s*export\s*(?:\*|\{)/;

function isTypeOnlyImportPrefix(clean, matchIndex) {
	const start = Math.max(0, matchIndex - 420);
	const prefix = clean.slice(start, matchIndex);
	const lastImport = prefix.lastIndexOf("import");
	const lastExport = prefix.lastIndexOf("export");
	const kwIdx = Math.max(lastImport, lastExport);
	if (kwIdx < 0) return false;
	const head = prefix.slice(kwIdx);
	if (/^(?:import|export)\s+type\b/.test(head)) return true;
	const braceStart = head.indexOf("{");
	const braceEnd = head.lastIndexOf("}");
	if (braceStart > 0 && braceEnd > braceStart) {
		const beforeBrace = head.slice(0, braceStart);
		if (!/^(?:import|export)\s+$/.test(beforeBrace)) return false;
		const items = head
			.slice(braceStart + 1, braceEnd)
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		return items.length > 0 && items.every((item) => /^type\s+[A-Za-z_$]/.test(item));
	}
	return false;
}

function extractRuntimeDepsFastFromSource(rel, source, universe, resolveFn = resolveWebModuleRel) {
	const deps = new Set();
	if (!source || (!source.includes("import") && !source.includes("export"))) return deps;
	const hasLineComments = source.includes("//");
	const hasBlockComments = source.includes("/*");
	const clean = hasBlockComments ? source.replace(BLOCK_COMMENT_RE, " ") : source;
	FAST_SPEC_RE.lastIndex = 0;
	let match;
	while ((match = FAST_SPEC_RE.exec(clean)) !== null) {
		if (hasLineComments) {
			const lineStart = clean.lastIndexOf("\n", match.index) + 1;
			const lineBefore = clean.slice(lineStart, match.index);
			if (lineBefore.includes("//")) continue;
		}
		if (match[0].startsWith("from") && isTypeOnlyImportPrefix(clean, match.index)) {
			continue;
		}
		const target = resolveFn(rel, match[1], universe);
		if (target) deps.add(target);
	}
	return deps;
}

function staticBoolValue(node) {
	const cur = unwrapTypeExpr(node);
	if (!cur) return null;
	if (cur.kind === ts.SyntaxKind.TrueKeyword) return true;
	if (cur.kind === ts.SyntaxKind.FalseKeyword || cur.kind === ts.SyntaxKind.NullKeyword) return false;
	if (ts.isIdentifier(cur) && (cur.text === "undefined" || cur.text === "NaN")) return false;
	if (ts.isNumericLiteral(cur)) return Number(cur.text) !== 0;
	if (ts.isStringLiteral(cur) || ts.isNoSubstitutionTemplateLiteral(cur)) return cur.text.length > 0;
	if (ts.isPrefixUnaryExpression(cur) && cur.operator === ts.SyntaxKind.ExclamationToken) {
		const inner = staticBoolValue(cur.operand);
		return inner === null ? null : !inner;
	}
	if (ts.isBinaryExpression(cur)) {
		const op = cur.operatorToken.kind;
		if (
			op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
			op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
			op === ts.SyntaxKind.EqualsEqualsToken ||
			op === ts.SyntaxKind.ExclamationEqualsToken
		) {
			const l = unwrapTypeExpr(cur.left);
			const r = unwrapTypeExpr(cur.right);
			const litVal = (n) => {
				if (!n) return undefined;
				if (n.kind === ts.SyntaxKind.TrueKeyword) return true;
				if (n.kind === ts.SyntaxKind.FalseKeyword) return false;
				if (n.kind === ts.SyntaxKind.NullKeyword) return null;
				if (ts.isNumericLiteral(n)) return Number(n.text);
				if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
				return undefined;
			};
			const lv = litVal(l);
			const rv = litVal(r);
			if (lv !== undefined && rv !== undefined) {
				const eq = op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken;
				return eq ? lv === rv : lv !== rv;
			}
		}
	}
	return null;
}

const PURE_NOOP_STATEMENT_CALLS = new Set(["Boolean", "String", "Number", "Object", "Array"]);

function isPureNoopCallExpr(node) {
	if (!ts.isCallExpression(node)) return false;
	const ce = unwrapTypeExpr(node.expression);
	if (ce && ts.isIdentifier(ce) && PURE_NOOP_STATEMENT_CALLS.has(ce.text)) {
		return node.arguments.every((a) => !exprHasLiveSideEffect(a));
	}
	return false;
}

function exprHasLiveSideEffect(node) {
	let found = false;
	const scan = (n) => {
		if (found || !n) return;
		if (
			ts.isTypeNode(n) ||
			ts.isTypeAliasDeclaration(n) ||
			ts.isInterfaceDeclaration(n) ||
			ts.isArrowFunction(n) ||
			ts.isFunctionExpression(n)
		) {
			return;
		}
		if (ts.isCallExpression(n)) {
			if (!isPureNoopCallExpr(n)) {
				found = true;
				return;
			}
		}
		if (
			ts.isNewExpression(n) ||
			ts.isAwaitExpression(n) ||
			ts.isYieldExpression(n) ||
			ts.isTaggedTemplateExpression(n) ||
			ts.isJsxElement(n) ||
			ts.isJsxSelfClosingElement(n) ||
			ts.isJsxFragment(n) ||
			ts.isDeleteExpression(n)
		) {
			found = true;
			return;
		}
		if (ts.isBinaryExpression(n)) {
			const op = n.operatorToken.kind;
			if (
				op === ts.SyntaxKind.EqualsToken ||
				op === ts.SyntaxKind.PlusEqualsToken ||
				op === ts.SyntaxKind.MinusEqualsToken ||
				op === ts.SyntaxKind.BarBarEqualsToken ||
				op === ts.SyntaxKind.AmpersandAmpersandEqualsToken ||
				op === ts.SyntaxKind.QuestionQuestionEqualsToken
			) {
				found = true;
				return;
			}
		}
		if (
			(ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) &&
			(n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)
		) {
			found = true;
			return;
		}
		ts.forEachChild(n, scan);
	};
	scan(node);
	return found;
}

function collectRuntimeUsageInNode(rootNode) {
	const usedIdentifiers = new Set();
	const namespaceMembers = new Map();
	const namespaceWholeUsed = new Set();
	const deferredVars = [];
	const deferredNsBindings = [];
	const addNs = (ns, prop) => {
		let s = namespaceMembers.get(ns);
		if (!s) {
			s = new Set();
			namespaceMembers.set(ns, s);
		}
		s.add(prop);
	};

	const visit = (node) => {
		if (
			!node ||
			ts.isTypeNode(node) ||
			ts.isTypeAliasDeclaration(node) ||
			ts.isInterfaceDeclaration(node) ||
			ts.isTypeParameterDeclaration(node) ||
			ts.isImportDeclaration(node) ||
			ts.isImportEqualsDeclaration(node) ||
			ts.isBreakOrContinueStatement(node) ||
			ts.isJsxClosingElement(node) ||
			(ts.isHeritageClause(node) && node.token === ts.SyntaxKind.ImplementsKeyword)
		) {
			return;
		}
		if (ts.isExportDeclaration(node)) {
			if (!node.moduleSpecifier && !node.isTypeOnly && node.exportClause && ts.isNamedExports(node.exportClause)) {
				for (const el of node.exportClause.elements) {
					if (el.isTypeOnly) continue;
					const localName = el.propertyName ? el.propertyName.text : el.name.text;
					usedIdentifiers.add(localName);
				}
			}
			return;
		}
		if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isTypeAssertionExpression(node)) {
			visit(node.expression);
			return;
		}
		// Anti-Potemkin: skip statically unreachable dead branches (`if (false) { api(); }`, `false && api()`, `false ? api() : null`)
		if (ts.isIfStatement(node)) {
			visit(node.expression);
			const b = staticBoolValue(node.expression);
			if (b !== false) visit(node.thenStatement);
			if (b !== true && node.elseStatement) visit(node.elseStatement);
			return;
		}
		if (ts.isConditionalExpression(node)) {
			visit(node.condition);
			const b = staticBoolValue(node.condition);
			if (b !== false) visit(node.whenTrue);
			if (b !== true) visit(node.whenFalse);
			return;
		}
		if (ts.isBinaryExpression(node)) {
			const op = node.operatorToken.kind;
			if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
				visit(node.left);
				if (staticBoolValue(node.left) !== false) visit(node.right);
				return;
			}
			if (op === ts.SyntaxKind.BarBarToken) {
				visit(node.left);
				if (staticBoolValue(node.left) !== true) visit(node.right);
				return;
			}
		}
		// Anti-Potemkin: `void myDeadApi;` / `typeof myDeadApi` without call do not constitute live UI usage (while `void fetchApi()` IS live!)
		if (ts.isVoidExpression(node) || ts.isTypeOfExpression(node)) {
			if (exprHasLiveSideEffect(node.expression)) visit(node.expression);
			return;
		}
		// Anti-Potemkin: bare no-op statement `myDeadApi;` / `api.myDeadApi;` / `Boolean(myDeadApi);`
		if (ts.isExpressionStatement(node)) {
			if (!exprHasLiveSideEffect(node.expression)) return;
			visit(node.expression);
			return;
		}
		if (ts.isPropertyAccessExpression(node)) {
			if (ts.isIdentifier(node.expression)) {
				addNs(node.expression.text, node.name.text);
				usedIdentifiers.add(node.expression.text);
				return;
			}
			visit(node.expression);
			return;
		}
		if (ts.isElementAccessExpression(node)) {
			if (ts.isIdentifier(node.expression) && ts.isStringLiteralLike(node.argumentExpression)) {
				addNs(node.expression.text, node.argumentExpression.text);
				usedIdentifiers.add(node.expression.text);
				return;
			}
			visit(node.expression);
			visit(node.argumentExpression);
			return;
		}
		if (ts.isVariableStatement(node)) {
			const isExported = hasMod(node, ts.SyntaxKind.ExportKeyword);
			for (const decl of node.declarationList.declarations) {
				const init = decl.initializer ? unwrapTypeExpr(decl.initializer) : null;
				if (!isExported && ts.isIdentifier(decl.name) && init && !exprHasLiveSideEffect(init)) {
					// Defer `const _keep = myDeadApi;` / `const unused = { myDeadApi };` until the binding is actually referenced in live code
					deferredVars.push({ name: decl.name.text, node: init, flushed: false });
					continue;
				}
				if (!isExported && ts.isObjectBindingPattern(decl.name) && init && ts.isIdentifier(init)) {
					for (const el of decl.name.elements) {
						const localName = ts.isIdentifier(el.name) ? el.name.text : null;
						const propName = el.propertyName && (ts.isIdentifier(el.propertyName) || ts.isStringLiteralLike(el.propertyName))
							? el.propertyName.text
							: localName;
						if (localName) {
							deferredNsBindings.push({
								localName,
								nsName: init.text,
								propName,
								isRest: Boolean(el.dotDotDotToken),
								initializer: el.initializer ?? null,
								flushed: false,
							});
						} else {
							if (el.dotDotDotToken) namespaceWholeUsed.add(init.text);
							else if (propName) addNs(init.text, propName);
							usedIdentifiers.add(init.text);
							if (el.initializer) visit(el.initializer);
						}
					}
					continue;
				}
				visit(decl);
			}
			return;
		}
		if (ts.isVariableDeclaration(node)) {
			const init = node.initializer ? unwrapTypeExpr(node.initializer) : null;
			if (ts.isObjectBindingPattern(node.name) && init && ts.isIdentifier(init)) {
				for (const el of node.name.elements) {
					if (el.dotDotDotToken) namespaceWholeUsed.add(init.text);
					else if (el.propertyName && (ts.isIdentifier(el.propertyName) || ts.isStringLiteralLike(el.propertyName))) {
						addNs(init.text, el.propertyName.text);
					} else if (ts.isIdentifier(el.name)) {
						addNs(init.text, el.name.text);
					}
					if (el.initializer) visit(el.initializer);
				}
				usedIdentifiers.add(init.text);
				return;
			}
			if (ts.isObjectBindingPattern(node.name) || ts.isArrayBindingPattern(node.name)) {
				for (const el of node.name.elements) {
					if (ts.isBindingElement(el) && el.initializer) visit(el.initializer);
				}
			}
			if (node.initializer) visit(node.initializer);
			return;
		}
		if (ts.isParameter(node) || ts.isJsxAttribute(node)) {
			if (node.initializer) visit(node.initializer);
			return;
		}
		if (ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) {
			if (ts.isComputedPropertyName(node.name)) visit(node.name.expression);
			if (node.initializer) visit(node.initializer);
			return;
		}
		if (ts.isShorthandPropertyAssignment(node)) {
			usedIdentifiers.add(node.name.text);
			namespaceWholeUsed.add(node.name.text);
			if (node.objectAssignmentInitializer) visit(node.objectAssignmentInitializer);
			return;
		}
		if (ts.isFunctionDeclaration(node)) {
			const isExported = hasMod(node, ts.SyntaxKind.ExportKeyword);
			if (node !== rootNode && !isExported && node.name && node.body) {
				// Anti-Potemkin: defer unexported local `function _deadWrapper() { deadApi(); }` until referenced in live code
				deferredVars.push({ name: node.name.text, node, isFnDecl: true, flushed: false });
				return;
			}
			for (const p of node.parameters) visit(p);
			if (node.body) visit(node.body);
			return;
		}
		if (
			ts.isMethodDeclaration(node) ||
			ts.isGetAccessorDeclaration(node) ||
			ts.isSetAccessorDeclaration(node) ||
			ts.isFunctionExpression(node)
		) {
			if ("name" in node && node.name && ts.isComputedPropertyName(node.name)) visit(node.name.expression);
			for (const p of node.parameters) visit(p);
			if (node.body) visit(node.body);
			return;
		}
		if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
			for (const clause of node.heritageClauses ?? []) visit(clause);
			for (const member of node.members) visit(member);
			return;
		}
		if (ts.isLabeledStatement(node)) {
			visit(node.statement);
			return;
		}
		if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
			if (ts.isIdentifier(node.tagName) && /^[A-Z]/.test(node.tagName.text)) {
				usedIdentifiers.add(node.tagName.text);
			} else if (ts.isPropertyAccessExpression(node.tagName)) {
				visit(node.tagName);
			}
			visit(node.attributes);
			return;
		}
		if (ts.isIdentifier(node)) {
			usedIdentifiers.add(node.text);
			namespaceWholeUsed.add(node.text);
			return;
		}
		ts.forEachChild(node, visit);
	};
	visit(rootNode);

	// Fixed-point flush for deferred local aliases (`const handler = fetchApi; <Btn onClick={handler} />` passes,
	// while unused `const _keep = deadApi;` stays dead!)
	for (let pass = 0; pass < 8; pass += 1) {
		let grew = false;
		for (const item of deferredVars) {
			if (item.flushed) continue;
			if (usedIdentifiers.has(item.name)) {
				item.flushed = true;
				grew = true;
				if (item.isFnDecl) {
					for (const p of item.node.parameters) visit(p);
					if (item.node.body) visit(item.node.body);
				} else {
					visit(item.node);
				}
			}
		}
		for (const b of deferredNsBindings) {
			if (b.flushed) continue;
			if (usedIdentifiers.has(b.localName)) {
				b.flushed = true;
				grew = true;
				if (b.isRest) namespaceWholeUsed.add(b.nsName);
				else if (b.propName) addNs(b.nsName, b.propName);
				usedIdentifiers.add(b.nsName);
				if (b.initializer) visit(b.initializer);
			}
		}
		if (!grew) break;
	}

	return { usedIdentifiers, namespaceMembers, namespaceWholeUsed };
}

function analyzeWebModuleAst(relPath, parsed, universe, resolveFn = resolveWebModuleRel) {
	const namedImports = new Map();
	const namespaceImports = new Map();
	const reexports = [];
	const dynamicNamedUses = [];

	for (const stmt of parsed.statements) {
		if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
			const clause = stmt.importClause;
			if (!clause || clause.isTypeOnly) continue;
			const target = resolveFn(relPath, stmt.moduleSpecifier.text, universe);
			if (!target) continue;
			if (clause.name) namedImports.set(clause.name.text, { target, importedName: "default" });
			if (clause.namedBindings) {
				if (ts.isNamespaceImport(clause.namedBindings)) {
					namespaceImports.set(clause.namedBindings.name.text, target);
				} else if (ts.isNamedImports(clause.namedBindings)) {
					for (const el of clause.namedBindings.elements) {
						if (el.isTypeOnly) continue;
						const importedName = el.propertyName ? el.propertyName.text : el.name.text;
						namedImports.set(el.name.text, { target, importedName });
					}
				}
			}
		} else if (ts.isExportDeclaration(stmt) && !stmt.isTypeOnly) {
			if (stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
				const target = resolveFn(relPath, stmt.moduleSpecifier.text, universe);
				if (!target) continue;
				if (!stmt.exportClause) {
					reexports.push({ kind: "star", target });
				} else if (ts.isNamespaceExport(stmt.exportClause)) {
					reexports.push({ kind: "namespace", target, exportName: stmt.exportClause.name.text });
				} else if (ts.isNamedExports(stmt.exportClause)) {
					for (const el of stmt.exportClause.elements) {
						if (el.isTypeOnly) continue;
						const origName = el.propertyName ? el.propertyName.text : el.name.text;
						reexports.push({ kind: "named", target, origName, exportName: el.name.text });
					}
				}
			} else if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
				for (const el of stmt.exportClause.elements) {
					if (el.isTypeOnly) continue;
					const localName = el.propertyName ? el.propertyName.text : el.name.text;
					const imp = namedImports.get(localName);
					if (imp) {
						reexports.push({ kind: "named", target: imp.target, origName: imp.importedName, exportName: el.name.text });
					} else if (namespaceImports.has(localName)) {
						reexports.push({ kind: "namespace", target: namespaceImports.get(localName), exportName: el.name.text });
					}
				}
			}
		}
	}

	const bindingNames = (pattern) => {
		const names = new Set();
		for (const el of pattern.elements) {
			if (el.propertyName && (ts.isIdentifier(el.propertyName) || ts.isStringLiteralLike(el.propertyName))) {
				names.add(el.propertyName.text);
			} else if (ts.isIdentifier(el.name)) {
				names.add(el.name.text);
			}
		}
		return names;
	};
	const extractImportTarget = (callNode) => {
		if (!callNode || !ts.isCallExpression(callNode) || callNode.expression.kind !== ts.SyntaxKind.ImportKeyword) {
			return null;
		}
		const arg0 = unwrapTypeExpr(callNode.arguments[0]);
		return arg0 && ts.isStringLiteralLike(arg0) ? resolveFn(relPath, arg0.text, universe) : null;
	};

	const scanDyn = (node) => {
		if (ts.isTypeNode(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) return;
		if (ts.isVariableDeclaration(node) && node.initializer) {
			const init = unwrapTypeExpr(node.initializer);
			if (init && ts.isAwaitExpression(init)) {
				const target = extractImportTarget(unwrapTypeExpr(init.expression));
				if (target) {
					if (ts.isObjectBindingPattern(node.name)) dynamicNamedUses.push({ target, names: bindingNames(node.name) });
					else if (ts.isIdentifier(node.name)) namespaceImports.set(node.name.text, target);
				}
			}
		} else if (
			ts.isCallExpression(node) &&
			ts.isPropertyAccessExpression(node.expression) &&
			node.expression.name.text === "then"
		) {
			const target = extractImportTarget(node.expression.expression);
			const cb = node.arguments[0] ? unwrapTypeExpr(node.arguments[0]) : null;
			if (target && cb && (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb))) {
				const p0 = cb.parameters[0];
				if (p0 && ts.isIdentifier(p0.name)) {
					const u = collectRuntimeUsageInNode(cb.body);
					const acc = u.namespaceMembers.get(p0.name.text);
					if (acc?.size) dynamicNamedUses.push({ target, names: acc });
					else if (u.namespaceWholeUsed.has(p0.name.text)) dynamicNamedUses.push({ target, names: "*" });
				} else if (p0 && ts.isObjectBindingPattern(p0.name)) {
					const names = bindingNames(p0.name);
					if (names.size > 0) dynamicNamedUses.push({ target, names });
				}
			}
		}
		ts.forEachChild(node, scanDyn);
	};
	ts.forEachChild(parsed, scanDyn);
	return { namedImports, namespaceImports, reexports, dynamicNamedUses };
}

/**
 * Быстрый AST-анализатор достижимости экспортированных функций `apps/web/src/**\/*Api(Client)?.ts`
 * (или только `services/` при `scope: "services"`) из живого смонтированного React UI (`main.tsx`)
 * с поддержкой lazy `import()`, barrel-реэкспортов, namespace/alias импортов и внутрифайловой/меж-API
 * транзитивности (ROT-034 / H-57E-Gate).
 */
export function collectZeroUiApiExports({
	webSrcRoot: customWebSrcRoot = webSourceRoot,
	includeApiClients = true,
	scope = "all",
	readFileOverride = null,
	filesOverride = null,
	extraFiles = null,
	classifyReasons = true,
} = {}) {
	const rootDir = path.resolve(customWebSrcRoot);
	const virtualMap = new Map();
	const isPureVirtual = readFileOverride !== null && typeof readFileOverride === "object";
	if (isPureVirtual) {
		const entries = readFileOverride instanceof Map ? readFileOverride.entries() : Object.entries(readFileOverride);
		for (const [k, v] of entries) virtualMap.set(toPosixPath(k).replace(/^\/+/, ""), v);
	}
	const readFnOverride = typeof readFileOverride === "function" ? readFileOverride : null;

	const relFiles = [];
	const pushIfCode = (rel) => {
		if (/\.(?:tsx?|mjs|cjs|js)$/.test(rel) && !rel.endsWith(".d.ts")) relFiles.push(rel);
	};
	if (isPureVirtual) {
		for (const rel of virtualMap.keys()) pushIfCode(rel);
	} else if (Array.isArray(filesOverride)) {
		for (const f of filesOverride) {
			pushIfCode(path.isAbsolute(f) ? toPosixPath(path.relative(rootDir, f)) : toPosixPath(f).replace(/^\/+/, ""));
		}
	} else {
		for (const rel of fastWalkWebRelFiles(rootDir)) relFiles.push(rel);
	}
	if (Array.isArray(extraFiles)) {
		for (const f of extraFiles) {
			pushIfCode(path.isAbsolute(f) ? toPosixPath(path.relative(rootDir, f)) : toPosixPath(f).replace(/^\/+/, ""));
		}
	}

	const universe = new Set(relFiles);
	const testFileSet = new Set(relFiles.filter((rel) => isSpecOrTestWebFile(rel)));
	const sourceCache = new Map();
	const parsedCache = new Map();
	const analysisCache = new Map();
	const resolveCache = new Map();

	const readSourceByRel = (rel, { cache = true } = {}) => {
		if (sourceCache.has(rel)) return sourceCache.get(rel);
		let content = null;
		if (isPureVirtual) {
			content = virtualMap.get(rel) ?? null;
		} else {
			const absPath = path.join(rootDir, rel);
			const overridden = readFnOverride ? readFnOverride(rel, absPath) : undefined;
			if (overridden !== undefined) {
				content = overridden;
			} else {
				try {
					content = readFileSync(absPath, "utf8");
				} catch (err) {
					if (err?.code !== "ENOENT") throw err;
					content = null;
				}
			}
		}
		if (cache) sourceCache.set(rel, content);
		return content;
	};
	const resolveCached = (fromRel, spec) => {
		const dirEnd = fromRel.lastIndexOf("/");
		const dir = dirEnd >= 0 ? fromRel.slice(0, dirEnd) : "";
		const key = `${dir}\0${spec}`;
		if (resolveCache.has(key)) return resolveCache.get(key);
		const res = resolveWebModuleRel(fromRel, spec, universe);
		resolveCache.set(key, res);
		return res;
	};
	const getParsed = (rel) => {
		if (parsedCache.has(rel)) return parsedCache.get(rel);
		const content = readSourceByRel(rel, { cache: true });
		const parsed = content === null ? null : parseSource(rel, content);
		parsedCache.set(rel, parsed);
		return parsed;
	};
	const getAnalysis = (rel) => {
		if (analysisCache.has(rel)) return analysisCache.get(rel);
		const parsed = getParsed(rel);
		const info = parsed ? analyzeWebModuleAst(rel, parsed, universe, resolveCached) : null;
		analysisCache.set(rel, info);
		return info;
	};

	// 1. Collect all exported runtime functions from *Api(Client)?.ts (default scope: all non-test web src)
	const apiFiles = [...universe]
		.filter((rel) => isApiServiceModulePath(rel, { includeApiClients, scope }))
		.sort();
	const apiFileSet = new Set(apiFiles);
	const allExports = new Map();
	const exportOriginMap = new Map();
	const namespaceReexportMap = new Map();
	const localNameToOrigins = new Map();

	const formatDisplayFile = (rel) => {
		if (isPureVirtual) return rel;
		const relFromRepo = toPosixPath(path.relative(repositoryRoot, path.join(rootDir, rel)));
		return relFromRepo.startsWith("..") ? rel : relFromRepo;
	};

	for (const apiFile of apiFiles) {
		const parsed = getParsed(apiFile);
		if (!parsed) continue;
		const expMap = new Map();
		for (const fn of extractExportedApiFunctions(apiFile, readSourceByRel(apiFile) ?? "", parsed)) {
			const originKey = `${apiFile}::${fn.name}`;
			allExports.set(originKey, { relFile: apiFile, file: formatDisplayFile(apiFile), name: fn.name, localName: fn.localName, line: fn.line });
			expMap.set(fn.name, new Set([originKey]));
			const lk = `${apiFile}::${fn.localName}`;
			if (!localNameToOrigins.has(lk)) localNameToOrigins.set(lk, new Set());
			localNameToOrigins.get(lk).add(originKey);
		}
		exportOriginMap.set(apiFile, expMap);
	}

	if (allExports.size === 0) {
		return { totalExports: 0, liveDirectCount: 0, liveTransitiveCount: 0, reachableFileCount: 0, apiFileCount: apiFiles.length, zeroUiExports: [] };
	}

	// 2. Fast BFS reachability from app entrypoint (`main.tsx` / `App.tsx`), zero TS parser cost on non-API files
	const entry = universe.has("main.tsx") ? "main.tsx" : universe.has("main.ts") ? "main.ts" : universe.has("App.tsx") ? "App.tsx" : null;
	const reachableFiles = new Set(entry ? [entry] : []);
	const importersOf = new Map();
	const bfsQueue = entry ? [entry] : [];
	for (let head = 0; head < bfsQueue.length; head += 1) {
		const cur = bfsQueue[head];
		if (testFileSet.has(cur) || apiFileSet.has(cur)) continue;
		const src = readSourceByRel(cur, { cache: false });
		let touchesApi = false;
		for (const dep of extractRuntimeDepsFastFromSource(cur, src, universe, resolveCached)) {
			if (testFileSet.has(dep)) continue;
			if (apiFileSet.has(dep)) touchesApi = true;
			if (!importersOf.has(dep)) importersOf.set(dep, new Set());
			importersOf.get(dep).add(cur);
			if (!reachableFiles.has(dep)) {
				reachableFiles.add(dep);
				bfsQueue.push(dep);
			}
		}
		if (touchesApi && src !== null) sourceCache.set(cur, src);
	}

	// 3. Reverse-expand from apiFiles through barrel re-exporters (only ~300 API-touching files get full TS AST)
	const relevantFiles = new Set(apiFiles);
	const barrelFiles = new Set(apiFiles);
	const revQueue = [...apiFiles];
	for (let head = 0; head < revQueue.length; head += 1) {
		const importers = importersOf.get(revQueue[head]);
		if (!importers) continue;
		for (const impFile of importers) {
			relevantFiles.add(impFile);
			if (barrelFiles.has(impFile)) continue;
			const src = readSourceByRel(impFile);
			if (!src || !MAY_REEXPORT_RE.test(src)) continue;
			if (getAnalysis(impFile)?.reexports.some((re) => barrelFiles.has(re.target))) {
				barrelFiles.add(impFile);
				revQueue.push(impFile);
			}
		}
	}

	const addOrigin = (file, expName, originKey) => {
		if (!exportOriginMap.has(file)) exportOriginMap.set(file, new Map());
		const fMap = exportOriginMap.get(file);
		if (!fMap.has(expName)) fMap.set(expName, new Set());
		const s = fMap.get(expName);
		if (s.has(originKey)) return false;
		s.add(originKey);
		return true;
	};
	const addNsReexport = (file, expName, target) => {
		if (!namespaceReexportMap.has(file)) namespaceReexportMap.set(file, new Map());
		const m = namespaceReexportMap.get(file);
		if (m.has(expName)) return false;
		m.set(expName, target);
		return true;
	};

	for (let pass = 0; pass < 8; pass += 1) {
		let changed = false;
		for (const file of barrelFiles) {
			for (const re of getAnalysis(file)?.reexports ?? []) {
				const tMap = exportOriginMap.get(re.target);
				const tNs = namespaceReexportMap.get(re.target);
				if (re.kind === "star") {
					for (const [expName, origins] of tMap?.entries() ?? []) {
						if (expName === "default") continue;
						for (const o of origins) if (addOrigin(file, expName, o)) changed = true;
					}
					for (const [nsName, nsTarget] of tNs?.entries() ?? []) {
						if (addNsReexport(file, nsName, nsTarget)) changed = true;
					}
				} else if (re.kind === "named") {
					for (const o of tMap?.get(re.origName) ?? []) {
						if (addOrigin(file, re.exportName, o)) changed = true;
					}
					if (tNs?.has(re.origName) && addNsReexport(file, re.exportName, tNs.get(re.origName))) changed = true;
				} else if (re.kind === "namespace") {
					if (addNsReexport(file, re.exportName, re.target)) changed = true;
				}
			}
		}
		if (!changed) break;
	}

	const collectNamespaceHits = (targetFile, localNs, usage, out) => {
		const targetExports = exportOriginMap.get(targetFile);
		if (!targetExports) return;
		for (const prop of usage.namespaceMembers.get(localNs) ?? []) {
			for (const o of targetExports.get(prop) ?? []) out.add(o);
		}
		if (usage.namespaceWholeUsed.has(localNs)) {
			for (const origins of targetExports.values()) for (const o of origins) out.add(o);
		}
	};

	const resolveImportedOriginsInFile = (file, usage) => {
		const info = getAnalysis(file);
		const hits = new Set();
		if (!info) return hits;
		for (const [localName, imp] of info.namedImports.entries()) {
			if (usage.usedIdentifiers.has(localName)) {
				for (const o of exportOriginMap.get(imp.target)?.get(imp.importedName) ?? []) hits.add(o);
			}
			const nsTarget = namespaceReexportMap.get(imp.target)?.get(imp.importedName);
			if (nsTarget) collectNamespaceHits(nsTarget, localName, usage, hits);
		}
		for (const [localNs, target] of info.namespaceImports.entries()) {
			collectNamespaceHits(target, localNs, usage, hits);
		}
		for (const dyn of info.dynamicNamedUses) {
			const targetExports = exportOriginMap.get(dyn.target);
			if (!targetExports) continue;
			if (dyn.names === "*") {
				for (const origins of targetExports.values()) for (const o of origins) hits.add(o);
			} else {
				for (const prop of dyn.names) for (const o of targetExports.get(prop) ?? []) hits.add(o);
			}
		}
		return hits;
	};

	// 4. Direct live callers (mounted reachable non-API, non-test files)
	const liveDirectOrigins = new Set();
	for (const file of relevantFiles) {
		if (!reachableFiles.has(file) || apiFileSet.has(file) || testFileSet.has(file)) continue;
		const src = readSourceByRel(file, { cache: true });
		if (!src) continue;
		const parsed = getParsed(file);
		if (!parsed) continue;
		const info = getAnalysis(file);
		if (!info) continue;
		const hits = new Set();
		const bodyStart = parsed.statements.find(
			(s) => !ts.isImportDeclaration(s) && !(ts.isExportDeclaration(s) && s.moduleSpecifier),
		);
		const bodyText = bodyStart ? src.slice(bodyStart.pos) : "";
		let needsAstUsage = info.dynamicNamedUses.length > 0;
		if (!needsAstUsage) {
			for (const [localName, imp] of info.namedImports.entries()) {
				if (namespaceReexportMap.get(imp.target)?.has(imp.importedName)) {
					needsAstUsage = true;
					break;
				}
				const origins = exportOriginMap.get(imp.target)?.get(imp.importedName);
				if (origins && bodyText.includes(localName)) {
					// Fast path: confirm identifier token in runtime body (or fall back to AST if type-only collision possible)
					needsAstUsage = true;
					break;
				}
			}
		}
		if (!needsAstUsage) {
			for (const target of info.namespaceImports.values()) {
				if (exportOriginMap.has(target)) {
					needsAstUsage = true;
					break;
				}
			}
		}
		if (!needsAstUsage) continue;
		for (const o of resolveImportedOriginsInFile(file, collectRuntimeUsageInNode(parsed))) {
			hits.add(o);
		}
		for (const o of hits) liveDirectOrigins.add(o);
	}

	// 5. Intra-file & inter-API transitive BFS from direct live functions
	const apiGraph = new Map();
	const declToOrigins = new Map();
	const originToNode = new Map();
	for (const apiFile of apiFiles) {
		const parsed = getParsed(apiFile);
		if (!parsed) continue;
		const topDecls = new Map();
		for (const stmt of parsed.statements) {
			if (hasMod(stmt, ts.SyntaxKind.DeclareKeyword)) continue;
			if (ts.isFunctionDeclaration(stmt) && stmt.body) {
				const name = stmt.name?.text ?? (hasMod(stmt, ts.SyntaxKind.DefaultKeyword) ? "default" : null);
				if (name) topDecls.set(name, stmt);
			} else if (ts.isVariableStatement(stmt)) {
				for (const d of stmt.declarationList.declarations) {
					if (ts.isIdentifier(d.name) && d.initializer) topDecls.set(d.name.text, d.initializer);
				}
			} else if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
				const expr = unwrapTypeExpr(stmt.expression);
				if (expr && isFnInit(expr)) topDecls.set("default", expr);
			}
		}
		for (const [localName, astNode] of topDecls.entries()) {
			const fromKey = `${apiFile}::LOCAL::${localName}`;
			const origins = localNameToOrigins.get(`${apiFile}::${localName}`);
			if (origins) {
				declToOrigins.set(fromKey, origins);
				for (const ok of origins) originToNode.set(ok, fromKey);
			}
			const usage = collectRuntimeUsageInNode(astNode);
			const edges = new Set();
			for (const id of usage.usedIdentifiers) {
				if (id !== localName && topDecls.has(id)) edges.add(`${apiFile}::LOCAL::${id}`);
			}
			for (const targetOk of resolveImportedOriginsInFile(apiFile, usage)) {
				const meta = allExports.get(targetOk);
				if (meta) edges.add(`${meta.relFile}::LOCAL::${meta.localName}`);
			}
			if (edges.size > 0) apiGraph.set(fromKey, edges);
		}
	}

	const visitedApi = new Set();
	const apiQueue = [];
	for (const ok of liveDirectOrigins) {
		const nk = originToNode.get(ok);
		if (nk && !visitedApi.has(nk)) {
			visitedApi.add(nk);
			apiQueue.push(nk);
		}
	}
	const liveTransitiveOrigins = new Set();
	for (let head = 0; head < apiQueue.length; head += 1) {
		const cur = apiQueue[head];
		for (const ok of declToOrigins.get(cur) ?? []) {
			if (!liveDirectOrigins.has(ok)) liveTransitiveOrigins.add(ok);
		}
		for (const next of apiGraph.get(cur) ?? []) {
			if (!visitedApi.has(next)) {
				visitedApi.add(next);
				apiQueue.push(next);
			}
		}
	}

	const liveAllOrigins = new Set([...liveDirectOrigins, ...liveTransitiveOrigins]);
	const deadOriginKeys = [...allExports.keys()].filter((ok) => !liveAllOrigins.has(ok));

	// 6. Optional diagnostic reason classification (tests vs unmounted UI vs dead API vs no_callers)
	const testCallerOrigins = new Set();
	const unmountedUiCallerOrigins = new Set();
	const deadApiCallerOrigins = new Set();
	if (classifyReasons && deadOriginKeys.length > 0) {
		for (const [fromKey, targets] of apiGraph.entries()) {
			if (visitedApi.has(fromKey)) continue;
			for (const tNode of targets) {
				for (const ok of declToOrigins.get(tNode) ?? []) {
					if (!liveAllOrigins.has(ok)) deadApiCallerOrigins.add(ok);
				}
			}
		}
		const deadNames = [...new Set(deadOriginKeys.map((ok) => allExports.get(ok).name).filter((n) => n !== "default"))];
		const deadBases = [...new Set(deadOriginKeys.map((ok) => path.posix.basename(allExports.get(ok).relFile, ".ts")))];
		const tokenRe = new RegExp([...deadBases, ...deadNames].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"));

		// Only scan test files and unmounted UI files that actually contain one of the dead API basenames/export names
		for (const rel of universe) {
			if (apiFileSet.has(rel)) continue;
			const isTest = testFileSet.has(rel);
			if (!isTest && reachableFiles.has(rel)) continue;
			const content = readSourceByRel(rel, { cache: false });
			if (!content || !tokenRe.test(content)) continue;
			sourceCache.set(rel, content);
			const parsed = getParsed(rel);
			if (!parsed) continue;
			for (const ok of resolveImportedOriginsInFile(rel, collectRuntimeUsageInNode(parsed))) {
				if (liveAllOrigins.has(ok)) continue;
				if (isTest) testCallerOrigins.add(ok);
				else unmountedUiCallerOrigins.add(ok);
			}
		}
	}

	const zeroUiExports = deadOriginKeys
		.map((ok) => {
			const meta = allExports.get(ok);
			const reason = unmountedUiCallerOrigins.has(ok)
				? "only_unmounted_ui_callers"
				: testCallerOrigins.has(ok)
					? "only_test_callers"
					: deadApiCallerOrigins.has(ok)
						? "only_dead_api_callers"
						: "no_callers";
			return { file: meta.file, name: meta.name, line: meta.line, reason };
		})
		.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.name.localeCompare(b.name));

	return {
		totalExports: allExports.size,
		liveDirectCount: liveDirectOrigins.size,
		liveTransitiveCount: liveTransitiveOrigins.size,
		reachableFileCount: reachableFiles.size,
		apiFileCount: apiFiles.length,
		zeroUiExports,
	};
}

export { apiPathInside, literalText, resolveExprCandidates, relative as repoRelative };
