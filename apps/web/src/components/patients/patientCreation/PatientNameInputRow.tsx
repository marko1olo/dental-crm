import React, { useState } from "react";
import type { ChangeEvent, RefObject } from "react";
import type { PatientCoreDraft } from "../../../AppConstants";
import { DictationHints } from "../../../DictationHints";
import { parsePatientDictationLocal } from "../../../lib/smartPatientParser";
import { type SmartParsedPayload, SmartParsePreview } from "../../../SmartParsePreview";
import { SmartMicrophoneButton } from "../../SmartMicrophoneButton";
import { DenteButton, DenteInput } from "../../ui";

export interface PatientNameInputRowProps {
	readonly newPatientName: string;
	readonly onNameChange: (name: string) => void;
	readonly onQuickCreateKeyDown?: ((e: React.KeyboardEvent<HTMLInputElement>) => void) | undefined;
	readonly nameInputRef: RefObject<HTMLInputElement | null>;
	readonly fullNameError?: string | undefined;
	readonly onPhoneChange: (phone: string) => void;
	readonly onBirthDateChange: (birthDate: string) => void;
	readonly updatePatientCoreDraft?: ((field: keyof PatientCoreDraft, val: string) => void) | undefined;
}

export function PatientNameInputRow({
	newPatientName,
	onNameChange,
	onQuickCreateKeyDown,
	nameInputRef,
	fullNameError,
	onPhoneChange,
	onBirthDateChange,
	updatePatientCoreDraft,
}: PatientNameInputRowProps) {
	const [showHints, setShowHints] = useState(false);
	const [showSmartPreview, setShowSmartPreview] = useState(false);
	const [smartParsedData, setSmartParsedData] = useState<ReturnType<
		typeof parsePatientDictationLocal
	> | null>(null);

	return (
		<div className="create-patient-form-field">
			<div className="create-patient-label-row">
				<label htmlFor="patient-create-full-name" className="create-patient-label">
					ФИО пациента <span className="text-[var(--bad-fg)] font-bold">*</span>
				</label>
				<div className="flex items-center gap-1.5">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="create-patient-smart-parse-btn text-xs h-8 px-2"
						onClick={() => setShowHints(!showHints)}
						title="Показать примеры голосового ввода"
					>
						{showHints ? "Скрыть подсказку" : "? Подсказка"}
					</DenteButton>
					{(newPatientName ?? "").trim().length > 0 && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className="create-patient-smart-parse-btn text-xs h-8 px-2.5"
							onClick={() => {
								setSmartParsedData(parsePatientDictationLocal(newPatientName));
								setShowSmartPreview(true);
								setShowHints(false);
							}}
							title="Разобрать строку на ФИО, телефон и дату рождения"
						>
							Разобрать строку
						</DenteButton>
					)}
				</div>
			</div>

			<div className="smart-input-wrapper">
				<DenteInput
					ref={nameInputRef}
					id="patient-create-full-name"
					data-testid="patient-creation-fullname-input"
					autoComplete="name"
					value={newPatientName}
					onChange={(event: ChangeEvent<HTMLInputElement>) => onNameChange(event.target.value)}
					onKeyDown={onQuickCreateKeyDown}
					placeholder="Фамилия Имя Отчество"
					className={`create-patient-input pr-11 ${fullNameError ? "border-[var(--bad-fg)]" : ""}`}
					aria-invalid={!!fullNameError}
				/>
				<span data-testid="express-patient-name-input" style={{ display: "none" }} aria-hidden="true" />
				<SmartMicrophoneButton
					context="patient"
					onResult={(text) => {
						onNameChange(text);
						const parsed = parsePatientDictationLocal(text);
						setSmartParsedData(parsed);
						setShowSmartPreview(true);
						setShowHints(false);
					}}
					style={{ position: "absolute", right: "6px", top: "50%", transform: "translateY(-50%)" }}
				/>
				<DictationHints isVisible={showHints} type="patient" />
				{showSmartPreview && (
					<SmartParsePreview
						isVisible={showSmartPreview}
						parsedData={
							smartParsedData
								? {
										fullName: smartParsedData.fullName,
										phone: smartParsedData.phone,
										birthDate: smartParsedData.birthDate,
										...(smartParsedData.notes !== undefined ? { notes: smartParsedData.notes } : {}),
									}
								: null
						}
						rawText={newPatientName}
						type="patient"
						onApply={(payload: SmartParsedPayload) => {
							if (payload) {
								onNameChange(payload.fullName || newPatientName);
								if (payload.phone) onPhoneChange(payload.phone);
								if (payload.birthDate) onBirthDateChange(payload.birthDate);
								if (payload.notes && updatePatientCoreDraft) {
									updatePatientCoreDraft("notes", payload.notes);
								}
							}
							setShowSmartPreview(false);
						}}
						onManual={() => setShowSmartPreview(false)}
						onClose={() => setShowSmartPreview(false)}
					/>
				)}
			</div>
			{fullNameError && <span className="text-xs text-[var(--bad-fg)] font-semibold mt-1">{fullNameError}</span>}
		</div>
	);
}
