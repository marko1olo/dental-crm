import React from "react";
import { formatRubles } from "@dental/shared";
import type { A4DocumentTreatmentPlanData } from "@dental/shared";

export function TreatmentPlanStagesTable({
	stages,
}: {
	stages: A4DocumentTreatmentPlanData["stages"];
}): React.JSX.Element {
	return (
		<div className="print-paper-sheet" style={{ boxShadow: "none", margin: 0, padding: 0 }}>
			{stages.length === 0 ? (
				<div
					style={{
						border: "0.75pt solid #000000",
						padding: "10px 8px",
						marginTop: "4px",
						fontSize: "8.5pt",
						textAlign: "center",
						color: "#555555",
					}}
				>
					Этапы лечения добавляются из плана лечения.
				</div>
			) : (
				stages.map((st) => (
				<div key={st.stageNumber} style={{ marginTop: "4px" }}>
					<div
						style={{
							fontWeight: "bold",
							fontSize: "9pt",
							background: "#eeeeee",
							border: "0.75pt solid #000000",
							padding: "3px 6px",
							borderBottom: "none",
						}}
					>
						{st.stageName}{" "}
						{st.stageTiming ? `(Ориентировочный срок: ${st.stageTiming})` : ""}
					</div>
					<table className="a4-table dente-print-table" style={{ marginTop: 0 }}>
						<thead>
							<tr>
								<th style={{ width: "25px" }}>№</th>
								<th>Наименование медицинской процедуры</th>
								<th style={{ width: "65px" }}>Зуб / область</th>
								<th style={{ width: "90px" }}>Сроки</th>
								<th className="dente-print-money" style={{ width: "95px" }}>Стоимость (руб.)</th>
							</tr>
						</thead>
						<tbody>
							{st.plannedServices.map((srv, sIdx) => {
								const stageRowKey = `${st.stageNumber}-${srv.name}-${sIdx}`;
								return (
									<tr key={stageRowKey}>
										<td style={{ textAlign: "center" }}>
											{st.stageNumber}.{sIdx + 1}
										</td>
										<td>{srv.name}</td>
										<td style={{ textAlign: "center" }}>
											{srv.toothOrArea || "—"}
										</td>
										<td style={{ textAlign: "center" }}>
											{srv.timing || st.stageTiming || "по плану"}
										</td>
										<td className="dente-print-money" style={{ textAlign: "right", fontWeight: "bold", fontVariantNumeric: "tabular-nums" }}>
											{formatRubles(srv.priceRub)}
										</td>
									</tr>
								);
							})}
						</tbody>
						<tfoot>
							<tr className="total-row">
								<td colSpan={4} style={{ textAlign: "right" }}>
									Итого по этапу:
								</td>
								<td className="dente-print-money" style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
									{formatRubles(st.stageTotalRub)}
								</td>
							</tr>
						</tfoot>
					</table>
				</div>
				))
			)}
		</div>
	);
}
