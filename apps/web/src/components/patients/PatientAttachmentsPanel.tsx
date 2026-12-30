import React, { useState } from "react";
import { Camera, Lock } from "lucide-react";
import { panelRetryLabel } from "../../lib/panelStateText";
import { DocumentCameraScannerModal } from "../scanner/DocumentCameraScannerModal";
import { DenteButton, DenteFileDropzone } from "../ui";
import type { AttachmentFile } from "./attachments/attachmentTypes";
import { usePatientAttachmentsLogic } from "./attachments/usePatientAttachmentsLogic";
import { PatientAttachmentsList } from "./attachments/PatientAttachmentsList";

export type PatientAttachmentsPanelProps = {
	patientId?: string | null;
	patientName?: string | null;
};

export type PatientAttachmentsPanelContentProps = {
	patientName?: string | null | undefined;
	files: AttachmentFile[];
	loading: boolean;
	uploading: boolean;
	error: string | null;
	errorStatus: number | null;
	accessDenied: boolean;
	accessDeniedMessage: string | null;
	downloadingId: string | null;
	onOpenScanner: () => void;
	onUploadFile: (file: File) => void;
	onDownload: (att: AttachmentFile) => void;
	onRetry: () => void;
};

export const PatientAttachmentsPanelContent: React.FC<PatientAttachmentsPanelContentProps> = ({
	patientName,
	files,
	loading,
	uploading,
	error,
	errorStatus,
	accessDenied,
	accessDeniedMessage,
	downloadingId,
	onOpenScanner,
	onUploadFile,
	onDownload,
	onRetry,
}) => {
	const nameHint = (patientName ?? "").trim();
	const retryLabel = !accessDenied && error ? panelRetryLabel(errorStatus) : null;
	const showEmptyOrList = !accessDenied && !(error && files.length === 0);

	return (
		<section
			className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4 md:p-6 text-[var(--ink)] shadow-sm"
			data-testid="patient-attachments-panel"
			aria-label="Вложения карточки пациента"
		>
			<div className="mb-3 flex flex-wrap items-start justify-between gap-2">
				<div>
					<h3 className="text-base font-bold text-[var(--ink)] tracking-wide">
						Файлы и документы карточки
					</h3>
					<p className="text-xs text-[var(--muted)] mt-0.5">
						Документы, договоры и согласия пациента{nameHint ? ` · ${nameHint}` : ""} (клинические снимки находятся во вкладке приёма).
					</p>
				</div>
				{!accessDenied && (
					<div className="flex items-center gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							data-testid="patient-camera-scan-button"
							onClick={onOpenScanner}
							className="gap-1.5 min-h-[44px] sm:min-h-[32px] min-w-[44px] px-3.5 text-xs font-bold rounded-xl bg-[var(--paper-soft)] hover:bg-[var(--teal-surface)] shadow-xs"
							leftIcon={<Camera className="w-4 h-4 text-[var(--teal-text)]" aria-hidden="true" />}
						>
							<span>Скан камерой</span>
						</DenteButton>
					</div>
				)}
			</div>

			{accessDenied ? (
				<div
					className="flex items-start gap-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3.5 py-3 text-xs text-[var(--muted)]"
					data-testid="patient-attachments-restricted"
					role="status"
				>
					<Lock className="w-4 h-4 shrink-0 text-[var(--muted)] mt-0.5" aria-hidden="true" />
					<p className="m-0 leading-relaxed">
						{accessDeniedMessage ??
							"Файлы этой карты закрыты для вашей роли. Чтобы получить нужный документ, обратитесь к врачу, администратору или координатору."}
					</p>
				</div>
			) : (
				<>
					<div className="mb-3">
						<DenteFileDropzone
							testId="patient-attachments-input"
							title={uploading ? "Загружаю файл…" : "Перетащите документ сюда или выберите файл"}
							description="Сканы договоров, согласий и выписок"
							selectLabel={uploading ? "Загружаю…" : "Прикрепить файл"}
							disabled={uploading || loading}
							onFilesSelected={(selected) => {
								const first = selected[0];
								if (first) onUploadFile(first);
							}}
						/>
					</div>

					{error && (
						<div
							className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-rose-600 dark:text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2"
							data-testid="patient-attachments-error"
							role="alert"
						>
							<p className="m-0 min-w-0 flex-1 leading-relaxed">{error}</p>
							{retryLabel && (
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									data-testid="patient-attachments-retry-button"
									onClick={onRetry}
									className="min-h-[44px] sm:min-h-[32px] px-3 text-xs font-bold shrink-0"
								>
									{retryLabel}
								</DenteButton>
							)}
						</div>
					)}

					{loading && files.length === 0 ? (
						<p className="text-xs text-[var(--muted)]" data-testid="patient-attachments-loading">
							Загрузка списка…
						</p>
					) : showEmptyOrList ? (
						<PatientAttachmentsList
							files={files}
							downloadingId={downloadingId}
							onDownload={onDownload}
						/>
					) : null}
				</>
			)}
		</section>
	);
};

export const PatientAttachmentsPanel: React.FC<PatientAttachmentsPanelProps> = ({
	patientId,
	patientName,
}) => {
	const pid = (patientId ?? "").trim();
	const [scannerModalOpen, setScannerModalOpen] = useState(false);

	const {
		files,
		loading,
		uploading,
		error,
		errorStatus,
		accessDenied,
		accessDeniedMessage,
		downloadingId,
		uploadFile,
		onDownload,
		reload,
	} = usePatientAttachmentsLogic(patientId);

	if (!pid) return null;

	return (
		<>
			<PatientAttachmentsPanelContent
				patientName={patientName}
				files={files}
				loading={loading}
				uploading={uploading}
				error={error}
				errorStatus={errorStatus}
				accessDenied={accessDenied}
				accessDeniedMessage={accessDeniedMessage}
				downloadingId={downloadingId}
				onOpenScanner={() => setScannerModalOpen(true)}
				onUploadFile={(file) => void uploadFile(file)}
				onDownload={(att) => void onDownload(att)}
				onRetry={() => void reload()}
			/>
			{!accessDenied && (
				<DocumentCameraScannerModal
					isOpen={scannerModalOpen}
					patientId={pid}
					patientName={patientName ?? undefined}
					onClose={() => setScannerModalOpen(false)}
					onAttachmentUploaded={() => void reload()}
				/>
			)}
		</>
	);
};

export default PatientAttachmentsPanel;
