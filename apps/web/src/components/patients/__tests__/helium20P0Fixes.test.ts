import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import "../../../../testCssStub.mjs";
import { getWhatsappTemplateText } from "../whatsapp/whatsappTemplates.js";
import { resolvePatientsHashRouteFlags } from "../patientsViewModules/usePatientsRouteAndEvents.js";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore.js";
import { emitClinicEvent } from "../../../lib/clinicEventBus.js";
import { buildZReportPrintData, type CashShiftRecord } from "../../shift/shiftCatalogData.js";
import { ShiftZReportPreview } from "../../shift/studio/ShiftZReportPreview.js";
import { CashShiftJournalView, type CashShiftItem } from "../../shift/CashShiftJournalView.js";
import { FinanceCashboxSection, type FinanceCashboxSectionState } from "../../../views/financeView/FinanceCashboxSection.js";
import {
	buildPendingCheckoutStorageKey,
	readScopedPendingCheckout,
	clearScopedPendingCheckout,
} from "../../../views/financeView/hooks/useFinancePendingCheckoutAndPayment.js";
import { buildCashShiftStorageKey } from "../../../views/financeView/hooks/useFinanceCashShift.js";
import { CashRegisterStudioModal } from "../../cashbox/CashRegisterStudioModal.js";
import { hydratePatientsFromKeysetItems } from "../../../lib/query/usePatientsQuery.js";

function createTestShiftRecord(overrides: Partial<CashShiftRecord> = {}): CashShiftRecord {
	return {
		id: "sh-test-1",
		shiftNumber: 7,
		status: "closed",
		openedAt: "2026-12-20T06:00:00.000Z",
		closedAt: "2026-12-20T17:00:00.000Z",
		cashierId: "usr-1",
		cashierFullName: "Петрова Мария",
		clinicLegalName: "ООО «Тестовая Клиника»",
		cashboxModel: "Основная касса",
		initialChangeFundKopecks: 500000,
		revenue: {
			cashKopecks: 1000000,
			cardKopecks: 2000000,
			sbpKopecks: 0,
			depositKopecks: 0,
		},
		totalRevenueKopecks: 3000000,
		countedCashKopecks: 1500000,
		expectedCashInDrawerKopecks: 1500000,
		cashDiscrepancyKopecks: 0,
		isBalanced: true,
		isTerminalReconciled: true,
		encashmentKopecks: 1000000,
		retainedChangeFundKopecks: 500000,
		ofdStatus: "pending",
		zReportNumber: "Z-7",
		doctorsEarnings: [],
		...overrides,
	};
}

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
			return map.get(key) ?? null;
		},
		key(index: number) {
			return Array.from(map.keys())[index] ?? null;
		},
		removeItem(key: string) {
			map.delete(key);
		},
		setItem(key: string, value: string) {
			map.set(key, value);
		},
	};
}

describe("Helium-20 P0 fixes: Recalls, Cashbox, Z-Report, WhatsApp, Storage Scope", () => {
	it("1. Recalls Hub opens via modal orchestrator on patient:open-recalls-hub event", () => {
		const store = useModalOrchestratorStore.getState();
		store.closeAll();
		assert.equal(useModalOrchestratorStore.getState().active, null);

		emitClinicEvent("patient:open-recalls-hub", { patientId: "pat-recall-42" });
		const active = useModalOrchestratorStore.getState().active;
		assert.equal(active?.kind, "recalls");
		if (active?.kind === "recalls") {
			assert.equal(active.patientId, "pat-recall-42");
		}
		store.closeAll();
	});

	it("2. resolvePatientsHashRouteFlags ignores doc=tax_deduction:family and matches explicit family/recall subTabs", () => {
		const taxFlag = resolvePatientsHashRouteFlags("#documents?doc=tax_deduction:family");
		assert.equal(taxFlag.openFamilyWallet, false);
		assert.equal(taxFlag.openRecalls, false);

		const familySubTab = resolvePatientsHashRouteFlags("#patients?subTab=family-wallet&patientId=p-1");
		assert.equal(familySubTab.openFamilyWallet, true);
		assert.equal(familySubTab.patientId, "p-1");

		const recallSubTab = resolvePatientsHashRouteFlags("#patients?subTab=recalls&patientId=p-2");
		assert.equal(recallSubTab.openRecalls, true);
		assert.equal(recallSubTab.patientId, "p-2");
	});

	it("3. whatsappTemplates route never leaks fake Lenin st. or dente.clinic/contacts", () => {
		const emptyRoute = getWhatsappTemplateText("route", {
			nameHint: "Анна",
			clinicName: "Улыбка Плюс",
		});
		assert.ok(!emptyRoute.includes("ул. Ленина, д. 10"));
		assert.ok(!emptyRoute.includes("dente.clinic/contacts"));
		assert.ok(emptyRoute.includes("Улыбка Плюс"));

		const realRoute = getWhatsappTemplateText("route", {
			nameHint: "Анна",
			clinicName: "Улыбка Плюс",
			clinicAddress: "г. Казань, ул. Баумана, д. 5",
			directionsNote: "Вход со стороны сквера",
			mapUrl: "https://example.org/map",
		});
		assert.ok(realRoute.includes("г. Казань, ул. Баумана, д. 5"));
		assert.ok(realRoute.includes("Вход со стороны сквера"));
		assert.ok(realRoute.includes("https://example.org/map"));
	});

	it("4. ShiftZReportPreview and buildZReportPrintData never invent INN/address/KKT/FN or OFD delivery outside demo", () => {
		const pendingShift = createTestShiftRecord({ ofdStatus: "pending" });
		const pendingZ = buildZReportPrintData(pendingShift);
		assert.equal(pendingZ.inn, "");
		assert.equal(pendingZ.clinicAddress, "");
		assert.equal(pendingZ.kktSerialNumber, "");
		assert.equal(pendingZ.fnSerialNumber, "");
		assert.equal(pendingZ.isFiscalized, false);

		const pendingHtml = renderToStaticMarkup(React.createElement(ShiftZReportPreview, { shift: pendingShift }));
		assert.ok(!pendingHtml.includes("7701234567"));
		assert.ok(!pendingHtml.includes("ул. Стоматологическая, д. 12"));
		assert.ok(!pendingHtml.includes("ОФД: Доставлен"));
		assert.ok(pendingHtml.includes("ОФД: Ожидает"));

		const errorShift = createTestShiftRecord({ ofdStatus: "error" });
		const errorHtml = renderToStaticMarkup(React.createElement(ShiftZReportPreview, { shift: errorShift }));
		assert.ok(errorHtml.includes("ОФД: Ошибка отправки"));
		assert.ok(!errorHtml.includes("ОФД: Доставлен"));
	});

	it("5. CashShiftJournalView renders honest error+retry and non-delivered OFD badges on desktop & mobile", () => {
		const errorHtml = renderToStaticMarkup(
			React.createElement(CashShiftJournalView, {
				clinicName: "Тест Клиника",
				initialShifts: [],
				initialLoadError: "Не удалось загрузить журнал кассовых смен. Попробуйте повторить запрос.",
			}),
		);
		assert.ok(errorHtml.includes("data-testid=\"cash-shifts-error-state\""));
		assert.ok(errorHtml.includes("Повторить"));
		assert.ok(!errorHtml.includes("data-testid=\"cash-shifts-empty-state\""));

		const pendingShift: CashShiftItem = {
			id: "s-pending",
			shiftNumber: 12,
			status: "closed",
			openedAt: "2026-12-20T06:00:00.000Z",
			closedAt: "2026-12-20T17:00:00.000Z",
			cashierName: "Сидорова О.",
			startBalanceRub: 2000,
			closingBalanceRub: 5000,
			incomeTotalRub: 10000,
			expenseTotalRub: 0,
			incomeCashRub: 3000,
			incomeElectronicRub: 7000,
			incomeSbpRub: 0,
			advanceOffsetRub: 0,
			ofdStatus: "error",
			zReportNumber: "Z-12",
		};
		const listHtml = renderToStaticMarkup(
			React.createElement(CashShiftJournalView, {
				clinicName: "Тест Клиника",
				initialShifts: [pendingShift],
			}),
		);
		assert.ok(listHtml.includes("ОФД: Ошибка"));
		assert.ok(!listHtml.includes("ОФД: Доставлен"));
	});

	it("6. FinanceCashboxSection renders cleanly and CashRegisterStudioModal respects isShiftOpen={false}", () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(CashRegisterStudioModal, {
				isOpen: true,
				onClose: () => {},
				mode: "checkout",
				isShiftOpen: false,
				shiftNumber: 9,
				cashierFullName: "Кассир Тест",
				totalDueKopecks: 500000n,
				patientId: "pat-1",
				patientName: "Тест Пациент",
			}),
		);
		assert.ok(closedHtml.includes("Смена закрыта · Кассир Тест"));
		assert.ok(!closedHtml.includes("Смена №9 активна"));

		const fakeState: FinanceCashboxSectionState = {
			effectivePatient: { id: "pat-1", fullName: "Тест Пациент", phone: "+79001112233", email: null, birthDate: null, allergies: null, medicalNotes: null, notes: null, gender: null, snils: null, inn: null, documentType: null, documentSeries: null, documentNumber: null, documentIssuedBy: null, documentIssuedAt: null, registrationAddress: null, representativeName: null, representativePhone: null, representativeRelation: null, balanceKopecks: 0, debtKopecks: 0, bonusPoints: 0, createdAt: "2026-12-20T00:00:00.000Z" },
			documentPatient: null,
			activePatient: null,
			paymentAmount: "5000",
			effectiveBillingSummary: null,
			isShiftOpen: false,
			shiftNumber: 9,
			handleOpenShift: async () => {},
			handleCloseShift: async () => {},
			handlePrintXReport: async () => {},
			paymentFiscalCashierName: "Кассир Тест",
			dashboard: null,
			setPaymentAmount: () => {},
			loadDashboard: async () => {},
		};
		const sectionHtml = renderToStaticMarkup(React.createElement(FinanceCashboxSection, { s: fakeState }));
		assert.ok(sectionHtml.includes("cash-shift-panel-container"));
	});

	it("7. cash shift and pending checkout storage keys are strictly scoped by orgId/branchId", () => {
		assert.equal(
			buildCashShiftStorageKey("dente_cash_shift_open", "org-a", "branch-1"),
			"dente_cash_shift_open:org-a:branch-1",
		);
		assert.notEqual(
			buildCashShiftStorageKey("dente_cash_shift_open", "org-a", "branch-1"),
			buildCashShiftStorageKey("dente_cash_shift_open", "org-b", "branch-1"),
		);
		assert.equal(buildPendingCheckoutStorageKey("org-a"), "dente_pending_checkout:org-a");
		assert.notEqual(buildPendingCheckoutStorageKey("org-a"), buildPendingCheckoutStorageKey("org-b"));

		const originalWindow = globalThis.window;
		const sessionStorage = createMemoryStorage();
		const localStorage = createMemoryStorage();
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { sessionStorage, localStorage },
		});
		try {
			sessionStorage.setItem(
				buildPendingCheckoutStorageKey("org-a"),
				JSON.stringify({ patientId: "p-a", patientName: "A", services: [], totalDueRub: 1000, organizationId: "org-a" }),
			);
			sessionStorage.setItem(
				buildPendingCheckoutStorageKey("org-b"),
				JSON.stringify({ patientId: "p-b", patientName: "B", services: [], totalDueRub: 2000, organizationId: "org-b" }),
			);
			assert.equal(readScopedPendingCheckout("org-a")?.patientId, "p-a");
			assert.equal(readScopedPendingCheckout("org-b")?.patientId, "p-b");
			clearScopedPendingCheckout("org-a");
			assert.equal(readScopedPendingCheckout("org-a"), null);
			assert.equal(readScopedPendingCheckout("org-b")?.patientId, "p-b");
		} finally {
			if (originalWindow === undefined) {
				Reflect.deleteProperty(globalThis, "window");
			} else {
				Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
			}
		}
	});

	it("8. hydratePatientsFromKeysetItems adds new keyset patients when dashboard.patients is empty", () => {
		const next = hydratePatientsFromKeysetItems(
			[],
			[
				{ id: "p-1", fullName: "Иванов Алексей", phone: "+79001112233", updatedAt: "2026-12-21T10:00:00.000Z" },
				{ id: "p-2", fullName: "Петрова Ольга", phone: "+79004445566", updatedAt: "2026-12-21T11:00:00.000Z" },
			],
			"org-1",
		);
		assert.equal(next.length, 2);
		assert.equal(next[0]?.id, "p-1");
		assert.equal(next[1]?.id, "p-2");
		assert.equal((next[0] as { fullName?: string } | undefined)?.fullName, "Иванов Алексей");
		assert.equal((next[0] as { organizationId?: string } | undefined)?.organizationId, "org-1");

		const updated = hydratePatientsFromKeysetItems(
			next,
			[{ id: "p-1", fullName: "Иванов Алексей С.", updatedAt: "2026-12-21T12:00:00.000Z" }],
			"org-1",
		);
		assert.equal(updated.length, 2);
		assert.equal(updated[0]?.id, "p-1");
		assert.equal(updated[0]?.updatedAt, "2026-12-21T12:00:00.000Z");
	});
});
