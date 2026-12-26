import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DEFAULT_REMINDER_CADENCE,
	QUIET_HOURS_EQUAL_WARNING,
	ReminderCadencePanel,
	isTimeInsideQuietHours,
	loadInitialCadence,
	loadInitialCadenceWithWarnings,
	mapCadenceKeyToRegistryUpdate,
} from "../ReminderCadencePanel.js";

const STORAGE_KEY = "dente_reminder_cadence_v1";

function withLocalStorage(initialValue: string | null, run: () => void): void {
	const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const store = new Map<string, string>();
	if (initialValue !== null) {
		store.set(STORAGE_KEY, initialValue);
	}
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: (key: string) => store.get(key) ?? null,
			setItem: (key: string, value: string) => {
				store.set(key, value);
			},
			removeItem: (key: string) => {
				store.delete(key);
			},
			clear: () => {
				store.clear();
			},
			key: (idx: number) => Array.from(store.keys())[idx] ?? null,
			get length() {
				return store.size;
			},
		},
	});
	try {
		run();
	} finally {
		if (prev) {
			Object.defineProperty(globalThis, "localStorage", prev);
		} else {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
	}
}

describe("ReminderCadencePanel", () => {
	it("восстанавливает дефолты и выдаёт понятное предупреждение при битом JSON", () => {
		withLocalStorage("{bad json", () => {
			const result = loadInitialCadenceWithWarnings();
			assert.deepEqual(
				result.settings,
				DEFAULT_REMINDER_CADENCE,
				"битый JSON в localStorage обязан безопасно откатываться к DEFAULT_REMINDER_CADENCE",
			);
			assert.equal(
				result.warnings.length,
				1,
				"битый JSON не должен сбрасываться молча — обязано быть 1 предупреждение для администратора",
			);
			assert.match(
				result.warnings[0] ?? "",
				/Не удалось прочитать сохранённые настройки/,
				"текст предупреждения о битом JSON обязан быть понятным на русском языке",
			);

			const html = renderToStaticMarkup(React.createElement(ReminderCadencePanel));
			assert.match(
				html,
				/reminder-cadence-storage-warnings/,
				"в интерфейсе обязан показаться баннер предупреждения после загрузки битого JSON",
			);
		});
	});

	it("заполняет все поля настройками по умолчанию без предупреждений для пустого объекта {}", () => {
		withLocalStorage("{}", () => {
			const result = loadInitialCadenceWithWarnings();
			assert.deepEqual(
				result.settings,
				DEFAULT_REMINDER_CADENCE,
				"пустой объект {} обязан восстанавливать все поля по умолчанию",
			);
			assert.deepEqual(
				result.warnings,
				[],
				"пустой объект {} не должен показывать ложные предупреждения об ошибках формата",
			);
		});
	});

	it("корректирует неверный формат, канал 'pigeon', recallDays -5 и postOp 999999 с явными предупреждениями", () => {
		withLocalStorage(
			JSON.stringify({
				reminder24hEnabled: "false",
				reminder2hEnabled: false,
				preferredChannel: "pigeon",
				quietHoursStart: "25:99",
				quietHoursEnd: "08:30",
				recallDaysAfterHygiene: -5,
				postOpCheckupHours: 999999,
			}),
			() => {
				const result = loadInitialCadenceWithWarnings();
				assert.deepEqual(
					result.settings,
					{
						...DEFAULT_REMINDER_CADENCE,
						reminder2hEnabled: false,
						quietHoursEnd: "08:30",
					},
					"должны сохраниться только валидные поля (reminder2hEnabled=false, quietHoursEnd=08:30), а мусор откатиться к дефолтам",
				);
				assert.equal(
					result.warnings.length,
					5,
					"каждое из 5 некорректных полей обязано породить отдельное предупреждение без тихой потери",
				);
				assert.ok(
					result.warnings.some((w) => w.includes("Неизвестный канал отправки")),
					"неизвестный канал 'pigeon' обязан явно упоминаться в предупреждении",
				);
				assert.ok(
					result.warnings.some((w) => w.includes("интервала профосмотра") && w.includes("1 до 730")),
					"recallDays=-5 обязан явно сообщать допустимый диапазон 1–730 дней",
				);
				assert.ok(
					result.warnings.some((w) => w.includes("контроля после лечения") && w.includes("1 до 720")),
					"postOpCheckupHours=999999 обязан явно сообщать допустимый диапазон 1–720 часов",
				);

				const html = renderToStaticMarkup(React.createElement(ReminderCadencePanel));
				assert.match(
					html,
					/Неизвестный канал отправки/,
					"в отрендеренной панели обязано отображаться предупреждение о сброшенном канале 'pigeon'",
				);
				assert.match(
					html,
					/интервала профосмотра/,
					"в отрендеренной панели обязано отображаться предупреждение о сброшенном recallDays=-5",
				);
			},
		);
	});

	it("не сбрасывает тихо recallDays=0, 999999 и дробные значения, сохраняя валидный postOpCheckupHours=1", () => {
		for (const badRecall of [0, 999999, 180.5]) {
			withLocalStorage(
				JSON.stringify({
					recallDaysAfterHygiene: badRecall,
					postOpCheckupHours: 1,
				}),
				() => {
					const result = loadInitialCadenceWithWarnings();
					assert.equal(
						result.settings.recallDaysAfterHygiene,
						DEFAULT_REMINDER_CADENCE.recallDaysAfterHygiene,
						`недопустимое значение recallDaysAfterHygiene=${badRecall} обязано откатываться к 180`,
					);
					assert.equal(
						result.settings.postOpCheckupHours,
						1,
						"валидное значение postOpCheckupHours=1 обязано сохраняться",
					);
					assert.equal(
						result.warnings.length,
						1,
						`для recallDaysAfterHygiene=${badRecall} обязано формироваться ровно 1 предупреждение`,
					);
				},
			);
		}
	});

	it("сохраняет совпавшие тихие часы 22:00–22:00 после перезагрузки и показывает inline-предупреждение без дублей", () => {
		withLocalStorage(
			JSON.stringify({
				quietHoursStart: "22:00",
				quietHoursEnd: "22:00",
				postOpCheckupHours: 1,
			}),
			() => {
				const result = loadInitialCadenceWithWarnings();
				assert.equal(
					result.settings.quietHoursStart,
					"22:00",
					"тихие часы 22:00–22:00 нельзя молча сбрасывать на 21:00 после перезагрузки",
				);
				assert.equal(
					result.settings.quietHoursEnd,
					"22:00",
					"тихие часы 22:00–22:00 нельзя молча сбрасывать на 09:00 после перезагрузки",
				);
				assert.equal(
					result.settings.postOpCheckupHours,
					1,
					"валидный postOpCheckupHours=1 обязан сохраняться рядом с равными тихими часами",
				);
				assert.deepEqual(
					result.warnings,
					[QUIET_HOURS_EQUAL_WARNING],
					"для равных границ 22:00–22:00 обязано возвращаться понятное предупреждение",
				);
				assert.equal(
					loadInitialCadence().quietHoursStart,
					"22:00",
					"удобный хелпер loadInitialCadence обязан согласованно сохранять 22:00",
				);

				const html = renderToStaticMarkup(React.createElement(ReminderCadencePanel));
				assert.equal(
					html.includes('value="22:00"'),
					true,
					"инпуты тихих часов обязаны показывать сохранённое значение 22:00, а не 21:00/09:00",
				);
				const occurrences = html.split(QUIET_HOURS_EQUAL_WARNING).length - 1;
				assert.equal(
					occurrences,
					1,
					"предупреждение о совпадении тихих часов обязано отображаться ровно 1 раз (без дубля из баннера загрузки)",
				);
			},
		);
	});

	it("маппит изменения флагов и тихих часов в ключи серверного реестра settings/v2 и отклоняет битое время", () => {
		assert.deepEqual(mapCadenceKeyToRegistryUpdate("reminder24hEnabled", false), {
			registryKey: "integrations.reminders.pre_visit_24h_enabled",
			value: false,
		});
		assert.deepEqual(mapCadenceKeyToRegistryUpdate("reminder2hEnabled", true), {
			registryKey: "integrations.reminders.pre_visit_2h_enabled",
			value: true,
		});
		assert.deepEqual(mapCadenceKeyToRegistryUpdate("quietHoursStart", "22:30"), {
			registryKey: "integrations.reminders.quiet_hours_start",
			value: "22:30",
		});
		assert.deepEqual(mapCadenceKeyToRegistryUpdate("quietHoursEnd", "08:15"), {
			registryKey: "integrations.reminders.quiet_hours_end",
			value: "08:15",
		});
		assert.equal(mapCadenceKeyToRegistryUpdate("quietHoursStart", "25:99"), null);
		assert.equal(mapCadenceKeyToRegistryUpdate("quietHoursEnd", ""), null);
		assert.equal(mapCadenceKeyToRegistryUpdate("preferredChannel", "sms"), null);
		assert.equal(mapCadenceKeyToRegistryUpdate("recallDaysAfterHygiene", 180), null);
		assert.equal(mapCadenceKeyToRegistryUpdate("postOpCheckupHours", 24), null);
	});

	it("корректно определяет тихие часы для ночного окна 21:00–09:00, дневного окна и равных границ", () => {
		assert.equal(isTimeInsideQuietHours("03:00", "21:00", "09:00"), true);
		assert.equal(isTimeInsideQuietHours("21:00", "21:00", "09:00"), true);
		assert.equal(isTimeInsideQuietHours("09:00", "21:00", "09:00"), false);
		assert.equal(isTimeInsideQuietHours("14:00", "21:00", "09:00"), false);
		assert.equal(isTimeInsideQuietHours("13:00", "12:00", "14:00"), true);
		assert.equal(isTimeInsideQuietHours("11:59", "12:00", "14:00"), false);
		assert.equal(isTimeInsideQuietHours("14:00", "12:00", "14:00"), false);
		assert.equal(isTimeInsideQuietHours("22:00", "22:00", "22:00"), false);
		assert.equal(isTimeInsideQuietHours("99:99", "21:00", "09:00"), false);
	});
});
