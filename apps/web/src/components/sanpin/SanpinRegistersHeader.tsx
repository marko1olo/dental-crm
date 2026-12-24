import React from "react";
import { CheckCircle2, ChevronDown, MoreVertical, Printer } from "lucide-react";
import { useIsMobile } from "../../hooks/useIsMobile";
import { DenteButton, DentePopover } from "../ui/index.js";
import { CopilotContextActionButton } from "../copilot/CopilotContextActionButton";
import {
	printConsolidatedBinderAction,
	type FetchSanpinContext,
	type SanpinRegisterSummary,
} from "./sanpinConsolidatedExportHelpers";
import { SanpinHeaderTitleKpi } from "./header/SanpinHeaderTitleKpi";
import { SanpinHeaderOptionsMenu } from "./header/SanpinHeaderOptionsMenu";

export interface SanpinRegistersHeaderProps {
	readonly summary: SanpinRegisterSummary | null;
	readonly showExpandedKpi: boolean;
	readonly onToggleExpandedKpi: () => void;
	readonly autofillPeriod: "day" | "week" | "month";
	readonly setAutofillPeriod: (period: "day" | "week" | "month") => void;
	readonly autoFilling: boolean;
	readonly onAutofillByPeriod: (period: "day" | "week" | "month") => void;
	readonly exportContext: FetchSanpinContext;
	readonly isExportMenuOpen: boolean;
	readonly setIsExportMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
	readonly onRefreshSummary: () => void;
	readonly onAutofillShift: () => void;
	readonly onOpenRetroactiveBatchModal: () => void;
	readonly onOpenKraftModal: () => void;
	readonly onOpenAutoclaveJournalModal?: () => void;
	readonly onOpenAutoclaveLogModal?: () => void;
	readonly onOpenSterilizationLogModal?: () => void;
	readonly onOpenSterilizationJournalModal?: () => void;
}

export const SanpinRegistersHeader: React.FC<SanpinRegistersHeaderProps> = ({
	summary, showExpandedKpi, onToggleExpandedKpi, autofillPeriod, setAutofillPeriod,
	autoFilling, onAutofillByPeriod, exportContext, isExportMenuOpen, setIsExportMenuOpen,
	onRefreshSummary, onAutofillShift, onOpenRetroactiveBatchModal, onOpenKraftModal,
	onOpenAutoclaveJournalModal, onOpenAutoclaveLogModal, onOpenSterilizationLogModal, onOpenSterilizationJournalModal,
}) => {
	const isMobile = useIsMobile(768);
	const handleOpenLogModal = onOpenSterilizationJournalModal || onOpenAutoclaveJournalModal || onOpenAutoclaveLogModal || onOpenSterilizationLogModal || (() => {});

	return (
		<div className="sanpin-header">
			<SanpinHeaderTitleKpi summary={summary} onToggleExpandedKpi={onToggleExpandedKpi} />

			<div className="sanpin-header-actions">
				<CopilotContextActionButton
					variant="secondary"
					size="md"
					label="Проверить журнал"
					shortLabel="Ассистент"
					iconOnlyOnMobile
					title="Спросить ассистента по заполненности журнала стерилизации и уборок"
					prompt={`Проверь заполненность журнала стерилизации и уборок за сегодня (период: ${autofillPeriod}) и подскажи пропуски.`}
					sourceView="inventory"
					focusedEntity={{
						kind: "sanpin",
						id: autofillPeriod,
						label: "Журнал стерилизации и уборок",
						summary: summary
							? `Период: ${autofillPeriod}, статус сводки загружен`
							: `Период: ${autofillPeriod}`,
					}}
					data-testid="btn-sanpin-ask-copilot"
				/>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					loading={autoFilling}
					onClick={onAutofillShift}
					className="sanpin-btn-shift-autofill sanpin-desktop-only-btn hidden sm:inline-flex"
					leftIcon={<CheckCircle2 className="text-[var(--primary)]" strokeWidth={1.75} />}
					data-testid="sanpin-shift-close-primary-btn"
					data-action="shift-close"
					title="Зафиксировать смену стерилизации (автоклавы 134°C, азопирам 100% норма, пакетное списание расходников)"
				>
					{autoFilling ? "Фиксация..." : "Зафиксировать смену"}
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => printConsolidatedBinderAction(exportContext)}
					className="sanpin-btn-export-cta sanpin-desktop-only-btn"
					leftIcon={<Printer strokeWidth={1.75} />}
					data-testid="sanpin-print-journal-btn"
					data-action="print-journal"
					title="Печать сводного журнала контроля автоклавирования"
				>
					Печать журнала
				</DenteButton>

				<DentePopover
					open={isExportMenuOpen}
					onOpenChange={setIsExportMenuOpen}
					side="bottom"
					align="end"
					widthPx={280}
					trigger={
						isMobile ? (
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								className="sanpin-btn-options w-11 min-w-[44px] h-11 min-h-[44px] px-0"
								leftIcon={<MoreVertical strokeWidth={1.75} />}
								aria-label="Действия"
								title="Действия"
								aria-expanded={isExportMenuOpen}
								data-testid="sanpin-options-dropdown-btn"
							/>
						) : (
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								className="sanpin-btn-options"
								leftIcon={<MoreVertical strokeWidth={1.75} />}
								rightIcon={
									<ChevronDown
										className={`sanpin-chevron-icon ${isExportMenuOpen ? "sanpin-chevron-icon--open" : ""}`}
										strokeWidth={1.75}
									/>
								}
								aria-expanded={isExportMenuOpen}
								data-testid="sanpin-options-dropdown-btn"
							>
								<span>Опции</span>
							</DenteButton>
						)
					}
				>
					<SanpinHeaderOptionsMenu
						onClose={() => setIsExportMenuOpen(false)}
						autofillPeriod={autofillPeriod} setAutofillPeriod={setAutofillPeriod}
						onAutofillByPeriod={onAutofillByPeriod} autoFilling={autoFilling}
						onRefreshSummary={onRefreshSummary} onAutofillShift={onAutofillShift}
						onOpenRetroactiveBatchModal={onOpenRetroactiveBatchModal}
						onOpenKraftModal={onOpenKraftModal}
						onOpenAutoclaveJournalModal={handleOpenLogModal}
						onOpenAutoclaveLogModal={handleOpenLogModal}
						onOpenSterilizationLogModal={handleOpenLogModal}
						onOpenSterilizationJournalModal={handleOpenLogModal}
						exportContext={exportContext}
					/>
				</DentePopover>
			</div>
		</div>
	);
};

export default SanpinRegistersHeader;
