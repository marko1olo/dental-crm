import React from "react";
import { Printer, QrCode, Smartphone } from "lucide-react";
import type { TreatmentPlanSignMethod } from "./types";
import { DenteSegmented } from "../../ui/DenteSegmented";

export interface SignatureMethodTabsProps {
	readonly signMethod: TreatmentPlanSignMethod;
	readonly onSelectMethod: (method: TreatmentPlanSignMethod) => void;
}

export const SignatureMethodTabs: React.FC<SignatureMethodTabsProps> = ({
	signMethod,
	onSelectMethod,
}) => {
	return (
		<div className="space-y-1.5">
			<span className="text-xs font-bold text-[var(--ink)]">
				Выберите способ утверждения согласия:
			</span>
			<DenteSegmented<TreatmentPlanSignMethod>
				size="md"
				fullWidth
				value={signMethod}
				onChange={onSelectMethod}
				ariaLabel="Способ утверждения согласия"
				options={[
					{
						value: "sms",
						label: "СМС-код (ПЭП)",
						icon: <Smartphone className="w-4 h-4" />,
						testId: "signature-method-sms",
					},
					{
						value: "qr",
						label: "QR на смартфон",
						icon: <QrCode className="w-4 h-4" />,
						testId: "signature-method-qr",
					},
					{
						value: "paper",
						label: "На бумаге (А4)",
						icon: <Printer className="w-4 h-4" />,
						testId: "signature-method-paper",
					},
				]}
			/>
		</div>
	);
};
