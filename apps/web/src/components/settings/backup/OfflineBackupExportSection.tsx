import type React from "react";
import {
	AlertTriangle,
	CheckCircle2,
	Download,
	Eye,
	EyeOff,
	HardDrive,
} from "lucide-react";
import type { ExportBackupResult } from "../../../services/offline/offlineBackupService";
import { DenteButton, DenteInput } from "../../ui";

function formatMiddleChecksum(sha256: string): string {
	if (sha256.length <= 16) return sha256;
	return `${sha256.slice(0, 8)}…${sha256.slice(-8)}`;
}

export interface OfflineBackupExportSectionProps {
	readonly exportPassphrase: string;
	readonly setExportPassphrase: (v: string) => void;
	readonly showExportPassphrase: boolean;
	readonly setShowExportPassphrase: (v: boolean) => void;
	readonly exportNotes: string;
	readonly setExportNotes: (v: string) => void;
	readonly isExporting: boolean;
	readonly handleExport: (saveAsFilePicker?: boolean) => void;
	readonly exportError: string | null;
	readonly lastExportResult: ExportBackupResult | null;
}

export const OfflineBackupExportSection: React.FC<
	OfflineBackupExportSectionProps
> = ({
	exportPassphrase,
	setExportPassphrase,
	showExportPassphrase,
	setShowExportPassphrase,
	exportNotes,
	setExportNotes,
	isExporting,
	handleExport,
	exportError,
	lastExportResult,
}) => {
	return (
		<div
			className="scroll-mt-28 md:scroll-mt-20"
			data-testid="offline-backup-export-section"
			style={{
				background: "transparent",
				border: "none",
				padding: "4px 0",
				boxShadow: "none",
			}}
		>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					gap: "10px",
					marginBottom: "10px",
				}}
			>
				<div
					style={{
						width: "36px",
						height: "36px",
						borderRadius: "8px",
						background: "rgba(16, 185, 129, 0.12)",
						color: "var(--ok-fg)",
						display: "flex",
						alignItems: "center",
						justifyContent: "center",
					}}
				>
					<HardDrive size={20} />
				</div>
				<div>
					<h3
						style={{
							margin: 0,
							fontSize: "15.5px",
							fontWeight: "600",
							color: "var(--ink)",
						}}
					>
						Зашифрованный архив базы клиники (.dentalbackup)
					</h3>
					<p
						style={{
							margin: "2px 0 0",
							fontSize: "12px",
							color: "var(--muted, #64748b)",
						}}
					>
						Прямое сохранение на USB-флешку или сетевой диск без подключения к
						интернету
					</p>
				</div>
			</div>

			<div className="space-y-3">
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
					<div className="min-w-0">
						<label className="block text-xs font-semibold mb-1 text-[var(--ink)]">
							Пароль защиты архива (необязательно)
						</label>
						<div className="relative">
							<DenteInput
								type={showExportPassphrase ? "text" : "password"}
								aria-label="Пароль защиты архива"
								value={exportPassphrase}
								onChange={(e) => setExportPassphrase(e.target.value)}
								placeholder="Придумайте пароль"
								className="pr-10 max-md:pr-12"
							/>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setShowExportPassphrase(!showExportPassphrase)}
								className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] max-md:min-h-[44px] max-md:min-w-[44px] px-1.5 text-[var(--muted)]"
								aria-label={
									showExportPassphrase
										? "Скрыть пароль защиты"
										: "Показать пароль защиты"
								}
								leftIcon={showExportPassphrase ? <EyeOff size={16} /> : <Eye size={16} />}
							/>
						</div>
					</div>

					<div className="min-w-0">
						<DenteInput
							type="text"
							label="Заметка для архива"
							value={exportNotes}
							onChange={(e) => setExportNotes(e.target.value)}
							placeholder="Комментарий"
						/>
					</div>
				</div>

				<div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 items-stretch sm:items-center sm:justify-end">
					<DenteButton
						type="button"
						variant="secondary"
						onClick={() => handleExport(true)}
						disabled={isExporting}
						className="touch-manipulation w-full sm:w-auto max-md:min-h-[44px]"
						leftIcon={<HardDrive size={14} />}
					>
						<span>Сохранить на диск или USB</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="primary"
						clinicalAutonomy={false}
						onClick={() => handleExport(false)}
						disabled={isExporting}
						data-testid="btn-create-backup"
						className="touch-manipulation w-full sm:w-auto max-md:min-h-[44px]"
						leftIcon={<Download size={15} />}
					>
						<span>
							{isExporting ? "Создаём архив" : "Создать резервную копию"}
						</span>
					</DenteButton>
				</div>
			</div>

			{exportError && (
				<div
					style={{
						marginTop: "16px",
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
					{exportError}
				</div>
			)}

			{lastExportResult && (
				<div
					style={{
						marginTop: "16px",
						padding: "16px",
						borderRadius: "8px",
						background: "rgba(16, 185, 129, 0.08)",
						border: "1px solid rgba(16, 185, 129, 0.2)",
					}}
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
						Архив создан и защищён
					</div>
					<div
						style={{
							fontSize: "13px",
							color: "var(--ink)",
							display: "grid",
							gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
							gap: "8px",
						}}
					>
						<div>
							Файл: <strong>{lastExportResult.filename}</strong>
						</div>
						<div>
							Код целостности:{" "}
							<strong title={lastExportResult.header.payloadSha256}>
								{formatMiddleChecksum(lastExportResult.header.payloadSha256)}
							</strong>
						</div>
						<div>
							Изменений: <strong>{lastExportResult.stats.mutations}</strong>
						</div>
						<div>
							Черновиков: <strong>{lastExportResult.stats.drafts}</strong>
						</div>
						<div>
							Расписаний:{" "}
							<strong>{lastExportResult.stats.schedules ?? 0}</strong>
						</div>
						<div>
							Пациентов: <strong>{lastExportResult.stats.patients ?? 0}</strong>
						</div>
						<div>
							Клинический кэш:{" "}
							<strong>{lastExportResult.stats.clinicalCache}</strong>
						</div>
					</div>
				</div>
			)}
		</div>
	);
};
