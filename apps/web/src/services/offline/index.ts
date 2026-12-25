/**
 * DENTE CRM — Offline-First Service Module
 *
 * Централизованный экспорт:
 * - Модели типов и контракты очереди мутаций и черновиков
 * - Хранилище IndexedDB / LocalStorage
 * - Движок синхронизации с бэкендом (Sync Gateway)
 */

export * from "./types";
export * from "./offlineStorage";
export * from "./offlineSyncService";
export * from "./lanMeshReplicationService";
export * from "./offlineBackupService";
export * from "./offlineIntegrityService";

export * from "./lanP2PDispatcher";
export * from "../../utils/lowSpecHddOptimizer";
export * from "./storageQuotaGuard";

// Domain queues & network resilience (Mandate 8c, 8e, 8n)
export * from "../../offline/offlineVisitDrafting";
export * from "../../offline/offlineAppointmentQueue";
export * from "../../offline/offlinePricelistCache";
export * from "../../offline/offlinePaymentQueue";
export * from "../../offline/networkResilience";

// 152-ФЗ / HIPAA Local Model Storage
export * from "./opgModelStorage";
