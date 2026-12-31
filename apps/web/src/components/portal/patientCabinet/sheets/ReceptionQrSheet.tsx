import React from "react";
import { MapPin, Sparkles, X } from "lucide-react";
import { sanitizeSignatureSvg } from "@dental/shared";
import {
	formatRussianDateIso,
	generateReceptionCheckinQrPayload,
	type PatientAppointment,
	type PatientPersonalCabinetData,
} from "../patientCabinetEngine";
import { DenteButton } from "../../../ui/DenteButton";

export interface ReceptionQrSheetProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly data: PatientPersonalCabinetData;
	readonly nextAppointment: PatientAppointment | null;
	readonly "data-testid"?: string;
}

export const ReceptionQrSheet: React.FC<ReceptionQrSheetProps> = ({
	isOpen,
	onClose,
	data,
	nextAppointment,
	"data-testid": testId = "reception-qr-modal",
}) => {
	if (!isOpen) return null;

	const qrResult = generateReceptionCheckinQrPayload(data);

	return (
		<div
			className="pc-sheet-overlay"
			data-testid={testId}
			onClick={onClose}
			role="dialog"
			aria-modal="true"
			aria-label="QR-код для стойки регистрации"
		>
			<div
				className="pc-sheet-window pc-reception-qr-card"
				onClick={(e) => e.stopPropagation()}
				style={{ textAlign: "center" }}
			>
				{/* Top Drag Handle */}
				<div className="pc-sheet-handle-bar">
					<div className="pc-sheet-handle" />
				</div>

				<div style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
					<div style={{ display: "flex", alignItems: "center", gap: "6px", color: "var(--pc-accent-text)", fontWeight: 800, fontSize: "0.875rem" }}>
						<Sparkles size={18} className="text-current shrink-0" />
						<span>Максимальная яркость</span>
					</div>
					<DenteButton
						variant="ghost"
						size="sm"
						className="pc-close-btn !w-9 !h-9 !px-0"
						onClick={onClose}
						aria-label="Закрыть"
					>
						<X className="w-4 h-4" />
					</DenteButton>
				</div>

				<div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
					<h3 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 900, color: "var(--pc-text-main)" }}>
						{data.fullName}
					</h3>
					<div style={{ fontSize: "0.875rem", color: "var(--pc-text-muted)", fontWeight: 600 }}>
						Карта пациента № {data.cardNumber}
					</div>
				</div>

				{/* High-Contrast Pure White & Black QR Matrix */}
				<div
					className="pc-qr-sheet-box"
					dangerouslySetInnerHTML={{
						__html: sanitizeSignatureSvg(qrResult.qrCodeSvg),
					}}
				/>

				{nextAppointment && (
					<div className="pc-qr-sheet-visit-box">
						<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
							<span style={{ fontSize: "0.8125rem", fontWeight: 700, color: "var(--pc-accent-text)" }}>
								Ближайший приём
							</span>
							<span className="pc-next-visit-time" style={{ color: "var(--pc-accent-text)" }}>
								{nextAppointment.timeRu}
							</span>
						</div>
						<div style={{ fontSize: "0.875rem", fontWeight: 700, color: "var(--pc-text-main)" }}>
							{formatRussianDateIso(nextAppointment.dateIso)} • {nextAppointment.titleRu}
						</div>
						<div style={{ fontSize: "0.8125rem", color: "var(--pc-text-muted)" }}>
							Врач: <strong>{nextAppointment.doctorName}</strong>
						</div>
						<div className="pc-next-visit-room" style={{ fontSize: "0.875rem", fontWeight: 700, color: "var(--pc-accent-text)", marginTop: "2px", display: "inline-flex", alignItems: "center", gap: "4px", alignSelf: "flex-start" }}>
							<MapPin size={14} className="text-current shrink-0" />
							<span>{nextAppointment.roomNumber}</span>
						</div>
					</div>
				)}

				<p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--pc-text-muted)", lineHeight: 1.4 }}>
					Поднесите экран к сканеру на стойке ресепшена или покажите администратору для мгновенной отметки о прибытии.
				</p>

				<DenteButton
					variant="primary"
					size="lg"
					fullWidth
					onClick={onClose}
					className="pc-btn-primary mt-1"
				>
					Готово
				</DenteButton>
			</div>
		</div>
	);
};
