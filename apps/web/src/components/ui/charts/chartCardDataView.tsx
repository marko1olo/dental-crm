import React from "react";
import { escapeCsvCell, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { DenteMoney } from "../DenteMoney";
import { formatChartKopecks, formatChartNumber, formatChartPercent } from "./chartFormatting";
import type { ChartDataRow } from "./rechartsShared";

export type DenteChartTableFormat = "text" | "kopecks" | "number" | "percent";

export interface DenteChartTableColumn {
	readonly key: string;
	readonly header: string;
	readonly format?: DenteChartTableFormat | undefined;
	readonly align?: "left" | "right" | undefined;
}

export interface DenteChartSummaryStat {
	readonly key: string;
	readonly label: string;
	readonly valueKopecks?: number | bigint | null | undefined;
	readonly valueFormatted?: string | undefined;
	readonly tone?: "default" | "positive" | "negative" | "muted" | undefined;
}

export interface DenteChartCsvExportConfig {
	readonly filename: string;
	readonly columns?: readonly DenteChartTableColumn[] | undefined;
	readonly rows?: readonly ChartDataRow[] | undefined;
}

function formatCellPlainText(
	raw: unknown,
	format: DenteChartTableFormat,
	showKopecks: boolean,
	locale?: string | undefined,
): string {
	if (raw === null || raw === undefined || raw === "") return "—";
	if (format === "text") return String(raw);
	const num = typeof raw === "number" ? raw : Number(raw);
	if (!Number.isFinite(num)) return String(raw);
	if (format === "kopecks") {
		return formatChartKopecks(Math.round(num), { showKopecks, locale });
	}
	if (format === "percent") {
		return formatChartPercent(num, locale);
	}
	return formatChartNumber(num, { locale });
}

/**
 * Pure RFC 4180 CSV builder backed by SSOT `escapeCsvCell` from `@dental/shared`.
 * Neutralizes Excel/Calc CSV Formula Injection (`=`, `+`, `-`, `@`, `\t`, `\r`) with UTF-8 BOM.
 */
export function buildChartCsvContent(
	columns: readonly DenteChartTableColumn[],
	rows: readonly ChartDataRow[],
	options: { readonly showKopecks?: boolean | undefined; readonly delimiter?: string | undefined } = {},
): string {
	const delimiter = options.delimiter ?? ";";
	const showKopecks = options.showKopecks ?? false;
	const headerLine = columns
		.map((col) => escapeCsvCell(col.header, { delimiter }))
		.join(delimiter);

	const dataLines = rows.map((row) =>
		columns
			.map((col) => {
				const raw = row[col.key];
				const fmt = col.format ?? "text";
				if (raw === null || raw === undefined) return "";
				if (fmt === "kopecks") {
					const text = formatCellPlainText(raw, "kopecks", showKopecks);
					return escapeCsvCell(text, { delimiter });
				}
				if (fmt === "percent") {
					const num = typeof raw === "number" ? raw : Number(raw);
					return escapeCsvCell(Number.isFinite(num) ? formatChartPercent(num) : String(raw), {
						delimiter,
					});
				}
				if (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean") {
					return escapeCsvCell(raw, { delimiter });
				}
				return escapeCsvCell(String(raw), { delimiter });
			})
			.join(delimiter),
	);

	return `\uFEFF${[headerLine, ...dataLines].join("\r\n")}\r\n`;
}

export function triggerChartCsvDownload(csvContent: string, filename: string): void {
	if (typeof window === "undefined" || !window.document) return;
	const safeName = filename.endsWith(".csv") ? filename : `${filename}.csv`;
	const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.setAttribute("href", url);
	link.setAttribute("download", safeName);
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);
	URL.revokeObjectURL(url);
}

export function roundKopecksToWholeRubles(kopecks: number): number {
	if (!Number.isFinite(kopecks)) return 0;
	return rublesToKopecks(Math.round(kopecksToRubles(Math.round(kopecks))));
}

/**
 * Computes Min / Average / Max / Total summary stats strictly in integer kopecks or exact numbers.
 */
export function buildChartSummaryStats(params: {
	readonly values: readonly number[];
	readonly valueMode: "kopecks" | "number" | "percent";
	readonly includeTotal?: boolean | undefined;
	readonly showKopecks?: boolean | undefined;
	readonly locale?: string | undefined;
}): readonly DenteChartSummaryStat[] {
	const finite = params.values.filter((v) => Number.isFinite(v));
	if (finite.length === 0) return [];

	const min = Math.min(...finite);
	const max = Math.max(...finite);
	const sum = finite.reduce((acc, v) => acc + v, 0);
	const avg = sum / finite.length;

	if (params.valueMode === "kopecks") {
		const normalize = params.showKopecks === false ? roundKopecksToWholeRubles : Math.round;
		const stats: DenteChartSummaryStat[] = [
			{ key: "min", label: "Минимум", valueKopecks: normalize(min) },
			{ key: "avg", label: "Среднее", valueKopecks: normalize(avg) },
			{ key: "max", label: "Максимум", valueKopecks: normalize(max) },
		];
		if (params.includeTotal ?? true) {
			stats.push({ key: "total", label: "Итого", valueKopecks: normalize(sum), tone: "positive" });
		}
		return stats;
	}

	if (params.valueMode === "percent") {
		return [
			{ key: "min", label: "Минимум", valueFormatted: formatChartPercent(min, params.locale) },
			{ key: "avg", label: "Среднее", valueFormatted: formatChartPercent(avg, params.locale) },
			{ key: "max", label: "Максимум", valueFormatted: formatChartPercent(max, params.locale) },
		];
	}

	const stats: DenteChartSummaryStat[] = [
		{ key: "min", label: "Минимум", valueFormatted: formatChartNumber(Math.round(min), { locale: params.locale }) },
		{ key: "avg", label: "Среднее", valueFormatted: formatChartNumber(Math.round(avg), { locale: params.locale }) },
		{ key: "max", label: "Максимум", valueFormatted: formatChartNumber(Math.round(max), { locale: params.locale }) },
	];
	if (params.includeTotal ?? true) {
		stats.push({ key: "total", label: "Итого", valueFormatted: formatChartNumber(Math.round(sum), { locale: params.locale }) });
	}
	return stats;
}

export const DenteChartSummaryStrip: React.FC<{
	readonly stats: readonly DenteChartSummaryStat[];
	readonly showKopecks?: boolean | undefined;
}> = ({ stats, showKopecks = false }) => {
	if (stats.length === 0) return null;
	return (
		<div
			data-testid="dente-chart-summary-stats"
			className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3 py-2 mb-2.5 rounded-lg bg-[var(--paper-soft)]/70 border border-[var(--line-subtle,var(--line))] text-xs leading-4 min-w-0"
		>
			{stats.map((stat) => (
				<div key={stat.key} className="inline-flex items-baseline gap-1.5 min-w-0">
					<span className="text-[var(--ink-muted)]">{stat.label}:</span>
					{stat.valueKopecks !== undefined ? (
						<DenteMoney
							kopecks={stat.valueKopecks}
							showKopecks={showKopecks}
							size="xs"
							emphasize={
								stat.tone === "positive"
									? "positive"
									: stat.tone === "negative"
										? "debt"
										: stat.tone === "muted"
											? "muted"
											: "default"
							}
							className="font-semibold"
						/>
					) : (
						<span className="font-mono tabular-nums font-semibold text-[var(--ink)]">
							{stat.valueFormatted ?? "—"}
						</span>
					)}
				</div>
			))}
		</div>
	);
};

export const DenteChartDataTable: React.FC<{
	readonly columns: readonly DenteChartTableColumn[];
	readonly rows: readonly ChartDataRow[];
	readonly showKopecks?: boolean | undefined;
	readonly caption?: string | undefined;
}> = ({ columns, rows, showKopecks = false, caption }) => {
	return (
		<div
			data-testid="dente-chart-data-table"
			className="w-full min-w-0 overflow-x-auto rounded-lg border border-[var(--line)] bg-[var(--paper)]"
		>
			<table className="dente-table w-full border-collapse text-xs">
				{caption ? <caption className="sr-only">{caption}</caption> : null}
				<thead>
					<tr className="border-b border-[var(--line)] bg-[var(--paper-soft)]/80">
						{columns.map((col) => {
							const isRight = col.align === "right" || (col.format !== undefined && col.format !== "text");
							return (
								<th
									key={col.key}
									scope="col"
									className={`px-3 py-2 font-semibold text-[var(--ink-2)] whitespace-nowrap ${
										isRight ? "text-right" : "text-left"
									}`}
								>
									{col.header}
								</th>
							);
						})}
					</tr>
				</thead>
				<tbody className="divide-y divide-[var(--line-subtle,var(--line))]">
					{rows.map((row, rowIdx) => (
						<tr key={rowIdx} className="hover:bg-[var(--paper-soft)]/50 transition-colors">
							{columns.map((col) => {
								const fmt = col.format ?? "text";
								const raw = row[col.key];
								const isRight = col.align === "right" || fmt !== "text";
								return (
									<td
										key={col.key}
										className={`px-3 py-2 whitespace-nowrap ${
											isRight
												? "text-right font-mono tabular-nums text-[var(--ink)]"
												: "text-left text-[var(--ink)]"
										}`}
									>
										{fmt === "kopecks" ? (
											<DenteMoney
												kopecks={
													typeof raw === "number"
														? Math.round(raw)
														: raw === null || raw === undefined
															? null
															: Number(raw)
												}
												showKopecks={showKopecks}
												size="xs"
											/>
										) : (
											formatCellPlainText(raw, fmt, showKopecks)
										)}
									</td>
								);
							})}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
};
