/**
 * DENTE Dental CRM — FDI 11..48 Interactive Odontogram Cockpit
 * Adult 32-Teeth Arch • Integer Minor Units • Safe DOM Rendering (0 innerHTML)
 * Connected to Split Cashier Preview
 */

(function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';

  var TEETH_STATES = [
    { key: 'sound', label: 'Здоров', code: 'S', minorUnits: 0, icd: null },
    { key: 'caries', label: 'Кариес', code: 'C', minorUnits: 350000, icd: 'K02.1' },
    { key: 'restoration', label: 'Пломба', code: 'R', minorUnits: 420000, icd: 'Z96.5' },
    { key: 'crown', label: 'Коронка', code: 'K', minorUnits: 1800000, icd: 'K08.1' },
    { key: 'implant', label: 'Имплантат', code: 'I', minorUnits: 3800000, icd: 'K08.4' }
  ];

  var UPPER_RIGHT = [18, 17, 16, 15, 14, 13, 12, 11];
  var UPPER_LEFT = [21, 22, 23, 24, 25, 26, 27, 28];
  var LOWER_RIGHT = [48, 47, 46, 45, 44, 43, 42, 41];
  var LOWER_LEFT = [31, 32, 33, 34, 35, 36, 37, 38];

  var dentitionState = {};
  var latestTotalMinorUnits = 0;
  var latestPathologyCount = 0;

  var audioCtx = null;
  function playClickSound(freq) {
    try {
      if (!audioCtx) {
        var AudioContextCtor = window.AudioContext || window.webkitAudioContext;
        if (AudioContextCtor) audioCtx = new AudioContextCtor();
      }
      if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume();
      }
      if (!audioCtx) return;

      var osc = audioCtx.createOscillator();
      var gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq || 520, audioCtx.currentTime);
      gain.gain.setValueAtTime(0.035, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.06);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.06);
    } catch (err) {
      console.warn('Web Audio feedback skipped:', err);
    }
  }

  function createToothSvg() {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'tooth-icon-svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute(
      'd',
      'M12 2C8 2 6 5 6 9c0 4 2 8 3 13 0 .5.5 1 1 1s1-.5 1-1c.5-3 1-5 1-8 0 3 .5 5 1 8 0 .5.5 1 1 1s1-.5 1-1c1-5 3-9 3-13 0-4-2-7-6-7z'
    );
    svg.appendChild(path);
    return svg;
  }

  function formatMinorUnits(minorUnits) {
    var str = String(Math.abs(Math.trunc(minorUnits))).padStart(3, '0');
    var rubles = Number(str.slice(0, -2));
    var kop = str.slice(-2);
    return rubles.toLocaleString('ru-RU') + (kop !== '00' ? ',' + kop : '') + ' ₽';
  }

  function recalculateEstimate() {
    var totalMinorUnits = 0;
    var pathologies = 0;
    var soundCount = 0;

    Object.keys(dentitionState).forEach(function (fdi) {
      var stateKey = dentitionState[fdi];
      var stateObj = TEETH_STATES.find(function (s) { return s.key === stateKey; });
      if (stateObj) {
        totalMinorUnits += stateObj.minorUnits;
        if (stateKey !== 'sound') {
          pathologies++;
        } else {
          soundCount++;
        }
      }
    });

    latestTotalMinorUnits = totalMinorUnits;
    latestPathologyCount = pathologies;

    var totalEl = document.getElementById('cockpitTotalAmount');
    if (totalEl) totalEl.textContent = formatMinorUnits(totalMinorUnits);

    var countEl = document.getElementById('cockpitPathologyCount');
    if (countEl) countEl.textContent = pathologies + ' зуб.';

    var soundEl = document.getElementById('cockpitSoundCount');
    if (soundEl) soundEl.textContent = soundCount + ' / 32';
  }

  function updateToothElement(fdi) {
    var el = document.getElementById('tooth-' + fdi);
    if (!el) return;

    var currentState = dentitionState[fdi] || 'sound';
    var stateObj = TEETH_STATES.find(function (s) { return s.key === currentState; });

    TEETH_STATES.forEach(function (s) {
      el.classList.remove('tooth-status-' + s.key);
    });
    el.classList.add('tooth-status-' + currentState);

    var codeEl = el.querySelector('.tooth-status-code');
    if (codeEl) codeEl.textContent = stateObj ? stateObj.code : 'S';

    var labelText = 'Зуб ' + fdi + ' — ' + (stateObj ? stateObj.label : 'Здоров');
    el.setAttribute('title', labelText);
    el.setAttribute('aria-label', labelText + '. Нажмите, чтобы сменить статус');
  }

  function cycleTooth(fdi) {
    var current = dentitionState[fdi] || 'sound';
    var idx = TEETH_STATES.findIndex(function (s) { return s.key === current; });
    var nextIdx = (idx + 1) % TEETH_STATES.length;
    var nextState = TEETH_STATES[nextIdx];

    dentitionState[fdi] = nextState.key;
    updateToothElement(fdi);
    recalculateEstimate();

    var pitch = 440 + (nextIdx * 120);
    playClickSound(pitch);

    var statusInfo = document.getElementById('cockpitSelectedToothInfo');
    if (statusInfo) {
      statusInfo.textContent =
        'Зуб ' + fdi + ': ' + nextState.label +
        (nextState.minorUnits > 0 ? ' · ' + formatMinorUnits(nextState.minorUnits) : ' · норма');
    }
  }

  function renderRow(teethArray, containerId) {
    var container = document.getElementById(containerId);
    if (!container) return;
    container.replaceChildren();

    teethArray.forEach(function (fdi) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tooth-btn tooth-status-sound';
      btn.id = 'tooth-' + fdi;

      var fdiSpan = document.createElement('span');
      fdiSpan.className = 'tooth-fdi';
      fdiSpan.textContent = String(fdi);

      var codeSpan = document.createElement('span');
      codeSpan.className = 'tooth-status-code';
      codeSpan.textContent = 'S';

      btn.appendChild(fdiSpan);
      btn.appendChild(createToothSvg());
      btn.appendChild(codeSpan);

      btn.addEventListener('click', function () {
        cycleTooth(fdi);
      });
      container.appendChild(btn);
    });
  }

  function applyPreset(presetKey) {
    [UPPER_RIGHT, UPPER_LEFT, LOWER_RIGHT, LOWER_LEFT].forEach(function (arch) {
      arch.forEach(function (fdi) {
        dentitionState[fdi] = 'sound';
      });
    });

    if (presetKey === 'caries') {
      dentitionState[16] = 'caries';
      dentitionState[25] = 'caries';
      dentitionState[36] = 'caries';
    } else if (presetKey === 'ortho') {
      dentitionState[11] = 'crown';
      dentitionState[21] = 'crown';
      dentitionState[14] = 'restoration';
    } else if (presetKey === 'implant') {
      dentitionState[36] = 'implant';
      dentitionState[46] = 'implant';
      dentitionState[47] = 'crown';
    }

    Object.keys(dentitionState).forEach(function (fdi) {
      updateToothElement(fdi);
    });
    recalculateEstimate();
    playClickSound(640);

    var statusInfo = document.getElementById('cockpitSelectedToothInfo');
    if (statusInfo) {
      statusInfo.textContent =
        presetKey === 'caries' ? 'Шаблон: кариес 16, 25, 36' :
        presetKey === 'ortho' ? 'Шаблон: коронки 11, 21 и пломба 14' :
        presetKey === 'implant' ? 'Шаблон: имплантаты 36, 46 и коронка 47' :
        'Выставлена физиологическая норма';
    }
  }

  function openEstimateInCashier() {
    if (typeof window.activateDenteModuleTab === 'function') {
      window.activateDenteModuleTab('tabCashier');
    }

    if (latestTotalMinorUnits > 0) {
      window.dispatchEvent(new CustomEvent('dente:load-cashier-estimate', {
        detail: {
          totalMinorUnits: latestTotalMinorUnits,
          teethCount: latestPathologyCount
        }
      }));
    }

    var target = document.getElementById('clinicalModules');
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function initOdontogram() {
    renderRow(UPPER_RIGHT, 'upperRightArch');
    renderRow(UPPER_LEFT, 'upperLeftArch');
    renderRow(LOWER_RIGHT, 'lowerRightArch');
    renderRow(LOWER_LEFT, 'lowerLeftArch');

    [UPPER_RIGHT, UPPER_LEFT, LOWER_RIGHT, LOWER_LEFT].forEach(function (arch) {
      arch.forEach(function (fdi) {
        dentitionState[fdi] = 'sound';
      });
    });

    dentitionState[16] = 'caries';
    dentitionState[21] = 'crown';
    dentitionState[36] = 'implant';
    dentitionState[46] = 'restoration';

    Object.keys(dentitionState).forEach(function (fdi) {
      updateToothElement(fdi);
    });
    recalculateEstimate();

    var btnReset = document.getElementById('btnPresetReset');
    if (btnReset) btnReset.addEventListener('click', function () { applyPreset('sound'); });

    var btnCaries = document.getElementById('btnPresetCaries');
    if (btnCaries) btnCaries.addEventListener('click', function () { applyPreset('caries'); });

    var btnOrtho = document.getElementById('btnPresetOrtho');
    if (btnOrtho) btnOrtho.addEventListener('click', function () { applyPreset('ortho'); });

    var btnImplant = document.getElementById('btnPresetImplant');
    if (btnImplant) btnImplant.addEventListener('click', function () { applyPreset('implant'); });

    var btnSendToCashier = document.getElementById('btnCockpitSendToCashier');
    if (btnSendToCashier) btnSendToCashier.addEventListener('click', openEstimateInCashier);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initOdontogram);
  } else {
    initOdontogram();
  }
})();
