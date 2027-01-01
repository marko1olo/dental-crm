import {
	Database,
	HardDrive,
	Key,
	Lock,
	RefreshCw,
	ShieldCheck,
	Trash2,
} from "lucide-react";
import React, { useEffect, useState } from "react";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { OfflineCacheIntegrityReport } from "../../../services/offline/offlineIntegrityService";
import { DenteButton } from "../../ui";

export interface LocalVaultStorageIndicatorProps {
	readonly integrityReport: OfflineCacheIntegrityReport | null;
	readonly isCheckingIntegrity: boolean;
	readonly onRefreshIntegrity: () => void;
	readonly organizationId?: string | undefined;
}

export const LocalVaultStorageIndicator: React.FC<
	LocalVaultStorageIndicatorProps
> = ({
	integrityReport,
	isCheckingIntegrity,
	onRefreshIntegrity,
	organizationId,
}) => {
	const [storageQuota, setStorageQuota] = useState<{
		usedBytes: number;
		totalBytes: number;
		isUnknown: boolean;
	}>({
		usedBytes: integrityReport?.storageEstimate.usageBytes ?? 0,
		totalBytes: integrityReport?.storageEstimate.quotaBytes ?? 0,
		isUnknown:
			integrityReport?.storageEstimate.isUnknown ??
			!(integrityReport?.storageEstimate.quotaBytes && integrityReport.storageEstimate.quotaBytes > 0),
	});

	useEffect(() => {
		if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
			navigator.storage.estimate().then((est) => {
				const hasQuota = typeof est.quota === "number" && Number.isFinite(est.quota) && est.quota > 0;
				const used = typeof est.usage === "number" && Number.isFinite(est.usage) && est.usage >= 0
					? est.usage
					: (integrityReport?.storageEstimate.usageBytes ?? 0);
				setStorageQuota({
					usedBytes: used,
					totalBytes: hasQuota ? (est.quota ?? 0) : 0,
					isUnknown: !hasQuota,
				});
			}).catch((err: unknown) => {
				clientLogger.debug("LocalVaultStorageIndicator: navigator.storage.estimate failed, using integrity report", err);
			});
		}
	}, [integrityReport]);

	const usedMb = (storageQuota.usedBytes / (1024 * 1024)).toFixed(2);
	const totalGb = storageQuota.totalBytes > 0 ? (storageQuota.totalBytes / (1024 * 1024 * 1024)).toFixed(1) : "0.0";
	const percent = storageQuota.totalBytes > 0
		? Math.min(100, Math.max(0, (storageQuota.usedBytes / storageQuota.totalBytes) * 100)).toFixed(1)
		: "0.0";

	const keyHintLabel = organizationId
		? `Хранилище клиники`
		: "Защищённый контур клиники";

	return (
		<div
			style={{
				background: "var(--paper, #ffffff)",
				border: "1px solid var(--line, #e2e8f0)",
				borderRadius: "12px",
				padding: "16px 20px",
				marginBottom: "16px",
				boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
			}}
			data-testid="local-vault-storage-indicator"
		>
			{/* HEADER */}
			<div
				style={{
					display: "flex",
					justifyContent: "space-between",
					alignItems: "center",
					flexWrap: "wrap",
					gap: "12px",
					marginBottom: "14px",
				}}
			>
				<div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
					<div
						style={{
							width: "36px",
							height: "36px",
							borderRadius: "8px",
							background: "var(--teal-surface)",
							color: "var(--teal-text)",
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
						}}
					>
						<HardDrive size={18} />
					</div>
					<div>
						<h4
							style={{
								margin: 0,
								fontSize: "14.5px",
								fontWeight: 600,
								color: "var(--ink)",
							}}
						>
							Локальное хранилище и криптографический сейф
						</h4>
						<p
							style={{
								margin: "2px 0 0",
								fontSize: "12px",
								color: "var(--muted, #64748b)",
							}}
						>
							Защищённое локальное хранилище карты и аппаратный статус шифрования
						</p>
					</div>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onRefreshIntegrity}
					disabled={isCheckingIntegrity}
					className="touch-manipulation"
					data-testid="refresh-storage-quota-btn"
					leftIcon={<RefreshCw
						size={14}
						className={isCheckingIntegrity ? "spin-animation" : ""}
					/>}
				>
					<span>{isCheckingIntegrity ? "Проверяем" : "Сверить квоту"}</span>
				</DenteButton>
			</div>

			{/* PROGRESS BAR & STATS */}
			<div style={{ marginBottom: "16px" }}>
				{storageQuota.isUnknown || storageQuota.totalBytes <= 0 ? (
					<div style={{ fontSize: "12.5px", color: "var(--muted)" }}>
						Оценка свободного места: <strong style={{ color: "var(--ink)" }}>Недоступно</strong>
					</div>
				) : (
					<>
						<div
							style={{
								display: "flex",
								justifyContent: "space-between",
								fontSize: "12.5px",
								marginBottom: "6px",
							}}
						>
							<span style={{ color: "var(--ink)", fontWeight: 500 }}>
								Занято: <strong>{usedMb} МБ</strong> из доступных {totalGb} ГБ ({percent}%)
							</span>
							<span style={{ color: "var(--muted)", fontSize: "11.5px" }}>
								Место на диске проверено
							</span>
						</div>
						<div
							style={{
								width: "100%",
								height: "8px",
								borderRadius: "4px",
								background: "var(--paper-soft, #f1f5f9)",
								overflow: "hidden",
								border: "1px solid var(--line, #e2e8f0)",
							}}
						>
							<div
								style={{
									width: `${percent}%`,
									height: "100%",
									background: "var(--primary)",
									borderRadius: "4px",
									transition: "width 0.3s ease",
								}}
							/>
						</div>
					</>
				)}
			</div>

			{/* THREE METRICS CARDS */}
			<div
				style={{
					display: "grid",
					gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
					gap: "10px",
				}}
			>
				{/* 1. DATABASE SIZE */}
				<div
					style={{
						padding: "10px 12px",
						borderRadius: "8px",
						background: "var(--paper-soft, #f8fafc)",
						border: "1px solid var(--line, #e2e8f0)",
					}}
				>
					<div
						style={{
							fontSize: "11.5px",
							color: "var(--muted)",
							display: "flex",
							alignItems: "center",
							gap: "5px",
							marginBottom: "4px",
						}}
					>
						<Database size={13} color="var(--teal-text)" />
						<span>База данных клиники</span>
					</div>
					<div
						style={{
							fontSize: "14px",
							fontWeight: 600,
							color: "var(--ink)",
						}}
					>
						{integrityReport
							? integrityReport.storageEstimate.isUnknown
								? integrityReport.storageEstimate.usageFormatted
								: `${(integrityReport.storageEstimate.usageBytes / 1024).toFixed(0)} КБ`
							: storageQuota.isUnknown
								? "Недоступно"
								: `${usedMb} МБ`}
					</div>
					<div style={{ fontSize: "11px", color: "var(--muted)", marginTop: "2px" }}>
						{integrityReport
							? `Таблиц: ${Object.keys(integrityReport.storesStats).length}`
							: "Локальная копия клиники"}
					</div>
				</div>

				{/* 2. CRYPTO STATUS */}
				<div
					style={{
						padding: "10px 12px",
						borderRadius: "8px",
						background: "var(--paper-soft, #f8fafc)",
						border: "1px solid var(--line, #e2e8f0)",
					}}
				>
					<div
						style={{
							fontSize: "11.5px",
							color: "var(--muted)",
							display: "flex",
							alignItems: "center",
							gap: "5px",
							marginBottom: "4px",
						}}
					>
						<Lock size={13} color="var(--ok-fg)" />
						<span>Криптографический ключ</span>
					</div>
					<div
						style={{
							fontSize: "13px",
							fontWeight: 600,
							color: "var(--ok-fg)",
							display: "flex",
							alignItems: "center",
							gap: "4px",
						}}
					>
						<ShieldCheck size={14} />
						<span>Шифрование активно</span>
					</div>
					<div
						style={{
							fontSize: "11px",
							color: "var(--muted)",
							marginTop: "2px",
						}}
					>
						{keyHintLabel}
					</div>
				</div>

				{/* 3. MUTATION BUFFER STATUS */}
				<div
					style={{
						padding: "10px 12px",
						borderRadius: "8px",
						background: "var(--paper-soft, #f8fafc)",
						border: "1px solid var(--line, #e2e8f0)",
					}}
				>
					<div
						style={{
							fontSize: "11.5px",
							color: "var(--muted)",
							display: "flex",
							alignItems: "center",
							gap: "5px",
							marginBottom: "4px",
						}}
					>
						<Key size={13} color="var(--teal-text)" />
						<span>Ожидают отправки</span>
					</div>
					<div
						style={{
							fontSize: "14px",
							fontWeight: 600,
							color: "var(--ink)",
						}}
					>
						{integrityReport?.storesStats.mutationsCount ?? 0} операций
					</div>
					<div style={{ fontSize: "11px", color: "var(--muted)", marginTop: "2px" }}>
						{integrityReport?.healthy
							? "Целостность подтверждена"
							: "Локальное сохранение активно"}
					</div>
				</div>
			</div>
		</div>
	);
};
