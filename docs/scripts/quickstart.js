/**
 * DENTE Dental CRM — Quickstart Engine & Interactive Terminal Tabs
 * Local Dev / macOS / Windows / CLI / Docker Tabs • Copy Snippet Feedback
 */

(function () {
  'use strict';

  var CLI_OUTPUTS = {
    'doctor': [
      '========================================================================',
      '  DENTE Dental CRM — Environment Diagnostic Doctor',
      '========================================================================',
      '  <span class="out-ok">[OK]</span>    OS Platform             : Linux / macOS / Windows (x64/arm64)',
      '  <span class="out-ok">[OK]</span>    Node.js Engine          : v24.x (Node.js >= 22 verified)',
      '  <span class="out-ok">[OK]</span>    Port 4000 (API/Web)     : Available (Ready to bind)',
      '  <span class="out-ok">[OK]</span>    Port 4100 (WS Broker)   : Available (Ready to bind)',
      '  <span class="out-ok">[OK]</span>    PostgreSQL Ports        : 5432 (Default PostgreSQL Listening)',
      '  <span class="out-ok">[OK]</span>    LAN Network IP          : 192.168.1.100 (Tablet access endpoint)',
      '  <span class="out-ok">[OK]</span>    Disk Space (&gt;2 GB)      : 120.40 GB free (Min: 2.0 GB required)',
      '  <span class="out-ok">[OK]</span>    Database Connection     : Connected to dental_crm (PostgreSQL 18)',
      '------------------------------------------------------------------------',
      '<span class="out-cyan">Diagnostic Summary: 8 passed, 0 warnings, 0 failures.</span>'
    ].join('\n'),

    'preflight': [
      '========================================================================',
      '  DENTE Dental CRM — Preflight & Cluster Arbitration Engine',
      '========================================================================',
      '  <span class="out-ok">[OK]</span>    Crash Recovery (PID)    : Clean shutdown state verified (no postmaster.pid lock)',
      '  <span class="out-ok">[OK]</span>    DB Port Arbitration     : Port 5432 active and responding (PostgreSQL Default)',
      '  <span class="out-ok">[OK]</span>    Schema Migrations       : Drizzle SQL migrations verified on disk (up to 0334)',
      '------------------------------------------------------------------------',
      '  <span class="out-cyan">[OK] Preflight checks passed. DENTE CRM cluster is ready to boot.</span>'
    ].join('\n'),

    'info': [
      '========================================================================',
      '  DENTE Dental CRM — Instant Tablet & Network Access Cockpit',
      '========================================================================',
      '  Local Access   : http://localhost:4000',
      '  Tablet Access  : http://192.168.1.100:4000',
      '  Dev Frontend   : http://127.0.0.1:5173 (API proxy -> 127.0.0.1:4100)',
      '------------------------------------------------------------------------',
      '  Scan the terminal QR code below on an iPad, Android Tablet or Phone:',
      '<span class="out-ok">█████████████████████████████</span>',
      '<span class="out-ok">██ ▄▄▄▄▄ █▀▀▀ ▄▀█ ▄█ ▄▄▄▄▄ ██</span>',
      '<span class="out-ok">██ █   █ ██ ▄▀███▄██ █   █ ██</span>',
      '<span class="out-ok">██ █▄▄▄█ █▄▀▄▀▄▀█  █ █▄▄▄█ ██</span>',
      '<span class="out-ok">██▄▄▄▄▄▄▄█▄▀ █▄▀▄▀▄█▄▄▄▄▄▄▄██</span>',
      '<span class="out-ok">██▄▀▄█▄█▄▀██ █▀  ███▀▀▄██▄▀██</span>',
      '<span class="out-ok">█████  ▀▄█▄▄▀▀▄  █ ▀   █▄ ▄██</span>',
      '<span class="out-ok">███▀█▀█▄▄▀ ▀   ▄ ▄▄▀  █ █▄ ██</span>',
      '<span class="out-ok">██▄▀▀▀ ▄▄▀ █▀▄  ▄▀▄ ▀ ▄▀▄ ▄██</span>',
      '<span class="out-ok">██▄███▄█▄█ █  ▄  ▄ ▄▄▄  ▀▀▀██</span>',
      '<span class="out-ok">██ ▄▄▄▄▄ ██ ▀▀▄▀█  █▄█ ▀█▄▄██</span>',
      '<span class="out-ok">█████████████████████████████</span>'
    ].join('\n')
  };

  function initModuleTabs() {
    var tabs = document.querySelectorAll('.mod-tab-btn');
    var panels = document.querySelectorAll('.module-panel');

    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        var targetId = tab.getAttribute('data-tab');
        tabs.forEach(function (t) { t.classList.remove('active'); });
        panels.forEach(function (p) { p.classList.remove('active'); });

        tab.classList.add('active');
        var targetPanel = document.getElementById(targetId);
        if (targetPanel) targetPanel.classList.add('active');
      });
    });
  }

  function initInstallTabs() {
    var tabs = document.querySelectorAll('.install-tab-btn');
    var panes = document.querySelectorAll('.install-pane');

    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        var targetId = tab.getAttribute('data-target');
        tabs.forEach(function (t) { t.classList.remove('active'); });
        panes.forEach(function (p) { p.classList.remove('active'); });

        tab.classList.add('active');
        var targetPane = document.getElementById(targetId);
        if (targetPane) targetPane.classList.add('active');
      });
    });
  }

  function initCliButtons() {
    var cliBtns = document.querySelectorAll('.cli-sub-btn');
    var termOutput = document.getElementById('cliTerminalOutput');
    var termCmd = document.getElementById('cliTerminalCmd');

    cliBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var cmd = btn.getAttribute('data-cmd');
        cliBtns.forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');

        if (termCmd) termCmd.textContent = 'npm run dente:' + cmd;
        if (termOutput && CLI_OUTPUTS[cmd]) {
          termOutput.innerHTML = CLI_OUTPUTS[cmd];
        }
      });
    });
  }

  function initCopyButtons() {
    var copyBtns = document.querySelectorAll('.cmd-copy-btn');
    copyBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var codeEl = btn.closest('.cmd-line')?.querySelector('.cmd-code');
        if (!codeEl) return;

        var text = codeEl.textContent.trim();
        navigator.clipboard.writeText(text).then(function () {
          var original = btn.innerHTML;
          btn.innerHTML = '<svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg> Скопировано';
          btn.style.color = '#34d399';
          setTimeout(function () {
            btn.innerHTML = original;
            btn.style.color = '';
          }, 2000);
        });
      });
    });
  }

  function initQuickstart() {
    initModuleTabs();
    initInstallTabs();
    initCliButtons();
    initCopyButtons();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initQuickstart);
  } else {
    initQuickstart();
  }
})();
