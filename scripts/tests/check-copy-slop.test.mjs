#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { scanMarkdown, scanUiAst } from "../check-copy-slop.mjs";

const linterPath = resolve(import.meta.dirname, "..", "check-copy-slop.mjs");

test("scanUiAst catches ALL 11 slop rules across JSX, attrs, ternaries, template literals, and toasts", () => {
	const src = `
		export function BadPanel({ ok, amount, item }: { ok: boolean; amount: number; item: string }) {
			const onSave = () => {
				toast.error(\`failed to fetch \${item}\`);
				showToast("Итого к оплате: NaN ₽");
			};
			return (
				<div>
					<button title={ok ? "Осуществить запись" : "Нет"} actionLabel={ok ? "Ок" : "Отмена"}>Конечно! Рад помочь</button>
					<p>Уважаемый клиент! Заказ был выполнен. ФФД 1.2</p>
					<p>Вы уверены, что хотите удалить?</p>
					<p>{\`Необходимо провести осмотр \${item}\`}</p>
					<label>Не отправлять напоминания без согласия пациента</label>
					<p>Данный материал следует отметить как уникальный решение</p>
					<p>Высококвалифицированные специалисты</p>
					<span>Ничего не найдено</span>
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
		"verbal_noun_chain",
		"double_negation_toggle",
		"demon_word_and_filler",
		"weak_button_or_empty_state",
		"empty_superlative_or_cliche",
	]) {
		assert.ok(rules.has(expected), `missing expected rule: ${expected} (got: ${[...rules].join(", ")})`);
	}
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
		scanUiAst("scripts/some-lint.mjs", `toast.error("ФФД 1.2 failed to fetch");`).length,
		0,
		"must skip UI-scope rules in scripts/",
	);
	assert.equal(
		scanUiAst("apps/api/src/ai/harness/systemPromptBuilder.ts", `return { text: "Уважаемый клиент! Запрещено" };`).length,
		0,
		"must exempt hostile_patient_tone inside systemPromptBuilder meta-rules",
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

test("CLI enforces exit code 1 on bad file and exit code 0 on clean file", () => {
	const dir = mkdtempSync(join(tmpdir(), "dente-copy-slop-"));
	try {
		const badFile = join(dir, "bad.tsx");
		const cleanFile = join(dir, "clean.tsx");
		writeFileSync(badFile, `export const A = () => <p>Уважаемый клиент! ФФД 1.2</p>;\n`, "utf8");
		writeFileSync(cleanFile, `export const B = () => <p>Ждём вас завтра в 14:30. Имплантат под ключ.</p>;\n`, "utf8");

		let badExit = 0;
		try {
			execFileSync(process.execPath, [linterPath, badFile], { encoding: "utf8" });
		} catch (e) {
			badExit = e.status ?? 1;
		}
		assert.equal(badExit, 1, "CLI must exit 1 on bad file");

		const cleanOut = execFileSync(process.execPath, [linterPath, cleanFile], { encoding: "utf8" });
		assert.match(cleanOut, /errors=0/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
