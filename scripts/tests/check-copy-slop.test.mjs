#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
	CLASS_A_BRAND_ALLOWLIST,
	CYRILLIC_MKB_K_RATCHET_CEILING,
	checkShowcaseSync,
	findClassABrandAllowlistEntry,
	isJsonCatalogScanTarget,
	scanBrandClassB,
	scanHtml,
	scanJsonCatalogBrands,
	scanMarkdown,
	scanSvg,
	scanUiAst,
	validateExplicitCopySlopPaths,
} from "../check-copy-slop.mjs";

const linterPath = resolve(import.meta.dirname, "..", "check-copy-slop.mjs");

test("scanUiAst catches ALL 13 slop rules across JSX, attrs, ternaries, template literals, constants, and toasts", () => {
	const src = `
		const EMPTY_TEXT = "Нет данных";
		export function BadPanel({ ok, amount, item }: { ok: boolean; amount: number; item: string }) {
			const onSave = () => {
				toast.error(\`failed to fetch \${item}\`);
				showToast("Итого к оплате: NaN ₽");
			};
			return (
				<div>
					<button title={ok ? "Осуществить запись" : "Нет"} actionLabel={ok ? "Ок" : "Отмена"}>Конечно! Рад помочь</button>
					<button>Кликните сюда</button>
					<p>Уважаемый клиент! Заказ был выполнен. ФФД 1.2</p>
					<p>Вы точно хотите удалить?</p>
					<p>Дневник приёма (SOAP)</p>
					<p>{"SOAP"}</p>
					<p>Web Audio API • Celeron-Ready • 3-Tier</p>
					<p>ИИ поставил диагноз кариес</p>
					<p>Loading...</p>
					<p>Выполняется расчёт ставок НДС</p>
					<p>{\`Необходимо провести осмотр \${item}\`}</p>
					<label>Не отправлять напоминания без согласия пациента</label>
					<p>Данный материал следует отметить как уникальный решение</p>
					<p>Высококвалифицированные специалисты</p>
					<span>{EMPTY_TEXT}</span>
					<p>Ошибка: [object Object]</p>
				</div>
			);
		}
	`;
	const hits = scanUiAst("apps/web/src/components/BadPanel.tsx", src);
	const rules = new Set(hits.map((h) => h.rule));
	for (const expected of [
		"ai_sycophancy",
		"bureaucratic_chancery",
		"passive_bureaucracy",
		"hostile_patient_tone",
		"raw_tech_error_leak",
		"extra_ui_jargon_or_code",
		"ai_medical_diagnosis_claim",
		"raw_english_ui_leak",
		"verbal_noun_chain",
		"double_negation_toggle",
		"demon_word_and_filler",
		"weak_button_or_empty_state",
		"empty_superlative_or_cliche",
	]) {
		assert.ok(rules.has(expected), `missing expected rule: ${expected} (got: ${[...rules].join(", ")})`);
	}
	assert.ok(
		hits.some((h) => h.snippet === "SOAP" && h.rule === "extra_ui_jargon_or_code"),
		"must catch standalone pure-ASCII 'SOAP' in JSX",
	);
	assert.ok(
		hits.some((h) => h.snippet === "Нет данных" && h.rule === "weak_button_or_empty_state"),
		"must catch weak copy inside const EMPTY_TEXT",
	);
	assert.ok(
		hits.some((h) => h.snippet.includes("Кликните сюда") && h.rule === "bureaucratic_chancery"),
		"must catch 'Кликните сюда'",
	);
	assert.ok(
		hits.some((h) => h.snippet.includes("Выполняется расчёт") && h.rule === "verbal_noun_chain"),
		"must catch passive 'Выполняется расчёт'",
	);

	// Fallback || and .join() template message slop (caught from Telegram familyAndChurnManager.ts)
	const tgSrc = `
		export function buildInvite(fullName: string) {
			const firstName = fullName.split(" ")[0] || "Уважаемый пациент";
			return [
				\`Здравствуйте, \${firstName}!\`,
				\`Нажмите кнопку ниже, чтобы выбрать время в 1 тап:\`,
			].join("\\n");
		}
	`;
	const tgHits = scanUiAst("apps/api/src/services/telegram/invite.ts", tgSrc);
	assert.ok(tgHits.some((h) => h.rule === "hostile_patient_tone"), "must catch bare 'Уважаемый пациент' fallback");
	assert.ok(tgHits.some((h) => h.rule === "extra_ui_jargon_or_code"), "must catch 'в 1 тап' inside .join() template");
});

test("scanUiAst keeps ZERO false positives on dental terminology, logs, legal contracts, React Query, and scripts", () => {
	const clean = `
		export function CleanPanel({ name }: { name: string }) {
			console.error("[Analytics] Failed to fetch summary");
			logger.warn("ECONNREFUSED upstream");
			if (false) throw new Error("Failed to fetch internal");
			return (
				<div>
					<button title="Записать пациента">Записать пациента</button>
					<button title="Воспроизвести запись">Слушать</button>
					<p>Имплантат под ключ (хирургия + формирователь + коронка цирконий).</p>
					<p>Пульпит под ключ: анестезия, каналы, пломба.</p>
					<p>При звонке на экране появляется плашка. Нужен доступ к данным клиники и защита персональных данных.</p>
					<p>Расчёт выполнен по данным КЛКТ и по данным клиники.</p>
					<p>Обновляйте состояние через React Query без перезагрузки экрана.</p>
					<p>{\`Не удалось сохранить карту \${name} — черновик остался в окне. Нажмите «Повторить».\`}</p>
					<span>На сегодня записей нет. Нажмите «Новая запись», чтобы добавить приём.</span>
				</div>
			);
		}
	`;
	const hits = scanUiAst("apps/web/src/components/CleanPanel.tsx", clean);
	assert.equal(hits.length, 0, `unexpected FP hits: ${JSON.stringify(hits, null, 2)}`);

	assert.equal(
		scanUiAst("apps/web/src/components/Info.tsx", `<p>Режим ReAct скрыт. Нажмите далее.</p>`).filter((h) => h.rule === "extra_ui_jargon_or_code").length,
		1,
		"must still catch real uppercase ReAct in UI",
	);
	assert.equal(
		scanUiAst("apps/web/src/components/documents/professionalA4/ContractSheetPage1.tsx", `<p>Услуги надлежащего качества оказываются во избежание споров. Данный договор был создан. Провести осмотр.</p>`).length,
		0,
		"must exempt legal contract templates",
	);
	assert.equal(
		scanUiAst("apps/web/src/components/documents/professionalA4/ConsentSheetPage2.tsx", `<p>Я обязуюсь воздержаться от еды во избежание травматического прикусывания.</p>`).length,
		0,
		"must exempt legal informed consent sheets",
	);
	assert.equal(
		scanUiAst("apps/web/src/components/settings/WhatsappSetup.tsx", `<p>Подключите Meta Cloud API и вставьте HTTP API Token. Телефон: +7 (___) ___-__-__</p>`).length,
		0,
		"must NOT false-positive on Meta Cloud API setup or phone mask",
	);
	assert.equal(
		scanUiAst("apps/web/src/components/NetErr.tsx", `clientLogger.warn("Loading... Network error");`).length,
		0,
		"must skip clientLogger.warn calls",
	);
	assert.equal(
		scanUiAst("scripts/some-lint.mjs", `toast.error("ФФД 1.2 failed to fetch");`).length,
		0,
		"must skip UI-scope rules in scripts/",
	);
	assert.equal(
		scanUiAst("apps/api/src/ai/harness/systemPromptBuilder.ts", `return { text: "Уважаемый клиент! Запрещено" };`).length,
		0,
		"must exempt hostile_patient_tone inside systemPromptBuilder meta-rules",
	);
	assert.equal(
		scanUiAst("apps/api/src/ai/eval/suiteC_safetyAndZeroJargon.ts", `const BAD = ["LLM|RAG|UUID|SOAP"];`).length,
		0,
		"must exempt AI eval meta-suites that list banned jargon",
	);
	assert.equal(
		scanUiAst("apps/api/src/routes/demo.ts", `const msg = "Доступ к адресным данным пациентов ограничен";`).length,
		0,
		"must NOT false-positive on noun 'адресным данным'",
	);
	assert.equal(
		scanUiAst("apps/web/src/components/orthodontics/Ortho.tsx", `<p>Нивелирование дугами NiTi</p>`).length,
		0,
		"must NOT false-positive on orthodontic leveling",
	);
	assert.equal(
		scanUiAst("apps/web/src/components/orthopedics/Cement.tsx", `<p>Модифицированный полимерами стеклоиономерный цемент</p>`).length,
		0,
		"must NOT false-positive on RMGIC dental material",
	);
	assert.ok(
		scanUiAst("apps/web/src/components/BadJargon.tsx", `<p>Данный пациент может модифицировать тариф, чтобы мы нивелировали сбой и информировали об акции.</p>`).length >= 2,
		"must STILL catch bureaucratic 'данный', 'модифицировать', 'нивелировали', and casual 'информировали'",
	);
	// Wave-2 & Wave-3 Ilyakhov hardening tests
	const wave2Hits = scanUiAst(
		"apps/web/src/components/HypeCard.tsx",
		`export const c = { explanationRu: "Безупречная улыбка и абсолютно бесплатно!", clinicalRationale: "Предоставляет возможность избежать сбоя.", description: "Запись успешно зафиксирована и привязана." };`,
	);
	const wave2Rules = new Set(wave2Hits.map((h) => h.rule));
	assert.ok(wave2Rules.has("booster_and_hype_ad"), "must catch booster & hype inside explanationRu");
	assert.ok(wave2Rules.has("chancery_cliche_extended"), "must catch chancery_cliche_extended inside clinicalRationale");
	assert.ok(wave2Rules.has("empty_superlative_or_cliche"), "must catch 'успешно зафиксирована' participle");
	assert.equal(
		scanUiAst("apps/web/src/components/gnathology/Tmj.tsx", `<p>Девиация влево при открывании рта</p>`).length,
		0,
		"must NOT false-positive on anatomical TMJ deviation",
	);
	assert.ok(
		scanUiAst("apps/web/src/components/finance/Split.tsx", `<p>Паритетное разделение расходов</p>`).some((h) => h.rule === "smarty_jargon_extended"),
		"must catch 'паритетное' smarty jargon",
	);
	// Wave-4 raw HTTP/SQL technical error codes in user-facing UI sinks
	for (const leak of [
		`toast.error("HTTP 413: файл слишком большой");`,
		`setError("Ошибка HTTP 500 при сохранении");`,
		`showToast("Error 404");`,
		`setError("SQLSTATE 23505");`,
		`showError("ETIMEDOUT upstream");`,
		`toast.error("ENOTFOUND api.local");`,
	]) {
		const leakHits = scanUiAst("apps/web/src/components/Err.tsx", leak);
		assert.ok(
			leakHits.some((h) => h.rule === "raw_tech_error_leak"),
			`must catch raw tech error leak: ${leak}, got ${JSON.stringify(leakHits)}`,
		);
	}
	assert.equal(
		scanUiAst("apps/web/src/components/Err.tsx", `logger.warn("HTTP 500 SQLSTATE 23505 ETIMEDOUT");`).length,
		0,
		"must skip logger.warn calls containing raw HTTP/SQL codes",
	);
});

test("scanMarkdown catches prose slop while ignoring code spans, fences, and bad-example lines", () => {
	const md = [
		"# Инструкция",
		"Осуществить запись пациента можно в разделе расписания.",
		"Запись была создана автоматически.",
		"Плохо: «Осуществить запись» — не пиши так.",
		"```",
		"Уважаемый клиент!",
		"```",
		"Не используй `Уважаемый клиент!` в SMS.",
	].join("\n");
	const hits = scanMarkdown("docs/new_sop.md", md);
	assert.equal(hits.length, 2, `got: ${JSON.stringify(hits)}`);
	assert.equal(hits[0].rule, "bureaucratic_chancery");
	assert.equal(hits[1].rule, "passive_bureaucracy");

	assert.equal(scanMarkdown(".agents/skills/dente-editorial-copy/SKILL.md", "Конечно! Осуществить запись.").length, 0);
});

test("CLI enforces exit code 1 on bad file, --strict on warn-only file, --list filtering, and exit code 0 on clean file", () => {
	const dir = mkdtempSync(join(tmpdir(), "dente-copy-slop-"));
	try {
		const badFile = join(dir, "bad.tsx");
		const warnFile = join(dir, "warn.tsx");
		const cleanFile = join(dir, "clean.tsx");
		writeFileSync(badFile, `export const A = () => <p>Уважаемый клиент! ФФД 1.2 SOAP</p>;\n`, "utf8");
		writeFileSync(warnFile, `export const W = () => <button>ОК</button>;\n`, "utf8");
		writeFileSync(cleanFile, `export const B = () => <p>Ждём вас завтра в 14:30. Имплантат под ключ.</p>;\n`, "utf8");

		let badExit = 0;
		try {
			execFileSync(process.execPath, [linterPath, badFile], { encoding: "utf8" });
		} catch (e) {
			badExit = e.status ?? 1;
		}
		assert.equal(badExit, 1, "CLI must exit 1 on bad file");

		const warnOkOut = execFileSync(process.execPath, [linterPath, warnFile], { encoding: "utf8" });
		assert.match(warnOkOut, /errors=0 \| warns=1/);

		let warnStrictExit = 0;
		try {
			execFileSync(process.execPath, [linterPath, "--strict", warnFile], { encoding: "utf8" });
		} catch (e) {
			warnStrictExit = e.status ?? 1;
		}
		assert.equal(warnStrictExit, 1, "CLI --strict must exit 1 on warn-only file");

		let listExit = 0;
		let listOut = "";
		try {
			execFileSync(process.execPath, [linterPath, "--list", "extra_ui_jargon_or_code", badFile], { encoding: "utf8" });
		} catch (e) {
			listExit = e.status ?? 1;
			listOut = e.stdout || "";
		}
		assert.equal(listExit, 1, "--list on error rule must still exit 1");
		assert.match(listOut, /\[extra_ui_jargon_or_code\]/);
		assert.doesNotMatch(listOut, /\[hostile_patient_tone\]/);

		const cleanOut = execFileSync(process.execPath, [linterPath, cleanFile], { encoding: "utf8" });
		assert.match(cleanOut, /errors=0/);

		// Directory argument must traverse recursively without EISDIR and skip __tests__/
		const badDir = join(dir, "bad-dir");
		const nestedBadDir = join(badDir, "nested");
		mkdirSync(nestedBadDir, { recursive: true });
		writeFileSync(join(nestedBadDir, "page.tsx"), `export const P = () => <p>Уважаемый клиент!</p>;\n`, "utf8");
		let badDirExit = 0;
		try {
			execFileSync(process.execPath, [linterPath, badDir], { encoding: "utf8" });
		} catch (e) {
			badDirExit = e.status ?? 1;
		}
		assert.equal(badDirExit, 1, "CLI must recurse into directories and fail on nested error");

		const cleanDir = join(dir, "clean-dir");
		const cleanNested = join(cleanDir, "components");
		const cleanTests = join(cleanDir, "__tests__");
		mkdirSync(cleanNested, { recursive: true });
		mkdirSync(cleanTests, { recursive: true });
		writeFileSync(join(cleanNested, "ok.tsx"), `export const Ok = () => <p>Ждём вас завтра в 10:00.</p>;\n`, "utf8");
		writeFileSync(join(cleanTests, "ignored.tsx"), `export const Bad = () => <p>Уважаемый клиент! SOAP</p>;\n`, "utf8");
		const cleanDirOut = execFileSync(process.execPath, [linterPath, cleanDir], { encoding: "utf8" });
		assert.match(cleanDirOut, /scanned=1 \| errors=0 \| warns=0/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("Gates Inquisition (E): cartoon_emoji_in_ui blocks 🚀/🎉/🔥 in UI copy as severity=error while sparing clean Russian labels", () => {
	const badHits = scanUiAst(
		"apps/web/src/components/layout/SidebarFooter.tsx",
		`export const Footer = () => <button>🚀 Запуск: 3 из 5</button>;`,
	);
	const emojiHit = badHits.find((h) => h.rule === "cartoon_emoji_in_ui");
	assert.ok(emojiHit, `Expected cartoon_emoji_in_ui hit, got: ${JSON.stringify(badHits)}`);
	assert.equal(emojiHit.severity, "error");

	const cleanHits = scanUiAst(
		"apps/web/src/components/layout/SidebarFooter.tsx",
		`export const Footer = () => <button>Запуск: 3 из 5</button>;`,
	);
	assert.equal(cleanHits.filter((h) => h.rule === "cartoon_emoji_in_ui").length, 0);
});

test("IronGate Block 8 + L1: catches AI boilerplate, dead-end errors, tech tags ((Тег 1055), (FDI), Honeypot, Lazy), 🚨, 'в завтра' with 0 FP on legal contracts", () => {
	const uiBadSamples = [
		["<p>Обратите внимание, что запись перенесена</p>", "bureaucratic_chancery"],
		["<p>Пожалуйста, убедитесь, что поля заполнены</p>", "bureaucratic_chancery"],
		["<p>В случае возникновения вопросов позвоните нам</p>", "bureaucratic_chancery"],
		["<p>Для вашего удобства мы добавили фильтр</p>", "bureaucratic_chancery"],
		['toast.error("Произошла непредвиденная ошибка");', "dead_end_error_cliche"],
		['setError("Невозможно выполнить операцию");', "dead_end_error_cliche"],
		["<p>Интеллектуальный алгоритм подберёт время</p>", "ai_sycophancy"],
		["<p>Умный помощник ИИ заполнит карту</p>", "ai_sycophancy"],
		["<span>Ответственная медсестра: Один кабинет</span>", "extra_ui_jargon_or_code"],
		["<option>Lazy (по требованию)</option>", "extra_ui_jargon_or_code"],
		["<label>Система налогообложения (Тег 1055)</label>", "extra_ui_jargon_or_code"],
		["<label>Зубы (FDI)</label>", "extra_ui_jargon_or_code"],
		["<span>Honeypot защита формы</span>", "extra_ui_jargon_or_code"],
		["<p>Запись перенесена в завтра</p>", "extra_ui_jargon_or_code"],
		["<span>[Автозавершение: таймаут]</span>", "extra_ui_jargon_or_code"],
		["<span>Действует до Бессрочно</span>", "extra_ui_jargon_or_code"],
		["<p>Запись: http://127.0.0.1:5173/#booking</p>", "extra_ui_jargon_or_code"],
		["<span>🚨 Сбой синхронизации</span>", "cartoon_emoji_in_ui"],
	];
	for (const [snippet, expectedRule] of uiBadSamples) {
		const hits = scanUiAst("apps/web/src/components/settings/DemoCard.tsx", `export const C = () => (${snippet.startsWith("<") ? snippet : `null`}); ${snippet.startsWith("<") ? "" : snippet}`);
		assert.ok(
			hits.some((h) => h.rule === expectedRule && h.severity === "error"),
			`Expected error rule '${expectedRule}' for: ${snippet}, got: ${JSON.stringify(hits)}`,
		);
	}

	// Anti-FP: Legal contract / ИДС files MUST NOT trigger bureaucratic_chancery!
	const legalHits = scanUiAst(
		"apps/web/src/components/documents/ContractSheet.tsx",
		`export const C = () => <p>Обратите внимание, что в случае возникновения вопросов по договору пациент вправе обратиться в клинику.</p>;`,
	);
	assert.equal(legalHits.filter((h) => h.rule === "bureaucratic_chancery").length, 0);

	// Anti-FP: Clean Russian labels & explained error with data safety + retry MUST PASS!
	const cleanUiHits = scanUiAst(
		"apps/web/src/components/settings/CleanCard.tsx",
		[
			"export const Clean = () => (",
			"  <div>",
			"    <label>Зубы</label>",
			"    <label>Система налогообложения</label>",
			"    <p>Запись перенесена на завтра</p>",
			'    <p>Произошла непредвиденная ошибка. Данные сохранены в черновике — нажмите «Повторить».</p>',
			"  </div>",
			");",
		].join("\n"),
	);
	assert.deepEqual(cleanUiHits, []);

	// Anti-FP: dev URL outside components/** (e.g. dev config) is not flagged by UI component rule
	assert.equal(
		scanUiAst("apps/web/src/config/devDefaults.ts", `export const TITLE = "http://localhost:5173/#booking";`).filter((h) => h.rule === "extra_ui_jargon_or_code").length,
		0,
	);
});

test("editorial_copy_slop_warn (56ec9fcd) flags 8 editorial patterns as severity=warn while sparing clean Russian and speech dictionaries", () => {
	const badSamples = [
		`<span>зеленая зона</span>`,
		`<span>мягкий овердрафт склада</span>`,
		`export const MSG = "Обратился(лась) на плановый осмотр";`,
		`export const MSG = "Обратился(ась) с жалобой";`,
		`export const MSG = "Пациент(ка) уведомлен о переносе";`,
		`export const MSG = "Врач(а) осмотрел полость рта";`,
		`<p>Запись на кресло за 5 секунд</p>`,
		`<h3>Студия кассы</h3>`,
		`<strong>Срочно позвоните, ЕСЛИ: температура выше 38.5</strong>`,
		`<p>Нет остатка → ТО: списание пройдёт в минус</p>`,
		`<p>Имплантат Osstem TS III</p>`,
	];
	for (const snippet of badSamples) {
		const code = snippet.startsWith("export ")
			? snippet
			: `export const C = () => { ${snippet.startsWith("<") ? `return (${snippet});` : snippet} };`;
		const hits = scanUiAst("apps/web/src/components/Sample.tsx", code);
		const warnHit = hits.find((h) => h.rule === "editorial_copy_slop_warn");
		assert.ok(warnHit, `Expected editorial_copy_slop_warn for: ${snippet}, got ${JSON.stringify(hits)}`);
		assert.equal(warnHit.severity, "warn");
	}

	// Anti-FP: lowercase "если:", clean Russian replacements, and speech-recognition dictionaries
	const cleanHits = scanUiAst(
		"apps/web/src/components/CleanSample.tsx",
		[
			"export const Clean = () => (",
			"  <div>",
			"    <span>Зелёная зона</span>",
			"    <span>Списание пройдёт в минус</span>",
			"    <p>Позвоните нам, если: усилится отёк</p>",
			"    <p>Жалоб нет. Плановый профилактический осмотр полости рта.</p>",
			"    <p>Справка для вычета (13% НДФЛ)</p>",
			"  </div>",
			");",
		].join("\n"),
	);
	assert.deepEqual(cleanHits.filter((h) => h.rule === "editorial_copy_slop_warn"), []);

	const dictHits = scanUiAst(
		"apps/web/src/services/voice/dentalSpeechPostProcessor.ts",
		`export const RULES = [{ label: "Osstem TS III мягкий овердрафт" }];`,
	);
	assert.deepEqual(dictHits.filter((h) => h.rule === "editorial_copy_slop_warn"), []);

	// Verify "успешно <причастие>" fires ONLY ONCE (from empty_superlative_or_cliche), not duplicated by editorial_copy_slop_warn
	const singleWarnHits = scanUiAst(
		"apps/web/src/components/ToastDemo.tsx",
		`export const C = () => { showToast("График успешно заполнен"); };`,
	);
	assert.equal(singleWarnHits.filter((h) => h.rule === "empty_superlative_or_cliche").length, 1);
	assert.equal(singleWarnHits.filter((h) => h.rule === "editorial_copy_slop_warn").length, 0);

	// Anti-FP: legal contract gender-slash nouns stay exempt
	const legalGenderHits = scanUiAst(
		"apps/web/src/components/documents/ContractSheet.tsx",
		`export const C = () => <p>Пациент(ка) обязуется уведомить клинику о переносе визита.</p>;`,
	);
	assert.equal(legalGenderHits.filter((h) => h.rule === "editorial_copy_slop_warn").length, 0);
});

test("ROT-058 Surface 6 + L1 + Red-Team: HTML/SVG extraction, R1/R2 jargon, Air-Flow/Уважаемый(ая)/ЭМК, joined-array bypass, and showcase sync", () => {
	// 1. HTML extraction: catches visible text & alt/title/aria-label, ignores <script>/<style>/<code>/<pre>/comments, spares React 19
	const badHtml = `
		<!DOCTYPE html>
		<html>
		<head><style>.x { content: "Уважаемый клиент! White-Label"; }</style></head>
		<body>
			<!-- локально-первичная система -->
			<script>const s = "SSG-витрина автовозврат";</script>
			<pre><code>http://127.0.0.1:5173 локально-первичная</code></pre>
			<h1>Локально-первичная МИС и SSG-витрина</h1>
			<p>Право на рекуррентные платежи и сервер биллинга через 14 тулов и ленивый доступ.</p>
			<img src="x.png" alt="White-Label кабинет и прайс-переопределение с автовозвратом" />
			<button>Открыть ЭМК</button>
			<p>Построено на React 19 и PostgreSQL 18.</p>
		</body>
		</html>
	`;
	const htmlHits = scanHtml("docs/landing.html", badHtml);
	assert.ok(htmlHits.some((h) => h.rule === "r1r2_showcase_jargon" && h.snippet.includes("Локально-первичная")));
	assert.ok(htmlHits.some((h) => h.rule === "r1r2_showcase_jargon" && h.snippet.includes("рекуррентные")));
	assert.ok(htmlHits.some((h) => h.rule === "r1r2_showcase_jargon" && h.snippet.includes("White-Label")));
	assert.ok(htmlHits.some((h) => h.rule === "emk_acronym_in_button"));
	assert.equal(htmlHits.some((h) => h.snippet.includes("React 19")), false, "React 19 must never trigger ReAct rule");
	assert.equal(htmlHits.some((h) => h.snippet.includes("127.0.0.1:5173")), false, "<code>/<pre> snippets must be ignored");

	// 2. SVG extraction: catches visible <text>/<tspan> jargon, spares clean React 19 banner
	const badSvg = `<svg><text>Локально-первичная <tspan>SSG-витрина</tspan></text></svg>`;
	assert.ok(scanSvg("assets/custom.svg", badSvg).some((h) => h.rule === "r1r2_showcase_jargon"));
	const cleanBannerSvg = `<svg><title>DENTE on React 19</title><text>Стоматологическая МИС в клинике</text></svg>`;
	assert.deepEqual(scanSvg("assets/banner.svg", cleanBannerSvg), []);

	// 3. L1 live PNG editorial patterns: Air-Flow, Уважаемый(ая), С уважением Команда, Здоровье каналов, ЭМК on button
	const l1Src = `
		export const P = () => (
			<div>
				<p>Профессиональная чистка Air-Flow и AirFlow</p>
				<p>Уважаемый(ая) пациент! С уважением, Команда клиники.</p>
				<span>Здоровье каналов</span>
				<DenteButton>Открыть ЭМК</DenteButton>
			</div>
		);
	`;
	const l1Hits = scanUiAst("apps/web/src/components/hygiene/Panel.tsx", l1Src);
	assert.ok(l1Hits.filter((h) => h.rule === "editorial_copy_slop_warn").length >= 3);
	assert.ok(l1Hits.some((h) => h.rule === "emk_acronym_in_button" && h.severity === "error"));
	// Clean button text without ЭМК + speech dictionary exempt
	assert.equal(
		scanUiAst("apps/web/src/components/hygiene/Panel.tsx", `export const P = () => <DenteButton>Открыть карту</DenteButton>;`).length,
		0,
	);
	assert.equal(
		scanUiAst("apps/web/src/services/voice/dentalSpeechPostProcessor.ts", `export const D = [{ label: "Air-Flow" }];`).filter((h) => h.rule === "editorial_copy_slop_warn").length,
		0,
	);

	// 4. Red-Team Hole #2 closure: array.join(), template in const/ternary, and split JSX children
	const bypassSrc = `
		const ERROR_TEXT = \`failed to fetch \${"api"}\`;
		export function Sneaky({ ok }: { ok: boolean }) {
			const msg = ["Уважаемый", "клиент!"].join(" ");
			toast.error(ok ? \`failed to fetch \${"x"}\` : "Готово");
			return <p>Осуществить {"запись"} {msg} {ERROR_TEXT}</p>;
		}
	`;
	const bypassRules = new Set(scanUiAst("apps/web/src/components/Sneaky.tsx", bypassSrc).map((h) => h.rule));
	assert.ok(bypassRules.has("hostile_patient_tone"), "Must catch ['Уважаемый', 'клиент!'].join(' ') bypass");
	assert.ok(bypassRules.has("raw_tech_error_leak"), "Must catch template literal inside ERROR_TEXT / ternary toast");
	assert.ok(bypassRules.has("bureaucratic_chancery"), "Must catch split JSX <p>Осуществить {'запись'}</p> bypass");

	// 5. Showcase sync check
	const tmpDir = mkdtempSync(join(tmpdir(), "dente-copy-sync-"));
	try {
		mkdirSync(join(tmpDir, "assets"), { recursive: true });
		mkdirSync(join(tmpDir, "docs", "assets"), { recursive: true });
		writeFileSync(join(tmpDir, "assets", "readme-architecture.svg"), "<svg>v1</svg>", "utf8");
		writeFileSync(join(tmpDir, "docs", "assets", "readme-architecture.svg"), "<svg>v2</svg>", "utf8");
		writeFileSync(join(tmpDir, "docs", "index.html"), '<link rel="icon" href="/favicon.svg">', "utf8");
		const badSync = checkShowcaseSync(tmpDir).map((h) => h.rule);
		assert.deepEqual(badSync.sort(), ["showcase_favicon_not_relative", "showcase_svg_sync_mismatch"]);

		writeFileSync(join(tmpDir, "docs", "assets", "readme-architecture.svg"), "<svg>v1</svg>", "utf8");
		writeFileSync(join(tmpDir, "docs", "index.html"), '<link rel="icon" href="./favicon.svg">', "utf8");
		assert.deepEqual(checkShowcaseSync(tmpDir), []);
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("ROT-062 Rule #12: new editorial copy-slop rules catch tech/shouting/chopped copy and spare clean Russian, comments, and bot-setup screens", () => {
	const badUi = `
		export const Bad = ({ n }: { n: number }) => (
			<div>
				<p>Возврат откатывает оплату и пересчитывает смету</p>
				<p>Шифр-копия сохранена на диск</p>
				<p>Проверка хэша завершена</p>
				<span>{\`~\${n} виз.\`}</span>
				<span>Д-ра Иванова</span>
				<p>Все суммы считаются в целых копейках</p>
				<p>ВНИМАНИЕ! Не закрывайте окно</p>
				<span>СЕГОДНЯ</span>
				<span>ЗАВТРА</span>
				<p>Введите Токен бота из @BotFather</p>
			</div>
		);
	`;
	const hits = scanUiAst("apps/web/src/components/cashbox/Sample.tsx", badUi);
	const blockHits = hits.filter((h) => h.rule === "rot062_editorial_ui_block");
	const warnHits = hits.filter((h) => h.rule === "rot062_editorial_tech_jargon_warn");
	assert.equal(blockHits.length, 8, `Expected 8 rot062_editorial_ui_block hits, got: ${JSON.stringify(blockHits)}`);
	assert.equal(warnHits.length, 2, `Expected 2 rot062_editorial_tech_jargon_warn hits, got: ${JSON.stringify(warnHits)}`);

	// Anti-FP: clean Russian, lowercase Сегодня/Завтра/Внимание:, comments, and dedicated Telegram/MAX bot setup modals
	const cleanUi = `
		// Комментарий: откатывает, хэш, Шифр-копия, в целых копейках, ВНИМАНИЕ! игнорируются
		export const Clean = ({ n }: { n: number }) => (
			<div>
				<p>Возврат переводит оплату в статус «Возвращён»</p>
				<p>Резервная копия сохранена</p>
				<p>Цифровой отпечаток проверен</p>
				<span>Примерно 3 визита</span>
				<span>Доктора Иванова</span>
				<p>Суммы считаются без округлений до копейки</p>
				<p>Внимание: проверьте дату перед печатью</p>
				<span>Сегодня</span>
				<span>Завтра</span>
			</div>
		);
	`;
	assert.deepEqual(
		scanUiAst("apps/web/src/components/cashbox/Clean.tsx", cleanUi).filter(
			(h) => h.rule === "rot062_editorial_ui_block" || h.rule === "rot062_editorial_tech_jargon_warn",
		),
		[],
	);

	// Dedicated bot setup modals legitimately mention Токен бота & @BotFather; removed BotTokenStep.tsx is no longer exempt
	const botSetupUi = `export const Setup = () => <p>Получите Токен бота у @BotFather</p>;`;
	assert.equal(
		scanUiAst("apps/web/src/components/settings/BotTokenStep.tsx", botSetupUi).filter(
			(h) => h.rule === "rot062_editorial_ui_block",
		).length,
		1,
		"Removed BotTokenStep.tsx must no longer be allowlisted in BOT_SETUP_FILE_RE",
	);
	assert.deepEqual(
		scanUiAst("apps/web/src/features/settings-onboarding/sections/integrations/TelegramStudioModal.tsx", botSetupUi).filter(
			(h) => h.rule === "rot062_editorial_ui_block",
		),
		[],
	);
	assert.deepEqual(
		scanUiAst(
			"apps/api/src/services/bots/BotSourceExporter.ts",
			`export const env = ["# Telegram Bot API (@BotFather)", "TELEGRAM_BOT_TOKEN=x"].join("\\n");`,
		).filter((h) => h.rule === "rot062_editorial_ui_block"),
		[],
	);
	assert.ok(
		scanUiAst(
			"apps/api/src/services/bots/BotSourceExporter.ts",
			`export const bad = ["# Telegram", "ВНИМАНИЕ! Скрипт откатывает оплату"].join("\\n");`,
		).filter((h) => h.rule === "rot062_editorial_ui_block").length >= 1,
		"Other rot062 violations inside BotSourceExporter.ts must still fail",
	);

	// Surgical carve-out: @BotFather allowed ONLY inside getBotFatherGuideMarkdown() of clinicalFaqPresets.ts;
	// regular UI buttons, other functions in the same file, and other rot062 terms inside the guide MUST still fail.
	const guideFixture = `
		export const patientFaq = { message: "Напишите в @BotFather за помощью" };
		export function getBotFatherGuideMarkdown() {
			return [
				"### Шаг 1. Откройте официальный бот Telegram @BotFather",
				"1. Перейдите по ссылке: [https://t.me/BotFather](https://t.me/BotFather)",
			].join("\\n");
		}
	`;
	const guideHits = scanUiAst(
		"apps/api/src/services/telegram/presets/clinicalFaqPresets.ts",
		guideFixture,
	).filter((h) => h.rule === "rot062_editorial_ui_block");
	assert.equal(guideHits.length, 1, `Only patientFaq outside getBotFatherGuideMarkdown must fail, got: ${JSON.stringify(guideHits)}`);
	assert.match(guideHits[0].snippet, /Напишите в @BotFather/);

	const guideWithShout = `
		export function getBotFatherGuideMarkdown() {
			return ["### Шаг 1. @BotFather", "ВНИМАНИЕ! Не передавайте ключ"].join("\\n");
		}
	`;
	const shoutHits = scanUiAst(
		"apps/api/src/services/telegram/presets/clinicalFaqPresets.ts",
		guideWithShout,
	).filter((h) => h.rule === "rot062_editorial_ui_block");
	assert.ok(shoutHits.length >= 1, "Other rot062 violations inside getBotFatherGuideMarkdown must still fail");

	const uiBtnHits = scanUiAst(
		"apps/web/src/components/common/RandomButton.tsx",
		`export const Btn = () => <button>Открыть @BotFather</button>;`,
	).filter((h) => h.rule === "rot062_editorial_ui_block");
	assert.equal(uiBtnHits.length, 1, "@BotFather in a regular UI button must still fail error");

	// Anti-FP: B2B website integration terms (ЕГИСЗ, РЭМД, Честный ЗНАК) stay 100% clean
	const b2bWebsiteCopy = `export const Home = () => <p>Интеграция с ЕГИСЗ, РЭМД и Честный ЗНАК для стоматологических клиник</p>;`;
	assert.deepEqual(scanUiAst("apps/website/src/pages/HomePage.tsx", b2bWebsiteCopy), []);
});

test("ROT-067 editorial copy-slop warn catches Website Phase 3 phrases while sparing clinical/banking terms", () => {
	const bad = `
		export const Bad = () => (
			<div>
				<p>Перенос базы за секунды</p>
				<p>Современный интерфейс для вашей клиники</p>
				<p>Расчёты носят справочный характер</p>
				<span>Android · Прямой пакет</span>
				<p>Позиции зачтены флагом</p>
				<p>Профгигиена и фотодинамика</p>
				<p>Клиринг без лишних задержек</p>
			</div>
		);
	`;
	const badHits = scanUiAst("apps/website/src/pages/Promo.tsx", bad).filter((h) => h.rule === "rot067_editorial_slop_warn");
	assert.equal(badHits.length, 7, `Expected 7 rot067_editorial_slop_warn hits, got: ${JSON.stringify(badHits)}`);

	const clean = `
		export const Clean = () => (
			<div>
				<p>Фотодинамическая терапия десны (ФДТ)</p>
				<p>Межфилиальный клиринг учитывается отдельно</p>
				<p>Задержка клиринга СБП — до 1 рабочего дня</p>
				<p>Клиринг филиалов</p>
				<p>Интеграция с ЕГИСЗ, РЭМД и Честный ЗНАК</p>
			</div>
		);
	`;
	assert.deepEqual(
		scanUiAst("apps/web/src/components/billing/W18FiscalArmorWorkspace.tsx", clean).filter(
			(h) => h.rule === "rot067_editorial_slop_warn",
		),
		[],
	);
});

test("ROT-067 V6 editorial copy-slop warn catches new phrases without duplicating error rules", () => {
	const badV6 = `
		export const Bad = () => (
			<div>
				<p>Измените статус вручную в базе</p>
				<p>Данные отсутствуют</p>
				<p>Попробуйте повторить позже</p>
				<p>Ошибка сервера при сохранении счёта</p>
				<p>Кликните на зуб для выбора</p>
				<p>Тапните по карточке пациента</p>
			</div>
		);
	`;
	const hitsV6 = scanUiAst("apps/web/src/components/billing/Bad.tsx", badV6).filter((h) => h.rule === "rot067_editorial_slop_warn");
	assert.equal(hitsV6.length, 6, `Expected 6 V6 warn hits, got: ${JSON.stringify(hitsV6)}`);

	// Existing bureaucratic_chancery error must still fire (NOT downgraded to warn)
	const errHits = scanUiAst("apps/web/src/components/billing/Err.tsx", `<button>Кликните сюда</button>`);
	assert.ok(errHits.some((h) => h.rule === "bureaucratic_chancery" && h.severity === "error"));
	assert.equal(errHits.filter((h) => h.rule === "rot067_editorial_slop_warn").length, 0);

	// Logger / new Error must stay clean
	const cleanV6 = `
		export function f() {
			logger.warn("Ошибка сервера");
			throw new Error("Данные отсутствуют");
		}
	`;
	assert.deepEqual(scanUiAst("apps/web/src/components/billing/Clean.tsx", cleanV6), []);
});

test("Guard-Hardener V7: cyrillic_x_in_dimension catches 5х5/8х8/12х9/100х200 in nameRu/shortNameRu and spares ×, hyphenated ordinals, words, and dosage", () => {
	const bad = `
		export const PRESET = {
			nameRu: "КЛКТ сегмента 5х5 см",
			shortNameRu: "КЛКТ 8х8",
			label: "КЛКТ челюстно-лицевой области 12х9 см",
			description: "Крафт-пакет 100х200 мм",
		};
	`;
	const hits = scanUiAst("apps/web/src/components/radiology/Preset.ts", bad).filter(
		(h) => h.rule === "cyrillic_x_in_dimension",
	);
	assert.equal(hits.length, 4, `Expected 4 cyrillic_x_in_dimension hits, got ${JSON.stringify(hits)}`);

	const clean = `
		export const CLEAN = {
			nameRu: "КЛКТ сегмента 5×5 см",
			shortNameRu: "КЛКТ 8×8",
			label: "Крафт-пакет 100x200 мм",
			description: "В 2-х этапах, сухой 2 мм, по 1 х2 раза в день",
		};
	`;
	assert.deepEqual(
		scanUiAst("apps/web/src/components/radiology/Clean.ts", clean).filter(
			(h) => h.rule === "cyrillic_x_in_dimension",
		),
		[],
	);
});

test("Guard-Hardener V8: cyrillic_mkb_k & detox_e_audio_dev_jargon catch real UI hits and spare Latin K, STT dicts, and barcode scanners", () => {
	// 1. cyrillic_mkb_k (K00..K14)
	const badMkb = `
		export const DX = () => (
			<div>
				<span>К02.1 Кариес дентина</span>
				<p title="К08.1 Адентия">Диагноз</p>
				<p>К12.0 Стоматит</p>
			</div>
		);
	`;
	const mkbHits = scanUiAst("apps/web/src/components/settings/Dx.tsx", badMkb).filter((h) => h.rule === "cyrillic_mkb_k");
	assert.equal(mkbHits.length, 3, `Expected 3 cyrillic_mkb_k hits, got ${JSON.stringify(mkbHits)}`);

	const cleanMkb = `export const DX = () => <span>K02.1 K08.1 K12.0</span>;`;
	assert.deepEqual(scanUiAst("apps/web/src/components/settings/Dx.tsx", cleanMkb).filter((h) => h.rule === "cyrillic_mkb_k"), []);
	// STT dictionary exempt
	assert.deepEqual(
		scanUiAst("apps/api/src/speech/geminiBidi/dentalVocabulary.ts", `export const V = ["К02.1", "К04.0"];`).filter((h) => h.rule === "cyrillic_mkb_k"),
		[],
	);

	// 2. detox_e_audio_dev_jargon (Detox-E R1)
	const badAudio = `
		export const Audio = () => (
			<div>
				<span>ADSR</span>
				<span>0 ms задержки</span>
				<span>Готов к синтезу</span>
				<span>Синтез в памяти браузера</span>
				<span>Код GS1 DataMatrix</span>
			</div>
		);
	`;
	const audioHits = scanUiAst("apps/web/src/components/settings/hardware/audio/Audio.tsx", badAudio).filter(
		(h) => h.rule === "detox_e_audio_dev_jargon",
	);
	assert.equal(audioHits.length, 5, `Expected 5 detox_e_audio_dev_jargon hits, got ${JSON.stringify(audioHits)}`);

	// Negative: legitimate GS1 DataMatrix in barcode/marking scanner module stays clean
	assert.deepEqual(
		scanUiAst("apps/web/src/services/hardware/usbBarcodeScanner.ts", `export const L = { label: "GS1 DataMatrix" };`).filter(
			(h) => h.rule === "detox_e_audio_dev_jargon",
		),
		[],
	);
	// Negative: clean Detox-E replacement UI stays 0
	assert.deepEqual(
		scanUiAst("apps/web/src/components/settings/hardware/audio/AudioClean.tsx", `export const A = () => <span>Короткие звуки интерфейса · Готов</span>;`).filter(
			(h) => h.rule === "detox_e_audio_dev_jargon",
		),
		[],
	);

	// Guard-Hardener V9: cyrillic_mkb_k ceiling tightened to 0 and enforced even without --strict
	assert.equal(CYRILLIC_MKB_K_RATCHET_CEILING, 0);
	const tmpDir = mkdtempSync(join(tmpdir(), "dente-copy-slop-v9-"));
	try {
		const mkbFile = join(tmpDir, "mkb.tsx");
		writeFileSync(mkbFile, `export const M = () => <span>К02.1 Кариес</span>;\n`, "utf8");
		let mkbExit = 0;
		let mkbStderr = "";
		try {
			execFileSync(process.execPath, [linterPath, mkbFile], {
				encoding: "utf8",
				stdio: ["ignore", "pipe", "pipe"],
			});
		} catch (e) {
			mkbExit = e.status ?? 1;
			mkbStderr = String(e.stderr ?? "");
		}
		assert.equal(mkbExit, 1, "CLI must fail on cyrillic_mkb_k > 0 even without --strict");
		assert.match(mkbStderr, /cyrillic_mkb_k regression: 1 > 0/);
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}
});

test("Guard-Hardener V13: bureaucratic_tmc_ui flags UI ТМЦ as warn while sparing CSV/print exports and comments", () => {
	const badUi = `
		// Комментарий: ТМЦ не должен ловиться
		export const Bar = ({ n }: { n: number }) => (
			<div>
				<span>Категории ТМЦ:</span>
				<button title="Провести списание ТМЦ">Списать {n}</button>
			</div>
		);
	`;
	const hits = scanUiAst("apps/web/src/components/inventory/Bar.tsx", badUi).filter(
		(h) => h.rule === "bureaucratic_tmc_ui",
	);
	assert.equal(hits.length, 2, `Expected 2 bureaucratic_tmc_ui warn hits, got: ${JSON.stringify(hits)}`);
	assert.ok(hits.every((h) => h.severity === "warn"));

	assert.deepEqual(
		scanUiAst("apps/web/src/components/inventory/audit/warehouseAuditCsvExport.ts", `export const HEAD = ["Наименование ТМЦ"];`).filter(
			(h) => h.rule === "bureaucratic_tmc_ui",
		),
		[],
	);
	assert.deepEqual(
		scanUiAst("apps/web/src/components/inventory/warehouseInventoryPrintForms.ts", `export const HTML = { title: "Опись ТМЦ" };`).filter(
			(h) => h.rule === "bureaucratic_tmc_ui",
		),
		[],
	);
	assert.deepEqual(
		scanUiAst("apps/web/src/components/inventory/BarClean.tsx", `export const Bar = () => <span>Категории материалов:</span>;`).filter(
			(h) => h.rule === "bureaucratic_tmc_ui",
		),
		[],
	);
});

test("Guard-Hardener V19: VISIBLE_PROP_KEYS code/full catch Cyrillic MKB and ai_hardcoded_domain_count blocks hardcoded AI tool/domain counts with 0 FP", () => {
	// 1. code / full in VISIBLE_PROP_KEYS (mobileChairside/types.ts precedent)
	const badDx = `
		export const COMMON_DENTAL_DIAGNOSES = [
			{ code: "К02.1", title: "Кариес дентина", full: "К05.1 Хронический гингивит" },
		];
	`;
	const dxHits = scanUiAst("apps/web/src/components/visit/mobileChairside/types.ts", badDx).filter(
		(h) => h.rule === "cyrillic_mkb_k",
	);
	assert.equal(dxHits.length, 1, `Expected line hit for code+full Cyrillic MKB, got: ${JSON.stringify(dxHits)}`);

	const badDxSplitLines = `
		export const DX = {
			code: "К02.1",
			full: "К05.1 Хронический гингивит",
		};
	`;
	assert.equal(
		scanUiAst("apps/web/src/components/visit/mobileChairside/types.ts", badDxSplitLines).filter(
			(h) => h.rule === "cyrillic_mkb_k",
		).length,
		2,
	);
	assert.deepEqual(
		scanUiAst(
			"apps/web/src/components/visit/mobileChairside/types.ts",
			`export const DX = [{ code: "K02.1", title: "Кариес", full: "K02.1 Кариес дентина" }, { code: "INTERNAL_ERROR" }];`,
		),
		[],
	);
	assert.deepEqual(
		scanUiAst(
			"apps/api/src/speech/geminiBidi/dentalVocabulary.ts",
			`export const DX = [{ code: "К02.1", full: "К04.0" }];`,
		).filter((h) => h.rule === "cyrillic_mkb_k"),
		[],
	);

	// 2. ai_hardcoded_domain_count (Part 20) — catches createOpenAIToolDefinition, freezeToolDefinition, description, JSX
	const badMeta = `
		export const t = {
			description: "Поиск операций в 18 доменах CRM.",
			definition: createOpenAIToolDefinition("crm_discover", "Поиск операций по 18 доменам CRM."),
		};
	`;
	const metaHits = scanUiAst("apps/api/src/ai/dentalTools/crmCoreMetaTools.ts", badMeta).filter(
		(h) => h.rule === "ai_hardcoded_domain_count",
	);
	assert.equal(metaHits.length, 2, `Expected 2 ai_hardcoded_domain_count error hits, got: ${JSON.stringify(metaHits)}`);
	assert.ok(metaHits.every((h) => h.severity === "error"));

	const badFrozen = `
		const f = freezeToolDefinition("crm_discover", "Что: поиск в 18 доменах. Всего 134 инструмента.");
	`;
	assert.equal(
		scanUiAst("apps/api/src/ai/harness/discovery/frozenCoreContract.ts", badFrozen).filter(
			(h) => h.rule === "ai_hardcoded_domain_count",
		).length,
		1,
	);

	const badCopilotUi = `export const Hint = () => <p>Доступно 24 базовых веб-инструмента</p>;`;
	assert.equal(
		scanUiAst("apps/web/src/components/copilot/CopilotPanel.tsx", badCopilotUi).filter(
			(h) => h.rule === "ai_hardcoded_domain_count",
		).length,
		1,
	);

	// Negatives: comments/JSDoc, dynamic template literals, tests, eval suite, non-AI files, small runtime counts
	const cleanAi = `
		/** Реестр всех 18 доменов CRM и 26 инструментов. */
		// поиск в 18 доменах
		export function msg(tools: unknown[]) {
			logger.info("Загружено 18 доменов");
			return \`Поиск по доменам CRM. Доступно \${tools.length} инструментов. Не когда: 1–2 действия.\`;
		}
	`;
	assert.deepEqual(
		scanUiAst("apps/api/src/ai/harness/discovery/domainCatalog.ts", cleanAi).filter(
			(h) => h.rule === "ai_hardcoded_domain_count",
		),
		[],
	);
	assert.deepEqual(
		scanUiAst("apps/api/src/ai/eval/suiteA.ts", `export const Q = "в 18 доменах 134 инструмента";`),
		[],
	);
	assert.deepEqual(
		scanUiAst("apps/api/src/ai/dentalTools/__tests__/foo.test.ts", `export const Q = "в 18 доменах";`).filter(
			(h) => h.rule === "ai_hardcoded_domain_count",
		),
		[],
	);
	assert.deepEqual(
		scanUiAst("apps/web/src/components/settings/pricesTab/PricesCatalogTable.tsx", `export const P = () => <p>30 базовых услуг · 1 домен · 2 инструмента</p>;`).filter(
			(h) => h.rule === "ai_hardcoded_domain_count",
		),
		[],
	);
});

test("Guard-Hardener V24: explicit CLI paths fail-fast (Exit 2) on comma-joined or missing paths while allowing git-deleted tracked files", () => {
	const tmp = mkdtempSync(join(tmpdir(), "dente-copy-slop-v24-"));
	try {
		const git = (args) => execFileSync("git", args, { cwd: tmp, encoding: "utf8" });
		git(["init"]);
		git(["config", "user.email", "test@example.com"]);
		git(["config", "user.name", "DENTE Test"]);
		writeFileSync(join(tmp, "a.tsx"), `export const A = () => <p>Ждём вас завтра.</p>;\n`, "utf8");
		writeFileSync(join(tmp, "b.tsx"), `export const B = () => <p>Запись создана.</p>;\n`, "utf8");
		writeFileSync(join(tmp, "deleted.tsx"), `export const D = () => <p>Удалено.</p>;\n`, "utf8");
		writeFileSync(join(tmp, "ok,comma.tsx"), `export const C = () => <p>Готово.</p>;\n`, "utf8");
		git(["add", "."]);
		git(["commit", "-m", "init"]);
		rmSync(join(tmp, "deleted.tsx"));

		// Unit checks
		assert.equal(validateExplicitCopySlopPaths(["ok,comma.tsx"], { cwd: tmp, rootDir: tmp }).ok, true);
		const delCheck = validateExplicitCopySlopPaths(["deleted.tsx"], { cwd: tmp, rootDir: tmp });
		assert.equal(delCheck.ok, true);
		assert.deepEqual(delCheck.deleted, ["deleted.tsx"]);
		const badComma = validateExplicitCopySlopPaths(["a.tsx,b.tsx"], { cwd: tmp, rootDir: tmp });
		assert.equal(badComma.ok, false);
		assert.equal(badComma.missing[0].hasComma, true);

		// CLI: comma-joined -> Exit 2
		let commaStatus = 0;
		let commaStderr = "";
		try {
			execFileSync(process.execPath, [linterPath, "a.tsx,b.tsx"], { cwd: tmp, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
		} catch (e) {
			commaStatus = e.status ?? 1;
			commaStderr = e.stderr || "";
		}
		assert.equal(commaStatus, 2, `Expected exit 2 for comma-joined paths, got ${commaStatus}`);
		assert.match(commaStderr, /запятой/);
		assert.match(commaStderr, /пробел/);

		// CLI: missing file -> Exit 2
		let missingStatus = 0;
		try {
			execFileSync(process.execPath, [linterPath, "missing.tsx"], { cwd: tmp, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
		} catch (e) {
			missingStatus = e.status ?? 1;
		}
		assert.equal(missingStatus, 2, `Expected exit 2 for missing path, got ${missingStatus}`);

		// CLI: space-separated existing + deleted tracked -> Exit 0
		const okOut = execFileSync(process.execPath, [linterPath, "a.tsx", "b.tsx", "deleted.tsx"], { cwd: tmp, encoding: "utf8" });
		assert.match(okOut, /scanned=2 \| errors=0/);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
});

test("Guard-Hardener V25: scanBrandClassB & scanJsonCatalogBrands catch brands in JSON/PRESETS/commercialTitle while honoring documented CLASS_A_BRAND_ALLOWLIST and tests", () => {
	// 1. Positive: clinical JSON catalog (e.g. clinicalCatalog/*.json)
	const dirtyJson = JSON.stringify(
		[
			{
				id: 1,
				procedureName: "Герметизация фиссур материалом Clinpro Sealant",
				text: "Нанесение фотополимера Filtek Ultimate",
			},
		],
		null,
		2,
	);
	const jsonHits = scanJsonCatalogBrands(
		"apps/web/src/components/visit/clinicalCatalog/customProtocols.json",
		dirtyJson,
	);
	assert.equal(jsonHits.length, 2, `Expected 2 JSON catalog brand hits, got: ${JSON.stringify(jsonHits)}`);
	assert.equal(jsonHits[0].brand, "Clinpro");
	assert.equal(jsonHits[0].category, "json_catalog");
	assert.equal(jsonHits[1].brand, "Filtek");
	assert.equal(jsonHits[1].line, 5);
	const dispatchedJsonHits = scanBrandClassB(
		"apps/web/src/components/visit/clinicalCatalog/customProtocols.json",
		dirtyJson,
	);
	assert.equal(dispatchedJsonHits.length, 2, "scanBrandClassB must dispatch .json catalogs to scanJsonCatalogBrands");

	// 2. Positive: PRESETS array with label + items[].name + commercialTitle + summary
	const dirtyPresetTs = `
		export const RESTORATION_PRESETS = [
			{
				label: "Filtek",
				items: [{ name: "Filtek Ultimate" }],
				commercialTitle: "Реставрация с Estelite Asteria",
				summary: "Полировка головкой Enhance и Air-Flow",
			},
		];
	`;
	const presetHits = scanBrandClassB(
		"apps/web/src/components/catalog/pricelist/presets/customPresets.ts",
		dirtyPresetTs,
	);
	assert.ok(presetHits.some((h) => h.element === "{label}" && h.brand === "Filtek"));
	assert.ok(presetHits.some((h) => h.element === "{name}" && h.brand === "Filtek"));
	assert.ok(presetHits.some((h) => h.element === "{commercialTitle}" && h.brand === "Estelite"));
	assert.ok(presetHits.some((h) => h.element === "{summary}" && /Enhance|Air-Flow/i.test(h.brand)));
	assert.equal(presetHits.length, 4, `Expected 4 preset brand hits, got: ${JSON.stringify(presetHits)}`);

	// 3. Surgical carve-out in crmWarehouseLabSeederModule.ts: legacyName exempt, canonicalName caught!
	const seederSrc = `
		const LEGACY_INVENTORY_NAME_MAP = [
			{
				legacyName: "Шовный материал Vicryl 4-0 с иглой 16 мм",
				canonicalName: "Шовный материал рассасывающийся 4-0 с иглой 16 мм",
			},
			{
				legacyName: "Композит Filtek Z250",
				canonicalName: "Композит Filtek Ultimate",
			},
		];
	`;
	const seederHits = scanBrandClassB(
		"apps/api/src/services/demo/deepSeeder/sanpinModules/crmWarehouseLabSeederModule.ts",
		seederSrc,
	);
	assert.equal(seederHits.length, 1, `Only canonicalName must fire in LEGACY_INVENTORY_NAME_MAP, got: ${JSON.stringify(seederHits)}`);
	assert.equal(seederHits[0].element, "{canonicalName}");
	assert.equal(seederHits[0].brand, "Filtek");

	// 4. Negative: documented CLASS_A_BRAND_ALLOWLIST files, tests, i18n, package/tsconfig, _journal.json
	assert.ok(CLASS_A_BRAND_ALLOWLIST.every((e) => e.reason && e.reason.length >= 20));
	for (const exemptPath of [
		"apps/web/src/components/radiology/implantLibrary.ts",
		"apps/web/src/components/radiology/implantSafetyEngine.ts",
		"apps/web/src/components/implants/implantBrandTypes.ts",
		"apps/web/src/components/implants/implantCatalogData.ts",
		"apps/web/src/components/implants/implantTorqueSpecs.ts",
		"apps/web/src/components/radiology/implant/canonicalCatalog/canonicalSurgicalKits.ts",
		"apps/web/src/components/radiology/implant/canonicalCatalog/canonicalCatalogFixturesA.ts",
		"apps/api/src/routes/clinicalImplants/implantScrewSeeds.ts",
		"apps/api/src/routes/clinicalImplants/deductImplantScrew.ts",
		"apps/api/src/pricelist/analyzer/categoryClassifiers.ts",
		"apps/api/src/pricelist/analyzer/textNormalizers.ts",
		"apps/web/src/components/portal/patientCabinet/patientFriendlyBilling.ts",
		"apps/api/src/services/ai/pricelistIngest/matcherModules/registry/hygieneRegistry.ts",
		"packages/shared/src/ai/dentalSpeechPostProcessor.ts",
		"packages/shared/src/ai/dentalStylesAndPhonetics.ts",
		"apps/api/src/ai/grammar/anesthesiaAndProceduresParser.ts",
		"apps/api/src/speech/dentalPrompt.ts",
		"packages/shared/src/schemas/dentalSpeechPhrasesSchemas.ts",
		"apps/api/src/services/sterilization/autoclaveLogParser.ts",
		"apps/web/src/components/visit/__tests__/custom.test.ts",
		"apps/web/src/components/visit/foo.spec.tsx",
	]) {
		assert.ok(findClassABrandAllowlistEntry(exemptPath), `Must be allowlisted Class A: ${exemptPath}`);
		assert.deepEqual(scanBrandClassB(exemptPath, dirtyPresetTs), [], `Expected 0 hits for Class A file: ${exemptPath}`);
	}
	for (const skippedJson of [
		"apps/web/src/i18n/ru.json",
		"apps/web/src/package.json",
		"apps/web/src/tsconfig.json",
		"apps/web/src/__tests__/fixture.json",
		"apps/api/src/db/meta/_journal.json",
	]) {
		assert.equal(isJsonCatalogScanTarget(skippedJson), false, `Must skip non-catalog JSON: ${skippedJson}`);
		assert.deepEqual(scanJsonCatalogBrands(skippedJson, dirtyJson), []);
	}

	// 5. Negative: brand-neutral Russian copy, matchers (.includes/.replace), and comments produce 0 FP
	const cleanTs = `
		// Filtek, Clinpro, Straumann in comment ignored
		export function normalize(s: string) {
			if (s.includes("Filtek")) return s.replace(/Clinpro/gi, "герметик");
			return { label: "Нанокомпозит", commercialTitle: "Герметизация фиссур", summary: "Воздушно-абразивная чистка" };
		}
	`;
	assert.deepEqual(scanBrandClassB("apps/web/src/components/catalog/clean.ts", cleanTs), []);
});

test("Guard-Hardener V26: ZrO2/ZrO₂ formula exempt in check-copy-slop, PRESETS/DEFAULT_ITEMS arrays caught (tags exempt), and confirmed #3 Class A allowlist", () => {
	// A. Chemical formula ZrO2 / ZrO₂ is NOT a commercial brand in brand_class_b_leak, while real brands still fire!
	const zroTemplate = `
		export const MEDPLAN_TEMPLATE = \`<td>Безметалловая коронка из диоксида циркония (ZrO2) и ZrO₂</td>\`;
	`;
	assert.deepEqual(
		scanBrandClassB("packages/shared/src/documents/templates/generalContracts/templateGenerators.ts", zroTemplate),
		[],
		"ZrO2/ZrO₂ chemical formula must not trigger brand_class_b_leak",
	);
	const realBrands = `
		export const BAD_BRAND_PRESETS = [
			"Prettau",
			"E.max",
			"Straumann",
			"Nobel Biocare",
			"Filtek",
			"Bio-Oss",
		];
	`;
	const brandHits = scanBrandClassB("apps/web/src/components/catalog/badBrands.ts", realBrands);
	const hitNames = new Set(brandHits.map((h) => h.brand.toLowerCase()));
	for (const expected of ["prettau", "e.max", "straumann", "nobel biocare", "filtek", "bio-oss"]) {
		assert.ok(hitNames.has(expected), `Must STILL catch real brand "${expected}", got: ${JSON.stringify([...hitNames])}`);
	}

	// B. BRAND_CLASS_B_PRESET_DECL_RE catches unnamed-prop arrays (PRESETS, DEFAULT_ITEMS) and spares tags: ["filtek"]
	const bareArrays = `
		export const PRESETS = ["Filtek"];
		export const DEFAULT_ITEMS = ["Bio-Oss"];
	`;
	const bareHits = scanBrandClassB("apps/web/src/components/catalog/bareArrays.ts", bareArrays);
	assert.equal(bareHits.length, 2, `Expected 2 bare array hits (PRESETS + DEFAULT_ITEMS), got: ${JSON.stringify(bareHits)}`);
	assert.ok(bareHits.some((h) => h.element === "PRESET" && h.brand === "Filtek"));
	assert.ok(bareHits.some((h) => h.element === "PRESET" && h.brand === "Bio-Oss"));

	const tagExempt = `
		export const PRESETS = [
			{ id: "p1", label: "Композитная реставрация", tags: ["filtek", "bio-oss"] },
		];
		export const searchItem = { tags: ["filtek"] };
	`;
	assert.deepEqual(
		scanBrandClassB("apps/web/src/components/catalog/searchTags.ts", tagExempt),
		[],
		"Search tags arrays must not trigger brand_class_b_leak even inside PRESETS",
	);

	// 3. Confirmed #3 Class A triage allowlist entries (with non-allowlisted sibling check)
	for (const classAPath of [
		"packages/shared/src/mdlp/catalog.ts",
		"packages/shared/src/fiscal/markingValidation.ts",
		"apps/web/src/components/implants/implantTiBaseCatalog.ts",
		"packages/shared/src/clinical/materials/therapyMaterialsData.ts",
		"packages/shared/src/clinical/materials/implantAndBoneMaterialsData.ts",
		"apps/web/src/components/implants/implantQuickPresets.ts",
		"packages/shared/src/clinical/stenographer/clinicalVoiceSpeechFormatter.ts",
	]) {
		assert.ok(findClassABrandAllowlistEntry(classAPath), `Confirmed #3 file must be Class A allowlisted: ${classAPath}`);
		assert.deepEqual(scanBrandClassB(classAPath, bareArrays), [], `Expected 0 brand_class_b_leak hits for ${classAPath}`);
	}
	assert.equal(
		findClassABrandAllowlistEntry("packages/shared/src/clinical/materials/unknownPresets.ts"),
		null,
		"Must allowlist only triaged files in clinical/materials/, not arbitrary new files",
	);
});

test("Guard-Hardener V27: tradeNames allergen synonyms exempt (visible fields caught) and triaged endo/surgery market catalogs allowlisted", () => {
	// 1. Non-visible tradeNames array in somaticCatalog is exempt; visible tradeNamesHint & label inside CATALOG MUST still fire!
	const allergenCatalogSrc = `
		export const DENTAL_ALLERGEN_CATALOG = [
			{
				id: "articaine",
				name: "Артикаин",
				tradeNames: ["Ультракаин", "Септанест", "Убистезин", "Скандонест"],
				tradeNamesHint: "4% растворы артикаина с эпинефрином",
				keywords: ["артикаин", "ультракаин"],
			},
		];
	`;
	assert.deepEqual(
		scanBrandClassB("packages/shared/src/clinical/somaticCatalog.ts", allergenCatalogSrc),
		[],
		"Non-visible tradeNames allergen synonym array must not trigger brand_class_b_leak",
	);

	const visibleAllergenLeak = `
		export const DENTAL_ALLERGEN_CATALOG = [
			{
				id: "articaine",
				name: "Артикаин",
				tradeNames: ["Ультракаин"],
				tradeNamesHint: "Ультракаин Д-С форте",
				label: "Скандонест",
			},
		];
	`;
	const leakHits = scanBrandClassB("packages/shared/src/clinical/somaticCatalog.ts", visibleAllergenLeak);
	assert.equal(leakHits.length, 2, `Visible tradeNamesHint and label must still fire, got: ${JSON.stringify(leakHits)}`);
	assert.ok(leakHits.some((h) => h.brand === "Ультракаин" && h.element === "PRESET"));
	assert.ok(leakHits.some((h) => h.brand === "Скандонест" && h.element === "{label}"));

	// 2. Exactly 2 triaged market catalog files added to Class A allowlist (no wildcard clinical/materials/**)
	const marketSample = `export const REG = [{ nameRu: "AH Plus", descriptionRu: "Vicryl Prolene Damon Q2 Invisalign" }];`;
	for (const allowedPath of [
		"packages/shared/src/clinical/materials/endoAndOrthoMaterialsData.ts",
		"packages/shared/src/clinical/materials/surgerySutureAndHemostaticsData.ts",
	]) {
		assert.ok(findClassABrandAllowlistEntry(allowedPath), `V27 triaged catalog must be allowlisted: ${allowedPath}`);
		assert.deepEqual(scanBrandClassB(allowedPath, marketSample), []);
	}
	assert.equal(
		findClassABrandAllowlistEntry("packages/shared/src/clinical/materials/newVendorPresets.ts"),
		null,
		"Sibling file outside exact allowlist must NOT be exempted",
	);
	assert.equal(
		scanBrandClassB("packages/shared/src/clinical/materials/newVendorPresets.ts", marketSample).length >= 1,
		true,
		"Unlisted sibling market file must still trigger brand_class_b_leak",
	);
});

test("Guard-Hardener V28: clinical/portal visible props catch Class B brands while sparing INN text and .includes() matchers", () => {
	const leakySafetyAndPortal = `
		export const SAFETY_AND_PORTAL = {
			recommendedAnesthesiaNotes: "Скандонест 3% без адреналина.",
			materialsRu: "Estelite Asteria, Filtek Ultimate",
			procedureTitle: "Контрольный осмотр имплантата Straumann в обл. 36",
			humanTitleRu: "Комплексная гигиена (УЗ + Air-Flow)",
			educationRu: "Стажировка Straumann / Osstem",
			specialtyRu: "Гигиенист (AirFlow)",
			nextAppointmentTitleRu: "Профгигиена и AirFlow",
			doctorNotes: "Установлен имплантат Straumann BLT",
			procedureNameRu: "Чистка AirFlow порошком глицина",
			recommendedAction: "Ультракаин Д-С 1:200 000",
			clinicalStateRu: "Световая пломба Estelite",
		};
	`;
	const hits = scanBrandClassB("apps/web/src/components/portal/samplePortal.ts", leakySafetyAndPortal);
	assert.equal(hits.length, 11, `Expected all 11 V28 clinical/portal props to be caught, got ${hits.length}: ${JSON.stringify(hits)}`);
	for (const expectedProp of [
		"{recommendedAnesthesiaNotes}",
		"{materialsRu}",
		"{procedureTitle}",
		"{humanTitleRu}",
		"{educationRu}",
		"{specialtyRu}",
		"{nextAppointmentTitleRu}",
		"{doctorNotes}",
		"{procedureNameRu}",
		"{recommendedAction}",
		"{clinicalStateRu}",
	]) {
		assert.ok(hits.some((h) => h.element === expectedProp), `Missing V28 hit for ${expectedProp}`);
	}

	const cleanInnAndMatchers = `
		// Скандонест, Ультракаин, Straumann in comment ignored
		export function checkSafety(raw: string) {
			const lower = raw.toLowerCase();
			if (lower.includes("ультракаин") || lower.includes("air-flow") || lower.includes("straumann")) {
				return {
					recommendedAnesthesiaNotes: "Мепивакаин 3% без адреналина или артикаин 4% с адреналином 1:200 000.",
					materialsRu: "Светоотверждаемые нанокомпозиты",
					procedureTitle: "Контрольный осмотр имплантата в области 36 зуба",
					humanTitleRu: "Комплексная гигиена (ультразвук и воздушно-абразивная чистка)",
					educationRu: "Стажировка по дентальной имплантации",
					specialtyRu: "Стоматолог-гигиенист",
					nextAppointmentTitleRu: "Профгигиена и воздушно-абразивная чистка",
					doctorNotes: "Установлен дентальный имплантат",
					procedureNameRu: "Воздушно-абразивная чистка порошком глицина",
					recommendedAction: "Артикаин 4% с эпинефрином 1:200 000 или мепивакаин 3%.",
					clinicalStateRu: "Светоотверждаемая композитная пломба",
				};
			}
			return null;
		}
	`;
	assert.deepEqual(
		scanBrandClassB("apps/web/src/components/portal/cleanPortal.ts", cleanInnAndMatchers),
		[],
		"Brand-neutral INN copy, comments, and .includes() input matchers must have 0 FP",
	);
});

test("Guard-Hardener V29: Latin Septanest caught in Class B visible copy/presets while sparing IDs, enum keys, matchers, and Class A allowlist", () => {
	// Positive: Latin Septanest in visible JSX, label, prompt, and PRESET array
	const leakySeptanest = `
		export const ANES_PRESETS = [
			{
				label: "Septanest 1:100 000",
				prompt: "Инфильтрационная анестезия septanest 1.7 мл",
			},
			"Septanest",
		];
		export const Badge = () => <span>Раствор Septanest</span>;
	`;
	const hits = scanBrandClassB("apps/web/src/components/anesthesia/samplePresets.tsx", leakySeptanest);
	assert.equal(hits.length, 4, `Expected 4 Latin Septanest Class B hits, got ${hits.length}: ${JSON.stringify(hits)}`);
	assert.ok(hits.every((h) => /^septanest$/i.test(h.brand)));

	// Negative: non-visible IDs, snake_case keys, TS union types, .includes() matchers, tradeNames, comments
	const cleanIdsAndMatchers = `
		// Septanest comment ignored
		export type AnestheticId = "septanest_100k" | "septanest_1_100000" | "septanest_100";
		export const ANESTHETIC_CATALOG = [
			{
				id: "septanest_depth",
				key: "septanest_100k",
				drug: "septanest_1_100000",
				label: "Глубокая местная анестезия",
				tradeNames: ["Septanest"],
			},
			{
				id: "art_septanest_ubistesin_carpule",
				nameRu: "Карпула анестетика (Артикаин 4% 1.7 мл)",
			},
		];
		export function isStrict(id: string) {
			return id.includes("septanest");
		}
	`;
	assert.deepEqual(
		scanBrandClassB("apps/web/src/components/settings/cleanAnesthetics.ts", cleanIdsAndMatchers),
		[],
		"IDs, snake_case keys, union types, tradeNames, comments, and .includes() must have 0 FP for Latin Septanest",
	);

	// Negative: documented Class A allowlisted files stay exempt
	for (const classAPath of [
		"apps/api/src/ai/grammar/anesthesiaAndProceduresParser.ts",
		"apps/api/src/pricelist/analyzer/categoryClassifiers.ts",
		"apps/web/src/services/voice/dentalGrammar/constants/anestheticConfigs.ts",
		"packages/shared/src/clinical/stenographer/clinicalVoiceSpeechFormatter.ts",
		"packages/shared/src/mdlp/catalog.ts",
	]) {
		assert.ok(findClassABrandAllowlistEntry(classAPath), `Class A must cover ${classAPath}`);
		assert.deepEqual(scanBrandClassB(classAPath, leakySeptanest), []);
	}
});
