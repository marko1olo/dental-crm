import type { FefoTrafficStatus } from "../fefoTrafficLight.js";
import type { InventoryItem } from "../useInventoryLogic.js";

export interface WarehouseBatchTrackingModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly items: readonly InventoryItem[];
	readonly selectedItem?: InventoryItem | null | undefined;
	readonly onDeductBatch?:
		| ((
				item: InventoryItem,
				qty: number,
				lotNumber: string,
		  ) => void | Promise<void>)
		| undefined;
	readonly onReceiveBatch?:
		| ((
				item: InventoryItem,
				qty: number,
				lotNumber: string,
				expirationDate: string,
		  ) => void | Promise<void>)
		| undefined;
	readonly onWriteOffExpired?:
		| ((item: InventoryItem, lotNumber: string) => void)
		| undefined;
}

export type BatchFilter = "all" | "expired" | "warning_soon" | "good";

export interface EnrichedBatch {
	readonly item: InventoryItem;
	readonly lotNumber: string;
	readonly expirationDate: string;
	readonly daysLeft: number;
	readonly fefoStatus: FefoTrafficStatus | "unknown";
	readonly fefoBadge: string;
	readonly quantity: number;
}
