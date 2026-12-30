/**
 * batch67TourCuratorPricelistTiBase6G.test.tsx
 *
 * Real 6G Contract, Boundary & Negative Verification Suite for Batch 67:
 * 1. resolveQuestTrackForRole: dental_technician / technician / ztl -> lab_technician,
 *    accountant / marketer / call_center aliases never fall through to solo_doctor.
 * 2. roleOnboardingCatalog + WelcomeSlideshowModal + RoleWelcomeSheet:
 *    curator gets a dedicated 5-step track & 5-slide deck strictly within curator's RBAC views
 *    (0 cashbox / refunds / shift-closing / P&L / deletion / dictation / odontogram leakage).
 * 3. pricelistCatalogStorage + PricelistStudioTableView + PricelistStudioModal:
 *    Day-1 empty storage, SSR, and empty 200 OK backend response return [] in prod (no leaked presets),
 *    presets return only in demo mode, and Day-1 Empty State offers secondary unlocked "Загрузить типовой прайс".
 * 4. implantTiBaseCatalog + canonicalCatalogFixturesA/B + STANDARD_IMPLANT_CATALOG:
 *    prod returns null for every priceKopecks (even across demo->prod->demo switches),
 *    demo returns exact integer kopecks > 0, and Class A metadata stays intact.
 * 5. modalOrchestratorStore.buildActiveSurfaceSnapshot:
 *    populates orderId, valid FDI toothNumber, doctorId, initialDocType strictly inside
 *    the 8 .strict() keys of agentChatRoutes.ts with zero extra keys and zero PII leakage.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { hasDisabledButtonAttr } from "./helpers/htmlButtonAssertions.js";
import { resolveQuestTrackForRole } from "../components/workspace/trainingTourModules/questCatalogTracks";
import {
	ROLE_ONBOARDING_TRACKS,
	buildOnboardingStepTargetHash,
	getRoleOnboardingTrack,
	resolveOnboardingRoleKey,
} from "../components/onboarding/roleOnboardingCatalog";
import { getWelcomeSlidesForRole } from "../components/onboarding/WelcomeSlideshowModal";
import {
	RoleWelcomeSheet,
	resolveRoleWelcomeProfile,
} from "../features/settings-onboarding/onboarding/RoleWelcomeSheet";
import {
	resolveClinicRoute,
	resolvedClinicRouteToAppView,
} from "../router/routeResolver";
import { getFilteredAppViews } from "../utils/routeUtils";
import { setRuntimeDemoMode } from "../lib/demoMode";
import {
	fetchPricelistFromBackend,
	loadCanonicalPricelist,
	loadStoredCanonicalPricelist,
	resolvePricelistStorageKey,
} from "../components/catalog/pricelist/pricelistCatalogStorage";
import { PricelistStudioTableView } from "../components/catalog/pricelist/PricelistStudioTableView";
import { PricelistStudioModal } from "../components/catalog/PricelistStudioModal";
import {
	TI_BASE_CATALOG,
	findTiBaseByArticle,
	getTiBasesByBrandAndPlatform,
} from "../components/implants/implantTiBaseCatalog";
import { CANONICAL_IMPLANT_CATALOG } from "../components/radiology/implant/canonicalCatalog/canonicalCatalogBuilder";
import { STANDARD_IMPLANT_CATALOG } from "../components/radiology/implantSafetyEngine";
import { useAppStore } from "../store/appStore";
import { useModalOrchestratorStore } from "../store/modalOrchestratorStore";

const ALLOWED_ACTIVE_SURFACE_KEYS = new Set([
	"studioKind",
	"subTab",
	"entityId",
	"entityType",
	"periodFilter",
	"activeShiftId",
	"activeStudyUid",
	"lastUiError",
]);

function createMemoryStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear() {
			map.clear();
		},
		getItem(key: string) {
			return map.has(key) ? (map.get(key) ?? null) : null;
		},
		key(index: number) {
			return Array.from(map.keys())[index] ?? null;
		},
		removeItem(key: string) {
			map.delete(key);
		},
		setItem(key: string, value: string) {
			map.set(key, String(value));
		},
	};
}

describe("Batch 67: Tour aliases, Curator onboarding, Day-1 Pricelist, Implant Ti-Base/Fixtures & Modal snapshot (6G)", () => {
	afterEach(() => {
		setRuntimeDemoMode(null);
		useModalOrchestratorStore.getState().closeAll();
		useAppStore.setState({ activeSurfaceSnapshot: null });
	});

	it("1. resolveQuestTrackForRole routes dental_technician, ztl, technician, financier, smm, and call_center away from solo_doctor", () => {
		assert.equal(resolveQuestTrackForRole("dental_technician"), "lab_technician");
		assert.equal(resolveQuestTrackForRole("technician"), "lab_technician");
		assert.equal(resolveQuestTrackForRole("ztl"), "lab_technician");
		assert.equal(resolveQuestTrackForRole("lab_technician"), "lab_technician");
		assert.equal(resolveQuestTrackForRole("  Dental_Technician  "), "lab_technician");

		assert.equal(resolveQuestTrackForRole("financier"), "accountant");
		assert.equal(resolveQuestTrackForRole("finance"), "accountant");
		assert.equal(resolveQuestTrackForRole("bookkeeper"), "accountant");

		assert.equal(resolveQuestTrackForRole("marketing"), "marketer");
		assert.equal(resolveQuestTrackForRole("smm"), "marketer");

		assert.equal(resolveQuestTrackForRole("call_center"), "reception_admin");
		assert.equal(resolveQuestTrackForRole("call_center_operator"), "reception_admin");

		assert.equal(resolveQuestTrackForRole("curator"), "curator");
		assert.equal(resolveQuestTrackForRole("senior_admin"), "senior_admin");
		assert.equal(resolveQuestTrackForRole("accountant"), "accountant");
		assert.equal(resolveQuestTrackForRole("marketer"), "marketer");
		assert.equal(resolveQuestTrackForRole("unknown_role_xyz"), "solo_doctor");
	});

	it("2. Curator has a dedicated 5-step onboarding track & 5-slide deck with 0 cashbox/P&L/dictation leakage", () => {
		assert.equal(resolveOnboardingRoleKey("curator"), "curator");
		assert.notEqual(resolveOnboardingRoleKey("curator"), "admin");

		const track = ROLE_ONBOARDING_TRACKS.curator;
		assert.equal(track.steps.length, 5);
		assert.equal(getRoleOnboardingTrack("curator").key, "curator");

		const allowedViews = new Set(getFilteredAppViews("curator"));
		const forbiddenCuratorCopy =
			/касс|оплат|сплит|инкассац|возврат|вычет|выручк|прибыл|зарплат|p&l|удалени|диктовк|одонтограмм|зубн(?:ая|ой)\s+формул|shift\+n|1\s*клик|54-ФЗ|043\/у|804н|257\/у/i;

		for (const step of track.steps) {
			assert.ok(
				allowedViews.has(step.targetView),
				`Curator step ${step.id} targetView=${step.targetView} must be permitted by routeUtils`,
			);
			const hash = buildOnboardingStepTargetHash(step);
			const resolved = resolvedClinicRouteToAppView(resolveClinicRoute("", hash));
			assert.equal(resolved, step.targetView);
			assert.equal(
				forbiddenCuratorCopy.test(`${step.title} ${step.description} ${step.beaconText ?? ""}`),
				false,
				`Curator step ${step.id} leaked forbidden domain term`,
			);
		}

		const slides = getWelcomeSlidesForRole("curator");
		assert.equal(slides.length, 5);
		for (const slide of slides) {
			assert.equal(
				forbiddenCuratorCopy.test(`${slide.title} ${slide.summary}`),
				false,
				`Curator slide ${slide.id} leaked forbidden domain term`,
			);
		}

		const profile = resolveRoleWelcomeProfile("curator");
		assert.equal(profile.steps.length, 5);
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const html = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(RoleWelcomeSheet, {
					open: true,
					onClose: () => {},
					role: "curator",
				}),
			),
		);
		assert.ok(html.includes("5 шагов"));
		assert.ok(html.includes("Воронка планов лечения"));
		assert.equal(html.includes("Закрытие кассовой смены"), false);
	});

	it("3. loadCanonicalPricelist & fetchPricelistFromBackend return [] on Day-1 prod and presets only in demo mode", async () => {
		const origWindow = globalThis.window;
		const origFetch = globalThis.fetch;

		// SSR (no window)
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: undefined,
		});
		try {
			setRuntimeDemoMode(false);
			assert.deepEqual(loadCanonicalPricelist(), []);
			assert.deepEqual(await fetchPricelistFromBackend(), []);

			setRuntimeDemoMode(true);
			assert.ok(loadCanonicalPricelist().length >= 14);
			assert.ok((await fetchPricelistFromBackend()).length >= 14);
		} finally {
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				writable: true,
				value: origWindow,
			});
		}

		const storage = createMemoryStorage();
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: { localStorage: storage },
		});
		try {
			// Empty localStorage in prod -> []
			setRuntimeDemoMode(false);
			assert.deepEqual(loadStoredCanonicalPricelist(), []);
			assert.deepEqual(loadCanonicalPricelist(), []);

			// Empty 200 OK from PG18 backend on Day-1 -> honest []
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ items: [] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			assert.deepEqual(await fetchPricelistFromBackend(), []);

			// Stored real item is honored even in prod & survives failed network fetch
			const realItem = {
				id: "real-srv-1",
				code: "К-01",
				title: "Приём стоматолога",
				category: "diagnostics",
				priceKopecks: 200000,
				costKopecks: 0,
				durationMin: 30,
				isActive: true,
			};
			storage.setItem(resolvePricelistStorageKey(), JSON.stringify([realItem]));
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ error: "unavailable" }), { status: 503 });
			const offlineFallback = await fetchPricelistFromBackend();
			assert.equal(offlineFallback.length, 1);
			assert.equal(offlineFallback[0]?.id, "real-srv-1");

			// Empty 200 OK response in prod overrides presets cleanly (returns [])
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ data: [] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			assert.deepEqual(await fetchPricelistFromBackend(), []);
		} finally {
			globalThis.fetch = origFetch;
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				writable: true,
				value: origWindow,
			});
		}

		// Day-1 Empty State in PricelistStudioTableView + PricelistStudioModal
		setRuntimeDemoMode(false);
		const emptyTableHtml = renderToStaticMarkup(
			React.createElement(PricelistStudioTableView, {
				items: [],
				searchQuery: "",
				editingPriceId: null,
				inlinePriceInput: "",
				onStartEditPrice: () => {},
				onInlinePriceInputChange: () => {},
				onInlinePriceSave: () => {},
				onCancelEditPrice: () => {},
				onOpenEdit: () => {},
				onToggleActive: () => {},
				totalCatalogCount: 0,
				onLoadPresetCatalog: () => {},
			}),
		);
		assert.ok(emptyTableHtml.includes('data-testid="pricelist-empty-state"'));
		assert.ok(emptyTableHtml.includes("Прайс-лист пуст"));
		assert.ok(emptyTableHtml.includes("Загрузить типовой прайс"));
		assert.equal(emptyTableHtml.includes("bg-[var(--primary)]"), false, "Empty state button must stay Secondary");
		assert.equal(hasDisabledButtonAttr(emptyTableHtml), false);

		// Search empty state must NOT show "Загрузить типовой прайс" when catalog is non-empty
		const searchEmptyHtml = renderToStaticMarkup(
			React.createElement(PricelistStudioTableView, {
				items: [],
				searchQuery: "несуществующаяуслуга",
				editingPriceId: null,
				inlinePriceInput: "",
				onStartEditPrice: () => {},
				onInlinePriceInputChange: () => {},
				onInlinePriceSave: () => {},
				onCancelEditPrice: () => {},
				onOpenEdit: () => {},
				onToggleActive: () => {},
				totalCatalogCount: 5,
				onLoadPresetCatalog: () => {},
			}),
		);
		assert.ok(searchEmptyHtml.includes("Услуги не найдены"));
		assert.equal(searchEmptyHtml.includes("Загрузить типовой прайс"), false);

		const modalProdHtml = renderToStaticMarkup(
			React.createElement(PricelistStudioModal, {
				isOpen: true,
				onClose: () => {},
			}),
		);
		assert.ok(modalProdHtml.includes("Прайс-лист пуст"));
		assert.ok(modalProdHtml.includes("Загрузить типовой прайс"));
		assert.equal(modalProdHtml.includes("Лечение кариеса (световая пломба)"), false);
	});

	it("4. Ti-Base and canonical fixture catalogs return null prices in prod and integer kopecks in demo without poisoning caches", () => {
		// Check transitions prod -> demo -> prod across ALL three catalogs (including Group B non-core brands!)
		setRuntimeDemoMode(false);
		for (const tb of TI_BASE_CATALOG) {
			assert.equal(tb.priceKopecks, null, `Ti-Base ${tb.id} must be null in prod`);
			assert.ok(tb.brand.length > 0 && tb.articleNumber.length > 0 && tb.screwdriverType.length > 0);
		}
		assert.equal(findTiBaseByArticle("022.0101")?.priceKopecks, null);
		assert.equal(findTiBaseByArticle("022.0101")?.brand, "straumann");
		assert.ok(getTiBasesByBrandAndPlatform("osstem").every((t) => t.priceKopecks === null));

		for (const fx of CANONICAL_IMPLANT_CATALOG) {
			assert.equal(fx.priceKopecks, null, `Canonical fixture ${fx.id} must be null in prod`);
			assert.ok(fx.brandName.length > 0);
		}
		for (const spec of STANDARD_IMPLANT_CATALOG) {
			assert.equal(spec.priceKopecks, null, `STANDARD_IMPLANT_CATALOG ${spec.id} must be null in prod`);
		}

		setRuntimeDemoMode(true);
		assert.equal(findTiBaseByArticle("022.0101")?.priceKopecks, 850000);
		assert.equal(findTiBaseByArticle("31022110")?.priceKopecks, 870000);
		assert.ok(TI_BASE_CATALOG.every((tb) => typeof tb.priceKopecks === "number" && Number.isInteger(tb.priceKopecks) && tb.priceKopecks > 0));
		assert.ok(CANONICAL_IMPLANT_CATALOG.every((fx) => typeof fx.priceKopecks === "number" && Number.isInteger(fx.priceKopecks) && fx.priceKopecks > 0));

		const astraDemo = STANDARD_IMPLANT_CATALOG.find((s) => s.brand === "astra_tech");
		assert.ok(astraDemo);
		assert.equal(astraDemo.priceKopecks, 3850000, "Non-core Group B brand must preserve demo price after loading in prod");

		const ankylosDemo = STANDARD_IMPLANT_CATALOG.find((s) => s.brand === "ankylos");
		assert.ok(ankylosDemo);
		assert.equal(ankylosDemo.priceKopecks, 3300000);

		setRuntimeDemoMode(false);
		assert.equal(findTiBaseByArticle("022.0101")?.priceKopecks, null);
		assert.equal(STANDARD_IMPLANT_CATALOG.find((s) => s.brand === "astra_tech")?.priceKopecks, null);
		assert.equal(CANONICAL_IMPLANT_CATALOG[0]?.priceKopecks, null);
	});

	it("5. modalOrchestratorStore.buildActiveSurfaceSnapshot maps orderId, toothNumber, doctorId & initialDocType inside 8 .strict() keys", () => {
		const assertStrictKeys = (snap: object | null) => {
			assert.ok(snap);
			for (const key of Object.keys(snap)) {
				assert.ok(ALLOWED_ACTIVE_SURFACE_KEYS.has(key), `Non-strict wire key leaked: ${key}`);
			}
		};

		useModalOrchestratorStore.getState().open({
			kind: "lab_order",
			payload: {
				orderId: "ord-67",
				patientId: "pat-67",
				patientName: "Скрытое ФИО",
			},
		});
		const labSnap = useAppStore.getState().activeSurfaceSnapshot;
		assertStrictKeys(labSnap);
		assert.equal(labSnap?.studioKind, "lab_order");
		assert.equal(labSnap?.entityId, "ord-67");
		assert.equal(labSnap?.entityType, "lab_order");
		assert.equal(JSON.stringify(labSnap).includes("Скрытое ФИО"), false);

		useModalOrchestratorStore.getState().open({
			kind: "tooth_context",
			toothNumber: 36,
		});
		const toothSnap = useAppStore.getState().activeSurfaceSnapshot;
		assertStrictKeys(toothSnap);
		assert.equal(toothSnap?.studioKind, "tooth_context");
		assert.equal(toothSnap?.entityId, "36");
		assert.equal(toothSnap?.entityType, "tooth");

		// Invalid tooth number (e.g. 99) must NOT emit entityType='tooth'
		useModalOrchestratorStore.getState().open({
			kind: "tooth_context",
			toothNumber: 99,
		});
		const invalidToothSnap = useAppStore.getState().activeSurfaceSnapshot;
		assertStrictKeys(invalidToothSnap);
		assert.equal(invalidToothSnap?.entityType, undefined);

		useModalOrchestratorStore.getState().open({
			kind: "doctor_payroll_detail",
			detail: {
				doctorId: "doc-67",
				doctor: { doctorName: "Скрытое Имя Врача" },
			},
		});
		const payrollSnap = useAppStore.getState().activeSurfaceSnapshot;
		assertStrictKeys(payrollSnap);
		assert.equal(payrollSnap?.studioKind, "doctor_payroll_detail");
		assert.equal(payrollSnap?.entityId, "doc-67");
		assert.equal(payrollSnap?.entityType, "doctor_payroll");
		assert.equal(JSON.stringify(payrollSnap).includes("Скрытое Имя Врача"), false);

		useModalOrchestratorStore.getState().open({
			kind: "egisz_remd",
			initialDocType: "protocol",
		});
		const egiszSnap = useAppStore.getState().activeSurfaceSnapshot;
		assertStrictKeys(egiszSnap);
		assert.equal(egiszSnap?.studioKind, "egisz_remd");
		assert.equal(egiszSnap?.subTab, "protocol");

		useModalOrchestratorStore.getState().closeAll();
		assert.equal(useAppStore.getState().activeSurfaceSnapshot, null);
	});
});
