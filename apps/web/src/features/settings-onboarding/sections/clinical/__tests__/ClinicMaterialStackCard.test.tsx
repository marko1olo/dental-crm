import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	CLINIC_MATERIAL_STACK_SETTING_KEY,
	SETTINGS_BY_KEY,
	clinicMaterialStackSchema,
} from "@dental/shared/settings";
import {
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../../../../lib/safeLocalStorage.js";
import {
	SettingsApiError,
	fetchResolvedSettingsMapApi,
	saveSettingsBatchItemsApi,
} from "../../../../../services/settingsApi.js";
import {
	findButtonTags,
	hasDisabledAttrOnTag,
	hasDisabledButtonAttr,
} from "../../../../../tests/helpers/htmlButtonAssertions.js";
import { ClinicLaunchStep3TeamAndLaunch } from "../../../onboarding/ClinicLaunchStep3TeamAndLaunch.js";
import { SettingsRegistryFieldList } from "../../../shell/SettingsRegistryFieldList.js";
import { resolveSubTabForSetting } from "../../../shell/types.js";
import { ClinicMaterialStackCard } from "../ClinicMaterialStackCard.js";
import { ClinicMaterialStackFields } from "../ClinicMaterialStackFields.js";
import {
	EMPTY_MATERIAL_STACK_DRAFT,
	EXTRA_MATERIAL_FIELDS,
	IMPLANT_TIER_FIELDS,
	buildClinicMaterialStackPayload,
	canWriteClinicMaterialStack,
	countFilledExtraMaterialFields,
	draftFromClinicMaterialStack,
	hasAnyMaterialStackDraftValue,
	validateMaterialStackDraft,
} from "../clinicMaterialStackForm.js";

const ORIGINAL_FETCH = globalThis.fetch;
const BANNED_BRANDS_RE =
	/\b(?:straumann|nobel|osstem|dentium|e\.?max|filtek|bio-?oss|vicryl|ultracaine|ubistesin|prolene|air\s*flow)\b/i;

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
	resetInMemoryAuthTokens();
});

function renderWithQuery(node: React.ReactElement): string {
	const qc = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	return renderToStaticMarkup(
		React.createElement(QueryClientProvider, { client: qc }, node),
	);
}

describe("ClinicMaterialStackCard & ClinicLaunchWizard optional stack (6G)", () => {
	it("1. Form helpers round-trip empty {}, trim fields, preserve catalogSkuIds, and catch corrupt/oversized input", () => {
		assert.deepEqual(buildClinicMaterialStackPayload(EMPTY_MATERIAL_STACK_DRAFT), {});
		assert.equal(hasAnyMaterialStackDraftValue(EMPTY_MATERIAL_STACK_DRAFT), false);
		assert.equal(
			clinicMaterialStackSchema.safeParse(buildClinicMaterialStackPayload(EMPTY_MATERIAL_STACK_DRAFT)).success,
			true,
		);

		const filled = {
			...EMPTY_MATERIAL_STACK_DRAFT,
			implantEconomy: "  Базовая титановая серия  ",
			implantPremium: "Гидрофильная система",
			sutures: "Монофиламент 4-0",
			customNotes: "  Заказ по средам  ",
		};
		const payload = buildClinicMaterialStackPayload(filled, ["sku-1", " sku-2 ", "sku-1", ""]);
		assert.deepEqual(payload, {
			implants: {
				economy: "Базовая титановая серия",
				premium: "Гидрофильная система",
				catalogSkuIds: ["sku-1", "sku-2"],
			},
			sutures: "Монофиламент 4-0",
			customNotes: "Заказ по средам",
		});
		assert.equal(clinicMaterialStackSchema.safeParse(payload).success, true);
		assert.equal(countFilledExtraMaterialFields(filled), 2);
		assert.equal(hasAnyMaterialStackDraftValue(filled), true);

		const hydrated = draftFromClinicMaterialStack(payload);
		assert.equal(hydrated.wasCorrupt, false);
		assert.equal(hydrated.draft.implantEconomy, "Базовая титановая серия");
		assert.deepEqual(hydrated.catalogSkuIds, ["sku-1", "sku-2"]);

		const emptyHydrated = draftFromClinicMaterialStack(null);
		assert.equal(emptyHydrated.wasCorrupt, false);
		assert.deepEqual(emptyHydrated.draft, EMPTY_MATERIAL_STACK_DRAFT);

		const corrupt = draftFromClinicMaterialStack({ badField: 123 });
		assert.equal(corrupt.wasCorrupt, true);
		assert.deepEqual(corrupt.draft, EMPTY_MATERIAL_STACK_DRAFT);

		const tooLong = validateMaterialStackDraft({
			...EMPTY_MATERIAL_STACK_DRAFT,
			implantOptimum: "x".repeat(121),
			customNotes: "y".repeat(201),
		});
		assert.ok(tooLong.implantOptimum);
		assert.ok(tooLong.customNotes);
		assert.equal(tooLong.sutures, undefined);
	});

	it("2. Neutral labels and placeholders contain zero commercial brands or forbidden slang", () => {
		for (const field of [...IMPLANT_TIER_FIELDS, ...EXTRA_MATERIAL_FIELDS]) {
			assert.equal(
				BANNED_BRANDS_RE.test(field.label),
				false,
				`Label must not contain commercial brand: ${field.label}`,
			);
			assert.equal(
				BANNED_BRANDS_RE.test(field.placeholder),
				false,
				`Placeholder must not contain commercial brand: ${field.placeholder}`,
			);
			assert.ok(
				field.placeholder.length <= 38,
				`Placeholder too long for 390px mobile (${field.placeholder.length}): ${field.placeholder}`,
			);
		}
		assert.equal(
			EXTRA_MATERIAL_FIELDS.find((f) => f.key === "hygieneMethod")?.fullWidth,
			true,
			"hygieneMethod must span full width in 2-col grid to avoid orphan gap",
		);

		const expandedHtml = renderToStaticMarkup(
			React.createElement(ClinicMaterialStackFields, {
				draft: {
					...EMPTY_MATERIAL_STACK_DRAFT,
					sutures: "Монофиламент 5-0",
				},
				onChangeField: () => {},
			}),
		);
		assert.ok(expandedHtml.includes('data-testid="material-stack-extra-grid"'));
		assert.ok(expandedHtml.includes("Заполнено: 1"));
		assert.ok(expandedHtml.includes("Заметки по материалам для ассистента"));
		assert.equal(BANNED_BRANDS_RE.test(expandedHtml), false);
		assert.equal(/804н|043\/у|54-ФЗ|1\s*клик/i.test(expandedHtml), false);
	});

	it("3. Owner card renders unlocked Save button (never disabled), branch badge, and zero brands", () => {
		const html = renderWithQuery(
			React.createElement(ClinicMaterialStackCard, {
				organizationId: "11111111-1111-4111-8111-111111111111",
				scopeType: "branch",
				branchId: "22222222-2222-4222-8222-222222222222",
				branchName: "Центр",
				userRole: "owner",
				initialValue: {},
				initialEffectiveScope: "org",
				skipInitialFetch: true,
			}),
		);

		assert.ok(html.includes('data-testid="clinic-material-stack-card"'));
		assert.ok(html.includes(`data-setting-key="${CLINIC_MATERIAL_STACK_SETTING_KEY}"`));
		assert.ok(html.includes("Из настроек клиники"));
		assert.ok(html.includes("Сохранить материалы"));
		assert.equal(html.includes("Сохранить стек"), false);
		assert.ok(html.includes("Помогут ассистенту точнее составлять планы лечения. Все поля необязательные."));
		assert.equal(html.includes('data-testid="clinic-material-stack-readonly-notice"'), false);
		assert.equal(BANNED_BRANDS_RE.test(html), false);

		const saveTag =
			findButtonTags(html).find((tag) =>
				tag.includes('data-testid="clinic-material-stack-save-btn"'),
			) ?? "";
		assert.ok(saveTag.length > 0);
		assert.equal(
			hasDisabledAttrOnTag(saveTag),
			false,
			"Save button must never be disabled on empty form (Mandate 8e)",
		);
		assert.equal(hasDisabledButtonAttr(html), false);
	});

	it("4. RBAC matches backend settings.write || system.it_admin and renders read-only for doctor", () => {
		for (const allowed of ["owner", "director", "admin", "system_admin", "head_doctor"]) {
			assert.equal(canWriteClinicMaterialStack(allowed), true, `${allowed} should be allowed`);
		}
		for (const denied of ["doctor", "senior_nurse", "registrar", "assistant", "manager", "accountant", "curator", null, undefined]) {
			assert.equal(canWriteClinicMaterialStack(denied), false, `${String(denied)} should be read-only`);
		}

		const doctorHtml = renderWithQuery(
			React.createElement(ClinicMaterialStackCard, {
				organizationId: "11111111-1111-4111-8111-111111111111",
				userRole: "doctor",
				initialValue: { implants: { optimum: "Коническое соединение" } },
				skipInitialFetch: true,
			}),
		);
		assert.ok(doctorHtml.includes('data-testid="clinic-material-stack-readonly-notice"'));
		assert.ok(doctorHtml.includes("Изменять материалы клиники могут руководитель или главврач."));
		assert.equal(doctorHtml.includes('data-testid="clinic-material-stack-save-btn"'), false);
	});

	it("5. SettingsRegistryFieldList omits duplicate raw object editor and search routes to procedure-boms", () => {
		const def = SETTINGS_BY_KEY.get(CLINIC_MATERIAL_STACK_SETTING_KEY);
		assert.ok(def, "Setting definition must exist in SETTINGS_REGISTRY");
		assert.equal(resolveSubTabForSetting(def), "procedure-boms");

		const listHtml = renderWithQuery(
			React.createElement(SettingsRegistryFieldList, {
				sectionId: "clinical",
				visibility: { role: "owner", clinicMode: "small_clinic", isSoloDoctor: false },
				scopeType: "org",
				highlightedKey: null,
				getEffectiveEntry: (key) => ({
					key,
					value: {},
					effectiveScope: "default",
					effectiveScopeId: null,
					valueVersion: 0,
					updatedAt: null,
				}),
				onChangeValue: () => {},
				onResetToInherited: () => {},
			}),
		);
		assert.equal(
			listHtml.includes(`data-setting-key="${CLINIC_MATERIAL_STACK_SETTING_KEY}"`),
			false,
			"SettingsRegistryFieldList must not render a duplicate raw object editor",
		);
	});

	it("6. ClinicLaunchStep3TeamAndLaunch renders collapsed optional material stack with zero disabled buttons", () => {
		const collapsedHtml = renderToStaticMarkup(
			React.createElement(ClinicLaunchStep3TeamAndLaunch, {
				scaleMode: "solo_doctor",
				chairs: [{ id: "c1", name: "Кабинет 1", roomNumber: "1" }],
				onAddChair: () => {},
				onRenameChair: () => {},
				onRemoveChair: () => {},
				staff: [],
				onAddStaffMember: () => {},
				onRemoveStaffMember: () => {},
				detectedHardware: [],
				submitError: null,
				onRetrySubmit: () => {},
				materialStackDraft: EMPTY_MATERIAL_STACK_DRAFT,
				onChangeMaterialStackField: () => {},
				onResetMaterialStackDraft: () => {},
			}),
		);
		assert.ok(collapsedHtml.includes('data-testid="clinic-launch-material-stack-card"'));
		assert.ok(collapsedHtml.includes("Все поля необязательные: к ним легко вернуться в разделе «Настройки → Медкарта и прайс-лист»."));
		assert.ok(collapsedHtml.includes("Сотрудники не обязательны — можно работать в одиночку."));
		assert.ok(collapsedHtml.includes("Включён режим для одного врача: ассистенты и администраторы не нужны."));
		assert.equal(collapsedHtml.includes("По желанию"), false);
		assert.equal(collapsedHtml.includes("Техкарты"), false);
		assert.ok(collapsedHtml.includes("Настроить"));
		assert.equal(collapsedHtml.includes('data-testid="clinic-launch-material-stack-form"'), false);
		assert.equal(hasDisabledButtonAttr(collapsedHtml), false);

		const expandedHtml = renderToStaticMarkup(
			React.createElement(ClinicLaunchStep3TeamAndLaunch, {
				scaleMode: "solo_doctor",
				chairs: [{ id: "c1", name: "Кабинет 1", roomNumber: "1" }],
				onAddChair: () => {},
				onRenameChair: () => {},
				onRemoveChair: () => {},
				staff: [],
				onAddStaffMember: () => {},
				onRemoveStaffMember: () => {},
				detectedHardware: [],
				submitError: null,
				onRetrySubmit: () => {},
				materialStackDraft: {
					...EMPTY_MATERIAL_STACK_DRAFT,
					implantOptimum: "Коническое соединение",
				},
				onChangeMaterialStackField: () => {},
				onResetMaterialStackDraft: () => {},
				onRunInitialClinicSetup: () => {},
			}),
		);
		assert.ok(expandedHtml.includes('data-testid="clinic-launch-material-stack-form"'));
		assert.ok(expandedHtml.includes("Заполнить позже"));
		assert.equal(expandedHtml.includes("Пропустить"), false);
		assert.ok(expandedHtml.includes("Первый вход и пароль администратора"));
		assert.ok(expandedHtml.includes("Нужен только при первом запуске пустой клиники."));
		assert.equal(BANNED_BRANDS_RE.test(expandedHtml), false);
		assert.equal(hasDisabledButtonAttr(expandedHtml), false);
	});

	it("7. Transport round-trip via settingsApi sends PUT/GET with Idempotency-Key and surfaces 403/500 cleanly", async () => {
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-owner-jwt");
		const captured: Array<{ method: string; url: string; idem: string | null; body: unknown }> = [];

		globalThis.fetch = (async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			const hdrs = new Headers(init?.headers);
			const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
			captured.push({ method, url, idem: hdrs.get("Idempotency-Key"), body });
			if (method === "GET") {
				return new Response(
					JSON.stringify({
						ok: true,
						resolved: {
							[CLINIC_MATERIAL_STACK_SETTING_KEY]: {
								key: CLINIC_MATERIAL_STACK_SETTING_KEY,
								value: { implants: { optimum: "Титан-Конус" } },
								effectiveScope: "branch",
								effectiveScopeId: "22222222-2222-4222-8222-222222222222",
								valueVersion: 1,
								updatedAt: null,
							},
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({ ok: true, batchId: "b1", updatedCount: 1, updatedKeys: [CLINIC_MATERIAL_STACK_SETTING_KEY] }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const resolved = await fetchResolvedSettingsMapApi(
			[CLINIC_MATERIAL_STACK_SETTING_KEY],
			"22222222-2222-4222-8222-222222222222",
		);
		assert.ok(resolved[CLINIC_MATERIAL_STACK_SETTING_KEY]);
		await saveSettingsBatchItemsApi([
			{
				scopeType: "branch",
				scopeId: "22222222-2222-4222-8222-222222222222",
				key: CLINIC_MATERIAL_STACK_SETTING_KEY,
				value: { implants: { optimum: "Титан-Конус" } },
			},
		]);
		assert.equal(captured[0]?.method, "GET");
		assert.ok(captured[0]?.url.includes(`keys=${encodeURIComponent(CLINIC_MATERIAL_STACK_SETTING_KEY)}`));
		assert.equal(captured[1]?.method, "PUT");
		assert.equal(captured[1]?.url, "/api/settings/v2/batch");
		assert.ok(captured[1]?.idem && captured[1].idem.length > 10);

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ error: "Доступ запрещён" }), {
				status: 403,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;
		await assert.rejects(
			() =>
				saveSettingsBatchItemsApi([
					{ scopeType: "org", key: CLINIC_MATERIAL_STACK_SETTING_KEY, value: {} },
				]),
			(err: unknown) => err instanceof SettingsApiError && err.status === 403,
		);

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "Сервер временно недоступен" }), {
				status: 500,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;
		await assert.rejects(
			() =>
				saveSettingsBatchItemsApi([
					{ scopeType: "org", key: CLINIC_MATERIAL_STACK_SETTING_KEY, value: {} },
				]),
			(err: unknown) => err instanceof SettingsApiError && err.status === 500,
		);
	});
});
