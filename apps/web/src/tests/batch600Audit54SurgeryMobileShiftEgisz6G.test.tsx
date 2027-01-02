/**
 * batch600Audit54SurgeryMobileShiftEgisz6G.test.tsx
 *
 * 6G behavioral + PostCSS AST test suite for Batch600:
 * 1. Surgery Hub: clinicTimezone diary formatting, zero "Хирург" phantom, fractional batch stock,
 *    StrictMode-pure state updates, surgeryHub.css tokens & 100dvh/100%.
 * 2. MobileShift RBAC SSOT, currency-aware cash presets (zero non-RU 3000 dogma),
 *    all 4 mobile sheets on ResponsiveModalSurface, and mobile-shift.css in @layer legacy.
 * 3. EgiszMonitor + egiszApi: <DenteSelect> instead of raw UUID input, no clinicalAutonomy+disabled,
 *    honest status/logs/send HTTP wrappers, Idempotency-Key UUIDv7.
 * 4. DenteDropdownMenu: isDropdownKeyEventInScope capture keydown guard.
 * 5. hardwareDrawerBackdrops.css: low-spec scoping of payment/shift backdrops.
 * 6. doctorShiftClose/*: exact sumKopecks total, non-RU currency rendering, zero "Соло"/"Отправка..."/"main_cashier"/"today"/"ПЭП".
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import {
	ClinicLocaleProvider,
	createI18nStore,
	loadLocaleDictionary,
	type SupportedUiLocale,
} from "../i18n";
import { setRuntimeDemoMode } from "../lib/demoMode";
import {
	fetchEgiszIntegrationStatusRawApi,
	fetchEgiszPatientLogsRawApi,
	sendEgiszVisitRawApi,
} from "../services/egiszApi";
import { StaffActionAuditService } from "../services/audit/staffActionAuditService";
import { EgiszMonitor } from "../components/EgiszMonitor";
import { isDropdownKeyEventInScope } from "../components/ui/DenteDropdownMenu";
import {
	buildSurgicalDiaryEntry,
	getSurgeryDefaultBatches,
} from "../components/surgery/surgeryCatalogData";
import { buildSurgeryDiaryText } from "../components/surgery/surgeryProtocolHelpers";
import { SURGERY_SCENARIOS } from "../components/surgery/surgeryCatalogData";
import {
	canUseMobileShiftPaymentTab,
	canViewMobileShiftCashDrawer,
	getCashInQuickPresets,
} from "../components/shift/mobileCockpit/mobileShiftRbac";
import { MobileShiftCashInSheet } from "../components/shift/mobileCockpit/MobileShiftCashInSheet";
import { MobileShiftCashOutSheet } from "../components/shift/mobileCockpit/MobileShiftCashOutSheet";
import { MobileShiftConsumablesSheet } from "../components/shift/mobileCockpit/MobileShiftConsumablesSheet";
import { MobileInventoryInboundDrawer } from "../components/inventory/MobileInventoryInboundDrawer";
import { DoctorShiftCloseBreakdownCard } from "../components/shift/doctorShiftClose/DoctorShiftCloseBreakdownCard";
import { DoctorShiftCloseCompensationModel } from "../components/shift/doctorShiftClose/DoctorShiftCloseCompensationModel";
import { DoctorShiftCloseFooter } from "../components/shift/doctorShiftClose/DoctorShiftCloseFooter";
import { DoctorShiftCloseReconciliationCard } from "../components/shift/doctorShiftClose/DoctorShiftCloseReconciliationCard";
import { DoctorShiftCloseVisitsSection } from "../components/shift/doctorShiftClose/DoctorShiftCloseVisitsSection";
import { useDoctorShiftCloseModalLogic } from "../components/shift/doctorShiftClose/useDoctorShiftCloseModalLogic";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SURGERY_CSS = readFileSync(path.join(WEB_SRC, "components/surgery/surgeryHub.css"), "utf8");
const BACKDROPS_CSS = readFileSync(
	path.join(WEB_SRC, "styles/hardwareStyles/hardwareDrawerBackdrops.css"),
	"utf8",
);
const INDEX_CSS = readFileSync(path.join(WEB_SRC, "styles/index.css"), "utf8");

function cleanHtml(raw: string): string {
	return raw.replace(/<!--.*?-->/g, "").replace(/\u00a0/g, " ").replace(/\s+/g, " ");
}

function captureHook<T>(hookFn: () => T): T {
	let captured: T | undefined;
	const Harness: React.FC = () => {
		captured = hookFn();
		return null;
	};
	renderToStaticMarkup(React.createElement(Harness));
	if (captured === undefined) {
		throw new Error("Hook did not run");
	}
	return captured;
}

async function makeLocaleStore(
	locale: SupportedUiLocale,
	currencyCode: "RUB" | "USD" | "KWD" | "KZT",
	countryCode: "RU" | "US" | "KW" | "KZ",
) {
	const [ruDict, targetDict] = await Promise.all([
		loadLocaleDictionary("ru-RU"),
		loadLocaleDictionary(locale),
	]);
	const store = createI18nStore({
		staffUiLocale: locale,
		clinicDefaultLocale: locale,
		patientPreferredLocale: locale,
		currencyCode,
		countryCode,
	});
	store.registerDictionary("ru-RU", ruDict);
	store.registerDictionary(locale, targetDict);
	return store;
}

describe("Batch600 — Audit54 Surgery, MobileShift, EgiszMonitor, Dropdown, Backdrops & doctorShiftClose", () => {
	const origFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = origFetch;
		setRuntimeDemoMode(null);
	});

	it("1. Surgery Hub: clinicTimezone diary formatting, zero 'Хирург' phantom, honest stock qty, and clean surgeryHub.css tokens", () => {
		const midnightUtc = "2026-12-31T20:30:00.000Z";
		const mskDiary = buildSurgicalDiaryEntry({
			toothFdi: 46,
			doctorName: "   ",
			protocolText: "Тестовый ход операции.",
			clinicTimezone: "Europe/Moscow",
			clinicLocale: "ru-RU",
			referenceDate: midnightUtc,
		});
		const vladDiary = buildSurgicalDiaryEntry({
			toothFdi: 46,
			doctorName: "Д-р Громов",
			protocolText: "Тестовый ход операции.",
			clinicTimezone: "Asia/Vladivostok",
			clinicLocale: "ru-RU",
			referenceDate: midnightUtc,
		});
		assert.ok(mskDiary.includes("31.12.2026"), `Expected MSK 31.12.2026, got: ${mskDiary}`);
		assert.ok(vladDiary.includes("01.01.2027"), `Expected Vladivostok 01.01.2027, got: ${vladDiary}`);
		assert.equal(mskDiary.includes("Хирург"), false, "Must never invent phantom 'Хирург'");
		assert.ok(vladDiary.includes("Врач: Д-р Громов"));

		const protoText = buildSurgeryDiaryText({
			activeScenario: "extraction",
			scenarioConfig: SURGERY_SCENARIOS.extraction,
			toothFdi: 36,
			selectedTeeth: [36],
			getToothSpec: () => ({
				diameterMm: 0,
				lengthMm: 0,
				torqueNcm: 0,
				isqValue: 0,
				capType: "",
				lotNumber: "",
				serialNumber: "",
				catalogArticle: "",
			}),
			doctorName: "Врач Тест",
			patientName: "Пациент Тест",
			selectedBrand: "",
			diameterMm: 0,
			lengthMm: 0,
			catalogArticle: "",
			lotNumber: "",
			torqueNcm: 0,
			isqValue: 0,
			boneDensity: "",
			capType: "",
			selectedSuture: "",
			clinicTimezone: "Asia/Vladivostok",
			clinicLocale: "ru-RU",
		});
		assert.ok(protoText.includes("Медкарта") || protoText.includes("Медицинская карта"));

		setRuntimeDemoMode(false);
		assert.deepEqual(getSurgeryDefaultBatches(), []);
		setRuntimeDemoMode(true);
		const demoBatches = getSurgeryDefaultBatches();
		assert.ok(demoBatches.length > 0);
		for (const batch of demoBatches) {
			assert.equal(Number.isFinite(batch.availableQuantity), true);
			assert.equal(batch.availableQuantity >= 0, true);
		}

		const surgeryAst = postcss.parse(SURGERY_CSS);
		const backdropDecls = new Map<string, string>();
		const chipActiveDecls = new Map<string, string>();
		const primaryHoverDecls = new Map<string, string>();
		surgeryAst.walkRules((rule) => {
			if (rule.selector === ".surgery-hub-modal-backdrop") {
				rule.walkDecls((d) => backdropDecls.set(d.prop, d.value.trim()));
			}
			if (rule.selector === ".surgery-scenario-chip.active") {
				rule.walkDecls((d) => chipActiveDecls.set(d.prop, d.value.trim()));
			}
			if (rule.selector === ".surgery-primary-cta:hover") {
				rule.walkDecls((d) => primaryHoverDecls.set(d.prop, d.value.trim()));
			}
		});
		assert.equal(backdropDecls.get("height"), "100dvh");
		assert.equal(backdropDecls.get("width"), "100%");
		assert.equal(chipActiveDecls.get("background"), "var(--teal-soft)");
		assert.equal(primaryHoverDecls.get("background"), "var(--primary-hover)");
		assert.equal(SURGERY_CSS.includes("#0284c7"), false);
		assert.equal(SURGERY_CSS.includes("rgba(14, 165, 233"), false);
	});

	it("2. MobileShift RBAC SSOT, currency-aware presets, ResponsiveModalSurface sheets & @layer legacy import", async () => {
		// DoctorShift cash drawer visibility respects F13 (owner/solo_doctor/head_doctor/doctor excluded)
		for (const role of ["owner", "solo_doctor", "head_doctor", "doctor", "assistant", "senior_nurse", "curator", "marketer", "dental_technician", undefined] as const) {
			assert.equal(canViewMobileShiftCashDrawer(role), false, `Cash drawer must be hidden for ${String(role)}`);
		}
		for (const role of ["admin", "administrator", "senior_admin", "registrar", "cashier", "accountant"] as const) {
			assert.equal(canViewMobileShiftCashDrawer(role), true, `Cash drawer must be visible for ${role}`);
		}
		// Payment tab includes owner/solo_doctor/front-desk/cashier/admin/accountant, excludes non-cash roles
		for (const role of ["owner", "solo_doctor", "admin", "administrator", "senior_admin", "registrar", "cashier", "accountant"] as const) {
			assert.equal(canUseMobileShiftPaymentTab(role), true, `Payment tab must be visible for ${role}`);
		}
		assert.equal(canUseMobileShiftPaymentTab("doctor", "solo_doctor"), true);
		for (const role of ["doctor", "head_doctor", "assistant", "senior_nurse", "curator", "marketer", "dental_technician", undefined] as const) {
			assert.equal(canUseMobileShiftPaymentTab(role, "small_clinic"), false, `Payment tab must be hidden for ${String(role)}`);
		}

		// Quick presets differ by currency and never leak RU 3000 to non-RU
		assert.deepEqual(getCashInQuickPresets("RUB"), [1000, 3000, 5000, 10000]);
		assert.deepEqual(getCashInQuickPresets("USD"), [20, 50, 100, 200]);
		assert.deepEqual(getCashInQuickPresets("KWD"), [5, 10, 20, 50]);
		assert.deepEqual(getCashInQuickPresets("ARS"), []);

		const usdStore = await makeLocaleStore("en-US", "USD", "US");
		const cashInUsdHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(
					ClinicLocaleProvider,
					{ store: usdStore },
					React.createElement(MobileShiftCashInSheet, {
						isOpen: true,
						onClose: () => {},
						cashInAmount: 0,
						setCashInAmount: () => {},
						cashInReason: "",
						setCashInReason: () => {},
						isSubmittingCashIn: false,
						handleConfirmCashIn: () => {},
					}),
				),
			),
		);
		assert.ok(cashInUsdHtml.includes('data-dente-modal-surface="true"'));
		assert.ok(cashInUsdHtml.includes('data-testid="sheet-cash-in"'));
		assert.equal(cashInUsdHtml.includes("mobile-shift-sheet-overlay"), false);
		assert.equal(cashInUsdHtml.includes("3,000"), false);
		assert.equal(cashInUsdHtml.includes("10,000"), false);
		assert.ok(cashInUsdHtml.includes("$20"));

		const cashOutNoFloatHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(
					ClinicLocaleProvider,
					{ store: usdStore },
					React.createElement(MobileShiftCashOutSheet, {
						isOpen: true,
						onClose: () => {},
						cashInDrawerRub: 500,
						cardSumRub: 200,
						sbpSumRub: 0,
						cashOutMode: "keep_float",
						setCashOutMode: () => {},
						isSubmittingCashOut: false,
						handleConfirmCashOutAndZReport: () => {},
					}),
				),
			),
		);
		assert.ok(cashOutNoFloatHtml.includes('data-dente-modal-surface="true"'));
		assert.equal(cashOutNoFloatHtml.includes("mobile-shift-sheet-overlay"), false);
		assert.equal(cashOutNoFloatHtml.includes("3,000"), false);
		assert.equal(cashOutNoFloatHtml.includes("3 000"), false);
		assert.ok(cashOutNoFloatHtml.includes("Оставить размен в кассе"));

		const consumablesHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(
					ClinicLocaleProvider,
					{ store: usdStore },
					React.createElement(MobileShiftConsumablesSheet, {
						isOpen: true,
						onClose: () => {},
						consumables: [],
						handleAdjustConsumable: () => {},
					}),
				),
			),
		);
		assert.ok(consumablesHtml.includes('data-dente-modal-surface="true"'));
		assert.ok(consumablesHtml.includes('data-testid="sheet-shift-consumables"'));
		assert.equal(consumablesHtml.includes("mobile-shift-sheet-overlay"), false);

		const inboundHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(MobileInventoryInboundDrawer, {
					isOpen: true,
					onClose: () => {},
					drawerTargetItem: null,
					items: [],
					drawerQuantity: 1,
					setDrawerQuantity: () => {},
					drawerLotNumber: "",
					setDrawerLotNumber: () => {},
					drawerExpDate: "",
					setDrawerExpDate: () => {},
					onSelectTargetItem: () => {},
					onSubmitInbound: () => {},
					isSubmittingInbound: false,
					triggerHaptic: () => {},
				}),
			),
		);
		assert.ok(inboundHtml.includes('data-dente-modal-surface="true"'));
		assert.ok(inboundHtml.includes('data-testid="mobile-inventory-drawer"'));
		assert.equal(inboundHtml.includes("mobile-inventory-drawer-surface"), false);
		assert.equal(inboundHtml.includes("mobile-inventory-drawer-overlay"), false);

		assert.match(INDEX_CSS, /@import\s+"\.\/modules\/mobile-shift\.css"\s+layer\(legacy\);/);
	});

	it("3. EgiszMonitor renders DenteSelect instead of raw UUID input and egiszApi wraps status/logs/send cleanly", async () => {
		const mockAuth: Partial<AppLogicContextType> = {
			auth: {
				denteClinicalReadHeaders: () => ({ Authorization: "Bearer staff-token" }),
				denteClinicalMutationHeaders: () => ({ Authorization: "Bearer staff-token" }),
			} as AppLogicContextType["auth"],
		};
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const html = cleanHtml(
			renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: queryClient },
					React.createElement(
						AppLogicProvider,
						{ value: mockAuth },
						React.createElement(EgiszMonitor, { patientId: "", visitId: "", secondaryActionOnly: true }),
					),
				),
			),
		);
		assert.ok(html.includes('data-testid="egisz-monitor-visit-id-input"'));
		assert.equal(html.includes("<input"), false, "Must render DenteSelect trigger, not raw text UUID input");
		assert.ok(html.includes("Сначала откройте карту пациента"));

		const capturedCalls: Array<{ url: string; method: string; headers: Headers }> = [];
		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			capturedCalls.push({
				url,
				method: init?.method ?? "GET",
				headers: new Headers(init?.headers),
			});
			if (url.includes("/integration-status")) {
				return new Response(JSON.stringify({ success: true, data: { configured: false } }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (url.includes("/api/egisz/logs/")) {
				return new Response(JSON.stringify({ error: "Not Found" }), { status: 404 });
			}
			return new Response("", { status: 422 });
		};

		const statusRes = await fetchEgiszIntegrationStatusRawApi();
		assert.equal(statusRes.ok, true);
		assert.deepEqual(statusRes.payload, { configured: false });

		const logsRes = await fetchEgiszPatientLogsRawApi("pat/1");
		assert.equal(logsRes.ok, false);
		assert.equal(logsRes.status, 404);
		assert.equal(logsRes.payload, null);
		assert.ok(capturedCalls[1]?.url.includes("/api/egisz/logs/pat%2F1"));

		const sendRes = await sendEgiszVisitRawApi({ patientId: "p-1", visitId: "v-1" });
		assert.equal(sendRes.ok, false);
		assert.equal(sendRes.status, 422);
		assert.equal(capturedCalls[2]?.method, "POST");
		assert.ok(capturedCalls[2]?.headers.get("Idempotency-Key")?.length);
		assert.equal(capturedCalls[2]?.headers.get("Content-Type"), "application/json");
	});

	it("4. DenteDropdownMenu capture keydown guard ignores events outside menu/trigger", () => {
		const hadNode = Object.prototype.hasOwnProperty.call(globalThis, "Node");
		const prevNode: unknown = Reflect.get(globalThis, "Node");
		class FakeNode {}
		Reflect.set(globalThis, "Node", FakeNode);
		try {
			const menuTarget = new FakeNode();
			const triggerTarget = new FakeNode();
			const externalInputTarget = new FakeNode();
			const menuEl = { contains: (n: unknown) => n === menuTarget };
			const triggerEl = { contains: (n: unknown) => n === triggerTarget };

			assert.equal(isDropdownKeyEventInScope(menuTarget, menuEl, triggerEl), true);
			assert.equal(isDropdownKeyEventInScope(triggerTarget, menuEl, triggerEl), true);
			assert.equal(isDropdownKeyEventInScope(externalInputTarget, menuEl, triggerEl), false);
			assert.equal(isDropdownKeyEventInScope(null, menuEl, triggerEl), false);
		} finally {
			if (hadNode) {
				Reflect.set(globalThis, "Node", prevNode);
			} else {
				Reflect.deleteProperty(globalThis, "Node");
			}
		}
	});

	it("5. hardwareDrawerBackdrops.css scopes payment/shift backdrop rules strictly to low-spec selectors", () => {
		const ast = postcss.parse(BACKDROPS_CSS);
		const checked: string[] = [];
		ast.walkRules((rule) => {
			for (const rawSel of rule.selector.split(",")) {
				const sel = rawSel.trim();
				if (
					sel.includes("payment-modal-backdrop") ||
					sel.includes("payment-modal-studio") ||
					sel.includes("shift-close-zreport-modal")
				) {
					checked.push(sel);
					const isLowSpec =
						sel.includes("low-spec-mode") ||
						sel.includes('data-hardware-tier="low"') ||
						sel.includes('data-low-spec="true"') ||
						sel.includes('data-perf="low"');
					assert.equal(isLowSpec, true, `Selector must be low-spec scoped: ${sel}`);
					if (sel.includes("payment-modal-studio") || sel.includes("shift-close-zreport-modal")) {
						assert.ok(
							sel.includes(':not([data-dente-modal-surface="true"]):not([role="dialog"])'),
							`Dialog surface testid must be excluded: ${sel}`,
						);
					}
				}
			}
		});
		assert.equal(checked.length, 12);
	});

	it("6. doctorShiftClose/* uses exact sumKopecks, non-RU currency, clean copy, and zero 'main_cashier'/'today' stubs", () => {
		const origLogShiftClose = StaffActionAuditService.logShiftClose;
		const loggedCalls: Array<Record<string, unknown>> = [];
		StaffActionAuditService.logShiftClose = (params) => {
			loggedCalls.push({ ...params });
			return null;
		};
		try {
			const stateNoCashbox = captureHook(() =>
				useDoctorShiftCloseModalLogic({
					shiftStats: {
						totalAppointments: 2,
						completedCount: 2,
						inProgressCount: 0,
						totalRevenueRub: 0,
						doctorCommissionPct: 20,
						estimatedDoctorPayoutRub: 0,
						hasActiveOvertime: false,
						cashBreakdown: { cashRub: 0.1, cardRub: 0.2, sbpRub: 0, depositRub: 0 },
					},
					onConfirmClose: () => {},
				}),
			);
			assert.equal(stateNoCashbox.effectiveTotalCashRub, 0.3, "sumKopecks avoids 0.30000000000000004 float drift");
			stateNoCashbox.handleConfirm();
			assert.equal(loggedCalls.length, 0, "Must not fabricate main_cashier when cashboxName/cashRegisterId missing");

			const stateWithCashbox = captureHook(() =>
				useDoctorShiftCloseModalLogic({
					cashRegisterId: "kkt-07",
					shiftNumber: 12,
					shiftStats: {
						totalAppointments: 1,
						completedCount: 1,
						inProgressCount: 0,
						totalRevenueRub: 1000,
						doctorCommissionPct: 25,
						estimatedDoctorPayoutRub: 250,
						hasActiveOvertime: false,
					},
					onConfirmClose: () => {},
				}),
			);
			stateWithCashbox.handleConfirm();
			assert.equal(loggedCalls.length, 1);
			assert.equal(loggedCalls[0]?.cashRegisterId, "kkt-07");
			assert.equal(loggedCalls[0]?.shiftNumber, 12);
		} finally {
			StaffActionAuditService.logShiftClose = origLogShiftClose;
		}

		const compHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(DoctorShiftCloseCompensationModel, {
					shiftStats: {
						totalAppointments: 1,
						completedCount: 1,
						inProgressCount: 0,
						totalRevenueRub: 1000,
						doctorCommissionPct: 0,
						estimatedDoctorPayoutRub: 0,
						hasActiveOvertime: false,
					},
					compensationModel: "chair_rental",
					onSetCompensationModel: () => {},
					commissionPct: 0,
					onSetCommissionPct: () => {},
					labDeductionsRub: 100,
					onSetLabDeductionsRub: () => {},
					fixedRentRub: 200,
					onSetFixedRentRub: () => {},
					baseSalaryRub: 0,
					onSetBaseSalaryRub: () => {},
					calculatedPayoutRub: 700,
					currencyCode: "USD",
					locale: "en-US",
				}),
			),
		);
		assert.ok(compHtml.includes("Аренда кресла (фикс)"));
		assert.equal(compHtml.includes("Соло"), false);
		assert.ok(compHtml.includes("$700"));
		assert.equal(compHtml.replace(/<[^>]+>/g, " ").includes("₽"), false);

		const breakdownHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(DoctorShiftCloseBreakdownCard, {
					cashRub: 1000,
					cardRub: 2000,
					sbpRub: 0,
					depositRub: 500,
					effectiveTotalCashRub: 3500,
					currencyCode: "KZT",
				}),
			),
		);
		assert.ok(breakdownHtml.includes("Зачёт депозитов"));
		assert.equal(breakdownHtml.includes("₽"), false);

		const footerHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(DoctorShiftCloseFooter, {
					onPrintShiftStatement: () => {},
					onSendTelegramSummary: () => {},
					isSendingTelegram: true,
					onClose: () => {},
					onConfirmClose: () => {},
				}),
			),
		);
		assert.ok(footerHtml.includes("Отправляем"));
		assert.equal(footerHtml.includes("Отправка..."), false);

		const recHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(DoctorShiftCloseReconciliationCard, {
					cashRub: 1000,
					countedCashRub: 900,
					onSetCountedCashRub: () => {},
					cashboxName: "Касса 1",
					printZReport: true,
					onSetPrintZReport: () => {},
					printShiftSummary: true,
					onSetPrintShiftSummary: () => {},
				}),
			),
		);
		assert.ok(recHtml.includes("пересчёт"));
		assert.ok(recHtml.includes("Z-отчёт"));
		assert.equal(recHtml.includes("Мягкая толерантность"), false);

		const visitsHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(DoctorShiftCloseVisitsSection, {
					shiftStats: {
						totalAppointments: 3,
						completedCount: 2,
						inProgressCount: 1,
						totalRevenueRub: 0,
						doctorCommissionPct: null,
						estimatedDoctorPayoutRub: 0,
						hasActiveOvertime: false,
					},
					emrSigned: 1,
					emrPending: 1,
				}),
			),
		);
		assert.ok(visitsHtml.includes("Приём пациентов"));
		assert.ok(visitsHtml.includes("Подписано"));
		assert.equal(visitsHtml.includes("ПЭП"), false);
	});
});
