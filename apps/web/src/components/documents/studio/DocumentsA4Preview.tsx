/**
 * apps/web/src/components/documents/studio/DocumentsA4Preview.tsx
 *
 * Компонент визуального предпросмотра медицинского листа формата А4 (Мандаты 8e, 8am).
 * Живое отображение бланка клиники, реквизитов, статуса подписания и финансовых сумм.
 */
import React from "react";
import { formatKopecksToRubles, type PatientRequisites } from "../../consents/consentCatalogData";

export interface DocumentsA4PreviewProps {
	readonly clinic: {
		readonly name: string;
		readonly inn: string;
		readonly license: string;
		readonly address: string;
		readonly phone: string;
	};
	readonly patient: PatientRequisites;
	readonly effectiveDoctorName: string;
	readonly currentDate: string;
	readonly totalDisplayAmountKopecks: number;
	readonly renderedDocumentText: string;
	readonly effectiveHasSigned: boolean;
	readonly signedAtTimeStr?: string | null | undefined;
	readonly className?: string | undefined;
}

function formatPreviewLine(line: string): string {
	const trimmed = line.trim();
	if (!trimmed) return line;
	const letters = trimmed.replace(/[^A-Za-zА-ЯЁа-яё]/g, "");
	if (letters.length >= 6 && letters === letters.toUpperCase()) {
		const lower = trimmed.toLowerCase();
		return lower.replace(/[a-zа-яё]/i, (ch) => ch.toUpperCase());
	}
	return line;
}

export const DocumentsA4Preview: React.FC<DocumentsA4PreviewProps> = ({
	clinic,
	patient,
	effectiveDoctorName,
	currentDate,
	totalDisplayAmountKopecks,
	renderedDocumentText,
	effectiveHasSigned,
	signedAtTimeStr,
	className = "",
}) => {
	const documentLines = React.useMemo(
		() => renderedDocumentText.split("\n").map(formatPreviewLine),
		[renderedDocumentText],
	);

	const clinicContactsLine = React.useMemo(
		() =>
			[
				clinic.address.trim(),
				clinic.phone.trim() ? `Тел: ${clinic.phone.trim()}` : "",
			]
				.filter(Boolean)
				.join(" · "),
		[clinic.address, clinic.phone],
	);
	const clinicLicenseLine = clinic.license.trim();

	return (
		<main className={`dente-docs-preview-area ${className}`.trim()}>
			<div
				className="dente-a4-paper-sheet print-paper-sheet"
				data-paper-sheet
				data-preserve-white="true"
				data-testid="dente-a4-paper-sheet"
			>
				{/* Шапка бланка А4 */}
				<div className="dente-a4-sheet-header gap-3">
					<div className="min-w-0">
						<div className="dente-a4-clinic-name">
							{clinic.name}
						</div>
						{clinicContactsLine ? (
							<div className="dente-a4-clinic-sub">
								{clinicContactsLine}
							</div>
						) : null}
						{clinicLicenseLine ? (
							<div className="dente-a4-clinic-sub">
								Лицензия: {clinicLicenseLine}
							</div>
						) : null}
					</div>
					<div className="dente-a4-date-badge whitespace-nowrap shrink-0">
						<div className="whitespace-nowrap">Дата: {currentDate}</div>
						<div className="text-teal-900 font-semibold mt-1 whitespace-nowrap">
							Сумма: {formatKopecksToRubles(totalDisplayAmountKopecks)}
						</div>
					</div>
				</div>

				{/* Содержимое бланка */}
				<div className="dente-a4-text-body">
					{documentLines.map((line, index) => (
						<p key={index} className="m-0 min-h-[1em]">
							{line}
						</p>
					))}
				</div>

				{/* Подвал с подписями сторон */}
				<div className="dente-a4-sheet-footer">
					<div>
						<div className="font-semibold text-[var(--ink)]">Исполнитель:</div>
						<div className="text-[var(--ink-secondary)]">{effectiveDoctorName}</div>
						<div className="mt-4 text-[var(--ink-muted)]">Подпись: ______________________ М.П.</div>
					</div>

					<div className="text-right">
						<div className="font-semibold text-[var(--ink)]">Пациент:</div>
						<div className="text-[var(--ink-secondary)]">{patient.fullName || "______________________"}</div>
						<div className="mt-4 text-[var(--ink-muted)]">
							{effectiveHasSigned
								? `Подписано пациентом ${signedAtTimeStr ? `в ${signedAtTimeStr} ` : ""}[OK]`
								: "Подпись: ______________________"}
						</div>
					</div>
				</div>
			</div>
		</main>
	);
};

DocumentsA4Preview.displayName = "DocumentsA4Preview";
