/**
 * DENTE Dental CRM — Leads Kanban SSOT Form Modal (Tier 2 Lead Details Drawer)
 * Mandate 8s (SSOT Componentization), Mandate 8b (<= 120 lines), Anti-Matryoshka
 */

import { ArrowRight, History } from "lucide-react";
import React, { useEffect, useId, useState } from "react";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { useAppStore } from "../../store/appStore";
import { useLeadsStore, type LeadStatus } from "../../store/leadsStore";
import { usePatientStore } from "../../store/patientStore";
import { logger } from "../../utils/logger";
import { showToast } from "../GlobalToast";
import { DenteButton, DenteDrawer } from "../ui";
import { LeadFormFields } from "./leadForm/LeadFormFields";
import { LeadFormFooterActions } from "./leadForm/LeadFormFooterActions";
import { LeadFormHeader } from "./leadForm/LeadFormHeader";
import type { LeadFormModalProps } from "./leadForm/leadFormTypes";

export type { LeadFormModalProps };

export const LeadFormModal: React.FC<LeadFormModalProps> = ({
	isOpen,
	onClose,
	editingLeadId,
	editForm,
	setEditForm,
	onSubmit,
	isDeleting,
	onDelete,
	creatingPatientLeadId,
	onCreatePatient,
	leads,
	colBg = "var(--paper-soft)",
	borderColor = "var(--line)",
}) => {
	const formId = useId();
	const clinicLocale = useClinicLocale();
	const clinicTimezone = useEffectiveClinicTimezone();
	const fetchLeadStageHistory = useLeadsStore((s) => s.fetchLeadStageHistory);
	const transitionLeadStage = useLeadsStore((s) => s.transitionLeadStage);
	const stageHistory = useLeadsStore((s) =>
		editingLeadId && editingLeadId !== "new"
			? s.stageHistoryByLeadId[editingLeadId] ?? null
			: null,
	);
	const [historyError, setHistoryError] = useState<string | null>(null);
	const [transitioningStage, setTransitioningStage] = useState(false);

	const handleAdvanceStage = async (nextStage: LeadStatus) => {
		if (!editingLeadId || editingLeadId === "new") return;
		setTransitioningStage(true);
		try {
			await transitionLeadStage(editingLeadId, nextStage, {
				notes: editForm.notes?.trim() || undefined,
			});
			await fetchLeadStageHistory(editingLeadId);
			showToast("Этап обращения обновлён", "success");
		} catch (err: unknown) {
			logger.warn("[LeadFormModal] Stage transition failed:", err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось перевести обращение на следующий этап.",
				"error",
			);
		} finally {
			setTransitioningStage(false);
		}
	};

	useEffect(() => {
		if (!isOpen || !editingLeadId || editingLeadId === "new") {
			setHistoryError(null);
			return;
		}
		const controller = new AbortController();
		setHistoryError(null);
		void fetchLeadStageHistory(editingLeadId, controller.signal).catch((err: unknown) => {
			if (controller.signal.aborted) return;
			logger.warn("[LeadFormModal] Failed to fetch lead stage history:", err);
			setHistoryError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить историю переходов по этапам.",
			);
		});
		return () => controller.abort();
	}, [isOpen, editingLeadId, fetchLeadStageHistory]);

	if (!isOpen) return null;

	const isNew = editingLeadId === "new";
	const currentLead =
		!isNew && editingLeadId
			? leads.find((l) => l.id === editingLeadId) || null
			: null;

	const handleOpenPatient = (patientId: string) => {
		try {
			usePatientStore.getState().setSelectedPatientId(patientId);
			useAppStore.getState().setCurrentView("patients");
			navigateClinicHash({
				view: "patients",
				patientId,
				preserveParams: true,
			});
			onClose();
		} catch (err: unknown) {
			logger.warn("[LeadFormModal] Failed to navigate to patient card:", err);
			showToast("Не удалось открыть карту пациента", "error");
		}
	};

	return (
		<DenteDrawer
			open={isOpen}
			onClose={onClose}
			title={isNew ? "Добавить обращение" : "Редактировать обращение"}
			widthPx={480}
			panelClassName="w-[480px] lead-details-drawer"
			testId="lead-details-drawer"
			footer={
				<LeadFormFooterActions
					formId={formId}
					isNew={isNew}
					editingLeadId={editingLeadId}
					currentLead={currentLead}
					isDeleting={isDeleting}
					creatingPatientLeadId={creatingPatientLeadId}
					onOpenPatient={handleOpenPatient}
					onCreatePatient={onCreatePatient}
					onDelete={onDelete}
				/>
			}
		>
			<LeadFormHeader
				currentLead={currentLead}
				borderColor={borderColor}
				onOpenPatient={handleOpenPatient}
			/>
			<form
				id={formId}
				onSubmit={onSubmit}
				className="flex flex-col gap-3.5"
			>
				<LeadFormFields
					editForm={editForm}
					setEditForm={setEditForm}
					borderColor={borderColor}
					colBg={colBg}
				/>
			</form>
			{!isNew && editingLeadId ? (
				<details
					className="mt-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 text-xs"
					data-testid="lead-stage-history-section"
				>
					<summary className="cursor-pointer font-semibold text-[var(--ink)] inline-flex items-center gap-1.5 select-none">
						<History className="w-3.5 h-3.5 text-[var(--primary-text)]" aria-hidden="true" />
						<span>
							История этапов{stageHistory ? ` (${stageHistory.length})` : ""}
						</span>
					</summary>
					<div className="mt-2 space-y-1.5 text-[var(--ink-muted)]">
						{currentLead && currentLead.status !== "converted" ? (
							<div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
								<span>Быстрый перевод этапа:</span>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									loading={transitioningStage}
									data-testid="lead-drawer-transition-stage-btn"
									onClick={() =>
										void handleAdvanceStage(
											currentLead.status === "new"
												? "contacted"
												: currentLead.status === "contacted"
													? "consult_booked"
													: "showed_up",
										)
									}
									rightIcon={<ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								>
									{currentLead.status === "new"
										? "Связались"
										: currentLead.status === "contacted"
											? "Записан на приём"
											: "Пришёл в клинику"}
								</DenteButton>
							</div>
						) : null}
						{historyError ? (
							<p className="m-0 text-[var(--danger)]" role="alert">
								{historyError}
							</p>
						) : !stageHistory || stageHistory.length === 0 ? (
							<p className="m-0">Переходов между этапами пока не зафиксировано.</p>
						) : (
							stageHistory.slice(0, 10).map((entry, idx) => {
								const fromStage = typeof entry.fromStage === "string" ? entry.fromStage : "—";
								const toStage = typeof entry.toStage === "string" ? entry.toStage : "—";
								const createdAt =
									typeof entry.createdAt === "string"
										? new Date(entry.createdAt).toLocaleString(
												clinicLocale.staffUiLocale,
												{
													timeZone: clinicTimezone,
													day: "2-digit",
													month: "2-digit",
													hour: "2-digit",
													minute: "2-digit",
												},
											)
										: "";
								return (
									<div
										key={`hist-${idx}`}
										className="flex items-center justify-between gap-2 py-1 border-b border-[var(--line)] last:border-b-0"
									>
										<span className="text-[var(--ink)]">
											{fromStage} → {toStage}
										</span>
										{createdAt ? (
											<span className="font-mono tabular-nums text-[11px]">
												{createdAt}
											</span>
										) : null}
									</div>
								);
							})
						)}
					</div>
				</details>
			) : null}
		</DenteDrawer>
	);
};
