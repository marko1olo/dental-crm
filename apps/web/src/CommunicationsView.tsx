import { lazy, Suspense } from "react";
import { ArrowLeft } from "lucide-react";
import {
	CommunicationsActiveChatPane,
	CommunicationsChannelFilterBar,
	CommunicationsMobilePane,
	useCommunicationsViewController,
} from "./components/communications/communicationsViewModules";
import type { CommunicationsViewProps } from "./components/communications/communicationsViewModules";
import { DenteButton } from "./components/ui";
import { InlinePanelLoadingFallback } from "./app/orchestratorModules/OverlayLoadingFallback";
import { emitClinicEvent } from "./lib/clinicEventBus";

const OmnichannelOperatorDesk = lazy(() =>
	import("./components/chat/OmnichannelOperatorDesk").then((module) => ({
		default: module.OmnichannelOperatorDesk,
	})),
);

export type { CommunicationsViewProps };

export function CommunicationsView(
	rawProps?: Partial<CommunicationsViewProps>,
) {
	const ctrl = useCommunicationsViewController(rawProps);

	if (ctrl.isMobile) {
		if (ctrl.activeSection === "omnichannel") {
			return (
				<div className="w-full max-w-full overflow-x-clip h-[calc(100dvh-196px)] bg-[var(--paper)] p-1.5 box-border flex flex-col gap-1" data-testid="communications-view">
					<div className="flex items-center justify-between pb-2 border-b border-[var(--line)] shrink-0 gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={() => ctrl.setActiveSection("tasks")}
							className="max-md:min-h-[44px] max-md:h-11 shrink-0"
							leftIcon={<ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							Задачи
						</DenteButton>
						<span className="text-sm font-semibold text-[var(--ink)]">Диалоги</span>
					</div>
					<div className="flex-1 min-h-0 overflow-hidden">
						<Suspense fallback={<InlinePanelLoadingFallback label="Загрузка диалогов…" />}>
							<OmnichannelOperatorDesk />
						</Suspense>
					</div>
				</div>
			);
		}
		return <CommunicationsMobilePane ctrl={ctrl} />;
	}

	return (
		<div
			className="communications-panel w-full max-w-full overflow-x-clip border-0 bg-transparent shadow-none p-0"
			id="communications"
			data-testid="communications-view"
		>
			<CommunicationsChannelFilterBar
				activeSection={ctrl.activeSection}
				onSelectSection={ctrl.setActiveSection}
				onOpenRecallsHub={() => {
					ctrl.setIsOmnichannelHubOpen(false);
					emitClinicEvent("patient:open-recalls-hub");
				}}
				onOpenOmnichannelHub={() => {
					ctrl.setIsRecallsHubOpen(false);
					ctrl.setActiveSection("omnichannel");
				}}
				onGoToSchedule={ctrl.onGoToSchedule}
				isMoreMenuOpen={ctrl.isMoreMenuOpen}
				onToggleMoreMenu={() => ctrl.setIsMoreMenuOpen((prev) => !prev)}
				onCloseMoreMenu={() => ctrl.setIsMoreMenuOpen(false)}
			/>

			<CommunicationsActiveChatPane ctrl={ctrl} />
		</div>
	);
}

export default CommunicationsView;
