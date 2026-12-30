/**
 * batch87SettingsOnboardingWcag.test.tsx
 *
 * Behavioral, PostCSS AST, 11-theme WCAG 2.1 AA, THEME_OPTIONS parity,
 * ClinicSecretVaultInput honest verification badge, and live SSR tests for Batch 87:
 * 1. Walks ALL non-test CSS files in `features/settings-onboarding/**` and `components/settings/**`
 *    via PostCSS AST (zero raw regex source grep): zero dark-slate hexes, zero `#0d9488`/`#2dd4bf`,
 *    zero bare foreground `color|fill|stroke|caret-color|text-decoration-color: var(--primary|--teal|...)`,
 *    zero redundant `--primary-text` fallback, zero `background(-color): var(--teal)` paired with
 *    button text, zero cyclic custom properties, `<= 14` `!important`, and preserved `border-color: var(--teal)`.
 * 2. Evaluates extracted CSS rule token pairs & semantic tinted surfaces (`--teal-soft`,
 *    `--teal-surface`, `--primary-soft`) across ALL 11 live themes (`light`, `dark`, `night`, `oled`,
 *    `calm_teal`, `contrast`, `sakura`, `ocean`, `emerald`, `cyber_xray`, `warm_sand`) and ALL 5
 *    solid backdrops (`--bg`, `--paper`, `--paper-soft`, `--paper-strong`, `--elev`) for WCAG 2.1 AA (>= 4.5:1).
 * 3. Renders live SSR markup for 21 migrated components across both scopes and asserts zero legacy
 *    `text-[var(--primary|--teal)]`, zero `bg-[var(--primary)]/8..20`, zero dark-slate hexes,
 *    zero `#0d9488`/`#2dd4bf`, zero redundant `--primary-text` fallback, and active semantic tokens.
 * 4. Verifies `THEME_OPTIONS` swatches match real `01-tokens.css` values (light/dark/night) and
 *    verifies `ClinicSecretVaultInput` never renders green `tone="success"` when `lastVerifyOk === null`.
 * 5. Negative guards prove legacy Batch87 tokens failed WCAG 2.1 AA across themes.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import postcss, { type Root } from "postcss";
import React from "react";
import { renderToString } from "react-dom/server";
import { RollbackSafetyNotice } from "../components/settings/backup/RollbackSafetyNotice";
import { VerificationProgressCard } from "../components/settings/backup/VerificationProgressCard";
import { BackupSnapshotList } from "../components/settings/backupVaultModules/BackupSnapshotList";
import { LocalVaultStorageIndicator } from "../components/settings/backupVaultModules/LocalVaultStorageIndicator";
import { ClinicChairCard } from "../components/settings/clinic/chairsModules/ClinicChairCard";
import { ClinicEgiszHeader } from "../components/settings/clinic/legalModules/ClinicEgiszHeader";
import { ClinicLicenseCard } from "../components/settings/clinic/legalModules/ClinicLicenseCard";
import { ClinicSlotAndSanitaryBlock } from "../components/settings/clinic/scheduleModules/ClinicSlotAndSanitaryBlock";
import { TaxSystemSelector } from "../components/settings/clinic/taxationModules/TaxSystemSelector";
import { ClinicGeneralInfoSection } from "../components/settings/clinicTabModules/ClinicGeneralInfoSection";
import { DoctorOdontogramSettingsCard } from "../components/settings/doctorClinical/DoctorOdontogramSettingsCard";
import { THEME_OPTIONS } from "../components/settings/doctorClinicalConstants/themeConstants";
import { InsuranceContractCard } from "../components/settings/insuranceModules/InsuranceContractCard";
import { InsuranceContractsHeader } from "../components/settings/insuranceModules/InsuranceContractsHeader";
import { InsuranceDmsTariffTable } from "../components/settings/insuranceModules/InsuranceDmsTariffTable";
import { InsuranceGuaranteeLettersList } from "../components/settings/insuranceModules/InsuranceGuaranteeLettersList";
import { PricesMoreActionsMenu } from "../components/settings/pricesTab/PricesFilterToolbar";
import { ScaleSovereigntyPresetsBar } from "../components/settings/ScaleSovereigntyPresetsBar";
import { RoleWelcomeSheet } from "../features/settings-onboarding/onboarding/RoleWelcomeSheet";
import { AutopilotSettingsPanel } from "../features/settings-onboarding/sections/integrations/AutopilotSettingsPanel";
import { BotMessagePreviewCard } from "../features/settings-onboarding/sections/integrations/BotMessagePreviewCard";
import { IntegrationsOverviewGrid } from "../features/settings-onboarding/sections/integrations/IntegrationsOverviewGrid";
import { ClinicSecretVaultInput } from "../features/settings-onboarding/shared/ClinicSecretVaultInput";
import {
	buildVaultSecretsQueryKey,
	type VaultSecretItem,
} from "../features/settings-onboarding/shared/connectionTesterApi";
import type { ClinicCapabilities } from "../hooks/useClinicCapabilities";
import { resolveActiveClinicQueryOrgId } from "../lib/query/clinicQueryKeys";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCOPES = [
	path.join(WEB_SRC, "features/settings-onboarding"),
	path.join(WEB_SRC, "components/settings"),
] as const;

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

const TEXT_COLOR_PROPS = new Set([
	"color",
	"fill",
	"stroke",
	"caret-color",
	"text-decoration-color",
]);
const BARE_ACCENT_VAR_RE = /^var\(\s*--(?:primary|teal|primary-strong|primary-hover|teal-dark)(?:\s*,[^)]+)?\)$/;
const DARK_SLATE_HEX_RE = /#(?:1e293b|334155|475569|0f172a|020617|1f2937|111827)\b/gi;
const RAW_TEAL_HEX_RE = /#(?:0d9488|2dd4bf)\b/gi;
const TW_BARE_ACCENT_RE = /(?:[\w-]+:)*text-\[var\(--(?:primary|teal)(?:,[^)]+)?\)\]/g;
const LOW_CONTRAST_TINT_RE = /\bbg-\[var\(--primary\)\]\/(?:8|10|12|15|20)\b/g;
const REDUNDANT_PRIMARY_TEXT_FALLBACK_RE = /var\(\s*--primary-text\s*,/g;
const CYCLIC_VAR_RE = /^var\(\s*(--[\w-]+)(?:\s*,[^)]+)?\)$/;

function walkCssFiles(dir: string, out: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.isDirectory()) {
			if (entry.name === "__tests__") continue;
			walkCssFiles(path.join(dir, entry.name), out);
		} else if (entry.name.endsWith(".css")) {
			out.push(path.join(dir, entry.name));
		}
	}
	return out.sort();
}

function rel(absPath: string): string {
	return path.relative(WEB_SRC, absPath).replace(/\\/g, "/");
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

function hasBorderColorTealDecl(root: Root): boolean {
	let found = false;
	root.walkDecls("border-color", (decl) => {
		if (/var\(\s*--teal\b/.test(decl.value)) found = true;
	});
	return found;
}

function loadCssAstMap(dirs: readonly string[]): ReadonlyMap<string, Root> {
	const map = new Map<string, Root>();
	for (const absPath of dirs.flatMap((dir) => walkCssFiles(dir))) {
		const r = rel(absPath);
		map.set(r, postcss.parse(readFileSync(absPath, "utf8"), { from: r }));
	}
	return map;
}

const SETTINGS_CSS_ASTS = loadCssAstMap(SCOPES);

function renderVaultWithSecret(secret: VaultSecretItem | null): string {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const orgId = resolveActiveClinicQueryOrgId();
	qc.setQueryData(buildVaultSecretsQueryKey(orgId, "ai"), secret ? [secret] : []);
	return renderToString(
		<QueryClientProvider client={qc}>
			<ClinicSecretVaultInput
				secretKey="ai.llm.gemini_api_key"
				providerGroup="ai"
				label="Ключ ассистента"
			/>
		</QueryClientProvider>,
	);
}

describe("Batch 87: settings-onboarding & components/settings 11-theme WCAG AA & zero dark-slate", () => {
	it("1. All CSS files in both scopes pass PostCSS AST hygiene with <= 14 !important and preserved teal borders", () => {
		assert.ok(SETTINGS_CSS_ASTS.size >= 20, `Expected full settings CSS suite, found ${SETTINGS_CSS_ASTS.size}`);

		let importantCount = 0;
		const violations: string[] = [];
		const bgTealWithWhite: string[] = [];

		for (const [r, root] of SETTINGS_CSS_ASTS.entries()) {

			root.walkDecls((decl) => {
				const prop = decl.prop.trim().toLowerCase();
				const value = decl.value.trim();
				const line = decl.source?.start?.line ?? 0;

				if (decl.important) importantCount += 1;

				if (DARK_SLATE_HEX_RE.test(value)) {
					violations.push(`${r}:${line} dark-slate hex in ${prop}: ${value}`);
				}
				DARK_SLATE_HEX_RE.lastIndex = 0;

				if (RAW_TEAL_HEX_RE.test(value)) {
					violations.push(`${r}:${line} raw teal hex in ${prop}: ${value}`);
				}
				RAW_TEAL_HEX_RE.lastIndex = 0;

				if (TEXT_COLOR_PROPS.has(prop) && BARE_ACCENT_VAR_RE.test(value)) {
					violations.push(`${r}:${line} bare accent fg ${prop}: ${value}`);
				}
				if (TEXT_COLOR_PROPS.has(prop) && /var\(\s*--primary-text\s*,/.test(value)) {
					violations.push(`${r}:${line} redundant fallback on --primary-text: ${value}`);
				}
				if (prop.startsWith("--")) {
					const m = CYCLIC_VAR_RE.exec(value);
					if (m?.[1] === prop) {
						violations.push(`${r}:${line} cyclic custom property ${prop}: ${value}`);
					}
				}
			});

			root.walkRules((rule) => {
				let bgVal = "";
				let fgVal = "";
				rule.walkDecls((decl) => {
					const prop = decl.prop.trim().toLowerCase();
					if (prop === "background" || prop === "background-color") bgVal = decl.value.trim();
					if (prop === "color") fgVal = decl.value.trim().toLowerCase();
				});
				if (
					/^var\(\s*--(?:teal|teal-dark)(?:\s*,[^)]+)?\)$/.test(bgVal) &&
					(fgVal === "#fff" || fgVal === "#ffffff" || fgVal.includes("--primary-fg") || fgVal.includes("--on-teal"))
				) {
					bgTealWithWhite.push(`${r}:${rule.source?.start?.line ?? 0} ${rule.selector}`);
				}
			});
		}

		assert.deepEqual(violations, [], `CSS AST violations:\n${violations.join("\n")}`);
		assert.deepEqual(bgTealWithWhite, [], `bg:var(--teal) with button text left:\n${bgTealWithWhite.join("\n")}`);
		assert.ok(importantCount <= 14, `Expected !important <= 14 (0 new), got ${importantCount}`);

		for (const fileWithBorder of [
			"components/settings/SettingsProtocolsTab.css",
			"components/settings/SettingsRulesTab.css",
			"components/settings/migrationStyles/migrationWizardLayout.css",
			"components/settings/pricesTab/styles/catalogStyles/pricesSearchAndFilters.css",
		]) {
			const root = SETTINGS_CSS_ASTS.get(fileWithBorder);
			assert.ok(root, `Missing parsed AST for ${fileWithBorder}`);
			assert.equal(hasBorderColorTealDecl(root), true, `Expected border-color: var(--teal) preserved in ${fileWithBorder}`);
		}
	});

	it("2. Extracted CSS rules & semantic tinted surfaces pass WCAG 2.1 AA (>= 4.5:1) across all 11 themes and 5 backdrops", () => {
		const rulesToCheck: Array<{
			file: string;
			selector: string;
			fgProp?: string;
			bgProp?: string;
			fallbackBgToken?: string;
		}> = [
			{ file: "components/settings/migrationStyles/migrationWizardLayout.css", selector: ".mw-step.is-current .mw-step-dot", bgProp: "background" },
			{ file: "components/settings/migrationStyles/migrationActionButtons.css", selector: ".mw-btn-primary", bgProp: "background" },
			{ file: "components/settings/migrationStyles/migrationDropzone.css", selector: ".mw-drop-icon", fallbackBgToken: "--paper-soft" },
			{ file: "components/settings/migrationStyles/migrationStepMapping.css", selector: ".mw-badge-llm", bgProp: "background" },
			{ file: "components/settings/pricesTab/styles/catalogStyles/pricesCatalogLayout.css", selector: ".pricelist-section-icon", bgProp: "background" },
			{ file: "components/settings/pricesTab/styles/catalogStyles/pricesItemActions.css", selector: ".pricelist-studio-container .primary-button", bgProp: "background" },
			{ file: "components/settings/pricesTab/styles/catalogStyles/pricesItemActions.css", selector: ".pricelist-studio-container .secondary-button.active", bgProp: "background" },
			{ file: "components/settings/pricesTab/styles/catalogStyles/pricesSearchAndFilters.css", selector: ".dente-filter-chip.active", bgProp: "background-color" },
			{ file: "components/settings/pricesTab/styles/catalogStyles/pricesTechnologicalMap.css", selector: ".pricelist-mode-selector .radio-label:has(input:checked)", bgProp: "background" },
		];

		const failures: string[] = [];
		for (const spec of rulesToCheck) {
			const root = SETTINGS_CSS_ASTS.get(spec.file);
			assert.ok(root, `Missing parsed AST for ${spec.file}`);
			const fgExpr = readRuleDecl(root, spec.selector, spec.fgProp ?? "color");
			const bgExpr = spec.bgProp
				? readRuleDecl(root, spec.selector, spec.bgProp)
				: `var(${spec.fallbackBgToken ?? "--paper"})`;
			assert.ok(fgExpr, `Missing fg declaration for ${spec.file} ${spec.selector}`);
			assert.ok(bgExpr, `Missing bg declaration for ${spec.file} ${spec.selector}`);

			for (const theme of ALL_11_THEMES) {
				const rawFg = resolveCssColorExpr(fgExpr, theme);
				const rawBg = resolveCssColorExpr(bgExpr, theme);
				if (rawBg[3] < 1) {
					for (const backdropTok of SOLID_BACKDROPS) {
						const bg = alphaOver(rawBg, resolveThemeColor(backdropTok, theme));
						const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
						const ratio = contrastRatio(fg, bg);
						if (ratio < 4.5) {
							failures.push(`${theme} ${spec.file} ${spec.selector} over ${backdropTok}: ${ratio.toFixed(2)}:1`);
						}
					}
				} else {
					const fg = rawFg[3] < 1 ? alphaOver(rawFg, rawBg) : rawFg;
					const ratio = contrastRatio(fg, rawBg);
					if (ratio < 4.5) {
						failures.push(`${theme} ${spec.file} ${spec.selector}: ${ratio.toFixed(2)}:1`);
					}
				}
			}
		}

		for (const theme of ALL_11_THEMES) {
			for (const fgTok of ["--primary-text", "--teal-text"] as const) {
				const fg = resolveThemeColor(fgTok, theme);
				for (const bgTok of ["--paper", "--paper-soft", "--teal-soft", "--teal-surface", "--primary-soft"] as const) {
					const rawBg = resolveThemeColor(bgTok, theme);
					if (rawBg[3] < 1) {
						for (const backdropTok of SOLID_BACKDROPS) {
							const bg = alphaOver(rawBg, resolveThemeColor(backdropTok, theme));
							const ratio = contrastRatio(fg, bg);
							if (ratio < 4.5) {
								failures.push(`${theme}: ${fgTok} on ${bgTok} over ${backdropTok} = ${ratio.toFixed(2)}:1`);
							}
						}
					} else {
						const ratio = contrastRatio(fg, rawBg);
						if (ratio < 4.5) {
							failures.push(`${theme}: ${fgTok} on ${bgTok} = ${ratio.toFixed(2)}:1`);
						}
					}
				}
			}
		}

		assert.deepEqual(failures, [], `WCAG 2.1 AA failures:\n${failures.join("\n")}`);
	});

	it("3. Migrated components across both scopes render clean SSR markup without legacy accent/slate/tint/fallback leaks", () => {
		const noop = () => {};
		const mockCapabilities: ClinicCapabilities = {
			mode: "small_clinic",
			scalePreset: "standard_clinic",
			presetLabel: "Стандартная клиника (1–3 кресла)",
			capabilities: [],
			hasCapability: () => true,
			hiddenCapabilities: [],
			isSoloDoctor: false,
			isOneChair: false,
			isSmallClinic: true,
			isNetworkClinic: false,
		};

		const renders: Array<readonly [string, string]> = [
			["ScaleSovereigntyPresetsBar", renderToString(<ScaleSovereigntyPresetsBar />)],
			[
				"PricesMoreActionsMenu",
				renderToString(
					<PricesMoreActionsMenu
						isSeedingBaseline={false}
						onClose={noop}
						onToggleCodesMenu={noop}
						onToggleNativeScannerDropzone={noop}
						onExportCsv={noop}
						onPrint={noop}
						onOpenBulkAdjust={noop}
						selectedCount={2}
					/>,
				),
			],
			[
				"ClinicGeneralInfoSection",
				renderToString(
					<ClinicGeneralInfoSection
						dashboard={null}
						clinicProfileDraft={{ clinicName: "Тест Клиника" }}
						capabilities={mockCapabilities}
					/>,
				),
			],
			[
				"ClinicSlotAndSanitaryBlock",
				renderToString(
					<ClinicSlotAndSanitaryBlock
						currentDuration={30}
						currentBuffer={10}
						onApplyDuration={noop}
						onApplyBuffer={noop}
					/>,
				),
			],
			[
				"TaxSystemSelector",
				renderToString(<TaxSystemSelector activeTaxation="usn_income" onSelectTaxation={noop} />),
			],
			[
				"ClinicEgiszHeader",
				renderToString(
					<ClinicEgiszHeader
						isEgiszEnabled={true}
						isAutonomousMode={false}
						updateClinicProfileDraft={noop}
					/>,
				),
			],
			[
				"ClinicLicenseCard",
				renderToString(
					<ClinicLicenseCard
						clinicProfileDraft={{ medicalLicenseNumber: "Л041-01137-77/00345678" }}
						updateClinicProfileDraft={noop}
					/>,
				),
			],
			["DoctorOdontogramSettingsCard", renderToString(<DoctorOdontogramSettingsCard />)],
			[
				"ClinicChairCard",
				renderToString(
					<ClinicChairCard
						chair={{ id: "c1", name: "Кресло 1", color: "#0f766e", active: true }}
						rawScheduleDraft={{ start: "09:00", end: "18:00", workingDays: [1, 2, 3, 4, 5], perDay: {} }}
						scheduleSaveState="saved"
						scheduleSaving={false}
						scheduleSaveLabel="Сохранено"
						specialtyLabels={{}}
						typedWeekdayOptions={[{ value: 1, label: "Пн" }, { value: 2, label: "Вт" }]}
						updateChairScheduleDraft={noop}
						toggleChairWorkingDay={noop}
						updateChairScheduleDay={noop}
						setChairPresetDays={noop}
						applyChairHoursToAll={noop}
						saveChairSchedule={async () => {}}
						deleteChair={async () => {}}
						showToast={noop}
					/>,
				),
			],
			[
				"LocalVaultStorageIndicator",
				renderToString(
					<LocalVaultStorageIndicator
						integrityReport={null}
						isCheckingIntegrity={false}
						onRefreshIntegrity={noop}
					/>,
				),
			],
			[
				"BackupSnapshotList",
				renderToString(
					<BackupSnapshotList
						vaultSnapshots={[
							{
								id: "snap-1",
								timestamp: "2026-12-29T10:00:00.000Z",
								timestampMs: 1798538400000,
								filename: "clinic-backup.dentalbackup",
								sizeBytes: 20480,
								itemsCount: { mutations: 2, drafts: 1, clinicalCache: 3, patients: 4 },
								payloadSha256: "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
								autoSnapshot: true,
							},
						]}
						handleCreateSnapshot={noop}
						handleRestoreSnapshot={noop}
						handleDeleteSnapshot={noop}
					/>,
				),
			],
			[
				"VerificationProgressCard",
				renderToString(
					<VerificationProgressCard
						dryRunResult={{
							integrityGrade: "EXCELLENT",
							executionDurationMs: 42,
							checksumVerified: true,
							totalRecordsCount: 10,
							previewStats: { mutations: 2, drafts: 1, clinicalCache: 3, patients: 4 },
							warnings: [],
							errors: [],
						} as Parameters<typeof VerificationProgressCard>[0]["dryRunResult"]}
					/>,
				),
			],
			[
				"RollbackSafetyNotice",
				renderToString(
					<RollbackSafetyNotice
						importPassphrase=""
						showImportPassphrase={false}
						setShowImportPassphrase={noop}
						handlePassphraseChangeForDryRun={noop}
						executeDryRun={noop}
						importRawText=""
						isExecutingDryRun={false}
						handleRestore={noop}
						isImporting={false}
						canRestore={true}
						restoreError={null}
						lastRestoreResult={null}
					/>,
				),
			],
			[
				"InsuranceContractsHeader",
				renderToString(
					<InsuranceContractsHeader onExportRegistry={noop} onOpenAddModal={noop} />,
				),
			],
			[
				"InsuranceContractCard",
				renderToString(
					<InsuranceContractCard
						contract={{
							id: "ins-1",
							companyName: "Тест Страховая",
							coverageTherapyPct: 100,
							coverageSurgeryPct: 80,
							coverageOrthoPct: 0,
							coverageHygienePct: 50,
							patientFranchisePct: 0,
							isActive: true,
						}}
						guaranteeLetters={[
							{
								id: "gl-1",
								contractId: "ins-1",
								insurerName: "Тест Страховая",
								patientFullName: "Тестов Пациент",
								letterNumber: "123",
								policyNumber: "456",
								validUntil: "2026-12-31",
								maxCoverageRub: 50000,
								usedAmountRub: 10000,
							},
						]}
						onEdit={noop}
						onDeactivate={noop}
					/>,
				),
			],
			[
				"InsuranceGuaranteeLettersList",
				renderToString(
					<InsuranceGuaranteeLettersList
						letters={[
							{
								id: "gl-1",
								contractId: "ins-1",
								insurerName: "Тест Страховая",
								patientFullName: "Тестов Пациент",
								letterNumber: "123",
								policyNumber: "456",
								validUntil: "2026-12-31",
								maxCoverageRub: 50000,
								usedAmountRub: 10000,
							},
						]}
					/>,
				),
			],
			[
				"InsuranceDmsTariffTable",
				renderToString(
					<InsuranceDmsTariffTable
						contracts={[
							{
								id: "ins-1",
								companyName: "Тест Страховая",
								coverageTherapyPct: 100,
								coverageSurgeryPct: 80,
								coverageOrthoPct: 0,
								coverageHygienePct: 50,
								patientFranchisePct: 0,
								isActive: true,
							},
						]}
					/>,
				),
			],
			[
				"AutopilotSettingsPanel",
				renderToString(<AutopilotSettingsPanel renderRegistryList={() => null} />),
			],
			[
				"BotMessagePreviewCard",
				renderToString(
					<BotMessagePreviewCard
						preset={{
							id: "p1",
							title: "Тест",
							subtitle: "Тест",
							welcomeText: "Здравствуйте!",
							reminderText: "Напоминаем",
							reviewText: "Спасибо",
							buttons: [{ label: "Записаться", icon: "calendar", action: "book" }],
						} as Parameters<typeof BotMessagePreviewCard>[0]["preset"]}
					/>,
				),
			],
			[
				"IntegrationsOverviewGrid",
				renderToString(
					<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
						<IntegrationsOverviewGrid activeChannel="telegram" onSelectChannel={noop} />
					</QueryClientProvider>,
				),
			],
			[
				"RoleWelcomeSheet",
				renderToString(
					<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
						<RoleWelcomeSheet open={true} onClose={noop} role="owner" />
					</QueryClientProvider>,
				),
			],
		];

		for (const [name, html] of renders) {
			assert.equal(TW_BARE_ACCENT_RE.test(html), false, `${name} emitted bare text-[var(--primary|--teal)]`);
			TW_BARE_ACCENT_RE.lastIndex = 0;
			assert.equal(LOW_CONTRAST_TINT_RE.test(html), false, `${name} emitted bg-[var(--primary)]/8..20`);
			LOW_CONTRAST_TINT_RE.lastIndex = 0;
			assert.equal(DARK_SLATE_HEX_RE.test(html), false, `${name} emitted dark-slate hex`);
			DARK_SLATE_HEX_RE.lastIndex = 0;
			assert.equal(RAW_TEAL_HEX_RE.test(html), false, `${name} emitted #0d9488/#2dd4bf`);
			RAW_TEAL_HEX_RE.lastIndex = 0;
			assert.equal(
				REDUNDANT_PRIMARY_TEXT_FALLBACK_RE.test(html),
				false,
				`${name} emitted redundant --primary-text fallback`,
			);
			REDUNDANT_PRIMARY_TEXT_FALLBACK_RE.lastIndex = 0;
			assert.equal(html.includes("var(--ink, #"), false, `${name} emitted dark-slate var(--ink) fallback`);
			if (name !== "ClinicChairCard") {
				assert.equal(
					html.includes("var(--primary-text)") || html.includes("var(--teal-text)"),
					true,
					`${name} must emit --primary-text or --teal-text`,
				);
			}
		}

		// LocalVaultStorageIndicator badge must use semantic var(--teal-surface), not raw rgba(13,148,136,0.12)
		const vaultIndicatorHtml = renders.find(([n]) => n === "LocalVaultStorageIndicator")?.[1] ?? "";
		assert.equal(vaultIndicatorHtml.includes("var(--teal-surface)"), true);
		assert.equal(vaultIndicatorHtml.includes("13, 148, 136, 0.12"), false);

		// ClinicGeneralInfoSection pill must use semantic var(--teal-surface)
		const clinicInfoHtml = renders.find(([n]) => n === "ClinicGeneralInfoSection")?.[1] ?? "";
		assert.equal(clinicInfoHtml.includes("bg-[var(--teal-surface)]"), true);
	});

	it("4. THEME_OPTIONS matches 01-tokens.css and ClinicSecretVaultInput avoids fake success on unverified keys", () => {
		for (const mode of ["light", "dark", "night"] as const) {
			const opt = THEME_OPTIONS.find((item) => item.mode === mode);
			assert.ok(opt, `Missing THEME_OPTIONS entry for ${mode}`);
			assert.equal(opt.previewColors[0], resolveToken(PARSED_TOKENS, "--bg", mode)?.value);
			assert.equal(opt.previewColors[1], resolveToken(PARSED_TOKENS, "--paper", mode)?.value);
			assert.equal(opt.previewColors[2], resolveToken(PARSED_TOKENS, "--primary", mode)?.value);
			assert.equal(DARK_SLATE_HEX_RE.test(opt.previewColors.join(" ")), false);
			DARK_SLATE_HEX_RE.lastIndex = 0;
			assert.equal(RAW_TEAL_HEX_RE.test(opt.previewColors.join(" ")), false);
			RAW_TEAL_HEX_RE.lastIndex = 0;
		}

		const baseSecret: VaultSecretItem = {
			id: "sec-1",
			organizationId: "org-1",
			scopeType: "org",
			scopeId: null,
			secretKey: "ai.llm.gemini_api_key",
			providerGroup: "ai",
			maskedHint: "••••9876",
			lastVerifiedAt: null,
			lastVerifyOk: null,
			lastVerifyMessage: null,
			updatedAt: "2026-12-01T00:00:00.000Z",
		};

		const unverifiedHtml = renderVaultWithSecret(baseSecret);
		assert.equal(unverifiedHtml.includes("••••9876 · не проверен"), true);
		assert.equal(unverifiedHtml.includes("bg-[var(--paper-soft)] text-[var(--ink-2)]"), true, "Unverified key must render neutral DenteBadge");
		assert.equal(unverifiedHtml.includes("bg-[var(--success-soft)]"), false, "Unverified key must not use green success badge");
		assert.equal(unverifiedHtml.includes("text-[var(--ok-fg)]"), false, "Unverified key must not use green success foreground");
		assert.equal(unverifiedHtml.includes("var(--primary-text)"), true);

		const verifiedHtml = renderVaultWithSecret({ ...baseSecret, lastVerifyOk: true });
		assert.equal(verifiedHtml.includes("••••9876"), true);
		assert.equal(verifiedHtml.includes("не проверен"), false);
		assert.equal(verifiedHtml.includes("bg-[var(--success-soft)] text-[var(--ok-fg)]"), true);

		const failedHtml = renderVaultWithSecret({ ...baseSecret, lastVerifyOk: false });
		assert.equal(failedHtml.includes("••••9876"), true);
		assert.equal(failedHtml.includes("bg-[var(--warn-bg)] text-[var(--warn-fg)]"), true);
	});

	it("5. Negative guards prove legacy Batch87 tokens failed WCAG 2.1 AA across themes", () => {
		for (const theme of DARK_THEMES) {
			assert.ok(
				contrastRatio(resolveThemeColor("--primary", theme), resolveThemeColor("--paper", theme)) < 4.5,
				`Expected bare --primary text on ${theme} --paper to fail AA`,
			);
		}
		for (const theme of ["dark", "night", "oled"] as const) {
			assert.ok(
				contrastRatio(resolveThemeColor("--teal", theme), resolveThemeColor("--paper", theme)) < 4.5,
				`Expected bare --teal text on ${theme} --paper to fail AA`,
			);
		}
		assert.ok(
			contrastRatio(resolveThemeColor("--teal", "sakura"), resolveThemeColor("--paper-soft", "sakura")) < 4.5,
		);
		const white = parseColor("#ffffff");
		assert.ok(contrastRatio(white, parseColor("#0d9488")) < 4.5);
		for (const theme of ["ocean", "emerald", "cyber_xray"] as const) {
			assert.ok(contrastRatio(white, resolveThemeColor("--teal", theme)) < 4.5);
		}
		for (const theme of ["light", "calm_teal", "sakura"] as const) {
			const p = resolveThemeColor("--primary", theme);
			const bg = alphaOver([p[0], p[1], p[2], 0.2], resolveThemeColor("--paper", theme));
			assert.ok(contrastRatio(resolveThemeColor("--primary-text", theme), bg) < 4.5);
		}
		assert.ok(
			contrastRatio(
				resolveThemeColor("--primary-text", "light"),
				alphaOver([13, 148, 136, 0.12], resolveThemeColor("--bg", "light")),
			) < 4.5,
		);
		assert.ok(
			contrastRatio(
				resolveThemeColor("--teal-text", "sakura"),
				alphaOver([13, 148, 136, 0.12], resolveThemeColor("--paper-soft", "sakura")),
			) < 4.5,
		);
	});
});
