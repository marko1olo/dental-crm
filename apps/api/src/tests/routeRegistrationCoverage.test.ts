import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import * as ts from "typescript";
import { registerAllRoutes } from "../serverModules/routeRegistrar.js";

/**
 * Страховка от повторения самой дорогой ошибки этого репозитория: модуль
 * маршрутов написан, оттипизирован, покрыт логикой — и ни разу не подключён к
 * Fastify. Тогда каждый его путь отвечает 404, а фронтенд, который его вызывает,
 * молча показывает пустые экраны. Компилятор такое не видит: файл валиден сам по
 * себе, просто никто его не импортирует.
 */

const routesDir = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"../routes",
);
const registrarPath = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"../serverModules/routeRegistrar.ts",
);

/**
 * Файлы, которые намеренно не являются модулями маршрутов: библиотеки хелперов,
 * тесты и подкаталоги.
 */
const NOT_ROUTE_MODULES = new Map<string, string>([
	[
		"documents.ts",
		"библиотека валидаторов и рендеринга; сами маршруты лежат в routes/documents/*",
	],
	[
		"agentSessionRoutes.ts",
		"подключается делегатом из routes/agentRoutes.ts (registerAgentSessionRoutes)",
	],
	[
		"telegramTreatmentPlanCloser.ts",
		"подключается делегатом из routes/telegram/index.ts (registerTelegramTreatmentPlanCloserRoutes)",
	],
	[
		"whatsappWebhookRoutes.ts",
		"подключается делегатом из routes/whatsappModules/webhookReceiver.ts -> routes/whatsapp.ts",
	],
	[
		"cbctInitialScoutRoutes.ts",
		"подключается делегатом из routes/imaging.ts (registerCbctInitialScoutRoutes)",
	],
]);

function routeModuleFiles(): string[] {
	return readdirSync(routesDir, { withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => entry.name)
		.filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
		.filter((name) => !NOT_ROUTE_MODULES.has(name))
		.sort();
}

/** Проверяет через AST TypeScript, регистрирует ли модуль HTTP-маршруты (включая routeFactories). */
function declaresHttpRoutesAst(fileName: string): boolean {
	const fullPath = path.join(routesDir, fileName);
	const sourceText = readFileSync(fullPath, "utf8");
	const sf = ts.createSourceFile(
		fullPath,
		sourceText,
		ts.ScriptTarget.Latest,
		true,
		ts.ScriptKind.TS,
	);
	const ROUTE_METHODS = new Set(["get", "post", "put", "patch", "delete", "route"]);
	const FACTORY_NAMES = new Set([
		"defineTenantQuery",
		"defineTenantMutation",
		"defineStreamRoute",
		"definePublicRoute",
		"defineWebhookRoute",
	]);
	let found = false;
	const visit = (node: ts.Node): void => {
		if (found) return;
		if (ts.isCallExpression(node)) {
			if (
				ts.isIdentifier(node.expression) &&
				FACTORY_NAMES.has(node.expression.text)
			) {
				found = true;
				return;
			}
			if (
				ts.isPropertyAccessExpression(node.expression) &&
				ROUTE_METHODS.has(node.expression.name.text.toLowerCase()) &&
				ts.isIdentifier(node.expression.expression) &&
				["app", "fastify", "server", "instance"].includes(
					node.expression.expression.text,
				)
			) {
				found = true;
				return;
			}
		}
		node.forEachChild(visit);
	};
	visit(sf);
	return found;
}

function parseRegistrarAst() {
	const sourceText = readFileSync(registrarPath, "utf8");
	const sf = ts.createSourceFile(
		registrarPath,
		sourceText,
		ts.ScriptTarget.Latest,
		true,
		ts.ScriptKind.TS,
	);

	const importedSpecifiers = new Set<string>();
	const importedRegistrars: string[] = [];
	const calledNames = new Set<string>();

	const visit = (node: ts.Node): void => {
		if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
			const spec = node.moduleSpecifier.text;
			if (spec.startsWith("../routes/")) {
				importedSpecifiers.add(spec);
				const clause = node.importClause;
				if (clause && !clause.isTypeOnly) {
					if (clause.name) importedRegistrars.push(clause.name.text);
					if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
						for (const el of clause.namedBindings.elements) {
							if (!el.isTypeOnly) importedRegistrars.push(el.name.text);
						}
					}
				}
			}
		} else if (ts.isCallExpression(node)) {
			if (ts.isIdentifier(node.expression)) {
				calledNames.add(node.expression.text);
			} else if (
				ts.isPropertyAccessExpression(node.expression) &&
				node.expression.name.text === "register" &&
				node.arguments.length > 0 &&
				node.arguments[0] !== undefined &&
				ts.isIdentifier(node.arguments[0])
			) {
				calledNames.add(node.arguments[0].text);
			}
		}
		node.forEachChild(visit);
	};
	visit(sf);

	const registrars = importedRegistrars.filter(
		(name) => !name.startsWith("start") && !name.endsWith("Worker"),
	);
	return { importedSpecifiers, registrars, calledNames };
}

const REGISTRAR_AST = parseRegistrarAst();
const DECLARING_ROUTE_FILES = routeModuleFiles().filter(declaresHttpRoutesAst);

test("каждый модуль маршрутов импортируется в routeRegistrar.ts (AST)", () => {
	const unregistered = DECLARING_ROUTE_FILES.filter((fileName) => {
		const moduleName = fileName.replace(/\.ts$/, "");
		return !REGISTRAR_AST.importedSpecifiers.has(`../routes/${moduleName}.js`);
	});

	assert.deepEqual(
		unregistered,
		[],
		`❌ ПЕРЕБИТЫЙ ПРОВОД НА СЕРВЕРЕ: эти модули объявляют HTTP-маршруты, но не импортированы в apps/api/src/serverModules/routeRegistrar.ts!\n` +
			`   В живой клинике ВСЕ их пути ответят 404, а UI молча покажет пустоту при зелёном tsc.\n` +
			`   Неподключённые модули: ${unregistered.join(", ")}\n` +
			`   ЧТО ДЕЛАТЬ (без халтуры):\n` +
			`     1) Если модуль рабочий — подключи его регистратор в routeRegistrar.ts и прогони 'node scripts/check-route-callers.mjs --live' + 'npm run openapi:generate'.\n` +
			`     2) Если это мёртвый 2FP-дубль — проверь потребителей (batch_search + trace_path), перенеси тесты на канон и удали через git rm.`,
	);
	assert.ok(
		DECLARING_ROUTE_FILES.length >= 20,
		`❌ АВАРИЯ СКАНЕРА МАРШРУТОВ: ожидалось >= 20 модулей, найдено ${DECLARING_ROUTE_FILES.length}. Не сломай AST-разбор routeRegistrationCoverage.test.ts!`,
	);
});

test("каждый импортированный модуль маршрутов ещё и вызывается", () => {
	const neverInvoked = REGISTRAR_AST.registrars.filter(
		(name) => !REGISTRAR_AST.calledNames.has(name),
	);

	assert.deepEqual(
		neverInvoked,
		[],
		`❌ МЁРТВЫЙ ИМПОРТ В routeRegistrar.ts: функции импортированы, но НИ РАЗУ НЕ ВЫЗВАНЫ — маршруты не смонтированы в Fastify (${neverInvoked.join(", ")})!\n` +
			`   Вызови регистратор в registerAllRoutes(app) или удали мёртвый импорт + файл после 2FP-проверки.`,
	);
});

test("registerAllRoutes реально монтирует маршруты в живой Fastify-инстанс без конфликтов", async () => {
	const app = Fastify({ logger: false });
	const registeredRoutes: Array<{ method: string | string[]; url: string }> = [];
	app.addHook("onRoute", (routeOptions) => {
		registeredRoutes.push({
			method: routeOptions.method,
			url: routeOptions.url,
		});
	});

	await registerAllRoutes(app);

	const urls = new Set(registeredRoutes.map((r) => r.url));
	assert.ok(
		registeredRoutes.length >= 1000,
		`Ожидалось >= 1000 зарегистрированных маршрутов Fastify, получено ${registeredRoutes.length}`,
	);
	for (const criticalEndpoint of [
		"/api/health",
		"/api/patients",
		"/api/templates",
		"/api/invoices",
		"/api/cashbox/shift",
	]) {
		assert.ok(
			urls.has(criticalEndpoint),
			`Критический маршрут ${criticalEndpoint} не зарегистрирован в registerAllRoutes`,
		);
	}

	// БОЙСКАУТ-КОНТРАКТ ЗАМКНУТОСТИ (8bf / 05C / ЧАСТЬ 16):
	// Дублирующая регистрация одного (METHOD, URL) в registerAllRoutes ломает предсказуемость RBAC/RLS
	// и маскирует перебитые провода. На 1 действие — 1 канонический маршрут без мёртвых клонов.
	const seenMethodUrl = new Map<string, number>();
	const duplicateRegistrations: string[] = [];
	for (const r of registeredRoutes) {
		const methods = Array.isArray(r.method) ? r.method : [r.method];
		for (const m of methods) {
			if (m === "HEAD") continue;
			const key = `${m.toUpperCase()} ${r.url}`;
			const nextCount = (seenMethodUrl.get(key) ?? 0) + 1;
			seenMethodUrl.set(key, nextCount);
			if (nextCount === 2) duplicateRegistrations.push(key);
		}
	}
	assert.deepEqual(
		duplicateRegistrations,
		[],
		`❌ ДУБЛИРУЮЩИЕСЯ РЕГИСТРАЦИИ МАРШРУТОВ FASTIFY (8bf / 05C / ЧАСТЬ 16):\n` +
			`   Один (METHOD, URL) зарегистрирован 2+ раза — это ломает предсказуемость RBAC/FORCE RLS и скрывает перебитые провода!\n` +
			`   Дубли: ${duplicateRegistrations.join(", ")}\n` +
			`   ЧТО ДЕЛАТЬ: открой оба обработчика 1..EOF, перенеси нужную логику в 1 канонический маршрут, удали дубль и прогони 'node scripts/check-route-callers.mjs --live' + 'npm run openapi:generate'.`,
	);
	await app.close();
});
