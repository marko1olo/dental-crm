import {
	MAX_SAFE_RUB_ABS,
	formatKopecksToRublesDisplay,
	rublesToKopecks,
} from "@dental/shared";

export type CashFlowMode = "cash_in" | "cash_out" | "transfer";

export interface CashBoxSummary {
	readonly id: string;
	readonly name: string;
	readonly type: string;
	readonly balanceRub: number;
}

export interface CashFlowModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialMode?: CashFlowMode | undefined;
	readonly cashInDrawerRub?: number | undefined;
	readonly onCashIn?:
		| ((
				amountRub: number,
				basis: string,
				typeAlias?: string,
		  ) => void | Promise<void>)
		| undefined;
	readonly onCashOut?:
		| ((
				amountRub: number,
				basis: string,
				recipientFio?: string,
				typeAlias?: string,
		  ) => void | Promise<void>)
		| undefined;
	readonly onTransferComplete?: (() => void | Promise<void>) | undefined;
}

export function formatMoneyRu(value: number): string {
	if (
		!Number.isFinite(value) ||
		Object.is(value, -0) ||
		Math.abs(value) > MAX_SAFE_RUB_ABS
	) {
		return formatKopecksToRublesDisplay(0);
	}
	return formatKopecksToRublesDisplay(rublesToKopecks(value));
}
