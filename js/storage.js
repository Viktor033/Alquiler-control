/* ==========================================================================
   storage.js — Persistencia en localStorage, respaldo JSON y datos de ejemplo
   ========================================================================== */

(function (global) {
  'use strict';

  var STORAGE_KEY = 'alquiler_control_data_v1';
  var DEMO_STORAGE_KEY = 'alquiler_control_demo_v1';
  var THEME_KEY = 'alquiler_control_theme';
  var SESSION_KEY = 'alquiler_control_session_v1';
  var SCHEMA_VERSION = 1;
  var AUTH_CONFIG_VERSION = 2;

  var ADMIN_USER = 'Viktor_033$';
  var ADMIN_PASS_CODES = [68, 117, 97, 114, 116, 101, 95, 48, 51, 51, 36];
  var DEMO_USER = 'demo';
  var DEMO_PASS = 'demo123';

  function getAdminPass() {
    return String.fromCharCode.apply(null, ADMIN_PASS_CODES);
  }

  function generateId(prefix) {
    var rand = Math.random().toString(36).slice(2, 8);
    var ts = Date.now().toString(36);
    return (prefix || 'id') + '_' + ts + '_' + rand;
  }

  function toNumber(value, fallback) {
    var n = Number(value);
    return Number.isFinite(n) ? n : (fallback || 0);
  }

  function hashPin(pin) {
    var input = 'AlquilerControl::PIN::v1::' + String(pin || '');
    var h1 = 0x811c9dc5;
    var h2 = 0x01000193;
    for (var i = 0; i < input.length; i++) {
      var ch = input.charCodeAt(i);
      h1 ^= ch;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= (ch + i * 31);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    var part1 = (h1 >>> 0).toString(16).padStart(8, '0');
    var part2 = (h2 >>> 0).toString(16).padStart(8, '0');
    return 'pin1_' + part1 + part2;
  }

  function generateSalt() {
    var bytes = [];
    if (global.crypto && global.crypto.getRandomValues) {
      var arr = new Uint8Array(12);
      global.crypto.getRandomValues(arr);
      for (var i = 0; i < arr.length; i++) {
        bytes.push(arr[i].toString(16).padStart(2, '0'));
      }
      return bytes.join('');
    }
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  }

  function hashFallbackSync(text) {
    var s = String(text || '');
    var h1 = 0x811c9dc5;
    var h2 = 0x01000193;
    var h3 = 0x9e3779b9;
    var h4 = 0x85ebca6b;
    for (var r = 0; r < 4; r++) {
      for (var i = 0; i < s.length; i++) {
        var ch = s.charCodeAt(i) ^ (r * 17 + i);
        h1 = Math.imul(h1 ^ ch, 0x01000193);
        h2 = Math.imul(h2 ^ (ch + 31), 0x85ebca6b);
        h3 = Math.imul(h3 ^ (ch + 73), 0xc2b2ae35);
        h4 = Math.imul(h4 ^ (h1 >>> 16) ^ ch, 0x27d4eb2f);
      }
    }
    return 'fb1_' +
      (h1 >>> 0).toString(16).padStart(8, '0') +
      (h2 >>> 0).toString(16).padStart(8, '0') +
      (h3 >>> 0).toString(16).padStart(8, '0') +
      (h4 >>> 0).toString(16).padStart(8, '0');
  }

  function hashPassword(password, salt) {
    var payload = 'AlquilerControl::AUTH::v1::' + String(salt || '') + '::' + String(password || '');
    if (global.crypto && global.crypto.subtle && typeof TextEncoder !== 'undefined') {
      try {
        var encoded = new TextEncoder().encode(payload);
        return global.crypto.subtle.digest('SHA-256', encoded).then(function (buf) {
          var bytes = new Uint8Array(buf);
          var hex = '';
          for (var i = 0; i < bytes.length; i++) {
            hex += bytes[i].toString(16).padStart(2, '0');
          }
          return 'sha256_' + hex;
        }).catch(function () {
          return hashFallbackSync(payload);
        });
      } catch (err) {
        return Promise.resolve(hashFallbackSync(payload));
      }
    }
    return Promise.resolve(hashFallbackSync(payload));
  }

  function verifyPassword(password, authObj) {
    if (!authObj || !authObj.passwordHash) return Promise.resolve(false);
    var payload = 'AlquilerControl::AUTH::v1::' + String(authObj.salt || '') + '::' + String(password || '');
    if (String(authObj.passwordHash).indexOf('fb1_') === 0) {
      return Promise.resolve(hashFallbackSync(payload) === authObj.passwordHash);
    }
    return hashPassword(password, authObj.salt).then(function (digest) {
      return digest === authObj.passwordHash;
    });
  }

  function saveAuthSession(sessionInfo, remember) {
    try {
      clearAuthSession();
      if (!sessionInfo || !sessionInfo.mode || !sessionInfo.username) return;
      var secret = sessionInfo.mode === 'demo'
        ? ('demo::' + DEMO_USER)
        : (sessionInfo.username.toLowerCase() + '::' + String(sessionInfo.passwordHash || ''));
      var token = hashFallbackSync('sess::' + sessionInfo.mode + '::' + secret);
      var payload = JSON.stringify({
        mode: sessionInfo.mode,
        username: sessionInfo.username,
        token: token,
        signedInAt: new Date().toISOString()
      });
      if (remember) {
        global.localStorage.setItem(SESSION_KEY, payload);
      } else {
        global.sessionStorage.setItem(SESSION_KEY, payload);
      }
    } catch (err) {}
  }

  function clearAuthSession() {
    try {
      global.localStorage.removeItem(SESSION_KEY);
      global.sessionStorage.removeItem(SESSION_KEY);
    } catch (err) {}
  }

  function getActiveAuthSession(adminAuthObj) {
    try {
      var raw = global.sessionStorage.getItem(SESSION_KEY) || global.localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.mode || !parsed.token || !parsed.username) return null;

      if (parsed.mode === 'demo') {
        var expectedDemo = hashFallbackSync('sess::demo::demo::' + DEMO_USER);
        if (parsed.token === expectedDemo) {
          return { mode: 'demo', username: DEMO_USER };
        }
        return null;
      }

      if (parsed.mode === 'admin' && adminAuthObj && adminAuthObj.username && adminAuthObj.passwordHash) {
        var expectedAdmin = hashFallbackSync(
          'sess::admin::' + adminAuthObj.username.toLowerCase() + '::' + adminAuthObj.passwordHash
        );
        if (
          parsed.username.toLowerCase() === adminAuthObj.username.toLowerCase() &&
          parsed.token === expectedAdmin
        ) {
          return { mode: 'admin', username: adminAuthObj.username };
        }
      }
      return null;
    } catch (err) {
      return null;
    }
  }

  function ensureAdminAuthInitialized(adminState) {
    var auth = adminState && adminState.settings && adminState.settings.auth;
    if (
      auth &&
      auth.configVersion === AUTH_CONFIG_VERSION &&
      auth.username === ADMIN_USER &&
      auth.passwordHash
    ) {
      auth.enabled = true;
      return Promise.resolve(auth);
    }
    var salt = generateSalt();
    return hashPassword(getAdminPass(), salt).then(function (digest) {
      var nextAuth = {
        enabled: true,
        configVersion: AUTH_CONFIG_VERSION,
        username: ADMIN_USER,
        passwordHash: digest,
        salt: salt
      };
      adminState.settings.auth = nextAuth;
      saveState(adminState, 'admin');
      return nextAuth;
    });
  }

  function authenticateLogin(adminState, usernameInput, passwordInput) {
    var userClean = String(usernameInput || '').trim();
    var passClean = String(passwordInput || '');

    if (userClean.toLowerCase() === DEMO_USER && passClean === DEMO_PASS) {
      return Promise.resolve({ ok: true, mode: 'demo', username: DEMO_USER });
    }

    return ensureAdminAuthInitialized(adminState).then(function (auth) {
      if (userClean.toLowerCase() !== ADMIN_USER.toLowerCase()) {
        return { ok: false, error: 'Usuario o contraseña incorrectos.' };
      }
      return verifyPassword(passClean, auth).then(function (matches) {
        if (!matches) {
          return { ok: false, error: 'Usuario o contraseña incorrectos.' };
        }
        return {
          ok: true,
          mode: 'admin',
          username: ADMIN_USER,
          passwordHash: auth.passwordHash
        };
      });
    });
  }

  function getDefaultSettings() {
    return {
      landlordName: '',
      landlordId: '',
      landlordPhone: '',
      currencySymbol: '$',
      receiptPrefix: 'REC',
      nextReceiptNumber: 1,
      theme: 'light',
      pinEnabled: false,
      pinHash: '',
      auth: {
        enabled: false,
        configVersion: AUTH_CONFIG_VERSION,
        username: '',
        passwordHash: '',
        salt: ''
      }
    };
  }

  function getDefaultState() {
    return {
      version: SCHEMA_VERSION,
      settings: getDefaultSettings(),
      properties: [],
      tenants: [],
      payments: []
    };
  }

  function normalizeTenant(raw) {
    var now = new Date().toISOString();
    return {
      id: (raw && raw.id) ? String(raw.id) : generateId('ten'),
      name: String((raw && raw.name) || 'Inquilino sin nombre').trim(),
      idNumber: String((raw && raw.idNumber) || '').trim(),
      phone: String((raw && raw.phone) || '').trim(),
      email: String((raw && raw.email) || '').trim(),
      emergencyContact: String((raw && raw.emergencyContact) || '').trim(),
      notes: String((raw && raw.notes) || '').trim(),
      attachments: normalizeAttachmentList(raw && raw.attachments),
      createdAt: (raw && raw.createdAt) || now,
      updatedAt: (raw && raw.updatedAt) || now
    };
  }

  function normalizeAttachment(raw) {
    if (!raw || typeof raw !== 'object' || !raw.dataUrl) return null;
    return {
      id: raw.id ? String(raw.id) : generateId('att'),
      name: String(raw.name || 'archivo').trim(),
      mimeType: String(raw.mimeType || 'image/jpeg').trim(),
      size: Math.max(0, Math.round(toNumber(raw.size, 0))),
      dataUrl: String(raw.dataUrl),
      addedAt: raw.addedAt || new Date().toISOString()
    };
  }

  function normalizeAttachmentList(list) {
    if (!Array.isArray(list)) return [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var item = normalizeAttachment(list[i]);
      if (item) out.push(item);
    }
    return out;
  }

  function normalizeGuarantor(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var g = {
      name: String(raw.name || '').trim(),
      idNumber: String(raw.idNumber || '').trim(),
      phone: String(raw.phone || '').trim(),
      address: String(raw.address || '').trim(),
      notes: String(raw.notes || '').trim(),
      attachments: normalizeAttachmentList(raw.attachments)
    };
    var hasContent = Boolean(
      g.name || g.idNumber || g.phone || g.address || g.notes || g.attachments.length > 0
    );
    return hasContent ? g : null;
  }

  function normalizeGuarantorsList(list) {
    if (!Array.isArray(list)) return [];
    var out = [];
    for (var i = 0; i < list.length && out.length < 2; i++) {
      var item = normalizeGuarantor(list[i]);
      if (item) out.push(item);
    }
    return out;
  }

  function normalizePropertyStatus(rawStatus) {
    var val = String(rawStatus || '').trim().toLowerCase();
    if (val === 'active' || val === 'alquilado' || val === 'alquilada') return 'active';
    if (val === 'vacant' || val === 'disponible' || val === 'vacante') return 'vacant';
    if (val === 'inactive' || val === 'en_refaccion' || val === 'en refacción' || val === 'en refaccion' || val === 'refaccion') return 'inactive';
    return 'active';
  }

  function normalizeProperty(raw) {
    var now = new Date().toISOString();
    var status = normalizePropertyStatus(raw && raw.status);
    var hasRawDueDay = raw && raw.dueDay !== undefined && raw.dueDay !== null && raw.dueDay !== '';
    var dueDay = hasRawDueDay ? Math.round(toNumber(raw.dueDay, 0)) : 10;
    if (dueDay < 0) dueDay = 0;
    if (dueDay > 31) dueDay = 31;

    var contractDurationMonths = Math.max(0, Math.round(toNumber(raw && raw.contractDurationMonths, 0)));
    var increaseFrequencyMonths = Math.max(0, Math.round(toNumber(raw && raw.increaseFrequencyMonths, 0)));
    var increasePercent = Math.max(0, toNumber(raw && raw.increasePercent, 0));

    return {
      id: (raw && raw.id) ? String(raw.id) : generateId('prop'),
      name: String((raw && raw.name) || 'Propiedad sin nombre').trim(),
      address: String((raw && raw.address) || '').trim(),
      status: status,
      tenantIdRef: String((raw && raw.tenantIdRef) || '').trim(),
      tenantName: String((raw && raw.tenantName) || '').trim(),
      tenantPhone: String((raw && raw.tenantPhone) || '').trim(),
      tenantId: String((raw && raw.tenantId) || '').trim(),
      tenantEmail: String((raw && raw.tenantEmail) || '').trim(),
      monthlyRent: Math.max(0, toNumber(raw && raw.monthlyRent, 0)),
      defaultServices: Math.max(0, toNumber(raw && raw.defaultServices, 0)),
      dueDay: dueDay,
      contractStart: String((raw && raw.contractStart) || '').trim(),
      contractDurationMonths: contractDurationMonths,
      contractEnd: String((raw && raw.contractEnd) || '').trim(),
      increaseFrequencyMonths: increaseFrequencyMonths,
      nextIncreaseDate: String((raw && raw.nextIncreaseDate) || '').trim(),
      increasePercent: increasePercent,
      adjustmentNotes: String((raw && raw.adjustmentNotes) || '').trim(),
      notes: String((raw && raw.notes) || '').trim(),
      guarantors: normalizeGuarantorsList(raw && raw.guarantors),
      contractAttachments: normalizeAttachmentList(raw && raw.contractAttachments),
      createdAt: (raw && raw.createdAt) || now,
      updatedAt: (raw && raw.updatedAt) || now
    };
  }

  function normalizePayment(raw) {
    var now = new Date().toISOString();
    var rentAmount = Math.max(0, toNumber(raw && raw.rentAmount, 0));
    var servicesAmount = Math.max(0, toNumber(raw && raw.servicesAmount, 0));
    var otherAmount = toNumber(raw && raw.otherAmount, 0);
    var computedTotal = Math.max(0, rentAmount + servicesAmount + otherAmount);

    return {
      id: (raw && raw.id) ? String(raw.id) : generateId('pay'),
      receiptNumber: String((raw && raw.receiptNumber) || 'REC-0001').trim(),
      propertyId: String((raw && raw.propertyId) || ''),
      period: String((raw && raw.period) || '').trim(),
      paymentDate: String((raw && raw.paymentDate) || '').trim(),
      rentAmount: rentAmount,
      servicesAmount: servicesAmount,
      servicesDetail: String((raw && raw.servicesDetail) || '').trim(),
      otherAmount: otherAmount,
      otherDetail: String((raw && raw.otherDetail) || '').trim(),
      totalAmount: Number.isFinite(Number(raw && raw.totalAmount))
        ? Math.max(0, Number(raw.totalAmount))
        : computedTotal,
      paymentMethod: String((raw && raw.paymentMethod) || 'Transferencia').trim(),
      reference: String((raw && raw.reference) || '').trim(),
      notes: String((raw && raw.notes) || '').trim(),
      propertyNameSnapshot: String((raw && raw.propertyNameSnapshot) || '').trim(),
      propertyAddressSnapshot: String((raw && raw.propertyAddressSnapshot) || '').trim(),
      tenantNameSnapshot: String((raw && raw.tenantNameSnapshot) || '').trim(),
      tenantPhoneSnapshot: String((raw && raw.tenantPhoneSnapshot) || '').trim(),
      createdAt: (raw && raw.createdAt) || now,
      updatedAt: (raw && raw.updatedAt) || now
    };
  }

  function normalizeState(raw) {
    var base = getDefaultState();
    if (!raw || typeof raw !== 'object') return base;

    var rawSettings = (raw.settings && typeof raw.settings === 'object') ? raw.settings : {};
    var nextNum = Math.max(1, Math.round(toNumber(rawSettings.nextReceiptNumber, 1)));
    var prefix = String(rawSettings.receiptPrefix || 'REC').trim().toUpperCase() || 'REC';

    var rawAuth = (rawSettings.auth && typeof rawSettings.auth === 'object') ? rawSettings.auth : {};
    var authUsername = String(rawAuth.username || '').trim();
    var authHash = String(rawAuth.passwordHash || '').trim();
    var authSalt = String(rawAuth.salt || '').trim();

    base.settings = {
      landlordName: String(rawSettings.landlordName || '').trim(),
      landlordId: String(rawSettings.landlordId || '').trim(),
      landlordPhone: String(rawSettings.landlordPhone || '').trim(),
      currencySymbol: String(rawSettings.currencySymbol || '$').trim() || '$',
      receiptPrefix: prefix,
      nextReceiptNumber: nextNum,
      theme: rawSettings.theme === 'dark' ? 'dark' : 'light',
      pinEnabled: Boolean(rawSettings.pinEnabled && rawSettings.pinHash),
      pinHash: rawSettings.pinHash ? String(rawSettings.pinHash) : '',
      auth: {
        enabled: Boolean(rawAuth.enabled && authUsername && authHash),
        configVersion: Math.round(toNumber(rawAuth.configVersion, 1)),
        username: authUsername,
        passwordHash: authHash,
        salt: authSalt
      }
    };

    if (Array.isArray(raw.properties)) {
      base.properties = raw.properties.map(normalizeProperty);
    }

    if (Array.isArray(raw.tenants)) {
      base.tenants = raw.tenants.map(normalizeTenant);
    } else if (base.properties.length > 0) {
      // Migración suave desde respaldos previos sin lista separada de inquilinos
      var migratedTenants = [];
      base.properties.forEach(function (prop) {
        if (prop.tenantName) {
          var existingMatch = null;
          for (var j = 0; j < migratedTenants.length; j++) {
            if (
              migratedTenants[j].name.toLowerCase() === prop.tenantName.toLowerCase() &&
              (!prop.tenantId || migratedTenants[j].idNumber === prop.tenantId)
            ) {
              existingMatch = migratedTenants[j];
              break;
            }
          }
          if (existingMatch) {
            prop.tenantIdRef = existingMatch.id;
          } else {
            var newTenant = normalizeTenant({
              id: prop.tenantIdRef || generateId('ten'),
              name: prop.tenantName,
              idNumber: prop.tenantId,
              phone: prop.tenantPhone,
              email: prop.tenantEmail,
              emergencyContact: '',
              notes: '',
              attachments: []
            });
            migratedTenants.push(newTenant);
            prop.tenantIdRef = newTenant.id;
          }
        }
      });
      base.tenants = migratedTenants;
    }

    if (Array.isArray(raw.payments)) {
      base.payments = raw.payments.map(normalizePayment);
    }

    return base;
  }

  function getStorageKeyForMode(mode) {
    return mode === 'demo' ? DEMO_STORAGE_KEY : STORAGE_KEY;
  }

  function loadState(mode) {
    var key = getStorageKeyForMode(mode);
    try {
      var serialized = global.localStorage.getItem(key);
      if (!serialized) {
        var initialState = mode === 'demo' ? buildSampleData() : getDefaultState();
        var storedTheme = global.localStorage.getItem(THEME_KEY);
        if (storedTheme === 'dark') {
          initialState.settings.theme = 'dark';
        }
        if (mode === 'demo') {
          initialState.settings.pinEnabled = false;
          initialState.settings.pinHash = '';
          global.localStorage.setItem(key, JSON.stringify(normalizeState(initialState)));
        }
        return normalizeState(initialState);
      }
      var parsed = JSON.parse(serialized);
      var normalized = normalizeState(parsed);
      if (mode === 'demo') {
        normalized.settings.pinEnabled = false;
        normalized.settings.pinHash = '';
      }
      return normalized;
    } catch (err) {
      console.error('Error al leer localStorage:', err);
      return mode === 'demo' ? buildSampleData() : getDefaultState();
    }
  }

  function saveState(state, mode) {
    var key = getStorageKeyForMode(mode);
    try {
      var normalized = normalizeState(state);
      global.localStorage.setItem(key, JSON.stringify(normalized));
      global.localStorage.setItem(THEME_KEY, normalized.settings.theme);
      return { ok: true };
    } catch (err) {
      console.error('Error al guardar en localStorage:', err);
      var isQuota = err && (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014);
      return {
        ok: false,
        quotaExceeded: Boolean(isQuota),
        error: isQuota
          ? 'Se alcanzó el límite de almacenamiento del navegador. Eliminá algunos adjuntos pesados o descargá un respaldo JSON.'
          : 'No se pudo guardar en el navegador (espacio insuficiente o modo privado).'
      };
    }
  }

  function resetDemoState(currentTheme) {
    var fresh = buildSampleData();
    fresh.settings.theme = currentTheme === 'dark' ? 'dark' : 'light';
    fresh.settings.pinEnabled = false;
    fresh.settings.pinHash = '';
    saveState(fresh, 'demo');
    return normalizeState(fresh);
  }

  function exportBackup(state) {
    var today = new Date();
    var yyyy = today.getFullYear();
    var mm = String(today.getMonth() + 1).padStart(2, '0');
    var dd = String(today.getDate()).padStart(2, '0');

    var payload = {
      app: 'AlquilerControl',
      version: SCHEMA_VERSION,
      exportedAt: today.toISOString(),
      data: normalizeState(state)
    };

    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = 'alquiler-control-respaldo-' + yyyy + '-' + mm + '-' + dd + '.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function parseBackupText(jsonText) {
    try {
      var parsed = JSON.parse(jsonText);
      if (!parsed || typeof parsed !== 'object') {
        return { ok: false, error: 'El archivo no contiene un objeto JSON válido.' };
      }

      var candidate = (parsed.data && typeof parsed.data === 'object') ? parsed.data : parsed;
      if (!Array.isArray(candidate.properties) && !Array.isArray(candidate.payments)) {
        return { ok: false, error: 'El archivo JSON no tiene el formato de respaldo de Alquiler Control.' };
      }

      var normalized = normalizeState(candidate);
      return { ok: true, state: normalized };
    } catch (err) {
      return { ok: false, error: 'No se pudo interpretar el archivo JSON. Verificá que no esté dañado.' };
    }
  }

  function buildSampleData() {
    var now = new Date();
    var yyyy = now.getFullYear();
    var mm = now.getMonth() + 1;
    var currentPeriod = yyyy + '-' + String(mm).padStart(2, '0');

    var prevDate = new Date(yyyy, mm - 2, 1);
    var prevPeriod = prevDate.getFullYear() + '-' + String(prevDate.getMonth() + 1).padStart(2, '0');

    var prop1Id = generateId('prop');
    var prop2Id = generateId('prop');
    var prop3Id = generateId('prop');
    var ten1Id = generateId('ten');
    var ten2Id = generateId('ten');

    var createdAt = now.toISOString();

    var tenants = [
      normalizeTenant({
        id: ten1Id,
        name: 'María Laura González',
        idNumber: '32.450.112',
        phone: '+5491155551234',
        email: 'ml.gonzalez@ejemplo.com',
        emergencyContact: 'Roberto González (Padre) · +54 9 11 6000-4321',
        notes: 'Abona habitualmente por transferencia bancaria antes del día 8.',
        attachments: [],
        createdAt: createdAt,
        updatedAt: createdAt
      }),
      normalizeTenant({
        id: ten2Id,
        name: 'Carlos Eduardo Méndez',
        idNumber: '29.810.305',
        phone: '+5491144449876',
        email: 'cmendez@ejemplo.com',
        emergencyContact: 'Sofía Méndez (Esposa) · +54 9 11 4444-1100',
        notes: 'Prefiere recibir comprobante por WhatsApp.',
        attachments: [],
        createdAt: createdAt,
        updatedAt: createdAt
      })
    ];

    var nextMonthDate = new Date(yyyy, mm, 1);
    var nextMonthISO = nextMonthDate.getFullYear() + '-' + String(nextMonthDate.getMonth() + 1).padStart(2, '0') + '-01';
    var thisMonthMidISO = currentPeriod + '-' + String(Math.min(28, Math.max(15, now.getDate() + 5))).padStart(2, '0');

    var properties = [
      normalizeProperty({
        id: prop1Id,
        name: 'Casa Calle Roble 420',
        address: 'Av. Roble 420, Barrio Norte',
        status: 'active',
        tenantIdRef: ten1Id,
        tenantName: 'María Laura González',
        tenantPhone: '+5491155551234',
        tenantId: '32.450.112',
        tenantEmail: 'ml.gonzalez@ejemplo.com',
        monthlyRent: 480000,
        defaultServices: 38000,
        dueDay: 10,
        contractStart: (yyyy - 1) + '-03-01',
        contractDurationMonths: 24,
        contractEnd: (yyyy + 1) + '-02-28',
        increaseFrequencyMonths: 3,
        nextIncreaseDate: thisMonthMidISO,
        increasePercent: 12,
        adjustmentNotes: 'Ajuste trimestral por IPC. Próxima actualización programada.',
        notes: 'Casa de 3 ambientes con cochera. Medidor de luz a nombre de la inquilina.',
        guarantors: [
          {
            name: 'Roberto Carlos González',
            idNumber: '20-18450221-4',
            phone: '+5491160004321',
            address: 'Calle Belgrano 740, Centro',
            notes: 'Garantía por recibo de sueldo (antigüedad 8 años).',
            attachments: []
          }
        ],
        contractAttachments: [],
        createdAt: createdAt,
        updatedAt: createdAt
      }),
      normalizeProperty({
        id: prop2Id,
        name: 'Casa Los Álamos 118',
        address: 'Calle Los Álamos 118, Zona Sur',
        status: 'active',
        tenantIdRef: ten2Id,
        tenantName: 'Carlos Eduardo Méndez',
        tenantPhone: '+5491144449876',
        tenantId: '29.810.305',
        tenantEmail: 'cmendez@ejemplo.com',
        monthlyRent: 390000,
        defaultServices: 26500,
        dueDay: 5,
        contractStart: yyyy + '-01-01',
        contractDurationMonths: 24,
        contractEnd: (yyyy + 1) + '-12-31',
        increaseFrequencyMonths: 4,
        nextIncreaseDate: nextMonthISO,
        increasePercent: 15,
        adjustmentNotes: 'Ajuste cuatrimestral por ICL. Depósito en garantía: 1 mes.',
        notes: 'Patio trasero y parrilla. Tasa municipal incluida en servicios mensuales.',
        createdAt: createdAt,
        updatedAt: createdAt
      }),
      normalizeProperty({
        id: prop3Id,
        name: 'Casa Quinta San Martín 85',
        address: 'San Martín 85, Barrio Jardín',
        status: 'vacant',
        tenantName: '',
        tenantPhone: '',
        tenantId: '',
        tenantEmail: '',
        monthlyRent: 520000,
        defaultServices: 40000,
        dueDay: 10,
        contractStart: '',
        contractDurationMonths: 24,
        contractEnd: '',
        increaseFrequencyMonths: 0,
        nextIncreaseDate: '',
        increasePercent: 0,
        adjustmentNotes: 'Disponible para nuevo contrato tradicional por 24 meses.',
        notes: 'Recién pintada. Llaves en oficina.',
        createdAt: createdAt,
        updatedAt: createdAt
      })
    ];

    var payments = [
      normalizePayment({
        id: generateId('pay'),
        receiptNumber: 'REC-0001',
        propertyId: prop1Id,
        period: prevPeriod,
        paymentDate: prevPeriod + '-06',
        rentAmount: 480000,
        servicesAmount: 36500,
        servicesDetail: 'Agua y tasa municipal',
        otherAmount: 0,
        otherDetail: '',
        totalAmount: 516500,
        paymentMethod: 'Transferencia',
        reference: 'TRF-882410',
        notes: 'Abonado en término.',
        propertyNameSnapshot: properties[0].name,
        propertyAddressSnapshot: properties[0].address,
        tenantNameSnapshot: properties[0].tenantName,
        tenantPhoneSnapshot: properties[0].tenantPhone,
        createdAt: createdAt,
        updatedAt: createdAt
      }),
      normalizePayment({
        id: generateId('pay'),
        receiptNumber: 'REC-0002',
        propertyId: prop2Id,
        period: prevPeriod,
        paymentDate: prevPeriod + '-05',
        rentAmount: 390000,
        servicesAmount: 25000,
        servicesDetail: 'Agua y municipalidad',
        otherAmount: 0,
        otherDetail: '',
        totalAmount: 415000,
        paymentMethod: 'Efectivo',
        reference: 'Entrega en mano',
        notes: '',
        propertyNameSnapshot: properties[1].name,
        propertyAddressSnapshot: properties[1].address,
        tenantNameSnapshot: properties[1].tenantName,
        tenantPhoneSnapshot: properties[1].tenantPhone,
        createdAt: createdAt,
        updatedAt: createdAt
      }),
      normalizePayment({
        id: generateId('pay'),
        receiptNumber: 'REC-0003',
        propertyId: prop1Id,
        period: currentPeriod,
        paymentDate: currentPeriod + '-' + String(Math.min(now.getDate(), 8)).padStart(2, '0'),
        rentAmount: 480000,
        servicesAmount: 38000,
        servicesDetail: 'Agua y tasa municipal',
        otherAmount: 0,
        otherDetail: '',
        totalAmount: 518000,
        paymentMethod: 'Transferencia',
        reference: 'TRF-904115',
        notes: 'Recibo emitido por período corriente.',
        propertyNameSnapshot: properties[0].name,
        propertyAddressSnapshot: properties[0].address,
        tenantNameSnapshot: properties[0].tenantName,
        tenantPhoneSnapshot: properties[0].tenantPhone,
        createdAt: createdAt,
        updatedAt: createdAt
      })
    ];

    return {
      version: SCHEMA_VERSION,
      settings: {
        landlordName: 'Administración de Propiedades',
        landlordId: '',
        landlordPhone: '',
        currencySymbol: '$',
        receiptPrefix: 'REC',
        nextReceiptNumber: 4,
        theme: 'light',
        pinEnabled: false,
        pinHash: ''
      },
      properties: properties,
      tenants: tenants,
      payments: payments
    };
  }

  global.StorageManager = {
    STORAGE_KEY: STORAGE_KEY,
    DEMO_STORAGE_KEY: DEMO_STORAGE_KEY,
    ADMIN_USER: ADMIN_USER,
    DEMO_USER: DEMO_USER,
    DEMO_PASS: DEMO_PASS,
    generateId: generateId,
    generateSalt: generateSalt,
    hashPin: hashPin,
    hashPassword: hashPassword,
    verifyPassword: verifyPassword,
    ensureAdminAuthInitialized: ensureAdminAuthInitialized,
    authenticateLogin: authenticateLogin,
    saveAuthSession: saveAuthSession,
    clearAuthSession: clearAuthSession,
    getActiveAuthSession: getActiveAuthSession,
    resetDemoState: resetDemoState,
    getDefaultSettings: getDefaultSettings,
    getDefaultState: getDefaultState,
    normalizeProperty: normalizeProperty,
    normalizeTenant: normalizeTenant,
    normalizePayment: normalizePayment,
    normalizeAttachment: normalizeAttachment,
    normalizeGuarantor: normalizeGuarantor,
    normalizeState: normalizeState,
    loadState: loadState,
    saveState: saveState,
    exportBackup: exportBackup,
    parseBackupText: parseBackupText,
    buildSampleData: buildSampleData
  };
})(window);
