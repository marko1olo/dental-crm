import assert from "node:assert/strict";
import test from "node:test";
import {
	inspectOnboardingWizardHandlers,
	namesConsumedByApp,
	producedNames,
} from "./utils/appLogicAstInspector";

/**
 * Страж: обработчик, которого нет в объекте общей логики, — это мёртвая кнопка.
 *
 * Множество имён, которые App.tsx достаёт из appLogicValue,
 * сверяется с множеством имён, которые её объект РЕАЛЬНО отдаёт.
 * Разбор AST вынесен в apps/web/src/tests/utils/appLogicAstInspector.ts (Мандаты 8b, 8zi).
 */

/**
 * Мёртвые имена, известные на день постановки стража, с причиной по каждому.
 * Ранее найденные 11 мёртвых имён были полностью устранены в ходе декомпозиции
 * App.tsx и доменных хуков (Мандаты 8b, 8zi). Вычеркивать по мере починки;
 * добавлять — только вместе с причиной.
 */
const DANGLING_BACKLOG: ReadonlyArray<{
	readonly name: string;
	readonly reason: string;
}> = [];

test("общая логика отдаёт каждое имя, которое достаёт App.tsx", () => {
	const consumed = namesConsumedByApp();
	const produced = producedNames();
	assert.ok(
		consumed.size >= 20,
		`Деструктуризация appLogicValue выродилась: имён ${consumed.size}`,
	);
	assert.ok(
		produced.size > 500,
		`Набор отдаваемых имён выродился: имён ${produced.size}`,
	);

	const dangling = [...consumed].filter((name) => !produced.has(name)).sort();
	const expected = DANGLING_BACKLOG.map((entry) => entry.name).sort();
	assert.deepEqual(
		dangling,
		expected,
		`Мёртвые имена в деструктуризации appLogicValue разошлись со списком долга.\n` +
			`Сейчас в дереве: ${dangling.join(", ") || "(нет)"}\n` +
			`В списке долга:  ${expected.join(", ") || "(нет)"}\n` +
			`Новое имя = кнопка, которая упадёт TypeError при нажатии. Починенное имя вычеркните из DANGLING_BACKLOG.`,
	);
	for (const entry of DANGLING_BACKLOG) {
		assert.ok(
			entry.reason.trim().length > 40,
			`Запись долга ${entry.name} без внятной причины`,
		);
	}
});

test("мастер первого запуска не зовёт ни одного мёртвого имени", () => {
	const consumed = namesConsumedByApp();
	const produced = producedNames();
	const dangling = [...consumed].filter((name) => !produced.has(name));
	const requiredHandlers = [
		"continueOnboardingInDraftMode",
		"moveOnboardingTo",
		"addStaffMember",
		"addChair",
	] as const;

	const inspection = inspectOnboardingWizardHandlers(dangling, requiredHandlers);
	assert.deepEqual(
		inspection.danglingHits,
		[],
		"Первичная настройка — единственный экран, который новая клиника видит раньше всех остальных. " +
			"Мёртвое имя здесь запирает её на первом экране:\n" +
			inspection.danglingHits.join("\n"),
	);

	for (const handler of requiredHandlers) {
		assert.equal(
			produced.has(handler),
			true,
			`Мастер первого запуска опирается на ${handler}, а общая логика его больше не отдаёт`,
		);
	}
	assert.deepEqual(
		inspection.missingRequiredHandlers,
		[],
		"Критические обработчики должны реально вызываться внутри OnboardingWizardModal",
	);
});
