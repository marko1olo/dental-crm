import { stripExecutablePrintScripts } from "../../native/desktop/fiscalPrintingBridge";
import { clientLogger } from "../../services/logging/clientLogger";
import { StaffActionAuditService } from "../../services/audit/staffActionAuditService";
import { DentePrintEngine } from "../print/DentePrintEngine";
import {
	localCalendarDateString,
	calendarDateOfInstant,
	NIL_UUID,
	formatClockTime,
} from "./shiftDateHelpers";
import {
	type PrintEncashmentOptions,
	renderEncashmentStatementHtml,
} from "./renderEncashmentStatementHtml";

export {
	localCalendarDateString,
	calendarDateOfInstant,
	NIL_UUID,
	formatClockTime,
};
export type { PrintEncashmentOptions };

/**
 * Native A4 Print statement for Encashment & Doctor Shift Cash Reconciliation.
 * Prints strictly via isolated DentePrintEngine hidden iframe (zero popup blockers, zero raw document.write).
 */
export function printEncashmentStatement(options: PrintEncashmentOptions): void {
	StaffActionAuditService.logDocumentPrint({
		documentType: "encashment_statement_54fz",
		title: `Ведомость инкассации и сменный отчёт — ${options.doctorFullName}`,
	});

	const safeHtml = stripExecutablePrintScripts(renderEncashmentStatementHtml(options));
	const result = DentePrintEngine.printHtml(safeHtml, {
		iframeId: "dente-encashment-statement-print-iframe",
		title: `Ведомость инкассации — ${options.doctorFullName}`,
		onError: (err) => {
			clientLogger.warn("[printEncashmentStatement] Failed to invoke print dialog", err, {
				module: "shiftPrintStatements",
			});
		},
	});

	if (!result.printed && result.method === "error") {
		clientLogger.warn(
			"[printEncashmentStatement] Hidden iframe print failed; falling back to window.print",
			undefined,
			{ module: "shiftPrintStatements" },
		);
		if (typeof window !== "undefined" && typeof window.print === "function") {
			try {
				window.print();
			} catch (err) {
				clientLogger.warn("[printEncashmentStatement] Fallback window.print failed", err, {
					module: "shiftPrintStatements",
				});
			}
		}
	}
}
