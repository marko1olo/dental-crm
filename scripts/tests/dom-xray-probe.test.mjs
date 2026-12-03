#!/usr/bin/env node
/**
 * scripts/tests/dom-xray-probe.test.mjs
 *
 * Реальный браузерный тест Chromium для `runDomXrayProbeInPage`:
 * проверяет на живых DOM-узлах (Range / getBoundingClientRect / getComputedStyle),
 * что X-Ray без сбоев ловит:
 *  1) вылет длинной кнопки за рамку своей карточки (containerOverflowControls),
 *  2) налезание текстовых узлов друг на друга (textCollisions Range overlap),
 *  3) обрезку `...` вложенного <span> внутри кнопки,
 *  4) избыточный/слипшийся шрифт и радужное конфетти в карточках (typographyBloat + styleBloat),
 *  5) эталонную чистую карточку (0 блокеров).
 */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright";
import { runDomXrayProbeInPage } from "../../.agents/skills/visual-audit-pipeline/scripts/dom-xray-probe.mjs";
import { findBrowserExecutable } from "../lib/visualProofEngine.mjs";
import { evaluateDomXrayReport } from "../lib/ui-xray-rules.mjs";

const BROWSER_CANDIDATES = [
	process.env.BROWSER_BIN,
	"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
	"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
	"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
	"C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
].filter(Boolean);

function resolveBrowserBin() {
	return findBrowserExecutable() || BROWSER_CANDIDATES.find((p) => existsSync(p)) || undefined;
}

test("runDomXrayProbeInPage + evaluateDomXrayReport detect card overflow, text collision, ellipsis clip, font & style bloat in Chromium", async () => {
	const executablePath = resolveBrowserBin();
	const browser = await chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {}),
		args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
	});

	try {
		const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

		// 1. Dirty HTML fixture reproducing 003 PatientsView defects ("Управление семейным кошельком", "Подтвержде...", rainbow tiles, overlapping spans, cramped font)
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:24px;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<main>
					<div class="card rounded-xl border" style="width:220px;padding:16px;border:1px solid #cbd5e1;background:#ffffff;">
						<h3 style="margin:0 0 8px 0;font-size:15px;">Семейный счёт</h3>
						<button class="dente-btn-secondary" style="white-space:nowrap;height:36px;padding:0 12px;border:1px solid #cbd5e1;background:#fff;color:#0f172a;">
							Управление семейным кошельком
						</button>
					</div>

					<div class="card rounded-xl border" style="position:relative;margin-top:20px;width:300px;height:80px;padding:16px;border:1px solid #cbd5e1;background:#fff;">
						<span style="position:absolute;left:16px;top:16px;font-size:14px;">Иванова Мария Сергеевна</span>
						<span style="position:absolute;left:48px;top:18px;font-size:14px;">+7 (916) 442-18-90</span>
					</div>

					<div class="card rounded-xl border" style="margin-top:20px;width:280px;padding:16px;border:1px solid #cbd5e1;background:#fff;">
						<button style="width:110px;height:36px;border:1px solid #cbd5e1;background:#fff;color:#0f172a;display:flex;align-items:center;">
							<span style="display:block;width:84px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Подтверждение записи</span>
						</button>
						<p style="width:160px;font-size:14px;line-height:1.0;margin:10px 0 0 0;">
							Длинное описание карточки пациента со слипшимися строками
						</p>
						<div style="display:flex;gap:6px;margin-top:10px;">
							<span style="background:#ef4444;color:#fff;padding:4px 6px;border-radius:8px;font-size:12px;">Красн</span>
							<span style="background:#f59e0b;color:#fff;padding:4px 6px;border-radius:8px;font-size:12px;">Жёлт</span>
							<span style="background:#3b82f6;color:#fff;padding:4px 6px;border-radius:8px;font-size:12px;">Синий</span>
							<span style="background:#a855f7;color:#fff;padding:4px 6px;border-radius:8px;font-size:12px;">Фиол</span>
						</div>
					</div>
				</main>
			</body>
			</html>
		`);

		const dirtyMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.ok(dirtyMetrics.containerOverflowControlsCount >= 1, "Expected overflowing card button to be caught");
		assert.ok(dirtyMetrics.textCollisionsCount >= 1, "Expected overlapping/escaping text glyph Range to be caught");
		assert.ok(
			dirtyMetrics.clippedTexts.some((c) => c.insideControl === true && c.text.includes("Подтверждение")),
			"Expected clipped span inside button to be flagged with insideControl=true",
		);
		assert.ok(dirtyMetrics.typographyBloatCount >= 1, "Expected cramped line-height typography bloat to be caught");
		assert.ok(dirtyMetrics.styleBloatCount >= 1, "Expected rainbow hue confetti inside card to be caught");

		const dirtyReport = evaluateDomXrayReport(dirtyMetrics, { state: "pc_light" });
		assert.equal(dirtyReport.passed, false);
		const codes = new Set(dirtyReport.blockers.map((b) => b.code));
		for (const expected of [
			"CONTAINER_OVERFLOW_CONTROLS",
			"TEXT_COLLISION_OVERLAP",
			"VIEWPORT_CLIPPED_CONTROLS",
			"TYPOGRAPHY_BLOAT",
			"STYLE_BLOAT_CARDS",
		]) {
			assert.ok(codes.has(expected), `Missing Chromium X-Ray blocker ${expected}`);
		}

		// 2. Clean canonical card fixture -> must pass cleanly (no false positives)
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:24px;background:#f8fafc;color:#0f172a;font-family:sans-serif;">
				<main>
					<section class="card rounded-xl border" style="width:360px;padding:16px;border:1px solid #cbd5e1;background:#ffffff;border-radius:12px;">
						<h1 style="margin:0 0 8px 0;font-size:20px;line-height:1.3;">Пациенты клиники</h1>
						<p style="margin:0 0 12px 0;font-size:14px;line-height:1.45;color:#475569;">
							Короткий спокойный текст описания карточки без слипания строк и обрезки.
						</p>
						<div style="display:flex;gap:8px;align-items:center;">
							<button class="dente-btn-primary" style="height:36px;padding:0 14px;border-radius:8px;background:#0f766e;color:#ffffff;border:none;font-size:14px;">
								Новый пациент
							</button>
							<button class="dente-btn-secondary" style="height:36px;padding:0 14px;border-radius:8px;background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;font-size:14px;">
								Кошелёк
							</button>
						</div>
					</section>
				</main>
			</body>
			</html>
		`);

		const cleanMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		const cleanReport = evaluateDomXrayReport(cleanMetrics, { state: "pc_light" });
		assert.deepEqual(cleanReport.blockers, [], `Clean card should have 0 blockers, got: ${JSON.stringify(cleanReport.blockers)}`);

		// 3. Active aria-modal="true" ignores background text behind backdrop, while still catching collisions INSIDE the modal
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:24px;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<div style="position:relative;z-index:1;min-height:100vh;display:flex;align-items:center;justify-content:center;">
					<span>Фоновый текст за модалкой</span>
				</div>
				<div class="dente-modal-backdrop" style="position:fixed;inset:0;z-index:100;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.5);">
					<div role="dialog" aria-modal="true" data-dente-modal-surface="true" style="width:360px;padding:16px;background:#ffffff;border-radius:16px;">
						<h2 style="margin:0 0 8px 0;font-size:16px;line-height:1.35;">Ортопедия и зуботехническая лаборатория</h2>
						<p style="margin:0;font-size:14px;line-height:1.45;">Контент активного диалога без наезда.</p>
					</div>
				</div>
			</body>
			</html>
		`);
		const modalCleanMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(modalCleanMetrics.textCollisionsCount, 0, "Background text behind z-100 modal must not collide with dialog text");

		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:24px;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<div class="dente-modal-backdrop" style="position:fixed;inset:0;z-index:100;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.5);">
					<div role="dialog" aria-modal="true" data-dente-modal-surface="true" style="position:relative;width:360px;height:120px;padding:16px;background:#ffffff;border-radius:16px;">
						<span style="position:absolute;left:16px;top:16px;font-size:14px;">Левый текст внутри модалки</span>
						<span style="position:absolute;left:40px;top:18px;font-size:14px;">Правый текст внутри модалки</span>
					</div>
				</div>
			</body>
			</html>
		`);
		const modalDirtyMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.ok(modalDirtyMetrics.textCollisionsCount >= 1, "Text overlap inside active modal must still be caught");
	} finally {
		await browser.close();
	}
});
