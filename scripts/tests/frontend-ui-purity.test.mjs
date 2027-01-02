#!/usr/bin/env node
/**
 * scripts/tests/frontend-ui-purity.test.mjs
 *
 * Жёсткие AST-тесты чистоты фронтенда (TSX/JSX + CSS) с минимумом ложных срабатываний.
 * Проверяет как сами детекторы на контрольных фикстурах (без source-grep!), так и
 * реальное дерево apps/web/src против скрипта-храповика `ui-purity-baseline.json`.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { scanStagedUiFiles, scanWebUiTree } from "../check-ui-purity.mjs";
import { FORBIDDEN_CLINICAL_UI_PATTERNS } from "../check-i18n.mjs";
import {
	ALL_UI_PURITY_RULE_KEYS,
	EXTENDED_HARDCODED_BRAND_UI_RE,
	scanApiDtoZeroFallbackMissingField,
	scanClinicDogmaPresetUi,
	scanCockpitPatientPropMismatch,
	scanCssNavAnimationBoth,
	scanCssTealDarkTextWithoutDarkOverride,
	scanCssUiPurity,
	scanDarkWatermarkOverrideCss,
	scanDeadTailwindRtlVariant,
	scanDenteButtonGhostWithBg,
	scanDenteButtonHAutoWithoutMultiline,
	scanDenteButtonMaxMdOverrideTrap,
	scanDuplicateResponsiveSpanText,
	scanExtendedHardcodedBrandUi,
	scanFontMonoMoneySlashedZero,
	scanHardcodedRuPluralNoun,
	scanHookInlineArrowFallbackInDeps,
	scanJsxColonMissingSpace,
	scanMobileBreakpoint768TrapCss,
	scanMobileBreakpoint768TrapTs,
	scanMobileMultilineButtonMissingFlexCol,
	scanMobileTableMinWidthCss,
	scanModalHeaderActionsNoMobileWrap,
	scanNativeInputTime,
	scanOverflowHiddenWrapsSticky,
	scanPrintRawToothStateAndMinusZero,
	scanProdConsoleLog,
	scanQrDarkMissingPreserveWhite,
	scanRawHashchangeOutsideRouter,
	scanRtlBidiMoneyPrefix,
	scanScrollIntoViewBlockStart,
	scanSilentNumberNonzeroFallback,
	scanSvgStaticIdsChartsAndPrint,
	scanTabFilterPrimaryVariant,
	scanTailwindMax768Trap,
	scanTailwindVarOpacityWebsite,
	scanTsxUiPurity,
	scanUiRoleSwitcherGatesApi,
	scanUnscopedDenteLocalStorageKey,
	scanUnsafeClipboardCalls,
	scanUnsafeDangerouslySetInnerHtml,
	scanVisible804nCodeInJsx,
	scanVisibleFunctionKeyShortcut,
	scanVisibleGpuOrBase64Jargon,
	scanVisibleMandateOrTrackerLeak,
	scanWcagDarkContrastAndMutedOpacity,
	scanWebTimezoneAndIsoDateAst,
	scanZodSafeParseSilentEmptyFallback,
} from "../lib/ui-purity-rules.mjs";
import { scanLocalBrandPresetCloneOutsideShared } from "../lib/code-health-ast.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..", "..");
const baselinePath = join(repoRoot, "scripts", "config", "ui-purity-baseline.json");

test("TSX AST detector catches neon var(--teal) buttons, table Primary fences, blue dark cards, duplicate closes and jargon", () => {
	const brokenComponent = `
		import React from "react";
		// Комментарий: IndexedDB и bg-[var(--teal)] в комментарии ИГНОРИРУЮТСЯ без ложных срабатываний!
		const internalId = "043/у_ignored_variable";
		export function BrokenLabTableModal() {
			return (
				<div role="dialog" className="bg-[#1e293b] dark:bg-slate-800">
					<button type="button" aria-label="Закрыть"><X /></button>
					<h2>Осмотр &amp; План (54-ФЗ)</h2>
					<p>Данные хранятся в IndexedDB с копеечной точностью</p>
					<button type="button" className="bg-[var(--teal,#0d9488)] text-white">Сохранить</button>
					<button type="button" className="bg-[#2dd4bf] text-black">Неон</button>
					<button type="button" className="bg-gradient-to-r from-teal-500 to-emerald-500">Градиент</button>
					<button type="button" className="bg-slate-200 text-slate-700">Серый таб</button>
					<span className="text-slate-800 px-2">Нечитаемый текст в тёмной теме</span>
					<div className="z-[9999]">Монстр-слой</div>
					<button type="button" className="primary-button">Далее -></button>
					<button type="button" className="primary-button">Кнопка 2</button>
					<button type="button" className="bg-[var(--primary)] text-white">Кнопка 3</button>
					<table><tbody><tr><td>
						<button type="button" className="primary-button bg-[var(--primary)]">Принять</button>
					</td></tr></tbody></table>
					<button type="button">Закрыть</button>
				</div>
			);
		}
	`;

	const findings = scanTsxUiPurity("BrokenLabTableModal.tsx", brokenComponent);
	const rules = new Set(findings.map((f) => f.rule));

	assert.ok(rules.has("blue_dark_card_surface"), "Must reject #1e293b/slate-800 dark-blue card surface");
	assert.ok(rules.has("solid_var_teal_button"), "Must reject solid bg-[var(--teal)] button (turns neon #2dd4bf in dark mode)");
	assert.ok(rules.has("circus_or_neon_button"), "Must reject hardcoded neon bg-[#2dd4bf] button");
	assert.ok(rules.has("table_row_primary_fence"), "Must reject primary-button inside <tr> table row");
	assert.ok(rules.has("duplicate_modal_close"), "Must reject [X] + duplicate 'Закрыть' button in same modal");
	assert.ok(rules.has("ui_dev_jargon"), "Must reject IndexedDB / копеечной точностью jargon in visible JSX text");
	assert.ok(rules.has("ui_reg_code_leak"), "Must reject 54-ФЗ leak in visible JSX text");
	assert.ok(rules.has("ui_button_ascii_arrow"), "Must reject '->' ASCII arrow in button label");
	assert.ok(rules.has("gradient_on_control"), "Must reject gradient buttons/tabs");
	assert.ok(rules.has("unthemed_light_control"), "Must reject unthemed grey/white buttons/tabs without dark:bg-*");
	assert.ok(rules.has("unthemed_dark_text"), "Must reject dark text-slate-800 without dark:text-*");
	assert.ok(rules.has("monster_zindex_override"), "Must reject z-[9999] breaking layer hierarchy");
	assert.ok(rules.has("duplicate_primary_cta_jsx"), "Must reject >=3 unconditional Primary buttons in one component");
	assert.equal(
		findings.some((f) => f.snippet.includes("043/у_ignored_variable")),
		false,
		"Must NOT trigger false positives on non-rendered JS identifier strings",
	);
});

test("TSX AST detector produces ZERO false positives on canonical DENTE components, comments, and translucent teal badges", () => {
	const cleanComponent = `
		import React from "react";
		/* bg-[#2dd4bf] 043/у IndexedDB TS3S3510S в 1 клик — комментарий не считается UI! */
		const API_FORM_CODE = "043/у";
		export function CleanClinicDialog() {
			return (
				<div role="dialog" className="bg-[var(--paper)] border border-[var(--line)]">
					<button type="button" aria-label="Закрыть"><X /></button>
					<h2>Осмотр и план лечения</h2>
					<span className="bg-[var(--teal)]/10 text-[var(--primary)]">В клинике</span>
					<table><tbody><tr><td>
						<button type="button" className="bg-[var(--paper)] border border-[var(--line)]">Принять</button>
					</td></tr></tbody></table>
					<button type="button">Отмена</button>
					<button type="button" className="bg-[var(--primary)] text-white">Сохранить</button>
				</div>
			);
		}
	`;

	const findings = scanTsxUiPurity("CleanClinicDialog.tsx", cleanComponent);
	assert.deepEqual(findings, [], `Expected 0 false positives on clean canonical TSX, got: ${JSON.stringify(findings)}`);
});

test("CSS purity detector rejects global @media (pointer: coarse) outside <=768px mobile media queries and unlayered utility overrides", () => {
	const badCss = `@media (pointer: coarse) { .btn { min-height: 48px; } }\n.flex-1 { flex: 1 1 0%; }`;
	const goodCss = `@media (max-width: 768px) and (pointer: coarse) { .btn { min-height: 48px; } }\n@layer utilities { .flex-1 { flex: 1 1 0%; } }`;

	const badHits = scanCssUiPurity("bad.css", badCss);
	assert.equal(badHits.length, 2, "Must catch unbounded pointer: coarse and unlayered .flex-1");
	assert.ok(badHits.some((h) => h.rule === "unlayered_css_utility"));
	assert.equal(scanCssUiPurity("good.css", goodCss).length, 0, "Must allow scoped pointer:coarse and @layer utilities");
});

test("TSX AST detector catches uppercase labels, hardcoded bg-white cards, segmented Primary tabs, clinicToken || staffToken, swallowed fetch and alert()", () => {
	const subtleRot = `
		import React from "react";
		const hdr = clinicToken || staffToken;
		async function brokenLoad() {
			const r = await fetch("/api/items").catch(() => null);
			return r ? r.json().catch(() => []) : [];
		}
		export function SubtleBrokenDrawer() {
			return (
				<div className="bg-white p-4">
					<span className="uppercase text-xs">ВЫРУЧКА ЗА ДЕНЬ</span>
					<div role="tablist" className="dente-segmented-bar">
						<button type="button" onClick={() => window.confirm("Удалить?")} className="bg-[var(--primary)] text-white">Журнал</button>
					</div>
				</div>
			);
		}
	`;
	const findings = scanTsxUiPurity("SubtleBrokenDrawer.tsx", subtleRot);
	const rules = new Set(findings.map((f) => f.rule));
	assert.ok(rules.has("all_caps_ui_text"), "Must catch Tailwind uppercase on Russian UI labels");
	assert.ok(rules.has("hardcoded_bg_white_ui"), "Must catch unthemed bg-white card outside print sheet");
	assert.ok(rules.has("segmented_primary_abuse"), "Must catch Primary CTA styling inside segmented tablist");
	assert.ok(rules.has("reverse_auth_token_order"), "Must catch clinicToken || staffToken inversion");
	assert.ok(rules.has("swallowed_fetch_or_json_fallback"), "Must catch fetch().catch() and json().catch()");
	assert.ok(rules.has("browser_blocking_dialog"), "Must catch blocking window.confirm/alert dialogs");
});

test("UI Kit migration ratchet catches raw <button> and <table> in apps/web modules while sparing components/ui primitives and print sheets", () => {
	const moduleSrc = `
		import React from "react";
		export function LegacyScheduleCard() {
			return (
				<div>
					<table><tbody><tr><td>Слот</td></tr></tbody></table>
					<button type="button">Записать</button>
					<div className="print-paper-sheet"><table><tbody><tr><td>Печать</td></tr></tbody></table></div>
				</div>
			);
		}
	`;
	const legacyHits = scanTsxUiPurity("apps/web/src/components/schedule/LegacyScheduleCard.tsx", moduleSrc);
	const legacyRules = legacyHits.map((h) => h.rule);
	assert.equal(legacyRules.filter((r) => r === "raw_button_outside_ui_kit").length, 1, "Must count raw <button> outside components/ui");
	assert.equal(legacyRules.filter((r) => r === "raw_table_outside_ui_kit").length, 1, "Must count raw <table> outside components/ui and print sheet");

	const uiKitHits = scanTsxUiPurity("apps/web/src/components/ui/DenteButton.tsx", `<button type="button">OK</button>`);
	assert.equal(uiKitHits.length, 0, "Must ignore raw primitives implemented inside components/ui");
});

test("Live apps/web/src tree adheres strictly to ui-purity-baseline.json ceilings with zero regressions", () => {
	assert.ok(existsSync(baselinePath), "Missing scripts/config/ui-purity-baseline.json");
	const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
	const scan = scanWebUiTree();

	const violations = [];
	for (const rule of ALL_UI_PURITY_RULE_KEYS) {
		const actual = scan.counts[rule] || 0;
		const limit = baseline.limits?.[rule] ?? 0;
		if (actual > limit) {
			const samples = scan.findings
				.filter((f) => f.rule === rule)
				.slice(0, 5)
				.map((f) => `  • ${f.file}:${f.line} — ${f.message} [${f.snippet}]`)
				.join("\n");
			violations.push(
				`ПРАВИЛО [${rule}]: ${actual} > потолка ${limit}. Так делают только халтурщики — убери регрессию:\n${samples}`,
			);
		}
	}

	assert.equal(
		violations.length,
		0,
		`\n🚨 UI PURITY REGRESSION В БОЕВОМ ФРОНТЕНДЕ:\n${violations.join("\n\n")}\n\nЗапусти: node scripts/check-ui-purity.mjs --list <rule>`,
	);
});

test("Hardened UI purity catches inline style hex/zIndex/uppercase bypasses and clinical_admin_secret_leak while sparing CSS var() fallbacks", () => {
	const dirtyInline = `
		import React from "react";
		import { denteAdminSecretRequestHeaders } from "../api";
		export function DirtyInlineCard() {
			const hdr = denteAdminSecretRequestHeaders();
			return (
				<div style={{ background: "#0f172a", zIndex: 9999, textTransform: "uppercase" }}>
					<button type="button" style={{ backgroundColor: "#2dd4bf", backgroundImage: "linear-gradient(135deg, #fff 0%, #ccc 100%)" }}>
						Оплатить
					</button>
				</div>
			);
		}
	`;
	const dirtyHits = scanTsxUiPurity("apps/web/src/components/patients/DirtyInlineCard.tsx", dirtyInline);
	const dirtyRules = dirtyHits.map((h) => h.rule);
	assert.equal(
		dirtyRules.filter((r) => r === "inline_style_token_bypass").length,
		5,
		`Expected 5 inline_style_token_bypass findings (bg #0f172a, zIndex 9999, uppercase, bg #2dd4bf, linear-gradient), got ${JSON.stringify(dirtyHits)}`,
	);
	assert.ok(dirtyRules.includes("clinical_admin_secret_leak"), "Must catch denteAdminSecretRequestHeaders in clinical module");

	const cleanInline = `
		import React from "react";
		export function CleanCssVarFallback() {
			return (
				<div style={{ backgroundColor: "var(--ink, #0f172a)" }}>
					<button type="button" style={{ backgroundColor: "var(--paper)" }}>ОК</button>
				</div>
			);
		}
	`;
	const cleanHits = scanTsxUiPurity("apps/web/src/components/patients/CleanCssVarFallback.tsx", cleanInline)
		.filter((h) => h.rule !== "raw_button_outside_ui_kit");
	assert.deepEqual(cleanHits, [], `CSS var(--token, fallback) must produce 0 inline_style_token_bypass hits, got ${JSON.stringify(cleanHits)}`);
});

test("UI Kit migration ratchet tracks raw form/slider/date/file/modal primitives while honoring legitimate exclusions", () => {
	const rawFormSrc = `
		import React from "react";
		export function LegacyFormSheet() {
			return (
				<div className="fixed inset-0 bg-black/50 flex items-center justify-center">
					<input type="hidden" name="token" value="1" />
					<input type="text" placeholder="ФИО" />
					<input type="checkbox" checked={false} onChange={() => {}} />
					<input type="radio" name="plan" />
					<select><option value="1">Один</option></select>
					<textarea rows={3} />
					<input type="range" min={0} max={100} />
					<input type="date" />
					<input type="file" />
					<div className="fixed inset-0" data-fullscreen-backdrop="true">Скан</div>
				</div>
			);
		}
	`;
	const hits = scanTsxUiPurity("apps/web/src/components/patients/LegacyFormSheet.tsx", rawFormSrc);
	const rules = hits.map((h) => h.rule);
	assert.equal(rules.filter((r) => r === "raw_input_outside_ui_kit").length, 1, "Must count text input and skip type=hidden/checkbox/radio/range/date/file");
	assert.equal(rules.filter((r) => r === "raw_checkbox_radio_outside_ui_kit").length, 2, "Must count raw checkbox & radio");
	assert.equal(rules.filter((r) => r === "raw_select_outside_ui_kit").length, 1, "Must count raw select");
	assert.equal(rules.filter((r) => r === "raw_textarea_outside_ui_kit").length, 1, "Must count raw textarea");
	assert.equal(rules.filter((r) => r === "raw_slider_date_file_outside_ui_kit").length, 3, "Must count range, date, and file inputs");
	assert.equal(rules.filter((r) => r === "raw_modal_overlay_outside_ui_kit").length, 1, "Must count raw fixed inset-0 overlay and spare data-fullscreen-backdrop");

	const ignoredShieldHits = scanTsxUiPurity(
		"apps/web/src/components/auth/DoctorPrivacyShield.tsx",
		`<div className="fixed inset-0 bg-black/80" />`,
	);
	assert.equal(
		ignoredShieldHits.filter((h) => h.rule === "raw_modal_overlay_outside_ui_kit").length,
		0,
		"Must spare DoctorPrivacyShield fullscreen overlay",
	);

	const insideUiKitHits = scanTsxUiPurity("apps/web/src/components/ui/DenteCheckbox.tsx", rawFormSrc);
	assert.equal(
		insideUiKitHits.filter((h) => h.rule.endsWith("_outside_ui_kit")).length,
		0,
		"Must ignore raw HTML primitives implemented inside components/ui/**",
	);
});

test("H-63 / MINE-45: UI purity AST detector bans duplicate formatKopecks* declarations in web TS/TSX while allowing pure @dental/shared re-exports", () => {
	const cloneSrc = `
		export function formatKopecksToRubles(k: number): string {
			return String(k);
		}
		export const formatKopecks = (k: number) => String(k);
	`;
	const hits = scanTsxUiPurity("apps/web/src/components/analytics/clone.ts", cloneSrc);
	assert.equal(
		hits.filter((h) => h.rule === "duplicate_format_kopecks_clone").length,
		2,
		`Must catch both function and const formatKopecks* clones, got: ${JSON.stringify(hits)}`,
	);

	const cleanReexport = `
		export { formatKopecksCompactSpacedRu as formatKopecksToRubles, formatKopecksToRub } from "@dental/shared";
	`;
	const cleanHits = scanTsxUiPurity("apps/web/src/components/analytics/analyticsCatalogData.ts", cleanReexport);
	assert.equal(
		cleanHits.filter((h) => h.rule === "duplicate_format_kopecks_clone").length,
		0,
		"Pure ES re-export from @dental/shared must produce 0 duplicate_format_kopecks_clone findings",
	);
});

test("Hardened raw_modal_overlay_outside_ui_kit blocks fake data-fullscreen-backdrop='true' on role='dialog' outside studio allowlist", () => {
	const fakeModal = `<div className="fixed inset-0 z-[100] bg-black/60" role="dialog" aria-modal="true" data-fullscreen-backdrop="true"><span>Модалка</span></div>`;
	const fakeHits = scanTsxUiPurity("apps/web/src/components/billing/FakeCheatModal.tsx", fakeModal);
	assert.equal(
		fakeHits.filter((h) => h.rule === "raw_modal_overlay_outside_ui_kit").length,
		1,
		"Fake data-fullscreen-backdrop='true' on role='dialog' outside studio allowlist MUST be blocked",
	);

	const allowedStudio = `<div className="fixed inset-0 z-[100] bg-black/80" role="dialog" aria-modal="true" data-fullscreen-backdrop="true"><span>КЛКТ</span></div>`;
	const studioHits = scanTsxUiPurity("apps/web/src/components/radiology/CbctMprImplantStudioModal.tsx", allowedStudio);
	assert.equal(
		studioHits.filter((h) => h.rule === "raw_modal_overlay_outside_ui_kit").length,
		0,
		"Allowlisted fullscreen radiology darkroom studio must pass",
	);

	const nonModalBg = `<div className="fixed inset-0 pointer-events-none" data-fullscreen-backdrop="true" aria-hidden="true" />`;
	const bgHits = scanTsxUiPurity("apps/web/src/pages/PublicBookingPage.tsx", nonModalBg);
	assert.equal(
		bgHits.filter((h) => h.rule === "raw_modal_overlay_outside_ui_kit").length,
		0,
		"Non-modal fullscreen backdrop without role='dialog' must pass",
	);
});

test("scanUnsafeClipboardCalls catches bare/unawaited navigator.clipboard.writeText and allows try/catch or .catch()", () => {
	const unsafeSrc = `
		export function copyMemo(text: string) {
			void navigator.clipboard.writeText(text);
		}
		export function syncTryDoesNotCatchPromise(text: string) {
			try {
				void navigator.clipboard.writeText(text);
			} catch (err) {
				console.error(err);
			}
		}
	`;
	const unsafeHits = scanUnsafeClipboardCalls("apps/web/src/components/hygiene/HygieneStudioModal.tsx", unsafeSrc);
	assert.equal(unsafeHits.length, 2, `Expected both bare and unawaited-in-try clipboard calls to fail, got: ${JSON.stringify(unsafeHits)}`);

	const safeSrc = `
		export async function copySafeAwait(text: string) {
			try {
				await navigator.clipboard.writeText(text);
				return true;
			} catch {
				return false;
			}
		}
		export function copySafeCatch(text: string, onErr: (e: unknown) => void) {
			navigator.clipboard.writeText(text).catch(onErr);
		}
		export function copySafeThenPair(text: string, onOk: () => void, onErr: (e: unknown) => void) {
			void navigator.clipboard.writeText(text).then(onOk, onErr);
		}
	`;
	const safeHits = scanUnsafeClipboardCalls("apps/web/src/components/hygiene/SafeCopy.tsx", safeSrc);
	assert.deepEqual(safeHits, [], `Properly handled clipboard calls must pass, got: ${JSON.stringify(safeHits)}`);
});

test("Hardened CSS purity catches monster z-index, uppercase, and !important while sparing print CSS, comments, and z-index <= 200", () => {
	const badCss = [
		".modal { z-index: 999999; }",
		".badge { text-transform: uppercase; }",
		".btn { color: red !important; }",
	].join("\n");
	const badHits = scanCssUiPurity("apps/web/src/components/billing/bad.css", badCss);
	const badRules = new Set(badHits.map((h) => h.rule));
	assert.ok(badRules.has("css_monster_zindex"), "Must catch z-index >= 300 in non-print CSS");
	assert.ok(badRules.has("css_uppercase"), "Must catch text-transform: uppercase in non-print CSS");
	assert.ok(badRules.has("css_important"), "Must catch !important in non-print CSS");

	const cleanCss = [
		"/* z-index: 9999; text-transform: uppercase; !important */",
		".toast { z-index: 200; text-transform: none; }",
	].join("\n");
	assert.deepEqual(scanCssUiPurity("apps/web/src/components/billing/clean.css", cleanCss), []);

	assert.deepEqual(
		scanCssUiPurity("apps/web/src/styles/layers/06-print-a4.css", badCss),
		[{
			rule: "css_monster_zindex",
			file: "apps/web/src/styles/layers/06-print-a4.css",
			line: 1,
			element: "z-index",
			snippet: "z-index: 999999",
			message: "CSS z-index: 999999 выходит за каноническую шкалу 20..200 (Sticky 20, TopBar 30, Portal 40, Sheet 50, Studio 100, Toast 200).",
		}],
		"Print A4 stylesheets must still block monster z-index >= 300 while exempting uppercase and !important",
	);
});

test("Hardened AST catches direct Kopecks/Cents division by 100/100n in web TS while sparing ratio/100 and /1000", () => {
	const badMoney = `
		export function bad(totalPriceKopecks: bigint, discountCents: number) {
			return [Number(totalPriceKopecks / 100n), discountCents / 100];
		}
	`;
	const hits = scanTsxUiPurity("apps/web/src/components/radiology/bridge.ts", badMoney);
	assert.equal(
		hits.filter((h) => h.rule === "web_kopecks_div_100").length,
		2,
		`Must catch both BigInt / 100n and number / 100 on money vars, got: ${JSON.stringify(hits)}`,
	);

	const cleanMath = `
		export function ok(percent: number, totalPriceKopecks: bigint) {
			return [percent / 100, Number(totalPriceKopecks / 1000n)];
		}
	`;
	const cleanHits = scanTsxUiPurity("apps/web/src/components/radiology/bridge.ts", cleanMath);
	assert.equal(
		cleanHits.filter((h) => h.rule === "web_kopecks_div_100").length,
		0,
		"Must NOT false-positive on percent / 100 or / 1000n",
	);
});

test("Gates Inquisition (E): catches cartoon emoji (🚀 Запуск: 3 из 5) and raw ISO date (1988-04-12) in JSX while sparing clean Russian UI", () => {
	const badUi = `
		export function SidebarFooter() {
			return (
				<div>
					<button>🚀 Запуск: 3 из 5</button>
					<span>1988-04-12</span>
				</div>
			);
		}
	`;
	const badHits = scanTsxUiPurity("apps/web/src/components/layout/SidebarFooter.tsx", badUi);
	const badRules = new Set(badHits.map((h) => h.rule));
	assert.ok(badRules.has("ui_cartoon_emoji"), `Must catch cartoon emoji, got: ${JSON.stringify(badHits)}`);
	assert.ok(badRules.has("ui_raw_iso_date"), `Must catch raw ISO date in JSX, got: ${JSON.stringify(badHits)}`);

	const cleanUi = `
		export function SidebarFooter() {
			return (
				<div>
					<button>Запуск: 3 из 5</button>
					<span>12.04.1988</span>
					<input type="date" placeholder="2026-04-12" />
				</div>
			);
		}
	`;
	const cleanHits = scanTsxUiPurity("apps/web/src/components/layout/SidebarFooter.tsx", cleanUi);
	assert.equal(cleanHits.filter((h) => h.rule === "ui_cartoon_emoji" || h.rule === "ui_raw_iso_date").length, 0);
});

test("ROT-058 Surfaces 4 & 5 + L1: cockpit prop mismatch, role-switcher API gate, TZ/ISO AST, chart SVG IDs, WCAG contrast/opacity, RU plurals, mobile table CSS", () => {
	assert.equal(
		scanCockpitPatientPropMismatch(
			"apps/web/src/components/appLayout/Router.tsx",
			`const p = activeVisitPatient || activePatient; export const X = () => <PatientCockpit activePatient={p} activeImagingStudies={activeImagingStudies} />;`,
		).length,
		1,
	);
	assert.deepEqual(
		scanCockpitPatientPropMismatch(
			"apps/web/src/components/appLayout/Router.tsx",
			`const p = activeVisitPatient || activePatient; export const X = () => <PatientCockpit activePatient={p} activeImagingStudies={cockpitImagingStudies} />;`,
		),
		[],
	);

	assert.equal(
		scanUiRoleSwitcherGatesApi(
			"apps/web/src/components/settings/Card.tsx",
			`useEffect(() => { if (selectedWorkspaceRole === "owner") void fetchLicenseApi(); }, [selectedWorkspaceRole]);`,
		).length,
		1,
	);
	assert.deepEqual(
		scanUiRoleSwitcherGatesApi(
			"apps/web/src/components/settings/Card.tsx",
			`const lbl = selectedWorkspaceRole === "owner" ? "Владелец" : "Врач";`,
		),
		[],
	);

	assert.equal(
		scanWebTimezoneAndIsoDateAst(
			"apps/web/src/components/schedule/Cell.tsx",
			`const iso = new Date().toISOString(); const ymd = iso.slice(0, 10); const t = dt.toLocaleTimeString("ru-RU", { /* timeZone */ hour: "2-digit" });`,
		).length,
		2,
	);
	assert.deepEqual(
		scanWebTimezoneAndIsoDateAst(
			"apps/web/src/components/schedule/Cell.tsx",
			`const t = dt.toLocaleTimeString("ru-RU", { timeZone: clinicTimezone, hour: "2-digit" });`,
		),
		[],
	);

	assert.equal(
		scanSvgStaticIdsChartsAndPrint(
			"apps/web/src/components/ui/charts/Bar.tsx",
			`export const B = () => <svg><defs><linearGradient id="bar-g" /></defs><rect fill="url(#bar-g)" /></svg>;`,
		).length,
		2,
	);
	assert.deepEqual(
		scanSvgStaticIdsChartsAndPrint(
			"apps/web/src/components/ui/charts/Bar.tsx",
			`export const B = ({ uid }: { uid: string }) => <svg><defs><linearGradient id={\`\${uid}-bar\`} /></defs><rect fill={\`url(#\${uid}-bar)\`} /></svg>;`,
		),
		[],
	);

	const wcagHits = scanWcagDarkContrastAndMutedOpacity(
		"apps/web/src/components/recalls/View.tsx",
		`export const V = () => (<div><span className="dark:text-teal-600">A</span><span className="bg-[var(--primary-soft)] text-[var(--primary)]">B</span><label className="opacity-50"><span className="text-[var(--ink-muted)]">C</span></label></div>);`,
	).map((h) => h.rule);
	assert.deepEqual(wcagHits.sort(), ["dark_primary_soft_low_contrast", "dark_teal_low_contrast", "wcag_disabled_muted_opacity"]);

	assert.equal(
		scanHardcodedRuPluralNoun("apps/web/src/components/settings/Chairs.tsx", `export const C = ({ n }: { n: number }) => <span>{n} кресел</span>;`).length,
		1,
	);
	assert.deepEqual(
		scanHardcodedRuPluralNoun("apps/web/src/components/settings/Chairs.tsx", `export const C = ({ n }: { n: number }) => <span>{formatPlural("ru-RU", n, { one: "{count} кресло", few: "{count} кресла", many: "{count} кресел", other: "{count} кресел" })}</span>;`),
		[],
	);

	assert.equal(
		scanMobileTableMinWidthCss("docs/styles/showcase-modules.css", `.autonomy-table { min-width: 680px; }`).length,
		1,
	);
	assert.deepEqual(
		scanMobileTableMinWidthCss("docs/styles/showcase-modules.css", `.autonomy-table { min-width: 680px; } @media (max-width: 768px) { .autonomy-table { min-width: 0; } }`),
		[],
	);
});

test("ROT-062 V4 Frontend AST Guards: 2x positive/negative/bypass coverage across all 9 UI/CSS rules", () => {
	// 1. dente-button-h-auto-without-multiline
	assert.equal(
		scanDenteButtonHAutoWithoutMultiline(
			"apps/web/src/components/booking/BookingDoctorCard.tsx",
			`export const C = () => (<><DenteButton className="h-auto w-full p-3 flex-col"><div>Dr</div><div>Spec</div></DenteButton><DenteButton multiline={false} className="h-auto py-2">Card</DenteButton></>);`,
		).length,
		2,
	);
	assert.deepEqual(
		scanDenteButtonHAutoWithoutMultiline(
			"apps/web/src/components/booking/BookingDoctorCard.tsx",
			`export const C = () => (<><DenteButton multiline className="h-auto w-full p-3 flex-col"><div>Dr</div><div>Spec</div></DenteButton><DenteButton variant="ghost" className="h-auto min-h-0 p-0 text-xs">Скрыть</DenteButton></>);`,
		),
		[],
	);

	// 2. mobile-multiline-button-missing-flex-col
	assert.equal(
		scanMobileMultilineButtonMissingFlexCol(
			"apps/web/src/components/ui/DenteSankeyFlow.tsx",
			`export const F = () => (<><button className="w-full space-y-1 text-left"><div>A</div><div>B</div></button><button className="w-full block p-3"><div>A</div><div>B</div></button></>);`,
		).length,
		2,
	);
	assert.deepEqual(
		scanMobileMultilineButtonMissingFlexCol(
			"apps/web/src/components/ui/DenteSankeyFlow.tsx",
			`export const F = () => (<><button className="w-full flex flex-col space-y-1 text-left"><div>A</div><div>B</div></button><button className="w-full min-h-[52px] flex items-center justify-between"><div>Label</div><div>Badge</div></button></>);`,
		),
		[],
	);

	// 3. print-raw-tooth-state-and-minus-zero
	assert.equal(
		scanPrintRawToothStateAndMinusZero(
			"apps/web/src/components/documents/DentalFormulaRowTable.tsx",
			`export const T = ({ formulaMap, t, defaultState, fee }: any) => (<div><span>{formulaMap?.[t]?.state || defaultState}</span><span>pulpitis</span><span>-{fee} ₽</span></div>);`,
		).length,
		1,
	);
	assert.equal(
		scanPrintRawToothStateAndMinusZero(
			"apps/web/src/components/payroll/exports/doctorPayslipHtmlExporter.ts",
			"export const mk = (labRub: string, tooth: { state: string }) => `<td>-${labRub} ₽</td>\n<td>${tooth.state}</td>`;",
		).length,
		2,
	);
	assert.deepEqual(
		scanPrintRawToothStateAndMinusZero(
			"apps/web/src/components/documents/DentalFormulaRowTable.tsx",
			`export const T = ({ tooth, fee }: any) => (<div><span>{TOOTH_STATE_LABELS[tooth.state]}</span>{fee > 0 ? <span>-{fee} ₽</span> : <span>0 ₽</span>}</div>);`,
		),
		[],
	);

	// 4. tailwind-var-opacity-website + hardcoded-ru-plural-noun on website
	assert.equal(
		scanTailwindVarOpacityWebsite(
			"apps/website/src/islands/SelfServiceCheckoutIsland.tsx",
			`export const C = () => (<div className="border-[var(--danger-fg)]/30 hover:bg-[var(--paper-soft)]/70" />);`,
		).length,
		1,
	);
	assert.deepEqual(
		scanTailwindVarOpacityWebsite(
			"apps/website/src/islands/SelfServiceCheckoutIsland.tsx",
			`export const C = () => (<div className="border-[var(--primary-border)] bg-[var(--paper-soft)]" />);`,
		),
		[],
	);
	assert.deepEqual(
		scanTailwindVarOpacityWebsite(
			"apps/web/src/components/Any.tsx",
			`export const C = () => (<div className="border-[var(--primary)]/30" />);`,
		),
		[],
	);
	assert.equal(
		scanHardcodedRuPluralNoun(
			"apps/website/src/data/lossCalculator.ts",
			"export const lbl = (n: number, m: number) => `${n} кресел · ${m} врачей`;",
		).length,
		2,
	);

	// 5a. dark-watermark-override-missing-not
	assert.equal(
		scanDarkWatermarkOverrideCss(
			"apps/web/src/styles/printStyles/printIsolation.css",
			`:is([data-theme="dark"]) :is(.pro-a4-physical-sheet) :is(div, span) { color: #000000 !important; }`,
		).length,
		1,
	);
	assert.deepEqual(
		scanDarkWatermarkOverrideCss(
			"apps/web/src/styles/theme-overrides.css",
			`[data-theme="dark"] .print-paper-sheet *:not(.doc-watermark) { color: #000 !important; }\n[data-theme="dark"] .print-paper-sheet table.a4-table th { color: #000 !important; }`,
		),
		[],
	);

	// 5b. tab-filter-primary-variant
	assert.equal(
		scanTabFilterPrimaryVariant(
			"apps/web/src/components/booking/BookingDaysRibbon.tsx",
			`export const R = ({ days, active }: any) => <div>{days.map((d: string) => <DenteButton key={d} variant={active === d ? "primary" : "secondary"}>{d}</DenteButton>)}</div>;`,
		).length,
		1,
	);
	assert.deepEqual(
		scanTabFilterPrimaryVariant(
			"apps/web/src/components/booking/BookingDaysRibbon.tsx",
			`export const R = ({ days }: any) => <div>{days.map((d: string) => <DenteButton key={d} variant="secondary">{d}</DenteButton>)}</div>;`,
		),
		[],
	);

	// 5c. modal-header-actions-no-mobile-wrap
	assert.equal(
		scanModalHeaderActionsNoMobileWrap(
			"apps/web/src/components/ui/DenteDrawer.tsx",
			`export const D = ({ headerActions }: any) => <div className="flex items-center gap-1 shrink-0">{headerActions}</div>;`,
		).length,
		1,
	);
	assert.deepEqual(
		scanModalHeaderActionsNoMobileWrap(
			"apps/web/src/components/ui/DenteDrawer.tsx",
			`export const D = ({ headerActions }: any) => <div className="flex flex-wrap items-center gap-1">{headerActions}</div>;`,
		),
		[],
	);

	// 9b. raw-hashchange-outside-router
	assert.equal(
		scanRawHashchangeOutsideRouter(
			"apps/web/src/main.tsx",
			`window.addEventListener("hashchange", sync); window.onhashchange = sync;`,
		).length,
		2,
	);
	assert.deepEqual(
		scanRawHashchangeOutsideRouter(
			"apps/web/src/router/routeResolver.ts",
			`window.addEventListener("hashchange", sync);`,
		),
		[],
	);

	// 9c. api-dto-zero-fallback-missing-field
	assert.equal(
		scanApiDtoZeroFallbackMissingField(
			"apps/web/src/components/analytics/analyticsCatalogData.ts",
			`const a = readNumProp(d, "rebookingPercent") ?? 0; const b = Number(kpis.chairOccupancyRatePercent ?? 0);`,
		).length,
		2,
	);
	assert.deepEqual(
		scanApiDtoZeroFallbackMissingField(
			"apps/web/src/components/analytics/analyticsCatalogData.ts",
			`const a = readNumProp(d, "rebookingPercent") ?? null; const visits = readNumProp(d, "visits") ?? 0;`,
		),
		[],
	);
});

test("ROT-067 V5 UI AST Guards: visible_804n_code_in_jsx, silent_number_nonzero_fallback, prod_console_log (pos + neg)", () => {
	// 1. visible_804n_code_in_jsx
	const bad804 = `
		export const Aligner = () => (
			<div>
				<span>A16.07.025.001</span>
				<div title="Процедура A16.07.002">Деталь</div>
				<p>{"A11.07.012"}</p>
			</div>
		);
	`;
	assert.equal(scanVisible804nCodeInJsx("apps/web/src/components/orthodontics/AlignerCaseTracker.tsx", bad804).length, 3);
	const clean804 = `
		const DATA = [{ code804n: "A16.07.025.001", label: "Межзубная сепарация" }];
		export const Clean = () => (
			<div>
				<input placeholder="Например: A16.07.002" value={DATA[0].code804n} />
				<span>{DATA[0].label}</span>
			</div>
		);
	`;
	assert.deepEqual(scanVisible804nCodeInJsx("apps/web/src/components/orthodontics/Clean.tsx", clean804), []);
	assert.deepEqual(
		scanVisible804nCodeInJsx("apps/web/src/components/treatment-plans/completedActPrint/ActPrintServicesTable.tsx", `export const T = () => <td>A26.07.001</td>;`),
		[],
	);

	// 2. silent_number_nonzero_fallback
	const badNonzero = `
		export function f(rawVal: string, code: string) {
			const a = parseFloat(rawVal) || 0.2;
			const b = Number.parseInt(code, 10) || 16;
			const c = parseFloat(rawVal) ?? 21.0;
			return [a, b, c];
		}
	`;
	assert.equal(scanSilentNumberNonzeroFallback("apps/web/src/components/orthodontics/AlignerCaseTracker.tsx", badNonzero).length, 3);
	const cleanNonzero = `
		export function f(rawPage: string, rawLimit: string, rawVal: string) {
			const page = parseInt(rawPage, 10) || 1;
			const pageSize = parseInt(rawLimit, 10) || 20;
			const parsed = Number.parseFloat(rawVal);
			if (!Number.isFinite(parsed)) return null;
			return { page, pageSize, parsed };
		}
	`;
	assert.deepEqual(scanSilentNumberNonzeroFallback("apps/web/src/components/table/Pager.tsx", cleanNonzero), []);

	// 3. prod_console_log
	const badConsole = `
		export function g() {
			console.log("debug");
			console.warn("warn");
			console.error("err");
		}
	`;
	assert.equal(scanProdConsoleLog("apps/web/src/components/finance/Widget.tsx", badConsole).length, 3);
	for (const allowedPath of [
		"apps/web/src/services/logging/clientLogger.ts",
		"apps/web/src/bootErrorBoundary.tsx",
		"apps/web/src/lib/otaCrashGuard.ts",
		"apps/web/src/service-worker.ts",
		"apps/web/src/components/__tests__/Widget.test.tsx",
	]) {
		assert.deepEqual(scanProdConsoleLog(allowedPath, badConsole), [], `Must exempt ${allowedPath}`);
	}
});

test("ROT-067 V6 UI AST Guards: mandate/tracker, GPU/base64, F-keys, input[type=time], JSX colon, RTL bidi, unsafe HTML (2x pos+neg)", () => {
	// 1. visible_mandate_or_tracker_leak
	const badMandate = `
		export const B = () => (
			<div>
				<p>Автономный режим (Мандаты 8e и 8n)</p>
				<span title="Статус (8x)">Готово</span>
				<span>{"Задача ROT-067"}</span>
			</div>
		);
	`;
	assert.equal(scanVisibleMandateOrTrackerLeak("apps/web/src/components/settings/Brand.tsx", badMandate).length, 3);
	const cleanMandate = `
		// Комментарий: Мандаты 8e и 8n, (8x), ROT-067
		const TRACKER_NOTE = "ROT-067";
		export const Clean = () => <div><span>{TRACKER_NOTE ? "Ширина 8 мм" : "Норма"}</span></div>;
	`;
	assert.deepEqual(scanVisibleMandateOrTrackerLeak("apps/web/src/components/settings/Clean.tsx", cleanMandate), []);
	assert.deepEqual(scanVisibleMandateOrTrackerLeak("apps/web/src/components/settings/__tests__/Clean.test.tsx", badMandate), []);

	// 2. visible_gpu_or_base64_jargon
	const badGpu = `
		export const G = () => (
			<div>
				<span>Режим Potato · SwiftShader</span>
				<p>0x0000C0DE · Даунскейл 3D · C1-сплайн · Catmull-Rom</p>
				<input placeholder="data:image/png;base64,iVBORw0KGgo=" />
			</div>
		);
	`;
	assert.equal(scanVisibleGpuOrBase64Jargon("apps/web/src/components/settings/Cbct.tsx", badGpu).length, 3);
	const cleanGpu = `
		const isPotato = (tier: string) => tier === "potato";
		const sample = "data:image/png;base64,iVBORw0KGgo=";
		export const Clean = ({ tier }: { tier: string }) => (
			<img src={sample} alt={isPotato(tier) ? "Экономичный режим" : "Полное качество"} />
		);
	`;
	assert.deepEqual(scanVisibleGpuOrBase64Jargon("apps/web/src/components/settings/Clean.tsx", cleanGpu), []);

	// 3. visible_function_key_shortcut
	const badFkey = `
		export const K = () => (
			<div>
				<button>Подробнее (F1)</button>
				<span title="Экспорт (F8)">Выгрузка</span>
			</div>
		);
	`;
	assert.equal(scanVisibleFunctionKeyShortcut("apps/web/src/components/inventory/Bar.tsx", badFkey).length, 2);
	const cleanFkey = `
		export const Clean = () => <button onKeyDown={(e) => { if (e.key === "F8") return; }}>Подробнее</button>;
	`;
	assert.deepEqual(scanVisibleFunctionKeyShortcut("apps/web/src/components/inventory/Clean.tsx", cleanFkey), []);
	assert.deepEqual(scanVisibleFunctionKeyShortcut("apps/web/src/components/help/helpCatalog/IllustratedKnowledgeArticleView.tsx", badFkey), []);

	// 4. native_input_time
	assert.equal(
		scanNativeInputTime("apps/web/src/components/settings/Hours.tsx", `export const H = () => <><input type="time" /><DenteInput type={"time"} /></>;`).length,
		2,
	);
	assert.deepEqual(
		scanNativeInputTime("apps/web/src/components/settings/Hours.tsx", `export const H = () => <DenteSelect options={timeOptions} />;`),
		[],
	);

	// 5. jsx_colon_missing_space
	assert.equal(
		scanJsxColonMissingSpace("apps/web/src/components/inventory/Fefo.tsx", `export const F = ({ n }: { n: number }) => <span>Все партии:{n}</span>;`).length,
		1,
	);
	assert.deepEqual(
		scanJsxColonMissingSpace(
			"apps/web/src/components/inventory/Fefo.tsx",
			`export const F = ({ n }: { n: number }) => <><span>Все партии:{" "}{n}</span><span>Всего: {n}</span></>;`,
		),
		[],
	);

	// 6. rtl_bidi_money_prefix
	assert.equal(
		scanRtlBidiMoneyPrefix(
			"apps/web/src/components/billing/Bal.tsx",
			`export const B = ({ n }: { n: number }) => <><bdi dir="ltr">{\`+\${formatMoney(n)}\`}</bdi><bdi>+{formatMinorMoney(n)}</bdi></>;`,
		).length,
		2,
	);
	assert.deepEqual(
		scanRtlBidiMoneyPrefix(
			"apps/web/src/components/billing/Bal.tsx",
			`export const B = ({ n }: { n: number }) => <bdi dir="ltr">{\`+\${formatMoney(n).replace(/\\u200F/g, "")}\`}</bdi>;`,
		),
		[],
	);

	// 7. unsafe_dangerously_set_inner_html (dangerouslySetInnerHTML + non-empty .innerHTML/.outerHTML)
	assert.equal(
		scanUnsafeDangerouslySetInnerHtml(
			"apps/web/src/components/print/Qr.tsx",
			`export const Q = ({ svg }: { svg: string }) => <div dangerouslySetInnerHTML={{ __html: svg }} />;`,
		).length,
		1,
	);
	assert.equal(
		scanUnsafeDangerouslySetInnerHtml(
			"apps/web/src/lib/printer.ts",
			`export const setHtml = (el: HTMLElement, raw: string) => { el.innerHTML = raw; el.outerHTML += raw; el.innerHTML = ""; };`,
		).length,
		2,
	);
	assert.deepEqual(
		scanUnsafeDangerouslySetInnerHtml(
			"apps/web/src/components/print/Qr.tsx",
			`export const Q = ({ svg, html }: { svg: string; html: string }) => <><div dangerouslySetInnerHTML={{ __html: sanitizeSignatureSvg(svg) }} /><div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html) }} /></>;`,
		),
		[],
	);
	assert.deepEqual(
		scanUnsafeDangerouslySetInnerHtml(
			"apps/web/src/components/imaging/dental3d/dental3dSceneEngine.ts",
			`export const clear = (el: HTMLElement) => { el.innerHTML = ""; };`,
		),
		[],
	);
});

test("Guard-Hardener V7: scanHookInlineArrowFallbackInDeps catches unstable callback fallbacks in hook deps with 0 FP", () => {
	const bad = `
		export function useCycleData(options?: { onErrorToast?: (m: string) => void; onFiles?: (f: FileList) => void }) {
			const onErrorToast = options?.onErrorToast ?? ((msg: string) => msg);
			const onFiles = options?.onFiles ?? (() => {});
			const run = useCallback(() => onErrorToast("err"), [onErrorToast]);
			useEffect(() => { onFiles([] as unknown as FileList); }, [onFiles]);
			useMemo(() => 1, [options?.onErrorToast || (() => {})]);
			return run;
		}
	`;
	const hits = scanHookInlineArrowFallbackInDeps("apps/web/src/components/sanpin/useCycleData.ts", bad);
	assert.equal(hits.length, 3, `Expected 3 hook inline arrow dep hits, got ${JSON.stringify(hits)}`);

	const clean = `
		const NOOP = () => {};
		export function useCycleDataClean(options?: { onErrorToast?: (m: string) => void }) {
			const onErrorRef = useRef(options?.onErrorToast);
			onErrorRef.current = options?.onErrorToast;
			const safeCb = options?.onErrorToast ?? NOOP;
			const unusedFallback = options?.onErrorToast ?? (() => {});
			const run = useCallback(() => { onErrorRef.current?.("err"); return safeCb; }, [safeCb]);
			return { run, unusedFallback };
		}
	`;
	assert.deepEqual(
		scanHookInlineArrowFallbackInDeps("apps/web/src/components/sanpin/useCycleDataClean.ts", clean),
		[],
	);
});

test("Guard-Hardener V9: css_teal_dark_text_without_dark_override and dente_button_ghost_with_bg (2x pos+neg)", () => {
	// 1. CSS color: var(--teal-dark) without dark override
	assert.equal(
		scanCssTealDarkTextWithoutDarkOverride(
			"apps/web/src/styles/chip.css",
			`.chip.active { background: var(--teal-soft); color: var(--teal-dark); }`,
		).length,
		1,
	);
	assert.deepEqual(
		scanCssTealDarkTextWithoutDarkOverride(
			"apps/web/src/styles/chip.css",
			`.chip.active { color: var(--teal-dark); } :root[data-theme="dark"] .chip.active { color: var(--primary-text); }`,
		),
		[],
	);
	assert.deepEqual(
		scanCssTealDarkTextWithoutDarkOverride(
			"apps/web/src/styles/btn.css",
			`.btn:hover { background: var(--teal-dark); border-color: var(--teal-dark); }`,
		),
		[],
	);

	// 2. <DenteButton variant="ghost"> with rounded-full and bare bg-*
	assert.equal(
		scanDenteButtonGhostWithBg(
			"apps/web/src/components/settings/Toggle.tsx",
			`export const T = () => <DenteButton variant="ghost" className="w-11 h-6 rounded-full bg-[var(--paper-soft)]" />;`,
		).length,
		1,
	);
	assert.deepEqual(
		scanDenteButtonGhostWithBg(
			"apps/web/src/components/settings/Toggle.tsx",
			`export const T = () => <><DenteButton variant="ghost" className="rounded-full hover:bg-[var(--paper-soft)]" /><DenteButton variant="ghost" className="rounded-full !bg-[var(--paper)]" /><DenteButton variant="secondary" className="rounded-full bg-[var(--paper-soft)]" /></>;`,
		),
		[],
	);
});

test("Guard-Hardener V11: qr_dark_missing_preserve_white and scroll_into_view_block_start (2x pos+neg)", () => {
	// 1. qr_dark_missing_preserve_white
	const badQr = `
		export const FiscalQr = ({ qrSvg }: { qrSvg: string }) => (
			<div>
				<div className="w-14 h-14 bg-white dark:bg-white rounded-lg" data-testid="receipt-qr-box">{qrSvg}</div>
				<img className="bg-white dark:bg-white" alt="QR-код для оплаты" data-preserve-white="false" />
			</div>
		);
	`;
	const badQrHits = scanQrDarkMissingPreserveWhite("apps/web/src/components/finance/FiscalQr.tsx", badQr);
	assert.equal(badQrHits.length, 2, `Expected 2 QR dark:bg-white hits without data-preserve-white, got: ${JSON.stringify(badQrHits)}`);

	const cleanQr = `
		export const CleanQr = ({ qrSvg }: { qrSvg: string }) => (
			<div>
				<div className="w-14 h-14 bg-white dark:bg-white rounded-lg" data-preserve-white="true" data-testid="receipt-qr-box">{qrSvg}</div>
				<div data-preserve-white="true"><img className="bg-white dark:bg-white" alt="QR-код" /></div>
				<button className="dark:bg-white/5 text-[var(--ink)]">Не QR</button>
				<div className="dark:bg-white/10">Полупрозрачный фон</div>
			</div>
		);
	`;
	assert.deepEqual(
		scanQrDarkMissingPreserveWhite("apps/web/src/components/finance/CleanQr.tsx", cleanQr),
		[],
	);
	assert.deepEqual(
		scanQrDarkMissingPreserveWhite("apps/web/src/components/finance/__tests__/FiscalQr.test.tsx", badQr),
		[],
	);

	// 2. scroll_into_view_block_start
	const badScroll = `
		export function nav(el: HTMLElement) {
			el.scrollIntoView({ behavior: "smooth", block: "start" });
			motionSafeScrollIntoView(el, { block: "start" });
		}
	`;
	const badScrollHits = scanScrollIntoViewBlockStart("apps/web/src/components/lab/LabForm.tsx", badScroll);
	assert.equal(badScrollHits.length, 2, `Expected 2 scrollIntoView block:start hits, got: ${JSON.stringify(badScrollHits)}`);

	const cleanScroll = `
		export function nav(el: HTMLElement) {
			el.scrollIntoView({ behavior: "smooth", block: "nearest" });
			motionSafeScrollIntoView(el, { block: "center" });
			el.scrollIntoView({ behavior: "smooth" });
			// el.scrollIntoView({ block: "start" });
		}
	`;
	assert.deepEqual(
		scanScrollIntoViewBlockStart("apps/web/src/components/lab/LabForm.tsx", cleanScroll),
		[],
	);
	assert.deepEqual(
		scanScrollIntoViewBlockStart("apps/web/src/tests/motionPreference.test.ts", badScroll),
		[],
	);
	assert.deepEqual(
		scanScrollIntoViewBlockStart("apps/web/src/utils/localScroll.ts", badScroll),
		[],
	);
});

test("Guard-Hardener V12: zod_safeparse_silent_empty_fallback, unscoped_dente_localstorage_key, and local_brand_preset_clone_outside_shared (2x pos+neg)", () => {
	// 1. zod_safeparse_silent_empty_fallback
	const badZod = `
		export function loadItems(raw: unknown) {
			const parsed = itemsSchema.safeParse(raw);
			if (!parsed.success) return [];
			const cfg = cfgSchema.safeParse(raw);
			if (!cfg.success) {
				return { configured: false, groupId: null };
			}
			const opt = optSchema.safeParse(raw);
			return opt.success ? opt.data : null;
		}
	`;
	const badZodHits = scanZodSafeParseSilentEmptyFallback("apps/web/src/services/badApi.ts", badZod);
	assert.equal(badZodHits.length, 3, `Expected 3 silent safeParse fallback hits, got ${JSON.stringify(badZodHits)}`);

	const cleanZod = `
		export function loadItemsSafe(raw: unknown) {
			const parsed = itemsSchema.safeParse(raw);
			if (!parsed.success) {
				clientLogger.warn("Invalid payload", parsed.error.issues);
				throw new Error("Некорректный ответ сервера");
			}
			const avail = availSchema.safeParse(raw);
			const msg = (parsed.success ? parsed.data.message : undefined) || "Ошибка загрузки";
			return { ok: avail.success, availability: avail.success ? avail.data : null, msg };
		}
	`;
	assert.deepEqual(scanZodSafeParseSilentEmptyFallback("apps/web/src/services/goodApi.ts", cleanZod), []);
	assert.deepEqual(scanZodSafeParseSilentEmptyFallback("apps/web/src/services/__tests__/badApi.test.ts", badZod), []);

	// 2. unscoped_dente_localstorage_key
	const badLs = `
		export function saveDrafts(planId: string) {
			localStorage.setItem("dente_pending_checkout", "{}");
			localStorage.setItem(\`dente_plan_draft_\${planId}\`, "{}");
			localStorage.setItem("dente_pending_lab_order_draft", "{}");
			localStorage.setItem("dente_schedule_quick_booking_draft", "{}");
		}
	`;
	const badLsHits = scanUnscopedDenteLocalStorageKey("apps/web/src/components/visit/Draft.ts", badLs);
	assert.equal(badLsHits.length, 4, `Expected 4 unscoped localStorage key hits, got ${JSON.stringify(badLsHits)}`);

	const cleanLs = `
		const PENDING_CHECKOUT_BASE_KEY = "dente_pending_checkout";
		export function saveDraftsSafe(orgId: string, planId: string) {
			localStorage.setItem("dente_theme", "dark");
			localStorage.setItem(buildPendingCheckoutStorageKey("dente_pending_checkout", orgId), "{}");
			localStorage.setItem(\`dente_plan_draft_\${orgId}_\${planId}\`, "{}");
			clientLogger.warn("Не удалось прочитать dente_pending_checkout");
			return PENDING_CHECKOUT_BASE_KEY;
		}
	`;
	assert.deepEqual(scanUnscopedDenteLocalStorageKey("apps/web/src/components/visit/DraftSafe.ts", cleanLs), []);
	assert.deepEqual(scanUnscopedDenteLocalStorageKey("apps/web/src/lib/safeStorageModules/clinicScopedStorageCleanup.ts", badLs), []);
	assert.deepEqual(scanUnscopedDenteLocalStorageKey("apps/web/src/components/__tests__/Draft.test.ts", badLs), []);

	// 3. local_brand_preset_clone_outside_shared
	const badBrand = `
		export const PRESETS = ["Ультракаин Д-С", "Osstem TS III", "Filtek Ultimate", "Estelite Asteria", "Philips ZOOM"];
		export const Card = () => <span>Имплантат Straumann BLX</span>;
	`;
	const badBrandHits = scanLocalBrandPresetCloneOutsideShared(badBrand, "apps/web/src/components/visit/MyPresets.tsx");
	assert.equal(badBrandHits.length, 2, `Expected 2 lines with brand clones, got ${JSON.stringify(badBrandHits)}`);

	const cleanBrand = `
		export const PRESETS = ["Артикаин 4%", "Титановый имплантат SLA", "Нанокомпозит светоотверждаемый"];
		// Ультракаин, Straumann в комментарии игнорируются
	`;
	assert.deepEqual(scanLocalBrandPresetCloneOutsideShared(cleanBrand, "apps/web/src/components/visit/MyPresets.ts"), []);
	assert.deepEqual(scanLocalBrandPresetCloneOutsideShared(badBrand, "packages/shared/src/ai/dentalSpeechPostProcessor.ts"), []);
	assert.deepEqual(scanLocalBrandPresetCloneOutsideShared(badBrand, "apps/api/src/speech/dentalSpeechPostProcessor.ts"), []);
	assert.deepEqual(scanLocalBrandPresetCloneOutsideShared(badBrand, "apps/api/src/speech/dentalStylesAndPhonetics.ts"), []);
	assert.deepEqual(scanLocalBrandPresetCloneOutsideShared(badBrand, "apps/web/src/components/visit/__tests__/MyPresets.test.tsx"), []);
	assert.deepEqual(scanLocalBrandPresetCloneOutsideShared(badBrand, "apps/api/src/db/migrations/0001.ts"), []);
});

test("Guard-Hardener V13: primary_text_on_primary_bg and hidden_money_label_mobile catch real UI conflicts with 0 FP", () => {
	const badPrimary = `
		export const B = () => (
			<div>
				<button className="bg-[var(--primary)] !text-[var(--primary)]">Сохранить</button>
				<DenteButton variant="primary" className="!text-[var(--primary)]">Отправить</DenteButton>
			</div>
		);
	`;
	const badPrimaryHits = scanTsxUiPurity("apps/web/src/components/roadmap/BadBtn.tsx", badPrimary)
		.filter((h) => h.rule === "primary_text_on_primary_bg");
	assert.equal(badPrimaryHits.length, 2, `Expected 2 primary_text_on_primary_bg hits, got: ${JSON.stringify(badPrimaryHits)}`);

	const cleanPrimary = `
		export const C = ({ active }: { active: boolean }) => (
			<div>
				<button className={active ? "bg-[var(--primary)] text-white" : "!bg-[var(--primary-soft)] !text-[var(--primary)]"}>Таб</button>
				<DenteButton variant="secondary" className="!bg-[var(--primary-soft)] !text-[var(--primary)]">Мягкий</DenteButton>
				<button className="bg-[var(--primary)]/15 !text-[var(--primary)]">Полупрозрачный</button>
				<DenteButton variant="primary" className="!text-white">Ок</DenteButton>
			</div>
		);
	`;
	assert.deepEqual(
		scanTsxUiPurity("apps/web/src/components/roadmap/CleanBtn.tsx", cleanPrimary)
			.filter((h) => h.rule === "primary_text_on_primary_bg"),
		[],
	);

	const badHiddenMoney = `
		export const H = ({ m }: { m: number }) => (
			<div>
				<span className="hidden sm:inline"> · Средняя маржа {m}%</span>
				<span className="hidden md:inline">Себестоимость: {m} ₽</span>
			</div>
		);
	`;
	const hiddenHits = scanTsxUiPurity("apps/web/src/components/lab/BadMoney.tsx", badHiddenMoney)
		.filter((h) => h.rule === "hidden_money_label_mobile");
	assert.equal(hiddenHits.length, 2, `Expected 2 hidden_money_label_mobile hits, got: ${JSON.stringify(hiddenHits)}`);

	const cleanHiddenMoney = `
		export const H = ({ nom }: { nom: number }) => (
			<div>
				<span className="sm:hidden">+{nom}</span>
				<span className="hidden sm:inline">+{nom} ₽</span>
				<span className="sm:hidden">Маржа</span>
				<span className="hidden sm:inline">Средняя маржа</span>
				<span className="hidden sm:inline">Обновить отчёты</span>
			</div>
		);
	`;
	assert.deepEqual(
		scanTsxUiPurity("apps/web/src/components/lab/CleanMoney.tsx", cleanHiddenMoney)
			.filter((h) => h.rule === "hidden_money_label_mobile"),
		[],
	);
});

test("Guard-Hardener V16: ui_hardcoded_brand_extended + check-i18n brand guard catch brands with 0 FP on *.max*, matchers, aliases, speech dicts, comments & tests", () => {
	// 1. Positives across all extended brands & visible JSX/prop surfaces
	const dirtyBrandUi = `
		export const CATALOG = [
			{ nameRu: "Коронка Prettau", desc: "Цирконий Katana ML" },
			{ label: "Керамика IPS e.max", subtitle: "Фиксация на Variolink Esthetic" },
			{ description: "Временная конструкция Protemp 4", stageName: "Элайнеры Spark Aligners" },
			{ clinicalDescription: "Цельнокерамическая вкладка e.max Press" },
		];
		export const View = () => (
			<div>
				<span>Цирконий и E-max</span>
				<button title="Выбрать e.max" aria-label="Коронка Katana" placeholder="Например: Protemp">Выбрать</button>
			</div>
		);
	`;
	const posHits = scanExtendedHardcodedBrandUi("apps/web/src/components/lab/DirtyBrand.tsx", dirtyBrandUi);
	const matchedBrands = new Set(posHits.map((h) => h.brand.toLowerCase()));
	for (const expected of ["prettau", "katana ml", "ips e.max", "variolink", "protemp", "spark aligners", "e.max", "e-max"]) {
		assert.ok(matchedBrands.has(expected), `Expected brand "${expected}" in ${JSON.stringify([...matchedBrands])}`);
	}
	assert.equal(posHits.length, 11, `Expected 11 distinct visible brand hits, got: ${JSON.stringify(posHits)}`);

	// 2. Template literal & string concat catch brand text without matching JS member expressions
	const tplHits = scanExtendedHardcodedBrandUi(
		"apps/web/src/components/treatment-plans/Auto.ts",
		'export const mk = (num: number, lease: { maxOfflineReceipts: number }) => ({ customTitle: "Коронка Prettau " + num, title: `Лимит ${lease.maxOfflineReceipts} · винир e.max` });',
	);
	assert.equal(tplHits.length, 2, `Expected 2 concat/template brand hits, got: ${JSON.stringify(tplHits)}`);

	// 3. Negatives: JS member properties, .includes/.test matchers, aliases/keywords (incl. nested label descriptors), comments, tests, speech dicts
	const cleanCode = `
		// Prettau, Katana ML, IPS e.max, e.max, e-max, Spark Aligners, Variolink, Protemp
		/* E.max комментарий не считается UI */
		export const MATCHERS = {
			aliases: ["e.max", "IPS e.max", "Katana", "Spark Aligners", { label: "e.max", text: "Prettau" }],
			keywords: ["prettau", "e.max", "katana", "variolink"],
			patterns: ["protemp", "e-max"],
			synonyms: ["Prettau"],
		};
		export function checkState(
			lease: { maxOfflineReceipts: number },
			filterState: { maxSharpness: boolean },
			estimatedIsqScore: { maxIsq: number },
			state: { maximizedViewport: string },
			raw: string,
		) {
			const matched = raw.includes("e.max") || raw.includes("e-max") || /prettau/i.test(raw);
			const logMatch = raw.includes({ title: "e.max" }.title);
			const limit = lease.maxOfflineReceipts + estimatedIsqScore.maxIsq;
			const sharp = filterState.maxSharpness;
			const vp = state.maximizedViewport;
			return (
				<div data-ok={matched && logMatch} title={raw.includes("e.max") ? "Керамика" : "Цирконий"}>
					<span>{limit}</span>
					<span>{String(sharp)}</span>
					<span>{vp}</span>
					<span>{\`Лимит чеков: \${lease.maxOfflineReceipts}\`}</span>
					<span>{raw.includes("Katana") ? "Цирконий" : "Керамика"}</span>
					<span>Диоксид циркония и прессованная керамика</span>
				</div>
			);
		}
	`;
	assert.deepEqual(
		scanExtendedHardcodedBrandUi("apps/web/src/components/lab/CleanBrand.tsx", cleanCode),
		[],
	);
	for (const exemptPath of [
		"apps/web/src/components/lab/__tests__/DirtyBrand.test.tsx",
		"apps/api/src/speech/dentalSpeechPostProcessor.ts",
		"apps/api/src/speech/dentalStylesAndPhonetics.ts",
		"packages/shared/src/ai/dentalSpeechPostProcessor.ts",
		"apps/web/src/components/catalog/pricelist/servicePricelist/clinicalSynonymsSurgery.ts",
	]) {
		assert.deepEqual(
			scanExtendedHardcodedBrandUi(exemptPath, dirtyBrandUi),
			[],
			`Exempt path ${exemptPath} must produce 0 findings`,
		);
	}

	// 4. Regex unit check on the 4 exact *.max* JS property patterns
	for (const expr of [
		"lease.maxOfflineReceipts",
		"filterState.maxSharpness",
		"estimatedIsqScore.maxIsq",
		"state.maximizedViewport",
		"example.max",
		"e.max_score",
	]) {
		assert.equal(EXTENDED_HARDCODED_BRAND_UI_RE.test(expr), false, `Must NOT match JS identifier "${expr}"`);
	}

	// 5. check-i18n.mjs dictionary brand rule parity (pos + neg)
	const i18nBrandRule = FORBIDDEN_CLINICAL_UI_PATTERNS.find((p) => p.id === "hardcoded_implant_brand");
	assert.ok(i18nBrandRule, "Missing hardcoded_implant_brand in FORBIDDEN_CLINICAL_UI_PATTERNS");
	for (const badVal of [
		"Коронка Prettau",
		"Диоксид циркония Katana",
		"Цирконий Katana ML",
		"Керамика IPS e.max",
		"Вкладка e.max",
		"Винир E-max",
		"Элайнеры Spark Aligners",
		"Цемент Variolink Esthetic",
		"Временная коронка Protemp 4",
	]) {
		assert.equal(i18nBrandRule.regex.test(badVal), true, `check-i18n must catch "${badVal}"`);
	}
	for (const cleanVal of [
		"Диоксид циркония",
		"Прессованная керамика",
		"lease.maxOfflineReceipts",
		"state.maximizedViewport",
		"example.max",
	]) {
		assert.equal(i18nBrandRule.regex.test(cleanVal), false, `check-i18n must NOT false-positive on "${cleanVal}"`);
	}
});

test("Guard-Hardener V17: overflow_hidden_wraps_sticky catches sticky-under-hidden and shell !overflow-hidden with 0 FP on DenteVirtualTable/DSD", () => {
	// Positives: (1) non-scrolling overflow-hidden wrapping sticky header; (2) shell !overflow-hidden
	const badWrap = `
		export function BadLayout() {
			return (
				<div className="rounded-xl overflow-hidden bg-[var(--paper)]">
					<div className="flex flex-col">
						<header className="sticky top-0 z-10">Header</header>
					</div>
				</div>
			);
		}
	`;
	const wrapHits = scanOverflowHiddenWrapsSticky("apps/web/src/components/settings/BadLayout.tsx", badWrap);
	assert.equal(wrapHits.length, 1, `Expected 1 sticky-under-overflow-hidden hit, got ${JSON.stringify(wrapHits)}`);
	assert.equal(wrapHits[0].rule, "overflow_hidden_wraps_sticky");

	const badShell = `
		export function BadShell() {
			return (
				<section
					data-testid="settings-view"
					className="dente-settings-shell flex flex-col h-[calc(100dvh-118px)] !overflow-hidden rounded-2xl"
				>
					<div>Child with sticky</div>
				</section>
			);
		}
	`;
	const shellHits = scanOverflowHiddenWrapsSticky("apps/web/src/features/settings-onboarding/shell/BadShell.tsx", badShell);
	assert.equal(shellHits.length, 1, `Expected 1 shell !overflow-hidden hit, got ${JSON.stringify(shellHits)}`);

	// Negatives: (1) overflow-clip; (2) intermediate overflow-y-auto scroll container (DenteVirtualTable); (3) DSD canvas ternary; (4) test file
	const cleanVirtualTable = `
		export function CleanTable() {
			return (
				<div className="rounded-xl border border-[var(--line)] overflow-hidden">
					<div className="overflow-y-auto overflow-x-auto overscroll-contain">
						<table><thead className="sticky top-0"><tr><th>A</th></tr></thead></table>
					</div>
				</div>
			);
		}
	`;
	assert.deepEqual(scanOverflowHiddenWrapsSticky("apps/web/src/components/ui/DenteVirtualTable.tsx", cleanVirtualTable), []);

	const cleanClip = `
		export function CleanShell() {
			return (
				<section data-testid="settings-view" className="dente-settings-shell flex flex-col overflow-clip">
					<header className="sticky top-0">Ok</header>
				</section>
			);
		}
	`;
	assert.deepEqual(scanOverflowHiddenWrapsSticky("apps/web/src/features/settings-onboarding/shell/CleanShell.tsx", cleanClip), []);

	const cleanDsd = `
		export function PhotoModal({ activeViewMode }: { activeViewMode: string }) {
			return (
				<div className={\`photo-protocol-body min-h-0 \${activeViewMode === 'dsd' ? '!p-0 !overflow-hidden' : ''}\`}>
					<div>Canvas</div>
				</div>
			);
		}
	`;
	assert.deepEqual(scanOverflowHiddenWrapsSticky("apps/web/src/components/photography/ClinicalPhotoProtocolModal.tsx", cleanDsd), []);
	assert.deepEqual(scanOverflowHiddenWrapsSticky("apps/web/src/components/settings/__tests__/BadLayout.test.tsx", badWrap), []);
});

test("Guard-Hardener V18: mobile_breakpoint_768_1px_trap catches 768px / innerWidth<=768 with 0 FP on 767.98px, 767px, <768, comments & tests", () => {
	// CSS positives + negatives
	const badCss = `
		/* @media (max-width: 768px) { .ignored {} } */
		@media (max-width: 768px) { .a { display: block; } }
		@media (max-width: 768.0px) and (pointer: coarse) { .b { min-height: 44px; } }
	`;
	const cssHits = scanMobileBreakpoint768TrapCss("apps/web/src/styles/sample.css", badCss);
	assert.equal(cssHits.length, 2, `Expected 2 CSS 768px hits (comment ignored), got ${JSON.stringify(cssHits)}`);
	assert.equal(cssHits[0].line, 3);
	assert.equal(cssHits[1].line, 4);

	const cleanCss = `
		@media (max-width: 767.98px) { .a { min-height: 44px; } }
		@media (max-width: 767px) { .b { display: inline-flex; } }
		@media (min-width: 768px) { .c { display: grid; } }
		@media (max-width: 768.5px) { .d { display: flex; } }
		/* max-width: 768px inside comment */
	`;
	assert.deepEqual(scanMobileBreakpoint768TrapCss("apps/web/src/styles/touchStyles/touchTableActions.css", cleanCss), []);
	assert.deepEqual(scanMobileBreakpoint768TrapCss("apps/web/src/styles/__tests__/sample.css", badCss), []);

	// TS/TSX positives + negatives
	const badTs = `
		// if (window.innerWidth <= 768) return;
		const a = window.innerWidth <= 768;
		const b = 768 >= innerWidth;
		const c = window.matchMedia("(max-width: 768px)").matches;
		const d = "[@media(max-width:768px)]:hidden";
		export const all = [a, b, c, d];
	`;
	const tsHits = scanMobileBreakpoint768TrapTs("apps/web/src/components/Sample.tsx", badTs);
	assert.equal(tsHits.length, 4, `Expected 4 TS/TSX 768px hits, got ${JSON.stringify(tsHits)}`);

	const cleanTs = `
		const a = window.innerWidth < 768;
		const b = window.innerWidth <= 767;
		const c = window.matchMedia("(max-width: 767.98px)").matches;
		const doc = "Legacy note mentions max-width: 768px";
		export const ok = [a, b, c, doc];
	`;
	assert.deepEqual(scanMobileBreakpoint768TrapTs("apps/web/src/components/headerModules/headerStatus/ClinicControlCenterPopover.tsx", cleanTs), []);
	assert.deepEqual(scanMobileBreakpoint768TrapTs("apps/web/src/components/__tests__/Sample.test.tsx", badTs), []);
});

test("Guard-Hardener V19: web_font_mono_money_slashed_zero catches font-mono on money with 0 FP on IDs, codes, pre/code, tests & no double-count", () => {
	const badMoney = `
		export const Card = ({ totalKop, unitKop, rub }: { totalKop: bigint; unitKop: number; rub: number }) => (
			<div>
				<span className="font-mono tabular-nums">{formatKopecksToRub(totalKop)}</span>
				<strong className="dente-money font-mono tabular-nums text-right">{rub} ₽</strong>
				<div className="font-mono">{formatSupplyUnitCostRu(unitKop)}</div>
				<span className={rub > 0 ? "font-mono" : "font-sans"}>{formatDisplayRub(rub)}</span>
				<div className="font-mono"><span className="font-mono">{formatKopecksHumanRu(totalKop)}</span></div>
			</div>
		);
	`;
	const hits = scanFontMonoMoneySlashedZero("apps/web/src/components/billing/Card.tsx", badMoney);
	assert.equal(hits.length, 5, `Expected 5 unique font-mono money hits (no parent+child double count), got ${JSON.stringify(hits)}`);

	const cleanNonMoney = `
		export const Codes = ({ inn, barcode, uuid, sku, phone, totalKop }: any) => (
			<div>
				<span className="dente-money tabular-nums text-right">{formatKopecksToRub(totalKop)}</span>
				<span className="font-mono">{inn}</span>
				<span className="font-mono">{barcode}</span>
				<span className="font-mono">{uuid}</span>
				<span className="font-mono">{sku}</span>
				<span className="font-mono">{phone}</span>
				<span className="font-mono">ИНН 7701234567 · A16.07.002</span>
				<pre className="font-mono">1 000 ₽</pre>
				<code className="font-mono">{formatKopecksToRub(totalKop)}</code>
			</div>
		);
	`;
	assert.deepEqual(scanFontMonoMoneySlashedZero("apps/web/src/components/billing/Codes.tsx", cleanNonMoney), []);
	assert.deepEqual(scanFontMonoMoneySlashedZero("apps/web/src/components/billing/__tests__/Card.test.tsx", badMoney), []);
});

test("Guard-Hardener V20: web_tailwind_max_768_trap, web_dead_tailwind_rtl_variant, and check-ui-purity --staged index guard", () => {
	// 1. web_tailwind_max_768_trap (counts per utility token; skips comments, tests, max-[767.98px]:, max-md:, min-[768px]:)
	const badMax768 = `
		// max-[768px]:hidden — комментарий игнорируется
		export const Btn = ({ wide }: { wide: boolean }) => (
			<div className={\`base max-[768px]:w-11 max-[768px]:min-w-[44px] \${wide ? "max-[768.0px]:h-11" : ""}\`} />
		);
	`;
	const max768Hits = scanTailwindMax768Trap("apps/web/src/components/Btn.tsx", badMax768);
	assert.equal(max768Hits.length, 3, `Expected 3 max-[768px]:* token hits, got ${JSON.stringify(max768Hits)}`);
	assert.equal(max768Hits[0].rule, "web_tailwind_max_768_trap");

	const cleanMax768 = `
		export const OkBtn = () => (
			<div className="max-md:w-11 max-[767.98px]:min-w-[44px] min-[768px]:h-9" />
		);
	`;
	assert.deepEqual(scanTailwindMax768Trap("apps/web/src/components/OkBtn.tsx", cleanMax768), []);
	assert.deepEqual(scanTailwindMax768Trap("apps/web/src/components/__tests__/Btn.test.tsx", badMax768), []);

	// 2. web_dead_tailwind_rtl_variant (blocks transform/flip rtl:* utilities; allows logical layout rtl:* variants)
	const badRtl = `
		// rtl:rotate-180 комментарий
		export const Icon = () => (
			<div>
				<span className="rtl:rotate-180" />
				<span className="rtl:-scale-x-100" />
				<span className={\`w-4 \${"rtl:translate-x-2"}\`} />
				<span className="rtl:skew-x-6" />
			</div>
		);
	`;
	const rtlHits = scanDeadTailwindRtlVariant("apps/web/src/components/Icon.tsx", badRtl);
	assert.equal(rtlHits.length, 4, `Expected 4 rtl transform variant hits, got ${JSON.stringify(rtlHits)}`);
	assert.equal(rtlHits[0].rule, "web_dead_tailwind_rtl_variant");

	const cleanRtl = `
		export const OkIcon = () => (
			<div className="rtl:space-x-reverse rtl:flex-row-reverse rtl:text-right rtl:ms-2 rtl:pe-3">
				<span className="dente-rtl-mirror-icon rotate-180 dente-rtl-unflip" />
			</div>
		);
	`;
	assert.deepEqual(scanDeadTailwindRtlVariant("apps/web/src/components/OkIcon.tsx", cleanRtl), []);
	assert.deepEqual(scanDeadTailwindRtlVariant("apps/web/src/components/__tests__/Icon.test.tsx", badRtl), []);

	// 3. check-ui-purity --staged logic: blocks limit=0 rules, blocks growth on non-zero rules, warns cleanly without growth
	const baseline = {
		limits: {
			web_dead_tailwind_rtl_variant: 0,
			web_tailwind_max_768_trap: 11,
			web_font_mono_money_slashed_zero: 206,
		},
	};
	const stagedRes = scanStagedUiFiles({
		stagedFiles: [
			"apps/web/src/components/RtlBad.tsx",
			"apps/web/src/components/LegacySame.tsx",
			"apps/web/src/components/LegacyGrow.tsx",
			"apps/web/src/components/__tests__/Ignored.test.tsx",
			"apps/api/src/routes/ignored.ts",
		],
		baseline,
		readIndexBlob: (rel) => {
			if (rel.endsWith("RtlBad.tsx")) return `export const A = () => <span className="rtl:rotate-180" />;`;
			if (rel.endsWith("LegacySame.tsx")) return `export const B = () => <span className="font-mono">100 ₽</span>;`;
			if (rel.endsWith("LegacyGrow.tsx")) return `export const C = () => <div className="max-[768px]:w-11 max-[768px]:h-11" />;`;
			return null;
		},
		readHeadBlob: (rel) => {
			if (rel.endsWith("LegacySame.tsx")) return `export const B = () => <span className="font-mono">90 ₽</span>;`;
			if (rel.endsWith("LegacyGrow.tsx")) return `export const C = () => <div className="max-[768px]:w-11" />;`;
			return null;
		},
	});
	assert.equal(stagedRes.scannedFiles, 3);
	assert.deepEqual(
		stagedRes.regressions.map((r) => `${r.file}:${r.rule}:${r.before}->${r.after}`).sort(),
		[
			"apps/web/src/components/LegacyGrow.tsx:web_tailwind_max_768_trap:1->2",
			"apps/web/src/components/RtlBad.tsx:web_dead_tailwind_rtl_variant:0->1",
		],
	);
	assert.deepEqual(
		stagedRes.warnings.map((w) => `${w.file}:${w.rule}:${w.before}->${w.after}`),
		["apps/web/src/components/LegacySame.tsx:web_font_mono_money_slashed_zero:1->1"],
	);
});

test("Guard-Hardener V21: EXTENDED_HARDCODED_BRAND_UI_RE & check-i18n catch ZrO2/ZrO₂/Bio-Oss/Bio-Gide/Prolene/Vicryl/Air-Flow/AirFlow with 0 FP on sanitizers, Cyrillic boundaries, CSS & speech dicts", () => {
	// 1. Positives across all newly added V21 brands + existing V16 brands, including adjacent Cyrillic copy
	const dirtyV21 = `
		export const ITEMS = [
			{ titleRu: "Коронка ZrO2", descriptionRu: "Фрезерование ZrO₂" },
			{ nameRu: "Графт Bio-Oss 0.5 г", subtitle: "Вариант BioOss без дефиса" },
			{ nameRu: "Мембрана Bio-Gide 25×25 мм", desc: "Вариант BioGide" },
			{ label: "Швы Vicryl 4-0", notes: "Чистка Air-Flow и полировка" },
			{ serviceTitle: "Комплексная гигиена AirFlow, дёсны" },
			{ customTitle: "Коронка из диоксида циркония Prettau и e.max" },
		];
		export const View = () => (
			<div>
				<span>ФДМ · Prolene 4-0</span>
				<button title="Записать на E.max">Выбрать</button>
			</div>
		);
	`;
	const v21Hits = scanExtendedHardcodedBrandUi("apps/web/src/components/lab/DirtyV21.tsx", dirtyV21);
	const v21Brands = new Set(v21Hits.map((h) => h.brand.toLowerCase()));
	for (const expected of [
		"zro2",
		"zro₂",
		"bio-oss",
		"biooss",
		"bio-gide",
		"biogide",
		"vicryl",
		"air-flow",
		"airflow",
		"prettau",
		"prolene",
		"e.max",
	]) {
		assert.ok(v21Brands.has(expected), `Expected V21 brand "${expected}" in ${JSON.stringify([...v21Brands])}`);
	}
	assert.equal(v21Hits.length, 12, `Expected 12 distinct V21 brand hits, got: ${JSON.stringify(v21Hits)}`);

	// 2. Sanitizer helper (same pattern as dentalLabOrderHelpers.ts) must pass WITHOUT path-exempting the file
	const sanitizerCode = `
		export function sanitizeLabDisplayText(raw: string): string {
			let text = raw
				.replace(/Коронка\\s+ZrO[2₂](?:\\s+Prettau)?/gi, "Циркониевая коронка")
				.replace(/\\bBio-?Oss\\b/gi, "костнозамещающий материал")
				.replace(/\\bAir-?Flow\\b/gi, "воздушно-абразивная чистка")
				.replace(/\\bPrettau\\b/gi, "");
			if (/prettau/i.test(raw)) return "Диоксид циркония";
			return text;
		}
		export function formatLabel() {
			return { label: "Диоксид циркония и пресс-керамика" };
		}
	`;
	assert.deepEqual(
		scanExtendedHardcodedBrandUi("apps/web/src/components/lab/definitions/dentalLabOrderHelpers.ts", sanitizerCode),
		[],
	);

	// 3. Negatives: comments, Unicode/Cyrillic word boundaries (ROT-058), speech dicts, tests, CSS file extension
	const gluedAndClean = `
		// ZrO2 ZrO₂ Bio-Oss Bio-Gide Prolene Vicryl Air-Flow AirFlow Prettau E.max
		export const CLEAN = {
			aliases: ["ZrO2", "Bio-Oss", "AirFlow", "Prolene"],
			label: "потокAirFlow без границы не ловится, как и ZrO2X и мойVicryl",
			description: "Диоксид циркония, костнозамещающий материал, коллагеновая мембрана, шовный материал, воздушно-абразивная чистка",
		};
	`;
	assert.deepEqual(
		scanExtendedHardcodedBrandUi("apps/web/src/components/lab/CleanV21.tsx", gluedAndClean),
		[],
	);
	for (const exempt of [
		"apps/web/src/components/lab/__tests__/DirtyV21.test.tsx",
		"apps/api/src/speech/dentalSpeechPostProcessor.ts",
		"apps/api/src/speech/dentalStylesAndPhonetics.ts",
		"apps/web/src/styles/layers/01-tokens.css",
	]) {
		assert.deepEqual(scanExtendedHardcodedBrandUi(exempt, dirtyV21), [], `Expected 0 hits for ${exempt}`);
	}

	// 4. check-i18n parity for all V21 brands + negatives
	const i18nBrandRule = FORBIDDEN_CLINICAL_UI_PATTERNS.find((p) => p.id === "hardcoded_implant_brand");
	assert.ok(i18nBrandRule, "Missing hardcoded_implant_brand in FORBIDDEN_CLINICAL_UI_PATTERNS");
	for (const bad of ["ZrO2", "ZrO₂", "Bio-Oss", "BioOss", "Bio-Gide", "BioGide", "Prolene 4-0", "Vicryl 4-0", "Air-Flow", "AirFlow", "Prettau", "e.max"]) {
		assert.equal(i18nBrandRule.regex.test(bad), true, `check-i18n must catch "${bad}"`);
	}
	for (const ok of ["Диоксид циркония", "потокAirFlow", "ZrO2X", "мойVicryl", "lease.maxOfflineReceipts"]) {
		assert.equal(i18nBrandRule.regex.test(ok), false, `check-i18n must NOT catch "${ok}"`);
	}
});

test("Guard-Hardener V22: scanCssNavAnimationBoth catches both/backwards on .nav-item/.sidebar/[role=navigation] incl. nested @media with 0 FP on forwards/comments/non-nav", () => {
	const badCss = `
		.nav-item { animation: fade-up 0.2s both; }
		@media (min-width: 768px) {
			.sidebar { animation-fill-mode: backwards; }
		}
		[role="navigation"] a { animation: slide-in 150ms ease both; }
	`;
	const hits = scanCssNavAnimationBoth("apps/web/src/styles/modules/bad-nav.css", badCss);
	assert.equal(hits.length, 3, `Expected 3 css_nav_animation_both hits, got ${JSON.stringify(hits)}`);
	assert.ok(hits.every((h) => h.rule === "css_nav_animation_both"));

	const cleanCss = `
		/* .nav-item { animation: fade-up 0.2s both; } */
		.nav-item { animation: fade-up 0.2s forwards; }
		.sidebar { transition: opacity 0.15s ease; }
		.accordion-panel { animation: accordion-open 0.2s ease both; }
		[role="navigation"] { animation-fill-mode: none; }
	`;
	assert.deepEqual(scanCssNavAnimationBoth("apps/web/src/styles/modules/clean-nav.css", cleanCss), []);
	assert.deepEqual(scanCssNavAnimationBoth("apps/web/src/styles/__tests__/bad-nav.test.css", badCss), []);
});

test("Guard-Hardener V23: VISIBLE_BRAND_PROP_RE covers materialsHeadline/name (exempting dentalGrammar) and scanDuplicateResponsiveSpanText catches doubled responsive <span> text", () => {
	// 1. Rule A positives: materialsHeadline (tierMetas.ts class) & name (StudioWarrantyPassportTab / EmkPerioSummary / stomtProtocolsOrthopedics class)
	const dirtyBrandProps = `
		export const TIER = {
			materialsHeadline: "Коронки из ZrO2 и прессованной керамики",
		};
		export const SERVICE = {
			name: "Профессиональная гигиена Air-Flow и ультразвук",
		};
	`;
	const propHits = scanExtendedHardcodedBrandUi("apps/web/src/components/treatment-plans/TierSample.ts", dirtyBrandProps);
	assert.equal(propHits.length, 2, `Expected 2 brand prop hits (materialsHeadline + name), got ${JSON.stringify(propHits)}`);
	assert.equal(propHits[0].element, "{materialsHeadline}");
	assert.equal(propHits[0].brand.toLowerCase(), "zro2");
	assert.equal(propHits[1].element, "{name}");
	assert.equal(propHits[1].brand.toLowerCase(), "air-flow");

	// Rule A negatives: dentalGrammar speech dictionary, test files, matchers, clean generic names
	assert.deepEqual(
		scanExtendedHardcodedBrandUi("apps/web/src/services/voice/dentalGrammar/constants/manipulations804n.ts", dirtyBrandProps),
		[],
	);
	assert.deepEqual(
		scanExtendedHardcodedBrandUi("apps/web/src/components/catalog/__tests__/clinicalMarketMaterialsCatalog.test.ts", dirtyBrandProps),
		[],
	);
	assert.deepEqual(
		scanExtendedHardcodedBrandUi(
			"apps/web/src/components/treatment-plans/CleanTier.ts",
			`export const OK = { materialsHeadline: "Многослойный диоксид циркония", name: "Воздушно-абразивная чистка" };`,
		),
		[],
	);

	// 2. Rule B positives: hidden sm:inline + sm:hidden, hidden lg:inline + lg:hidden, 3-tier 2xl/sm
	const badSpans = `
		export const Buttons = () => (
			<div>
				<button type="button">
					<span className="hidden sm:inline">Распечатать паспорт (А5)</span>
					<span className="sm:hidden">Печать А5</span>
				</button>
				<button type="button">
					<span className="hidden lg:inline">Сводная ведомость врачей</span>
					<span className="lg:hidden">Сводная</span>
				</button>
				<button type="button">
					<span className="hidden 2xl:inline">Полная подпись</span>
					<span className="hidden sm:inline 2xl:hidden">Средняя</span>
					<span className="sm:hidden">Кратко</span>
				</button>
			</div>
		);
	`;
	const spanHits = scanDuplicateResponsiveSpanText("apps/web/src/components/SampleButtons.tsx", badSpans);
	assert.equal(spanHits.length, 4, `Expected 4 duplicate responsive span hits (sm, lg, sm+2xl), got ${JSON.stringify(spanHits)}`);
	assert.ok(spanHits.every((h) => h.rule === "duplicate_responsive_span_text"));

	// Rule B negatives: aria-hidden="true", parent aria-label (DenteSegmented pattern), sr-only, layout <div> SVG vs grid, icon-only spans, tests
	const cleanSpans = `
		export const CleanButtons = ({ opt }: { opt: { label: string; shortLabel: string } }) => (
			<div>
				<button type="button" aria-label={opt.label}>
					<span aria-hidden="true" className="hidden lg:inline">{opt.label}</span>
					<span aria-hidden="true" className="lg:hidden">{opt.shortLabel}</span>
				</button>
				<button type="button">
					<span className="hidden sm:inline">Печать паспорта</span>
					<span aria-hidden="true" className="sm:hidden">Печать</span>
				</button>
				<button type="button">
					<span className="hidden sm:inline"><Printer /></span>
					<span className="sm:hidden"><Copy /></span>
				</button>
				<div className="hidden sm:block"><span>Десктопная SVG-схема</span></div>
				<div className="sm:hidden"><span>Мобильная сетка</span></div>
			</div>
		);
	`;
	assert.deepEqual(scanDuplicateResponsiveSpanText("apps/web/src/components/CleanButtons.tsx", cleanSpans), []);
	assert.deepEqual(scanDuplicateResponsiveSpanText("apps/web/src/components/__tests__/SampleButtons.test.tsx", badSpans), []);
});

test("Zero Baked-In Dogma UI (08U / Audit37-RO): scanClinicDogmaPresetUi catches rigid preset labels, RF defaults, services804nCount, and raw Europe/Moscow", () => {
	const badUi = `
		export const PRESETS = [{
			title: "3 кресла (Терапия, Хирургия, Ортопедия)",
			features: ["Приём и зубная формула FDI 11..48", "Наличные и СБП без ИНН физлиц", "Без жёсткого партионного учёта МДЛП"],
			badge: "крафт-пакет",
		}];
		export const CH = [{ label: "Инстаграм" }];
		export function Card({ tz, d }: { tz?: string; d: { services804nCount: number } }) {
			const effectiveTz = tz ?? "Europe/Moscow";
			return <div><span>{d.services804nCount}</span><span>{effectiveTz}</span><span>крафт-пакеты</span></div>;
		}
	`;
	const hits = scanClinicDogmaPresetUi("apps/web/src/components/onboarding/BadPreset.tsx", badUi);
	assert.ok(hits.length >= 8, `Expected >= 8 clinic_dogma_rigid_preset_ui hits, got ${hits.length}: ${JSON.stringify(hits)}`);
	assert.ok(hits.every((h) => h.rule === "clinic_dogma_rigid_preset_ui"));

	const cleanUi = `
		export const PRESETS = [{
			title: "Личная практика",
			features: ["Расписание, карта пациента и зубная формула", "Оплата и чеки настраиваются отдельно"],
		}];
		export function Card({ tz, d }: { tz?: string; d: { servicesCount: number } }) {
			// dente-allow-tz-default: legacy fixture preview
			const effectiveTz = tz ?? "Europe/Moscow";
			return <div><span>{d.servicesCount}</span><span>{effectiveTz}</span><span>Упаковки для стерилизации</span></div>;
		}
	`;
	assert.deepEqual(scanClinicDogmaPresetUi("apps/web/src/components/onboarding/CleanPreset.tsx", cleanUi), []);
	assert.deepEqual(scanClinicDogmaPresetUi("apps/web/src/components/onboarding/__tests__/BadPreset.test.tsx", badUi), []);
	assert.deepEqual(scanClinicDogmaPresetUi("apps/web/src/utils/demoModeModules/demo.ts", badUi), []);
	assert.deepEqual(scanClinicDogmaPresetUi("apps/web/src/components/common/humanizeRussianError.ts", badUi), []);
});

test("Zero Baked-In Dogma UI Hardened (Audit41-RO §1.14): extended props, JsxAttribute, RU-pack scoping, Europe/Moscow 2nd arg/Intl, AI-readable messages", () => {
	const badUiExtended = `
		export const PRESET = {
			keyFeatures: ["УСН 6% для всех клиник"],
			excludedFeatures: ["Субаренда кресла"],
			targetAudience: "Клиника на ОСНО",
			chairsCount: "3 кресла (Терапия, Хирургия, Ортопедия)",
			modeDescription: "Работаем по ПСН",
			recommendationText: "Оформление НПД",
			message: "Адрес на yandex.ru/maps",
			tooltip: "Выберите УСН",
			hint: "Субаренда кабинета",
			emptyText: "Нет данных по yandex.ru",
		};
		export function Widget({ tz }: { tz?: string }) {
			const effectiveTz = resolveValidIanaTimeZone(tz, "Europe/Moscow");
			const fmt = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow" });
			return (
				<div tooltip="Субаренда" placeholder="mail@yandex.ru">
					<span>{effectiveTz}</span>
					<span>{fmt.format(new Date())}</span>
				</div>
			);
		}
	`;
	const hits = scanClinicDogmaPresetUi("apps/web/src/components/onboarding/BadExtended.tsx", badUiExtended);
	assert.equal(
		hits.length,
		14,
		`Ожидалось 14 срабатываний clinic_dogma_rigid_preset_ui (10 расширенных полей + 2 JsxAttribute + resolveValidIanaTimeZone arg1 + Intl.DateTimeFormat), получено ${hits.length}: ${JSON.stringify(hits.map((h) => h.line + ':' + h.snippet))}. НЕ ослабляй тест!`,
	);
	for (const h of hits) {
		for (const marker of ["[ПРАВИЛО clinic_dogma_rigid_preset_ui | 08U / Часть 22]", "[ПОЧЕМУ]", "[КАК ЧИНИТЬ]", "[НЕ ЛЕЧИТЬ КОСТЫЛЁМ]"]) {
			assert.ok(
				h.message.includes(marker),
				`Сообщение UI-гарда обязано содержать ${marker} для читаемости нейронками. Получено: ${h.message}`,
			);
		}
	}

	// Website scope catches "Субаренда" and "УСН" too
	const websiteHits = scanClinicDogmaPresetUi(
		"apps/website/src/pages/PricingPage.tsx",
		`export const Pricing = () => <div><span>Субаренда</span><span>УСН</span></div>;`,
	);
	assert.equal(
		websiteHits.length,
		2,
		`apps/website/src должен проверяться на «Субаренда» и «УСН», получено ${websiteHits.length}.`,
	);

	// RU-pack & integration exclusions MUST have 0 FP on RU-only terms
	const ruPackSample = `
		export const RU_TAX = {
			label: "УСН / ОСНО / ПСН / НПД",
			hint: "Субаренда кресла",
			emptyText: "https://yandex.ru/maps",
		};
	`;
	for (const exemptFile of [
		"apps/web/src/lib/jurisdiction/ruPack.ts",
		"apps/web/src/lib/countryPack/ru.ts",
		"apps/web/src/components/documents/taxCertificateHelper.tsx",
		"apps/web/src/components/documents/ukepConfig.ts",
		"apps/web/src/components/egisz/egiszPanel.tsx",
		"apps/web/src/i18n/dictionaries/ru-RU/nav.ts",
		"apps/web/src/components/demo/demoPreset.tsx",
		"apps/web/src/components/onboarding/__tests__/ru.test.tsx",
	]) {
		assert.deepEqual(
			scanClinicDogmaPresetUi(exemptFile, ruPackSample),
			[],
			`RU-pack/исключённый путь ${exemptFile} обязан пропускаться без FP.`,
		);
	}

	// CalDAV / Yandex Calendar placeholders & clean tz calls must produce 0 FP
	const cleanCalendarAndTz = `
		export function CalendarCard({ tz }: { tz?: string }) {
			const effectiveTz = resolveValidIanaTimeZone(tz);
			// dente-allow-tz-default: pinned Moscow archive preview
			const pinnedTz = resolveValidIanaTimeZone(tz, "Europe/Moscow");
			const fmt = new Intl.DateTimeFormat("ru-RU", { timeZone: effectiveTz });
			return (
				<input
					placeholder="https://caldav.yandex.ru/calendars/..."
					hint="https://calendar.yandex.ru/event"
					data-tz={pinnedTz}
					data-fmt={fmt.format(new Date())}
				/>
			);
		}
	`;
	assert.deepEqual(
		scanClinicDogmaPresetUi("apps/web/src/components/settings/integrations/CalendarSyncSettingsCard.tsx", cleanCalendarAndTz),
		[],
		"Yandex Calendar/CalDAV URL и чистый resolveValidIanaTimeZone(tz) / allow-комментарий должны давать 0 FP.",
	);

	// SSOT clinicTime.ts exempted for Europe/Moscow
	assert.deepEqual(
		scanClinicDogmaPresetUi(
			"packages/shared/src/time/clinicTime.ts",
			`export const f = () => new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow" });`,
		),
		[],
		"SSOT clinicTime.ts не должен срабатывать на Europe/Moscow.",
	);
});

test("Guard-Hardener Batch568 UI: Europe/Moscow default param/ternary & dente_button_max_md_override_trap (multiline template + [&.dente-ui-btn]: negatives)", () => {
	// 1. Europe/Moscow default param & ternary in UI + comment & clinicTimezone.ts exemptions
	const badUiTz = `
		// timezone = "Europe/Moscow"
		export function Card({ timezone = "Europe/Moscow", alt }: { timezone?: string; alt?: string }) {
			const tz = alt ? alt : "Europe/Moscow";
			return <div data-tz={timezone + tz} />;
		}
	`;
	const uiTzHits = scanClinicDogmaPresetUi("apps/web/src/components/schedule/BadTzCard.tsx", badUiTz);
	assert.equal(uiTzHits.length, 2, `Ожидалось 2 попадания Europe/Moscow (default param + ternary), получено: ${JSON.stringify(uiTzHits)}`);
	assert.deepEqual(scanClinicDogmaPresetUi("apps/web/src/utils/clinicTimezone.ts", badUiTz), []);

	// 2. dente_button_max_md_override_trap: multiline template literals, default size="md", sm, lg
	const badBtns = `
		export function Footer({ active }: { active: boolean }) {
			return (
				<div>
					<DenteButton
						size="md"
						className={\`w-full min-w-0
							\${active ? "bg-teal-600" : ""}
							max-md:px-2.5 max-md:rounded-lg max-md:min-h-[36px]\`}
					>
						Печать
					</DenteButton>
					<DenteButton size="md" className="max-md:min-h-[36px]">Низкая</DenteButton>
					<DenteButton size="sm" className="max-md:px-2 max-md:text-base max-md:h-8">Мелкая</DenteButton>
					<DenteButton size="lg" className="max-md:min-h-[44px]">Большая</DenteButton>
				</div>
			);
		}
	`;
	const btnHits = scanDenteButtonMaxMdOverrideTrap("apps/web/src/components/hygiene/BadFooter.tsx", badBtns);
	assert.equal(btnHits.length, 4, `Ожидалось 4 срабатывания dente_button_max_md_override_trap, получено: ${JSON.stringify(btnHits)}`);
	for (const h of btnHits) {
		for (const marker of ["[ПРАВИЛО dente_button_max_md_override_trap", "[ПОЧЕМУ]", "[КАК ЧИНИТЬ]", "B599", "[НЕ ЛЕЧИТЬ КОСТЫЛЁМ]"]) {
			assert.ok(h.message.includes(marker), `Отсутствует маркер ${marker} в ${h.message}`);
		}
	}

	// Clean Tailwind overrides win directly after B599 (:where() in @layer components); mobile heights >=44/52 pass
	const cleanBtns = `
		export function CleanFooter() {
			return (
				<div>
					<DenteButton
						size="md"
						className={\`w-full
							max-md:px-2.5
							max-md:rounded-lg
							max-md:text-xs\`}
					>
						Эталон B599
					</DenteButton>
					<DenteButton size="md" className="max-md:px-3">Узкая md</DenteButton>
					<DenteButton size="md" className="max-md:px-4 max-md:text-sm max-md:h-12 max-md:min-h-[48px]">Побеждают</DenteButton>
					<DenteButton size="sm" className="max-md:px-0" aria-label="Закрыть" />
					<DenteButton size="md" multiline className="max-md:h-auto">Карточка</DenteButton>
					<DenteButton shape="pin" size="sm" className="max-md:h-8">1</DenteButton>
					{/* dente-allow-dente-btn-max-md: verified compact pin override */}
					<DenteButton size="sm" className="max-md:h-8">Исключение</DenteButton>
				</div>
			);
		}
	`;
	assert.deepEqual(scanDenteButtonMaxMdOverrideTrap("apps/web/src/components/hygiene/CleanFooter.tsx", cleanBtns), []);
	assert.deepEqual(scanDenteButtonMaxMdOverrideTrap("apps/web/src/components/hygiene/__tests__/BadFooter.test.tsx", badBtns), []);
	assert.deepEqual(scanDenteButtonMaxMdOverrideTrap("apps/web/src/components/ui/DenteButton.tsx", badBtns), []);
});
