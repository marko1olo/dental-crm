import { parseStrictFiniteNumber } from "@dental/shared";
import type { OneCSyncPayload } from "./types.js";

const UUID_REGEX =
	/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const DECIMAL_RUBLES_RE = /^(-)?(\d+)(?:\.(\d+))?$/;

/**
 * Strict decimal-string to BigInt kopecks parser (zero IEEE-754 float drift).
 * Accepts comma or dot decimal separators and whitespace grouping (e.g. "1 250,50", "-500.00").
 * Half-up rounds on the 3rd fractional digit; returns null for empty or invalid strings (never 0).
 */
export function parseDecimalRublesToKopecksBigIntStrict(raw: string | undefined): bigint | null {
	if (typeof raw !== "string") return null;
	const cleaned = raw.replace(/[\s\u00a0\u202f]+/g, "").replace(/\u2212/g, "-").replace(/,/g, ".");
	if (!cleaned) return null;
	const match = DECIMAL_RUBLES_RE.exec(cleaned);
	if (!match) return null;
	const sign = match[1] ? -1n : 1n;
	const whole = BigInt(match[2] ?? "0");
	const fracRaw = match[3] ?? "";
	const fracPadded = `${fracRaw}000`.slice(0, 3);
	let kop = BigInt(fracPadded.slice(0, 2));
	const thirdDigit = fracPadded.charCodeAt(2) - 48;
	if (thirdDigit >= 5) {
		kop += 1n;
	}
	return sign * (whole * 100n + kop);
}

function parseOfferWarehouseQty(raw: string | undefined): number | null {
	if (!raw) return null;
	const parsed = parseStrictFiniteNumber(raw);
	if (parsed === null || parsed < 0) return null;
	return parsed;
}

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
			warehouseQtySum?: number | undefined;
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
		onOpenTag(name: string, depth: number, attributes?: Record<string, string>): void {
			if (!currentBlock) {
				if (name === "Документ") {
					currentBlock = { kind: "document", depth };
				} else if (name === "Предложение") {
					currentBlock = { kind: "offer", depth };
				} else if (name === "Оплата") {
					currentBlock = { kind: "payment", depth };
				}
				return;
			}
			// CommerceML 2.09 attribute form: <Склады><Склад ИдСклада="..." КоличествоНаСкладе="..."/></Склады>
			if (
				currentBlock.kind === "offer" &&
				name === "Склад" &&
				depth === currentBlock.depth + 2 &&
				attributes
			) {
				const qtyAttr = attributes["КоличествоНаСкладе"] ?? attributes["Количество"];
				const qty = parseOfferWarehouseQty(qtyAttr);
				if (qty !== null) {
					currentBlock.warehouseQtySum = (currentBlock.warehouseQtySum ?? 0) + qty;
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
						const normalizedPosted = currentBlock.postedRaw?.trim().toLowerCase() ?? "";
						// Fail-closed: absent <Проведен> must never be assumed posted.
						const isPosted =
							normalizedPosted === "true" ||
							normalizedPosted === "1" ||
							normalizedPosted === "да";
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
				} else if (
					depth === currentBlock.depth + 3 &&
					trimmedText &&
					((tagStack[currentBlock.depth] === "Остатки" &&
						tagStack[currentBlock.depth + 1] === "Остаток" &&
						name === "Количество") ||
						(tagStack[currentBlock.depth] === "ОстаткиПоСкладам" &&
							tagStack[currentBlock.depth + 1] === "Остаток" &&
							name === "Количество") ||
						(tagStack[currentBlock.depth] === "КоличествоНаСкладах" &&
							tagStack[currentBlock.depth + 1] === "КоличествоНаСкладе" &&
							name === "Количество") ||
						(tagStack[currentBlock.depth] === "Склады" &&
							tagStack[currentBlock.depth + 1] === "Склад" &&
							name === "КоличествоНаСкладе"))
				) {
					const qty = parseOfferWarehouseQty(trimmedText);
					if (qty !== null) {
						currentBlock.warehouseQtySum = (currentBlock.warehouseQtySum ?? 0) + qty;
					}
				} else if (
					depth === currentBlock.depth + 4 &&
					trimmedText &&
					tagStack[currentBlock.depth] === "Остатки" &&
					tagStack[currentBlock.depth + 1] === "Остаток" &&
					tagStack[currentBlock.depth + 2] === "Склад" &&
					name === "Количество"
				) {
					const qty = parseOfferWarehouseQty(trimmedText);
					if (qty !== null) {
						currentBlock.warehouseQtySum = (currentBlock.warehouseQtySum ?? 0) + qty;
					}
				} else if (depth === currentBlock.depth && name === "Предложение") {
					const directQty =
						currentBlock.qtyRaw !== undefined
							? parseOfferWarehouseQty(currentBlock.qtyRaw)
							: null;
					const resolvedQty = directQty ?? currentBlock.warehouseQtySum ?? null;
					if (
						(currentBlock.id || currentBlock.sku) &&
						resolvedQty !== null &&
						Number.isFinite(resolvedQty) &&
						resolvedQty >= 0
					) {
						const kopBigInt = parseDecimalRublesToKopecksBigIntStrict(currentBlock.priceRaw);
						const unitCostKopecks =
							kopBigInt !== null &&
							kopBigInt >= 0n &&
							kopBigInt <= BigInt(Number.MAX_SAFE_INTEGER)
								? Number(kopBigInt)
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
							updatedQty: resolvedQty,
							...(unitCostKopecks !== undefined ? { unitCostKopecks } : {}),
						});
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
