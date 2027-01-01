import React from "react";
import { RUSSIAN_TIMEZONES, type ClinicPublicLookupResponse } from "@dental/shared";
import { Building2, Check, Search, Stethoscope, Users } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteSelect,
	DenteStatusBanner,
} from "../../../components/ui";
import { CLINIC_PROFILE_ARCHETYPES } from "../../../lib/clinicProfileCatalog";
import { getSamplePhoneForCountry, useClinicLocale } from "../../../i18n";
import type { LaunchScaleMode, WizardProfileDraft } from "./onboardingV2Types";
import {
	LAUNCH_SPECIALTY_OPTIONS,
	type ClinicSpecialtyFilter,
} from "./wizardAiPreviewParser";

export interface ClinicLaunchStep1ProfileProps {
	readonly scaleMode: LaunchScaleMode;
	readonly onChangeScaleMode: (mode: LaunchScaleMode) => void;
	readonly profile: WizardProfileDraft;
	readonly onChangeProfile: (patch: Partial<WizardProfileDraft>) => void;
	readonly selectedSpecialties: readonly ClinicSpecialtyFilter[];
	readonly onToggleSpecialty: (specialty: ClinicSpecialtyFilter) => void;
	readonly onLookupByInn: () => void;
	readonly isLookupLoading: boolean;
	readonly lookupError: string | null;
	readonly lookupResponse: ClinicPublicLookupResponse | null;
	readonly onApplyLookupSuggestion: (fields: Record<string, unknown>) => void;
}

const SCALE_CARDS: ReadonlyArray<{
	readonly id: LaunchScaleMode;
	readonly title: string;
	readonly badge: string;
	readonly description: string;
	readonly icon: "solo" | "small" | "clinic";
}> = [
	{
		id: "solo_doctor",
		title: CLINIC_PROFILE_ARCHETYPES.solo_doctor.title,
		badge: "1–2 кресла",
		description: CLINIC_PROFILE_ARCHETYPES.solo_doctor.modeDescription,
		icon: "solo",
	},
	{
		id: "small_clinic",
		title: CLINIC_PROFILE_ARCHETYPES.standard_clinic.title,
		badge: "2–4 кресла",
		description: CLINIC_PROFILE_ARCHETYPES.standard_clinic.modeDescription,
		icon: "small",
	},
	{
		id: "clinic",
		title: CLINIC_PROFILE_ARCHETYPES.network_center.title,
		badge: "Филиалы",
		description: CLINIC_PROFILE_ARCHETYPES.network_center.modeDescription,
		icon: "clinic",
	},
];

function renderScaleIcon(kind: "solo" | "small" | "clinic"): React.ReactNode {
	if (kind === "solo") return <Stethoscope className="w-4 h-4 shrink-0" />;
	if (kind === "small") return <Users className="w-4 h-4 shrink-0" />;
	return <Building2 className="w-4 h-4 shrink-0" />;
}

export const ClinicLaunchStep1Profile: React.FC<ClinicLaunchStep1ProfileProps> = ({
	scaleMode,
	onChangeScaleMode,
	profile,
	onChangeProfile,
	selectedSpecialties,
	onToggleSpecialty,
	onLookupByInn,
	isLookupLoading,
	lookupError,
	lookupResponse,
	onApplyLookupSuggestion,
}) => {
	const { countryCode } = useClinicLocale();
	const timezoneOptions = RUSSIAN_TIMEZONES.map((tz) => ({
		value: tz.value,
		label: `${tz.label} (${tz.offsetLabel})`,
	}));
	const phonePlaceholder = getSamplePhoneForCountry(countryCode);

	const suggestions = lookupResponse?.suggestions ?? [];

	return (
		<div className="space-y-4 min-w-0" data-testid="clinic-launch-step-1">
			<div className="space-y-2">
				<div className="text-xs font-medium text-[var(--ink-2)]">
					Масштаб практики
				</div>
				<div
					className="grid grid-cols-1 md:grid-cols-3 gap-2.5"
					role="radiogroup"
					aria-label="Масштаб практики"
				>
					{SCALE_CARDS.map((card) => {
						const active = scaleMode === card.id;
						return (
							<DenteButton
								key={card.id}
								type="button"
								variant="secondary"
								role="radio"
								aria-checked={active}
								multiline={true}
								data-testid={`launch-scale-${card.id}`}
								onClick={() => onChangeScaleMode(card.id)}
								className={[
									"h-auto min-h-[44px] w-full text-left rounded-xl p-3 flex-col items-start justify-start gap-1.5 min-w-0",
									active
										? "border-[var(--primary)] bg-[var(--teal-surface)]/45 text-[var(--ink)]"
										: "bg-[var(--paper)] text-[var(--ink)]",
								].join(" ")}
							>
								<span className="flex items-center justify-between gap-2 w-full">
									<span className="inline-flex items-center gap-1.5 text-sm font-semibold">
										{renderScaleIcon(card.icon)}
										<span>{card.title}</span>
									</span>
									<DenteBadge tone={active ? "accent" : "neutral"}>{card.badge}</DenteBadge>
								</span>
								<span className="block mt-1.5 text-xs font-normal text-[var(--ink-muted)] leading-relaxed">
									{card.description}
								</span>
							</DenteButton>
						);
					})}
				</div>
			</div>

			<DenteCard
				padding="md"
				title="Название и реквизиты"
				subtitle="ИНН необязателен — если указать, система подберёт название, адрес и часовой пояс"
			>
				<div className="space-y-3">
					<div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
						<DenteInput
							label="ИНН (по желанию)"
							placeholder="10 или 12 цифр, например 6316000001"
							value={profile.inn}
							onChange={(e) => onChangeProfile({ inn: e.target.value })}
							onClear={profile.inn ? () => onChangeProfile({ inn: "" }) : undefined}
							inputMode="numeric"
							data-testid="clinic-launch-inn-input"
						/>
						<DenteButton
							variant="secondary"
							size="md"
							onClick={onLookupByInn}
							loading={isLookupLoading}
							leftIcon={<Search className="w-4 h-4 shrink-0" />}
							className="shrink-0 max-md:w-full"
							data-testid="clinic-launch-inn-lookup-btn"
						>
							Найти по ИНН
						</DenteButton>
					</div>

					<DenteStatusBanner
						tone="warning"
						message={lookupError}
						actionLabel={lookupError ? "Повторить" : undefined}
						onAction={lookupError ? onLookupByInn : undefined}
					/>

					{suggestions.length > 0 ? (
						<div
							className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2"
							data-testid="clinic-launch-inn-suggestions"
						>
							<div className="text-xs font-medium text-[var(--ink-2)]">
								Найденные данные ({lookupResponse?.providerStatus || "ФНС / ЕГРЮЛ"})
							</div>
							{suggestions.slice(0, 2).map((item, idx) => (
								<div
									key={`${item.source}-${idx}`}
									className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2.5"
								>
									<div className="min-w-0 text-xs space-y-0.5">
										<div className="font-semibold text-[var(--ink)] break-words">
											{String(item.fields.clinicName || item.fields.legalName || item.source)}
										</div>
										<div className="text-[var(--ink-muted)] break-words">
											{[
												item.fields.inn ? `ИНН ${String(item.fields.inn)}` : null,
												item.fields.kpp ? `КПП ${String(item.fields.kpp)}` : null,
												item.fields.address ? String(item.fields.address) : null,
											]
												.filter(Boolean)
												.join(" · ")}
										</div>
									</div>
									<DenteButton
										variant="secondary"
										size="sm"
										onClick={() => onApplyLookupSuggestion(item.fields)}
										data-testid={`clinic-launch-apply-inn-${idx}`}
									>
										Подставить
									</DenteButton>
								</div>
							))}
						</div>
					) : null}

					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<DenteInput
							label="Название клиники или кабинета"
							placeholder={
								scaleMode === "solo_doctor"
									? "Например: Стоматологический кабинет"
									: "Например: Стоматологическая клиника"
							}
							value={profile.name}
							onChange={(e) => onChangeProfile({ name: e.target.value })}
							data-testid="clinic-launch-name-input"
						/>
						<DenteInput
							label="Телефон для записи"
							placeholder={phonePlaceholder}
							type="tel"
							value={profile.phone}
							onChange={(e) => onChangeProfile({ phone: e.target.value })}
							data-testid="clinic-launch-phone-input"
						/>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<DenteSelect
							label="Часовой пояс"
							options={timezoneOptions}
							value={profile.timezone}
							onChange={(value) => onChangeProfile({ timezone: value })}
							testId="clinic-launch-timezone-select"
						/>
						<DenteInput
							label="Адрес (по желанию)"
							placeholder="Город, улица, дом"
							value={profile.address}
							onChange={(e) => onChangeProfile({ address: e.target.value })}
							data-testid="clinic-launch-address-input"
						/>
					</div>
				</div>
			</DenteCard>

			<div className="space-y-2">
				<div className="text-xs font-medium text-[var(--ink-2)]">
					Направления приёма (подберём стартовый прейскурант)
				</div>
				<div className="flex flex-wrap gap-2">
					{LAUNCH_SPECIALTY_OPTIONS.map((spec) => {
						const active = selectedSpecialties.includes(spec.id);
						return (
							<DenteButton
								key={spec.id}
								variant="secondary"
								size="sm"
								onClick={() => onToggleSpecialty(spec.id)}
								leftIcon={active ? <Check className="w-3.5 h-3.5 text-[var(--primary-text)]" /> : undefined}
								className={active ? "border-[var(--primary)] bg-[var(--teal-surface)]/45" : ""}
								aria-pressed={active}
								data-testid={`clinic-launch-spec-${spec.id}`}
							>
								{spec.label}
							</DenteButton>
						);
					})}
				</div>
			</div>
		</div>
	);
};
