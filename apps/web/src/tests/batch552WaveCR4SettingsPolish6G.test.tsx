/**
 * batch552WaveCR4SettingsPolish6G.test.tsx
 *
 * 6G behavioral, AST & SSR verification for Batch552 (waveC_r3 -> waveC_r4):
 * - 017 SettingsPricesTab empty state: zero right-clipping traps on 390px mobile
 *   (no whitespace-nowrap / rigid min-w, full-width stacked buttons >=44px, multiline primary CTA,
 *   concise "Загрузить базовый прайс (34)" copy).
 * - 018 SettingsAccessTab: drops duplicate AccessSecurityHero banner, flattens 4-level
 *   nested borders inside ClinicSecurityPolicyCard (0 inner border cards, border-0 segmented tracks,
 *   border: 0 on .dente-segmented-pill), applies dente-editorial-copy fixes.
 * - 016 SettingsStaffTab: compact 2-column StaffAddForm (Primary CTA above 900px fold),
 *   no CheckCircle2 false checkmark on empty SNILS, clean copy without ФРМР/Опционально,
 *   localized phone sample via getSamplePhoneForCountry (RU vs DE), User icon on existing card
 *   button (no UserPlus), capitalized "Телефон не указан".
 * - 015 SettingsClinicTab: clinicProfileCatalog updated to "1–3 кресла · один врач" and
 *   "Профиль задаёт только стартовые настройки..." without breaking B528 contracts.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import postcss from "postcss";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SettingsAccessTab } from "../components/settings/SettingsAccessTab.js";
import { ClinicSecurityPolicyCard } from "../components/settings/access/ClinicSecurityPolicyCard.js";
import { PricesCatalogTable } from "../components/settings/pricesTab/PricesCatalogTable.js";
import { DoctorSnilsInputForm } from "../components/settings/snils/DoctorSnilsInputForm.js";
import { DoctorSnilsValidationCard } from "../components/settings/snils/DoctorSnilsValidationCard.js";
import { StaffActiveList } from "../components/settings/staff/StaffActiveList.js";
import { StaffAddForm } from "../components/settings/staff/StaffAddForm.js";
import { StaffAuthorityPanel } from "../components/settings/StaffAuthorityPanel.js";
import { StaffMemberCard } from "../components/settings/staff/StaffMemberCard.js";
import { StaffMemberCardActions } from "../components/settings/staff/StaffMemberCardActions.js";
import { StaffMemberCredentialsForm } from "../components/settings/staff/StaffMemberCredentialsForm.js";
import { StaffProfileRequisitesSection } from "../components/settings/StaffProfileRequisitesSection.js";
import { SettingsStaffTab, type StaffListMember } from "../components/settings/SettingsStaffTab.js";
import { SCALE_PRESETS } from "../components/settings/ScaleSovereigntyPresetsBar.js";
import {
	SOVEREIGN_PRESETS,
	SovereignScalePresetsCard,
} from "../components/onboarding/SovereignScalePresetsCard.js";
import { RoleSelectorSegmentedBar } from "../components/settings/roleMatrix/RoleSelectorSegmentedBar.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import { ClinicLaunchStep1Profile } from "../features/settings-onboarding/onboarding/ClinicLaunchStep1Profile.js";
import { SettingsSectionContent } from "../features/settings-onboarding/shell/SettingsSectionContent.js";
import {
	SettingsWorkspaceShell,
	resolveSettingsMobileHeaderTitle,
} from "../features/settings-onboarding/shell/SettingsWorkspaceShell.js";
import { SETTINGS_SECTION_SUBTABS } from "../features/settings-onboarding/shell/types.js";
import { ClinicLocaleProvider, createI18nStore } from "../i18n/index.js";
import { ruRuSettings } from "../i18n/dictionaries/ru-RU/settings.js";
import {
	CLINIC_PROFILE_ARCHETYPES,
	CLINIC_PROFILE_FLEXIBILITY_NOTE,
} from "../lib/clinicProfileCatalog.js";
import { useSettingsStore } from "../store/settingsStore.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MOTION_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/02-motion.css"), "utf8");
const SEGMENTED_CSS = readFileSync(
	path.join(WEB_SRC, "styles/modules/components/segmented-controls.css"),
	"utf8",
);
const DARKROOM_CSS = readFileSync(
	path.join(WEB_SRC, "styles/imagingStyles/viewer/viewerDarkHygiene.css"),
	"utf8",
);
const PRICES_LAYOUT_CSS = readFileSync(
	path.join(WEB_SRC, "components/settings/pricesTab/styles/catalogStyles/pricesCatalogLayout.css"),
	"utf8",
);
const PRICES_MOBILE_CSS = readFileSync(
	path.join(WEB_SRC, "components/settings/pricesTab/styles/catalogStyles/pricesMobileCatalog.css"),
	"utf8",
);
const UI_PRIMITIVES_CSS = readFileSync(
	path.join(WEB_SRC, "components/ui/uiPrimitives.css"),
	"utf8",
);

const NOOP = () => undefined;
const ASYNC_NOOP = async () => undefined;

const SAMPLE_OWNER: StaffListMember = {
	id: "staff-owner-552",
	organizationId: "org-552",
	fullName: "Белова Анна Сергеевна",
	role: "owner",
	specialties: [],
	phone: null,
	email: "owner@example.invalid",
	active: true,
	color: "#0f766e",
	assignedBranches: [],
	assignedCabinetRooms: [],
	assignedChairIds: [],
	priceCategory: "standard",
	baseSalaryRub: 0,
	baseSalaryKopecks: 0,
	commissionPct: 0,
	materialCostDeductionPct: 0,
	labCostDeductionPct: 0,
	canSignMedicalRecords: true,
	canManageMoney: true,
	canManageImports: true,
	hasPinCode: false,
	hasPassword: true,
	passwordEntropyBits: 0,
	isSessionActive: true,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("Batch552 — waveC_r5 UI Polish for 015/016/017/018 (6G)", () => {
	it("1. 017 PricesCatalogTable empty state is mobile-safe, opacity:1 (no fadeIn capture wash), bright dark ghost link, and keeps subtabs/header parity", () => {
		const html = renderToStaticMarkup(
			React.createElement(PricesCatalogTable, {
				groupedCatalog: {},
				categoryLimits: {},
				setCategoryLimits: NOOP,
				serviceCategoryLabels: {},
				specialtyLabels: {},
				deletingServiceId: null,
				onEditService: NOOP,
				onDeleteService: NOOP,
				searchQuery: "",
				selectedCategoryFilter: "all",
				onResetFilters: NOOP,
				isSeedingBaseline: false,
				onSeedBaseline: NOOP,
				onAddNewService: NOOP,
				onOpenScannerDropzone: NOOP,
				onOpenAiImportTab: NOOP,
			}),
		);

		assert.ok(html.includes("empty-catalog-state w-full max-w-full sm:max-w-lg min-w-0 box-border"));
		assert.ok(html.includes("Загрузить 34 базовые услуги"));
		assert.ok(html.includes("перенесите из таблицы"));
		assert.ok(html.includes("Импорт из файла"));
		assert.ok(html.includes("Распознать из текста или фото"));
		assert.equal(html.includes("Загрузить базовый прайс"), false);
		assert.equal(html.includes("Импортировать файл"), false);
		assert.equal(html.includes("Заполнить базовый прейскурант"), false);
		assert.ok(html.includes("!text-[var(--primary-text)]"), "Dark mode AI import ghost link must override variant=ghost ink-muted");
		assert.ok(html.includes("opacity-100"), "Primary CTA must render at full opacity immediately");
		assert.equal(html.includes("whitespace-nowrap"), false, "Empty state buttons must wrap cleanly on 390px");
		assert.ok(html.includes("flex-col sm:flex-row"), "Secondary action buttons must stack vertically on mobile");
		assert.ok(html.includes("max-md:min-h-[44px]"), "Mobile touch targets must be >=44px");
		assert.ok(html.includes("whitespace-normal"), "Primary CTA must allow multiline wrapping at 390px");

		// Root cause of waveC_r4 slot_03 652KB faded capture: animation: fadeIn on .pricelist-section-card
		const layoutAst = postcss.parse(PRICES_LAYOUT_CSS);
		layoutAst.walkRules((rule) => {
			if (rule.selector.trim() !== ".pricelist-section-card") return;
			rule.walkDecls("animation", (d) => {
				assert.fail(`.pricelist-section-card must not run fadeIn animation: found "${d.value}"`);
			});
			const opacityDecl = rule.nodes.find((n) => n.type === "decl" && n.prop === "opacity");
			assert.ok(opacityDecl && opacityDecl.type === "decl" && opacityDecl.value.trim() === "1");
		});

		// Ensure CSS enforces 100% max-width and min-width: 0 on mobile empty card
		const mobileAst = postcss.parse(PRICES_MOBILE_CSS);
		let foundEmptyCardRule = false;
		mobileAst.walkRules((rule) => {
			if (rule.selector.trim() !== ".empty-catalog-state") return;
			const decls = new Map<string, string>();
			rule.walkDecls((d) => decls.set(d.prop, d.value.trim()));
			if (decls.get("max-width") === "100%" && decls.get("min-width") === "0") {
				foundEmptyCardRule = true;
			}
		});
		assert.equal(foundEmptyCardRule, true, "pricesMobileCatalog.css must clamp .empty-catalog-state to max-width: 100% / min-width: 0");

		// #pricelist mobile keeps sibling sub-tab selector; desktop keeps shell header without jump
		const prevWin = globalThis.window;
		const prevDoc = globalThis.document;
		try {
			const makeWin = (w: number, hash: string) => ({
				innerWidth: w,
				innerHeight: w < 768 ? 844 : 900,
				location: { pathname: "/", search: "", hash },
				history: { replaceState: NOOP },
				matchMedia: (q: string) => ({
					matches: q.includes("max-width") ? w < 768 : false,
					addEventListener: NOOP,
					removeEventListener: NOOP,
					addListener: NOOP,
					removeListener: NOOP,
				}),
				addEventListener: NOOP,
				removeEventListener: NOOP,
				scrollTo: NOOP,
			});
			Object.defineProperty(globalThis, "window", { value: makeWin(390, "#pricelist"), configurable: true });
			Object.defineProperty(globalThis, "document", { value: { getElementById: () => null, querySelector: () => null, addEventListener: NOOP, removeEventListener: NOOP }, configurable: true });

			const mobileContentHtml = renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: new QueryClient() },
					React.createElement(
						AppLogicProvider,
						{ value: { dashboard: { serviceCatalog: [] } } },
						React.createElement(SettingsSectionContent, {
							sectionId: "clinical",
							activeSubTab: "prices",
							onSelectSubTab: NOOP,
							onNavigateToSection: NOOP,
							visibility: { role: "owner", clinicMode: "small_clinic", isSoloDoctor: false },
							settingsProps: {},
							logic: {},
							flags: {},
							scopeType: "org",
							selectedBranchId: null,
							branches: [],
							highlightedKey: null,
							getEffectiveEntry: (key: string) => ({
								key,
								value: null,
								effectiveScope: "default" as const,
								effectiveScopeId: null,
								valueVersion: 1,
								updatedAt: null,
							}),
							onChangeRegistryValue: NOOP,
							onResetRegistrySetting: NOOP,
							auditEntries: [],
							isAuditLoading: false,
							isRollingBack: false,
							onRollbackBatch: ASYNC_NOOP,
							showItAdminMeta: false,
							fieldErrors: {},
						}),
					),
				),
			);
			assert.ok(mobileContentHtml.includes('aria-label="Подразделы настроек"'), "Mobile #pricelist must expose sibling sub-tab selector");

			Object.defineProperty(globalThis, "window", { value: makeWin(1440, "#pricelist"), configurable: true });
			const desktopShellHtml = renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: new QueryClient() },
					React.createElement(
						AppLogicProvider,
						{ value: { currentView: "settings", dashboard: { serviceCatalog: [] } } },
						React.createElement(SettingsWorkspaceShell, {
							activeStaffUser: { id: "u-owner", role: "owner", fullName: "Владелец" },
							settingsProps: {},
							logic: { setSettingsTab: NOOP },
							flags: {},
							organizationId: "11111111-1111-7111-8111-111111111111",
						}),
					),
				),
			);
			assert.ok(desktopShellHtml.includes("Настройки клиники"), "Desktop #pricelist must keep header for 99px parity");
			assert.ok(desktopShellHtml.includes('data-testid="settings-ai-setup-chip"'));
		} finally {
			Object.defineProperty(globalThis, "window", { value: prevWin, configurable: true });
			Object.defineProperty(globalThis, "document", { value: prevDoc, configurable: true });
		}
	});

	it("2. 018 SettingsAccessTab & ClinicSecurityPolicyCard drop duplicate hero, enforce border-0 override & high-contrast dark pills, and apply Round 2 copy", () => {
		assert.equal(resolveSettingsMobileHeaderTitle("team", "access", "Команда"), "Роли и права");

		const tabHtml = renderToStaticMarkup(React.createElement(SettingsAccessTab, { props: {} }));
		assert.equal(tabHtml.includes("Матрица прав доступа"), false);
		assert.equal(tabHtml.includes("Гибкая ролевая модель"), false);
		assert.ok(tabHtml.includes("Права по ролям"));
		assert.ok(tabHtml.includes("dente-pill-active"));
		assert.ok(tabHtml.includes("Полный доступ") || tabHtml.includes("Автономия врача"));
		assert.equal(tabHtml.includes("Суверенитет клиники"), false);
		assert.ok(tabHtml.includes("Врач ведёт карты и планы, администратор — запись и кассу, владелец — настройки."));
		assert.equal(tabHtml.includes("Сбалансированное разделение"), false);

		const expandedRolesHtml = renderToStaticMarkup(
			React.createElement(RoleSelectorSegmentedBar, {
				selectedRole: "owner",
				onSelectRole: NOOP,
				activeCategory: "all",
				onChangeCategory: NOOP,
				showAdvanced: true,
				onToggleAdvanced: NOOP,
			}),
		);
		assert.ok(expandedRolesHtml.includes("Полный доступ"));
		assert.equal(expandedRolesHtml.includes("Суверенитет клиники"), false);
		assert.ok(expandedRolesHtml.includes("bg-[var(--surface-l2)] border-0"));

		const cardHtml = renderToStaticMarkup(
			React.createElement(ClinicSecurityPolicyCard, {
				clinicTimezone: "Europe/Moscow",
				skipInitialFetch: true,
				initialSnapshot: {
					ok: true,
					policy: { autoLockMinutes: 15, sessionTtlHours: 12, maxConcurrentDevices: 5 },
					clinicMode: "small_clinic",
					hasOwnerRecoveryKey: false,
					ownerRecoveryKeyGeneratedAt: null,
					isOwner: true,
				},
			}),
		);

		assert.ok(cardHtml.includes("Срок действия входа"));
		assert.ok(cardHtml.includes("Как долго можно работать без повторного ввода пароля"));
		assert.ok(cardHtml.includes("Сеансов на сотрудника"));
		assert.ok(cardHtml.includes("Когда лимит превышен, самый старый вход закроется сам"));
		assert.ok(cardHtml.includes("Создать лист восстановления"));
		assert.ok(cardHtml.includes("Покажем один раз — распечатайте и уберите в сейф."));
		assert.ok(cardHtml.includes("Завершить другие сеансы входа"));
		assert.ok(cardHtml.includes("На этом устройстве вы останетесь в системе. Кассовые смены не закроются."));
		assert.ok(cardHtml.includes("Завершить другие сеансы"));
		assert.equal(cardHtml.includes("Время до повторного входа"), false);
		assert.equal(cardHtml.includes("Выйти на остальных устройствах"), false);
		assert.equal(cardHtml.includes("Закроет смены"), false);
		assert.equal(cardHtml.includes("Выпустить лист (12 слов)"), false);
		assert.equal(cardHtml.includes("Показываются один раз"), false);
		assert.equal(cardHtml.includes("border border-[var(--line)] bg-[var(--paper-soft)]/45"), false, "Inner parameter and recovery wrappers must not add nested borders");
		assert.equal(cardHtml.includes("border border-[var(--line)] bg-[var(--surface-l2)]"), false, "No segmented track may reintroduce a nested outer border");
		assert.equal(
			(cardHtml.match(/border-0 bg-\[var\(--surface-l2\)\]/g) ?? []).length,
			3,
			"All 3 segmented tracks must explicitly drop nested outer border (border-0 bg-[var(--surface-l2)])",
		);

		// Verify segmented-controls.css (@layer overrides) honors Tailwind border-0
		const segAst = postcss.parse(SEGMENTED_CSS);
		let foundBorderZeroRule = false;
		segAst.walkRules((rule) => {
			if (!rule.selector.includes(".dente-segmented-bar.border-0")) return;
			rule.walkDecls("border-width", (d) => {
				if (d.value.trim() === "0") foundBorderZeroRule = true;
			});
		});
		assert.equal(foundBorderZeroRule, true, "segmented-controls.css must allow .dente-segmented-bar.border-0 to clear outer border");

		// Verify sliding segmented pill has border: 0 and real dark luminance lift (no dead var(--elev, ...) fallback)
		const motionAst = postcss.parse(MOTION_CSS);
		let motionPillCount = 0;
		let darkPillUsesColorMix = false;
		let darkFallbackUsesColorMix = false;
		motionAst.walkRules((rule) => {
			if (rule.selector.includes(".dente-segmented-pill")) {
				const borders: string[] = [];
				rule.walkDecls("border", (d) => borders.push(d.value.trim()));
				if (borders.length > 0) {
					motionPillCount += 1;
					assert.ok(borders.every((v) => v === "0" || v === "none"), `Expected border: 0 on .dente-segmented-pill, got ${borders.join(",")}`);
				}
				if (rule.selector.includes('[data-theme="dark"]')) {
					rule.walkDecls("background", (d) => {
						if (d.value.trim().startsWith("color-mix(in srgb, var(--ink) 22%, var(--elev))")) {
							darkPillUsesColorMix = true;
						}
					});
				}
			}
			if (rule.selector.includes(".dente-segmented-tab--active-surface") && rule.selector.includes('[data-theme="dark"]')) {
				rule.walkDecls("background", (d) => {
					if (d.value.trim().startsWith("color-mix(in srgb, var(--ink) 22%, var(--elev))")) {
						darkFallbackUsesColorMix = true;
					}
				});
			}
		});
		assert.equal(motionPillCount, 2, "Both light and dark .dente-segmented-pill rules must set border: 0");
		assert.equal(darkPillUsesColorMix, true, "Dark .dente-segmented-pill must lift background above track");
		assert.equal(darkFallbackUsesColorMix, true, "Dark mobile grid active tab surface must lift background above track");

		const darkroomAst = postcss.parse(DARKROOM_CSS);
		let darkroomBorder = "";
		darkroomAst.walkRules((rule) => {
			if (rule.selector.includes(".dente-segmented-pill")) {
				rule.walkDecls("border", (d) => {
					darkroomBorder = d.value.trim();
				});
			}
		});
		assert.equal(darkroomBorder, "0");
	});

	it("3. 016 SettingsStaffTab fixes SNILS height match (36px), mobile payroll button (44px), empty phone CTA, PIN-коды nowrap, and copy", () => {
		const tabHtml = renderToStaticMarkup(React.createElement(SettingsStaffTab, { props: {} }));
		assert.ok(tabHtml.includes('<span class="whitespace-nowrap">PIN-коды</span>'));

		const authorityHtml = renderToStaticMarkup(React.createElement(StaffAuthorityPanel, {}));
		assert.ok(authorityHtml.includes("Подпись медкарты, доступ к кассе и чекам, перенос базы данных."));
		assert.equal(authorityHtml.includes("Простые и понятные полномочия"), false);

		const listHtml = renderToStaticMarkup(
			React.createElement(StaffActiveList, {
				staff: [SAMPLE_OWNER],
				clinicDataLoaded: true,
				onOpenPayroll: NOOP,
				onOpenProfile: NOOP,
				onUpdatePhone: ASYNC_NOOP,
				onUpdateCredential: ASYNC_NOOP,
				loading: false,
			}),
		);
		const payrollBtnChunk = listHtml.match(/<button\b[^>]*btn-staff-open-payroll[^>]*>/)?.[0] ?? "";
		const payrollClassAttr = /class="([^"]*)"/.exec(payrollBtnChunk)?.[1] ?? "";
		assert.ok(payrollBtnChunk.includes('data-size="sm"'), "Payroll button must render canonical DenteButton data-size=sm");
		assert.ok(payrollClassAttr.includes("max-md:min-h-[44px]"), "StaffActiveList must keep max-md:min-h-[44px]");
		assert.ok(payrollBtnChunk.includes("max-md:h-11"), "Mobile payroll button must enforce h-11 (44px)");

		// After Batch599/615, DenteButton sizing lives in @layer components inside uiPrimitives.css
		const uiPrimitivesAst = postcss.parse(UI_PRIMITIVES_CSS);
		let foundMobileSm44 = false;
		uiPrimitivesAst.walkAtRules("media", (mediaRule) => {
			if (!mediaRule.params.includes("767.98px")) return;
			mediaRule.walkRules((rule) => {
				if (rule.selector.trim() !== ':where(.dente-ui-btn[data-size="sm"])') return;
				const decls = new Map<string, string>();
				rule.walkDecls((d) => decls.set(d.prop, d.value.trim()));
				if (decls.get("min-height") === "44px" && decls.get("height") === "2.75rem") {
					foundMobileSm44 = true;
				}
			});
		});
		assert.equal(foundMobileSm44, true, "uiPrimitives.css must enforce min-height: 44px on mobile DenteButton size=sm");

		const formHtmlRu = renderToStaticMarkup(React.createElement(StaffAddForm, {}));
		assert.ok(formHtmlRu.includes("grid grid-cols-1 md:grid-cols-2 gap-2.5"), "StaffAddForm must use 2-col desktop grid so Primary CTA stays above 900px fold");
		assert.ok(formHtmlRu.includes("Почта для входа"));
		assert.ok(formHtmlRu.includes("Найти дубликаты"));
		assert.equal(formHtmlRu.includes("Email (логин)"), false);
		assert.equal(formHtmlRu.includes("Проверить на совпадения"), false);
		assert.equal(formHtmlRu.includes("С кодом страны"), false);
		assert.equal(formHtmlRu.includes("Иванов Иван Иванович"), false);
		assert.equal(formHtmlRu.includes("Петрова Анна Сергеевна"), false, "No phantom person name placeholder");
		assert.ok(formHtmlRu.includes("Фамилия Имя Отчество"));
		assert.ok(formHtmlRu.includes("+7 999 123-45-67") || formHtmlRu.includes("+7 (999) 123-45-67"));

		// Verify non-RU country (DE) never leaks hardcoded +7 in phone placeholder
		const deStore = createI18nStore({
			countryCode: "DE",
			staffUiLocale: "de-DE",
			clinicDefaultLocale: "de-DE",
		});
		const formHtmlDe = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: deStore, syncDocumentDir: false },
				React.createElement(StaffAddForm, {}),
			),
		);
		assert.ok(formHtmlDe.includes("+49"));
		assert.equal(formHtmlDe.includes("+7"), false, "Non-RU locale must NOT display hardcoded +7 phone placeholder");

		const credHtmlDe = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: deStore, syncDocumentDir: false },
				React.createElement(StaffMemberCredentialsForm, {
					mode: "phone",
					draftValue: "",
					onChangeDraft: NOOP,
					onSubmit: NOOP,
					onCancel: NOOP,
					loading: false,
				}),
			),
		);
		assert.ok(credHtmlDe.includes("+49"));
		assert.equal(credHtmlDe.includes("+7"), false);

		const reqHtmlDe = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: deStore, syncDocumentDir: false },
				React.createElement(StaffProfileRequisitesSection, {
					fullName: "",
					setFullName: NOOP,
					phone: "",
					setPhone: NOOP,
					email: "",
					setEmail: NOOP,
					snils: "",
					setSnils: NOOP,
					inn: "",
					setInn: NOOP,
					medicalBookNumber: "",
					setMedicalBookNumber: NOOP,
					medicalBookCheckupDate: "",
					setMedicalBookCheckupDate: NOOP,
					minzdravAccreditationDate: "",
					setMinzdravAccreditationDate: NOOP,
					clinicalNotes: "",
					setClinicalNotes: NOOP,
					managementNotes: "",
					setManagementNotes: NOOP,
					canSeeManagementNotes: false,
					snilsValidation: null,
					innValidation: null,
					medicalBookValidation: null,
					accreditationValidation: null,
					activeTabMobile: "requisites",
				}),
			),
		);
		assert.ok(reqHtmlDe.includes("+49"));
		assert.equal(reqHtmlDe.includes("С кодом страны"), false);

		// SNILS input form: 36px height parity with DenteInput (no size="sm" 32px), clean copy, no green checkmark
		const snilsHtml = renderToStaticMarkup(
			React.createElement(DoctorSnilsInputForm, {
				snils: "",
				setSnils: NOOP,
				isValidating: false,
				onValidate: NOOP,
			}),
		);
		assert.ok(snilsHtml.includes("СНИЛС врача"));
		assert.ok(snilsHtml.includes("Нужен только для выгрузки в ЕГИСЗ"));
		assert.equal(snilsHtml.includes("Необязательно — нужен только для выгрузки в реестр"), false);
		assert.equal(snilsHtml.includes("ФРМР"), false);
		assert.equal(snilsHtml.includes("Опционально"), false);
		assert.equal(snilsHtml.includes("lucide-circle-check"), false, "Empty SNILS button must not show green checkmark");
		const snilsBtnChunk = snilsHtml.match(/<button\b[^>]*doctor-snils-validate-btn[^>]*>/)?.[0] ?? "";
		assert.ok(snilsBtnChunk.includes("h-9 min-h-[36px]"), "SNILS validate button must match 36px desktop input height");
		assert.equal(snilsBtnChunk.includes("min-h-[32px]"), false, "Must not use 32px size='sm' next to 36px input");

		const snilsCardHtml = renderToStaticMarkup(
			React.createElement(DoctorSnilsValidationCard, { initialSnils: "" }),
		);
		const snilsCardOuterTag = snilsCardHtml.match(/^<div\b[^>]*>/)?.[0] ?? "";
		assert.equal(snilsCardOuterTag.includes("border border-[var(--line)]"), false, "SNILS card wrapper uses tonal fill instead of nested border");

		// Existing member card: capitalized "Телефон не указан", User icon, "Указать телефон" when empty vs "Телефон" when set
		const cardHtml = renderToStaticMarkup(
			React.createElement(StaffMemberCard, {
				member: SAMPLE_OWNER,
				onOpenProfile: NOOP,
				onUpdatePhone: ASYNC_NOOP,
				onUpdateCredential: ASYNC_NOOP,
				loading: false,
			}),
		);
		assert.ok(cardHtml.includes("Телефон не указан"));
		assert.equal(cardHtml.includes("телефон не указан"), false);

		const actionsNoPhoneHtml = renderToStaticMarkup(
			React.createElement(StaffMemberCardActions, {
				member: SAMPLE_OWNER,
				onOpenProfile: NOOP,
				onStartEdit: NOOP,
			}),
		);
		assert.ok(actionsNoPhoneHtml.includes("lucide-user"));
		assert.equal(actionsNoPhoneHtml.includes("lucide-user-plus"), false, "Existing member card button must not use user-plus icon");
		assert.ok(actionsNoPhoneHtml.includes("Указать телефон"));

		const actionsWithPhoneHtml = renderToStaticMarkup(
			React.createElement(StaffMemberCardActions, {
				member: { ...SAMPLE_OWNER, phone: "+7 999 000-11-22" },
				onOpenProfile: NOOP,
				onStartEdit: NOOP,
			}),
		);
		assert.ok(actionsWithPhoneHtml.includes(">Телефон<"));
		assert.equal(actionsWithPhoneHtml.includes("Указать телефон"), false);
	});

	it("4. 015 clinic tab rename, catalog copy, mobileLabel, and localization subtitle align with waveC_r5", () => {
		assert.equal(SETTINGS_SECTION_SUBTABS.clinic[0]?.label, "Основные и профиль");
		assert.equal(CLINIC_PROFILE_ARCHETYPES.solo_doctor.subtitle, "1–3 кресла · один врач");
		assert.equal(CLINIC_PROFILE_ARCHETYPES.solo_doctor.chairsRangeLabel, "1–3 кресла · один врач");
		assert.equal(CLINIC_PROFILE_ARCHETYPES.solo_doctor.mobileLabel, "Личная практика");
		assert.equal(CLINIC_PROFILE_FLEXIBILITY_NOTE.includes("Пресет"), false);
		assert.ok(CLINIC_PROFILE_FLEXIBILITY_NOTE.includes("Профиль задаёт только стартовые настройки."));
		assert.equal(
			ruRuSettings.clinicRegionCardSubtitle,
			"Влияет на валюту счетов, формат времени и язык бланков",
		);

		const sovereignDump = JSON.stringify(SOVEREIGN_PRESETS);
		const barDump = JSON.stringify(SCALE_PRESETS);
		assert.ok(sovereignDump.includes("с шагом от 5 минут"));
		assert.equal(sovereignDump.includes("с гибким шагом"), false);
		assert.equal(sovereignDump.includes("наряд-заказы"), false);
		assert.equal(barDump.includes("наряд-заказы"), false);
		assert.ok(barDump.includes("Лабораторные заказы и сроки"));

		const prevMode = useSettingsStore.getState().clinicMode;
		try {
			useSettingsStore.getState().setClinicMode("one_chair");
			const oneChairHtml = renderToStaticMarkup(React.createElement(SovereignScalePresetsCard));
			assert.ok(oneChairHtml.includes("(настроено вручную)"));
			assert.ok(oneChairHtml.includes("чтобы переключить стартовый набор"));
			assert.equal(oneChairHtml.includes("(нестандартный)"), false);
			assert.equal(oneChairHtml.includes("переключить шаблон"), false);
		} finally {
			useSettingsStore.getState().setClinicMode(prevMode);
		}

		const step1Html = renderToStaticMarkup(
			React.createElement(ClinicLaunchStep1Profile, {
				scaleMode: "solo_doctor",
				onChangeScaleMode: NOOP,
				profile: {
					name: "",
					inn: "",
					phone: "",
					address: "",
					timezone: "Europe/Moscow",
				},
				onChangeProfile: NOOP,
				selectedSpecialties: [],
				onToggleSpecialty: NOOP,
				onLookupByInn: NOOP,
				isLookupLoading: false,
				lookupError: null,
				lookupResponse: null,
				onApplyLookupSuggestion: NOOP,
			}),
		);
		assert.ok(step1Html.includes("1–3 кресла"));
		assert.equal(step1Html.includes("1–2 кресла"), false);
	});
});
