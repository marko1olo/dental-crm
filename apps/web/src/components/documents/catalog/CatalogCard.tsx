import type { DocumentKind, GeneratedDocument } from "@dental/shared";
import { Eye, Printer } from "lucide-react";
import React from "react";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { DenteButton } from "../../ui/index.js";
import { CatalogCardStatusBadge } from "./CatalogCardStatusBadge";
import type { DocumentCatalogItem } from "./types";

export function openOrthodonticStudioFromDocument(patientId?: string | null): void {
	const trimmedPatientId = typeof patientId === "string" && patientId.trim() ? patientId.trim() : undefined;
	useModalOrchestratorStore.getState().open(
		{
			kind: "orthodontics",
			initialTab: "biometrics",
			...(trimmedPatientId ? { patientId: trimmedPatientId } : {}),
		},
		trimmedPatientId ? { patientId: trimmedPatientId } : undefined,
	);
}

export function resolveDocumentCatalogOpenAction(
	item: DocumentCatalogItem,
	onOpenFocusEditor?: ((kind: DocumentKind) => void) | undefined,
): void {
	if (item.kind === "orthodontic_medical_card_043_1u" && item.onQuickAction) {
		item.onQuickAction();
		return;
	}
	if (item.kind && onOpenFocusEditor) {
		onOpenFocusEditor(item.kind);
		return;
	}
	if (item.onQuickAction) {
		item.onQuickAction();
	}
}

export interface CatalogCardProps {
	item: DocumentCatalogItem;
	patientDoc?: (GeneratedDocument & { signedAt?: string | null; createdAt?: string | null }) | undefined;
	onOpenFocusEditor?: ((kind: DocumentKind) => void) | undefined;
}

export function CatalogCard({
	item,
	patientDoc,
	onOpenFocusEditor,
}: CatalogCardProps) {
	const ItemIcon = item.icon;
	const isSigned = Boolean(
		patientDoc?.doctorSignedAt ||
			patientDoc?.signedAt ||
			patientDoc?.status === "issued" ||
			patientDoc?.signatureAttestation,
	);
	const isDraft = patientDoc?.status === "draft";
	const isIssued = patientDoc?.status === "issued";
	const docDateStr = patientDoc?.issuedAt || patientDoc?.createdAt || patientDoc?.issuedSnapshotCreatedAt || undefined;

	return (
		<div
			className="dente-tile-card p-3.5 rounded-xl border border-[var(--line,#cbd5e1)] bg-[var(--paper-card,var(--paper,#ffffff))] hover:border-[var(--teal,#0d9488)] transition-all flex flex-col gap-2 shadow-[0_1px_3px_rgba(15,23,42,0.06)] hover:shadow-[0_4px_12px_rgba(13,148,136,0.10)]"
			data-testid={`document-item-${item.id}`}
		>
			<div className="flex items-start justify-between gap-2">
				<div className="flex items-start gap-2.5 min-w-0 flex-1">
					<div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 bg-[var(--paper-soft,#f1f5f9)] text-[var(--primary,#0f766e)]">
						<ItemIcon className="w-4 h-4" />
					</div>
					<div className="min-w-0 flex-1">
						<h3 className="text-xs font-bold tracking-tight text-[var(--ink,#0f172a)] leading-snug">
							{item.titleRu}
						</h3>
					</div>
				</div>
				<span className="text-xs font-semibold px-2 py-0.5 rounded-md shrink-0 bg-[var(--paper-soft,#f1f5f9)] text-[var(--ink)]">
					{item.badgeRu}
				</span>
			</div>

			<p className="text-xs text-[var(--ink-muted,#475569)] leading-snug">
				{item.descriptionRu}
			</p>

			<div className="mt-auto pt-2 border-t border-[var(--line,#e2e8f0)] flex flex-col gap-2">
				<div className="flex items-center justify-between text-xs">
					<CatalogCardStatusBadge
						isSigned={isSigned}
						isDraft={isDraft}
						isIssued={isIssued}
						docDateStr={docDateStr}
					/>
					<span className="text-xs font-medium text-[var(--ink-muted,#64748b)]">
						{item.printSupported ? "Печать А4" : "Электронно"}
					</span>
				</div>

				<div className="flex items-center justify-end gap-1.5">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={() => resolveDocumentCatalogOpenAction(item, onOpenFocusEditor)}
						className="flex-1"
						title={
							patientDoc ? "Открыть документ пациента" : "Оформить документ"
						}
						data-testid={`btn-open-${item.id}`}
						leftIcon={<Eye className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
					>
						{patientDoc ? "Открыть" : "Оформить"}
					</DenteButton>

					{item.printSupported && (
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={item.onQuickAction}
							title="Печать бланка"
							data-testid={`btn-print-${item.id}`}
							leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
						>
							Печать
						</DenteButton>
					)}
				</div>
			</div>
		</div>
	);
}
