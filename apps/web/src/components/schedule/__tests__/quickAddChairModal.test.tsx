/**
 * quickAddChairModal.test.tsx
 *
 * Модульные и интеграционные тесты быстрого создания кресла:
 * - Подсказки названий CHAIR_NAME_SUGGESTIONS и 14 аутентичных цветовых палитр CHAIR_COLOR_PRESETS
 * - Суверенитет соло-практики и клиники на 1 кресло (Мандат 8n, DEFAULT_SOLO_CHAIR)
 * - Автономия врача (Мандат 8e: submit button is never disabled)
 * - Чистота клинического UI без эмодзи (Мандат 8d)
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
	QuickAddChairModal,
	CHAIR_COLOR_PRESETS,
	CHAIR_NAME_SUGGESTIONS,
	type QuickAddChairData,
} from "../QuickAddChairModal";
import { submitChairData } from "../quickAddChairModalModules/quickAddChairApi";
import { DEFAULT_SOLO_CHAIR } from "../ScheduleGrid";

const CARTOON_EMOJI_REGEX = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

describe("Schedule Parity: QuickAddChairModal & Solo Doctor Sovereignty", () => {
	describe("1. QuickAddChairModal: Name Suggestions, 14 Color Presets & Non-blocking Controls", () => {
		it("CHAIR_NAME_SUGGESTIONS export has authentic Russian clinical names", () => {
			assert.ok(Array.isArray(CHAIR_NAME_SUGGESTIONS), "CHAIR_NAME_SUGGESTIONS must be an array");
			assert.ok(CHAIR_NAME_SUGGESTIONS.length >= 4, "Must have at least 4 name suggestions");
			assert.ok(CHAIR_NAME_SUGGESTIONS.includes("Кресло 1"));
			assert.ok(CHAIR_NAME_SUGGESTIONS.includes("Кресло 2 (Хирургия)"));
			assert.ok(CHAIR_NAME_SUGGESTIONS.includes("Кресло 3 (Терапия)"));
			assert.ok(CHAIR_NAME_SUGGESTIONS.includes("Кабинет 1"));
		});

		it("CHAIR_COLOR_PRESETS export has 14 authentic color palettes with lightHex & darkHex", () => {
			assert.strictEqual(CHAIR_COLOR_PRESETS.length, 14, "Must have exactly 14 color palettes");
			for (const cp of CHAIR_COLOR_PRESETS) {
				assert.ok(cp.id, "Preset must have id");
				assert.ok(cp.label, "Preset must have label");
				assert.ok(cp.hex.startsWith("#"), "Preset must have valid hex");
				assert.ok(cp.lightHex.startsWith("#"), "Preset must have valid lightHex");
				assert.ok(cp.darkHex.startsWith("#"), "Preset must have valid darkHex");
			}
		});

		it("renders closed as empty markup, and when open renders suggestions, enabled submit button, and 0 emojis", () => {
			const closedHtml = renderToStaticMarkup(
				<QuickAddChairModal isOpen={false} onClose={() => {}} existingChairsCount={2} />,
			);
			assert.strictEqual(closedHtml, "", "Closed QuickAddChairModal must omit markup");

			const html = renderToStaticMarkup(
				<QuickAddChairModal isOpen={true} onClose={() => {}} existingChairsCount={2} />,
			);

			assert.ok(html.includes('data-testid="quick-add-chair-modal"'), "Modal must render");
			assert.ok(html.includes('data-testid="quick-add-chair-name-input"'), "Chair name input must exist");
			assert.ok(
				html.includes('data-testid="quick-add-chair-name-suggestion-0"'),
				"quick-add-chair-name-suggestion-0 must exist",
			);
			assert.ok(
				html.includes('data-testid="quick-add-chair-name-suggestion-1"'),
				"quick-add-chair-name-suggestion-1 must exist",
			);
			assert.ok(
				html.includes(CHAIR_NAME_SUGGESTIONS[1] ?? "Кресло 2 (Хирургия)"),
				"Rendered chips must include second suggestion label",
			);

			const submitBtnMatch = html.match(/<button[^>]*data-testid="quick-add-chair-submit-btn"[^>]*>/);
			assert.ok(submitBtnMatch, "quick-add-chair-submit-btn must exist");
			assert.strictEqual(
				/\bdisabled(?:=|[\s>])/.test(submitBtnMatch[0]),
				false,
				"Submit button must NEVER be disabled (Mandate 8e Doctor Autonomy)",
			);

			assert.strictEqual(
				CARTOON_EMOJI_REGEX.test(html.replace(/[✓✕]/g, "")),
				false,
				"Must not contain cartoon emojis (Mandate 8d п. 7)",
			);
		});

		it("submitChairData persists new chair, updates existing chair, and keeps modal open on callback error", async () => {
			const created: QuickAddChairData[] = [];
			const updated: QuickAddChairData[] = [];
			let closeCount = 0;

			const samplePayload: QuickAddChairData = {
				name: "Кресло 2 (Хирургия)",
				room: "Кабинет 2",
				specialization: "surgeon",
				color: "#0d9488",
				isActive: true,
				defaultDoctorId: null,
			};

			await submitChairData({
				isEditMode: false,
				finalName: samplePayload.name,
				payload: samplePayload,
				onAddChair: async (data) => {
					created.push(data);
				},
				onClose: () => {
					closeCount++;
				},
			});
			assert.strictEqual(created.length, 1);
			assert.strictEqual(created[0]?.name, "Кресло 2 (Хирургия)");
			assert.strictEqual(closeCount, 1);

			await submitChairData({
				isEditMode: true,
				finalName: "Кресло 2 (Имплантология)",
				payload: { ...samplePayload, id: "chair-2", name: "Кресло 2 (Имплантология)" },
				initialData: { ...samplePayload, id: "chair-2" },
				onUpdateChair: async (data) => {
					updated.push(data);
				},
				onClose: () => {
					closeCount++;
				},
			});
			assert.strictEqual(updated.length, 1);
			assert.strictEqual(updated[0]?.id, "chair-2");
			assert.strictEqual(closeCount, 2);

			// Negative case: failing persistence does not close the modal
			await submitChairData({
				isEditMode: false,
				finalName: samplePayload.name,
				payload: samplePayload,
				onAddChair: async () => {
					throw new Error("Ошибка сохранения кресла");
				},
				onClose: () => {
					closeCount++;
				},
			});
			assert.strictEqual(closeCount, 2, "Failed save must keep modal open so draft is not lost");
		});
	});

	describe("2. Solo Doctor & Small Clinic Sovereignty (Mandate 8n)", () => {
		it("DEFAULT_SOLO_CHAIR provides clean 1-chair default with zero setup", () => {
			assert.ok(DEFAULT_SOLO_CHAIR, "DEFAULT_SOLO_CHAIR must exist");
			assert.strictEqual(DEFAULT_SOLO_CHAIR.id, "default-chair");
			assert.ok(DEFAULT_SOLO_CHAIR.name.includes("Кресло 1"));
			assert.strictEqual(DEFAULT_SOLO_CHAIR.isActive, true);
		});
	});
});
