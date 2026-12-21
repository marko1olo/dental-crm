import React from "react";
import { ChevronDown, ExternalLink, ShieldCheck } from "lucide-react";
import { DenteButton, DenteInput } from "../../../ui";
import type {
	ClinicProfileDraft,
	UpdateClinicProfileDraftFn,
} from "./clinicLegalTypes";

interface ClinicBrandingAndSaveBarProps {
	clinicProfileDraft: ClinicProfileDraft;
	updateClinicProfileDraft: UpdateClinicProfileDraftFn;
	saveClinicProfileFromDraft: () => Promise<void> | void;
	clinicProfileSaveState?: string;
}

export const ClinicBrandingAndSaveBar: React.FC<ClinicBrandingAndSaveBarProps> = ({
	clinicProfileDraft,
	updateClinicProfileDraft,
	saveClinicProfileFromDraft,
	clinicProfileSaveState,
}) => {
	return (
		<>
			<details className="settings-advanced-block" data-testid="clinic-branding-section">
				<summary className="settings-advanced-toggle">
					<span className="settings-advanced-label">
						Фирменный стиль, логотип, печать и табло ожидания
					</span>
					<ChevronDown size={14} className="settings-advanced-chevron shrink-0" />
				</summary>
				<div className="clinic-profile-form-grid settings-advanced-form">
					<DenteInput
						type="text"
						label="URL логотипа клиники"
						placeholder="https://... или data:image/png;base64,..."
						value={typeof clinicProfileDraft.logoUrl === "string" ? clinicProfileDraft.logoUrl : ""}
						data-testid="input-clinic-logo-url"
						onChange={(e) => updateClinicProfileDraft("logoUrl", e.target.value)}
					/>
					<DenteInput
						type="text"
						label="URL печати / факсимиле"
						placeholder="https://... или data:image/png;base64,..."
						value={typeof clinicProfileDraft.stampUrl === "string" ? clinicProfileDraft.stampUrl : ""}
						data-testid="input-clinic-stamp-url"
						onChange={(e) => updateClinicProfileDraft("stampUrl", e.target.value)}
					/>
					<div className="form-span-2 flex items-center justify-between pt-2">
						<a
							href="/#lounge-display"
							target="_blank"
							rel="noreferrer"
							className="secondary-btn inline-flex items-center gap-2 text-xs"
						>
							<ExternalLink size={13} aria-hidden="true" />
							<span>Открыть ТВ-табло зоны ожидания (/lounge-display)</span>
						</a>
					</div>
				</div>
			</details>

			<div className="clinic-profile-actions flex items-center justify-between gap-4 pt-2">
				<span className="text-xs text-[var(--ink-muted)]">
					{clinicProfileSaveState === "saved"
						? "✓ Реквизиты сохранены"
						: clinicProfileSaveState === "error"
							? "Проверьте корректность реквизитов"
							: "Изменения вступают в силу в договорах и чеках после сохранения"}
				</span>
				<DenteButton
					variant="primary"
					clinicalAutonomy={true}
					type="button"
					data-testid="btn-save-clinic-profile"
					loading={clinicProfileSaveState === "saving"}
					onClick={() => {
						if (clinicProfileSaveState === "saving") return;
						void saveClinicProfileFromDraft();
					}}
					leftIcon={<ShieldCheck aria-hidden="true" size={16} className="w-4 h-4 shrink-0" />}
				>
					<span>{clinicProfileSaveState === "saving" ? "Сохраняю…" : "Сохранить реквизиты"}</span>
				</DenteButton>
			</div>
		</>
	);
};
