import {
	AlertTriangle,
	CheckCircle2,
	Eye,
	EyeOff,
	RotateCcw,
	ShieldAlert,
	ShieldCheck,
	UploadCloud,
} from "lucide-react";
import type React from "react";
import type { RestoreBackupResult } from "../../../services/offline/offlineBackupService";
import { DenteButton } from "../../ui";

export interface RollbackSafetyNoticeProps {
	readonly importPassphrase: string;
	readonly showImportPassphrase: boolean;
	readonly setShowImportPassphrase: (v: boolean) => void;
	readonly handlePassphraseChangeForDryRun: (pass: string) => void;
	readonly executeDryRun: (rawText: string, pass: string) => void;
	readonly importRawText: string;
	readonly isExecutingDryRun: boolean;
	readonly handleRestore: () => void;
	readonly isImporting: boolean;
	readonly canRestore: boolean;
	readonly restoreError: string | null;
	readonly lastRestoreResult: RestoreBackupResult | null;
}

export const RollbackSafetyNotice: React.FC<RollbackSafetyNoticeProps> = ({
	importPassphrase,
	showImportPassphrase,
	setShowImportPassphrase,
	handlePassphraseChangeForDryRun,
	executeDryRun,
	importRawText,
	isExecutingDryRun,
	handleRestore,
	isImporting,
	canRestore,
	restoreError,
	lastRestoreResult,
}) => {
	return (
		<div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
			{/* ROLLBACK SAFETY BANNER */}
			<div
				style={{
					display: "flex",
					alignItems: "flex-start",
					gap: "10px",
					padding: "12px 14px",
					borderRadius: "8px",
					background: "var(--paper-soft, #f8fafc)",
					border: "1px solid var(--line, #e2e8f0)",
				}}
			>
				<RotateCcw
					size={18}
					style={{ color: "var(--teal)", flexShrink: 0, marginTop: "2px" }}
				/>
				<div>
					<div
						style={{
							fontSize: "13px",
							fontWeight: 600,
							color: "var(--ink, #1e293b)",
						}}
					>
						Защита отката и сохранность транзакций
					</div>
					<div
						style={{
							fontSize: "12px",
							color: "var(--muted, #64748b)",
							marginTop: "2px",
							lineHeight: "1.4",
						}}
					>
						Перед применением архива система создает моментальный слепок текущего состояния.
						Если в очереди были неотправленные приёмы, они будут сохранены в безопасный буфер.
					</div>
				</div>
			</div>

			{/* PASSPHRASE INPUT */}
			<div>
				<label
					style={{
						display: "block",
						fontSize: "13px",
						fontWeight: "500",
						marginBottom: "6px",
						color: "var(--ink, #1e293b)",
					}}
				>
					Пароль расшифровки архива (AES-GCM-256)
				</label>
				<div style={{ position: "relative", maxWidth: "420px" }}>
					<input
						type={showImportPassphrase ? "text" : "password"}
						value={importPassphrase}
						onChange={(e) => handlePassphraseChangeForDryRun(e.target.value)}
						placeholder="По умолчанию — ключ клиники"
						style={{
							width: "100%",
							minHeight: "40px",
							padding: "8px 40px 8px 12px",
							borderRadius: "8px",
							border: "1px solid var(--line)",
							background: "var(--paper-soft)",
							color: "var(--ink)",
							fontSize: "12.5px",
							boxSizing: "border-box",
						}}
						data-testid="restore-passphrase-input"
					/>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => setShowImportPassphrase(!showImportPassphrase)}
						className="absolute right-0.5 top-1/2 -translate-y-1/2 h-9 min-h-0 w-9 px-0 text-[var(--muted)]"
						aria-label={
							showImportPassphrase
								? "Скрыть пароль защиты"
								: "Показать пароль защиты"
						}
					>
						{showImportPassphrase ? <EyeOff size={18} className="shrink-0" /> : <Eye size={18} className="shrink-0" />}
					</DenteButton>
				</div>
			</div>

			{/* ACTION BUTTONS */}
			<div className="flex gap-3 flex-wrap items-center mt-1">
				<DenteButton
					variant="secondary"
					onClick={() => executeDryRun(importRawText, importPassphrase)}
					disabled={isExecutingDryRun}
					className="min-h-[40px] px-4 text-xs font-medium gap-1.5 touch-manipulation"
					leftIcon={<ShieldCheck size={16} className="shrink-0" />}
				>
					<span>{isExecutingDryRun ? "Проверка..." : "Повторить проверку"}</span>
				</DenteButton>

				<DenteButton
					variant="primary"
					clinicalAutonomy={false}
					onClick={handleRestore}
					disabled={isImporting || !canRestore}
					className="min-h-[40px] px-5 text-xs font-semibold gap-2 touch-manipulation"
					data-testid="execute-restore-btn"
					leftIcon={<UploadCloud size={18} className="shrink-0" />}
				>
					<span>
						{isImporting
							? "Восстановление..."
							: "Расшифровать и восстановить данные"}
					</span>
				</DenteButton>
			</div>

			{/* RESTORE ERROR */}
			{restoreError && (
				<div
					style={{
						marginTop: "8px",
						padding: "12px",
						borderRadius: "8px",
						background: "rgba(239, 68, 68, 0.1)",
						color: "var(--bad-fg)",
						fontSize: "13px",
						display: "flex",
						alignItems: "center",
						gap: "8px",
					}}
				>
					<AlertTriangle size={18} />
					{restoreError}
				</div>
			)}

			{/* RESTORE RESULT SUCCESS */}
			{lastRestoreResult && (
				<div
					style={{
						marginTop: "8px",
						padding: "16px",
						borderRadius: "8px",
						background: "rgba(16, 185, 129, 0.08)",
						border: "1px solid rgba(16, 185, 129, 0.2)",
					}}
					data-testid="restore-success-report"
				>
					<div
						style={{
							display: "flex",
							alignItems: "center",
							gap: "8px",
							color: "var(--ok-fg)",
							fontWeight: "600",
							fontSize: "14px",
							marginBottom: "8px",
						}}
					>
						<CheckCircle2 size={18} />
						Данные успешно восстановлены и проверены
					</div>
					<div
						style={{
							fontSize: "13px",
							color: "var(--ink, #334155)",
							display: "grid",
							gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
							gap: "8px",
						}}
					>
						<div>
							Изменений: <strong>{lastRestoreResult.restoredCount.mutations}</strong>
						</div>
						<div>
							Черновиков: <strong>{lastRestoreResult.restoredCount.drafts}</strong>
						</div>
						<div>
							Расписаний: <strong>{lastRestoreResult.restoredCount.schedules}</strong>
						</div>
						<div>
							Пациентов: <strong>{lastRestoreResult.restoredCount.patients}</strong>
						</div>
						<div>
							Одонтограмм: <strong>{lastRestoreResult.restoredCount.odontograms}</strong>
						</div>
						<div>
							Клинический кэш: <strong>{lastRestoreResult.restoredCount.clinicalCache}</strong>
						</div>
					</div>
				</div>
			)}
		</div>
	);
};
