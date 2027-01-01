import React from "react";
import { DenteDateInput } from "../../../../ui/DenteDateInput";
import { DenteInput } from "../../../../ui/DenteInput";
import { DenteSelect } from "../../../../ui/DenteSelect";
import { RELATIONSHIP_KIND_OPTIONS } from "./familyConstants";

export interface FamilyAddMemberFieldsProps {
	readonly newFullName: string;
	readonly setNewFullName: (val: string) => void;
	readonly newRelationship: string;
	readonly setNewRelationship: (val: string) => void;
	readonly newBirthDate: string;
	readonly setNewBirthDate: (val: string) => void;
	readonly newPhone: string;
	readonly setNewPhone: (val: string) => void;
	readonly newCardNumber: string;
	readonly setNewCardNumber: (val: string) => void;
	readonly cardPlaceholder: string;
}

export const FamilyAddMemberFields: React.FC<FamilyAddMemberFieldsProps> = ({
	newFullName,
	setNewFullName,
	newRelationship,
	setNewRelationship,
	newBirthDate,
	setNewBirthDate,
	newPhone,
	setNewPhone,
	newCardNumber,
	setNewCardNumber,
	cardPlaceholder,
}) => {
	return (
		<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
			<DenteInput
				label="ФИО родственника *"
				type="text"
				value={newFullName}
				onChange={(e) => setNewFullName(e.target.value)}
				placeholder="Фамилия Имя Отчество"
				required
			/>

			<DenteSelect
				label="Степень родства *"
				value={newRelationship}
				onChange={setNewRelationship}
				options={RELATIONSHIP_KIND_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
			/>

			<DenteDateInput
				label="Дата рождения"
				mode="date"
				value={newBirthDate}
				onChange={setNewBirthDate}
			/>

			<DenteInput
				label="Телефон (для уведомлений)"
				type="tel"
				value={newPhone}
				onChange={(e) => setNewPhone(e.target.value)}
				placeholder="Международный формат E.164"
			/>

			<DenteInput
				label="Номер медицинской карты (если уже оформлена)"
				type="text"
				value={newCardNumber}
				onChange={(e) => setNewCardNumber(e.target.value)}
				placeholder={cardPlaceholder}
				containerClassName="sm:col-span-2"
			/>
		</div>
	);
};
