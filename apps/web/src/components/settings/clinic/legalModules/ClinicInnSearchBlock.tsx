import React from "react";
import { Search, X } from "lucide-react";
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
			<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
				<div className="dente-search-wrap flex-1">
					<Search className="dente-search-icon" size={14} aria-hidden="true" />
					<DenteInput
						type="search"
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
						placeholder="Быстрый поиск реквизитов по ИНН клиники (10 или 12 цифр)..."
						className="dente-search-input"
						data-testid="input-quick-search-inn"
					/>
					{clinicProfileDraft.inn && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => updateClinicProfileDraft("inn", "")}
							className="dente-search-clear px-1.5"
							aria-label="Очистить ИНН"
						>
							<X size={13} />
						</DenteButton>
					)}
				</div>
				<DenteButton
					variant="secondary"
					size="sm"
					className="shrink-0"
					type="button"
					onClick={() => void lookupClinicPublicProfile()}
					disabled={isClinicPublicLookupLoading || !clinicProfileDraft.inn}
					data-testid="btn-lookup-clinic-profile"
					leftIcon={<Search aria-hidden="true" size={14} />}
				>
					<span>{isClinicPublicLookupLoading ? "Ищу в ЕГРЮЛ..." : "Найти в ЕГРЮЛ"}</span>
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
