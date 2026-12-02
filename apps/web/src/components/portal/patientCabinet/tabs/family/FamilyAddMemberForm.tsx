import React from "react";
import { DenteButton } from "../../../../ui/DenteButton";
import { FamilyAddMemberFields } from "./FamilyAddMemberFields";

export interface FamilyAddMemberFormProps {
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
	readonly newAllowSpend: boolean;
	readonly setNewAllowSpend: (val: boolean) => void;
	readonly newAllowBooking: boolean;
	readonly setNewAllowBooking: (val: boolean) => void;
	readonly cardPlaceholder: string;
	readonly onSubmit: (e: React.FormEvent) => void;
	readonly onCancel: () => void;
}

export const FamilyAddMemberForm: React.FC<FamilyAddMemberFormProps> = ({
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
	newAllowSpend,
	setNewAllowSpend,
	newAllowBooking,
	setNewAllowBooking,
	cardPlaceholder,
	onSubmit,
	onCancel,
}) => {
	return (
		<form
			onSubmit={onSubmit}
			data-testid="form-add-family-member"
			style={{
				background: "var(--paper)",
				border: "1px solid var(--primary)",
				borderRadius: "10px",
				padding: "16px",
				display: "flex",
				flexDirection: "column",
				gap: "12px",
			}}
		>
			<strong style={{ fontSize: "0.9375rem", color: "var(--ink)" }}>
				Новый член семьи
			</strong>

			<FamilyAddMemberFields
				newFullName={newFullName}
				setNewFullName={setNewFullName}
				newRelationship={newRelationship}
				setNewRelationship={setNewRelationship}
				newBirthDate={newBirthDate}
				setNewBirthDate={setNewBirthDate}
				newPhone={newPhone}
				setNewPhone={setNewPhone}
				newCardNumber={newCardNumber}
				setNewCardNumber={setNewCardNumber}
				cardPlaceholder={cardPlaceholder}
			/>

			<div style={{ display: "flex", flexWrap: "wrap", gap: "16px", marginTop: "4px" }}>
				<label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "0.8125rem", cursor: "pointer", minHeight: "36px" }}>
					<input type="checkbox" checked={newAllowSpend} onChange={(e) => setNewAllowSpend(e.target.checked)} />
					<span>Разрешить списание с общего баланса</span>
				</label>
				<label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "0.8125rem", cursor: "pointer", minHeight: "36px" }}>
					<input type="checkbox" checked={newAllowBooking} onChange={(e) => setNewAllowBooking(e.target.checked)} />
					<span>Разрешить онлайн-запись</span>
				</label>
			</div>

			<div className="flex justify-end gap-2 mt-1.5">
				<DenteButton variant="secondary" size="md" onClick={onCancel}>
					Отмена
				</DenteButton>
				<DenteButton type="submit" variant="primary" size="md">
					Добавить в семью
				</DenteButton>
			</div>
		</form>
	);
};
