import React from "react";
import { useDocumentStore } from "../../../../store/documentStore";
import { useShallow } from "zustand/react/shallow";
import { DenteCheckbox } from "../../../ui/index.js";

export const PhotoVideoPermissionsList: React.FC = React.memo(function PhotoVideoPermissionsList() {
	const {
		photoVideoClinicalRecordUseConfirmed, setPhotoVideoClinicalRecordUseConfirmed,
		photoVideoAnonymizationConfirmed, setPhotoVideoAnonymizationConfirmed,
		photoVideoLabTransferAllowed, setPhotoVideoLabTransferAllowed,
		photoVideoColleagueConsultationAllowed, setPhotoVideoColleagueConsultationAllowed,
		photoVideoEducationUseAllowed, setPhotoVideoEducationUseAllowed,
		photoVideoMarketingUseAllowed, setPhotoVideoMarketingUseAllowed,
		photoVideoRecognizablePublicationAllowed, setPhotoVideoRecognizablePublicationAllowed,
	} = useDocumentStore(useShallow((s) => ({ photoVideoClinicalRecordUseConfirmed: s.photoVideoClinicalRecordUseConfirmed, setPhotoVideoClinicalRecordUseConfirmed: s.setPhotoVideoClinicalRecordUseConfirmed, photoVideoAnonymizationConfirmed: s.photoVideoAnonymizationConfirmed, setPhotoVideoAnonymizationConfirmed: s.setPhotoVideoAnonymizationConfirmed, photoVideoLabTransferAllowed: s.photoVideoLabTransferAllowed, setPhotoVideoLabTransferAllowed: s.setPhotoVideoLabTransferAllowed, photoVideoColleagueConsultationAllowed: s.photoVideoColleagueConsultationAllowed, setPhotoVideoColleagueConsultationAllowed: s.setPhotoVideoColleagueConsultationAllowed, photoVideoEducationUseAllowed: s.photoVideoEducationUseAllowed, setPhotoVideoEducationUseAllowed: s.setPhotoVideoEducationUseAllowed, photoVideoMarketingUseAllowed: s.photoVideoMarketingUseAllowed, setPhotoVideoMarketingUseAllowed: s.setPhotoVideoMarketingUseAllowed, photoVideoRecognizablePublicationAllowed: s.photoVideoRecognizablePublicationAllowed, setPhotoVideoRecognizablePublicationAllowed: s.setPhotoVideoRecognizablePublicationAllowed })));

	return (
		<>
			<DenteCheckbox
				checked={photoVideoClinicalRecordUseConfirmed}
				onCheckedChange={setPhotoVideoClinicalRecordUseConfirmed}
				label="Фото, видео и снимки вносятся в медицинскую карту пациента"
				className="document-payload-checkbox"
			/>
			<DenteCheckbox
				checked={photoVideoAnonymizationConfirmed}
				onCheckedChange={setPhotoVideoAnonymizationConfirmed}
				label="Внешнее использование только после обезличивания, кроме отдельно разрешенной публикации"
				className="document-payload-checkbox"
			/>
			<DenteCheckbox
				checked={photoVideoLabTransferAllowed}
				onCheckedChange={setPhotoVideoLabTransferAllowed}
				label="Можно передавать в зуботехническую лабораторию"
				className="document-payload-checkbox"
			/>
			<DenteCheckbox
				checked={photoVideoColleagueConsultationAllowed}
				onCheckedChange={setPhotoVideoColleagueConsultationAllowed}
				label="Можно показывать коллегам для консультации"
				className="document-payload-checkbox"
			/>
			<DenteCheckbox
				checked={photoVideoEducationUseAllowed}
				onCheckedChange={setPhotoVideoEducationUseAllowed}
				label="Можно использовать в обучении и профессиональных разборах"
				className="document-payload-checkbox"
			/>
			<DenteCheckbox
				checked={photoVideoMarketingUseAllowed}
				onCheckedChange={setPhotoVideoMarketingUseAllowed}
				label="Можно использовать в маркетинге клиники"
				className="document-payload-checkbox"
			/>
			<DenteCheckbox
				checked={photoVideoRecognizablePublicationAllowed}
				onCheckedChange={setPhotoVideoRecognizablePublicationAllowed}
				label="Разрешена узнаваемая публикация лица или улыбки"
				className="document-payload-checkbox"
			/>
		</>
	);
});
