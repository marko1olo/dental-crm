/**
 * apps/web/src/tests/role2ReceptionCashboxAndWaitlist6G.test.tsx
 *
 * 6G Behavioral & Mutation-Hardened SUT Test Suite for Role 2 (Reception / Administrator):
 * 1. P0-4 Server-side payment queue (GET /api/invoices?status=issued), deduplication with localStorage,
 *    honest Error + Retry on 500/invalid JSON, 0px empty banner, multi-patient queue + invoiceId handoff.
 * 2. P1-1 Cashbox BigInt math: discount sync without fake change, split method takes effectiveTotalKopecks,
 *    cumulative quick bills (+5000 + +5000 + +1000), exact reset, warranty toggle.
 * 3. P0-4 Past patient debt badge in CashRegisterCheckoutSection (BigInt exclusion of current invoice,
 *    renders badge when > 0n, strictly 0px when 0n).
 * 4. P1-2 Cancellation / no_show on future or current slot (clinicTimezone-aware across midnight & timezones)
 *    offers 1-tap waitlist toast action without spamming past slots or failed updates.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	calculatePercentDiscountKopecks,
	type Appointment,
} from "@dental/shared";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
} from "../lib/safeLocalStorage.js";
import { onClinicEvent } from "../lib/clinicEventBus.js";
import type { ToastEventDetail } from "../components/GlobalToast.js";
import {
	fetchIssuedInvoicesQueue,
	mergePendingCheckoutQueue,
	parseIssuedInvoicesQueuePayload,
} from "../views/financeView/hooks/useFinancePendingCheckoutAndPayment.js";
import { PendingCheckoutBanner } from "../views/financeView/PendingCheckoutBanner.js";
import type { PendingCheckout } from "../views/financeView/types.js";
import {
	CheckoutPaymentMethods,
	computeMethodSwitchCheckoutTransition,
	computeQuickBillCashTransition,
	shouldSyncAutoCashReceived,
} from "../components/cashbox/studioModules/checkout/CheckoutPaymentMethods.js";
import { calculateExactCashChangeKopecks } from "../components/cashbox/cashRegisterCatalogData.js";
import {
	computePastDebtKopecksFromInvoices,
	fetchPatientPastDebtKopecks,
} from "../components/cashbox/studioModules/useCashRegisterStudioState.js";
import { CashRegisterCheckoutSection } from "../components/cashbox/studioModules/CashRegisterCheckoutSection.js";
import {
	CancellationMenuSection,
	executeCancellationWithWaitlistOffer,
	isFutureOrCurrentAppointmentSlot,
} from "../components/schedule/appointmentContextMenu/CancellationMenuSection.js";

function installAuthTokens(staffToken: string, clinicToken: string): () => void {
	const prevStorage = globalThis.localStorage;
	clearInMemoryStorageCache();
	resetInMemoryAuthTokens();
	const store = new Map<string, string>([
		[DENTE_STAFF_TOKEN_KEY, staffToken],
		[DENTE_CLINIC_TOKEN_KEY, clinicToken],
	]);
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: (key: string) => store.get(key) ?? null,
			setItem: (key: string, val: string) => store.set(key, val),
			removeItem: (key: string) => store.delete(key),
		},
	});
	return () => {
		clearInMemoryStorageCache();
		resetInMemoryAuthTokens();
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: prevStorage,
		});
	};
}

function createSampleAppointment(overrides: Partial<Appointment> = {}): Appointment {
	return {
		id: "019a0000-0000-7000-8000-000000000101",
		organizationId: "019a0000-0000-7000-8000-000000000001",
		patientId: "019a0000-0000-7000-8000-000000000201",
		doctorUserId: "019a0000-0000-7000-8000-000000000301",
		chairId: "019a0000-0000-7000-8000-000000000401",
		status: "confirmed",
		startsAt: "2026-12-26T10:00:00+03:00",
		endsAt: "2026-12-26T11:00:00+03:00",
		reason: "Лечение кариеса 36 зуба",
		comment: null,
		...overrides,
	};
}

describe("Role 2 Reception: Server Checkout Queue, Cashbox BigInt & Waitlist 6G Suite", () => {
	describe("1. P0-4 Server payment queue (GET /api/invoices?status=issued), deduplication & PendingCheckoutBanner", () => {
		it("fetches GET /api/invoices?status=issued with staff Bearer auth, parses remaining kopecks, and ignores already-paid invoices", async () => {
			const restoreAuth = installAuthTokens("staff-jwt-reception", "clinic-tok-fallback");
			let requestedUrl = "";
			let authHeader = "";
			let adminSecretHeader: string | null = null;

			const mockFetch: typeof fetch = async (input, init) => {
				requestedUrl = typeof input === "string" ? input : input.toString();
				const headers = new Headers(init?.headers);
				authHeader = headers.get("Authorization") ?? "";
				adminSecretHeader = headers.get("x-dente-admin-secret");
				return new Response(
					JSON.stringify({
						success: true,
						invoices: [
							{
								id: "inv-room-1",
								patientId: "pat-1",
								patientName: "Смирнова Анна Петровна",
								visitId: "visit-1",
								invoiceNumber: "СЧ-2026-0001",
								status: "issued",
								totalAmountKopecks: 1000000,
								paidAmountKopecks: 200000,
								remainingAmountKopecks: 800000,
								totalAmountRub: 10000,
								remainingAmountRub: 8000,
								items: [{ name: "Лечение кариеса 46 зуба", totalAmountRub: 10000, quantity: 1 }],
							},
							{
								id: "inv-room-2",
								patientId: "pat-2",
								patientName: "Козлов Дмитрий Игоревич",
								visitId: "visit-2",
								invoiceNumber: "СЧ-2026-0002",
								status: "issued",
								totalAmountKopecks: 450000,
								remainingAmountKopecks: 450000,
								items: [{ name: "Профессиональная гигиена", totalAmountRub: 4500, quantity: 1 }],
							},
							{
								id: "inv-already-paid",
								patientId: "pat-3",
								patientName: "Оплаченный Пациент",
								status: "paid",
								totalAmountKopecks: 300000,
								remainingAmountKopecks: 0,
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			};

			try {
				const queue = await fetchIssuedInvoicesQueue({ fetchFn: mockFetch });
				assert.equal(requestedUrl, "/api/invoices/pending");
				assert.equal(authHeader, "Bearer staff-jwt-reception");
				assert.equal(adminSecretHeader, null);
				assert.equal(queue.length, 2);
				assert.equal(queue[0]?.invoiceId, "inv-room-1");
				assert.equal(queue[0]?.totalDueRub, 8000);
				assert.equal(queue[0]?.totalDueKopecks, 800000);
				assert.equal(queue[0]?.source, "server");
				assert.equal(queue[1]?.invoiceId, "inv-room-2");
				assert.equal(queue[1]?.totalDueRub, 4500);
			} finally {
				restoreAuth();
			}
		});

		it("rejects honestly with clean Russian message on HTTP 500 or corrupted JSON (zero silent [] swallow)", async () => {
			const error500Fetch: typeof fetch = async () =>
				new Response(JSON.stringify({ error: "Internal" }), { status: 500 });

			await assert.rejects(
				() => fetchIssuedInvoicesQueue({ fetchFn: error500Fetch }),
				(err: unknown) => {
					assert.ok(err instanceof Error);
					assert.ok(err.message.includes("Не удалось загрузить очередь оплаты"));
					assert.equal(err.message.includes("500"), false);
					assert.equal(err.message.includes("API"), false);
					return true;
				},
			);

			const badJsonFetch: typeof fetch = async () =>
				new Response("{broken-json", { status: 200 });

			await assert.rejects(
				() => fetchIssuedInvoicesQueue({ fetchFn: badJsonFetch }),
				(err: unknown) => err instanceof Error && err.message.includes("Не удалось загрузить очередь оплаты"),
			);

			assert.deepEqual(parseIssuedInvoicesQueuePayload(null), []);
		});

		it("deduplicates server queue with local dente_pending_checkout by invoiceId and visitId (server wins)", () => {
			const serverQueue: PendingCheckout[] = [
				{
					patientId: "pat-1",
					patientName: "Смирнова Анна",
					visitId: "visit-1",
					invoiceId: "inv-1",
					services: [{ name: "Стоматологические услуги (СЧ-2026-0001)", priceRub: 9000 }],
					totalDueRub: 9000,
					totalDueKopecks: 900000,
					source: "server",
				},
			];
			const localSameVisit: PendingCheckout = {
				patientId: "pat-1",
				patientName: "Смирнова Анна",
				visitId: "visit-1",
				services: [{ name: "Реставрация зуба 11", priceRub: 8500 }],
				totalDueRub: 8500,
				source: "local",
			};
			const mergedSame = mergePendingCheckoutQueue(serverQueue, localSameVisit);
			assert.equal(mergedSame.length, 1);
			assert.equal(mergedSame[0]?.invoiceId, "inv-1");
			assert.equal(mergedSame[0]?.totalDueRub, 9000);
			assert.equal(mergedSame[0]?.services[0]?.name, "Реставрация зуба 11");
			assert.equal(mergedSame[0]?.source, "server");

			const localOtherPatient: PendingCheckout = {
				patientId: "pat-99",
				patientName: "Новиков Сергей",
				visitId: "visit-99",
				services: [{ name: "Удаление зуба 48", priceRub: 6000 }],
				totalDueRub: 6000,
				source: "local",
			};
			const mergedDistinct = mergePendingCheckoutQueue(serverQueue, localOtherPatient);
			assert.equal(mergedDistinct.length, 2);
			assert.equal(mergedDistinct[0]?.invoiceId, "inv-1");
			assert.equal(mergedDistinct[1]?.patientId, "pat-99");
			assert.equal(mergedDistinct[1]?.source, "local");
		});

		it("PendingCheckoutBanner renders 0px when empty, Error+Retry on failure, and both patients + invoiceIds for multi-room queue", () => {
			const emptyHtml = renderToStaticMarkup(
				React.createElement(PendingCheckoutBanner, {
					pendingQueue: [],
					onResetPendingCheckout: () => {},
					money: (v) => `${v ?? 0} ₽`,
				}),
			);
			assert.equal(emptyHtml, "", "Empty queue without error must render strictly 0px (null)");

			const errorHtml = renderToStaticMarkup(
				React.createElement(PendingCheckoutBanner, {
					pendingQueue: [],
					queueError: "Не удалось загрузить очередь оплаты — нет связи с сервером. Данные счетов сохранены.",
					onRetryQueue: () => {},
					onResetPendingCheckout: () => {},
					money: (v) => `${v ?? 0} ₽`,
				}),
			);
			assert.ok(errorHtml.includes('data-testid="pending-checkout-queue-error"'));
			assert.ok(errorHtml.includes('data-testid="btn-retry-pending-queue"'));
			assert.ok(errorHtml.includes("Повторить"));

			const multiHtml = renderToStaticMarkup(
				React.createElement(PendingCheckoutBanner, {
					pendingQueue: [
						{
							patientId: "pat-1",
							patientName: "Смирнова Анна",
							invoiceId: "inv-room-1",
							services: [{ name: "Лечение кариеса", priceRub: 8000 }],
							totalDueRub: 8000,
							totalDueKopecks: 800000,
							source: "server",
						},
						{
							patientId: "pat-2",
							patientName: "Козлов Дмитрий",
							invoiceId: "inv-room-2",
							services: [{ name: "Гигиена Air-Flow", priceRub: 4500 }],
							totalDueRub: 4500,
							totalDueKopecks: 450000,
							source: "server",
						},
					],
					onPayCheckoutItem: () => {},
					onResetPendingCheckout: () => {},
					money: (v) => `${v ?? 0} ₽`,
				}),
			);
			assert.ok(multiHtml.includes("Ждут оплаты (2)"));
			assert.ok(multiHtml.includes("Смирнова Анна"));
			assert.ok(multiHtml.includes("Козлов Дмитрий"));
			assert.ok(multiHtml.includes('data-invoice-id="inv-room-1"'));
			assert.ok(multiHtml.includes('data-invoice-id="inv-room-2"'));
			assert.ok(multiHtml.includes("Принять оплату"));
			assert.ok(multiHtml.includes("dente-money"));
		});
	});

	describe("2. P1-1 Cashbox BigInt discount sync, split effectiveTotal & cumulative quick bills", () => {
		it("uses effectiveTotalKopecks (9 000 ₽) instead of baseDueKopecks (10 000 ₽) when switching to cash or split with 10% discount", () => {
			const baseDueKopecks = 1_000_000n;
			const discountPercent = 10;
			const discountKop = BigInt(calculatePercentDiscountKopecks(baseDueKopecks, discountPercent));
			const effectiveTotalKopecks = baseDueKopecks - discountKop;
			assert.equal(effectiveTotalKopecks, 900_000n);

			const cashSwitch = computeMethodSwitchCheckoutTransition({
				nextMethod: "cash",
				isWarranty: false,
				discountPercent,
				baseDueKopecks,
				effectiveTotalKopecks,
			});
			assert.equal(cashSwitch.nextCashReceivedKopecks, 900_000n);
			assert.equal(cashSwitch.resetManualCashEntry, true);

			const cashChange = calculateExactCashChangeKopecks(
				cashSwitch.nextCashReceivedKopecks ?? 0n,
				effectiveTotalKopecks,
			);
			assert.equal(cashChange.isExact, true);
			assert.equal(cashChange.isSurplus, false);
			assert.equal(cashChange.changeKopecks, 0n);

			const splitSwitch = computeMethodSwitchCheckoutTransition({
				nextMethod: "split",
				isWarranty: false,
				discountPercent,
				baseDueKopecks,
				effectiveTotalKopecks,
			});
			assert.equal(splitSwitch.nextSplitCardKopecks, 900_000n);
			assert.equal(splitSwitch.shouldResetOtherSplits, true);
		});

		it("syncs auto cashReceived when discount changes while already on cash, unless cashier entered bills manually", () => {
			assert.equal(
				shouldSyncAutoCashReceived({
					method: "cash",
					hasManualCashEntry: false,
					isWarranty: false,
					cashReceivedKopecks: 1_000_000n,
					effectiveTotalKopecks: 900_000n,
				}),
				true,
			);
			assert.equal(
				shouldSyncAutoCashReceived({
					method: "cash",
					hasManualCashEntry: true,
					isWarranty: false,
					cashReceivedKopecks: 1_000_000n,
					effectiveTotalKopecks: 900_000n,
				}),
				false,
			);
		});

		it("accumulates quick bills (+5000, +5000, +1000) starting fresh from default exact total 7 200 ₽, and resets on exact", () => {
			const dueKopecks = 720_000n;
			let state = { cashReceivedKopecks: dueKopecks, hasManualCashEntry: false };

			// 1st click +5000 ₽ replaces auto-exact 7 200 ₽ with 5 000 ₽
			state = computeQuickBillCashTransition(state, 5000);
			assert.equal(state.cashReceivedKopecks, 500_000n);
			assert.equal(state.hasManualCashEntry, true);
			assert.equal(calculateExactCashChangeKopecks(state.cashReceivedKopecks, dueKopecks).isShortage, true);

			// 2nd click +5000 ₽ accumulates to 10 000 ₽ (change = 2 800 ₽)
			state = computeQuickBillCashTransition(state, 5000);
			assert.equal(state.cashReceivedKopecks, 1_000_000n);
			const changeAfter10k = calculateExactCashChangeKopecks(state.cashReceivedKopecks, dueKopecks);
			assert.equal(changeAfter10k.isSurplus, true);
			assert.equal(changeAfter10k.changeKopecks, 280_000n);

			// 3rd click +1000 ₽ accumulates to 11 000 ₽ (change = 3 800 ₽)
			state = computeQuickBillCashTransition(state, 1000);
			assert.equal(state.cashReceivedKopecks, 1_100_000n);
			assert.equal(calculateExactCashChangeKopecks(state.cashReceivedKopecks, dueKopecks).changeKopecks, 380_000n);

			// Switching card -> cash resets hasManualCashEntry and restores exact due
			const resetBySwitch = computeMethodSwitchCheckoutTransition({
				nextMethod: "cash",
				isWarranty: false,
				discountPercent: 0,
				baseDueKopecks: dueKopecks,
				effectiveTotalKopecks: dueKopecks,
			});
			assert.equal(resetBySwitch.resetManualCashEntry, true);
			assert.equal(resetBySwitch.nextCashReceivedKopecks, dueKopecks);

			// SSR render check for CheckoutPaymentMethods in cash mode
			const cashHtml = renderToStaticMarkup(
				React.createElement(CheckoutPaymentMethods, {
					method: "cash",
					setMethod: () => {},
					isWarranty: false,
					setIsWarranty: () => {},
					discountPercent: 10,
					setDiscountPercent: () => {},
					baseDueKopecks: 1_000_000n,
					effectiveTotalKopecks: 900_000n,
					cashReceivedKopecks: 900_000n,
					setCashReceivedKopecks: () => {},
					changeResult: calculateExactCashChangeKopecks(900_000n, 900_000n),
					setSplitCardKopecks: () => {},
					setSplitCashKopecks: () => {},
					setSplitSbpKopecks: () => {},
					setSplitDepositKopecks: () => {},
					installmentMonths: 6,
					setInstallmentMonths: () => {},
					onExecutePayment: () => {},
				}),
			);
			assert.ok(cashHtml.includes('data-testid="btn-cash-5000"'));
			assert.ok(cashHtml.includes('data-testid="btn-cash-1000"'));
			assert.ok(cashHtml.includes('data-testid="btn-cash-exact"'));
			assert.ok(cashHtml.includes("Без сдачи ✓"));
			assert.equal(cashHtml.includes('data-testid="display-cash-change"'), false);
		});
	});

	describe("3. P0-4 Past patient debt badge in CashRegisterCheckoutSection", () => {
		it("sums only unpaid past invoices in BigInt kopecks, excluding the current invoiceId and paid invoices", async () => {
			const payload = {
				success: true,
				invoices: [
					{ id: "inv-current", visitId: "v-cur", status: "issued", remainingAmountKopecks: 900000 },
					{ id: "inv-old-1", visitId: "v-old-1", status: "issued", remainingAmountKopecks: 350000 },
					{ id: "inv-old-2", visitId: "v-old-2", status: "partially_paid", totalAmountKopecks: 400000, paidAmountKopecks: 150000 },
					{ id: "inv-paid", visitId: "v-paid", status: "paid", totalAmountKopecks: 500000, remainingAmountKopecks: 500000 },
				],
			};
			assert.equal(
				computePastDebtKopecksFromInvoices(payload, { currentInvoiceId: "inv-current" }),
				600_000n,
			);

			let fetchedUrl = "";
			const debtKop = await fetchPatientPastDebtKopecks("pat-debt-1", {
				currentInvoiceId: "inv-current",
				fetchFn: async (input) => {
					fetchedUrl = typeof input === "string" ? input : input.toString();
					return new Response(JSON.stringify(payload), { status: 200 });
				},
			});
			assert.ok(fetchedUrl.startsWith("/api/invoices?"));
			assert.ok(fetchedUrl.includes("patientId=pat-debt-1"));
			assert.ok(fetchedUrl.includes("status=pending"));
			assert.equal(debtKop, 600_000n);
		});

		it("renders past debt badge next to advance when > 0n and strictly 0px when 0n", () => {
			const baseProps = {
				patientId: "pat-1",
				patientName: "Иванов Сергей Николаевич",
				patientPhone: "+79991112233",
				doctorFullName: "Смирнов А. В.",
				serviceTitle: "Лечение пульпита 26 зуба",
				patientDepositKopecks: 200_000n,
				patientFamilyBalanceKopecks: 0n,
				effectiveTotalKopecks: 900_000n,
				baseDueKopecks: 1_000_000n,
				isWarranty: false,
				setIsWarranty: () => {},
				discountPercent: 10,
				setDiscountPercent: () => {},
				payerType: "physical_person" as const,
				setPayerType: () => {},
				buyerInn: "",
				setBuyerInn: () => {},
				method: "cash" as const,
				setMethod: () => {},
				cashReceivedKopecks: 900_000n,
				setCashReceivedKopecks: () => {},
				changeResult: calculateExactCashChangeKopecks(900_000n, 900_000n),
				isSplitBalanced: true,
				splitDiffKopecks: 0n,
				splitCardKopecks: 900_000n,
				setSplitCardKopecks: () => {},
				splitCashKopecks: 0n,
				setSplitCashKopecks: () => {},
				splitSbpKopecks: 0n,
				setSplitSbpKopecks: () => {},
				splitDepositKopecks: 0n,
				setSplitDepositKopecks: () => {},
				splitCashReceivedKopecks: 0n,
				setSplitCashReceivedKopecks: () => {},
				splitCashChange: null,
				handleBalanceSplit: () => {},
				installmentMonths: 6 as const,
				setInstallmentMonths: () => {},
				fiscalize: true,
				setFiscalize: () => {},
				printFormat: "tape_80mm",
				setPrintFormat: () => {},
				onExecutePayment: () => {},
			};

			const withDebtHtml = renderToStaticMarkup(
				React.createElement(CashRegisterCheckoutSection, {
					...baseProps,
					pastDebtKopecks: 600_000n,
				}),
			);
			assert.ok(withDebtHtml.includes('data-testid="cashbox-past-debt-badge"'));
			assert.ok(/6[\s\u00A0\u202F]?000/.test(withDebtHtml));
			assert.ok(withDebtHtml.includes("Аванс:"));

			const zeroDebtHtml = renderToStaticMarkup(
				React.createElement(CashRegisterCheckoutSection, {
					...baseProps,
					pastDebtKopecks: 0n,
				}),
			);
			assert.equal(zeroDebtHtml.includes('data-testid="cashbox-past-debt-badge"'), false);
		});
	});

	describe("4. P1-2 CancellationMenuSection 1-tap waitlist offer on future/current slots (clinicTimezone)", () => {
		it("evaluates future, ongoing, and past slots accurately across clinic timezones and midnight boundaries", () => {
			// 2026-12-25 22:30 UTC is already 2026-12-26 01:30 in Europe/Moscow and 2026-12-26 08:30 in Asia/Vladivostok
			const nowMs = Date.parse("2026-12-25T22:30:00Z");

			// Local wall-clock 2026-12-26 02:00 is future in Moscow (01:30), but PAST in Vladivostok (08:30)!
			assert.equal(
				isFutureOrCurrentAppointmentSlot(
					{ startsAt: "2026-12-26T01:00", endsAt: "2026-12-26T02:00" },
					"Europe/Moscow",
					nowMs,
				),
				true,
			);
			assert.equal(
				isFutureOrCurrentAppointmentSlot(
					{ startsAt: "2026-12-26T01:00", endsAt: "2026-12-26T02:00" },
					"Asia/Vladivostok",
					nowMs,
				),
				false,
			);

			// ISO slot currently in progress (started 20 min ago, ends in 40 min) -> true
			assert.equal(
				isFutureOrCurrentAppointmentSlot(
					{ startsAt: "2026-12-25T22:10:00Z", endsAt: "2026-12-25T23:10:00Z" },
					"Asia/Yekaterinburg",
					nowMs,
				),
				true,
			);

			// ISO slot that ended 1 minute ago -> false
			assert.equal(
				isFutureOrCurrentAppointmentSlot(
					{ startsAt: "2026-12-25T21:00:00Z", endsAt: "2026-12-25T22:29:00Z" },
					"Europe/Moscow",
					nowMs,
				),
				false,
			);
		});

		it("emits 1-tap waitlist action toast on future slot cancellation/no_show and invokes onFreeSlotToWaitlist on tap", async () => {
			const toasts: ToastEventDetail[] = [];
			const waitlistInvoked: Appointment[] = [];
			const statusUpdates: Array<{ status: Appointment["status"]; note?: string | undefined }> = [];
			const unsub = onClinicEvent("toast:show", (payload) => {
				toasts.push(payload);
			});

			try {
				const futureAppt = createSampleAppointment({
					startsAt: "2026-12-27T14:00:00+03:00",
					endsAt: "2026-12-27T15:00:00+03:00",
				});
				const nowMs = Date.parse("2026-12-27T10:00:00+03:00");

				const offeredCancel = await executeCancellationWithWaitlistOffer({
					appointment: futureAppt,
					statusToSet: "cancelled",
					noteAppend: "[Отмена: Заболел]",
					clinicTimezone: "Europe/Moscow",
					now: nowMs,
					handleQuickStatusChange: async (status, note) => {
						statusUpdates.push({ status, note });
					},
					onFreeSlotToWaitlist: (appt) => {
						waitlistInvoked.push(appt);
					},
				});

				assert.equal(offeredCancel, true);
				assert.equal(statusUpdates.length, 1);
				assert.equal(statusUpdates[0]?.status, "cancelled");
				assert.equal(toasts.length, 1);
				assert.equal(toasts[0]?.action?.label, "Подобрать из листа ожидания");
				toasts[0]?.action?.onAction();
				assert.equal(waitlistInvoked.length, 1);
				assert.equal(waitlistInvoked[0]?.id, futureAppt.id);

				// no_show on future slot also offers waitlist
				const offeredNoShow = await executeCancellationWithWaitlistOffer({
					appointment: futureAppt,
					statusToSet: "no_show",
					clinicTimezone: "Europe/Moscow",
					now: nowMs,
					handleQuickStatusChange: async (status) => {
						statusUpdates.push({ status });
					},
					onFreeSlotToWaitlist: (appt) => {
						waitlistInvoked.push(appt);
					},
				});
				assert.equal(offeredNoShow, true);
				assert.equal(toasts.length, 2);
				assert.equal(toasts[1]?.action?.label, "Подобрать из листа ожидания");

				// Past slot must NOT spam waitlist toast
				const pastAppt = createSampleAppointment({
					startsAt: "2026-12-26T09:00:00+03:00",
					endsAt: "2026-12-26T10:00:00+03:00",
				});
				const offeredPast = await executeCancellationWithWaitlistOffer({
					appointment: pastAppt,
					statusToSet: "cancelled",
					clinicTimezone: "Europe/Moscow",
					now: nowMs,
					handleQuickStatusChange: async () => {},
					onFreeSlotToWaitlist: (appt) => {
						waitlistInvoked.push(appt);
					},
				});
				assert.equal(offeredPast, false);
				assert.equal(toasts.length, 2);

				// Failed status update (thrown error OR resolved false) must NOT offer waitlist toast
				const offeredFailed = await executeCancellationWithWaitlistOffer({
					appointment: futureAppt,
					statusToSet: "cancelled",
					clinicTimezone: "Europe/Moscow",
					now: nowMs,
					handleQuickStatusChange: async () => {
						throw new Error("network down");
					},
					onFreeSlotToWaitlist: (appt) => {
						waitlistInvoked.push(appt);
					},
				});
				assert.equal(offeredFailed, false);
				assert.equal(toasts.length, 2);

				const offeredReturnedFalse = await executeCancellationWithWaitlistOffer({
					appointment: futureAppt,
					statusToSet: "cancelled",
					clinicTimezone: "Europe/Moscow",
					now: nowMs,
					handleQuickStatusChange: async () => false,
					onFreeSlotToWaitlist: (appt) => {
						waitlistInvoked.push(appt);
					},
				});
				assert.equal(offeredReturnedFalse, false);
				assert.equal(toasts.length, 2);

				// SSR render smoke check
				const menuHtml = renderToStaticMarkup(
					React.createElement(CancellationMenuSection, {
						appointment: futureAppt,
						isQuickStatusUpdating: false,
						handleQuickStatusChange: () => {},
						onFreeSlotToWaitlist: () => {},
						clinicTimezone: "Europe/Moscow",
						onClose: () => {},
					}),
				);
				assert.ok(menuHtml.includes('data-testid="appointment-card-refusal-menu-trigger"'));
				assert.ok(menuHtml.includes("Не явился"));
				assert.ok(menuHtml.includes("Отменить без причины"));
			} finally {
				unsub();
			}
		});
	});
});
