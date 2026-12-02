import React from "react";
import { Heart, Printer, Send, X } from "lucide-react";
import type { PatientCareMemo } from "../patientCareInstructionsEngine";
import { DenteButton } from "../../../ui/DenteButton";

export interface CareMemoSheetProps {
	readonly isOpen: boolean;
	readonly mode: "qr" | "print";
	readonly onClose: () => void;
	readonly careMemo: PatientCareMemo | null;
	readonly onSendWhatsApp: () => void;
	readonly onPrint: () => void;
}

export const CareMemoSheet: React.FC<CareMemoSheetProps> = ({
	isOpen,
	mode,
	onClose,
	careMemo,
	onSendWhatsApp,
	onPrint,
}) => {
	if (!isOpen || !careMemo) return null;

	if (mode === "print") {
		return (
			<div
				className="pc-sheet-overlay"
				data-testid="care-memo-print-preview-modal"
				onClick={onClose}
				role="dialog"
				aria-modal="true"
				aria-label="Предпросмотр печатного листа памятки"
			>
				<div
					className="pc-sheet-window"
					onClick={(e) => e.stopPropagation()}
					style={{ maxWidth: "800px", maxHeight: "90vh" }}
				>
					{/* Top Drag Handle */}
					<div className="pc-sheet-handle-bar">
						<div className="pc-sheet-handle" />
					</div>

					<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
						<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
							<Printer size={20} style={{ color: "var(--pc-primary)" }} />
							<h3 style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 800, color: "var(--pc-text-main)" }}>
								Предпросмотр памятки (Формат А4)
							</h3>
						</div>
						<div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
							<DenteButton
								variant="primary"
								size="sm"
								className="pc-btn-primary"
								onClick={onPrint}
								leftIcon={<Printer className="w-3.5 h-3.5" />}
								data-testid="btn-print-from-preview"
							>
								Распечатать
							</DenteButton>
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
					</div>

					<div style={{ flex: 1, overflowY: "auto", padding: "16px", background: "var(--pc-surface)", borderRadius: "12px" }}>
						<div
							className="pc-a4-preview-container"
							style={{
								background: "var(--pc-bg, #ffffff)",
								maxWidth: "700px",
								margin: "0 auto",
								padding: "24px",
								boxShadow: "0 4px 20px rgba(0,0,0,0.08)",
								borderRadius: "8px",
								color: "var(--pc-text-main, var(--ink))",
							}}
							dangerouslySetInnerHTML={{ __html: careMemo.printHtml }}
						/>
					</div>
				</div>
			</div>
		);
	}

	return (
		<div
			className="pc-sheet-overlay"
			data-testid="care-memo-qr-modal"
			onClick={onClose}
			role="dialog"
			aria-modal="true"
			aria-label="Электронная памятка на смартфоне"
		>
			<div
				className="pc-sheet-window"
				onClick={(e) => e.stopPropagation()}
				style={{ textAlign: "center" }}
			>
				{/* Top Drag Handle */}
				<div className="pc-sheet-handle-bar">
					<div className="pc-sheet-handle" />
				</div>

				<div style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
					<div style={{ display: "flex", alignItems: "center", gap: "6px", color: "var(--primary)", fontWeight: 800, fontSize: "0.875rem" }}>
						<Heart size={18} />
						<span>Памятка на смартфоне</span>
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
						{careMemo.patientName}
					</h3>
					<div style={{ fontSize: "0.875rem", color: "var(--pc-text-muted)", fontWeight: 600 }}>
						Рекомендации после лечения зуба №{careMemo.toothFdi}
					</div>
				</div>

				<div
					style={{
						background: "var(--pc-bg, #ffffff)",
						padding: "16px",
						borderRadius: "16px",
						border: "2px solid var(--pc-border)",
						boxShadow: "0 8px 24px rgba(0, 0, 0, 0.12)",
						display: "flex",
						justifyContent: "center",
						alignItems: "center",
						margin: "0 auto",
						maxWidth: "240px",
					}}
					dangerouslySetInnerHTML={{
						__html: careMemo.qrCodeSvg,
					}}
				/>

				<p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--pc-text-muted)", lineHeight: 1.4 }}>
					Отсканируйте QR-код камерой смартфона, чтобы открыть электронную памятку и сохранить контакты клиники.
				</p>

				<div style={{ width: "100%", display: "flex", gap: "8px", marginTop: "8px" }}>
					<DenteButton
						variant="primary"
						size="lg"
						onClick={onSendWhatsApp}
						leftIcon={<Send className="w-4 h-4" />}
						className="pc-btn-primary flex-1 !bg-[var(--ok-fg)]"
					>
						WhatsApp
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="lg"
						onClick={onClose}
						className="pc-btn-secondary flex-1"
					>
						Готово
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
