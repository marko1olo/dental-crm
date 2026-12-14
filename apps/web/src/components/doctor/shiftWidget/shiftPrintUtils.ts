/**
 * shiftPrintUtils.ts — Формирование и отправка на печать расчётного листка за смену.
 */

import {
	calculateProgressiveNdflTax,
	generateDoctorEarningsPayslipHtml,
	kopecksToRubles,
	type ChairsideShiftEarningsSummary,
} from "@dental/shared";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { useDocumentBrandingStore } from "../../../store/documentBrandingStore";
import { showToast } from "../../GlobalToast.js";
import { DentePrintEngine } from "../../print/DentePrintEngine.js";

export function printShiftPayslip(
	summary: ChairsideShiftEarningsSummary,
	customPrintHandler?: (() => void) | undefined,
): void {
	if (customPrintHandler) {
		customPrintHandler();
		return;
	}

	try {
		const clinicName =
			useDocumentBrandingStore.getState().clinicName ||
			"Стоматологическая клиника";
		const earnedKop = summary.totalEarnedPayoutKop;
		const ndflKop = calculateProgressiveNdflTax(earnedKop).ndflTaxKop;
		const netPayoutKop = Math.max(0, earnedKop - ndflKop);

		const html = generateDoctorEarningsPayslipHtml({
			organizationName: clinicName,
			doctorName: summary.doctorName,
			specialtyTitle: "Врач-стоматолог",
			periodFromIso: `${summary.shiftDateIso}T08:00:00.000Z`,
			periodToIso: `${summary.shiftDateIso}T20:00:00.000Z`,
			grossRevenueRub: kopecksToRubles(summary.grossRevenueKop),
			netBaseRevenueRub: kopecksToRubles(summary.netBaseRevenueKop),
			pieceworkAccruedRub: kopecksToRubles(earnedKop),
			totalAccruedRub: kopecksToRubles(earnedKop),
			ndflTaxRub: kopecksToRubles(ndflKop),
			withheldLabRub: kopecksToRubles(summary.labCostKop),
			withheldMaterialRub: kopecksToRubles(summary.materialsCostKop),
			netPayoutRub: kopecksToRubles(netPayoutKop),
		});

		DentePrintEngine.printHtml(html, {
			iframeId: "dente-shift-payslip-print-iframe",
			title: "Расчётный лист за смену",
		});
		showToast("Расчёт зарплаты за смену отправлен на печать", "info");
	} catch (err: unknown) {
		clientLogger.error("[shiftPrintUtils] Print payslip error:", err);
		showToast("Не удалось открыть окно печати", "error");
	}
}
