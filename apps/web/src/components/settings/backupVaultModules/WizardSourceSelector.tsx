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
				<DenteButton
					type="button"
					variant="primary"
					onClick={onProceed}
					className="touch-manipulation"
					rightIcon={<ArrowRight size={15} />}
				>
					<span>Далее: Сверка SHA-256</span>
				</DenteButton>
			</div>
		</div>
	);
};
