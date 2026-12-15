import type {
	BundleReconciliationResponse,
	MigrationReconciliationReport,
} from "@dental/shared";
import { parseSignedMoneyKopecksBigInt } from "../sourceMoney.js";
import { rublesFromKopecks } from "./reconcileFormatters.pure.js";
import type {
	BundleReconciliationRow,
	BundleRunMoneyRow,
} from "./reconcileTypes.js";

export function parseBigIntText(
	raw: string | number | bigint | null | undefined,
): bigint {
	if (raw === null || raw === undefined) return 0n;
	if (typeof raw === "bigint") return raw;
	if (typeof raw === "number") {
		return Number.isFinite(raw) ? BigInt(Math.round(raw)) : 0n;
	}
	const trimmed = raw.trim();
	if (/^-?\d+$/.test(trimmed)) return BigInt(trimmed);
	const intMatch = /^(-?\d+)\.0+$/.exec(trimmed);
	if (intMatch?.[1]) return BigInt(intMatch[1]);
	const num = Number(trimmed);
	return Number.isFinite(num) ? BigInt(Math.round(num)) : 0n;
}

export function parseNormalizedPaymentKopecks(
	norm: Record<string, unknown>,
): bigint {
	const rawKop = norm.amountKopecks;
	if (typeof rawKop === "bigint") return rawKop;
	if (typeof rawKop === "number" && Number.isFinite(rawKop)) {
		return BigInt(Math.round(rawKop));
	}
	if (typeof rawKop === "string") {
		const trimmed = rawKop.trim();
		if (/^-?\d+$/.test(trimmed)) return BigInt(trimmed);
		const parsedKop = parseSignedMoneyKopecksBigInt(trimmed);
		if (parsedKop.value !== null) return parsedKop.value;
	}

	const rawRub = norm.amountRub;
	if (typeof rawRub === "number" && Number.isFinite(rawRub)) {
		return parseSignedMoneyKopecksBigInt(rawRub.toFixed(2)).value ?? 0n;
	}
	if (typeof rawRub === "string") {
		return parseSignedMoneyKopecksBigInt(rawRub).value ?? 0n;
	}
	return 0n;
}

export function aggregateBundleReconciliations(params: {
	bundleId: string;
	rows: readonly BundleReconciliationRow[];
	runMoneyRows: readonly BundleRunMoneyRow[];
	stagedPaymentRows: ReadonlyArray<{ normalizedJson: Record<string, unknown> | null }>;
}): BundleReconciliationResponse {
	const latestByRun = new Map<string, BundleReconciliationRow>();
	for (const r of params.rows) {
		const prev = latestByRun.get(r.runId);
		if (!prev || r.generatedAt > prev.generatedAt) {
			latestByRun.set(r.runId, r);
		}
	}

	let sourceMoneyTotalKop = 0n;
	let loadedMoneyTotalKop = 0n;
	let quarantinedMoneyTotalKop = 0n;
	let sourceAdvancesKop = 0n;
	let sourceDebtsKop = 0n;
	let loadedAdvancesKop = 0n;
	let loadedDebtsKop = 0n;

	for (const r of params.runMoneyRows) {
		if (r.sourceAdvancesKopecks !== null) {
			sourceAdvancesKop += r.sourceAdvancesKopecks;
		}
		if (r.sourceDebtsKopecks !== null) {
			sourceDebtsKop += r.sourceDebtsKopecks;
		}
	}

	for (const staged of params.stagedPaymentRows) {
		const norm = staged.normalizedJson;
		if (!norm) continue;
		const pKind = typeof norm.paymentKind === "string" ? norm.paymentKind : "";
		if (
			pKind !== "advance_deposit" &&
			pKind !== "opening_advance" &&
			pKind !== "opening_debt" &&
			pKind !== "debt"
		) {
			continue;
		}
		const kopVal = parseNormalizedPaymentKopecks(norm);
		const absKop = kopVal < 0n ? -kopVal : kopVal;
		if (pKind === "advance_deposit" || pKind === "opening_advance") {
			loadedAdvancesKop += absKop;
		} else {
			loadedDebtsKop += absKop;
		}
	}

	const runReports: MigrationReconciliationReport[] = [];
	for (const rec of latestByRun.values()) {
		if (rec.sourceMoneyTotalKopecks !== null) {
			sourceMoneyTotalKop += rec.sourceMoneyTotalKopecks;
		}
		if (rec.loadedMoneyTotalKopecks !== null) {
			loadedMoneyTotalKop += rec.loadedMoneyTotalKopecks;
		}
		if (rec.quarantinedMoneyTotalKopecks !== null) {
			quarantinedMoneyTotalKop += rec.quarantinedMoneyTotalKopecks;
		}

		runReports.push({
			runId: rec.runId,
			generatedAt: rec.generatedAt.toISOString(),
			balanced: rec.balanced,
			checks: rec.checksJson,
			entityBreakdown: rec.entityBreakdownJson,
			sourceMoneyTotalRub:
				rec.sourceMoneyTotalKopecks === null
					? null
					: rublesFromKopecks(rec.sourceMoneyTotalKopecks),
			loadedMoneyTotalRub:
				rec.loadedMoneyTotalKopecks === null
					? null
					: rublesFromKopecks(rec.loadedMoneyTotalKopecks),
			quarantinedMoneyTotalRub:
				rec.quarantinedMoneyTotalKopecks === null
					? null
					: rublesFromKopecks(rec.quarantinedMoneyTotalKopecks),
			...(rec.sourceMoneyTotalKopecks !== null
				? { sourceMoneyTotalKopecks: rec.sourceMoneyTotalKopecks.toString() }
				: {}),
			...(rec.loadedMoneyTotalKopecks !== null
				? { loadedMoneyTotalKopecks: rec.loadedMoneyTotalKopecks.toString() }
				: {}),
			...(rec.quarantinedMoneyTotalKopecks !== null
				? {
						quarantinedMoneyTotalKopecks:
							rec.quarantinedMoneyTotalKopecks.toString(),
					}
				: {}),
		});
	}

	return {
		bundleId: params.bundleId,
		balanced: runReports.every((r) => r.balanced),
		sourceMoneyTotalKopecks: sourceMoneyTotalKop.toString(),
		loadedMoneyTotalKopecks: loadedMoneyTotalKop.toString(),
		quarantinedMoneyTotalKopecks: quarantinedMoneyTotalKop.toString(),
		sourceAdvancesKopecks: sourceAdvancesKop.toString(),
		sourceDebtsKopecks: sourceDebtsKop.toString(),
		loadedAdvancesKopecks: loadedAdvancesKop.toString(),
		loadedDebtsKopecks: loadedDebtsKop.toString(),
		runReports,
	};
}
