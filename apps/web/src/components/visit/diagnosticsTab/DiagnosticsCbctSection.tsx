import { formatKopecksToRub } from "@dental/shared";
import { Activity, ExternalLink, Image as ImageIcon, Receipt, Scan } from "lucide-react";
import React from "react";
import { addCbctToFinanceAndPlan } from "../../radiology/ctImplantIntegrationBridge";
import { resolveRadiologyPrice } from "../../radiology/radiologyPriceSource";
import { STATUTORY_CBCT_804N } from "../../radiology/implantBridge/implantBridgeTypes";
import { routeOpenCbctPopout } from "../../../utils/runtimeRouter";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";

export interface DiagnosticsCbctSectionProps {
	isVisible: boolean;
	visitPatientId: string | null;
	visitPatientName: string | null;
	activePatientId?: string | undefined;
	activePatientFullName?: string | undefined;
	initialToothNumber: number | null | undefined;
	doctorName?: string | undefined;
	cbctMenuRef: React.RefObject<HTMLDivElement | null>;
	onOpenRadiologyReferral: () => void;
	onOpenDicomViewer: () => void;
	onOpenCtSelector: () => void;
}

export function DiagnosticsCbctSection({
	isVisible,
	visitPatientId,
	visitPatientName,
	activePatientId,
	activePatientFullName,
	initialToothNumber,
	doctorName,
	cbctMenuRef,
	onOpenRadiologyReferral,
	onOpenDicomViewer,
	onOpenCtSelector,
}: DiagnosticsCbctSectionProps) {
	const resolvedCbctPrice = resolveRadiologyPrice(STATUTORY_CBCT_804N.code804n, null);
	const cbctPriceLabel =
		resolvedCbctPrice.priceKopecks !== null && resolvedCbctPrice.priceKopecks > 0
			? formatKopecksToRub(resolvedCbctPrice.priceKopecks)
			: null;
	const cbctAddButtonLabel = cbctPriceLabel
		? `КЛКТ в смету (${cbctPriceLabel})`
		: "КЛКТ в смету";
	const cbctAddButtonTitle = cbctPriceLabel
		? `Добавить услугу КЛКТ (${cbctPriceLabel}) в смету приёма`
		: "Добавить услугу КЛКТ в смету приёма";
	return (
		<div className={isVisible ? "flex flex-col gap-3" : "hidden"}>
			<div
				data-testid="visit-cbct-optg-card"
				className="p-3.5 sm:p-4 rounded-xl bg-[var(--paper-soft)] border border-[var(--line-subtle)] hover:border-[var(--teal-border)] flex flex-col gap-3 shadow-2xs transition-all relative"
			>
				<div className="flex items-start justify-between gap-3 flex-wrap">
					<div className="flex items-start gap-3">
						<div className="w-10 h-10 rounded-xl bg-[var(--paper)] border border-[var(--line-subtle)] text-[var(--teal-text)] flex items-center justify-center shrink-0 shadow-2xs">
							<Activity size={20} />
						</div>
						<div className="min-w-0 flex-1">
							<div className="flex items-center gap-2 flex-wrap">
								<strong className="text-xs sm:text-sm font-bold text-[var(--ink)]">
									3D КЛКТ / ОПТГ панорама
								</strong>
							</div>
							<p className="text-xs text-[var(--muted)] m-0 mt-0.5 leading-snug">
								MPR-срезы, денситометрия Hounsfield, имплантологическая линейка, панорамная реконструкция ОПТГ и направления
							</p>
						</div>
					</div>

					<div className="flex items-center gap-1.5 shrink-0">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onOpenRadiologyReferral}
							className="diag-btn"
							title="Выписать направление на КЛКТ / ОПТГ / ТРГ"
							leftIcon={<Scan className="w-3.5 h-3.5 shrink-0 text-[var(--teal-text)]" />}
						>
							<span>Направление на снимок</span>
						</DenteButton>
					</div>
				</div>

				<div className="p-3 rounded-lg bg-[var(--paper)] border border-[var(--line-subtle)] flex flex-col sm:flex-row items-center justify-between gap-2.5">
					<div className="text-xs text-[var(--ink)]">
						<span className="font-semibold block sm:inline">3D КЛКТ и MPR-просмотр:</span>
						<span className="text-[var(--ink-muted)] ml-0 sm:ml-1">
							Полноэкранный мультипланарный анализ (аксиальный, сагиттальный, корональный срезы).
						</span>
					</div>

					<div className="flex items-center gap-2 w-full sm:w-auto justify-end flex-wrap" ref={cbctMenuRef}>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => {
								addCbctToFinanceAndPlan({
									patientId: visitPatientId ?? activePatientId,
									...(initialToothNumber ? { toothFdi: initialToothNumber } : {}),
									doctorName,
								});
							}}
							data-testid="btn-add-cbct-service-to-visit"
							className="diag-btn-teal-soft"
							title={cbctAddButtonTitle}
							leftIcon={<Receipt className="w-3.5 h-3.5 shrink-0" />}
						>
							<span>{cbctAddButtonLabel}</span>
						</DenteButton>

						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onOpenDicomViewer}
							className="diag-btn"
							title="Просмотр DICOM / КТ-серии"
							leftIcon={<ImageIcon className="w-3.5 h-3.5 shrink-0 text-[var(--teal-text)]" />}
						>
							<span>Просмотр DICOM</span>
						</DenteButton>

						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onOpenCtSelector}
							data-testid="btn-open-ct-selector"
							className="diag-btn"
							title="Открыть селектор КТ: загрузка с диска, второй монитор и просмотр снимков"
							leftIcon={<Scan className="w-3.5 h-3.5 shrink-0 text-[var(--teal-text)]" />}
						>
							<span>КТ-селектор</span>
						</DenteButton>

						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							onClick={onOpenCtSelector}
							data-testid="btn-open-cbct-studio-modal"
							id="open-visit-cbct-studio-btn"
							className="diag-btn-teal"
							title="3D КЛКТ (MPR-срезы и имплантация)"
							leftIcon={<Activity className="w-3.5 h-3.5 shrink-0" />}
						>
							<span>Открыть 3D КЛКТ</span>
						</DenteButton>

						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={async () => {
								const res = await routeOpenCbctPopout({
									...(visitPatientId || activePatientId ? { patientId: visitPatientId ?? activePatientId } : {}),
									...(visitPatientName || activePatientFullName ? { patientName: visitPatientName ?? activePatientFullName } : {}),
									mode: "mpr",
								});
								if (!res.success && res.error === "popup_blocked") {
									showToast("Разрешите всплывающие окна для вывода КТ на второй монитор", "warning");
								}
							}}
							data-testid="btn-open-cbct-popout-window"
							id="open-visit-cbct-popout-btn"
							className="diag-btn"
							title="Вынести 3D КЛКТ в отдельное окно (второй монитор)"
							aria-label="В отдельное окно"
							leftIcon={<ExternalLink className="w-3.5 h-3.5 shrink-0 text-cyan-500" />}
						>
							<span>В окно</span>
						</DenteButton>
					</div>
				</div>
			</div>
		</div>
	);
}
