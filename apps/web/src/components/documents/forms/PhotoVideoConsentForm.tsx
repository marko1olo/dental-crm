import type { PhotoVideoConsentMaterial } from "@dental/shared";
import React, { useMemo } from "react";
import { useDocumentStore } from "../../../store/documentStore";
import { DenteCheckbox, DenteTextarea } from "../../ui/index.js";
import { DocumentPayloadCard } from "../DocumentPayloadCard";
import { photoVideoConsentGuidanceReview } from "../photoVideoConsentGuiding";
import type { DocumentSelectOption } from "./documentFormTypes";
import { PhotoVideoPermissionsList } from "./photoVideo/PhotoVideoPermissionsList";
import { PhotoVideoBlockersNotice } from "./photoVideo/PhotoVideoBlockersNotice";
import { useShallow } from "zustand/react/shallow";

export interface PhotoVideoConsentFormProps {
	materialOptions: readonly DocumentSelectOption<PhotoVideoConsentMaterial>[];
	toggleMaterial: (material: PhotoVideoConsentMaterial) => void;
}

export const PhotoVideoConsentForm = React.memo(function PhotoVideoConsentForm({
	materialOptions,
	toggleMaterial,
}: PhotoVideoConsentFormProps) {
	const {
		photoVideoAnonymizationConfirmed,
		photoVideoClinicalRecordUseConfirmed,
		photoVideoEducationUseAllowed,
		photoVideoMarketingUseAllowed,
		photoVideoMaterials,
		photoVideoRecognizablePublicationAllowed,
		photoVideoRevocationChannel, setPhotoVideoRevocationChannel,
		photoVideoScopeNotes, setPhotoVideoScopeNotes,
	} = useDocumentStore(useShallow((s) => ({ photoVideoAnonymizationConfirmed: s.photoVideoAnonymizationConfirmed, photoVideoClinicalRecordUseConfirmed: s.photoVideoClinicalRecordUseConfirmed, photoVideoEducationUseAllowed: s.photoVideoEducationUseAllowed, photoVideoMarketingUseAllowed: s.photoVideoMarketingUseAllowed, photoVideoMaterials: s.photoVideoMaterials, photoVideoRecognizablePublicationAllowed: s.photoVideoRecognizablePublicationAllowed, photoVideoRevocationChannel: s.photoVideoRevocationChannel, setPhotoVideoRevocationChannel: s.setPhotoVideoRevocationChannel, photoVideoScopeNotes: s.photoVideoScopeNotes, setPhotoVideoScopeNotes: s.setPhotoVideoScopeNotes })));

	const review = useMemo(
		() =>
			photoVideoConsentGuidanceReview({
				materials: photoVideoMaterials,
				clinicalRecordUseConfirmed: photoVideoClinicalRecordUseConfirmed,
				anonymizationConfirmed: photoVideoAnonymizationConfirmed,
				revocationChannel: photoVideoRevocationChannel,
				recognizablePublicationAllowed: photoVideoRecognizablePublicationAllowed,
				marketingUseAllowed: photoVideoMarketingUseAllowed,
				educationUseAllowed: photoVideoEducationUseAllowed,
			}),
		[
			photoVideoMaterials, photoVideoClinicalRecordUseConfirmed,
			photoVideoAnonymizationConfirmed, photoVideoRevocationChannel,
			photoVideoRecognizablePublicationAllowed, photoVideoMarketingUseAllowed,
			photoVideoEducationUseAllowed,
		],
	);

	return (
		<DocumentPayloadCard
			title="Фото, видео и снимки"
			description="Отдельные разрешения: карта, лаборатория, консилиум, обучение, маркетинг и публикация."
			notice={<PhotoVideoBlockersNotice review={review} />}
		>
			<div className="document-payload-row">
				{materialOptions.map((option) => (
					<DenteCheckbox
						key={option.value}
						checked={photoVideoMaterials.includes(option.value)}
						onCheckedChange={() => toggleMaterial(option.value)}
						label={option.label}
						className="document-payload-checkbox"
					/>
				))}
			</div>

			<PhotoVideoPermissionsList />

			<DenteTextarea
				label="Как пациент отзывает согласие"
				value={photoVideoRevocationChannel}
				onChange={(e) => setPhotoVideoRevocationChannel(e.target.value)}
				rows={2}
			/>
			<DenteTextarea
				label="Ограничения пациента"
				value={photoVideoScopeNotes}
				onChange={(e) => setPhotoVideoScopeNotes(e.target.value)}
				rows={2}
			/>
		</DocumentPayloadCard>
	);
});

PhotoVideoConsentForm.displayName = "PhotoVideoConsentForm";
