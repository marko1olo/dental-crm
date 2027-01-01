/**
 * apps/web/src/components/cashbox/studioModules/checkout/CheckoutFiscalReceiptOptions.tsx
 *
 * Dedicated Fiscalization & Receipt Print Format options for CashRegisterCheckoutSection.
 * Governed by Mandates 8e, 8n, 8am, 8ap:
 * - 0-click fiscal defaults.
 * - Honest Apple Segmented Control for delivery method (paper / electronic / none).
 * - Hardware format options (thermoprinter 58mm/80mm, A4).
 * - Visible SMS & Email electronic receipt delivery channels.
 */

import React, { useState } from "react";
import { Printer, Send, Smartphone, Mail, Ban, ChevronDown, ChevronUp } from "lucide-react";
import { useIsMobile } from "../../../../hooks/useIsMobile.js";
import { DenteButton } from "../../../ui/DenteButton.js";
import { DenteCheckbox } from "../../../ui/DenteCheckbox.js";
import { DenteSelect } from "../../../ui/DenteSelect.js";
import { RECEIPT_PRINT_FORMATS } from "../../cashRegisterCatalogData.js";

export type ReceiptDeliveryOption = "paper" | "electronic" | "none";
export type ElectronicChannel = "sms" | "email";

export interface CheckoutFiscalReceiptOptionsProps {
	readonly fiscalize: boolean;
	readonly setFiscalize: (val: boolean) => void;
	readonly printFormat: string;
	readonly setPrintFormat: (val: string) => void;
	readonly deliveryMode?: ReceiptDeliveryOption | undefined;
	readonly onDeliveryModeChange?: ((mode: ReceiptDeliveryOption) => void) | undefined;
	readonly electronicChannel?: ElectronicChannel | undefined;
	readonly onElectronicChannelChange?: ((channel: ElectronicChannel) => void) | undefined;
	readonly embedded?: boolean | undefined;
}

export const CheckoutFiscalReceiptOptions: React.FC<CheckoutFiscalReceiptOptionsProps> = ({
	fiscalize,
	setFiscalize,
	printFormat,
	setPrintFormat,
	deliveryMode: controlledMode,
	onDeliveryModeChange,
	electronicChannel: controlledChannel,
	onElectronicChannelChange,
	embedded = false,
}) => {
	const [localMode, setLocalMode] = useState<ReceiptDeliveryOption>(
		fiscalize ? "paper" : "none"
	);
	const [localChannel, setLocalChannel] = useState<ElectronicChannel>("sms");
	const [expanded, setExpanded] = useState(false);

	const isCompactScreen = useIsMobile(640);
	const mode = controlledMode ?? localMode;
	const channel = controlledChannel ?? localChannel;
	const selectedFormatLabel =
		printFormat === "58mm" || printFormat === "tape_58mm"
			? "58 мм"
			: printFormat === "a4" || printFormat === "act_a4"
				? "А4"
				: "80 мм";
	const summaryContent =
		mode === "paper"
			? isCompactScreen
				? selectedFormatLabel
				: `Печать на кассе · ${selectedFormatLabel}`
			: mode === "electronic"
				? `Электронный · ${channel === "email" ? "Email" : "SMS"}`
				: "Без печати";

	const handleModeSelect = (newMode: ReceiptDeliveryOption) => {
		setLocalMode(newMode);
		if (onDeliveryModeChange) onDeliveryModeChange(newMode);
		if (newMode === "none") {
			setFiscalize(false);
		} else {
			setFiscalize(true);
		}
	};

	const handleChannelSelect = (newChannel: ElectronicChannel) => {
		setLocalChannel(newChannel);
		if (onElectronicChannelChange) onElectronicChannelChange(newChannel);
		handleModeSelect("electronic");
	};

	return (
		<div
			className={
				embedded
					? "space-y-2 text-xs"
					: "py-2 px-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line-subtle)] space-y-2 text-xs"
			}
		>
			<div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
				<DenteCheckbox
					containerClassName="flex-1 min-w-[180px]"
					label="Напечатать кассовый чек"
					checked={fiscalize}
					onCheckedChange={(checked) => {
						setFiscalize(checked);
						if (!checked) {
							setLocalMode("none");
							if (onDeliveryModeChange) onDeliveryModeChange("none");
						} else if (mode === "none") {
							setLocalMode("paper");
							if (onDeliveryModeChange) onDeliveryModeChange("paper");
						}
					}}
				/>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					data-testid="btn-toggle-receipt-options"
					onClick={() => setExpanded((prev) => !prev)}
					rightIcon={
						expanded ? (
							<ChevronUp className="w-3.5 h-3.5 shrink-0" />
						) : (
							<ChevronDown className="w-3.5 h-3.5 shrink-0" />
						)
					}
					className="text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] whitespace-nowrap shrink-0 max-[769px]:min-h-[44px] max-[769px]:h-11 px-2.5"
				>
					{summaryContent}
				</DenteButton>
			</div>

			{expanded && (
				<div className="space-y-2 pt-2 border-t border-[var(--line-subtle)] min-w-0">
					{mode === "paper" && (
						<div className="flex items-center justify-between gap-2 min-w-0">
							<span className="text-[var(--ink-muted)] shrink-0">Печать на кассе:</span>
							<div className="flex-1 sm:w-52 sm:flex-none min-w-0">
								<DenteSelect
									ariaLabel="Формат печати на кассе"
									value={printFormat}
									onChange={(val) => setPrintFormat(val)}
									options={RECEIPT_PRINT_FORMATS.map((f) => ({
										value: f.id,
										label: f.label,
									}))}
								/>
							</div>
						</div>
					)}

					<div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
						<div className="flex flex-wrap items-center gap-1.5 min-w-0">
							<span className="text-[var(--ink-muted)] font-medium shrink-0">Выдача:</span>
							<div
								className="p-0.5 bg-[var(--paper)] rounded-lg border border-[var(--line)] inline-flex flex-wrap gap-0.5 max-w-full"
								role="group"
								aria-label="Способ выдачи чека"
							>
								<DenteButton
									variant="ghost"
									size="sm"
									data-testid="btn-delivery-paper"
									onClick={() => handleModeSelect("paper")}
									leftIcon={<Printer className="w-3.5 h-3.5 shrink-0" />}
									className={`px-2.5 max-[769px]:min-h-[44px] max-[769px]:h-11 min-[769px]:min-h-[30px] min-[769px]:h-7 font-medium ${
										mode === "paper"
											? "bg-[var(--paper-soft)] text-[var(--ink)] shadow-xs border-[var(--line-subtle)]"
											: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
									}`}
								>
									Бумажный
								</DenteButton>

								<DenteButton
									variant="ghost"
									size="sm"
									data-testid="btn-delivery-electronic"
									onClick={() => handleModeSelect("electronic")}
									leftIcon={<Send className="w-3.5 h-3.5 shrink-0" />}
									className={`px-2.5 max-[769px]:min-h-[44px] max-[769px]:h-11 min-[769px]:min-h-[30px] min-[769px]:h-7 font-medium ${
										mode === "electronic"
											? "bg-[var(--paper-soft)] text-[var(--ink)] shadow-xs border-[var(--line-subtle)]"
											: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
									}`}
								>
									Электронный
								</DenteButton>

								<DenteButton
									variant="ghost"
									size="sm"
									data-testid="btn-delivery-none"
									onClick={() => handleModeSelect("none")}
									leftIcon={<Ban className="w-3.5 h-3.5 shrink-0" />}
									className={`px-2.5 max-[769px]:min-h-[44px] max-[769px]:h-11 min-[769px]:min-h-[30px] min-[769px]:h-7 font-medium ${
										mode === "none"
											? "bg-[var(--paper-soft)] text-[var(--ink)] shadow-xs border-[var(--line-subtle)]"
											: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
									}`}
								>
									Не печатать
								</DenteButton>
							</div>
						</div>

						{mode === "electronic" && (
							<div className="flex flex-wrap items-center gap-1.5 min-w-0">
								<span className="text-[var(--ink-muted)] shrink-0">Канал:</span>
								<div className="p-0.5 bg-[var(--paper)] rounded-lg border border-[var(--line)] inline-flex gap-0.5">
									<DenteButton
										variant="ghost"
										size="sm"
										data-testid="btn-delivery-sms"
										onClick={() => handleChannelSelect("sms")}
										leftIcon={<Smartphone className="w-3 h-3 shrink-0" />}
										className={`h-7 min-h-[28px] max-[769px]:h-11 max-[769px]:min-h-[44px] px-2.5 rounded-md text-xs font-medium ${
											channel === "sms"
												? "bg-[var(--paper-soft)] text-[var(--ink)] shadow-xs border-[var(--line-subtle)]"
												: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
										}`}
										title="Отправить чек по SMS"
									>
										SMS
									</DenteButton>
									<DenteButton
										variant="ghost"
										size="sm"
										data-testid="btn-delivery-email"
										onClick={() => handleChannelSelect("email")}
										leftIcon={<Mail className="w-3 h-3 shrink-0" />}
										className={`h-7 min-h-[28px] max-[769px]:h-11 max-[769px]:min-h-[44px] px-2.5 rounded-md text-xs font-medium ${
											channel === "email"
												? "bg-[var(--paper-soft)] text-[var(--ink)] shadow-xs border-[var(--line-subtle)]"
												: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
										}`}
										title="Отправить чек на Email"
									>
										Email
									</DenteButton>
								</div>
							</div>
						)}
					</div>
				</div>
			)}
		</div>
	);
};
