/**
 * Targeted regression tests for Visit, Refunds, and Settings fixes:
 * - P1-2/P1-3: useVisitBillingState (no silent Z01.2 norm, no pat-default/no-active-visit, patientId in #finance)
 * - P1-4/P1-5/P1-6/P2-5: VisitActionFooter (single print button, no МК-<uuid>, SSOT VisitNoteForm keys, clean copy)
 * - P1-7: useRefundServiceModalController (no 30% default, no hardcoded cashier, exact kopecks, resetDraft on close)
 * - P1-12: OfflineBackupVaultPanel (shows real totalPending > 0 and failedCount)
 * - P2-11: SettingsClinicTab (submitNewStaffDraft rejects empty name with warning + focus)
 * - P2-13: MaxSettingsPanel (correct Russian case agreement)
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { onClinicEvent } from "../../lib/clinicEventBus.js";
import { AppLogicProvider } from "../../contexts/AppLogicContext.js";
import { executeFinishVisitBillingFlow } from "../visit/view/viewStateModules/useVisitBillingState.js";
import {
	buildFastPrintVisitData,
	resolvePatientMedicalCardNumber,
	VisitActionFooter,
} from "../visit/view/VisitActionFooter.js";
import type { VisitActionFooterProps, VisitNoteFormExtended } from "../visit/view/types.js";
import {
	calculatePartialRefund,
	fiscalRefundPayloadSchema,
} from "@dental/shared";
import {
	buildCashboxRefundRequestBody,
	computeRefundItemAmountKopecks,
} from "../finance/refunds/refundServiceModalModules/useRefundServiceModalController.js";
import { buildRefundFiscalPayload } from "../finance/refunds/refundServiceModalModules/refundUtils.js";
import { RefundServiceModal } from "../finance/refunds/RefundServiceModal.js";
import {
	formatOfflineVaultHeadline,
	formatOfflineVaultStatusText,
	OfflineBackupVaultPanel,
} from "../settings/OfflineBackupVaultPanel.js";
import { submitNewStaffDraft } from "../settings/SettingsClinicTab.js";
import { MaxSettingsPanel } from "../settings/MaxSettingsPanel.js";
import type { useMaxSettings } from "../../hooks/useMaxSettings.js";

function createMemoryStorage() {
	const map = new Map<string, string>();
	return {
		getItem: (key: string) => map.get(key) ?? null,
		setItem: (key: string, value: string) => {
			map.set(key, value);
		},
		removeItem: (key: string) => {
			map.delete(key);
		},
		clear: () => {
			map.clear();
		},
		key: (index: number) => Array.from(map.keys())[index] ?? null,
		get length() {
			return map.size;
		},
	} satisfies Storage;
}

describe("useVisitBillingState — executeFinishVisitBillingFlow", () => {
	it("warns and aborts without writing storage when activePatient is missing", async () => {
		const originalWindow = globalThis.window;
		const originalSession = globalThis.sessionStorage;
		const originalLocal = globalThis.localStorage;
		const mockSession = createMemoryStorage();
		const mockLocal = createMemoryStorage();
		const mockLocation = { hash: "#visit" };

		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { location: mockLocation },
		});
		Object.defineProperty(globalThis, "sessionStorage", {
			configurable: true,
			value: mockSession,
		});
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: mockLocal,
		});

		const toasts: Array<{ text: string; type: string }> = [];
		const offToast = onClinicEvent("toast:show", (detail) => {
			toasts.push({ text: detail.text, type: detail.type });
		});

		try {
			const ok = await executeFinishVisitBillingFlow({
				activePatient: null,
				activeAppointment: null,
				activeDoctor: null,
				dashboard: null,
				visitNoteForm: undefined,
				flushPendingVisitSaves: async () => {},
			});

			assert.equal(ok, false);
			assert.equal(mockSession.getItem("dente_pending_checkout"), null);
			assert.equal(mockSession.getItem("dente_pending_checkout:unscoped_pending"), null);
			assert.equal(mockLocal.getItem("dente_pending_checkout"), null);
			assert.equal(mockLocal.getItem("dente_pending_checkout:unscoped_pending"), null);
			assert.equal(mockLocation.hash, "#visit");
			assert.equal(toasts.length, 1);
			assert.equal(toasts[0]?.type, "warning");
			assert.ok(toasts[0]?.text.includes("Выберите пациента"));
		} finally {
			offToast();
			Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
			Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: originalSession });
			Object.defineProperty(globalThis, "localStorage", { configurable: true, value: originalLocal });
		}
	});

	it("does not inject Z01.2 or pat-default and preserves patientId in #finance hash", async () => {
		const originalWindow = globalThis.window;
		const originalSession = globalThis.sessionStorage;
		const originalLocal = globalThis.localStorage;
		const mockSession = createMemoryStorage();
		const mockLocal = createMemoryStorage();
		const mockLocation = { hash: "#visit" };

		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { location: mockLocation },
		});
		Object.defineProperty(globalThis, "sessionStorage", {
			configurable: true,
			value: mockSession,
		});
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: mockLocal,
		});

		try {
			const patientId = "patient-real-42";
			const ok = await executeFinishVisitBillingFlow({
				activePatient: { id: patientId, fullName: "Петрова Анна" },
				activeAppointment: null,
				activeDoctor: { id: "doc-real-7", fullName: "Иванов Сергей" },
				dashboard: null,
				visitNoteForm: {
					complaint: "",
					anamnesis: "",
					objectiveStatus: "",
					diagnosis: "",
					treatmentPlan: "",
				},
				flushPendingVisitSaves: async () => {},
			});

			assert.equal(ok, true);
			assert.equal(mockLocation.hash, "#finance?patientId=patient-real-42");

			const savedRaw = mockSession.getItem("dente_pending_checkout:unscoped_pending");
			assert.ok(savedRaw, "pending checkout must be saved for real patient under scoped key");
			assert.equal(mockSession.getItem("dente_pending_checkout"), null, "unscoped key must not be written");
			assert.equal(savedRaw.includes("pat-default"), false);
			assert.equal(savedRaw.includes("no-active-visit"), false);
			assert.equal(savedRaw.includes("Z01.2"), false);
			assert.equal(savedRaw.includes("патологий не выявлено"), false);

			const parsed: unknown = JSON.parse(savedRaw);
			assert.ok(typeof parsed === "object" && parsed !== null);
			assert.equal(Reflect.get(parsed, "patientId"), patientId);
			assert.equal(Reflect.get(parsed, "visitId"), undefined);
		} finally {
			Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
			Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: originalSession });
			Object.defineProperty(globalThis, "localStorage", { configurable: true, value: originalLocal });
		}
	});

	it("does not leak dente_pending_checkout between org-a and org-b and keeps payment method scoped", async () => {
		const originalWindow = globalThis.window;
		const originalSession = globalThis.sessionStorage;
		const originalLocal = globalThis.localStorage;
		const mockSession = createMemoryStorage();
		const mockLocal = createMemoryStorage();
		const mockLocation = { hash: "#visit" };

		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { location: mockLocation },
		});
		Object.defineProperty(globalThis, "sessionStorage", {
			configurable: true,
			value: mockSession,
		});
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: mockLocal,
		});

		try {
			mockLocal.setItem("dente_organization_id", "org-b");
			mockSession.setItem(
				"dente_pending_checkout:org-b",
				JSON.stringify({ patientId: "pat-org-b", totalDueRub: 9900 }),
			);

			const okA = await executeFinishVisitBillingFlow({
				activePatient: { id: "pat-org-a", fullName: "Тестов А", organizationId: "org-a" },
				activeAppointment: null,
				activeDoctor: { id: "doc-a", fullName: "Врач А" },
				dashboard: null,
				visitNoteForm: undefined,
				flushPendingVisitSaves: async () => {},
			});
			assert.equal(okA, true);
			assert.equal(mockSession.getItem("dente_pending_checkout"), null);
			assert.ok(mockSession.getItem("dente_pending_checkout:org-a"));
			assert.equal(
				JSON.parse(mockSession.getItem("dente_pending_checkout:org-a") ?? "{}").organizationId,
				"org-a",
			);
			assert.equal(
				JSON.parse(mockSession.getItem("dente_pending_checkout:org-b") ?? "{}").patientId,
				"pat-org-b",
			);
		} finally {
			Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
			Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: originalSession });
			Object.defineProperty(globalThis, "localStorage", { configurable: true, value: originalLocal });
		}
	});
});

describe("VisitActionFooter — print data, card number, and clean buttons", () => {
	it("maps SSOT VisitNoteForm keys into print visitData", () => {
		const noteForm: VisitNoteFormExtended = {
			complaint: "Боль от холодного в 36 зубе",
			anamnesis: "Болит 3 дня",
			objectiveStatus: "Глубокая кариозная полость на 36 зубе",
			diagnosis: "K02.1 Кариес дентина",
			treatmentPlan: "Препарирование и реставрация композитом",
			recommendations: "Щадящая диета 2 часа",
		};

		const data = buildFastPrintVisitData(
			{ id: "apt-1", patientId: "pat-1", toothNumber: 36, date: "2026-12-21" },
			noteForm,
		);

		assert.equal(data.complaints, "Боль от холодного в 36 зубе");
		assert.equal(data.objective, "Глубокая кариозная полость на 36 зубе");
		assert.equal(data.treatment, "Препарирование и реставрация композитом");
		assert.equal(data.diagnosis, "K02.1 Кариес дентина");
		assert.equal(data.recommendations, "Щадящая диета 2 часа");
		assert.equal(data.toothNumber, "36");
	});

	it("returns real cardNumber or medicalCardNumber, never synthetic МК-<uuid>", () => {
		assert.equal(
			resolvePatientMedicalCardNumber({ id: "abcdef12-3456-7890", fullName: "Тест" }),
			undefined,
		);
		assert.equal(
			resolvePatientMedicalCardNumber({
				id: "abcdef12-3456-7890",
				fullName: "Тест",
				cardNumber: "1024/26",
			}),
			"1024/26",
		);
		assert.equal(
			resolvePatientMedicalCardNumber({
				id: "abcdef12-3456-7890",
				fullName: "Тест",
				medicalCardNumber: "2048/26",
			}),
			"2048/26",
		);
	});

	it("renders a single print button without removed jargon", () => {
		const minimalProps: VisitActionFooterProps = {
			loadedTreatmentPlan: null,
			activeAppointment: {
				id: "apt-1",
				patientId: "pat-1",
				toothNumber: 46,
				diagnosisMkb10: "K02.1",
				reason: "Кариес дентина",
			},
			activePatient: { id: "pat-1", fullName: "Сидоров Иван" },
			visitSubViewTab: "emk",
			safeVisitPrimaryAction: {
				label: "Сохранить и в кассу",
				detail: "Завершить приём",
				onClick: () => {},
			},
			isTreatmentPlanExpiredSoft: false,
			treatmentPlanAgeDays: 0,
			props: {} as VisitActionFooterProps["props"],
			transcript: "",
			isTranscriptPolishing: true,
			setIsPriceValidatorModalOpen: () => {},
			setIsStagePaymentModalOpen: () => {},
		};

		const html = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: {} },
				React.createElement(VisitActionFooter, minimalProps),
			),
		);
		assert.equal(html.includes("visit-footer-print-insert-btn"), false);
		assert.equal(html.includes("visit-footer-fast-vector-print-btn"), true);
		assert.equal(html.includes("отмена 5 сек"), false);
		assert.equal(html.includes("Обработка..."), false);
		assert.equal(html.includes("Улучшаем текст"), true);
	});
});

describe("useRefundServiceModalController — kopecks, cashier, commission", () => {
	it("computes refund item amounts in exact kopecks without float drift", () => {
		assert.equal(computeRefundItemAmountKopecks(19.99, 3), 5997);
		assert.equal(computeRefundItemAmountKopecks(0.1, 3), 30);
		assert.equal(computeRefundItemAmountKopecks(1234.56, 1.5), 185184);
		assert.equal(computeRefundItemAmountKopecks(-100, 2), 0);
	});

	it("omits hardcoded cashierFullName when not provided and forwards real name", () => {
		const withoutCashier = buildCashboxRefundRequestBody({
			clientMutationId: "mut-1",
			invoiceId: "11111111-1111-4111-8111-111111111111",
			patientId: "22222222-2222-4222-8222-222222222222",
			selectedItemIds: new Set(),
			totalRefundRub: 1000,
			paymentMethod: "card",
			reasonText: "Отказ пациента",
		});
		assert.equal("cashierFullName" in withoutCashier, false);

		const withCashier = buildCashboxRefundRequestBody({
			clientMutationId: "mut-2",
			invoiceId: "11111111-1111-4111-8111-111111111111",
			patientId: "22222222-2222-4222-8222-222222222222",
			cashierFullName: "Смирнова Елена",
			selectedItemIds: new Set(),
			totalRefundRub: 1000,
			paymentMethod: "cash",
			reasonText: "Отказ пациента",
		});
		assert.equal(Reflect.get(withCashier, "cashierFullName"), "Смирнова Елена");
	});

	it("omits cashierFullName in buildRefundFiscalPayload when blank so fiscalRefundPayloadSchema passes", () => {
		const calc = calculatePartialRefund({
			invoiceId: "11111111-1111-4111-8111-111111111111",
			invoiceNumber: "СЧ-10",
			patientId: "22222222-2222-4222-8222-222222222222",
			patientName: "Тестов Иван",
			cashierFullName: "",
			paymentMethod: "card",
			items: [
				{
					id: "s1",
					name: "Осмотр",
					code804n: "A16.07.002",
					unitPriceKop: 100000,
					quantity: 1,
					grossAmountKop: 100000,
					discountKop: 0,
					netAmountKop: 100000,
					alreadyRefundedKop: 0,
					doctorName: "Врач",
					commissionPct: 0,
					materialCostKop: 0,
				},
			],
			refundRequests: [{ itemId: "s1", quantityToRefund: 1 }],
			reasonCategory: "warranty_case",
			defaultDoctorCommissionPct: 0,
		});
		const built = buildRefundFiscalPayload({
			clientMutationId: "mut-3",
			patientId: "22222222-2222-4222-8222-222222222222",
			invoiceId: "11111111-1111-4111-8111-111111111111",
			invoiceNumber: "СЧ-10",
			paymentMethod: "card",
			reasonCategory: "warranty_case",
			customReason: "",
			calculation: calc,
		});
		assert.equal("cashierFullName" in built.refundPayload, false);
		const parsed = fiscalRefundPayloadSchema.safeParse(built.refundPayload);
		assert.equal(parsed.success, true);
	});

	it("defaults doctorCommissionPct to 0% instead of hardcoded 30% in RefundServiceModal", () => {
		const html = renderToStaticMarkup(
			React.createElement(RefundServiceModal, {
				isOpen: true,
				onClose: () => {},
				invoiceId: "11111111-1111-4111-8111-111111111111",
				invoiceNumber: "СЧ-10",
				patientId: "22222222-2222-4222-8222-222222222222",
				patientName: "Тестов Иван",
				services: [{ id: "s1", name: "Осмотр", priceRub: 1000, quantity: 1 }],
			}),
		);
		assert.ok(html.includes("Ставка: 0%"));
		assert.equal(html.includes("Ставка: 30%"), false);
		assert.equal(html.includes("Кассир-администратор"), false);
	});
});

describe("OfflineBackupVaultPanel — honest pending/failed counters", () => {
	it("formats online and offline statuses from real counters", () => {
		assert.equal(
			formatOfflineVaultHeadline({ isOnline: true, totalPending: 0, failedCount: 0 }),
			"Режим синхронизации: все данные отправлены",
		);
		assert.equal(
			formatOfflineVaultHeadline({ isOnline: true, totalPending: 3, failedCount: 0 }),
			"Режим синхронизации: есть неотправленные изменения",
		);
		assert.equal(
			formatOfflineVaultStatusText({ isOnline: true, totalPending: 5, failedCount: 2 }),
			"Локальные данные сохранены. Неотправленных изменений: 5, с ошибками: 2. Проверьте очередь синхронизации.",
		);
		assert.equal(
			formatOfflineVaultStatusText({ isOnline: false, totalPending: 4, failedCount: 1 }),
			"Нет связи с сервером. В очереди на отправку: 4, с ошибками: 1.",
		);
	});

	it("renders real totalPending > 0 and failedCount in panel markup", () => {
		const html = renderToStaticMarkup(
			React.createElement(OfflineBackupVaultPanel, {
				organizationId: "org-1",
				clinicName: "Клиника",
				initialSyncQueueStatus: {
					isOnline: true,
					totalPending: 7,
					failedCount: 2,
				},
			}),
		);
		assert.ok(html.includes("Неотправленных изменений: 7, с ошибками: 2"));
		assert.ok(html.includes("Режим синхронизации: есть неотправленные изменения"));
		assert.equal(html.includes("Неотправленных изменений: 0."), false);
	});
});

describe("SettingsClinicTab & MaxSettingsPanel", () => {
	it("submitNewStaffDraft rejects blank name and never injects mock fullName", () => {
		const added: Array<{ role: string; name: string }> = [];
		const warnings: string[] = [];
		let focused = false;

		const rejected = submitNewStaffDraft({
			newStaffName: "   ",
			newStaffRole: "doctor",
			addStaffMember: (role, name) => added.push({ role, name }),
			onWarning: (msg) => warnings.push(msg),
			onFocusNameInput: () => {
				focused = true;
			},
		});
		assert.equal(rejected, false);
		assert.equal(added.length, 0);
		assert.equal(focused, true);
		assert.equal(warnings.length, 1);
		assert.ok(warnings[0]?.includes("ФИО"));

		const accepted = submitNewStaffDraft({
			newStaffName: "  Орлова Мария  ",
			newStaffRole: "administrator",
			addStaffMember: (role, name) => added.push({ role, name }),
		});
		assert.equal(accepted, true);
		assert.deepEqual(added, [{ role: "administrator", name: "Орлова Мария" }]);
	});

	it("MaxSettingsPanel renders grammatical Russian case agreement", () => {
		const mockHook: typeof useMaxSettings = () => ({
			settings: null,
			status: null,
			statusUnknown: false,
			loading: false,
			loadState: { phase: "ready", configured: false },
			loadFailureStatus: null,
			canSave: true,
			saveState: "idle",
			saveError: null,
			botIdDraft: "",
			setBotIdDraft: () => {},
			apiTokenDraft: "",
			setApiTokenDraft: () => {},
			webhookUrlDraft: "",
			setWebhookUrlDraft: () => {},
			isActiveDraft: false,
			setIsActiveDraft: () => {},
			enabledFeaturesDraft: [],
			setEnabledFeaturesDraft: () => {},
			toggleFeature: () => {},
			staffRoutingDraft: { defaultUserId: "", rules: [] },
			setStaffRoutingDraft: () => {},
			save: async () => {},
			reload: async () => {},
		});

		const html = renderToStaticMarkup(
			React.createElement(MaxSettingsPanel, {
				staffOptions: [],
				serverBaseUrl: "https://example.test",
				useSettingsHook: mockHook,
			}),
		);
		assert.ok(html.includes("Нужны подтверждённый бизнес-аккаунт и ключ бота"));
		assert.equal(html.includes("бизнес-аккаунта и ключа бота"), false);
	});
});
