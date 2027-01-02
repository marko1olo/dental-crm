import { stripExecutablePrintScripts } from "../../native/desktop/fiscalPrintingBridge";
import { clientLogger } from "../../services/logging/clientLogger";
import { StaffActionAuditService } from "../../services/audit/staffActionAuditService";
import { DentePrintEngine } from "../print/DentePrintEngine";
import type { DoctorShiftStats } from "./controlBarModules/shiftControlBarTypes";
import type { DoctorShiftCompensationModel } from "./doctorShiftClose/doctorShiftCloseTypes";
import { renderDoctorShiftStatementHtml } from "./renderDoctorShiftStatementHtml";

export interface PrintDoctorShiftStatementParams {
	doctorFullName: string;
	doctorSpecialtyRu: string;
	clinicName: string;
	todayLabel: string;
	shiftStats: DoctorShiftStats;
	cashRub: number;
	cardRub: number;
	sbpRub: number;
	depositRub: number;
	effectiveTotalCashRub: number;
	emrSigned: number;
	countedCashRub: number;
	cashDifferenceRub: number;
	isCashBalanced: boolean;
	cashboxName: string;
	fiscalDocNumber: string;
	compensationModel: DoctorShiftCompensationModel;
	calculatedPayoutRub: number;
	labDeductionsRub: number;
	fixedRentRub?: number | undefined;
	baseSalaryRub?: number | undefined;
	commissionPct?: number | null | undefined;
	currencyCode?: string | undefined;
	locale?: string | undefined;
	clinicTimezone?: string | undefined;
}

export function printDoctorShiftStatement(params: PrintDoctorShiftStatementParams): void {
	StaffActionAuditService.logDocumentPrint({
		documentType: "doctor_shift_summary",
		title: `Сводка смены врача — ${params.doctorFullName}`,
	});

	const safeHtml = stripExecutablePrintScripts(renderDoctorShiftStatementHtml(params));
	const result = DentePrintEngine.printHtml(safeHtml, {
		iframeId: "dente-doctor-shift-statement-print-iframe",
		title: `Сводка смены — ${params.doctorFullName}`,
		onError: (err) => {
			clientLogger.warn("[printDoctorShiftStatement] Failed to invoke print dialog", err, {
				module: "printDoctorShiftStatement",
			});
		},
	});

	if (!result.printed && result.method === "error") {
		clientLogger.warn(
			"[printDoctorShiftStatement] Hidden iframe print failed; falling back to window.print",
			undefined,
			{ module: "printDoctorShiftStatement" },
		);
		if (typeof window !== "undefined" && typeof window.print === "function") {
			try {
				window.print();
			} catch (err) {
				clientLogger.warn("[printDoctorShiftStatement] Fallback window.print failed", err, {
					module: "printDoctorShiftStatement",
				});
			}
		}
	}
}
