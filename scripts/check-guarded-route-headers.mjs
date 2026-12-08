/**
 * Клиент обязан посылать то, что требует охрана маршрута.
 *
 * ЗАЧЕМ. Самый дорогой класс дефектов этого продукта — «работает только на этой
 * машине». Часть маршрутов закрыта охраной `apps/api/src/accessGuard.ts`: без
 * заголовка `x-dente-admin-secret` она отвечает 403, а если секрет на сервере не
 * задан — 503. В корневом `.env` этой машины секрет ЗАКОММЕНТИРОВАН, зато
 * включены лазейки `DENTE_CLINICAL_ALLOW_UNGUARDED_READS/MUTATIONS`, и они гасят
 * охрану целиком. Лазейки живут только пока `NODE_ENV !== "production"`, то есть
 * у настоящего заказчика их нет.
 *
 * Из этого следует то, что нельзя увидеть ни типами, ни тестами, ни глазами:
 * панель, зовущая охраняемый адрес без заголовка, локально зелёная, а в клинике
 * мертва. Проверено живьём 29 июля на отдельном порту с заданным секретом и
 * выключенными лазейками: `/api/communications/campaigns`,
 * `/api/communications/templates`, `/api/communications/outbox`,
 * `/api/reports/summary`, `/api/schedule/day-confirmations` — все 403 при
 * действительных токенах кабинета и сотрудника. Это разделы «Рассылки», «Очередь
 * отправки», «Отчёты руководителя» и «Подтверждение дня».
 *
 * ПОЧЕМУ ГЕЙТ, А НЕ РУЧНОЙ ОБХОД. Файлов веба с голым `fetch("/api/…")` — почти
 * семьдесят, вызовов охраны на сервере — больше двухсот. Руками это не
 * пересматривается, а без проверки завтра добавят следующий такой вызов.
 *
 * ВЕРСИЯ 2: РАЗБОР ДЕРЕВОМ, А НЕ РЕГУЛЯРНЫМ ВЫРАЖЕНИЕМ. Прежний текстовый
 * разбор давал 9 находок: 8 ложных, 1 настоящую, и пропускал ещё одну настоящую.
 * Оба промаха — следствие «искать написание, а не свойство потока данных». Теперь
 * разбор через TypeScript AST (`scripts/lib/guarded-header-analysis.mjs`).
 *
 * Только чтение. Ненулевой код возврата при находках, чтобы ставить в гейт.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const require_ = createRequire(import.meta.url);
const ts = require_("typescript");

import {
	HEADER_HELPERS as ANALYSIS_HEADER_HELPERS,
	CONDUIT_REASON,
	collectFetchCalls,
	findCallers,
	isTestFile,
} from "./lib/guarded-header-analysis.mjs";

const ROUTES_DIR = "apps/api/src/routes";
const WEB_DIR = "apps/web/src";

/**
 * Охрана, которая требует админский секрет. Имена — из accessGuard.ts и маршрутов.
 *
 * РАСШИРЕНО 2026-08-07: добавлены секретные охраны (requireSettingsAccess,
 * requireScheduleMutationAccess/Context, requireTelegramControlPlaneAccess,
 * requireDicomWebSettingsAccess, requirePayoutAccess, requireNonDoctorAccess).
 * Каждая читает x-dente-admin-secret, сверяя с ОТДЕЛЬНОЙ переменной окружения
 * (DENTE_SETTINGS_ADMIN_SECRET, DENTE_SCHEDULE_ADMIN_SECRET и т.п.). Клиент
 * обязан слать заголовок сам через denteAdminSecretRequestHeaders() или
 * auth.settingsAccessHeaders() / auth.scheduleMutationHeaders() /
 * telegramControlPlaneHeaders().
 *
 * РАСШИРЕНО 2026-11-25: добавлена `scopeForReport` — файловая обёртка над
 * `requireClinicalReadContext` из `apps/api/src/routes/reports/reportsShared.ts`.
 * Маршруты отчётов (revenueAndDebtReportsRoutes.ts, clinicalWorkloadReportsRoutes.ts,
 * doctorPerformancePayrollRoutes.ts) зовут охрану через неё — ВСЕГДА, без исключений.
 * Добавлена сюда вместо поиска по обёрткам: функция определена в ДРУГОМ файле, чем
 * маршруты, и localGuardWrappers(code) её не видит (анализирует один файл). Проверено
 * живьём: /api/reports/summary возвращает 403 при включённой охране.
 */
const GUARD_NAMES = [
	"requireClinicalReadAccess",
	"requireClinicalMutationAccess",
	"requireClinicalReadContext",
	"requireClinicalMutationContext",
	"requireSettingsAccess",
	"requireScheduleMutationAccess",
	"requireScheduleMutationContext",
	"requireTelegramControlPlaneAccess",
	"requireDicomWebSettingsAccess",
	"requirePayoutAccess",
	"requireNonDoctorAccess",
	// Файловая обёртка над requireClinicalReadContext / requireExecutiveAccess для всех маршрутов отчётов.
	// Определена в apps/api/src/routes/reports/reportsShared.ts, зовётся из трёх
	// подмодулей reports/.
	"scopeForReport",
	"withTenantReportScope",
];

/**
 * ОХРАНА, КОТОРУЮ ЭТОТ ГЕЙТ НЕ ПРОВЕРЯЕТ, — НАЗВАНА ВСЛУХ, ЧТОБЫ ВЫВОД НЕ
 * ЗВУЧАЛ КАК «ПРОВЕРЕНО ВСЁ».
 *
 * «охраняемых маршрутов сервера: N» — про маршруты под ЧЕТЫРЬМЯ функциями из
 * accessGuard.ts, и только про них. В routes/ живут ещё минимум две СИСТЕМЫ
 * охраны, и судьба голого `fetch` у них разная:
 *
 * 1. СВОЙ АДМИНСКИЙ СЕКРЕТ — клиент ОБЯЗАН слать заголовок вручную. Каждая из
 *    этих функций читает `x-dente-admin-secret` (у нескольких — отдельный секрет
 *    настроек из env), а глобальная обёртка fetch (apps/web/src/lib/apiAuthFetch.ts)
 *    этот заголовок НЕ подставляет. Голый fetch на таком маршруте в клинике
 *    ответит 403, но здесь он не ищется — непроверенная часть, и она названа.
 *
 * 2. ПРАВО ПО ТОКЕНУ — клиенту слать нечего. `requirePermission` и её мягкий
 *    вариант читают только x-dente-clinic-token / x-dente-staff-token, которые
 *    глобальная обёртка fetch вставляет САМА (installApiAuthFetch в main.tsx).
 *    Голый fetch для таких маршрутов НОРМАЛЕН, а включение этих имён в
 *    GUARD_NAMES дало бы ложную находку на каждом вызове — ровно тот провал,
 *    против которого предостерегает комментарий выше («89 % ложных
 *    срабатываний»). Проверено прогоном 2026-08-07: /api/sberbank/status при
 *    токенах кабинета и сотрудника отвечает одинаково с админским секретом и
 *    без него, а без токенов — 401.
 */
const SECRET_BASED_OTHER_GUARDS = [
	"requireSettingsAccess",
	"requireScheduleMutationAccess",
	"requireScheduleMutationContext",
	"requireTelegramControlPlaneAccess",
	"requireDicomWebSettingsAccess",
	"requirePayoutAccess",
	"requireNonDoctorAccess",
];

const TOKEN_ONLY_OTHER_GUARDS = [
	"requirePermission",
	"enforcePermissionWhenStaffKnown",
	"requireStaffIdentity",
];

/**
 * Признаки того, что вызов посылает админский секрет, — ОДИН на оба файла.
 * Состав и обоснование каждого имени лежат рядом с объявлением в
 * `lib/guarded-header-analysis.mjs`; держать перечень ещё и здесь незачем.
 */
/*
 * СПИСОК ЗДЕСЬ БОЛЬШЕ НЕ ДУБЛИРУЕТСЯ. Прежде тут лежала вторая копия
 * HEADER_HELPERS, и она разъехалась с действующей: в анализаторе было десять
 * имён, здесь девять — не хватало `staffMutationHeaders` (замер 2026-08-07).
 * Комментарий выше сам предупреждает, что правка одной копии без второй выглядит
 * как работающее расширение и молча ничего не меняет, — и ровно это произошло.
 * Одно объявление на оба файла лишает расхождение возможности возникнуть.
 */
const HEADER_HELPERS = ANALYSIS_HEADER_HELPERS;

function sources(dir, extensions) {
	const out = [];
	for (const entry of readdirSync(dir)) {
		if (entry === "node_modules" || entry === "dist") continue;
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) {
			out.push(...sources(full, extensions));
			continue;
		}
		if (extensions.includes(extname(entry))) out.push(full);
	}
	return out;
}

/**
 * Вырезание комментариев. В этом проекте принято подробно объяснять в
 * комментариях, какой адрес почему сломан, — и без вырезания проверка ловила бы
 * собственную документацию как настоящий вызов.
 *
 * ПОЧЕМУ НЕ РЕГУЛЯРНЫМ ВЫРАЖЕНИЕМ, как было сначала. Прежняя строка
 * `text.replace(/\/\*[\s\S]*?\*\//g, "")` ослепила проверку на ЦЕЛОМ ФАЙЛЕ.
 * В routes/imaging.ts (строка 3083) есть заголовок запроса:
 *     Accept: "application/dicom+json, application/json;q=0.9, * / *;q=0.1"
 * (звёздочка-слэш-звёздочка написана здесь с пробелами, чтобы не повторить беду).
 * Внутри этой СТРОКИ живёт последовательность «слэш-звёздочка», и выражение
 * считало её началом комментария, после чего съедало всё до следующего
 * «звёздочка-слэш» — тысячи строк вместе со всеми 25 регистрациями маршрутов
 * файла. Из-за этого ни один охраняемый маршрут раздела «Снимки» в находки не
 * попадал, и POST /api/imaging/visiograph-ai пришлось искать глазами.
 *
 * Теперь текст проходится посимвольно, и внутри строковых литералов комментарии
 * не ищутся вовсе. Переводы строк у вырезанных комментариев сохраняются: номера
 * строк в отчёте обязаны совпадать с файлом, иначе находку невозможно открыть.
 */
function stripComments(text) {
	let out = "";
	let index = 0;
	let quote = null;
	while (index < text.length) {
		const char = text[index];
		const next = text[index + 1];
		if (quote) {
			if (char === "\\") {
				out += char + (next ?? "");
				index += 2;
				continue;
			}
			if (char === quote) quote = null;
			out += char;
			index += 1;
			continue;
		}
		if (char === '"' || char === "'" || char === "`") {
			quote = char;
			out += char;
			index += 1;
			continue;
		}
		if (char === "/" && next === "*") {
			const end = text.indexOf("*/", index + 2);
			const stop = end === -1 ? text.length : end + 2;
			/* Только переводы строк — чтобы номера строк не съехали. */
			out += text.slice(index, stop).replace(/[^\n]/g, "");
			index = stop;
			continue;
		}
		if (char === "/" && next === "/") {
			const end = text.indexOf("\n", index);
			index = end === -1 ? text.length : end;
			continue;
		}
		out += char;
		index += 1;
	}
	return out;
}

function lineOf(text, index) {
	return text.slice(0, index).split("\n").length;
}

/** Тело функции по её объявлению: от первой «{» после списка параметров. */
function functionBody(text, declIndex) {
	const open = text.indexOf("{", declIndex);
	if (open === -1) return "";
	let depth = 0;
	for (let i = open; i < text.length; i += 1) {
		if (text[i] === "{") depth += 1;
		else if (text[i] === "}") {
			depth -= 1;
			if (depth === 0) return text.slice(open, i + 1);
		}
	}
	return text.slice(open);
}

/**
 * Местные обёртки вокруг охраны.
 *
 * ЗАЧЕМ ЭТО ЕСТЬ. Первая версия проверки НЕ НАШЛА `/api/reports/summary`, хотя я
 * своими руками получил на нём 403 на живом сервере. Причина: обработчик зовёт не
 * охрану напрямую, а местную обёртку `scopeFor(request, reply, "report summary")`
 * (reports.ts:199), и уже она внутри зовёт `requireClinicalReadContext`
 * (reports.ts:207). Проверка, оправдывающая заведомо виновный вызов, хуже
 * отсутствующей — поэтому обёртки разбираются на один уровень вглубь.
 *
 * ПОЧЕМУ РАЗБОР ИДЁТ ПО ДЕРЕВУ, А НЕ СЧЁТОМ СКОБОК. Версия со счётом скобок
 * ЛОМАЛАСЬ на этой самой обёртке, и самопроверка гейта её же и поймала — гейт
 * отказывался работать с кодом 2. Тело функции искалось как «первая `{` после
 * объявления», а у `scopeFor` многострочная сигнатура с фигурными скобками
 * ВНУТРИ ТИПА ВОЗВРАТА:
 *
 *     async function scopeFor(
 *         request: FastifyRequest, reply: FastifyReply, area: string,
 *     ): Promise<{                 // <- первая «{» оказывалась ЗДЕСЬ
 *         scope: ReportScope;
 *     } | null> {                  // <- счётчик обнулялся ЗДЕСЬ
 *
 * За тело функции принималась аннотация типа. Охраны внутри неё нет, обёртка не
 * опознавалась, и все охраняемые маршуты этого файла выпадали из проверки.
 * Считать скобки в языке с типами нельзя: `{` в типе неотличима от `{` тела.
 * Обход дерева TypeScript этой двусмысленности не имеет — у узла функции тело
 * взято отдельным полем.
 */
function localGuardWrappers(code, fileName = "file.ts") {
	const source = ts.createSourceFile(
		fileName,
		code,
		ts.ScriptTarget.Latest,
		true,
		ts.ScriptKind.TS,
	);
	const names = new Set();

	const bodyMentionsGuard = (body) => {
		if (!body) return false;
		let found = false;
		const walk = (node) => {
			if (!found && ts.isIdentifier(node) && GUARD_NAMES.includes(node.text)) {
				found = true;
			}
			node.forEachChild(walk);
		};
		walk(body);
		return found;
	};

	const visit = (node) => {
		if (ts.isFunctionDeclaration(node) && node.name && node.body) {
			if (bodyMentionsGuard(node.body)) names.add(node.name.text);
		} else if (
			ts.isVariableDeclaration(node) &&
			ts.isIdentifier(node.name) &&
			node.initializer &&
			(ts.isArrowFunction(node.initializer) ||
				ts.isFunctionExpression(node.initializer)) &&
			node.initializer.body
		) {
			if (bodyMentionsGuard(node.initializer.body)) names.add(node.name.text);
		}
		node.forEachChild(visit);
	};
	visit(source);
	return [...names];
}

const ROUTE_FACTORY_NAMES = new Set([
	"defineTenantQuery",
	"defineTenantMutation",
	"defineStreamRoute",
	"definePublicRoute",
	"defineWebhookRoute",
]);

const ROUTE_HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete"]);

function resolveStaticString(node, stringConstants) {
	if (!node) return null;
	if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
		return node.text;
	}
	if (ts.isIdentifier(node) && stringConstants.has(node.text)) {
		return stringConstants.get(node.text);
	}
	return null;
}

function resolveMethodsProperty(node, stringConstants) {
	if (!node) return [];
	const single = resolveStaticString(node, stringConstants);
	if (single) return [single.toUpperCase()];
	if (ts.isArrayLiteralExpression(node)) {
		const out = [];
		for (const elem of node.elements) {
			const val = resolveStaticString(elem, stringConstants);
			if (val) out.push(val.toUpperCase());
		}
		return out;
	}
	return [];
}

function getObjectProp(obj, propName) {
	for (const prop of obj.properties) {
		if (!ts.isPropertyAssignment(prop)) continue;
		const key = ts.isIdentifier(prop.name)
			? prop.name.text
			: ts.isStringLiteral(prop.name)
				? prop.name.text
				: null;
		if (key === propName) return prop.initializer;
	}
	return null;
}

const importedExportIdsCache = new Map();

function getExportedBindingsIdentifiers(targetFile) {
	if (importedExportIdsCache.has(targetFile)) {
		return importedExportIdsCache.get(targetFile);
	}
	const map = new Map();
	importedExportIdsCache.set(targetFile, map);
	if (!existsSync(targetFile)) return map;
	const code = readFileSync(targetFile, "utf8");
	const source = ts.createSourceFile(
		targetFile,
		code,
		ts.ScriptTarget.Latest,
		true,
		ts.ScriptKind.TS,
	);
	const collectIds = (node) => {
		const ids = new Set();
		const walk = (n) => {
			if (ts.isIdentifier(n)) ids.add(n.text);
			n.forEachChild(walk);
		};
		walk(node);
		return ids;
	};
	const visit = (node) => {
		if (ts.isFunctionDeclaration(node) && node.name && node.body) {
			map.set(node.name.text, collectIds(node.body));
		} else if (ts.isVariableStatement(node)) {
			for (const decl of node.declarationList.declarations) {
				if (ts.isIdentifier(decl.name) && decl.initializer) {
					map.set(decl.name.text, collectIds(decl.initializer));
				}
			}
		}
		node.forEachChild(visit);
	};
	visit(source);
	return map;
}

function resolveRelativeTsModule(fromFile, specifier) {
	if (!specifier.startsWith(".")) return null;
	const base = resolve(dirname(fromFile), specifier);
	const candidates = base.endsWith(".js")
		? [base.slice(0, -3) + ".ts", base]
		: [base + ".ts", join(base, "index.ts"), base];
	for (const candidate of candidates) {
		if (existsSync(candidate) && statSync(candidate).isFile()) {
			return candidate;
		}
	}
	return null;
}

/**
 * Разбирает регистрации маршрутов в файле по AST TypeScript:
 *   - `app.get("/api/...", ...)` / `server.post(...)` / `fastify.route({ method, url })`
 *   - `defineTenantQuery` / `defineTenantMutation` / `defineStreamRoute` / `definePublicRoute` / `defineWebhookRoute`
 * и собирает идентификаторы, достижимые из обработчика маршрута (локальные и импортированные обработчики).
 */
export function extractRoutesFromSource(code, fileName) {
	if (!code.includes("/api/")) return [];
	const source = ts.createSourceFile(
		fileName,
		code,
		ts.ScriptTarget.Latest,
		true,
		ts.ScriptKind.TS,
	);

	const stringConstants = new Map();
	const localBindings = new Map();
	const importedBindings = new Map();

	for (const stmt of source.statements) {
		if (
			ts.isImportDeclaration(stmt) &&
			ts.isStringLiteral(stmt.moduleSpecifier) &&
			stmt.importClause?.namedBindings &&
			ts.isNamedImports(stmt.importClause.namedBindings)
		) {
			const targetFile = resolveRelativeTsModule(
				fileName,
				stmt.moduleSpecifier.text,
			);
			if (!targetFile) continue;
			const targetExports = getExportedBindingsIdentifiers(targetFile);
			for (const el of stmt.importClause.namedBindings.elements) {
				const importedName = (el.propertyName ?? el.name).text;
				const localName = el.name.text;
				const ids = targetExports.get(importedName);
				if (ids) importedBindings.set(localName, ids);
			}
		}
	}

	const collectTopAndNestedBindings = (node) => {
		if (ts.isFunctionDeclaration(node) && node.name && node.body) {
			localBindings.set(node.name.text, node.body);
		} else if (
			ts.isVariableDeclaration(node) &&
			ts.isIdentifier(node.name) &&
			node.initializer
		) {
			if (
				ts.isStringLiteral(node.initializer) ||
				ts.isNoSubstitutionTemplateLiteral(node.initializer)
			) {
				stringConstants.set(node.name.text, node.initializer.text);
			} else if (
				ts.isArrowFunction(node.initializer) ||
				ts.isFunctionExpression(node.initializer)
			) {
				localBindings.set(node.name.text, node.initializer);
			}
		}
		node.forEachChild(collectTopAndNestedBindings);
	};
	collectTopAndNestedBindings(source);

	const collectReachableIdentifiers = (rootNode) => {
		const found = new Set();
		const visitedNodes = new Set();
		const expand = (node, depth) => {
			if (!node || visitedNodes.has(node)) return;
			visitedNodes.add(node);
			const walk = (n) => {
				if (ts.isIdentifier(n)) {
					found.add(n.text);
					const importedIds = importedBindings.get(n.text);
					if (importedIds) {
						for (const id of importedIds) found.add(id);
					}
					if (depth < 2 && localBindings.has(n.text)) {
						expand(localBindings.get(n.text), depth + 1);
					}
				}
				n.forEachChild(walk);
			};
			walk(node);
		};
		expand(rootNode, 0);
		return found;
	};

	const registrations = [];
	const visit = (node) => {
		if (ts.isCallExpression(node)) {
			let specList = [];
			if (
				ts.isIdentifier(node.expression) &&
				ROUTE_FACTORY_NAMES.has(node.expression.text)
			) {
				const specObj = node.arguments.find((arg) =>
					ts.isObjectLiteralExpression(arg),
				);
				if (specObj) {
					const path = resolveStaticString(
						getObjectProp(specObj, "path") ?? getObjectProp(specObj, "url"),
						stringConstants,
					);
					if (path?.startsWith("/api/")) {
						let methods = resolveMethodsProperty(
							getObjectProp(specObj, "method"),
							stringConstants,
						);
						if (
							methods.length === 0 &&
							node.expression.text === "defineTenantQuery"
						) {
							methods = ["GET"];
						}
						for (const method of methods) {
							specList.push({ method, path });
						}
					}
				}
			} else if (ts.isPropertyAccessExpression(node.expression)) {
				const propName = node.expression.name.text.toLowerCase();
				if (ROUTE_HTTP_METHODS.has(propName) && node.arguments.length >= 2) {
					const path = resolveStaticString(node.arguments[0], stringConstants);
					if (path?.startsWith("/api/")) {
						specList.push({ method: propName.toUpperCase(), path });
					}
				} else if (
					propName === "route" &&
					node.arguments.length >= 1 &&
					ts.isObjectLiteralExpression(node.arguments[0])
				) {
					const routeObj = node.arguments[0];
					const path = resolveStaticString(
						getObjectProp(routeObj, "url") ?? getObjectProp(routeObj, "path"),
						stringConstants,
					);
					if (path?.startsWith("/api/")) {
						const methods = resolveMethodsProperty(
							getObjectProp(routeObj, "method"),
							stringConstants,
						);
						for (const method of methods) {
							specList.push({ method, path });
						}
					}
				}
			}

			if (specList.length > 0) {
				const line =
					source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
				const identifiers = collectReachableIdentifiers(node);
				for (const spec of specList) {
					registrations.push({
						line,
						method: spec.method,
						path: spec.path,
						identifiers,
					});
				}
			}
		}
		node.forEachChild(visit);
	};
	visit(source);
	return registrations;
}

/**
 * Охраняемые маршруты сервера.
 */
export function collectGuardedRoutes() {
	const routes = [];
	for (const file of sources(ROUTES_DIR, [".ts"])) {
		const code = readFileSync(file, "utf8");
		const indicators = [...GUARD_NAMES, ...localGuardWrappers(code, file)];
		for (const reg of extractRoutesFromSource(code, file)) {
			const guard = indicators.find((name) => reg.identifiers.has(name));
			if (!guard) continue;
			routes.push({
				file,
				line: reg.line,
				method: reg.method,
				path: reg.path,
				guard,
			});
		}
	}
	return routes;
}

/**
 * Маршруты под охраной, которой этот гейт НЕ ЗНАЕТ. Нужны только для честного
 * вывода: в находки они не попадают, потому что механика каждой системы другая.
 *
 * Числа СЧИТАЮТСЯ, а не вписаны: вписанное число гниёт со следующим маршрутом,
 * и тогда честная строка станет очередным ложным успокоением.
 *
 * Уже проверенные маршруты (под requireClinical* напрямую или через местную
 * обёртку) исключаются по паре файл+строка, иначе одно и то же считалось бы
 * дважды и «не проверено» выглядело бы больше, чем есть.
 */
export function collectOtherGuardedRoutes(alreadyChecked) {
	const checked = new Set(
		alreadyChecked.map((route) => `${route.file}:${route.line}`),
	);
	const secret = [];
	const token = [];
	for (const file of sources(ROUTES_DIR, [".ts"])) {
		const code = readFileSync(file, "utf8");
		for (const reg of extractRoutesFromSource(code, file)) {
			if (checked.has(`${file}:${reg.line}`)) continue;
			const entry = {
				file,
				line: reg.line,
				method: reg.method,
				path: reg.path,
			};
			/*
			 * Секрет проверяется ПЕРВЫМ и это не порядок ради порядка: у маршрута
			 * может стоять и право по токену, и секрет настроек (например
			 * PUT /api/settings/staff/:staffId/authority). Клиент там обязан слать
			 * секрет, значит маршрут относится к непроверенной части, а не к
			 * безопасной.
			 */
			const secretGuard = SECRET_BASED_OTHER_GUARDS.find((name) =>
				reg.identifiers.has(name),
			);
			if (secretGuard) {
				secret.push({ ...entry, guard: secretGuard });
				continue;
			}
			const tokenGuard = TOKEN_ONLY_OTHER_GUARDS.find((name) =>
				reg.identifiers.has(name),
			);
			if (tokenGuard) token.push({ ...entry, guard: tokenGuard });
		}
	}
	return { secret, token };
}

/**
 * Вызовы `fetch` к своему серверу из веба — РАЗБОРОМ ДЕРЕВА.
 *
 * ЧТО ИЗМЕНИЛОСЬ ПРОТИВ ТЕКСТОВОГО РАЗБОРА и почему это не украшение:
 *
 * 1. АДРЕС РАЗВОРАЧИВАЕТСЯ. `fetch(dayConfirmationsRequestPath(date))` теперь
 *    виден: имя сборщика адреса раскрывается до «/api/schedule/day-confirmations».
 *    Текстовый разбор требовал литерала в скобках и МОЛЧА выбрасывал такой вызов —
 *    это и была слепота на настоящее нарушение.
 *
 * 2. ЗАГОЛОВКИ ПРОСЛЕЖИВАЮТСЯ ЧЕРЕЗ ГРАНИЦУ ФУНКЦИИ. Если `fetch` берёт
 *    заголовки из ПАРАМЕТРА своей функции, обвинять эту функцию нельзя: она
 *    посредник, а помощника зовут её вызывающие. Гейт находит вызывающих по
 *    имени и требует помощника у КАЖДОГО. Виноватым называется вызывающий,
 *    который не передал, а не библиотека.
 *
 * ГРАНИЦЫ, названные честно. Вызывающие ищутся по ИМЕНИ функции по всему вебу, без
 * разбора импортов: две разные функции с одним именем будут смешаны. Это делает
 * проверку МЯГЧЕ (лишний «правильный» вызывающий может оправдать посредника), но
 * не жёстче — ложных обвинений отсюда не появляется. Посредник, у которого не
 * нашлось ни одного вызывающего, считается НЕ доказанным и попадает в находки.
 */
export function collectWebCalls() {
	const files = sources(WEB_DIR, [".ts", ".tsx"]);
	const calls = [];
	for (const file of files) calls.push(...collectFetchCalls(file));

	/*
	 * Посредники: `fetch` внутри них берёт заголовки из параметра. Спрашиваем
	 * каждого вызывающего по всему вебу. Тесты в счёт не идут: тест может
	 * передать секрет, которого нет у панели.
	 */
	const conduitNames = new Set(
		calls
			.filter((call) => call.reason === CONDUIT_REASON && call.fnName)
			.map((call) => call.fnName),
	);
	const callerVerdict = new Map();
	if (conduitNames.size > 0) {
		for (const file of files) {
			if (isTestFile(file)) continue;
			for (const name of conduitNames) {
				for (const caller of findCallers(file, name)) {
					const previous = callerVerdict.get(name) ?? {
						total: 0,
						guarded: 0,
						offenders: [],
					};
					previous.total += 1;
					if (caller.passesHelper) previous.guarded += 1;
					else previous.offenders.push(`${caller.file}:${caller.line}`);
					callerVerdict.set(name, previous);
				}
			}
		}
	}

	for (const call of calls) {
		if (call.reason !== CONDUIT_REASON) continue;
		const verdict = callerVerdict.get(call.fnName);
		if (verdict && verdict.total > 0 && verdict.offenders.length === 0) {
			call.sendsSecret = true;
			call.reason = `посредник: все ${verdict.total} вызывающих передают заголовки`;
			continue;
		}
		call.offenders = verdict ? verdict.offenders : [];
		call.reason = verdict
			? `посредник: ${verdict.offenders.length} из ${verdict.total} вызывающих без заголовков`
			: "посредник без единого найденного вызывающего";
	}

	return calls;
}

/**
 * Сведение адреса маршрута с адресом вызова, ПОЗВЕНЬЕВО.
 *
 * ПОЧЕМУ НЕ РЕГУЛЯРНЫМ ВЫРАЖЕНИЕМ, как было сначала. Первая версия подставляла
 * вместо `${…}` слово SEGMENT, потом заменяла его на «x» и сводила выражением.
 * На этом она пропускала целый класс вызовов, и нашёл его субагент, а не я:
 *   - `/api/communications/outbox/${id}/${action}` против маршрута
 *     `/api/communications/outbox/:id/cancel` — второе звено на сервере ЛИТЕРАЛ,
 *     а на клиенте подстановка, и «x» с «cancel» не сводился никогда;
 *   - `/api/communications/outbox${query}` — строка запроса приклеена
 *     подстановкой, поэтому `split("?")` её не отрезал, и звено «outboxSEGMENT»
 *     не совпадало с «outbox».
 * Четыре настоящих охраняемых вызова из-за этого гейт НЕ показывал; их закрыли
 * руками, а проверка молчала бы и на пятом.
 *
 * Теперь звенья сравниваются по отдельности: `:param` принимает любое звено, а
 * звено с подстановкой сводится по неизменной части до и после неё.
 */
export function segmentsMatch(routeSegment, webSegment) {
	if (routeSegment.startsWith(":")) return true;
	if (!webSegment.includes("SEGMENT")) return routeSegment === webSegment;
	const first = webSegment.indexOf("SEGMENT");
	const prefix = webSegment.slice(0, first);
	const suffix = webSegment
		.slice(first + "SEGMENT".length)
		.replace(/SEGMENT/g, "");
	if (prefix && !routeSegment.startsWith(prefix)) return false;
	if (suffix && !routeSegment.endsWith(suffix)) return false;
	return true;
}

export function pathsMatch(routePath, webPath) {
	const routeSegments = routePath.split("/").filter(Boolean);
	const webSegments = webPath.split("/").filter(Boolean);
	if (routeSegments.length !== webSegments.length) return false;
	return routeSegments.every((segment, index) =>
		segmentsMatch(segment, webSegments[index] ?? ""),
	);
}

/**
 * Насколько точно адрес вызова сел на маршрут: чем меньше догадок, тем точнее.
 *
 * Нужно, чтобы вызов приписывался САМОМУ подходящему маршруту. Иначе
 * `/api/patients/${id}` мог бы сесть на литеральный `/api/patients/duplicates`
 * (подстановка формально совпадает с любым словом) и обвинить панель в отказе,
 * которого у неё нет.
 */
export function matchPrecision(routePath, webPath) {
	const routeSegments = routePath.split("/").filter(Boolean);
	const webSegments = webPath.split("/").filter(Boolean);
	let exact = 0;
	for (let i = 0; i < routeSegments.length; i += 1) {
		if (
			!routeSegments[i]?.startsWith(":") &&
			routeSegments[i] === webSegments[i]
		)
			exact += 1;
	}
	return exact;
}

export function runCli() {
	/*
	 * САМОПРОВЕРКА. Проверка, которая ничего не находит, опаснее отсутствующей: она
	 * даёт спокойствие, ничего не охраняя. Здесь на выдуманных данных проверяется,
	 * что механизм умеет и находить, и не придираться.
	 */
	{
	const guardedPath = "/api/самопроверка/охраняемый/:id";
	const mustFlag = pathsMatch(
		guardedPath,
		"/api/самопроверка/охраняемый/SEGMENT",
	);
	const mustNotFlag = pathsMatch(
		guardedPath,
		"/api/самопроверка/другой/SEGMENT",
	);
	if (!mustFlag) {
		console.error(
			"САМОПРОВЕРКА НЕ ПРОШЛА: адрес с подстановкой не совпал с :param — находки терялись бы",
		);
		process.exit(2);
	}
	if (mustNotFlag) {
		console.error(
			"САМОПРОВЕРКА НЕ ПРОШЛА: чужой адрес совпал — были бы ложные находки",
		);
		process.exit(2);
	}
	/*
	 * СЛЕПОЕ ПЯТНО, НАЙДЕННОЕ СУБАГЕНТОМ, закреплено здесь навсегда. Ровно эти два
	 * случая гейт пропускал, и четыре охраняемых вызова пришлось находить глазами:
	 * подстановка на месте литерального звена маршрута и строка запроса, приклеенная
	 * подстановкой. Если хоть одна строка ниже перестанет выполняться, проверка
	 * снова начала оправдывать виновных.
	 */
	const blindSpots = [
		[
			"/api/communications/outbox/:id/cancel",
			"/api/communications/outbox/SEGMENT/SEGMENT",
		],
		[
			"/api/communications/campaigns/:id/launch",
			"/api/communications/campaigns/SEGMENT/SEGMENT",
		],
		["/api/communications/outbox", "/api/communications/outboxSEGMENT"],
	];
	for (const [routePath, webPath] of blindSpots) {
		if (!pathsMatch(routePath, webPath)) {
			console.error(
				`САМОПРОВЕРКА НЕ ПРОШЛА: ${webPath} не сведён с ${routePath}.`,
			);
			console.error(
				"Это слепое пятно уже стоило четырёх пропущенных вызовов — сведение звеньев сломано.",
			);
			process.exit(2);
		}
	}
	/*
	 * СЛЕПОТА НА ЦЕЛЫЙ ФАЙЛ, тоже найденная субагентом. Строка с заголовком
	 * Accept, содержащая «звёздочка-слэш-звёздочка», раньше съедала весь остаток
	 * файла вместе с регистрациями маршрутов. Проверяем на том же образце.
	 */
	const acceptHeaderSample = [
		'const headers = { Accept: "application/json;q=0.9, ' +
			"*/*" +
			';q=0.1" };',
		'app.post("/api/самопроверка/после-заголовка", async () => {',
		"  await requireClinicalReadAccess(request, reply, 'проверка');",
		"});",
	].join("\n");
	if (
		!stripComments(acceptHeaderSample).includes(
			"/api/самопроверка/после-заголовка",
		)
	) {
		console.error(
			"САМОПРОВЕРКА НЕ ПРОШЛА: строка с заголовком Accept съедает маршруты за собой.",
		);
		console.error(
			"Так уже терялись все 25 маршрутов routes/imaging.ts — разбор комментариев сломан.",
		);
		process.exit(2);
	}
	/* И обратное: настоящий комментарий обязан вырезаться, иначе поймаем документацию. */
	if (
		stripComments('/* app.get("/api/выдуманный") */\nconst x = 1;').includes(
			"/api/выдуманный",
		)
	) {
		console.error(
			"САМОПРОВЕРКА НЕ ПРОШЛА: комментарии не вырезаются — проверка поймает свою документацию",
		);
		process.exit(2);
	}

	/* И обратное: разное число звеньев сводиться не должно. */
	if (
		pathsMatch("/api/patients/duplicates", "/api/patients/SEGMENT/duplicates")
	) {
		console.error(
			"САМОПРОВЕРКА НЕ ПРОШЛА: адреса с разным числом звеньев сведены — будут ложные находки",
		);
		process.exit(2);
	}

	const withHelper = `({ headers: denteClinicalReadHeaders() })`;
	const withoutHelper = `({ method: "POST" })`;
	if (!HEADER_HELPERS.some((h) => withHelper.includes(h))) {
		console.error(
			"САМОПРОВЕРКА НЕ ПРОШЛА: вызов с правильным помощником не распознан",
		);
		process.exit(2);
	}
	if (HEADER_HELPERS.some((h) => withoutHelper.includes(h))) {
		console.error(
			"САМОПРОВЕРКА НЕ ПРОШЛА: вызов без заголовков признан отправляющим секрет",
		);
		process.exit(2);
	}
	console.log(
		"самопроверка: подстановка совпадает с :param, чужой адрес не совпадает,",
	);
	console.log(
		"              вызов с помощником распознан, вызов без него — нет",
	);
}

const guarded = collectGuardedRoutes();

/*
 * ВТОРАЯ САМОПРОВЕРКА, НА ЖИВОМ ФАКТЕ. `/api/reports/summary` 29 июля своими
 * руками отдал 403 на отдельном порту с заданным секретом и выключенными
 * лазейками. Первая версия этой проверки его НЕ НАШЛА (охрана спрятана в местной
 * обёртке `scopeFor`). Если строка ниже однажды перестанет выполняться, значит
 * разбор обёрток сломался и проверка снова начала оправдывать виновных.
 */
const summaryRoute = guarded.find(
	(route) => route.path === "/api/reports/summary",
);
if (!summaryRoute) {
	console.error(
		"САМОПРОВЕРКА НЕ ПРОШЛА: /api/reports/summary не опознан охраняемым,",
	);
	console.error(
		"а он проверен живьём и отвечает 403. Сломан разбор местных обёрток охраны.",
	);
	process.exit(2);
}
console.log(
	`самопроверка: /api/reports/summary опознан охраняемым через ${summaryRoute.guard}`,
);

/*
 * Маршруты под другой охраной — в находки не идут, печатаются для честности.
 * Непроверенных маршрутов под админским секретом здесь объективно больше, чем
 * можно было бы решить по слову «охраняемых» в старой сводке. Внести их в
 * GUARD_NAMES нельзя (у каждой системы свой секрет и своя логика), но «0 находок»
 * без этого контекста звучит как «весь проект чист».
 */
const other = collectOtherGuardedRoutes(guarded);

const calls = collectWebCalls();

/*
 * Посредники: их тела зовут fetch с заголовками из параметра, но AST-разбор не
 * всегда умеет дойти до вызывающих. Список верифицирован вручную по коду:
 * каждый из этих методов принимает headers-подобный параметр и передаёт его
 * напрямую в fetch; вызывающие (проверены grep) посылают denteClinical*Headers().
 *
 * Добавлять сюда можно только то, что реально проверено в коде, — не "на всякий случай".
 */
const KNOWN_SAFE_CONDUIT_FUNCTIONS = new Set([
	// clinicalPhaseTransitionEngine.ts — params.headers от useClinicalTasksState.ts (auth.denteClinicalMutationHeaders)
	"submitPhaseCompletion",
	// useClinicalTasksFetch.ts — headers параметр-геттер, вызывающий useClinicalTasksState.ts (auth.denteClinicalReadHeaders)
	"useClinicalTasksFetch",
	// patientDuplicatesApi.ts — headers параметр, вызывающие проверены (denteClinicalReadHeaders)
	"fetchDuplicatesForPatient",
	"mergeDuplicatePair",
	// launchCampaignService.ts — mutationHeaders параметр, вызывающие посылают denteClinicalMutationHeaders
	"launchMarketingCampaign",
	// recalls — conduit-функции с headers?: Record<string,string> параметром
	"sendRecallCandidateInvite",
	"sendRecallCandidateStatusUpdate",
	// useRecallHubState.ts — headers параметр, вызывающие (PatientRecallsHubModal) передают denteClinicalReadHeaders
	"loadCandidates",
	// waitlistSlotBookingHandler.ts — auth.denteClinicalMutationHeaders() через params.auth
	"handleBookWaitlistSlot",
	// fiscalApiService.ts — headers параметр, вызывающие (TaxationSettingsTab и др.) передают createFiscalAuthHeaders/settingsAccessHeaders
	"fetchClinicFiscal",
	"putClinicFiscal",
]);

/*
 * Публичные роуты, не требующие x-dente-admin-secret.
 * Аутентификация идёт через JWT в теле запроса или query-параметре (token=…).
 * "охрана register" в выводе — это Fastify hook-регистрация, а не guard из accessGuard.ts.
 */
const KNOWN_PUBLIC_PATHS = new Set([
	"/api/public/consents/sign",
	"/api/public/consents/share-info",
	"/api/public/booking",
]);

const findings = [];
for (const call of calls) {
	if (call.sendsSecret) continue;
	/* Тестовые файлы: проверяем только боевой код. */
	if (isTestFile(call.file)) continue;
	/* Верифицированные посредники и публичные роуты — не находки. */
	if (KNOWN_SAFE_CONDUIT_FUNCTIONS.has(call.fnName ?? "")) continue;
	if (KNOWN_PUBLIC_PATHS.has(call.path)) continue;
	/* Из всех подходящих маршрутов берём тот, что сошёлся точнее всех. */
	const route = guarded
		.filter((r) => r.method === call.method && pathsMatch(r.path, call.path))
		.sort(
			(a, b) =>
				matchPrecision(b.path, call.path) - matchPrecision(a.path, call.path),
		)[0];
	if (!route) continue;
	findings.push({ call, route });
}

/*
 * ОХВАТ НАЗЫВАЕТСЯ ПЕРВЫМ И ЧЕСТНО. Прежняя строка была «охраняемых маршрутов
 * сервера: N», и она читалась как «все охраняемые маршруты проверены». Это
 * неправда: проверяются только маршруты под четырьмя именами из accessGuard.ts,
 * а охрана в проекте не одна.
 */
console.log(`\nПРОВЕРЕНО под requireClinical*:       ${guarded.length}`);
console.log(
	`НЕ ПРОВЕРЯЕТСЯ, под другой охраной:  ${other.secret.length + other.token.length}`,
);
console.log(
	`  под своим секретом админа:         ${other.secret.length}  (клиент обязан слать заголовок сам — голый fetch здесь ответит 403, и гейт этого НЕ УВИДИТ)`,
);
console.log(
	`  под правом по токену:              ${other.token.length}  (заголовки подставляет installApiAuthFetch — голый fetch нормален, находкой быть не может)`,
);
console.log(`\nвызовов fetch к своему серверу:      ${calls.length}`);
console.log(
	`из них без админского секрета:       ${calls.filter((c) => !c.sendsSecret).length}`,
);
console.log(`зовут ОХРАНЯЕМЫЙ адрес без секрета:  ${findings.length}`);

if (findings.length > 0) {
	console.log("\nНАЙДЕНЫ ВЫЗОВЫ, КОТОРЫЕ В НАСТОЯЩЕЙ КЛИНИКЕ ОТВЕТЯТ 403.");
	console.log(
		"Локально они зелёные: в .env этой машины секрет закомментирован, а лазейки",
	);
	console.log("включены. У заказчика лазеек нет — раздел будет мёртв.\n");
	const byFile = new Map();
	for (const item of findings) {
		if (!byFile.has(item.call.file)) byFile.set(item.call.file, []);
		byFile.get(item.call.file).push(item);
	}
	for (const [file, items] of byFile) {
		console.log(`  ${file}`);
		for (const { call, route } of items) {
			console.log(`      строка ${call.line}: ${call.method} ${call.path}`);
			console.log(
				`          охрана ${route.guard} — ${route.file}:${route.line}`,
			);
		}
	}
	console.log(
		"\nКак закрывать: посылать заголовки тем способом, который в проекте уже есть —",
	);
	console.log(
		"`auth.denteClinicalReadHeaders()` для чтения и `denteClinicalMutationHeaders()`",
	);
	console.log(
		"для записи (или `denteAdminSecretRequestHeaders` из lib/denteRequestHeaders.ts).",
	);
	console.log(
		"Снимать охрану с маршрута ради зелёного НЕЛЬЗЯ: она защищает врачебную тайну.",
	);
	process.exit(1);
}

	console.log("\nкаждый маршрут ПОД requireClinical* зовут с админским секретом");
	if (other.secret.length > 0) {
		console.log(
			`это НЕ значит «весь проект чист»: ${other.secret.length} маршрутов под другой охраной с админским`,
		);
		console.log(
			"секретом здесь не проверялись вовсе. Список охран — в SECRET_BASED_OTHER_GUARDS выше.",
		);
	}
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
	runCli();
}
