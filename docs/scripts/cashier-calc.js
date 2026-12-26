/**
 * DENTE Dental CRM — Cashbox & Split Payment Interactive Showcase
 * Multi-tender Split (Cash + Card + SBP QR + Deposit) • Integer Kopecks • Warranty Act
 */

(function () {
  'use strict';

  var DEFAULT_ITEM_TITLE = 'Лечение периодонтита K04.5';
  var INVOICE_KOPECKS = 1850000;
  var INITIAL_TENDERS = {
    cash: 5000,
    card: 10000,
    sbp: 3500,
    deposit: 0
  };

  function kopecksToInputString(kopecks) {
    var abs = Math.abs(Math.trunc(kopecks));
    var str = String(abs).padStart(3, '0');
    var rub = str.slice(0, -2);
    var kop = str.slice(-2);
    return kop === '00' ? String(Number(rub)) : String(Number(rub)) + '.' + kop;
  }

  function kopecksToDisplayParts(kopecks) {
    var sign = kopecks < 0 ? '-' : '';
    var abs = Math.abs(Math.trunc(kopecks));
    var str = String(abs).padStart(3, '0');
    var rublesStr = str.slice(0, -2);
    var kop = str.slice(-2);
    var rubles = Number(rublesStr);
    return {
      sign: sign,
      rubles: rubles.toLocaleString('ru-RU'),
      kop: kop,
      hasFraction: kop !== '00'
    };
  }

  function formatKopecks(kopecks) {
    var p = kopecksToDisplayParts(kopecks);
    return p.sign + p.rubles + ',' + p.kop + ' ₽';
  }

  function formatRubSummary(kopecks) {
    var p = kopecksToDisplayParts(kopecks);
    return p.sign + p.rubles + (p.hasFraction ? ',' + p.kop : '') + ' ₽';
  }

  function parseInputKopecks(inputId) {
    var el = document.getElementById(inputId);
    if (!el) return { value: 0, error: null };
    var raw = String(el.value).replace(/\s+/g, '').replace(',', '.');
    if (raw === '') return { value: 0, error: null };
    if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) {
      return { value: 0, error: 'Введите неотрицательную сумму (до двух знаков после запятой).' };
    }
    var parts = raw.split('.');
    var rubles = Number(parts[0]);
    var frac = (parts[1] || '').padEnd(2, '0');
    var kop = Number(frac);
    var resultKop = Number(String(rubles) + frac);
    if (!Number.isSafeInteger(resultKop)) {
      return { value: 0, error: 'Сумма выходит за допустимый диапазон.' };
    }
    return { value: resultKop, error: null };
  }

  function recalculateCashier() {
    var cash = parseInputKopecks('inputCash');
    var card = parseInputKopecks('inputCard');
    var sbp = parseInputKopecks('inputSbp');
    var deposit = parseInputKopecks('inputDeposit');

    var validationEl = document.getElementById('cashierValidationNote');
    var firstError = cash.error || card.error || sbp.error || deposit.error;
    if (validationEl) {
      validationEl.textContent = firstError || '';
    }

    var totalPaidKop = cash.value + card.value + sbp.value + deposit.value;
    var diffKop = INVOICE_KOPECKS - totalPaidKop;

    var totalPaidEl = document.getElementById('cashierTotalPaid');
    if (totalPaidEl) totalPaidEl.textContent = formatRubSummary(totalPaidKop);

    var balanceEl = document.getElementById('cashierBalanceStatus');
    var guaranteeBanner = document.getElementById('guaranteeActBanner');

    if (totalPaidKop === 0 && INVOICE_KOPECKS === 0) {
      if (balanceEl) {
        balanceEl.textContent = 'Гарантийный акт (0 ₽)';
        balanceEl.className = 'status-badge badge-win';
      }
      if (guaranteeBanner) guaranteeBanner.classList.add('active');
    } else if (diffKop === 0) {
      if (balanceEl) {
        balanceEl.textContent = 'Оплачено полностью';
        balanceEl.className = 'status-badge badge-win';
      }
      if (guaranteeBanner) guaranteeBanner.classList.remove('active');
    } else if (diffKop > 0) {
      if (balanceEl) {
        balanceEl.textContent = 'К доплате: ' + formatRubSummary(diffKop);
        balanceEl.className = 'status-badge badge-warn';
      }
      if (guaranteeBanner) guaranteeBanner.classList.remove('active');
    } else {
      if (balanceEl) {
        balanceEl.textContent = 'Сдача пациенту: ' + formatRubSummary(Math.abs(diffKop));
        balanceEl.className = 'status-badge badge-win';
      }
      if (guaranteeBanner) guaranteeBanner.classList.remove('active');
    }

    updateReceiptTicket(cash.value, card.value, sbp.value, deposit.value);
  }

  function updateReceiptTicket(cashKop, cardKop, sbpKop, depositKop) {
    var rItemAmount = document.getElementById('receiptItemAmount');
    if (rItemAmount) rItemAmount.textContent = formatKopecks(INVOICE_KOPECKS);

    var rTotal = document.getElementById('receiptTotal');
    if (rTotal) rTotal.textContent = formatKopecks(INVOICE_KOPECKS);

    var rCash = document.getElementById('receiptCash');
    if (rCash) rCash.textContent = formatKopecks(cashKop);

    var rCard = document.getElementById('receiptCard');
    if (rCard) rCard.textContent = formatKopecks(cardKop);

    var rSbp = document.getElementById('receiptSbp');
    if (rSbp) rSbp.textContent = formatKopecks(sbpKop);

    var rDeposit = document.getElementById('receiptDeposit');
    if (rDeposit) rDeposit.textContent = formatKopecks(depositKop);

    var rDate = document.getElementById('receiptDate');
    if (rDate) {
      var now = new Date();
      rDate.textContent = now.toLocaleDateString('ru-RU') + ' ' + now.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    }
  }

  function setTenders(cashRub, cardRub, sbpRub, depositRub, invoiceKop) {
    if (typeof invoiceKop === 'number') {
      INVOICE_KOPECKS = invoiceKop;
      var invEl = document.getElementById('cashierInvoiceDue');
      if (invEl) invEl.textContent = formatRubSummary(INVOICE_KOPECKS);
    }
    var cIn = document.getElementById('inputCash');
    var dIn = document.getElementById('inputCard');
    var sIn = document.getElementById('inputSbp');
    var pIn = document.getElementById('inputDeposit');

    if (cIn) cIn.value = String(cashRub);
    if (dIn) dIn.value = String(cardRub);
    if (sIn) sIn.value = String(sbpRub);
    if (pIn) pIn.value = String(depositRub);

    recalculateCashier();
  }

  function initCashierCalc() {
    ['inputCash', 'inputCard', 'inputSbp', 'inputDeposit'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) {
        el.addEventListener('input', recalculateCashier);
      }
    });

    var btnFullCard = document.getElementById('btnSplit100Card');
    if (btnFullCard) {
      btnFullCard.addEventListener('click', function () {
        var amount = INVOICE_KOPECKS > 0 ? INVOICE_KOPECKS : 1850000;
        setTenders(0, kopecksToInputString(amount), 0, 0, amount);
      });
    }

    var btnFullSbp = document.getElementById('btnSplit100Sbp');
    if (btnFullSbp) {
      btnFullSbp.addEventListener('click', function () {
        var amount = INVOICE_KOPECKS > 0 ? INVOICE_KOPECKS : 1850000;
        setTenders(0, 0, kopecksToInputString(amount), 0, amount);
      });
    }

    var btnHalfSplit = document.getElementById('btnSplitHalf');
    if (btnHalfSplit) {
      btnHalfSplit.addEventListener('click', function () {
        var amount = INVOICE_KOPECKS > 0 ? INVOICE_KOPECKS : 1850000;
        var cardPart = Math.floor(amount / 2);
        var cashPart = Math.floor((amount - cardPart) / 2);
        var sbpPart = amount - cardPart - cashPart;
        setTenders(
          kopecksToInputString(cashPart),
          kopecksToInputString(cardPart),
          kopecksToInputString(sbpPart),
          0,
          amount
        );
      });
    }

    var btnZeroGuarantee = document.getElementById('btnSplitGuarantee');
    if (btnZeroGuarantee) {
      btnZeroGuarantee.addEventListener('click', function () {
        setTenders(0, 0, 0, 0, 0);
      });
    }

    window.addEventListener('dente:load-cashier-estimate', function (e) {
      var detail = e && e.detail ? e.detail : null;
      if (!detail || typeof detail.totalMinorUnits !== 'number' || detail.totalMinorUnits <= 0) {
        return;
      }
      var totalKop = Math.trunc(detail.totalMinorUnits);
      var cardPart = Math.floor(totalKop / 2);
      var sbpPart = totalKop - cardPart;
      var itemTitleEl = document.getElementById('receiptItemTitle');
      if (itemTitleEl) {
        itemTitleEl.textContent = detail.teethCount > 0
          ? 'Смета по формуле FDI (' + detail.teethCount + ' зуб.)'
          : DEFAULT_ITEM_TITLE;
      }
      setTenders(0, kopecksToInputString(cardPart), kopecksToInputString(sbpPart), 0, totalKop);
    });

    setTenders(INITIAL_TENDERS.cash, INITIAL_TENDERS.card, INITIAL_TENDERS.sbp, INITIAL_TENDERS.deposit, INVOICE_KOPECKS);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCashierCalc);
  } else {
    initCashierCalc();
  }
})();
