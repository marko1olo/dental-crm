import type { DryRunRestoreResult } from "@dental/shared";
import {
	ArrowLeft,
	ArrowRight,
	ShieldCheck,
	UploadCloud,
} from "lucide-react";
import type React from "react";
import { DenteButton, DenteCheckbox } from "../../ui";

export interface WizardVerifyStageProps {
	readonly step: 2 | 3;
	readonly dryRunResult: DryRunRestoreResult;
	readonly pendingMutationsCount: number;
	readonly autoPreBackupConfirmed: boolean;
	readonly setAutoPreBackupConfirmed: (v: boolean) => void;
	readonly onBack: () => void;
	readonly onNext: () => void;
	readonly onExecuteRestore: () => void;
	readonly isExecuting: boolean;
}

export const WizardVerifyStage: React.FC<WizardVerifyStageProps> = ({
	step,
	dryRunResult,
	pendingMutationsCount,
	autoPreBackupConfirmed,
	setAutoPreBackupConfirmed,
	onBack,
	onNext,
	onExecuteRestore,
	isExecuting,
}) => {
	if (step === 2) {
		return (
			<div>
				<div style={{ marginBottom: "14px" }}>
					<label
						style={{
							display: "block",
							fontSize: "13px",
							fontWeight: 600,
							color: "var(--ink)",
							marginBottom: "8px",
						}}
					>
						Шаг 2. Проверка целостности архива и данных
					</label>

					<div
						style={{
							padding: "12px",
							borderRadius: "8px",
							background: "var(--paper-soft)",
							border: "1px solid var(--line)",
							fontSize: "12.5px",
							lineHeight: "1.6",
						}}
					>
						<div>
							Контрольная сумма SHA-256:{" "}
							<strong
								style={{
									color: dryRunResult.checksumVerified ? "var(--ok-fg)" : "var(--bad-fg)",
								}}
							>
								{dryRunResult.checksumVerified ? "Совпадает" : "Не совпадает — файл повреждён или изменён"}
							</strong>
						</div>
						<div>
							Записей в копии: <strong>{dryRunResult.totalRecordsCount}</strong>
						</div>
						<div>
							Записей об изменениях:{" "}
							<strong>{dryRunResult.previewStats.mutations}</strong>
						</div>
						<div>
							Черновиков приёма: <strong>{dryRunResult.previewStats.drafts}</strong>
						</div>
						<div>
							Сохранённых копий карточек:{" "}
							<strong>{dryRunResult.previewStats.clinicalCache}</strong>
						</div>
					</div>
				</div>

				<div style={{ display: "flex", justifyContent: "space-between" }}>
					<DenteButton
						type="button"
						variant="secondary"
						onClick={onBack}
						leftIcon={<ArrowLeft size={14} />}
					>
						<span>Назад</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="primary"
						onClick={onNext}
						rightIcon={<ArrowRight size={15} />}
					>
						<span>К защите текущих записей</span>
					</DenteButton>
				</div>
			</div>
		);
	}

	// STEP 3: TRANSACTION GUARD
	return (
		<div>
			<div style={{ marginBottom: "16px" }}>
				<label
					style={{
						display: "block",
						fontSize: "13px",
						fontWeight: 600,
						color: "var(--ink)",
						marginBottom: "8px",
					}}
				>
					Шаг 3. Защита свежих записей от перезаписи
				</label>

				<div
					style={{
						padding: "12px 14px",
						borderRadius: "8px",
						background: "var(--teal-surface)",
						border: "1px solid var(--teal-border)",
						marginBottom: "12px",
					}}
				>
					<div
						style={{
							display: "flex",
							alignItems: "center",
							gap: "8px",
							fontSize: "13px",
							fontWeight: 600,
							color: "var(--ink)",
						}}
					>
						<ShieldCheck size={16} color="var(--teal-text)" />
						<span>Неотправленных операций в очереди: {pendingMutationsCount}</span>
					</div>
					<div style={{ fontSize: "12px", color: "var(--muted)", marginTop: "4px" }}>
						Перед восстановлением мы сохраним текущую базу. Если в архиве нет недавних
						визитов, они останутся в точке отката и не пропадут.
					</div>
				</div>

				<DenteCheckbox
					checked={autoPreBackupConfirmed}
					onCheckedChange={setAutoPreBackupConfirmed}
					label="Сохранить точку отката перед восстановлением"
				/>
			</div>

			<div style={{ display: "flex", justifyContent: "space-between" }}>
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onBack}
					disabled={isExecuting}
					leftIcon={<ArrowLeft size={14} />}
				>
					<span>Назад</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="primary"
					clinicalAutonomy={false}
					onClick={onExecuteRestore}
					disabled={isExecuting}
					data-testid="confirm-execute-restore-btn"
					leftIcon={<UploadCloud size={16} />}
				>
					<span>{isExecuting ? "Восстанавливаем" : "Восстановить из архива"}</span>
				</DenteButton>
			</div>
		</div>
	);
};
