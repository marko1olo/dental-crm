import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { DenteBadge, DenteButton, DenteCard, DenteMoney } from "../../../components/ui";
import { fetchWarrantyClaims } from "../medlegalApi";
import { formatRuDateTime, isUuidString } from "../medlegalCopyHelpers";
import type { WarrantyClaimRecord } from "../medlegalSchemas";

export interface WarrantyClaimsPanelProps {
	readonly patientId?: string | null | undefined;
	readonly refreshTrigger?: number | undefined;
}

function formatResponsibilityLabel(responsibility: string): string {
	switch (responsibility) {
		case "original_doctor_fault":
			return "Ответственность врача";
		case "lab_fault":
			return "Ответственность лаборатории";
		case "material_defect":
			return "Дефект материала";
		case "clinic_system_fault":
			return "Ответственность клиники";
		case "patient_noncompliance":
			return "Нарушение рекомендаций";
		default:
			return "На проверке";
	}
}

function formatClaimStatusLabel(status: string): string {
	switch (status) {
		case "resolved_reworked":
			return "Переделано по гарантии";
		case "resolved_refunded":
			return "Возврат оплаты";
		case "rejected_patient_fault":
			return "Отклонено";
		case "vkk_review":
			return "На комиссии";
		case "closed":
			return "Закрыто";
		default:
			return "Открыто";
	}
}

export const WarrantyClaimsPanel: React.FC<WarrantyClaimsPanelProps> = ({
	patientId,
	refreshTrigger = 0,
}) => {
	const [claims, setClaims] = useState<WarrantyClaimRecord[]>([]);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const loadClaims = useCallback(async () => {
		if (!isUuidString(patientId)) {
			setClaims([]);
			return;
		}
		setLoading(true);
		setError(null);
		try {
			setClaims(await fetchWarrantyClaims(patientId));
		} catch (err) {
			setError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить журнал гарантийных обращений.",
			);
		} finally {
			setLoading(false);
		}
	}, [patientId]);

	useEffect(() => {
		void loadClaims();
	}, [loadClaims, refreshTrigger]);

	if (!isUuidString(patientId)) {
		return null;
	}

	return (
		<DenteCard
			title="Серверный журнал гарантийных обращений"
			subtitle="Учёт переделок, лабораторных затрат и корректировок расчётов с врачами"
			headerActions={
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					loading={loading}
					leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
					onClick={() => void loadClaims()}
				>
					Обновить
				</DenteButton>
			}
		>
			{error ? (
				<div className="rounded-lg border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-2.5 text-xs text-[var(--bad-fg)] flex items-center justify-between gap-2">
					<span>{error}</span>
					<DenteButton type="button" variant="secondary" size="sm" onClick={() => void loadClaims()}>
						Повторить
					</DenteButton>
				</div>
			) : claims.length === 0 ? (
				<p className="m-0 text-xs text-[var(--ink-muted)]">
					По данному пациенту гарантийных обращений пока не зарегистрировано.
				</p>
			) : (
				<ul className="m-0 p-0 list-none space-y-2">
					{claims.map((c) => (
						<li
							key={c.id}
							className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 px-3 py-2 text-xs"
						>
							<div className="space-y-0.5 min-w-0">
								<div className="flex flex-wrap items-center gap-1.5">
									<span className="font-semibold text-[var(--ink)]">
										{formatResponsibilityLabel(c.responsibility)}
									</span>
									{c.toothNumberFdi ? (
										<DenteBadge tone="neutral">Зуб {c.toothNumberFdi}</DenteBadge>
									) : null}
									<DenteBadge
										tone={c.status === "rejected_patient_fault" ? "warning" : "success"}
									>
										{formatClaimStatusLabel(c.status)}
									</DenteBadge>
								</div>
								<div className="text-[var(--ink-2)]">{c.defectDescription}</div>
								<div className="text-[var(--ink-muted)]">
									{formatRuDateTime(c.createdAt)}
									{c.resolutionNotes ? ` · ${c.resolutionNotes}` : ""}
								</div>
							</div>
							<div className="flex flex-wrap items-center gap-3 shrink-0">
								{c.materialLossKopecks + c.labRemakeCostKopecks > 0 ? (
									<span>
										Затраты:{" "}
										<DenteMoney
											kopecks={c.materialLossKopecks + c.labRemakeCostKopecks}
											size="sm"
										/>
									</span>
								) : null}
								{c.clawbackAmountKopecks > 0 ? (
									<span>
										Коррекция: <DenteMoney kopecks={c.clawbackAmountKopecks} size="sm" />
									</span>
								) : null}
							</div>
						</li>
					))}
				</ul>
			)}
		</DenteCard>
	);
};
