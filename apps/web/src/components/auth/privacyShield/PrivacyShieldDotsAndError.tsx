import React from "react";
import { useTranslation } from "../../../i18n";

interface PrivacyShieldDotsAndErrorProps {
	pin: string;
	errorText: string | null;
}

export function PrivacyShieldDotsAndError({ pin, errorText }: PrivacyShieldDotsAndErrorProps) {
	const { t } = useTranslation("auth");
	return (
		<>
			{/* 4 точки PIN-кода */}
			<div
				className="flex items-center justify-center gap-3.5 mb-4"
				aria-label={t("auth.privacyDotsAria", { entered: pin.length })}
			>
				{[0, 1, 2, 3].map((idx) => {
					const isFilled = idx < pin.length;
					return (
						<div
							key={idx}
							className={`w-3.5 h-3.5 rounded-full transition-all duration-150 ${
								isFilled
									? "bg-[var(--primary)] scale-125 shadow-sm"
									: "bg-[var(--line-strong)]"
							}`}
						/>
					);
				})}
			</div>

			{/* Сообщение об ошибке */}
			{errorText && (
				<div
					className="text-[var(--bad-fg)] bg-[var(--bad-bg)] px-3 py-1.5 rounded-lg text-xs font-semibold mb-3 leading-snug"
					role="alert"
				>
					{errorText}
				</div>
			)}
		</>
	);
}
