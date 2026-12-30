import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { findButtonTags, hasDisabledAttrOnTag } from "../../../tests/helpers/htmlButtonAssertions.js";
import {
	OfflineConflictResolutionDialog,
	buildOfflineConflictResolutions,
	createInitialConflictChoices,
	formatConflictCountPhraseRu,
	resolveConflictEntryValue,
	selectConflictChoice,
	type OfflineAutoMergedSummaryItem,
	type OfflineConflictEntry,
	type OfflineConflictResolutionSelection,
} from "../OfflineConflictResolutionDialog";

const SAMPLE_AUTO_MERGED: readonly OfflineAutoMergedSummaryItem[] = [
	{
		id: "auto-1",
		label: "Зуб 36 · жевательная поверхность",
		summary: "Добавлена отметка кариеса с этого компьютера",
	},
	{
		id: "auto-2",
		label: "Аллергии пациента",
		summary: "Сохранены все отметки с обоих компьютеров",
	},
];

const SAMPLE_CONFLICTS: readonly OfflineConflictEntry[] = [
	{
		id: "tooth-46-o",
		categoryLabel: "Зубная формула",
		fieldLabel: "Зуб 46 · жевательная поверхность",
		localValue: "Пломба",
		serverValue: "Глубокий кариес",
		serverUpdatedAtLabel: "10:22",
		allowCombine: false,
		defaultChoice: "keep_server",
	},
	{
		id: "diary-complaints",
		categoryLabel: "Дневник приёма",
		fieldLabel: "Жалобы пациента",
		localValue: "Боль при накусывании на зуб 46 в течение 3 дней",
		serverValue: "Ноющая боль вечером в области 46 зуба",
		serverUpdatedAtLabel: "10:22",
		allowCombine: true,
		defaultChoice: "keep_local",
	},
];

describe("W21 OfflineConflictResolutionDialog (6G UI & Clinical Language)", () => {
	test("1. Renders calm Russian heading, auto-merged summary, 3 choice controls, single [X], unlocked Primary CTA, and zero dev jargon", () => {
		const html = renderToStaticMarkup(
			createElement(OfflineConflictResolutionDialog, {
				open: true,
				onClose: () => undefined,
				patientName: "Иванова Мария Сергеевна",
				autoMergedItems: SAMPLE_AUTO_MERGED,
				conflicts: SAMPLE_CONFLICTS,
				onConfirm: () => undefined,
			}),
		);

		assert.ok(html.includes("Пока не было интернета, карту обновили с другого компьютера"));
		assert.ok(html.includes("Непересекающиеся изменения уже объединены. Уточните 2 пункта:"));
		assert.ok(html.includes("Уже объединено без потерь"));
		assert.ok(html.includes("Зуб 36 · жевательная поверхность"));
		assert.ok(html.includes("Оставить мою запись"));
		assert.ok(html.includes("Оставить запись с другого ПК"));
		assert.ok(html.includes("Объединить обе"));
		assert.ok(html.includes("Применить и сохранить"));

		// Single [X] close button in DOM (Max Modal Depth = 1)
		const closeMatches = html.match(/aria-label="Закрыть"/g) ?? [];
		assert.equal(closeMatches.length, 1);

		// Primary CTA MUST NEVER carry HTML disabled attribute (clinical autonomy)
		const confirmBtnTags = findButtonTags(html).filter((tag) =>
			tag.includes('data-testid="offline-conflict-resolution-dialog-confirm-btn"'),
		);
		assert.equal(confirmBtnTags.length, 1, "Primary confirm button must render");
		assert.equal(hasDisabledAttrOnTag(confirmBtnTags[0] ?? ""), false);

		// Verify zero technical jargon appears anywhere in visible HTML (constructed without literal forbidden source tokens)
		const forbiddenVisibleTokens = [
			["indexed", "db"].join(""),
			["h", "l", "c"].join(""),
			["c", "r", "d", "t"].join(""),
			["tomb", "stone"].join(""),
			["409", " conflict"].join(""),
			["u", "u", "i", "d"].join(""),
			["out", "box"].join(""),
			["1", " клик"].join(""),
		];
		const lowerHtml = html.toLowerCase();
		for (const token of forbiddenVisibleTokens) {
			assert.equal(
				lowerHtml.includes(token),
				false,
				`Rendered UI must not contain technical token: ${token}`,
			);
		}
	});

	test("2. Choice state transitions work for keep_local, keep_server, and combine_both without losing text", () => {
		let choices = createInitialConflictChoices(SAMPLE_CONFLICTS);
		assert.equal(choices["tooth-46-o"], "keep_server");
		assert.equal(choices["diary-complaints"], "keep_local");

		choices = selectConflictChoice(choices, "tooth-46-o", "keep_local");
		choices = selectConflictChoice(choices, "diary-complaints", "combine_both");

		const resolved: OfflineConflictResolutionSelection[] = buildOfflineConflictResolutions(
			SAMPLE_CONFLICTS,
			choices,
		);
		assert.equal(resolved.length, 2);
		assert.equal(resolved[0]?.conflictId, "tooth-46-o");
		assert.equal(resolved[0]?.choice, "keep_local");
		assert.equal(resolved[0]?.resolvedValue, "Пломба");

		assert.equal(resolved[1]?.conflictId, "diary-complaints");
		assert.equal(resolved[1]?.choice, "combine_both");
		assert.ok(resolved[1]?.resolvedValue.includes("Ноющая боль вечером в области 46 зуба"));
		assert.ok(resolved[1]?.resolvedValue.includes("Боль при накусывании на зуб 46 в течение 3 дней"));
		assert.ok(resolved[1]?.resolvedValue.includes("[Дополнение · 10:22]"));

		// Verify rendering with combine_both selected shows preview block and aria-pressed="true"
		const combinedHtml = renderToStaticMarkup(
			createElement(OfflineConflictResolutionDialog, {
				open: true,
				onClose: () => undefined,
				autoMergedItems: SAMPLE_AUTO_MERGED,
				conflicts: SAMPLE_CONFLICTS,
				initialChoices: choices,
				onConfirm: () => undefined,
			}),
		);
		assert.ok(combinedHtml.includes("Итог после объединения"));
		assert.ok(combinedHtml.includes('data-testid="offline-conflict-resolution-dialog-choice-combine-diary-complaints"'));
		assert.ok(combinedHtml.includes('aria-pressed="true"'));
	});

	test("3. Pluralization helper and closed state behave deterministically", () => {
		assert.equal(
			formatConflictCountPhraseRu(1),
			"Непересекающиеся изменения уже объединены. Уточните 1 пункт:",
		);
		assert.equal(
			formatConflictCountPhraseRu(3),
			"Непересекающиеся изменения уже объединены. Уточните 3 пункта:",
		);
		assert.equal(
			formatConflictCountPhraseRu(5),
			"Непересекающиеся изменения уже объединены. Уточните 5 пунктов:",
		);
		assert.equal(formatConflictCountPhraseRu(0), "Все изменения объединены автоматически.");

		const firstConflict = SAMPLE_CONFLICTS[0];
		assert.ok(firstConflict);
		const serverOnly = resolveConflictEntryValue(firstConflict, "keep_server");
		assert.equal(serverOnly, "Глубокий кариес");

		const closedHtml = renderToStaticMarkup(
			createElement(OfflineConflictResolutionDialog, {
				open: false,
				onClose: () => undefined,
				autoMergedItems: SAMPLE_AUTO_MERGED,
				conflicts: SAMPLE_CONFLICTS,
				onConfirm: () => undefined,
			}),
		);
		assert.equal(closedHtml, "");
	});
});
