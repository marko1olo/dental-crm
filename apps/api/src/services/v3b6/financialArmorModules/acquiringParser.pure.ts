import {
	rublesToKopecks,
	type AcquiringReconcileBody,
	type AcquiringReconcileTerminalItemInput,
} from "@dental/shared";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import type { NormalizedTerminalTransaction } from "./financialArmorTypes.js";

export function splitCsvLine(line: string, delimiter: string): string[] {
	const result: string[] = [];
	let current = "";
	let inQuotes = false;
	for (let i = 0; i < line.length; i++) {
		const ch = line[i] ?? "";
		if (ch === '"') {
			if (inQuotes && line[i + 1] === '"') {
				current += '"';
				i++;
			} else {
				inQuotes = !inQuotes;
			}
		} else if (ch === delimiter && !inQuotes) {
			result.push(current.trim());
			current = "";
		} else {
			current += ch;
		}
	}
	result.push(current.trim());
	return result;
}

export function parseTimestampStrict(raw: string): Date | null {
	const parsed = new Date(raw);
	if (!Number.isNaN(parsed.getTime())) {
		return parsed;
	}
	return null;
}

export function parseAcquiringReconcileInputOutsideTx(
	body: AcquiringReconcileBody,
): {
	items: NormalizedTerminalTransaction[];
	terminalTotalKopecks: number;
} {
	const normalized: NormalizedTerminalTransaction[] = [];

	const pushTerminalItem = (
		item: AcquiringReconcileTerminalItemInput,
		idx: number,
	) => {
		const ts = parseTimestampStrict(item.transactedAt);
		if (!ts) {
			throw new Error(
				`Некорректная дата/время терминальной транзакции #${idx + 1}: ${item.transactedAt}`,
			);
		}
		normalized.push({
			index: idx,
			externalTransactionId: item.externalTransactionId ?? null,
			rrn: item.rrn ?? null,
			sbpOperationId: item.sbpOperationId ?? null,
			grossAmountKopecks: item.grossAmountKopecks,
			transactedAt: ts,
			rawPayload: item.rawPayload ?? {
				rrn: item.rrn ?? null,
				sbpOperationId: item.sbpOperationId ?? null,
				externalTransactionId: item.externalTransactionId ?? null,
				grossAmountKopecks: item.grossAmountKopecks,
				transactedAt: ts.toISOString(),
			},
		});
	};

	if (Array.isArray(body.terminalItems)) {
		for (let i = 0; i < body.terminalItems.length; i++) {
			const item = body.terminalItems[i];
			if (item) pushTerminalItem(item, normalized.length);
		}
	}

	if (body.rawCsv && body.rawCsv.trim().length > 0) {
		const lines = body.rawCsv
			.split(/\r?\n/)
			.map((l) => l.trim())
			.filter((l) => l.length > 0);
		if (lines.length > 0) {
			const firstLine = lines[0] ?? "";
			const delimiter = firstLine.includes(";") ? ";" : ",";
			const firstCols = splitCsvLine(firstLine, delimiter).map((c) =>
				c.toLowerCase(),
			);
			const hasHeader =
				firstCols.includes("gross_amount_kopecks") ||
				firstCols.includes("amount_kopecks") ||
				firstCols.includes("amount_rub") ||
				firstCols.includes("transacted_at") ||
				firstCols.includes("rrn");

			const startRow = hasHeader ? 1 : 0;
			const colIdx = (names: string[], fallback: number): number => {
				if (!hasHeader) return fallback;
				for (const name of names) {
					const idx = firstCols.indexOf(name);
					if (idx >= 0) return idx;
				}
				return -1;
			};

			const tsIdx = colIdx(["transacted_at", "timestamp", "paid_at"], 0);
			const kopIdx = colIdx(["gross_amount_kopecks", "amount_kopecks"], 1);
			const rubIdx = colIdx(["amount_rub", "gross_amount_rub"], -1);
			const rrnIdx = colIdx(["rrn", "external_rrn"], 2);
			const sbpIdx = colIdx(["sbp_operation_id", "operation_id"], 3);
			const extIdx = colIdx(["external_transaction_id", "transaction_id"], 4);

			for (let r = startRow; r < lines.length; r++) {
				const rowCols = splitCsvLine(lines[r] ?? "", delimiter);
				const tsRaw = tsIdx >= 0 ? (rowCols[tsIdx] ?? "") : "";
				const ts = parseTimestampStrict(tsRaw);
				if (!ts) continue;

				let amountKopecks = 0;
				const kopRaw = kopIdx >= 0 ? (rowCols[kopIdx] ?? "") : "";
				if (/^\d+$/.test(kopRaw)) {
					amountKopecks = Number.parseInt(kopRaw, 10);
				} else if (rubIdx >= 0 && rowCols[rubIdx]) {
					const parsedRub = Number.parseFloat(
						(rowCols[rubIdx] ?? "0").replace(/\s+/g, "").replace(",", "."),
					);
					if (Number.isFinite(parsedRub) && parsedRub > 0) {
						amountKopecks = rublesToKopecks(parsedRub);
					}
				}
				if (
					!Number.isSafeInteger(amountKopecks) ||
					amountKopecks <= 0
				) {
					continue;
				}

				const rrnVal =
					rrnIdx >= 0 && rowCols[rrnIdx] ? (rowCols[rrnIdx] ?? null) : null;
				const sbpVal =
					sbpIdx >= 0 && rowCols[sbpIdx] ? (rowCols[sbpIdx] ?? null) : null;
				const extVal =
					extIdx >= 0 && rowCols[extIdx] ? (rowCols[extIdx] ?? null) : null;

				normalized.push({
					index: normalized.length,
					externalTransactionId: extVal,
					rrn: rrnVal,
					sbpOperationId: sbpVal,
					grossAmountKopecks: amountKopecks,
					transactedAt: ts,
					rawPayload: {
						csvLine: r + 1,
						rrn: rrnVal,
						sbpOperationId: sbpVal,
						externalTransactionId: extVal,
						grossAmountKopecks: amountKopecks,
					},
				});
			}
		}
	}

	const computedTotal = normalized.reduce(
		(acc, item) => acc + item.grossAmountKopecks,
		0,
	);
	if (!Number.isSafeInteger(computedTotal)) {
		throw new Error("Итоговая сумма реестра терминала превышает безопасный диапазон целых чисел.");
	}
	const terminalTotalKopecks =
		body.terminalTotalKopecks !== undefined
			? body.terminalTotalKopecks
			: computedTotal;
	if (!Number.isSafeInteger(terminalTotalKopecks) || terminalTotalKopecks < 0) {
		throw new Error("Некорректная итоговая сумма реестра терминала.");
	}

	return {
		items: normalized,
		terminalTotalKopecks,
	};
}

export function extractPaymentRefs(row: {
	clientMutationId: string | null;
	note: string | null;
	fiscalReceipt: unknown;
}): {
	rrn: string | null;
	sbpOperationId: string | null;
	externalTransactionId: string | null;
} {
	let rrn: string | null = null;
	let sbpOperationId: string | null = null;
	let externalTransactionId: string | null = null;

	if (isPlainRecord(row.fiscalReceipt)) {
		const fr = row.fiscalReceipt;
		if (typeof fr.rrn === "string" && fr.rrn.trim()) rrn = fr.rrn.trim();
		if (!rrn && typeof fr.externalRrn === "string" && fr.externalRrn.trim()) {
			rrn = fr.externalRrn.trim();
		}
		if (
			typeof fr.sbpOperationId === "string" &&
			fr.sbpOperationId.trim()
		) {
			sbpOperationId = fr.sbpOperationId.trim();
		}
		if (
			!sbpOperationId &&
			typeof fr.operationId === "string" &&
			fr.operationId.trim()
		) {
			sbpOperationId = fr.operationId.trim();
		}
		if (
			typeof fr.externalTransactionId === "string" &&
			fr.externalTransactionId.trim()
		) {
			externalTransactionId = fr.externalTransactionId.trim();
		}
	}

	if (row.clientMutationId) {
		const cm = row.clientMutationId.trim();
		if (cm.startsWith("SBPQR-") || cm.startsWith("sbp:")) {
			sbpOperationId = sbpOperationId ?? cm.replace(/^sbp:/, "");
		} else if (cm.startsWith("sberpos:") || cm.startsWith("sberbank:")) {
			externalTransactionId =
				externalTransactionId ?? cm.replace(/^(sberpos|sberbank):/, "");
		}
	}

	if (row.note) {
		const rrnMatch = /RRN\s*[:#]?\s*([A-Za-z0-9_-]{6,64})/i.exec(row.note);
		if (!rrn && rrnMatch?.[1]) {
			rrn = rrnMatch[1].trim();
		}
		const sbpMatch = /SBP(?:QR|_ID)?\s*[:#]?\s*([A-Za-z0-9_-]{6,128})/i.exec(
			row.note,
		);
		if (!sbpOperationId && sbpMatch?.[1]) {
			sbpOperationId = sbpMatch[1].trim();
		}
	}

	return { rrn, sbpOperationId, externalTransactionId };
}
