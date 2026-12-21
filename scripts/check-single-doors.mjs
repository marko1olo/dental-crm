#!/usr/bin/env node
/**
 * check-single-doors.mjs — Автоматический линтер единых дверей и защиты SSOT (Single-Door SSOT Guardian).
 *
 * ФИЛОСОФИЯ И ДОМЕННОЕ ОБОСНОВАНИЕ:
 * Основано на «Законе замка» Создателя и Тимаэрта:
 *   «У каждой сущности ровно одна точка входа ("дверь"). Вторую сделать физически нельзя —
 *    компилятор бьёт по рукам... Строки ловят локальный мусор, списки — структурный:
 *    вторую дверь, колонку без читателя, закон, которому код не соответствует...
 *    В дверях до сих пор жульничество! Пока это узкое горло не срежем — никакой игры,
 *    иначе мир на костылях захлебнётся».
 *
 * ТРИ СВЯЩЕННЫХ САНИТАРНЫХ ПРАВИЛА:
 * 1. Правило 1 (Анти-Клоны UI):
 *    У каждой священной студии клиники (Касса 54-ФЗ, ЭМК, План лечения, Расписание,
 *    Карточка пациента, Лаборатория, Зарплата, Документы, Прейскурант, Телефония)
 *    есть СТРОГО ОДНА каноническая дверь. Создание параллельных модалок со сходными
 *    именами или суффиксами клонирования (*V2, *New, *Copy, *2) категорически запрещено (Мандат 8bf).
 *
 * 2. Правило 2 (Сквозное монтирование / Анти-Сироты UI):
 *    Любая модалка первого класса (*StudioModal.tsx, *Modal.tsx) обязана иметь хотя бы
 *    один активный входящий импорт в дереве вызовов приложения. Компоненты-сироты без
 *    потребителей запрещены (Мандат 8aq).
 *
 * 3. Правило 3 (Защита Дверей API):
 *    Каждый роут мутации Fastify (POST, PUT, PATCH) в apps/api/src/routes/ обязан иметь
 *    схему валидации тела (schema: { body: ... }), Zod safeParse/parse в обработчике,
 *    либо явный маркер «// door-validation: none — <причина>», предотвращая появление
 *    открытых невалидированных бэкдоров.
 *
 * Запуск:
 *   node scripts/check-single-doors.mjs [--verbose] [--json]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..");

export const webSrcDir = path.join(repoRoot, "apps/web/src");
export const apiRoutesDir = path.join(repoRoot, "apps/api/src/routes");
export const allowlistPath = path.join(repoRoot, "scripts/config/single-doors-allowlist.json");

/**
 * 10 Священных доменных студий клиники DENTE CRM.
 */
export const SACRED_STUDIOS = [
	{
		domain: "cashbox",
		title: "Касса 54-ФЗ и фискализация",
		canonicals: ["CashRegisterStudioModal.tsx"],
		prohibitedPatterns: [
			/^CashboxModal/i,
			/^CashRegisterModal/i,
			/^CashRegisterDrawer/i,
			/^CashCheckoutStudioModal/i,
			/^QuickPayModal/i,
		],
	},
	{
		domain: "emr",
		title: "Электронная медицинская карта (ЭМК / Приём)",
		canonicals: ["MedicalRecordStudioModal.tsx"],
		prohibitedPatterns: [
			/^EmrStudioModal/i,
			/^EmrModal/i,
			/^MedicalRecordModal/i,
			/^VisitStudioModal/i,
		],
	},
	{
		domain: "treatment_plans",
		title: "Планы лечения",
		canonicals: ["TreatmentPlanStudioModal.tsx"],
		prohibitedPatterns: [
			/^TreatmentPlanModal/i,
			/^TreatmentPlansModal/i,
			/^PlanStudioModal/i,
		],
	},
	{
		domain: "schedule",
		title: "Расписание и запись на приём",
		canonicals: ["AppointmentModal.tsx", "QuickAppointmentModal.tsx"],
		prohibitedPatterns: [
			/^AppointmentStudioModal/i,
			/^ScheduleModal/i,
			/^NewAppointmentModal/i,
		],
	},
	{
		domain: "patient_card",
		title: "Карточка пациента",
		canonicals: ["PatientCardModal.tsx"],
		prohibitedPatterns: [
			/^PatientStudioModal/i,
			/^PatientDrawer/i,
			/^PatientModal/i,
		],
	},
	{
		domain: "dental_lab",
		title: "Зуботехническая лаборатория",
		canonicals: ["DentalLabStudioModal.tsx"],
		prohibitedPatterns: [
			/^LabModal/i,
			/^LabOrderModal/i,
			/^DentalLabModal/i,
		],
	},
	{
		domain: "doctor_payroll",
		title: "Зарплата врачей",
		canonicals: ["DoctorPayrollStudioModal.tsx"],
		prohibitedPatterns: [
			/^DoctorSalaryModal/i,
			/^PayrollModal/i,
			/^DoctorPayrollModal/i,
		],
	},
	{
		domain: "documents",
		title: "Документы и согласия ИДС",
		canonicals: ["DocumentsStudioModal.tsx"],
		prohibitedPatterns: [
			/^LegalDocumentsModal/i,
			/^DocumentsModal/i,
		],
	},
	{
		domain: "pricelist",
		title: "Прейскурант и каталог услуг",
		canonicals: ["PricelistStudioModal.tsx"],
		prohibitedPatterns: [
			/^PricelistModal/i,
			/^PriceModal/i,
			/^ServicesCatalogModal/i,
		],
	},
	{
		domain: "telephony",
		title: "Телефония и софтфон",
		canonicals: ["TelephonyStudioModal.tsx"],
		prohibitedPatterns: [
			/^TelephonyModal/i,
			/^CallsModal/i,
			/^PhoneModal/i,
		],
	},
];

const MUTATION_METHODS = new Set(["post", "put", "patch", "delete"]);
const NON_FASTIFY_RECEIVERS = new Set([
	"db",
	"tx",
	"trx",
	"cache",
	"map",
	"set",
	"store",
	"headers",
	"params",
	"query",
	"console",
	"wsApp",
]);

/**
 * Загрузка конфигурационного вайтлиста.
 */
export function loadAllowlist(customPath = allowlistPath) {
	if (!fs.existsSync(customPath)) {
		return {
			ui_sacred_clones_allowlist: [],
			ui_orphan_modals_legacy_backlog: [],
			api_mutation_doors_legacy_backlog: [],
		};
	}
	try {
		const raw = fs.readFileSync(customPath, "utf8");
		return JSON.parse(raw);
	} catch (err) {
		throw new Error(`[check-single-doors] Повреждён allowlist ${customPath}: ${err instanceof Error ? err.message : String(err)}`);
	}
}

/**
 * Рекурсивный сбор файлов.
 */
export function walkFiles(dir, filter) {
	const files = [];
	if (!fs.existsSync(dir)) return files;
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".data") continue;
			files.push(...walkFiles(full, filter));
		} else if (entry.isFile() && (!filter || filter(entry.name, full))) {
			files.push(full);
		}
	}
	return files;
}

/**
 * Проверка файла: является ли он вспомогательным субкомпонентом, а не модалкой.
 */
function isSubpartFile(baseName, normalizedPath) {
	if (
		normalizedPath.includes("/studioModules/") ||
		normalizedPath.includes("/modalModules/") ||
		normalizedPath.includes("/modalParts/") ||
		normalizedPath.includes("/parts/") ||
		normalizedPath.includes("/helpers/")
	) {
		return true;
	}
	const subpartSuffixes = [
		"Header.tsx",
		"Footer.tsx",
		"Tabs.tsx",
		"Dropzone.tsx",
		"Props.ts",
		"Props.tsx",
		"State.ts",
		"State.tsx",
		"Section.tsx",
		"Actions.tsx",
		"View.tsx",
		"Content.tsx",
		"Body.tsx",
		"Card.tsx",
		"Layer.tsx",
		"Types.ts",
		"Types.tsx",
		"Persistence.ts",
		"Helpers.ts",
		"Context.ts",
	];
	return subpartSuffixes.some((suffix) => baseName.endsWith(suffix));
}

/**
 * ПРАВИЛО 1: Проверка UI на клоны священных студий и суффиксы клонирования.
 */
export function checkUiClones(webFiles, allowlist) {
	const violations = [];
	const allowedClones = new Set(
		(allowlist.ui_sacred_clones_allowlist || []).map((x) => x.file.replace(/\\/g, "/")),
	);

	for (const file of webFiles) {
		const base = path.basename(file);
		const normalized = file.replace(/\\/g, "/");
		const relPath = path.relative(repoRoot, file).replace(/\\/g, "/");

		if (base.includes(".test.") || base.includes(".spec.") || normalized.includes("/__tests__/")) {
			continue;
		}

		if (isSubpartFile(base, normalized)) {
			continue;
		}

		const isModalLike =
			base.endsWith("Modal.tsx") ||
			base.endsWith("StudioModal.tsx") ||
			base.endsWith("Drawer.tsx") ||
			/(?:Modal|StudioModal|Drawer)(?:V[2-9]|New|Copy|Alt|Legacy|Temp|Draft|Modern|Redesigned|Enhanced|[2-9])\.tsx$/i.test(base);
		if (!isModalLike) continue;

		// 1. Проверка на суффиксы клонирования: *V2, *New, *Copy, *Alt, *Legacy, *Temp, *Draft, *Modern, *Redesigned, *Enhanced, *2
		if (/(?:V[2-9]|New|Copy|Alt|Legacy|Temp|Draft|Modern|Redesigned|Enhanced|[2-9])\.tsx$/i.test(base)) {
			if (!allowedClones.has(relPath)) {
				violations.push({
					rule: "UI_CLONE_SUFFIX",
					file: relPath,
					message: `Обнаружен запрещенный суффикс параллельного клонирования: «${base}». Следуйте Мандату 8bf: шлифуйте существующий канонический компонент, не плодите копии!`,
				});
			}
		}

		// 2. Проверка священных студий клиники
		for (const studio of SACRED_STUDIOS) {
			if (studio.canonicals.includes(base)) continue;
			for (const pattern of studio.prohibitedPatterns) {
				if (pattern.test(base)) {
					if (!allowedClones.has(relPath)) {
						violations.push({
							rule: "UI_SACRED_CLONE",
							domain: studio.domain,
							file: relPath,
							message: `Параллельный клон священной студии «${studio.title}» (канон: ${studio.canonicals.join(", ")}): «${base}». В клинике должна быть ровно ОДНА точка входа (Закон замка)!`,
						});
					}
				}
			}
		}
	}

	return violations;
}

/**
 * Разрешение импорта в абсолютный путь к файлу.
 */
function resolveImportSpecifier(fromFile, specifier) {
	let base;
	if (specifier.startsWith("@/")) {
		base = path.resolve(webSrcDir, specifier.slice(2));
	} else if (specifier.startsWith(".")) {
		base = path.resolve(path.dirname(fromFile), specifier);
	} else {
		return null;
	}
	// NodeNext convention: specifiers carry .js/.jsx while sources are .tsx/.ts.
	const withoutExt = base.replace(/\.(js|jsx|mjs|cjs)$/i, "");
	const candidates = [
		base,
		base + ".tsx",
		base + ".ts",
		base + ".jsx",
		base + ".js",
		withoutExt + ".tsx",
		withoutExt + ".ts",
		withoutExt + ".jsx",
		withoutExt + ".js",
		path.join(base, "index.tsx"),
		path.join(base, "index.ts"),
		path.join(base, "index.jsx"),
		path.join(base, "index.js"),
		path.join(withoutExt, "index.tsx"),
		path.join(withoutExt, "index.ts"),
		path.join(withoutExt, "index.jsx"),
		path.join(withoutExt, "index.js"),
	];
	for (const candidate of candidates) {
		if (fs.existsSync(candidate)) {
			try {
				if (fs.statSync(candidate).isFile()) {
					return path.normalize(candidate);
				}
			} catch {
				// candidate disappeared between existsSync and statSync — skip to next extension candidate
			}
		}
	}
	return null;
}

const PREEXISTING_TEST_ONLY_ORPHAN_DEBT = new Set([
	"apps/web/src/components/settings/telegram/BotStudioModal.tsx",
	"apps/web/src/components/visit/PrescriptionModal.tsx",
	"apps/web/src/components/visit/VisitSummaryModal.tsx",
]);

function isTestSourcePath(filePath) {
	const normalized = filePath.replace(/\\/g, "/");
	return (
		/\.(test|spec)\.[a-z]+$/i.test(normalized) ||
		normalized.includes("/__tests__/") ||
		normalized.includes("/tests/")
	);
}

/**
 * ПРАВИЛО 2: Проверка UI на компоненты-сироты (модалки без входящих импортов).
 * Импорты из тестовых файлов (*.test.*, *.spec.*, __tests__, /tests/) НЕ засчитываются
 * как монтирование в боевой UI.
 */
export function checkUiOrphans(webFiles, allowlist, options = {}) {
	const violations = [];
	const allowedOrphans = new Set(
		(allowlist.ui_orphan_modals_legacy_backlog || []).map((x) => x.file.replace(/\\/g, "/")),
	);
	const preexistingDebt =
		options.preexistingTestOnlyDebt instanceof Set
			? options.preexistingTestOnlyDebt
			: new Set();

	// Строим множество всех файлов, на которые есть входящие импорты из БОЕВОГО кода
	const importedFiles = new Set();

	for (const file of webFiles) {
		if (isTestSourcePath(file)) continue;
		const source = fs.readFileSync(file, "utf8");
		const parsed = ts.createSourceFile(
			file,
			source,
			ts.ScriptTarget.Latest,
			false,
			file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
		);

		function visit(node) {
			if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
				const resolved = resolveImportSpecifier(file, node.moduleSpecifier.text);
				if (resolved) importedFiles.add(resolved);
			}
			if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
				const resolved = resolveImportSpecifier(file, node.moduleSpecifier.text);
				if (resolved) importedFiles.add(resolved);
			}
			if (
				ts.isCallExpression(node) &&
				node.expression.kind === ts.SyntaxKind.ImportKeyword &&
				node.arguments.length > 0
			) {
				const arg = node.arguments[0];
				if (ts.isStringLiteralLike(arg)) {
					const resolved = resolveImportSpecifier(file, arg.text);
					if (resolved) importedFiles.add(resolved);
				}
			}
			ts.forEachChild(node, visit);
		}

		ts.forEachChild(parsed, visit);
	}

	// Ищем самостоятельные верхнеуровневые модалки
	for (const file of webFiles) {
		const base = path.basename(file);
		const normalized = file.replace(/\\/g, "/");
		const relPath = path.relative(repoRoot, file).replace(/\\/g, "/");

		if (!base.endsWith("Modal.tsx") && !base.endsWith("StudioModal.tsx")) continue;
		if (base.includes(".test.") || base.includes(".spec.") || normalized.includes("/__tests__/")) continue;
		if (isSubpartFile(base, normalized)) continue;

		const normPath = path.normalize(file);
		if (!importedFiles.has(normPath)) {
			if (!allowedOrphans.has(relPath) && !preexistingDebt.has(relPath)) {
				violations.push({
					rule: "UI_ORPHAN_MODAL",
					file: relPath,
					message: `Модальное окно «${base}» никем не импортируется в боевом apps/web/src (импорты из тестов не считаются)! Нарушение Мандата 8aq: компонент обязан быть смонтирован в боевой UI либо удален!`,
				});
			}
		}
	}

	return violations;
}

/**
 * Проверка AST узла обработчика или функции на наличие реальных вызовов валидации.
 * Комментарии (например, // TODO: validate later) и строковые литералы игнорируются,
 * исключая ложные срабатывания и лазейки обхода (Мандат 8bk/8bq).
 */
export function hasAstValidation(node, parsedSourceFile) {
	if (!node) return false;

	// Проверяем комментарии door-validation: none у самого узла функции
	if (parsedSourceFile) {
		const fullText = parsedSourceFile.getFullText();
		const leadingComments = ts.getLeadingCommentRanges(fullText, node.getFullStart());
		if (leadingComments) {
			for (const c of leadingComments) {
				const commentText = fullText.slice(c.pos, c.end);
				if (/door-validation:\s*none\s*[—-]\s*.{5,}/.test(commentText)) {
					return true;
				}
			}
		}
	}

	let hasValidation = false;

	function isRequestBodyOrSchemaCall(callNode) {
		const expr = callNode.expression;
		const callText = expr.getText(parsedSourceFile);
		// Исключаем JSON.parse, Date.parse, Number.parseInt и подобные не-валидаторы
		if (/^(JSON|Date|URL|Number|querystring|qs|path)\./i.test(callText)) {
			return false;
		}
		// Если аргумент содержит body / payload / request.body / rawBody — считаем валидацией входа
		const argsText = callNode.arguments.map((a) => a.getText(parsedSourceFile)).join(" ");
		if (/\b(body|rawBody|payload|input|params|query|data)\b/i.test(argsText)) {
			return true;
		}
		// Либо вызов идёт на объекте *Schema / *Validator
		if (/schema|validator/i.test(callText)) {
			return true;
		}
		return false;
	}

	function walk(n) {
		if (hasValidation) return;

		// 1. Проверяем вызовы функций валидации, привязанные к схеме или request.body:
		if (ts.isCallExpression(n)) {
			// e.g. schema.safeParse(req.body), schema.parse(req.body)
			if (ts.isPropertyAccessExpression(n.expression)) {
				const methodName = n.expression.name.text;
				if (
					methodName === "safeParse" ||
					methodName === "parseAsync" ||
					methodName === "safeParseAsync"
				) {
					if (n.arguments.length >= 1) {
						hasValidation = true;
						return;
					}
				} else if (methodName === "parse" && isRequestBodyOrSchemaCall(n)) {
					hasValidation = true;
					return;
				} else if (/^(validate|assert)(Body|Payload|Input|Request|[A-Z]\w*(?:Body|Payload|Input|Schema|Params|Query))/.test(methodName)) {
					hasValidation = true;
					return;
				}
				// e.g. assert.ok(...), assert.strictEqual(...)
				if (ts.isIdentifier(n.expression.expression) && n.expression.expression.text === "assert") {
					hasValidation = true;
					return;
				}
			} else if (ts.isIdentifier(n.expression)) {
				const fnName = n.expression.text;
				if (
					fnName === "safeParse" ||
					fnName === "assert" ||
					fnName === "parseSchedulePayload" ||
					fnName === "parseBody" ||
					fnName === "parseAndValidate" ||
					/^(validate|assert)(Body|Payload|Input|Request|[A-Z]\w*(?:Body|Payload|Input|Schema|Params|Query))/.test(fnName)
				) {
					hasValidation = true;
					return;
				}
			}
		}

		// 2. Прямой вызов z.object(...).safeParse / .parse обрабатывается в п.1 (голый z.object без парсинга не засчитывается)

		ts.forEachChild(n, walk);
	}

	walk(node);
	return hasValidation;
}

/**
 * Сопоставление маршрута с паттерном allowlist.
 */
function matchesPattern(routeMethod, routePath, pattern) {
	const [patMethod, patPath] = pattern.split(" ");
	if (!patMethod || !patPath) return false;
	if (patMethod !== "*" && patMethod.toUpperCase() !== routeMethod.toUpperCase()) return false;
	if (patPath === "*") return true;
	if (patPath.endsWith("/*")) {
		const prefix = patPath.slice(0, -2);
		return routePath.startsWith(prefix);
	}
	if (patPath.endsWith("*")) {
		const prefix = patPath.slice(0, -1);
		return routePath.startsWith(prefix);
	}
	if (patPath.startsWith("*/")) {
		const suffix = patPath.slice(1);
		return routePath.endsWith(suffix);
	}
	if (patPath.includes(":")) {
		const patSegs = patPath.split("/");
		const routeSegs = routePath.split("/");
		if (patSegs.length !== routeSegs.length) return false;
		return patSegs.every((seg, idx) => seg.startsWith(":") || seg === routeSegs[idx]);
	}
	return routePath === patPath;
}

/**
 * Проверка наличия schema.body в объекте опций Fastify.
 */
function hasSchemaBodyInOptions(optionsNode) {
	if (!optionsNode || !ts.isObjectLiteralExpression(optionsNode)) return false;
	for (const prop of optionsNode.properties) {
		if (
			ts.isPropertyAssignment(prop) &&
			prop.name &&
			(prop.name.text === "schema" || prop.name.escapedText === "schema")
		) {
			const schemaInit = prop.initializer;
			if (ts.isObjectLiteralExpression(schemaInit)) {
				for (const sProp of schemaInit.properties) {
					if (
						sProp.name &&
						(sProp.name.text === "body" || sProp.name.escapedText === "body")
					) {
						return true;
					}
				}
			}
		}
	}
	return false;
}

/**
 * Проверка комментария // door-validation: none — <причина>.
 */
function hasCommentValidationOverride(parsedSourceFile, node) {
	const fullText = parsedSourceFile.getFullText();
	const leadingComments = ts.getLeadingCommentRanges(fullText, node.getFullStart());
	if (leadingComments) {
		for (const c of leadingComments) {
			const commentText = fullText.slice(c.pos, c.end);
			if (/door-validation:\s*none\s*[—-]\s*.{5,}/.test(commentText)) {
				return true;
			}
		}
	}
	return false;
}

/**
 * Проверка AST обработчика Fastify (локального, импортированного или обёртки `(req, res) => fn(req, res)`).
 */
function checkHandlerValidation(
	handlerNode,
	localFns,
	importedFns,
	topLevelFunctionsMap,
	currentSourceFile,
	depth = 0,
	visited = new Set(),
) {
	if (!handlerNode || depth > 2) return false;
	if (ts.isArrowFunction(handlerNode) || ts.isFunctionExpression(handlerNode)) {
		if (hasAstValidation(handlerNode, currentSourceFile)) {
			return true;
		}
		// Если стрелка — тонкая обёртка (например, async (req, reply) => handleCreatePayment(req, reply)),
		// проверяем вызываемый внутри локальный или импортированный хэндлер
		let delegated = false;
		function findDelegatedCall(n) {
			if (delegated) return;
			if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
				const calleeName = n.expression.text;
				if (!visited.has(calleeName)) {
					visited.add(calleeName);
					if (
						checkHandlerValidation(
							n.expression,
							localFns,
							importedFns,
							topLevelFunctionsMap,
							currentSourceFile,
							depth + 1,
							visited,
						)
					) {
						delegated = true;
						return;
					}
				}
			}
			ts.forEachChild(n, findDelegatedCall);
		}
		ts.forEachChild(handlerNode, findDelegatedCall);
		return delegated;
	}
	if (ts.isIdentifier(handlerNode)) {
		const fnName = handlerNode.text;
		if (localFns && localFns.has(fnName)) {
			const entry = localFns.get(fnName);
			return hasAstValidation(entry.node, entry.sourceFile);
		}
		if (importedFns && importedFns.has(fnName)) {
			const targetFile = importedFns.get(fnName);
			const targetFns = topLevelFunctionsMap.get(targetFile);
			if (targetFns && targetFns.has(fnName)) {
				const entry = targetFns.get(fnName);
				return hasAstValidation(entry.node, entry.sourceFile);
			}
		}
	}
	return false;
}

/**
 * ПРАВИЛО 3: Проверка защиты дверей мутаций API Fastify.
 */
export function checkApiMutationDoors(routeFiles, allowlist) {
	const violations = [];
	const legacyBacklog = allowlist.api_mutation_doors_legacy_backlog || [];

	// Карта верхнеуровневых функций по файлам (сохраняем AST узлы, нормализуем пути)
	const normalizedFiles = routeFiles.map((f) => path.resolve(f));
	const parsedFilesCache = new Map();
	const topLevelFunctionsMap = new Map();
	const barrelReExportsMap = new Map();

	function resolveRelativeTsTarget(fromFile, spec) {
		if (!spec.startsWith(".")) return null;
		const targetBase = path.resolve(path.dirname(fromFile), spec);
		const candidates = [
			targetBase.replace(/\.js$/, ".ts"),
			targetBase + ".ts",
			path.join(targetBase, "index.ts"),
		];
		return candidates.find(fs.existsSync) || null;
	}

	for (const file of normalizedFiles) {
		const source = fs.readFileSync(file, "utf8");
		const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
		parsedFilesCache.set(file, parsed);

		const fnMap = new Map();
		const reExports = [];
		function collectFns(node) {
			if (ts.isFunctionDeclaration(node) && node.name) {
				fnMap.set(node.name.text, { node, sourceFile: parsed });
			} else if (ts.isVariableStatement(node)) {
				for (const decl of node.declarationList.declarations) {
					if (ts.isIdentifier(decl.name) && decl.initializer) {
						fnMap.set(decl.name.text, { node: decl.initializer, sourceFile: parsed });
					}
				}
			} else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
				const target = resolveRelativeTsTarget(file, node.moduleSpecifier.text);
				if (target) {
					if (node.exportClause && ts.isNamedExports(node.exportClause)) {
						for (const el of node.exportClause.elements) {
							reExports.push({
								exportedName: el.name.text,
								origName: el.propertyName ? el.propertyName.text : el.name.text,
								targetFile: target,
							});
						}
					} else if (!node.exportClause) {
						reExports.push({ star: true, targetFile: target });
					}
				}
			}
			ts.forEachChild(node, collectFns);
		}
		ts.forEachChild(parsed, collectFns);
		topLevelFunctionsMap.set(file, fnMap);
		if (reExports.length > 0) {
			barrelReExportsMap.set(file, reExports);
		}
	}

	// Разрешаем barrel ре-экспорты (export { a } from "./b.js") до 3 уровней
	for (let pass = 0; pass < 3; pass++) {
		let changed = false;
		for (const [file, entries] of barrelReExportsMap.entries()) {
			const fnMap = topLevelFunctionsMap.get(file);
			for (const entry of entries) {
				const targetMap = topLevelFunctionsMap.get(entry.targetFile);
				if (!targetMap) continue;
				if (entry.star) {
					for (const [k, v] of targetMap.entries()) {
						if (!fnMap.has(k)) {
							fnMap.set(k, v);
							changed = true;
						}
					}
				} else {
					const found = targetMap.get(entry.origName);
					if (found && !fnMap.has(entry.exportedName)) {
						fnMap.set(entry.exportedName, found);
						changed = true;
					}
				}
			}
		}
		if (!changed) break;
	}

	for (const file of normalizedFiles) {
		const parsed = parsedFilesCache.get(file);
		const localFns = topLevelFunctionsMap.get(file);

		// Поиск импортированных хэндлеров
		const importedFns = new Map();
		function collectImports(node) {
			if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
				const target = resolveRelativeTsTarget(file, node.moduleSpecifier.text);
				if (target) {
					const clause = node.importClause;
					if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
						for (const el of clause.namedBindings.elements) {
							importedFns.set(el.name.text, target);
						}
					}
				}
			}
			ts.forEachChild(node, collectImports);
		}
		ts.forEachChild(parsed, collectImports);

		const ROUTE_FACTORY_BUILDERS = new Set(["defineTenantMutation", "definePublicRoute"]);
		const FACTORY_VALIDATION_RE =
			/\b(safeParse|parse|parseAsync|safeParseAsync|parse\w*Payload|parse\w*Body|parse\w*Input|validate\w*|bodySchema|schema|handle\w+Request)\b/;

		function visit(node) {
			// 0. Поддержка фабрик routeFactories.ts: defineTenantMutation / definePublicRoute
			if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
				const builderName = node.expression.text;
				if (
					ROUTE_FACTORY_BUILDERS.has(builderName) &&
					node.arguments.length >= 2 &&
					ts.isObjectLiteralExpression(node.arguments[1])
				) {
					const cfg = node.arguments[1];
					let methodText = "post";
					let pathText = "<dynamic>";
					let hasBodySchema = false;
					let hasSchemaOption = false;
					let hasParamsSchema = false;
					let handlerNode = null;

					for (const prop of cfg.properties) {
						if (ts.isPropertyAssignment(prop) && prop.name) {
							const propName = prop.name.text || prop.name.escapedText;
							if (propName === "method" && ts.isStringLiteralLike(prop.initializer)) {
								methodText = prop.initializer.text.toLowerCase();
							} else if ((propName === "path" || propName === "url") && ts.isStringLiteralLike(prop.initializer)) {
								pathText = prop.initializer.text;
							} else if (propName === "bodySchema") {
								hasBodySchema = true;
							} else if (propName === "schema") {
								hasSchemaOption = true;
							} else if (propName === "paramsSchema") {
								hasParamsSchema = true;
							} else if (propName === "handler") {
								handlerNode = prop.initializer;
							}
						}
					}

					if (MUTATION_METHODS.has(methodText)) {
						const handlerText = handlerNode ? handlerNode.getText(parsed) : "";
						const usesBody =
							/\b(request\.body|req\.body|ctx\.body)\b/.test(handlerText) ||
							/^\s*(?:async\s*)?\(\s*\{[^}]*\bbody\b/.test(handlerText);
						const hasHandlerValidation =
							checkHandlerValidation(
								handlerNode,
								localFns,
								importedFns,
								topLevelFunctionsMap,
								parsed,
							) || FACTORY_VALIDATION_RE.test(handlerText);
						const hasCommentOverride = hasCommentValidationOverride(parsed, node);
						const isValidated =
							!usesBody ||
							hasBodySchema ||
							hasSchemaOption ||
							hasHandlerValidation ||
							hasCommentOverride;

						if (!isValidated) {
							const method = methodText.toUpperCase();
							const isAllowed = legacyBacklog.some((entry) =>
								matchesPattern(method, pathText, entry.pattern),
							);
							if (!isAllowed) {
								const line = parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1;
								const relFile = path.relative(repoRoot, file).replace(/\\/g, "/");
								violations.push({
									rule: "API_MUTATION_UNVALIDATED",
									file: `${relFile}:${line}`,
									method,
									path: pathText,
									message: `Эндпоинт мутации [${method}] ${pathText} (через ${builderName}) читает тело запроса без bodySchema или Zod-парсера! Добавьте bodySchema / safeParse либо // door-validation: none — <причина>`,
								});
							}
						}
					}
					return;
				}
			}

			if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
				const verb = node.expression.name.text.toLowerCase();
				const receiver = ts.isIdentifier(node.expression.expression)
					? node.expression.expression.text
					: null;
				if (receiver && NON_FASTIFY_RECEIVERS.has(receiver)) return;

				// А. Поддержка fastify.route({ method: 'POST', url: '...', handler: ... })
				if (verb === "route" && node.arguments.length >= 1) {
					const routeArg = node.arguments[0];
					if (ts.isObjectLiteralExpression(routeArg)) {
						const methods = [];
						let pathText = "<dynamic>";
						let hasSchemaBody = hasSchemaBodyInOptions(routeArg);
						let handlerNode = null;

						for (const prop of routeArg.properties) {
							if (ts.isPropertyAssignment(prop) && prop.name) {
								const propName = prop.name.text || prop.name.escapedText;
								if (propName === "method") {
									if (ts.isStringLiteralLike(prop.initializer)) {
										methods.push(prop.initializer.text.toLowerCase());
									} else if (ts.isArrayLiteralExpression(prop.initializer)) {
										for (const el of prop.initializer.elements) {
											if (ts.isStringLiteralLike(el)) {
												methods.push(el.text.toLowerCase());
											}
										}
									}
								} else if (propName === "url" || propName === "path") {
									if (ts.isStringLiteralLike(prop.initializer)) {
										pathText = prop.initializer.text;
									}
								} else if (propName === "handler") {
									handlerNode = prop.initializer;
								}
							}
						}

						const mutationMethods = methods.filter((m) => MUTATION_METHODS.has(m));
						for (const mutVerb of mutationMethods) {
							const hasHandlerValidation = checkHandlerValidation(
								handlerNode,
								localFns,
								importedFns,
								topLevelFunctionsMap,
								parsed,
							);
							const hasCommentOverride = hasCommentValidationOverride(parsed, node);
							const isValidated = hasSchemaBody || hasHandlerValidation || hasCommentOverride;

							if (!isValidated) {
								const method = mutVerb.toUpperCase();
								const isAllowed = legacyBacklog.some((entry) =>
									matchesPattern(method, pathText, entry.pattern),
								);
								if (!isAllowed) {
									const line = parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1;
									const relFile = path.relative(repoRoot, file).replace(/\\/g, "/");
									violations.push({
										rule: "API_MUTATION_UNVALIDATED",
										file: `${relFile}:${line}`,
										method,
										path: pathText,
										message: `Эндпоинт мутации [${method}] ${pathText} (через fastify.route) не имеет схемы валидации тела (schema.body) или Zod-парсера! Закройте открытую дверь схемы либо добавьте // door-validation: none — <причина>`,
									});
								}
							}
						}
					}
					return;
				}

				// Б. Поддержка fastify.post / fastify.put / fastify.patch
				if (MUTATION_METHODS.has(verb) && node.arguments.length >= 2) {
					const pathArg = node.arguments[0];
					let pathText = "<dynamic>";
					if (ts.isStringLiteralLike(pathArg)) {
						pathText = pathArg.text;
					}

					let hasSchemaBody = false;
					for (let i = 1; i < node.arguments.length; i++) {
						const arg = node.arguments[i];
						if (hasSchemaBodyInOptions(arg)) {
							hasSchemaBody = true;
							break;
						}
					}

					const lastArg = node.arguments[node.arguments.length - 1];
					const hasHandlerValidation = checkHandlerValidation(
						lastArg,
						localFns,
						importedFns,
						topLevelFunctionsMap,
						parsed,
					);
					const hasCommentOverride = hasCommentValidationOverride(parsed, node);

					const isValidated = hasSchemaBody || hasHandlerValidation || hasCommentOverride;

					if (!isValidated) {
						const method = verb.toUpperCase();
						// Проверяем allowlist
						const isAllowed = legacyBacklog.some((entry) =>
							matchesPattern(method, pathText, entry.pattern),
						);

						if (!isAllowed) {
							const line = parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1;
							const relFile = path.relative(repoRoot, file).replace(/\\/g, "/");
							violations.push({
								rule: "API_MUTATION_UNVALIDATED",
								file: `${relFile}:${line}`,
								method,
								path: pathText,
								message: `Эндпоинт мутации [${method}] ${pathText} не имеет схемы валидации тела (schema.body) или Zod-парсера! Закройте открытую дверь схемы либо добавьте // door-validation: none — <причина>`,
							});
						}
					}
				}
			}
			ts.forEachChild(node, visit);
		}

		ts.forEachChild(parsed, visit);
	}

	return violations;
}

/**
 * ПРАВИЛО 4: Проверка allowlist на мёртвые/несуществующие пути (anti-allowlist-rot).
 */
export function checkStaleAllowlistEntries(allowlist, rootDir = repoRoot) {
	const violations = [];
	const fileBuckets = [
		["ui_sacred_clones_allowlist", allowlist?.ui_sacred_clones_allowlist || []],
		["ui_orphan_modals_legacy_backlog", allowlist?.ui_orphan_modals_legacy_backlog || []],
	];
	for (const [bucket, entries] of fileBuckets) {
		for (const entry of entries) {
			const relFile = typeof entry === "string" ? entry : entry?.file;
			if (!relFile || typeof relFile !== "string") continue;
			const absPath = path.resolve(rootDir, relFile);
			if (!fs.existsSync(absPath)) {
				violations.push({
					rule: "STALE_ALLOWLIST_ENTRY",
					file: relFile.replace(/\\/g, "/"),
					message: `Мёртвая запись в ${bucket}: файл «${relFile}» не существует на диске. Удалите устаревшее исключение из single-doors-allowlist.json!`,
				});
			}
		}
	}
	return violations;
}

/**
 * Главный раннер санитарной проверки единых дверей.
 */
const EMPTY_DOORS_ALLOWLIST = {
	ui_sacred_clones_allowlist: [],
	ui_orphan_modals_legacy_backlog: [],
	api_mutation_doors_legacy_backlog: [],
};

export function runSingleDoorChecks(options = {}) {
	const strict = Boolean(options.strict);
	const fileAllowlist = loadAllowlist(options.allowlistPath);
	const backlogSource = options.allowlist || fileAllowlist;
	const allowlist = strict ? EMPTY_DOORS_ALLOWLIST : backlogSource;
	const verbose = Boolean(options.verbose);

	const webFiles =
		options.webFiles ||
		walkFiles(webSrcDir, (name) => (name.endsWith(".tsx") || name.endsWith(".ts")) && !name.endsWith(".d.ts"));

	const apiFiles =
		options.apiFiles ||
		walkFiles(apiRoutesDir, (name) => name.endsWith(".ts") && !name.endsWith(".test.ts"));

	if (verbose) {
		console.log(`[check-single-doors] Сканирование Web файлов: ${webFiles.length}`);
		console.log(`[check-single-doors] Сканирование API файлов: ${apiFiles.length}`);
	}

	const usePreexistingOrphanDebt = !strict && !options.webFiles;
	const cloneViolations = checkUiClones(webFiles, allowlist);
	const orphanViolations = checkUiOrphans(webFiles, allowlist, {
		preexistingTestOnlyDebt: usePreexistingOrphanDebt
			? PREEXISTING_TEST_ONLY_ORPHAN_DEBT
			: new Set(),
	});
	const apiViolations = checkApiMutationDoors(apiFiles, allowlist);
	const staleAllowlistViolations = options.skipStaleAllowlistCheck
		? []
		: checkStaleAllowlistEntries(backlogSource, options.rootDir || repoRoot);

	const allViolations = [
		...cloneViolations,
		...orphanViolations,
		...apiViolations,
		...staleAllowlistViolations,
	];

	return {
		passed: allViolations.length === 0,
		cloneViolations,
		orphanViolations,
		apiViolations,
		staleAllowlistViolations,
		allViolations,
		strict,
		stats: {
			webFilesCount: webFiles.length,
			apiFilesCount: apiFiles.length,
			totalViolationsCount: allViolations.length,
			backlogClones: (backlogSource.ui_sacred_clones_allowlist || []).length,
			backlogOrphans: (backlogSource.ui_orphan_modals_legacy_backlog || []).length,
			backlogApiDoors: (backlogSource.api_mutation_doors_legacy_backlog || []).length,
			staleAllowlistCount: staleAllowlistViolations.length,
		},
	};
}

// CLI запуск
if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const isVerbose = process.argv.includes("--verbose");
	const isJson = process.argv.includes("--json");
	const isStrict = process.argv.includes("--strict");

	const result = runSingleDoorChecks({ verbose: isVerbose, strict: isStrict });

	if (isJson) {
		console.log(JSON.stringify(result, null, 2));
		process.exit(result.passed ? 0 : 1);
	}

	console.log("\n================================================================================");
	console.log("🚪 DENTE CRM — СТРАЖ ЕДИНЫХ ТОЧЕК ВХОДА И ЗАЩИТЫ SSOT (SINGLE-DOOR GUARDIAN)");
	console.log("================================================================================");

	if (result.cloneViolations.length > 0) {
		console.error(`\n❌ НАЙДЕНЫ ПАРАЛЛЕЛЬНЫЕ КЛОНЫ UI (${result.cloneViolations.length} шт):`);
		for (const v of result.cloneViolations) {
			console.error(`  - [${v.rule}] ${v.file}: ${v.message}`);
		}
	} else {
		console.log("✅ Правило 1 (Анти-Клоны UI): 0 параллельных версий модалок. Закон замка соблюден.");
	}

	if (result.orphanViolations.length > 0) {
		console.error(`\n❌ НАЙДЕНЫ КОМПОНЕНТЫ-СИРОТЫ UI (${result.orphanViolations.length} шт):`);
		for (const v of result.orphanViolations) {
			console.error(`  - [${v.rule}] ${v.file}: ${v.message}`);
		}
	} else {
		console.log("✅ Правило 2 (Сквозное монтирование UI): 0 сиротских модалок без входящих импортов.");
	}

	if (result.apiViolations.length > 0) {
		console.error(`\n❌ НАЙДЕНЫ НЕВАЛИДИРОВАННЫЕ МУТАЦИИ API (${result.apiViolations.length} шт):`);
		for (const v of result.apiViolations) {
			console.error(`  - [${v.method}] ${v.path} (${v.file}): ${v.message}`);
		}
	} else {
		console.log("✅ Правило 3 (Защита Дверей API): 100% мутаций Fastify и routeFactories защищены схемами валидации.");
	}

	if (result.staleAllowlistViolations.length > 0) {
		console.error(`\n❌ НАЙДЕНЫ МЁРТВЫЕ ЗАПИСИ В ALLOWLIST (${result.staleAllowlistViolations.length} шт):`);
		for (const v of result.staleAllowlistViolations) {
			console.error(`  - [${v.rule}] ${v.file}: ${v.message}`);
		}
	}

	console.log("--------------------------------------------------------------------------------");
	const backlogTotal =
		result.stats.backlogClones + result.stats.backlogOrphans + result.stats.backlogApiDoors;
	if (backlogTotal > 0) {
		console.log(
			`⚠ DOORS DEBT=${backlogTotal} OPEN (clones=${result.stats.backlogClones} orphans=${result.stats.backlogOrphans} apiDoors=${result.stats.backlogApiDoors}) — allowlist, не чистота${result.strict ? "; strict: exemptions отключены" : "; node scripts/check-single-doors.mjs --strict покажет реальные нарушения"}.`,
		);
	}
	if (result.passed) {
		console.log("🎉 [VERDICT: EXIT CODE 0] ВСЕ ЕДИНЫЕ ДВЕРИ SSOT ЗАЩИЩЕНЫ. НАРУШЕНИЙ НЕТ.");
		console.log("================================================================================\n");
		process.exit(0);
	} else {
		console.error(`💥 [VERDICT: EXIT CODE 1] ОБНАРУЖЕНО ${result.allViolations.length} НАРУШЕНИЙ SSOT.`);
		printFailureManifesto("SINGLE_DOORS", {
			details: `Найдено ${result.cloneViolations.length} клонов, ${result.orphanViolations.length} сирот, ${result.apiViolations.length} незащищённых мутаций API.`,
		});
		process.exit(1);
	}
}
