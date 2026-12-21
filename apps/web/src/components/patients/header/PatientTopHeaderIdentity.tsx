import React from "react";
import { Copy, ShieldAlert } from "lucide-react";
import { formatPhoneNumber } from "../../../utils/inputSanitation";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { copyToClinicClipboard } from "../../ui/CopyableValue";

export interface PatientTopHeaderIdentityProps {
	readonly fullName: string;
	readonly initials: string;
	readonly birthDateStr: string;
	readonly phone: string;
	readonly cardNumber: string;
	readonly allergyText?: string | null;
	readonly isActiveVisit?: boolean;
}

export function PatientTopHeaderIdentity({
	fullName,
	initials,
	birthDateStr,
	phone,
	cardNumber,
	allergyText,
	isActiveVisit,
}: PatientTopHeaderIdentityProps) {
	const formattedPhone = phone ? formatPhoneNumber(phone) : "";

	const handleCopyPhone = async () => {
		const ok = await copyToClinicClipboard(formattedPhone || phone);
		showToast(
			ok
				? "Телефон скопирован в буфер"
				: "Не удалось скопировать телефон — выделите и скопируйте вручную",
			ok ? "success" : "warning",
		);
	};

	return (
		<div className="flex items-center gap-3.5 min-w-0 w-full">
			<div
				className="w-10 h-10 rounded-xl bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--line)] font-bold text-sm flex items-center justify-center shrink-0"
				title={fullName}
			>
				{initials}
			</div>

			<div className="min-w-0 flex-1 flex flex-col gap-0.5">
				<div className="flex items-center gap-2 flex-wrap min-w-0">
					<h2
						className="text-[17px] font-bold text-[var(--ink)] leading-tight tracking-tight break-words whitespace-normal max-w-full"
						title={fullName}
					>
						{fullName}
					</h2>
					{isActiveVisit && (
						<span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0">
							<span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
							В клинике
						</span>
					)}
					{allergyText ? (
						<span
							className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-semibold inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
							title={`Аллергический статус: ${allergyText}`}
						>
							<ShieldAlert size={12} className="shrink-0" />
							<span>{allergyText}</span>
						</span>
					) : null}
				</div>

				<div className="flex items-center gap-2 text-xs text-[var(--muted)] flex-wrap min-w-0">
					{birthDateStr && <span>{birthDateStr}</span>}
					{cardNumber && (
						<>
							<span className="opacity-40">•</span>
							<span className="font-mono font-semibold">{cardNumber}</span>
						</>
					)}
					{formattedPhone && (
						<>
							<span className="opacity-40">•</span>
							<span className="inline-flex items-center gap-1 font-mono font-semibold text-[var(--ink)]">
								<span>{formattedPhone}</span>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={handleCopyPhone}
									className="w-7 h-7 min-w-0 min-h-0 p-0 text-[var(--muted)] hover:text-[var(--primary)] shrink-0"
									title="Скопировать телефон"
									aria-label="Скопировать телефон"
									leftIcon={<Copy className="w-3.5 h-3.5 shrink-0 text-current" aria-hidden="true" />}
								/>
							</span>
						</>
					)}
				</div>
			</div>
		</div>
	);
}
