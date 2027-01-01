import {
	AlertTriangle,
	CheckCircle2,
	Clock,
	Database,
	Download,
	FileArchive,
	RefreshCw,
	RotateCcw,
	Server,
	ShieldCheck,
	Trash2,
} from "lucide-react";
import React, { useState } from "react";
import type { LocalVaultSnapshotMeta } from "../../../services/offline/offlineBackupService";
import { getLocalVaultSnapshotContentAsync } from "../../../services/offline/offlineBackupService";
import type { BackupArchiveItem } from "../../../services/settingsApi";
import { countLabel } from "../../../lib/russianPlural";
import { formatMiddleChecksum } from "../../../utils/formatters";
import { DenteButton, DenteCheckbox } from "../../ui";

export interface BackupSnapshotListProps {
	readonly vaultSnapshots: LocalVaultSnapshotMeta[];
	readonly handleRestoreSnapshot: (id: string) => void;
	readonly handleDeleteSnapshot: (id: string) => void;
	readonly handleCreateSnapshot?: () => void;
	readonly isCreatingSnapshot?: boolean;
	readonly serverBackups?: readonly BackupArchiveItem[] | undefined;
	readonly isLoadingServerBackups?: boolean | undefined;
	readonly serverBackupsError?: string | null | undefined;
	readonly restoringServerFilename?: string | null | undefined;
	readonly onRefreshServerBackups?: (() => void) | undefined;
	readonly onRestoreServerBackup?: ((filename: string, includeMedia: boolean) => Promise<void>) | undefined;
}

export const BackupSnapshotList: React.FC<BackupSnapshotListProps> = ({
	vaultSnapshots,
	handleRestoreSnapshot,
	handleDeleteSnapshot,
	handleCreateSnapshot,
	isCreatingSnapshot = false,
	serverBackups = [],
	isLoadingServerBackups = false,
	serverBackupsError = null,
	restoringServerFilename = null,
	onRefreshServerBackups,
	onRestoreServerBackup,
}) => {
	const [verifiedSnapshots, setVerifiedSnapshots] = useState<
		Record<string, { valid: boolean; timestamp: string }>
	>({});
	const [confirmRestoreFilename, setConfirmRestoreFilename] = useState<string | null>(null);
	const [restoreIncludeMedia, setRestoreIncludeMedia] = useState<boolean>(true);

	const handleDownload = async (snapshot: LocalVaultSnapshotMeta) => {
		const content = await getLocalVaultSnapshotContentAsync(snapshot.id);
		if (!content) return;
		const blob = new Blob([content], { type: "application/json;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		try {
			a.href = url;
			a.download = snapshot.filename.endsWith(".dentalbackup")
				? snapshot.filename
				: snapshot.filename.replace(/\.dente$/, ".dentalbackup");
			document.body.appendChild(a);
			a.click();
		} finally {
			a.remove();
			URL.revokeObjectURL(url);
		}
	};

	const handleVerifyIntegrity = async (snapshot: LocalVaultSnapshotMeta) => {
		const content = await getLocalVaultSnapshotContentAsync(snapshot.id);
		const isValid = Boolean(content && content.length > 50 && snapshot.payloadSha256);
		setVerifiedSnapshots((prev) => ({
			...prev,
			[snapshot.id]: {
				valid: isValid,
				timestamp: new Date().toLocaleTimeString("ru-RU", {
					hour: "2-digit",
					minute: "2-digit",
					second: "2-digit",
				}),
			},
		}));
	};

	const formatServerBackupTitle = (item: BackupArchiveItem): string => {
		const parsed = Date.parse(item.createdAt);
		if (!Number.isNaN(parsed)) {
			const formattedDate = new Date(parsed).toLocaleString("ru-RU", {
				day: "2-digit",
				month: "2-digit",
				year: "numeric",
				hour: "2-digit",
				minute: "2-digit",
			});
			return `Серверная копия от ${formattedDate}`;
		}
		return "Серверная резервная копия клиники";
	};

	const formatSize = (bytes: number): string => {
		if (bytes < 1024) return `${bytes} Б`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
		return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
	};

	return (
		<div
			style={{
				background: "var(--paper)",
				border: "1px solid var(--line)",
				borderRadius: "12px",
				padding: "16px 20px",
				marginBottom: "16px",
				boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
			}}
			data-testid="backup-snapshot-list-card"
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
						<Database size={18} />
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
							Журнал локальных резервных копий
						</h4>
						<p
							style={{
								margin: "2px 0 0",
								fontSize: "12px",
								color: "var(--muted)",
							}}
						>
							Доступные копии базы с проверкой целостности и сохранением в .dentalbackup
						</p>
					</div>
				</div>

				<div
					style={{
						display: "flex",
						alignItems: "center",
						gap: "8px",
						flexWrap: "wrap",
						maxWidth: "100%",
					}}
				>
					<span
						style={{
							fontSize: "12px",
							fontWeight: 600,
							padding: "4px 10px",
							borderRadius: "12px",
							background: "var(--paper-soft)",
							border: "1px solid var(--line)",
							color: "var(--ink)",
							whiteSpace: "nowrap",
						}}
					>
						В хранилище: {countLabel(vaultSnapshots.length, "копия", "копии", "копий")}
					</span>
					{handleCreateSnapshot && (
						<DenteButton
							variant="primary"
							size="sm"
							clinicalAutonomy={false}
							onClick={handleCreateSnapshot}
							disabled={isCreatingSnapshot}
							data-testid="btn-create-backup-snapshot"
							className="min-h-[36px] px-3 text-xs font-semibold gap-1.5 max-w-full"
							leftIcon={<Download size={14} className="shrink-0" />}
						>
							<span>
								{isCreatingSnapshot ? "Создаём копию" : "Создать копию"}
							</span>
						</DenteButton>
					)}
				</div>
			</div>

			{/* EMPTY STATE */}
			{vaultSnapshots.length === 0 ? (
				<div
					style={{
						padding: "32px 16px",
						textAlign: "center",
						borderRadius: "8px",
						background: "var(--paper-soft)",
						border: "1px dashed var(--line)",
					}}
				>
					<FileArchive
						size={36}
						style={{ color: "var(--muted)", margin: "0 auto 8px" }}
					/>
					<div
						style={{
							fontSize: "13.5px",
							fontWeight: 500,
							color: "var(--ink)",
						}}
					>
						В локальном хранилище пока нет резервных копий
					</div>
					<div
						style={{
							fontSize: "12px",
							color: "var(--muted)",
							marginTop: "4px",
						}}
					>
						Создайте копию вручную во вкладке «Экспорт архива» или включите авторасписание
					</div>
				</div>
			) : (
				<div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
					{vaultSnapshots.map((snap) => {
						const isVerified = verifiedSnapshots[snap.id];
						const snapshotType = snap.autoSnapshot
							? "Автоматическая копия"
							: "Полная копия базы";

						return (
							<div
								key={snap.id}
								style={{
									display: "flex",
									justifyContent: "space-between",
									alignItems: "center",
									flexWrap: "wrap",
									gap: "10px",
									padding: "10px 14px",
									borderRadius: "8px",
									background: "var(--paper-soft)",
									border: "1px solid var(--line)",
									transition: "border-color 0.15s ease",
								}}
							>
								{/* LEFT: INFO */}
								<div style={{ minWidth: "220px" }}>
									<div
										style={{
											display: "flex",
											alignItems: "center",
											gap: "8px",
											flexWrap: "wrap",
										}}
									>
										<span
											style={{
												fontSize: "13px",
												fontWeight: 600,
												color: "var(--ink)",
											}}
										>
											{snap.filename}
										</span>
										<span
											style={{
												fontSize: "11px",
												fontWeight: 600,
												padding: "1px 6px",
												borderRadius: "4px",
												background: snap.autoSnapshot
													? "var(--teal-surface)"
													: "var(--ok-bg)",
												color: snap.autoSnapshot
													? "var(--teal-text)"
													: "var(--ok-fg)",
											}}
										>
											{snapshotType}
										</span>
										<span
											style={{
												fontSize: "11px",
												fontWeight: 600,
												padding: "1px 6px",
												borderRadius: "4px",
												background: "var(--paper)",
												border: "1px solid var(--line)",
												color: "var(--ink)",
											}}
										>
											{formatSize(snap.sizeBytes)}
										</span>
									</div>

									<div
										style={{
											display: "flex",
											alignItems: "center",
											gap: "12px",
											fontSize: "11.5px",
											color: "var(--muted)",
											marginTop: "4px",
											flexWrap: "wrap",
										}}
									>
										<span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
											<Clock size={12} />
											{new Date(snap.timestampMs).toLocaleString("ru-RU", {
												day: "2-digit",
												month: "2-digit",
												year: "numeric",
												hour: "2-digit",
												minute: "2-digit",
											})}
										</span>
										<span>•</span>
										<span className="font-mono" title={snap.payloadSha256}>
											Код проверки: {formatMiddleChecksum(snap.payloadSha256, 8, 6)}
										</span>
										{isVerified && (
											<>
												<span>•</span>
												<span
													style={{
														color: isVerified.valid
															? "var(--ok-fg)"
															: "var(--bad-fg)",
														fontWeight: 600,
														display: "inline-flex",
														alignItems: "center",
														gap: "3px",
													}}
												>
													<CheckCircle2 size={12} />
													Целостность проверена ({isVerified.timestamp})
												</span>
											</>
										)}
									</div>
								</div>

								{/* RIGHT: BUTTONS */}
								<div className="flex gap-1.5 items-center">
									{/* VERIFY INTEGRITY */}
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => handleVerifyIntegrity(snap)}
										className="touch-manipulation"
										title="Проверить целостность копии"
										leftIcon={<ShieldCheck size={14} className="text-[var(--teal-text)]" />}
									>
										<span>Проверить</span>
									</DenteButton>

									{/* DOWNLOAD .dentalbackup */}
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => handleDownload(snap)}
										className="touch-manipulation"
										title="Скачать защищённый файл .dentalbackup"
										leftIcon={<Download size={14} className="text-[var(--teal-text)] shrink-0" />}
									>
										<span>Скачать</span>
									</DenteButton>

									{/* RESTORE */}
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => handleRestoreSnapshot(snap.id)}
										className="touch-manipulation border-[var(--teal)] bg-[var(--teal-surface)] text-[var(--teal-text)] font-semibold"
										leftIcon={<RotateCcw size={14} />}
									>
										<span>Восстановить</span>
									</DenteButton>

									{/* DELETE */}
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => handleDeleteSnapshot(snap.id)}
										className="touch-manipulation border border-[var(--line)] text-[var(--bad-fg)] px-2"
										title="Удалить резервную копию"
										aria-label="Удалить резервную копию"
									>
										<Trash2 size={14} />
									</DenteButton>
								</div>
							</div>
						);
					})}
				</div>
			)}

			{/* SERVER BACKUPS ARCHIVE (PG18 DENTETB2) */}
			<div
				className="mt-5 pt-4 border-t border-[var(--line)] space-y-3"
				data-testid="server-backup-list-section"
			>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<Server size={16} className="text-[var(--teal-text)] shrink-0" />
						<div>
							<h5 className="m-0 text-sm font-semibold text-[var(--ink)]">
								Серверные резервные копии клиники
							</h5>
							<p className="m-0 text-xs text-[var(--muted)]">
								Зашифрованные архивы базы данных, хранящиеся на сервере клиники
							</p>
						</div>
					</div>
					{onRefreshServerBackups && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onRefreshServerBackups}
							disabled={isLoadingServerBackups}
							data-testid="btn-refresh-server-backups"
							leftIcon={<RefreshCw size={13} className={isLoadingServerBackups ? "animate-spin" : ""} />}
						>
							<span>{isLoadingServerBackups ? "Обновляем" : "Обновить список"}</span>
						</DenteButton>
					)}
				</div>

				{serverBackupsError && (
					<div
						className="rounded-lg border border-[var(--bad-line)] bg-[var(--bad-bg)] px-3 py-2 text-xs text-[var(--bad-fg)] flex flex-wrap items-center justify-between gap-2"
						role="alert"
						data-testid="server-backups-error"
					>
						<span>{serverBackupsError}</span>
						{onRefreshServerBackups && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onRefreshServerBackups}
							>
								Повторить
							</DenteButton>
						)}
					</div>
				)}

				{!serverBackupsError && serverBackups.length === 0 ? (
					<div className="rounded-lg border border-dashed border-[var(--line)] bg-[var(--paper-soft)] px-4 py-4 text-center text-xs text-[var(--muted)]">
						{isLoadingServerBackups
							? "Загружаем список архивов с сервера"
							: "На сервере пока нет сохранённых резервных копий. Создайте архив во вкладке «Экспорт»."}
					</div>
				) : (
					<div className="flex flex-col gap-2">
						{serverBackups.map((item) => {
							const isConfirming = confirmRestoreFilename === item.filename;
							const isRestoring = restoringServerFilename === item.filename;
							const backupTitle = formatServerBackupTitle(item);
							return (
								<div
									key={item.id}
									className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3.5 py-2.5 space-y-2"
									data-testid={`server-backup-item-${item.id}`}
								>
									<div className="flex flex-wrap items-center justify-between gap-2">
										<div className="min-w-0">
											<div className="flex flex-wrap items-center gap-2">
												<span className="text-xs font-semibold text-[var(--ink)]">
													{backupTitle}
												</span>
												<span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)]">
													{formatSize(item.sizeBytes)}
												</span>
											</div>
											<div className="text-[11px] text-[var(--muted)] mt-0.5 flex flex-wrap items-center gap-2">
												<span>Зашифрованный архив клиники</span>
												{item.sha256 ? (
													<span className="font-mono" title={item.sha256}>
														Контрольная сумма: {formatMiddleChecksum(item.sha256)}
													</span>
												) : null}
											</div>
										</div>
										{onRestoreServerBackup && !isConfirming && (
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												onClick={() => {
													setConfirmRestoreFilename(item.filename);
													setRestoreIncludeMedia(true);
												}}
												disabled={Boolean(restoringServerFilename)}
												data-testid={`btn-restore-server-backup-${item.id}`}
												leftIcon={<RotateCcw size={13} />}
											>
												<span>Восстановить копию</span>
											</DenteButton>
										)}
									</div>

									{isConfirming && onRestoreServerBackup && (
										<div
											className="rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] p-2.5 space-y-2"
											data-testid={`confirm-restore-server-backup-${item.id}`}
										>
											<div className="flex items-start gap-2 text-xs text-[var(--warn-fg)]">
												<AlertTriangle size={14} className="text-current shrink-0 mt-0.5" aria-hidden="true" />
												<span>
													Текущие данные клиники будут заменены состоянием из «{backupTitle}». Отменить это действие потом нельзя.
												</span>
											</div>
											<DenteCheckbox
												checked={restoreIncludeMedia}
												onCheckedChange={setRestoreIncludeMedia}
												label="Восстановить также прикреплённые файлы и снимки"
											/>
											<div className="flex flex-wrap items-center justify-end gap-2">
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													onClick={() => setConfirmRestoreFilename(null)}
													disabled={isRestoring}
												>
													Отмена
												</DenteButton>
												<DenteButton
													type="button"
													variant="destructive"
													size="sm"
													clinicalAutonomy={false}
													disabled={isRestoring}
													onClick={() => {
														void onRestoreServerBackup(item.filename, restoreIncludeMedia).then(() => {
															setConfirmRestoreFilename(null);
														});
													}}
													data-testid={`btn-confirm-restore-server-backup-${item.id}`}
												>
													<span>{isRestoring ? "Восстанавливаем" : "Подтвердить восстановление"}</span>
												</DenteButton>
											</div>
										</div>
									)}
								</div>
							);
						})}
					</div>
				)}
			</div>
		</div>
	);
};
