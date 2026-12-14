import { rublesToKopecks } from "@dental/shared";
import type { OneCSyncPayload } from "./types.js";

const UUID_REGEX =
	/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

type ActiveBlock =
	| {
			readonly kind: "document";
			readonly depth: number;
			id?: string;
			number?: string;
			postedAtIso?: string;
			postedRaw?: string;
			requisiteName?: string | undefined;
			requisiteValue?: string | undefined;
	  }
	| {
			readonly kind: "offer";
			readonly depth: number;
			id?: string;
			sku?: string;
			qtyRaw?: string;
			priceRaw?: string;
	  }
	| {
			readonly kind: "payment";
			readonly depth: number;
			id?: string;
			receiptNumber?: string;
			status?: string;
	  };

export function createCommerceMlBlockAccumulator() {
	let currentBlock: ActiveBlock | null = null;
	let explicitSyncId: string | undefined;

	const postedDocumentConfirmations: OneCSyncPayload["postedDocumentConfirmations"] =
		[];
	const inventoryStockUpdates: OneCSyncPayload["inventoryStockUpdates"] = [];
	const reconciledPayments: OneCSyncPayload["reconciledPayments"] = [];

	return {
		onOpenTag(name: string, depth: number): void {
			if (!currentBlock) {
				if (name === "Документ") {
					currentBlock = { kind: "document", depth };
				} else if (name === "Предложение") {
					currentBlock = { kind: "offer", depth };
				} else if (name === "Оплата") {
					currentBlock = { kind: "payment", depth };
				}
			}
		},

		onCloseTag(
			name: string,
			depth: number,
			trimmedText: string,
			tagStack: readonly string[],
		): void {
			if (!currentBlock && name === "ИдПакета" && trimmedText) {
				explicitSyncId = trimmedText;
				return;
			}
			if (!currentBlock) return;

			if (currentBlock.kind === "document") {
				if (depth === currentBlock.depth + 1) {
					if (name === "Ид" && trimmedText) currentBlock.id = trimmedText;
					else if (name === "Номер" && trimmedText)
						currentBlock.number = trimmedText;
					else if (name === "Дата" && trimmedText)
						currentBlock.postedAtIso = trimmedText;
					else if (name === "Проведен" && trimmedText)
						currentBlock.postedRaw = trimmedText;
				} else if (
					depth === currentBlock.depth + 3 &&
					tagStack[currentBlock.depth + 1] === "ЗначениеРеквизита"
				) {
					if (name === "Наименование") currentBlock.requisiteName = trimmedText;
					else if (name === "Значение")
						currentBlock.requisiteValue = trimmedText;
				} else if (
					depth === currentBlock.depth + 2 &&
					name === "ЗначениеРеквизита"
				) {
					if (
						currentBlock.requisiteName === "Проведен" &&
						currentBlock.requisiteValue
					) {
						currentBlock.postedRaw = currentBlock.requisiteValue;
					}
					currentBlock.requisiteName = undefined;
					currentBlock.requisiteValue = undefined;
				} else if (depth === currentBlock.depth && name === "Документ") {
					if (currentBlock.id && currentBlock.number) {
						const isPosted = currentBlock.postedRaw
							? currentBlock.postedRaw.toLowerCase() !== "false"
							: true;
						postedDocumentConfirmations.push({
							documentId: currentBlock.id,
							documentNumber: currentBlock.number,
							isPosted,
							oneCDocumentNumber: currentBlock.number,
							...(currentBlock.postedAtIso
								? { postedAtIso: currentBlock.postedAtIso }
								: {}),
						});
					}
					currentBlock = null;
				}
				return;
			}

			if (currentBlock.kind === "offer") {
				if (depth === currentBlock.depth + 1) {
					if (name === "Ид" && trimmedText) currentBlock.id = trimmedText;
					else if (name === "Артикул" && trimmedText)
						currentBlock.sku = trimmedText;
					else if (name === "Количество" && trimmedText)
						currentBlock.qtyRaw = trimmedText;
					else if (name === "ЦенаЗаЕдиницу" && trimmedText)
						currentBlock.priceRaw = trimmedText;
				} else if (
					depth === currentBlock.depth + 3 &&
					name === "ЦенаЗаЕдиницу" &&
					trimmedText &&
					!currentBlock.priceRaw
				) {
					currentBlock.priceRaw = trimmedText;
				} else if (depth === currentBlock.depth && name === "Предложение") {
					if (
						(currentBlock.id || currentBlock.sku) &&
						currentBlock.qtyRaw !== undefined
					) {
						const updatedQty = Number(currentBlock.qtyRaw.replace(",", "."));
						if (Number.isFinite(updatedQty) && updatedQty >= 0) {
							const priceNum = currentBlock.priceRaw
								? Number(currentBlock.priceRaw.replace(",", "."))
								: undefined;
							const unitCostKopecks =
								priceNum !== undefined &&
								Number.isFinite(priceNum) &&
								priceNum >= 0
									? rublesToKopecks(priceNum)
									: undefined;
							inventoryStockUpdates.push({
								...(currentBlock.id && UUID_REGEX.test(currentBlock.id)
									? { itemId: currentBlock.id }
									: {}),
								...(currentBlock.sku
									? { sku: currentBlock.sku }
									: currentBlock.id
										? { sku: currentBlock.id }
										: {}),
								updatedQty,
								...(unitCostKopecks !== undefined ? { unitCostKopecks } : {}),
							});
						}
					}
					currentBlock = null;
				}
				return;
			}

			if (depth === currentBlock.depth + 1) {
				if (name === "Ид" && trimmedText) currentBlock.id = trimmedText;
				else if (name === "НомерЧека" && trimmedText)
					currentBlock.receiptNumber = trimmedText;
				else if (name === "Статус" && trimmedText)
					currentBlock.status = trimmedText;
			} else if (depth === currentBlock.depth && name === "Оплата") {
				if (currentBlock.id && UUID_REGEX.test(currentBlock.id)) {
					reconciledPayments.push({
						paymentId: currentBlock.id,
						status: currentBlock.status || "reconciled",
						...(currentBlock.receiptNumber
							? { fiscalReceiptNumber: currentBlock.receiptNumber }
							: {}),
					});
				}
				currentBlock = null;
			}
		},

		snapshot() {
			return {
				explicitSyncId,
				postedDocumentConfirmations,
				inventoryStockUpdates,
				reconciledPayments,
			};
		},
	};
}
