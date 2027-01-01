import { ArrowRight } from "lucide-react";
import type React from "react";
import type { LocalVaultSnapshotMeta } from "../../../services/offline/offlineBackupService";
import { DenteButton, DenteFileDropzone, DenteInput, DenteSelect } from "../../ui";

export interface WizardSourceSelectorProps {
	readonly vaultSnapshots: LocalVaultSnapshotMeta[];
	readonly selectedSnapshotId: string | null;
	readonly setSelectedSnapshotId: (id: string | null) => void;
	readonly uploadedFileName: string | null;
	readonly handleFileUpload?: ((e: React.ChangeEvent<HTMLInputElement>) => void) | undefined;
	readonly onFileSelected?: ((file: File) => void) | undefined;
	readonly passphrase: string;
	readonly setPassphrase: (pass: string) => void;
	readonly onProceed: () => void;
	readonly isVerifying?: boolean | undefined;
}

export const WizardSourceSelector: React.FC<WizardSourceSelectorProps> = ({
	vaultSnapshots,
	selectedSnapshotId,
	setSelectedSnapshotId,
	uploadedFileName,
	onFileSelected,
	passphrase,
	setPassphrase,
	onProceed,
	isVerifying = false,
}) => {
	return (
		<div>
			<div style={{ marginBottom: "14px" }} className="space-y-3">
				<div className="text-[13px] font-semibold text-[var(--ink)]">
					Шаг 1: Выберите источник резервной копии
				</div>

				{/* LOCAL SNAPSHOTS */}
				{vaultSnapshots.length > 0 && (
					<DenteSelect
						label="Локальная копия из защищённого хранилища"
						value={selectedSnapshotId || ""}
						onChange={(val) => setSelectedSnapshotId(val)}
						options={vaultSnapshots.map((snap) => ({
							value: snap.id,
							label: `${snap.filename} (${new Date(snap.timestampMs).toLocaleDateString("ru-RU")}, ${(snap.sizeBytes / 1024).toFixed(1)} КБ)`,
						}))}
					/>
				)}

				{/* EXTERNAL FILE UPLOAD */}
				<DenteFileDropzone
					accept=".dentalbackup,.dente,application/json"
					title={
						uploadedFileName
							? `Загружен внешний файл: ${uploadedFileName}`
							: "Или загрузите внешний файл .dentalbackup"
					}
					description="Поддерживаются файлы .dentalbackup и прежний формат .dente"
					selectLabel="Выбрать файл с диска"
					onFilesSelected={(files) => {
						const first = files[0];
						if (first && onFileSelected) {
							onFileSelected(first);
						}
					}}
				/>

				{/* PASSPHRASE */}
				<div className="max-w-[360px]">
					<DenteInput
						type="password"
						label="Пароль расшифровки архива (если архив был защищен)"
						value={passphrase}
						onChange={(e) => setPassphrase(e.target.value)}
						placeholder="Ключ клиники или персональный пароль"
					/>
				</div>
			</div>

			{/* ACTIONS */}
			<div style={{ display: "flex", justifyContent: "flex-end" }}>
				<div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
					<span className="text-xs text-[var(--muted)]">
						Выбрано: {uploadedFileName ?? (selectedSnapshotId ? "копия из хранилища" : "ничего")}
					</span>
				</div>
				<DenteButton
					type="button"
					variant="primary"
					loading={isVerifying}
					onClick={onProceed}
					className="touch-manipulation"
					rightIcon={<ArrowRight size={15} />}
				>
					<span>Далее: проверка целостности</span>
				</DenteButton>
			</div>
		</div>
	);
};
