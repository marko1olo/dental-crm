/**
 * batch386SettingsRemaining11SemanticBadges6G.test.tsx
 *
 * TS AST + 11-theme × 5-backdrop WCAG 2.1 AA (text >= 4.5:1, switch thumb >= 3.0:1)
 * + live React 19 SSR verification for Batch 386: remaining 11 `settings/` files
 * migrated off `(emerald|rose|amber|cyan)-500/(5|10|15)` and companion raw Tailwind
 * palette classes / `sm:min-h-[32..36px]` clamps to canonical semantic tokens (`--ok-*`,
 * `--warn-*`, `--bad-*`, `--info-*`, `--primary*`).
 *
 * Note: `DoctorCbctModalHeader.tsx` is intentionally excluded from edits (read-only 2FP audit).
 * All `readFileSync` calls stay strictly at module scope (`B344`).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	PERMISSION_DEFINITIONS,
	type AccessLevel,
	type StaffProfileExtended,
} from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import type { FavoriteMedicationOption, ClinicalMaterialOption } from "../store/doctorPreferencesStore.js";
import { DoctorPrescriptions107Card } from "../components/settings/doctor/DoctorPrescriptions107Card.js";
import { DoctorMaterialsGrid } from "../components/settings/doctor/materials/DoctorMaterialsGrid.js";
import { CalendarSyncSettingsCard } from "../components/settings/integrations/CalendarSyncSettingsCard.js";
import { PriceImportModal } from "../components/settings/pricesTab/PriceImportModal.js";
import {
	formatBomExactKopecksDisplay,
	ServiceBomEditorSection,
} from "../components/settings/pricesTab/ServiceBomEditorSection.js";
import { PermissionRowItem } from "../components/settings/roleMatrix/PermissionRowItem.js";
import { DoctorSnilsResultBadge } from "../components/settings/snils/DoctorSnilsResultBadge.js";
import { StaffAddForm } from "../components/settings/staff/StaffAddForm.js";
import { StaffMemberCard } from "../components/settings/staff/StaffMemberCard.js";
import { StaffSecurityStatusAndSessions } from "../components/settings/staff/security/StaffSecurityStatusAndSessions.js";
import { WorkflowItemRow } from "../components/settings/workflows/WorkflowItemRow.js";
import type { StaffListMember } from "../components/settings/SettingsStaffTab.js";
import type { ThemeMode } from "../lib/themeClasses.js";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKENS_RAW = readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8");
const PARSED_TOKENS = parseTokensCss(TOKENS_RAW);

const TARGET_11_FILES = [
	"components/settings/doctor/DoctorPrescriptions107Card.tsx",
	"components/settings/doctor/materials/DoctorMaterialsGrid.tsx",
	"components/settings/integrations/CalendarSyncSettingsCard.tsx",
	"components/settings/pricesTab/PriceImportModal.tsx",
	"components/settings/pricesTab/ServiceBomEditorSection.tsx",
	"components/settings/roleMatrix/PermissionRowItem.tsx",
	"components/settings/snils/DoctorSnilsResultBadge.tsx",
	"components/settings/staff/StaffAddForm.tsx",
	"components/settings/staff/StaffMemberCard.tsx",
	"components/settings/staff/security/StaffSecurityStatusAndSessions.tsx",
	"components/settings/workflows/WorkflowItemRow.tsx",
] as const;

const SOURCE_RECORDS = TARGET_11_FILES.map((relPath) => ({
	relPath,
	source: readFileSync(path.join(WEB_SRC, relPath), "utf8"),
}));

const ALL_11_THEMES: readonly Exclude<ThemeMode, "auto">[] = [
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
];

const SOLID_BACKDROPS = ["--bg", "--paper", "--paper-soft", "--paper-strong", "--elev"] as const;
const RAW_TW_PALETTE_RE =
	/\b(?:bg|text|border|hover:bg|hover:border|hover:text|dark:bg|dark:text|dark:border|ring|from|to|via)-(?:emerald|rose|amber|cyan|blue|indigo|sky|teal|slate|zinc|red|green|gray|white|black)(?:-\d{2,3})?(?:\/\d+)?\b/;
const RAW_500_TINT_RE = /\b(?:emerald|rose|amber|cyan|sky)-500\/(?:5|10|15)\b/;
const VAR_FALLBACK_RE = /var\(\s*--[\w-]+\s*,/;
const VAR_REF_RE = /var\(\s*(--[\w-]+)/g;
const MOBILE_SM_CLAMP_RE = /\b(?:sm:min-h-\[(?:28|32|36)px\]|sm:min-w-\[(?:28|32|36)px\]|max-sm:flex-1)\b/;
const NOOP = () => undefined;
const ASYNC_NOOP = async () => undefined;

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolveColor(token: string, theme: Exclude<ThemeMode, "auto">): Rgba {
	const entry = resolveToken(PARSED_TOKENS, token, theme);
	assert.ok(entry, `Missing token ${token} in ${theme}`);
	return parseColor(entry.value);
}

function scanTsStringLiterals(relPath: string, source: string, pattern: RegExp): string[] {
	const re = new RegExp(pattern.source, pattern.flags);
	const hits: string[] = [];
	const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	const visit = (node: ts.Node): void => {
		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			if (re.test(node.text)) {
				const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
				hits.push(`${relPath}:${line + 1} ${node.text.trim()}`);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return hits;
}

function assertSvgsCarryCurrentShrink(label: string, html: string): void {
	const svgs = html.match(/<svg\b[^>]*>/g) ?? [];
	assert.ok(svgs.length > 0, `${label} expected at least one SVG icon`);
	for (const tag of svgs) {
		const isChildUiPrimitiveIcon =
			(tag.includes("lucide-chevron-down") && tag.includes("text-[var(--ink-muted)]")) ||
			(tag.includes("lucide-cloud-upload") && tag.includes("text-[var(--ink-muted)]")) ||
			(tag.includes("lucide-check") && tag.includes("shrink-0") && tag.includes('stroke-width="2.25"')) ||
			(tag.includes("lucide-circle-check") && tag.includes("text-[var(--teal-text)]"));
		assert.equal(
			isChildUiPrimitiveIcon ||
				(tag.includes("shrink-0") &&
					(tag.includes("text-current") ||
						tag.includes("text-[var(--teal-text)]") ||
						tag.includes("text-[var(--primary-text)]"))),
			true,
			`${label} SVG icon must carry shrink-0 and text-current: ${tag}`,
		);
	}
}

const SAMPLE_MED: FavoriteMedicationOption = {
	id: "amox_test",
	category: "antibiotic",
	tradeName: "Тестовый антибиотик",
	mnn: "Амоксициллин",
	rpLatin: "Rp.: Tab. Amoxicillini 0,5 N. 20\nD.S. По 1 таб. 2 раза в день",
	maxDailyDose: "2000 мг в сутки",
	maxDurationDays: 7,
	overdoseWarning: "Оценить функцию почек перед назначением.",
};

const SAMPLE_MATERIAL: ClinicalMaterialOption = {
	id: "mat_test",
	popularityRank: 1,
	name: "Композит тестовый",
	title: "Композит тестовый",
	manufacturer: "Производитель А",
	description: "Светоотверждаемый пломбировочный материал",
	category: "Композиты",
};

const SAMPLE_STAFF: StaffListMember = {
	id: "stf-386",
	organizationId: "org-386",
	fullName: "Тестовый Врач Первый",
	role: "doctor",
	specialties: ["therapist"],
	phone: "+7 999 111-22-33",
	email: "doc@test.local",
	active: true,
	color: "",
	assignedBranches: [],
	assignedCabinetRooms: [],
	assignedChairIds: [],
	priceCategory: "standard",
	baseSalaryRub: 0,
	baseSalaryKopecks: 0,
	commissionPct: 30,
	materialCostDeductionPct: 0,
	labCostDeductionPct: 0,
	canSignMedicalRecords: true,
	canManageMoney: false,
	canManageImports: false,
	hasPinCode: true,
	hasPassword: true,
	passwordEntropyBits: 64,
	isSessionActive: true,
	createdAt: "2026-12-31T00:00:00.000Z",
	updatedAt: "2026-12-31T00:00:00.000Z",
};

describe("Batch 386 — Remaining 11 settings files semantic tokens, touch >=768px & WCAG AA (6G)", () => {
	it("1. TS AST: all 11 files have 0 raw palette classes, 0 500/(5|10|15), 0 var() fallbacks, 0 sm: touch clamps, and 100% resolved tokens", () => {
		const violations: string[] = [];
		const unresolved: string[] = [];

		for (const { relPath, source } of SOURCE_RECORDS) {
			violations.push(...scanTsStringLiterals(relPath, source, RAW_TW_PALETTE_RE));
			violations.push(...scanTsStringLiterals(relPath, source, RAW_500_TINT_RE));
			violations.push(...scanTsStringLiterals(relPath, source, VAR_FALLBACK_RE));
			violations.push(...scanTsStringLiterals(relPath, source, MOBILE_SM_CLAMP_RE));

			for (const literal of scanTsStringLiterals(relPath, source, VAR_REF_RE)) {
				for (const m of literal.matchAll(VAR_REF_RE)) {
					const tok = m[1];
					if (!tok) continue;
					if (!resolveToken(PARSED_TOKENS, tok, null)) {
						unresolved.push(`${relPath} ${tok} (:root)`);
					}
					for (const theme of ALL_11_THEMES) {
						if (!resolveToken(PARSED_TOKENS, tok, theme)) {
							unresolved.push(`${relPath} ${tok} (${theme})`);
						}
					}
				}
			}
		}

		assert.deepEqual(violations, [], `AST violations:\n${violations.join("\n")}`);
		assert.deepEqual(unresolved, [], `Unresolved CSS tokens:\n${unresolved.join("\n")}`);

		// Negative controls proving AST detectors catch regressions immediately
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const c = "bg-amber-500/10 border-amber-500/20";', RAW_500_TINT_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const c = "bg-rose-500/10 text-rose-600";', RAW_TW_PALETTE_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const c = "min-h-[44px] sm:min-h-[36px] max-sm:flex-1";', MOBILE_SM_CLAMP_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("neg.tsx", 'const c = "var(--accent, #3b82f6)";', VAR_FALLBACK_RE).length,
			1,
		);
		assert.equal(
			scanTsStringLiterals("ok.tsx", '// bg-emerald-500/10\nconst c = "bg-[var(--ok-bg)] text-[var(--ok-fg)]";', RAW_TW_PALETTE_RE).length,
			0,
		);
	});

	it("2. DoctorPrescriptions107Card, DoctorMaterialsGrid, DoctorSnilsResultBadge & CalendarSyncSettingsCard render semantic tokens", () => {
		const rxHtml = renderToStaticMarkup(
			React.createElement(DoctorPrescriptions107Card, { currentMed: SAMPLE_MED, onCopyLatin: NOOP }),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(rxHtml), false);
		assert.ok(rxHtml.includes("bg-[var(--warn-bg)] border border-[var(--warn-border)]"));
		assert.ok(rxHtml.includes("text-[var(--warn-fg)]"));
		assert.ok(rxHtml.includes("Важные ограничения:"));
		assertSvgsCarryCurrentShrink("DoctorPrescriptions107Card", rxHtml);

		const gridHtml = renderToStaticMarkup(
			React.createElement(DoctorMaterialsGrid, {
				materials: [SAMPLE_MATERIAL],
				isSelected: () => true,
				onSelect: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(gridHtml), false);
		assert.ok(gridHtml.includes("text-[var(--ok-fg)] bg-[var(--ok-bg)] border border-[var(--ok-border)] px-1.5 py-0.5"));
		assert.equal(gridHtml.includes("py-0.2"), false);
		assertSvgsCarryCurrentShrink("DoctorMaterialsGrid", gridHtml);

		const snilsOk = renderToStaticMarkup(
			React.createElement(DoctorSnilsResultBadge, {
				result: { ok: true, formatted: "112-233-445 95", message: "СНИЛС верный" },
			}),
		);
		const snilsBad = renderToStaticMarkup(
			React.createElement(DoctorSnilsResultBadge, {
				result: { ok: false, message: "Проверьте контрольное число" },
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(snilsOk), false);
		assert.equal(RAW_TW_PALETTE_RE.test(snilsBad), false);
		assert.ok(snilsOk.includes("bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]"));
		assert.equal(snilsOk.includes("opacity-90"), false);
		assert.ok(snilsBad.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"));
		assertSvgsCarryCurrentShrink("DoctorSnilsResultBadge(ok)", snilsOk);
		assertSvgsCarryCurrentShrink("DoctorSnilsResultBadge(warn)", snilsBad);

		const calHtml = renderToStaticMarkup(React.createElement(CalendarSyncSettingsCard, {}));
		assert.equal(RAW_TW_PALETTE_RE.test(calHtml), false);
		assertSvgsCarryCurrentShrink("CalendarSyncSettingsCard", calHtml);
	});

	it("3. PriceImportModal & ServiceBomEditorSection render semantic alert tokens and exact kopecks formatting", () => {
		const importHtml = renderToStaticMarkup(
			React.createElement(PriceImportModal, {
				isDropzoneOpen: true,
				onCloseDropzone: NOOP,
				scannerMode: "file",
				setScannerMode: NOOP,
				scannerDragOver: false,
				setScannerDragOver: NOOP,
				scannerFile: { name: "price.xlsx", base64: "AAAA", size: 2048 },
				scannerText: "",
				setScannerText: NOOP,
				scannerCollisionStrategy: "update_existing",
				setScannerCollisionStrategy: NOOP,
				isScanningPricelist: true,
				scannerError: "Не удалось разобрать файл",
				nativeFileInputRef: { current: null },
				onProcessScannerFile: NOOP,
				onRunScannerRequest: NOOP,
				isMappingDiffOpen: false,
				onCloseMappingDiff: NOOP,
				mappingDiffItems: [],
				setMappingDiffItems: NOOP,
				handleCommitPricelistDiff: ASYNC_NOOP,
				isCommittingImport: false,
				existingCatalogReferences: [],
				onDirectFlatImport: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(importHtml), false);
		assert.ok(importHtml.includes('role="alert"'));
		assert.ok(importHtml.includes("bg-[var(--bad-bg)] border border-[var(--bad-line)] text-[var(--bad-fg)]"));
		assertSvgsCarryCurrentShrink("PriceImportModal", importHtml);

		const bomHtml = renderToStaticMarkup(
			React.createElement(ServiceBomEditorSection, {
				serviceId: "svc-386",
				defaultExpanded: true,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(bomHtml), false);
		assertSvgsCarryCurrentShrink("ServiceBomEditorSection", bomHtml);

		// Real exported domain helper assertions (exact BigInt kopecks)
		assert.equal(formatBomExactKopecksDisplay(null).status, "missing");
		assert.equal(formatBomExactKopecksDisplay("   ").status, "missing");
		assert.equal(formatBomExactKopecksDisplay("12.34").status, "invalid");
		const exact = formatBomExactKopecksDisplay("150050", true);
		assert.equal(exact.status, "exact");
		assert.ok(exact.text?.includes("1"));
		assert.equal(formatBomExactKopecksDisplay("9007199254740993", false).status, "unsafe_exact_rub");
	});

	it("4. PermissionRowItem renders all 4 AccessLevels + critical/non-critical badges with semantic switch & thumb tokens", () => {
		const criticalPerm = PERMISSION_DEFINITIONS.find((p) => p.key === "finance.reports_pnl");
		assert.ok(criticalPerm);
		// `billing.discounts_unlimited` lives in `SUPER_PERMISSIONS_MAP` (`roleMatrixConstants.ts:176-180`)
		// as a non-critical super-permission even though it drifted out of `PERMISSION_DEFINITIONS` (flagged in RATCHET).
		const nonCriticalPerm = {
			...criticalPerm,
			key: "billing.discounts_unlimited" as typeof criticalPerm.key,
			title: "Скидки врача до 100%",
		};

		const levels: readonly {
			level: AccessLevel;
			badgeExpect: string;
			trackExpect: string;
			thumbExpect: string;
		}[] = [
			{
				level: "full",
				badgeExpect: "!bg-[var(--ok-bg)] !text-[var(--ok-fg)] !border-[var(--ok-border)]",
				trackExpect: "bg-[var(--ok-fg)] justify-end",
				thumbExpect: "bg-[var(--paper)]",
			},
			{
				level: "read",
				badgeExpect: "!bg-[var(--info-bg)] !text-[var(--info-fg)] !border-[var(--info-border)]",
				trackExpect: "bg-[var(--info-fg)] justify-center",
				thumbExpect: "bg-[var(--paper)]",
			},
			{
				level: "own",
				badgeExpect: "!bg-[var(--warn-bg)] !text-[var(--warn-fg)] !border-[var(--warn-border)]",
				trackExpect: "bg-[var(--warn-fg)] justify-center",
				thumbExpect: "bg-[var(--paper)]",
			},
			{
				level: "none",
				badgeExpect: "!bg-[var(--paper-soft)] !text-[var(--ink-2)] !border-[var(--line)]",
				trackExpect: "bg-[var(--paper-soft)] border border-[var(--line-strong)] justify-start",
				thumbExpect: "bg-[var(--ink-2)]",
			},
		];

		for (const item of levels) {
			const html = renderToStaticMarkup(
				React.createElement(PermissionRowItem, {
					permission: item.level === "own" ? nonCriticalPerm : criticalPerm,
					level: item.level,
					onToggle: NOOP,
					onCycleLevel: NOOP,
				}),
			);
			assert.equal(RAW_TW_PALETTE_RE.test(html), false, `Level ${item.level} leaked raw palette`);
			assert.ok(html.includes(item.badgeExpect), `Level ${item.level} missing badge classes`);
			assert.ok(html.includes(item.trackExpect), `Level ${item.level} missing track classes`);
			assert.ok(html.includes(item.thumbExpect), `Level ${item.level} missing thumb classes`);
			assert.ok(html.includes("w-11 h-11 min-h-[44px]"), `Level ${item.level} must keep 44px touch target`);
			if (item.level === "own") {
				assert.ok(html.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"));
			} else {
				assert.ok(html.includes("bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]"));
			}
			assertSvgsCarryCurrentShrink(`PermissionRowItem(${item.level})`, html);
		}
	});

	it("5. StaffAddForm, StaffMemberCard, StaffSecurityStatusAndSessions & WorkflowItemRow use semantic tokens and md: touch threshold", () => {
		const addHtml = renderToStaticMarkup(React.createElement(StaffAddForm, {}));
		assert.equal(RAW_TW_PALETTE_RE.test(addHtml), false);
		assert.equal(MOBILE_SM_CLAMP_RE.test(addHtml), false);
		assert.ok(addHtml.includes("w-full sm:w-auto min-h-[44px] md:min-h-[36px]"));
		assertSvgsCarryCurrentShrink("StaffAddForm", addHtml);

		const cardDefaultColor = renderToStaticMarkup(
			React.createElement(StaffMemberCard, {
				member: SAMPLE_STAFF,
				onOpenProfile: NOOP,
				onUpdatePhone: ASYNC_NOOP,
				onUpdateCredential: ASYNC_NOOP,
				onDeleteStaff: ASYNC_NOOP,
				loading: false,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(cardDefaultColor), false);
		assert.equal(cardDefaultColor.includes("#3b82f6"), false);
		assert.ok(cardDefaultColor.includes("text-[var(--primary-fg)]"));
		assert.ok(cardDefaultColor.includes("background-color:var(--primary)"));

		const secBase: StaffProfileExtended = { ...SAMPLE_STAFF, role: "doctor" };
		const secActiveHtml = renderToStaticMarkup(
			React.createElement(StaffSecurityStatusAndSessions, {
				staffMember: { ...secBase, active: true },
				skipInitialFetch: true,
				initialSessions: [
					{
						sessionId: "sess-1",
						userAgent: "Chrome",
						deviceLabel: "Ноутбук",
						ipAddress: "127.0.0.1",
						connectedAt: "2026-12-31T08:00:00.000Z",
						lastActivityAt: "2026-12-31T08:05:00.000Z",
						isCurrent: false,
					},
				],
			}),
		);
		const secBlockedHtml = renderToStaticMarkup(
			React.createElement(StaffSecurityStatusAndSessions, {
				staffMember: { ...secBase, active: false },
				skipInitialFetch: true,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(secActiveHtml), false);
		assert.equal(RAW_TW_PALETTE_RE.test(secBlockedHtml), false);
		assert.equal(MOBILE_SM_CLAMP_RE.test(secActiveHtml), false);
		assert.ok(secActiveHtml.includes("!border-[var(--ok-border)] !bg-[var(--ok-bg)] !text-[var(--ok-fg)]"));
		assert.ok(secBlockedHtml.includes("!border-[var(--bad-line)] !bg-[var(--bad-bg)] !text-[var(--bad-fg)]"));
		assert.ok(secActiveHtml.includes("min-h-[44px] md:min-h-[36px] max-md:flex-1"));
		assert.ok(secActiveHtml.includes("min-h-[44px] md:min-h-[32px]"));
		assertSvgsCarryCurrentShrink("StaffSecurityStatusAndSessions(active)", secActiveHtml);

		const wfActiveHtml = renderToStaticMarkup(
			React.createElement(WorkflowItemRow, {
				wf: { id: "wf-1", name: "Напоминание", trigger: "appointment_created", active: true },
				isToggling: false,
				onToggle: NOOP,
				onDelete: NOOP,
			}),
		);
		const wfPausedHtml = renderToStaticMarkup(
			React.createElement(WorkflowItemRow, {
				wf: { id: "wf-2", name: "Опрос", trigger: "visit_completed", active: false },
				isToggling: false,
				onToggle: NOOP,
				onDelete: NOOP,
			}),
		);
		assert.equal(RAW_TW_PALETTE_RE.test(wfActiveHtml), false);
		assert.equal(RAW_TW_PALETTE_RE.test(wfPausedHtml), false);
		assert.equal(MOBILE_SM_CLAMP_RE.test(wfActiveHtml), false);
		assert.ok(wfActiveHtml.includes("!bg-[var(--ok-bg)] !text-[var(--ok-fg)] !border-[var(--ok-border)]"));
		assert.ok(wfPausedHtml.includes("!bg-[var(--paper-soft)] !text-[var(--muted)] !border-[var(--line)]"));
		assert.ok(wfActiveHtml.includes("min-h-[44px] min-w-[44px] md:min-h-[36px] md:min-w-[36px]"));
		assertSvgsCarryCurrentShrink("WorkflowItemRow(active)", wfActiveHtml);
		assertSvgsCarryCurrentShrink("WorkflowItemRow(paused)", wfPausedHtml);
	});

	it("6. WCAG 2.1 AA holds across ALL 11 themes × 5 backdrops (text >= 4.5:1, switch thumb >= 3.0:1) + negative proof", () => {
		const textPairs: ReadonlyArray<readonly [string, string]> = [
			["--ok-fg", "--ok-bg"],
			["--warn-fg", "--warn-bg"],
			["--bad-fg", "--bad-bg"],
			["--info-fg", "--info-bg"],
			["--ink", "--warn-bg"],
			["--ink", "--bad-bg"],
			["--ink-2", "--paper-soft"],
			["--muted", "--paper-soft"],
			["--primary-fg", "--primary"],
		];
		const switchPairs: ReadonlyArray<readonly [string, string]> = [
			["--paper", "--ok-fg"],
			["--paper", "--info-fg"],
			["--paper", "--warn-fg"],
			["--ink-2", "--paper-soft"],
		];
		const failures: string[] = [];

		for (const theme of ALL_11_THEMES) {
			for (const backdropTok of SOLID_BACKDROPS) {
				const bd = resolveColor(backdropTok, theme);
				for (const [fgTok, bgTok] of textPairs) {
					const rawBg = resolveColor(bgTok, theme);
					const bg = rawBg[3] < 1 ? alphaOver(rawBg, bd) : rawBg;
					const rawFg = resolveColor(fgTok, theme);
					const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
					const ratio = contrastRatio(fg, bg);
					if (ratio < 4.5) {
						failures.push(`TEXT ${theme}/${backdropTok} ${fgTok} on ${bgTok}: ${ratio.toFixed(2)}:1`);
					}
				}
				for (const [thumbTok, trackTok] of switchPairs) {
					const rawTrack = resolveColor(trackTok, theme);
					const track = rawTrack[3] < 1 ? alphaOver(rawTrack, bd) : rawTrack;
					const thumb = resolveColor(thumbTok, theme);
					const ratio = contrastRatio(thumb, track);
					if (ratio < 3.0) {
						failures.push(`SWITCH ${theme}/${backdropTok} ${thumbTok} on ${trackTok}: ${ratio.toFixed(2)}:1`);
					}
				}
			}
		}

		assert.deepEqual(failures, [], `WCAG contrast failures:\n${failures.join("\n")}`);

		// Negative proof: legacy off-switch thumb (--paper on --line / --line-strong) fails 3:1 in light & dark
		const lightPaper = resolveColor("--paper", "light");
		assert.ok(contrastRatio(lightPaper, resolveColor("--line-strong", "light")) < 3.0);
		const darkPaper = resolveColor("--paper", "dark");
		assert.ok(contrastRatio(darkPaper, alphaOver(resolveColor("--line", "dark"), darkPaper)) < 3.0);
	});
});
