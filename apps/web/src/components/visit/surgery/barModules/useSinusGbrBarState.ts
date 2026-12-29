import { useState, useEffect, useCallback } from "react";
import type { EffectiveClinicMaterialStack } from "@dental/shared/settings";
import { useEffectiveMaterialStack } from "../../../../hooks/useEffectiveMaterialStack";
import { showToast } from "../../../GlobalToast";
import {
	getSinusGbrSurgicalServices,
	dispatchSurgicalServicesToInvoice,
	type SurgicalServiceItem,
} from "../../../surgery/surgeryCatalogData";

export interface UseSinusGbrBarStateParams {
	readonly effectiveTooth: number | null;
	readonly isClosedSinus?: boolean | undefined;
	readonly onApplyProtocolText: (text: string) => void;
	readonly onAddToInvoice?: ((services: readonly SurgicalServiceItem[]) => void) | undefined;
	readonly materialStack?: EffectiveClinicMaterialStack | undefined;
}

export function useSinusGbrBarState({
	effectiveTooth,
	isClosedSinus = false,
	onApplyProtocolText,
	onAddToInvoice,
	materialStack: overrideMaterialStack,
}: UseSinusGbrBarStateParams) {
	const { stack: effectiveMaterialStack } = useEffectiveMaterialStack({
		overrideStack: overrideMaterialStack,
	});
	const clinicGraft = effectiveMaterialStack.boneGraft ?? "";
	const clinicMembrane = effectiveMaterialStack.barrierMembrane ?? "";
	const clinicSuture = effectiveMaterialStack.sutures ?? "";

	const [manualGraft, setManualGraft] = useState<string | null>(null);
	const [manualMembrane, setManualMembrane] = useState<string | null>(null);
	const [hasPins, setHasPins] = useState<boolean>(!isClosedSinus);
	const [manualSuture, setManualSuture] = useState<string | null>(null);
	const selectedGraft = manualGraft ?? clinicGraft;
	const selectedMembrane = manualMembrane ?? (isClosedSinus ? "Без мембраны" : clinicMembrane);
	const sutureMaterial = manualSuture ?? clinicSuture;
	const [isMobileSheetOpen, setIsMobileSheetOpen] = useState<boolean>(false);
	const [isMobile, setIsMobile] = useState<boolean>(
		typeof window !== "undefined" && window.innerWidth < 768,
	);

	useEffect(() => {
		const handleResize = () => {
			setIsMobile(typeof window !== "undefined" && window.innerWidth < 768);
		};
		window.addEventListener("resize", handleResize);
		return () => window.removeEventListener("resize", handleResize);
	}, []);

	const buildGbrProtocolText = useCallback((
		graft: string, membrane: string, pins: boolean, suture: string,
	) => {
		const toothStr = effectiveTooth !== null ? `области зуба #${effectiveTooth}` : "области операции";
		const effectiveGraftText = graft.trim() || "остеопластический гранулят";
		const effectiveSutureText = suture.trim() || "ПГА 4-0";
		if (isClosedSinus) {
			return (
				`Инфильтрационная анестезия: артикаин 4% с эпинефрином 1:100 000 — 1.7 мл. Разрез по гребню альвеолярного отростка в ${toothStr}, отслоен слизисто-надкостничный лоскут. Пилотное препарирование костного ложа фрезами с обильным охлаждением физраствором с недоходом до дна пазухи 1 мм. Трансальвеолярная элевация дна верхнечелюстного синуса остеотомами Саммерса (закрытый синус-лифтинг). Целостность мембраны Шнайдера подтверждена пробой Вальсальвы (носоротовой тест отрицательный). Внесение остеопластического материала: ${effectiveGraftText}. Установка дентального имплантата. Установка формирователя десны / винта-заглушки. Ушивание раны шовным материалом ${effectiveSutureText} без натяжения. Гемостаз полный. Рекомендации даны.`
			);
		}
		const pinsText = pins ? "Барьерная мембрана фиксирована титановыми пинами (2 шт). " : "";
		const trimmedMembrane = membrane.trim();
		const membraneText = trimmedMembrane && trimmedMembrane !== "Без мембраны"
			? `Уложена барьерная мембрана ${trimmedMembrane}. ${pinsText}`
			: "";
		return (
			`Инфильтрационная анестезия: артикаин 4% с эпинефрином 1:100 000 — 1.7 мл. Трапециевидный разрез в боковом отделе верхней челюсти в ${toothStr}, скелетирование передне-боковой стенки верхнечелюстного синуса. Формирование латерального окна пьезотомом. Аккуратная элевация мембраны Шнайдера без перфорации. Субантральное пространство заполнено остеопластическим материалом: ${effectiveGraftText}. ${membraneText}Послойное ушивание раны шовным материалом ${effectiveSutureText} без натяжения. Гемостаз полный. Рекомендации даны (сосудосуживающие капли в нос 5 дней, не чихать с закрытым ртом, антибиотикотерапия).`
		);
	}, [effectiveTooth, isClosedSinus]);

	const handleGraftSelect = useCallback((graft: string) => {
		setManualGraft(graft);
		const text = buildGbrProtocolText(graft, selectedMembrane, hasPins, sutureMaterial);
		onApplyProtocolText(text);
	}, [buildGbrProtocolText, hasPins, onApplyProtocolText, selectedMembrane, sutureMaterial]);

	const handleMembraneSelect = useCallback((membrane: string) => {
		setManualMembrane(membrane);
		const text = buildGbrProtocolText(selectedGraft, membrane, hasPins, sutureMaterial);
		onApplyProtocolText(text);
	}, [buildGbrProtocolText, hasPins, onApplyProtocolText, selectedGraft, sutureMaterial]);

	const togglePins = useCallback(() => {
		const nextPins = !hasPins;
		setHasPins(nextPins);
		const text = buildGbrProtocolText(selectedGraft, selectedMembrane, nextPins, sutureMaterial);
		onApplyProtocolText(text);
	}, [buildGbrProtocolText, hasPins, onApplyProtocolText, selectedGraft, selectedMembrane, sutureMaterial]);

	const handleAddServicesToInvoice = useCallback(() => {
		const services = getSinusGbrSurgicalServices({
			isClosedSinus, ...(effectiveTooth !== null ? { toothFdi: effectiveTooth } : {}), membrane: selectedMembrane, hasPins,
		});
		dispatchSurgicalServicesToInvoice({ toothFdi: effectiveTooth, customServices: services, onAddToInvoice });
		const hasAnyPrice = services.some(
			(s) => s.priceKopecks !== undefined || s.suggestedPriceRub !== undefined || (s.priceRub || 0) > 0,
		);
		const totalRub = services.reduce((acc, s) => acc + (s.priceRub || 0) * (s.quantity || 1), 0);
		if (!hasAnyPrice) {
			showToast(
				effectiveTooth !== null
					? `Услуги костной пластики (#${effectiveTooth}) добавлены в смету — укажите цены вручную`
					: "Услуги костной пластики добавлены в смету — укажите цены вручную",
				"info",
			);
			return;
		}
		showToast(
			effectiveTooth !== null
				? `Услуги костной пластики (#${effectiveTooth}) на сумму ${totalRub.toLocaleString("ru-RU")} ₽ начислены в смету`
				: `Услуги костной пластики на сумму ${totalRub.toLocaleString("ru-RU")} ₽ начислены в смету`,
			"success",
		);
	}, [effectiveTooth, hasPins, isClosedSinus, onAddToInvoice, selectedMembrane]);

	const handleApplyUncomplicatedGbrNorm = useCallback(() => {
		const graft = selectedGraft || clinicGraft || "ксеногенный гранулят 0.5 см³";
		const membrane = isClosedSinus
			? "Без мембраны"
			: (selectedMembrane || clinicMembrane || "Резорбируемая коллагеновая мембрана 25×25 мм");
		const pins = !isClosedSinus;
		const suture = sutureMaterial || clinicSuture || "ПГА 4-0";
		setManualGraft(graft);
		setManualMembrane(membrane);
		setHasPins(pins);
		setManualSuture(suture);

		const text = buildGbrProtocolText(graft, membrane, pins, suture);
		onApplyProtocolText(text);

		const services = getSinusGbrSurgicalServices({
			isClosedSinus, ...(effectiveTooth !== null ? { toothFdi: effectiveTooth } : {}), membrane, hasPins: pins,
		});
		dispatchSurgicalServicesToInvoice({ toothFdi: effectiveTooth, customServices: services, onAddToInvoice });
		showToast("✓ Физиологическая норма: Субантральная аугментация выполнена, мембрана Шнайдера интактна, гемостаз полный", "success");
	}, [buildGbrProtocolText, clinicGraft, clinicMembrane, clinicSuture, effectiveTooth, isClosedSinus, onAddToInvoice, onApplyProtocolText, selectedGraft, selectedMembrane, sutureMaterial]);

	return {
		selectedGraft, selectedMembrane, hasPins, sutureMaterial, clinicGraft, clinicMembrane, isMobileSheetOpen, isMobile,
		setIsMobileSheetOpen, handleGraftSelect, handleMembraneSelect, togglePins,
		handleAddServicesToInvoice, handleApplyUncomplicatedGbrNorm,
	};
}
