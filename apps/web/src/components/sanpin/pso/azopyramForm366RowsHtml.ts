import { escapeHtml } from "@dental/shared";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import type { PsoPrintRecordItem } from "./azopyramTypes";

export function renderCleaningControlRowsHtml(
	records: readonly PsoPrintRecordItem[],
	clinicTimezone?: string | null,
): string {
	const resolvedTz = resolveClinicTimeZone(clinicTimezone);
	return records
		.map((r, i) => {
			const dt = r.timestamp ? new Date(r.timestamp) : new Date(Number.NaN);
			const isValidDt = !Number.isNaN(dt.getTime());
			const dateStr = isValidDt ? formatInClinicTz(dt, resolvedTz, "DD.MM.YYYY") : (r.displayDateRu || "—");
			const timeStr = isValidDt ? formatInClinicTz(dt, resolvedTz, "HH:mm") : (r.displayTimeRu || "");
			const azoLabel = r.isAzopyramNegative ? "Отрицат." : "ПОЛОЖИТ. (Кровь)";
			const phenolLabel = r.isPhenolphthaleinNegative ? "Отрицат." : "ПОЛОЖИТ. (Щелочь)";
			const verdictLabel = r.isBatchApproved ? "Допущено" : "БРАК (Повторная очистка)";
			const verdictColor = r.isBatchApproved ? "#000000" : "#b91c1c";
			const batchCountDisplay =
				r.batchItemCount != null && Number.isFinite(r.batchItemCount) && r.batchItemCount > 0
					? escapeHtml(r.batchItemCount)
					: "—";
			const testedCountDisplay =
				r.testedSampleCount != null && Number.isFinite(r.testedSampleCount) && r.testedSampleCount > 0
					? escapeHtml(r.testedSampleCount)
					: "—";
			const reagentLotDisplay = r.reagentLot || "—";
			const solutionTimeHtml = r.solutionTimeRu
				? `<br/><span style="color: #444;">${escapeHtml(r.solutionTimeRu)}</span>`
				: "";
			const operatorNameDisplay = r.operatorStaffFullName || "—";
			const operatorPositionHtml = r.operatorStaffPosition
				? `<br/><span style="font-size: 7pt; color: #444;">${escapeHtml(r.operatorStaffPosition)}</span>`
				: "";
			const signatureHashHtml = r.electronicSignatureHash
				? `<br/><span style="font-size: 6.5pt; color: #333; font-family: monospace;">${escapeHtml(r.electronicSignatureHash)}</span>`
				: "";

			return `<tr>
				<td style="border: 1px solid #000; text-align: center; padding: 4px;">${i + 1}</td>
				<td style="border: 1px solid #000; text-align: center; padding: 4px; white-space: nowrap;">
					${escapeHtml(dateStr)}${timeStr ? `<br/><span style="font-size: 7.5pt; color: #333;">${escapeHtml(timeStr)}</span>` : ""}
				</td>
				<td style="border: 1px solid #000; padding: 4px; font-weight: 600;">${escapeHtml(r.instrumentName || "—")}</td>
				<td style="border: 1px solid #000; text-align: center; padding: 4px;">${batchCountDisplay}</td>
				<td style="border: 1px solid #000; text-align: center; padding: 4px; font-weight: 600;">${testedCountDisplay}</td>
				<td style="border: 1px solid #000; padding: 4px; font-size: 7.5pt;">${escapeHtml(reagentLotDisplay)}${solutionTimeHtml}</td>
				<td style="border: 1px solid #000; text-align: center; padding: 4px; font-weight: ${r.isAzopyramNegative ? "normal" : "bold"}; color: ${r.isAzopyramNegative ? "#000" : "#b91c1c"};">${escapeHtml(azoLabel)}</td>
				<td style="border: 1px solid #000; text-align: center; padding: 4px; font-weight: ${r.isPhenolphthaleinNegative ? "normal" : "bold"}; color: ${r.isPhenolphthaleinNegative ? "#000" : "#b91c1c"};">${escapeHtml(phenolLabel)}</td>
				<td style="border: 1px solid #000; padding: 4px; font-size: 8pt;">${escapeHtml(r.detergentBrand || "—")}</td>
				<td style="border: 1px solid #000; text-align: center; padding: 4px; font-weight: bold; color: ${verdictColor};">
					${escapeHtml(verdictLabel)}
					${r.rejectionReason ? `<br/><span style="font-size: 7pt; font-weight: normal; color: #b91c1c;">${escapeHtml(r.rejectionReason)}</span>` : ""}
				</td>
				<td style="border: 1px solid #000; padding: 4px; font-size: 7.5pt;">
					${escapeHtml(operatorNameDisplay)}${operatorPositionHtml}${signatureHashHtml}
					${r.electronicStampVerified ? `<br/><strong style="font-size: 6.5pt; color: #000;">[ЭЦП ВАЛИДНА]</strong>` : ""}
				</td>
			</tr>`;
		})
		.join("\n");
}

export { renderCleaningControlRowsHtml as renderPsoForm366RowsHtml };
