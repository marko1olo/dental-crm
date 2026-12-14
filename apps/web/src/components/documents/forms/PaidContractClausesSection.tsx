import React from "react";
import { useDocumentStore } from "../../../store/documentStore";
import { DenteInput, DenteTextarea } from "../../ui/index.js";
import { PaidContractChecklist } from "./paidContract/PaidContractChecklist";
import { useShallow } from "zustand/react/shallow";

export const PaidContractClausesSection = React.memo(
	function PaidContractClausesSection() {
		const {
			paidContractPaymentTerms, setPaidContractPaymentTerms,
			paidContractPriceChangeRules, setPaidContractPriceChangeRules,
			paidContractFreeCareNotice, setPaidContractFreeCareNotice,
			paidContractRecommendationWarning, setPaidContractRecommendationWarning,
			paidContractRefundTerms, setPaidContractRefundTerms,
			paidContractWarrantyTerms, setPaidContractWarrantyTerms,
			paidContractSignedAt, setPaidContractSignedAt,
		} = useDocumentStore(useShallow((s) => ({ paidContractPaymentTerms: s.paidContractPaymentTerms, setPaidContractPaymentTerms: s.setPaidContractPaymentTerms, paidContractPriceChangeRules: s.paidContractPriceChangeRules, setPaidContractPriceChangeRules: s.setPaidContractPriceChangeRules, paidContractFreeCareNotice: s.paidContractFreeCareNotice, setPaidContractFreeCareNotice: s.setPaidContractFreeCareNotice, paidContractRecommendationWarning: s.paidContractRecommendationWarning, setPaidContractRecommendationWarning: s.setPaidContractRecommendationWarning, paidContractRefundTerms: s.paidContractRefundTerms, setPaidContractRefundTerms: s.setPaidContractRefundTerms, paidContractWarrantyTerms: s.paidContractWarrantyTerms, setPaidContractWarrantyTerms: s.setPaidContractWarrantyTerms, paidContractSignedAt: s.paidContractSignedAt, setPaidContractSignedAt: s.setPaidContractSignedAt })));

		return (
			<>
				<DenteTextarea
					label="Порядок оплаты"
					value={paidContractPaymentTerms}
					onChange={(e) => setPaidContractPaymentTerms(e.target.value)}
					rows={2}
				/>
				<DenteTextarea
					label="Изменение цены и объема"
					value={paidContractPriceChangeRules}
					onChange={(e) => setPaidContractPriceChangeRules(e.target.value)}
					rows={2}
				/>
				<DenteTextarea
					label="Уведомление о бесплатной помощи"
					value={paidContractFreeCareNotice}
					onChange={(e) => setPaidContractFreeCareNotice(e.target.value)}
					rows={2}
				/>
				<DenteTextarea
					label="Предупреждение о рекомендациях врача"
					value={paidContractRecommendationWarning}
					onChange={(e) => setPaidContractRecommendationWarning(e.target.value)}
					rows={2}
				/>
				<DenteTextarea
					label="Отказ и возврат"
					value={paidContractRefundTerms}
					onChange={(e) => setPaidContractRefundTerms(e.target.value)}
					rows={2}
				/>
				<DenteTextarea
					label="Гарантия и претензии"
					value={paidContractWarrantyTerms}
					onChange={(e) => setPaidContractWarrantyTerms(e.target.value)}
					rows={2}
				/>
				<DenteInput
					label="Подписано"
					value={paidContractSignedAt}
					onChange={(e) => setPaidContractSignedAt(e.target.value)}
				/>
				<PaidContractChecklist />
			</>
		);
	},
);

PaidContractClausesSection.displayName = "PaidContractClausesSection";
