import {
	type ClinicProfile,
	type GeneratedDocument,
	type Patient,
	type PostVisitRecommendationsPayload,
} from "@dental/shared";
import {
	DocumentRenderContext,
	escapeHtml,
	present,
	patientAdministrativeProfile,
	patientIdentityDocument,
	patientRegistrationAddress,
	patientResidentialAddress,
	clinicDisplayName,
	clinicLicenseLine,
	clinicLegalRequisites,
	clinicPaymentRequisites,
	clinicSignatory,
	documentRequiresClinicLegalProfile,
	clinicLegalProfileMissingFields,
	documentPayloadBlockReason,
	issuedDate,
} from "./baseRenderUtils.js";
import {
	bulletList,
	checkList,
	signatureBlock,
	signatureParty,
} from "./signatureRenderUtils.js";
import { baseDocument } from "./baseDocument.js";
import {
	type DocumentPageLayoutMode,
	wrapTwoUpA5LandscapeBodyHtml,
} from "./printLayoutTemplates.js";

export function postVisitCareTopicLabel(
	value: PostVisitRecommendationsPayload["careTopic"],
): string {
	const labels: Record<PostVisitRecommendationsPayload["careTopic"], string> = {
		extraction: "удаление зуба",
		implantation: "имплантация / костная пластика",
		filling_restoration: "пломба / реставрация",
		endo: "эндодонтическое лечение",
		surgery: "хирургическое вмешательство",
		local_anesthesia: "местная анестезия",
		hygiene: "профессиональная гигиена",
		prosthetics: "ортопедическое лечение",
		orthodontics: "ортодонтическое лечение",
		periodontology: "пародонтологическое лечение",
		other: "индивидуальные рекомендации",
		surgery_aftercare: "уход после хирургического вмешательства",
		fixation_aftercare: "уход после фиксации ортопедической конструкции",
		whitening: "клиническое / домашнее отбеливание",
		retention: "ретенционный период (ретейнеры / каппы)",
	};
	return labels[value] ?? value;
}

export function postVisitRecommendations(
	document: GeneratedDocument,
	context: DocumentRenderContext = {},
) {
	const layout: DocumentPageLayoutMode = context.pageLayout ?? "a4_portrait";
	const payload = document.payload?.postVisitRecommendations;
	if (payload) {
		const attestation = document.signatureAttestation;
		const isIssued = document.status === "issued";
		const statusLabel = isIssued ? "Выдан" : "Черновик";
		const statusClass = isIssued ? "issued" : "draft";
		const attestationNote = attestation
			? `Подписан бумажный экземпляр: ${escapeHtml(attestation.signedAt)}`
			: "Черновик — памятка ещё не подписана";

		if (layout === "a5_portrait" || layout === "a4_landscape_2xa5") {
			const pageCss =
				layout === "a5_portrait"
					? `@page { size: A5 portrait; margin: 8mm 7mm 8mm 9mm !important; }`
					: `@page { size: A4 landscape; margin: 6mm 8mm !important; }`;
			const compactCardHtml = `
    <div class="recs-page-header" style="margin-bottom:6px;padding-bottom:4px;border-bottom:1.5px solid #0f766e;display:flex;justify-content:space-between;align-items:center;gap:6px;">
      <div class="recs-header-left">
        <h1 style="display:block !important;font-size:12.5px !important;margin:0 !important;color:#0f766e;">Рекомендации после приёма</h1>
        <p style="margin:2px 0 0 0 !important;font-size:8.5px !important;color:#64748b;">${escapeHtml(attestationNote)}</p>
      </div>
      <div class="recs-status-badge ${statusClass}" style="padding:2px 6px;border-radius:12px;font-size:8.5px;font-weight:700;">${statusLabel}</div>
    </div>
    <div class="recs-info-grid" style="display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-bottom:6px;font-size:9px;">
      <div class="recs-info-card"><strong>Врач:</strong> ${escapeHtml(payload.doctorFullName)}</div>
      <div class="recs-info-card"><strong>Дата:</strong> ${escapeHtml(payload.performedAt)}</div>
      <div class="recs-info-card"><strong>Процедура:</strong> ${escapeHtml(payload.procedureName)}</div>
      <div class="recs-info-card"><strong>Область:</strong> ${escapeHtml(payload.toothOrArea)}</div>
      <div class="recs-info-card" style="grid-column:span 2;"><strong>Связь с клиникой:</strong> ${escapeHtml(payload.clinicContactInstruction)}${payload.plannedFollowUpAt ? ` · <strong>Контроль:</strong> ${escapeHtml(payload.plannedFollowUpAt)}` : ""}</div>
    </div>
    <div class="recs-compact-sections" style="display:grid;grid-template-columns:1fr;gap:4px;font-size:9px;line-height:1.25;">
      <div class="doc-section-card doc-alert-success"><strong>Можно:</strong> ${bulletList(payload.allowedAfter.slice(0, 4))}</div>
      <div class="doc-section-card doc-alert-warning"><strong>Временные ограничения:</strong> ${bulletList(payload.temporaryRestrictions.slice(0, 4))}</div>
      <div class="doc-section-card"><strong>Назначения и гигиена:</strong> ${bulletList([...payload.medicationAndRinsePlan.slice(0, 3), ...payload.hygieneInstructions.slice(0, 2)])}</div>
      <div class="doc-section-card doc-alert-danger"><strong>Срочно связаться с клиникой при признаках:</strong> ${bulletList(payload.urgentWarningSigns.slice(0, 4))}</div>
    </div>
    <p style="margin:6px 0 4px;font-size:8.5px;color:#334155;">${escapeHtml(payload.telegramSummary)}</p>
    ${signatureBlock("Пациент получил памятку", signatureParty("Врач", payload.doctorFullName))}`;

			const compactStyles = `<style>
      ${pageCss}
      h1 { display: none !important; }
      body > .doc-container > .meta { display: none !important; }
      body > .doc-container > .document-status-banner { display: none !important; }
      .recs-compact-sections ul { margin: 2px 0 0 12px !important; padding: 0 !important; }
      .recs-compact-sections li { margin: 1px 0 !important; font-size: 8.5px !important; }
      .recs-compact-sections .doc-section-card { padding: 4px 6px !important; border: 0.5pt solid #cbd5e1; border-radius: 4px; }
    </style>`;

			return layout === "a4_landscape_2xa5"
				? `${compactStyles}${wrapTwoUpA5LandscapeBodyHtml(compactCardHtml, compactCardHtml)}`
				: `${compactStyles}${compactCardHtml}`;
		}

		return `<style>
      /* Page setup and general overrides */
      @page {
        size: A4;
        margin: 8mm 10mm 8mm 10mm !important;
      }
      body {
        margin: 0 !important;
        padding: 0 !important;
        font-size: 12px !important;
        line-height: 1.3 !important;
      }
      
      /* Hide redundant wrapper header (attestation & signature remain visible) */
      h1 { display: none !important; }
      body > .meta { display: none !important; }
      body > .document-status-banner { display: none !important; }
      
      /* Modern Recommendations styles */
      .recs-page-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        border-bottom: 2px solid #0f766e;
        padding-bottom: 6px;
        margin-bottom: 8px;
      }
      .recs-header-left h1 {
        display: block !important;
        font-size: 17px !important;
        color: #0f766e;
        margin: 0 !important;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.5px;
      }
      .recs-header-left p {
        margin: 2px 0 0 0 !important;
        font-size: 10px !important;
        color: #64748b;
        text-transform: uppercase;
        font-weight: 600;
      }
      .recs-status-badge {
        padding: 3px 8px;
        border-radius: 20px;
        font-size: 10px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.5px;
      }
      .recs-status-badge.issued {
        background: #dcfce7;
        color: #15803d;
        border: 1px solid #bbf7d0;
      }
      .recs-status-badge.draft {
        background: #fef3c7;
        color: #b45309;
        border: 1px solid #fde68a;
      }
      .recs-info-grid {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 6px;
        margin-bottom: 8px;
      }
      .recs-info-card {
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 6px;
        padding: 6px 8px;
        font-size: 10.5px;
        line-height: 1.3;
      }
      .recs-info-card strong {
        color: #334155;
        font-size: 11px;
      }
      .recs-info-label {
        font-size: 9px;
        color: #64748b;
        text-transform: uppercase;
        font-weight: 600;
        margin-bottom: 1px;
      }
      
      /* Grid for personalized recommendations */
      .recs-cards-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
        margin-bottom: 8px;
      }
      .recs-cards-grid .doc-section-card {
        margin: 0 !important;
        padding: 8px !important;
        border-radius: 6px !important;
      }
      .recs-cards-grid .doc-section-card h3 {
        font-size: 11.5px !important;
        margin-bottom: 3px !important;
        font-weight: 700 !important;
      }
      .recs-cards-grid ul {
        margin: 2px 0 2px 14px !important;
      }
      .recs-cards-grid li {
        margin: 1px 0 !important;
        font-size: 10.5px !important;
      }
      
      .recs-full-width-card {
        grid-column: span 2;
      }
      
      /* Hygiene styles override */
      .hygiene-badge-green {
        display: inline-block;
        background: #dcfce7;
        color: #166534;
        padding: 1px 6px;
        border-radius: 12px;
        font-size: 10px;
        font-weight: bold;
        margin-bottom: 4px;
      }
      .hygiene-badge-blue {
        display: inline-block;
        background: #eff6ff;
        color: #1e40af;
        padding: 1px 6px;
        border-radius: 12px;
        font-size: 10px;
        font-weight: bold;
        margin-bottom: 4px;
      }
      
      /* Force Page Break for Hygiene Guide */
      .full-hygiene-guide {
        page-break-before: always;
        margin-top: 0 !important;
        padding: 0 !important;
        border: none !important;
        background: none !important;
        font-size: 9.5px !important;
        line-height: 1.25 !important;
      }
      .full-hygiene-guide h2 {
        font-size: 14px !important;
        margin: 0 0 3px 0 !important;
        padding-bottom: 3px !important;
        border-bottom: 2px solid #0f766e !important;
      }
      .full-hygiene-guide h3 {
        font-size: 10.5px !important;
        margin: 6px 0 3px 0 !important;
        border-bottom: 1px solid #cbd5e1 !important;
        padding-bottom: 2px !important;
      }
      .hygiene-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
        margin: 6px 0;
      }
      .hygiene-card {
        padding: 8px !important;
        font-size: 10px !important;
        border-radius: 6px !important;
      }
      .hygiene-card ol {
        margin: 2px 0 0 12px !important;
      }
      .hygiene-card li {
        margin-bottom: 2px !important;
        line-height: 1.25 !important;
      }
      
      .hygiene-columns-grid {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 8px;
        margin: 6px 0;
      }
      .hygiene-column-box {
        padding: 8px !important;
        font-size: 9.5px !important;
        border-radius: 6px !important;
      }
      .hygiene-column-box h3 {
        margin-bottom: 4px !important;
        padding-bottom: 2px !important;
        font-size: 10.5px !important;
      }
      .hygiene-column-box ul {
        margin: 2px 0 0 12px !important;
      }
      .hygiene-column-box li {
        margin-bottom: 2px !important;
        line-height: 1.25 !important;
      }
      
      .warning-box {
        background: #fdf2f2 !important;
        border: 1px solid #fde2e2 !important;
      }
      .warning-box h3 {
        color: #9b2c2c !important;
      }
      .info-box {
        background: #f0fdf4 !important;
        border: 1px solid #dcfce7 !important;
      }
      .info-box h3 {
        color: #166534 !important;
      }
      .error-box {
        background: #fff5f5 !important;
        border: 1px solid #fed7d7 !important;
      }
      .error-box h3 {
        color: #9b2c2c !important;
      }
      
      .hygiene-math-box {
        padding: 8px !important;
        margin: 6px 0 !important;
        border-radius: 6px !important;
      }
      .hygiene-math-title {
        font-size: 10.5px !important;
        margin-bottom: 4px !important;
      }
      .hygiene-math-grid {
        gap: 6px !important;
      }
      .hygiene-math-col {
        padding: 5px !important;
        font-size: 9.5px !important;
        border-radius: 4px !important;
      }
      
      /* Keep checklist and signatures tight */
      .check-list {
        margin: 8px 0 !important;
      }
      .check-list li {
        margin-bottom: 3px !important;
        font-size: 10.5px !important;
        padding-left: 18px !important;
      }
      .check-list li::before {
        top: 0px !important;
      }
      .signatures {
        margin-top: 15px !important;
        gap: 15px !important;
      }
      .signatures p {
        font-size: 11px !important;
        margin: 0 !important;
      }
    </style>

    <div class="recs-page-header">
      <div class="recs-header-left">
        <h1>Рекомендации после приема</h1>
        <p>${escapeHtml(attestationNote)}</p>
      </div>
      <div class="recs-status-badge ${statusClass}">
        ${statusLabel}
      </div>
    </div>

    <div class="recs-info-grid">
      <div class="recs-info-card">
        <div class="recs-info-label">Пациент</div>
        <strong>Пациент (по карте)</strong>
      </div>
      <div class="recs-info-card">
        <div class="recs-info-label">Врач</div>
        <strong>${escapeHtml(payload.doctorFullName)}</strong>
      </div>
      <div class="recs-info-card">
        <div class="recs-info-label">Дата приема</div>
        <strong>${escapeHtml(payload.performedAt)}</strong>
      </div>
      <div class="recs-info-card">
        <div class="recs-info-label">Блок рекомендаций</div>
        <strong>${escapeHtml(postVisitCareTopicLabel(payload.careTopic))}</strong>
      </div>
      <div class="recs-info-card">
        <div class="recs-info-label">Процедура</div>
        <strong>${escapeHtml(payload.procedureName)}</strong>
      </div>
      <div class="recs-info-card">
        <div class="recs-info-label">Зубы / область</div>
        <strong>${escapeHtml(payload.toothOrArea)}</strong>
      </div>
      
      <div class="recs-info-card" style="grid-column: span 3;">
        <strong>Связь с клиникой:</strong> ${escapeHtml(payload.clinicContactInstruction)}
        ${payload.plannedFollowUpAt ? `<br><strong>Контрольный прием:</strong> ${escapeHtml(payload.plannedFollowUpAt)}` : ""}
      </div>
    </div>

    <div class="recs-cards-grid">
      <div class="doc-section-card doc-alert-success">
        <h3>Что можно</h3>
        ${bulletList(payload.allowedAfter)}
      </div>
      
      <div class="doc-section-card doc-alert-warning">
        <h3>Временные ограничения</h3>
        ${bulletList(payload.temporaryRestrictions)}
      </div>
      
      <div class="doc-section-card">
        <h3>Назначения и лекарства</h3>
        ${bulletList(payload.medicationAndRinsePlan)}
      </div>
      
      <div class="doc-section-card">
        <h3>Как ухаживать за зубами</h3>
        ${bulletList(payload.hygieneInstructions)}
      </div>
      
      <div class="doc-section-card">
        <h3>Что можно есть и пить</h3>
        ${bulletList(payload.nutritionInstructions)}
      </div>
      
      ${
				payload.plannedFollowUpAt
					? `
      <div class="doc-section-card doc-alert-info">
        <h3>Контрольный осмотр</h3>
        <p style="margin: 4px 0; font-size: 12px; font-weight: 600; color: #0369a1;">${escapeHtml(payload.plannedFollowUpAt)}</p>
      </div>`
					: `
      <div class="doc-section-card doc-alert-info">
        <h3>Контрольный осмотр</h3>
        <p style="margin: 4px 0; font-size: 12px; color: #475569;">Прием по плану врача или при дискомфорте</p>
      </div>`
			}
      
      <div class="doc-section-card doc-alert-danger recs-full-width-card">
        <h3>Срочно связаться с клиникой при признаках</h3>
        <div class="premium-bullet-list risks-list">
          ${bulletList(payload.urgentWarningSigns)}
        </div>
      </div>

      <div class="doc-section-card recs-full-width-card">
        <h3>Краткая памятка для пациента</h3>
        <p style="margin: 4px 0; font-size: 11.5px; color: #334155;">${escapeHtml(payload.telegramSummary)}</p>
      </div>
    </div>

    ${checkList([
			"пациент получил бумажную или электронную копию рекомендаций",
			"пациент понимает тревожные признаки и канал срочной связи",
			"короткий текст для сообщения не содержит лишних медицинских деталей",
		])}
    ${signatureBlock("Пациент получил рекомендации", signatureParty("Врач", payload.doctorFullName))}

    <!-- ВТОРАЯ СТРАНИЦА: Инфографика гигиены зубов -->
    <div class="full-hygiene-guide">
      <h2>Памятка по уходу за зубами дома</h2>
      <p style="font-size: 11px; color: #64748b; margin: -2px 0 6px 0; font-style: italic;">
        90% здоровья зубов зависит от домашнего ухода, а 10% — от работы врача. Следуйте этим шагам, чтобы реже обращаться за лечением.
      </p>
      
      <div class="hygiene-grid">
        <div class="hygiene-card morning">
          <span class="hygiene-badge-green">Утро: очищение и защита</span>
          <ol>
            <li><strong>Сначала завтрак:</strong> не чистите зубы до еды, если планируете пить кофе или сок — после чистки эмаль быстрее впитывает пигменты. До еды можно прополоскать рот водой.</li>
            <li><strong>Чистка щёткой (3–4 минуты):</strong> ведите щётку выметающими движениями от десны к краю зуба. Не давите сильно. Пасты берите с горошину — лишняя пена мешает щётке очищать налёт.</li>
            <li><strong>Ополаскиватель:</strong> со фтором — используйте сразу после чистки (почистили → сплюнули → 30 минут не пьём и не едим). Без фтора — днём после перекусов.</li>
            <li><strong>Чистка языка:</strong> очистите язык скребком или щёткой утром до завтрака — это убирает большую часть бактерий и запаха.</li>
            <li><strong>Проверка на гладкость:</strong> проведите языком по всем зубам у десны — поверхность должна быть гладкой. Если чувствуете шероховатость, дочистите.</li>
          </ol>
        </div>
        
        <div class="hygiene-card evening">
          <span class="hygiene-badge-blue">Вечер: очистка между зубами</span>
          <ol>
            <li><strong>Нить и ёршики — главное:</strong> щетка не достаёт между зубами, где чаще всего начинается кариес. Небольшая кровоточивость в первые 3–5 дней бывает при воспалении дёсен — не бросайте чистку.</li>
            <li><strong>Ирригатор:</strong> вымывает остатки еды струёй воды. Особенно нужен при коронках и имплантах — у десны быстро скапливается налёт. Используйте после нити.</li>
            <li><strong>Чистка щёткой (3–4 мин):</strong> почистите зубы, сплюньте пену, но <strong>рот водой не полощите</strong> — так фтор останется укреплять эмаль на всю ночь.</li>
            <li><strong>Дополнительно:</strong> гели для укрепления эмали по назначению врача наносите тонким слоем перед сном. После этого не пейте и не ешьте 30–40 минут.</li>
          </ol>
        </div>
      </div>
      
      <div class="hygiene-columns-grid" style="grid-template-columns: repeat(3, 1fr); gap: 8px;">
        <div class="hygiene-column-box">
          <h3>Подходящие средства ухода</h3>
          <ul>
            <li><strong>Щётка:</strong> звуковая электрическая или обычная. Жёсткость — средняя (Medium) или мягкая (Soft). Меняйте каждые 3–4 месяца: жёсткая щетина травмирует эмаль и десну.</li>
            <li><strong>Паста от кариеса:</strong> на каждый день — со фторидом 1450 ppm. При чувствительности — пасты с кальцием и гидроксиапатитом по совету врача. Не используйте сильно абразивные отбеливающие пасты каждый день.</li>
            <li><strong>Дополнительные средства:</strong> монопучковая щётка (для восьмых зубов, брекетов и труднодоступных мест), межзубные ёршики по размеру промежутка и ирригатор.</li>
            <li><strong>Уход за щёткой:</strong> сухая щетина не копит бактерии — храните щётку вертикально без закрытого футляра. Регулярно промывайте насадку и подставку.</li>
          </ul>
        </div>
        
        <div class="hygiene-column-box warning-box">
          <h3>Чего лучше избегать</h3>
          <ul>
            <li><strong>Движения «пила»:</strong> горизонтальное трение стирает шейки зубов и вызывает клиновидный дефект.</li>
            <li><strong>Сильный нажим:</strong> если щетина распушается за 2 недели, вы давите слишком сильно. Щётка должна лишь касаться зубов.</li>
            <li><strong>Бросать при крови:</strong> кровоточивость при чистке нитью — признак налёта и воспаления дёсен. Чистите аккуратно и регулярно — через 3–4 дня обычно проходит.</li>
            <li><strong>Пропущенные зоны:</strong> внутренняя сторона нижних резцов и дальние зубы — проверяйте их каждый раз.</li>
            <li><strong>Зубочистки:</strong> не используйте их — они травмируют десну между зубами. Лучше нить или ёршики.</li>
            <li><strong>Твёрдые продукты:</strong> не разгрызайте семечки, орехи и лёд — так появляются микротрещины и сколы эмали.</li>
          </ul>
        </div>
        
        <div class="hygiene-column-box info-box">
          <h3>Питание и привычки</h3>
          <ul>
            <li><strong>Стратегия чистки:</strong> Начинайте со сложных зон (внутри нижних резцов, дальние зубы), пока на щетке много свежей пасты и вы сосредоточены. Передние зубы — на десерт.</li>
            <li><strong>Чистые перерывы:</strong> Между приемами пищи должно проходить 3-4 часа для восстановления эмали слюной.</li>
            <li><strong>Вред сладостей:</strong> Вредно не количество сладкого, а частота. Лучше съесть шоколадку сразу, чем грызть по кусочку целый день.</li>
            <li><strong>Осторожно, кислота:</strong> Сразу после кислых фруктов, вина, газировок чистить щеткой нельзя 30 минут (эмаль размягчена). Прополощите рот водой! Днем после еды используйте жвачку без сахара (с ксилитом) на 10-15 минут.</li>
            <li><strong>Сухость во рту:</strong> Ночью слюны меньше. Если спите с открытым ртом или храпите — эмаль пересыхает и кариес идет в 2 раза быстрее. Сделайте пару глотков воды перед сном.</li>
          </ul>
        </div>
      </div>

      <div class="hygiene-columns-grid" style="grid-template-columns: 1.2fr 1.8fr; gap: 8px; margin-top: 4px;">
        <div class="hygiene-column-box" style="background: #fafaf9; border-color: #e7e5e4;">
          <h3 style="color: #44403c;">Общее здоровье и привычки</h3>
          <p style="font-size: 9px; margin: 0 0 4px 0; color: #44403c; line-height: 1.25;">
            • <strong>Очаг инфекции:</strong> бактерии из десны попадают в кровоток и повышают риск болезней сердца (эндокардита), осложнений диабета и проблем при беременности.
          </p>
          <p style="font-size: 9px; margin: 0; color: #44403c; line-height: 1.25;">
            • <strong>Скрежет зубами (бруксизм):</strong> если утром устаёт челюсть или болят виски, вы сжимаете зубы во сне. Обратитесь к врачу за защитной каппой — без неё зубы могут треснуть или стереться.
          </p>
        </div>
        
        <div class="hygiene-column-box error-box" style="background: #fff5f5; border-color: #fee2e2;">
          <h3 style="color: #9b2c2c;">Когда срочно записаться к врачу</h3>
          <ul style="margin: 0; padding-left: 14px; font-size: 9px; color: #742a2a; line-height: 1.25;">
            <li><strong>Застревание еды:</strong> если еда всё время застревает в одном месте, там может быть скрытый кариес или десневой карман.</li>
            <li><strong>Реакция на сладкое и холодное:</strong> ноющая боль от сладкого часто указывает на кариес, резкая боль от холодного — на кариес или клиновидный дефект.</li>
            <li><strong>Неприятный запах:</strong> запах после чистки может указывать на остатки пищи под коронкой или воспаление в десневом кармане.</li>
            <li><strong>Ранки во рту:</strong> если ранка или язва не заживает больше 14 дней, покажитесь врачу.</li>
          </ul>
        </div>
      </div>

      <div class="hygiene-math-box" style="margin-top: 4px !important;">
        <div class="hygiene-math-title">Зачем нужна регулярная гигиена</div>
        <div class="hygiene-math-grid">
          <div class="hygiene-math-col">
            <strong>Ежедневный уход и осмотры:</strong><br>
            Правильная чистка, нить и ёршики, средства по совету врача и плановая профгигиена.
          </div>
          <div class="hygiene-math-col bad">
            <strong>Меньше сложного лечения:</strong><br>
            Контроль налёта снижает риск глубокого кариеса, лечения каналов, протезирования и потери зубов.
          </div>
        </div>
        <div style="font-size: 9px; font-weight: 700; color: #0f766e; text-align: center; margin-top: 4px;">
          При регулярной гигиене и осмотрах пломбы, коронки и импланты служат дольше.
          <span style="color: #64748b; font-weight: normal; font-style: italic; margin-left: 8px;">* Профилактический осмотр — раз в 6 месяцев.</span>
        </div>
      </div>
    </div>`;
	}

	const blankMemoHtml = `<h2>Рекомендации после приема</h2>
    ${checkList([
			"не принимать пищу до окончания действия анестезии",
			"соблюдать назначенный режим, гигиену и прием препаратов",
			"при нарастающей боли, отеке, кровотечении, температуре или аллергической реакции связаться с клиникой",
			"прийти на контрольный осмотр в назначенный день",
			"индивидуальные назначения врача вписать ниже",
		])}
    <h2>Индивидуальные назначения</h2>
    <p>______________________________________________________________________________</p>
    <p>______________________________________________________________________________</p>
    ${signatureBlock("Пациент получил рекомендации", "Врач")}`;

	if (layout === "a4_landscape_2xa5") {
		return wrapTwoUpA5LandscapeBodyHtml(blankMemoHtml, blankMemoHtml);
	}
	return blankMemoHtml;
}
