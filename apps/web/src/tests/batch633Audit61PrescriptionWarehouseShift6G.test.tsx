/**
 * batch633Audit61PrescriptionWarehouseShift6G.test.tsx
 *
 * 6G behavioral & regression tests for Audit61-RO (Batch633):
 * 1. [A61-15/22] PrescriptionModal async save keeps draft open on error, honest toast,
 *    DentePrintEngine iframe print (no raw window.print), real QR, no truncate, no "Медицинская организация" fallback.
 * 2. [A61-16/28] useWarehouseInventoryState passes synchronously reconciled lines (no stale closure),
 *    logs error with real message, drops synthetic SKU-0001 / "Основной стеллаж".
 * 3. [A61-18] InboundWaybillModal renders inline lotNumber + DenteDateInput expirationDate,
 *    rejects empty name / qty <= 0 (never silently converts 0 -> 1), guards close when dirty.
 * 4. [A61-24] ServiceConsumableNormsDrawer renders searchable DenteSelect from serviceCatalogItems
 *    and batch procedure count >= 1 input.
 * 5. [A61-25] VisitAttendanceCertificateForm & PrescriptionOrderForm render open fields (no <details>),
 *    DenteDateInput for dates, zero inline style attributes.
 * 6. [A61-26] DentalLabReadyInClinicModal uses DenteSegmented and never fires success toast after catch.
 * 7. [A61-07] useChairDutyStaff is fail-closed: undefined profileMode != solo_doctor.
 * 8. [A61-13/21/23] shiftsApi reuses caller idempotencyKey; DoctorShiftEarningsCard is fail-closed on undefined role,
 *    preserves explicit 0 payout, uses font-sans tabular-nums + i18n common.* keys; doctorShiftPayout uses percentageOfKopecks;
 *    renderDoctorShiftStatementHtml formats KZT / EUR / USD with matching lang & currency header.
 * 9. [A61-27] ClinicLaunchSuccessScreen builds absolute origin + inviteLink and renders copy-all button.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard } from "@dental/shared";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage";
import { createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures";
import { useChairDutyStaff } from "../components/schedule/grid/chairDuty/useChairDutyStaff";
import { PrescriptionModal } from "../components/prescriptions/PrescriptionModal";
import { PrescriptionPrintSheet } from "../components/prescriptions/PrescriptionPrintSheet";
import {
	mapInventoryItemToAuditLine,
	useWarehouseInventoryState,
} from "../components/inventory/auditTab/useWarehouseInventoryState";
import type { WarehouseInventoryAuditDocument } from "../components/inventory/warehouseInventoryEngine.js";
import { InboundWaybillModal } from "../components/inventory/InboundWaybillModal";
import { ServiceConsumableNormsDrawer } from "../components/inventory/ServiceConsumableNormsDrawer";
import { VisitAttendanceCertificateForm } from "../components/documents/forms/VisitAttendanceCertificateForm";
import { PrescriptionOrderForm } from "../components/documents/forms/PrescriptionOrderForm";
import { DentalLabReadyInClinicModal } from "../components/lab/DentalLabReadyInClinicModal";
import { dispatchDoctorShiftSummary } from "../services/shiftsApi";
import {
	DoctorShiftEarningsCard,
	isDoctorEarningsRoleVisible,
} from "../components/shift/cashSection/DoctorShiftEarningsCard";
import { calculateDoctorShiftPayoutKopecks } from "../components/shift/doctorShiftPayout";
import { renderDoctorShiftStatementHtml } from "../components/shift/renderDoctorShiftStatementHtml";
import {
	ClinicLaunchSuccessScreen,
	buildAbsoluteInviteLink,
	formatAllOnboardingCredentialsText,
} from "../features/settings-onboarding/onboarding/ClinicLaunchStep3TeamAndLaunch";
import { createHookRunner } from "./helpers/reactHookTestRunner";

function cleanHtml(raw: string): string {
	return raw.replace(/<!--.*?-->/g, "").replace(/\u00a0/g, " ");
}

function makeInventoryItem(overrides: Record<string, unknown> = {}) {
	return {
		id: "01945000-0000-7000-8000-000000009001",
		name: "Композитный материал универсальный",
		sku: "",
		category: "composites",
		unit: "шт.",
		stockQuantity: 10,
		criticalThreshold: 2,
		unitCostRub: "1500.00",
		lotNumber: "",
		expirationDate: "",
		updatedAt: "2027-01-01T10:00:00.000Z",
		...overrides,
	};
}

function findElements(node: unknown, predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean): React.ReactElement<Record<string, unknown>>[] {
	const found: React.ReactElement<Record<string, unknown>>[] = [];
	const visit = (cur: unknown): void => {
		if (!cur) return;
		if (Array.isArray(cur)) {
			for (const item of cur) visit(item);
			return;
		}
		if (!React.isValidElement(cur)) return;
		const el = cur as React.ReactElement<Record<string, unknown>>;
		if (predicate(el)) found.push(el);
		visit(el.props.children);
		if (el.props.footer) visit(el.props.footer);
		if (el.props.headerActions) visit(el.props.headerActions);
	};
	visit(node);
	return found;
}

describe("Batch633 (Audit61-RO): Prescription, Warehouse, Lab, ChairDuty, Shift & Onboarding", () => {
	const origFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = origFetch;
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
	});

	it("1. [A61-15/22] PrescriptionPrintSheet renders real QR SVG, drops truncate on doctor name, uses provided locale", () => {
		const html = cleanHtml(
			renderToStaticMarkup(
				React.createElement(PrescriptionPrintSheet, {
					seriesNumber: "RX-2027-001",
					qrVerificationUrl: "https://clinic.example.org/rx/001",
					locale: "en-US",
					doctorName: "Очень Длинное ФИО Стоматолога-Ортопеда",
					doctorSpecialty: "Стоматолог-ортопед-имплантолог",
					patientName: "Тестовый Пациент",
					items: [],
				}),
			),
		);
		assert.ok(html.includes('data-testid="prescription-real-qr"'), "Must render real QR container");
		const qrMatch = html.match(/src="data:image\/svg\+xml;utf8,([^"]+)"/);
		assert.ok(qrMatch && qrMatch[1], "Must render QR SVG via safe data:image/svg+xml <img> (no dangerouslySetInnerHTML)");
		assert.ok(decodeURIComponent(qrMatch[1]).includes("<svg"), "Decoded QR image must contain real <svg> markup");
		assert.ok(html.includes("Код готов к печати"));
		assert.equal(html.includes("truncate"), false, "Doctor name & specialty must not be truncated on printable sheet");
		assert.equal(html.includes("Медицинская организация"), false);
	});

	it("2. [A61-15] PrescriptionModal keeps modal open & does NOT call onClose/onInsertToDiary when savePrescriptionToBackend rejects", async () => {
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "tok-b633");
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			if (url.includes("/api/prescriptions") && (init?.method ?? "GET").toUpperCase() === "POST") {
				return new Response(JSON.stringify({ message: "Ошибка сохранения рецепта" }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(JSON.stringify({ prescriptions: [] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		const toasts: ToastPayload[] = [];
		const unsub = onClinicEvent("toast:show", (e) => toasts.push(e));
		let closedCount = 0;
		let insertedCount = 0;
		let savedCount = 0;

		const prevWindow = Reflect.get(globalThis, "window");
		Reflect.set(globalThis, "window", { location: { origin: "https://clinic.test" } });

		const runner = createHookRunner(() =>
			PrescriptionModal({
				isOpen: true,
				onClose: () => {
					closedCount += 1;
				},
				patient: {
					id: "01945000-0000-7000-8000-000000000123",
					fullName: "Петров Иван",
				},
				initialSelectedDrugIds: ["nimesulide_100"],
				onInsertToDiary: () => {
					insertedCount += 1;
				},
				onSave: () => {
					savedCount += 1;
				},
				disablePortal: true,
			}),
		);

		try {
			const tree = runner.render(undefined);
			const footers = findElements(tree, (el) => typeof el.props.onIssueAndSubmit === "function");
			assert.equal(footers.length, 1, "PrescriptionFooterActions must be wired");
			const submitFn = footers[0]!.props.onIssueAndSubmit as () => void;
			submitFn();
			for (let i = 0; i < 8; i++) await Promise.resolve();
			assert.equal(closedCount, 0, "Modal must NOT close when POST /api/prescriptions fails");
			assert.equal(insertedCount, 0, "Must NOT silently insert when POST failed");
			assert.equal(savedCount, 0, "onSave must NOT fire when POST failed");
			assert.equal(
				toasts.some((t) => t.type === "error" && t.text.includes("Черновик остался в окне")),
				true,
				"Must show honest error toast stating draft stayed open",
			);
			const rerendered = cleanHtml(renderToStaticMarkup(runner.render(undefined) as React.ReactElement));
			assert.ok(rerendered.includes('data-testid="prescription-submit-error-banner"'));
		} finally {
			runner.unmount();
			unsub();
			Reflect.set(globalThis, "window", prevWindow);
		}
	});

	it("3. [A61-16/28] useWarehouseInventoryState drops fake SKU-0001 / rack and submits reconciled lines synchronously", async () => {
		const mapped = mapInventoryItemToAuditLine(makeInventoryItem(), 0, "2027-01-02");
		assert.equal(mapped.sku, "", "Must not fabricate SKU-0001");
		assert.equal(mapped.storageLocationRu, "", "Must not fabricate Основной стеллаж / Складской бокс A-1");

		let submittedDoc: WarehouseInventoryAuditDocument | null = null;
		const runner = createHookRunner((props: { items: ReturnType<typeof makeInventoryItem>[] }) =>
			useWarehouseInventoryState(
				"org-b633",
				props.items,
				async (doc) => {
					submittedDoc = doc;
				},
			),
		);
		try {
			runner.render({ items: [makeInventoryItem({ stockQuantity: 10 })] });
			runner.getResult().handleActualQtyChange("01945000-0000-7000-8000-000000009001", 3);
			runner.render({ items: [makeInventoryItem({ stockQuantity: 10 })] });
			assert.equal(runner.getResult().auditLines[0]?.actualQuantity, 3);
			await runner.getResult().handleConfirmShiftActuals();
			const capturedDoc: WarehouseInventoryAuditDocument | null = submittedDoc;
			assert.ok(capturedDoc !== null, "onApplyAudit must be invoked");
			assert.equal(
				capturedDoc.items[0]?.actualQuantity,
				10,
				"handleConfirmShiftActuals must pass synchronously reconciled bookQuantity (10), never stale closure (3)",
			);
		} finally {
			runner.unmount();
		}
	});

	it("4. [A61-18] InboundWaybillModal exposes lot/expiry inputs and blocks empty name or qty <= 0", async () => {
		let fetchCalled = false;
		globalThis.fetch = (async () => {
			fetchCalled = true;
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		}) as typeof fetch;

		const html = cleanHtml(
			renderToStaticMarkup(
				React.createElement(InboundWaybillModal, {
					isOpen: true,
					onClose: () => {},
					organizationId: "org-b633",
					inventoryItems: [],
				}),
			),
		);
		assert.ok(html.includes('data-testid="invoice-item-lot-0"'), "Must expose lotNumber input");
		assert.ok(html.includes('data-testid="invoice-item-exp-0"'), "Must expose expirationDate DenteDateInput");

		const runner = createHookRunner(() =>
			InboundWaybillModal({
				isOpen: true,
				onClose: () => {},
				organizationId: "org-b633",
				initialWaybill: {
					items: [{ id: "l1", name: "Перчатки смотровые", quantity: 0, priceRub: 100 }],
				},
			}),
		);
		try {
			const tree = runner.render(undefined);
			const postBtns = findElements(tree, (el) => el.props["data-testid"] === "btn-post-acceptance-waybill");
			assert.equal(postBtns.length, 1);
			await (postBtns[0]!.props.onClick as () => Promise<void>)();
			assert.equal(fetchCalled, false, "qty = 0 must block POST instead of silently coercing to 1");
		} finally {
			runner.unmount();
		}
	});

	it("5. [A61-24] ServiceConsumableNormsDrawer offers searchable catalog select and batch count input", () => {
		const html = cleanHtml(
			renderToStaticMarkup(
				React.createElement(ServiceConsumableNormsDrawer, {
					inventoryItems: [makeInventoryItem()],
					serviceCatalogItems: [
						{ id: "svc-1", code: "B01.065.001", title: "Профессиональная гигиена" },
					],
				}),
			),
		);
		assert.ok(html.includes('data-testid="select-consumable-norm-service"'));
		assert.ok(html.includes('data-testid="select-consumable-deduct-service"'));
		assert.ok(html.includes('data-testid="input-consumable-deduct-count"'));
		assert.ok(html.includes("Количество процедур"));
	});

	it("6. [A61-25] VisitAttendanceCertificateForm and PrescriptionOrderForm render open fields, DenteDateInput, and zero inline style", () => {
		const attendanceHtml = cleanHtml(
			renderToStaticMarkup(React.createElement(VisitAttendanceCertificateForm, {})),
		);
		assert.equal(attendanceHtml.includes("<details"), false, "Attendance form must not hide fields inside <details>");
		assert.ok(attendanceHtml.includes('type="datetime-local"'), "Must use DenteDateInput datetime-local");
		assert.ok(attendanceHtml.includes('type="date"'), "Must use DenteDateInput date");
		assert.equal(/style="/i.test(attendanceHtml), false, "Must have zero inline style attributes");

		const rxFormHtml = cleanHtml(
			renderToStaticMarkup(React.createElement(PrescriptionOrderForm, {})),
		);
		assert.equal(rxFormHtml.includes("<details"), false, "PrescriptionOrderForm must not hide fields inside <details>");
		assert.equal(/style="/i.test(rxFormHtml), false, "Must have zero inline style attributes");
	});

	it("7. [A61-26] DentalLabReadyInClinicModal uses DenteSegmented and never emits success when dispatch throws", () => {
		const order = {
			id: "ord-1",
			orderNumber: "ЗТЛ-101",
			patientName: "Сидорова Анна",
			patientId: "pat-1",
		};
		const html = cleanHtml(
			renderToStaticMarkup(
				React.createElement(DentalLabReadyInClinicModal, {
					isOpen: true,
					onClose: () => {},
					order,
				}),
			),
		);
		assert.ok(html.includes('role="tablist"'), "Must use DenteSegmented tablist");
		assert.ok(html.includes('data-testid="lab-ready-channel-whatsapp"'));
		assert.ok(html.includes('data-testid="lab-ready-channel-sms"'));

		const toasts: ToastPayload[] = [];
		const unsub = onClinicEvent("toast:show", (e) => toasts.push(e));
		const prevWindow = Reflect.get(globalThis, "window");
		Reflect.set(globalThis, "window", {
			localStorage: {
				getItem: () => null,
				setItem: () => {
					throw new Error("QuotaExceededError");
				},
			},
		});
		let closed = false;
		const runner = createHookRunner(() =>
			DentalLabReadyInClinicModal({
				isOpen: true,
				onClose: () => {
					closed = true;
				},
				order,
			}),
		);
		try {
			const tree = runner.render(undefined);
			const btns = findElements(tree, (el) => el.props["data-testid"] === "btn-lab-schedule-appointment");
			assert.equal(btns.length, 1);
			(btns[0]!.props.onClick as () => void)();
			assert.equal(closed, false, "Modal must stay open when localStorage throws");
			assert.equal(toasts.some((t) => t.type === "success"), false, "Must never show success toast after catch");
			assert.equal(toasts.some((t) => t.type === "error"), true, "Must show error toast when catch triggers");
		} finally {
			runner.unmount();
			unsub();
			Reflect.set(globalThis, "window", prevWindow);
		}
	});

	it("8. [A61-07] useChairDutyStaff treats undefined profileMode as fail-closed (NOT solo_doctor)", () => {
		const dash: Dashboard = createTestDashboard({
			clinicSettings: {
				profile: {},
				chairs: [
					{
						id: "c1",
						organizationId: "org-1",
						name: "Кабинет 1",
						color: "#0d9488",
						active: true,
						room: null,
						notes: null,
						specialization: null,
						hasXraySensor: false,
						hasMicroscope: false,
						hasSurgeryKit: false,
					},
				],
				staff: [
					{
						id: "d1",
						organizationId: "org-1",
						fullName: "Врач Тест",
						role: "doctor",
						specialties: [],
						phone: null,
						email: null,
						active: true,
						canSignMedicalRecords: true,
						canManageMoney: false,
						canManageImports: false,
						color: "#0d9488",
						createdAt: "2026-01-01T00:00:00.000Z",
						updatedAt: "2026-01-01T00:00:00.000Z",
					},
				],
			},
		});
		// createTestClinicProfile defaults mode to "small_clinic"; explicitly drop it to test missing profile.mode
		Reflect.deleteProperty(dash.clinicSettings.profile, "mode");
		const runner = createHookRunner(() => useChairDutyStaff(dash));
		try {
			runner.render(undefined);
			assert.equal(runner.getResult().isSoloDoctor, false, "Missing profileMode must never collapse to solo_doctor");
		} finally {
			runner.unmount();
		}
	});

	it("9. [A61-13/21/23] shiftsApi reuses idempotencyKey; DoctorShiftEarningsCard fail-closed & explicit 0; percentageOfKopecks; KZT/EUR/USD statement", async () => {
		const seenKeys: string[] = [];
		globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			seenKeys.push(new Headers(init?.headers).get("idempotency-key") ?? "");
			return new Response(JSON.stringify({ delivered: false, configured: true, message: "retry" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		const fixedKey = "01945000-0000-7000-8000-00000000abcd";
		await dispatchDoctorShiftSummary({ channel: "telegram", idempotencyKey: fixedKey });
		await dispatchDoctorShiftSummary({ channel: "telegram", idempotencyKey: fixedKey });
		assert.deepEqual(seenKeys, [fixedKey, fixedKey], "Retries must reuse caller idempotencyKey");

		assert.equal(isDoctorEarningsRoleVisible(undefined), false, "Undefined role must be fail-closed");
		assert.equal(isDoctorEarningsRoleVisible(""), false);
		assert.equal(isDoctorEarningsRoleVisible("DOCTOR"), true);

		const zeroHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(DoctorShiftEarningsCard, {
					totalRevenueRub: 10000,
					doctorCommissionPct: 30,
					estimatedDoctorPayoutRub: 0,
					estimatedDoctorPayoutKopecks: 0,
					userRole: "doctor",
					completedPatientsCount: 2,
					totalAppointmentsCount: 3,
				}),
			),
		);
		assert.equal(zeroHtml.includes("3 000"), false, "Explicit 0 payout (after deductions) must never be replaced by revenue * pct");
		assert.equal(zeroHtml.includes("dente-money font-mono"), false, "DoctorShiftEarningsCard money must use font-sans tabular-nums");
		assert.ok(zeroHtml.includes("dente-money font-sans tabular-nums"), "DenteMoney must render font-sans tabular-nums");

		// percentageOfKopecks (trunc) differs from calculatePercentDiscountKopecks (round) on 15050 * 15% = 2257.5
		const truncKop = calculateDoctorShiftPayoutKopecks({
			compensationModel: "piece_rate",
			totalRevenueRub: 150.5,
			doctorCommissionPct: 15,
			estimatedDoctorPayoutRub: 999,
			commissionPct: 15,
			labDeductionsRub: 0,
			fixedRentRub: 0,
			baseSalaryRub: 0,
		});
		assert.equal(truncKop, 2257, "Must use percentageOfKopecks (2257) and never blindly trust estimatedDoctorPayoutRub (999)");

		for (const [currencyCode, locale, marker] of [
			["KZT", "kk-KZ", "₸"],
			["EUR", "de-DE", "€"],
			["USD", "en-US", "$"],
		] as const) {
			const stmtHtml = renderDoctorShiftStatementHtml({
				doctorFullName: "Doctor Test",
				doctorSpecialtyRu: "Dentist",
				clinicName: "Global Clinic",
				todayLabel: "02.01.2027",
				shiftStats: {
					totalAppointments: 2,
					completedCount: 2,
					inProgressCount: 0,
					totalRevenueRub: 1000,
					doctorCommissionPct: 30,
					estimatedDoctorPayoutRub: 300,
				},
				cashRub: 1000,
				cardRub: 0,
				sbpRub: 0,
				depositRub: 0,
				effectiveTotalCashRub: 1000,
				emrSigned: 2,
				countedCashRub: 1000,
				cashDifferenceRub: 0,
				isCashBalanced: true,
				cashboxName: "POS-1",
				fiscalDocNumber: "Z-1",
				compensationModel: "piece_rate",
				calculatedPayoutRub: 300,
				labDeductionsRub: 0,
				currencyCode,
				locale,
			});
			assert.ok(stmtHtml.includes(`lang="${locale.split("-")[0]}"`), `Expected lang for ${locale}`);
			assert.ok(stmtHtml.includes(marker), `Expected ${marker} symbol for ${currencyCode}`);
			assert.equal(stmtHtml.includes("руб."), false, `Must not hardcode руб. for ${currencyCode}`);
		}
	});

	it("10. [A61-27] ClinicLaunchSuccessScreen builds absolute origin + inviteLink and shows copy-all action", () => {
		const prevWindow = Reflect.get(globalThis, "window");
		Reflect.set(globalThis, "window", { location: { origin: "https://my-clinic.app" } });
		try {
			const abs = buildAbsoluteInviteLink("/#/auth/accept-invite?token=abc");
			assert.equal(abs, "https://my-clinic.app/#/auth/accept-invite?token=abc");

			const text = formatAllOnboardingCredentialsText({
				pendingCredentials: [{ fullName: "Иванова Мария", role: "doctor", tempPin: "482910", note: "once" }],
				pendingInvites: [{ email: "doc@clinic.test", role: "assistant", inviteLink: "/#/auth/accept-invite?token=xyz" }],
			});
			assert.ok(text.includes("482910"));
			assert.ok(text.includes("https://my-clinic.app/#/auth/accept-invite?token=xyz"));

			const html = cleanHtml(
				renderToStaticMarkup(
					React.createElement(ClinicLaunchSuccessScreen, {
						result: {
							mode: "small_clinic",
							chairsCount: 2,
							servicesCreatedCount: 10,
							timezone: "Europe/Moscow",
							pendingCredentials: [{ fullName: "Иванова Мария", role: "doctor", tempPin: "482910", note: "once" }],
							pendingInvites: [{ email: "doc@clinic.test", role: "assistant", inviteLink: "/#/auth/accept-invite?token=xyz" }],
						},
						onStartTrainingSandbox: () => {},
						isStartingSandbox: false,
						sandboxError: null,
					}),
				),
			);
			assert.ok(html.includes('data-testid="clinic-launch-copy-all-credentials-btn"'));
			assert.ok(html.includes("https://my-clinic.app/#/auth/accept-invite?token=xyz"));

			// Redacted replay from Batch632 (A61-02): tempPin: null, inviteLink: null, redacted: true
			const redactedText = formatAllOnboardingCredentialsText({
				pendingCredentials: [{ fullName: "Иванова Мария", role: "doctor", tempPin: null, note: "hidden", redacted: true }],
				pendingInvites: [{ email: "doc@clinic.test", role: "assistant", inviteLink: null, expiresAt: "2027-01-09T00:00:00.000Z", redacted: true }],
			});
			assert.equal(redactedText, "", "Redacted replay must not copy null/empty PIN or invite link");

			const redactedHtml = cleanHtml(
				renderToStaticMarkup(
					React.createElement(ClinicLaunchSuccessScreen, {
						result: {
							mode: "small_clinic",
							chairsCount: 2,
							servicesCreatedCount: 10,
							timezone: "Europe/Moscow",
							pendingCredentials: [{ fullName: "Иванова Мария", role: "doctor", tempPin: null, note: "hidden", redacted: true }],
							pendingInvites: [{ email: "doc@clinic.test", role: "assistant", inviteLink: null, expiresAt: "2027-01-09T00:00:00.000Z", redacted: true }],
						},
						onStartTrainingSandbox: () => {},
						isStartingSandbox: false,
						sandboxError: null,
					}),
				),
			);
			assert.ok(redactedHtml.includes("PIN был показан ранее и скрыт"), "Must show clear redacted PIN notice");
			assert.ok(redactedHtml.includes("Ссылка была показана ранее и скрыта"), "Must show clear redacted invite notice");
			assert.equal(redactedHtml.includes("PIN: null"), false, "Must never render literal PIN: null");
			assert.equal(redactedHtml.includes('data-testid="clinic-launch-copy-all-credentials-btn"'), false, "Must hide copy-all when all secrets are redacted");
		} finally {
			Reflect.set(globalThis, "window", prevWindow);
		}
	});
});
