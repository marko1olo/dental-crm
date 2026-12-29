import {
	renderDocHeader,
	renderPatientInfoBlock,
	renderSignaturesBlock,
	SHARED_DOCUMENT_CSS,
} from "./templateStyles.js";

/**
 * Бланки ИДС: ортопедия, виниры, коронки, съемные протезы, зуботехнический наряд,
 * ортодонтия и ретенция, рентген, лучевые нагрузки, фотопротокол, несовершеннолетние, отказы от лечения и ЕГИСЗ.
 */
export const ORTHO_AND_DIAGNOSTIC_TEMPLATES_HTML: Record<string, string> = {
	ids_ortopediya: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>ИДС Ортопедическое лечение</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("ст. 20 323-ФЗ")}
  <div class="doc-title">ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ<br/>НА ОРТОПЕДИЧЕСКОЕ ЛЕЧЕНИЕ (ПРОТЕЗИРОВАНИЕ ЗУБОВ)</div>

  ${renderPatientInfoBlock()}

  <p class="doc-paragraph">
    Целью ортопедического лечения является восстановление анатомической формы разрушенных зубов, целостности зубных рядов, 
    жевательной эффективности, височно-нижнечелюстного соотношения и эстетики улыбки с помощью несъемных или съемных конструкций.
  </p>

  <div class="doc-section-title">ЭТАПЫ ЛЕЧЕНИЯ И КЛИНИЧЕСКИЕ РИСКИ</div>
  <ul class="doc-list">
    <li><strong>Препарирование опорных зубов:</strong> сошлифовывание твердых тканей зуба на толщину будущей коронки. При сохранении живой пульпы возможна временная термическая чувствительность или риск развития пульпита, требующий депульпирования зуба за отдельную плату.</li>
    <li><strong>Снятие оттисков / оптическое сканирование:</strong> возможность рвотного рефлекса, случайного расшатывания подвижных зубов или повреждения старых пломб.</li>
    <li><strong>Временные коронки:</strong> обязательны на период изготовления постоянных конструкций для защиты культи зуба от инфекции и термических раздражителей. Временный цемент может рассасываться; при расцементировке необходимо явиться к врачу.</li>
    <li><strong>Период адаптации:</strong> привыкание к новым протезам занимает от 7 дней до 1 месяца (возможны временные нарушения дикции, усиление слюноотделения, дискомфорт при жевании).</li>
    <li><strong>Сколы и поломки:</strong> сколы керамической облицовки возникают при экстремальных механических нагрузках (раскусывание твердого, травмы) либо при бруксизме (ночном скрежетании зубами).</li>
  </ul>

  ${renderSignaturesBlock("Пациент", "Врач-стоматолог ортопед")}
</div>
</body>
</html>
`,

	ids_viniry: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>ИДС Керамические виниры</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("ст. 20 323-ФЗ")}
  <div class="doc-title">ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ<br/>НА ЭСТЕТИЧЕСКУЮ РЕАБИЛИТАЦИЮ КЕРАМИЧЕСКИМИ ВИНИРАМИ</div>

  ${renderPatientInfoBlock()}

  <p class="doc-paragraph">
    Керамические виниры представляют собой тонкие высокоэстетичные микропротезы из полевошпатной керамики или дисиликата лития (стеклокерамика), 
    фиксируемые адгезивным протоколом на вестибулярную поверхность зубов зоны улыбки для коррекции цвета, формы, микроположения и закрытия диастем/трем.
  </p>

  <div class="doc-section-title">ОСОБЕННОСТИ И ПРЕДОСТОРОЖНОСТИ</div>
  <ul class="doc-list">
    <li><strong>Необратимость препарирования:</strong> сошлифовывание слоя эмали является необратимой процедурой. Зубы пожизненно будут нуждаться в искусственных реставрациях.</li>
    <li><strong>Согласование цвета и формы:</strong> форма и цвет виниров утверждаются пациентом на этапе примерки (восковое моделирование Wax-Up, макет во рту Mock-Up). После окончательной адгезивной полимеризации на цемент изменение цвета невозможно.</li>
    <li><strong>Ограничения в эксплуатации:</strong> категорически запрещено откусывать винирами твердую пищу (орехи, сухари, цельные яблоки, кости, лед), грызть ногти, ручки, нитки.</li>
    <li><strong>Защитная капа при бруксизме:</strong> при повышенном тонусе жевательных мышц или ночном скрежетании обязательно изготовление и ношение ночной защитной капы. Отказ от капы аннулирует гарантию на сколы.</li>
  </ul>

  ${renderSignaturesBlock("Пациент", "Врач-стоматолог ортопед")}
</div>
</body>
</html>
`,

	ids_nesemnye_ortopedicheskie_konstrukcii: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>ИДС Несъемное протезирование</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("ст. 20 323-ФЗ")}
  <div class="doc-title">ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ<br/>НА НЕСЪЕМНЫЕ ОРТОПЕДИЧЕСКИЕ КОНСТРУКЦИИ (КОРОНКИ, МОСТЫ, ВКЛАДКИ)</div>

  ${renderPatientInfoBlock()}

  <p class="doc-paragraph">
    Ознакомлен(а) с выбранным материалом конструкций (диоксид циркония с индивидуальным нанесением, прессованная стеклокерамика, металлокерамика). 
    Согласовал(а) анатомическую форму, рельеф и цвет будущих коронок по шкале VITA на этапах примерки до окончательной постоянной фиксации.
  </p>
  <p class="doc-paragraph">
    Предупрежден(а) о необходимости немедленного обращения в клинику при возникновении ощущения завышения прикуса, 
    подвижности конструкции или воспалении десневого края вокруг уступа.
  </p>

  ${renderSignaturesBlock("Пациент", "Врач-ортопед")}
</div>
</body>
</html>
`,

	ids_semnye_ortopedicheskie_konstrukcii: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>ИДС Съемное протезирование</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("ст. 20 323-ФЗ")}
  <div class="doc-title">ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ<br/>НА СЪЕМНОЕ ПРОТЕЗИРОВАНИЕ (БЮГЕЛЬНЫЕ И ПЛАСТИНОЧНЫЕ ПРОТЕЗЫ)</div>

  ${renderPatientInfoBlock()}

  <p class="doc-paragraph">
    Мне разъяснено, что адаптация к съемным пластиночным или бюгельным протезам длится от 2 до 6 недель и сопровождается повышенным слюноотделением, 
    изменением вкусовых ощущений и натиранием слизистой оболочки десны.
  </p>
  <p class="doc-paragraph">
    В период привыкания требуется проведение от 1 до 4 коррекций базиса протеза врачом. Категорически запрещено самостоятельно подпиливать или изгибать кламмеры протеза! 
    Перед визитом на коррекцию необходимо носить протез не менее 3–4 часов для отчетливого отпечатка натертого участка.
  </p>

  ${renderSignaturesBlock("Пациент", "Врач-ортопед")}
</div>
</body>
</html>
`,

	"dental-work-order": `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>Заказ-наряд в зуботехническую лабораторию</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("Заказ-наряд № {{Документ.Номер}}")}
  <div class="doc-title">ЗАКАЗ-НАРЯД В ЗУБОТЕХНИЧЕСКУЮ ЛАБОРАТОРИЮ № {{Документ.Номер}}</div>
  <div class="doc-subtitle">от {{ТекущаяПолнаяДата}}</div>

  <!-- Реквизиты клиники, лаборатории и пациента -->
  <table class="doc-table" style="margin: 10px 0; font-size: 8.5pt;">
    <tr>
      <td style="width: 50%; vertical-align: top;">
        <strong>Заказчик (Клиника):</strong> {{Клиника.Название}}<br/>
        ИНН: {{Клиника.ИНН}} • Тел: {{Клиника.Телефон}}<br/>
        Адрес: {{Клиника.Адрес}}<br/>
        <strong>Лечащий врач-ортопед:</strong> {{АктивныйВрач.ФИО}} ({{АктивныйВрач.Должность}})
      </td>
      <td style="width: 50%; vertical-align: top;">
        <strong>Исполнитель (ЗТЛ):</strong> {{Лаборатория.Название}}<br/>
        <strong>Зубной техник:</strong> {{ЗубнойТехник.ФИО}}<br/>
        <strong>Пациент:</strong> {{Пациент.ФИО}} ({{Пациент.Пол}}, {{Пациент.Возраст}} лет)<br/>
        Дата рожд.: {{Пациент.ДатаРождения}} • Медкарта № {{Пациент.НомерКарты}}
      </td>
    </tr>
  </table>

  <!-- Таблица ортопедических работ -->
  <div class="doc-section-title">СПЕЦИФИКАЦИЯ ЗУБОТЕХНИЧЕСКИХ РАБОТ И КОНСТРУКЦИЙ</div>
  <table class="doc-table">
    <thead>
      <tr>
        <th style="width: 5%;">№</th>
        <th style="width: 10%;">Зуб (FDI)</th>
        <th style="width: 12%;">Код услуги</th>
        <th>Вид работы / Конструкция / Материал</th>
        <th style="width: 7%;">Кол-во</th>
        <th style="width: 14%;">Цвет (VITA)</th>
        <th style="width: 14%;">Сумма (руб.)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="text-align: center;">1</td>
        <td style="text-align: center; font-weight: bold;">11, 21</td>
        <td style="text-align: center;">A16.07.004</td>
        <td>Одиночная коронка из диоксида циркония (ZrO2) с индивидуализацией</td>
        <td style="text-align: center;">2</td>
        <td style="text-align: center; font-weight: bold;">{{ЗаказНаряд.Цвет}}</td>
        <td style="text-align: right;">36 000,00</td>
      </tr>
      <tr>
        <td style="text-align: center;">2</td>
        <td style="text-align: center; font-weight: bold;">14, 15</td>
        <td style="text-align: center;">A16.07.003</td>
        <td>Керамический винир из прессованной стеклокерамики (дисиликат лития) с послойным нанесением полевошпатной керамики</td>
        <td style="text-align: center;">2</td>
        <td style="text-align: center; font-weight: bold;">{{ЗаказНаряд.Цвет}}</td>
        <td style="text-align: right;">38 000,00</td>
      </tr>
      <tr>
        <td style="text-align: center;">3</td>
        <td style="text-align: center; font-weight: bold;">46</td>
        <td style="text-align: center;">A16.07.006</td>
        <td>Коронка на имплантате с винтовой фиксацией (Ti-base + цельноциркониевая коронка)</td>
        <td style="text-align: center;">1</td>
        <td style="text-align: center; font-weight: bold;">{{ЗаказНаряд.Цвет}}</td>
        <td style="text-align: right;">28 000,00</td>
      </tr>
    </tbody>
    <tfoot>
      <tr style="font-weight: bold; background: #f8fafc;">
        <td colspan="6" style="text-align: right;">ИТОГО ПО ЗАКАЗ-НАРЯДУ:</td>
        <td style="text-align: right; color: #0f766e;">{{Сумма}}</td>
      </tr>
    </tfoot>
  </table>

  <div style="margin: 6px 0 10px 0; font-size: 8.5pt;">
    Сумма прописью: <strong>{{СуммаПрописью}}</strong>
  </div>

  <!-- Технические и клинические параметры -->
  <div class="doc-section-title">ТЕХНИЧЕСКИЕ И КЛИНИЧЕСКИЕ ПАРАМЕТРЫ ЗАКАЗА</div>
  <table class="doc-table" style="font-size: 8.5pt;">
    <tr>
      <td style="width: 35%; background: #f8fafc; font-weight: bold;">Цвет по шкале VITA / 3D Master:</td>
      <td><strong>{{ЗаказНаряд.Цвет}}</strong></td>
    </tr>
    <tr>
      <td style="background: #f8fafc; font-weight: bold;">Цифровой 3D STL-скан / CAD проект:</td>
      <td>{{ЗаказНаряд.StlСсылка}}</td>
    </tr>
    <tr>
      <td style="background: #f8fafc; font-weight: bold;">Дата примерки каркаса / конструкции:</td>
      <td><strong>{{ЗаказНаряд.ДатаПримерки}}</strong></td>
    </tr>
    <tr>
      <td style="background: #f8fafc; font-weight: bold;">Ожидаемая дата сдачи работы в клинику:</td>
      <td><strong>{{Документ.ДатаОкончания}}</strong></td>
    </tr>
    <tr>
      <td style="background: #f8fafc; font-weight: bold;">Тип культи и окклюзия:</td>
      <td>Уступ chamfer 0.8 мм, погружение 0.2 мм, клыковое ведение, множественные фиссурно-бугорковые контакты.</td>
    </tr>
    <tr>
      <td style="background: #f8fafc; font-weight: bold;">Клинические указания и комментарии:</td>
      <td><em>{{ЗаказНаряд.Комментарий}}</em></td>
    </tr>
  </table>

  <!-- Подписи сторон -->
  <table class="doc-table" style="margin-top: 16px;">
    <tr>
      <td style="width: 50%;">
        <strong>Врач-стоматолог ортопед:</strong><br/><br/>
        Подпись: _____________________ / {{АктивныйВрач.ФамилияИнициалы}} /<br/>
        <div class="doc-sig-caption">({{АктивныйВрач.Должность}})</div>
        <div style="margin-top: 6px;">Дата передачи в ЗТЛ: {{ТекущаяПолнаяДата}}</div>
      </td>
      <td style="width: 50%;">
        <strong>Зубной техник / Ответственный ЗТЛ:</strong><br/><br/>
        Подпись: _____________________ / {{ЗубнойТехник.ФИО}} /<br/>
        <div class="doc-sig-caption">(Заказ принят в производство)</div>
        <div style="margin-top: 6px;">М.П. Лаборатории</div>
      </td>
    </tr>
  </table>
</div>
</body>
</html>
`,

	ids_ortodontiya_obshchee: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>ИДС Ортодонтическое лечение</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("ст. 20 323-ФЗ")}
  <div class="doc-title">ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ<br/>НА ОРТОДОНТИЧЕСКОЕ ЛЕЧЕНИЕ (БРЕКЕТ-СИСТЕМЫ, ЭЛАЙНЕРЫ)</div>

  ${renderPatientInfoBlock()}

  <p class="doc-paragraph">
    Целью ортодонтического лечения является коррекция аномалий прикуса, нормализация окклюзии, устранение скученности или промежутков 
    и выравнивание зубных рядов. Средняя продолжительность активного перемещения зубов составляет от 12 до 36 месяцев.
  </p>

  <div class="doc-section-title">РИСКИ И ОБЯЗАТЕЛЬСТВА ПАЦИЕНТА</div>
  <ul class="doc-list">
    <li><strong>Деминерализация эмали:</strong> при неудовлетворительной гигиене вокруг брекетов образуется налет, вызывающий кариес в стадии белого пятна. Врач имеет право снять брекет-систему при категорическом несоблюдении гигиены.</li>
    <li><strong>Резорбция верхушек корней:</strong> биологическая перестройка костной ткани может сопровождаться минимальным укорочением верхушек корней зубов (апикальная резорбция 1–2 мм).</li>
    <li><strong>Дисфункция ВНЧС:</strong> в процессе изменения контактов зубов возможны адаптационные щелчки или мышечное напряжение в области челюстных суставов.</li>
  </ul>

  ${renderSignaturesBlock("Пациент", "Врач-ортодонт")}
</div>
</body>
</html>
`,

	ids_ortodontiya_retenciya: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>ИДС Ретенционный период</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("ст. 20 323-ФЗ")}
  <div class="doc-title">ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ<br/>НА РЕТЕНЦИОННЫЙ ПЕРИОД ОРТОДОНТИЧЕСКОГО ЛЕЧЕНИЯ</div>

  ${renderPatientInfoBlock()}

  <p class="doc-paragraph">
    После снятия активной аппаратуры (брекетов или элайнеров) зубы и периодонтальные связки обладают тенденцией к возврату в исходное положение (рецидив). 
    Ретенционный период — обязательный завершающий этап ортодонтического лечения, закрепляющий достигнутый результат.
  </p>
  <p class="doc-paragraph">
    Срок ретенции у взрослых пациентов равен как минимум двум срокам активного лечения (не менее 4 лет), а при ряде патологий является пожизненным. 
    Используется комбинация несъемного проволочного ретейнера на передние 6 зубов и прозрачных ночных капп. 
    При поломке или отклейке ретейнера пациент обязан обратиться к врачу в течение 24–48 часов во избежание смещения зубов.
  </p>

  ${renderSignaturesBlock("Пациент", "Врач-ортодонт")}
</div>
</body>
</html>
`,

	"orthodontic-card": `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>Ортодонтическая карта</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("Форма 043-1/у")}
  <div class="doc-title">МЕДИЦИНСКАЯ КАРТА ОРТОДОНТИЧЕСКОГО ПАЦИЕНТА</div>
  ${renderPatientInfoBlock()}
  <div class="doc-section-title">ДИАГНОСТИЧЕСКИЕ ДАННЫЕ И ПЛАН АППАРАТУРЫ</div>
  <p class="doc-paragraph">ТРГ боковая, расчет моделей по Тонну, Пону, Снагиной, фотопротокол лица и зубных рядов. План перемещения и механика дуг.</p>
  ${renderSignaturesBlock("Пациент", "Врач-ортодонт")}
</div>
</body>
</html>
`,

	"orthodontic-card-epicrisis": `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>Эпикриз ортодонтического лечения</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("Эпикриз")}
  <div class="doc-title">ЭПИКРИЗ ОРТОДОНТИЧЕСКОГО ЛЕЧЕНИЯ ПАЦИЕНТА</div>
  ${renderPatientInfoBlock()}
  <p class="doc-paragraph">Оценка достигнутых окклюзионных контактов I класса по Энглю, торка, ангуляции и стабильности ретенционного протокола.</p>
  ${renderSignaturesBlock("Пациент", "Врач-ортодонт")}
</div>
</body>
</html>
`,

	"orthodontic-card-observation": `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>Диспансерное наблюдение ортодонтии</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("Наблюдение")}
  <div class="doc-title">ЛИСТ КОНТРОЛЬНОГО НАБЛЮДЕНИЯ В РЕТЕНЦИОННОМ ПЕРИОДЕ</div>
  ${renderPatientInfoBlock()}
  <p class="doc-paragraph">Контроль целостности несъемного ретейнера и плотности прилегания ночных ретенционных капп.</p>
  ${renderSignaturesBlock("Пациент", "Врач-ортодонт")}
</div>
</body>
</html>
`,

	ids_obshchee_dlya_nesovershennoletnikh: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>ИДС для несовершеннолетних</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("ст. 20 323-ФЗ")}
  <div class="doc-title">ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ<br/>НА МЕДИЦИНСКОЕ ВМЕШАТЕЛЬСТВО НЕСОВЕРШЕННОЛЕТНЕМУ ПАЦИЕНТУ</div>
  ${renderPatientInfoBlock()}
  <p class="doc-paragraph">
    Я, законный представитель (родитель, усыновитель, опекун) несовершеннолетнего {{Пациент.ФИО}}, даю информированное согласие 
    на стоматологический осмотр, диагностику и комплексное лечение ребенка в клинике {{Клиника.Название}}.
  </p>
  ${renderSignaturesBlock("Законный представитель ребенка", "Детский врач-стоматолог")}
</div>
</body>
</html>
`,

	ids_rentgen: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>ИДС Рентгенологическое исследование</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("СанПиН 2.6.4115-25")}
  <div class="doc-title">ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ<br/>НА ПРОВЕДЕНИЕ РЕНТГЕНОЛОГИЧЕСКОГО ИССЛЕДОВАНИЯ</div>
  ${renderPatientInfoBlock()}
  <p class="doc-paragraph">
    Даю согласие на лучевое диагностическое исследование (цифровая радиовизиография, ОПТГ, конусно-лучевая компьютерная томография КЛКТ). 
    Осведомлен(а), что лучевая нагрузка при современных цифровых датчиках минимальна и соответствует требованиям СанПиН 2.6.4115-25 и НРБ-99/2009.
  </p>
  ${renderSignaturesBlock("Пациент", "Рентгенолаборант / Врач")}
</div>
</body>
</html>
`,

	"x-ray-protocol": `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>Протокол рентген исследования</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("Протокол КЛКТ/ОПТГ")}
  <div class="doc-title">ПРОТОКОЛ РЕНТГЕНОЛОГИЧЕСКОГО ИССЛЕДОВАНИЯ</div>
  ${renderPatientInfoBlock()}
  <p class="doc-paragraph">Описание состояния костной ткани альвеолярных отростков, проходимости каналов, периапикальных очагов деструкции и верхнечелюстных пазух.</p>
  ${renderSignaturesBlock("Пациент", "Врач-рентгенолог")}
</div>
</body>
</html>
`,

	"x-ray-dose-load": `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>Лист лучевых нагрузок</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("СанПиН 2.6.4115-25")}
  <div class="doc-title">ЛИСТ УЧЕТА ДОЗОВЫХ НАГРУЗОК ПАЦИЕНТА ПРИ РЕНТГЕНОЛОГИЧЕСКИХ ИССЛЕДОВАНИЯХ</div>
  ${renderPatientInfoBlock()}
  <table class="doc-table">
    <thead><tr><th>Дата</th><th>Вид исследования</th><th>Область исследования</th><th>Доза (мЗв)</th><th>Подпись лаборанта</th></tr></thead>
    <tbody><tr><td>{{ТекущаяДата}}</td><td>Цифровая визиография / КЛКТ</td><td>Зубной ряд</td><td>0.02 - 0.05</td><td>______</td></tr></tbody>
  </table>
  ${renderSignaturesBlock("Пациент", "Ответственный за радиационную безопасность")}
</div>
</body>
</html>
`,

	ids_fotoprotokol: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>ИДС Фотопротокол</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("ст. 20 323-ФЗ")}
  <div class="doc-title">ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ<br/>НА ПРОВЕДЕНИЕ ДЕНТАЛЬНОГО ФОТОПРОТОКОЛА</div>
  ${renderPatientInfoBlock()}
  <p class="doc-paragraph">
    Согласен(на) на проведение фотосъемки лица и зубных рядов с целью планирования лечения, контроля динамики, 
    демонстрации промежуточных этапов и сохранения в электронной медицинской карте {{Клиника.Название}}.
  </p>
  ${renderSignaturesBlock("Пациент", "Врач-стоматолог")}
</div>
</body>
</html>
`,

	otkaz_v_peredache_dannykh_v_egisz: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>Отказ в передаче данных в ЕГИСЗ</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("152-ФЗ / 323-ФЗ")}
  <div class="doc-title">ЗАЯВЛЕНИЕ ОБ ОТКАЗЕ ОТ ПЕРЕДАЧИ ПЕРСОНАЛЬНЫХ ДАННЫХ<br/>И СВЕДЕНИЙ О СОСТОЯНИИ ЗДОРОВЬЯ В ЕГИСЗ МИНЗДРАВА РФ</div>
  ${renderPatientInfoBlock()}
  <p class="doc-paragraph">
    Я, {{Пациент.ФИО}}, реализуя свои законные права, установленные Федеральным законом № 152-ФЗ «О персональных данных», 
    заявляю о своем отказе от передачи сведений о моем лечении и электронных медицинских документов в федеральную систему ЕГИСЗ 
    и региональные медицинские информационные системы.
  </p>
  ${renderSignaturesBlock("Пациент (Заявитель)", "Руководитель клиники")}
</div>
</body>
</html>
`,

	otkaz_ot_lecheniya: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"/><title>Отказ от медицинского вмешательства</title>${SHARED_DOCUMENT_CSS}</head>
<body>
<div class="doc-wrapper">
  ${renderDocHeader("ст. 20 323-ФЗ")}
  <div class="doc-title">ОТКАЗ ОТ МЕДИЦИНСКОГО ВМЕШАТЕЛЬСТВА (СТОМАТОЛОГИЧЕСКОГО ЛЕЧЕНИЯ)</div>
  ${renderPatientInfoBlock()}
  <p class="doc-paragraph">
    Я, {{Пациент.ФИО}}, отказываюсь от предложенного врачом медицинского вмешательства / продолжения плана лечения.
  </p>
  <p class="doc-paragraph">
    Мне в доступной форме разъяснены возможные последствия отказа: распространение инфекции, потеря зуба, 
    развитие остеомиелита, флегмоны и иных жизнеугрожающих гнойно-воспалительных осложнений челюстно-лицевой области.
  </p>
  ${renderSignaturesBlock("Пациент", "Врач-стоматолог")}
</div>
</body>
</html>
`,
};
