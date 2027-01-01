import type { DryRunRestoreResult } from "@dental/shared";
import { AlertTriangle } from "lucide-react";
import React, { useRef, useState } from "react";
import {
	type LocalVaultSnapshotMeta,
	type RestoreBackupResult,
	getLocalVaultSnapshotContentAsync,
} from "../../../services/offline/offlineBackupService";
import { WizardCompleteStage } from "./WizardCompleteStage";
import { WizardSourceSelector } from "./WizardSourceSelector";
import { WizardVerifyStage } from "./WizardVerifyStage";

export interface EmergencyRestoreWizardProps {
	readonly vaultSnapshots: LocalVaultSnapshotMeta[];
	readonly onExecuteRestore: (rawText: string, passphrase?: string) => Promise<RestoreBackupResult>;
	readonly onDryRunVerify: (rawText: string, passphrase?: string) => DryRunRestoreResult;
	readonly pendingMutationsCount: number;
	readonly onComplete: () => void;
}

export function isUsableBackupPayload(rawText: string | null | undefined): rawText is string {
	if (typeof rawText !== "string") return false;
	const trimmed = rawText.trim();
	return trimmed.length > 0 && trimmed !== "{}";
}

export async function loadEmergencyRestoreSourcePayload(input: {
	readonly uploadedRawText: string | null;
	readonly selectedSnapshotId: string | null;
	readonly loadSnapshotContent?: ((snapshotId: string) => Promise<string | null>) | undefined;
}): Promise<{ payloadText: string; fromSnapshotId: string | null }> {
	if (isUsableBackupPayload(input.uploadedRawText)) {
		return { payloadText: input.uploadedRawText, fromSnapshotId: null };
	}
	if (input.selectedSnapshotId) {
		const loader = input.loadSnapshotContent ?? getLocalVaultSnapshotContentAsync;
		const content = await loader(input.selectedSnapshotId);
		if (!isUsableBackupPayload(content)) {
			throw new Error(
				"Не удалось загрузить содержимое выбранной копии из хранилища. Выберите другую копию или загрузите файл .dentalbackup.",
			);
		}
		return { payloadText: content, fromSnapshotId: input.selectedSnapshotId };
	}
	throw new Error("Выберите копию из хранилища или загрузите файл .dentalbackup.");
}

export function resolveExecutableRestorePayload(input: {
	readonly uploadedRawText: string | null;
	readonly selectedSnapshotId: string | null;
	readonly loadedSnapshotId: string | null;
	readonly loadedSnapshotContent: string | null;
	readonly verifiedPayloadText: string | null;
}): string | null {
	if (isUsableBackupPayload(input.uploadedRawText)) {
		return input.uploadedRawText;
	}
	if (
		input.selectedSnapshotId &&
		input.loadedSnapshotId === input.selectedSnapshotId &&
		isUsableBackupPayload(input.loadedSnapshotContent)
	) {
		return input.loadedSnapshotContent;
	}
	if (isUsableBackupPayload(input.verifiedPayloadText)) {
		return input.verifiedPayloadText;
	}
	return null;
}

export const EmergencyRestoreWizard: React.FC<EmergencyRestoreWizardProps> = ({
	vaultSnapshots,
	onExecuteRestore,
	onDryRunVerify,
	pendingMutationsCount,
	onComplete,
}) => {
	const [currentStep, setCurrentStep] = useState<1 | 2 | 3 | 4>(1);
	const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(
		vaultSnapshots[0]?.id || null,
	);
	const [loadedSnapshotId, setLoadedSnapshotId] = useState<string | null>(null);
	const [loadedSnapshotContent, setLoadedSnapshotContent] = useState<string | null>(null);
	const [verifiedPayloadText, setVerifiedPayloadText] = useState<string | null>(null);
	const [uploadedRawText, setUploadedRawText] = useState<string | null>(null);
	const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
	const [passphrase, setPassphrase] = useState<string>("");
	const [dryRunResult, setDryRunResult] = useState<DryRunRestoreResult | null>(null);
	const [isVerifying, setIsVerifying] = useState<boolean>(false);
	const [isExecuting, setIsExecuting] = useState<boolean>(false);
	const [restoreResult, setRestoreResult] = useState<RestoreBackupResult | null>(null);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [autoPreBackupConfirmed, setAutoPreBackupConfirmed] = useState<boolean>(true);
	const verifySeqRef = useRef(0);
	const uploadSeqRef = useRef(0);

	const handleSelectSnapshot = (snapshotId: string | null) => {
		verifySeqRef.current += 1;
		uploadSeqRef.current += 1;
		setSelectedSnapshotId(snapshotId);
		setUploadedRawText(null);
		setUploadedFileName(null);
		setLoadedSnapshotId(null);
		setLoadedSnapshotContent(null);
		setVerifiedPayloadText(null);
		setDryRunResult(null);
		setErrorMessage(null);
	};

	const processUploadedFile = (file: File) => {
		const seq = uploadSeqRef.current + 1;
		uploadSeqRef.current = seq;
		verifySeqRef.current += 1;
		setUploadedFileName(file.name);
		setUploadedRawText(null);
		setSelectedSnapshotId(null);
		setLoadedSnapshotId(null);
		setLoadedSnapshotContent(null);
		setVerifiedPayloadText(null);
		setDryRunResult(null);
		setErrorMessage(null);
		const reader = new FileReader();
		reader.onload = (event) => {
			if (uploadSeqRef.current !== seq) return;
			const text = typeof event.target?.result === "string" ? event.target.result : "";
			if (!isUsableBackupPayload(text)) {
					setErrorMessage(
						"Выбранный файл архива пуст или повреждён. Выберите другой файл .dentalbackup.",
					);
				return;
			}
			setUploadedRawText(text);
		};
		reader.onerror = () => {
			if (uploadSeqRef.current !== seq) return;
			setErrorMessage("Не удалось прочитать выбранный файл архива. Попробуйте выбрать его снова.");
		};
		reader.readAsText(file, "UTF-8");
	};

	const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		if (!file) return;
		processUploadedFile(file);
	};

	const handleProceedToVerify = async () => {
		const seq = verifySeqRef.current + 1;
		verifySeqRef.current = seq;
		setErrorMessage(null);
		setIsVerifying(true);
		try {
			const loaded = await loadEmergencyRestoreSourcePayload({
				uploadedRawText,
				selectedSnapshotId,
			});
			if (verifySeqRef.current !== seq) return;
			if (loaded.fromSnapshotId) {
				setLoadedSnapshotId(loaded.fromSnapshotId);
				setLoadedSnapshotContent(loaded.payloadText);
			}
			setVerifiedPayloadText(loaded.payloadText);
			const result = onDryRunVerify(loaded.payloadText, passphrase || undefined);
			setDryRunResult(result);
			setCurrentStep(2);
		} catch (err: unknown) {
			if (verifySeqRef.current !== seq) return;
			setErrorMessage(err instanceof Error ? err.message : "Ошибка предварительной проверки архива");
		} finally {
			if (verifySeqRef.current === seq) {
				setIsVerifying(false);
			}
		}
	};

	const handleExecuteFinalRestore = async () => {
		setErrorMessage(null);
		const payload = resolveExecutableRestorePayload({
			uploadedRawText,
			selectedSnapshotId,
			loadedSnapshotId,
			loadedSnapshotContent,
			verifiedPayloadText,
		});
		if (!payload) {
			setErrorMessage(
				"Содержимое архива не загружено. Вернитесь на шаг выбора источника и повторите проверку.",
			);
			return;
		}
		setIsExecuting(true);
		try {
			const res = await onExecuteRestore(payload, passphrase || undefined);
			setRestoreResult(res);
			setCurrentStep(4);
		} catch (err: unknown) {
			setErrorMessage(err instanceof Error ? err.message : "Ошибка применения резервной копии");
		} finally {
			setIsExecuting(false);
		}
	};

	return (
		<div
			style={{
				background: "var(--paper, #ffffff)",
				border: "1px solid var(--line, #e2e8f0)",
				borderRadius: "12px",
				padding: "18px 22px",
				marginBottom: "16px",
				boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
			}}
			data-testid="emergency-restore-wizard"
		>
			{/* WIZARD STEPPER BAR */}
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					marginBottom: "20px",
					paddingBottom: "14px",
					borderBottom: "1px solid var(--line, #e2e8f0)",
				}}
			>
				<div>
					<h4
						style={{
							margin: 0,
							fontSize: "15px",
							fontWeight: 600,
							color: "var(--ink)",
						}}
					>
						Восстановление из архива
					</h4>
					<p
						style={{
							margin: "2px 0 0",
							fontSize: "12px",
							color: "var(--muted, #64748b)",
						}}
					>
						Восстановление базы клиники с проверкой целостности и точкой отката
					</p>
				</div>

				{/* STEP INDICATOR PILLS */}
				<div style={{ display: "flex", gap: "6px" }}>
					{[
						{ num: 1, label: "Источник" },
						{ num: 2, label: "Проверка целостности" },
						{ num: 3, label: "Защита записей" },
						{ num: 4, label: "Готово" },
					].map((s) => (
						<span
							key={s.num}
							style={{
								fontSize: "11.5px",
								fontWeight: currentStep === s.num ? 700 : 500,
								padding: "3px 8px",
								borderRadius: "12px",
								background:
									currentStep === s.num
										? "var(--teal)"
										: currentStep > s.num
											? "rgba(16, 185, 129, 0.15)"
											: "var(--paper-soft)",
								color:
									currentStep === s.num
										? "#ffffff"
										: currentStep > s.num
											? "var(--ok-fg)"
											: "var(--muted)",
							}}
						>
							{s.num}. {s.label}
						</span>
					))}
				</div>
			</div>

			{/* ERROR BANNER */}
			{errorMessage && (
				<div
					style={{
						marginBottom: "14px",
						padding: "10px 14px",
						borderRadius: "8px",
						background: "rgba(239, 68, 68, 0.1)",
						color: "var(--bad-fg)",
						fontSize: "12.5px",
						display: "flex",
						alignItems: "center",
						gap: "8px",
					}}
				>
					<AlertTriangle size={16} />
					<span>{errorMessage}</span>
				</div>
			)}

			{/* STEP 1 */}
			{currentStep === 1 && (
				<WizardSourceSelector
					vaultSnapshots={vaultSnapshots}
					selectedSnapshotId={selectedSnapshotId}
					setSelectedSnapshotId={handleSelectSnapshot}
					uploadedFileName={uploadedFileName}
					handleFileUpload={handleFileUpload}
					onFileSelected={processUploadedFile}
					passphrase={passphrase}
					setPassphrase={setPassphrase}
					onProceed={() => void handleProceedToVerify()}
					isVerifying={isVerifying}
				/>
			)}

			{/* STEP 2 OR 3 */}
			{(currentStep === 2 || currentStep === 3) && dryRunResult && (
				<WizardVerifyStage
					step={currentStep}
					dryRunResult={dryRunResult}
					pendingMutationsCount={pendingMutationsCount}
					autoPreBackupConfirmed={autoPreBackupConfirmed}
					setAutoPreBackupConfirmed={setAutoPreBackupConfirmed}
					onBack={() => setCurrentStep(currentStep === 3 ? 2 : 1)}
					onNext={() => setCurrentStep(3)}
					onExecuteRestore={() => void handleExecuteFinalRestore()}
					isExecuting={isExecuting}
				/>
			)}

			{/* STEP 4 */}
			{currentStep === 4 && restoreResult && (
				<WizardCompleteStage
					restoreResult={restoreResult}
					onComplete={onComplete}
				/>
			)}
		</div>
	);
};
