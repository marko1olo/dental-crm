/**
 * CtStudyHeader.tsx — Шапка карточки исследования КТ с кнопками запуска просмотрщика
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import { AlertCircle, Box, Calendar, CheckCircle, Eye, Grid3X3, Settings } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";

interface Props {
	studyId: string;
	title: string;
	patientName?: string | null | undefined;
	modality?: string | null | undefined;
	isAutoBound: boolean;
	bindingConfidence?: number | null | undefined;
	formattedDate: string;
	onOpenControl?: ((studyId: string) => void) | undefined;
	onOpenStudio?: ((studyId: string) => void) | undefined;
	onLaunchStudioModal: () => void;
	onOpenSectioning: () => void;
	onOpen2d: () => void;
}

export const CtStudyHeader: React.FC<Props> = ({
	studyId,
	title,
	patientName,
	modality,
	isAutoBound,
	bindingConfidence,
	formattedDate,
	onOpenControl,
	onOpenStudio,
	onLaunchStudioModal,
	onOpenSectioning,
	onOpen2d,
}) => {
	return (
		<div className="flex items-start justify-between gap-3">
			<div className="space-y-1">
				<div className="flex items-center gap-2 flex-wrap">
					<span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-[var(--teal-soft)] text-[var(--teal-text)] border border-[var(--line)]">
						{modality || "КЛКТ 3D"}
					</span>
					{isAutoBound ? (
						<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]">
							<CheckCircle className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />
							Автопривязано ({bindingConfidence}%)
						</span>
					) : (
						<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]">
							<AlertCircle className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />
							{bindingConfidence}% соответствие
						</span>
					)}
					<span className="text-xs text-[var(--muted)] flex items-center gap-1">
						<Calendar className="w-3.5 h-3.5" />
						{formattedDate}
					</span>
				</div>
				<h3 className="font-bold text-sm leading-tight tracking-tight text-[var(--ink)]">{title}</h3>
				{patientName && (
					<p className="text-xs text-[var(--muted)]">
						Пациент: <strong className="font-semibold text-[var(--ink)]">{patientName}</strong>
					</p>
				)}
			</div>

			<div className="flex items-center gap-2 flex-wrap">
				{onOpenControl && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid={`btn-patient-study-control-${studyId}`}
						onClick={() => onOpenControl(studyId)}
						title="Проверить сопоставление с DICOM"
						leftIcon={<Settings className="w-3.5 h-3.5 text-[var(--muted)]" />}
					>
						Контроль
					</DenteButton>
				)}
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					data-testid={`btn-launch-3d-studio-${studyId}`}
					onClick={() => { if (onOpenStudio) onOpenStudio(studyId); else onLaunchStudioModal(); }}
					leftIcon={<Box className="w-3.5 h-3.5" />}
				>
					3D КЛКТ Студия
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="btn-ct-sectioning-open"
					onClick={onOpenSectioning}
					leftIcon={<Grid3X3 className="w-3.5 h-3.5 text-[var(--muted)]" />}
				>
					Раздел (Кросс-секции)
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="btn-ct-2d-open"
					onClick={onOpen2d}
					leftIcon={<Eye className="w-3.5 h-3.5 text-[var(--muted)]" />}
				>
					2D Срез
				</DenteButton>
			</div>
		</div>
	);
};
