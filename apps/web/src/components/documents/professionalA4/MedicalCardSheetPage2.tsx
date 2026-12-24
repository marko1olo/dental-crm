import React from "react";
import type { A4DocumentMedicalCardData } from "@dental/shared";

export function MedicalCardSheetPage2({
	medicalCardData,
}: {
	medicalCardData: A4DocumentMedicalCardData;
}): React.JSX.Element {
	return (
		<section className="pro-a4-page-sheet print-paper-sheet">
			<div className="a4-sheet-body">
				<div className="a4-running-header">
					<span>
						{medicalCardData.clinic.legalName || medicalCardData.clinic.name} ·
						Карта № {medicalCardData.cardNumber}
					</span>
					<span>Пациент: {medicalCardData.patient.fullName || "________________________________________"} · Лист 2 из 2</span>
				</div>

				<h2 className="a4-section-heading">4. Клинический диагноз (МКБ-10)</h2>
				<div style={{ fontSize: "9pt", margin: "4px 0" }}>
					<strong>Код МКБ-10:</strong>{" "}
					<span style={{ fontFamily: "monospace", fontWeight: "bold" }}>
						{medicalCardData.diagnosisIcd10}
					</span>{" "}
					— {medicalCardData.diagnosisDescription}
					{medicalCardData.diagnosisTooth
						? ` (Область/Зуб FDI: № ${medicalCardData.diagnosisTooth})`
						: ""}
				</div>

				<h2 className="a4-section-heading">
					5. Дневник приёма и протокол проведённого лечения
				</h2>
				<div
					style={{
						fontSize: "9pt",
						lineHeight: 1.35,
						textAlign: "justify",
						margin: "4px 0",
					}}
				>
					<strong>Дата приёма:</strong> «{medicalCardData.visitDate}» г.
					<br />
					<strong>Проведённое лечение:</strong>
					<br />
					{medicalCardData.treatmentProtocol}
				</div>
				{medicalCardData.materialsUsed ? (
					<div style={{ fontSize: "8.5pt", margin: "3px 0" }}>
						<strong>Примененные препараты и материалы:</strong>{" "}
						{medicalCardData.materialsUsed}
					</div>
				) : null}

				<div style={{ fontSize: "9pt", margin: "4px 0" }}>
					<strong>Рекомендации и назначения:</strong>{" "}
					{medicalCardData.recommendations}
				</div>

				<div className="a4-sign-grid" style={{ marginTop: "30px" }}>
					<div className="a4-sign-col">
						<strong>ЛЕЧАЩИЙ ВРАЧ:</strong>
						<br />
						<br />
						{medicalCardData.doctorSpecialty ? (
							<>
								{medicalCardData.doctorSpecialty}:<br />
							</>
						) : null}
						<div className="a4-sign-line" />
						<div className="a4-sign-hint">
							/ {medicalCardData.doctorFullName || "________________________"} /{" "}
							<span className="stamp-box">М.П.</span>
						</div>
						{medicalCardData.isClosedOrSigned ? (
							<div
								style={{
									display: "inline-block",
									marginTop: "6px",
									padding: "3px 8px",
									border: "1.5px solid #166534",
									borderRadius: "4px",
									color: "#166534",
									fontSize: "8pt",
									fontWeight: "bold",
									textTransform: "uppercase",
									letterSpacing: "0.05em",
								}}
							>
								✓ Подписано врачом (ЭМК зафиксирована)
							</div>
						) : (
							<div
								style={{
									display: "inline-block",
									marginTop: "6px",
									padding: "2px 6px",
									border: "1px dashed #d97706",
									borderRadius: "3px",
									color: "#b45309",
									fontSize: "7.5pt",
									fontWeight: "600",
								}}
							>
								Черновик протокола · Требуется завершение приёма
							</div>
						)}
					</div>
					<div className="a4-sign-col">
						<strong>ПАЦИЕНТ:</strong>
						<br />
						<br />С диагнозом, планом лечения и рекомендациями ознакомлен:
						<br />
						<div className="a4-sign-line" />
						<div className="a4-sign-hint">
							/ {medicalCardData.patient.fullName || "________________________________________"} /
						</div>
					</div>
				</div>
			</div>

			<div className="a4-running-footer">
				<span>
					Медицинская карта № {medicalCardData.cardNumber} — Пациент:{" "}
					{medicalCardData.patient.fullName || "________________________________________"}
				</span>
				<span>Лист 2 из 2</span>
			</div>
		</section>
	);
}
