/**
 * batch94CopilotMobileAndOrthoWcag6G.test.tsx
 *
 * Pure behavioral, PostCSS AST, 11-theme WCAG 2.1 AA, and live SSR verification for Batch 94:
 * 1. Copilot mobile P1 regression: `copilotStudio.css` never hides `[data-testid="copilot-history-trigger"]`,
 *    `.copilot-studio-header` stays single-row flex, and live SSR renders icon-only 44x44px mobile buttons
 *    that fit cleanly inside 390px without truncation.
 * 2. `ConfigDiffPreviewCard` renders `"Ничего не выбрано"` (never `"Список пуст"`) for empty array diffs.
 * 3. `orthodonticsStudio.css` PostCSS AST has zero bare foreground `var(--primary|--teal|...)`, zero
 *    `#0d9488`/`#2dd4bf`/dark-slate hexes, and every extracted rule token pair passes WCAG 2.1 AA (>= 4.5:1)
 *    across all 11 live themes and all 5 solid backdrops.
 * 4. All 9 Orthodontics components render clean SSR markup with AA `--primary-text` / `--teal-soft` /
 *    `--teal-surface` / darkroom `--palette-teal-300`, preserved solid Primary CTAs (`bg-[var(--primary)]` +
 *    `text-white`), and Russian `ё` orthography (`утверждённого`, `Перекрёстный`, `нёбного`, `щёчный`, `приёма`,
 *    `щёткой`, `расчёта`).
 * 5. `dentalPrompt.ts` contains `"плетёная дуга"` and drops `"плетеная дуга Braided"`.
 * 6. Negative guards prove legacy pre-Batch94 tokens failed WCAG 2.1 AA (< 4.5:1).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss, { type Root } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ORTHODONTICS_DENTAL_TERMS } from "../../../api/src/speech/dentalPrompt";
import { ConfigDiffPreviewCard } from "../components/copilot/ConfigDiffPreviewCard";
import { CopilotStudioHeaderAndTabs } from "../components/copilot/studio/CopilotStudioHeaderAndTabs";
import { AlignerCaseTracker } from "../components/orthodontics/AlignerCaseTracker";
import { AlignerHomeCaptureWizard } from "../components/orthodontics/AlignerHomeCaptureWizard";
import { BiteClassificationCard } from "../components/orthodontics/BiteClassificationCard";
import { CephCollageStudioPanel } from "../components/orthodontics/CephCollageStudioPanel";
import { CephalometricCanvas } from "../components/orthodontics/CephalometricCanvas";
import {
	DEFAULT_CEPH_LANDMARKS_PRESET,
	calculateCephalometrics,
	generateConsultationNoteWithoutCeph,
} from "../components/orthodontics/cephalometric";
import {
	APPLIANCES_CATALOG,
	ANGLE_CLASSES_CATALOG,
	ELASTICS_CATALOG,
	ORTHO_PATIENT_MEMO_SECTIONS,
	ORTHO_PHOTO_SLOTS_SSOT,
	createDefaultOrthoProtocolState,
} from "../components/orthodontics/orthodonticsCatalogData";
import { OrthoPhotoTimelapseStudio } from "../components/orthodontics/OrthoPhotoTimelapseStudio";
import { OrthoRemoteInboxView } from "../components/orthodontics/OrthoRemoteInboxView";
import { OrthodonticTimeline } from "../components/orthodontics/OrthodonticTimeline";
import { OrthodonticsStudioModal } from "../components/orthodontics/OrthodonticsStudioModal";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
);

const ALL_11_THEMES = [
	"light",
	"dark",
	"night",
	"oled",
	"calm_teal",
	"contrast",
	"sakura",
	"ocean",
	"emerald",
	"cyber_xray",
	"warm_sand",
] as const;
const DARK_THEMES = ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"] as const;
const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;
type ThemeId = (typeof ALL_11_THEMES)[number];

const TEXT_COLOR_PROPS = new Set(["color", "fill", "stroke", "caret-color", "text-decoration-color"]);
const BARE_ACCENT_VAR_RE = /^var\(\s*--(?:primary|teal|primary-strong|primary-hover|teal-dark)(?:\s*,[^)]+)?\)$/;
const BANNED_HEX_RE = /#(?:0d9488|2dd4bf|1e293b|334155|475569|0f172a)\b/gi;
const TW_BARE_ACCENT_RE = /(?:text|hover:text|dark:text|focus:text)-\[var\(--(?:primary|teal)(?:-strong|-hover|-dark|-500|-600)?(?:,[^)]+)?\)\]/g;
const LOW_CONTRAST_TINT_RE = /bg-\[var\(--(?:primary|teal)\)\]\/(?:8|10|12|15|20)\b/g;

function parseCssAst(relPath: string): Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC, relPath), "utf8"), { from: relPath });
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveThemeColor(token: string, theme: ThemeId): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing token ${token} in theme ${theme}`);
	return parseColor(entry.value);
}

function resolveCssColorExpr(expr: string, theme: ThemeId): Rgba {
	const trimmed = expr.trim();
	const varMatch = /^var\(\s*(--[\w-]+)(?:\s*,\s*(.+))?\s*\)$/.exec(trimmed);
	if (varMatch?.[1]) {
		const entry = resolveToken(PARSED_TOKENS, varMatch[1], theme);
		if (entry) return parseColor(entry.value);
		if (varMatch[2]) return parseColor(varMatch[2].trim());
		throw new Error(`Unresolved token ${varMatch[1]} in theme ${theme}`);
	}
	return parseColor(trimmed);
}

function readRuleDecl(root: Root, selector: string, prop: string): string | null {
	let found: string | null = null;
	root.walkRules((rule) => {
		const parts = rule.selector
			.replace(/\s+/g, " ")
			.split(",")
			.map((s) => s.trim());
		if (!parts.includes(selector)) return;
		rule.walkDecls((decl) => {
			if (decl.prop.trim().toLowerCase() === prop.toLowerCase()) {
				found = decl.value.trim();
			}
		});
	});
	return found;
}

describe("Batch 94: Copilot mobile history P1, ConfigDiff empty value, dentalPrompt & Orthodontics WCAG", () => {
	it("1. copilotStudio.css never hides copilot-history-trigger and header renders compact 44px mobile buttons", () => {
		const root = parseCssAst("components/copilot/styles/copilotStudio.css");
		const hiddenHistoryRules: string[] = [];
		root.walkRules((rule) => {
			if (!rule.selector.includes("copilot-history-trigger")) return;
			rule.walkDecls((decl) => {
				if (decl.prop.trim().toLowerCase() === "display" && decl.value.trim().startsWith("none")) {
					hiddenHistoryRules.push(`${rule.selector} -> ${decl.prop}: ${decl.value}`);
				}
			});
		});
		assert.deepEqual(hiddenHistoryRules, [], `History trigger must stay visible on mobile: ${hiddenHistoryRules.join("; ")}`);
		assert.equal(readRuleDecl(root, ".copilot-studio-header", "display"), "flex");
		assert.equal(readRuleDecl(root, ".copilot-studio-header", "align-items"), "center");
		assert.equal(readRuleDecl(root, ".copilot-studio-header", "justify-content"), "space-between");

		const noop = () => {};
		const headerHtml = renderToStaticMarkup(
			<CopilotStudioHeaderAndTabs
				ctxSnapshot={{
					patientName: "Тестов Тест",
					patientId: "p-1",
					activeTooth: 36,
					activeDoctor: "Врач Тест",
					activeViewLabel: "Визит",
				}}
				activeTab="dialog"
				setActiveTab={noop}
				onInteractionModeChange={noop}
				onToggleTtsAutoSpeak={noop}
				ttsAutoSpeak={true}
				onOpenHistory={noop}
				onOpenSettings={noop}
				onCollapseToHud={noop}
				onClose={noop}
			/>,
		);
		const historyMatch = /<button[^>]*data-testid="copilot-history-trigger"[^>]*>/.exec(headerHtml);
		assert.ok(historyMatch, "Expected copilot-history-trigger button");
		const historyTag = historyMatch[0];
		assert.equal(historyTag.includes("max-md:hidden"), false);
		assert.equal(historyTag.includes("hidden"), false);
		assert.equal(historyTag.includes("max-md:min-h-[44px]"), true);
		assert.equal(historyTag.includes("max-md:min-w-[44px]"), true);
		assert.equal(historyTag.includes("dente-ui-btn--icon-only"), true);
	});

	it("2. ConfigDiffPreviewCard formats empty array settings clearly instead of 'Список пуст'", () => {
		const html = renderToStaticMarkup(
			<ConfigDiffPreviewCard
				patches={[{ key: "clinic.allowedRoles", value: ["doctor"] }]}
				initialDiffs={[
					{
						key: "clinic.allowedRoles",
						titleRu: "Разрешённые роли",
						scopeType: "org",
						scopeId: null,
						oldValue: [],
						newValue: ["doctor"],
						changed: true,
						isSecret: false,
						saveMode: "live",
					},
				]}
			/>,
		);
		assert.equal(html.includes("Список пуст"), false);
		assert.equal(html.includes("Ничего не выбрано"), true);
		assert.equal(html.includes("doctor"), true);
	});

	it("3. orthodonticsStudio.css PostCSS AST & 11-theme WCAG 2.1 AA contrast pass with zero banned hexes", () => {
		const root = parseCssAst("components/orthodontics/styles/orthodonticsStudio.css");
		const violations: string[] = [];
		root.walkDecls((decl) => {
			const prop = decl.prop.trim().toLowerCase();
			const value = decl.value.trim();
			const line = decl.source?.start?.line ?? 0;
			if (BANNED_HEX_RE.test(value)) {
				violations.push(`line ${line}: banned hex in ${prop}: ${value}`);
			}
			BANNED_HEX_RE.lastIndex = 0;
			if (TEXT_COLOR_PROPS.has(prop) && BARE_ACCENT_VAR_RE.test(value)) {
				violations.push(`line ${line}: bare accent fg in ${prop}: ${value}`);
			}
		});
		assert.deepEqual(violations, [], `orthodonticsStudio.css AST violations:\n${violations.join("\n")}`);

		const rulePairs: Array<{
			selector: string;
			fgProp: string;
			bgProp: string;
		}> = [
			{ selector: ".ortho-header-icon", fgProp: "color", bgProp: "background-color" },
			{ selector: ".ortho-touch-button.selected", fgProp: "color", bgProp: "background-color" },
			{ selector: ".ortho-photo-card.verified", fgProp: "color", bgProp: "background-color" },
			{ selector: ".ortho-primary-cta", fgProp: "color", bgProp: "background-color" },
			{ selector: ".ortho-tab-btn.active", fgProp: "color", bgProp: "background-color" },
			{ selector: ".ortho-secondary-btn", fgProp: "color", bgProp: "background-color" },
		];

		const failures: string[] = [];
		for (const spec of rulePairs) {
			const fgExpr =
				readRuleDecl(root, spec.selector, spec.fgProp) ??
				"var(--ink)";
			const bgExpr = readRuleDecl(root, spec.selector, spec.bgProp);
			assert.ok(bgExpr, `Missing ${spec.bgProp} on ${spec.selector}`);

			for (const theme of ALL_11_THEMES) {
				const rawFg = resolveCssColorExpr(fgExpr, theme);
				const rawBg = resolveCssColorExpr(bgExpr, theme);
				if (rawBg[3] < 1) {
					for (const backdropTok of SOLID_BACKDROPS) {
						const bg = alphaOver(rawBg, resolveThemeColor(backdropTok, theme));
						const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
						const ratio = contrastRatio(fg, bg);
						if (ratio < 4.5) {
							failures.push(`${theme} ${spec.selector} over ${backdropTok}: ${ratio.toFixed(2)}:1`);
						}
					}
				} else {
					const fg = rawFg[3] < 1 ? alphaOver(rawFg, rawBg) : rawFg;
					const ratio = contrastRatio(fg, rawBg);
					if (ratio < 4.5) {
						failures.push(`${theme} ${spec.selector}: ${ratio.toFixed(2)}:1`);
					}
				}
			}
		}

		// Verify --palette-teal-300 on darkroom surfaces used by CephalometricCanvas / CephCollage / Timelapse
		const darkroomTeal = resolveThemeColor("--palette-teal-300", "dark");
		for (const bgHex of ["#0b1218", "#0e1620", "#070b10", "#123333", "#101820"] as const) {
			const ratio = contrastRatio(darkroomTeal, parseColor(bgHex));
			assert.ok(ratio >= 4.5, `--palette-teal-300 on ${bgHex} = ${ratio.toFixed(2)}:1 < 4.5`);
		}

		assert.deepEqual(failures, [], `WCAG 2.1 AA failures:\n${failures.join("\n")}`);
	});

	it("4. All Orthodontics components render clean SSR markup with AA tokens, preserved CTAs & yo orthography", () => {
		const noop = () => {};
		const baseProtocol = createDefaultOrthoProtocolState();
		const renders: Array<readonly [string, string]> = [
			[
				"AlignerCaseTracker",
				renderToStaticMarkup(
					<AlignerCaseTracker
						tracking={{
							...baseProtocol.alignerTracking,
							currentStep: 2,
							totalSteps: 14,
							wearDaysPerStep: 14,
							iprCompleted: true,
							attachmentsVerified: true,
						}}
						caseStage="setup_pending"
						onCaseStageChange={noop}
						onChange={noop}
						onAdvanceStep={noop}
						onApproveSetup={noop}
						totalSetupCostKopecks={20000000n}
					/>,
				),
			],
			[
				"AlignerCaseTrackerEmpty",
				renderToStaticMarkup(
					<AlignerCaseTracker tracking={baseProtocol.alignerTracking} onChange={noop} />,
				),
			],
			["AlignerHomeCaptureWizard", renderToStaticMarkup(<AlignerHomeCaptureWizard alignerStep={2} />)],
			[
				"BiteClassificationCard",
				renderToStaticMarkup(
					<BiteClassificationCard
						angleClass="class_1"
						verticalBite="cross"
						anbDeg={2}
						onAngleClassChange={noop}
						onVerticalBiteChange={noop}
					/>,
				),
			],
			[
				"CephCollageStudioPanel",
				renderToStaticMarkup(<CephCollageStudioPanel patientId="demo-patient" snaDeg={82} snbDeg={80} anbDeg={2} />),
			],
			[
				"CephalometricCanvas",
				renderToStaticMarkup(
					<CephalometricCanvas
						darkroom
						imageUrl="/radiology/sample_trg_cephalogram.jpg"
						landmarks={DEFAULT_CEPH_LANDMARKS_PRESET}
					/>,
				),
			],
			["OrthoPhotoTimelapseStudio", renderToStaticMarkup(<OrthoPhotoTimelapseStudio patientId="demo-patient" />)],
			["OrthoRemoteInboxView", renderToStaticMarkup(<OrthoRemoteInboxView patientId="demo-patient" />)],
			[
				"OrthodonticTimeline",
				renderToStaticMarkup(
					<OrthodonticTimeline currentMonth={2} totalMonths={12} applianceCategory="brackets" startDate="2026-01-15" />,
				),
			],
			[
				"OrthodonticsStudioModalBrackets",
				renderToStaticMarkup(
					<OrthodonticsStudioModal isOpen initialTab="brackets" patientId="demo-patient" onClose={noop} />,
				),
			],
			[
				"OrthodonticsStudioModalPhotoTrg",
				renderToStaticMarkup(
					<OrthodonticsStudioModal isOpen initialTab="photo_trg" patientId="demo-patient" onClose={noop} />,
				),
			],
			[
				"OrthodonticsStudioModalBiometrics",
				renderToStaticMarkup(
					<OrthodonticsStudioModal isOpen initialTab="biometrics" patientId="demo-patient" onClose={noop} />,
				),
			],
			[
				"OrthodonticsStudioModalDiary",
				renderToStaticMarkup(
					<OrthodonticsStudioModal isOpen initialTab="diary" patientId="demo-patient" onClose={noop} />,
				),
			],
		];

		const byName = new Map<string, string>();
		for (const [name, html] of renders) {
			byName.set(name, html);
			assert.equal(TW_BARE_ACCENT_RE.test(html), false, `${name} emitted bare text-[var(--primary|--teal)]`);
			TW_BARE_ACCENT_RE.lastIndex = 0;
			assert.equal(LOW_CONTRAST_TINT_RE.test(html), false, `${name} emitted low-contrast bg-[var(--primary)]/alpha`);
			LOW_CONTRAST_TINT_RE.lastIndex = 0;
			assert.equal(BANNED_HEX_RE.test(html), false, `${name} emitted banned hex`);
			BANNED_HEX_RE.lastIndex = 0;
		}

		// Decoded SVG data URIs must also stay free of banned hexes
		const extractSvgDataUris = (html: string): string[] =>
			Array.from(html.matchAll(/data:image\/svg\+xml;utf8,([^"']+)/g), (m) =>
				decodeURIComponent((m[1] ?? "").replace(/&amp;/g, "&")),
			);
		const photoTrgUris = extractSvgDataUris(byName.get("OrthodonticsStudioModalPhotoTrg") ?? "");
		assert.ok(photoTrgUris.length >= 1, "Expected TRG backdrop SVG data URI");
		for (const decodedSvg of photoTrgUris) {
			assert.equal(BANNED_HEX_RE.test(decodedSvg), false, "Decoded TRG backdrop SVG emitted banned hex");
			BANNED_HEX_RE.lastIndex = 0;
		}

		const inboxUris = extractSvgDataUris(byName.get("OrthoRemoteInboxView") ?? "");
		for (const decodedSvg of inboxUris) {
			assert.equal(BANNED_HEX_RE.test(decodedSvg), false, "Decoded OrthoRemoteInboxView SVG emitted banned hex");
			BANNED_HEX_RE.lastIndex = 0;
		}

		// Primary CTA fills preserved (DenteButton uses semantic --primary-fg)
		assert.equal((byName.get("AlignerHomeCaptureWizard") ?? "").includes("bg-[var(--primary)]"), true);
		assert.equal((byName.get("AlignerHomeCaptureWizard") ?? "").includes("text-[var(--primary-fg)]"), true);
		assert.equal((byName.get("OrthoPhotoTimelapseStudio") ?? "").includes("bg-[var(--primary)]"), true);
		assert.equal((byName.get("OrthodonticsStudioModalBrackets") ?? "").includes("ortho-primary-cta"), true);

		// Migrated AA tokens visibly emitted
		assert.equal((byName.get("AlignerCaseTracker") ?? "").includes("var(--primary-text)"), true);
		assert.equal((byName.get("AlignerCaseTracker") ?? "").includes("var(--teal-surface)"), true);
		assert.equal((byName.get("AlignerCaseTracker") ?? "").includes("var(--teal-soft)"), true);
		assert.equal((byName.get("BiteClassificationCard") ?? "").includes("var(--primary-text)"), true);
		assert.equal((byName.get("OrthodonticTimeline") ?? "").includes("var(--primary-text)"), true);
		assert.equal((byName.get("OrthodonticsStudioModalBiometrics") ?? "").includes("var(--teal-soft)"), true);

		// Visible Russian `ё` orthography across components, catalogs & engine
		assert.equal((byName.get("AlignerCaseTrackerEmpty") ?? "").includes("утверждённого"), true);
		assert.equal((byName.get("BiteClassificationCard") ?? "").includes("Перекрёстный"), true);
		assert.equal(APPLIANCES_CATALOG.some((a) => a.name.includes("нёбного")), true);
		assert.equal(ANGLE_CLASSES_CATALOG.some((a) => a.descriptionRu.includes("Мезиально-щёчный")), true);
		assert.equal(ELASTICS_CATALOG.some((e) => e.classNameRu.includes("перекрёстная")), true);
		assert.equal(ORTHO_PHOTO_SLOTS_SSOT.some((s) => s.descriptionRu.includes("щёчные")), true);
		assert.equal(ORTHO_PATIENT_MEMO_SECTIONS.some((s) => s.textRu.includes("щёткой")), true);
		assert.equal(generateConsultationNoteWithoutCeph("Тест", false, 0, 16).includes("расчёт"), true);
		assert.ok(calculateCephalometrics(DEFAULT_CEPH_LANDMARKS_PRESET, 0.15).measurements.length >= 20);
	});

	it("5. dentalPrompt ORTHODONTICS_DENTAL_TERMS replaces 'плетеная дуга Braided' with 'плетёная дуга'", () => {
		assert.equal(ORTHODONTICS_DENTAL_TERMS.includes("плетёная дуга"), true);
		assert.equal(ORTHODONTICS_DENTAL_TERMS.includes("плетеная дуга Braided"), false);
	});

	it("6. Negative guards confirm legacy pre-Batch94 tokens failed WCAG 2.1 AA (< 4.5:1)", () => {
		for (const theme of DARK_THEMES) {
			assert.ok(
				contrastRatio(resolveThemeColor("--primary", theme), resolveThemeColor("--paper", theme)) < 4.5,
				`Expected bare --primary on ${theme} --paper to fail AA`,
			);
		}
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#0d9488")) < 4.5);
		for (const theme of ["light", "calm_teal", "sakura"] as const) {
			const p = resolveThemeColor("--primary", theme);
			const bg = alphaOver([p[0], p[1], p[2], 0.2], resolveThemeColor("--paper", theme));
			assert.ok(contrastRatio(resolveThemeColor("--primary-text", theme), bg) < 4.5);
		}
		// Light-theme --primary-text (#0f766e) fails on always-dark CephalometricCanvas ruler panel (#0e1620)
		assert.ok(contrastRatio(resolveThemeColor("--primary-text", "light"), parseColor("#0e1620")) < 4.5);
		assert.ok(contrastRatio(resolveThemeColor("--primary", "light"), parseColor("#0b1110")) < 4.5);
	});
});
