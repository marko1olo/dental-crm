import React, { useState, useCallback } from "react";
import { Zap, Activity, MessageSquare, SlidersHorizontal, CheckCircle2, ShieldAlert } from "lucide-react";
import type { EffectiveClinicMaterialStack } from "@dental/shared/settings";
import type { SurgicalServiceItem, SurgicalOperationNorm } from "../../surgery/surgeryCatalogData";
import { useEffectiveMaterialStack } from "../../../hooks/useEffectiveMaterialStack";
import { getSurgicalCatalogServices, dispatchSurgicalServicesToInvoice } from "../../surgery/surgeryCatalogData";
import { MobileBottomSheet } from "../../mobile/MobileBottomSheet";
import { triggerHaptic } from "../../../native/mobileBridge";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { copyToClinicClipboard } from "../../ui/CopyableValue";

export interface VisitSurgeryPerioBarProps {
	readonly effectiveTooth: number | null;
	readonly norm: SurgicalOperationNorm;
	readonly onApplyProtocolText: (text: string) => void;
	readonly onAddToInvoice?: ((services: readonly SurgicalServiceItem[]) => void) | undefined;
	readonly materialStack?: EffectiveClinicMaterialStack | undefined;
}

const SOFT_TISSUE_TECHNIQUES = [
	{ id: "fgg", label: "СДТ с нёба (FGG)", short: "СДТ" },
	{ id: "ctg", label: "ССТ субэпителиальный (CTG)", short: "ССТ" },
	{ id: "caf", label: "CAF по Зуккелли", short: "CAF" },
	{ id: "tunnel", label: "Туннельная пластика", short: "Туннель" },
	{ id: "flap", label: "Лоскутная операция / кюретаж", short: "Лоскут" },
] as const;

const PERIO_SUTURE_OPTIONS = [
	{ id: "polypropylene_6-0", label: "Нить полипропиленовая 6-0" },
	{ id: "polypropylene_7-0", label: "Нить полипропиленовая 7-0" },
	{ id: "pga_5-0", label: "Нить рассасывающаяся ПГА 5-0" },
	{ id: "polyglactin_5-0", label: "Нить рассасывающаяся полиглактин 5-0" },
] as const;

export const VisitSurgeryPerioBar: React.FC<VisitSurgeryPerioBarProps> = ({
	effectiveTooth,
	norm,
	onApplyProtocolText,
	onAddToInvoice,
	materialStack: overrideMaterialStack,
}) => {
	const { stack: effectiveMaterialStack } = useEffectiveMaterialStack({
		overrideStack: overrideMaterialStack,
	});
	const clinicSuture = effectiveMaterialStack.sutures ?? "";
	const isEmergency = norm.category === "emergency";
	const [selectedTechnique, setSelectedTechnique] = useState<string>(
		norm.id.includes("ctg")
			? "ctg"
			: norm.id.includes("fgg")
				? "fgg"
				: norm.id.includes("caf")
					? "caf"
					: norm.id.includes("tunnel")
						? "tunnel"
						: "flap",
	);
	const [manualSuture, setManualSuture] = useState<string | null>(null);
	const selectedSuture = manualSuture ?? clinicSuture;
	const hasCustomClinicSuture =
		clinicSuture.length > 0 &&
		!PERIO_SUTURE_OPTIONS.some((sut) => sut.label === clinicSuture);
	const [isMobileSheetOpen, setIsMobileSheetOpen] = useState<boolean>(false);
	const [isRubberDrainActive, setIsRubberDrainActive] = useState<boolean>(true);

	const handleApplyUncomplicatedNorm = useCallback(() => {
		triggerHaptic("success");
		onApplyProtocolText(norm.standardProtocolTextRu);
		showToast(
			isEmergency
				? "✓ Норма периостотомии: дренаж установлен, экссудат эвакуирован, гемостаз полный"
				: selectedSuture
					? `✓ Физиологическая норма: ${norm.shortBadge}, швы ${selectedSuture} без натяжения, гемостаз полный`
					: `✓ Физиологическая норма: ${norm.shortBadge}, гемостаз полный`,
			"success",
		);
	}, [isEmergency, norm, onApplyProtocolText, selectedSuture]);

	const handleAddServicesToInvoice = useCallback(() => {
		triggerHaptic("selection");
		const services = getSurgicalCatalogServices(norm, effectiveTooth);
		dispatchSurgicalServicesToInvoice({
			norm,
			toothFdi: effectiveTooth,
			customServices: services,
			onAddToInvoice,
		});
		showToast(`Услуги «${norm.title}» добавлены в смету`, "success");
	}, [effectiveTooth, norm, onAddToInvoice]);

	const handleCopyPatientMemo = useCallback(() => {
		triggerHaptic("selection");
		const toothStr = effectiveTooth !== null ? `область зуба #${effectiveTooth}` : "область операции";
		const memo = isEmergency
			? `ПАМЯТКА ПАЦИЕНТУ ПОСЛЕ ПЕРИОСТОТОМИИ (${toothStr})\n\n` +
				"1. ДРЕНАЖ: В ране установлен резиновый выпускник. Не вытягивать и не трогать языком!\n" +
				"2. НЕ ГРЕТЬ ЩЕКУ: Категорически запрещены грелки, компрессы, бани и горячая ванна.\n" +
				"3. РОТОВЫЕ ВАННОЧКИ: С антисептиком (хлоргексидин 0.05%) 4–5 раз в день.\n" +
				"4. ХОЛОД: Сухой холод к щеке на 15 минут каждые 2 часа в первый день.\n" +
				"5. ЯВКА: Обязательный осмотр завтра для ревизии раны и смены дренажа."
			: `ПАМЯТКА ПАЦИЕНТУ ПОСЛЕ ПЛАСТИКИ ДЕСНЫ / МЯГКИХ ТКАНЕЙ (${toothStr})\n\n` +
				"1. ПОКОЙ ДЕСНЫ: Категорически не оттягивать губу и не трогать языком оперированную зону.\n" +
				"2. ГИГИЕНА: Не чистить оперированные зубы жёсткой щёткой 14 дней. Пассивные ванночки с 0.05% хлоргексидином.\n" +
				"3. ДИЕТА: Мягкая протертая пища комфортной температуры, исключить острое и солёное.\n" +
				"4. ХОЛОД: Сухой холод в первые сутки на 15 мин с перерывами 30 мин.\n" +
				"5. ШВЫ: Наложен микрохирургический шов. Снятие швов через 12–14 дней.";

		void copyToClinicClipboard(memo).then((ok) => {
			if (!ok) {
				showToast("Не удалось скопировать памятку пациенту в буфер обмена", "error", 3500);
				return;
			}
			showToast("Памятка пациенту скопирована в буфер обмена", "success");
		});
	}, [effectiveTooth, isEmergency]);

	const renderControls = () => (
		<div className="space-y-3 text-xs">
			{isEmergency ? (
				<div className="space-y-1.5" data-testid="emergency-controls">
					<span className="text-[11px] font-bold text-[var(--muted)]">Экстренная тактика и дренирование:</span>
					<div className="flex items-center gap-2 flex-wrap">
						<DenteButton
							type="button"
							variant={isRubberDrainActive ? "primary" : "secondary"}
							size="sm"
							onClick={() => setIsRubberDrainActive(!isRubberDrainActive)}
							className="max-md:min-h-[44px]"
							data-testid="btn-toggle-rubber-drain"
							leftIcon={isRubberDrainActive ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : undefined}
						>
							<span>Резиновый ленточный выпускник (дренаж)</span>
						</DenteButton>
						<span className="text-[11px] text-[var(--muted)]">Антисептическая обработка хлоргексидином 0.05%</span>
					</div>
				</div>
			) : (
				<div className="space-y-2" data-testid="perio-technique-controls">
					<div className="space-y-1.5">
						<span className="text-[11px] font-bold text-[var(--muted)]">Методика пластики мягких тканей:</span>
						<div className="flex items-center gap-2 flex-wrap" role="toolbar" aria-label="Методики пластики десны">
							{SOFT_TISSUE_TECHNIQUES.map((tech) => {
								const isSel = selectedTechnique === tech.id;
								return (
									<DenteButton
										key={tech.id}
										type="button"
										variant={isSel ? "primary" : "secondary"}
										size="sm"
										onClick={() => setSelectedTechnique(tech.id)}
										className="max-md:min-h-[44px]"
										data-testid={`btn-technique-${tech.id}`}
										leftIcon={isSel ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : undefined}
									>
										<span>{tech.label}</span>
									</DenteButton>
								);
							})}
						</div>
					</div>

					<div className="space-y-1.5">
						<span className="text-[11px] font-bold text-[var(--muted)]">Микрохирургический шовный материал:</span>
						<div className="flex items-center gap-2 flex-wrap">
							{hasCustomClinicSuture ? (
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									aria-pressed={selectedSuture === clinicSuture}
									onClick={() => setManualSuture(clinicSuture)}
									className={`max-md:min-h-[44px] ${
										selectedSuture === clinicSuture
											? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)]"
											: ""
									}`}
									data-testid="btn-suture-clinic-default"
									leftIcon={selectedSuture === clinicSuture ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : undefined}
								>
									<span>{clinicSuture}</span>
								</DenteButton>
							) : null}
							{PERIO_SUTURE_OPTIONS.map((sut) => {
								const isSel = selectedSuture === sut.label;
								return (
									<DenteButton
										key={sut.id}
										type="button"
										variant={isSel ? "primary" : "secondary"}
										size="sm"
										aria-pressed={isSel}
										onClick={() => setManualSuture(sut.label)}
										className="max-md:min-h-[44px]"
										data-testid={`btn-suture-${sut.id}`}
										leftIcon={isSel ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : undefined}
									>
										<span>{sut.label}</span>
									</DenteButton>
								);
							})}
						</div>
					</div>
				</div>
			)}
		</div>
	);

	return (
		<div
			className="p-3.5 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-3 overflow-x-clip max-w-full"
			data-testid="visit-surgery-perio-bar"
		>
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-1.5 text-xs font-bold text-[var(--primary-text)]">
					{isEmergency ? <ShieldAlert size={16} /> : <Activity size={16} />}
					<span>{isEmergency ? "Экстренная хирургическая помощь:" : "Пародонтальная хирургия и пластика мягких тканей:"}</span>
					<span className="px-2 py-0.5 rounded-md bg-[var(--paper)] border border-[var(--line)] text-[11px] font-semibold text-[var(--ink)]">
						{norm.shortBadge}
					</span>
				</div>

				<div className="flex items-center gap-2 flex-wrap">
					<DenteButton
						type="button"
						variant="secondary"
						onClick={() => {
							triggerHaptic("selection");
							setIsMobileSheetOpen(true);
						}}
						className="sm:hidden max-md:min-h-[44px] border-[var(--primary)] text-[var(--primary-text)]"
						data-testid="btn-open-perio-mobile-sheet"
						title="Открыть параметры операции в шторке"
						leftIcon={<SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Параметры</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="primary"
						onClick={handleApplyUncomplicatedNorm}
						className="max-md:min-h-[44px]"
						data-testid="btn-uncomplicated-perio-norm"
						title={
							isEmergency
								? "Норма периостотомии: дренаж установлен, гемостаз полный"
								: "Физиологическая норма: протокол применён, швы наложены, гемостаз полный"
						}
						leftIcon={<Zap className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>
							{isEmergency
								? "Норма периостотомии: дренаж установлен, гемостаз полный"
								: "Норма операции: лоскут адаптирован, швы без натяжения, гемостаз полный"}
						</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						onClick={handleCopyPatientMemo}
						className="max-md:min-h-[44px]"
						data-testid="btn-copy-perio-post-op-memo"
						title="Скопировать памятку пациенту для мессенджера"
						leftIcon={<MessageSquare className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
					>
						<span>Памятка пациенту</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						onClick={handleAddServicesToInvoice}
						className="max-md:min-h-[44px]"
						data-testid="btn-perio-bar-add-to-invoice"
						title="Добавить хирургические услуги в смету визита"
					>
						<span>В смету</span>
					</DenteButton>
				</div>
			</div>

			{renderControls()}

			<MobileBottomSheet
				isOpen={isMobileSheetOpen}
				onClose={() => setIsMobileSheetOpen(false)}
				title={effectiveTooth !== null ? `${norm.title} (#${effectiveTooth})` : norm.title}
				subtitle="Параметры операции, швы и тактика"
				testId="perio-bottom-sheet"
				footer={
					<div className="flex items-center gap-2 w-full">
						<DenteButton
							type="button"
							variant="primary"
							size="lg"
							onClick={() => {
								handleAddServicesToInvoice();
								setIsMobileSheetOpen(false);
							}}
							className="flex-1 min-h-[48px]"
							data-testid="btn-mobile-apply-perio-sheet"
						>
							Применить в протокол и смету
						</DenteButton>
					</div>
				}
			>
				<div className="p-1 space-y-4">
					{renderControls()}
				</div>
			</MobileBottomSheet>
		</div>
	);
};

export default VisitSurgeryPerioBar;
