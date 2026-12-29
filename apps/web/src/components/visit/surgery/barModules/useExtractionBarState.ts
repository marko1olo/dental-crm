import { useState, useEffect, useCallback } from "react";
import type { EffectiveClinicMaterialStack } from "@dental/shared/settings";
import { useEffectiveMaterialStack } from "../../../../hooks/useEffectiveMaterialStack";
import { showToast } from "../../../GlobalToast";
import { copyToClinicClipboard } from "../../../ui/CopyableValue";
import {
	buildStandardExtractionProtocolText,
	buildPostExtractionMemoText,
	getExtractionSurgicalServices,
	dispatchSurgicalServicesToInvoice,
	type ExtractionComplexity,
	type SurgicalHemostasisMethod,
	type SurgicalServiceItem,
} from "../../../surgery/surgeryCatalogData";

export interface UseExtractionBarStateParams {
	readonly effectiveTooth: number | null;
	readonly patientName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly onApplyProtocolText: (text: string) => void;
	readonly onAddToInvoice?: ((services: readonly SurgicalServiceItem[]) => void) | undefined;
	readonly materialStack?: EffectiveClinicMaterialStack | undefined;
}

export function useExtractionBarState({
	effectiveTooth,
	patientName = "",
	doctorName = "",
	onApplyProtocolText,
	onAddToInvoice,
	materialStack: overrideMaterialStack,
}: UseExtractionBarStateParams) {
	const { stack: effectiveMaterialStack } = useEffectiveMaterialStack({
		overrideStack: overrideMaterialStack,
	});
	const clinicSuture = effectiveMaterialStack.sutures ?? "";
	const [complexity, setComplexity] = useState<ExtractionComplexity>("simple");
	const [selectedHemostasis, setSelectedHemostasis] = useState<SurgicalHemostasisMethod[]>(["alvogyl", "tampon"]);
	const [manualSuture, setManualSuture] = useState<string | null>(null);
	const sutureMaterial = manualSuture ?? clinicSuture;
	const [isMobileSheetOpen, setIsMobileSheetOpen] = useState<boolean>(false);
	const [isMobile, setIsMobile] = useState<boolean>(typeof window !== "undefined" && window.innerWidth < 768);

	useEffect(() => {
		const handleResize = () => setIsMobile(typeof window !== "undefined" && window.innerWidth < 768);
		window.addEventListener("resize", handleResize);
		return () => window.removeEventListener("resize", handleResize);
	}, []);

	const toggleHemostasis = useCallback((method: SurgicalHemostasisMethod) => {
		setSelectedHemostasis((prev) => {
			const next = prev.includes(method) ? prev.filter((m) => m !== method) : [...prev, method];
			onApplyProtocolText(buildStandardExtractionProtocolText({
				...(effectiveTooth !== null ? { toothFdi: effectiveTooth } : {}), complexity, hemostasis: next, sutureMaterial, postOpXray: true,
			}));
			return next;
		});
	}, [complexity, effectiveTooth, onApplyProtocolText, sutureMaterial]);

	const handleComplexityChange = useCallback((newComplexity: ExtractionComplexity) => {
		setComplexity(newComplexity);
		onApplyProtocolText(buildStandardExtractionProtocolText({
			...(effectiveTooth !== null ? { toothFdi: effectiveTooth } : {}), complexity: newComplexity, hemostasis: selectedHemostasis, sutureMaterial, postOpXray: true,
		}));
		const services = getExtractionSurgicalServices({
			complexity: newComplexity, ...(effectiveTooth !== null ? { toothFdi: effectiveTooth } : {}), hemostasis: selectedHemostasis, sutureMaterial,
		});
		dispatchSurgicalServicesToInvoice({ toothFdi: effectiveTooth, customServices: services, onAddToInvoice });
		const titleLabel = newComplexity === "simple" ? "Простое (A16.07.001)" : newComplexity === "complex" ? "Сложное (A16.07.001.001)" : "Ретинированное (A16.07.001.002)";
		showToast(`Сложность: ${titleLabel} · Добавлено в смету`, "info");
	}, [effectiveTooth, onAddToInvoice, onApplyProtocolText, selectedHemostasis, sutureMaterial]);

	const handleAddServicesToInvoice = useCallback(() => {
		const services = getExtractionSurgicalServices({
			complexity, ...(effectiveTooth !== null ? { toothFdi: effectiveTooth } : {}), hemostasis: selectedHemostasis, sutureMaterial,
		});
		dispatchSurgicalServicesToInvoice({ toothFdi: effectiveTooth, customServices: services, onAddToInvoice });
		const hasAnyPrice = services.some(
			(s) => s.priceKopecks !== undefined || s.suggestedPriceRub !== undefined || (s.priceRub || 0) > 0,
		);
		const totalRub = services.reduce((acc, s) => acc + (s.priceRub || 0) * (s.quantity || 1), 0);
		if (!hasAnyPrice) {
			showToast(
				effectiveTooth !== null
					? `Услуги удаления (#${effectiveTooth}) добавлены в смету — укажите цены вручную`
					: "Услуги удаления добавлены в смету — укажите цены вручную",
				"info",
			);
			return;
		}
		showToast(
			effectiveTooth !== null
				? `Услуги удаления (#${effectiveTooth}) на сумму ${totalRub.toLocaleString("ru-RU")} ₽ начислены в смету`
				: `Услуги удаления на сумму ${totalRub.toLocaleString("ru-RU")} ₽ начислены в смету`,
			"success",
		);
	}, [complexity, effectiveTooth, onAddToInvoice, selectedHemostasis, sutureMaterial]);

	const handleApplyUncomplicatedNorm = useCallback(() => {
		const uncomplicatedHemo: SurgicalHemostasisMethod[] = ["alvogyl", "hemostatic_sponge", "vicryl_suture", "tampon"];
		const normSuture = sutureMaterial || clinicSuture || "ПГА 4-0";
		onApplyProtocolText(buildStandardExtractionProtocolText({
			...(effectiveTooth !== null ? { toothFdi: effectiveTooth } : {}), complexity, hemostasis: uncomplicatedHemo, sutureMaterial: normSuture, postOpXray: true,
		}));
		setSelectedHemostasis(uncomplicatedHemo);
		setManualSuture(normSuture);
		const services = getExtractionSurgicalServices({
			complexity, ...(effectiveTooth !== null ? { toothFdi: effectiveTooth } : {}), hemostasis: uncomplicatedHemo, sutureMaterial: normSuture,
		});
		dispatchSurgicalServicesToInvoice({ toothFdi: effectiveTooth, customServices: services, onAddToInvoice });
		showToast("✓ Физиологическая норма: Протокол без осложнений / Лунка ушита / Гемостаз полный", "success");
	}, [clinicSuture, complexity, effectiveTooth, onAddToInvoice, onApplyProtocolText, sutureMaterial]);

	const handleCopyPatientMemo = useCallback(() => {
		const memo = buildPostExtractionMemoText({
			patientName, toothFdi: effectiveTooth ?? undefined, doctorName, complexity,
			hasSutures: selectedHemostasis.includes("vicryl_suture") || complexity !== "simple", sutureRemovalDays: 7,
		});
		void copyToClinicClipboard(memo).then((ok) => {
			if (!ok) {
				showToast("Не удалось скопировать памятку пациенту в буфер обмена", "error", 3500);
				return;
			}
			showToast("Памятка пациенту после удаления скопирована в буфер (WhatsApp / SMS)", "success");
		});
	}, [complexity, doctorName, effectiveTooth, patientName, selectedHemostasis]);

	const handleSelectSuture = useCallback((suture: string) => {
		setManualSuture(suture);
		onApplyProtocolText(buildStandardExtractionProtocolText({
			...(effectiveTooth !== null ? { toothFdi: effectiveTooth } : {}), complexity, hemostasis: selectedHemostasis, sutureMaterial: suture, postOpXray: true,
		}));
	}, [complexity, effectiveTooth, onApplyProtocolText, selectedHemostasis]);

	return {
		complexity, selectedHemostasis, sutureMaterial, clinicSuture, isMobileSheetOpen, isMobile,
		setIsMobileSheetOpen, toggleHemostasis, handleComplexityChange, handleAddServicesToInvoice,
		handleApplyUncomplicatedNorm, handleCopyPatientMemo, handleSelectSuture,
	};
}
