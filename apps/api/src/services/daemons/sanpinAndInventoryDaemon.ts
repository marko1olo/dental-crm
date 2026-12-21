/**
 * sanpinAndInventoryDaemon.ts — Canonical Master Facade (Layer 5).
 *
 * 21:30 PM SanPiN 3.3686-21 Kraft Pack & High-Cost Inventory Reconciliation Daemon.
 * Preserves 100% backward compatibility across all call sites,
 * re-exporting clinical types, schema, evaluators, and audit runners.
 */

export type {
	ExpensiveMaterialsInventoryAuditOptions,
	InventoryDiscrepancyType,
	InventoryReconciliationAlertItem,
	KraftPackEvaluationInput,
	SanpinAlertSeverity,
	SanpinAndInventoryAuditDigest,
	SanpinAndInventoryAuditOptions,
	SanpinDaemonSchedulerConfig,
	SanpinPackStatus,
	SanpinSterilizationAlertItem,
	SanpinSterilizationAuditOptions,
	SurgicalActInput,
	WarehouseTransactionInput,
} from "./sanpinDaemon/index.js";

export {
	DISCREPANCY_TYPE_RU_MAP,
	PACKAGING_TYPE_RU_MAP,
	SanpinDaemonScheduler,
	defaultSanpinDaemonScheduler,
	evaluateKraftPackShelfLife,
	extractRecognizedBrand,
	formatShiftDateInClinicTz,
	normalizeText,
	reconcileSurgicalActWithInventory,
	runExpensiveMaterialsInventoryAudit,
	runSanpinAndInventoryAudit,
	runSanpinSterilizationAudit,
} from "./sanpinDaemon/index.js";
