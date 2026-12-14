/**
 * aggregatorSlotCoordinator.ts — Единый координатор слотов и броней агрегаторов (W50 / H-24).
 *
 * Инварианты:
 * - Нулевые двойные записи: атомарный захват через executeBookingTransaction + 409 SLOT_TAKEN
 * - Детерминированный расчёт окон строго в IANA таймзоне клиники (без toISOString().slice(0, 10))
 * - Zero-PHI в публичных слотах (0 ФИО/телефонов/диагнозов пациентов)
 * - TX-split на всех внешних вызовах: короткая Write TX -> внешний HTTP (AbortController <= 10s) -> короткая Write TX
 */

export { calculatePublicSlotsForAggregatorInTx } from "./slotCoordinatorModules/publicSlotsCalculator.js";
export { handleAggregatorWebhookInTx } from "./slotCoordinatorModules/webhookEventDispatcher.js";
export { recordSlotClickedWithTxSplit } from "./slotCoordinatorModules/slotClickedSyncHandler.js";
export { syncAppointmentStatusWithTxSplit } from "./slotCoordinatorModules/appointmentStatusSyncHandler.js";
export { formatBookingChannelLabel } from "./slotCoordinatorModules/slotCoordinatorHelpers.js";
