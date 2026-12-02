import React from "react";
import { QrCode } from "lucide-react";
import { DenteButton } from "../../../../ui/DenteButton";

export interface OverviewReceptionQrBannerProps {
	readonly onOpenReceptionQr: () => void;
}

export const OverviewReceptionQrBanner: React.FC<OverviewReceptionQrBannerProps> = ({
	onOpenReceptionQr,
}) => {
	return (
		<div className="pc-card pc-reception-qr-card" data-testid="reception-qr-banner">
			<div className="pc-reception-banner-content">
				<div className="pc-reception-icon-wrapper">
					<QrCode size={26} />
				</div>
				<div className="pc-reception-text">
					<h3 className="pc-reception-title">QR-код для стойки регистрации</h3>
					<p className="pc-reception-desc">
						Покажите экран администратору или поднесите к 2D-сканеру для моментальной отметки о прибытии
					</p>
				</div>
				<DenteButton
					variant="secondary"
					size="md"
					className="pc-reception-open-btn"
					leftIcon={<QrCode className="w-4 h-4 shrink-0" />}
					onClick={onOpenReceptionQr}
					data-testid="btn-show-reception-qr"
				>
					Показать администратору
				</DenteButton>
			</div>
		</div>
	);
};
