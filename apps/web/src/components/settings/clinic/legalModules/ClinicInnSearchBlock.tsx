import React from "react";
import { Search } from "lucide-react";
import { DenteButton, DenteInput } from "../../../ui";
import type { ClinicProfileDraft, UpdateClinicProfileDraftFn } from "./clinicLegalTypes";

interface ClinicInnSearchBlockProps {
	clinicProfileDraft: ClinicProfileDraft;
	updateClinicProfileDraft: UpdateClinicProfileDraftFn;
	lookupClinicPublicProfile: () => Promise<void> | void;
	isClinicPublicLookupLoading?: boolean;
}

export const ClinicInnSearchBlock: React.FC<ClinicInnSearchBlockProps> = ({
	clinicProfileDraft,
	updateClinicProfileDraft,
	lookupClinicPublicProfile,
	isClinicPublicLookupLoading,
}) => {
	return (
		<div className="space-y-4">
			<div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-2">
				<DenteInput
					type="text"
					inputMode="numeric"
					aria-label="Поиск реквизитов по ИНН клиники"
					value={clinicProfileDraft.inn || ""}
					onChange={(e) =>
						updateClinicProfileDraft("inn", e.target.value.replace(/[^\d]/g, "").slice(0, 12))
					}
					onKeyDown={(e) => {
						if (e.key === "Enter") {
							e.preventDefault();
							void lookupClinicPublicProfile();
						}
					}}
					onClear={clinicProfileDraft.inn ? () => updateClinicProfileDraft("inn", "") : undefined}
					leftIcon={<Search className="w-4 h-4 shrink-0" aria-hidden="true" />}
					placeholder="ИНН (10–12 цифр)"
					containerClassName="flex-1"
					data-testid="input-quick-search-inn"
				/>
				<DenteButton
					variant="secondary"
					size="md"
					className="shrink-0"
					type="button"
					onClick={() => void lookupClinicPublicProfile()}
					disabled={isClinicPublicLookupLoading || !clinicProfileDraft.inn}
					data-testid="btn-lookup-clinic-profile"
					leftIcon={<Search aria-hidden="true" size={14} />}
				>
					<span>{isClinicPublicLookupLoading ? "Ищем в ЕГРЮЛ" : "Найти в ЕГРЮЛ"}</span>
				</DenteButton>
			</div>

			<div className="clinic-profile-form-grid settings-essential-block">
				<DenteInput
					label="Название клиники (для пациентов)"
					data-testid="input-clinic-name"
					value={typeof clinicProfileDraft.clinicName === "string" ? clinicProfileDraft.clinicName : ""}
					onChange={(e) => updateClinicProfileDraft("clinicName", e.target.value)}
				/>
				<DenteInput
					label="Контактный телефон регистратуры"
					data-testid="input-clinic-phone"
					value={typeof clinicProfileDraft.phone === "string" ? clinicProfileDraft.phone : ""}
					onChange={(e) => updateClinicProfileDraft("phone", e.target.value)}
				/>
				<div className="form-span-2">
					<DenteInput
						label="Фактический адрес клиники"
						data-testid="input-clinic-address"
						value={typeof clinicProfileDraft.address === "string" ? clinicProfileDraft.address : ""}
						onChange={(e) => updateClinicProfileDraft("address", e.target.value)}
					/>
				</div>
			</div>
		</div>
	);
};
