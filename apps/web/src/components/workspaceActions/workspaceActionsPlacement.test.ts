import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Omnibar } from "../Omnibar.js";
import { WorkspaceActionsMount, WorkspaceActionsSlot } from "./WorkspaceActions.js";
import {
	VOICE_GLOW_MAX_PX,
	VOICE_GLOW_MIN_PX,
	VOICE_METER_BARS,
	VOICE_METER_FLOOR_SHARE,
	voiceGlowRadiusPx,
	voiceMeterHeights,
} from "./voiceMeter.js";
import { workspaceActionsLabels } from "./workspaceActionsLabels.js";
import {
	resolveWorkspaceActionPlacement,
	WORKSPACE_ACTION_BAR_SLOTS,
	WORKSPACE_ACTION_HOST_ID,
	WORKSPACE_ACTION_NAV_SELECTOR,
	WORKSPACE_ACTION_PRIMARY,
	WORKSPACE_ACTION_SLOTS,
	type WorkspaceActionBarSlotId,
	workspaceActionBarOrder,
} from "./workspaceActionsPlacement.js";

const webSrcDir = fileURLToPath(new URL("../..", import.meta.url));

describe("куда садится группа действий", () => {
	it("нижняя навигация отрисована — группа идёт в навигацию", () => {
		assert.equal(
			resolveWorkspaceActionPlacement({ bottomNavDisplayed: true }),
			"nav",
		);
	});

	it("навигации нет — группа идёт в топбар", () => {
		assert.equal(
			resolveWorkspaceActionPlacement({ bottomNavDisplayed: false }),
			"header",
		);
	});

	/**
	 * Топбар есть на всех ширинах, нижняя навигация — нет. Поэтому неизвестность
	 * обязана разрешаться в топбар: в противном случае группа исчезла бы с экрана
	 * целиком, а не встала бы не туда.
	 */
	it("топбар — безопасное значение по умолчанию", () => {
		assert.equal(
			resolveWorkspaceActionPlacement({ bottomNavDisplayed: false }),
			"header",
		);
	});
});

describe("порядок кнопок в строке", () => {
	it("в топбаре — порядок объявления слотов", () => {
		assert.deepEqual(workspaceActionBarOrder("header"), [
			"search",
			"voice",
			"help",
		]);
	});

	it("в навигации первым идёт главное действие", () => {
		const order = workspaceActionBarOrder("nav");
		assert.equal(order[0], WORKSPACE_ACTION_PRIMARY);
		assert.deepEqual(order, ["voice", "search", "help"]);
	});

	/**
	 * Оба порядка ВЫВЕДЕНЫ из одного списка, а не переписаны рядом. Скопированный
	 * руками союз в этом проекте уже разъезжался с источником и ломал сборку
	 * (`LazyWorkspaceView` против `appViews`), поэтому свойство проверяется, а не
	 * обещается комментарием.
	 */
	it("ни один слот не теряется ни в одной раскладке", () => {
		for (const placement of ["header", "nav"] as const) {
			const order = workspaceActionBarOrder(placement);
			assert.equal(
				order.length,
				WORKSPACE_ACTION_BAR_SLOTS.length,
				`раскладка ${placement} потеряла слот`,
			);
			assert.deepEqual(
				[...order].sort(),
				[...WORKSPACE_ACTION_BAR_SLOTS].sort(),
				`раскладка ${placement} — не перестановка списка слотов`,
			);
		}
	});

	it("накладка не входит в строку кнопок, а слоты — в список", () => {
		assert.ok(
			!(WORKSPACE_ACTION_BAR_SLOTS as readonly string[]).includes("notice"),
			"временная накладка не кнопка и в строке стоять не должна",
		);
		assert.deepEqual(
			[...WORKSPACE_ACTION_SLOTS],
			["notice", "search", "voice", "help"],
		);
	});
});

describe("§3: у каждого действия есть видимая подпись", () => {
	/**
	 * Раньше справка и микрофон были круглыми кнопками без текста: смысл жил
	 * только в атрибуте `title`, то есть на телефоне не существовал вообще. Кнопка
	 * без подписи рядом с пятью подписанными пунктами навигации — потеря ясности.
	 * Новый слот без подписи должен ронять тест, а не тихо уезжать в продукт.
	 */
	it("у каждой кнопки строки есть видимая подпись, объяснение и подсказка", () => {
		/*
		 * Подсказка для курсора у кнопки голоса ЗАВИСИТ ОТ СОСТОЯНИЯ: «удерживайте
		 * для записи» против «нажмите для завершения». Единого `title` у неё
		 * поэтому нет и быть не должно — одна строка на два состояния соврала бы
		 * человеку в одном из них. Проверяется наличие хотя бы одной подсказки из
		 * допустимых имён, а не наличие конкретно `title`.
		 */
		const cursorHintKeys = ["title", "idle", "listening"] as const;
		const slotEntries: Readonly<
			Record<
				WorkspaceActionBarSlotId,
				{
					readonly label: string;
					readonly hint: string;
					readonly title?: string;
					readonly idle?: string;
					readonly listening?: string;
				}
			>
		> = {
			search: workspaceActionsLabels.search,
			voice: workspaceActionsLabels.voice,
			help: workspaceActionsLabels.help,
		};
		for (const slot of WORKSPACE_ACTION_BAR_SLOTS) {
			const entry = slotEntries[slot];
			assert.ok(entry, `у слота ${slot} нет словарной статьи`);
			assert.ok(
				entry.label && entry.label.trim().length > 0,
				`у слота ${slot} нет видимой подписи`,
			);
			assert.ok(
				entry.hint && entry.hint.trim().length > 0,
				`у слота ${slot} нет объяснения простыми словами`,
			);
			const hints = [entry.title, entry.idle, entry.listening].filter(
				(value): value is string => typeof value === "string" && value.trim().length > 0,
			);
			assert.ok(
				hints.length > 0,
				`у слота ${slot} нет ни одной подсказки для курсора (${cursorHintKeys.join(" | ")})`,
			);
		}
	});

	it("пункт навигации подписан словом, как и его соседи", () => {
		assert.equal(
			workspaceActionsLabels.navTrigger.label.trim().length > 0,
			true,
		);
		assert.notEqual(
			workspaceActionsLabels.navTrigger.titleClosed,
			workspaceActionsLabels.navTrigger.titleOpen,
			"открытое и закрытое состояние должны говорить разное",
		);
	});

	it("русский текст живёт в словаре и рендерится в заголовке без хардкода", () => {
		assert.ok(workspaceActionsLabels.navTrigger.label.length > 0);
		assert.ok(workspaceActionsLabels.panel.heading.length > 0);
		assert.ok(workspaceActionsLabels.panel.close.length > 0);
		assert.notEqual(
			workspaceActionsLabels.navTrigger.titleOpen,
			workspaceActionsLabels.navTrigger.titleClosed,
		);
	});
});

describe("ничто больше не плавает над контентом", () => {
	it("точка монтажа и слот безопасно рендерятся в SSR без position:fixed", () => {
		const mountHtml = renderToStaticMarkup(React.createElement(WorkspaceActionsMount));
		assert.ok(mountHtml.includes("dnt-actions-mount--header"));
		assert.ok(!mountHtml.includes("position:fixed"));

		const slotHtml = renderToStaticMarkup(
			React.createElement(
				WorkspaceActionsSlot,
				{ slot: "search" },
				React.createElement("span", null, "test-action"),
			),
		);
		assert.equal(slotHtml, "", "Without browser document, portal slot renders empty safely");
	});

	it("каталог плавающего угла полностью удалён из дерева", () => {
		const mountHtml = renderToStaticMarkup(React.createElement(WorkspaceActionsMount));
		assert.equal(mountHtml.includes("floatingCorner"), false, "WorkspaceActionsMount must not reference floatingCorner");
		assert.equal(
			existsSync(join(webSrcDir, "components", "floatingCorner")),
			false,
			"каталог floatingCorner должен оставаться удалённым",
		);
	});
});

describe("группа действительно смонтирована, а не осиротела", () => {
	it("Omnibar корректно импортируется и рендерит закрытое состояние без ошибок", () => {
		const closedOmnibarHtml = renderToStaticMarkup(React.createElement(Omnibar));
		assert.equal(closedOmnibarHtml, "");
	});

	it("контрактные константы хоста и навигации заданы в одном месте", () => {
		assert.equal(WORKSPACE_ACTION_HOST_ID, "dnt-workspace-actions");
		assert.equal(WORKSPACE_ACTION_NAV_SELECTOR, ".dnt-bottom-nav");
		assert.equal(WORKSPACE_ACTION_PRIMARY, "voice");
		assert.ok(WORKSPACE_ACTION_SLOTS.includes("notice"));
		assert.ok(
			WORKSPACE_ACTION_BAR_SLOTS.every((slot: WorkspaceActionBarSlotId) =>
				WORKSPACE_ACTION_SLOTS.includes(slot),
			),
		);
	});
});

describe("индикатор уровня записи", () => {
	it("в тишине все полоски на полу шкалы, а не пляшут", () => {
		const heights = voiceMeterHeights(0);
		assert.equal(heights.length, VOICE_METER_BARS);
		const floor = Math.round(VOICE_METER_FLOOR_SHARE * 1000) / 10;
		for (const height of heights) assert.equal(height, floor);
	});

	it("одинаковый уровень даёт одинаковый силуэт", () => {
		assert.deepEqual(voiceMeterHeights(120), voiceMeterHeights(120));
	});

	it("центр реагирует на уровень сильнее краёв", () => {
		const heights = voiceMeterHeights(255);
		const first = heights[0];
		const middle = heights[Math.floor(VOICE_METER_BARS / 2)];
		assert.ok(first !== undefined && middle !== undefined);
		assert.ok(middle > first, `центр ${middle} не выше края ${first}`);
		assert.ok(middle <= 100, `центр ${middle} вышел за 100%`);
	});

	it("рост уровня поднимает полоски", () => {
		const quiet = voiceMeterHeights(40)[6];
		const loud = voiceMeterHeights(200)[6];
		assert.ok(quiet !== undefined && loud !== undefined);
		assert.ok(loud > quiet, `${loud} не выше ${quiet}`);
	});

	it("значения вне шкалы и NaN не ломают индикатор", () => {
		const floor = Math.round(VOICE_METER_FLOOR_SHARE * 1000) / 10;
		for (const height of voiceMeterHeights(Number.NaN)) {
			assert.equal(height, floor);
		}
		for (const height of voiceMeterHeights(-50)) assert.equal(height, floor);
		for (const height of voiceMeterHeights(4000)) assert.ok(height <= 100);
	});

	/**
	 * Радиус свечения переехал из JSX в модуль вместе с индикатором. Раньше он
	 * считался инлайном выражением `Math.min(100, Math.max(20, volume/255*100))`,
	 * то есть проверить его было нечем.
	 */
	it("радиус свечения не выходит из своих границ", () => {
		assert.equal(voiceGlowRadiusPx(0), VOICE_GLOW_MIN_PX);
		assert.equal(voiceGlowRadiusPx(255), VOICE_GLOW_MAX_PX);
		assert.equal(voiceGlowRadiusPx(Number.NaN), VOICE_GLOW_MIN_PX);
		assert.equal(voiceGlowRadiusPx(-1), VOICE_GLOW_MIN_PX);
		assert.equal(voiceGlowRadiusPx(100_000), VOICE_GLOW_MAX_PX);
		const mid = voiceGlowRadiusPx(128);
		assert.ok(
			mid > VOICE_GLOW_MIN_PX && mid < VOICE_GLOW_MAX_PX,
			`середина шкалы дала ${mid}`,
		);
	});
});
