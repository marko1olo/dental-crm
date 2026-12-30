import {
	CURATOR_STAGE_DEFINITIONS,
	sanitizeTelHref,
	type CuratorPatientQueueItem,
} from "@dental/shared";
import { CheckCircle2, Clock, FileText, Layers, Phone, Sparkles, StickyNote } from "lucide-react";
import React from "react";
import { CuratorCardActionsMenu } from "./curatorModules/CuratorCardActionsMenu";
import { CuratorCardAttentionBadges } from "./curatorModules/CuratorCardAttentionBadges";
import { CuratorCardFinancials } from "./curatorModules/CuratorCardFinancials";
import { DenteBadge, DenteButton } from "../ui";

export interface CuratorQueueCardProps {
	readonly item: CuratorPatientQueueItem;
	readonly isOpenMenu: boolean;
	readonly onToggleMenu: () => void;
	readonly onCloseMenu: () => void;
	readonly onOpenPatientCard?: ((patientId: string) => void) | undefined;
	readonly onOpenPatientPlan?: ((patientId: string, planId: string) => void) | undefined;
	readonly onBookAppointment?: ((item: CuratorPatientQueueItem) => void) | undefined;
	readonly onSaveNote?: ((item: CuratorPatientQueueItem, notes: string) => Promise<boolean> | boolean | void) | undefined;
	readonly onOpenBrief?: ((item: CuratorPatientQueueItem) => void) | undefined;
	readonly isSoloDoctor?: boolean | undefined;
	readonly onAdvanceStage: (item: CuratorPatientQueueItem) => void;
	readonly onAssignCurator: (target: {
		patientId: string;
		patientName: string;
		planId: string;
		planTitle: string;
		currentCuratorId?: string | null | undefined;
	}) => void;
}

export const CuratorQueueCard: React.FC<CuratorQueueCardProps> = ({
	item,
	isOpenMenu,
	onToggleMenu,
	onCloseMenu,
	onOpenPatientCard,
	onOpenPatientPlan,
	onBookAppointment,
	onSaveNote,
	onOpenBrief,
	isSoloDoctor = false,
	onAdvanceStage,
	onAssignCurator,
}) => {
	const stageDef = CURATOR_STAGE_DEFINITIONS.find((d) => d.stage === item.funnelStage);
	const telHref = sanitizeTelHref(item.patientPhone);
	const initials = item.patientFullName.split(" ").map((n) => n[0]).slice(0, 2).join("");
	const hasPortalActivity = Boolean(
		item.notes?.toLowerCase().includes("портал") ||
			item.notes?.toLowerCase().includes("смет"),
	);

	return (
		<div className="curator-patient-card" data-testid={`curator-queue-card-${item.treatmentPlanId}`}>
			<div className="curator-patient-card-header">
				<div className="curator-patient-info">
					<div className="curator-patient-avatar">{initials}</div>
					<div>
						<h4 className="curator-patient-name" style={{ cursor: "pointer" }} onClick={() => onOpenPatientCard?.(item.patientId)}>
							{item.patientFullName}
						</h4>
						<p className="curator-patient-phone">
							{item.patientPhone || "Телефон не указан"}
							{item.doctorFullName ? ` • Врач: ${item.doctorFullName}` : ""}
						</p>
					</div>
				</div>

				<div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
					{hasPortalActivity ? (
						<DenteBadge tone="info" icon={<FileText className="w-3 h-3" />}>
							Смета открыта
						</DenteBadge>
					) : null}
					<span className={`curator-kpi-badge curator-badge-${stageDef?.colorTheme || "blue"}`} style={{ fontSize: "12px", padding: "4px 10px" }}>
						Этап {stageDef?.stepNumber}: {stageDef?.title}
					</span>
					<span style={{ fontSize: "12px", color: "var(--ink-muted, #64748b)", display: "inline-flex", alignItems: "center", gap: "4px" }}>
						<Clock className="w-3.5 h-3.5" />
						{item.daysInStage} дн.
					</span>
				</div>
			</div>

			<CuratorCardAttentionBadges flags={item.attentionFlags} />
			<CuratorCardFinancials item={item} isSoloDoctor={isSoloDoctor} />
			{item.notes && item.notes.trim().length > 0 ? (
				<div
					className="flex items-start gap-2 rounded-lg bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink)] border border-[var(--line)]"
					data-testid={`curator-card-note-${item.treatmentPlanId}`}
				>
					<StickyNote className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0 mt-0.5" aria-hidden="true" />
					<span className="min-w-0 break-words">{item.notes.trim()}</span>
				</div>
			) : null}

			<div className="curator-patient-actions">
				{stageDef?.nextStage ? (
					<>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => onAdvanceStage(item)}
							clinicalAutonomy
							className="curator-stage-action-btn"
							leftIcon={<CheckCircle2 className="w-4 h-4 text-[var(--primary-text)]" />}
						>
							{stageDef.targetActionLabel}
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => onOpenPatientPlan?.(item.patientId, item.treatmentPlanId)}
							clinicalAutonomy
							className="max-sm:flex-1"
							leftIcon={<Layers className="w-4 h-4" />}
						>
							Смета и 3 тарифа
						</DenteButton>
					</>
				) : (
					<>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => onOpenPatientPlan?.(item.patientId, item.treatmentPlanId)}
							clinicalAutonomy
							className="max-sm:flex-1"
							leftIcon={<Layers className="w-4 h-4" />}
						>
							Смета и 3 тарифа
						</DenteButton>
						{telHref && (
							<a href={telHref} className="curator-action-btn curator-action-secondary" style={{ textDecoration: "none" }}>
								<Phone className="w-4 h-4" />
								Позвонить
							</a>
						)}
					</>
				)}

				{onOpenBrief ? (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onOpenBrief(item)}
						clinicalAutonomy
						data-testid={`curator-brief-btn-${item.treatmentPlanId}`}
						leftIcon={<Sparkles className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
					>
						Шпаргалка перед звонком
					</DenteButton>
				) : null}

				<CuratorCardActionsMenu
					item={item}
					isOpenMenu={isOpenMenu}
					isSoloDoctor={isSoloDoctor}
					onToggleMenu={onToggleMenu}
					onCloseMenu={onCloseMenu}
					onOpenPatientCard={onOpenPatientCard}
					onBookAppointment={onBookAppointment}
					onSaveNote={onSaveNote}
					onAssignCurator={onAssignCurator}
				/>
			</div>
		</div>
	);
};
