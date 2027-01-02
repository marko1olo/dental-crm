import React from "react";
import type { MobileShiftCockpitProps, MobileShiftConsumableItem } from "./types";
import { MobileShiftBottomBar } from "./MobileShiftBottomBar";
import { MobileShiftCashInSheet } from "./MobileShiftCashInSheet";
import { MobileShiftCashOutSheet } from "./MobileShiftCashOutSheet";
import { MobileShiftConsumablesSheet } from "./MobileShiftConsumablesSheet";

export interface ShiftActionsToolbarProps extends MobileShiftCockpitProps {
	isCashInSheetOpen: boolean;
	setIsCashInSheetOpen: (val: boolean) => void;
	isCashOutSheetOpen: boolean;
	setIsCashOutSheetOpen: (val: boolean) => void;
	isConsumablesSheetOpen?: boolean;
	setIsConsumablesSheetOpen?: (val: boolean) => void;
	cashInAmount: number;
	setCashInAmount: (val: number) => void;
	cashInReason: string;
	setCashInReason: (val: string) => void;
	isSubmittingCashIn: boolean;
	cashOutMode: "full" | "keep_float" | "z_only";
	setCashOutMode: (val: "full" | "keep_float" | "z_only") => void;
	keepFloatAmount?: number | undefined;
	setKeepFloatAmount?: ((val: number) => void) | undefined;
	isSubmittingCashOut: boolean;
	handleConfirmCashIn: () => void;
	handleConfirmCashOutAndZReport: () => void;
	consumables: MobileShiftConsumableItem[];
	handleAdjustConsumable?: (id: string, delta: number) => void;
	primaryShiftToggleVariant?: "primary" | "secondary" | undefined;
	hideShiftToggleWhenClosed?: boolean | undefined;
	hideCashOpsWhenInTabBar?: boolean | undefined;
}

export const ShiftActionsToolbar: React.FC<ShiftActionsToolbarProps> = ({
	isShiftOpen,
	onToggleShift,
	isCashInSheetOpen,
	setIsCashInSheetOpen,
	isCashOutSheetOpen,
	setIsCashOutSheetOpen,
	isConsumablesSheetOpen = false,
	setIsConsumablesSheetOpen,
	cashInAmount,
	setCashInAmount,
	cashInReason,
	setCashInReason,
	isSubmittingCashIn,
	cashOutMode,
	setCashOutMode,
	keepFloatAmount,
	setKeepFloatAmount,
	isSubmittingCashOut,
	handleConfirmCashIn,
	handleConfirmCashOutAndZReport,
	cashInDrawerRub = null,
	cardSumRub = null,
	sbpSumRub = null,
	consumables,
	handleAdjustConsumable = () => {},
	userRole,
	primaryShiftToggleVariant = "primary",
	hideShiftToggleWhenClosed = false,
	hideCashOpsWhenInTabBar = false,
}) => {
	const isDoctor = userRole === "doctor";

	return (
	<>
		<MobileShiftBottomBar
			isShiftOpen={isShiftOpen}
			onToggleShift={onToggleShift}
			onOpenCashOpsSheet={() => setIsCashInSheetOpen(true)}
			onOpenCashInSheet={() => setIsCashInSheetOpen(true)}
			onOpenCashOutSheet={() => setIsCashOutSheetOpen(true)}
			onOpenConsumablesSheet={() => setIsConsumablesSheetOpen?.(true)}
			userRole={userRole}
			primaryShiftToggleVariant={primaryShiftToggleVariant}
			hideShiftToggleWhenClosed={hideShiftToggleWhenClosed}
			hideCashOpsWhenInTabBar={hideCashOpsWhenInTabBar}
		/>

		{!isDoctor && (
			<>
				<MobileShiftCashInSheet
					isOpen={isCashInSheetOpen}
					onClose={() => {
						if (!isSubmittingCashIn) setIsCashInSheetOpen(false);
					}}
					cashInAmount={cashInAmount}
					setCashInAmount={setCashInAmount}
					cashInReason={cashInReason}
					setCashInReason={setCashInReason}
					isSubmittingCashIn={isSubmittingCashIn}
					handleConfirmCashIn={handleConfirmCashIn}
				/>

				<MobileShiftCashOutSheet
					isOpen={isCashOutSheetOpen}
					onClose={() => {
						if (!isSubmittingCashOut) setIsCashOutSheetOpen(false);
					}}
					cashInDrawerRub={cashInDrawerRub}
					cardSumRub={cardSumRub}
					sbpSumRub={sbpSumRub}
					cashOutMode={cashOutMode}
					setCashOutMode={setCashOutMode}
					keepFloatAmount={keepFloatAmount}
					setKeepFloatAmount={setKeepFloatAmount}
					isSubmittingCashOut={isSubmittingCashOut}
					handleConfirmCashOutAndZReport={handleConfirmCashOutAndZReport}
				/>
			</>
		)}

		<MobileShiftConsumablesSheet
			isOpen={isConsumablesSheetOpen}
			onClose={() => setIsConsumablesSheetOpen?.(false)}
			consumables={consumables}
			handleAdjustConsumable={handleAdjustConsumable}
		/>
	</>
	);
};
