import type { ClinicalRequisitesContext } from "./types";

export function renderClinicalMemoSheet(ctx: ClinicalRequisitesContext): string {
	const {
		clinicName, clinicAddress, clinicPhone, ptName, opType, opTooth, icdDiagnosis,
		docDoctorName, todayFormatted,
	} = ctx;

	return `  <div class="print-sheet">
    <div>
      <div class="sheet-header">
        <div class="clinic-top-row">
          <div>
            <strong>${clinicName}</strong><br>
            Адрес: ${clinicAddress}${clinicPhone ? ` • Круглосуточный телефон: <strong>${clinicPhone}</strong>` : ""}
          </div>
          <div style="text-align: right;">
            <span class="statutory-badge">Закон РФ № 2300-1</span><br>
            <span class="statutory-badge">Памятка пациента</span>
          </div>
        </div>
      </div>

      <h1>Памятка после лечения зуба и пломбирования</h1>
      <div class="sheet-subtitle">Что можно и нельзя в первые часы и дни, и когда звонить в клинику</div>

      <div class="parties-block">
        <strong>${ptName}</strong>, мы вылечили: <strong>${opType} в области ${opTooth}${icdDiagnosis}</strong>.<br>
        Ваш врач: <strong>${docDoctorName}</strong>. Дата приёма: <strong>${todayFormatted}</strong>.
      </div>

      <div class="memo-box">
        <strong>Первые часы после лечения:</strong>
        <ol style="margin: 3pt 0 2pt 12pt;">
          <li><strong>Не ешьте, пока не пройдёт онемение (2–3 часа):</strong> легко прикусить щёку или губу. Пить прохладную воду можно.</li>
          <li><strong>Проверьте прикус:</strong> если пломба мешает смыкать зубы, позвоните нам — поправим за 2 минуты.</li>
          <li><strong>Чувствительность 3–5 дней — норма:</strong> зуб может слегка ныть при накусывании, потом дискомфорт уходит.</li>
          <li><strong>Первые 24 часа после пломбы:</strong> лучше без курения, кофе, чая и свёклы, чтобы материал не потемнел.</li>
        </ol>
      </div>

      <div class="section-title">Если лечили каналы зуба</div>
      <ul>
        <li><strong>Временная пломба:</strong> не жуйте на этой стороне и приходите в назначенный день — она защищает каналы только на короткий срок.</li>
        <li><strong>Дискомфорт:</strong> если зуб ноет, примите обезболивающее, которое назначил врач.</li>
        <li><strong>Гигиена:</strong> чистите зубы обычной щёткой 2 раза в день и пользуйтесь нитью.</li>
      </ul>

      <div class="memo-alert">
        <strong>Позвоните в клинику сразу, если:</strong>
        <ul style="margin: 2pt 0 1pt 12pt;">
          <li>появилась резкая, пульсирующая или ночная боль;</li>
          <li>припухла десна или щека;</li>
          <li>поднялась температура выше 37.5 °C;</li>
          <li>пломба мешает смыкать зубы.</li>
        </ul>
      </div>

      <p style="font-size: 8pt; color: #4b5563;">
        Следующий визит / осмотр назначен на: <strong>«___» _________ _____ г. в ____:____</strong>.${clinicPhone ? `<br/>Телефон клиники: <strong>${clinicPhone}</strong>.` : ""}
      </p>
    </div>

    <div class="signatures-grid">
      <div>
        <strong>Памятку получил(а), правила разъяснены:</strong><br>
        Пациент: <strong>${ptName}</strong><br>
        <div class="sign-line"></div>
        <div class="sign-caption">(подпись пациента) • Дата: ${todayFormatted}</div>
      </div>
      <div>
        <strong>Памятку выдал:</strong><br>
        Врач: <strong>${docDoctorName}</strong><br>
        <div class="sign-line"></div>
        <div class="sign-caption">(подпись врача)${clinicPhone ? ` • Телефон: ${clinicPhone}` : ""}</div>
      </div>
    </div>
  </div>`;
}
