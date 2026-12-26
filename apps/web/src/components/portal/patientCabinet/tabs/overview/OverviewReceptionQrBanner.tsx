import React from "react";
import { Maximize2, QrCode } from "lucide-react";
import { sanitizeSignatureSvg } from "@dental/shared";
import { DenteButton } from "../../../../ui/DenteButton";
import {
	generateReceptionCheckinQrPayload,
	type PatientPersonalCabinetData,
} from "../../patientCabinetEngine";

export interface OverviewReceptionQrBannerProps {
	readonly data?: PatientPersonalCabinetData | undefined;
	readonly onOpenReceptionQr: () => void;
}

export const OverviewReceptionQrBanner: React.FC<OverviewReceptionQrBannerProps> = ({
	data,
	onOpenReceptionQr,
}) => {
	const qrSvg = data ? generateReceptionCheckinQrPayload(data).qrCodeSvg : null;

	return (
		<div className="pc-card pc-reception-qr-card" data-testid="reception-qr-banner">
			<div className="pc-reception-banner-content">
				{qrSvg ? (
					<div
						className="pc-qr-preview-box"
						data-preserve-white="true"
						aria-label="QR-пропуск на стойку регистрации"
						dangerouslySetInnerHTML={{ __html: sanitizeSignatureSvg(qrSvg) }}
					/>
				) : (
					<div className="pc-reception-icon-wrapper">
						<QrCode size={28} />
					</div>
				)}
				<div className="pc-reception-text">
					<h3 className="pc-reception-title">Пропуск на регистратуру</h3>
					<p className="pc-reception-desc">
						Покажите код администратору или сканеру на стойке регистрации
					</p>
				</div>
				<DenteButton
					variant="secondary"
					size="md"
					fullWidth
					className="pc-reception-open-btn"
					leftIcon={<Maximize2 className="w-4 h-4 shrink-0" />}
					onClick={onOpenReceptionQr}
					data-testid="btn-show-reception-qr"
				>
					Показать администратору
				</DenteButton>
			</div>
		</div>
	);
};
