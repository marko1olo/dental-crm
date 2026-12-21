#!/usr/bin/env node
/**
 * ГЕЙТ: ответ `fetch` обязан быть проверен до разбора тела.
 *
 * ЗАЧЕМ. Промис `fetch` отклоняется ТОЛЬКО на сетевом отказе. Ответы 403, 404,
 * 500 приходят как обычное разрешение промиса, поэтому `catch` на них НЕ
 * срабатывает. Код вида
 *
 *     const res = await fetch(url);
 *     const data = await res.json();
 *     setResult(data);
 *
 * при отказе кладёт тело ошибки (`{ error, message }`) туда, где ожидались
 * данные. Дальше отрисовка читает несуществующие поля и показывает пустоту.
 *
 * ЭТО НЕ УМОЗРИТЕЛЬНО. Замер 2026-08-08 по apps/web дал три настоящих дефекта:
 *   - NdflCalculatorModal.tsx — тело 403 попадало в результат расчёта НДФЛ,
 *     врач видел нулевые суммы вместо «нет доступа». В том же файле стоял
 *     комментарий, предупреждавший, что клиника получает именно 403.
 *   - SberbankTerminalPaymentModal.tsx — опрос состояния платежа не проверял
 *     ответ; `data.status` выходил undefined, ни ветка успеха, ни ветка отказа
 *     не срабатывали, и опрос шёл бесконечно.
 *   - UrgentScheduleRequestsWidget.tsx — тело отказа уходило в состояние
 *     списка, а отрисовка вызывала на нём `.map`.
 *
 * ОТРАСЛЕВОГО ПРАВИЛА ЛИНТЕРА НА ЭТОТ КЛАСС НЕТ. Проверено поиском: у ESLint
 * есть `unicorn/no-invalid-fetch-options` (про несовместимые параметры), но
 * проверки `response.ok` не делает ни одно распространённое правило. Поэтому
 * гейт свой.
 *
 * КАК ПРОВЕРЯЕТСЯ. Разбор идёт по дереву (TypeScript AST), не регулярками.
 * Для каждого вызова `fetch` берётся ИМЯ переменной ответа и ищется обращение
 * `<имя>.ok` или `<имя>.status` в теле объемлющей функции.
 *
 * ПОЧЕМУ ИМЕННО ИМЯ, А НЕ ПОДСТРОКА. Первая версия искала подстроку `.status`
 * по всему телу функции — и засчитывала `data.status` (поле ответа сервера) как
 * проверку HTTP-статуса. На реальном коде это дало ЛОЖНЫЙ НОЛЬ: файл с
 * непроверенным ответом считался чистым. Сверка по имени переменной эту дыру
 * закрывает.
 *
 * ГРАНИЦА ПРИМЕНИМОСТИ, названная честно:
 *   - вызовы вида `fetch(...).then(res => ...)` проверяются слабее: там имени
 *     переменной нет, и гейт довольствуется наличием `.ok`/`.status` в теле;
 *   - если ответ передаётся в другую функцию, которая проверяет его там, гейт
 *     этого не увидит и даст ложную находку. Такие места вносите в СПИСОК
 *     ИСКЛЮЧЕНИЙ ниже с обоснованием, а не отключайте гейт.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

const require_ = createRequire(import.meta.url);
const ts = require_("typescript");

const ROOTS = ["apps/web/src", "apps/api/src"];

export function loadFetchEnvelopeAllowlist(customPath = "scripts/config/fetch-envelope-allowlist.json") {
	if (!existsSync(customPath)) {
		return { legacy_backlog: [] };
	}
	const raw = readFileSync(customPath, "utf8");
	try {
		return JSON.parse(raw);
	} catch (err) {
		throw new Error(
			`[check-fetch-response-guard] Повреждён allowlist ${customPath}: ${err instanceof Error ? err.message : String(err)}`,
		);
	}
}

const CANONICAL_ENVELOPE_HELPERS = new Set([
	"unwrapApiEnvelope",
	"unwrapEnvelope",
	"parseJsonEnvelope",
	"parseJsonResponse",
]);

/**
 * Читается ли поле .data, деструктурируется { data }, либо вызывается канонический
 * распаковщик DTO-конверта Fastify (unwrapApiEnvelope / parseJsonEnvelope) (Мандат 8bm).
 */
export function accessesDtoEnvelope(body) {
	let found = false;
	walk(body, (node) => {
		if (found) return;
		if (ts.isPropertyAccessExpression(node) && node.name.text === "data") {
			found = true;
		} else if (ts.isBindingElement(node) && ts.isIdentifier(node.name) && node.name.text === "data") {
			found = true;
		} else if (ts.isCallExpression(node)) {
			const callee = node.expression;
			if (ts.isIdentifier(callee) && CANONICAL_ENVELOPE_HELPERS.has(callee.text)) {
				found = true;
			} else if (
				ts.isPropertyAccessExpression(callee) &&
				CANONICAL_ENVELOPE_HELPERS.has(callee.name.text)
			) {
				found = true;
			}
		}
	});
	return found;
}

/**
 * СПИСОК ИСКЛЮЧЕНИЙ. Формат: "путь/файл.ts:строка" -> причина.
 * Список закрыт на пополнение без обоснования: каждая запись обязана объяснять,
 * ГДЕ проверяется ответ, если не на месте вызова.
 */
const ALLOWED = new Map([]);

function collectFiles(dir, out) {
	let entries;
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return out;
	}
	for (const entry of entries) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (!/node_modules|__tests__|dist|build/.test(entry.name))
				collectFiles(full, out);
		} else if (
			/[.]tsx?$/.test(entry.name) &&
			!/[.](test|spec)[.]/.test(entry.name)
		) {
			out.push(full);
		}
	}
	return out;
}

function enclosingFunction(node) {
	let current = node.parent;
	while (
		current &&
		!ts.isFunctionDeclaration(current) &&
		!ts.isArrowFunction(current) &&
		!ts.isFunctionExpression(current) &&
		!ts.isMethodDeclaration(current)
	) {
		current = current.parent;
	}
	return current;
}

/*
 * ПРОВЕРКА ИДЁТ ПО ДЕРЕВУ, А НЕ ПО ТЕКСТУ. Первая версия сверяла регулярку с
 * `fn.body.getText()` — а этот текст содержит КОММЕНТАРИИ. Мутация показала
 * дыру: удаление настоящей строки `if (!res.ok) throw ...` гейт не заметил,
 * потому что двадцатью строками выше в пояснении было написано «`res.ok`
 * проверяется отдельно». Любой файл с упоминанием `res.ok` в комментарии
 * проходил гейт независимо от кода.
 *
 * Комментарии не являются узлами AST, поэтому обход дерева эту дыру закрывает
 * структурно, а не срезанием комментариев регуляркой.
 */
function walk(node, visit) {
	visit(node);
	node.forEachChild((child) => walk(child, visit));
}

/** Разбирается ли тело ответа: `<что-то>.json()` встречается как ВЫЗОВ. */
function bodyParsesJson(body) {
	let found = false;
	walk(body, (node) => {
		if (
			!found &&
			ts.isCallExpression(node) &&
			ts.isPropertyAccessExpression(node.expression) &&
			node.expression.name.text === "json"
		) {
			found = true;
		}
	});
	return found;
}

/** Читается ли `<responseName>.ok` или `<responseName>.status` — узлом дерева. */
function readsGuardProperty(body, responseName) {
	let found = false;
	walk(body, (node) => {
		if (
			!found &&
			ts.isPropertyAccessExpression(node) &&
			ts.isIdentifier(node.expression) &&
			node.expression.text === responseName &&
			(node.name.text === "ok" || node.name.text === "status")
		) {
			found = true;
		}
	});
	return found;
}

/**
 * Запасной случай: имя ответа не извлеклось (цепочка `.then`, немедленный
 * `(await fetch(...)).json()`). Тогда принимаем любое обращение к `.ok`, но
 * НЕ к `.status`: `data.status` — поле тела ответа сервера, а не HTTP-статус,
 * и засчитывать его нельзя. На этом первая версия давала ложный ноль.
 */
function readsAnyGuardProperty(body) {
	let found = false;
	walk(body, (node) => {
		if (
			!found &&
			ts.isPropertyAccessExpression(node) &&
			node.name.text === "ok"
		) {
			found = true;
		}
	});
	return found;
}

export function runFetchResponseGuard(options = {}) {
	const roots = options.roots ?? ROOTS;
	const findings = [];
	const envelopeViolations = [];
	const usedAllowed = new Set();
	const envelopeAllowed = loadFetchEnvelopeAllowlist(options.allowlistPath);
	const envelopeAllowedSet = new Set(envelopeAllowed.legacy_backlog || []);

	const files = [];
	for (const root of roots) collectFiles(root, files);

	for (const file of files) {
		const source = ts.createSourceFile(
			file,
			readFileSync(file, "utf8"),
			ts.ScriptTarget.Latest,
			true,
			file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
		);
		const lineOf = (node) =>
			source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

		const visit = (node) => {
			const isFetchCall =
				ts.isCallExpression(node) &&
				((ts.isIdentifier(node.expression) && node.expression.text === "fetch") ||
					(ts.isPropertyAccessExpression(node.expression) &&
						ts.isIdentifier(node.expression.expression) &&
						(node.expression.expression.text === "globalThis" ||
							node.expression.expression.text === "window") &&
						node.expression.name.text === "fetch"));
			if (isFetchCall) {
				let responseName = null;
				let viaThen = false;
				const parent = node.parent;
				if (
					ts.isAwaitExpression(parent) &&
					ts.isVariableDeclaration(parent.parent) &&
					ts.isIdentifier(parent.parent.name)
				) {
					responseName = parent.parent.name.text;
				} else if (
					ts.isPropertyAccessExpression(parent) &&
					parent.name.text === "then"
				) {
					viaThen = true;
				}

				const fn = enclosingFunction(node);
				if (fn?.body) {
					// Тело не разбирается — проверять нечего.
					if (bodyParsesJson(fn.body)) {
						const checked = responseName
							? readsGuardProperty(fn.body, responseName)
							: readsAnyGuardProperty(fn.body);
						if (!checked) {
							const key = `${file.replaceAll("\\", "/")}:${lineOf(node)}`;
							if (ALLOWED.has(key)) {
								usedAllowed.add(key);
							} else {
								findings.push({
									key,
									responseName,
									viaThen,
								});
							}
						}

						// Проверка распаковки Fastify DTO-конверта (Мандат 8bm) для клиентского кода web
						const normFile = file.replaceAll("\\", "/");
						if (normFile.startsWith("apps/web/src")) {
							if (!envelopeAllowedSet.has(normFile) && !accessesDtoEnvelope(fn.body)) {
								const key = `${normFile}:${lineOf(node)}`;
								envelopeViolations.push({
									key,
									message: "Ответ fetch разбирается через .json(), но не распаковывает безопасный DTO-конверт Fastify ({ success: true, data: T }). По Мандату 8bm распаковывайте через: const payload = json?.data ?? json;",
								});
							}
						}
					}
				}
			}
			node.forEachChild(visit);
		};
		visit(source);
	}

	if (envelopeViolations.length > 0) {
		console.error(
			`\n❌ Нарушение Мандата 8bm: ответ fetch не распаковывает DTO-конверт Fastify: ${envelopeViolations.length} мест.\n`,
		);
		for (const v of envelopeViolations) {
			console.error(`  ${v.key}\n      ${v.message}`);
		}
	}

	if (findings.length > 0 || envelopeViolations.length > 0) {
		if (findings.length > 0) {
			console.error(
				`Ответ fetch не проверен до разбора тела: ${findings.length} мест.\n`,
			);
			for (const finding of findings) {
				const how = finding.responseName
					? `ответ в переменной "${finding.responseName}" — нет обращения к .ok или .status`
					: finding.viaThen
						? "цепочка .then без проверки ответа"
						: "ответ не именован и не проверен";
				console.error(`  ${finding.key}\n      ${how}`);
			}
		}
		console.error(
			"\nПочему это ломает клинику: fetch не отклоняется на 403/404/500, " +
				"поэтому тело ошибки попадает туда, где ожидались данные, и экран " +
				"показывает пустоту вместо причины отказа.\n" +
				"Починка: проверьте res.ok (и форму тела) ДО использования данных.\n" +
				"Если ответ проверяется в другом месте — внесите запись в ALLOWED " +
				"в этом файле с указанием, где именно.",
		);
		printFailureManifesto("FETCH_AND_IO_BOUNDARIES", {
			details: `Непроверенных fetch(): ${findings.length}; без распаковки DTO-конверта Fastify: ${envelopeViolations.length}.`,
		});
		return 1;
	}

	const staleAllowed = [...ALLOWED.keys()].filter((k) => !usedAllowed.has(k));
	if (staleAllowed.length > 0) {
		console.warn(
			`[check-fetch-response-guard] ⚠ Найдены устаревшие записи ALLOWED (${staleAllowed.length}): ${staleAllowed.join(", ")} — удалите их, чтобы не оставлять мёртвые исключения.`,
		);
	}

	console.log(
		`Ответ fetch проверяется везде: разобрано ${files.length} файлов, ` +
			`исключений в списке ${ALLOWED.size} (используется ${usedAllowed.size}), DTO-конверт Fastify проверен.`,
	);
	return 0;
}

if (process.argv[1] && process.argv[1].endsWith("check-fetch-response-guard.mjs")) {
	const code = runFetchResponseGuard();
	process.exit(code);
}
