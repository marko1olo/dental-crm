import React from "react";
import {
	AlertCircle,
	CheckCircle2,
	Filter,
	RefreshCw,
	ShieldCheck,
	Zap,
} from "lucide-react";
import { EmptyState } from "../../EmptyState";
import { EmkMetricsSummaryStrip } from "./EmkMetricsSummaryStrip";
import { EmkVisitCard } from "./EmkVisitCard";
import { EmkVisitHandoffModal } from "./EmkVisitHandoffModal";
import type { useEmkControlBoard } from "./useEmkControlBoard";
import { DenteButton } from "../../ui";

export interface EmkControlBoardViewProps {
	readonly board: ReturnType<typeof useEmkControlBoard>;
}

export function EmkControlBoardView({ board }: EmkControlBoardViewProps) {
	const {
		loading,
		error,
		submittingId,
		batchSubmitting,
		selectedTab,
		setSelectedTab,
		searchQuery,
		setSearchQuery,
		expandedVisitId,
		setExpandedVisitId,
		rejectionTarget,
		setRejectionTarget,
		loadVisits,
		metrics,
		filteredVisits,
		handleApprove,
		handleRejectSubmit,
		handleBatchApproveAllEligible,
	} = board;

	if (loading) {
		return (
			<div
				style={{
					padding: "24px",
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					gap: "10px",
					color: "var(--ink-2, #64748b)",
					fontSize: "14px",
				}}
			>
				<RefreshCw size={18} className="animate-spin" />
				Загрузка журнала контроля качества ЭМК...
			</div>
		);
	}

	return (
		<div
			className="emk-control-board"
			style={{
				display: "flex",
				flexDirection: "column",
				gap: "18px",
				padding: "20px",
			}}
		>
			{/* ───────────────────────────────────────────────────────────────── */}
			{/* TIER 1: HEADER & STATUTORY METRICS HUD */}
			{/* ───────────────────────────────────────────────────────────────── */}
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					flexWrap: "wrap",
					gap: "16px",
				}}
			>
				<div>
					<h2
						style={{
							margin: 0,
							fontSize: "20px",
							fontWeight: 700,
							color: "var(--ink, #0f172a)",
							display: "flex",
							alignItems: "center",
							gap: "10px",
						}}
					>
						<ShieldCheck size={24} style={{ color: "var(--teal, #0d9488)" }} />
						Контроль качества ЭМК Главным врачом
					</h2>
					<p
						style={{
							margin: "4px 0 0",
							fontSize: "13px",
							color: "var(--ink-2, #64748b)",
						}}
					>
						Соответствие медицинским картам и клиническим стандартам лечения
					</p>
				</div>

				{/* Primary Batch Action CTA */}
				{metrics.instantApprovalEligibleCount > 0 && (
					<DenteButton
						type="button"
						variant="primary"
						onClick={handleBatchApproveAllEligible}
						loading={batchSubmitting}
						className="min-h-[44px] md:min-h-0 shadow-sm"
						leftIcon={<Zap className="w-4 h-4 shrink-0" />}
					>
						{batchSubmitting
							? "Утверждение..."
							: `Утвердить проверенные карты (${metrics.instantApprovalEligibleCount})`}
					</DenteButton>
				)}
			</div>

			{/* Metrics Summary Strip */}
			<EmkMetricsSummaryStrip metrics={metrics} />

			{/* ───────────────────────────────────────────────────────────────── */}
			{/* TIER 2: FILTER TABS & SEARCH BAR */}
			{/* ───────────────────────────────────────────────────────────────── */}
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					flexWrap: "wrap",
					gap: "12px",
					borderBottom: "1px solid var(--line, #e2e8f0)",
					paddingBottom: "12px",
				}}
			>
				{/* Status Tabs */}
				<div className="inline-flex flex-wrap p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] gap-1">
					<DenteButton
						type="button"
						variant={selectedTab === "pending" ? "primary" : "ghost"}
						size="sm"
						onClick={() => setSelectedTab("pending")}
						className={selectedTab === "pending" ? "shadow-2xs" : ""}
					>
						На проверке ({metrics.pendingReviewCount})
					</DenteButton>

					<DenteButton
						type="button"
						variant={selectedTab === "needs_correction" ? "destructive" : "ghost"}
						size="sm"
						onClick={() => setSelectedTab("needs_correction")}
						className={selectedTab === "needs_correction" ? "shadow-2xs" : ""}
					>
						На доработке ({metrics.needsCorrectionCount})
					</DenteButton>

					<DenteButton
						type="button"
						variant={selectedTab === "approved" ? "secondary" : "ghost"}
						size="sm"
						onClick={() => setSelectedTab("approved")}
						className={selectedTab === "approved" ? "bg-[var(--paper)] text-[var(--good)] border border-[var(--good)]/40 shadow-2xs" : ""}
					>
						Утверждено ({metrics.approvedCount})
					</DenteButton>

					<DenteButton
						type="button"
						variant={selectedTab === "all" ? "secondary" : "ghost"}
						size="sm"
						onClick={() => setSelectedTab("all")}
						className={selectedTab === "all" ? "bg-[var(--paper)] text-[var(--ink)] shadow-2xs" : ""}
					>
						Все карты ({metrics.totalVisitsCount})
					</DenteButton>
				</div>

				{/* Search Input */}
				<div style={{ position: "relative", minWidth: "260px" }}>
					<input
						type="text"
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
						placeholder="Поиск по пациенту, врачу или МКБ..."
						style={{
							width: "100%",
							padding: "8px 12px 8px 32px",
							borderRadius: "8px",
							border: "1px solid var(--line, #cbd5e1)",
							background: "var(--paper, #ffffff)",
							color: "var(--ink, #0f172a)",
							fontSize: "13px",
							outline: "none",
							boxSizing: "border-box",
						}}
					/>
					<Filter
						size={14}
						style={{
							position: "absolute",
							left: "10px",
							top: "50%",
							transform: "translateY(-50%)",
							color: "var(--ink-2, #64748b)",
						}}
					/>
				</div>
			</div>

			{/* Error Alert */}
			{error && (
				<div
					style={{
						padding: "12px 16px",
						borderRadius: "8px",
						background: "rgba(239, 68, 68, 0.1)",
						border: "1px solid var(--bad, #ef4444)",
						color: "var(--bad, #ef4444)",
						fontSize: "13px",
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
					}}
				>
					<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
						<AlertCircle size={16} />
						<span>{error}</span>
					</div>
					<DenteButton
						type="button"
						variant="destructive-ghost"
						size="sm"
						onClick={loadVisits}
						className="underline font-semibold"
					>
						Повторить
					</DenteButton>
				</div>
			)}

			{/* ───────────────────────────────────────────────────────────────── */}
			{/* TIER 3: VISITS LIST & INTERACTIVE AUDIT CARDS */}
			{/* ───────────────────────────────────────────────────────────────── */}
			{filteredVisits.length === 0 ? (
				<EmptyState
					icon={<CheckCircle2 size={36} />}
					title="Нет записей в выбранной категории"
					description="Все карты пациентов проверены и соответствуют клиническим стандартам."
					glass={false}
				/>
			) : (
				<div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
					{filteredVisits.map((visit) => (
						<EmkVisitCard
							key={visit.id}
							visit={visit}
							isExpanded={expandedVisitId === visit.id}
							submittingId={submittingId}
							onToggleExpand={() =>
								setExpandedVisitId(
									expandedVisitId === visit.id ? null : visit.id,
								)
							}
							onApprove={handleApprove}
							onReject={setRejectionTarget}
						/>
					))}
				</div>
			)}

			{/* Rejection Remarks Modal */}
			{rejectionTarget && (
				<EmkVisitHandoffModal
					visit={rejectionTarget}
					isOpen={Boolean(rejectionTarget)}
					onClose={() => setRejectionTarget(null)}
					onSubmit={handleRejectSubmit}
					isSubmitting={submittingId === rejectionTarget.id}
				/>
			)}
		</div>
	);
}
