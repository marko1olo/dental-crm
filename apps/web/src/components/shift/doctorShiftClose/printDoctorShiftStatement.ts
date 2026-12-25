import { clientLogger } from "../../../services/logging/clientLogger";
import { StaffActionAuditService } from "../../../services/audit/staffActionAuditService";
import type { DoctorShiftStats } from "../controlBarModules/shiftControlBarTypes";
import type { DoctorShiftCompensationModel } from "./doctorShiftCloseTypes";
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
}

export function printDoctorShiftStatement(params: PrintDoctorShiftStatementParams): void {
	StaffActionAuditService.logDocumentPrint({
		documentType: "doctor_shift_summary",
		title: `Сводка смены врача — ${params.doctorFullName}`,
	});

	let printWin: Window | null = null;
	try {
		printWin = window.open("", "_blank", "width=800,height=900");
	} catch (err) {
		clientLogger.warn("[printDoctorShiftStatement] window.open failed", err, {
			module: "printDoctorShiftStatement",
		});
		return;
	}

	if (!printWin) {
		clientLogger.warn(
			"[printDoctorShiftStatement] Print popup was blocked; falling back to current window print",
			undefined,
			{ module: "printDoctorShiftStatement" },
		);
		try {
			window.print();
		} catch (err) {
			clientLogger.warn("[printDoctorShiftStatement] Fallback window.print failed", err, {
				module: "printDoctorShiftStatement",
			});
		}
		return;
	}

	if (printWin.closed) {
		clientLogger.warn("[printDoctorShiftStatement] Print window closed before write", undefined, {
			module: "printDoctorShiftStatement",
		});
		return;
	}

	const html = renderDoctorShiftStatementHtml(params);
	let hasTriggeredPrint = false;
	const triggerPrint = () => {
		if (hasTriggeredPrint) return;
		hasTriggeredPrint = true;
		if (typeof printWin.removeEventListener === "function") {
			printWin.removeEventListener("load", triggerPrint);
		}
		try {
			if (printWin.closed) {
				clientLogger.warn("[printDoctorShiftStatement] Print window closed before print", undefined, {
					module: "printDoctorShiftStatement",
				});
				return;
			}
			printWin.focus();
			printWin.print();
		} catch (err) {
			clientLogger.warn("[printDoctorShiftStatement] Failed to invoke print dialog", err, {
				module: "printDoctorShiftStatement",
			});
		}
	};

	try {
		printWin.document.open();
		if (typeof printWin.addEventListener === "function") {
			printWin.addEventListener("load", triggerPrint, { once: true });
		}
		printWin.document.write(html);
		printWin.document.close();
		try {
			printWin.opener = null;
		} catch (err) {
			clientLogger.warn("[printDoctorShiftStatement] Failed to clear print window opener", err, {
				module: "printDoctorShiftStatement",
			});
		}
	} catch (err) {
		clientLogger.warn("[printDoctorShiftStatement] Failed to write statement HTML", err, {
			module: "printDoctorShiftStatement",
		});
		return;
	}

	if (
		typeof printWin.addEventListener !== "function" ||
		printWin.document.readyState === "complete"
	) {
		triggerPrint();
	}
}
