#!/usr/bin/env node
/**
 * scripts/tests/ui-xray-rules.test.mjs
 *
 * Тесты движка оценки живых браузерных замеров DOM X-Ray (`evaluateDomXrayReport`).
 * Проверяет все критические классы визуального брака со скриншотов 2026-11-28.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { SCREEN_TARGETS } from "../../.agents/skills/visual-audit-pipeline/scripts/screen-targets.mjs";
import { evaluateDomXrayReport, formatDomXrayBlockers, resolveXrayTargets } from "../lib/ui-xray-rules.mjs";

function makeCleanMetrics() {
	return {
		viewport: { width: 1440, height: 900, isMobile: false },
		theme: "dark",
		splashScreenDetected: false,
		horizontalOverflowPx: 0,
		viewportClippedControlsCount: 0,
		viewportClippedControls: [],
		overlappingControlsCount: 0,
		overlappingControls: [],
		fabOverlapsCount: 0,
		fabOverlaps: [],
		tableRowPrimaryButtonsCount: 0,
		tableRowPrimaryButtons: [],
		modalPrimaryCtaCount: 1,
		workspacePrimaryCtaCount: 1,
		primaryCtas: [{ text: "Сохранить" }],
		lowContrastControlsCount: 0,
		lowContrastControls: [],
		darkModeWhiteBlobsCount: 0,
		blueDarkCardsCount: 0,
		blueDarkCards: [],
		duplicateCloseButtonsCount: 0,
		duplicatePrimaryLabelsCount: 0,
		duplicatePrimaryLabels: [],
		rawMachineLeaks: [],
		clippedTextsCount: 0,
		undersizedTargetsCount: 0,
	};
}

test("evaluateDomXrayReport passes clean canonical UI telemetry with 0 blockers", () => {
	const report = evaluateDomXrayReport(makeCleanMetrics(), { state: "pc_dark" });
	assert.equal(report.passed, true);
	assert.deepEqual(report.blockers, []);
});

test("evaluateDomXrayReport blocks splash loader, neon buttons, table Primary fence, FAB overlap, right clipping and #1e293b dark cards", () => {
	const dirty = {
		...makeCleanMetrics(),
		splashScreenDetected: true,
		viewportClippedControlsCount: 1,
		viewportClippedControls: [{ text: "Этапы", rectRight: 1455, viewportWidth: 1440, selector: "button.icon-button" }],
		fabOverlapsCount: 1,
		fabOverlaps: [{ first: ".copilot-trigger-btn", second: "Позвонить", overlapPx: "36x36" }],
		tableRowPrimaryButtonsCount: 2,
		tableRowPrimaryButtons: [{ text: "Принять", selector: "button.primary-button" }],
		lowContrastControlsCount: 1,
		lowContrastControls: [{ text: "Новый наряд", reason: "NEON_CYAN_BUTTON", bg: "rgb(45,212,191)", fg: "rgb(15,23,42)", contrastRatio: 2.1 }],
		blueDarkCardsCount: 1,
		blueDarkCards: [{ backgroundColor: "rgb(30, 41, 59)", selector: "div.card" }],
		duplicateCloseButtonsCount: 1,
		rawMachineLeaks: [{ kind: "DEV_SLANG", samples: ["indexeddb"], count: 1 }],
	};

	const report = evaluateDomXrayReport(dirty, { state: "mobile_dark" });
	assert.equal(report.passed, false);

	const codes = new Set(report.blockers.map((b) => b.code));
	assert.ok(codes.has("SPLASH_SCREEN_CAPTURED"));
	assert.ok(codes.has("VIEWPORT_CLIPPED_CONTROLS"));
	assert.ok(codes.has("OVERLAPPING_CONTROLS"));
	assert.ok(codes.has("TABLE_ROW_PRIMARY_FENCE"));
	assert.ok(codes.has("LOW_CONTRAST_OR_NEON_BUTTON"));
	assert.ok(codes.has("BLUE_DARK_CARDS"));
	assert.ok(codes.has("DUPLICATE_CLOSE_BUTTON"));
	assert.ok(codes.has("UI_TEXT_LEAK_DEV_SLANG"));

	const formatted = formatDomXrayBlockers(report);
	assert.match(formatted, /ПОЧЕМУ ЭТО БРАК И КАК ЧИНИТЬ/);
});

test("evaluateDomXrayReport rejects competing Primary CTAs inside modal (>1) and workspace (>2)", () => {
	const modalFence = { ...makeCleanMetrics(), modalPrimaryCtaCount: 2 };
	const workspaceFence = {
		...makeCleanMetrics(),
		workspacePrimaryCtaCount: 3,
		primaryCtas: [{ text: "Запись" }, { text: "Показать администратору" }, { text: "Подписать по SMS" }],
		duplicatePrimaryLabelsCount: 1,
		duplicatePrimaryLabels: ['"показать администратору" x2'],
	};

	const rModal = evaluateDomXrayReport(modalFence, { state: "pc_light" });
	assert.equal(rModal.passed, false);
	assert.ok(rModal.blockers.some((b) => b.code === "MULTIPLE_MODAL_PRIMARY_CTA"));

	const rWork = evaluateDomXrayReport(workspaceFence, { state: "pc_dark" });
	assert.equal(rWork.passed, false);
	assert.ok(rWork.blockers.some((b) => b.code === "PRIMARY_CTA_FENCE"));
	assert.ok(rWork.blockers.some((b) => b.code === "DUPLICATE_PRIMARY_LABEL"));
});

test("evaluateDomXrayReport catches disabled critical CTA, broken img, SVG #id collision, matryoshka modals, mobile <44px, washed-out tabs, and blank void", () => {
	const deepFailures = {
		...makeCleanMetrics(),
		viewport: { width: 390, height: 844, isMobile: true },
		disabledCriticalCtasCount: 1,
		disabledCriticalCtas: [{ text: "Сохранить", selector: "button.save" }],
		brokenImagesCount: 1,
		brokenImages: [{ src: "/img/broken.png", selector: "img.avatar" }],
		duplicateSvgIdsCount: 2,
		duplicateSvgIds: ["tooth-enamel-grad (x16)", "pulp-clip (x16)"],
		stackedModalsCount: 2,
		toolbarHeightMismatchesCount: 1,
		toolbarHeightMismatches: [{ selector: ".toolbar", minH: 28, maxH: 48 }],
		washedOutDarkTabsCount: 1,
		washedOutDarkTabs: [{ text: "Очередь отправки", lum: 165, selector: "button[role='tab']" }],
		blankTopVoidPx: 295,
		undersizedTargetsCount: 2,
		undersizedTargets: [{ text: "Фильтр", width: 32, height: 32 }],
	};

	const r = evaluateDomXrayReport(deepFailures, {
		state: "mobile_dark",
		runtimeErrors: ["HTTP 500 /api/clinic/analytics"],
	});
	assert.equal(r.passed, false);
	const codes = new Set(r.blockers.map((b) => b.code));
	for (const expected of [
		"DISABLED_CRITICAL_CTA",
		"BROKEN_IMAGES",
		"DUPLICATE_SVG_IDS",
		"STACKED_MODAL_MATRYOSHKA",
		"TOOLBAR_HEIGHT_MISMATCH",
		"WASHED_OUT_DARK_TAB",
		"BLANK_TOP_VOID",
		"MOBILE_UNDERSIZED_TOUCH",
		"RUNTIME_CONSOLE_OR_HTTP_ERROR",
	]) {
		assert.ok(codes.has(expected), `Missing deep X-Ray blocker ${expected}`);
	}
});

test("evaluateDomXrayReport catches occluded bottom-sheet over nav, toast over CTA, ALL CAPS headings and duplicate card codes", () => {
	const screenRot = {
		...makeCleanMetrics(),
		viewport: { width: 390, height: 844, isMobile: true },
		modalOccludedByNavCount: 1,
		modalOccludedByNav: [{ buttonText: "Зафиксировать операцию", navSelector: ".mobile-bottom-nav", dialogSelector: "[role='dialog']" }],
		toastCoveringControlsCount: 1,
		toastCoveringControls: [{ toastText: "Демо-данные загружены", buttonText: "Сброс", overlapPx: "120x32" }],
		allCapsViolationsCount: 1,
		allCapsViolations: [{ text: "ВЫРУЧКА ЗА ДЕНЬ", selector: "span.stat-label" }],
		duplicateCardCodesCount: 1,
		duplicateCardCodes: ["ЗТЛ-01А214 (x3)"],
	};

	const r = evaluateDomXrayReport(screenRot, { state: "mobile_light" });
	assert.equal(r.passed, false);
	const codes = new Set(r.blockers.map((b) => b.code));
	for (const expected of ["MODAL_OCCLUDED_BY_NAV", "TOAST_COVERING_CTA", "ALL_CAPS_UI_TEXT", "DUPLICATE_CARD_CODE"]) {
		assert.ok(codes.has(expected), `Missing live screenshot rot blocker ${expected}`);
	}
});

test("evaluateDomXrayReport catches container overflow buttons, text collisions, clipped spans inside buttons, typography bloat, and card style confetti", () => {
	const styleCancer = {
		...makeCleanMetrics(),
		containerOverflowControlsCount: 1,
		containerOverflowControls: [
			{
				text: "Управление семейным кошельком",
				controlRight: 940,
				cardRight: 890,
				overflowPx: 50,
				selector: "button.family-wallet-btn",
				cardSelector: "div.rounded-xl",
			},
		],
		textCollisionsCount: 1,
		textCollisions: [
			{
				kind: "TEXT_OVERLAP",
				first: "Иванова Мария",
				second: "+7 916 442-18-90",
				overlapPx: "24x8",
			},
		],
		clippedTextsCount: 1,
		clippedTexts: [
			{
				text: "Подтверждение",
				scrollWidth: 128,
				clientWidth: 92,
				insideControl: true,
				selector: "span.font-medium",
			},
		],
		typographyBloatCount: 2,
		typographyBloat: [
			{ reason: "CRAMPED_LINE_HEIGHT", text: "Описание тарифа", fontSize: 14, lineHeightRatio: 1.02, selector: "p.desc" },
			{ reason: "FONT_SIZE_CHAOS", text: "11 distinct font sizes on screen", fontSize: 28, lineHeightRatio: 1, selector: "body" },
		],
		styleBloatCount: 1,
		styleBloat: [
			{
				reason: "RAINBOW_CONFETTI_CARDS",
				details: "6 saturated hues inside one card",
				selector: "div.quick-templates-card",
			},
		],
	};

	const r = evaluateDomXrayReport(styleCancer, { state: "pc_light" });
	assert.equal(r.passed, false);
	const codes = new Set(r.blockers.map((b) => b.code));
	for (const expected of [
		"CONTAINER_OVERFLOW_CONTROLS",
		"TEXT_COLLISION_OVERLAP",
		"VIEWPORT_CLIPPED_CONTROLS",
		"TYPOGRAPHY_BLOAT",
		"STYLE_BLOAT_CARDS",
	]) {
		assert.ok(codes.has(expected), `Missing style/text-cancer blocker ${expected}`);
	}
});

test("resolveXrayTargets defaults to ALL operational screens/overlays/modals/portals (never limited to 5 or 9)", () => {
	const defaultTargets = resolveXrayTargets(SCREEN_TARGETS, []);
	const groups = new Set(defaultTargets.map((t) => t.group));
	assert.ok(defaultTargets.length >= 60, `Expected ALL >=60 operational screens, got ${defaultTargets.length}`);
	for (const g of ["views", "overlays", "modals", "portals"]) {
		assert.ok(groups.has(g), `Default X-Ray sweep must include group "${g}"`);
	}
	const ids = new Set(defaultTargets.map((t) => t.id));
	assert.ok(ids.has("004"), "Default sweep must include 004 VisitView");
	assert.ok(ids.has("021"), "Default sweep must cover all views beyond the first 5/10");
	assert.equal(resolveXrayTargets(SCREEN_TARGETS, ["--all"]).length, SCREEN_TARGETS.length);
	assert.equal(resolveXrayTargets(SCREEN_TARGETS, ["--quick"]).length, 10);
});

test("evaluateDomXrayReport catches spatial zoning defects: clipped modal footer, cramped wall of controls, squeezed work canvas, and >2-tier header stack", () => {
	const spatialRot = {
		...makeCleanMetrics(),
		viewport: { width: 1440, height: 900, isMobile: false },
		stackedModalsCount: 0,
		topChromeHeightPx: 230,
		modalFooterClippedCount: 1,
		modalFooterClipped: [{ selector: "div.modal-footer", bottomPx: 938, viewportHeight: 900, clippedPx: 38 }],
		crampedModalSectionsCount: 1,
		crampedModalSections: [{ selector: "form.quick-appointment", blockCount: 11, tightGapsCount: 7 }],
		squeezedWorkSurfacesCount: 1,
		squeezedWorkSurfaces: [{ selector: "div.schedule-grid", canvasWidthPx: 540, availableWidthPx: 1200, widthSharePct: 45 }],
	};

	const r = evaluateDomXrayReport(spatialRot, { state: "pc_dark" });
	assert.equal(r.passed, false);
	const codes = new Set(r.blockers.map((b) => b.code));
	for (const expected of [
		"MODAL_FOOTER_CLIPPED_OUTSIDE_VIEWPORT",
		"SPATIAL_ZONING_CRAMPED_WALL",
		"WORK_SURFACE_SQUEEZED_BY_SIDEBARS",
		"HEADER_STACK_OVERFLOW",
	]) {
		assert.ok(codes.has(expected), `Missing spatial zoning blocker ${expected}`);
	}
});

test("evaluateDomXrayReport enforces all 7 V9 blockers and respects allowScrolledState", () => {
	const v9Metrics = {
		...makeCleanMetrics(),
		viewport: { width: 390, height: 844, isMobile: true },
		innerEllipsisControlsCount: 1,
		innerEllipsisControls: [{ text: "Длинная кнопка", scrollWidth: 180, clientWidth: 100, selector: "span.truncate" }],
		placeholderClippingCount: 1,
		placeholderClipping: [{ placeholder: "Длинный placeholder", textWidthPx: 220, availableWidthPx: 120, selector: "input" }],
		collapsedCardButtonsCount: 1,
		collapsedCardButtons: [{ text: "Тема", reason: "NOWRAP_BLOCK_CARD_IN_44PX_BUTTON", heightPx: 44, selector: "button" }],
		doubleVerticalScrollModalsCount: 1,
		doubleVerticalScrollModals: [{ bodySelector: "div.body", bodyScrollOverflowPx: 80, innerSelector: "div.inner", innerScrollOverflowPx: 120 }],
		scrolledTopHiddenHeadersCount: 1,
		scrolledTopHiddenHeaders: [{ selector: "div.body", scrollTop: 48, hiddenHeading: "Заголовок" }],
		footerOrScrollerClippedCtasCount: 1,
		footerOrScrollerClippedCtas: [{ text: "Открыть", reason: "CLIPPED_BY_MODAL_FOOTER", clippedPx: 14, selector: "button", containerSelector: "footer" }],
		unreadableSvgTextCount: 1,
		unreadableSvgText: [{ text: "Подпись", svgFontSize: 16, renderedFontSize: 5.2, svgSelector: "svg" }],
	};

	const r = evaluateDomXrayReport(v9Metrics, { state: "mob_light" });
	assert.equal(r.passed, false);
	const codes = new Set(r.blockers.map((b) => b.code));
	for (const expected of [
		"INNER_ELLIPSIS_IN_CONTROL",
		"PLACEHOLDER_CLIPPED",
		"COLLAPSED_CARD_BUTTON",
		"DOUBLE_VERTICAL_SCROLL",
		"SCROLLED_TOP_HIDDEN_HEADER",
		"CTA_CLIPPED_BY_SCROLLER_OR_FOOTER",
		"UNREADABLE_SVG_MICROTEXT",
	]) {
		assert.ok(codes.has(expected), `Missing V9 blocker ${expected}`);
	}

	const scrolledAllowed = evaluateDomXrayReport(v9Metrics, { state: "mob_light", allowScrolledState: true });
	assert.equal(
		scrolledAllowed.blockers.some((b) => b.code === "SCROLLED_TOP_HIDDEN_HEADER"),
		false,
		"allowScrolledState=true must skip SCROLLED_TOP_HIDDEN_HEADER only",
	);
});

test("evaluateDomXrayReport enforces all 5 V13 blockers (empty/invisible btn, matryoshka, input value clipped, height mismatch, partial last row)", () => {
	const v13Metrics = {
		...makeCleanMetrics(),
		viewport: { width: 390, height: 844, isMobile: true },
		emptyOrInvisibleButtonsCount: 1,
		emptyOrInvisibleButtons: [{ reason: "INVISIBLE_TEXT_CONTRAST", text: "Сохранить", bg: "rgb(15,118,110)", fg: "rgb(15,118,110)", contrastRatio: 1.0, selector: "button.save" }],
		mobileBorderMatryoshkaCount: 1,
		mobileBorderMatryoshka: [{ reason: "BORDER_MATRYOSHKA", borderDepth: 3, widthPx: 250, lossPx: 140, selector: "form.wa" }],
		inputValueClippedCount: 1,
		inputValueClipped: [{ value: "Проверка связи из DENTE CRM", textWidthPx: 228, availableWidthPx: 224, selector: "input" }],
		controlHeightMismatchesCount: 1,
		controlHeightMismatches: [{ inputSelector: "input", buttonSelector: "button", buttonText: "Поиск", inputHeightPx: 32, buttonHeightPx: 36, diffPx: 4 }],
		partialClippedLastRowsCount: 1,
		partialClippedLastRows: [{ containerSelector: "div.wrap", rowIndex: 5, totalRows: 7, clippedPct: 50, text: "Этап 5" }],
	};
	const r = evaluateDomXrayReport(v13Metrics, { state: "mobile_light" });
	assert.equal(r.passed, false);
	const codes = new Set(r.blockers.map((b) => b.code));
	for (const expected of [
		"EMPTY_OR_INVISIBLE_BUTTON",
		"MOBILE_BORDER_MATRYOSHKA",
		"INPUT_VALUE_CLIPPED",
		"CONTROL_HEIGHT_MISMATCH",
		"PARTIAL_CLIPPED_LAST_ROW",
	]) {
		assert.ok(codes.has(expected), `Missing V13 blocker ${expected}`);
	}
});

test("evaluateDomXrayReport enforces VERTICAL_TEXT_CRUSH with hint and passes cleanly at 0", () => {
	const dirty = {
		...makeCleanMetrics(),
		verticalTextCrushCount: 1,
		verticalTextCrush: [
			{
				text: "Смирнова Анна Сергеевна",
				widthPx: 16,
				clientWidthPx: 16,
				lineCount: 18,
				scrollHeightPx: 360,
				lineHeightPx: 20,
				avgCharsPerLine: 1.2,
				selector: "h2.patient-name",
			},
		],
	};
	const report = evaluateDomXrayReport(dirty, { state: "patients_1280x720_light" });
	assert.equal(report.passed, false);
	const blocker = report.blockers.find((b) => b.code === "VERTICAL_TEXT_CRUSH");
	assert.ok(blocker, "Expected VERTICAL_TEXT_CRUSH blocker");
	assert.match(blocker.message, /Смирнова Анна Сергеевна/);
	assert.ok(blocker.hint.length > 10);

	const clean = evaluateDomXrayReport({ ...makeCleanMetrics(), verticalTextCrushCount: 0, verticalTextCrush: [] }, { state: "pc_light" });
	assert.equal(clean.blockers.some((b) => b.code === "VERTICAL_TEXT_CRUSH"), false);
});

test("Guard-Hardener V16: ICON_BUTTON_NO_LABEL is a blocking defect (not a warning) for bare SVG icon buttons", () => {
	const dirty = {
		...makeCleanMetrics(),
		iconButtonsMissingLabelCount: 1,
		iconButtonsMissingLabel: [{ selector: "button[data-testid=\"btn-lab-ask-copilot\"]" }],
	};
	const report = evaluateDomXrayReport(dirty, { state: "lab_390_light" });
	assert.equal(report.passed, false, "Bare SVG button without label must fail report.passed");
	const blocker = report.blockers.find((b) => b.code === "ICON_BUTTON_NO_LABEL");
	assert.ok(blocker, "ICON_BUTTON_NO_LABEL must be promoted to blockers");
	assert.equal(
		report.warnings.some((w) => w.code === "ICON_BUTTON_NO_LABEL"),
		false,
		"ICON_BUTTON_NO_LABEL must not stay duplicated in warnings",
	);
	assert.match(blocker.hint, /aria-label/);

	const clean = evaluateDomXrayReport(
		{ ...makeCleanMetrics(), iconButtonsMissingLabelCount: 0, iconButtonsMissingLabel: [] },
		{ state: "lab_390_light" },
	);
	assert.equal(clean.passed, true);
	assert.equal(clean.blockers.some((b) => b.code === "ICON_BUTTON_NO_LABEL"), false);
});

test("Guard-Hardener V18: NAV_LAST_ITEM_CLIPPED emits warning with exact coordinates when navLastItemVisible === false", () => {
	const clipped = evaluateDomXrayReport(
		{
			...makeCleanMetrics(),
			navLastItemVisible: false,
			navLastItemBottom: 653,
			navBottom: 649,
			navLastItemClippedPx: 4,
			navLastItemText: "Настройки",
			navCanScroll: true,
		},
		{ state: "settings_1280x800" },
	);
	assert.equal(clipped.passed, true);
	const warn = clipped.warnings.find((w) => w.code === "NAV_LAST_ITEM_CLIPPED");
	assert.ok(warn, "Expected NAV_LAST_ITEM_CLIPPED warning");
	assert.match(warn.message, /4px/);
	assert.match(warn.message, /653px > navBottom=649px/);

	const fit = evaluateDomXrayReport({ ...makeCleanMetrics(), navLastItemVisible: true, navLastItemClippedPx: 0 }, { state: "settings_1280x800" });
	assert.equal(fit.warnings.some((w) => w.code === "NAV_LAST_ITEM_CLIPPED"), false);
});
