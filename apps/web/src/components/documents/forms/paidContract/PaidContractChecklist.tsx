import React from "react";
import { useDocumentStore } from "../../../../store/documentStore";
import { useShallow } from "zustand/react/shallow";
import { DenteCheckbox } from "../../../ui/index.js";

export const PaidContractChecklist: React.FC = React.memo(function PaidContractChecklist() {
	const {
		paidContractClinicInfoConfirmed, setPaidContractClinicInfoConfirmed,
		paidContractServiceListConfirmed, setPaidContractServiceListConfirmed,
		paidContractPaidBasisConfirmed, setPaidContractPaidBasisConfirmed,
		paidContractWrittenChangesConfirmed, setPaidContractWrittenChangesConfirmed,
	} = useDocumentStore(useShallow((s) => ({ paidContractClinicInfoConfirmed: s.paidContractClinicInfoConfirmed, setPaidContractClinicInfoConfirmed: s.setPaidContractClinicInfoConfirmed, paidContractServiceListConfirmed: s.paidContractServiceListConfirmed, setPaidContractServiceListConfirmed: s.setPaidContractServiceListConfirmed, paidContractPaidBasisConfirmed: s.paidContractPaidBasisConfirmed, setPaidContractPaidBasisConfirmed: s.setPaidContractPaidBasisConfirmed, paidContractWrittenChangesConfirmed: s.paidContractWrittenChangesConfirmed, setPaidContractWrittenChangesConfirmed: s.setPaidContractWrittenChangesConfirmed })));

	return (
		<>
			<DenteCheckbox
				checked={paidContractClinicInfoConfirmed}
				onCheckedChange={setPaidContractClinicInfoConfirmed}
				label="Пациент получил сведения о клинике, лицензии и исполнителе"
				className="document-payload-checkbox"
			/>
			<DenteCheckbox
				checked={paidContractServiceListConfirmed}
				onCheckedChange={setPaidContractServiceListConfirmed}
				label="Перечень услуг и стоимость переданы пациенту до подписания"
				className="document-payload-checkbox"
			/>
			<DenteCheckbox
				checked={paidContractPaidBasisConfirmed}
				onCheckedChange={setPaidContractPaidBasisConfirmed}
				label="Пациент понимает платную основу оказания услуг"
				className="document-payload-checkbox"
			/>
			<DenteCheckbox
				checked={paidContractWrittenChangesConfirmed}
				onCheckedChange={setPaidContractWrittenChangesConfirmed}
				label="Изменения состава или стоимости оформляются письменно"
				className="document-payload-checkbox"
			/>
		</>
	);
});
