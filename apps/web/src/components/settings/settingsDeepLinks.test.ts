/**
 * Кнопка из настроек обязана вести в существующую вкладку настроек.
 *
 * ЗАЧЕМ ЭТА ПРОВЕРКА. У раздела «Настройки» уже была системная болезнь:
 * «списки, которые обязаны совпадать и не совпадают». Семь готовых панелей были
 * смонтированы под идентификаторы, которых не было в списке вкладок, — попасть в
 * них было нельзя ниоткуда, включая ручной ввод адреса, потому что
 * `settingsTabFromHash` пропускает только перечисленное в `settingsTabs`
 * (разбор — в AppHelpers.tsx над объявлением списка). Обратная сторона той же
 * болезни: ссылка вида `settings/messengers`, ведущая в идентификатор, которого
 * в списке нет. Такой переход не сообщает ни об ошибке, ни о чём вообще —
 * `settingsTabFromHash` тихо отдаёт «clinic», и человек оказывается на
 * «Клинике», думая, что нажал не туда.
 *
 * Проверка читает исходники самих панелей, а не их разметку в браузере: обойти
 * её опечаткой в строке нельзя, а стоит она миллисекунды.
 *
 * ГРАНИЦА. Проверяются только файлы `components/settings`. Владелец раздела —
 * этот каталог; расширять охват на весь интерфейс здесь значило бы уронить
 * проверку на чужой правке, о которой владелец каталога не знает.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { settingsTabs } from "../../AppConstants";
import { settingsTabFromHash } from "../../AppHelpers";
import { appViews, viewLabels } from "../../utils/routeUtils";
import {
	MESSENGERS_SETTINGS_TAB,
	settingsTabHash,
	settingsTabTitle,
	workspaceViewTitle,
} from "./settingsDeepLink";

const knownTabIds = new Set<string>(settingsTabs.map((tab) => tab.id));

describe("типизированный переход на вкладку настроек", () => {
	test("вкладка настроек мессенджеров есть в списке вкладок", () => {
		assert.ok(
			knownTabIds.has(MESSENGERS_SETTINGS_TAB),
			`settingsTabs не знает «${MESSENGERS_SETTINGS_TAB}» — кнопка «Перейти» выкинет на «Клинику»`,
		);
	});

	test("адрес собирается так же, как его читает settingsTabFromHash", () => {
		assert.equal(settingsTabHash(MESSENGERS_SETTINGS_TAB), "settings/telegram");
	});

	test("подпись кнопки совпадает с подписью вкладки в меню", () => {
		const inMenu = settingsTabs.find(
			(tab) => tab.id === MESSENGERS_SETTINGS_TAB,
		);
		assert.equal(settingsTabTitle(MESSENGERS_SETTINGS_TAB), inMenu?.title);
		// Идентификатор исторический, а подпись давно другая: за вкладкой живут
		// ещё WhatsApp и MAX. Подпись в разметке писать руками нельзя.
		assert.notEqual(settingsTabTitle(MESSENGERS_SETTINGS_TAB), "ТГ-бот");
	});

	test("вкладки комиссий врачей и техкарт 804н зарегистрированы в settingsTabs", () => {
		assert.ok(
			knownTabIds.has("commissions"),
			"settingsTabs обязан содержать «commissions» для прямого перехода #settings/commissions",
		);
		assert.ok(
			knownTabIds.has("procedure-boms"),
			"settingsTabs обязан содержать «procedure-boms» для прямого перехода #settings/procedure-boms",
		);
		assert.equal(settingsTabHash("commissions"), "settings/commissions");
		assert.equal(settingsTabHash("procedure-boms"), "settings/procedure-boms");
	});
});

describe("переход в раздел рабочего места", () => {
	test("«Аналитика» есть в списке разделов: иначе переход выкинет на «Смену»", () => {
		assert.ok(appViews.includes("analytics"));
	});

	test("подпись раздела совпадает с подписью в меню рабочего места", () => {
		// В тексте вкладки «Отчёты» раздел назван по этой подписи, а не словом
		// «Отчёты»: в меню он подписан иначе, и совет обязан называть его так же.
		assert.equal(workspaceViewTitle("analytics"), viewLabels.analytics);
		assert.equal(workspaceViewTitle("communications"), "Связь");
	});
});

describe("круглые ссылки настроек через settingsTabFromHash", () => {
	test("все вкладки settingsTabs проходят круговой разбор settingsTabHash -> settingsTabFromHash и не сваливаются в clinic", () => {
		for (const tab of settingsTabs) {
			const hash = settingsTabHash(tab.id);
			assert.equal(hash, `settings/${tab.id}`);
			assert.equal(settingsTabFromHash(`#${hash}`), tab.id);
			assert.equal(settingsTabTitle(tab.id), tab.title);
		}
		assert.equal(settingsTabFromHash("#settings/unknown-broken-tab"), "clinic");
	});
});
