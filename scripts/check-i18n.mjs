#!/usr/bin/env node
/**
 * scripts/check-i18n.mjs
 *
 * CI Gate for Horizon-I2 i18n Dictionaries:
 *   1. Key Parity relative to canonical `ru-RU` across all supported locales & namespaces.
 *   2. ICU Placeholder Parity (`extractIcuVariables`) across all translations.
 *   3. Zero Mandate 8x / 8zg banned dev-jargon & regulatory codes (`043/у`, `804н`, `UUID`, `indexeddb`, `1 клик`, etc.).
 *   4. ICU MessageFormat syntax & plural evaluation for count = 0, 1, 2, 5, 11, 21.
 *
 * Exit code 0 if clean, 1 if any defect is detected.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, "..");

export const DEFAULT_WEB_SRC_DIR = join(repoRoot, "apps", "web", "src");

export const COVERAGE_SCAN_SUBDIRS = [
	"components",
	"features",
	"pages",
	"views",
	"i18n",
	"workspaceShellModules",
	"appModules",
];

/**
 * Original I2-0 foundation files (used by `classifyMigrationWave` so locking
 * I2-A/I2-B/I2-C files into `LOCALIZED_DOMAINS` keeps wave stats accurate).
 */
const I2_0_LOCALIZED_FILES = new Set([
	"apps/web/src/i18n/ClinicLocaleSwitcherPanel.tsx",
	"apps/web/src/i18n/ClinicLocaleLiveStandShell.tsx",
	"apps/web/src/i18n/LocalizedDentalChartPreview.tsx",
	"apps/web/src/features/settings-onboarding/sections/clinic/ClinicLocalizationSettingsCard.tsx",
	"apps/web/src/features/settings-onboarding/sections/profile/ProfileLanguageSettingsCard.tsx",
]);

/**
 * Already-localized UI modules protected by zero-regression enforcement:
 * every file in this list MUST stay wired to i18n (`useTranslation` / `useClinicLocale` / `t(`)
 * with 0 hardcoded `₽`, 0 `+7`, 0 `toLocale*("ru-RU")`, and 0 raw Cyrillic JSX text.
 */
export const LOCALIZED_DOMAINS = [
	// I2-0 Foundation & Settings cards
	"apps/web/src/i18n/ClinicLocaleSwitcherPanel.tsx",
	"apps/web/src/i18n/ClinicLocaleLiveStandShell.tsx",
	"apps/web/src/i18n/LocalizedDentalChartPreview.tsx",
	"apps/web/src/features/settings-onboarding/sections/clinic/ClinicLocalizationSettingsCard.tsx",
	"apps/web/src/features/settings-onboarding/sections/profile/ProfileLanguageSettingsCard.tsx",
	// I2-A1 Shell + Navigation + Header + Control Center + Tablet Handoff
	"apps/web/src/App.tsx",
	"apps/web/src/appModules/AppNavigationShell.tsx",
	"apps/web/src/appModules/AppBootScreens.tsx",
	"apps/web/src/appModules/TabletPatientHandoffOverlay.tsx",
	"apps/web/src/components/appLayout/AppSidebar.tsx",
	"apps/web/src/components/appLayout/AppTopBar.tsx",
	"apps/web/src/components/appLayout/topBarModules/TopBarNotices.tsx",
	"apps/web/src/components/appLayout/topBarModules/TopBarContinuitySection.tsx",
	"apps/web/src/components/appLayout/topBarModules/TopBarEmergencyBell.tsx",
	"apps/web/src/components/appLayout/topBarModules/TopBarUserProfile.tsx",
	"apps/web/src/components/appLayout/topBarModules/UserProfileMenuItems.tsx",
	"apps/web/src/components/appLayout/topBarModules/TopBarClinicSelector.tsx",
	"apps/web/src/components/appLayout/viewRouterModules/AdministrativeViewRouter.tsx",
	"apps/web/src/components/appLayout/viewRouterModules/BusinessOperationsViewRouter.tsx",
	"apps/web/src/components/appLayout/viewRouterModules/ClinicalViewRouter.tsx",
	"apps/web/src/components/appLayout/viewRouterModules/ManagementViewRouter.tsx",
	"apps/web/src/components/appLayout/viewRouterModules/ViewRouterContainer.tsx",
	"apps/web/src/components/layout/MobileTabBar.tsx",
	"apps/web/src/components/demo/DemoModeBanner.tsx",
	"apps/web/src/components/workspace/ThemeQuickAccessWidget.tsx",
	"apps/web/src/components/headerModules/HeaderUserMenu.tsx",
	"apps/web/src/components/headerModules/headerStatus/useClinicSystemStatus.ts",
	"apps/web/src/components/headerModules/headerStatus/ClinicControlPillView.tsx",
	"apps/web/src/components/headerModules/headerStatus/SidebarClinicControlPillView.tsx",
	"apps/web/src/components/headerModules/headerStatus/ClinicControlCenterPopover.tsx",
	"apps/web/src/components/headerModules/headerStatus/StatusBlockCashboxShift.tsx",
	"apps/web/src/components/headerModules/headerStatus/StatusBlockOfflineSync.tsx",
	"apps/web/src/components/headerModules/headerStatus/StatusBlockQuickActions.tsx",
	"apps/web/src/components/headerModules/headerStatus/StatusBlockTelephony.tsx",
	"apps/web/src/workspaceShellModules/WorkspaceSidebar.tsx",
	"apps/web/src/workspaceShellModules/SidebarNavList.tsx",
	"apps/web/src/workspaceShellModules/SidebarQuickTools.tsx",
	"apps/web/src/workspaceShellModules/WorkspaceTopBar.tsx",
	"apps/web/src/workspaceShellModules/WorkspaceContentArea.tsx",
	"apps/web/src/workspaceShellModules/WorkspaceEmergencyBar.tsx",
	"apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarStatusAndSearch.tsx",
	"apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarCommandHub.tsx",
	"apps/web/src/workspaceShellModules/topBarModules/WorkspaceTopBarActions.tsx",
	"apps/web/src/workspaceShellModules/topBarModules/BranchSelector.tsx",
	"apps/web/src/workspaceShellModules/topBarModules/WorkspacePerspectiveSwitcher.tsx",
	"apps/web/src/components/telephony/headerCapsule/TelephonyHeaderCapsule.tsx",
	"apps/web/src/components/notifications/NotificationBell.tsx",
	// I2-A1 Auth + PIN Pad + Quick Switch + Privacy Shield + Reauth + Recovery + Invite
	"apps/web/src/components/auth/AuthHub.tsx",
	"apps/web/src/components/auth/ClinicLogin.tsx",
	"apps/web/src/components/auth/DemoTourSelector.tsx",
	"apps/web/src/components/auth/ChairsideQuickSwitchModal.tsx",
	"apps/web/src/components/auth/ReauthOverlay.tsx",
	"apps/web/src/components/auth/MustChangePasswordModal.tsx",
	"apps/web/src/components/auth/ForgotPasswordHelpPanel.tsx",
	"apps/web/src/components/auth/AcceptInvite.tsx",
	"apps/web/src/components/auth/useAcceptInvite.ts",
	"apps/web/src/components/auth/doctorPrivacyShieldHelpers.ts",
	"apps/web/src/components/auth/DoctorPrivacyShieldPinPad.tsx",
	"apps/web/src/components/auth/userLogin/UserLoginContainer.tsx",
	"apps/web/src/components/auth/userLogin/UserLoginFormFields.tsx",
	"apps/web/src/components/auth/userLogin/UserLoginFooter.tsx",
	"apps/web/src/components/auth/userLogin/UserLoginQuickResume.tsx",
	"apps/web/src/components/auth/userLogin/UserLoginTelemetry.tsx",
	"apps/web/src/components/auth/userLogin/useUserLogin.ts",
	"apps/web/src/components/auth/register/RegisterContainer.tsx",
	"apps/web/src/components/auth/register/RegisterScaleSelector.tsx",
	"apps/web/src/components/auth/register/RegisterFormFields.tsx",
	"apps/web/src/components/auth/register/RegisterFooter.tsx",
	"apps/web/src/components/auth/register/useRegister.ts",
	"apps/web/src/components/auth/staffPinPad/StaffPinPadContainer.tsx",
	"apps/web/src/components/auth/staffPinPad/StaffPinPadSelector.tsx",
	"apps/web/src/components/auth/staffPinPad/StaffPinPadCards.tsx",
	"apps/web/src/components/auth/staffPinPad/StaffPinPadInput.tsx",
	"apps/web/src/components/auth/staffPinPad/useStaffPinPad.ts",
	"apps/web/src/components/auth/privacyShield/DoctorPrivacyShieldContainer.tsx",
	"apps/web/src/components/auth/privacyShield/PrivacyShieldCardHeader.tsx",
	"apps/web/src/components/auth/privacyShield/PrivacyShieldDotsAndError.tsx",
	"apps/web/src/components/auth/privacyShield/PrivacyShieldFooter.tsx",
	"apps/web/src/components/auth/privacyShield/usePrivacyShieldPin.ts",
];

const USER_FACING_JSX_ATTRS = new Set([
	"title",
	"subtitle",
	"placeholder",
	"aria-label",
	"ariaLabel",
	"label",
	"shortLabel",
	"description",
	"hint",
	"actionLabel",
	"emptyText",
	"emptyTitle",
	"helperText",
	"alt",
]);

const I18N_HOOK_IDENTIFIERS = new Set([
	"useTranslation",
	"useClinicLocale",
	"useToothNotation",
	"defaultClinicI18nStore",
]);

const I18N_KEY_PREFIX_RE =
	/^(?:common|nav|auth|schedule|patients|clinical|billing|portal|print|settings)\.[a-zA-Z0-9_]+$/;
const CYRILLIC_RE = /[А-Яа-яЁё]/;
const PLUS7_HARDCODE_RE = /\+7(?:\s*[\d(]|\s*$)/;
const RU_LOCALE_ARG_RE = /^ru(?:-RU)?$/i;
const TO_LOCALE_METHODS = new Set([
	"toLocaleString",
	"toLocaleDateString",
	"toLocaleTimeString",
]);
const INTL_CONSTRUCTORS = new Set([
	"DateTimeFormat",
	"NumberFormat",
	"Collator",
	"RelativeTimeFormat",
	"ListFormat",
	"PluralRules",
]);

export const DEFAULT_DICTIONARIES_DIR = join(
	repoRoot,
	"apps",
	"web",
	"src",
	"i18n",
	"dictionaries",
);

export const CANONICAL_LOCALE = "ru-RU";
export const REQUIRED_LOCALES = [
	"ru-RU",
	"en-US",
	"kk-KZ",
	"uz-Latn-UZ",
	"de-DE",
	"es-ES",
	"ar-AE",
];
export const REQUIRED_NAMESPACES = [
	"common",
	"nav",
	"auth",
	"schedule",
	"patients",
	"clinical",
	"billing",
	"portal",
	"print",
	"settings",
];

export const ICU_TEST_COUNTS = [0, 1, 2, 5, 11, 21];

const RTL_PARENTHESIZED_RANGE_RE = /\(\s*(?:#?\d+[–-]\d+|[A-Z]{2}\d[–-][A-Z]{2}\d)\s*\)/g;

export function findUnisolatedRtlRanges(text) {
	const violations = [];
	if (typeof text !== "string" || text.length === 0) return violations;
	for (const match of text.matchAll(RTL_PARENTHESIZED_RANGE_RE)) {
		const idx = match.index ?? 0;
		const rangeText = match[0];
		const before = text.slice(0, idx);
		const after = text.slice(idx + rangeText.length);
		const openLri = (before.match(/\u2066/g) ?? []).length;
		const closePdi = (before.match(/\u2069/g) ?? []).length;
		const hasClosingPdiAfter = after.includes("\u2069");
		if (openLri <= closePdi || !hasClosingPdiAfter) {
			violations.push(rangeText);
		}
	}
	return violations;
}

export const FORBIDDEN_CLINICAL_UI_PATTERNS = [
	{
		id: "reg_code_043u",
		regex: /(?:043\/у|043-1\/у|003\/у|804н|54-ФЗ|257\/у|ФФД\s*1\.2|(?<![\p{L}\p{N}_])ПСО(?![\p{L}\p{N}_]))/iu,
		reason: "Запрещённый ведомственный шифр (043/у, 804н, 54-ФЗ, 257/у, ФФД 1.2, ПСО) в UI-словаре (Мандат 8x)",
	},
	{
		id: "dev_jargon_1click",
		regex: /(?:в\s*1\s*(?:клик|тап)|1-(?:клик|тап)|(?<![\p{L}\p{N}_])1\s*(?:клик|тап)(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])(?:modeFit|3-Tier|SOAP)(?![\p{L}\p{N}_]))/iu,
		reason: "Запрещённый дев-жаргон ('1 клик'/'1 тап', modeFit, 3-Tier, SOAP) в UI-словаре (Мандат 8zg)",
	},
	{
		id: "hostile_patient_tone",
		regex: /уважаем(?:ый|ая)\s+(?:клиент|пациент|пользователь)(?![\p{L}\p{N}_])/iu,
		reason: "Штамп «Уважаемый клиент/пациент» в UI-словаре — обращайся спокойно и по имени",
	},
	{
		id: "dev_jargon_tech",
		regex: /(?:(?<![\p{L}\p{N}_])(?:indexeddb|UUID|API|LLM|RAG|ReAct|BiDi|WebSocket|Gemini)(?![\p{L}\p{N}_])|<50\s*мс|<300\s*мс|копеечн(?:ая|ой|ую|ые)?\s+точност|идемпотентност)/iu,
		reason: "Запрещённая техническая внутрянка (UUID, indexeddb, API, LLM, BiDi, <50мс, Gemini) в UI-словаре (Мандат 8zg)",
	},
	{
		id: "hardcoded_implant_brand",
		regex: /(?<![\p{L}\p{N}_.])(?:Osstem|Straumann|ZrO[2₂]|Bio-?Oss|Bio-?Gide|Prolene|Vicryl|Air-?Flow|Articaini|Prettau|Katana(?:\s*ML)?|IPS\s+e[.\-]?max|e[.\-]max|Spark\s+Aligners|Variolink|Protemp)(?![\p{L}\p{N}_])/iu,
		reason: "Запрещённый зашитый бренд импланта/материала в словаре UI",
	},
	{
		id: "cyrillic_ampersand",
		regex: /[А-Яа-яЁё]+\s+&\s+[А-Яа-яЁё]+/,
		reason: "Запрещённый англицизм '&' вместо русского союза «и»",
	},
	{
		id: "ascii_arrow",
		regex: /(?:^|\s)(?:->|=>)(?:\s|$)/,
		reason: "Запрещённая ASCII-стрелка '->' / '=>' в видимом UI-тексте",
	},
];

async function loadIcuEngine() {
	const distEnginePath = join(
		repoRoot,
		"packages",
		"shared",
		"dist",
		"intl",
		"icuMessageEngine.js",
	);
	if (existsSync(distEnginePath)) {
		return await import(pathToFileURL(distEnginePath).href);
	}
	throw new Error(
		`Cannot find compiled ICU engine at ${distEnginePath}. Run "npm run build -w @dental/shared" first.`,
	);
}

function unwrapTsExpr(expr) {
	let cur = expr;
	while (cur) {
		if (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur)) {
			cur = cur.expression;
			continue;
		}
		break;
	}
	return cur;
}

function extractStaticString(node) {
	const unwrapped = unwrapTsExpr(node);
	if (!unwrapped) return null;
	if (ts.isStringLiteral(unwrapped) || ts.isNoSubstitutionTemplateLiteral(unwrapped)) {
		return unwrapped.text;
	}
	return null;
}

/**
 * Extracts key->string dictionary entries from a TypeScript namespace file using TS AST.
 */
export function extractDictionaryFromTsSource(filePath, sourceText) {
	const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const entries = {};
	let foundObject = false;

	const visit = (node) => {
		if (foundObject) return;
		if (ts.isVariableDeclaration(node) && node.initializer) {
			const expr = unwrapTsExpr(node.initializer);
			if (expr && ts.isObjectLiteralExpression(expr)) {
				foundObject = true;
				for (const prop of expr.properties) {
					if (!ts.isPropertyAssignment(prop)) continue;
					const key = ts.isIdentifier(prop.name)
						? prop.name.text
						: ts.isStringLiteral(prop.name)
							? prop.name.text
							: null;
					if (!key) continue;
					const val = extractStaticString(prop.initializer);
					if (val !== null) {
						entries[key] = val;
					} else {
						entries[key] = undefined;
					}
				}
				return;
			}
		}
		ts.forEachChild(node, visit);
	};

	visit(sf);
	return { foundObject, entries };
}

/**
 * Loads all locale/namespace dictionaries from a directory tree (`<dir>/<locale>/<namespace>.ts`).
 */
export function loadDictionariesFromDirectory(dictionariesDir = DEFAULT_DICTIONARIES_DIR) {
	const result = {};
	if (!existsSync(dictionariesDir)) {
		return result;
	}
	const localeEntries = readdirSync(dictionariesDir, { withFileTypes: true });
	for (const entry of localeEntries) {
		if (!entry.isDirectory()) continue;
		const locale = entry.name;
		const localeDir = join(dictionariesDir, locale);
		const nsFiles = readdirSync(localeDir, { withFileTypes: true });
		result[locale] = {};
		for (const fileEntry of nsFiles) {
			if (!fileEntry.isFile() || !fileEntry.name.endsWith(".ts")) continue;
			if (fileEntry.name === "index.ts") continue;
			const ns = fileEntry.name.slice(0, -3);
			const fullPath = join(localeDir, fileEntry.name);
			const src = readFileSync(fullPath, "utf8");
			const parsed = extractDictionaryFromTsSource(fullPath, src);
			if (parsed.foundObject) {
				result[locale][ns] = parsed.entries;
			}
		}
	}
	return result;
}

function buildSampleParams(variables, countValue) {
	const params = {};
	for (const name of variables) {
		if (name === "count") {
			params[name] = countValue;
		} else if (name === "amount") {
			params[name] = "14 850 ₽";
		} else if (name === "date") {
			params[name] = "08.12.2026";
		} else if (name === "time") {
			params[name] = "14:30";
		} else if (name === "phone") {
			params[name] = "+971501234567";
		} else {
			params[name] = `sample_${name}`;
		}
	}
	return params;
}

/**
 * Audits in-memory or disk-loaded dictionaries for parity, ICU placeholder parity,
 * ICU syntax validity across plural counts [0, 1, 2, 5, 11, 21], and Mandate 8x/8zg copy bans.
 */
export async function auditI18nDictionaries(
	dictionaries,
	options = {},
) {
	const canonicalLocale = options.canonicalLocale ?? CANONICAL_LOCALE;
	const requiredLocales = options.requiredLocales ?? REQUIRED_LOCALES;
	const requiredNamespaces = options.requiredNamespaces ?? REQUIRED_NAMESPACES;
	const icuEngine = options.icuEngine ?? (await loadIcuEngine());
	const { compileIcuMessage, extractIcuVariables, formatIcuMessage } = icuEngine;

	const errors = [];
	const stats = {
		localesChecked: 0,
		namespacesChecked: 0,
		keysChecked: 0,
		icuChecksExecuted: 0,
	};

	const canonicalDict = dictionaries[canonicalLocale];
	if (!canonicalDict) {
		errors.push({
			code: "MISSING_CANONICAL_LOCALE",
			locale: canonicalLocale,
			key: "*",
			message: `Отсутствует эталонный словарь "${canonicalLocale}".`,
		});
		return { ok: false, errors, stats };
	}

	for (const ns of requiredNamespaces) {
		if (!canonicalDict[ns] || Object.keys(canonicalDict[ns]).length === 0) {
			errors.push({
				code: "MISSING_CANONICAL_NAMESPACE",
				locale: canonicalLocale,
				key: `${ns}.*`,
				message: `В эталонном словаре "${canonicalLocale}" отсутствует или пуст namespace "${ns}".`,
			});
		}
	}

	// Build canonical key -> variables map
	const canonicalVarMap = new Map();
	for (const [ns, nsObj] of Object.entries(canonicalDict)) {
		for (const [itemKey, template] of Object.entries(nsObj)) {
			const fullKey = `${ns}.${itemKey}`;
			if (typeof template !== "string" || template.trim().length === 0) {
				errors.push({
					code: "EMPTY_OR_NON_STRING_VALUE",
					locale: canonicalLocale,
					key: fullKey,
					message: `Ключ ${fullKey} в "${canonicalLocale}" должен быть непустой строкой.`,
				});
				continue;
			}
			try {
				const vars = extractIcuVariables(template);
				canonicalVarMap.set(fullKey, vars);
			} catch (err) {
				errors.push({
					code: "INVALID_ICU_SYNTAX",
					locale: canonicalLocale,
					key: fullKey,
					message: `Ошибка ICU-синтаксиса в ${canonicalLocale}:${fullKey}: ${err instanceof Error ? err.message : String(err)}`,
				});
			}
		}
	}

	const localesToInspect = new Set([...requiredLocales, ...Object.keys(dictionaries)]);

	for (const locale of localesToInspect) {
		stats.localesChecked += 1;
		const dict = dictionaries[locale];
		if (!dict) {
			errors.push({
				code: "MISSING_LOCALE",
				locale,
				key: "*",
				message: `Отсутствует словарь для локали "${locale}".`,
			});
			continue;
		}

		for (const ns of requiredNamespaces) {
			stats.namespacesChecked += 1;
			const nsObj = dict[ns];
			const canonicalNsObj = canonicalDict[ns] ?? {};
			if (!nsObj) {
				errors.push({
					code: "MISSING_NAMESPACE",
					locale,
					key: `${ns}.*`,
					message: `В локали "${locale}" отсутствует namespace "${ns}".`,
				});
				continue;
			}

			// 1. Key Parity: missing keys
			for (const canonicalKey of Object.keys(canonicalNsObj)) {
				const fullKey = `${ns}.${canonicalKey}`;
				if (!(canonicalKey in nsObj)) {
					errors.push({
						code: "MISSING_TRANSLATION_KEY",
						locale,
						key: fullKey,
						message: `Отсутствует перевод ключа "${fullKey}" в локали "${locale}".`,
					});
					continue;
				}

				const value = nsObj[canonicalKey];
				if (typeof value !== "string" || value.trim().length === 0) {
					errors.push({
						code: "EMPTY_OR_NON_STRING_VALUE",
						locale,
						key: fullKey,
						message: `Пустое или нестроковое значение "${fullKey}" в локали "${locale}".`,
					});
					continue;
				}

				stats.keysChecked += 1;

				// 2. Mandate 8x / 8zg banned text check
				for (const banned of FORBIDDEN_CLINICAL_UI_PATTERNS) {
					if (banned.regex.test(value)) {
						errors.push({
							code: "FORBIDDEN_CLINICAL_COPY",
							locale,
							key: fullKey,
							message: `[${banned.id}] ${locale}:${fullKey} -> "${value}": ${banned.reason}`,
						});
					}
				}

				// 2b. RTL Bidi isolation check for parenthesized Latin/digit ranges in ar-*/he-*
				if (locale.startsWith("ar-") || locale.startsWith("he-")) {
					const unisolatedRanges = findUnisolatedRtlRanges(value);
					if (unisolatedRanges.length > 0) {
						errors.push({
							code: "MISSING_RTL_BIDI_ISOLATE",
							locale,
							key: fullKey,
							message: `RTL-диапазон ${unisolatedRanges.join(", ")} в ${locale}:${fullKey} не обёрнут в LRI/PDI (\\u2066...\\u2069).`,
						});
					}
				}

				// 3. ICU Syntax & Placeholder Parity & Plural evaluation
				try {
					const compiled = compileIcuMessage(value, locale);
					const expectedVars = canonicalVarMap.get(fullKey) ?? [];
					const actualVars = compiled.variables;
					if (
						expectedVars.length !== actualVars.length ||
						expectedVars.some((v, idx) => actualVars[idx] !== v)
					) {
						errors.push({
							code: "ICU_PLACEHOLDER_MISMATCH",
							locale,
							key: fullKey,
							message: `Рассинхрон ICU-плейсхолдеров в ${locale}:${fullKey}: ожидались [${expectedVars.join(", ")}], найдены [${actualVars.join(", ")}].`,
						});
					}

					const hasCount = actualVars.includes("count") || /,\s*plural\s*,/.test(value);
					const countsToTest = hasCount ? ICU_TEST_COUNTS : [1];
					for (const testCount of countsToTest) {
						const sampleParams = buildSampleParams(actualVars, testCount);
						const rendered = formatIcuMessage(value, sampleParams, locale);
						stats.icuChecksExecuted += 1;
						if (!rendered || rendered.trim().length === 0) {
							errors.push({
								code: "EMPTY_ICU_OUTPUT",
								locale,
								key: fullKey,
								message: `Пустой результат ICU-рендера для ${locale}:${fullKey} (count=${testCount}).`,
							});
						}
						for (const v of actualVars) {
							if (rendered.includes(`{${v}}`)) {
								errors.push({
									code: "UNREPLACED_ICU_PLACEHOLDER",
									locale,
									key: fullKey,
									message: `Незаменённый плейсхолдер "{${v}}" после форматирования ${locale}:${fullKey}.`,
								});
							}
						}
					}
				} catch (err) {
					errors.push({
						code: "INVALID_ICU_SYNTAX",
						locale,
						key: fullKey,
						message: `Ошибка ICU-шаблона ${locale}:${fullKey}: ${err instanceof Error ? err.message : String(err)}`,
					});
				}
			}

			// 4. Orphan extra keys check
			for (const extraKey of Object.keys(nsObj)) {
				if (!(extraKey in canonicalNsObj)) {
					errors.push({
						code: "ORPHAN_TRANSLATION_KEY",
						locale,
						key: `${ns}.${extraKey}`,
						message: `Лишний ключ "${ns}.${extraKey}" в локали "${locale}", отсутствующий в "${canonicalLocale}".`,
					});
				}
			}
		}
	}

	return {
		ok: errors.length === 0,
		errors,
		stats,
	};
}

function isIgnoredCoverageFile(relPath) {
	return (
		relPath.includes("/__tests__/") ||
		relPath.includes("/dictionaries/") ||
		/\.(?:test|spec|stories)\.tsx?$/i.test(relPath) ||
		relPath.endsWith(".d.ts")
	);
}

function walkUiSourceFiles(dir, rootDir, out = []) {
	if (!existsSync(dir)) return out;
	const entries = readdirSync(dir, { withFileTypes: true });
	for (const entry of entries) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "__tests__" || entry.name === "dictionaries" || entry.name === "node_modules") {
				continue;
			}
			walkUiSourceFiles(full, rootDir, out);
		} else if (entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name)) {
			const rel = relative(rootDir, full).replaceAll("\\", "/");
			if (!isIgnoredCoverageFile(rel)) {
				out.push({ fullPath: full, relPath: rel });
			}
		}
	}
	return out;
}

export function classifyCoverageDomain(relPath) {
	const norm = relPath.replaceAll("\\", "/").replace(/^apps\/web\/src\//, "");
	const parts = norm.split("/");
	if (parts[0] === "i18n") return "i18n";
	if (parts[0] === "workspaceShellModules" || parts[0] === "appModules") return "shell";
	if (parts[0] === "pages") return "pages";
	if (parts[0] === "views") {
		if (parts.length >= 2) {
			const sub = parts[1].replace(/\.tsx?$/, "");
			if (/finance|cashbox|billing/i.test(sub)) return "billing";
			if (/schedule/i.test(sub)) return "schedule";
			if (/setting/i.test(sub)) return "settings";
			if (/patient/i.test(sub)) return "patients";
			if (/document/i.test(sub)) return "documents";
			return `views/${sub}`;
		}
		return "views";
	}
	if (parts[0] === "features" && parts.length >= 2) {
		if (parts[1] === "settings-onboarding") return "settings";
		return `features/${parts[1]}`;
	}
	if (parts[0] === "components" && parts.length >= 2) {
		const bucket = parts[1].replace(/\.tsx?$/, "");
		if (bucket === "cashbox" || bucket === "finance" || bucket === "billing") return "billing";
		if (bucket === "portal" || bucket === "booking" || bucket === "public") return "portal";
		if (bucket === "visit" || bucket === "emk" || bucket === "diary") return "visit";
		if (bucket === "recalls" || bucket === "autopilot" || bucket === "loyalty") return "recalls";
		if (bucket === "inventory" || bucket === "warehouse") return "inventory";
		if (bucket === "analytics" || bucket === "executive") return "analytics";
		if (bucket === "settings" || bucket === "onboarding") return "settings";
		if (
			bucket === "appLayout" ||
			bucket === "auth" ||
			bucket === "navigation" ||
			bucket === "layout" ||
			bucket === "headerModules"
		) {
			return "shell";
		}
		return bucket;
	}
	return parts[0] || "other";
}

export function classifyMigrationWave(domain, relPath) {
	const norm = relPath.replaceAll("\\", "/");
	if (I2_0_LOCALIZED_FILES.has(norm) || domain === "i18n") {
		return "I2-0";
	}
	if (domain === "shell" || domain === "settings" || domain === "portal" || domain === "pages") {
		return "I2-A";
	}
	if (domain === "schedule" || domain === "patients" || domain === "billing") {
		return "I2-B";
	}
	if (
		domain === "odontogram" ||
		domain === "visit" ||
		domain === "treatment-plans" ||
		domain === "treatment" ||
		domain === "print" ||
		domain === "documents" ||
		domain === "radiology" ||
		domain === "lab" ||
		domain === "orthodontics" ||
		domain === "orthopedics" ||
		domain === "surgery" ||
		domain === "perio" ||
		domain === "endo"
	) {
		return "I2-C";
	}
	return "I2-D";
}

/**
 * AST scanner for a single TS/TSX UI file: measures i18n wiring and hardcoded
 * mono-cultural strings (`₽`, `+7`, `toLocale*("ru-RU")`, raw Cyrillic JSX text/attrs).
 */
export function scanFileForI18nCoverage(filePath, sourceText) {
	const isTsx = filePath.endsWith(".tsx");
	const sf = ts.createSourceFile(
		filePath,
		sourceText,
		ts.ScriptTarget.Latest,
		true,
		isTsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
	);

	let usesI18n = false;
	let rubleHits = 0;
	let plus7Hits = 0;
	let ruLocaleCallHits = 0;
	let rawCyrillicJsxHits = 0;

	const inspectStringLiteral = (text) => {
		if (!text) return;
		if (text.includes("₽")) rubleHits += 1;
		if (PLUS7_HARDCODE_RE.test(text)) plus7Hits += 1;
	};

	const visit = (node) => {
		// 1. i18n hook/store usage detection
		if (ts.isIdentifier(node) && I18N_HOOK_IDENTIFIERS.has(node.text)) {
			usesI18n = true;
		} else if (ts.isCallExpression(node)) {
			const expr = node.expression;
			if (
				ts.isIdentifier(expr) &&
				(expr.text === "t" || expr.text === "tPatient") &&
				node.arguments.length >= 1
			) {
				const firstArg = extractStaticString(node.arguments[0]);
				if (firstArg && I18N_KEY_PREFIX_RE.test(firstArg)) {
					usesI18n = true;
				}
			}

			// 2. Hardcoded toLocale*("ru-RU") / Intl.*("ru-RU")
			if (
				ts.isPropertyAccessExpression(expr) &&
				TO_LOCALE_METHODS.has(expr.name.text) &&
				node.arguments.length >= 1
			) {
				const firstArg = extractStaticString(node.arguments[0]);
				if (firstArg && RU_LOCALE_ARG_RE.test(firstArg)) {
					ruLocaleCallHits += 1;
				}
			}
			if (
				ts.isPropertyAccessExpression(expr) &&
				ts.isIdentifier(expr.expression) &&
				expr.expression.text === "Intl" &&
				INTL_CONSTRUCTORS.has(expr.name.text) &&
				node.arguments.length >= 1
			) {
				const firstArg = extractStaticString(node.arguments[0]);
				if (firstArg && RU_LOCALE_ARG_RE.test(firstArg)) {
					ruLocaleCallHits += 1;
				}
			}
		} else if (ts.isNewExpression(node)) {
			const expr = node.expression;
			if (
				ts.isPropertyAccessExpression(expr) &&
				ts.isIdentifier(expr.expression) &&
				expr.expression.text === "Intl" &&
				INTL_CONSTRUCTORS.has(expr.name.text) &&
				node.arguments &&
				node.arguments.length >= 1
			) {
				const firstArg = extractStaticString(node.arguments[0]);
				if (firstArg && RU_LOCALE_ARG_RE.test(firstArg)) {
					ruLocaleCallHits += 1;
				}
			}
		}

		// 3. Hardcoded ₽ / +7 in string literals, template literals, and JSX text
		if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
			inspectStringLiteral(node.text);
		} else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
			inspectStringLiteral(node.text);
		} else if (ts.isJsxText(node)) {
			const trimmed = node.text.trim();
			if (trimmed.length > 0) {
				inspectStringLiteral(trimmed);
				if (CYRILLIC_RE.test(trimmed)) {
					rawCyrillicJsxHits += 1;
				}
			}
		} else if (ts.isJsxAttribute(node) && node.initializer) {
			const attrName = ts.isIdentifier(node.name) ? node.name.text : "";
			if (USER_FACING_JSX_ATTRS.has(attrName)) {
				if (ts.isStringLiteral(node.initializer)) {
					if (CYRILLIC_RE.test(node.initializer.text)) {
						rawCyrillicJsxHits += 1;
					}
				} else if (
					ts.isJsxExpression(node.initializer) &&
					node.initializer.expression
				) {
					const staticVal = extractStaticString(node.initializer.expression);
					if (staticVal && CYRILLIC_RE.test(staticVal)) {
						rawCyrillicJsxHits += 1;
					}
				}
			}
		}

		ts.forEachChild(node, visit);
	};

	visit(sf);

	return {
		usesI18n,
		rubleHits,
		plus7Hits,
		ruLocaleCallHits,
		rawCyrillicJsxHits,
	};
}

export function auditLocalizedDomains(options = {}) {
	const rootDir = options.rootDir ?? repoRoot;
	const localizedFiles = options.localizedDomains ?? LOCALIZED_DOMAINS;
	const regressions = [];
	let checkedCount = 0;

	for (const relPath of localizedFiles) {
		const fullPath = join(rootDir, relPath);
		if (!existsSync(fullPath)) {
			regressions.push({
				file: relPath,
				reasons: ["Файл из LOCALIZED_DOMAINS отсутствует на диске"],
			});
			continue;
		}
		checkedCount += 1;
		const src = readFileSync(fullPath, "utf8");
		const scan = scanFileForI18nCoverage(fullPath, src);
		const reasons = [];
		if (!scan.usesI18n) reasons.push("нет подключения useTranslation/useClinicLocale/t()");
		if (scan.rubleHits > 0) reasons.push(`хардкод ₽ (${scan.rubleHits})`);
		if (scan.plus7Hits > 0) reasons.push(`хардкод +7 (${scan.plus7Hits})`);
		if (scan.ruLocaleCallHits > 0) reasons.push(`хардкод ru-RU в toLocale/Intl (${scan.ruLocaleCallHits})`);
		if (scan.rawCyrillicJsxHits > 0) reasons.push(`сырой кириллический JSX мимо t() (${scan.rawCyrillicJsxHits})`);
		if (reasons.length > 0) {
			regressions.push({ file: relPath, reasons, scan });
		}
	}

	return {
		ok: regressions.length === 0,
		checkedCount,
		regressions,
	};
}

function createEmptyBucket(name) {
	return {
		name,
		totalFiles: 0,
		i18nFiles: 0,
		rubleFiles: 0,
		rubleHits: 0,
		plus7Files: 0,
		plus7Hits: 0,
		ruLocaleFiles: 0,
		ruLocaleHits: 0,
		rawCyrillicFiles: 0,
		rawCyrillicHits: 0,
	};
}

function accumulateBucket(bucket, scan) {
	bucket.totalFiles += 1;
	if (scan.usesI18n) bucket.i18nFiles += 1;
	if (scan.rubleHits > 0) {
		bucket.rubleFiles += 1;
		bucket.rubleHits += scan.rubleHits;
	}
	if (scan.plus7Hits > 0) {
		bucket.plus7Files += 1;
		bucket.plus7Hits += scan.plus7Hits;
	}
	if (scan.ruLocaleCallHits > 0) {
		bucket.ruLocaleFiles += 1;
		bucket.ruLocaleHits += scan.ruLocaleCallHits;
	}
	if (scan.rawCyrillicJsxHits > 0) {
		bucket.rawCyrillicFiles += 1;
		bucket.rawCyrillicHits += scan.rawCyrillicJsxHits;
	}
}

export function auditI18nCoverage(options = {}) {
	const rootDir = options.rootDir ?? repoRoot;
	const webSrcDir = options.webSrcDir ?? join(rootDir, "apps", "web", "src");
	const subdirs = options.subdirs ?? COVERAGE_SCAN_SUBDIRS;
	const localizedDomains = options.localizedDomains ?? LOCALIZED_DOMAINS;

	const files = [];
	for (const subdir of subdirs) {
		walkUiSourceFiles(join(webSrcDir, subdir), rootDir, files);
	}

	const summary = createEmptyBucket("TOTAL");
	const byDomain = new Map();
	const byWave = new Map([
		["I2-0", createEmptyBucket("I2-0")],
		["I2-A", createEmptyBucket("I2-A")],
		["I2-B", createEmptyBucket("I2-B")],
		["I2-C", createEmptyBucket("I2-C")],
		["I2-D", createEmptyBucket("I2-D")],
	]);

	for (const { fullPath, relPath } of files) {
		const src = readFileSync(fullPath, "utf8");
		const scan = scanFileForI18nCoverage(fullPath, src);
		const domain = classifyCoverageDomain(relPath);
		const wave = classifyMigrationWave(domain, relPath);

		accumulateBucket(summary, scan);

		let domainBucket = byDomain.get(domain);
		if (!domainBucket) {
			domainBucket = { ...createEmptyBucket(domain), wave };
			byDomain.set(domain, domainBucket);
		}
		accumulateBucket(domainBucket, scan);

		const waveBucket = byWave.get(wave);
		if (waveBucket) {
			accumulateBucket(waveBucket, scan);
		}
	}

	const localizedAudit = auditLocalizedDomains({ rootDir, localizedDomains });
	const finalizeBucket = (b) => ({
		...b,
		coveragePct: b.totalFiles > 0 ? Number(((b.i18nFiles / b.totalFiles) * 100).toFixed(1)) : 0,
	});

	const domains = [...byDomain.values()]
		.map(finalizeBucket)
		.sort((a, b) => b.rawCyrillicFiles - a.rawCyrillicFiles || b.totalFiles - a.totalFiles);

	const waves = [...byWave.values()].map(finalizeBucket);

	return {
		ok: localizedAudit.ok,
		summary: finalizeBucket(summary),
		waves,
		domains,
		localizedAudit,
	};
}

function padCell(val, width, right = false) {
	const str = String(val);
	if (str.length >= width) return str;
	return right ? str.padStart(width) : str.padEnd(width);
}

export function formatI18nCoverageTable(report) {
	const lines = [];
	lines.push("========================================================================================");
	lines.push("DENTE CRM — I18N COVERAGE & HARDCODE RADAR (Horizon-I2 / ROT-060)");
	lines.push("========================================================================================");
	lines.push(
		`Total UI files: ${report.summary.totalFiles} | i18n-wired: ${report.summary.i18nFiles} (${report.summary.coveragePct}%) | ₽: ${report.summary.rubleFiles}f (${report.summary.rubleHits}) | +7: ${report.summary.plus7Files}f | ru-RU: ${report.summary.ruLocaleFiles}f | raw-JSX: ${report.summary.rawCyrillicFiles}f`,
	);
	lines.push("");
	lines.push("MIGRATION WAVES (I2-0 .. I2-D):");
	lines.push(
		`${padCell("Wave", 8)} | ${padCell("Files", 6, true)} | ${padCell("i18n", 6, true)} | ${padCell("Cov%", 6, true)} | ${padCell("₽ files", 8, true)} | ${padCell("+7 files", 8, true)} | ${padCell("ru-RU", 6, true)} | ${padCell("Raw JSX", 8, true)}`,
	);
	lines.push("-".repeat(76));
	for (const w of report.waves) {
		lines.push(
			`${padCell(w.name, 8)} | ${padCell(w.totalFiles, 6, true)} | ${padCell(w.i18nFiles, 6, true)} | ${padCell(`${w.coveragePct}%`, 6, true)} | ${padCell(w.rubleFiles, 8, true)} | ${padCell(w.plus7Files, 8, true)} | ${padCell(w.ruLocaleFiles, 6, true)} | ${padCell(w.rawCyrillicFiles, 8, true)}`,
		);
	}

	lines.push("");
	lines.push("TOP DOMAINS BY HARDCODED CYRILLIC JSX / VOLUME:");
	lines.push(
		`${padCell("Domain", 24)} | ${padCell("Wave", 5)} | ${padCell("Files", 5, true)} | ${padCell("i18n", 5, true)} | ${padCell("Cov%", 6, true)} | ${padCell("₽", 4, true)} | ${padCell("+7", 4, true)} | ${padCell("ru-RU", 5, true)} | ${padCell("RawJSX", 6, true)}`,
	);
	lines.push("-".repeat(86));
	for (const d of report.domains.slice(0, 25)) {
		lines.push(
			`${padCell(d.name, 24)} | ${padCell(d.wave, 5)} | ${padCell(d.totalFiles, 5, true)} | ${padCell(d.i18nFiles, 5, true)} | ${padCell(`${d.coveragePct}%`, 6, true)} | ${padCell(d.rubleFiles, 4, true)} | ${padCell(d.plus7Files, 4, true)} | ${padCell(d.ruLocaleFiles, 5, true)} | ${padCell(d.rawCyrillicFiles, 6, true)}`,
		);
	}

	lines.push("");
	lines.push(
		`LOCALIZED_DOMAINS GUARD (${report.localizedAudit.checkedCount} files): ${report.localizedAudit.ok ? "CLEAN (0 regressions)" : `FAILED (${report.localizedAudit.regressions.length} regressions)`}`,
	);
	for (const reg of report.localizedAudit.regressions) {
		lines.push(`  - [LOCALIZED_REGRESSION] ${reg.file}: ${reg.reasons.join("; ")}`);
	}
	lines.push("========================================================================================");
	return lines.join("\n");
}

async function main() {
	const args = new Set(process.argv.slice(2));
	const coverageMode = args.has("--coverage");
	const jsonMode = args.has("--json");

	const startMs = Date.now();
	const dictionaries = loadDictionariesFromDirectory(DEFAULT_DICTIONARIES_DIR);
	const report = await auditI18nDictionaries(dictionaries);
	const localizedAudit = coverageMode ? null : auditLocalizedDomains();
	const coverageReport = coverageMode ? auditI18nCoverage() : null;
	const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(2);

	const regressions = coverageReport
		? coverageReport.localizedAudit.regressions
		: localizedAudit?.regressions ?? [];
	const allOk = report.ok && regressions.length === 0;

	if (jsonMode) {
		console.log(
			JSON.stringify(
				{
					ok: allOk,
					elapsedSec: Number(elapsedSec),
					dictionaries: {
						ok: report.ok,
						stats: report.stats,
						errors: report.errors,
					},
					...(coverageReport
						? {
								coverage: {
									summary: coverageReport.summary,
									waves: coverageReport.waves,
									domains: coverageReport.domains,
									localizedAudit: coverageReport.localizedAudit,
								},
							}
						: { localizedAudit }),
				},
				null,
				2,
			),
		);
		process.exit(allOk ? 0 : 1);
	}

	console.log("================================================================");
	console.log("DENTE CRM — I18N DICTIONARY PARITY, ICU & 8x/8zg GATE");
	console.log("================================================================");
	console.log(`Locales checked:    ${report.stats.localesChecked}`);
	console.log(`Namespaces checked: ${report.stats.namespacesChecked}`);
	console.log(`Keys checked:       ${report.stats.keysChecked}`);
	console.log(`ICU checks run:     ${report.stats.icuChecksExecuted}`);
	console.log(
		`Localized guard:    ${(coverageReport?.localizedAudit ?? localizedAudit)?.checkedCount ?? 0} files`,
	);
	console.log(`Elapsed:            ${elapsedSec}s`);
	console.log("================================================================");

	if (coverageReport) {
		console.log("");
		console.log(formatI18nCoverageTable(coverageReport));
	}

	if (!allOk) {
		if (!report.ok) {
			console.error(`\n❌ FAILED: ${report.errors.length} i18n dictionary violation(s):\n`);
			for (const err of report.errors) {
				console.error(`  - [${err.code}] ${err.locale} | ${err.key}`);
				console.error(`    ${err.message}\n`);
			}
		}
		if (regressions.length > 0) {
			console.error(`\n❌ FAILED: ${regressions.length} regression(s) in LOCALIZED_DOMAINS:\n`);
			for (const reg of regressions) {
				console.error(`  - [LOCALIZED_REGRESSION] ${reg.file}: ${reg.reasons.join("; ")}`);
			}
		}
		printFailureManifesto("I18N_PARITY", {
			details: `Нарушения словарей/покрытия i18n: dict=${report.errors.length}, localizedRegressions=${regressions.length}.`,
		});
		process.exit(1);
	}

	console.log(
		"\n✅ [check:i18n OK] 100% key parity, ICU placeholder parity, clean clinical copy, and 0 localized-domain regressions.",
	);
	process.exit(0);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
	await main();
}
