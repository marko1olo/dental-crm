import React from "react";
import { formatCurrency } from "@dental/shared";
import type { A4DocumentActData } from "@dental/shared";

export function ActServicesTable({
	actData,
}: {
	actData: A4DocumentActData;
}): React.JSX.Element {
	return (
		<div className="print-paper-sheet" style={{ boxShadow: "none", margin: 0, padding: 0 }}>
		<table className="a4-table">
			<thead>
				<tr>
					<th style={{ width: "25px" }}>№</th>
					<th style={{ width: "75px" }}>Код услуги</th>
					<th>Наименование медицинской услуги</th>
					<th style={{ width: "55px" }}>Зуб</th>
					<th style={{ width: "35px" }}>Кол.</th>
					<th style={{ width: "70px" }}>Цена (руб.)</th>
					<th style={{ width: "60px" }}>Скидка</th>
					<th style={{ width: "75px" }}>Итого (руб.)</th>
				</tr>
			</thead>
			<tbody>
				{actData.services.map((s, idx) => {
					const rowKey = `${s.code804n || "service"}-${s.name}-${idx}`;
					return (
						<tr key={rowKey}>
							<td style={{ textAlign: "center" }}>{idx + 1}</td>
							<td
								style={{
									textAlign: "center",
									fontFamily: "Courier New, monospace",
									fontWeight: "bold",
								}}
							>
								{s.code804n || "A16.07.002"}
							</td>
							<td>{s.name}</td>
							<td style={{ textAlign: "center" }}>{s.toothOrArea || "—"}</td>
							<td style={{ textAlign: "center" }}>{s.quantity}</td>
							<td style={{ textAlign: "right" }}>
								{formatCurrency(s.unitPriceRub)}
							</td>
							<td style={{ textAlign: "right" }}>
								{s.discountRub ? formatCurrency(s.discountRub) : "—"}
							</td>
							<td style={{ textAlign: "right", fontWeight: "bold" }}>
								{formatCurrency(s.totalRub)}
							</td>
						</tr>
					);
				})}
			</tbody>
			<tfoot>
				<tr className="total-row">
					<td colSpan={7} style={{ textAlign: "right" }}>
						ИТОГО К ОПЛАТЕ:
					</td>
					<td style={{ textAlign: "right", fontSize: "9.5pt" }}>
						{formatCurrency(actData.totalAmountRub)}
					</td>
				</tr>
			</tfoot>
		</table>
		</div>
	);
}
