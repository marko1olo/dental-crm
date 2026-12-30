import React from "react";
import { CheckCircle2, ChevronDown, MoreVertical } from "lucide-react";
import { useIsMobile } from "../../hooks/useIsMobile";
import { DenteButton, DentePopover } from "../ui/index.js";
import { CopilotContextActionButton } from "../copilot/CopilotContextActionButton";
import type { FetchSanpinContext, SanpinRegisterSummary } from "./sanpinConsolidatedExportHelpers";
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
	readonly onOpenAutoclaveJournalModal?: () => void;
	readonly onOpenAutoclaveLogModal?: () => void;
	readonly onOpenSterilizationLogModal?: () => void;
	readonly onOpenSterilizationJournalModal?: () => void;
}

export const SanpinRegistersHeader: React.FC<SanpinRegistersHeaderProps> = ({
	summary, showExpandedKpi, onToggleExpandedKpi, autofillPeriod, setAutofillPeriod,
	autoFilling, onAutofillByPeriod, exportContext, isExportMenuOpen, setIsExportMenuOpen,
	onRefreshSummary, onAutofillShift, onOpenRetroactiveBatchModal,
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
					size="sm"
					label="Проверить журнал"
					shortLabel="Ассистент"
					iconOnlyOnMobile
					title="Спросить ассистента о заполненности журнала стерилизации"
					prompt={`Проверь заполненность журнала стерилизации за сегодня (период: ${autofillPeriod}) и подскажи пропуски.`}
					sourceView="inventory"
					focusedEntity={{
						kind: "sanpin",
						id: autofillPeriod,
						label: "Журнал стерилизации",
						summary: summary
							? `Период: ${autofillPeriod}, сводка загружена`
							: `Период: ${autofillPeriod}`,
					}}
					data-testid="btn-sanpin-ask-copilot"
				/>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					loading={autoFilling}
					onClick={onAutofillShift}
					className="sanpin-btn-shift-autofill sanpin-desktop-only-btn hidden sm:inline-flex"
					leftIcon={<CheckCircle2 className="text-[var(--primary-text)]" strokeWidth={1.75} />}
					data-testid="sanpin-shift-close-primary-btn"
					data-action="shift-close"
					title="Закрыть смену стерилизации"
				>
					{autoFilling ? "Закрываем" : "Закрыть смену"}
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
								className="sanpin-btn-options min-h-[44px] h-11 w-11 min-w-[44px] p-0"
								leftIcon={<MoreVertical strokeWidth={1.75} />}
								aria-label="Ещё действия"
								title="Ещё действия"
								aria-expanded={isExportMenuOpen}
								data-testid="sanpin-options-dropdown-btn"
							/>
						) : (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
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
								<span>Ещё</span>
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
