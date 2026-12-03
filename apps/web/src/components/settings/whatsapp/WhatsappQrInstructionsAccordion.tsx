import React from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { DenteButton } from "../../ui";

export interface WhatsappQrInstructionsAccordionProps {
	openQrStep: number | null;
	onToggleQrStep: (step: number) => void;
}

export function WhatsappQrInstructionsAccordion({
	openQrStep,
	onToggleQrStep,
}: WhatsappQrInstructionsAccordionProps) {
	return (
		<div
			className="whatsapp-instructions-box"
			style={{
				display: "flex",
				flexDirection: "column",
				gap: "6px",
				border: "1px solid var(--line)",
				borderRadius: "8px",
				overflow: "hidden",
			}}
		>
			<div className="border-b border-[var(--line)]">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					className="whatsapp-instruction-header !h-auto w-full justify-between px-3.5 py-2.5 bg-[var(--paper-soft)] rounded-none"
					onClick={() => onToggleQrStep(1)}
					rightIcon={openQrStep === 1 ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
				>
					<div className="flex items-center gap-2">
						<span className="w-5 h-5 rounded-full bg-[var(--primary)] text-white text-[11px] font-bold inline-flex items-center justify-center shrink-0">
							1
						</span>
						<span>Откройте WhatsApp на рабочем смартфоне клиники</span>
					</div>
				</DenteButton>
				{openQrStep === 1 && (
					<div
						style={{
							padding: "10px 14px 12px 42px",
							background: "var(--paper)",
							fontSize: "12px",
							color: "var(--muted)",
							lineHeight: 1.5,
						}}
					>
						Убедитесь, что смартфон подключен к интернету. Запустите официальное приложение WhatsApp или WhatsApp Business.
					</div>
				)}
			</div>

			<div className="border-b border-[var(--line)]">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					className="whatsapp-instruction-header !h-auto w-full justify-between px-3.5 py-2.5 bg-[var(--paper-soft)] rounded-none"
					onClick={() => onToggleQrStep(2)}
					rightIcon={openQrStep === 2 ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
				>
					<div className="flex items-center gap-2">
						<span className="w-5 h-5 rounded-full bg-[var(--primary)] text-white text-[11px] font-bold inline-flex items-center justify-center shrink-0">
							2
						</span>
						<span>Перейдите в «Связанные устройства»</span>
					</div>
				</DenteButton>
				{openQrStep === 2 && (
					<div
						style={{
							padding: "10px 14px 12px 42px",
							background: "var(--paper)",
							fontSize: "12px",
							color: "var(--muted)",
							lineHeight: 1.5,
						}}
					>
						• На <strong>iPhone</strong>: вкладка «Настройки» в правом нижнем углу → «Связанные устройства».<br />
						• На <strong>Android</strong>: три точки ⋮ в верхнем правом углу → «Связанные устройства».
					</div>
				)}
			</div>

			<div>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					className="whatsapp-instruction-header !h-auto w-full justify-between px-3.5 py-2.5 bg-[var(--paper-soft)] rounded-none"
					onClick={() => onToggleQrStep(3)}
					rightIcon={openQrStep === 3 ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
				>
					<div className="flex items-center gap-2">
						<span className="w-5 h-5 rounded-full bg-[var(--primary)] text-white text-[11px] font-bold inline-flex items-center justify-center shrink-0">
							3
						</span>
						<span>Нажмите «Привязка устройства» и наведите камеру</span>
					</div>
				</DenteButton>
				{openQrStep === 3 && (
					<div
						style={{
							padding: "10px 14px 12px 42px",
							background: "var(--paper)",
							fontSize: "12px",
							color: "var(--muted)",
							lineHeight: 1.5,
						}}
					>
						Подтвердите Face ID / отпечаток и наведите камеру телефона на QR-код на экране. Телефон свяжется с CRM за 2 секунды.
					</div>
				)}
			</div>
		</div>
	);
}
