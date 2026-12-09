import React, { useMemo } from "react";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext.js";
import { generateQrMatrix } from "../treatment-plans/qr/qrMatrixGenerator.js";
import { resolvePrintI18nText } from "./printLocaleHelper.js";

export interface DentePrintQrFooterProps {
	readonly qrPayload: string;
	readonly title?: string | undefined;
	readonly subtitle?: string | undefined;
	readonly isDraft?: boolean | undefined;
}

export const DentePrintQrFooter: React.FC<DentePrintQrFooterProps> = ({
	qrPayload,
	title,
	subtitle,
	isDraft = false,
}) => {
	const { tPatient } = useClinicLocale();
	const resolvedTitle =
		title ??
		resolvePrintI18nText(
			tPatient,
			"print.qrTitle",
			"Электронная верификация документа",
		);
	const resolvedSubtitle =
		subtitle ??
		resolvePrintI18nText(
			tPatient,
			"print.qrSubtitle",
			"Отсканируйте QR-код для проверки подлинности или оплаты по СБП",
		);
	const draftStatusNote = resolvePrintI18nText(
		tPatient,
		"print.draftStatusNote",
		"Статус: черновик (приём или подписание не завершены)",
	);

	const matrix = useMemo(() => generateQrMatrix(qrPayload), [qrPayload]);
	const quietZone = 2;
	const size = 64;
	const count = matrix.size + quietZone * 2;
	const cellSize = size / count;

	return (
		<footer className="dente-print-qr-footer print-paper-sheet">
			<div>
				<div className="dente-print-meta-value">{resolvedTitle}</div>
				<div>{resolvedSubtitle}</div>
				{isDraft ? (
					<div className="dente-print-meta-label">{draftStatusNote}</div>
				) : null}
			</div>

			<svg
				width={size}
				height={size}
				viewBox={`0 0 ${size} ${size}`}
				role="img"
				aria-label={resolvedTitle}
			>
				<rect width={size} height={size} fill="var(--paper)" />
				{matrix.modules.map((row, rIdx) =>
					row.map((on, cIdx) =>
						on ? (
							<rect
								key={`${rIdx}-${cIdx}`}
								x={(cIdx + quietZone) * cellSize}
								y={(rIdx + quietZone) * cellSize}
								width={cellSize}
								height={cellSize}
								fill="var(--ink)"
							/>
						) : null,
					),
				)}
			</svg>
		</footer>
	);
};

DentePrintQrFooter.displayName = "DentePrintQrFooter";
