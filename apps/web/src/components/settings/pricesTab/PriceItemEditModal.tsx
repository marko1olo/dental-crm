/**
 * apps/web/src/components/settings/pricesTab/PriceItemEditModal.tsx
 *
 * Единый канонический SSOT модального окна создания и редактирования услуг клиники (Мандаты 8aq, 8ap, 8e).
 * Объединяет студию каталога и настройки прейскуранта, исключая параллельные клоны и рассинхрон стилей.
 * Стандарты: Apple HIG (тактильный Drag Handle, тач >= 44x44px), WCAG AAA контраст, 0 disabled кнопок.
 */

import { Check } from "lucide-react";
import type React from "react";
import { useId } from "react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { getCurrencyInputMeta } from "../../../i18n/formatDisplayMoney";
import { ServiceFormMetaFields } from "../ServiceFormMetaFields";
import { StrictNumericDraftInput } from "../StrictNumericDraftInput";
import { ServiceBomEditorSection } from "./ServiceBomEditorSection";
import {
	CANONICAL_CLINICAL_CATEGORIES,
	type PricelistCategoryKey,
	type PricelistStudioItem,
} from "../../catalog/pricelistCatalogData";
import type { PriceItemEditModalProps, ServiceEditFormData } from "./types";
import {
	DenteButton,
	DenteInput,
	DenteSelect,
	ResponsiveModalSurface,
} from "../../ui";
import "./styles/catalogStyles/pricesModalEditor.css";

export interface DrawerModeProps {
	readonly isOpen: boolean;
	readonly editingItem?: PricelistStudioItem | null | undefined;
	readonly formCode?: string | undefined;
	readonly formTitle?: string | undefined;
	readonly formCategory?: PricelistCategoryKey | undefined;
	readonly formPriceRub?: string | undefined;
	readonly formCostRub?: string | undefined;
	readonly formDuration?: string | undefined;
	readonly onCodeChange?: ((val: string) => void) | undefined;
	readonly onTitleChange?: ((val: string) => void) | undefined;
	readonly onCategoryChange?: ((cat: PricelistCategoryKey) => void) | undefined;
	readonly onPriceChange?: ((val: string) => void) | undefined;
	readonly onCostChange?: ((val: string) => void) | undefined;
	readonly onDurationChange?: ((val: string) => void) | undefined;
	readonly onClose: () => void;
	readonly onSubmit?: ((e: React.FormEvent) => void) | undefined;
}

export type UnifiedPriceItemModalProps = PriceItemEditModalProps & DrawerModeProps;

export function PriceItemEditModal(props: Partial<UnifiedPriceItemModalProps> & { isOpen: boolean; onClose: () => void }) {
	const {
		isOpen,
		isNew: propIsNew,
		serviceId: propServiceId,
		editServiceForm,
		setEditServiceForm,
		priceRubInput,
		setPriceRubInput,
		priceProblem,
		setPriceProblem,
		isSaving,
		serviceCategoryLabels,
		specialtyLabels,
		currencyCode: propCurrencyCode,
		onClose,
		onSave,
		// Drawer mode props
		editingItem,
		formCode,
		formTitle,
		formCategory,
		formPriceRub,
		formCostRub,
		formDuration,
		onCodeChange,
		onTitleChange,
		onCategoryChange,
		onPriceChange,
		onCostChange,
		onDurationChange,
		onSubmit,
	} = props;

	const formId = useId();
	const codeId = useId();
	const titleId = useId();
	const priceId = useId();
	const costId = useId();
	const durationId = useId();
	const categoryId = useId();

	const { currencyCode: clinicCurrencyCode } = useClinicLocale();
	const effectiveCurrency = propCurrencyCode ?? clinicCurrencyCode;
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const pricePlaceholder =
		inputMeta.displayFractionDigits === 0
			? "Например: 1500"
			: inputMeta.displayFractionDigits === 3
				? "Например: 12.345"
				: "Например: 1500 или 1500,50";

	const isDrawerMode = !editServiceForm && formTitle !== undefined;
	const isCreation = isDrawerMode ? !editingItem : Boolean(propIsNew);

	const currentTitle = isDrawerMode ? (formTitle ?? "") : (editServiceForm?.title ?? "");
	const currentCode = isDrawerMode ? (formCode ?? "") : (editServiceForm?.code ?? "");
	const currentPrice = isDrawerMode ? (formPriceRub ?? "0") : (priceRubInput ?? "");
	const currentCost = isDrawerMode
		? (formCostRub ?? "0")
		: String(editServiceForm?.materialsCostRub ?? 0);
	const currentDuration = isDrawerMode
		? (formDuration ?? "30")
		: String(editServiceForm?.durationMinutes ?? 30);
	const currentStandardCode =
		editServiceForm?.standardCode ??
		editServiceForm?.catalogCode ??
		editServiceForm?.order804nCode ??
		editServiceForm?.code ??
		"";

	const handleFormSubmit = (e: React.FormEvent) => {
		if (isDrawerMode && onSubmit) {
			onSubmit(e);
		} else if (onSave) {
			onSave(e);
		}
	};

	const modalTitle = isCreation
		? "Новая услуга клиники"
		: "Редактировать услугу";

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={modalTitle}
			subtitle="Каталог и прейскурант медицинских услуг"
			size="md"
			testId="price-item-edit-modal"
			footer={
				<>
					<DenteButton
						type="button"
						variant="secondary"
						onClick={onClose}
					>
						Отмена
					</DenteButton>
					<DenteButton
						type="submit"
						form={formId}
						variant="primary"
						aria-busy={Boolean(isSaving)}
						leftIcon={<Check size={16} />}
					>
						<span>
							{isSaving
								? "Сохраняем"
								: isCreation
									? "Добавить услугу"
									: "Сохранить"}
						</span>
					</DenteButton>
				</>
			}
		>
			<form id={formId} onSubmit={handleFormSubmit} className="space-y-4 flex flex-col">
				{/* Название услуги */}
				<DenteInput
					id="service-title-input"
					label="Название услуги *"
					type="text"
					value={currentTitle}
					onChange={(e) => {
						const val = e.target.value;
						if (isDrawerMode && onTitleChange) {
							onTitleChange(val);
						} else if (setEditServiceForm && editServiceForm) {
							setEditServiceForm({
								...editServiceForm,
								title: val,
							});
						}
					}}
					required
					placeholder="Например: Первичная консультация врача-терапевта"
					autoFocus
				/>

				{/* Код и Цена услуги */}
				<div className="staff-form-grid">
					<DenteInput
						id="service-code-input"
						label="Код услуги / Артикул"
						type="text"
						value={currentCode}
						onChange={(e) => {
							const val = e.target.value;
							if (isDrawerMode && onCodeChange) {
								onCodeChange(val);
							} else if (setEditServiceForm && editServiceForm) {
								setEditServiceForm({
									...editServiceForm,
									code: val,
									catalogCode: editServiceForm.catalogCode || val,
									standardCode: editServiceForm.standardCode || val,
									order804nCode: editServiceForm.order804nCode || val,
								});
							}
						}}
						placeholder="Например: ТЕР-01 или ДИАГ-02"
					/>
					<DenteInput
						id="service-price-input"
						label={`Цена (${inputMeta.symbol})`}
						type="text"
						inputMode={inputMeta.inputMode}
						value={currentPrice}
						error={priceProblem ?? undefined}
						onChange={(e) => {
							const val = e.target.value;
							if (isDrawerMode && onPriceChange) {
								onPriceChange(val);
							} else if (setPriceRubInput) {
								setPriceRubInput(val);
								if (setPriceProblem) setPriceProblem(null);
							}
						}}
						placeholder={pricePlaceholder}
						required
					/>
				</div>

				{/* Себестоимость расходников и Длительность */}
				<div className="staff-form-grid">
					{isDrawerMode ? (
						<DenteInput
							id="service-materials-cost-input"
							label={`Себестоимость расходных материалов (${inputMeta.symbol})`}
							type="text"
							inputMode={inputMeta.inputMode}
							value={currentCost}
							onChange={(e) => {
								if (onCostChange) onCostChange(e.target.value);
							}}
							placeholder={inputMeta.placeholder}
						/>
					) : (
						<StrictNumericDraftInput
							id="service-materials-cost-input"
							label={`Себестоимость расходных материалов (${inputMeta.symbol})`}
							mode="rubles"
							currencyCode={effectiveCurrency}
							value={editServiceForm?.materialsCostRub ?? 0}
							onValidChange={(nextCost) => {
								if (setEditServiceForm && editServiceForm) {
									setEditServiceForm({
										...editServiceForm,
										materialsCostRub: nextCost,
									});
								}
							}}
							placeholder={inputMeta.placeholder}
						/>
					)}
					<DenteSelect
						id={durationId}
						label="Длительность приёма (мин)"
						value={String(Number(currentDuration) || 30)}
						onChange={(val) => {
							if (isDrawerMode && onDurationChange) {
								onDurationChange(val);
							} else if (setEditServiceForm && editServiceForm) {
								setEditServiceForm({
									...editServiceForm,
									durationMinutes: Number.parseInt(val, 10) || 30,
								});
							}
						}}
						options={[
							{ value: "15", label: "15 минут (осмотр, снимок)" },
							{ value: "30", label: "30 минут (стандартный приём)" },
							{ value: "45", label: "45 минут (терапия, реставрация)" },
							{ value: "60", label: "60 минут (1 час — эндодонтия, коронка)" },
							{ value: "90", label: "90 минут (1.5 часа — имплантация, брекеты)" },
							{ value: "120", label: "120 минут (2 часа — тотальная реабилитация)" },
						]}
					/>
				</div>

				{/* 8 канонических клинических категорий стоматологии */}
				{isDrawerMode ? (
					<DenteSelect
						id={categoryId}
						label="Клиническая категория"
						value={formCategory || "therapy"}
						onChange={(val) => {
							const matched = CANONICAL_CLINICAL_CATEGORIES.find((c) => c.key === val);
							if (matched) {
								onCategoryChange?.(matched.key);
							}
						}}
						options={CANONICAL_CLINICAL_CATEGORIES.map((cat) => ({
							value: cat.key,
							label: cat.title,
						}))}
					/>
				) : editServiceForm && setEditServiceForm ? (
					<>
						<DenteInput
							id="service-standard-code-input"
							label="Стандартный код услуги (для справок и налоговой)"
							type="text"
							value={currentStandardCode}
							onChange={(e) => {
								const val = e.target.value;
								setEditServiceForm({
									...editServiceForm,
									catalogCode: val,
									standardCode: val,
									order804nCode: val,
								});
							}}
							placeholder="Опционально (например: A16.07.002)"
						/>

						<ServiceFormMetaFields
							editServiceForm={editServiceForm}
							setEditServiceForm={setEditServiceForm}
							serviceCategoryLabels={serviceCategoryLabels || {}}
							specialtyLabels={specialtyLabels || {}}
						/>
						{!isCreation && (propServiceId || editingItem?.id) ? (
							<ServiceBomEditorSection
								key={propServiceId ?? editingItem?.id ?? "bom"}
								serviceId={propServiceId ?? editingItem?.id ?? ""}
							/>
						) : null}
					</>
				) : null}
			</form>
		</ResponsiveModalSurface>
	);
}

/** Алиасы для обратной совместимости со всеми существующими импортами */
export const PriceItemModal = PriceItemEditModal;
export default PriceItemEditModal;
