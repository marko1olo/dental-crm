import React from "react";
import {
	Check,
	Copy,
	Key,
	QrCode,
	RefreshCw,
	Smartphone,
	Unlink,
} from "lucide-react";
import { showToast } from "../../GlobalToast.js";
import { copyToClinicClipboard, DenteButton, DenteInput, DenteStatusBanner } from "../../ui";
import { WhatsappQrInstructionsAccordion } from "./WhatsappQrInstructionsAccordion.js";
import type { QrProvider } from "./types.js";

export interface WhatsappInstanceConnectionCardProps {
	connectedPhone: string | null;
	deviceModel: string | null;
	qrDataUrl: string | null;
	pairingCode: string | null;
	secondsLeft: number;
	isPairingCodeMode: boolean;
	phoneInput: string;
	isQrLoading: boolean;
	qrNotConfiguredMessage?: string | null | undefined;
	qrError?: string | null | undefined;
	openQrStep: number | null;
	qrProvider?: QrProvider;
	onRefreshQr: () => void;
	onSwitchToCloudApi?: (() => void) | undefined;
	onTogglePairingMode: (enabled: boolean) => void;
	onPhoneInputChange: (phone: string) => void;
	onDisconnectQr: () => void;
	onSimulateScan?: (() => void) | undefined;
	onToggleQrStep: (step: number) => void;
	onChangeQrProvider?: (provider: QrProvider) => void;
}

export function WhatsappInstanceConnectionCard({
	connectedPhone,
	deviceModel,
	qrDataUrl,
	pairingCode,
	secondsLeft,
	isPairingCodeMode,
	phoneInput,
	isQrLoading,
	qrNotConfiguredMessage = null,
	qrError = null,
	openQrStep,
	qrProvider = "green_api",
	onRefreshQr,
	onSwitchToCloudApi,
	onTogglePairingMode,
	onPhoneInputChange,
	onDisconnectQr,
	onSimulateScan,
	onToggleQrStep,
	onChangeQrProvider,
}: WhatsappInstanceConnectionCardProps) {
	return (
		<div
			className="qr-gateway-config-card"
			data-testid="qr-gateway-card"
			style={{
				display: "flex",
				flexDirection: "column",
				gap: "14px",
				padding: "16px",
				background: "var(--paper-soft)",
				border: "1px solid var(--line)",
				borderRadius: "10px",
				fontSize: "13px",
				marginBottom: "16px",
			}}
		>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					flexWrap: "wrap",
					gap: "8px",
				}}
			>
				<div>
					<div
						style={{
							fontWeight: 700,
							color: "var(--ink)",
							fontSize: "14px",
						}}
					>
						Подключение рабочего номера клиники (WhatsApp Web / Multi-Device)
					</div>
					<div style={{ fontSize: "12px", color: "var(--muted)" }}>
						Авторизация через рабочий смартфон клиники без использования зарубежных банковских карт.
					</div>
				</div>

				{connectedPhone ? (
					<div
						style={{
							display: "flex",
							alignItems: "center",
							gap: "6px",
							color: "var(--success, #10b981)",
							fontWeight: 600,
						}}
					>
						<Check size={16} />
						<span>Подключено: {connectedPhone}</span>
					</div>
				) : qrNotConfiguredMessage ? (
					<div
						style={{
							display: "flex",
							alignItems: "center",
							gap: "6px",
							color: "var(--muted)",
							fontSize: "12px",
						}}
					>
						<span>QR-шлюз не настроен</span>
					</div>
				) : (
					<div
						style={{
							display: "flex",
							alignItems: "center",
							gap: "6px",
							color: "var(--amber)",
							fontSize: "12px",
						}}
					>
						<span
							style={{
								width: "8px",
								height: "8px",
								borderRadius: "50%",
								background: "var(--amber)",
								display: "inline-block",
							}}
						/>
						<span>{qrError ? "Ошибка загрузки QR" : "Ожидание сканирования"}</span>
					</div>
				)}
			</div>

			{/* Если подключено — баннер устройства */}
			{connectedPhone ? (
				<div
					className="connected-device-banner"
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						padding: "14px 18px",
						background: "rgba(16, 185, 129, 0.08)",
						border: "1px solid rgba(16, 185, 129, 0.3)",
						borderRadius: "8px",
					}}
				>
					<div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
						<div
							style={{
								width: "40px",
								height: "40px",
								borderRadius: "8px",
								background: "rgba(16, 185, 129, 0.15)",
								color: "var(--success, #10b981)",
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
							}}
						>
							<Smartphone size={22} />
						</div>
						<div>
							<div style={{ fontWeight: 700, color: "var(--ink)" }}>
								Рабочий смартфон клиники подключен
							</div>
							<div style={{ fontSize: "12px", color: "var(--muted)" }}>
								Номер: <strong>{connectedPhone}</strong> •{" "}
								{deviceModel || "WhatsApp Web Multi-Device"}
							</div>
						</div>
					</div>

					<DenteButton
						type="button"
						variant="destructive"
						size="sm"
						onClick={onDisconnectQr}
						leftIcon={<Unlink size={13} />}
					>
						<span>Отвязать устройство</span>
					</DenteButton>
				</div>
			) : qrNotConfiguredMessage ? (
				<div className="space-y-3" data-testid="whatsapp-qr-not-configured">
					<DenteStatusBanner
						tone="info"
						message="Подключение по QR не настроено"
						detail={qrNotConfiguredMessage}
					/>
					<div className="flex flex-wrap gap-2">
						{onSwitchToCloudApi ? (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onSwitchToCloudApi}
							>
								<span>Открыть официальный WhatsApp Business</span>
							</DenteButton>
						) : null}
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={onRefreshQr}
							loading={isQrLoading}
							leftIcon={<RefreshCw size={12} />}
						>
							<span>Проверить снова</span>
						</DenteButton>
					</div>
				</div>
			) : qrError ? (
				<div className="space-y-3" data-testid="whatsapp-qr-error">
					<DenteStatusBanner
						tone="warning"
						message="Не удалось получить QR-код"
						detail={qrError}
					/>
					<div className="flex flex-wrap gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onRefreshQr}
							loading={isQrLoading}
							leftIcon={<RefreshCw size={12} />}
						>
							<span>Повторить</span>
						</DenteButton>
					</div>
				</div>
			) : (
				/* Сетка QR и инструкций */
				<div className="qr-connection-layout">
					{/* QR блок */}
					<div
						className="qr-code-box"
						style={{
							display: "flex",
							flexDirection: "column",
							alignItems: "center",
							gap: "10px",
							padding: "14px",
							background: "var(--paper)",
							border: "1px solid var(--line)",
							borderRadius: "10px",
							width: "fit-content",
							margin: "0 auto",
						}}
					>
						{!isPairingCodeMode ? (
							<>
								<div
									className="qr-code-image-wrapper"
									style={{
										width: "220px",
										height: "220px",
										background: "var(--qr-plate, #ffffff)",
										padding: "8px",
										borderRadius: "8px",
										border: "1px solid var(--line)",
										display: "flex",
										alignItems: "center",
										justifyContent: "center",
										boxShadow: "0 2px 8px rgba(0,0,0,0.06)",
									}}
								>
									{qrDataUrl ? (
										<img
											src={qrDataUrl}
											alt="QR-код WhatsApp"
											style={{
												width: "100%",
												height: "100%",
												display: "block",
											}}
											data-testid="whatsapp-qr-image"
										/>
									) : (
										<RefreshCw className="animate-spin text-muted" size={28} />
									)}
								</div>

								<div
									className={`qr-timer-pill ${secondsLeft <= 15 ? "urgent" : ""}`}
									style={{
										fontSize: "12px",
										color: secondsLeft <= 15 ? "var(--danger, #ef4444)" : "var(--muted)",
										display: "flex",
										alignItems: "center",
										gap: "6px",
									}}
								>
									<RefreshCw
										size={12}
										className={isQrLoading ? "animate-spin" : ""}
									/>
									<span>Обновление через {secondsLeft} сек</span>
								</div>

								<div className="flex gap-1.5 w-full">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										className="flex-1"
										onClick={onRefreshQr}
										data-testid="qr-btn-generate"
										leftIcon={<RefreshCw size={12} />}
									>
										<span>Обновить QR</span>
									</DenteButton>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										className="flex-1"
										onClick={() => onTogglePairingMode(true)}
										leftIcon={<Key size={12} />}
									>
										<span>Код привязки</span>
									</DenteButton>
								</div>
							</>
						) : (
							/* Pairing Code режим */
							<div
								className="pairing-code-display"
								style={{
									display: "flex",
									flexDirection: "column",
									alignItems: "center",
									gap: "6px",
									padding: "12px",
									width: "220px",
								}}
							>
								<span style={{ fontSize: "11px", color: "var(--muted)" }}>
									8-значный код сопряжения:
								</span>
								<div
									data-testid="whatsapp-pairing-code-value"
									style={{
										fontFamily: "monospace",
										fontSize: "22px",
										fontWeight: 800,
										color: "var(--teal)",
										letterSpacing: "2px",
									}}
								>
									{pairingCode?.trim() || "—"}
								</div>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									className="w-full"
									data-testid="whatsapp-copy-pairing-code-btn"
									onClick={() => {
										const normalizedCode = pairingCode?.trim() ?? "";
										if (!normalizedCode) {
											showToast("Код сопряжения ещё не получен — обновите сессию", "warning");
											return;
										}
										void copyToClinicClipboard(normalizedCode).then((copied) => {
											showToast(
												copied ? "Код сопряжения скопирован" : "Не удалось скопировать код",
												copied ? "info" : "warning",
											);
										});
									}}
									leftIcon={<Copy size={12} />}
								>
									<span>Скопировать код</span>
								</DenteButton>

								<DenteInput
									type="text"
									value={phoneInput}
									onChange={(e) => onPhoneInputChange(e.target.value)}
									placeholder="+7 (___) ___-__-__"
									containerClassName="mt-1.5"
									className="text-xs"
								/>

								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									className="w-full mt-1"
									onClick={() => onTogglePairingMode(false)}
									leftIcon={<QrCode size={12} />}
								>
									<span>Вернуться к QR-коду</span>
								</DenteButton>
							</div>
						)}
					</div>

					{/* Инструкции в аккордеоне */}
					<WhatsappQrInstructionsAccordion
						openQrStep={openQrStep}
						onToggleQrStep={onToggleQrStep}
					/>
				</div>
			)}
		</div>
	);
}
