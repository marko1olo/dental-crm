import { escapeHtml } from "@dental/shared";
import { DentePrintEngine } from "../../print/DentePrintEngine";

export interface PrintParentMemoOptions {
	readonly patientName: string;
	readonly memoText: string;
	readonly clinicName: string;
	readonly doctorName: string;
	readonly clinicPhone?: string | undefined;
}

export function buildParentMemoHtml({
	patientName,
	memoText,
	clinicName,
	doctorName,
	clinicPhone,
}: PrintParentMemoOptions): string {
	const trimmedClinicName = clinicName.trim();
	const trimmedDoctorName = doctorName.trim();
	const dateStr = new Date().toLocaleDateString("ru-RU", {
		day: "numeric",
		month: "long",
		year: "numeric",
	});

	return `
		<!DOCTYPE html>
		<html lang="ru">
		<head>
			<meta charset="UTF-8">
			<title>Памятка родителям — ${escapeHtml(patientName)}</title>
			<style>
				@page { size: A4 portrait; margin: 14mm 14mm 16mm 18mm; }
				* { box-sizing: border-box; }
				body {
					margin: 0; padding: 16px;
					font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
					color: #111827; line-height: 1.5; font-size: 13px;
				}
				.header { border-bottom: 2px solid #0f766e; padding-bottom: 12px; margin-bottom: 16px; display: flex; justify-content: space-between; align-items: flex-end; page-break-inside: avoid; break-inside: avoid; }
				.clinic { font-size: 16px; font-weight: 800; color: #0f766e; }
				.title { font-size: 20px; font-weight: 900; margin: 0 0 4px 0; color: #111827; }
				.content { white-space: pre-wrap; font-family: inherit; font-size: 13px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; page-break-inside: avoid; break-inside: avoid; }
				.footer { margin-top: 24px; padding-top: 12px; border-top: 1px dashed #cbd5e1; display: flex; justify-content: space-between; font-size: 12px; color: #64748b; font-weight: 600; page-break-inside: avoid; break-inside: avoid; }
			</style>
		</head>
		<body>
			<div class="header">
				<div>
					${trimmedClinicName ? `<div class="clinic">${escapeHtml(trimmedClinicName)}</div>` : ""}
					<h1 class="title">Памятка родителям юного пациента</h1>
					<div style="font-size: 14px; font-weight: bold; color: #475569;">Пациент: ${escapeHtml(patientName)}</div>
				</div>
				<div style="text-align: right; font-size: 12px; color: #64748b;">Дата: ${escapeHtml(dateStr)}</div>
			</div>
			<div class="content">${escapeHtml(memoText)}</div>
			<div class="footer">
				${trimmedDoctorName ? `<div>Лечащий врач: ${escapeHtml(trimmedDoctorName)}</div>` : ""}
				<div style="margin-left: auto;">Телефон клиники для экстренной связи: ${escapeHtml(clinicPhone && clinicPhone.trim() ? clinicPhone.trim() : "Уточните телефон на стойке администратора")}</div>
			</div>
		</body>
		</html>
	`;
}

export function printParentMemo(options: PrintParentMemoOptions): void {
	const html = buildParentMemoHtml(options);
	DentePrintEngine.printHtml(html, {
		iframeId: "dente-parent-memo-print-iframe",
		title: `Памятка родителям — ${options.patientName}`,
	});
}
