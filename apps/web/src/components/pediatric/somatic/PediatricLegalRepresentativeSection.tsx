import React from "react";
import { UserCheck } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { DenteCheckbox } from "../../ui/DenteCheckbox";
import { DenteInput } from "../../ui/DenteInput";
import type { LegalRepresentativeData, LegalRepresentativeRole } from "./pediatricSomaticTypes";

interface PediatricLegalRepresentativeSectionProps {
	readonly representative: LegalRepresentativeData;
	readonly setRepresentative: React.Dispatch<React.SetStateAction<LegalRepresentativeData>>;
	readonly patientAge?: number | null | undefined;
}

const ROLES: readonly LegalRepresentativeRole[] = ["Мать", "Отец", "Опекун", "Родитель"];

export const PediatricLegalRepresentativeSection: React.FC<PediatricLegalRepresentativeSectionProps> = ({
	representative,
	setRepresentative,
	patientAge,
}) => {
	const isMinor15Plus = patientAge !== null && patientAge !== undefined && patientAge >= 15;

	return (
		<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 space-y-2.5">
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-1.5">
					<UserCheck className="h-4 w-4 text-[var(--primary-text)] shrink-0" />
					<span className="text-xs font-semibold text-[var(--ink)]">
						Родитель / Законный представитель:
					</span>
				</div>
				<span className="text-[11px] font-medium text-[var(--primary-text)] bg-[var(--teal-soft)] px-2 py-0.5 rounded-md border border-[var(--teal-border)]">
					Родитель на приёме (норма)
				</span>
			</div>

			<div className="text-[11px] text-[var(--ink-muted)] font-medium">
				<span>Законный представитель ребёнка</span>
				<span className="ml-1 opacity-75">(родитель / опекун)</span>
			</div>

			<div className="flex flex-wrap gap-1" data-testid="pediatric-rep-role-chips">
				{ROLES.map((r) => {
					const isSelected = representative.role === r;
					const label = r === "Мать" ? "Мама" : r === "Отец" ? "Папа" : r;
					return (
						<DenteButton
							key={r}
							variant="secondary"
							size="sm"
							onClick={() => setRepresentative((prev) => ({ ...prev, role: r }))}
							className={`${
								isSelected
									? "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)] font-semibold ring-1 ring-[var(--teal-ring)]"
									: "bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)]"
							}`}
							data-testid={`chip-rep-role-${r.toLowerCase()}`}
						>
							{label}
						</DenteButton>
					);
				})}
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
				<DenteInput
					type="text"
					value={representative.fullName}
					onChange={(e) => setRepresentative((prev) => ({ ...prev, fullName: e.target.value }))}
					placeholder="ФИО родителя (необязательно)"
					data-testid="input-pediatric-rep-name"
				/>
				<DenteInput
					type="tel"
					value={representative.phone}
					onChange={(e) => setRepresentative((prev) => ({ ...prev, phone: e.target.value }))}
					placeholder="+7 (___) ___-__-__"
					className="font-mono"
					data-testid="input-pediatric-rep-phone"
				/>
			</div>

			<div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--line)]">
				<DenteCheckbox
					label="Согласие на приём оформлено"
					checked={representative.consentSigned}
					onChange={(e) => setRepresentative((prev) => ({ ...prev, consentSigned: e.target.checked }))}
					data-testid="checkbox-pediatric-consent-signed"
				/>
				{isMinor15Plus && (
					<span className="text-[10px] font-medium text-[var(--primary-text)]">
						Пациент старше 15 лет (вправе подписать согласие лично)
					</span>
				)}
			</div>

			{!representative.consentSigned && (
				<div
					className="rounded-lg border border-[var(--warning-line)] bg-[var(--warning-soft)] text-[var(--warning-ink)] p-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-xs"
					data-testid="rep-consent-warning-banner"
				>
					<span>
						{isMinor15Plus
							? "Пациент старше 15 лет вправе подписать согласие на лечение лично"
							: "Требуется согласие родителя на медицинское вмешательство"}
					</span>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => setRepresentative((prev) => ({ ...prev, consentSigned: true }))}
						className="px-3 shrink-0"
						data-testid="btn-one-click-sign-consent"
					>
						Подтвердить согласие
					</DenteButton>
				</div>
			)}
		</div>
	);
};

export default PediatricLegalRepresentativeSection;
