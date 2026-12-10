/**
 * @file apps/web/src/features/settings-onboarding/sections/ai/__tests__/OfflineVoiceSettingsCard.test.tsx
 * @description 6G UI test for W05 OfflineVoiceSettingsCard:
 * - Renders actual React component via renderToStaticMarkup
 * - Enforces Mandate 8zg: ZERO engineering jargon (ONNX, INT8, sherpa, GigaAM, Moonshine, Silero, WER, BiDi, WebSocket, RAM, <150мс)
 * - Verifies all 3 clinical pack tiers, download progress + cancel state, ready + delete disk-space button, and mic test button
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DEFAULT_OFFLINE_VOICE_PACKS,
	OfflineVoiceSettingsCard,
	type OfflineVoicePackUiItem,
} from "../OfflineVoiceSettingsCard";

const FORBIDDEN_DEV_JARGON = [
	"onnx",
	"int8",
	"sherpa",
	"gigaam",
	"moonshine",
	"silero",
	"parakeet",
	"whisper",
	"sensevoice",
	"wer",
	"bidi",
	"websocket",
	"ram",
	"<150",
	"llm",
	"api",
	"indexeddb",
];

function assertZeroDevJargon(renderedHtml: string, contextLabel: string): void {
	// Strip HTML tags/attributes so we inspect only user-visible clinical copy
	const visibleText = renderedHtml
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.toLowerCase();
	for (const term of FORBIDDEN_DEV_JARGON) {
		const wordBoundary = new RegExp(`(^|[^a-zа-яё0-9])${term}([^a-zа-яё0-9]|$)`, "i");
		assert.equal(
			wordBoundary.test(visibleText),
			false,
			`[${contextLabel}] Forbidden dev-jargon "${term}" leaked into clinician UI: "${visibleText}"`,
		);
	}
}

describe("W05 — OfflineVoiceSettingsCard UI (Mandate 8zg & Telegram-style UX)", () => {
	it("1. Renders default offline voice fallback card with 0 dev-jargon and clear online-primary explanation", () => {
		const html = renderToStaticMarkup(
			React.createElement(OfflineVoiceSettingsCard, {
				initialPacks: DEFAULT_OFFLINE_VOICE_PACKS,
			}),
		);

		assert.ok(html.includes("Голосовой ввод без интернета"));
		assert.ok(html.includes("подключается автоматически, если пропадёт интернет"));
		assert.ok(html.includes("Русский и СНГ — Точный"));
		assert.ok(html.includes("Скачать (~230 МБ)"));
		assert.ok(html.includes("Проверить микрофон"));
		assertZeroDevJargon(html, "default-state");
	});

	it("2. Renders downloading progress bar with percentage and Cancel button", () => {
		const downloadingPacks: OfflineVoicePackUiItem[] = DEFAULT_OFFLINE_VOICE_PACKS.map((p) =>
			p.id === "gigaam-v3-e2e-ctc-int8"
				? { ...p, status: "downloading", progressPct: 47 }
				: p,
		);
		const html = renderToStaticMarkup(
			React.createElement(OfflineVoiceSettingsCard, {
				initialPacks: downloadingPacks,
				selectedPackId: "gigaam-v3-e2e-ctc-int8",
			}),
		);

		assert.ok(html.includes('role="progressbar"'));
		assert.ok(html.includes('aria-valuenow="47"'));
		assert.ok(html.includes("47%"));
		assert.ok(html.includes("Отмена"));
		assertZeroDevJargon(html, "downloading-state");
	});

	it("3. Renders ready state with Delete from disk button showing freed MB", () => {
		const readyPacks: OfflineVoicePackUiItem[] = DEFAULT_OFFLINE_VOICE_PACKS.map((p) =>
			p.id === "moonshine-v2-intl-int8"
				? { ...p, status: "ready", progressPct: 100 }
				: p,
		);
		const html = renderToStaticMarkup(
			React.createElement(OfflineVoiceSettingsCard, {
				initialPacks: readyPacks,
				selectedPackId: "moonshine-v2-intl-int8",
			}),
		);

		assert.ok(html.includes("Готов к работе"));
		assert.ok(html.includes("Удалить с диска (освободит ~210 МБ)"));
		assertZeroDevJargon(html, "ready-state");
	});
});
