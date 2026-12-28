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
import { findBrowserExecutable, runIntermediateViewportXraySweep } from "../lib/visualProofEngine.mjs";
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

		// Spatial zoning check 1: clipped modal footer + cramped wall of 10 tight sections
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#0b1210;color:#e9f2ef;font-family:sans-serif;">
				<div class="dente-modal-backdrop" style="position:fixed;inset:0;z-index:100;display:flex;align-items:flex-start;justify-content:center;padding-top:40px;background:rgba(0,0,0,0.6);">
					<div role="dialog" aria-modal="true" style="width:760px;background:#111c19;border-radius:16px;padding:16px;">
						<form style="display:flex;flex-direction:column;gap:2px;">
							${Array.from({ length: 10 }, (_, idx) => `<div style="height:82px;background:#162420;border:1px solid #233833;">Секция формы ${idx + 1}</div>`).join("")}
						</form>
						<footer class="modal-footer" style="height:64px;display:flex;align-items:center;justify-content:flex-end;gap:12px;">
							<button type="button" style="height:36px;padding:0 14px;">Отмена</button>
							<button type="button" style="height:36px;padding:0 14px;background:#0d9488;color:#fff;">Записать</button>
						</footer>
					</div>
				</div>
			</body>
			</html>
		`);
		const spatialModalMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "dark" });
		const spatialModalReport = evaluateDomXrayReport(spatialModalMetrics, { state: "pc_dark" });
		const spatialModalCodes = new Set(spatialModalReport.blockers.map((b) => b.code));
		assert.ok(spatialModalCodes.has("MODAL_FOOTER_CLIPPED_OUTSIDE_VIEWPORT"), `Expected clipped modal footer blocker, got ${[...spatialModalCodes].join(", ")}`);
		assert.ok(spatialModalCodes.has("SPATIAL_ZONING_CRAMPED_WALL"), `Expected cramped modal wall blocker, got ${[...spatialModalCodes].join(", ")}`);

		// Spatial zoning check 2: schedule grid squeezed <52% by twin side panels
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<main style="width:1280px;display:flex;gap:12px;padding:16px;box-sizing:border-box;">
					<aside style="width:320px;height:600px;background:#f8fafc;">Левый календарь</aside>
					<div data-testid="schedule-grid" class="schedule-grid" style="width:520px;height:600px;background:#ffffff;border:1px solid #e2e8f0;">Сетка кресел</div>
					<aside style="width:380px;height:600px;background:#f8fafc;">Правая сводка дня</aside>
				</main>
			</body>
			</html>
		`);
		const squeezedMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		const squeezedReport = evaluateDomXrayReport(squeezedMetrics, { state: "pc_light" });
		assert.ok(
			squeezedReport.blockers.some((b) => b.code === "WORK_SURFACE_SQUEEZED_BY_SIDEBARS"),
			"Expected WORK_SURFACE_SQUEEZED_BY_SIDEBARS when twin sidebars squeeze schedule grid below 52%",
		);

		// Boot splash trap check: [data-testid="app-boot-splash"] / "Подготовка рабочего места…" must fail X-Ray
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<div data-testid="app-boot-splash" style="display:flex;align-items:center;justify-content:center;height:100vh;">
					<div>Подготовка рабочего места…</div>
				</div>
			</body>
			</html>
		`);
		const splashMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(splashMetrics.splashScreenDetected, true, "Expected app-boot-splash to trigger splashScreenDetected");
		const splashReport = evaluateDomXrayReport(splashMetrics, { state: "pc_light" });
		assert.equal(splashReport.passed, false);
		assert.ok(
			splashReport.blockers.some((b) => b.code === "SPLASH_SCREEN_CAPTURED"),
			"Expected SPLASH_SCREEN_CAPTURED blocker when app-boot-splash is visible",
		);

		// Blank/all-black CBCT canvas detector check
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#090d11;color:#f1f5f9;font-family:sans-serif;">
				<div data-testid="cbct-studio-modal" style="width:100vw;height:100vh;padding:24px;">
					<canvas id="blank-coronal" width="240" height="240" style="width:240px;height:240px;background:#000;"></canvas>
				</div>
				<script>
					const c = document.getElementById("blank-coronal");
					const ctx = c.getContext("2d");
					ctx.fillStyle = "#000000";
					ctx.fillRect(0, 0, 240, 240);
				</script>
			</body>
			</html>
		`);
		const blankCbctMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "dark" });
		assert.equal(blankCbctMetrics.cbctBlankCanvasesCount, 1, "Expected blank black CBCT canvas to be flagged");
		const blankCbctReport = evaluateDomXrayReport(blankCbctMetrics, { state: "pc_dark" });
		assert.equal(blankCbctReport.passed, false);
		assert.ok(
			blankCbctReport.blockers.some((b) => b.code === "CBCT_BLANK_CANVAS_DETECTED"),
			"Expected CBCT_BLANK_CANVAS_DETECTED blocker on empty black canvas",
		);

		// Scroll-container + opaque sticky header check: scrolled-under text MUST NOT cause false TEXT_OVERLAP
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<div role="dialog" aria-modal="true" data-dente-modal-surface="true" style="width:420px;height:220px;display:flex;flex-direction:column;border:1px solid #cbd5e1;">
					<div id="scroller" style="flex:1;overflow-y:auto;position:relative;height:220px;">
						<div style="position:sticky;top:0;height:48px;background:#ffffff;z-index:10;display:flex;align-items:center;padding:0 16px;border-bottom:1px solid #e2e8f0;">
							<span style="font-size:15px;font-weight:600;">Шапка модалки</span>
						</div>
						<div style="padding:0 16px;">
							<div style="height:40px;line-height:40px;font-size:14px;">Первая строка ушла под шапку</div>
							<div style="height:40px;line-height:40px;font-size:14px;">Вторая строка видима</div>
							<div style="height:40px;line-height:40px;font-size:14px;">Третья строка видима</div>
							<div style="height:260px;padding-top:16px;font-size:14px;">Длинное тело для скролла</div>
						</div>
					</div>
				</div>
				<script>
					document.getElementById("scroller").scrollTop = 44;
				</script>
			</body>
			</html>
		`);
		const stickyScrollMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(
			stickyScrollMetrics.textCollisionsCount,
			0,
			`Scrolled-under text beneath opaque sticky header must NOT trigger false TEXT_OVERLAP, got: ${JSON.stringify(stickyScrollMetrics.textCollisions)}`,
		);

		// DEV_ERROR_LEAK ("Backend unavailable") + EMPTY_MAIN_SKELETON check
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#090f0e;color:#e2e8f0;font-family:sans-serif;">
				<main style="min-height:100vh;padding:24px;"></main>
			</body>
			</html>
		`);
		const emptyMainMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: true, theme: "dark" });
		assert.equal(emptyMainMetrics.emptyMainDetected, true, "Expected empty <main> skeleton to trigger emptyMainDetected");
		const emptyMainReport = evaluateDomXrayReport(emptyMainMetrics, { state: "mob_dark" });
		assert.ok(
			emptyMainReport.blockers.some((b) => b.code === "EMPTY_MAIN_SKELETON"),
			"Expected EMPTY_MAIN_SKELETON blocker on blank <main>",
		);

		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<main style="padding:24px;">
					<p>Не удалось загрузить филиалы: Backend unavailable</p>
				</main>
			</body>
			</html>
		`);
		const leakMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(leakMetrics.emptyMainDetected, false, "Non-empty <main> must not trigger emptyMainDetected");
		const leakReport = evaluateDomXrayReport(leakMetrics, { state: "pc_light" });
		assert.ok(
			leakReport.blockers.some((b) => b.code === "UI_TEXT_LEAK_DEV_ERROR_LEAK"),
			"Expected UI_TEXT_LEAK_DEV_ERROR_LEAK blocker for 'Backend unavailable'",
		);

		// Guard-Hardener V8: overflow-x: auto horizontal strip must NOT false-positive viewportClippedControls,
		// while non-scrolling grid/card spill (Detox-E R1: tooth buttons & 4 theme cards) MUST be caught.
		await page.setViewportSize({ width: 390, height: 844 });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:12px;background:#ffffff;color:#0f172a;font-family:sans-serif;box-sizing:border-box;">
				<div style="width:366px;overflow-x:auto;display:flex;gap:8px;white-space:nowrap;">
					<button type="button" style="flex:0 0 auto;min-width:140px;height:44px;">Сценарий 1</button>
					<button type="button" style="flex:0 0 auto;min-width:140px;height:44px;">Сценарий 2</button>
					<button type="button" style="flex:0 0 auto;min-width:140px;height:44px;">Сценарий 3</button>
					<button type="button" style="flex:0 0 auto;min-width:140px;height:44px;">Сценарий 4</button>
				</div>
			</body>
			</html>
		`);
		const scrollStripMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: true, theme: "light" });
		assert.equal(
			scrollStripMetrics.viewportClippedControlsCount,
			0,
			`Horizontal overflow-x: auto strip must NOT trigger false viewportClippedControls, got: ${JSON.stringify(scrollStripMetrics.viewportClippedControls)}`,
		);
		assert.equal(
			scrollStripMetrics.containerOverflowControlsCount,
			0,
			`Horizontal overflow-x: auto strip must NOT trigger false containerOverflowControls, got: ${JSON.stringify(scrollStripMetrics.containerOverflowControls)}`,
		);

		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:12px;background:#ffffff;color:#0f172a;font-family:sans-serif;box-sizing:border-box;">
				<div class="rounded-xl border" style="width:240px;padding:8px;border:1px solid #cbd5e1;overflow:hidden;">
					<div class="grid" style="display:grid;grid-template-columns:repeat(4, 145px);gap:8px;">
						<button type="button" style="width:145px;height:44px;">Тема 1</button>
						<button type="button" style="width:145px;height:44px;">Тема 2</button>
						<button type="button" style="width:145px;height:44px;">Тема 3</button>
						<button type="button" style="width:145px;height:44px;">Тема 4</button>
					</div>
				</div>
			</body>
			</html>
		`);
		const detoxGridMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: true, theme: "light" });
		assert.ok(
			detoxGridMetrics.containerOverflowControlsCount >= 1,
			`Non-scrolling 4x145px grid overflowing 240px card MUST trigger containerOverflowControls, got 0`,
		);
		const detoxGridReport = evaluateDomXrayReport(detoxGridMetrics, { state: "mob_light" });
		assert.ok(
			detoxGridReport.blockers.some((b) => b.code === "CONTAINER_OVERFLOW_CONTROLS"),
			"Expected CONTAINER_OVERFLOW_CONTROLS blocker on Detox-E R1 overflowing grid",
		);

		// Guard-Hardener V9 (a..g): all 7 HelpOrphans R1 / SettingsPrefs R1 live DOM X-Ray probes
		await page.setViewportSize({ width: 390, height: 844 });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:12px;background:#ffffff;color:#0f172a;font-family:sans-serif;box-sizing:border-box;">
				<div role="dialog" aria-modal="true" data-dente-modal-surface="true" style="width:366px;height:520px;display:flex;flex-direction:column;border:1px solid #cbd5e1;overflow:hidden;">
					<div data-dente-modal-body="true" id="v9-body" style="flex:1;overflow-y:auto;height:360px;max-height:360px;">
						<h2 style="margin:0;height:36px;line-height:36px;font-size:16px;">Заголовок статьи ушёл за сгиб</h2>
						<!-- (a) inner ellipsis inside DenteButton-like span.truncate -->
						<button type="button" style="width:120px;height:44px;display:inline-flex;align-items:center;padding:0 8px;">
							<span class="truncate" style="display:block;width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Длинный текст темы оформления клиники</span>
						</button>
						<!-- (b) clipped input placeholder -->
						<input type="text" placeholder="Введите длинный адрес электронной почты администратора" style="width:140px;height:44px;padding:0 12px;font-size:14px;box-sizing:border-box;" />
						<!-- (c) collapsed <=44px card button with nowrap block child -->
						<button type="button" style="width:220px;height:44px;display:inline-flex;align-items:center;overflow:hidden;padding:0 12px;">
							<span style="display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;">
								<div>Изумрудная тема</div>
								<div>Спокойный тёмный фон</div>
							</span>
						</button>
						<!-- (d) double vertical scroll inner pane -->
						<div id="v9-inner" style="width:320px;height:140px;overflow-y:auto;border:1px solid #e2e8f0;">
							<div style="height:360px;">Внутренний длинный контент</div>
						</div>
						<!-- (f) overflow:hidden cutting CTA button -->
						<div style="width:320px;height:52px;overflow:hidden;position:relative;">
							<button type="button" style="margin-top:26px;height:44px;width:160px;">Обрезанная кнопка</button>
						</div>
						<!-- (g) unreadable SVG micro-text (<8px on 390x844) -->
						<svg viewBox="0 0 1200 400" style="width:320px;height:110px;">
							<text x="10" y="50" font-size="18">Мелкая подпись</text>
						</svg>
						<!-- decorative icon SVG with aria-hidden must NOT be flagged -->
						<svg aria-hidden="true" viewBox="0 0 24 24" style="width:60px;height:60px;">
							<text x="2" y="10" font-size="2">X</text>
						</svg>
						<div style="height:260px;">Хвост для скролла тела модалки</div>
					</div>
					<footer class="modal-footer" style="height:64px;flex-shrink:0;display:flex;align-items:center;justify-content:flex-end;">
						<button type="button" style="height:44px;padding:0 14px;">Готово</button>
					</footer>
				</div>
				<script>
					document.getElementById("v9-body").scrollTop = 42;
				</script>
			</body>
			</html>
		`);
		const v9DirtyMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: true, theme: "light" });
		assert.ok(v9DirtyMetrics.innerEllipsisControlsCount >= 1, "V9(a): expected innerEllipsisControls");
		assert.ok(v9DirtyMetrics.placeholderClippingCount >= 1, "V9(b): expected placeholderClipping");
		assert.ok(v9DirtyMetrics.collapsedCardButtonsCount >= 1, "V9(c): expected collapsedCardButtons");
		assert.ok(v9DirtyMetrics.doubleVerticalScrollModalsCount >= 1, "V9(d): expected doubleVerticalScrollModals");
		assert.ok(v9DirtyMetrics.scrolledTopHiddenHeadersCount >= 1, "V9(e): expected scrolledTopHiddenHeaders");
		assert.ok(v9DirtyMetrics.footerOrScrollerClippedCtasCount >= 1, "V9(f): expected footerOrScrollerClippedCtas");
		assert.equal(v9DirtyMetrics.unreadableSvgTextCount, 1, "V9(g): expected exactly 1 unreadableSvgText (aria-hidden spared)");

		const v9DirtyReport = evaluateDomXrayReport(v9DirtyMetrics, { state: "mob_light" });
		const v9Codes = new Set(v9DirtyReport.blockers.map((b) => b.code));
		for (const expected of [
			"INNER_ELLIPSIS_IN_CONTROL",
			"PLACEHOLDER_CLIPPED",
			"COLLAPSED_CARD_BUTTON",
			"DOUBLE_VERTICAL_SCROLL",
			"SCROLLED_TOP_HIDDEN_HEADER",
			"CTA_CLIPPED_BY_SCROLLER_OR_FOOTER",
			"UNREADABLE_SVG_MICROTEXT",
		]) {
			assert.ok(v9Codes.has(expected), `Missing V9 Chromium blocker ${expected}, got: ${[...v9Codes].join(", ")}`);
		}

		// Negative 0-FP check: clean mobile modal with scrollTop=0, multiline card, readable SVG, wide placeholder,
		// AND intentionally mid-scrolled list cutting a card in the middle MUST NOT trigger V9(f)!
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:12px;background:#ffffff;color:#0f172a;font-family:sans-serif;box-sizing:border-box;">
				<div role="dialog" aria-modal="true" data-dente-modal-surface="true" style="width:366px;height:640px;display:flex;flex-direction:column;border:1px solid #cbd5e1;overflow:hidden;">
					<div data-dente-modal-body="true" style="flex:1;overflow-y:auto;padding:12px;box-sizing:border-box;">
						<h2 style="margin:0 0 8px 0;font-size:16px;">Чистая модалка</h2>
						<button type="button" style="width:180px;height:44px;display:inline-flex;align-items:center;padding:0 12px;">
							<span class="truncate" style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Открыть карту</span>
						</button>
						<input type="text" placeholder="Поиск пациента" style="width:300px;height:44px;padding:0 12px;font-size:14px;box-sizing:border-box;" />
						<button type="button" style="width:260px;min-height:68px;display:flex;flex-direction:column;align-items:flex-start;padding:12px;">
							<div>Изумрудная тема</div>
							<div>Спокойный тёмный фон</div>
						</button>
						<svg viewBox="0 0 320 120" style="width:320px;height:120px;">
							<text x="10" y="40" font-size="14">Читаемая подпись</text>
						</svg>
						<div style="height:500px;margin-top:8px;">
							<button type="button" style="height:44px;margin-top:200px;">Средняя кнопка в длинном списке</button>
						</div>
					</div>
					<footer class="modal-footer" style="height:64px;flex-shrink:0;display:flex;align-items:center;justify-content:flex-end;">
						<button type="button" style="height:44px;padding:0 14px;">Сохранить</button>
					</footer>
				</div>
			</body>
			</html>
		`);
		const v9CleanMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: true, theme: "light" });
		assert.equal(v9CleanMetrics.innerEllipsisControlsCount, 0);
		assert.equal(v9CleanMetrics.placeholderClippingCount, 0);
		assert.equal(v9CleanMetrics.collapsedCardButtonsCount, 0);
		assert.equal(v9CleanMetrics.doubleVerticalScrollModalsCount, 0);
		assert.equal(v9CleanMetrics.scrolledTopHiddenHeadersCount, 0);
		assert.equal(v9CleanMetrics.footerOrScrollerClippedCtasCount, 0);
		assert.equal(v9CleanMetrics.unreadableSvgTextCount, 0);
	} finally {
		await browser.close();
	}
});

test("Guard-Hardener V13: empty/invisible button, mobile matryoshka, input value clipped, photo-protocol-header, height mismatch, partial last row, and intermediate sweep (pos + neg)", async () => {
	const executablePath = resolveBrowserBin();
	const browser = await chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {}),
		args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
	});

	try {
		const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

		// 1. Desktop positives: EMPTY_OR_INVISIBLE_BUTTON, INPUT_VALUE_CLIPPED, CONTROL_HEIGHT_MISMATCH, .photo-protocol-header, PARTIAL_CLIPPED_LAST_ROW
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:0;background:#ffffff;color:#0f172a;font-family:sans-serif;box-sizing:border-box;">
				<div class="photo-protocol-header" style="height:64px;width:100%;padding:0 16px;display:flex;align-items:center;border-bottom:1px solid #e2e8f0;box-sizing:border-box;">
					<span>Фотопротокол</span>
				</div>
				<main style="padding:16px;box-sizing:border-box;">
					<button id="blank-btn" type="button" style="width:36px;height:36px;background:#fff;border:1px solid #cbd5e1;"></button>
					<button id="invis-btn" type="button" style="height:36px;padding:0 14px;background:#0f766e;color:#0f766e;border:none;">Сохранить</button>
					<button id="icon-only-ok" type="button" style="width:36px;height:36px;background:#fff;border:1px solid #cbd5e1;display:inline-flex;align-items:center;justify-content:center;">
						<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="#0f172a" /></svg>
					</button>
					<form style="display:flex;align-items:center;gap:8px;margin-top:12px;">
						<input id="clip-inp" type="text" value="Проверка связи из DENTE CRM" style="width:150px;height:32px;padding:0 8px;font-size:14px;box-sizing:border-box;" />
						<button id="mismatch-btn" type="button" style="height:36px;padding:0 12px;background:#0f766e;color:#ffffff;border:none;font-size:14px;">Отправить</button>
					</form>
					<div id="clip-table-wrap" style="margin-top:12px;width:480px;height:180px;overflow-y:auto;border:1px solid #cbd5e1;">
						<table style="width:100%;border-collapse:collapse;">
							<thead><tr><th style="height:28px;text-align:left;">Этап</th></tr></thead>
							<tbody>
								${Array.from({ length: 7 }, (_, i) => `<tr style="height:40px;"><td>Этап лечения ${i + 1}</td></tr>`).join("")}
							</tbody>
						</table>
					</div>
					<div id="long-scroll-wrap" style="margin-top:12px;width:480px;height:180px;overflow-y:auto;border:1px solid #cbd5e1;">
						<table style="width:100%;border-collapse:collapse;">
							<tbody>
								${Array.from({ length: 12 }, (_, i) => `<tr style="height:40px;"><td>Лента ${i + 1}</td></tr>`).join("")}
							</tbody>
						</table>
					</div>
					<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:12px;">
						<div class="card-header" style="height:40px;background:#f8fafc;">Карточка 1</div>
						<div class="card-header" style="height:40px;background:#f8fafc;">Карточка 2</div>
						<div class="card-header" style="height:40px;background:#f8fafc;">Карточка 3</div>
					</div>
				</main>
			</body>
			</html>
		`);

		const v13DesktopDirty = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(v13DesktopDirty.topChromeHeightPx, 64, "Expected .photo-protocol-header (64px) to be counted in topChromeHeightPx");
		assert.equal(
			v13DesktopDirty.topChromeElements.some((h) => h.selector.includes("card-header") || h.selector.startsWith("th")),
			false,
			"card-header and th must be excluded from topChromeElements",
		);
		assert.equal(v13DesktopDirty.emptyOrInvisibleButtonsCount, 2, `Expected blank + #0f766e/#0f766e invisible button, got: ${JSON.stringify(v13DesktopDirty.emptyOrInvisibleButtons)}`);
		assert.ok(v13DesktopDirty.emptyOrInvisibleButtons.some((b) => b.reason === "EMPTY_BUTTON_NO_LABEL_OR_ICON"));
		assert.ok(v13DesktopDirty.emptyOrInvisibleButtons.some((b) => b.reason === "INVISIBLE_TEXT_CONTRAST" && b.contrastRatio < 2));
		assert.ok(v13DesktopDirty.inputValueClippedCount >= 1, "Expected clipped input value 'Проверка связи из DENTE CRM'");
		assert.equal(v13DesktopDirty.controlHeightMismatchesCount, 1, `Expected 32px vs 36px mismatch, got: ${JSON.stringify(v13DesktopDirty.controlHeightMismatches)}`);
		assert.equal(v13DesktopDirty.partialClippedLastRowsCount, 1, `Expected ONLY the 7-row table (not 12-row scroll feed) to flag partial clipped row, got: ${JSON.stringify(v13DesktopDirty.partialClippedLastRows)}`);

		const v13DesktopReport = evaluateDomXrayReport(v13DesktopDirty, { state: "pc_light" });
		const v13DesktopCodes = new Set(v13DesktopReport.blockers.map((b) => b.code));
		for (const expected of [
			"EMPTY_OR_INVISIBLE_BUTTON",
			"INPUT_VALUE_CLIPPED",
			"CONTROL_HEIGHT_MISMATCH",
			"PARTIAL_CLIPPED_LAST_ROW",
		]) {
			assert.ok(v13DesktopCodes.has(expected), `Missing V13 desktop blocker ${expected}, got: ${[...v13DesktopCodes].join(", ")}`);
		}

		// 2. Mobile 390x844 positive: MOBILE_BORDER_MATRYOSHKA (div matryoshka depth >= 3 & loss >= 96, PLUS standalone narrow full-width <form> < 290px)
		await page.setViewportSize({ width: 390, height: 844 });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:0;background:#ffffff;color:#0f172a;font-family:sans-serif;box-sizing:border-box;">
				<main style="padding:16px;box-sizing:border-box;">
					<div style="border:1px solid #cbd5e1;padding:16px;box-sizing:border-box;">
						<div style="border:1px solid #cbd5e1;padding:16px;box-sizing:border-box;">
							<div id="matryoshka-box" style="border:1px solid #cbd5e1;padding:16px;box-sizing:border-box;">
								<input type="text" value="Ок" style="width:100%;height:44px;box-sizing:border-box;padding:0 12px;" />
							</div>
						</div>
					</div>
					<form id="narrow-form" style="margin-top:16px;border:1px solid #cbd5e1;padding:12px;width:260px;box-sizing:border-box;">
						<input type="text" value="Ок" style="width:100%;height:44px;box-sizing:border-box;padding:0 12px;" />
					</form>
				</main>
			</body>
			</html>
		`);
		const v13MobileDirty = await page.evaluate(runDomXrayProbeInPage, { isMobile: true, theme: "light" });
		assert.ok(
			v13MobileDirty.mobileBorderMatryoshka.some((m) => m.reason === "BORDER_MATRYOSHKA" && m.borderDepth >= 3 && m.lossPx >= 96),
			`Expected BORDER_MATRYOSHKA (depth>=3, loss>=96) at 390px, got: ${JSON.stringify(v13MobileDirty.mobileBorderMatryoshka)}`,
		);
		assert.ok(
			v13MobileDirty.mobileBorderMatryoshka.some((m) => m.reason === "NARROW_FULLWIDTH_FORM" && m.widthPx < 290),
			`Expected NARROW_FULLWIDTH_FORM (<290px) at 390px, got: ${JSON.stringify(v13MobileDirty.mobileBorderMatryoshka)}`,
		);
		const v13MobileReport = evaluateDomXrayReport(v13MobileDirty, { state: "mobile_light" });
		assert.ok(v13MobileReport.blockers.some((b) => b.code === "MOBILE_BORDER_MATRYOSHKA"));

		// 3. Clean desktop + mobile negative fixture + runIntermediateViewportXraySweep (1280x720, 768x1024, viewport restored)
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:16px;background:#ffffff;color:#0f172a;font-family:sans-serif;box-sizing:border-box;">
				<header style="height:56px;display:flex;align-items:center;border-bottom:1px solid #e2e8f0;">
					<h1 style="margin:0;font-size:18px;">Чистый экран</h1>
				</header>
				<main style="padding-top:16px;">
					<form style="display:flex;align-items:center;gap:8px;width:100%;">
						<input type="text" value="Проверка" style="width:260px;height:36px;padding:0 12px;font-size:14px;box-sizing:border-box;" />
						<input type="password" value="очень-длинный-пароль-который-не-проверяется" style="width:120px;height:36px;padding:0 12px;font-size:14px;box-sizing:border-box;" />
						<button type="button" style="height:36px;padding:0 14px;background:#0f766e;color:#ffffff;border:none;border-radius:8px;font-size:14px;">Сохранить</button>
					</form>
					<div style="margin-top:12px;width:100%;height:300px;overflow-y:auto;border:1px solid #cbd5e1;">
						<table style="width:100%;border-collapse:collapse;">
							<tbody>
								${Array.from({ length: 5 }, (_, i) => `<tr style="height:40px;"><td>Чистая строка ${i + 1}</td></tr>`).join("")}
							</tbody>
						</table>
					</div>
					<div id="scrolled-table-wrap" style="margin-top:12px;width:100%;height:140px;overflow-y:auto;border:1px solid #cbd5e1;">
						<table style="width:100%;border-collapse:collapse;">
							<tbody>
								${Array.from({ length: 7 }, (_, i) => `<tr style="height:40px;"><td>Прокрученная строка ${i + 1}</td></tr>`).join("")}
							</tbody>
						</table>
					</div>
				</main>
				<script>
					document.getElementById("scrolled-table-wrap").scrollTop = 25;
				</script>
			</body>
			</html>
		`);
		const v13CleanDesktop = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(v13CleanDesktop.emptyOrInvisibleButtonsCount, 0);
		assert.equal(v13CleanDesktop.inputValueClippedCount, 0);
		assert.equal(v13CleanDesktop.controlHeightMismatchesCount, 0);
		assert.equal(v13CleanDesktop.partialClippedLastRowsCount, 0);
		assert.equal(v13CleanDesktop.mobileBorderMatryoshkaCount, 0);

		const sweep = await runIntermediateViewportXraySweep(page, { theme: "light", screenName: "clean_v13" });
		assert.equal(sweep.passed, true, `Expected clean intermediate sweep to pass, got: ${JSON.stringify(sweep)}`);
		assert.deepEqual(sweep.viewports.map((v) => `${v.viewport.width}x${v.viewport.height}`), ["1280x720", "768x1024"]);
		assert.equal(sweep.viewports[0].failureScreenshotPath, undefined, "Clean sweep must not write PNG files");
		assert.equal(sweep.viewports[0].xOverflow, 0);
		assert.equal(sweep.viewports[0].emptyButtons, 0);
		assert.equal(sweep.viewports[0].matryoshka, 0);
		assert.equal(sweep.viewports[0].heightMismatch, 0);
		assert.equal(sweep.viewports[0].clippedBottom, 0);
		assert.equal(sweep.viewports[0].inputValueClipped, 0);
		assert.deepEqual(page.viewportSize(), { width: 1440, height: 900 }, "Sweep must restore original viewport");

		// Clean mobile 1-border form must NOT trigger MOBILE_BORDER_MATRYOSHKA
		await page.setViewportSize({ width: 390, height: 844 });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:12px;background:#ffffff;color:#0f172a;font-family:sans-serif;box-sizing:border-box;">
				<form style="border:1px solid #cbd5e1;padding:12px;width:100%;box-sizing:border-box;">
					<input type="text" value="Ок" style="width:100%;height:44px;box-sizing:border-box;padding:0 12px;" />
				</form>
			</body>
			</html>
		`);
		const v13CleanMobile = await page.evaluate(runDomXrayProbeInPage, { isMobile: true, theme: "light" });
		assert.equal(v13CleanMobile.mobileBorderMatryoshkaCount, 0);

		// COLLAPSED_CARD_BUTTON precision: tablet 768x1024 icon-rail buttons and 32px horizontal pills = 0 FP,
		// while a genuinely collapsed stacked card button MUST still fail!
		await page.setViewportSize({ width: 768, height: 1024 });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:12px;background:#ffffff;color:#0f172a;font-family:sans-serif;box-sizing:border-box;">
				<button type="button" aria-label="Пульт клиники" title="Пульт клиники" style="width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;padding:0;border:1px solid #cbd5e1;background:#fff;">
					<span style="display:inline-flex;align-items:center;">
						<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="#0f766e" /></svg>
						<span style="display:none;">Клиника онлайн</span>
					</span>
				</button>
				<button type="button" aria-label="Светлая тема" title="Светлая тема" style="width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;padding:0;border:1px solid #cbd5e1;background:#fff;">
					<svg width="16" height="16" viewBox="0 0 16 16"><rect width="12" height="12" x="2" y="2" fill="#0f172a" /></svg>
					<span style="display:none;">Светлая</span>
				</button>
			</body>
			</html>
		`);
		const railClean = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(
			railClean.collapsedCardButtonsCount,
			0,
			`Collapsed 768x1024 icon-rail buttons with display:none labels must NOT trigger COLLAPSED_CARD_BUTTON, got: ${JSON.stringify(railClean.collapsedCardButtons)}`,
		);

		await page.setViewportSize({ width: 1280, height: 720 });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:12px;background:#ffffff;color:#0f172a;font-family:sans-serif;box-sizing:border-box;">
				<button type="button" style="height:32px;padding:0 10px;display:inline-flex;align-items:center;overflow:hidden;border:1px solid #cbd5e1;background:#fff;">
					<span style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
						<span>Всего: </span><strong>7</strong>
					</span>
				</button>
				<button type="button" style="height:32px;width:160px;padding:0 10px;display:inline-flex;align-items:center;overflow:hidden;border:1px solid #cbd5e1;background:#fff;">
					<span style="display:flex;align-items:center;justify-content:space-between;width:100%;gap:8px;white-space:nowrap;overflow:hidden;">
						<div style="display:flex;align-items:center;gap:4px;"><span>Клиника онлайн</span></div>
						<div style="display:flex;align-items:center;"><svg width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="5" fill="#10b981" /></svg></div>
					</span>
				</button>
				<button type="button" style="width:220px;height:44px;display:inline-flex;align-items:center;overflow:hidden;padding:0 12px;border:1px solid #cbd5e1;background:#fff;">
					<span style="display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;">
						<div>Верхняя строка</div>
						<div>Нижняя строка</div>
					</span>
				</button>
			</body>
			</html>
		`);
		const pillVsCard = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(
			pillVsCard.collapsedCardButtonsCount,
			1,
			`Expected ONLY the stacked 44px card (not horizontal 32px pills) to flag COLLAPSED_CARD_BUTTON, got: ${JSON.stringify(pillVsCard.collapsedCardButtons)}`,
		);
		assert.ok(pillVsCard.collapsedCardButtons[0].text.includes("Верхняя строка"));

		// aria-labelledby resolver (WCAG DenteSwitch): valid non-empty label = 0 FP; missing/empty target = MUST flag!
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:12px;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<span id="sw-lbl-ok">Включить уведомления</span>
				<span id="sw-lbl-empty">   </span>
				<button id="sw-ok" type="button" role="switch" aria-checked="true" aria-labelledby="sw-lbl-ok" style="width:44px;height:28px;border-radius:999px;background:#0f766e;border:none;"></button>
				<button id="sw-multi-ok" type="button" role="switch" aria-checked="false" aria-labelledby="missing-id sw-lbl-ok" style="width:44px;height:28px;border-radius:999px;background:#cbd5e1;border:none;"></button>
				<button id="sw-empty-lbl" type="button" role="switch" aria-checked="false" aria-labelledby="sw-lbl-empty" style="width:44px;height:28px;border-radius:999px;background:#cbd5e1;border:none;"></button>
				<button id="sw-missing-lbl" type="button" role="switch" aria-checked="false" aria-labelledby="does-not-exist" style="width:44px;height:28px;border-radius:999px;background:#cbd5e1;border:none;"></button>
			</body>
			</html>
		`);
		const labelledByMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		const emptyIds = labelledByMetrics.emptyOrInvisibleButtons.map((b) => b.selector);
		assert.equal(labelledByMetrics.emptyOrInvisibleButtonsCount, 2, `Expected ONLY empty/missing aria-labelledby buttons to fail, got: ${JSON.stringify(emptyIds)}`);
		assert.ok(emptyIds.some((s) => s.includes("#sw-empty-lbl")), "aria-labelledby pointing to empty element must fail EMPTY_OR_INVISIBLE_BUTTON");
		assert.ok(emptyIds.some((s) => s.includes("#sw-missing-lbl")), "aria-labelledby pointing to missing id must fail EMPTY_OR_INVISIBLE_BUTTON");
		assert.equal(
			labelledByMetrics.iconButtonsMissingLabel.some((b) => b.selector.includes("#sw-ok") || b.selector.includes("#sw-multi-ok")),
			false,
			"Valid aria-labelledby switch must not trigger ICON_BUTTON_NO_LABEL",
		);
		assert.ok(
			labelledByMetrics.iconButtonsMissingLabel.some((b) => b.selector.includes("#sw-empty-lbl")),
			"Empty aria-labelledby target must still trigger ICON_BUTTON_NO_LABEL",
		);

		// HEADER_STACK_OVERFLOW precision: split-pane right entity card header is ignored,
		// while a genuine 3-tier stacked top header (>195px on PC) MUST still fail!
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<div style="display:flex;">
					<aside style="width:232px;height:900px;background:#f8fafc;flex-shrink:0;">Меню</aside>
					<main style="flex:1;min-width:0;">
						<header class="topbar" style="box-sizing:border-box;height:48px;background:#fff;border-bottom:1px solid #e2e8f0;">Верхняя панель</header>
						<header class="patients-header" style="box-sizing:border-box;height:56px;background:#fff;border-bottom:1px solid #e2e8f0;">Панель пациентов</header>
						<div style="display:flex;gap:16px;padding:12px;">
							<div style="width:300px;height:600px;background:#f8fafc;flex-shrink:0;">Список пациентов</div>
							<section class="patient-admin-panel" style="flex:1;min-width:0;">
								<div class="patient-top-header" data-testid="patient-top-header" style="height:120px;background:#fff;border:1px solid #e2e8f0;">
									Карточка выбранного пациента
								</div>
							</section>
						</div>
					</main>
				</div>
			</body>
			</html>
		`);
		const splitHeaderMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(
			splitHeaderMetrics.topChromeHeightPx,
			104,
			`Right split-pane patient-top-header must NOT inflate topChromeHeightPx (expected 104, got ${splitHeaderMetrics.topChromeHeightPx}: ${JSON.stringify(splitHeaderMetrics.topChromeElements)})`,
		);
		const splitHeaderReport = evaluateDomXrayReport(splitHeaderMetrics, { state: "patients_1440x900_light" });
		assert.equal(
			splitHeaderReport.blockers.some((b) => b.code === "HEADER_STACK_OVERFLOW"),
			false,
			"Split-pane patient detail header must not trigger false HEADER_STACK_OVERFLOW",
		);

		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<div style="display:flex;">
					<aside style="width:232px;height:900px;background:#f8fafc;flex-shrink:0;">Меню</aside>
					<main style="flex:1;min-width:0;">
						<header class="topbar" style="box-sizing:border-box;height:56px;background:#fff;border-bottom:1px solid #e2e8f0;">Шапка 1</header>
						<div class="page-header" style="box-sizing:border-box;height:80px;background:#fff;border-bottom:1px solid #e2e8f0;">Шапка 2</div>
						<div class="toolbar" style="box-sizing:border-box;height:90px;background:#fff;border-bottom:1px solid #e2e8f0;">Шапка 3</div>
					</main>
				</div>
			</body>
			</html>
		`);
		const stackedHeaderMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(stackedHeaderMetrics.topChromeHeightPx, 226, "Genuine 3-tier top header stack must report 226px");
		const stackedHeaderReport = evaluateDomXrayReport(stackedHeaderMetrics, { state: "stacked_1440x900_light" });
		assert.ok(
			stackedHeaderReport.blockers.some((b) => b.code === "HEADER_STACK_OVERFLOW"),
			"Genuine 3-tier >195px top header stack must still trigger HEADER_STACK_OVERFLOW",
		);
	} finally {
		await browser.close();
	}
});

test("Guard-Hardener V14: VERTICAL_TEXT_CRUSH and closed <details> Range FP (pos + neg in Chromium)", async () => {
	const executablePath = resolveBrowserBin();
	const browser = await chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {}),
		args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
	});

	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

		// 1. Positive VERTICAL_TEXT_CRUSH: patients_1280x720 (16px wide) & tablet 768x1024 (36px wide)
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:16px;background:#ffffff;color:#0f172a;font-family:sans-serif;box-sizing:border-box;">
				<div style="display:flex;gap:8px;align-items:flex-start;">
					<h2 id="crushed-name" style="width:16px;margin:0;font-size:16px;line-height:1.25;overflow-wrap:anywhere;">Смирнова Анна Сергеевна</h2>
					<a id="crushed-link" href="#plan" style="display:block;width:36px;font-size:14px;line-height:1.25;overflow-wrap:anywhere;">Итоговая смета лечения</a>
				</div>
			</body>
			</html>
		`);
		const crushDirty = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(crushDirty.verticalTextCrushCount, 2, `Expected 2 crushed columns, got: ${JSON.stringify(crushDirty.verticalTextCrush)}`);
		const crushReport = evaluateDomXrayReport(crushDirty, { state: "patients_1280x720_light" });
		assert.ok(crushReport.blockers.some((b) => b.code === "VERTICAL_TEXT_CRUSH"));

		// 2. Negative VERTICAL_TEXT_CRUSH: wide heading, rotated axis (self + ancestor), writing-mode vertical-rl,
		//    SVG axis label, stacked 3-row short calendar cell, icon-only button, and normal inline span (clientWidth===0 CSSOM trap).
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:24px;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<h1 style="margin:0 0 12px 0;font-size:20px;line-height:1.3;">Пациенты клиники</h1>
				<p><span id="inline-wide" style="font-size:14px;line-height:1.4;">Обычная строчная подпись пациента без сплющивания</span></p>
				<div style="display:flex;gap:24px;align-items:center;">
					<div style="width:28px;transform:rotate(-90deg);font-size:12px;line-height:1.2;">Выручка клиники</div>
					<div style="transform:rotate(-90deg);">
						<span style="display:block;width:28px;font-size:12px;line-height:1.2;">Ось графика сумма</span>
					</div>
					<div style="writing-mode:vertical-rl;width:24px;font-size:12px;line-height:1.2;">Вертикальная метка</div>
					<svg width="80" height="120" viewBox="0 0 80 120">
						<text x="10" y="60" font-size="12">Ось диаграммы</text>
					</svg>
					<div style="width:42px;text-align:center;border:1px solid #cbd5e1;padding:4px;">
						<div>12</div>
						<div>окт</div>
						<div>пн</div>
					</div>
					<button type="button" aria-label="Меню" style="width:36px;height:36px;">
						<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="#0f172a" /></svg>
					</button>
				</div>
			</body>
			</html>
		`);
		const crushClean = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(crushClean.verticalTextCrushCount, 0, `Expected 0 FP on legitimate labels/axes, got: ${JSON.stringify(crushClean.verticalTextCrush)}`);

		// Clean intermediate sweep reports verticalTextCrush === 0
		const sweepClean = await runIntermediateViewportXraySweep(page, { theme: "light", screenName: "v14_clean" });
		assert.equal(sweepClean.viewports[0].verticalTextCrush, 0);

		// 3. Closed <details:not([open])> Range FP vs open <details> & <summary> real overlap
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:16px;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<details id="closed-d">
					<summary>Подробности ссылки записи</summary>
					<div style="position:relative;width:280px;height:80px;">
						<span style="position:absolute;left:0;top:0;font-size:14px;">Скрытый текст внутри закрытого details один</span>
						<span style="position:absolute;left:10px;top:2px;font-size:14px;">Скрытый текст внутри закрытого details два</span>
					</div>
					<p style="width:14px;overflow-wrap:anywhere;">Скрытоесплющенноеслово</p>
				</details>
				<details id="closed-bare">Скрытый прямой текст в закрытом details</details>
				<details id="closed-outer">
					<summary>Внешний закрытый блок</summary>
					<details open>
						<summary>Внутренний открытый блок</summary>
						<div style="position:relative;width:260px;height:60px;">
							<span style="position:absolute;left:0;top:0;font-size:14px;">Невидимый наезд 1</span>
							<span style="position:absolute;left:8px;top:2px;font-size:14px;">Невидимый наезд 2</span>
						</div>
					</details>
				</details>
			</body>
			</html>
		`);
		const closedDetailsMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(
			closedDetailsMetrics.textCollisionsCount,
			0,
			`Closed <details> non-summary text must NOT trigger TEXT_OVERLAP, got: ${JSON.stringify(closedDetailsMetrics.textCollisions)}`,
		);
		assert.equal(
			closedDetailsMetrics.verticalTextCrushCount,
			0,
			`Closed <details> hidden content must NOT trigger VERTICAL_TEXT_CRUSH, got: ${JSON.stringify(closedDetailsMetrics.verticalTextCrush)}`,
		);

		// Open <details> with real overlap MUST still fail
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:16px;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<details open>
					<summary>Открытые подробности</summary>
					<div style="position:relative;width:280px;height:80px;">
						<span style="position:absolute;left:0;top:0;font-size:14px;">Открытый текст пересечение один</span>
						<span style="position:absolute;left:12px;top:2px;font-size:14px;">Открытый текст пересечение два</span>
					</div>
				</details>
			</body>
			</html>
		`);
		const openDetailsMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.ok(openDetailsMetrics.textCollisionsCount >= 1, "Real overlap inside OPEN <details> must still be caught");

		// Closed <details> whose VISIBLE <summary> itself contains an overlap MUST still fail
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:16px;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<details>
					<summary style="position:relative;width:280px;height:40px;display:block;">
						<span style="position:absolute;left:0;top:0;font-size:14px;">Наезд прямо в summary один</span>
						<span style="position:absolute;left:12px;top:2px;font-size:14px;">Наезд прямо в summary два</span>
					</summary>
					<p>Скрытый абзац</p>
				</details>
			</body>
			</html>
		`);
		const summaryOverlapMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.ok(summaryOverlapMetrics.textCollisionsCount >= 1, "Real overlap inside visible <summary> of closed <details> must still be caught");

		// 4. CONTROL_HEIGHT_MISMATCH: exclude position:absolute clear button overlaid inside <input>'s wrapper (ClinicInnSearchBlock),
		//    while still catching a real sibling row button with height mismatch (36px input vs 32px button).
		await page.setViewportSize({ width: 1280, height: 720 });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:16px;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<form style="display:flex;align-items:center;gap:8px;">
					<div class="relative" style="position:relative;display:inline-flex;align-items:center;">
						<input id="inn-input" type="text" value="7707083893" style="width:220px;height:36px;padding:0 32px 0 12px;font-size:14px;box-sizing:border-box;" />
						<button id="inn-clear" type="button" aria-label="Очистить ИНН" style="position:absolute;right:4px;top:4px;width:28px;height:28px;padding:0;border:none;background:transparent;">
							<svg width="14" height="14" viewBox="0 0 14 14"><path d="M3 3l8 8M11 3l-8 8" stroke="#475569" stroke-width="1.5" /></svg>
						</button>
					</div>
					<button id="inn-search-ok" type="button" style="height:36px;padding:0 12px;border:1px solid #cbd5e1;background:#fff;">Найти</button>
				</form>
			</body>
			</html>
		`);
		const overlayClearClean = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(
			overlayClearClean.controlHeightMismatchesCount,
			0,
			`Absolute in-field clear button must NOT trigger CONTROL_HEIGHT_MISMATCH, got: ${JSON.stringify(overlayClearClean.controlHeightMismatches)}`,
		);

		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:16px;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<form style="display:flex;align-items:center;gap:8px;">
					<div class="relative" style="position:relative;display:inline-flex;align-items:center;">
						<input id="inn-input-2" type="text" value="7707083893" style="width:220px;height:36px;padding:0 32px 0 12px;font-size:14px;box-sizing:border-box;" />
						<button id="inn-clear-2" type="button" aria-label="Очистить ИНН" style="position:absolute;right:4px;top:4px;width:28px;height:28px;padding:0;border:none;background:transparent;">
							<svg width="14" height="14" viewBox="0 0 14 14"><path d="M3 3l8 8M11 3l-8 8" stroke="#475569" stroke-width="1.5" /></svg>
						</button>
					</div>
					<button id="inn-search-bad" type="button" style="height:32px;padding:0 12px;border:1px solid #cbd5e1;background:#fff;">Найти</button>
				</form>
			</body>
			</html>
		`);
		const siblingMismatchDirty = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(
			siblingMismatchDirty.controlHeightMismatchesCount,
			1,
			`Expected sibling 32px button (not absolute clear icon) to fail CONTROL_HEIGHT_MISMATCH, got: ${JSON.stringify(siblingMismatchDirty.controlHeightMismatches)}`,
		);
		assert.ok(siblingMismatchDirty.controlHeightMismatches[0].buttonSelector.includes("#inn-search-bad"));
	} finally {
		await browser.close();
	}
});

test("Guard-Hardener V15: DenteInput nested absolute onClear/onVoice (0 FP + real pos) and STICKY_HEADER_SLICES_CONTENT (pos + neg in Chromium)", async () => {
	const executablePath = resolveBrowserBin();
	const browser = await chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {}),
		args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
	});

	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

		// 1a. DenteInput.tsx:113 exact wrapper shape: div.relative > input + div.absolute > button (static!) => 0 FP
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:16px;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<form style="display:flex;align-items:center;gap:8px;">
					<div class="relative flex items-center" style="position:relative;display:flex;align-items:center;width:280px;">
						<input id="dente-inp" type="text" value="Иванов" style="width:100%;height:36px;padding:0 64px 0 12px;box-sizing:border-box;font-size:14px;" />
						<div class="absolute right-1" style="position:absolute;right:4px;top:50%;transform:translateY(-50%);display:flex;align-items:center;gap:4px;">
							<button id="dente-clear" type="button" aria-label="Очистить поле" style="width:28px;height:28px;padding:0;border:none;background:transparent;">
								<svg width="14" height="14" viewBox="0 0 14 14"><path d="M3 3l8 8M11 3l-8 8" stroke="#475569" stroke-width="1.5" /></svg>
							</button>
							<button id="dente-voice" type="button" aria-label="Голосовой ввод" style="width:28px;height:28px;padding:0;border:none;background:transparent;">
								<svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="4" fill="#475569" /></svg>
							</button>
						</div>
					</div>
					<button id="dente-ok" type="button" style="height:36px;padding:0 12px;border:1px solid #cbd5e1;background:#fff;">Найти</button>
				</form>
			</body>
			</html>
		`);
		const denteClearClean = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(
			denteClearClean.controlHeightMismatchesCount,
			0,
			`DenteInput nested div.absolute > button (onClear/onVoice) must NOT trigger CONTROL_HEIGHT_MISMATCH, got: ${JSON.stringify(denteClearClean.controlHeightMismatches)}`,
		);

		// 1b. Sibling 32px button next to DenteInput wrapper + outer absolute popover sibling + non-absolute 28px button in same flex row MUST ALL fail
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:16px;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<form style="display:flex;align-items:center;gap:8px;">
					<div class="relative flex items-center" style="position:relative;display:flex;align-items:center;width:280px;">
						<input id="dente-inp-2" type="text" value="Иванов" style="width:100%;height:36px;padding:0 36px 0 12px;box-sizing:border-box;font-size:14px;" />
						<div class="absolute right-1" style="position:absolute;right:4px;top:50%;transform:translateY(-50%);display:flex;align-items:center;">
							<button id="dente-clear-2" type="button" aria-label="Очистить поле" style="width:28px;height:28px;padding:0;border:none;background:transparent;">
								<svg width="14" height="14" viewBox="0 0 14 14"><path d="M3 3l8 8M11 3l-8 8" stroke="#475569" stroke-width="1.5" /></svg>
							</button>
						</div>
					</div>
					<button id="sib-bad" type="button" style="height:32px;padding:0 12px;border:1px solid #cbd5e1;background:#fff;">Найти</button>
				</form>
				<div class="absolute" style="position:absolute;top:80px;left:16px;background:#fff;border:1px solid #cbd5e1;padding:8px;">
					<form style="display:flex;align-items:center;gap:8px;">
						<input id="pop-inp" type="text" value="Код" style="width:160px;height:36px;box-sizing:border-box;padding:0 8px;" />
						<button id="pop-bad" type="button" style="height:32px;padding:0 10px;border:1px solid #cbd5e1;background:#fff;">Ок</button>
					</form>
				</div>
				<div class="relative" style="position:relative;display:flex;align-items:center;gap:8px;margin-top:90px;">
					<input id="flat-inp" type="text" value="Тест" style="width:160px;height:36px;box-sizing:border-box;padding:0 8px;" />
					<button id="flat-bad" type="button" style="height:28px;padding:0 10px;border:1px solid #cbd5e1;background:#fff;">Сброс</button>
				</div>
			</body>
			</html>
		`);
		const mismatchesDirty = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		const badBtns = mismatchesDirty.controlHeightMismatches.map((m) => m.buttonSelector);
		assert.equal(mismatchesDirty.controlHeightMismatchesCount, 3, `Expected 3 real mismatches, got: ${JSON.stringify(badBtns)}`);
		assert.ok(badBtns.some((s) => s.includes("#sib-bad")), "Sibling 32px button next to DenteInput must fail");
		assert.ok(badBtns.some((s) => s.includes("#pop-bad")), "Button inside outer position:absolute popover must fail");
		assert.ok(badBtns.some((s) => s.includes("#flat-bad")), "Non-absolute 28px button next to 36px input must fail");

		// 2a. STICKY_HEADER_SLICES_CONTENT positive (desktop): fixed app-bar slices sticky settings panel (clinic_inn_empty_1440/1280)
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<header id="app-bar" style="position:fixed;top:0;left:0;right:0;height:56px;background:#ffffff;z-index:40;border-bottom:1px solid #e2e8f0;display:flex;align-items:center;padding:0 16px;">Верхняя панель</header>
				<main style="padding:16px;height:1400px;">
					<aside id="sticky-panel" style="position:sticky;top:0;width:320px;height:360px;background:#f8fafc;border:1px solid #cbd5e1;padding:12px;">
						<h2 style="margin:0 0 8px 0;font-size:16px;">Реквизиты клиники</h2>
						<p>ИНН и настройки</p>
					</aside>
				</main>
			</body>
			</html>
		`);
		const stickyPanelDirty = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.ok(
			stickyPanelDirty.stickyHeaderSlices.some((s) => s.reason === "STICKY_PANEL_CLIPPED_BY_BAR" && s.targetSelector.includes("#sticky-panel")),
			`Expected STICKY_PANEL_CLIPPED_BY_BAR, got: ${JSON.stringify(stickyPanelDirty.stickyHeaderSlices)}`,
		);
		const stickyPanelReport = evaluateDomXrayReport(stickyPanelDirty, { state: "clinic_inn_empty_1440", allowScrolledState: true });
		assert.ok(stickyPanelReport.blockers.some((b) => b.code === "STICKY_HEADER_SLICES_CONTENT"));

		// 2b. STICKY_HEADER_SLICES_CONTENT positive (mobile 390x844): sticky subheader slices heading & select (clinic_inn_mobile_390)
		await page.setViewportSize({ width: 390, height: 844 });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<div id="mob-scroll" style="height:844px;overflow-y:auto;">
					<header id="mob-sub" style="position:sticky;top:0;height:52px;width:100%;background:#ffffff;z-index:30;border-bottom:1px solid #e2e8f0;display:flex;align-items:center;justify-content:space-between;padding:0 12px;box-sizing:border-box;">
						<span>Назад</span><span>ИИ</span>
					</header>
					<section style="padding:16px;height:1400px;">
						<div style="height:10px;"></div>
						<h2 id="mob-title" style="margin:0;font-size:20px;line-height:28px;">Аккаунт клиники</h2>
						<div style="height:600px;"></div>
					</section>
				</div>
				<script>
					document.getElementById("mob-scroll").scrollTop = 38;
				</script>
			</body>
			</html>
		`);
		const stickyMobDirty = await page.evaluate(runDomXrayProbeInPage, { isMobile: true, theme: "light" });
		assert.ok(
			stickyMobDirty.stickyHeaderSlices.some((s) => s.reason === "HEADER_SLICES_CONTENT" && s.targetSelector.includes("#mob-title")),
			`Expected mobile HEADER_SLICES_CONTENT on #mob-title, got: ${JSON.stringify(stickyMobDirty.stickyHeaderSlices)}`,
		);
		const stickyMobReport = evaluateDomXrayReport(stickyMobDirty, { state: "clinic_inn_mobile_390" });
		assert.ok(stickyMobReport.blockers.some((b) => b.code === "STICKY_HEADER_SLICES_CONTENT"));

		// 2c. Negative: clean scrollTop=0 with proper padding-top, sticky panel top >= bar.bottom, separate scroll host below bar, and higher-z dropdown
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<header style="position:fixed;top:0;left:0;right:0;height:56px;background:#ffffff;z-index:30;border-bottom:1px solid #e2e8f0;display:flex;align-items:center;padding:0 16px;">Шапка</header>
				<main style="padding-top:64px;display:flex;gap:16px;">
					<aside style="position:sticky;top:64px;width:280px;height:360px;background:#f8fafc;border:1px solid #cbd5e1;padding:12px;">
						<h2 style="margin:0;font-size:16px;">Настройки</h2>
					</aside>
					<div id="separate-scroll" style="margin-top:0;height:400px;flex:1;overflow-y:auto;padding:12px;">
						<h2 style="margin:0 0 12px 0;font-size:20px;">Заголовок в отдельном скролле</h2>
						<div style="height:900px;">Контент</div>
					</div>
				</main>
				<div role="listbox" style="position:fixed;top:40px;left:200px;width:200px;height:120px;background:#fff;z-index:80;border:1px solid #cbd5e1;">
					<button type="button" style="height:36px;width:100%;">Пункт поверх шапки</button>
				</div>
				<script>
					document.getElementById("separate-scroll").scrollTop = 18;
				</script>
			</body>
			</html>
		`);
		const stickyClean = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(
			stickyClean.stickyHeaderSlicesCount,
			0,
			`Clean fixed header + offset sticky panel + separate scroll pane + high-z popover must have 0 FP, got: ${JSON.stringify(stickyClean.stickyHeaderSlices)}`,
		);
		const stickySweepClean = await runIntermediateViewportXraySweep(page, { theme: "light", screenName: "v15_clean" });
		assert.equal(stickySweepClean.viewports[0].stickyHeaderSlices, 0);
	} finally {
		await browser.close();
	}
});

test("Guard-Hardener V16: bare SVG button (Sparkles / close [X] / aria-hidden svg) blocks X-Ray via ICON_BUTTON_NO_LABEL while aria-label, title, and aria-labelledby pass", async () => {
	const executablePath = resolveBrowserBin();
	const browser = await chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {}),
		args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
	});

	try {
		const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:16px;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<main>
					<span id="copilot-lbl">Спросить ассистента</span>
					<button id="bare-sparkles" type="button" style="width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;">
						<svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 1l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#0f766e" /></svg>
					</button>
					<button id="bare-close" type="button" data-testid="modal-close" style="width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;">
						<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><path d="M3 3l10 10M13 3l-10 10" stroke="#0f172a" stroke-width="1.5" /></svg>
					</button>
					<button id="ok-aria" type="button" aria-label="Спросить ассистента" style="width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;">
						<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="#0f766e" /></svg>
					</button>
					<button id="ok-title" type="button" title="Закрыть" style="width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;">
						<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="#0f172a" /></svg>
					</button>
					<button id="ok-labelledby" type="button" aria-labelledby="copilot-lbl" style="width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;">
						<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="#0f766e" /></svg>
					</button>
					<input id="chk-ok" type="checkbox" />
				</main>
			</body>
			</html>
		`);
		const dirty = await page.evaluate(runDomXrayProbeInPage, { isMobile: true, theme: "light" });
		const badSelectors = dirty.iconButtonsMissingLabel.map((b) => b.selector);
		assert.equal(dirty.iconButtonsMissingLabelCount, 2, `Expected ONLY #bare-sparkles and #bare-close to fail, got: ${JSON.stringify(badSelectors)}`);
		assert.ok(badSelectors.some((s) => s.includes("#bare-sparkles")));
		assert.ok(badSelectors.some((s) => s.includes("#bare-close")));
		const report = evaluateDomXrayReport(dirty, { state: "lab_390_light" });
		assert.equal(report.passed, false);
		assert.ok(report.blockers.some((b) => b.code === "ICON_BUTTON_NO_LABEL"));

		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:16px;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<main>
					<span id="copilot-lbl-clean">Спросить ассистента</span>
					<button id="ok-aria-2" type="button" aria-label="Спросить ассистента" style="width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;">
						<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="#0f766e" /></svg>
					</button>
					<button id="ok-title-2" type="button" title="Закрыть" style="width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;">
						<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="#0f766e" /></svg>
					</button>
					<button id="ok-labelledby-2" type="button" aria-labelledby="copilot-lbl-clean" style="width:44px;height:44px;display:inline-flex;align-items:center;justify-content:center;">
						<svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="#0f766e" /></svg>
					</button>
					<input id="chk-ok-2" type="checkbox" />
				</main>
			</body>
			</html>
		`);
		const clean = await page.evaluate(runDomXrayProbeInPage, { isMobile: true, theme: "light" });
		assert.equal(clean.iconButtonsMissingLabelCount, 0);
		const cleanReport = evaluateDomXrayReport(clean, { state: "lab_390_light" });
		assert.equal(cleanReport.blockers.some((b) => b.code === "ICON_BUTTON_NO_LABEL"), false);
	} finally {
		await browser.close();
	}
});

test("Guard-Hardener V16: input innerW must NOT double-subtract pl-10/pr-10 padding on DenteInput (pos + neg in Chromium)", async () => {
	const executablePath = resolveBrowserBin();
	const browser = await chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {}),
		args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
	});

	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:16px;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<main>
					<input id="dente-fit" type="text" placeholder="Поиск" style="width:213px;height:36px;padding:0 40px;border:1px solid #cbd5e1;box-sizing:border-box;font-size:14px;" />
					<input id="dente-fit-val" type="text" value="Иванов И." style="width:213px;height:36px;padding:0 40px;border:1px solid #cbd5e1;box-sizing:border-box;font-size:14px;" />
					<input id="dente-clip-ph" type="text" placeholder="Очень длинная подсказка поля" style="width:213px;height:36px;padding:0 40px;border:1px solid #cbd5e1;box-sizing:border-box;font-size:14px;" />
					<input id="dente-clip-val" type="text" value="Слишком длинное значение поля" style="width:213px;height:36px;padding:0 40px;border:1px solid #cbd5e1;box-sizing:border-box;font-size:14px;" />
					<input id="dente-date-clip" type="date" placeholder="Очень длинная подсказка даты" style="width:213px;height:36px;padding:0 40px;border:1px solid #cbd5e1;box-sizing:border-box;font-size:14px;" />
				</main>
			</body>
			</html>
		`);
		const metrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(
			metrics.placeholderClipping.some((p) => p.selector.includes("#dente-fit")),
			false,
			`Fitting placeholder on 213px pl-10/pr-10 DenteInput must NOT false-positive (old bug computed 51px!): ${JSON.stringify(metrics.placeholderClipping)}`,
		);
		assert.equal(
			metrics.inputValueClipped.some((p) => p.selector.includes("#dente-fit-val")),
			false,
			`Fitting value on 213px pl-10/pr-10 DenteInput must NOT false-positive: ${JSON.stringify(metrics.inputValueClipped)}`,
		);
		const clippedPh = metrics.placeholderClipping.find((p) => p.selector.includes("#dente-clip-ph"));
		assert.ok(clippedPh, `Long placeholder on 213px pl-10/pr-10 DenteInput MUST fail, got: ${JSON.stringify(metrics.placeholderClipping)}`);
		assert.equal(clippedPh.availableWidthPx, 131, `Expected true availableWidthPx=131 (213-2-80), got ${clippedPh.availableWidthPx}`);
		const clippedVal = metrics.inputValueClipped.find((p) => p.selector.includes("#dente-clip-val"));
		assert.ok(clippedVal, `Long value on 213px pl-10/pr-10 DenteInput MUST fail, got: ${JSON.stringify(metrics.inputValueClipped)}`);
		assert.equal(clippedVal.availableWidthPx, 131, `Expected true availableWidthPx=131 (213-2-80), got ${clippedVal.availableWidthPx}`);
		const clippedDate = metrics.placeholderClipping.find((p) => p.selector.includes("#dente-date-clip"));
		assert.ok(clippedDate, "Long placeholder on padded date input must still be caught");
		assert.equal(clippedDate.availableWidthPx, 131, `Expected date availableWidthPx=131 (213-2-80), got ${clippedDate.availableWidthPx}`);
	} finally {
		await browser.close();
	}
});

test("Guard-Hardener V16: glassmorphic .topbar (rgba 0.7 + backdrop-filter) slicing scrolled search input and mobile subheader (pos + neg in Chromium)", async () => {
	const executablePath = resolveBrowserBin();
	const browser = await chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {}),
		args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
	});

	try {
		const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<header class="topbar" style="position:fixed;top:36px;left:280px;width:1160px;height:48px;background:rgba(255,255,255,0.72);backdrop-filter:blur(12px);z-index:25;border-bottom:1px solid #e2e8f0;box-sizing:border-box;">Topbar</header>
				<main style="margin-left:280px;padding-top:63px;height:1400px;">
					<input id="settings-search-sliced" type="text" placeholder="Поиск настроек" style="width:360px;height:36px;box-sizing:border-box;padding:0 12px;" />
				</main>
			</body>
			</html>
		`);
		const pcDirty = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.ok(
			pcDirty.stickyHeaderSlices.some((s) => s.reason === "HEADER_SLICES_CONTENT" && s.targetSelector.includes("#settings-search-sliced")),
			`Glassmorphic header.topbar must catch sliced search input (top=63 < bottom=84), got: ${JSON.stringify(pcDirty.stickyHeaderSlices)}`,
		);
		const pcReport = evaluateDomXrayReport(pcDirty, { state: "clinic_inn_empty_1440" });
		assert.ok(pcReport.blockers.some((b) => b.code === "STICKY_HEADER_SLICES_CONTENT"));

		await page.setViewportSize({ width: 390, height: 844 });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<header class="topbar" style="position:fixed;top:0;left:0;width:390px;height:52px;background:rgba(255,255,255,0.65);backdrop-filter:blur(12px);z-index:25;border-bottom:1px solid #e2e8f0;box-sizing:border-box;">Topbar</header>
				<div data-testid="mobile-settings-detail-subheader" style="position:relative;margin-top:17px;width:390px;height:53px;background:#fff;border-bottom:1px solid #e2e8f0;z-index:20;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box;">
					<span>Назад</span><span>Клиника</span>
				</div>
			</body>
			</html>
		`);
		const mobDirty = await page.evaluate(runDomXrayProbeInPage, { isMobile: true, theme: "light" });
		assert.ok(
			mobDirty.stickyHeaderSlices.some((s) => s.targetSelector.includes("mobile-settings-detail-subheader")),
			`Glassmorphic header.topbar must catch sliced mobile-settings-detail-subheader (top=17 < bottom=52), got: ${JSON.stringify(mobDirty.stickyHeaderSlices)}`,
		);

		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<header class="topbar" style="position:fixed;top:0;left:0;width:390px;height:52px;background:rgba(255,255,255,0.65);backdrop-filter:blur(12px);z-index:25;border-bottom:1px solid #e2e8f0;box-sizing:border-box;">Topbar</header>
				<div data-testid="mobile-settings-detail-subheader" style="position:relative;margin-top:52px;width:390px;height:53px;background:#fff;border-bottom:1px solid #e2e8f0;z-index:20;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box;">
					<span>Назад</span><span>Клиника</span>
				</div>
			</body>
			</html>
		`);
		const mobClean = await page.evaluate(runDomXrayProbeInPage, { isMobile: true, theme: "light" });
		assert.equal(mobClean.stickyHeaderSlicesCount, 0, `Clean subheader below glassmorphic topbar must have 0 FP, got: ${JSON.stringify(mobClean.stickyHeaderSlices)}`);
	} finally {
		await browser.close();
	}
});

test("Guard-Hardener V18: opaque sticky z-20 filters false TEXT_OVERLAP without blinding real collisions + navLastItemVisible telemetry", async () => {
	const executablePath = resolveBrowserBin();
	const browser = await chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {}),
		args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
	});

	try {
		// 1. Nested opaque sticky z-20 tab bar (plans-tab_scroll_768x1024 shape) + window scroll => 0 false TEXT_OVERLAP
		const page = await browser.newPage({ viewport: { width: 768, height: 1024 } });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<div style="padding:0 16px;">
					<div style="height:24px;">Верхний отступ</div>
					<div class="sticky-wrapper">
						<div style="position:sticky;top:0;z-index:20;height:48px;background:#ffffff;display:flex;align-items:center;border-bottom:1px solid #e2e8f0;">
							<span style="font-size:14px;font-weight:600;">План лечения · Оптимум</span>
						</div>
						<div style="margin-top:-12px;">
							<p style="margin:0;font-size:14px;line-height:24px;">Этап 1: Гигиена и санация полости рта</p>
							<p style="margin:0;font-size:14px;line-height:24px;">Этап 2: Терапевтическая подготовка</p>
						</div>
					</div>
					<div style="height:1200px;">Длинный контент</div>
				</div>
				<script>window.scrollTo(0, 32);</script>
			</body>
			</html>
		`);
		const stickyOk = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(
			stickyOk.textCollisionsCount,
			0,
			`Nested opaque sticky z-20 bar occluding scrolled-under text must NOT emit false TEXT_OVERLAP, got: ${JSON.stringify(stickyOk.textCollisions)}`,
		);

		// 2. Real collision #1: two overlapping texts INSIDE the same sticky z-20 bar => MUST still catch!
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<div style="position:sticky;top:0;z-index:20;height:48px;background:#ffffff;">
					<span style="position:absolute;left:16px;top:12px;font-size:14px;">Таб первый длинный</span>
					<span style="position:absolute;left:44px;top:14px;font-size:14px;">Таб второй наезд</span>
				</div>
			</body>
			</html>
		`);
		const insideStickyBad = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.ok(insideStickyBad.textCollisionsCount >= 1, "Overlap INSIDE same sticky z-20 bar MUST still be caught");

		// 3. Real collision #2: semi-transparent sticky bar (alpha 0.4) letting text bleed through => MUST still catch!
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<div style="position:sticky;top:0;z-index:20;height:48px;background:rgba(255,255,255,0.4);display:flex;align-items:center;">
					<span style="font-size:14px;">Прозрачная шапка</span>
				</div>
				<div style="margin-top:-42px;">
					<span style="font-size:14px;">Просвечивающий текст снизу</span>
				</div>
			</body>
			</html>
		`);
		const translucentBad = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.ok(translucentBad.textCollisionsCount >= 1, "Text overlapping semi-transparent sticky bar MUST still be caught");

		// 4. Real collision #3: higher z-index (z-30) text floating over sticky z-20 bar => MUST still catch!
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<div style="position:sticky;top:0;z-index:20;height:48px;background:#ffffff;display:flex;align-items:center;">
					<span style="font-size:14px;">Полоса табов снизу</span>
				</div>
				<div style="position:relative;z-index:30;margin-top:-42px;">
					<span style="font-size:14px;">Плавающий текст сверху z30</span>
				</div>
			</body>
			</html>
		`);
		const higherZBad = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.ok(higherZBad.textCollisionsCount >= 1, "Higher z-30 text overlapping sticky z-20 bar MUST still be caught");

		// 5. Real collision #4: normal non-sticky card overlap => MUST still catch!
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<div style="position:relative;width:300px;height:80px;">
					<span style="position:absolute;left:10px;top:10px;font-size:14px;">Первая строка карточки</span>
					<span style="position:absolute;left:30px;top:12px;font-size:14px;">Вторая строка наезд</span>
				</div>
			</body>
			</html>
		`);
		const normalBad = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.ok(normalBad.textCollisionsCount >= 1, "Normal non-sticky text collision MUST still be caught");

		// 6. navLastItemVisible telemetry: 1280x800 sidebar clipping last item by 4px vs fitting cleanly
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<aside class="sidebar" style="width:224px;height:800px;display:flex;flex-direction:column;box-sizing:border-box;">
					<div class="brand-mark" style="height:49px;flex-shrink:0;">DENTE</div>
					<nav style="height:600px;overflow-y:auto;display:flex;flex-direction:column;box-sizing:border-box;">
						<a class="nav-item" href="#schedule" style="display:flex;align-items:center;height:302px;flex-shrink:0;">Расписание</a>
						<a class="nav-item" href="#settings" style="display:flex;align-items:center;height:302px;flex-shrink:0;">Настройки</a>
					</nav>
					<div class="sidebar-footer" style="height:151px;flex-shrink:0;">Футер</div>
				</aside>
			</body>
			</html>
		`);
		const navClipped = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(navClipped.navLastItemVisible, false, "Expected navLastItemVisible=false when last item overflows nav by 4px");
		assert.equal(navClipped.navLastItemClippedPx, 4);
		assert.equal(navClipped.navLastItemBottom, 653);
		assert.equal(navClipped.navBottom, 649);
		assert.equal(navClipped.navLastItemText, "Настройки");
		assert.equal(navClipped.navCanScroll, true);
		const navWarnReport = evaluateDomXrayReport(navClipped, { state: "settings_1280x800" });
		assert.ok(navWarnReport.warnings.some((w) => w.code === "NAV_LAST_ITEM_CLIPPED"));

		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<aside class="sidebar" style="width:224px;height:800px;display:flex;flex-direction:column;box-sizing:border-box;">
					<div class="brand-mark" style="height:49px;flex-shrink:0;">DENTE</div>
					<nav style="height:600px;overflow-y:auto;display:flex;flex-direction:column;box-sizing:border-box;">
						<a class="nav-item" href="#schedule" style="display:flex;align-items:center;height:290px;flex-shrink:0;">Расписание</a>
						<a class="nav-item" href="#settings" style="display:flex;align-items:center;height:290px;flex-shrink:0;">Настройки</a>
					</nav>
					<div class="sidebar-footer" style="height:151px;flex-shrink:0;">Футер</div>
				</aside>
			</body>
			</html>
		`);
		const navClean = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(navClean.navLastItemVisible, true);
		assert.equal(navClean.navLastItemClippedPx, 0);
		assert.equal(navClean.navCanScroll, false);
		const navCleanReport = evaluateDomXrayReport(navClean, { state: "settings_1280x800" });
		assert.equal(navCleanReport.warnings.some((w) => w.code === "NAV_LAST_ITEM_CLIPPED"), false);
	} finally {
		await browser.close();
	}
});

test("Non-sticky [role='tablist'] inside [role='tabpanel'] avoids false HEADER_STACK_OVERFLOW while sticky tablist is still caught", async () => {
	const executablePath = resolveBrowserBin();
	const browser = await chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {}),
		args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
	});

	try {
		const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

		// Negative (0 FP): #settings/ai structure with non-sticky [role='tablist'] inside scrolling [role='tabpanel']
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<header class="topbar" style="box-sizing:border-box;height:48px;background:#fff;border-bottom:1px solid #e2e8f0;">Верхняя панель</header>
				<header class="page-header" style="box-sizing:border-box;height:56px;background:#fff;border-bottom:1px solid #e2e8f0;">Настройки клиники</header>
				<div role="tabpanel" aria-label="Ассистент и голос" style="height:600px;overflow-y:auto;padding:100px 24px 24px 24px;box-sizing:border-box;">
					<section style="border:1px solid #e2e8f0;border-radius:12px;padding:16px;">
						<div role="tablist" aria-label="Подразделы центра ассистента" style="box-sizing:border-box;display:flex;gap:16px;height:40px;align-items:center;border-bottom:1px solid #e2e8f0;">
							<button role="tab" type="button" style="height:36px;padding:0 8px;">Основные</button>
							<button role="tab" type="button" style="height:36px;padding:0 8px;">Навыки и правила</button>
						</div>
						<div style="height:900px;">Прокручиваемый контент настроек</div>
					</section>
				</div>
			</body>
			</html>
		`);
		const nonStickyMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(
			nonStickyMetrics.topChromeHeightPx,
			104,
			`Non-sticky [role='tablist'] inside [role='tabpanel'] must NOT inflate topChromeHeightPx (got ${nonStickyMetrics.topChromeHeightPx}: ${JSON.stringify(nonStickyMetrics.topChromeElements)})`,
		);
		const nonStickyReport = evaluateDomXrayReport(nonStickyMetrics, { state: "settings_ai_1440x900_light" });
		assert.equal(
			nonStickyReport.blockers.some((b) => b.code === "HEADER_STACK_OVERFLOW"),
			false,
			"Non-sticky [role='tablist'] inside [role='tabpanel'] must NOT trigger false HEADER_STACK_OVERFLOW",
		);

		// Positive (real catch): sticky [role='tablist'] (or inside sticky wrapper) inside [role='tabpanel'] MUST still fail!
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<header class="topbar" style="box-sizing:border-box;height:48px;background:#fff;border-bottom:1px solid #e2e8f0;">Верхняя панель</header>
				<header class="page-header" style="box-sizing:border-box;height:56px;background:#fff;border-bottom:1px solid #e2e8f0;">Настройки клиники</header>
				<div role="tabpanel" aria-label="Ассистент и голос" style="height:600px;overflow-y:auto;padding:100px 24px 24px 24px;box-sizing:border-box;">
					<div style="position:sticky;top:0;background:#fff;">
						<div role="tablist" aria-label="Липкие вкладки" style="box-sizing:border-box;display:flex;gap:16px;height:40px;align-items:center;border-bottom:1px solid #e2e8f0;">
							<button role="tab" type="button" style="height:36px;padding:0 8px;">Основные</button>
							<button role="tab" type="button" style="height:36px;padding:0 8px;">Навыки и правила</button>
						</div>
					</div>
					<div style="height:900px;">Прокручиваемый контент настроек</div>
				</div>
			</body>
			</html>
		`);
		const stickyMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(
			stickyMetrics.topChromeHeightPx,
			244,
			`Sticky-wrapped [role='tablist'] inside [role='tabpanel'] MUST still count toward topChromeHeightPx (got ${stickyMetrics.topChromeHeightPx})`,
		);
		const stickyReport = evaluateDomXrayReport(stickyMetrics, { state: "settings_ai_sticky_1440x900_light" });
		assert.ok(
			stickyReport.blockers.some((b) => b.code === "HEADER_STACK_OVERFLOW"),
			"Sticky [role='tablist'] inside [role='tabpanel'] pushing chrome to 244px MUST trigger HEADER_STACK_OVERFLOW",
		);

		// Bottom-sheet 88dvh modal (backdrop offset top=101px + header 60px = bottom 161px) MUST measure 60px, not 161px!
		// While a genuinely bloated 3-tier header inside that same bottom-sheet (60+52+48=160px > 125px) MUST still fail!
		await page.setViewportSize({ width: 390, height: 844 });
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<div class="dente-modal-backdrop" style="position:fixed;inset:0;z-index:100;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,0.6);">
					<div role="dialog" aria-modal="true" data-dente-modal-surface="true" style="width:100%;height:743px;max-height:88dvh;background:#fff;border-radius:24px 24px 0 0;overflow:hidden;display:flex;flex-direction:column;">
						<header style="box-sizing:border-box;height:60px;flex-shrink:0;display:flex;align-items:center;padding:0 16px;border-bottom:1px solid #e2e8f0;">
							<h2 style="margin:0;font-size:16px;">Кассовая смена</h2>
						</header>
						<div style="flex:1;padding:16px;">Контент смены</div>
					</div>
				</div>
			</body>
			</html>
		`);
		const sheetCleanMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: true, theme: "light" });
		assert.equal(
			sheetCleanMetrics.topChromeHeightPx,
			60,
			`88dvh bottom-sheet header (top=101, h=60) must report 60px chrome, not backdrop-offset 161px (got ${sheetCleanMetrics.topChromeHeightPx})`,
		);
		const sheetCleanReport = evaluateDomXrayReport(sheetCleanMetrics, { state: "sheet_390x844_light", viewport: { isMobile: true } });
		assert.equal(
			sheetCleanReport.blockers.some((b) => b.code === "HEADER_STACK_OVERFLOW"),
			false,
			"Clean 60px header in 88dvh bottom-sheet must NOT trigger HEADER_STACK_OVERFLOW",
		);

		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<div class="dente-modal-backdrop" style="position:fixed;inset:0;z-index:100;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,0.6);">
					<div role="dialog" aria-modal="true" data-dente-modal-surface="true" style="width:100%;height:743px;max-height:88dvh;background:#fff;border-radius:24px 24px 0 0;overflow:hidden;display:flex;flex-direction:column;">
						<header style="box-sizing:border-box;height:60px;flex-shrink:0;border-bottom:1px solid #e2e8f0;">Шапка 1</header>
						<div class="page-header" style="box-sizing:border-box;height:52px;flex-shrink:0;border-bottom:1px solid #e2e8f0;">Шапка 2</div>
						<div class="toolbar" style="box-sizing:border-box;height:48px;flex-shrink:0;border-bottom:1px solid #e2e8f0;">Шапка 3</div>
						<div style="flex:1;padding:16px;">Контент смены</div>
					</div>
				</div>
			</body>
			</html>
		`);
		const sheetDirtyMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: true, theme: "light" });
		assert.equal(
			sheetDirtyMetrics.topChromeHeightPx,
			160,
			`Bloated 3-tier header (60+52+48=160px) inside 88dvh bottom-sheet MUST report 160px (got ${sheetDirtyMetrics.topChromeHeightPx})`,
		);
		const sheetDirtyReport = evaluateDomXrayReport(sheetDirtyMetrics, { state: "sheet_bloated_390x844_light", viewport: { isMobile: true } });
		assert.ok(
			sheetDirtyReport.blockers.some((b) => b.code === "HEADER_STACK_OVERFLOW"),
			"Bloated 160px header stack inside 88dvh bottom-sheet MUST still trigger HEADER_STACK_OVERFLOW",
		);
	} finally {
		await browser.close();
	}
});

test("Modal tablist exclusion and inert/aria-hidden occlusion protect HEADER_STACK_OVERFLOW without blinding real checks", async () => {
	const executablePath = resolveBrowserBin();
	const browser = await chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {}),
		args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
	});

	try {
		const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

		// Positive (0 FP): open modal with header (56px) + DenteSegmented [role="tablist"] at y=170..222,
		// plus background #root[aria-hidden="true"] with high-z header & [inert] subtree with overlapping text/buttons.
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<div id="root" aria-hidden="true">
					<header class="topbar" style="position:fixed;top:0;left:0;right:0;height:60px;z-index:999;background:#fff;">Фоновая шапка</header>
					<div inert style="position:relative;margin-top:80px;">
						<span style="position:absolute;left:16px;top:16px;font-size:14px;">Инертный текст 1</span>
						<span style="position:absolute;left:32px;top:18px;font-size:14px;">Инертный текст 2</span>
						<button type="button" style="width:120px;height:36px;">Инертная кнопка</button>
					</div>
				</div>
				<div class="dente-modal-backdrop" style="position:fixed;inset:0;z-index:100;display:flex;align-items:flex-start;justify-content:center;padding-top:0;background:rgba(0,0,0,0.45);">
					<div role="dialog" aria-modal="true" data-dente-modal-surface="true" style="width:920px;background:#fff;border-radius:16px;">
						<header style="box-sizing:border-box;height:56px;display:flex;align-items:center;justify-content:space-between;padding:0 24px;border-bottom:1px solid #e2e8f0;">
							<h2 style="margin:0;font-size:16px;">Лояльность</h2>
							<button id="modal-bare-icon" type="button" style="width:36px;height:36px;display:inline-flex;align-items:center;justify-content:center;">
								<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="#0f172a" /></svg>
							</button>
						</header>
						<div style="padding:114px 24px 24px 24px;">
							<div role="tablist" style="width:700px;height:52px;display:flex;gap:8px;align-items:center;background:#f1f5f9;border-radius:12px;">
								<button role="tab" type="button" style="height:40px;padding:0 12px;">Бонусы</button>
								<button role="tab" type="button" style="height:40px;padding:0 12px;">Абонементы</button>
							</div>
						</div>
					</div>
				</div>
			</body>
			</html>
		`);
		const modalMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(
			modalMetrics.topChromeHeightPx,
			56,
			`Modal [role="tablist"] and aria-hidden background topbar must NOT inflate topChromeHeightPx (got ${modalMetrics.topChromeHeightPx}: ${JSON.stringify(modalMetrics.topChromeElements)})`,
		);
		assert.equal(modalMetrics.textCollisionsCount, 0, "Inert background text must NOT trigger TEXT_OVERLAP");
		const modalReport = evaluateDomXrayReport(modalMetrics, { state: "loyalty_1440x900_light" });
		assert.equal(
			modalReport.blockers.some((b) => b.code === "HEADER_STACK_OVERFLOW"),
			false,
			"Modal [role='tablist'] must NOT trigger false HEADER_STACK_OVERFLOW",
		);
		assert.ok(
			modalMetrics.iconButtonsMissingLabel.some((b) => b.selector.includes("#modal-bare-icon")),
			"Bare icon button with <svg aria-hidden='true'> inside modal must STILL trigger ICON_BUTTON_NO_LABEL",
		);

		// Negative (real catch): non-modal 3-tier stack topbar (56px) + page-header (80px) + [role='tablist'] (80px) = 216px MUST fail!
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<header class="topbar" style="box-sizing:border-box;height:56px;background:#fff;border-bottom:1px solid #e2e8f0;">Шапка 1</header>
				<div class="page-header" style="box-sizing:border-box;height:80px;background:#fff;border-bottom:1px solid #e2e8f0;">Шапка 2</div>
				<div role="tablist" style="box-sizing:border-box;width:100%;height:80px;display:flex;align-items:center;background:#f8fafc;">
					<button role="tab" type="button" style="height:36px;padding:0 12px;">Вкладка 1</button>
					<button role="tab" type="button" style="height:36px;padding:0 12px;">Вкладка 2</button>
				</div>
			</body>
			</html>
		`);
		const stackedTablistMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(stackedTablistMetrics.topChromeHeightPx, 216, "Non-modal 3-tier stack including [role='tablist'] must report 216px");
		const stackedTablistReport = evaluateDomXrayReport(stackedTablistMetrics, { state: "stacked_tablist_1440x900" });
		assert.ok(
			stackedTablistReport.blockers.some((b) => b.code === "HEADER_STACK_OVERFLOW"),
			"Non-modal 3-tier stack including [role='tablist'] must STILL trigger HEADER_STACK_OVERFLOW",
		);

		// Negative (standalone [inert] outside modal): hidden inert text/button must NOT be scanned
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<main>
					<div inert style="position:relative;width:300px;height:80px;">
						<span style="position:absolute;left:16px;top:16px;font-size:14px;">Скрытый inert 1</span>
						<span style="position:absolute;left:28px;top:18px;font-size:14px;">Скрытый inert 2</span>
						<button type="button" aria-label="" style="width:12px;height:12px;"></button>
					</div>
				</main>
			</body>
			</html>
		`);
		const inertOnlyMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(inertOnlyMetrics.textCollisionsCount, 0, "Standalone [inert] subtree must be ignored for TEXT_OVERLAP");
		assert.equal(inertOnlyMetrics.emptyOrInvisibleButtonsCount, 0, "Standalone [inert] subtree must be ignored for EMPTY_OR_INVISIBLE_BUTTON");

		// Regression: hover:bg-[var(--primary)] / focus:bg-[var(--primary)] on a secondary button MUST NOT count as a solid Primary CTA (16 prod files affected), while bare bg-[var(--primary)] MUST count.
		await page.setContent(`
			<!doctype html>
			<html lang="ru">
			<body style="margin:0;padding:24px;background:#ffffff;color:#0f172a;font-family:sans-serif;">
				<div role="dialog" style="display:flex;gap:12px;padding:16px;background:#fff;border:1px solid #cbd5e1;">
					<button type="button" class="bg-white hover:bg-[var(--primary)] focus:bg-[var(--primary)] text-slate-900" style="height:36px;padding:0 14px;background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;">В смету</button>
					<button type="button" class="bg-[var(--primary)] text-white" style="height:36px;padding:0 14px;background:#0d9488;color:#ffffff;border:none;">Внести в карту</button>
				</div>
			</body>
			</html>
		`);
		const ctaVariantMetrics = await page.evaluate(runDomXrayProbeInPage, { isMobile: false, theme: "light" });
		assert.equal(ctaVariantMetrics.modalPrimaryCtaCount, 1, `Expected exactly 1 Primary CTA in modal (got ${ctaVariantMetrics.modalPrimaryCtaCount}: ${JSON.stringify(ctaVariantMetrics.primaryCtas)})`);
		assert.equal(ctaVariantMetrics.primaryCtas[0]?.text, "Внести в карту", "hover:/focus: variant on secondary button must not register as Primary CTA");
	} finally {
		await browser.close();
	}
});

test("Guard-Hardener V29: no-arg probe safety, button overflow:clip / flex clipping ('Загрузить ти...'), ::placeholder typography ('Поиск накладной или поставщика'), and clean 0-FP controls", async () => {
	const executablePath = resolveBrowserBin();
	const browser = await chromium.launch({
		headless: true,
		...(executablePath ? { executablePath } : {}),
		args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-gpu"],
	});

	try {
		const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
		await page.setContent(`
			<!doctype html>
			<html lang="ru" data-theme="light">
			<head>
				<style>
					#ph-pseudo-wide::placeholder { font-size: 18px; font-weight: 700; letter-spacing: 0.04em; }
				</style>
			</head>
			<body style="margin:0;padding:12px;background:#ffffff;color:#0f172a;font-family:sans-serif;box-sizing:border-box;">
				<main>
					<!-- 1. Classic DenteButton ellipsis inside overflow:hidden with 3 children (leftIcon + span + rightIcon) -->
					<button id="btn-ellipsis-3ch" type="button" style="width:128px;height:44px;padding:0 10px;display:inline-flex;align-items:center;gap:6px;overflow:hidden;border:1px solid #cbd5e1;background:#fff;">
						<svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" style="flex-shrink:0;"><circle cx="7" cy="7" r="5" fill="#0f766e" /></svg>
						<span class="truncate" style="display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Загрузить типовые нормы расхода</span>
						<svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" style="flex-shrink:0;"><rect width="8" height="8" x="3" y="3" fill="#0f766e" /></svg>
					</button>

					<!-- 2. CSS overflow-x: clip without text-overflow: ellipsis -->
					<button id="btn-clip-only" type="button" style="width:120px;height:44px;padding:0 10px;display:block;overflow-x:clip;white-space:nowrap;border:1px solid #cbd5e1;background:#fff;margin-top:8px;">
						Загрузить типовые нормы расхода
					</button>

					<!-- 3. Flex button clipping an un-truncated inner <span> (no .truncate / overflow:hidden on span) -->
					<button id="btn-flex-slice" type="button" style="width:120px;height:44px;padding:0 10px;display:inline-flex;align-items:center;overflow:hidden;white-space:nowrap;border:1px solid #cbd5e1;background:#fff;margin-top:8px;">
						<span style="white-space:nowrap;">Загрузить типовые нормы</span>
					</button>

					<!-- 4. Clipped search placeholder at 390px + ::placeholder styled larger than base input font -->
					<input id="ph-waybill" type="text" placeholder="Поиск накладной или поставщика" style="width:220px;height:44px;padding:0 36px;font-size:14px;box-sizing:border-box;display:block;margin-top:8px;" />
					<input id="ph-pseudo-wide" type="text" placeholder="Поиск накладной" style="width:185px;height:44px;padding:0 12px;font-size:12px;box-sizing:border-box;display:block;margin-top:8px;" />
				</main>
			</body>
			</html>
		`);

		// Calling runDomXrayProbeInPage with NO args must NOT throw TypeError (regression from capture-clinic-material-stack-r2.mjs:297)
		const dirtyNoArg = await page.evaluate(runDomXrayProbeInPage);
		assert.equal(dirtyNoArg.viewport.isMobile, true);
		assert.equal(dirtyNoArg.theme, "light");
		assert.ok(dirtyNoArg.ellipsisCount >= 3, `Expected >=3 deduplicated ellipsis/clip items, got ${dirtyNoArg.ellipsisCount}`);
		assert.ok(
			dirtyNoArg.innerEllipsisControls.some((c) => c.controlSelector.includes("#btn-ellipsis-3ch") && c.text.includes("Загрузить типовые")),
			"3-child DenteButton ellipsis must be caught",
		);
		assert.ok(
			dirtyNoArg.clippedTexts.some((c) => c.selector.includes("#btn-clip-only") && c.insideControl === true),
			"overflow-x: clip button must be caught in clippedTexts",
		);
		assert.ok(
			dirtyNoArg.innerEllipsisControls.some((c) => c.controlSelector.includes("#btn-flex-slice") && c.clippedByControl === true),
			"Un-truncated flex span clipped by parent button must be caught",
		);
		assert.ok(
			dirtyNoArg.placeholderClipping.some((p) => p.selector.includes("#ph-waybill")),
			`Expected #ph-waybill placeholder clipping, got: ${JSON.stringify(dirtyNoArg.placeholderClipping)}`,
		);
		assert.ok(
			dirtyNoArg.placeholderClipping.some((p) => p.selector.includes("#ph-pseudo-wide")),
			`Expected ::placeholder 18px bold font to trigger placeholderClipping, got: ${JSON.stringify(dirtyNoArg.placeholderClipping)}`,
		);

		const dirtyReport = evaluateDomXrayReport(dirtyNoArg, { state: "mob_light" });
		const codes = new Set(dirtyReport.blockers.map((b) => b.code));
		assert.ok(codes.has("INNER_ELLIPSIS_IN_CONTROL"));
		assert.ok(codes.has("VIEWPORT_CLIPPED_CONTROLS"));
		assert.ok(codes.has("PLACEHOLDER_CLIPPED"));

		// Negative 0-FP check: short fitting button + wide fitting input placeholder
		await page.setContent(`
			<!doctype html>
			<html lang="ru" data-theme="dark">
			<body style="margin:0;padding:12px;background:#090f0e;color:#e9f2ef;font-family:sans-serif;box-sizing:border-box;">
				<main>
					<button id="btn-fit" type="button" style="height:44px;padding:0 14px;display:inline-flex;align-items:center;gap:6px;overflow:hidden;border:1px solid #263b36;background:#111c19;color:#e9f2ef;">
						<svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" style="flex-shrink:0;"><circle cx="7" cy="7" r="5" fill="#14b8a6" /></svg>
						<span class="truncate" style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Типовые нормы</span>
					</button>
					<input id="ph-fit" type="text" placeholder="Накладная или поставщик" style="width:320px;height:44px;padding:0 14px;font-size:14px;box-sizing:border-box;display:block;margin-top:8px;" />
				</main>
			</body>
			</html>
		`);
		const cleanNoArg = await page.evaluate(runDomXrayProbeInPage);
		assert.equal(cleanNoArg.theme, "dark");
		assert.equal(cleanNoArg.ellipsisCount, 0, `Clean fitting button must have ellipsisCount=0, got: ${JSON.stringify({ clipped: cleanNoArg.clippedTexts, inner: cleanNoArg.innerEllipsisControls })}`);
		assert.equal(cleanNoArg.placeholderClippingCount, 0, `Clean fitting placeholder must have 0 clipping, got: ${JSON.stringify(cleanNoArg.placeholderClipping)}`);
	} finally {
		await browser.close();
	}
});
