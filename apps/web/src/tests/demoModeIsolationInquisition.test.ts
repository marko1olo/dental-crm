/**
 * demoModeIsolationInquisition.test.ts
 *
 * Бескомпромиссная Ред-тим проверка изоляции демо-режима и чистоты боевого прода
 * (Production Zero-Mock, Demo Mode Quarantine & Anti-Data-Leakage Inquisitor).
 *
 * МАНДАТЫ 8c (ZERO-MOCKS), 8f (REAL PERSISTENCE), 8y (FAIL-CLOSED INVARIANT).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
	isDemoMode,
	isDemoShowcaseMode,
	isDemoTenant,
	isDemoPatientId,
	isDemoStudyInstanceUid,
	assertProductionPurity,
	quarantineDemoData,
	setRuntimeDemoMode,
	DEMO_SHOWCASE_ORG_ID,
	DEMO_STUDY_INSTANCE_UID,
} from "../utils/demoModeEngine.js";
import {
	isDemoShowcaseMode as isPredicateDemoMode,
	setRuntimeDemoMode as setPredicateRuntimeDemoMode,
} from "../utils/demoModeModules/predicates.js";
import {
	getDenteAuthHeaders,
	isDemoRuntimeContext,
} from "../lib/denteRequestHeaders.js";

import { createDefaultPaidContract } from "../components/documents/paidContractEngine.js";
import { WaitingLoungeSignage } from "../components/lounge/WaitingLoungeSignage.js";
import { DemoModeBanner } from "../components/demo/DemoModeBanner.js";

const getWebRoot = () =>
	fs.existsSync(path.resolve(process.cwd(), "apps/web"))
		? path.resolve(process.cwd(), "apps/web")
		: process.cwd();

describe("Production Zero-Mock & Demo Mode Quarantine Inquisitor (8c, 8f, 8y)", () => {
	it("SSOT: verifies demoModeEngine SSOT predicates and quarantine logic", () => {
		// 1. По умолчанию в боевом режиме демо отключено
		setRuntimeDemoMode(null);
		assert.equal(isDemoMode(), false, "isDemoMode must be false by default in production");
		assert.equal(isDemoShowcaseMode(), false, "isDemoShowcaseMode must match isDemoMode");

		// 2. Тенанты
		assert.equal(isDemoTenant(DEMO_SHOWCASE_ORG_ID), true, "Demo org ID is demo tenant");
		assert.equal(isDemoTenant("01a00000-0000-0000-0000-000000000001"), true, "01a0 prefix is demo tenant");
		assert.equal(isDemoTenant("demo_clinic_spb"), true, "demo_ prefix is demo tenant");
		assert.equal(isDemoTenant("sample_org"), true, "sample_ prefix is demo tenant");
		assert.equal(isDemoTenant("f47ac10b-58cc-4372-a567-0e02b2c3d479"), false, "Real clinic UUID is not demo");
		assert.equal(isDemoTenant("test"), false, "Substring 'test' must NOT mark real clinic as demo");
		assert.equal(isDemoTenant("clinic-prod-test-2"), false, "Substring 'test' must NOT mark clinic as demo");
		assert.equal(isDemoTenant(null), false, "null is not demo tenant");

		// 3. Пациенты
		assert.equal(isDemoPatientId("01a00000-0000-0000-0000-000000000001"), true);
		assert.equal(isDemoPatientId("demo_patient_1"), true);
		assert.equal(isDemoPatientId("sample_patient_ivanov"), true);
		assert.equal(isDemoPatientId("b1c2d3e4-1234-5678-90ab-cdef12345678"), false, "Real patient UUID is not demo");

		// 4. Исследования КЛКТ
		assert.equal(isDemoStudyInstanceUid(DEMO_STUDY_INSTANCE_UID), true);
		assert.equal(isDemoStudyInstanceUid("1.2.826.0.1.3680043.8.demo.kavo"), true);
		assert.equal(isDemoStudyInstanceUid("demo_cbct_volume_42"), true);
		assert.equal(isDemoStudyInstanceUid("zakharov_cbct_volume"), false, "Real patient surname 'zakharov' must NOT be forced to demo");
		assert.equal(isDemoStudyInstanceUid("1.2.840.10008.5.1.4.1.1.2.987654321"), false, "Real DICOM study UID is not demo");

		// 5. quarantineDemoData
		const prodResult = quarantineDemoData(["real_item"], () => ["fake_demo_item"]);
		assert.deepEqual(prodResult, ["real_item"], "Quarantine returns prod data in production mode");

		setRuntimeDemoMode(true);
		const demoResult = quarantineDemoData(["real_item"], () => ["fake_demo_item"]);
		assert.deepEqual(demoResult, ["fake_demo_item"], "Quarantine returns demo fallback in demo mode");
		setRuntimeDemoMode(null);

		// 6. assertProductionPurity
		setRuntimeDemoMode(false);
		assert.throws(
			() => {
				assertProductionPurity("testContext", { organizationId: DEMO_SHOWCASE_ORG_ID });
			},
			/PRODUCTION PURITY VIOLATION/,
			"assertProductionPurity must reject demo org in production context",
		);

		assert.doesNotThrow(() => {
			assertProductionPurity("testContext", { organizationId: "real-clinic-uuid" });
		}, "assertProductionPurity passes for clean production payload");
	});

	it("URL POISONING & SINGLE SSOT SYNC: #cbct/#rvg/#visiograph/?odontogram/?stand never enable demo or pollute localStorage", () => {
		const storageMap = new Map<string, string>();
		const mockStorage: Storage = {
			get length() {
				return storageMap.size;
			},
			clear: () => storageMap.clear(),
			getItem: (key: string) => storageMap.get(key) ?? null,
			key: (index: number) => Array.from(storageMap.keys())[index] ?? null,
			removeItem: (key: string) => {
				storageMap.delete(key);
			},
			setItem: (key: string, value: string) => {
				storageMap.set(key, value);
			},
		};
		const prevWindow = Reflect.get(globalThis, "window");
		const prevLocalStorage = Reflect.get(globalThis, "localStorage");

		const setMockLocation = (pathname: string, search: string, hash: string) => {
			Reflect.set(globalThis, "localStorage", mockStorage);
			Reflect.set(globalThis, "window", {
				location: { pathname, search, hash },
				localStorage: mockStorage,
			});
		};

		try {
			const nonDemoLocations: ReadonlyArray<readonly [string, string, string]> = [
				["/", "", "#cbct?patientId=01a297f8-ac17-7826-96dc-71b431305028"],
				["/", "", "#rvg-capture"],
				["/", "", "#visiograph"],
				["/", "?odontogram=1", ""],
				["/", "?stand=1", ""],
				["/", "?cbct=true", ""],
				["/preview.html", "", ""],
				["/", "", "#demography"],
			];

			for (const [pathname, search, hash] of nonDemoLocations) {
				storageMap.clear();
				setRuntimeDemoMode(null);
				setMockLocation(pathname, search, hash);
				assert.equal(
					isDemoShowcaseMode(),
					false,
					`Production URL (${pathname}${search}${hash}) must NEVER activate demo mode`,
				);
				assert.equal(
					isDemoRuntimeContext(),
					false,
					`denteRequestHeaders must stay non-demo for (${pathname}${search}${hash})`,
				);
				assert.equal(
					storageMap.get("dente_demo_showcase") ?? null,
					null,
					`Production URL (${pathname}${search}${hash}) must NOT write localStorage`,
				);
			}

			// Explicit demo URLs DO activate demo mode
			const validDemoLocations: ReadonlyArray<readonly [string, string, string]> = [
				["/", "?demo=true", ""],
				["/", "?demo=1", ""],
				["/", "?showcase=true", ""],
				["/", "", "#demo"],
				["/", "", "#demo?tab=schedule"],
				["/", "", "#/demo"],
				["/", "", "#schedule?demo=true"],
			];
			for (const [pathname, search, hash] of validDemoLocations) {
				storageMap.clear();
				setRuntimeDemoMode(null);
				setMockLocation(pathname, search, hash);
				assert.equal(
					isDemoShowcaseMode(),
					true,
					`Explicit demo URL (${pathname}${search}${hash}) must activate demo mode`,
				);
			}

			// Single SSOT sync across demoModeEngine, predicates, and denteRequestHeaders
			storageMap.clear();
			setMockLocation("/", "", "#schedule");
			setRuntimeDemoMode(true);
			assert.equal(isDemoShowcaseMode(), true);
			assert.equal(isPredicateDemoMode(), true);
			assert.equal(isDemoRuntimeContext(), true);
			const demoHeaders = getDenteAuthHeaders();
			assert.equal(demoHeaders["x-dente-clinic-token"], "demo-showcase-token-owner");

			setPredicateRuntimeDemoMode(false);
			assert.equal(isDemoShowcaseMode(), false);
			assert.equal(isPredicateDemoMode(), false);
			assert.equal(isDemoRuntimeContext(), false);
			const prodHeaders = getDenteAuthHeaders();
			assert.equal(prodHeaders["x-dente-clinic-token"], undefined);
		} finally {
			setRuntimeDemoMode(null);
			if (prevWindow === undefined) {
				Reflect.deleteProperty(globalThis, "window");
			} else {
				Reflect.set(globalThis, "window", prevWindow);
			}
			if (prevLocalStorage === undefined) {
				Reflect.deleteProperty(globalThis, "localStorage");
			} else {
				Reflect.set(globalThis, "localStorage", prevLocalStorage);
			}
		}
	});

	it("LEGAL PURITY: verifies createDefaultPaidContract generates ZERO mock services and 0 ₽ in production mode", () => {
		// Production mode
		setRuntimeDemoMode(false);

		const prodContract = createDefaultPaidContract({
			contractNumber: "ДОГ-PROD-2026-001",
			patientFullName: "Кузнецов Михаил Павлович",
		});

		// В боевом режиме услуги пустые, сумма 0 коп., директор пустой
		assert.deepEqual(prodContract.services, [], "Production contract must have 0 fake services");
		assert.equal(prodContract.totalAmountKopecks, 0, "Production contract must have 0 kopecks when no services provided");
		assert.equal(prodContract.clinic.directorFullName, "", "Production contract must not inject fake director");

		// Explicit services in prod mode must be honored and kopecks calculated exactly
		const explicitContract = createDefaultPaidContract({
			services: [
				{
					code: "A16.07.002",
					name: "Пломбирование зуба 46 световым композитом",
					toothOrArea: "46",
					quantity: 1,
					unitPriceKopecks: 500000,
					discountKopecks: 0,
					totalKopecks: 500000,
				},
			],
		});
		assert.equal(explicitContract.services.length, 1);
		assert.equal(explicitContract.totalAmountKopecks, 500000, "Calculated kopecks must match explicit services");

		// Demo mode: provides showcase mock services (1 item, 1,500 ₽)
		setRuntimeDemoMode(true);
		const demoContract = createDefaultPaidContract({});
		assert.equal(demoContract.services.length, 1, "Demo contract provides 1 default sample service");
		assert.equal(demoContract.totalAmountKopecks, 150000, "Demo contract provides 1,500 ₽ total amount");
		assert.equal(demoContract.clinic.directorFullName, "Смирнов Алексей Викторович");

		setRuntimeDemoMode(null);
	});

	it("LOUNGE SIGNAGE: verifies WaitingLoungeSignage renders honest empty queue in production mode", () => {
		setRuntimeDemoMode(false);

		// Рендер табло зоны ожидания с пустой очередью в проде
		const html = renderToStaticMarkup(
			React.createElement(WaitingLoungeSignage, {
				clinicName: "Клиника Доктора Тестова",
				initialItems: [],
			}),
		);

		// Должен отображаться честный EmptyState
		assert.ok(html.includes('data-testid="lounge-empty-queue"'), "Renders honest empty queue in production mode");
		assert.ok(
			html.includes("В данный момент приём завершён или ожидающих пациентов нет"),
			"Displays honest empty queue notification",
		);
		// Никаких фейковых талонов/ФИО на табло в продакшене!
		assert.ok(!html.includes("А-01"), "No fake demo ticket on TV in production");
		assert.ok(!html.includes("Иванов"), "No fake Ivanov on TV in production");
		assert.ok(!html.includes("Петрова"), "No fake Petrova on TV in production");
	});

	it("LOUNGE SIGNAGE: verifies WaitingLoungeSignage renders masked showcase queue in demo mode without full FIO", () => {
		setRuntimeDemoMode(true);

		const html = renderToStaticMarkup(
			React.createElement(WaitingLoungeSignage, {
				clinicName: "DENTE DEMO",
			}),
		);

		assert.ok(!html.includes('data-testid="lounge-empty-queue"'), "Does not render empty queue in demo mode");
		assert.ok(html.includes("А-01"), "Showcase ticket rendered in demo mode");
		assert.ok(html.includes("А-02"), "Showcase ticket rendered in demo mode");
		assert.ok(!html.includes("Иванов"), "152-FZ: full patient surname must never leak even in demo mode");
		assert.ok(!html.includes("Петрова"), "152-FZ: full patient surname must never leak even in demo mode");

		setRuntimeDemoMode(null);
	});

	it("DEMO BANNER: verifies DemoModeBanner visibility is strictly tied to isDemoShowcaseMode", () => {
		// Production mode: banner returns null
		setRuntimeDemoMode(false);
		const htmlProd = renderToStaticMarkup(React.createElement(DemoModeBanner, {}));
		assert.equal(htmlProd, "", "DemoModeBanner renders null in production");

		// Demo mode: banner renders warning with exit button
		setRuntimeDemoMode(true);
		const htmlDemo = renderToStaticMarkup(React.createElement(DemoModeBanner, {}));
		assert.ok(htmlDemo.includes('data-testid="demo-mode-banner"'), "DemoModeBanner renders banner in demo mode");
		assert.ok(htmlDemo.includes('data-testid="exit-demo-button"'), "Banner contains exit demo button");
		assert.ok(
			htmlDemo.includes("Демо-симулятор") || htmlDemo.includes("ДЕМО-РЕЖИМ (Витрина):") || htmlDemo.includes("Ознакомительный режим:"),
			"Banner contains demo indicator text",
		);

		setRuntimeDemoMode(null);
	});

	it("RADIOLOGY ISOLATION: isDemoPatientId rejects real UUIDv7 patient IDs and accepts demo IDs", async () => {
		const { isDemoPatientId } = await import("../utils/demoModeEngine.js");
		assert.equal(isDemoPatientId("demo-pat-1"), true);
		assert.equal(isDemoPatientId("01950000-0000-7000-8000-000000000001"), false);
		assert.equal(isDemoPatientId(""), false);
	});

	it("INVENTORY ISOLATION: solo doctor commission defaults keep minimum 1 member without corporate bloat", async () => {
		const { SOLO_DOCTOR_COMMISSION_MEMBERS, DEFAULT_COMMISSION_MEMBERS } = await import(
			"../components/inventory/warehouseInventoryEngine.js"
		);
		assert.ok(Array.isArray(SOLO_DOCTOR_COMMISSION_MEMBERS));
		assert.ok(SOLO_DOCTOR_COMMISSION_MEMBERS.length >= 1);
		assert.ok(DEFAULT_COMMISSION_MEMBERS.length >= SOLO_DOCTOR_COMMISSION_MEMBERS.length);
	});

	it("TREATMENT PLANS AUDIT: obsolete usePriceValidatorData remains removed on disk", () => {
		const validatorPath = path.resolve(
			getWebRoot(),
			"src/components/treatment-plans/validation/modal/usePriceValidatorData.ts",
		);
		assert.equal(fs.existsSync(validatorPath), false, "Obsolete usePriceValidatorData must remain eradicated");
	});

	it("AUTH PURITY AUDIT: DemoTourSelector renders canonical clinic & doctor names without placeholders", async () => {
		const React = await import("react");
		const { renderToStaticMarkup } = await import("react-dom/server");
		const { DEMO_ROLES, DemoTourSelector } = await import("../components/auth/DemoTourSelector.js");
		assert.ok(DEMO_ROLES.some((r) => r.doctorName === "Д-р Соколов А. В."));
		const tourHtml = renderToStaticMarkup(
			React.createElement(DemoTourSelector, {
				isOpen: true,
				onClose: () => {},
				onSelectRole: async () => {},
			}),
		);
		assert.equal(tourHtml.includes("Демонстрационная Клиника DENTE"), false);
		assert.equal(tourHtml.includes("Д-р Демонстрационный А. В."), false);
		assert.ok(tourHtml.includes("Стоматологическая Клиника DENTE") || tourHtml.includes("Д-р Соколов А. В."));
	});
});
