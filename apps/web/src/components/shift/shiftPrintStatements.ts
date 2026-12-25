import { clientLogger } from "../../services/logging/clientLogger";
import { StaffActionAuditService } from "../../services/audit/staffActionAuditService";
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
 * Uses opener-nullified load-triggered printing matching printDoctorShiftStatement.
 */
export function printEncashmentStatement(options: PrintEncashmentOptions): void {
	StaffActionAuditService.logDocumentPrint({
		documentType: "encashment_statement_54fz",
		title: `Ведомость инкассации и сменный отчёт — ${options.doctorFullName}`,
	});

	let printWin: Window | null = null;
	try {
		printWin = window.open("", "_blank", "width=800,height=900");
	} catch (err) {
		clientLogger.warn("[printEncashmentStatement] window.open failed", err, {
			module: "shiftPrintStatements",
		});
		return;
	}

	if (!printWin) {
		clientLogger.warn(
			"[printEncashmentStatement] Print popup was blocked; falling back to current window print",
			undefined,
			{ module: "shiftPrintStatements" },
		);
		try {
			window.print();
		} catch (err) {
			clientLogger.warn("[printEncashmentStatement] Fallback window.print failed", err, {
				module: "shiftPrintStatements",
			});
		}
		return;
	}

	if (printWin.closed) {
		clientLogger.warn("[printEncashmentStatement] Print window closed before write", undefined, {
			module: "shiftPrintStatements",
		});
		return;
	}

	const html = renderEncashmentStatementHtml(options);
	let hasTriggeredPrint = false;
	const triggerPrint = () => {
		if (hasTriggeredPrint) return;
		hasTriggeredPrint = true;
		if (typeof printWin.removeEventListener === "function") {
			printWin.removeEventListener("load", triggerPrint);
		}
		try {
			if (printWin.closed) {
				clientLogger.warn("[printEncashmentStatement] Print window closed before print", undefined, {
					module: "shiftPrintStatements",
				});
				return;
			}
			printWin.focus();
			printWin.print();
		} catch (err) {
			clientLogger.warn("[printEncashmentStatement] Failed to invoke print dialog", err, {
				module: "shiftPrintStatements",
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
			clientLogger.warn("[printEncashmentStatement] Failed to clear print window opener", err, {
				module: "shiftPrintStatements",
			});
		}
	} catch (err) {
		clientLogger.warn("[printEncashmentStatement] Failed to write statement HTML", err, {
			module: "shiftPrintStatements",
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
