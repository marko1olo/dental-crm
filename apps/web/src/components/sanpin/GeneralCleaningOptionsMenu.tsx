import type { GeneralCleaningLog } from "@dental/shared";
import { Download, MoreHorizontal, Printer, Sparkles } from "lucide-react";
import React, { useState } from "react";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { DenteButton, DentePopover } from "../ui/index.js";
import { exportGeneralCleaningLogsCsv, printGeneralCleaningJournal } from "./generalCleaningPrintHelpers";

export interface GeneralCleaningOptionsMenuProps {
	readonly logs: readonly GeneralCleaningLog[];
	readonly filteredLogs: readonly GeneralCleaningLog[];
	readonly isAutopilotLoading: boolean;
	readonly submitting: boolean;
	readonly onAutopilotMonth: () => void;
	readonly onQuickRecordNormCleaning: () => void;
}

export const GeneralCleaningOptionsMenu: React.FC<GeneralCleaningOptionsMenuProps> = ({
	logs,
	filteredLogs,
	isAutopilotLoading,
	submitting,
	onAutopilotMonth,
	onQuickRecordNormCleaning,
}) => {
	const appLogic = useOptionalAppLogicContext();
	const [isOpen, setIsOpen] = useState(false);

	return (
		<DentePopover
			open={isOpen}
			onOpenChange={setIsOpen}
			side="bottom"
			align="end"
			widthPx={280}
			trigger={
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					leftIcon={<MoreHorizontal strokeWidth={1.75} />}
					title="Дополнительные опции"
					aria-label="Опции журнала"
				>
					Опции
				</DenteButton>
			}
		>
			<div className="flex flex-col gap-1" role="menu">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					fullWidth
					loading={isAutopilotLoading}
					className="justify-start font-semibold text-[var(--primary)]"
					leftIcon={<Sparkles strokeWidth={1.75} />}
					onClick={() => { setIsOpen(false); onAutopilotMonth(); }}
					data-testid="nurse-cleaning-monthly-autopilot-btn"
				>
					{isAutopilotLoading ? "Формирование графика..." : "Заполнить график уборок на месяц (7 дн.)"}
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					fullWidth
					loading={submitting}
					className="justify-start"
					leftIcon={<Sparkles className="text-[var(--primary)]" strokeWidth={1.75} />}
					onClick={() => { setIsOpen(false); onQuickRecordNormCleaning(); }}
					data-testid="nurse-1click-norm-cleaning-btn"
				>
					Провести уборку (Аламинол 5%)
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					fullWidth
					className="justify-start"
					leftIcon={<Download strokeWidth={1.75} />}
					onClick={() => {
						setIsOpen(false);
						exportGeneralCleaningLogsCsv(
							[...filteredLogs],
							appLogic?.clinicTimezone ?? appLogic?.clinic?.timezone ?? appLogic?.dashboard?.clinicSettings?.profile?.timezone,
						);
					}}
				>
					Экспорт журнала в CSV
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					fullWidth
					className="justify-start"
					leftIcon={<Printer strokeWidth={1.75} />}
					onClick={() => { setIsOpen(false); printGeneralCleaningJournal([...logs], appLogic); }}
					data-testid="print-general-cleaning-journal-btn"
				>
					Печать журнала / PDF
				</DenteButton>
			</div>
		</DentePopover>
	);
};
