import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import {
	Calendar,
	Camera,
	ExternalLink,
	FileText,
	FlaskConical,
	Receipt,
	ShieldCheck,
} from "lucide-react";
import type React from "react";
import { emitClinicEvent, navigateToStudio } from "../../lib/clinicEventBus";
import { useImagingStore } from "../../store/imagingStore";
import type {
	ToothConnectionsResponse,
	ToothTimelineLinks,
} from "../../services/odontogramApiClient";
import { DenteBadge, DenteButton, DenteMoney } from "../ui";
import type { ToothHistoryEventKind } from "./toothHistoryEvents";

export type ToothHistoryFilter =
	| "all"
	| "clinical"
	| "finance"
	| "scans"
	| "lab"
	| "perio";

const CLINICAL_KINDS = new Set<ToothHistoryEventKind>([
	"diary",
	"diary_revision",
	"treatment_procedure",
	"state_change",
]);

const FINANCE_KINDS = new Set<ToothHistoryEventKind>([
	"plan",
	"invoice",
	"warranty",
]);

export function matchesToothHistoryFilter(
	kind: ToothHistoryEventKind | null,
	filter: ToothHistoryFilter,
): boolean {
	if (filter === "all") return true;
	if (kind === null) return false;
	if (filter === "clinical") return CLINICAL_KINDS.has(kind);
	if (filter === "finance") return FINANCE_KINDS.has(kind);
	if (filter === "scans") return kind === "radiology_scan";
	if (filter === "lab") return kind === "lab_order";
	if (filter === "perio") return kind === "periodontogram";
	return true;
}

export function formatRuDateShort(
	iso: string | null | undefined,
	timeZone?: string | null | undefined,
): string {
	if (!iso) return "Дата не указана";
	const ms = Date.parse(iso);
	if (!Number.isFinite(ms)) return "Дата не указана";
	return new Intl.DateTimeFormat("ru-RU", {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		timeZone: resolveClinicTimeZone(timeZone),
	}).format(new Date(ms));
}

export interface DeepLinkCallbacks {
	readonly patientId: string;
	readonly toothNumber: number;
	readonly onOpenScan: (studyId: string, previewUrl?: string | null) => void;
}

export function triggerVisitDeepLink(patientId: string, visitId: string): void {
	navigateToStudio({ kind: "emr_record", patientId, visitId });
	emitClinicEvent("visit:tab-change", { tab: "emk", visitId, patientId });
}

export function triggerPlanDeepLink(patientId: string, planId: string, toothNumber: number): void {
	emitClinicEvent("workspace:navigate", { view: "treatment_plans", entityId: planId });
	emitClinicEvent("treatment-plan:reload", { patientId, planId, toothNumber });
}

export function triggerInvoiceDeepLink(
	patientId: string,
	invoiceId: string,
	amountKopecks?: number,
): void {
	navigateToStudio({
		kind: "cashbox",
		mode: "checkout",
		patientId,
		invoiceId,
		...(typeof amountKopecks === "number" ? { amountKopecks } : {}),
	});
	emitClinicEvent("cashbox:open", { mode: "checkout", patientId, invoiceId });
}

export function triggerLabOrderDeepLink(
	patientId: string,
	labOrderId: string,
	toothNumber: number,
): void {
	emitClinicEvent("lab:open-order", { labOrderId, patientId, toothNumber });
	emitClinicEvent("workspace:navigate", { view: "lab", entityId: labOrderId });
}

export function triggerWarrantyDeepLink(
	patientId: string,
	certificateId: string,
	toothNumber: number,
): void {
	emitClinicEvent("visit:open-warranty-passport", {
		certificateId,
		patientId,
		toothNumber,
	});
}

export function triggerImagingToothDeepLink(toothNumber: number, studyId?: string): void {
	useImagingStore.getState().setImagingToothFilter(String(toothNumber));
	emitClinicEvent("workspace:navigate", {
		view: "imaging",
		...(studyId ? { entityId: studyId } : {}),
	});
}

interface SummaryCardsProps {
	readonly data: ToothConnectionsResponse;
	readonly localVaultMediaCount: number;
	readonly onSelectFilter: (filter: ToothHistoryFilter) => void;
	readonly onOpenLatestScan: () => void;
}

export const ToothConnectionsSummaryCards: React.FC<SummaryCardsProps> = ({
	data,
	localVaultMediaCount,
	onSelectFilter,
	onOpenLatestScan,
}) => {
	const { summary, connections, links, patientId, toothNumber } = data;
	const totalScans = summary.scansCount + localVaultMediaCount;
	const latestScan = connections.scans[0];
	const latestInvoice = connections.invoices[0];
	const latestLab = connections.labOrders[0];
	const warranty = connections.warranty;

	const invoiceTone =
		latestInvoice?.paymentStatus === "paid"
			? "success"
			: latestInvoice?.paymentStatus === "refunded"
				? "info"
				: latestInvoice?.paymentStatus === "partial" || summary.totalDebtKopecks > 0
					? "warning"
					: "neutral";

	const warrantyTone = warranty.isExternalWork
		? "info"
		: warranty.hasActiveWarranty
			? "success"
			: warranty.status === "expired" || warranty.status === "voided"
				? "warning"
				: "neutral";

	return (
		<div
			className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
			data-testid="tooth-connections-cards"
		>
			{/* Карточка 1: Снимки */}
			<div className="tooth-history-conn-card">
				<div className="space-y-1">
					<div className="flex items-center justify-between gap-2">
						<span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)]">
							<Camera className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
							<span>Снимки</span>
						</span>
						<DenteBadge tone={totalScans > 0 ? "accent" : "neutral"}>
							{totalScans}
						</DenteBadge>
					</div>
					<div className="text-xs text-[var(--ink)] font-medium truncate">
						{latestScan
							? `${latestScan.modalityRu} · ${formatRuDateShort(latestScan.capturedAtIso)}`
							: localVaultMediaCount > 0
								? `Локальных снимков: ${localVaultMediaCount}`
								: "Снимки не привязаны"}
					</div>
				</div>
				<div className="flex items-center justify-end gap-2 pt-1">
					{totalScans > 0 ? (
						<>
							<DenteButton
								variant="ghost"
								size="sm"
								data-testid="conn-card-scans-imaging-btn"
								onClick={() =>
									triggerImagingToothDeepLink(toothNumber, latestScan?.studyId)
								}
							>
								В рентген
							</DenteButton>
							<DenteButton
								variant="secondary"
								size="sm"
								data-testid="conn-card-scans-btn"
								onClick={latestScan ? onOpenLatestScan : () => onSelectFilter("scans")}
							>
								Открыть
							</DenteButton>
						</>
					) : (
						<DenteButton
							variant="ghost"
							size="sm"
							data-testid="conn-card-scans-imaging-btn"
							onClick={() => triggerImagingToothDeepLink(toothNumber)}
						>
							К снимкам
						</DenteButton>
					)}
				</div>
			</div>

			{/* Карточка 2: Счета и оплаты */}
			<div className="tooth-history-conn-card">
				<div className="space-y-1">
					<div className="flex items-center justify-between gap-2">
						<span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)]">
							<Receipt className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
							<span>Счета</span>
						</span>
						<DenteBadge tone={invoiceTone}>
							{latestInvoice ? latestInvoice.paymentStatusRu : "Нет счетов"}
						</DenteBadge>
					</div>
					{summary.invoicesCount > 0 ? (
						<div className="flex items-baseline justify-between gap-2">
							<DenteMoney
								kopecks={summary.totalInvoicedKopecks}
								size="sm"
								align="left"
							/>
							{summary.totalDebtKopecks > 0 ? (
								<span className="inline-flex items-center gap-1 text-xs text-[var(--bad-fg)]">
									<span>Долг:</span>
									<DenteMoney
										kopecks={summary.totalDebtKopecks}
										size="xs"
										emphasize="debt"
									/>
								</span>
							) : null}
						</div>
					) : (
						<div className="text-xs text-[var(--ink-muted)]">
							Оплаты по зубу не проводились
						</div>
					)}
				</div>
				<div className="flex items-center justify-end gap-2 pt-1">
					{links.latestInvoiceId ? (
						<DenteButton
							variant="secondary"
							size="sm"
							data-testid="conn-card-invoice-btn"
							onClick={() =>
								triggerInvoiceDeepLink(
									patientId,
									links.latestInvoiceId ?? "",
									summary.totalDebtKopecks > 0
										? summary.totalDebtKopecks
										: summary.totalInvoicedKopecks,
								)
							}
						>
							К счёту
						</DenteButton>
					) : links.latestPlanId ? (
						<DenteButton
							variant="secondary"
							size="sm"
							data-testid="conn-card-plan-btn"
							onClick={() =>
								triggerPlanDeepLink(patientId, links.latestPlanId ?? "", toothNumber)
							}
						>
							К плану
						</DenteButton>
					) : (
						<span className="text-xs text-[var(--ink-muted)]">Без счёта</span>
					)}
				</div>
			</div>

			{/* Карточка 3: Наряд ЗТЛ */}
			<div className="tooth-history-conn-card">
				<div className="space-y-1">
					<div className="flex items-center justify-between gap-2">
						<span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)]">
							<FlaskConical className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
							<span>ЗТЛ</span>
						</span>
						<DenteBadge tone={latestLab ? "info" : "neutral"}>
							{latestLab ? latestLab.statusRu : "Не заказан"}
						</DenteBadge>
					</div>
					<div className="text-xs text-[var(--ink)] font-medium">
						{latestLab
							? `${latestLab.orderNumber} · ${latestLab.workType}`
							: "Нет нарядов"}
					</div>
					{latestLab?.dueDateIso ? (
						<div className="text-xs text-[var(--ink-muted)]">
							Срок: {formatRuDateShort(latestLab.dueDateIso)}
						</div>
					) : null}
				</div>
				<div className="flex items-center justify-end gap-2 pt-1">
					{links.latestLabOrderId ? (
						<DenteButton
							variant="secondary"
							size="sm"
							data-testid="conn-card-lab-btn"
							onClick={() =>
								triggerLabOrderDeepLink(
									patientId,
									links.latestLabOrderId ?? "",
									toothNumber,
								)
							}
						>
							Открыть наряд
						</DenteButton>
					) : (
						<span className="text-xs text-[var(--ink-muted)]">Нет работ</span>
					)}
				</div>
			</div>

			{/* Карточка 4: Гарантия */}
			<div className="tooth-history-conn-card">
				<div className="space-y-1">
					<div className="flex items-center justify-between gap-2">
						<span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)]">
							<ShieldCheck className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
							<span>Гарантия</span>
						</span>
						<DenteBadge tone={warrantyTone}>
							{warranty.isExternalWork
								? "Внешняя работа"
								: warranty.hasActiveWarranty
									? "Активна"
									: "Нет"}
						</DenteBadge>
					</div>
					<div className="text-xs text-[var(--ink)] font-medium">
						{warranty.statusRu}
					</div>
					{!warranty.isExternalWork && warranty.expiresAtIso ? (
						<div className="text-xs text-[var(--ink-muted)]">
							До {formatRuDateShort(warranty.expiresAtIso)}
						</div>
					) : null}
				</div>
				<div className="flex items-center justify-end gap-2 pt-1">
					{!warranty.isExternalWork && links.latestCertificateId ? (
						<DenteButton
							variant="secondary"
							size="sm"
							data-testid="conn-card-warranty-btn"
							onClick={() =>
								triggerWarrantyDeepLink(
									patientId,
									links.latestCertificateId ?? "",
									toothNumber,
								)
							}
						>
							Сертификат
						</DenteButton>
					) : (
						<span className="text-xs text-[var(--ink-muted)]">
							{warranty.isExternalWork ? "Без гарантии клиники" : "Не выдан"}
						</span>
					)}
				</div>
			</div>
		</div>
	);
};

interface EventLinksProps {
	readonly links: ToothTimelineLinks | undefined;
	readonly patientId: string;
	readonly toothNumber: number;
	readonly previewUrl?: string | null | undefined;
	readonly onOpenScan: (studyId: string, previewUrl?: string | null) => void;
}

export const ToothTimelineEventActions: React.FC<EventLinksProps> = ({
	links,
	patientId,
	toothNumber,
	previewUrl,
	onOpenScan,
}) => {
	if (!links) return null;

	return (
		<div className="flex flex-wrap items-center gap-1.5 pt-1">
			{links.visitId ? (
				<DenteButton
					variant="ghost"
					size="sm"
					leftIcon={<FileText className="w-3.5 h-3.5 shrink-0 text-current" />}
					onClick={() => triggerVisitDeepLink(patientId, links.visitId ?? "")}
				>
					Открыть визит
				</DenteButton>
			) : null}
			{links.planId ? (
				<DenteButton
					variant="ghost"
					size="sm"
					leftIcon={<Calendar className="w-3.5 h-3.5 shrink-0 text-current" />}
					onClick={() =>
						triggerPlanDeepLink(patientId, links.planId ?? "", toothNumber)
					}
				>
					Показать в смете
				</DenteButton>
			) : null}
			{links.invoiceId ? (
				<DenteButton
					variant="ghost"
					size="sm"
					leftIcon={<Receipt className="w-3.5 h-3.5 shrink-0 text-current" />}
					onClick={() => triggerInvoiceDeepLink(patientId, links.invoiceId ?? "")}
				>
					Открыть счёт
				</DenteButton>
			) : null}
			{links.labOrderId ? (
				<DenteButton
					variant="ghost"
					size="sm"
					leftIcon={<FlaskConical className="w-3.5 h-3.5 shrink-0 text-current" />}
					onClick={() =>
						triggerLabOrderDeepLink(patientId, links.labOrderId ?? "", toothNumber)
					}
				>
					Наряд ЗТЛ
				</DenteButton>
			) : null}
			{links.studyId ? (
				<DenteButton
					variant="ghost"
					size="sm"
					leftIcon={<ExternalLink className="w-3.5 h-3.5 shrink-0 text-current" />}
					onClick={() => onOpenScan(links.studyId ?? "", previewUrl)}
				>
					Открыть снимок
				</DenteButton>
			) : null}
			{links.certificateId ? (
				<DenteButton
					variant="ghost"
					size="sm"
					leftIcon={<ShieldCheck className="w-3.5 h-3.5 shrink-0 text-current" />}
					onClick={() =>
						triggerWarrantyDeepLink(patientId, links.certificateId ?? "", toothNumber)
					}
				>
					Гарантийный паспорт
				</DenteButton>
			) : null}
		</div>
	);
};
