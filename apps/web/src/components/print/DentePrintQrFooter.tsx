import React, { useMemo } from "react";
import { generateQrMatrix } from "../treatment-plans/qr/qrMatrixGenerator.js";

export interface DentePrintQrFooterProps {
	readonly qrPayload: string;
	readonly title?: string | undefined;
	readonly subtitle?: string | undefined;
	readonly isDraft?: boolean | undefined;
}

export const DentePrintQrFooter: React.FC<DentePrintQrFooterProps> = ({
	qrPayload,
	title = "Электронная верификация документа",
	subtitle = "Отсканируйте QR-код для проверки подлинности или оплаты по СБП",
	isDraft = false,
}) => {
	const matrix = useMemo(() => generateQrMatrix(qrPayload), [qrPayload]);
	const quietZone = 2;
	const size = 64;
	const count = matrix.size + quietZone * 2;
	const cellSize = size / count;

	return (
		<footer className="dente-print-qr-footer print-paper-sheet">
			<div>
				<div className="dente-print-meta-value">{title}</div>
				<div>{subtitle}</div>
				{isDraft ? (
					<div className="dente-print-meta-label">
						Статус: черновик (приём или подписание не завершены)
					</div>
				) : null}
			</div>

			<svg
				width={size}
				height={size}
				viewBox={`0 0 ${size} ${size}`}
				role="img"
				aria-label={title}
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
