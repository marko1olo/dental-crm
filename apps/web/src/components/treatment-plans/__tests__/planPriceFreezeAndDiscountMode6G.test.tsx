/**
 * planPriceFreezeAndDiscountMode6G.test.tsx — 6Г тесты фиксации цен и режимов скидок
 * в `treatmentPlansApi.ts` и `StudioModalHeader.tsx` (без потёмкинских обёрток).
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	fetchPlanPriceFreezeApi,
	freezePlanPriceApi,
	setPlanDiscountModeApi,
} from "../../../services/treatmentPlansApi";
import {
	resolveDiscountModeForPreset,
	StudioDoctorDiscountBar,
	StudioModalHeaderActions,
	StudioPriceFreezeBar,
} from "../studioModules/StudioModalHeader";
import { computeClampedPopoverPosition } from "../studioModules/StudioHeaderMoreMenu";
import { buildStagesFromRemotePlan } from "../studioModules/useStudioPlanLifecycle";
import { StudioTiersAndStagesTab } from "../studioTabs/StudioTiersAndStagesTab";
import { TreatmentPlanStudioModal } from "../TreatmentPlanStudioModal";

const PATIENT_ID = "11111111-1111-4111-8111-111111111111";
const PLAN_ID = "22222222-2222-4222-8222-222222222222";

describe("Treatment Plan Price Freeze & Discount Mode (6G)", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("1. fetchPlanPriceFreezeApi validates payload and throws on 404/malformed response", async () => {
		globalThis.fetch = (async (input) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			assert.equal(
				new URL(url).pathname,
				`/api/patients/${PATIENT_ID}/treatment-plans/${PLAN_ID}/price-freeze`,
			);
			return new Response(
				JSON.stringify({
					success: true,
					hasActiveFreeze: true,
					token: {
						id: "tok-1",
						token: "PFT-22222222-ABCD1234",
						policyKind: "surgery_implant_90_days",
						lockedAt: "2026-12-01T10:00:00.000Z",
						validUntil: "2027-03-01T10:00:00.000Z",
						isExpired: false,
						isPriceLocked: true,
						daysRemaining: 90,
						inflationThresholdPercent: 15,
						status: "active",
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const status = await fetchPlanPriceFreezeApi(PATIENT_ID, PLAN_ID);
		assert.equal(status.hasActiveFreeze, true);
		assert.equal(status.token?.daysRemaining, 90);

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "План лечения не найден" }), {
				status: 404,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;
		await assert.rejects(
			() => fetchPlanPriceFreezeApi(PATIENT_ID, PLAN_ID),
			/План лечения не найден/,
		);

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ bad: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;
		await assert.rejects(
			() => fetchPlanPriceFreezeApi(PATIENT_ID, PLAN_ID),
			/не прошёл проверку структуры/,
		);
	});

	it("2. freezePlanPriceApi posts policyKind with UUIDv7 Idempotency-Key", async () => {
		let capturedMethod = "";
		let capturedIdem = "";
		let capturedBody: Record<string, unknown> = {};
		globalThis.fetch = (async (_input, init) => {
			capturedMethod = init?.method ?? "";
			capturedIdem = new Headers(init?.headers).get("Idempotency-Key") ?? "";
			capturedBody = JSON.parse(String(init?.body ?? "{}"));
			return new Response(
				JSON.stringify({
					success: true,
					tokenId: "tok-2",
					token: "PFT-22222222-EFGH5678",
					policyKind: "ortho_vip_180_days",
					lockedAt: "2026-12-01T10:00:00.000Z",
					validUntil: "2027-05-30T10:00:00.000Z",
					validityDays: 180,
					inflationThresholdPercent: 20,
					itemsCount: 4,
					status: "active",
				}),
				{ status: 201, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const issued = await freezePlanPriceApi(PATIENT_ID, PLAN_ID, {
			policyKind: "ortho_vip_180_days",
			notes: "Фиксация по договору ортодонтии",
		});
		assert.equal(capturedMethod, "POST");
		assert.match(capturedIdem, /^[0-9a-f-]{36}$/i);
		assert.equal(capturedBody.policyKind, "ortho_vip_180_days");
		assert.equal(issued.validityDays, 180);
		assert.equal(issued.itemsCount, 4);
	});

	it("3. setPlanDiscountModeApi sends discountMode and rejects invalid server error", async () => {
		let capturedUrl = "";
		let capturedBody: Record<string, unknown> = {};
		globalThis.fetch = (async (input, init) => {
			capturedUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			capturedBody = JSON.parse(String(init?.body ?? "{}"));
			return new Response(
				JSON.stringify({
					success: true,
					planId: PLAN_ID,
					discountMode: "none",
					planDiscountPercent: 0,
					totalDiscountRub: 0,
					totalPriceRub: 25000,
					itemsCount: 2,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const res = await setPlanDiscountModeApi(PATIENT_ID, PLAN_ID, {
			discountMode: "none",
		});
		assert.equal(
			new URL(capturedUrl).pathname,
			`/api/patients/${PATIENT_ID}/treatment-plans/${PLAN_ID}/discount-mode`,
		);
		assert.equal(capturedBody.discountMode, "none");
		assert.equal(res.totalDiscountRub, 0);

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "Недопустимый режим скидок" }), {
				status: 400,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;
		await assert.rejects(
			() => setPlanDiscountModeApi(PATIENT_ID, PLAN_ID, { discountMode: "plan_fixed", planDiscountPercent: 10 }),
			/Недопустимый режим скидок/,
		);
	});

	it("4. StudioPriceFreezeBar shows active badge, unsaved draft hint, and retry on error", () => {
		const activeHtml = renderToStaticMarkup(
			React.createElement(StudioPriceFreezeBar, {
				isOpen: true,
				hasSavedServerPlan: true,
				priceFreezeStatus: {
					success: true,
					hasActiveFreeze: true,
					token: {
						id: "tok-1",
						token: "PFT-1",
						policyKind: "standard_30_days",
						lockedAt: "2026-12-01T10:00:00.000Z",
						validUntil: "2026-12-31T10:00:00.000Z",
						isExpired: false,
						isPriceLocked: true,
						daysRemaining: 20,
						inflationThresholdPercent: 10,
						status: "active",
					},
				},
				priceFrozenUntilLabel: "31.12.2026",
				priceFreezeError: null,
				isFreezingPrice: false,
				selectedPolicy: "standard_30_days",
				onSelectPolicy: () => {},
				onFreezePrice: () => {},
				onRefreshStatus: () => {},
			}),
		);
		assert.ok(activeHtml.includes("Цена зафиксирована до 31.12.2026"));
		assert.ok(activeHtml.includes("осталось 20 дн."));

		const draftHtml = renderToStaticMarkup(
			React.createElement(StudioPriceFreezeBar, {
				isOpen: true,
				hasSavedServerPlan: false,
				priceFreezeStatus: null,
				priceFrozenUntilLabel: null,
				priceFreezeError: "Сбой сети",
				isFreezingPrice: false,
				selectedPolicy: "standard_30_days",
				onSelectPolicy: () => {},
				onFreezePrice: () => {},
				onRefreshStatus: () => {},
			}),
		);
		assert.ok(draftHtml.includes("Сначала сохраните план"));
		assert.ok(draftHtml.includes("Сбой сети"));

		const expiredHtml = renderToStaticMarkup(
			React.createElement(StudioPriceFreezeBar, {
				isOpen: true,
				hasSavedServerPlan: true,
				priceFreezeStatus: {
					success: true,
					hasActiveFreeze: false,
					token: {
						id: "tok-exp",
						token: "PFT-EXP",
						policyKind: "standard_30_days",
						lockedAt: "2026-10-01T10:00:00.000Z",
						validUntil: "2026-10-31T10:00:00.000Z",
						isExpired: true,
						isPriceLocked: false,
						daysRemaining: 0,
						inflationThresholdPercent: 10,
						status: "expired",
					},
				},
				priceFrozenUntilLabel: "31.10.2026",
				priceFreezeError: null,
				isFreezingPrice: false,
				selectedPolicy: "standard_30_days",
				onSelectPolicy: () => {},
				onFreezePrice: () => {},
				onRefreshStatus: () => {},
			}),
		);
		assert.ok(expiredHtml.includes("Срок фиксации истёк 31.10.2026"));
		assert.equal(expiredHtml.includes("Цена зафиксирована до"), false);
	});

	it("5. StudioDoctorDiscountBar renders 3 discount modes, retry button, and preserves on_selection", () => {
		assert.equal(resolveDiscountModeForPreset("on_selection", 10), "on_selection");
		assert.equal(resolveDiscountModeForPreset("on_selection", 0), "on_selection");
		assert.equal(resolveDiscountModeForPreset("none", 0), "none");
		assert.equal(resolveDiscountModeForPreset("none", 10), "plan_fixed");
		assert.equal(resolveDiscountModeForPreset("plan_fixed", 15), "plan_fixed");

		const html = renderToStaticMarkup(
			React.createElement(StudioDoctorDiscountBar, {
				isDiscountBarOpen: true,
				doctorDiscountPercent: 10,
				setDoctorDiscountPercent: () => {},
				discountMode: "on_selection",
				onChangeDiscountMode: () => {},
				onRetryDiscountMode: () => {},
				discountModeError: "Ошибка сохранения режима",
				isUpdatingDiscountMode: false,
				hasSavedServerPlan: true,
			}),
		);
		assert.ok(html.includes('data-testid="discount-mode-plan-fixed"'));
		assert.ok(html.includes('data-testid="discount-mode-on-selection"'));
		assert.ok(html.includes('data-testid="discount-mode-none"'));
		assert.ok(html.includes('data-testid="retry-discount-mode-btn"'));
		assert.ok(html.includes("Ошибка сохранения режима"));
		assert.ok(html.includes("Повторить"));
	});

	it("6. StudioModalHeaderActions exposes mobile discount button + mobile overflow 'Ещё' trigger for print/sign/telegram and TreatmentPlanStudioModal exposes mobile bundles tab", () => {
		const headerHtml = renderToStaticMarkup(
			React.createElement(StudioModalHeaderActions, {
				depthMode: "express",
				setDepthMode: () => {},
				doctorDiscountPercent: 15,
				isDiscountBarOpen: false,
				setIsDiscountBarOpen: () => {},
				setIsPriceFreezeBarOpen: () => {},
				priceFreezeStatus: null,
				priceFrozenUntilLabel: null,
				handleExportPdf: () => {},
				onOpenSignature: () => {},
				onSendTelegramFollowup: () => {},
			}),
		);
		assert.ok(headerHtml.includes('data-testid="toggle-discount-mobile-btn"'));
		assert.ok(headerHtml.includes('data-testid="toggle-discount-btn"'));
		assert.ok(headerHtml.includes("Скидка врача 15%"));
		assert.ok(
			headerHtml.includes('data-testid="studio-header-more-btn"'),
			"Mobile overflow 'Ещё' button must expose print/sign/telegram actions on 390px",
		);
		assert.ok(headerHtml.includes("max-md:min-h-[44px]"));
		assert.ok(headerHtml.includes("aria-haspopup=\"menu\""));

		// Verify portal menu clamps horizontally and flips upward near viewport bottom (keyboard / short mobile screen)
		const normalPos = computeClampedPopoverPosition({
			triggerTop: 12,
			triggerBottom: 56,
			triggerRight: 382,
			viewportWidth: 390,
			viewportHeight: 844,
			menuHeight: 160,
		});
		assert.equal(normalPos.top, 62);
		assert.equal(normalPos.left, 162);

		const bottomEdgePos = computeClampedPopoverPosition({
			triggerTop: 760,
			triggerBottom: 804,
			triggerRight: 382,
			viewportWidth: 390,
			viewportHeight: 844,
			menuHeight: 180,
		});
		assert.equal(bottomEdgePos.top, 574, "Overflow menu near bottom edge must flip upward instead of clipping below viewport");
		assert.ok(bottomEdgePos.top + 180 <= 844 - 8);

		const modalHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlanStudioModal, {
				isOpen: true,
				onClose: () => {},
				patientId: PATIENT_ID,
				patientName: "Тестова Анна",
				initialDepthMode: "expert",
			}),
		);
		assert.ok(modalHtml.includes('data-testid="tab-clinical-bundles"'));
		assert.ok(modalHtml.includes('data-testid="tab-warranty-passport"'));
		assert.ok(modalHtml.includes('data-testid="tab-photo-protocol"'));
		assert.ok(modalHtml.includes('data-testid="tab-curator-assignment"'));
	});

	it("7. buildStagesFromRemotePlan recovers items without explicit stages rows and resets empty plans to []", () => {
		const orphanItemsStages = buildStagesFromRemotePlan({
			id: PLAN_ID,
			status: "Approved",
			stages: [],
			items: [
				{
					id: "it-1",
					phase: 2,
					toothNumber: 46,
					name: "Имплантация",
					price: 35000,
					quantity: 1,
				},
			],
		});
		assert.equal(orphanItemsStages.length, 1);
		assert.equal(orphanItemsStages[0]?.stageNumber, 2);
		assert.equal(orphanItemsStages[0]?.totalRub, 35000);
		assert.equal(orphanItemsStages[0]?.totalKopecks, 3500000);
		assert.equal(orphanItemsStages[0]?.items[0]?.name, "Имплантация");

		const emptyPlanStages = buildStagesFromRemotePlan({
			id: "33333333-3333-4333-8333-333333333333",
			status: "Draft",
			stages: [],
			items: [],
		});
		assert.deepEqual(emptyPlanStages, []);

		const singlePlanHtml = renderToStaticMarkup(
			React.createElement(StudioTiersAndStagesTab, {
				computedTiers: [
					{
						tierId: "optimum",
						title: "Оптимум",
						subtitle: "Тест",
						totalRub: 35000,
						totalKopecks: 3500000,
						warrantyYears: 3,
						isRecommended: true,
						stages: orphanItemsStages,
					},
				],
				activeTier: {
					tierId: "optimum",
					title: "Оптимум",
					subtitle: "Тест",
					totalRub: 35000,
					totalKopecks: 3500000,
					warrantyYears: 3,
					isRecommended: true,
					stages: orphanItemsStages,
				},
				selectedTierId: "optimum",
				onSelectTierId: () => {},
				expandedStageId: null,
				onToggleExpandStage: () => {},
				onSelectDiagnosisPreset: () => {},
				onResetToCanonical: () => {},
				savedPlansList: [{ id: PLAN_ID, name: "Комплексный план: Оптимум", status: "Approved" }],
				onSelectSavedPlanById: () => {},
				treatmentPlanId: PLAN_ID,
			}),
		);
		assert.equal(
			singlePlanHtml.includes("select-saved-treatment-plan"),
			false,
			"Zero-Noise: single saved plan must not render redundant plan selector",
		);
		assert.equal(singlePlanHtml.includes("Выберите план лечения"), false);

		const multiPlanHtml = renderToStaticMarkup(
			React.createElement(StudioTiersAndStagesTab, {
				computedTiers: [
					{
						tierId: "optimum",
						title: "Оптимум",
						subtitle: "Тест",
						totalRub: 35000,
						totalKopecks: 3500000,
						warrantyYears: 3,
						isRecommended: true,
						stages: orphanItemsStages,
					},
				],
				activeTier: {
					tierId: "optimum",
					title: "Оптимум",
					subtitle: "Тест",
					totalRub: 35000,
					totalKopecks: 3500000,
					warrantyYears: 3,
					isRecommended: true,
					stages: orphanItemsStages,
				},
				selectedTierId: "optimum",
				onSelectTierId: () => {},
				expandedStageId: null,
				onToggleExpandStage: () => {},
				onSelectDiagnosisPreset: () => {},
				onResetToCanonical: () => {},
				savedPlansList: [
					{ id: PLAN_ID, name: "Комплексный план: Оптимум", status: "Approved" },
					{ id: "01945000-0000-7000-8000-000000000999", name: "Альтернативный план", status: "Draft" },
				],
				onSelectSavedPlanById: () => {},
				treatmentPlanId: PLAN_ID,
			}),
		);
		assert.ok(multiPlanHtml.includes("select-saved-treatment-plan"));
		assert.ok(multiPlanHtml.includes("sm:max-w-[380px]"));
		assert.equal(multiPlanHtml.includes('class="w-48"'), false);
	});
});
