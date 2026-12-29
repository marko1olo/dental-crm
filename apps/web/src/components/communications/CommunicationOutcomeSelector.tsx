import type { CommunicationTaskOutcome } from "@dental/shared";
import { CheckCircle2 } from "lucide-react";
import { DenteButton, DenteSelect } from "../ui";

export const communicationTaskOutcomeLabels: Record<CommunicationTaskOutcome, string> = {
	no_answer: "Нет ответа",
	callback_requested: "Перезвонить",
	reschedule_requested: "Перенос записи",
	promised_payment: "Обещал оплату",
	document_pickup: "Заберет документы",
};

export const communicationTaskOutcomeOptions = Object.entries(communicationTaskOutcomeLabels) as [
	CommunicationTaskOutcome, string,
][];

export function CommunicationOutcomeSelector({
	taskId,
	taskTitle,
	selectedOutcome,
	setSelectedOutcome,
	onComplete,
	isTaskSaving,
	disabled,
	completionNoteDescriptionId,
	savingStatusId,
}: {
	taskId: string;
	taskTitle: string;
	selectedOutcome: CommunicationTaskOutcome | "";
	setSelectedOutcome: (outcome: CommunicationTaskOutcome | "") => void;
	onComplete: () => void;
	isTaskSaving: boolean;
	disabled: boolean;
	completionNoteDescriptionId: string;
	savingStatusId: string;
}) {
	const outcomeSelectId = `communication-task-outcome-${taskId}`;

	return (
		<div className="flex items-center gap-2 flex-wrap">
			<div className="min-w-[210px]">
				<DenteSelect
					id={outcomeSelectId}
					ariaLabel="Исход звонка или связи"
					value={selectedOutcome}
					placeholder="Выберите исход"
					options={communicationTaskOutcomeOptions.map(([outcome, label]) => ({
						value: outcome,
						label,
					}))}
					onChange={(val) => setSelectedOutcome(val as CommunicationTaskOutcome | "")}
				/>
			</div>
			<div className="hidden" aria-hidden="true">
				{communicationTaskOutcomeOptions.map(([outcome, label]) => (
					<DenteButton
						key={outcome}
						type="button"
						variant="ghost"
						size="sm"
						data-testid={`communication-outcome-${outcome}`}
						data-outcome={outcome}
						onClick={() => setSelectedOutcome(outcome as CommunicationTaskOutcome)}
						disabled={disabled}
					>
						{label}
					</DenteButton>
				))}
			</div>
			<DenteButton
				aria-label={`Завершить задачу связи: ${taskTitle}`}
				aria-busy={isTaskSaving || undefined}
				aria-describedby={isTaskSaving ? `${completionNoteDescriptionId} ${savingStatusId}` : completionNoteDescriptionId}
				variant="secondary"
				size="md"
				type="button"
				data-testid="communication-task-complete-btn"
				onClick={onComplete}
				loading={isTaskSaving}
				disabled={disabled}
				clinicalAutonomy={false}
				className="max-md:min-h-[44px]"
				leftIcon={<CheckCircle2 aria-hidden="true" className="w-4 h-4 shrink-0" />}
			>
				{isTaskSaving ? "Завершаю" : "Завершить"}
			</DenteButton>
		</div>
	);
}
