import React from "react";
import type { WorldCurrencyCode } from "@dental/shared/intl";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext.js";
import { formatPrintBlankField, sanitizeClinicalPrintLabel } from "./DentePrintEngine.js";
import { resolvePrintI18nText } from "./printLocaleHelper.js";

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
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly usePatientCurrency?: boolean | undefined;
}

export const DentePrintTable: React.FC<DentePrintTableProps> = ({
	groups,
	showQuantityColumn = false,
	summaryLabel,
	summaryKopecks,
	currencyCode,
	usePatientCurrency = false,
}) => {
	const colCount = showQuantityColumn ? 6 : 5;
	const {
		tPatient,
		formatMoney,
		currencyCode: clinicCurrencyCode,
		patientCurrencyCode,
	} = useClinicLocale();
	const effectiveCurrency =
		currencyCode ?? (usePatientCurrency ? patientCurrencyCode : clinicCurrencyCode);

	const colIndexLabel = resolvePrintI18nText(tPatient, "print.colIndex", "№");
	const colProcedureLabel = resolvePrintI18nText(
		tPatient,
		"print.colProcedure",
		"Наименование процедуры",
	);
	const colToothAreaLabel = resolvePrintI18nText(
		tPatient,
		"print.colToothArea",
		"Зуб / зона",
	);
	const colTimingLabel = resolvePrintI18nText(tPatient, "print.colTiming", "Сроки");
	const colQtyLabel = resolvePrintI18nText(tPatient, "print.colQty", "Кол.");
	const colCostLabel = resolvePrintI18nText(tPatient, "print.colCost", "Стоимость");
	const defaultTimingLabel = resolvePrintI18nText(
		tPatient,
		"print.defaultTiming",
		"по плану",
	);

	const formatPrintAmount = (amount: number | bigint) =>
		formatMoney(amount, {
			forPatient: true,
			currencyCode: effectiveCurrency,
		});

	return (
		<div className="print-paper-sheet">
			<table className="dente-print-table">
				<thead>
					<tr>
						<th style={{ width: "8%" }}>{colIndexLabel}</th>
						<th style={{ width: showQuantityColumn ? "40%" : "46%" }}>
							{colProcedureLabel}
						</th>
						<th style={{ width: "14%" }}>{colToothAreaLabel}</th>
						<th style={{ width: "16%" }}>{colTimingLabel}</th>
						{showQuantityColumn ? (
							<th className="dente-print-num" style={{ width: "8%" }}>
								{colQtyLabel}
							</th>
						) : null}
						<th className="dente-print-money" style={{ width: "16%" }}>
							{colCostLabel}
						</th>
					</tr>
				</thead>
				<tbody>
					{groups.map((group) => (
						<React.Fragment key={group.groupKey}>
							<tr className="dente-print-stage-row">
								<td colSpan={colCount - 1}>
									<bdi>{group.groupTitle}</bdi>
									{group.groupMeta ? (
										<>
											{" · "}
											<bdi>{group.groupMeta}</bdi>
										</>
									) : null}
								</td>
								<td className="dente-print-money">
									{group.groupTotalKopecks !== undefined ? (
										<bdi dir="ltr" style={{ unicodeBidi: "isolate" }}>
											{formatPrintAmount(group.groupTotalKopecks)}
										</bdi>
									) : (
										""
									)}
								</td>
							</tr>
							{group.rows.map((row) => {
								const toothDisplay = formatPrintBlankField(row.toothOrArea, "—");
								return (
									<tr key={row.id}>
										<td>
											<bdi dir="ltr" style={{ unicodeBidi: "isolate" }}>
												{row.indexLabel}
											</bdi>
										</td>
										<td>
											<bdi>{sanitizeClinicalPrintLabel(row.title)}</bdi>
										</td>
										<td>
											{toothDisplay !== "—" ? (
												<bdi dir="ltr" style={{ unicodeBidi: "isolate" }}>
													{toothDisplay}
												</bdi>
											) : (
												toothDisplay
											)}
										</td>
										<td>
											<bdi>{formatPrintBlankField(row.timing, defaultTimingLabel)}</bdi>
										</td>
										{showQuantityColumn ? (
											<td className="dente-print-num">{row.quantity ?? 1}</td>
										) : null}
										<td className="dente-print-money">
											<bdi dir="ltr" style={{ unicodeBidi: "isolate" }}>
												{formatPrintAmount(row.amountKopecks)}
											</bdi>
										</td>
									</tr>
								);
							})}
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
								<bdi dir="ltr" style={{ unicodeBidi: "isolate" }}>
									{formatPrintAmount(summaryKopecks)}
								</bdi>
							</td>
						</tr>
					</tfoot>
				) : null}
			</table>
		</div>
	);
};

DentePrintTable.displayName = "DentePrintTable";
