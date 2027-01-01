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
import { SettingsAccessTab } from "../components/settings/SettingsAccessTab.js";
import { ClinicSecurityPolicyCard } from "../components/settings/access/ClinicSecurityPolicyCard.js";
import { PricesCatalogTable } from "../components/settings/pricesTab/PricesCatalogTable.js";
import { DoctorSnilsInputForm } from "../components/settings/snils/DoctorSnilsInputForm.js";
import { DoctorSnilsValidationCard } from "../components/settings/snils/DoctorSnilsValidationCard.js";
import { StaffAddForm } from "../components/settings/staff/StaffAddForm.js";
import { StaffMemberCard } from "../components/settings/staff/StaffMemberCard.js";
import { StaffMemberCardActions } from "../components/settings/staff/StaffMemberCardActions.js";
import { StaffMemberCredentialsForm } from "../components/settings/staff/StaffMemberCredentialsForm.js";
import { StaffProfileRequisitesSection } from "../components/settings/StaffProfileRequisitesSection.js";
import { SettingsStaffTab, type StaffListMember } from "../components/settings/SettingsStaffTab.js";
import { ClinicLaunchStep1Profile } from "../features/settings-onboarding/onboarding/ClinicLaunchStep1Profile.js";
import { ClinicLocaleProvider, createI18nStore } from "../i18n/index.js";
import {
	CLINIC_PROFILE_ARCHETYPES,
	CLINIC_PROFILE_FLEXIBILITY_NOTE,
} from "../lib/clinicProfileCatalog.js";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MOTION_CSS = readFileSync(path.join(WEB_SRC, "styles/layers/02-motion.css"), "utf8");
const DARKROOM_CSS = readFileSync(
	path.join(WEB_SRC, "styles/imagingStyles/viewer/viewerDarkHygiene.css"),
	"utf8",
);
const PRICES_MOBILE_CSS = readFileSync(
	path.join(WEB_SRC, "components/settings/pricesTab/styles/catalogStyles/pricesMobileCatalog.css"),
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

describe("Batch552 — waveC_r4 UI Polish for 015/016/017/018 (6G)", () => {
	it("1. 017 PricesCatalogTable empty state is mobile-safe at 390px without whitespace-nowrap clipping traps", () => {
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
		assert.ok(html.includes("Загрузить базовый прайс (34)"));
		assert.ok(html.includes("Загрузите готовый список из 34 услуг с ценами"));
		assert.equal(html.includes("Заполнить базовый прейскурант"), false);
		assert.equal(html.includes("whitespace-nowrap"), false, "Empty state buttons must wrap cleanly on 390px");
		assert.ok(html.includes("flex-col sm:flex-row"), "Secondary action buttons must stack vertically on mobile");
		assert.ok(html.includes("max-md:min-h-[44px]"), "Mobile touch targets must be >=44px");
		assert.ok(html.includes("whitespace-normal"), "Primary CTA must allow multiline wrapping at 390px");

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
	});

	it("2. 018 SettingsAccessTab & ClinicSecurityPolicyCard drop duplicate hero and flatten 4-level borders", () => {
		const tabHtml = renderToStaticMarkup(React.createElement(SettingsAccessTab, { props: {} }));
		assert.equal(tabHtml.includes("Матрица прав доступа к модулям DENTE"), false);
		assert.equal(tabHtml.includes("Гибкая ролевая модель"), false);
		assert.ok(tabHtml.includes("Матрица прав доступа"));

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

		assert.ok(cardHtml.includes("Время до повторного входа"));
		assert.ok(cardHtml.includes("При превышении лимита самый старый вход завершится сам"));
		assert.ok(cardHtml.includes("Создать лист восстановления"));
		assert.ok(cardHtml.includes("Покажем один раз — распечатайте и уберите в сейф."));
		assert.ok(cardHtml.includes("Выйти на остальных устройствах"));
		assert.ok(cardHtml.includes("кассовые смены не закроются"));
		assert.ok(cardHtml.includes("Завершить сеансы"));
		assert.equal(cardHtml.includes("Закроет смены"), false);
		assert.equal(cardHtml.includes("Выпустить лист (12 слов)"), false);
		assert.equal(cardHtml.includes("Показываются один раз"), false);
		assert.equal(cardHtml.includes("Срок жизни входа"), false);
		assert.equal(cardHtml.includes("border border-[var(--line)] bg-[var(--paper-soft)]/45"), false, "Inner parameter and recovery wrappers must not add nested borders");
		assert.equal(cardHtml.includes("border border-[var(--line)] bg-[var(--surface-l2)]"), false, "No segmented track may reintroduce a nested outer border");
		assert.equal(
			(cardHtml.match(/border-0 bg-\[var\(--surface-l2\)\]/g) ?? []).length,
			3,
			"All 3 segmented tracks must explicitly drop nested outer border (border-0 bg-[var(--surface-l2)])",
		);

		// Verify sliding segmented pill has border: 0 in both 02-motion.css and Darkroom CSS
		const motionAst = postcss.parse(MOTION_CSS);
		let motionPillCount = 0;
		motionAst.walkRules((rule) => {
			if (!rule.selector.includes(".dente-segmented-pill")) return;
			const borders: string[] = [];
			rule.walkDecls("border", (d) => borders.push(d.value.trim()));
			if (borders.length > 0) {
				motionPillCount += 1;
				assert.ok(borders.every((v) => v === "0" || v === "none"), `Expected border: 0 on .dente-segmented-pill, got ${borders.join(",")}`);
			}
		});
		assert.equal(motionPillCount, 2, "Both light and dark .dente-segmented-pill rules must set border: 0");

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

	it("3. 016 SettingsStaffTab uses compact 2-col form, clean SNILS widget, User icon, capitalized copy, and locale phone sample", () => {
		const tabHtml = renderToStaticMarkup(React.createElement(SettingsStaffTab, { props: {} }));
		assert.ok(tabHtml.includes("Задайте PIN-коды для быстрого входа с общего планшета."));

		const formHtmlRu = renderToStaticMarkup(React.createElement(StaffAddForm, {}));
		assert.ok(formHtmlRu.includes("grid grid-cols-1 md:grid-cols-2 gap-2.5"), "StaffAddForm must use 2-col desktop grid so Primary CTA stays above 900px fold");
		assert.ok(formHtmlRu.includes("Email для входа"));
		assert.ok(formHtmlRu.includes("Найти дубликаты"));
		assert.equal(formHtmlRu.includes("Email (логин)"), false);
		assert.equal(formHtmlRu.includes("Проверить на совпадения"), false);
		assert.equal(formHtmlRu.includes("С кодом страны"), false);
		assert.equal(formHtmlRu.includes("Иванов Иван Иванович"), false);
		assert.ok(formHtmlRu.includes("Петрова Анна Сергеевна"));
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

		// SNILS input form: no ФРМР, no Опционально, no green checkmark on empty field
		const snilsHtml = renderToStaticMarkup(
			React.createElement(DoctorSnilsInputForm, {
				snils: "",
				setSnils: NOOP,
				isValidating: false,
				onValidate: NOOP,
			}),
		);
		assert.ok(snilsHtml.includes("СНИЛС врача"));
		assert.ok(snilsHtml.includes("Необязательно — нужен только для выгрузки в реестр"));
		assert.equal(snilsHtml.includes("ФРМР"), false);
		assert.equal(snilsHtml.includes("Опционально"), false);
		assert.equal(snilsHtml.includes("lucide-circle-check"), false, "Empty SNILS button must not show green checkmark");

		const snilsCardHtml = renderToStaticMarkup(
			React.createElement(DoctorSnilsValidationCard, { initialSnils: "" }),
		);
		const snilsCardOuterTag = snilsCardHtml.match(/^<div\b[^>]*>/)?.[0] ?? "";
		assert.equal(snilsCardOuterTag.includes("border border-[var(--line)]"), false, "SNILS card wrapper uses tonal fill instead of nested border");

		// Existing member card: capitalized "Телефон не указан", User icon instead of UserPlus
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

		const actionsHtml = renderToStaticMarkup(
			React.createElement(StaffMemberCardActions, {
				member: SAMPLE_OWNER,
				onOpenProfile: NOOP,
				onStartEdit: NOOP,
			}),
		);
		assert.ok(actionsHtml.includes("lucide-user"));
		assert.equal(actionsHtml.includes("lucide-user-plus"), false, "Existing member card button must not use user-plus icon");
	});

	it("4. 015 clinicProfileCatalog & ClinicLaunchStep1Profile align to 08U (1–3 кресла, Профиль)", () => {
		assert.equal(CLINIC_PROFILE_ARCHETYPES.solo_doctor.subtitle, "1–3 кресла · один врач");
		assert.equal(CLINIC_PROFILE_ARCHETYPES.solo_doctor.chairsRangeLabel, "1–3 кресла · один врач");
		assert.equal(CLINIC_PROFILE_FLEXIBILITY_NOTE.includes("Пресет"), false);
		assert.ok(CLINIC_PROFILE_FLEXIBILITY_NOTE.includes("Профиль задаёт только стартовые настройки."));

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
