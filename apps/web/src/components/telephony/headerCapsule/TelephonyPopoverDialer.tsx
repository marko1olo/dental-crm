import React from "react";
import { Delete, PhoneCall } from "lucide-react";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";
import { DIALPAD_KEYS } from "../telephonyCatalogData";

export interface TelephonyPopoverDialerProps {
	dialNumber: string;
	onDialNumberChange: (val: string) => void;
	onStartCall: (phone: string) => void;
	dialInputRef: React.RefObject<HTMLInputElement | null>;
}

export function TelephonyPopoverDialer({
	dialNumber, onDialNumberChange, onStartCall, dialInputRef,
}: TelephonyPopoverDialerProps): React.JSX.Element {
	const handleDigit = (d: string) => {
		onDialNumberChange(dialNumber + d);
		dialInputRef.current?.focus();
	};

	const handleBackspace = () => {
		onDialNumberChange(dialNumber.slice(0, -1));
		dialInputRef.current?.focus();
	};

	const handleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		if (!dialNumber.trim()) {
			dialInputRef.current?.focus();
			showToast("Введите номер телефона для набора", "warning");
			return;
		}
		onStartCall(dialNumber.trim());
	};

	return (
		<form onSubmit={handleSubmit} className="flex flex-col gap-2">
			<div className="flex items-center gap-1.5 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
				<DenteInput
					ref={dialInputRef}
					type="tel"
					value={dialNumber}
					onChange={(e) => onDialNumberChange(e.target.value)}
					placeholder="+7 (___) ___-__-__"
					containerClassName="flex-1 min-w-0"
					className="bg-transparent border-transparent font-mono font-bold shadow-none min-h-[48px] max-md:min-h-[48px] sm:min-h-[36px]"
					aria-label="Номер телефона для набора"
				/>
				{dialNumber && (
					<DenteButton
						variant="ghost"
						size="sm"
						type="button"
						onClick={handleBackspace}
						leftIcon={<Delete size={16} />}
						className="min-h-[48px] min-w-[48px] sm:min-h-[36px] sm:min-w-[36px] px-0 rounded-lg text-[var(--ink-muted)] hover:text-[var(--danger)]"
						title="Стереть"
						aria-label="Стереть цифру"
					/>
				)}
			</div>

			<div className="grid grid-cols-3 gap-1.5">
				{DIALPAD_KEYS.map(({ digit, sub }) => (
					<DenteButton
						key={digit}
						variant="secondary"
						size="lg"
						type="button"
						onClick={() => handleDigit(digit)}
						className="min-h-[52px] h-[52px] sm:min-h-[40px] sm:h-auto rounded-xl flex-col py-1.5 group"
					>
						<span className="text-sm font-bold text-[var(--ink)] group-hover:text-[var(--primary-text)]">{digit}</span>
						{sub && <span className="text-[9px] font-mono text-[var(--ink-muted)] -mt-0.5 leading-none">{sub}</span>}
					</DenteButton>
				))}
			</div>

			<DenteButton
				variant="primary"
				size="lg"
				type="submit"
				data-testid="btn-start-outgoing-call"
				leftIcon={<PhoneCall size={15} />}
				className="primary-button min-h-[48px] sm:min-h-[40px] w-full rounded-xl text-xs font-bold shadow-md mt-0.5"
				title="Позвонить"
			>
				Вызов
			</DenteButton>
		</form>
	);
}
