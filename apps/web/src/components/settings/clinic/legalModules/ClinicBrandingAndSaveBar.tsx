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
		<section className="space-y-3" data-testid="clinic-branding-wrapper">
			<details className="settings-advanced-block" data-testid="clinic-branding-section">
				<summary
					className="settings-advanced-toggle"
					style={{ alignItems: "flex-start", flexWrap: "nowrap" }}
				>
					<span className="settings-advanced-label min-w-0">
						Фирменный стиль, логотип, печать и табло ожидания
					</span>
					<ChevronDown size={14} className="settings-advanced-chevron shrink-0 mt-1" />
				</summary>
				<div className="grid grid-cols-1 lg:grid-cols-2 gap-4 p-4 bg-[var(--paper)] min-w-0">
					<DenteInput
						type="text"
						label="Логотип клиники"
						placeholder="Ссылка на логотип (PNG, JPG, WebP)"
						value={typeof clinicProfileDraft.logoUrl === "string" ? clinicProfileDraft.logoUrl : ""}
						data-testid="input-clinic-logo-url"
						containerClassName="min-w-0 w-full"
						onChange={(e) => updateClinicProfileDraft("logoUrl", e.target.value)}
					/>
					<DenteInput
						type="text"
						label="Печать / факсимиле"
						placeholder="Ссылка на печать (PNG, JPG, WebP)"
						value={typeof clinicProfileDraft.stampUrl === "string" ? clinicProfileDraft.stampUrl : ""}
						data-testid="input-clinic-stamp-url"
						containerClassName="min-w-0 w-full"
						onChange={(e) => updateClinicProfileDraft("stampUrl", e.target.value)}
					/>
					<div className="lg:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-2 min-w-0">
						<a
							href="/#reception-board"
							target="_blank"
							rel="noreferrer"
							className="inline-flex items-center gap-2 px-3 py-2 max-md:min-h-[44px] rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] hover:bg-[var(--paper)] text-[var(--ink)] text-xs font-medium max-w-full break-words whitespace-normal transition-colors"
						>
							<ExternalLink size={13} className="shrink-0" aria-hidden="true" />
							<span>Открыть ТВ-табло зоны ожидания</span>
						</a>
					</div>
				</div>
			</details>

			<div
				className="clinic-profile-actions rounded-xl border border-[var(--line)] bg-[var(--paper)] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
				data-testid="clinic-profile-save-footer"
			>
				<span className="text-xs text-[var(--ink-muted)]">
					{clinicProfileSaveState === "saved"
						? "Реквизиты сохранены"
						: clinicProfileSaveState === "error"
							? "Проверьте корректность реквизитов"
							: "Новые логотип и печать появятся в договорах и чеках сразу после сохранения"}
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
					<span>{clinicProfileSaveState === "saving" ? "Сохраняем" : "Сохранить реквизиты клиники"}</span>
				</DenteButton>
			</div>
		</section>
	);
};
