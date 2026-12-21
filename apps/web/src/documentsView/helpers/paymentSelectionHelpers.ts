/**
 * @file apps/web/src/documentsView/helpers/paymentSelectionHelpers.ts
 * @description Canonical re-export shim to SSOT `apps/web/src/helpers/financialHelpers.ts` (Mandate 8bf).
 * Preserves pruning, legacy unscoped key migration, and zero `as Partial<...>` casts.
 */

export {
	documentPaymentSelectionStorageKey,
	documentPaymentSelectionLocalKey,
	emptyDocumentPaymentSelectionStore,
	normalizedDocumentPaymentSelectionIds,
	loadDocumentPaymentSelectionStore,
	loadDocumentPaymentSelection,
	saveDocumentPaymentSelection,
} from "../../helpers/financialHelpers";

export type {
	DocumentPaymentSelectionEntry,
	DocumentPaymentSelectionStore,
} from "../../helpers/types";
