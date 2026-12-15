/**
 * printSnilsRefusalTemplate.ts — Printable A4 refusal form for patients declining SNILS / EGISZ submission.
 */

export interface SnilsRefusalTemplateOptions {
	readonly clinicName?: string | undefined;
	readonly patientFullName?: string | undefined;
	readonly dateLabel?: string | undefined;
}

function escapeHtml(raw: string): string {
	return raw
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

export function generateEgiszSnilsRefusalPrintHtml(
	options: SnilsRefusalTemplateOptions = {},
): string {
	const clinicName = escapeHtml(options.clinicName?.trim() || "Медицинская организация");
	const patientName = escapeHtml(options.patientFullName?.trim() || "______________________________");
	const dateLabel = escapeHtml(
		options.dateLabel?.trim() ||
			new Date().toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" }),
	);

	return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8" />
<title>Отказ от предоставления СНИЛС</title>
<style>
  @page { size: A4; margin: 18mm; }
  body { font-family: "Times New Roman", Times, serif; font-size: 12pt; line-height: 1.5; color: #111827; margin: 0; padding: 18mm; background: #ffffff; }
  .header-right { margin-left: auto; width: 55%; font-size: 11pt; margin-bottom: 18pt; }
  h1 { text-align: center; font-size: 13pt; font-weight: bold; margin: 16pt 0 14pt; }
  p { margin: 0 0 10pt; text-align: justify; }
  .sign-row { display: flex; justify-content: space-between; margin-top: 28pt; font-size: 11pt; }
</style>
</head>
<body>
  <div class="header-right">
    <div>Руководителю медицинской организации</div>
    <div><strong>${clinicName}</strong></div>
    <div style="margin-top: 8pt;">от пациента: ${patientName}</div>
  </div>

  <h1>Заявление об отказе от предоставления СНИЛС</h1>

  <p>Я, ${patientName}, настоящим подтверждаю, что отказываюсь от предоставления сведений о страховом номере индивидуального лицевого счёта (СНИЛС) при оформлении медицинской документации в ${clinicName}.</p>
  <p>Я проинформирован(а) о порядке передачи медицинских документов в государственную информационную систему в сфере здравоохранения (в течение 1 рабочего дня после оказания медицинской помощи) и осознаю, что при отсутствии СНИЛС сведения о проведённом приёме не могут быть персонифицированно зарегистрированы в федеральном реестре электронных медицинских документов.</p>
  <p>Настоящий отказ оформлен добровольно и не влияет на объём и качество оказываемой стоматологической помощи.</p>

  <div class="sign-row">
    <div>Дата: ${dateLabel}</div>
    <div>Подпись пациента: ________________ / ${patientName} /</div>
  </div>
</body>
</html>`;
}
