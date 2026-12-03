import React from "react";
import { formatKopecksToRub } from "@dental/shared";
import { formatPrintBlankField, sanitizeClinicalPrintLabel } from "./DentePrintEngine.js";

export interface DentePrintTableRow {
	readonly id: string;
	readonly indexLabel: string;
	readonly title: string;
	readonly toothOrArea?: string | null | undefined;
	readonly timing?: string | null | undefined;
	readonly quantity?: number | undefined;
	readonly amountKopecks: number | bigint;
}

export interface DentePrintTableGroup {
	readonly groupKey: string;
	readonly groupTitle: string;
	readonly groupMeta?: string | null | undefined;
	readonly groupTotalKopecks?: number | bigint | undefined;
	readonly rows: readonly DentePrintTableRow[];
}

export interface DentePrintTableProps {
	readonly groups: readonly DentePrintTableGroup[];
	readonly showQuantityColumn?: boolean | undefined;
	readonly summaryLabel?: string | undefined;
	readonly summaryKopecks?: number | bigint | undefined;
}

export const DentePrintTable: React.FC<DentePrintTableProps> = ({
	groups,
	showQuantityColumn = false,
	summaryLabel,
	summaryKopecks,
}) => {
	const colCount = showQuantityColumn ? 6 : 5;

	return (
		<div className="print-paper-sheet">
			<table className="dente-print-table">
				<thead>
					<tr>
						<th style={{ width: "8%" }}>№</th>
						<th style={{ width: showQuantityColumn ? "40%" : "46%" }}>
							Наименование процедуры
						</th>
						<th style={{ width: "14%" }}>Зуб / зона</th>
						<th style={{ width: "16%" }}>Сроки</th>
						{showQuantityColumn ? (
							<th className="dente-print-num" style={{ width: "8%" }}>
								Кол.
							</th>
						) : null}
						<th className="dente-print-money" style={{ width: "16%" }}>
							Стоимость
						</th>
					</tr>
				</thead>
				<tbody>
					{groups.map((group) => (
						<React.Fragment key={group.groupKey}>
							<tr className="dente-print-stage-row">
								<td colSpan={colCount - 1}>
									{group.groupTitle}
									{group.groupMeta ? ` · ${group.groupMeta}` : ""}
								</td>
								<td className="dente-print-money">
									{group.groupTotalKopecks !== undefined
										? formatKopecksToRub(group.groupTotalKopecks)
										: ""}
								</td>
							</tr>
							{group.rows.map((row) => (
								<tr key={row.id}>
									<td>{row.indexLabel}</td>
									<td>{sanitizeClinicalPrintLabel(row.title)}</td>
									<td>{formatPrintBlankField(row.toothOrArea, "—")}</td>
									<td>{formatPrintBlankField(row.timing, "по плану")}</td>
									{showQuantityColumn ? (
										<td className="dente-print-num">{row.quantity ?? 1}</td>
									) : null}
									<td className="dente-print-money">
										{formatKopecksToRub(row.amountKopecks)}
									</td>
								</tr>
							))}
						</React.Fragment>
					))}
				</tbody>
				{summaryLabel && summaryKopecks !== undefined ? (
					<tfoot>
						<tr className="dente-print-total-row">
							<td colSpan={colCount - 1} className="dente-print-money">
								{summaryLabel}
							</td>
							<td className="dente-print-money">
								{formatKopecksToRub(summaryKopecks)}
							</td>
						</tr>
					</tfoot>
				) : null}
			</table>
		</div>
	);
};

DentePrintTable.displayName = "DentePrintTable";
