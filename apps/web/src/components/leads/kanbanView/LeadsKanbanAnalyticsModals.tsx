/**
 * DENTE Dental CRM — Leads Kanban Analytics & Leak Modals
 * Mandate 8b (<= 120 lines)
 */

import React from "react";
import { lazy, Suspense } from "react";
import { OverlayLoadingFallback } from "../../../app/orchestratorModules/OverlayLoadingFallback";
import type { Lead } from "../../../store/leadsStore";

const LeadsFunnelAnalyticsModal = lazy(() =>
	import("../LeadsFunnelAnalyticsModal").then((module) => ({
		default: module.LeadsFunnelAnalyticsModal,
	})),
);

const PatientRecallsHubModal = lazy(() =>
	import("../../recalls/PatientRecallsHubModal").then((module) => ({
		default: module.PatientRecallsHubModal,
	})),
);

interface LeadsKanbanAnalyticsModalsProps {
	leads: Lead[];
	isAnalyticsOpen: boolean;
	onCloseAnalytics: () => void;
	isLeakDetectorOpen: boolean;
	onCloseLeakDetector: () => void;
	onOpenLeakDetector: () => void;
}

export const LeadsKanbanAnalyticsModals: React.FC<
	LeadsKanbanAnalyticsModalsProps
> = ({
	leads,
	isAnalyticsOpen,
	onCloseAnalytics,
	isLeakDetectorOpen,
	onCloseLeakDetector,
	onOpenLeakDetector,
}) => {
	return (
		<>
			{isAnalyticsOpen && (
				<Suspense fallback={<OverlayLoadingFallback label="Открытие аналитики воронки…" />}>
					<LeadsFunnelAnalyticsModal
						isOpen={isAnalyticsOpen}
						onClose={onCloseAnalytics}
						leads={leads}
						onOpenLeakDetector={onOpenLeakDetector}
					/>
				</Suspense>
			)}

			{isLeakDetectorOpen && (
				<Suspense fallback={<OverlayLoadingFallback label="Открытие профосмотров…" />}>
					<PatientRecallsHubModal
						isOpen={isLeakDetectorOpen}
						onClose={onCloseLeakDetector}
					/>
				</Suspense>
			)}
		</>
	);
};
