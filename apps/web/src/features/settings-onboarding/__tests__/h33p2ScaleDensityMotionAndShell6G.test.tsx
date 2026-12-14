import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { SETTINGS_REGISTRY } from "@dental/shared/settings";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SOVEREIGN_PRESETS } from "../../../components/onboarding/scalePresetsModules/scalePresetsTypesAndConstants";
import { SovereignPresetCardItem } from "../../../components/onboarding/scalePresetsModules/SovereignPresetCardItem";
import { AuditLogEventsTable } from "../../../components/settings/auditModules/AuditLogEventsTable";
import { ClinicOperatingModeSelector } from "../../../components/settings/clinic/scheduleModules/ClinicOperatingModeSelector";
import { ClinicSlotAndSanitaryBlock } from "../../../components/settings/clinic/scheduleModules/ClinicSlotAndSanitaryBlock";
import { ProfilePersonalDataSection } from "../../../components/settings/profile/ProfilePersonalDataSection";
import {
	extractBranchesFromQueryData,
	formatBranchTimezoneLabel,
} from "../sections/clinic/BranchesCrudCard";
import {
	clearInMemoryStorageCache,
	safeLocalStorageGetItem,
} from "../../../lib/safeLocalStorage";
import { useThemeStore } from "../../../store/themeStore";
import { ProfileAppearanceScaleCard } from "../sections/profile/ProfileAppearanceScaleCard";
import { SettingsRegistryFieldList } from "../shell/SettingsRegistryFieldList";
import {
	buildScopedAppearanceKey,
	syncImmediateClientEffects,
	type EffectiveSettingEntryDto,
} from "../shell/useSettingsV2";

const ORIG_WINDOW = globalThis.window;
const ORIG_DOCUMENT = globalThis.document;
const ORIG_LOCAL_STORAGE = globalThis.localStorage;

function setupMockDomAndStorage() {
	const store = new Map<string, string>();
	const storageMock: Storage = {
		get length() {
			return store.size;
		},
		clear: () => store.clear(),
		getItem: (k: string) => store.get(k) ?? null,
		key: (idx: number) => Array.from(store.keys())[idx] ?? null,
		removeItem: (k: string) => {
			store.delete(k);
		},
		setItem: (k: string, v: string) => {
			store.set(k, String(v));
		},
	};

	const dataset: Record<string, string | undefined> = {};
	const classes = new Set<string>();
	const propMap = new Map<string, string>();
	const style = {
		colorScheme: "light",
		setProperty: (p: string, v: string) => propMap.set(p, v),
		removeProperty: (p: string) => {
			const prev = propMap.get(p) ?? "";
			propMap.delete(p);
			return prev;
		},
	};
	const rootEl = {
		dataset,
		classList: {
			toggle: (token: string, force?: boolean) => {
				if (force === undefined) {
					if (classes.has(token)) {
						classes.delete(token);
						return false;
					}
					classes.add(token);
					return true;
				}
				if (force) classes.add(token);
				else classes.delete(token);
				return force;
			},
		},
		style,
	};

	Reflect.set(globalThis, "localStorage", storageMock);
	Reflect.set(globalThis, "document", {
		documentElement: rootEl,
	});
	Reflect.set(globalThis, "window", {
		matchMedia: () => ({ matches: false }),
		localStorage: storageMock,
	});

	return { store, dataset, propMap };
}

afterEach(() => {
	clearInMemoryStorageCache();
	Reflect.set(globalThis, "window", ORIG_WINDOW);
	Reflect.set(globalThis, "document", ORIG_DOCUMENT);
	Reflect.set(globalThis, "localStorage", ORIG_LOCAL_STORAGE);
	useThemeStore.getState().setA11yFontSize("normal");
});

describe("H-33 Phase 2: Density, Reduced Motion, 150% Font Scale & Settings Layout", () => {
	it("syncImmediateClientEffects sets data-density and data-reduced-motion scoped by userId", () => {
		const { store, dataset } = setupMockDomAndStorage();

		syncImmediateClientEffects("profile.appearance.table_density", "compact", "doc-1");
		assert.equal(dataset.density, "compact");
		assert.equal(
			safeLocalStorageGetItem(buildScopedAppearanceKey("dente_ui_density", "doc-1")),
			"compact",
		);
		assert.equal(
			store.get(buildScopedAppearanceKey("dente_ui_density", "doc-1")),
			"compact",
		);

		syncImmediateClientEffects("profile.appearance.table_density", "invalid_mode", "doc-2");
		assert.equal(
			dataset.density,
			"comfortable",
			"Неизвестное значение плотности должно безопасно нормализоваться к comfortable",
		);
		assert.equal(
			store.get(buildScopedAppearanceKey("dente_ui_density", "doc-1")),
			"compact",
			"Профиль doc-1 не должен перетираться другим пользователем doc-2",
		);

		syncImmediateClientEffects("profile.appearance.reduced_motion", true, "doc-1");
		assert.equal(dataset.reducedMotion, "true");
		assert.equal(
			store.get(buildScopedAppearanceKey("dente_ui_reduced_motion", "doc-1")),
			"true",
		);

		syncImmediateClientEffects("profile.appearance.reduced_motion", false, "doc-1");
		assert.equal(dataset.reducedMotion, "false");
	});

	it("ProfileAppearanceScaleCard renders 100%/115%/130%/150% controls and live preview table", () => {
		useThemeStore.getState().setA11yFontSize("xx-large");
		const html = renderToStaticMarkup(
			React.createElement(ProfileAppearanceScaleCard, {
				tableDensity: "compact",
				reducedMotion: true,
			}),
		);

		assert.ok(html.includes('data-testid="profile-appearance-scale-card"'));
		assert.ok(html.includes('data-testid="appearance-live-preview-card"'));
		assert.ok(html.includes("100%"));
		assert.ok(html.includes("115%"));
		assert.ok(html.includes("130%"));
		assert.ok(html.includes("150%"));
		assert.ok(html.includes("Компактная"));
		assert.ok(html.includes("Минимум анимаций"));
		assert.ok(html.includes('role="table"'));
		assert.ok(html.includes("py-1.5"));
		assert.ok(html.includes("dente-money"));
	});

	it("SettingsRegistryFieldList renders DenteSelect for long enum options (low_spec_mode) and DenteSegmented for short ones (table_density)", () => {
		const getEntry = (key: string): EffectiveSettingEntryDto => {
			const def = SETTINGS_REGISTRY.find((d) => d.key === key);
			return {
				key,
				value: def?.defaultValue ?? null,
				effectiveScope: "default",
				effectiveScopeId: null,
				valueVersion: 1,
				updatedAt: null,
			};
		};

		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});

		const hwHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(SettingsRegistryFieldList, {
					sectionId: "hardware",
					visibility: {
						role: "owner",
						clinicMode: "small_clinic",
						isSoloDoctor: false,
						showItAdmin: false,
					},
					scopeType: "org",
					highlightedKey: "hardware.performance.low_spec_mode",
					getEffectiveEntry: getEntry,
					onChangeValue: () => {},
					onResetToInherited: () => {},
				}),
			),
		);
		assert.ok(
			hwHtml.includes('data-testid="setting-control-hardware.performance.low_spec_mode"'),
			"Длинные опции low_spec_mode должны рендериться в DenteSelect, чтобы не обрезаться на 390px при 150% масштабе",
		);
		assert.ok(
			!hwHtml.includes('data-testid="setting-opt-hardware.performance.low_spec_mode-force_full"'),
			"Для длинных опций не должен рендериться переполняющийся DenteSegmented",
		);

		const profileHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(SettingsRegistryFieldList, {
					sectionId: "profile",
					visibility: {
						role: "owner",
						clinicMode: "small_clinic",
						isSoloDoctor: false,
						showItAdmin: false,
					},
					scopeType: "org",
					highlightedKey: null,
					getEffectiveEntry: getEntry,
					onChangeValue: () => {},
					onResetToInherited: () => {},
				}),
			),
		);
		assert.ok(
			profileHtml.includes('data-testid="setting-opt-profile.appearance.table_density-compact"'),
			"Короткие опции table_density сохраняют быстрый DenteSegmented",
		);
	});

	it("Settings clinic schedule and audit controls keep multiline/mobile-safe wrappers without clipping", () => {
		const modeHtml = renderToStaticMarkup(
			React.createElement(ClinicOperatingModeSelector, {
				mode: "solo_doctor",
				onSelectMode: () => {},
			}),
		);
		assert.ok(modeHtml.includes("whitespace-normal"), "Карточки режима должны использовать multiline без truncate");

		const slotHtml = renderToStaticMarkup(
			React.createElement(ClinicSlotAndSanitaryBlock, {
				currentDuration: 30,
				currentBuffer: 10,
				onApplyDuration: () => {},
				onApplyBuffer: () => {},
			}),
		);
		assert.ok(slotHtml.includes("flex-wrap"), "Пресеты длительности и интервала должны переноситься при 150%");

		const auditHtml = renderToStaticMarkup(
			React.createElement(AuditLogEventsTable, {
				rows: [
					{
						id: "row-1",
						timestamp: "2026-12-14T10:00:00.000Z",
						actionType: "price_update",
						category: "finance",
						actorName: "Воронов А.В.",
						actorRole: "owner",
						entityType: "service",
						entityId: "srv-1",
						ipAddress: "127.0.0.1",
						reason: "Корректировка",
					},
				],
				expandedRowId: null,
				onToggleExpand: () => {},
				formatDateTimeRu: (iso) => iso,
			}),
		);
		assert.ok(
			auditHtml.includes("max-md:min-h-[44px]"),
			"Кнопка раскрытия строки аудита на мобиле должна иметь >=44px тач-цель",
		);
	});

	it("SovereignPresetCardItem, branch timezone formatter, and ProfilePersonalDataSection avoid 150% clipping and raw IANA text", () => {
		assert.equal(formatBranchTimezoneLabel("Europe/Samara"), "Самара (UTC+4)");
		assert.equal(formatBranchTimezoneLabel("Europe/Moscow"), "Москва (UTC+3)");
		assert.equal(formatBranchTimezoneLabel(undefined), "Москва (UTC+3)");

		const unwrappedBranches = extractBranchesFromQueryData([
			{ id: "b1", name: "Филиал А", timezone: "Europe/Samara", chairCount: 2 },
		]);
		assert.equal(unwrappedBranches.length, 1);
		assert.equal(unwrappedBranches[0]?.name, "Филиал А");

		const wrappedBranches = extractBranchesFromQueryData({
			success: true,
			data: [{ id: "b2", name: "Филиал Б", timezone: "Europe/Moscow", chairCount: 1 }],
		});
		assert.equal(wrappedBranches.length, 1);
		assert.equal(wrappedBranches[0]?.name, "Филиал Б");

		const cardHtml = renderToStaticMarkup(
			React.createElement(SovereignPresetCardItem, {
				preset: SOVEREIGN_PRESETS[1] ?? SOVEREIGN_PRESETS[0],
				isSelected: false,
				isApplying: false,
				onSelect: () => {},
			}),
		);
		assert.ok(cardHtml.includes("flex-wrap"), "Футер пресета должен переноситься при 150%");
		assert.ok(cardHtml.includes("overflow-hidden"), "Карточка пресета не должна вылезать за границы");

		const profileHtml = renderToStaticMarkup(
			React.createElement(ProfilePersonalDataSection, {
				profile: {
					id: "u1",
					fullName: "Д-р Воронов Алексей Владимирович",
					email: "voronov@dente.local",
					role: "owner",
					yandexCalendarId: null,
					yandexCalendarToken: null,
				},
			}),
		);
		assert.ok(profileHtml.includes("Д-р Воронов Алексей Владимирович"));
		assert.ok(profileHtml.includes("break-words"), "Длинное ФИО должно переноситься без обрезания в input");
		assert.ok(!profileHtml.includes("<input"), "Read-only ФИО не должно резаться однострочным input");
	});
});
