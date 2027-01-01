import type React from "react";
import { getSamplePhoneForCountry, useClinicLocale } from "../../../i18n";
import { DenteButton, DenteInput } from "../../ui";

interface CredentialsFormProps {
	mode: "phone" | "pin" | "password";
	draftValue: string;
	onChangeDraft: (val: string) => void;
	onSubmit: (e: React.FormEvent) => void;
	onCancel: () => void;
	loading: boolean;
	fullName?: string;
}

export const StaffMemberCredentialsForm: React.FC<CredentialsFormProps> = ({
	mode,
	draftValue,
	onChangeDraft,
	onSubmit,
	onCancel,
	loading,
	fullName = "",
}) => {
	const { countryCode } = useClinicLocale();
	if (mode === "phone") {
		return (
			<form onSubmit={onSubmit} className="flex flex-wrap gap-2">
				<DenteInput
					type="tel"
					inputMode="tel"
					maxLength={80}
					placeholder={getSamplePhoneForCountry(countryCode)}
					aria-label={`Телефон сотрудника ${fullName}`}
					value={draftValue}
					onChange={(e) => onChangeDraft(e.target.value)}
					containerClassName="min-w-[7rem] flex-1"
					className="h-8 text-xs"
				/>
				<DenteButton
					type="submit"
					variant="primary"
					size="sm"
					clinicalAutonomy={false}
					disabled={loading}
				>
					Сохранить номер
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onCancel}
				>
					Отмена
				</DenteButton>
			</form>
		);
	}

	return (
		<form onSubmit={onSubmit} className="flex flex-wrap gap-2">
			<DenteInput
				type="password"
				maxLength={mode === "pin" ? 4 : 50}
				placeholder={mode === "pin" ? "PIN" : "Пароль"}
				value={draftValue}
				onChange={(e) => onChangeDraft(e.target.value)}
				containerClassName={mode === "pin" ? "w-20" : "min-w-[7rem] flex-1"}
				className={`${mode === "pin" ? "text-center" : ""} h-8 text-xs`}
			/>
			<DenteButton
				type="submit"
				variant="primary"
				size="sm"
				clinicalAutonomy={false}
				disabled={loading}
			>
				{mode === "pin" ? "Сохранить PIN" : "Сохранить пароль"}
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onCancel}
			>
				Отмена
			</DenteButton>
		</form>
	);
};
