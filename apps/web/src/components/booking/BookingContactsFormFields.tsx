import { findCountryCompliancePack } from "@dental/shared/intl";
import { MessageSquare, Phone, User } from "lucide-react";
import type React from "react";
import { getSamplePhoneForCountry } from "../../i18n/phoneSample";
import { DenteInput, DenteTextarea } from "../ui";

export interface BookingContactsFormFieldsProps {
	readonly countryCode?: string | null | undefined;
	readonly patientName: string;
	readonly onNameChange: (val: string) => void;
	readonly patientPhone: string;
	readonly onPhoneChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
	readonly patientComment: string;
	readonly onCommentChange: (val: string) => void;
	readonly clearSubmitError: () => void;
}

export const BookingContactsFormFields: React.FC<BookingContactsFormFieldsProps> = ({
	countryCode,
	patientName,
	onNameChange,
	patientPhone,
	onPhoneChange,
	patientComment,
	onCommentChange,
	clearSubmitError,
}) => {
	const phonePack = countryCode ? findCountryCompliancePack(countryCode) : null;
	const phonePlaceholder = getSamplePhoneForCountry(phonePack?.countryCode ?? "RU");
	return (
		<div className="dbw-form-grid">
			<div className="dbw-form-group">
				<label htmlFor="patient-name-input" className="dbw-label">
					<User size={16} /> Ваше имя *
				</label>
				<DenteInput
					id="patient-name-input"
					data-testid="patient-name-input"
					type="text"
					placeholder="Иван Петров"
					value={patientName}
					onChange={(e) => {
						onNameChange(e.target.value);
						clearSubmitError();
					}}
					className="dbw-input min-h-[44px]"
					containerClassName="min-w-0"
					required
				/>
			</div>

			<div className="dbw-form-group">
				<label htmlFor="patient-phone-input" className="dbw-label">
					<Phone size={16} /> Номер мобильного телефона *
				</label>
				<DenteInput
					id="patient-phone-input"
					data-testid="patient-phone-input"
					type="tel"
					placeholder={phonePlaceholder}
					value={patientPhone}
					onChange={onPhoneChange}
					className="dbw-input font-mono min-h-[44px]"
					containerClassName="min-w-0"
					required
				/>
			</div>

			<div className="dbw-form-group">
				<label htmlFor="patient-comment-input" className="dbw-label">
					<MessageSquare size={16} /> Пожелания / Что вас беспокоит?
				</label>
				<DenteTextarea
					id="patient-comment-input"
					placeholder="Опишите цель визита (например: консультация, острая боль)"
					value={patientComment}
					onChange={(e) => onCommentChange(e.target.value)}
					rows={2}
					className="dbw-textarea"
					containerClassName="min-w-0"
				/>
			</div>
		</div>
	);
};
