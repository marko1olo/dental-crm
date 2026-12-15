/**
 * MarketingNewPromoForm.tsx — Form fields and submission for new marketing promo.
 * Governed by Mandate 8b (<= 120 lines), Mandate 8e (Never Disabled).
 */

import React, { useState } from "react";
import { Plus } from "lucide-react";
import type { MarketingPromo } from "./marketingTypes";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import { DenteSelect } from "../ui/DenteSelect";
import { DenteTextarea } from "../ui/DenteTextarea";

export interface MarketingNewPromoFormProps {
	readonly onSave: (promo: MarketingPromo) => void;
	readonly onClose: () => void;
}

export const MarketingNewPromoForm: React.FC<MarketingNewPromoFormProps> = ({
	onSave,
	onClose,
}) => {
	const [title, setTitle] = useState("");
	const [promoCode, setPromoCode] = useState("");
	const [category, setCategory] = useState("Профилактика и гигиена");
	const [discountText, setDiscountText] = useState("");
	const [validUntil, setValidUntil] = useState("31.12.2026");
	const [minInvoiceRub, setMinInvoiceRub] = useState(3000);
	const [description, setDescription] = useState("");
	const [templateSms, setTemplateSms] = useState(
		"{Имя}, здравствуйте! В клинике «{Клиника}» действует специальная акция по коду {Промокод}. Запись: {Ссылка}",
	);

	const handleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		const trimmedTitle = title.trim() || "Специальная акция клиники";
		const autoCode = `PROMO${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
		const trimmedCode = (promoCode.trim() || autoCode).toUpperCase();

		const newPromo: MarketingPromo = {
			id: `promo-custom-${Date.now()}`,
			title: trimmedTitle,
			badge: "Новая",
			status: "active",
			category,
			discountText: discountText.trim() || "Специальная цена",
			promoCode: trimmedCode,
			validUntil: validUntil || "31.12.2026",
			minInvoiceRub: Number(minInvoiceRub) || 0,
			description: description.trim() || "Индивидуальное специальное предложение клиники.",
			conditions: ["По предварительной записи", "Не суммируется с другими спецпредложениями"],
			stats: { reach: 0, delivered: 0, deliveredPercent: 100, visits: 0, conversionPercent: 0, revenueRub: 0, budgetSpentRub: 0, romiPercent: 0 },
			templates: {
				sms: templateSms || `{Имя}, здравствуйте! В клинике «{Клиника}» действует специальная акция по коду ${trimmedCode}. Запись: {Ссылка}`,
				whatsapp: `Здравствуйте, {Имя}!\n\nВ клинике *{Клиника}* действует акция «${trimmedTitle}»!\nПромокод: *${trimmedCode}*\nЗапись: {Ссылка}`,
				telegram: `{Имя}, для вас акция «${trimmedTitle}» в *{Клиника}*!\nПромокод: \`${trimmedCode}\`\nЗапись: {Ссылка}`,
			},
			recommendedSegment: "all_active",
			createdAt: new Date().toISOString(),
		};

		onSave(newPromo);
		onClose();
	};

	return (
		<form onSubmit={handleSubmit} className="marketing-modal-form space-y-4">
			<div className="marketing-form-grid">
				<DenteInput
					id="promo-title"
					label="Название акции *"
					type="text"
					value={title}
					onChange={(e) => setTitle(e.target.value)}
					placeholder="Например: Профгигиена Air-Flow"
					data-testid="input-promo-title"
				/>
				<DenteInput
					id="promo-code"
					label="Промокод"
					type="text"
					value={promoCode}
					onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
					placeholder="HYGIENE3500"
					className="font-mono"
					data-testid="input-promo-code"
				/>
				<DenteSelect
					id="promo-category"
					label="Категория"
					value={category}
					options={[
						{ value: "Профилактика и гигиена", label: "Профилактика и гигиена" },
						{ value: "Терапия и эстетика", label: "Терапия и эстетика" },
						{ value: "Ортодонтия и брекеты", label: "Ортодонтия и брекеты" },
						{ value: "Имплантация и хирургия", label: "Имплантация и хирургия" },
						{ value: "Семейная стоматология", label: "Семейная стоматология" },
					]}
					onChange={setCategory}
				/>
				<DenteInput
					id="promo-discount"
					label="Выгода"
					type="text"
					value={discountText}
					onChange={(e) => setDiscountText(e.target.value)}
					placeholder="-15% или 3 500 ₽"
				/>
				<DenteInput
					id="promo-valid-until"
					label="Срок действия"
					type="text"
					value={validUntil}
					onChange={(e) => setValidUntil(e.target.value)}
					placeholder="31.12.2026"
				/>
				<DenteInput
					id="promo-min-invoice"
					label="Мин. чек (₽)"
					type="number"
					min="0"
					step="100"
					value={minInvoiceRub}
					onChange={(e) => setMinInvoiceRub(Number(e.target.value))}
				/>
			</div>
			<DenteTextarea
				id="promo-desc"
				label="Описание"
				rows={2}
				value={description}
				onChange={(e) => setDescription(e.target.value)}
				placeholder="Описание для регистратора…"
			/>
			<div className="marketing-modal-footer flex justify-end gap-2">
				<DenteButton variant="secondary" size="md" onClick={onClose}>
					Отмена
				</DenteButton>
				<DenteButton
					variant="primary"
					size="md"
					type="submit"
					data-testid="btn-save-new-promo"
					leftIcon={<Plus className="w-4 h-4" />}
				>
					Создать акцию
				</DenteButton>
			</div>
		</form>
	);
};
