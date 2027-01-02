/**
 * DENTE Dental CRM — OdontogramQuickBar (Consolidated Ergonomic Toolbar SSOT)
 *
 * Mandate 8b / 8zi Sweet Spot: ~200-300 lines.
 * Single console <= 40px height with 2 functional islands:
 * - Island 1 (Left): View Mode Radios (Анатомическая / ГОСТ / Детская) + Dentition Switcher (Взрослый / Детский / Сменный)
 * - Island 2 (Right): Single Primary CTA «✓ Санирован» (var(--primary), 1-click Mandate 8e) + QuickActions & MoreMenu Dropdowns
 */

import { rublesToKopecks, type OdontogramViewMode } from "@dental/shared";
import { Calculator, ShieldCheck } from "lucide-react";
import React from "react";
import { DenteButton, DenteMoney, DenteSelect } from "../ui";
import { ArchViewOptionsPopover } from "./ArchViewOptionsPopover";
import { OdontogramToolbarMoreMenu } from "./OdontogramToolbarMoreMenu";
import type { OdontogramToolbarProps } from "./odontogramToolbarTypes";
import { ODONTOGRAM_VIEW_MODES } from "./OdontogramViewTypes";
import { OdontogramToolbarQuickActions } from "./OdontogramToolbarQuickActions";
import "./OdontogramToolbar.css";

export interface OdontogramQuickBarProps extends OdontogramToolbarProps {
	readonly hideModeSwitcher?: boolean | undefined;
}

export const OdontogramQuickBar: React.FC<OdontogramQuickBarProps> = React.memo(
	(props) => {
		if (props.hideModeSwitcher) {
			return null;
		}

		const currentDentition =
			props.dentitionMode ?? (props.pediatricMode ? "pediatric" : "adult");

		return (
			<div
				className="odontogram-toolbar select-none"
				role="toolbar"
				aria-label="Панель управления зубной формулой"
			>
				{/* Mobile Strip 1 (<=768px): compact Mode + Dentition selects + View Options popover */}
				<div className="odontogram-toolbar__mobile-row">
					<DenteSelect
						value={props.activeMode}
						onChange={(val) => props.handleModeSwitch(val as OdontogramViewMode)}
						ariaLabel="Режим отображения зубной формулы"
						testId="mobile-odontogram-mode-select"
						className="flex-1 min-w-0"
						options={ODONTOGRAM_VIEW_MODES.map((opt) => ({
							value: opt.mode,
							label: opt.compactLabel || opt.shortLabel,
						}))}
					/>
					{props.onDentitionModeChange && (
						<DenteSelect
							value={currentDentition}
							onChange={(val) =>
								props.onDentitionModeChange?.(val as "adult" | "pediatric" | "mixed")
							}
							ariaLabel="Тип прикуса"
							testId="mobile-odontogram-dentition-select"
							className="flex-1 min-w-0"
							options={[
								{ value: "adult", label: "Взрослый" },
								{ value: "pediatric", label: "Детский" },
								{ value: "mixed", label: "Сменный" },
							]}
						/>
					)}
					{props.activeMode !== "compact_clinical" && (
						<ArchViewOptionsPopover
							testId="mobile-btn-arch-view-options"
							triggerClassName="max-md:h-11 max-md:min-h-[44px] max-md:px-2.5 max-md:rounded-xl"
						/>
					)}
				</div>

				{/* Island 1: Desktop View Modes & Dentition */}
				<div className="odontogram-toolbar__island odontogram-toolbar__island--left">
					<div className="odontogram-toolbar__segmented">
						{ODONTOGRAM_VIEW_MODES.map((option) => {
							const isActive = props.activeMode === option.mode;
							return (
								<DenteButton
									key={option.mode}
									type="button"
									variant="ghost"
									size="sm"
									aria-pressed={isActive}
									title={option.tooltip}
									data-testid={`odontogram-mode-btn-${option.mode}`}
									onClick={() => props.handleModeSwitch(option.mode)}
									leftIcon={<span className="max-[1399px]:hidden inline-flex items-center shrink-0">{option.icon}</span>}
									className={`odontogram-toolbar__segment-btn h-7 min-h-[28px] max-md:!h-11 max-md:!min-h-[44px] px-2 max-[1399px]:px-1.5 max-md:px-2 text-xs max-md:text-xs ${isActive ? "odontogram-toolbar__segment-btn--active" : ""}`}
								>
									<span>{option.compactLabel || option.shortLabel}</span>
								</DenteButton>
							);
						})}
					</div>

					{props.onDentitionModeChange && (
						<div className="odontogram-toolbar__segmented">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => props.onDentitionModeChange?.("adult")}
								className={`odontogram-toolbar__segment-btn h-7 min-h-[28px] max-md:!h-11 max-md:!min-h-[44px] px-2 max-md:px-2 text-xs max-md:text-xs ${currentDentition === "adult" ? "odontogram-toolbar__segment-btn--teal-active" : ""}`}
								title="Постоянный прикус взрослых (11–48, 32 зуба)"
								data-testid="toolbar-dentition-adult"
								aria-pressed={currentDentition === "adult"}
							>
								<span>Взрослый</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => props.onDentitionModeChange?.("pediatric")}
								className={`odontogram-toolbar__segment-btn h-7 min-h-[28px] max-md:!h-11 max-md:!min-h-[44px] px-2 max-md:px-2 text-xs max-md:text-xs ${currentDentition === "pediatric" ? "odontogram-toolbar__segment-btn--teal-active" : ""}`}
								title="Детский молочный прикус (51–85, 20 зубов)"
								data-testid="toolbar-dentition-pediatric"
								aria-pressed={currentDentition === "pediatric"}
							>
								<span>Детский</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => props.onDentitionModeChange?.("mixed")}
								className={`odontogram-toolbar__segment-btn h-7 min-h-[28px] max-md:!h-11 max-md:!min-h-[44px] px-2 max-md:px-2 text-xs max-md:text-xs ${currentDentition === "mixed" ? "odontogram-toolbar__segment-btn--teal-active" : ""}`}
								title="Сменный прикус"
								data-testid="toolbar-dentition-mixed"
								aria-pressed={currentDentition === "mixed"}
							>
								<span>Сменный</span>
							</DenteButton>
						</div>
					)}
				</div>

				{/* Island 2: 1-Click Sanitation + QuickActions Dropdown + MoreMenu */}
				<div className="odontogram-toolbar__island odontogram-toolbar__island--right">
					{/* Mandate 8e: Calm Secondary Norm action inside toolbar (modal footer holds the single Primary CTA) */}
					{props.onQuickStateChange && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={props.handleMarkIntactDentition}
							className="odontogram-toolbar__btn h-7 min-h-[28px] max-md:!h-11 max-md:!min-h-[44px] px-2.5 max-[1399px]:px-2 max-md:px-3 text-xs whitespace-nowrap"
							leftIcon={<ShieldCheck className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
							title="Физиологическая норма: вся зубная формула отмечается интактной"
							data-testid="mark-intact-dentition-btn"
						>
							Норма
						</DenteButton>
					)}

					{/* Live Invoice / Estimate toggle */}
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => props.setIsLiveInvoiceOpen((prev) => !prev)}
						className={`odontogram-tools-trigger-btn h-7 min-h-[28px] max-md:!h-11 max-md:!min-h-[44px] px-2.5 max-[1399px]:px-2 max-md:px-2.5 text-xs [&>span.truncate]:inline-flex [&>span.truncate]:items-center [&>span.truncate]:gap-1.5 ${
							props.isLiveInvoiceOpen
								? "odontogram-tools-trigger-btn--active"
								: ""
						}`}
						leftIcon={<Calculator className="w-3.5 h-3.5 shrink-0 text-current" aria-hidden="true" />}
						title="Смета приёма и расчёт услуг"
						data-testid="toolbar-live-invoice-btn"
						aria-pressed={props.isLiveInvoiceOpen}
					>
						<span className="font-bold">Смета</span>
						{props.liveGrossTotalRub !== undefined && props.liveGrossTotalRub > 0 && (
							<DenteMoney
								kopecks={rublesToKopecks(props.liveGrossTotalRub)}
								size="xs"
								className="hidden sm:inline-flex px-1.5 py-0.5 rounded-full bg-[var(--teal-surface)] text-[var(--primary-text)]"
							/>
						)}
					</DenteButton>

					{/* Quick Actions Dropdown */}
					<OdontogramToolbarQuickActions
						isPediatricEffective={props.isPediatricEffective}
						pediatricMode={props.pediatricMode}
						activeStampTool={props.activeStampTool}
						selectedTeeth={props.selectedTeeth}
						onQuickStateChange={props.onQuickStateChange}
						handleMarkIntactDentition={props.handleMarkIntactDentition}
						handleMarkWisdomTeethMissing={props.handleMarkWisdomTeethMissing}
						handleMarkFrontalHygiene={props.handleMarkFrontalHygiene}
						handleBatchSelectGroup={props.handleBatchSelectGroup}
						onInvertSelection={props.onInvertSelection}
						onClearSelection={props.onClearSelection}
						setActiveJawModalTarget={props.setActiveJawModalTarget}
						ADULT_Q1={props.ADULT_Q1}
						ADULT_Q2={props.ADULT_Q2}
						ADULT_Q3={props.ADULT_Q3}
						ADULT_Q4={props.ADULT_Q4}
						ADULT_FRONT={props.ADULT_FRONT}
						PEDIATRIC_Q5={props.PEDIATRIC_Q5}
						PEDIATRIC_Q6={props.PEDIATRIC_Q6}
						PEDIATRIC_Q7={props.PEDIATRIC_Q7}
						PEDIATRIC_Q8={props.PEDIATRIC_Q8}
						PEDIATRIC_FRONT={props.PEDIATRIC_FRONT}
					/>

					<OdontogramToolbarMoreMenu {...props} />
				</div>
			</div>
		);
	},
);
OdontogramQuickBar.displayName = "OdontogramQuickBar";
