/**
 * CashFlowModal.tsx — Модальное окно кассовых операций (Внесение наличных в кассу / Инкассация / Выемка).
 * Полностью декомпозирован согласно Мандату 8b (<= 120 строк).
 */

import React from "react";
import { ResponsiveModalSurface } from "../ui";
import {
	CashFlowCatalogPresets,
	CashFlowFormInputs,
	CashFlowModalFooter,
	type CashFlowModalProps,
	CashFlowModeTabs,
	useCashFlowLogic,
} from "./cashFlowModalModules";

export type { CashFlowModalProps };

export const CashFlowModal: React.FC<CashFlowModalProps> = (props) => {
	const { isOpen, onClose, cashInDrawerRub = 0 } = props;
	const {
		cashFlowMode,
		setCashFlowMode,
		selectedTypeAlias,
		setSelectedTypeAlias,
		cashFlowAmount,
		setCashFlowAmount,
		cashFlowBasis,
		setCashFlowBasis,
		cashFlowPerson,
		setCashFlowPerson,
		cashBoxes,
		fromCashBoxId,
		setFromCashBoxId,
		toCashBoxId,
		setToCashBoxId,
		isProcessing,
		handleSelectReceiptPreset,
		handleSelectExpensePreset,
		handleSubmit,
	} = useCashFlowLogic(props);

	if (!isOpen) return null;

	const modalTitle =
		cashFlowMode === "transfer"
			? "Межкассовый перевод средств"
			: cashFlowMode === "cash_in"
				? "Внесение наличных в кассу"
				: "Инкассация и выемка из кассы";

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={modalTitle}
			subtitle="Кассовый ордер и операции клиники"
			size="lg"
			testId="cash-flow-modal"
			footer={
				<CashFlowModalFooter
					cashFlowMode={cashFlowMode}
					isProcessing={isProcessing}
					onClose={onClose}
					onSubmit={handleSubmit}
				/>
			}
		>
			<div className="space-y-4">
				<CashFlowModeTabs
					cashFlowMode={cashFlowMode}
					onSelectMode={(mode) => {
						setCashFlowMode(mode);
						if (mode === "transfer") {
							setCashFlowBasis("Межкассовое перемещение средств");
						} else {
							setSelectedTypeAlias(
								mode === "cash_in" ? "cash_deposit" : "collection",
							);
							setCashFlowBasis(
								mode === "cash_in"
									? "Внесение разменной монеты"
									: "Инкассация выручки в банк",
							);
						}
					}}
				/>

				<CashFlowCatalogPresets
					cashFlowMode={cashFlowMode}
					selectedTypeAlias={selectedTypeAlias}
					onSelectReceiptPreset={handleSelectReceiptPreset}
					onSelectExpensePreset={handleSelectExpensePreset}
				/>

				<CashFlowFormInputs
					cashFlowMode={cashFlowMode}
					cashFlowAmount={cashFlowAmount}
					setCashFlowAmount={setCashFlowAmount}
					cashInDrawerRub={cashInDrawerRub}
					cashFlowBasis={cashFlowBasis}
					setCashFlowBasis={setCashFlowBasis}
					cashFlowPerson={cashFlowPerson}
					setCashFlowPerson={setCashFlowPerson}
					cashBoxes={cashBoxes}
					fromCashBoxId={fromCashBoxId}
					setFromCashBoxId={setFromCashBoxId}
					toCashBoxId={toCashBoxId}
					setToCashBoxId={setToCashBoxId}
				/>
			</div>
		</ResponsiveModalSurface>
	);
};
