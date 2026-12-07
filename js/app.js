/* ==========================================================================
   app.js — Controlador principal de UI, filtros, modales y bloqueo por PIN
   ========================================================================== */

(function (global) {
  'use strict';

  var Storage = global.StorageManager;
  var Properties = global.PropertiesManager;
  var Receipts = global.ReceiptsManager;
  var esc = Receipts.escapeHtml;

  var state = Storage.getDefaultState();

  var ui = {
    authMode: null, // 'admin' | 'demo' | null
    authUser: '',
    selectedPeriod: Properties.getCurrentPeriod(),
    selectedCalendarDate: Properties.getTodayISO(),
    selectedPropertyId: 'all',
    selectedStatus: 'all',
    activeTab: 'properties',
    paymentsSearch: '',
    paymentsAllPeriods: false,
    receiptsSearch: '',
    tenantsSearch: '',
    currentReceiptId: null,
    detailsPropertyId: null,
    detailsTenantId: null,
    draftContractAttachments: [],
    draftG1Attachments: [],
    draftG2Attachments: [],
    draftTenantAttachments: [],
    draftHasGuarantor2: false,
    quickTenantReturnToProperty: false,
    navHistory: [],
    pinBuffer: '',
    isLocked: false
  };

  var TAB_LABELS = {
    properties: 'Mis Casas y Contratos',
    calendar: 'Calendario',
    tenants: 'Inquilinos',
    payments: 'Historial de Pagos',
    receipts: 'Recibos Emitidos'
  };

  /* ------------------------------------------------------------------------
     Utilidades de UI (Toast, Modales, Persistencia)
     ------------------------------------------------------------------------ */

  function isDemoMode() {
    return ui.authMode === 'demo';
  }

  function persist() {
    if (!ui.authMode) return false;
    var result = Storage.saveState(state, ui.authMode);
    if (!result.ok) {
      showToast(result.error, 'error');
      return false;
    }
    return true;
  }

  function formatFileSize(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function estimateDataUrlBytes(dataUrl) {
    if (!dataUrl) return 0;
    var commaIdx = dataUrl.indexOf(',');
    var base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    return Math.round((base64.length * 3) / 4);
  }

  function readFileAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('No se pudo leer el archivo "' + file.name + '".')); };
      reader.readAsDataURL(file);
    });
  }

  function optimizeImageDataUrl(dataUrl, maxDim, quality) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          if (!w || !h) {
            resolve({ dataUrl: dataUrl, mimeType: 'image/jpeg' });
            return;
          }
          var scale = Math.min(1, maxDim / Math.max(w, h));
          var targetW = Math.max(1, Math.round(w * scale));
          var targetH = Math.max(1, Math.round(h * scale));

          var canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);

          var compressed = canvas.toDataURL('image/jpeg', quality);
          if (compressed.length < dataUrl.length || scale < 1) {
            resolve({ dataUrl: compressed, mimeType: 'image/jpeg' });
          } else {
            resolve({ dataUrl: dataUrl, mimeType: 'image/jpeg' });
          }
        } catch (err) {
          resolve({ dataUrl: dataUrl, mimeType: 'image/jpeg' });
        }
      };
      img.onerror = function () {
        resolve({ dataUrl: dataUrl, mimeType: 'image/jpeg' });
      };
      img.src = dataUrl;
    });
  }

  function processUploadedFile(file) {
    var name = file.name || 'archivo';
    var mime = (file.type || '').toLowerCase();
    var lowerName = name.toLowerCase();
    var isPdf = mime === 'application/pdf' || lowerName.endsWith('.pdf');
    var isImage = mime.indexOf('image/') === 0 || /\.(jpe?g|png|webp)$/.test(lowerName);

    if (!isPdf && !isImage) {
      return Promise.reject(new Error('Formato no soportado en "' + name + '". Usá JPG, PNG, WEBP o PDF.'));
    }

    if (isPdf && file.size > 1.5 * 1024 * 1024) {
      return Promise.reject(new Error('El PDF "' + name + '" supera el límite de 1.5 MB para almacenamiento local.'));
    }

    if (isImage && file.size > 10 * 1024 * 1024) {
      return Promise.reject(new Error('La imagen "' + name + '" es demasiado pesada (máximo 10 MB antes de comprimir).'));
    }

    return readFileAsDataUrl(file).then(function (rawDataUrl) {
      if (isPdf) {
        return Storage.normalizeAttachment({
          id: Storage.generateId('att'),
          name: name,
          mimeType: 'application/pdf',
          size: file.size || estimateDataUrlBytes(rawDataUrl),
          dataUrl: rawDataUrl,
          addedAt: new Date().toISOString()
        });
      }
      return optimizeImageDataUrl(rawDataUrl, 1400, 0.78).then(function (opt) {
        var finalSize = estimateDataUrlBytes(opt.dataUrl);
        if (finalSize > 1.8 * 1024 * 1024) {
          throw new Error('La imagen "' + name + '" sigue superando 1.8 MB tras optimizarla. Probá con una foto más liviana.');
        }
        return Storage.normalizeAttachment({
          id: Storage.generateId('att'),
          name: name,
          mimeType: opt.mimeType || mime || 'image/jpeg',
          size: finalSize,
          dataUrl: opt.dataUrl,
          addedAt: new Date().toISOString()
        });
      });
    });
  }

  function showToast(message, type) {
    var container = document.getElementById('toast-container');
    if (!container) return;

    var el = document.createElement('div');
    el.className = 'toast' + (type ? ' toast-' + type : '');
    el.textContent = message;
    container.appendChild(el);

    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s ease';
      setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 220);
    }, 3200);
  }

  function openModal(modalId) {
    var modal = document.getElementById(modalId);
    if (!modal) return;
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeModal(modalId) {
    var modal = document.getElementById(modalId);
    if (!modal) return;
    modal.classList.add('hidden');
    var anyOpen = document.querySelector('.modal:not(.hidden)');
    if (!anyOpen) {
      document.body.style.overflow = '';
    }
  }

  function closeAllModals() {
    var modals = document.querySelectorAll('.modal');
    modals.forEach(function (m) {
      m.classList.add('hidden');
    });
    document.body.style.overflow = '';
  }

  /* ------------------------------------------------------------------------
     Bloqueo opcional con PIN de 4 dígitos
     ------------------------------------------------------------------------ */

  function updatePinDots() {
    var dots = document.querySelectorAll('#pin-dots .pin-dot');
    dots.forEach(function (dot, idx) {
      dot.classList.toggle('filled', idx < ui.pinBuffer.length);
    });
  }

  function lockApp() {
    if (!state.settings.pinEnabled || !state.settings.pinHash) return;
    ui.isLocked = true;
    ui.pinBuffer = '';
    updatePinDots();
    document.getElementById('pin-error-msg').textContent = '';
    document.getElementById('pin-lock-screen').classList.remove('hidden');
    document.getElementById('app-shell').classList.add('hidden');
    closeAllModals();
    updateScrollTopButton();
  }

  function unlockApp() {
    ui.isLocked = false;
    ui.pinBuffer = '';
    updatePinDots();
    document.getElementById('pin-lock-screen').classList.add('hidden');
    document.getElementById('app-shell').classList.remove('hidden');
    renderAll();
    updateScrollTopButton();
  }

  function handlePinKey(key) {
    if (!ui.isLocked) return;
    var errEl = document.getElementById('pin-error-msg');

    if (key === 'clear') {
      ui.pinBuffer = '';
      errEl.textContent = '';
      updatePinDots();
      return;
    }

    if (key === 'backspace') {
      ui.pinBuffer = ui.pinBuffer.slice(0, -1);
      errEl.textContent = '';
      updatePinDots();
      return;
    }

    if (!/^\d$/.test(key) || ui.pinBuffer.length >= 4) return;

    ui.pinBuffer += key;
    errEl.textContent = '';
    updatePinDots();

    if (ui.pinBuffer.length === 4) {
      var enteredHash = Storage.hashPin(ui.pinBuffer);
      if (enteredHash === state.settings.pinHash) {
        unlockApp();
      } else {
        var dotsWrap = document.getElementById('pin-dots');
        dotsWrap.classList.remove('shake');
        void dotsWrap.offsetWidth;
        dotsWrap.classList.add('shake');
        errEl.textContent = 'PIN incorrecto. Intentá nuevamente.';
        setTimeout(function () {
          ui.pinBuffer = '';
          updatePinDots();
        }, 380);
      }
    }
  }

  /* ------------------------------------------------------------------------
     Historial de navegación y "Volver atrás"
     ------------------------------------------------------------------------ */

  function captureViewSnapshot() {
    return {
      activeTab: ui.activeTab,
      selectedPropertyId: ui.selectedPropertyId,
      selectedStatus: ui.selectedStatus,
      selectedPeriod: ui.selectedPeriod,
      selectedCalendarDate: ui.selectedCalendarDate,
      paymentsAllPeriods: ui.paymentsAllPeriods
    };
  }

  function isSameSnapshot(a, b) {
    if (!a || !b) return false;
    return (
      a.activeTab === b.activeTab &&
      a.selectedPropertyId === b.selectedPropertyId &&
      a.selectedStatus === b.selectedStatus &&
      a.selectedPeriod === b.selectedPeriod &&
      a.paymentsAllPeriods === b.paymentsAllPeriods
    );
  }

  function pushNavHistory() {
    var snap = captureViewSnapshot();
    var last = ui.navHistory.length > 0 ? ui.navHistory[ui.navHistory.length - 1] : null;
    if (isSameSnapshot(snap, last)) return;
    ui.navHistory.push(snap);
    if (ui.navHistory.length > 25) {
      ui.navHistory.shift();
    }
  }

  function isAtRootView() {
    return (
      ui.activeTab === 'properties' &&
      ui.selectedPropertyId === 'all' &&
      ui.selectedStatus === 'all'
    );
  }

  function updateBackButton() {
    var btn = document.getElementById('btn-go-back');
    if (!btn) return;

    var canGoBack = ui.navHistory.length > 0 || !isAtRootView();
    btn.disabled = !canGoBack;

    if (ui.navHistory.length > 0) {
      var prev = ui.navHistory[ui.navHistory.length - 1];
      var prevLabel = TAB_LABELS[prev.activeTab] || 'Mis Casas y Contratos';
      btn.setAttribute('title', 'Volver a ' + prevLabel);
    } else if (!isAtRootView()) {
      btn.setAttribute('title', 'Volver a Mis Casas y Contratos');
    } else {
      btn.setAttribute('title', 'Estás en la vista principal');
    }
  }

  function goHome() {
    closeAllModals();

    if (ui.activeTab !== 'properties') {
      pushNavHistory();
      ui.activeTab = 'properties';
      renderTabs();
    }

    try {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      window.scrollTo(0, 0);
    }
  }

  function updateScrollTopButton() {
    var btn = document.getElementById('btn-scroll-top');
    if (!btn) return;
    var scrolled = (window.scrollY || document.documentElement.scrollTop || 0) > 260;
    btn.classList.toggle('hidden', !scrolled || ui.isLocked || !ui.authMode);
  }

  function goBack() {
    // Si hay un modal abierto, cerrarlo primero sin perder la vista subyacente
    var openModals = document.querySelectorAll('.modal:not(.hidden)');
    if (openModals.length > 0) {
      closeModal(openModals[openModals.length - 1].id);
      return;
    }

    if (ui.navHistory.length > 0) {
      var prev = ui.navHistory.pop();
      var propStillExists = prev.selectedPropertyId === 'all' || state.properties.some(function (p) {
        return p.id === prev.selectedPropertyId;
      });
      ui.activeTab = prev.activeTab || 'properties';
      ui.selectedPropertyId = propStillExists ? prev.selectedPropertyId : 'all';
      ui.selectedStatus = prev.selectedStatus || 'all';
      ui.selectedPeriod = prev.selectedPeriod || Properties.getCurrentPeriod();
      ui.selectedCalendarDate = prev.selectedCalendarDate || Properties.getTodayISO();
      ui.paymentsAllPeriods = Boolean(prev.paymentsAllPeriods);
      renderAll();
      return;
    }

    // Respaldo limpio hacia el panel principal ("Mis Casas y Contratos")
    if (!isAtRootView()) {
      ui.activeTab = 'properties';
      ui.selectedPropertyId = 'all';
      ui.selectedStatus = 'all';
      renderAll();
    }
  }

  /* ------------------------------------------------------------------------
     Tema Claro / Oscuro
     ------------------------------------------------------------------------ */

  function applyTheme(theme) {
    var isDark = theme === 'dark';
    if (isDark) {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }

    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', isDark ? '#0b1120' : '#0f766e');
    }

    ['btn-toggle-theme', 'btn-login-theme'].forEach(function (btnId) {
      var btn = document.getElementById(btnId);
      if (!btn) return;
      btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
      btn.setAttribute('title', isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro');
      var moonIcon = btn.querySelector('.icon-moon');
      var sunIcon = btn.querySelector('.icon-sun');
      if (moonIcon) moonIcon.classList.toggle('hidden', isDark);
      if (sunIcon) sunIcon.classList.toggle('hidden', !isDark);
    });

    var label = document.getElementById('theme-toggle-label');
    if (label) {
      label.textContent = isDark ? 'Claro' : 'Oscuro';
    }
  }

  function toggleTheme() {
    var nextTheme = (document.documentElement.getAttribute('data-theme') === 'dark') ? 'light' : 'dark';
    state.settings.theme = nextTheme;
    applyTheme(nextTheme);
    try {
      global.localStorage.setItem('alquiler_control_theme', nextTheme);
    } catch (e) {}
    if (ui.authMode) {
      persist();
    }
  }

  /* ------------------------------------------------------------------------
     Inicio de Sesión Dual (Administrador / Modo Prueba Demo) y Cierre
     ------------------------------------------------------------------------ */

  function showLoginScreen() {
    closeAllModals();
    ui.authMode = null;
    ui.authUser = '';
    ui.isLocked = false;
    state = Storage.getDefaultState();

    document.getElementById('app-shell').classList.add('hidden');
    document.getElementById('pin-lock-screen').classList.add('hidden');
    document.getElementById('demo-mode-banner').classList.add('hidden');
    document.getElementById('auth-login-screen').classList.remove('hidden');

    var userEl = document.getElementById('login-username');
    var passEl = document.getElementById('login-password');
    var errEl = document.getElementById('login-error-msg');
    if (userEl) userEl.value = '';
    if (passEl) {
      passEl.value = '';
      passEl.type = 'password';
    }
    if (errEl) errEl.textContent = '';

    updateScrollTopButton();
    if (userEl) userEl.focus();
  }

  function enterSession(mode, username) {
    ui.authMode = mode === 'demo' ? 'demo' : 'admin';
    ui.authUser = username || (ui.authMode === 'demo' ? Storage.DEMO_USER : 'Administrador');
    ui.selectedPeriod = Properties.getCurrentPeriod();
    ui.selectedCalendarDate = Properties.getTodayISO();
    ui.selectedPropertyId = 'all';
    ui.selectedStatus = 'all';
    ui.activeTab = 'properties';
    ui.navHistory = [];

    state = Storage.loadState(ui.authMode);

    var storedTheme = null;
    try { storedTheme = global.localStorage.getItem('alquiler_control_theme'); } catch (e) {}
    if (storedTheme === 'dark' || storedTheme === 'light') {
      state.settings.theme = storedTheme;
    }
    applyTheme(state.settings.theme);

    document.getElementById('auth-login-screen').classList.add('hidden');
    document.getElementById('demo-mode-banner').classList.toggle('hidden', !isDemoMode());

    if (ui.authMode === 'admin' && state.settings.pinEnabled && state.settings.pinHash) {
      lockApp();
    } else {
      ui.isLocked = false;
      document.getElementById('pin-lock-screen').classList.add('hidden');
      document.getElementById('app-shell').classList.remove('hidden');
      renderAll();
      updateScrollTopButton();
    }
  }

  function logoutSession() {
    Storage.clearAuthSession();
    showLoginScreen();
    showToast('Sesión cerrada correctamente.', 'success');
  }

  function handleLoginSubmit(e) {
    e.preventDefault();
    var userInput = document.getElementById('login-username').value.trim();
    var passInput = document.getElementById('login-password').value;
    var remember = document.getElementById('login-remember').checked;
    var errEl = document.getElementById('login-error-msg');

    if (!userInput || !passInput) {
      errEl.textContent = 'Ingresá usuario y contraseña para continuar.';
      return;
    }

    errEl.textContent = '';
    var adminState = Storage.loadState('admin');

    Storage.authenticateLogin(adminState, userInput, passInput).then(function (res) {
      if (!res.ok) {
        errEl.textContent = res.error || 'Usuario o contraseña incorrectos.';
        var card = document.querySelector('#auth-login-screen .auth-card');
        if (card) {
          card.classList.remove('shake');
          void card.offsetWidth;
          card.classList.add('shake');
        }
        return;
      }

      Storage.saveAuthSession(res, remember);
      enterSession(res.mode, res.username);
      showToast(
        res.mode === 'demo'
          ? 'Ingresaste en Modo Prueba (Demo) con datos aislados.'
          : 'Bienvenido, ' + res.username + ' (Administrador).',
        'success'
      );
    });
  }

  function handleEnterDemoMode() {
    var remember = document.getElementById('login-remember').checked;
    Storage.saveAuthSession({ mode: 'demo', username: Storage.DEMO_USER }, remember);
    enterSession('demo', Storage.DEMO_USER);
    showToast('Modo Prueba (Demo) activado con datos de ejemplo aislados.', 'success');
  }

  function handleResetDemoWorkspace() {
    if (!isDemoMode()) return;
    var ok = window.confirm('¿Restaurar los datos de ejemplo del Modo Prueba (Demo) a su estado inicial?');
    if (!ok) return;
    state = Storage.resetDemoState(state.settings.theme);
    ui.selectedPeriod = Properties.getCurrentPeriod();
    ui.selectedCalendarDate = Properties.getTodayISO();
    ui.selectedPropertyId = 'all';
    ui.selectedStatus = 'all';
    ui.navHistory = [];
    renderAll();
    showToast('Datos de demostración restaurados.', 'success');
  }

  function handleAuthCredentialsSubmit(e) {
    e.preventDefault();
    if (isDemoMode()) {
      showToast('Esta acción solo está disponible en la cuenta Administrador.', 'error');
      return;
    }

    var newUsername = document.getElementById('auth-edit-username').value.trim();
    var currentPass = document.getElementById('auth-edit-current-pass').value;
    var newPass = document.getElementById('auth-edit-new-pass').value;
    var confirmPass = document.getElementById('auth-edit-confirm-pass').value;

    if (!newUsername || newUsername.length < 3) {
      showToast('El usuario debe tener al menos 3 caracteres.', 'error');
      return;
    }
    if (newUsername.toLowerCase() === Storage.DEMO_USER) {
      showToast('El nombre de usuario "demo" está reservado para el Modo Prueba.', 'error');
      return;
    }
    if (!currentPass) {
      showToast('Ingresá tu contraseña actual para confirmar los cambios.', 'error');
      return;
    }
    if (newPass && newPass.length < 4) {
      showToast('La nueva contraseña debe tener al menos 4 caracteres.', 'error');
      return;
    }
    if (newPass !== confirmPass) {
      showToast('Las nuevas contraseñas no coinciden.', 'error');
      return;
    }

    Storage.ensureAdminAuthInitialized(state).then(function (currentAuth) {
      return Storage.verifyPassword(currentPass, currentAuth).then(function (valid) {
        if (!valid) {
          showToast('La contraseña actual es incorrecta.', 'error');
          return;
        }

        var passwordToHash = newPass || currentPass;
        var newSalt = Storage.generateSalt();
        return Storage.hashPassword(passwordToHash, newSalt).then(function (digest) {
          state.settings.auth = {
            enabled: true,
            username: newUsername,
            passwordHash: digest,
            salt: newSalt
          };
          ui.authUser = newUsername;
          persist();
          var persistedInLocal = Boolean(global.localStorage.getItem('alquiler_control_session_v1'));
          Storage.saveAuthSession({
            mode: 'admin',
            username: newUsername,
            passwordHash: digest
          }, persistedInLocal);

          document.getElementById('auth-edit-current-pass').value = '';
          document.getElementById('auth-edit-new-pass').value = '';
          document.getElementById('auth-edit-confirm-pass').value = '';
          renderHeaderMeta();
          document.getElementById('auth-status-label').textContent = 'Cuenta activa: ' + newUsername + ' (Administrador)';
          showToast('Credenciales de administrador actualizadas.', 'success');
        });
      });
    });
  }

  /* ------------------------------------------------------------------------
     Renderizado Principal
     ------------------------------------------------------------------------ */

  function renderHeaderMeta() {
    applyTheme(state.settings.theme);

    var subtitle = document.getElementById('landlord-subtitle');
    if (isDemoMode()) {
      subtitle.textContent = 'Modo Prueba (Demo) · Datos de ejemplo aislados';
    } else {
      subtitle.textContent = state.settings.landlordName
        ? state.settings.landlordName + ' · ' + (ui.authUser || 'Admin')
        : 'Administrador · ' + (ui.authUser || 'Viktor033');
    }

    var lockBtn = document.getElementById('btn-lock-now');
    lockBtn.classList.toggle('hidden', isDemoMode() || !(state.settings.pinEnabled && state.settings.pinHash));

    var quickExportBtn = document.getElementById('btn-quick-export');
    if (quickExportBtn) {
      quickExportBtn.classList.toggle('hidden', isDemoMode());
    }
  }

  function renderPropertyFilterSelect() {
    var select = document.getElementById('filter-property');
    var currentVal = ui.selectedPropertyId;

    var exists = currentVal === 'all' || state.properties.some(function (p) {
      return p.id === currentVal;
    });
    if (!exists) {
      ui.selectedPropertyId = 'all';
      currentVal = 'all';
    }

    var optionsHtml = '<option value="all">Todas las propiedades (' + state.properties.length + ')</option>';
    state.properties.forEach(function (prop) {
      var selectedAttr = prop.id === currentVal ? ' selected' : '';
      var statusMeta = Properties.getPropertyStatusMeta(prop.status);
      var suffix = prop.status === 'active' ? '' : ' [' + statusMeta.label + ']';
      optionsHtml += '<option value="' + esc(prop.id) + '"' + selectedAttr + '>' + esc(prop.name + suffix) + '</option>';
    });
    select.innerHTML = optionsHtml;
  }

  function renderStats() {
    var summary = Properties.getMonthlySummary(state, ui.selectedPeriod, ui.selectedPropertyId);
    var fmt = function (val) {
      return Properties.formatMoney(val, state.settings);
    };

    document.getElementById('stat-active-properties').textContent = String(summary.activeProperties);
    document.getElementById('stat-active-sub').textContent =
      summary.activeProperties + (summary.activeProperties === 1 ? ' alquilada' : ' alquiladas') +
      ' · ' + summary.availableProperties + (summary.availableProperties === 1 ? ' disponible' : ' disponibles') +
      ' · ' + summary.renovationProperties + ' en refacción';

    document.getElementById('stat-collected').textContent = fmt(summary.collectedTotal);
    document.getElementById('stat-collected-sub').textContent =
      'Alquiler: ' + fmt(summary.collectedRent) + ' · Servicios/otros: ' + fmt(summary.collectedServices);

    document.getElementById('stat-pending').textContent = fmt(summary.pendingRent);
    document.getElementById('stat-pending-sub').textContent =
      summary.unpaidActiveCount === 0
        ? 'Al día en ' + Properties.formatPeriodLabel(ui.selectedPeriod)
        : summary.unpaidActiveCount + (summary.unpaidActiveCount === 1 ? ' propiedad sin cancelar' : ' propiedades sin cancelar') +
          (summary.overdueCount > 0 ? ' (' + summary.overdueCount + ' vencida' + (summary.overdueCount > 1 ? 's' : '') + ')' : '');

    document.getElementById('stat-expected').textContent = fmt(summary.expectedRent);
    var barPercent = Math.min(100, Math.max(0, summary.collectionPercent));
    document.getElementById('stat-progress-fill').style.width = barPercent + '%';
    document.getElementById('stat-expected-sub').textContent =
      summary.collectionPercent + '% recaudado del alquiler base (' + summary.paidCount + '/' + summary.activeProperties + ' pagadas)';
  }

  function renderPropertiesGrid() {
    var container = document.getElementById('properties-container');
    var allProps = state.properties.slice();

    var filtered = allProps.filter(function (prop) {
      if (ui.selectedPropertyId !== 'all' && prop.id !== ui.selectedPropertyId) {
        return false;
      }
      if (ui.selectedStatus !== 'all') {
        if (ui.selectedStatus === 'active' || ui.selectedStatus === 'vacant' || ui.selectedStatus === 'inactive') {
          if (prop.status !== ui.selectedStatus) return false;
        } else {
          var st = Properties.getPropertyPeriodStatus(prop, state.payments, ui.selectedPeriod);
          if (st.code !== ui.selectedStatus) return false;
        }
      }
      return true;
    });

    document.getElementById('badge-properties-count').textContent = String(filtered.length);

    if (allProps.length === 0) {
      container.innerHTML =
        '<div class="empty-state">' +
          '<h3>Todavía no cargaste ninguna propiedad</h3>' +
          '<p>Agregá tus casas o departamentos en alquiler para controlar vencimientos, registrar pagos mensuales y generar recibos por PDF o WhatsApp.</p>' +
          '<div class="empty-actions">' +
            '<button type="button" class="btn btn-primary" data-action="open-new-property">+ Agregar primera propiedad</button>' +
            '<button type="button" class="btn btn-secondary" data-action="load-demo-data">Cargar datos de ejemplo</button>' +
          '</div>' +
        '</div>';
      return;
    }

    if (filtered.length === 0) {
      container.innerHTML =
        '<div class="empty-state">' +
          '<h3>No hay propiedades para el filtro actual</h3>' +
          '<p>Probá cambiando el estado seleccionado o volviendo a "Todas las propiedades".</p>' +
          '<div class="empty-actions">' +
            '<button type="button" class="btn btn-secondary" data-action="reset-filters">Restablecer filtros</button>' +
          '</div>' +
        '</div>';
      return;
    }

    var fmt = function (val) {
      return Properties.formatMoney(val, state.settings);
    };

    var html = filtered.map(function (prop) {
      var st = Properties.getPropertyPeriodStatus(prop, state.payments, ui.selectedPeriod);
      var latestPayment = st.payments.length > 0 ? st.payments[0] : null;

      var tenantBlock = prop.tenantName
        ? '<div class="property-tenant-box">' +
            '<div>' +
              '<div class="tenant-name">' + esc(prop.tenantName) + '</div>' +
              '<div class="tenant-meta">' +
                (prop.tenantPhone ? esc(prop.tenantPhone) : 'Sin teléfono') +
                (prop.tenantId ? ' · Doc: ' + esc(prop.tenantId) : '') +
              '</div>' +
            '</div>' +
          '</div>'
        : '<div class="property-tenant-box">' +
            '<div>' +
              '<div class="tenant-name muted">Sin inquilino asignado</div>' +
              '<div class="tenant-meta">Editá la propiedad para cargar los datos del contrato</div>' +
            '</div>' +
          '</div>';

      var range = Properties.getContractRange(prop);
      var contractInfo = '';
      if (range.start || range.end || range.durationMonths > 0) {
        var durTag = range.durationMonths > 0 ? ' (' + range.durationMonths + ' meses)' : '';
        contractInfo =
          '<div class="metric-item">' +
            '<span class="metric-label">Contrato' + esc(durTag) + '</span>' +
            '<span class="small">' +
              (range.start ? Properties.formatDateDisplay(range.start) : '?') +
              ' → ' +
              (range.end ? Properties.formatDateDisplay(range.end) : '?') +
            '</span>' +
          '</div>';
      }

      var increaseInfo = '';
      if (prop.nextIncreaseDate || prop.increaseFrequencyMonths > 0) {
        var incParts = [];
        if (prop.nextIncreaseDate) incParts.push(Properties.formatDateDisplay(prop.nextIncreaseDate));
        if (prop.increasePercent > 0) incParts.push('+' + prop.increasePercent + '%');
        else if (prop.increaseFrequencyMonths > 0) incParts.push('c/' + prop.increaseFrequencyMonths + 'm');
        increaseInfo =
          '<div class="metric-item">' +
            '<span class="metric-label">Aumento</span>' +
            '<span class="small">' + esc(incParts.join(' · ') || 'Programado') + '</span>' +
          '</div>';
      }

      var servicesInfo = prop.defaultServices > 0
        ? '<div class="metric-item">' +
            '<span class="metric-label">Servicios habituales</span>' +
            '<span class="small tabular">' + esc(fmt(prop.defaultServices)) + '</span>' +
          '</div>'
        : '';

      var guarantorsCount = Array.isArray(prop.guarantors) ? prop.guarantors.length : 0;
      var attachmentsCount = Properties.getPropertyAttachmentCount(prop);
      var docsRowHtml = (guarantorsCount > 0 || attachmentsCount > 0)
        ? '<div class="property-docs-pill-row">' +
            (guarantorsCount > 0
              ? '<span class="docs-mini-chip">Garantes: <strong>' + guarantorsCount + '</strong></span>'
              : '') +
            (attachmentsCount > 0
              ? '<span class="docs-mini-chip">Adjuntos: <strong>' + attachmentsCount + '</strong></span>'
              : '') +
          '</div>'
        : '';

      var notesHtml = '';
      if (prop.adjustmentNotes) {
        notesHtml += '<div class="property-note"><strong>Contrato / ajuste:</strong> ' + esc(prop.adjustmentNotes) + '</div>';
      } else if (prop.notes) {
        notesHtml += '<div class="property-note">' + esc(prop.notes) + '</div>';
      }

      var paymentStripHtml = '';
      if (st.code === 'paid' && latestPayment) {
        paymentStripHtml =
          '<div class="property-payment-strip">' +
            '<span>Cobrado: <strong>' + esc(fmt(st.paidTotal)) + '</strong> (' + esc(latestPayment.receiptNumber) + ')</span>' +
            '<span>' + esc(Properties.formatDateDisplay(latestPayment.paymentDate)) + '</span>' +
          '</div>';
      } else if (st.code === 'partial') {
        paymentStripHtml =
          '<div class="property-payment-strip is-partial">' +
            '<span>Abonado: <strong>' + esc(fmt(st.paidRent)) + '</strong></span>' +
            '<span>Resta alquiler: <strong>' + esc(fmt(st.remainingRent)) + '</strong></span>' +
          '</div>';
      }

      var primaryActionBtn = '';
      if (prop.status === 'active' && st.code !== 'paid') {
        primaryActionBtn =
          '<button type="button" class="btn btn-primary btn-sm" data-action="pay-property" data-id="' + esc(prop.id) + '">' +
            (st.code === 'partial' ? 'Registrar saldo' : 'Cobrar mes') +
          '</button>';
      } else if (latestPayment) {
        primaryActionBtn =
          '<button type="button" class="btn btn-secondary btn-sm" data-action="view-receipt" data-payment-id="' + esc(latestPayment.id) + '">' +
            'Ver recibo' +
          '</button>';
      }

      var extraReceiptBtn = (st.code === 'partial' && latestPayment)
        ? '<button type="button" class="btn btn-ghost btn-sm" data-action="view-receipt" data-payment-id="' + esc(latestPayment.id) + '">Recibo</button>'
        : '';

      var statusMeta = Properties.getPropertyStatusMeta(prop.status);
      var paymentBadgeHtml = prop.status === 'active'
        ? '<span class="status-badge status-' + esc(st.code) + '">' + esc(st.label) + '</span>'
        : '';

      var statusControlHtml =
        '<div class="property-badges-group">' +
          '<div class="prop-status-pill-wrap ' + esc(statusMeta.cssClass) + '">' +
            '<span class="prop-status-dot" aria-hidden="true"></span>' +
            '<select class="prop-status-select" data-action="quick-property-status" data-id="' + esc(prop.id) + '" aria-label="Cambiar estado de ' + esc(prop.name) + '" title="Cambiar estado de la propiedad">' +
              '<option value="active"' + (prop.status === 'active' ? ' selected' : '') + '>Alquilado</option>' +
              '<option value="vacant"' + (prop.status === 'vacant' ? ' selected' : '') + '>Disponible</option>' +
              '<option value="inactive"' + (prop.status === 'inactive' ? ' selected' : '') + '>En refacción</option>' +
            '</select>' +
          '</div>' +
          paymentBadgeHtml +
        '</div>';

      return (
        '<article class="property-card">' +
          '<div class="property-card-header">' +
            '<div>' +
              '<h3 class="property-name">' + esc(prop.name) + '</h3>' +
              (prop.address ? '<p class="property-address">' + esc(prop.address) + '</p>' : '') +
            '</div>' +
            statusControlHtml +
          '</div>' +

          tenantBlock +

          '<div class="property-metrics">' +
            '<div class="metric-item">' +
              '<span class="metric-label">Alquiler mensual</span>' +
              '<span class="metric-value">' + esc(fmt(prop.monthlyRent)) + '</span>' +
            '</div>' +
            '<div class="metric-item">' +
              '<span class="metric-label">Vencimiento</span>' +
              '<span class="metric-value">' + (prop.dueDay > 0 ? ('Día ' + esc(prop.dueDay)) : 'Sin definir') + '</span>' +
            '</div>' +
            servicesInfo +
            contractInfo +
            increaseInfo +
          '</div>' +

          docsRowHtml +
          notesHtml +
          paymentStripHtml +

          '<div class="property-actions">' +
            '<div class="property-actions-left">' +
              primaryActionBtn +
              extraReceiptBtn +
              '<button type="button" class="btn btn-secondary btn-sm" data-action="view-property-details" data-id="' + esc(prop.id) + '">Ver ficha</button>' +
              '<button type="button" class="btn btn-ghost btn-sm" data-action="property-history" data-id="' + esc(prop.id) + '">Historial</button>' +
            '</div>' +
            '<div class="property-actions-right">' +
              '<button type="button" class="btn btn-ghost btn-sm" data-action="edit-property" data-id="' + esc(prop.id) + '">Editar</button>' +
              '<button type="button" class="btn btn-ghost btn-sm text-amber" data-action="reset-property" data-id="' + esc(prop.id) + '" title="Reiniciar pagos o contrato de esta propiedad">Resetear</button>' +
              '<button type="button" class="btn btn-ghost btn-sm text-rose" data-action="delete-property" data-id="' + esc(prop.id) + '">Eliminar</button>' +
            '</div>' +
          '</div>' +
        '</article>'
      );
    }).join('');

    container.innerHTML = html;
  }

  function getFilteredPayments(ignorePeriodToggle) {
    var query = (ui.paymentsSearch || '').trim().toLowerCase();

    return state.payments.filter(function (pay) {
      if (ui.selectedPropertyId !== 'all' && pay.propertyId !== ui.selectedPropertyId) {
        return false;
      }
      if (!ignorePeriodToggle && !ui.paymentsAllPeriods && pay.period !== ui.selectedPeriod) {
        return false;
      }
      if (query) {
        var haystack = [
          pay.receiptNumber,
          pay.propertyNameSnapshot,
          pay.tenantNameSnapshot,
          pay.period,
          pay.paymentMethod,
          pay.reference,
          pay.servicesDetail,
          pay.notes
        ].join(' ').toLowerCase();
        if (haystack.indexOf(query) === -1) return false;
      }
      return true;
    }).sort(function (a, b) {
      var cmpDate = String(b.paymentDate || '').localeCompare(String(a.paymentDate || ''));
      if (cmpDate !== 0) return cmpDate;
      return String(b.receiptNumber || '').localeCompare(String(a.receiptNumber || ''));
    });
  }

  function renderPaymentsTable() {
    var tbody = document.getElementById('payments-tbody');
    var list = getFilteredPayments(false);
    var fmt = function (val) {
      return Properties.formatMoney(val, state.settings);
    };

    document.getElementById('badge-payments-count').textContent = String(list.length);

    var totalShown = list.reduce(function (acc, p) {
      return acc + (Number(p.totalAmount) || 0);
    }, 0);

    document.getElementById('payments-summary-line').textContent =
      list.length + (list.length === 1 ? ' pago mostrado' : ' pagos mostrados') +
      ' · Total: ' + fmt(totalShown);

    if (list.length === 0) {
      tbody.innerHTML =
        '<tr>' +
          '<td colspan="9" class="muted td-empty">' +
            'No hay pagos registrados para los filtros actuales.' +
            (!ui.paymentsAllPeriods
              ? ' Activá "Ver todos los períodos" o registrá un nuevo pago.'
              : '') +
          '</td>' +
        '</tr>';
      return;
    }

    tbody.innerHTML = list.map(function (pay) {
      var extras = (Number(pay.servicesAmount) || 0) + (Number(pay.otherAmount) || 0);
      var waUrl = Receipts.buildWhatsAppUrl(state, pay);
      return (
        '<tr>' +
          '<td data-label="Recibo"><span class="receipt-chip">' + esc(pay.receiptNumber) + '</span></td>' +
          '<td data-label="Período" class="tabular"><div><strong>' + esc(Properties.formatPeriodLabel(pay.period)) + '</strong><div class="muted small">' + esc(pay.period) + '</div></div></td>' +
          '<td data-label="Propiedad"><div><strong>' + esc(pay.propertyNameSnapshot || 'Propiedad') + '</strong><div class="muted small">' + esc(pay.tenantNameSnapshot || 'Sin inquilino') + '</div></div></td>' +
          '<td data-label="Fecha pago" class="tabular">' + esc(Properties.formatDateDisplay(pay.paymentDate)) + '</td>' +
          '<td data-label="Medio"><div><span class="method-chip">' + esc(pay.paymentMethod) + '</span>' +
            (pay.reference ? '<div class="muted small">' + esc(pay.reference) + '</div>' : '') +
          '</div></td>' +
          '<td data-label="Alquiler" class="text-right tabular">' + esc(fmt(pay.rentAmount)) + '</td>' +
          '<td data-label="Servicios / Otros" class="text-right tabular">' + esc(fmt(extras)) + '</td>' +
          '<td data-label="Total" class="text-right tabular"><strong>' + esc(fmt(pay.totalAmount)) + '</strong></td>' +
          '<td data-label="Acciones" class="text-right td-actions">' +
            '<div class="row-actions">' +
              '<button type="button" class="btn btn-secondary btn-sm" data-action="view-receipt" data-payment-id="' + esc(pay.id) + '" title="Ver e imprimir recibo">Recibo</button>' +
              '<a class="btn btn-whatsapp btn-sm" href="' + esc(waUrl) + '" target="_blank" rel="noopener noreferrer" title="Enviar recibo por WhatsApp">WhatsApp</a>' +
              '<button type="button" class="btn btn-ghost btn-sm" data-action="edit-payment" data-payment-id="' + esc(pay.id) + '">Editar</button>' +
              '<button type="button" class="btn btn-ghost btn-sm text-rose" data-action="delete-payment" data-payment-id="' + esc(pay.id) + '">Eliminar</button>' +
            '</div>' +
          '</td>' +
        '</tr>'
      );
    }).join('');
  }

  function renderReceiptsGrid() {
    var grid = document.getElementById('receipts-grid');
    var query = (ui.receiptsSearch || '').trim().toLowerCase();

    var list = state.payments.filter(function (pay) {
      if (ui.selectedPropertyId !== 'all' && pay.propertyId !== ui.selectedPropertyId) {
        return false;
      }
      if (query) {
        var text = [
          pay.receiptNumber,
          pay.propertyNameSnapshot,
          pay.tenantNameSnapshot,
          pay.period
        ].join(' ').toLowerCase();
        if (text.indexOf(query) === -1) return false;
      }
      return true;
    }).sort(function (a, b) {
      var cmpDate = String(b.paymentDate || '').localeCompare(String(a.paymentDate || ''));
      if (cmpDate !== 0) return cmpDate;
      return String(b.receiptNumber || '').localeCompare(String(a.receiptNumber || ''));
    });

    document.getElementById('badge-receipts-count').textContent = String(list.length);

    if (list.length === 0) {
      grid.innerHTML =
        '<div class="empty-state">' +
          '<h3>No hay recibos emitidos</h3>' +
          '<p>Cada pago registrado genera automáticamente un recibo numerado listo para imprimir, guardar en PDF o compartir por WhatsApp.</p>' +
        '</div>';
      return;
    }

    var fmt = function (val) {
      return Properties.formatMoney(val, state.settings);
    };

    grid.innerHTML = list.map(function (pay) {
      var waUrl = Receipts.buildWhatsAppUrl(state, pay);
      return (
        '<article class="receipt-card">' +
          '<div class="receipt-card-top">' +
            '<span class="receipt-chip">N° ' + esc(pay.receiptNumber) + '</span>' +
            '<span class="muted small tabular">' + esc(Properties.formatDateDisplay(pay.paymentDate)) + '</span>' +
          '</div>' +
          '<div>' +
            '<strong>' + esc(pay.propertyNameSnapshot || 'Propiedad') + '</strong>' +
            '<div class="muted small">' + esc(pay.tenantNameSnapshot || 'Sin inquilino') + ' · ' + esc(Properties.formatPeriodLabel(pay.period)) + '</div>' +
          '</div>' +
          '<div class="receipt-card-amount">' + esc(fmt(pay.totalAmount)) + '</div>' +
          '<div class="muted small">Alquiler: ' + esc(fmt(pay.rentAmount)) +
            (Number(pay.servicesAmount) > 0 ? ' · Servicios: ' + esc(fmt(pay.servicesAmount)) : '') +
            ' · ' + esc(pay.paymentMethod) +
          '</div>' +
          '<div class="receipt-card-actions">' +
            '<button type="button" class="btn btn-primary btn-sm" data-action="view-receipt" data-payment-id="' + esc(pay.id) + '">Ver / PDF</button>' +
            '<a class="btn btn-whatsapp btn-sm" href="' + esc(waUrl) + '" target="_blank" rel="noopener noreferrer">WhatsApp</a>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-action="print-receipt-direct" data-payment-id="' + esc(pay.id) + '">Imprimir</button>' +
            '<button type="button" class="btn btn-ghost btn-sm text-rose" data-action="delete-payment" data-payment-id="' + esc(pay.id) + '" title="Eliminar pago erróneo">Eliminar</button>' +
          '</div>' +
        '</article>'
      );
    }).join('');
  }

  function renderTabs() {
    document.querySelectorAll('.tab-btn').forEach(function (btn) {
      var isActive = btn.dataset.tab === ui.activeTab;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });

    document.querySelectorAll('.tab-panel').forEach(function (panel) {
      panel.classList.toggle('active', panel.id === 'tab-' + ui.activeTab);
    });

    updateBackButton();
  }

  /* ------------------------------------------------------------------------
     Calendario Mensual y Línea de Tiempo de Contratos
     ------------------------------------------------------------------------ */

  function syncCalendarSelectedDate() {
    var today = Properties.getTodayISO();
    if (ui.selectedCalendarDate && ui.selectedCalendarDate.slice(0, 7) === ui.selectedPeriod) {
      return;
    }
    ui.selectedCalendarDate = (ui.selectedPeriod === Properties.getCurrentPeriod())
      ? today
      : (ui.selectedPeriod + '-01');
  }

  function buildCalendarPillHtml(ev) {
    var shortName = ev.propertyName || 'Casa';
    if (ev.type === 'increase') {
      var pctTag = ev.increasePercent > 0 ? ('+' + ev.increasePercent + '% ') : '';
      return '<span class="cal-pill cal-pill-increase" title="Aumento programado: ' + esc(shortName) + '">↑ ' + esc(pctTag + shortName) + '</span>';
    }
    if (ev.type === 'payment') {
      return '<span class="cal-pill cal-pill-payment" title="Pago registrado (' + esc(ev.receiptNumber) + '): ' + esc(shortName) + '">✓ ' + esc(shortName) + '</span>';
    }
    if (ev.type === 'due') {
      var extraCls = ev.statusCode === 'overdue' ? ' is-overdue' : (ev.statusCode === 'paid' ? ' is-paid' : '');
      var prefix = ev.statusCode === 'paid' ? '✓ Venc. ' : 'Venc. ';
      return '<span class="cal-pill cal-pill-due' + extraCls + '" title="Vencimiento (' + esc(ev.statusLabel) + '): ' + esc(shortName) + '">' + esc(prefix + shortName) + '</span>';
    }
    if (ev.type === 'lease_start') {
      return '<span class="cal-pill cal-pill-lease" title="Inicio de contrato: ' + esc(shortName) + '">Inicio · ' + esc(shortName) + '</span>';
    }
    if (ev.type === 'lease_end') {
      return '<span class="cal-pill cal-pill-lease" title="Fin de contrato: ' + esc(shortName) + '">Fin · ' + esc(shortName) + '</span>';
    }
    return '';
  }

  function renderCalendarAlerts() {
    var container = document.getElementById('calendar-alerts-strip');
    if (!container) return;

    var alerts = Properties.getUpcomingAlerts(state, ui.selectedPropertyId, 60);
    if (alerts.length === 0) {
      container.classList.add('hidden');
      container.innerHTML = '';
      return;
    }

    var fmt = function (val) {
      return Properties.formatMoney(val, state.settings);
    };

    container.classList.remove('hidden');
    container.innerHTML = alerts.map(function (al) {
      var whenText = al.daysUntil === 0
        ? 'Hoy'
        : (al.daysUntil === 1 ? 'Mañana' : 'en ' + al.daysUntil + ' días');

      if (al.type === 'increase') {
        var pctInfo = al.increasePercent > 0
          ? ' (+' + al.increasePercent + '% · estimado ' + fmt(al.projectedRent) + ')'
          : '';
        return (
          '<div class="calendar-alert-item">' +
            '<div class="calendar-alert-main">' +
              '<span class="calendar-alert-badge">Próximo aumento</span>' +
              '<span><strong>' + esc(al.propertyName) + '</strong> · ' + esc(Properties.formatDateDisplay(al.date)) + ' (' + esc(whenText) + ')' + esc(pctInfo) + '</span>' +
            '</div>' +
            '<div class="day-event-actions">' +
              '<button type="button" class="btn btn-secondary btn-sm" data-action="jump-calendar-date" data-date="' + esc(al.date) + '">Ver en calendario</button>' +
              '<button type="button" class="btn btn-ghost btn-sm" data-action="edit-property" data-id="' + esc(al.propertyId) + '">Editar contrato</button>' +
            '</div>' +
          '</div>'
        );
      }

      return (
        '<div class="calendar-alert-item alert-lease-end">' +
          '<div class="calendar-alert-main">' +
            '<span class="calendar-alert-badge">Fin de contrato</span>' +
            '<span><strong>' + esc(al.propertyName) + '</strong> finaliza el ' + esc(Properties.formatDateDisplay(al.date)) + ' (' + esc(whenText) + ')</span>' +
          '</div>' +
          '<div class="day-event-actions">' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="jump-calendar-date" data-date="' + esc(al.date) + '">Ver en calendario</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-action="edit-property" data-id="' + esc(al.propertyId) + '">Editar contrato</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function renderCalendarDayPanel(calData) {
    var panel = document.getElementById('calendar-day-panel');
    if (!panel) return;

    var selectedDay = null;
    for (var i = 0; i < calData.days.length; i++) {
      if (calData.days[i].isoDate === ui.selectedCalendarDate) {
        selectedDay = calData.days[i];
        break;
      }
    }
    if (!selectedDay && calData.days.length > 0) {
      selectedDay = calData.days[0];
      ui.selectedCalendarDate = selectedDay.isoDate;
    }

    var fmt = function (val) {
      return Properties.formatMoney(val, state.settings);
    };

    var eventsHtml = '';
    if (!selectedDay || selectedDay.events.length === 0) {
      eventsHtml = '<p class="muted small" style="margin:0;">No hay vencimientos, pagos ni aumentos registrados para este día.</p>';
    } else {
      eventsHtml = '<div class="day-events-stack">' + selectedDay.events.map(function (ev) {
        if (ev.type === 'payment') {
          return (
            '<div class="day-event-card ev-payment">' +
              '<div class="day-event-top">' +
                '<span class="day-event-tag">Pago registrado</span>' +
                '<span class="receipt-chip">' + esc(ev.receiptNumber) + '</span>' +
              '</div>' +
              '<div><strong>' + esc(ev.propertyName) + '</strong>' +
                (ev.tenantName ? ' · ' + esc(ev.tenantName) : '') +
              '</div>' +
              '<div class="small muted">Período: ' + esc(Properties.formatPeriodLabel(ev.period)) + ' · ' + esc(ev.paymentMethod) + ' · <strong>' + esc(fmt(ev.totalAmount)) + '</strong></div>' +
              '<div class="day-event-actions">' +
                '<button type="button" class="btn btn-primary btn-sm" data-action="view-receipt" data-payment-id="' + esc(ev.paymentId) + '">Ver recibo</button>' +
                '<button type="button" class="btn btn-ghost btn-sm" data-action="edit-payment" data-payment-id="' + esc(ev.paymentId) + '">Editar pago</button>' +
                '<button type="button" class="btn btn-ghost btn-sm text-rose" data-action="delete-payment" data-payment-id="' + esc(ev.paymentId) + '">Eliminar</button>' +
              '</div>' +
            '</div>'
          );
        }

        if (ev.type === 'due') {
          var statusCls = ev.statusCode === 'overdue' ? ' is-overdue' : (ev.statusCode === 'paid' ? ' is-paid' : '');
          var actionHtml = ev.statusCode === 'paid' && ev.latestPaymentId
            ? '<button type="button" class="btn btn-secondary btn-sm" data-action="view-receipt" data-payment-id="' + esc(ev.latestPaymentId) + '">Ver recibo del mes</button>'
            : '<button type="button" class="btn btn-primary btn-sm" data-action="pay-property-date" data-id="' + esc(ev.propertyId) + '" data-period="' + esc(ev.period) + '" data-date="' + esc(ev.date) + '">' +
                (ev.statusCode === 'partial' ? 'Registrar saldo' : 'Registrar pago') +
              '</button>';

          return (
            '<div class="day-event-card ev-due' + statusCls + '">' +
              '<div class="day-event-top">' +
                '<span class="day-event-tag">Vencimiento mensual</span>' +
                '<span class="status-badge status-' + esc(ev.statusCode) + '">' + esc(ev.statusLabel) + '</span>' +
              '</div>' +
              '<div><strong>' + esc(ev.propertyName) + '</strong>' +
                (ev.tenantName ? ' · ' + esc(ev.tenantName) : '') +
              '</div>' +
              '<div class="small muted">Período: ' + esc(Properties.formatPeriodLabel(ev.period)) + ' · Alquiler base: <strong>' + esc(fmt(ev.monthlyRent)) + '</strong></div>' +
              '<div class="day-event-actions">' + actionHtml + '</div>' +
            '</div>'
          );
        }

        if (ev.type === 'increase') {
          var pctDetail = ev.increasePercent > 0
            ? 'Aumento pactado: <strong>+' + ev.increasePercent + '%</strong> · ' + fmt(ev.currentRent) + ' → <strong>' + fmt(ev.projectedRent) + '</strong>'
            : 'Actualización programada (porcentaje a definir). Alquiler actual: <strong>' + fmt(ev.currentRent) + '</strong>';
          var applyBtn = ev.increasePercent > 0
            ? '<button type="button" class="btn btn-primary btn-sm" data-action="apply-increase" data-id="' + esc(ev.propertyId) + '" data-date="' + esc(ev.date) + '">Aplicar +' + esc(ev.increasePercent) + '%</button>'
            : '';

          return (
            '<div class="day-event-card ev-increase">' +
              '<div class="day-event-top">' +
                '<span class="day-event-tag">Aumento programado</span>' +
                (ev.frequencyMonths > 0 ? '<span class="muted small">Cada ' + esc(ev.frequencyMonths) + ' meses</span>' : '') +
              '</div>' +
              '<div><strong>' + esc(ev.propertyName) + '</strong>' +
                (ev.tenantName ? ' · ' + esc(ev.tenantName) : '') +
              '</div>' +
              '<div class="small">' + pctDetail + '</div>' +
              (ev.adjustmentNotes ? '<div class="small muted">' + esc(ev.adjustmentNotes) + '</div>' : '') +
              '<div class="day-event-actions">' +
                applyBtn +
                '<button type="button" class="btn btn-secondary btn-sm" data-action="edit-property" data-id="' + esc(ev.propertyId) + '">Editar contrato</button>' +
              '</div>' +
            '</div>'
          );
        }

        if (ev.type === 'lease_start' || ev.type === 'lease_end') {
          var isStart = ev.type === 'lease_start';
          var subline = isStart
            ? (ev.durationMonths > 0 ? 'Duración: ' + ev.durationMonths + ' meses' : 'Inicio de vigencia del alquiler') +
              (ev.contractEnd ? ' · Fin: ' + Properties.formatDateDisplay(ev.contractEnd) : '')
            : 'Finalización del contrato' +
              (ev.contractStart ? ' (iniciado el ' + Properties.formatDateDisplay(ev.contractStart) + ')' : '');

          return (
            '<div class="day-event-card ev-lease">' +
              '<div class="day-event-top">' +
                '<span class="day-event-tag">' + (isStart ? 'Inicio de contrato' : 'Fin de contrato') + '</span>' +
              '</div>' +
              '<div><strong>' + esc(ev.propertyName) + '</strong>' +
                (ev.tenantName ? ' · ' + esc(ev.tenantName) : '') +
              '</div>' +
              '<div class="small muted">' + esc(subline) + '</div>' +
              '<div class="day-event-actions">' +
                '<button type="button" class="btn btn-secondary btn-sm" data-action="edit-property" data-id="' + esc(ev.propertyId) + '">Ver / editar contrato</button>' +
              '</div>' +
            '</div>'
          );
        }

        return '';
      }).join('') + '</div>';
    }

    var leasesHtml = '';
    if (!selectedDay || selectedDay.activeLeases.length === 0) {
      leasesHtml = '<p class="muted small" style="margin:0;">Sin contratos con fecha de vigencia cargada para este día.</p>';
    } else {
      leasesHtml = '<div class="active-leases-list">' + selectedDay.activeLeases.map(function (lease) {
        var periodTxt = (lease.start ? Properties.formatDateDisplay(lease.start) : '?') +
          ' → ' +
          (lease.end ? Properties.formatDateDisplay(lease.end) : 'Sin fecha de fin');
        return (
          '<div class="active-lease-row">' +
            '<div class="day-event-top">' +
              '<strong>' + esc(lease.propertyName) + '</strong>' +
              '<span class="prop-status-tag prop-status-rented">Alquilado</span>' +
            '</div>' +
            '<span class="muted">' +
              (lease.tenantName ? esc(lease.tenantName) + ' · ' : '') +
              esc(periodTxt) +
              (lease.durationMonths > 0 ? ' (' + esc(lease.durationMonths) + 'm)' : '') +
            '</span>' +
          '</div>'
        );
      }).join('') + '</div>';
    }

    panel.innerHTML =
      '<div class="day-panel-header">' +
        '<div>' +
          '<h3 class="day-panel-title">' + esc(Properties.formatLongDateDisplay(selectedDay.isoDate)) + '</h3>' +
          '<span class="muted small tabular">' + esc(selectedDay.isoDate) + '</span>' +
        '</div>' +
        '<button type="button" class="btn btn-primary btn-sm" data-action="new-payment-on-date" data-date="' + esc(selectedDay.isoDate) + '">+ Pago</button>' +
      '</div>' +
      '<div>' +
        '<h4 class="day-panel-section-title">Eventos del día (' + selectedDay.events.length + ')</h4>' +
        eventsHtml +
      '</div>' +
      '<div>' +
        '<h4 class="day-panel-section-title">Tiempo de alquiler vigente (' + selectedDay.activeLeases.length + ')</h4>' +
        leasesHtml +
      '</div>';
  }

  function renderCalendar() {
    syncCalendarSelectedDate();
    var calData = Properties.buildMonthCalendarData(state, ui.selectedPeriod, ui.selectedPropertyId);

    document.getElementById('badge-calendar-count').textContent = String(calData.stats.totalEvents);
    document.getElementById('calendar-month-title').textContent = calData.periodLabel;

    document.getElementById('calendar-month-summary').innerHTML =
      '<span class="cal-summary-chip">Vigentes: <strong>' + calData.stats.activeLeasesInMonth + '</strong></span>' +
      '<span class="cal-summary-chip">Vencimientos: <strong>' + calData.stats.dueCount + '</strong></span>' +
      '<span class="cal-summary-chip">Pagos: <strong>' + calData.stats.paymentCount + '</strong></span>' +
      '<span class="cal-summary-chip">Aumentos: <strong>' + calData.stats.increaseCount + '</strong></span>';

    renderCalendarAlerts();

    var grid = document.getElementById('calendar-days-grid');
    grid.innerHTML = calData.days.map(function (day) {
      var classes = ['cal-cell'];
      if (!day.isCurrentMonth) classes.push('is-outside');
      if (day.isToday) classes.push('is-today');
      if (day.activeLeases.length > 0) classes.push('has-lease');
      if (day.isoDate === ui.selectedCalendarDate) classes.push('is-selected');

      var visibleEvents = day.events.slice(0, 3);
      var hiddenCount = day.events.length - visibleEvents.length;

      var dotTypes = {};
      day.events.forEach(function (ev) {
        if (ev.type === 'increase') dotTypes.increase = true;
        else if (ev.type === 'payment') dotTypes.payment = true;
        else if (ev.type === 'due') {
          if (ev.statusCode === 'overdue') dotTypes.overdue = true;
          else if (ev.statusCode === 'paid') dotTypes.payment = true;
          else dotTypes.due = true;
        } else if (ev.type === 'lease_start' || ev.type === 'lease_end') {
          dotTypes.lease = true;
        }
      });

      var mobileDotsHtml = '';
      if (dotTypes.increase) mobileDotsHtml += '<span class="cal-dot cal-dot-increase" title="Aumento"></span>';
      if (dotTypes.payment) mobileDotsHtml += '<span class="cal-dot cal-dot-payment" title="Pago"></span>';
      if (dotTypes.overdue) mobileDotsHtml += '<span class="cal-dot cal-dot-overdue" title="Vencido"></span>';
      if (dotTypes.due) mobileDotsHtml += '<span class="cal-dot cal-dot-due" title="Vencimiento"></span>';
      if (dotTypes.lease) mobileDotsHtml += '<span class="cal-dot cal-dot-lease" title="Inicio/Fin de contrato"></span>';

      var leaseCountTag = day.activeLeases.length > 0
        ? '<span class="cal-lease-count" title="' + day.activeLeases.length + ' contrato(s) vigente(s)">' +
            day.activeLeases.length + ' vig.' +
          '</span>'
        : '';

      return (
        '<button type="button" class="' + classes.join(' ') + '" data-action="select-calendar-day" data-date="' + esc(day.isoDate) + '">' +
          '<div class="cal-cell-top">' +
            '<span class="cal-day-num">' + day.dayNumber + '</span>' +
            leaseCountTag +
          '</div>' +
          '<div class="cal-events-list">' +
            visibleEvents.map(buildCalendarPillHtml).join('') +
            (hiddenCount > 0 ? '<span class="cal-more-tag">+' + hiddenCount + ' más</span>' : '') +
          '</div>' +
          (mobileDotsHtml ? '<div class="cal-mobile-dots" aria-hidden="true">' + mobileDotsHtml + '</div>' : '') +
        '</button>'
      );
    }).join('');

    renderCalendarDayPanel(calData);
  }

  function handleApplyIncrease(propertyId, increaseDateISO) {
    var prop = Properties.getPropertyById(state, propertyId);
    if (!prop || !(prop.increasePercent > 0)) return;

    var currentRent = Number(prop.monthlyRent) || 0;
    var newRent = Math.round(currentRent * (1 + prop.increasePercent / 100));
    var fmt = function (val) {
      return Properties.formatMoney(val, state.settings);
    };

    var nextDateMsg = '';
    var newNextIncreaseDate = prop.nextIncreaseDate;
    if (prop.increaseFrequencyMonths > 0 && increaseDateISO) {
      newNextIncreaseDate = Properties.addMonthsClamped(increaseDateISO, prop.increaseFrequencyMonths);
      nextDateMsg = '\nLa próxima fecha de aumento se actualizará al ' + Properties.formatDateDisplay(newNextIncreaseDate) + '.';
    }

    var ok = window.confirm(
      '¿Aplicar el aumento del +' + prop.increasePercent + '% a "' + prop.name + '"?\n\n' +
      'Alquiler actual: ' + fmt(currentRent) + '\n' +
      'Nuevo alquiler: ' + fmt(newRent) + nextDateMsg
    );
    if (!ok) return;

    Properties.upsertProperty(state, {
      id: prop.id,
      name: prop.name,
      address: prop.address,
      status: prop.status,
      tenantName: prop.tenantName,
      tenantPhone: prop.tenantPhone,
      tenantId: prop.tenantId,
      tenantEmail: prop.tenantEmail,
      monthlyRent: newRent,
      defaultServices: prop.defaultServices,
      dueDay: prop.dueDay,
      contractStart: prop.contractStart,
      contractDurationMonths: prop.contractDurationMonths,
      contractEnd: prop.contractEnd,
      increaseFrequencyMonths: prop.increaseFrequencyMonths,
      nextIncreaseDate: newNextIncreaseDate,
      increasePercent: prop.increasePercent,
      adjustmentNotes: prop.adjustmentNotes,
      notes: prop.notes
    });

    persist();
    renderAll();
    showToast('Aumento aplicado: nuevo alquiler ' + fmt(newRent) + '.', 'success');
  }

  function renderTenantsGrid() {
    var grid = document.getElementById('tenants-grid');
    if (!grid) return;

    var allTenants = Array.isArray(state.tenants) ? state.tenants.slice() : [];
    var query = (ui.tenantsSearch || '').trim().toLowerCase();

    var filtered = allTenants.filter(function (ten) {
      var linkedProps = Properties.getPropertiesByTenant(state, ten.id);
      if (ui.selectedPropertyId !== 'all') {
        var matchesProp = linkedProps.some(function (p) { return p.id === ui.selectedPropertyId; });
        if (!matchesProp) return false;
      }
      if (query) {
        var propNames = linkedProps.map(function (p) { return p.name; }).join(' ');
        var haystack = [
          ten.name,
          ten.idNumber,
          ten.phone,
          ten.email,
          ten.emergencyContact,
          ten.notes,
          propNames
        ].join(' ').toLowerCase();
        if (haystack.indexOf(query) === -1) return false;
      }
      return true;
    }).sort(function (a, b) {
      return String(a.name || '').localeCompare(String(b.name || ''), 'es');
    });

    document.getElementById('badge-tenants-count').textContent = String(filtered.length);

    if (allTenants.length === 0) {
      grid.innerHTML =
        '<div class="empty-state">' +
          '<h3>Todavía no hay inquilinos registrados</h3>' +
          '<p>Cargá tus inquilinos con sus datos de contacto, DNI, contacto de emergencia y fotos/documentos adjuntos para vincularlos con tus propiedades.</p>' +
          '<div class="empty-actions">' +
            '<button type="button" class="btn btn-primary" data-action="open-new-tenant">+ Agregar primer inquilino</button>' +
          '</div>' +
        '</div>';
      return;
    }

    if (filtered.length === 0) {
      grid.innerHTML =
        '<div class="empty-state">' +
          '<h3>No se encontraron inquilinos para el filtro actual</h3>' +
          '<p>Probá limpiando la búsqueda o cambiando el filtro superior a "Todas las propiedades".</p>' +
          '<div class="empty-actions">' +
            '<button type="button" class="btn btn-secondary" data-action="reset-filters">Ver todos los inquilinos</button>' +
          '</div>' +
        '</div>';
      return;
    }

    grid.innerHTML = filtered.map(function (ten) {
      var linkedProps = Properties.getPropertiesByTenant(state, ten.id);
      var attCount = Array.isArray(ten.attachments) ? ten.attachments.length : 0;
      var phoneDigits = String(ten.phone || '').replace(/[^\d]/g, '');
      var waBtn = phoneDigits.length >= 6
        ? '<a class="btn btn-whatsapp btn-sm" href="https://wa.me/' + esc(phoneDigits) + '" target="_blank" rel="noopener noreferrer">WhatsApp</a>'
        : '';

      var linkedHtml = linkedProps.length > 0
        ? '<div class="tenant-linked-props">' +
            linkedProps.map(function (p) {
              return '<span class="tenant-linked-chip">' + esc(p.name) + '</span>';
            }).join('') +
          '</div>'
        : '<div class="muted small">Sin propiedad asignada actualmente</div>';

      return (
        '<article class="tenant-card">' +
          '<div class="tenant-card-header">' +
            '<div>' +
              '<h3 class="tenant-card-name">' + esc(ten.name) + '</h3>' +
              '<div class="muted small">' +
                (ten.idNumber ? 'Doc: ' + esc(ten.idNumber) : 'Sin documento') +
                (ten.phone ? ' · ' + esc(ten.phone) : '') +
              '</div>' +
            '</div>' +
            (attCount > 0
              ? '<span class="docs-mini-chip">Adjuntos: <strong>' + attCount + '</strong></span>'
              : '') +
          '</div>' +

          linkedHtml +

          (ten.email ? '<div class="small muted">Email: ' + esc(ten.email) + '</div>' : '') +
          (ten.emergencyContact ? '<div class="small muted">Emergencia: ' + esc(ten.emergencyContact) + '</div>' : '') +
          (ten.notes ? '<div class="property-note">' + esc(ten.notes) + '</div>' : '') +

          '<div class="property-actions">' +
            '<div class="property-actions-left">' +
              '<button type="button" class="btn btn-secondary btn-sm" data-action="view-tenant-details" data-id="' + esc(ten.id) + '">Ver ficha</button>' +
              waBtn +
            '</div>' +
            '<div class="property-actions-right">' +
              '<button type="button" class="btn btn-ghost btn-sm" data-action="edit-tenant" data-id="' + esc(ten.id) + '">Editar</button>' +
              '<button type="button" class="btn btn-ghost btn-sm text-rose" data-action="delete-tenant" data-id="' + esc(ten.id) + '">Eliminar</button>' +
            '</div>' +
          '</div>' +
        '</article>'
      );
    }).join('');
  }

  function renderAll() {
    document.getElementById('filter-period').value = ui.selectedPeriod;
    document.getElementById('filter-status').value = ui.selectedStatus;
    document.getElementById('payments-all-periods').checked = ui.paymentsAllPeriods;

    renderHeaderMeta();
    renderPropertyFilterSelect();
    renderStats();
    renderPropertiesGrid();
    renderCalendar();
    renderTenantsGrid();
    renderPaymentsTable();
    renderReceiptsGrid();
    renderTabs();
  }

  /* ------------------------------------------------------------------------
     Adjuntos (Fotos / PDF), Garantes y Ficha de Propiedad
     ------------------------------------------------------------------------ */

  function renderAttachmentCardsHtml(list, scope, editable) {
    if (!Array.isArray(list) || list.length === 0) return '';
    return list.map(function (att) {
      var isPdf = att.mimeType === 'application/pdf';
      var thumbHtml = isPdf
        ? '<div class="attachment-pdf-thumb">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="15" x2="15" y2="15"/></svg>' +
            '<span>PDF</span>' +
          '</div>'
        : '<img src="' + esc(att.dataUrl) + '" alt="' + esc(att.name) + '" loading="lazy">';

      var removeBtn = editable
        ? '<button type="button" class="btn btn-ghost text-rose" data-action="remove-draft-attachment" data-scope="' + esc(scope) + '" data-att-id="' + esc(att.id) + '">Quitar</button>'
        : '';

      return (
        '<div class="attachment-card">' +
          '<button type="button" class="attachment-thumb-btn" data-action="preview-attachment" data-scope="' + esc(scope) + '" data-att-id="' + esc(att.id) + '" title="Ampliar ' + esc(att.name) + '">' +
            thumbHtml +
          '</button>' +
          '<div class="attachment-meta">' +
            '<span class="attachment-name" title="' + esc(att.name) + '">' + esc(att.name) + '</span>' +
            '<span class="attachment-size">' + esc(formatFileSize(att.size)) + '</span>' +
            '<div class="attachment-actions">' +
              '<button type="button" class="btn btn-secondary" data-action="preview-attachment" data-scope="' + esc(scope) + '" data-att-id="' + esc(att.id) + '">Ver</button>' +
              '<a class="btn btn-ghost" href="' + esc(att.dataUrl) + '" download="' + esc(att.name) + '">Bajar</a>' +
              removeBtn +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function renderDraftAttachmentLists() {
    document.getElementById('prop-contract-attachments-list').innerHTML =
      renderAttachmentCardsHtml(ui.draftContractAttachments, 'draft-contract', true);
    document.getElementById('prop-g1-attachments-list').innerHTML =
      renderAttachmentCardsHtml(ui.draftG1Attachments, 'draft-g1', true);
    document.getElementById('prop-g2-attachments-list').innerHTML =
      renderAttachmentCardsHtml(ui.draftG2Attachments, 'draft-g2', true);
    var tenList = document.getElementById('ten-attachments-list');
    if (tenList) {
      tenList.innerHTML = renderAttachmentCardsHtml(ui.draftTenantAttachments, 'draft-tenant', true);
    }
  }

  function renderGuarantor2Toggle() {
    var sec = document.getElementById('guarantor-2-section');
    var btn = document.getElementById('btn-toggle-guarantor-2');
    sec.classList.toggle('hidden', !ui.draftHasGuarantor2);
    btn.textContent = ui.draftHasGuarantor2 ? 'Quitar Garante 2' : '+ Agregar Garante 2';
  }

  function handleDraftFileUpload(fileList, targetKey) {
    if (!fileList || fileList.length === 0) return;
    var files = Array.prototype.slice.call(fileList);

    Promise.all(files.map(function (file) {
      return processUploadedFile(file).then(function (att) {
        return { ok: true, att: att };
      }).catch(function (err) {
        return { ok: false, error: err && err.message ? err.message : 'Error al procesar archivo.' };
      });
    })).then(function (results) {
      var added = 0;
      results.forEach(function (res) {
        if (res.ok && res.att) {
          if (targetKey === 'contract') ui.draftContractAttachments.push(res.att);
          else if (targetKey === 'g1') ui.draftG1Attachments.push(res.att);
          else if (targetKey === 'g2') ui.draftG2Attachments.push(res.att);
          else if (targetKey === 'tenant') ui.draftTenantAttachments.push(res.att);
          added += 1;
        } else if (res.error) {
          showToast(res.error, 'error');
        }
      });

      renderDraftAttachmentLists();
      if (added > 0) {
        var saveHint = targetKey === 'tenant'
          ? 'Guardá el inquilino para conservarlo.'
          : 'Guardá la propiedad para conservarlo.';
        showToast(
          (added === 1 ? 'Archivo adjuntado. ' : added + ' archivos adjuntados. ') + saveHint,
          'success'
        );
      }
    });
  }

  function findAttachmentByScope(scope, attId) {
    var list = [];
    if (scope === 'draft-contract') list = ui.draftContractAttachments;
    else if (scope === 'draft-g1') list = ui.draftG1Attachments;
    else if (scope === 'draft-g2') list = ui.draftG2Attachments;
    else if (scope === 'draft-tenant') list = ui.draftTenantAttachments;
    else if (scope && scope.indexOf('tenant:') === 0) {
      var tenId = scope.slice('tenant:'.length);
      var ten = Properties.getTenantById(state, tenId);
      if (ten && Array.isArray(ten.attachments)) list = ten.attachments;
    } else if (scope && scope.indexOf('prop:') === 0) {
      var parts = scope.split(':');
      var prop = Properties.getPropertyById(state, parts[1]);
      if (prop) {
        if (parts[2] === 'contract') list = prop.contractAttachments || [];
        else if (parts[2] === 'g0' && prop.guarantors && prop.guarantors[0]) list = prop.guarantors[0].attachments || [];
        else if (parts[2] === 'g1' && prop.guarantors && prop.guarantors[1]) list = prop.guarantors[1].attachments || [];
      }
    }
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === attId) return list[i];
    }
    return null;
  }

  function openAttachmentPreview(scope, attId) {
    var att = findAttachmentByScope(scope, attId);
    if (!att) return;

    document.getElementById('modal-attachment-title').textContent = att.name || 'Vista previa';
    document.getElementById('attachment-preview-meta').textContent =
      (att.mimeType === 'application/pdf' ? 'Documento PDF' : 'Imagen') + ' · ' + formatFileSize(att.size);

    var downloadBtn = document.getElementById('btn-attachment-download');
    downloadBtn.href = att.dataUrl;
    downloadBtn.setAttribute('download', att.name || 'documento');

    var body = document.getElementById('attachment-preview-body');
    if (att.mimeType === 'application/pdf') {
      body.innerHTML = '<iframe class="attachment-preview-pdf" src="' + esc(att.dataUrl) + '" title="' + esc(att.name) + '"></iframe>';
    } else {
      body.innerHTML = '<img class="attachment-preview-img" src="' + esc(att.dataUrl) + '" alt="' + esc(att.name) + '">';
    }

    openModal('modal-attachment-preview');
  }

  function openPropertyDetailsModal(propertyId) {
    var prop = Properties.getPropertyById(state, propertyId);
    if (!prop) return;

    closeModal('modal-tenant-details');
    ui.detailsPropertyId = prop.id;
    var statusMeta = Properties.getPropertyStatusMeta(prop.status);
    var range = Properties.getContractRange(prop);
    var fmt = function (val) { return Properties.formatMoney(val, state.settings); };

    document.getElementById('modal-property-details-title').textContent = prop.name;

    var guarantors = Array.isArray(prop.guarantors) ? prop.guarantors : [];
    var guarantorsHtml = '';
    if (guarantors.length === 0) {
      guarantorsHtml = '<p class="muted small" style="margin:0;">Sin garantes cargados. Usá "Editar propiedad / adjuntos" para agregar 1 o 2 garantes con sus fotos o documentos.</p>';
    } else {
      guarantorsHtml = guarantors.map(function (g, idx) {
        var attHtml = renderAttachmentCardsHtml(g.attachments || [], 'prop:' + prop.id + ':g' + idx, false);
        return (
          '<div class="details-guarantor-card">' +
            '<div class="details-section-head">' +
              '<strong>Garante ' + (idx + 1) + (g.name ? ' — ' + esc(g.name) : '') + '</strong>' +
              (g.attachments && g.attachments.length > 0
                ? '<span class="docs-mini-chip">' + g.attachments.length + (g.attachments.length === 1 ? ' archivo' : ' archivos') + '</span>'
                : '') +
            '</div>' +
            '<div class="details-kv-grid">' +
              '<div class="details-kv-item"><span>DNI / CUIL</span><strong>' + esc(g.idNumber || 'No indicado') + '</strong></div>' +
              '<div class="details-kv-item"><span>Teléfono / WhatsApp</span><strong>' + esc(g.phone || 'No indicado') + '</strong></div>' +
              '<div class="details-kv-item"><span>Domicilio</span><strong>' + esc(g.address || 'No indicado') + '</strong></div>' +
              '<div class="details-kv-item"><span>Notas / Garantía</span><strong>' + esc(g.notes || 'Sin notas') + '</strong></div>' +
            '</div>' +
            (attHtml ? '<div class="attachments-grid">' + attHtml + '</div>' : '') +
          '</div>'
        );
      }).join('');
    }

    var contractAtts = Array.isArray(prop.contractAttachments) ? prop.contractAttachments : [];
    var contractAttsHtml = contractAtts.length > 0
      ? '<div class="attachments-grid">' + renderAttachmentCardsHtml(contractAtts, 'prop:' + prop.id + ':contract', false) + '</div>'
      : '<p class="muted small" style="margin:0;">Sin imágenes o PDF del contrato adjuntados todavía.</p>';

    var incSummary = 'Sin aumentos programados';
    if (prop.nextIncreaseDate || prop.increaseFrequencyMonths > 0 || prop.increasePercent > 0) {
      var incBits = [];
      if (prop.increaseFrequencyMonths > 0) incBits.push('Cada ' + prop.increaseFrequencyMonths + ' meses');
      if (prop.nextIncreaseDate) incBits.push('Próximo: ' + Properties.formatDateDisplay(prop.nextIncreaseDate));
      if (prop.increasePercent > 0) incBits.push('+' + prop.increasePercent + '%');
      incSummary = incBits.join(' · ');
    }

    var linkedTenant = prop.tenantIdRef ? Properties.getTenantById(state, prop.tenantIdRef) : null;
    var tenantDocsHtml = '';
    if (linkedTenant) {
      var tenAtts = Array.isArray(linkedTenant.attachments) ? linkedTenant.attachments : [];
      tenantDocsHtml =
        '<div class="details-section">' +
          '<div class="details-section-head">' +
            '<h3>Perfil y archivos del inquilino (' + tenAtts.length + ')</h3>' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="view-tenant-details" data-id="' + esc(linkedTenant.id) + '">Abrir ficha de inquilino</button>' +
          '</div>' +
          (linkedTenant.emergencyContact
            ? '<div class="small muted" style="margin-bottom:8px;"><strong>Contacto de emergencia:</strong> ' + esc(linkedTenant.emergencyContact) + '</div>'
            : '') +
          (tenAtts.length > 0
            ? '<div class="attachments-grid">' + renderAttachmentCardsHtml(tenAtts, 'tenant:' + linkedTenant.id, false) + '</div>'
            : '<p class="muted small" style="margin:0;">Este inquilino no tiene fotos ni documentos adjuntos todavía.</p>') +
        '</div>';
    }

    document.getElementById('property-details-body').innerHTML =
      '<div class="details-section">' +
        '<div class="details-section-head">' +
          '<h3>Inmueble, inquilino y contrato</h3>' +
          '<span class="prop-status-tag ' + esc(statusMeta.cssClass) + '">' + esc(statusMeta.label) + '</span>' +
        '</div>' +
        '<div class="details-kv-grid">' +
          '<div class="details-kv-item"><span>Dirección</span><strong>' + esc(prop.address || 'No indicada') + '</strong></div>' +
          '<div class="details-kv-item"><span>Inquilino</span><strong>' + esc(prop.tenantName || 'Sin inquilino asignado') + (prop.tenantId ? ' (Doc: ' + esc(prop.tenantId) + ')' : '') + '</strong></div>' +
          '<div class="details-kv-item"><span>Teléfono inquilino</span><strong>' + esc(prop.tenantPhone || 'No indicado') + '</strong></div>' +
          '<div class="details-kv-item"><span>Alquiler mensual</span><strong>' + esc(fmt(prop.monthlyRent)) + (prop.dueDay > 0 ? ' · Vence día ' + esc(prop.dueDay) : ' · Vencimiento sin definir') + '</strong></div>' +
          '<div class="details-kv-item"><span>Vigencia del contrato</span><strong>' +
            (range.start || range.end
              ? (range.start ? Properties.formatDateDisplay(range.start) : '?') + ' → ' + (range.end ? Properties.formatDateDisplay(range.end) : '?')
              : 'Sin fechas definidas') +
            (range.durationMonths > 0 ? ' (' + esc(range.durationMonths) + ' meses)' : '') +
          '</strong></div>' +
          '<div class="details-kv-item"><span>Esquema de aumentos</span><strong>' + esc(incSummary) + '</strong></div>' +
        '</div>' +
        (prop.adjustmentNotes ? '<div class="property-note mt-8"><strong>Notas de contrato / ajuste:</strong> ' + esc(prop.adjustmentNotes) + '</div>' : '') +
        (prop.notes ? '<div class="property-note mt-8"><strong>Observaciones:</strong> ' + esc(prop.notes) + '</div>' : '') +
      '</div>' +

      tenantDocsHtml +

      '<div class="details-section">' +
        '<div class="details-section-head">' +
          '<h3>Garantes (' + guarantors.length + '/2)</h3>' +
        '</div>' +
        guarantorsHtml +
      '</div>' +

      '<div class="details-section">' +
        '<div class="details-section-head">' +
          '<h3>Imágenes y documentos del contrato (' + contractAtts.length + ')</h3>' +
        '</div>' +
        contractAttsHtml +
      '</div>';

    document.getElementById('btn-details-pay').classList.toggle('hidden', prop.status !== 'active');
    openModal('modal-property-details');
  }

  /* ------------------------------------------------------------------------
     Modal de Inquilino y Ficha de Inquilino
     ------------------------------------------------------------------------ */

  function populatePropertyTenantSelect(selectedTenantId) {
    var select = document.getElementById('prop-tenant-ref');
    if (!select) return;
    var tenants = (state.tenants || []).slice().sort(function (a, b) {
      return String(a.name || '').localeCompare(String(b.name || ''), 'es');
    });
    var html = '<option value="">— Sin inquilino vinculado / Carga manual —</option>';
    tenants.forEach(function (ten) {
      var sel = ten.id === selectedTenantId ? ' selected' : '';
      var meta = ten.idNumber ? ' (Doc: ' + ten.idNumber + ')' : '';
      html += '<option value="' + esc(ten.id) + '"' + sel + '>' + esc(ten.name + meta) + '</option>';
    });
    select.innerHTML = html;
  }

  function openTenantModal(tenantId, options) {
    options = options || {};
    var form = document.getElementById('form-tenant');
    form.reset();

    var ten = tenantId ? Properties.getTenantById(state, tenantId) : null;
    ui.quickTenantReturnToProperty = Boolean(options.returnToPropertyModal);

    document.getElementById('modal-tenant-title').textContent = ten ? 'Editar inquilino' : 'Nuevo inquilino';
    document.getElementById('ten-id').value = ten ? ten.id : '';
    document.getElementById('ten-name').value = ten ? ten.name : '';
    document.getElementById('ten-id-number').value = ten ? ten.idNumber : '';
    document.getElementById('ten-phone').value = ten ? ten.phone : '';
    document.getElementById('ten-email').value = ten ? ten.email : '';
    document.getElementById('ten-emergency').value = ten ? ten.emergencyContact : '';
    document.getElementById('ten-notes').value = ten ? ten.notes : '';

    var propSelect = document.getElementById('ten-assign-property');
    var linked = ten ? Properties.getPropertiesByTenant(state, ten.id) : [];
    var firstLinkedId = linked.length > 0 ? linked[0].id : '';
    var propOptions = '<option value="">— No cambiar / sin asignación directa —</option>';
    state.properties.forEach(function (p) {
      var isSel = !ui.quickTenantReturnToProperty && p.id === firstLinkedId ? ' selected' : '';
      propOptions += '<option value="' + esc(p.id) + '"' + isSel + '>' + esc(p.name) + '</option>';
    });
    propSelect.innerHTML = propOptions;
    propSelect.closest('.form-field').classList.toggle('hidden', ui.quickTenantReturnToProperty);

    ui.draftTenantAttachments = (ten && Array.isArray(ten.attachments)) ? ten.attachments.slice() : [];
    renderDraftAttachmentLists();

    openModal('modal-tenant');
    document.getElementById('ten-name').focus();
  }

  function handleTenantSubmit(e) {
    e.preventDefault();
    var name = document.getElementById('ten-name').value.trim();
    if (!name) {
      showToast('Ingresá el nombre y apellido del inquilino.', 'error');
      return;
    }

    var previousTenants = (state.tenants || []).slice();
    var previousProperties = (state.properties || []).slice();
    var id = document.getElementById('ten-id').value;
    var assignPropertyId = ui.quickTenantReturnToProperty ? '' : document.getElementById('ten-assign-property').value;

    var saved = Properties.upsertTenant(state, {
      id: id || null,
      name: name,
      idNumber: document.getElementById('ten-id-number').value,
      phone: document.getElementById('ten-phone').value,
      email: document.getElementById('ten-email').value,
      emergencyContact: document.getElementById('ten-emergency').value,
      notes: document.getElementById('ten-notes').value,
      attachments: ui.draftTenantAttachments.slice(),
      assignPropertyId: assignPropertyId
    });

    if (!persist()) {
      state.tenants = previousTenants;
      state.properties = previousProperties;
      return;
    }

    var returnToProperty = ui.quickTenantReturnToProperty;
    ui.quickTenantReturnToProperty = false;
    closeModal('modal-tenant');

    if (returnToProperty) {
      populatePropertyTenantSelect(saved.id);
      document.getElementById('prop-tenant-name').value = saved.name;
      document.getElementById('prop-tenant-phone').value = saved.phone;
      document.getElementById('prop-tenant-id').value = saved.idNumber;
      document.getElementById('prop-tenant-email').value = saved.email;
    }

    renderAll();
    showToast(id ? 'Inquilino actualizado correctamente.' : 'Inquilino registrado correctamente.', 'success');
  }

  function openTenantDetailsModal(tenantId) {
    var ten = Properties.getTenantById(state, tenantId);
    if (!ten) return;

    closeModal('modal-property-details');
    ui.detailsTenantId = ten.id;
    var linkedProps = Properties.getPropertiesByTenant(state, ten.id);
    var atts = Array.isArray(ten.attachments) ? ten.attachments : [];

    document.getElementById('modal-tenant-details-title').textContent = ten.name;

    var linkedHtml = linkedProps.length > 0
      ? '<div class="tenant-linked-props">' +
          linkedProps.map(function (p) {
            var meta = Properties.getPropertyStatusMeta(p.status);
            return (
              '<button type="button" class="btn btn-secondary btn-sm" data-action="view-property-details" data-id="' + esc(p.id) + '">' +
                esc(p.name) + ' · ' + esc(meta.label) +
              '</button>'
            );
          }).join('') +
        '</div>'
      : '<p class="muted small" style="margin:0;">Este inquilino no está asignado a ninguna propiedad actualmente.</p>';

    var attsHtml = atts.length > 0
      ? '<div class="attachments-grid">' + renderAttachmentCardsHtml(atts, 'tenant:' + ten.id, false) + '</div>'
      : '<p class="muted small" style="margin:0;">Sin archivos ni documentos adjuntos todavía.</p>';

    document.getElementById('tenant-details-body').innerHTML =
      '<div class="details-section">' +
        '<div class="details-section-head"><h3>Datos del inquilino</h3></div>' +
        '<div class="details-kv-grid">' +
          '<div class="details-kv-item"><span>Nombre completo</span><strong>' + esc(ten.name) + '</strong></div>' +
          '<div class="details-kv-item"><span>DNI / CUIL</span><strong>' + esc(ten.idNumber || 'No indicado') + '</strong></div>' +
          '<div class="details-kv-item"><span>Teléfono / WhatsApp</span><strong>' + esc(ten.phone || 'No indicado') + '</strong></div>' +
          '<div class="details-kv-item"><span>Email</span><strong>' + esc(ten.email || 'No indicado') + '</strong></div>' +
          '<div class="details-kv-item"><span>Contacto de emergencia</span><strong>' + esc(ten.emergencyContact || 'No indicado') + '</strong></div>' +
        '</div>' +
        (ten.notes ? '<div class="property-note mt-8"><strong>Notas:</strong> ' + esc(ten.notes) + '</div>' : '') +
      '</div>' +

      '<div class="details-section">' +
        '<div class="details-section-head"><h3>Propiedades asignadas (' + linkedProps.length + ')</h3></div>' +
        linkedHtml +
      '</div>' +

      '<div class="details-section">' +
        '<div class="details-section-head"><h3>Documentos y fotos adjuntas (' + atts.length + ')</h3></div>' +
        attsHtml +
      '</div>';

    openModal('modal-tenant-details');
  }

  function handleDeleteTenant(tenantId) {
    var ten = Properties.getTenantById(state, tenantId);
    if (!ten) return;

    var linkedProps = Properties.getPropertiesByTenant(state, tenantId);
    var activeLinked = linkedProps.filter(function (p) { return p.status === 'active'; });

    var warningLines = ['¿Eliminar el perfil del inquilino "' + ten.name + '" y sus archivos adjuntos?'];
    if (linkedProps.length > 0) {
      var names = linkedProps.map(function (p) { return '• ' + p.name; }).join('\n');
      warningLines.push(
        '\nAtención: está asignado a ' + linkedProps.length +
        (linkedProps.length === 1 ? ' propiedad' : ' propiedades') +
        (activeLinked.length > 0 ? ' (incluyendo alquiler activo)' : '') + ':\n' + names +
        '\n\nSe desvinculará de esas propiedades automáticamente.'
      );
    }
    warningLines.push('\nLos recibos y pagos históricos ya emitidos se conservarán intactos.');

    if (!window.confirm(warningLines.join('\n'))) return;

    var res = Properties.deleteTenant(state, tenantId);
    if (!persist()) return;

    if (ui.detailsTenantId === tenantId) {
      closeModal('modal-tenant-details');
      ui.detailsTenantId = null;
    }

    renderAll();
    showToast(
      'Inquilino "' + ten.name + '" eliminado' +
      (res.unlinkedPropertiesCount > 0 ? ' y desvinculado de ' + res.unlinkedPropertiesCount + ' propiedad(es).' : '.'),
      'success'
    );
  }

  /* ------------------------------------------------------------------------
     Modal de Propiedad
     ------------------------------------------------------------------------ */

  function openPropertyModal(propertyId) {
    var form = document.getElementById('form-property');
    form.reset();

    var prop = propertyId ? Properties.getPropertyById(state, propertyId) : null;
    document.getElementById('modal-property-title').textContent = prop ? 'Editar propiedad' : 'Nueva propiedad';

    document.getElementById('prop-id').value = prop ? prop.id : '';
    document.getElementById('prop-name').value = prop ? prop.name : '';
    document.getElementById('prop-status').value = prop ? prop.status : 'active';
    document.getElementById('prop-address').value = prop ? prop.address : '';
    populatePropertyTenantSelect(prop ? prop.tenantIdRef : '');
    document.getElementById('prop-tenant-name').value = prop ? prop.tenantName : '';
    document.getElementById('prop-tenant-phone').value = prop ? prop.tenantPhone : '';
    document.getElementById('prop-tenant-id').value = prop ? prop.tenantId : '';
    document.getElementById('prop-tenant-email').value = prop ? prop.tenantEmail : '';
    document.getElementById('prop-rent').value = prop ? prop.monthlyRent : '';
    document.getElementById('prop-services').value = prop ? prop.defaultServices : 0;
    document.getElementById('prop-due-day').value = prop ? (prop.dueDay > 0 ? prop.dueDay : '') : 10;
    document.getElementById('prop-contract-start').value = prop ? prop.contractStart : '';
    document.getElementById('prop-contract-duration').value = prop && prop.contractDurationMonths ? prop.contractDurationMonths : '';
    document.getElementById('prop-contract-end').value = prop ? prop.contractEnd : '';
    document.getElementById('prop-increase-frequency').value = prop ? String(prop.increaseFrequencyMonths || 0) : '0';
    document.getElementById('prop-next-increase-date').value = prop ? prop.nextIncreaseDate : '';
    document.getElementById('prop-increase-percent').value = prop && prop.increasePercent ? prop.increasePercent : '';
    document.getElementById('prop-adjustment').value = prop ? prop.adjustmentNotes : '';
    document.getElementById('prop-notes').value = prop ? prop.notes : '';

    var g1 = prop && prop.guarantors && prop.guarantors[0] ? prop.guarantors[0] : null;
    var g2 = prop && prop.guarantors && prop.guarantors[1] ? prop.guarantors[1] : null;

    document.getElementById('prop-g1-name').value = g1 ? g1.name : '';
    document.getElementById('prop-g1-id').value = g1 ? g1.idNumber : '';
    document.getElementById('prop-g1-phone').value = g1 ? g1.phone : '';
    document.getElementById('prop-g1-address').value = g1 ? g1.address : '';
    document.getElementById('prop-g1-notes').value = g1 ? g1.notes : '';

    document.getElementById('prop-g2-name').value = g2 ? g2.name : '';
    document.getElementById('prop-g2-id').value = g2 ? g2.idNumber : '';
    document.getElementById('prop-g2-phone').value = g2 ? g2.phone : '';
    document.getElementById('prop-g2-address').value = g2 ? g2.address : '';
    document.getElementById('prop-g2-notes').value = g2 ? g2.notes : '';

    ui.draftContractAttachments = (prop && Array.isArray(prop.contractAttachments)) ? prop.contractAttachments.slice() : [];
    ui.draftG1Attachments = (g1 && Array.isArray(g1.attachments)) ? g1.attachments.slice() : [];
    ui.draftG2Attachments = (g2 && Array.isArray(g2.attachments)) ? g2.attachments.slice() : [];
    ui.draftHasGuarantor2 = Boolean(g2);

    renderGuarantor2Toggle();
    renderDraftAttachmentLists();

    openModal('modal-property');
    document.getElementById('prop-name').focus();
  }

  function handlePropertySubmit(e) {
    e.preventDefault();
    var name = document.getElementById('prop-name').value.trim();
    if (!name) {
      showToast('Ingresá un nombre o referencia para la propiedad.', 'error');
      return;
    }

    var contractStart = document.getElementById('prop-contract-start').value;
    var contractDurationMonths = document.getElementById('prop-contract-duration').value;
    var contractEnd = document.getElementById('prop-contract-end').value;
    if (!contractEnd && contractStart && Number(contractDurationMonths) > 0) {
      contractEnd = Properties.computeContractEndDate(contractStart, contractDurationMonths, '');
    }

    var guarantorsDraft = [
      {
        name: document.getElementById('prop-g1-name').value,
        idNumber: document.getElementById('prop-g1-id').value,
        phone: document.getElementById('prop-g1-phone').value,
        address: document.getElementById('prop-g1-address').value,
        notes: document.getElementById('prop-g1-notes').value,
        attachments: ui.draftG1Attachments.slice()
      }
    ];

    if (ui.draftHasGuarantor2) {
      guarantorsDraft.push({
        name: document.getElementById('prop-g2-name').value,
        idNumber: document.getElementById('prop-g2-id').value,
        phone: document.getElementById('prop-g2-phone').value,
        address: document.getElementById('prop-g2-address').value,
        notes: document.getElementById('prop-g2-notes').value,
        attachments: ui.draftG2Attachments.slice()
      });
    }

    var previousProps = state.properties.slice();
    var previousTenants = (state.tenants || []).slice();
    var id = document.getElementById('prop-id').value;

    var tenantIdRef = document.getElementById('prop-tenant-ref').value;
    var tenantNameVal = document.getElementById('prop-tenant-name').value.trim();
    var tenantPhoneVal = document.getElementById('prop-tenant-phone').value.trim();
    var tenantIdVal = document.getElementById('prop-tenant-id').value.trim();
    var tenantEmailVal = document.getElementById('prop-tenant-email').value.trim();

    if (tenantIdRef) {
      var existingTen = Properties.getTenantById(state, tenantIdRef);
      if (existingTen && tenantNameVal) {
        Properties.upsertTenant(state, Object.assign({}, existingTen, {
          name: tenantNameVal,
          phone: tenantPhoneVal,
          idNumber: tenantIdVal,
          email: tenantEmailVal
        }));
      }
    } else if (tenantNameVal) {
      var createdTen = Properties.upsertTenant(state, {
        name: tenantNameVal,
        phone: tenantPhoneVal,
        idNumber: tenantIdVal,
        email: tenantEmailVal
      });
      tenantIdRef = createdTen.id;
    }

    Properties.upsertProperty(state, {
      id: id || null,
      name: name,
      status: document.getElementById('prop-status').value,
      address: document.getElementById('prop-address').value,
      tenantIdRef: tenantIdRef,
      tenantName: tenantNameVal,
      tenantPhone: tenantPhoneVal,
      tenantId: tenantIdVal,
      tenantEmail: tenantEmailVal,
      monthlyRent: document.getElementById('prop-rent').value,
      defaultServices: document.getElementById('prop-services').value,
      dueDay: document.getElementById('prop-due-day').value === '' ? 0 : document.getElementById('prop-due-day').value,
      contractStart: contractStart,
      contractDurationMonths: contractDurationMonths,
      contractEnd: contractEnd,
      increaseFrequencyMonths: document.getElementById('prop-increase-frequency').value,
      nextIncreaseDate: document.getElementById('prop-next-increase-date').value,
      increasePercent: document.getElementById('prop-increase-percent').value,
      adjustmentNotes: document.getElementById('prop-adjustment').value,
      notes: document.getElementById('prop-notes').value,
      guarantors: guarantorsDraft,
      contractAttachments: ui.draftContractAttachments.slice()
    });

    if (!persist()) {
      state.properties = previousProps;
      state.tenants = previousTenants;
      return;
    }

    closeModal('modal-property');
    renderAll();
    showToast(id ? 'Propiedad actualizada correctamente.' : 'Propiedad agregada correctamente.', 'success');
  }

  function handleDeleteProperty(propertyId) {
    var prop = Properties.getPropertyById(state, propertyId);
    if (!prop) return;
    var ok = window.confirm(
      '¿Eliminar la propiedad "' + prop.name + '"?\n\nLos recibos y pagos ya emitidos se conservarán en el historial como constancia.'
    );
    if (!ok) return;

    Properties.deleteProperty(state, propertyId);
    persist();
    renderAll();
    showToast('Propiedad eliminada.', 'success');
  }

  function openResetPropertyModal(propertyId) {
    var prop = Properties.getPropertyById(state, propertyId);
    if (!prop) return;

    var propPaymentsCount = state.payments.filter(function (pay) {
      return pay.propertyId === propertyId;
    }).length;
    var range = Properties.getContractRange(prop);
    var hasContract = Boolean(range.start || range.end || range.durationMonths > 0);
    var hasIncrease = Boolean(prop.nextIncreaseDate || prop.increaseFrequencyMonths > 0 || prop.increasePercent > 0);
    var guarantorsCount = Array.isArray(prop.guarantors) ? prop.guarantors.length : 0;
    var attachmentsCount = Properties.getPropertyAttachmentCount(prop);

    var details = [
      propPaymentsCount + (propPaymentsCount === 1 ? ' pago/recibo' : ' pagos/recibos')
    ];
    if (hasContract) details.push('fechas de contrato');
    if (hasIncrease) details.push('aumentos programados');
    if (prop.dueDay > 0) details.push('vencimiento mensual (día ' + prop.dueDay + ')');
    if (guarantorsCount > 0) details.push(guarantorsCount + (guarantorsCount === 1 ? ' garante' : ' garantes'));
    if (attachmentsCount > 0) details.push(attachmentsCount + (attachmentsCount === 1 ? ' archivo adjunto' : ' archivos adjuntos'));

    document.getElementById('reset-prop-id').value = prop.id;
    document.getElementById('reset-prop-name').textContent = prop.name;
    document.getElementById('reset-prop-summary').textContent =
      'Se reiniciarán los pagos, el esquema de contrato/aumentos y los marcadores del calendario de esta propiedad (' +
      details.join(', ') +
      '). Las demás propiedades, el resto del calendario y la configuración global permanecerán intactos.';

    var defaultRadio = document.querySelector('#form-reset-property input[name="reset-mode"][value="payments_and_contract"]');
    if (defaultRadio) defaultRadio.checked = true;
    var clearAttCheckbox = document.getElementById('reset-clear-attachments');
    if (clearAttCheckbox) clearAttCheckbox.checked = true;

    openModal('modal-reset-property');
  }

  function handleResetPropertySubmit(e) {
    e.preventDefault();
    var propertyId = document.getElementById('reset-prop-id').value;
    var checked = document.querySelector('#form-reset-property input[name="reset-mode"]:checked');
    var mode = checked ? checked.value : 'payments_and_contract';
    var clearAttCheckbox = document.getElementById('reset-clear-attachments');
    var clearGuarantorsAndAttachments = clearAttCheckbox ? clearAttCheckbox.checked : (mode === 'full_vacant');

    var result = Properties.resetPropertyData(state, propertyId, mode, {
      clearGuarantorsAndAttachments: clearGuarantorsAndAttachments
    });
    if (!result.ok) return;

    persist();
    closeModal('modal-reset-property');
    renderAll();

    var modeLabel = mode === 'full_vacant'
      ? 'Ciclo completo y calendario reiniciados (propiedad marcada como Disponible)'
      : (mode === 'payments_and_contract'
        ? 'Pagos, contrato, aumentos y marcadores del calendario reiniciados'
        : 'Historial de pagos y fechas de pago reiniciados');

    showToast(
      result.property.name + ': ' + modeLabel +
      (result.clearedGuarantorsAndFiles ? ' · Garantes y adjuntos eliminados' : '') +
      (result.removedPaymentsCount > 0 ? ' (' + result.removedPaymentsCount + ' pago(s) eliminados).' : '.'),
      'success'
    );
  }

  function handleQuickPropertyStatusChange(propertyId, newStatus) {
    var prop = Properties.getPropertyById(state, propertyId);
    if (!prop) return;

    Properties.upsertProperty(state, Object.assign({}, prop, { status: newStatus }));
    persist();
    renderAll();

    var meta = Properties.getPropertyStatusMeta(newStatus);
    showToast(prop.name + ': estado actualizado a "' + meta.label + '".', 'success');
  }

  /* ------------------------------------------------------------------------
     Modal de Pago
     ------------------------------------------------------------------------ */

  function populatePaymentPropertySelect(selectedPropId) {
    var select = document.getElementById('pay-property');
    var options = state.properties.map(function (prop) {
      var label = prop.name + (prop.tenantName ? ' — ' + prop.tenantName : ' (Sin inquilino)');
      var selectedAttr = prop.id === selectedPropId ? ' selected' : '';
      return '<option value="' + esc(prop.id) + '"' + selectedAttr + '>' + esc(label) + '</option>';
    });
    select.innerHTML = options.join('');
  }

  function prefillAmountsFromProperty(propertyId, period) {
    var prop = Properties.getPropertyById(state, propertyId);
    if (!prop) return;
    var st = Properties.getPropertyPeriodStatus(prop, state.payments, period);
    var suggestedRent = st.code === 'partial' ? st.remainingRent : prop.monthlyRent;
    document.getElementById('pay-rent').value = suggestedRent;
    document.getElementById('pay-services').value = st.code === 'partial' ? 0 : (prop.defaultServices || 0);
    updatePaymentTotalPreview();
  }

  function updatePaymentTotalPreview() {
    var rent = Math.max(0, Number(document.getElementById('pay-rent').value) || 0);
    var services = Math.max(0, Number(document.getElementById('pay-services').value) || 0);
    var other = Number(document.getElementById('pay-other').value) || 0;
    var total = Math.max(0, rent + services + other);
    var fmt = function (val) {
      return Properties.formatMoney(val, state.settings);
    };

    var parts = ['Alquiler ' + fmt(rent)];
    if (services > 0) parts.push('Servicios ' + fmt(services));
    if (other !== 0) parts.push((other > 0 ? 'Otros ' : 'Descuento ') + fmt(other));

    document.getElementById('pay-breakdown-preview').textContent = parts.join(' · ');
    document.getElementById('pay-total-preview').textContent = fmt(total);
  }

  function openPaymentModal(options) {
    options = options || {};
    var existing = options.paymentId ? Receipts.getPaymentById(state, options.paymentId) : null;

    if (!existing && state.properties.length === 0) {
      showToast('Primero agregá al menos una propiedad para registrar pagos.', 'error');
      openPropertyModal(null);
      return;
    }

    var form = document.getElementById('form-payment');
    form.reset();

    var defaultPropId = existing
      ? existing.propertyId
      : (options.propertyId || (ui.selectedPropertyId !== 'all' ? ui.selectedPropertyId : state.properties[0].id));

    populatePaymentPropertySelect(defaultPropId);

    // Si el pago editado pertenece a una propiedad eliminada, incluir opción temporal
    if (existing && !Properties.getPropertyById(state, existing.propertyId)) {
      var select = document.getElementById('pay-property');
      var opt = document.createElement('option');
      opt.value = existing.propertyId;
      opt.textContent = (existing.propertyNameSnapshot || 'Propiedad eliminada') + ' (archivada)';
      opt.selected = true;
      select.insertBefore(opt, select.firstChild);
    }

    document.getElementById('modal-payment-title').textContent = existing
      ? 'Editar pago (' + existing.receiptNumber + ')'
      : 'Registrar pago mensual';
    document.getElementById('btn-save-payment').textContent = existing
      ? 'Guardar cambios'
      : 'Guardar y ver recibo';

    document.getElementById('pay-id').value = existing ? existing.id : '';
    document.getElementById('pay-period').value = existing ? existing.period : (options.period || ui.selectedPeriod);
    document.getElementById('pay-date').value = existing ? existing.paymentDate : (options.paymentDate || Properties.getTodayISO());

    if (existing) {
      document.getElementById('pay-rent').value = existing.rentAmount;
      document.getElementById('pay-services').value = existing.servicesAmount;
      document.getElementById('pay-services-detail').value = existing.servicesDetail;
      document.getElementById('pay-other').value = existing.otherAmount;
      document.getElementById('pay-other-detail').value = existing.otherDetail;
      document.getElementById('pay-method').value = existing.paymentMethod;
      document.getElementById('pay-reference').value = existing.reference;
      document.getElementById('pay-notes').value = existing.notes;
      updatePaymentTotalPreview();
    } else {
      document.getElementById('pay-other').value = 0;
      prefillAmountsFromProperty(defaultPropId, document.getElementById('pay-period').value);
    }

    openModal('modal-payment');
  }

  function handlePaymentSubmit(e) {
    e.preventDefault();

    var id = document.getElementById('pay-id').value;
    var propertyId = document.getElementById('pay-property').value;
    var period = document.getElementById('pay-period').value;
    var paymentDate = document.getElementById('pay-date').value;

    if (!propertyId || !period || !paymentDate) {
      showToast('Completá la propiedad, el período y la fecha de pago.', 'error');
      return;
    }

    var savedPayment = Receipts.upsertPayment(state, {
      id: id || null,
      propertyId: propertyId,
      period: period,
      paymentDate: paymentDate,
      rentAmount: document.getElementById('pay-rent').value,
      servicesAmount: document.getElementById('pay-services').value,
      servicesDetail: document.getElementById('pay-services-detail').value,
      otherAmount: document.getElementById('pay-other').value,
      otherDetail: document.getElementById('pay-other-detail').value,
      paymentMethod: document.getElementById('pay-method').value,
      reference: document.getElementById('pay-reference').value,
      notes: document.getElementById('pay-notes').value
    });

    persist();
    closeModal('modal-payment');
    renderAll();

    if (id) {
      showToast('Pago actualizado correctamente.', 'success');
    } else {
      showToast('Pago registrado · Recibo ' + savedPayment.receiptNumber + ' generado.', 'success');
      openReceiptModal(savedPayment.id);
    }
  }

  function handleDeletePayment(paymentId) {
    var pay = Receipts.getPaymentById(state, paymentId);
    if (!pay) return;
    var fmt = function (val) { return Properties.formatMoney(val, state.settings); };
    var ok = window.confirm(
      '¿Eliminar este pago erróneo y su recibo ' + pay.receiptNumber + '?\n\n' +
      'Propiedad: ' + (pay.propertyNameSnapshot || 'Propiedad') + '\n' +
      'Inquilino: ' + (pay.tenantNameSnapshot || 'Sin inquilino') + '\n' +
      'Período: ' + Properties.formatPeriodLabel(pay.period) + ' · Importe: ' + fmt(pay.totalAmount) + '\n\n' +
      'Se recalcularán inmediatamente los totales cobrados/pendientes del mes, el estado de la propiedad y los marcadores del calendario.'
    );
    if (!ok) return;

    Receipts.deletePayment(state, paymentId);
    if (!persist()) return;

    if (ui.currentReceiptId === paymentId) {
      closeModal('modal-receipt');
      ui.currentReceiptId = null;
    }

    renderAll();
    showToast('Pago ' + pay.receiptNumber + ' eliminado. Totales y calendario actualizados.', 'success');
  }

  /* ------------------------------------------------------------------------
     Modal de Recibo (Vista previa, PDF y WhatsApp)
     ------------------------------------------------------------------------ */

  function openReceiptModal(paymentId) {
    var pay = Receipts.getPaymentById(state, paymentId);
    if (!pay) return;

    ui.currentReceiptId = pay.id;
    document.getElementById('modal-receipt-title').textContent = 'Recibo N° ' + pay.receiptNumber;
    document.getElementById('receipt-preview-container').innerHTML = Receipts.buildReceiptHtml(state, pay);
    document.getElementById('btn-receipt-whatsapp').href = Receipts.buildWhatsAppUrl(state, pay);

    openModal('modal-receipt');
  }

  function copyCurrentReceiptText() {
    var pay = Receipts.getPaymentById(state, ui.currentReceiptId);
    if (!pay) return;
    var text = Receipts.buildWhatsAppMessage(state, pay);

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        showToast('Resumen del recibo copiado al portapapeles.', 'success');
      }).catch(function () {
        fallbackCopyText(text);
      });
    } else {
      fallbackCopyText(text);
    }
  }

  function fallbackCopyText(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast('Resumen del recibo copiado al portapapeles.', 'success');
    } catch (err) {
      showToast('No se pudo copiar automáticamente.', 'error');
    }
    document.body.removeChild(ta);
  }

  /* ------------------------------------------------------------------------
     Modal de Configuración, Respaldo JSON y PIN
     ------------------------------------------------------------------------ */

  function renderPinSettingsUI() {
    var enabled = Boolean(state.settings.pinEnabled && state.settings.pinHash);
    document.getElementById('pin-status-label').textContent = enabled
      ? 'PIN activado (protección local activa)'
      : 'PIN desactivado';
    document.getElementById('pin-status-desc').textContent = enabled
      ? 'Se solicitará el PIN de 4 dígitos al abrir la aplicación o al presionar el ícono de candado.'
      : 'Podés proteger el acceso local en este dispositivo con un código numérico de 4 dígitos.';
    document.getElementById('btn-disable-pin').classList.toggle('hidden', !enabled);
    document.getElementById('btn-save-pin').textContent = enabled ? 'Cambiar PIN' : 'Activar PIN';
    document.getElementById('pin-new-input').value = '';
    document.getElementById('pin-confirm-input').value = '';
  }

  function openSettingsModal() {
    document.getElementById('set-landlord-name').value = state.settings.landlordName || '';
    document.getElementById('set-landlord-id').value = state.settings.landlordId || '';
    document.getElementById('set-landlord-phone').value = state.settings.landlordPhone || '';
    document.getElementById('set-currency').value = state.settings.currencySymbol || '$';
    document.getElementById('set-receipt-prefix').value = state.settings.receiptPrefix || 'REC';
    document.getElementById('set-next-receipt').value = state.settings.nextReceiptNumber || 1;

    var demo = isDemoMode();
    document.getElementById('settings-demo-notice').classList.toggle('hidden', !demo);
    document.getElementById('settings-auth-section').classList.toggle('hidden', demo);
    document.getElementById('settings-pin-section').classList.toggle('hidden', demo);
    document.getElementById('btn-export-json').classList.toggle('hidden', demo);
    document.getElementById('label-import-json').classList.toggle('hidden', demo);
    document.getElementById('btn-reset-all').classList.toggle('hidden', demo);

    if (!demo) {
      var auth = state.settings.auth || {};
      document.getElementById('auth-status-label').textContent =
        'Cuenta activa: ' + (auth.username || ui.authUser || 'Viktor033') + ' (Administrador)';
      document.getElementById('auth-edit-username').value = auth.username || ui.authUser || 'Viktor033';
      document.getElementById('auth-edit-current-pass').value = '';
      document.getElementById('auth-edit-new-pass').value = '';
      document.getElementById('auth-edit-confirm-pass').value = '';
    }

    renderPinSettingsUI();
    openModal('modal-settings');
  }

  function handleSettingsSubmit(e) {
    e.preventDefault();
    var prefix = document.getElementById('set-receipt-prefix').value.trim().toUpperCase() || 'REC';
    var nextNum = Math.max(1, Math.round(Number(document.getElementById('set-next-receipt').value) || 1));

    state.settings.landlordName = document.getElementById('set-landlord-name').value.trim();
    state.settings.landlordId = document.getElementById('set-landlord-id').value.trim();
    state.settings.landlordPhone = document.getElementById('set-landlord-phone').value.trim();
    state.settings.currencySymbol = document.getElementById('set-currency').value || '$';
    state.settings.receiptPrefix = prefix;
    state.settings.nextReceiptNumber = nextNum;

    persist();
    renderAll();
    showToast('Preferencias guardadas.', 'success');
  }

  function handlePinSubmit(e) {
    e.preventDefault();
    if (isDemoMode()) {
      showToast('El bloqueo por PIN solo está disponible en modo Administrador.', 'error');
      return;
    }
    var pin1 = document.getElementById('pin-new-input').value.trim();
    var pin2 = document.getElementById('pin-confirm-input').value.trim();

    if (!/^\d{4}$/.test(pin1)) {
      showToast('El PIN debe tener exactamente 4 dígitos numéricos.', 'error');
      return;
    }
    if (pin1 !== pin2) {
      showToast('Los PIN ingresados no coinciden.', 'error');
      return;
    }

    state.settings.pinEnabled = true;
    state.settings.pinHash = Storage.hashPin(pin1);
    persist();
    renderPinSettingsUI();
    renderHeaderMeta();
    showToast('PIN de 4 dígitos guardado y activado.', 'success');
  }

  function handleDisablePin() {
    if (isDemoMode()) return;
    var ok = window.confirm('¿Desactivar el bloqueo con PIN en este dispositivo?');
    if (!ok) return;
    state.settings.pinEnabled = false;
    state.settings.pinHash = '';
    persist();
    renderPinSettingsUI();
    renderHeaderMeta();
    showToast('Bloqueo por PIN desactivado.', 'success');
  }

  function handleImportFile(e) {
    var file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (isDemoMode()) {
      showToast('La importación de respaldos está restringida al modo Administrador.', 'error');
      return;
    }

    var reader = new FileReader();
    reader.onload = function () {
      var parsed = Storage.parseBackupText(String(reader.result || ''));
      if (!parsed.ok) {
        showToast(parsed.error, 'error');
        return;
      }

      var countProps = parsed.state.properties.length;
      var countTenants = (parsed.state.tenants || []).length;
      var countPays = parsed.state.payments.length;
      var ok = window.confirm(
        'Se importará un respaldo con ' + countProps + ' propiedades, ' + countTenants + ' inquilinos y ' + countPays + ' pagos.\n\nEsto reemplazará los datos actuales. ¿Deseás continuar?'
      );
      if (!ok) return;

      var currentAuth = state.settings.auth;
      state = parsed.state;
      if (!state.settings.auth || !state.settings.auth.passwordHash) {
        state.settings.auth = currentAuth;
      }
      persist();
      ui.selectedPropertyId = 'all';
      ui.selectedStatus = 'all';
      ui.navHistory = [];
      closeModal('modal-settings');
      renderAll();
      showToast('Respaldo importado correctamente.', 'success');
    };
    reader.onerror = function () {
      showToast('Error al leer el archivo seleccionado.', 'error');
    };
    reader.readAsText(file);
  }

  function handleLoadDemoData() {
    if (isDemoMode()) {
      handleResetDemoWorkspace();
      closeModal('modal-settings');
      return;
    }

    if (state.properties.length > 0 || state.payments.length > 0) {
      var ok = window.confirm(
        'Esto reemplazará tus datos actuales por 3 propiedades y pagos de ejemplo. ¿Continuar?'
      );
      if (!ok) return;
    }

    var pinEnabled = state.settings.pinEnabled;
    var pinHash = state.settings.pinHash;
    var currentTheme = state.settings.theme;
    var currentAuth = state.settings.auth;

    state = Storage.buildSampleData();
    state.settings.pinEnabled = pinEnabled;
    state.settings.pinHash = pinHash;
    state.settings.theme = currentTheme;
    state.settings.auth = currentAuth;

    persist();
    ui.selectedPeriod = Properties.getCurrentPeriod();
    ui.selectedPropertyId = 'all';
    ui.selectedStatus = 'all';
    closeModal('modal-settings');
    renderAll();
    showToast('Datos de ejemplo cargados.', 'success');
  }

  function handleResetAllData() {
    if (isDemoMode()) {
      showToast('El borrado global está deshabilitado en Modo Prueba.', 'error');
      return;
    }
    var ok1 = window.confirm(
      '¿Seguro que querés borrar TODAS las propiedades, inquilinos, pagos y configuraciones?\n\nTu cuenta de administrador se conservará. Te recomendamos exportar un respaldo JSON antes.'
    );
    if (!ok1) return;

    var preservedAuth = state.settings.auth;
    var preservedTheme = state.settings.theme;
    state = Storage.getDefaultState();
    state.settings.auth = preservedAuth;
    state.settings.theme = preservedTheme;
    persist();
    ui.selectedPeriod = Properties.getCurrentPeriod();
    ui.selectedPropertyId = 'all';
    ui.selectedStatus = 'all';
    ui.navHistory = [];
    closeModal('modal-settings');
    renderAll();
    showToast('Todos los datos fueron restablecidos.', 'success');
  }

  /* ------------------------------------------------------------------------
     Registro de Eventos
     ------------------------------------------------------------------------ */

  function bindEvents() {
    // Botones principales de barra superior
    document.getElementById('btn-new-property').addEventListener('click', function () {
      openPropertyModal(null);
    });
    document.getElementById('btn-new-payment').addEventListener('click', function () {
      openPaymentModal({});
    });
    document.getElementById('btn-receipt-new-payment').addEventListener('click', function () {
      openPaymentModal({});
    });
    document.getElementById('btn-toggle-theme').addEventListener('click', toggleTheme);
    document.getElementById('btn-login-theme').addEventListener('click', toggleTheme);
    document.getElementById('btn-logout').addEventListener('click', logoutSession);
    document.getElementById('btn-demo-exit').addEventListener('click', logoutSession);
    document.getElementById('btn-demo-reset').addEventListener('click', handleResetDemoWorkspace);
    document.getElementById('form-login').addEventListener('submit', handleLoginSubmit);
    document.getElementById('btn-enter-demo').addEventListener('click', handleEnterDemoMode);
    document.getElementById('btn-fill-demo').addEventListener('click', function () {
      document.getElementById('login-username').value = Storage.DEMO_USER;
      document.getElementById('login-password').value = Storage.DEMO_PASS;
      document.getElementById('login-error-msg').textContent = '';
      document.querySelector('#form-login .auth-submit-btn').focus();
    });
    document.getElementById('btn-toggle-login-pass').addEventListener('click', function () {
      var passEl = document.getElementById('login-password');
      passEl.type = passEl.type === 'password' ? 'text' : 'password';
    });
    document.getElementById('form-auth-credentials').addEventListener('submit', handleAuthCredentialsSubmit);
    document.getElementById('btn-open-settings').addEventListener('click', openSettingsModal);
    document.getElementById('btn-footer-settings').addEventListener('click', openSettingsModal);
    document.getElementById('btn-lock-now').addEventListener('click', lockApp);
    document.getElementById('btn-quick-export').addEventListener('click', function () {
      if (isDemoMode()) {
        showToast('La exportación de respaldo solo está habilitada en la cuenta Administrador.', 'error');
        return;
      }
      Storage.exportBackup(state);
      showToast('Respaldo JSON descargado.', 'success');
    });

    // Controles de período y filtros
    document.getElementById('filter-period').addEventListener('change', function (e) {
      if (e.target.value) {
        ui.selectedPeriod = e.target.value;
        renderAll();
      }
    });
    document.getElementById('btn-prev-month').addEventListener('click', function () {
      ui.selectedPeriod = Properties.shiftPeriod(ui.selectedPeriod, -1);
      renderAll();
    });
    document.getElementById('btn-next-month').addEventListener('click', function () {
      ui.selectedPeriod = Properties.shiftPeriod(ui.selectedPeriod, 1);
      renderAll();
    });
    document.getElementById('btn-current-month').addEventListener('click', function () {
      ui.selectedPeriod = Properties.getCurrentPeriod();
      ui.selectedCalendarDate = Properties.getTodayISO();
      renderAll();
    });

    // Navegación del calendario mensual
    document.getElementById('btn-cal-prev').addEventListener('click', function () {
      ui.selectedPeriod = Properties.shiftPeriod(ui.selectedPeriod, -1);
      renderAll();
    });
    document.getElementById('btn-cal-next').addEventListener('click', function () {
      ui.selectedPeriod = Properties.shiftPeriod(ui.selectedPeriod, 1);
      renderAll();
    });
    document.getElementById('btn-cal-today').addEventListener('click', function () {
      ui.selectedPeriod = Properties.getCurrentPeriod();
      ui.selectedCalendarDate = Properties.getTodayISO();
      renderAll();
    });

    // Autocompletar fecha de fin de contrato según inicio y duración en meses
    function autoCalcContractEnd() {
      var startVal = document.getElementById('prop-contract-start').value;
      var durVal = Number(document.getElementById('prop-contract-duration').value) || 0;
      if (startVal && durVal > 0) {
        var computed = Properties.computeContractEndDate(startVal, durVal, '');
        if (computed) {
          document.getElementById('prop-contract-end').value = computed;
        }
      }
    }
    document.getElementById('prop-contract-start').addEventListener('change', autoCalcContractEnd);
    document.getElementById('prop-contract-duration').addEventListener('input', autoCalcContractEnd);

    document.getElementById('filter-property').addEventListener('change', function (e) {
      if (e.target.value !== ui.selectedPropertyId) {
        pushNavHistory();
        ui.selectedPropertyId = e.target.value;
        renderAll();
      }
    });
    document.getElementById('filter-status').addEventListener('change', function (e) {
      if (e.target.value !== ui.selectedStatus) {
        pushNavHistory();
        ui.selectedStatus = e.target.value;
        renderPropertiesGrid();
        updateBackButton();
      }
    });

    // Botones Inicio y Volver atrás
    document.getElementById('btn-go-home').addEventListener('click', goHome);
    document.getElementById('btn-scroll-top').addEventListener('click', goHome);
    var brandEl = document.querySelector('.topbar .brand');
    if (brandEl) {
      brandEl.setAttribute('title', 'Ir al inicio (Mis Casas y Contratos)');
      brandEl.addEventListener('click', goHome);
    }
    window.addEventListener('scroll', updateScrollTopButton, { passive: true });
    document.getElementById('btn-go-back').addEventListener('click', goBack);

    // Tabs
    document.querySelectorAll('.tab-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (btn.dataset.tab !== ui.activeTab) {
          pushNavHistory();
          ui.activeTab = btn.dataset.tab;
          renderTabs();
        }
      });
    });

    // Filtros de Historial de Pagos y Recibos
    document.getElementById('payments-search').addEventListener('input', function (e) {
      ui.paymentsSearch = e.target.value;
      renderPaymentsTable();
    });
    document.getElementById('payments-all-periods').addEventListener('change', function (e) {
      ui.paymentsAllPeriods = e.target.checked;
      renderPaymentsTable();
    });
    document.getElementById('receipts-search').addEventListener('input', function (e) {
      ui.receiptsSearch = e.target.value;
      renderReceiptsGrid();
    });
    document.getElementById('tenants-search').addEventListener('input', function (e) {
      ui.tenantsSearch = e.target.value;
      renderTenantsGrid();
    });
    document.getElementById('btn-new-tenant').addEventListener('click', function () {
      openTenantModal(null);
    });

    // Cambio rápido de estado de propiedad directamente desde la tarjeta
    document.addEventListener('change', function (e) {
      var statusSelect = e.target.closest('[data-action="quick-property-status"]');
      if (!statusSelect) return;
      handleQuickPropertyStatusChange(statusSelect.getAttribute('data-id'), statusSelect.value);
    });

    // Delegación de acciones en tarjetas, tabla de pagos y grilla de recibos
    document.addEventListener('click', function (e) {
      var closeTarget = e.target.closest('[data-close-modal]');
      if (closeTarget) {
        closeModal(closeTarget.getAttribute('data-close-modal'));
        return;
      }

      var actionBtn = e.target.closest('[data-action]');
      if (!actionBtn) return;

      var action = actionBtn.getAttribute('data-action');
      var id = actionBtn.getAttribute('data-id');
      var paymentId = actionBtn.getAttribute('data-payment-id');

      if (action === 'open-new-property') {
        openPropertyModal(null);
      } else if (action === 'open-new-tenant') {
        openTenantModal(null);
      } else if (action === 'view-tenant-details') {
        openTenantDetailsModal(id);
      } else if (action === 'edit-tenant') {
        openTenantModal(id);
      } else if (action === 'delete-tenant') {
        handleDeleteTenant(id);
      } else if (action === 'load-demo-data') {
        handleLoadDemoData();
      } else if (action === 'reset-filters') {
        ui.selectedPropertyId = 'all';
        ui.selectedStatus = 'all';
        renderAll();
      } else if (action === 'edit-property') {
        openPropertyModal(id);
      } else if (action === 'view-property-details') {
        openPropertyDetailsModal(id);
      } else if (action === 'reset-property') {
        openResetPropertyModal(id);
      } else if (action === 'delete-property') {
        handleDeleteProperty(id);
      } else if (action === 'preview-attachment') {
        openAttachmentPreview(actionBtn.getAttribute('data-scope'), actionBtn.getAttribute('data-att-id'));
      } else if (action === 'remove-draft-attachment') {
        var scope = actionBtn.getAttribute('data-scope');
        var attId = actionBtn.getAttribute('data-att-id');
        if (scope === 'draft-contract') {
          ui.draftContractAttachments = ui.draftContractAttachments.filter(function (a) { return a.id !== attId; });
        } else if (scope === 'draft-g1') {
          ui.draftG1Attachments = ui.draftG1Attachments.filter(function (a) { return a.id !== attId; });
        } else if (scope === 'draft-g2') {
          ui.draftG2Attachments = ui.draftG2Attachments.filter(function (a) { return a.id !== attId; });
        } else if (scope === 'draft-tenant') {
          ui.draftTenantAttachments = ui.draftTenantAttachments.filter(function (a) { return a.id !== attId; });
        }
        renderDraftAttachmentLists();
      } else if (action === 'pay-property') {
        openPaymentModal({ propertyId: id, period: ui.selectedPeriod });
      } else if (action === 'property-history') {
        pushNavHistory();
        ui.selectedPropertyId = id;
        ui.paymentsAllPeriods = true;
        ui.activeTab = 'payments';
        renderAll();
      } else if (action === 'view-receipt') {
        openReceiptModal(paymentId);
      } else if (action === 'print-receipt-direct') {
        var pay = Receipts.getPaymentById(state, paymentId);
        if (pay) Receipts.printReceipt(state, pay);
      } else if (action === 'edit-payment') {
        openPaymentModal({ paymentId: paymentId });
      } else if (action === 'delete-payment') {
        handleDeletePayment(paymentId);
      } else if (action === 'select-calendar-day') {
        var selDate = actionBtn.getAttribute('data-date');
        if (selDate) {
          ui.selectedCalendarDate = selDate;
          if (selDate.slice(0, 7) !== ui.selectedPeriod) {
            ui.selectedPeriod = selDate.slice(0, 7);
            renderAll();
          } else {
            renderCalendar();
          }
          if (window.innerWidth <= 680) {
            var dayPanel = document.getElementById('calendar-day-panel');
            if (dayPanel && dayPanel.scrollIntoView) {
              dayPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
          }
        }
      } else if (action === 'jump-calendar-date') {
        var jumpDate = actionBtn.getAttribute('data-date');
        if (jumpDate) {
          pushNavHistory();
          ui.selectedPeriod = jumpDate.slice(0, 7);
          ui.selectedCalendarDate = jumpDate;
          ui.activeTab = 'calendar';
          renderAll();
        }
      } else if (action === 'pay-property-date') {
        openPaymentModal({
          propertyId: id,
          period: actionBtn.getAttribute('data-period') || ui.selectedPeriod,
          paymentDate: Properties.getTodayISO()
        });
      } else if (action === 'new-payment-on-date') {
        var payDate = actionBtn.getAttribute('data-date') || Properties.getTodayISO();
        openPaymentModal({
          period: payDate.slice(0, 7),
          paymentDate: payDate
        });
      } else if (action === 'apply-increase') {
        handleApplyIncrease(id, actionBtn.getAttribute('data-date'));
      }
    });

    // Formularios
    document.getElementById('form-property').addEventListener('submit', handlePropertySubmit);
    document.getElementById('form-tenant').addEventListener('submit', handleTenantSubmit);
    document.getElementById('form-reset-property').addEventListener('submit', handleResetPropertySubmit);
    document.getElementById('form-payment').addEventListener('submit', handlePaymentSubmit);
    document.getElementById('form-settings').addEventListener('submit', handleSettingsSubmit);
    document.getElementById('form-pin').addEventListener('submit', handlePinSubmit);

    // Selector de inquilino registrado dentro del formulario de propiedad
    document.getElementById('prop-tenant-ref').addEventListener('change', function (e) {
      var tenId = e.target.value;
      if (!tenId) return;
      var ten = Properties.getTenantById(state, tenId);
      if (!ten) return;
      document.getElementById('prop-tenant-name').value = ten.name;
      document.getElementById('prop-tenant-phone').value = ten.phone;
      document.getElementById('prop-tenant-id').value = ten.idNumber;
      document.getElementById('prop-tenant-email').value = ten.email;
    });

    document.getElementById('btn-prop-quick-new-tenant').addEventListener('click', function () {
      openTenantModal(null, { returnToPropertyModal: true });
    });

    document.getElementById('input-tenant-files').addEventListener('change', function (e) {
      handleDraftFileUpload(e.target.files, 'tenant');
      e.target.value = '';
    });

    // Botones del modal de Ficha de Inquilino
    document.getElementById('btn-tenant-details-edit').addEventListener('click', function () {
      var tenId = ui.detailsTenantId;
      closeModal('modal-tenant-details');
      if (tenId) openTenantModal(tenId);
    });
    document.getElementById('btn-tenant-details-delete').addEventListener('click', function () {
      if (ui.detailsTenantId) handleDeleteTenant(ui.detailsTenantId);
    });

    // Sincronizar checkbox de adjuntos al cambiar modo de reseteo
    document.querySelectorAll('#form-reset-property input[name="reset-mode"]').forEach(function (radio) {
      radio.addEventListener('change', function () {
        var cb = document.getElementById('reset-clear-attachments');
        if (cb) {
          cb.checked = radio.value !== 'payments';
        }
      });
    });

    // Garante 2 toggle y carga de archivos adjuntos (contrato, garante 1, garante 2)
    document.getElementById('btn-toggle-guarantor-2').addEventListener('click', function () {
      if (ui.draftHasGuarantor2) {
        var hasG2Data = Boolean(
          document.getElementById('prop-g2-name').value.trim() ||
          document.getElementById('prop-g2-id').value.trim() ||
          document.getElementById('prop-g2-phone').value.trim() ||
          ui.draftG2Attachments.length > 0
        );
        if (hasG2Data && !window.confirm('¿Quitar los datos y archivos del Garante 2?')) {
          return;
        }
        document.getElementById('prop-g2-name').value = '';
        document.getElementById('prop-g2-id').value = '';
        document.getElementById('prop-g2-phone').value = '';
        document.getElementById('prop-g2-address').value = '';
        document.getElementById('prop-g2-notes').value = '';
        ui.draftG2Attachments = [];
        ui.draftHasGuarantor2 = false;
      } else {
        ui.draftHasGuarantor2 = true;
      }
      renderGuarantor2Toggle();
      renderDraftAttachmentLists();
    });

    document.getElementById('input-contract-files').addEventListener('change', function (e) {
      handleDraftFileUpload(e.target.files, 'contract');
      e.target.value = '';
    });
    document.getElementById('input-g1-files').addEventListener('change', function (e) {
      handleDraftFileUpload(e.target.files, 'g1');
      e.target.value = '';
    });
    document.getElementById('input-g2-files').addEventListener('change', function (e) {
      handleDraftFileUpload(e.target.files, 'g2');
      e.target.value = '';
    });

    // Botones del modal de Ficha de Propiedad
    document.getElementById('btn-details-edit').addEventListener('click', function () {
      var propId = ui.detailsPropertyId;
      closeModal('modal-property-details');
      if (propId) openPropertyModal(propId);
    });
    document.getElementById('btn-details-pay').addEventListener('click', function () {
      var propId = ui.detailsPropertyId;
      closeModal('modal-property-details');
      if (propId) openPaymentModal({ propertyId: propId, period: ui.selectedPeriod });
    });

    // Recálculo dinámico del total en modal de pago
    ['pay-rent', 'pay-services', 'pay-other'].forEach(function (fieldId) {
      document.getElementById(fieldId).addEventListener('input', updatePaymentTotalPreview);
    });

    document.getElementById('pay-property').addEventListener('change', function (e) {
      if (!document.getElementById('pay-id').value) {
        prefillAmountsFromProperty(e.target.value, document.getElementById('pay-period').value);
      }
    });

    document.getElementById('pay-period').addEventListener('change', function (e) {
      if (!document.getElementById('pay-id').value) {
        prefillAmountsFromProperty(document.getElementById('pay-property').value, e.target.value);
      }
    });

    // Acciones del modal de recibo
    document.getElementById('btn-receipt-print').addEventListener('click', function () {
      var pay = Receipts.getPaymentById(state, ui.currentReceiptId);
      if (pay) Receipts.printReceipt(state, pay);
    });
    document.getElementById('btn-receipt-copy').addEventListener('click', copyCurrentReceiptText);
    document.getElementById('btn-receipt-delete').addEventListener('click', function () {
      if (ui.currentReceiptId) handleDeletePayment(ui.currentReceiptId);
    });

    // Acciones de respaldo y PIN en configuración
    document.getElementById('btn-disable-pin').addEventListener('click', handleDisablePin);
    document.getElementById('btn-export-json').addEventListener('click', function () {
      if (isDemoMode()) {
        showToast('La exportación de respaldo solo está habilitada en la cuenta Administrador.', 'error');
        return;
      }
      Storage.exportBackup(state);
      showToast('Respaldo JSON exportado.', 'success');
    });
    document.getElementById('input-import-json').addEventListener('change', handleImportFile);
    document.getElementById('btn-load-demo').addEventListener('click', handleLoadDemoData);
    document.getElementById('btn-reset-all').addEventListener('click', handleResetAllData);

    // Teclado en pantalla del PIN
    document.getElementById('pin-keypad').addEventListener('click', function (e) {
      var keyBtn = e.target.closest('.pin-key');
      if (!keyBtn) return;
      handlePinKey(keyBtn.getAttribute('data-key'));
    });

    // Teclado físico (PIN y cerrar modales con Escape)
    document.addEventListener('keydown', function (e) {
      if (!ui.authMode) return;
      if (ui.isLocked) {
        if (/^\d$/.test(e.key)) {
          handlePinKey(e.key);
        } else if (e.key === 'Backspace') {
          handlePinKey('backspace');
        } else if (e.key === 'Escape') {
          handlePinKey('clear');
        }
        return;
      }

      if (e.key === 'Escape') {
        var openModals = document.querySelectorAll('.modal:not(.hidden)');
        if (openModals.length > 0) {
          closeModal(openModals[openModals.length - 1].id);
        }
      } else if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        goBack();
      }
    });
  }

  /* ------------------------------------------------------------------------
     Inicialización
     ------------------------------------------------------------------------ */

  function init() {
    bindEvents();

    var initialTheme = 'light';
    try {
      if (global.localStorage.getItem('alquiler_control_theme') === 'dark') {
        initialTheme = 'dark';
      }
    } catch (e) {}
    applyTheme(initialTheme);

    var adminState = Storage.loadState('admin');
    Storage.ensureAdminAuthInitialized(adminState).then(function (auth) {
      var activeSession = Storage.getActiveAuthSession(auth);
      if (activeSession && activeSession.mode) {
        enterSession(activeSession.mode, activeSession.username);
      } else {
        showLoginScreen();
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
