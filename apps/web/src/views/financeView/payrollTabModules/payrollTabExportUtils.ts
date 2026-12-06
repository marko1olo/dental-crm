import { generateDoctorPayrollCsv, type DoctorPayrollResult } from "@dental/shared/payroll";
import { DentePrintEngine } from "../../../components/print/DentePrintEngine";
import { generateDoctorPayslipHtml } from "../../../components/payroll/staffPayrollEngine";

export function exportDoctorPayrollCsv(calculationResult: DoctorPayrollResult, doctorName: string, periodStart: string, periodEnd: string): void {
	const csv = generateDoctorPayrollCsv([calculationResult]);
	const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.setAttribute("download", `Расчетный_лист_${doctorName}_${periodStart}_${periodEnd}.csv`);
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);
	URL.revokeObjectURL(url);
}

export function printDoctorPayslipHtml(calculationResult: DoctorPayrollResult, clinicName: string): void {
	const html = generateDoctorPayslipHtml(calculationResult, clinicName);
	DentePrintEngine.printHtml(html, {
		title: "Расчётный лист врача",
		printDelayMs: 120,
	});
}
