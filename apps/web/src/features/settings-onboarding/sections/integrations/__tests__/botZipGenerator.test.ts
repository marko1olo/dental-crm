/**
 * Страж P1-фикса F-04: сырой токен бота не имеет права покидать сейф.
 *
 * ЧТО БЫЛО. Мёртвая копия генератора (components/settings/telegram/
 * botZipGenerator.ts) вшивала RAW токен в `.env` внутри скачиваемого ZIP:
 * `BOT_TOKEN=${botToken || "your_bot_token_here"}`. Любой, кто получил файл,
 * получал работающий токен бота. Живой SSOT (этот модуль) кладёт в бандл
 * только метку «токен задан в сейфе» — тест держит оба факта.
 */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	buildZipArchive,
	generateBotSourceEntries,
} from "../botZipGenerator";

const RAW_TOKEN = "7123456789:AAH1bK_test_token_must_never_leak";

function generateOptions() {
	return {
		channel: "telegram",
		clinicName: "Тестовая клиника",
		clinicAddress: "Тестовый адрес, 1",
		clinicPhone: "+7 (000) 000-00-00",
		botToken: RAW_TOKEN,
		botUsername: "test_clinic_bot",
		welcomeText: "Добро пожаловать в клинику!",
		enabledPlugins: {
			onlineBooking: true,
			reminders: true,
			reviews: false,
			priceFaq: true,
			adminEscalation: false,
		},
	} as const;
}

describe("botZipGenerator: секрет-гигиена скачиваемого бандла бота", () => {
	it("ни один файл бандла не содержит сырой токен бота — вместо него метка сейфа", () => {
		const entries = generateBotSourceEntries(generateOptions());

		for (const entry of entries) {
			assert.equal(
				typeof entry.content === "string" && entry.content.includes(RAW_TOKEN),
				false,
				`Файл «${entry.name}» содержит сырой BOT_TOKEN — утечка секрета`,
			);
		}

		const envExample = entries.find((e) => e.name === ".env.example");
		assert.ok(envExample, "Бандл обязан содержать .env.example");
		assert.ok(
			typeof envExample.content === "string" &&
				envExample.content.includes("***SET_IN_SECRET_VAULT***"),
			"В .env.example обязан стоять placeholder сейфа, а не сам токен",
		);
	});

	it("собранный ZIP-архив не содержит байтов сырого токена", () => {
		const zipBytes = buildZipArchive(generateBotSourceEntries(generateOptions()));
		const decoded = new TextDecoder("utf-8", { fatal: false }).decode(zipBytes);
		assert.equal(
			decoded.includes(RAW_TOKEN),
			false,
			"Сырой токен читается в теле ZIP — запрещено",
		);
	});

	it("мёртвая копия генератора снесена: raw-токену больше неоткуда вернуться в строй", () => {
		/* Grep здесь санкционирован: проверяется сам факт удаления мёртвого файла. */
		const webSrcRoot = join(process.cwd(), "apps/web/src");
		const webSrcAlt = join(process.cwd(), "src");
		const roots = [webSrcRoot, webSrcAlt].filter((p) => existsSync(p));
		assert.ok(roots.length > 0, "Не найден корень web-приложения для проверки сноса");

		for (const root of roots) {
			assert.equal(
				existsSync(join(root, "components", "settings", "telegram", "botZipGenerator.ts")),
				false,
				"Мёртвая копия botZipGenerator вернулась в дерево — вместе с ней вернётся утечка токена",
			);
			assert.equal(
				existsSync(join(root, "components", "settings", "telegram")),
				false,
				"Мёртвый telegram-стек (components/settings/telegram) снесён",
			);
			assert.equal(
				existsSync(join(root, "components", "settings", "SettingsTelegramTab.tsx")),
				false,
				"Мёртвый SettingsTelegramTab снесён",
			);
		}
	});
});
