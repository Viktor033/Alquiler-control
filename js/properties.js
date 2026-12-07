/* ==========================================================================
   properties.js — Lógica de propiedades, contratos, estados mensuales y KPIs
   ========================================================================== */

(function (global) {
  'use strict';

  var MONTH_NAMES_ES = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
  ];

  var WEEKDAY_NAMES_ES = [
    'Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'
  ];

  function isValidISO(iso) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''));
  }

  function parseISODate(iso) {
    if (!isValidISO(iso)) return null;
    var parts = iso.split('-');
    return new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
  }

  function toISODate(date) {
    var yyyy = date.getFullYear();
    var mm = String(date.getMonth() + 1).padStart(2, '0');
    var dd = String(date.getDate()).padStart(2, '0');
    return yyyy + '-' + mm + '-' + dd;
  }

  function daysInMonth(year, monthIndex) {
    return new Date(year, monthIndex + 1, 0).getDate();
  }

  function addMonthsClamped(isoDate, deltaMonths) {
    var base = parseISODate(isoDate);
    if (!base) return '';
    var totalMonths = base.getFullYear() * 12 + base.getMonth() + deltaMonths;
    var targetYear = Math.floor(totalMonths / 12);
    var targetMonth = ((totalMonths % 12) + 12) % 12;
    var maxDay = daysInMonth(targetYear, targetMonth);
    var targetDay = Math.min(base.getDate(), maxDay);
    return toISODate(new Date(targetYear, targetMonth, targetDay));
  }

  function computeContractEndDate(contractStart, durationMonths, explicitEnd) {
    if (isValidISO(explicitEnd)) return explicitEnd;
    var dur = Math.round(Number(durationMonths) || 0);
    if (!isValidISO(contractStart) || dur <= 0) return '';
    var plusMonthsISO = addMonthsClamped(contractStart, dur);
    var dt = parseISODate(plusMonthsISO);
    if (!dt) return '';
    dt.setDate(dt.getDate() - 1);
    return toISODate(dt);
  }

  function getContractRange(property) {
    var start = isValidISO(property && property.contractStart) ? property.contractStart : '';
    var dur = Math.max(0, Math.round(Number(property && property.contractDurationMonths) || 0));
    var end = computeContractEndDate(start, dur, property && property.contractEnd);
    return {
      start: start,
      end: end,
      durationMonths: dur
    };
  }

  function diffDaysISO(fromISO, toISO) {
    var d1 = parseISODate(fromISO);
    var d2 = parseISODate(toISO);
    if (!d1 || !d2) return 0;
    return Math.round((d2.getTime() - d1.getTime()) / 86400000);
  }

  function formatLongDateDisplay(isoDate) {
    var dt = parseISODate(isoDate);
    if (!dt) return isoDate || '-';
    var dayName = WEEKDAY_NAMES_ES[dt.getDay()];
    var monthName = MONTH_NAMES_ES[dt.getMonth()];
    return dayName + ' ' + dt.getDate() + ' de ' + monthName + ' de ' + dt.getFullYear();
  }

  function getCurrentPeriod() {
    var now = new Date();
    var yyyy = now.getFullYear();
    var mm = String(now.getMonth() + 1).padStart(2, '0');
    return yyyy + '-' + mm;
  }

  function getTodayISO() {
    var now = new Date();
    var yyyy = now.getFullYear();
    var mm = String(now.getMonth() + 1).padStart(2, '0');
    var dd = String(now.getDate()).padStart(2, '0');
    return yyyy + '-' + mm + '-' + dd;
  }

  function shiftPeriod(period, deltaMonths) {
    if (!/^\d{4}-\d{2}$/.test(period || '')) {
      period = getCurrentPeriod();
    }
    var parts = period.split('-');
    var year = parseInt(parts[0], 10);
    var monthIndex = parseInt(parts[1], 10) - 1;
    var shifted = new Date(year, monthIndex + deltaMonths, 1);
    return shifted.getFullYear() + '-' + String(shifted.getMonth() + 1).padStart(2, '0');
  }

  function formatPeriodLabel(period) {
    if (!/^\d{4}-\d{2}$/.test(period || '')) return period || '-';
    var parts = period.split('-');
    var year = parts[0];
    var monthIdx = parseInt(parts[1], 10) - 1;
    var monthName = MONTH_NAMES_ES[monthIdx] || parts[1];
    return monthName + ' ' + year;
  }

  function formatDateDisplay(isoDate) {
    if (!isoDate) return '-';
    var parts = String(isoDate).split('-');
    if (parts.length !== 3) return isoDate;
    return parts[2] + '/' + parts[1] + '/' + parts[0];
  }

  function formatMoney(amount, settings) {
    var num = Number(amount);
    if (!Number.isFinite(num)) num = 0;
    var symbol = (settings && settings.currencySymbol) ? settings.currencySymbol : '$';
    var hasCents = Math.abs(num % 1) > 0.001;
    var formatted = new Intl.NumberFormat('es-AR', {
      minimumFractionDigits: hasCents ? 2 : 0,
      maximumFractionDigits: 2
    }).format(num);
    return symbol + ' ' + formatted;
  }

  function getPropertyById(state, propertyId) {
    if (!state || !Array.isArray(state.properties)) return null;
    for (var i = 0; i < state.properties.length; i++) {
      if (state.properties[i].id === propertyId) return state.properties[i];
    }
    return null;
  }

  function upsertProperty(state, rawInput) {
    var now = new Date().toISOString();
    var existing = rawInput.id ? getPropertyById(state, rawInput.id) : null;

    var normalized = global.StorageManager.normalizeProperty({
      id: existing ? existing.id : global.StorageManager.generateId('prop'),
      name: rawInput.name,
      address: rawInput.address,
      status: rawInput.status,
      tenantIdRef: rawInput.tenantIdRef !== undefined ? rawInput.tenantIdRef : (existing ? existing.tenantIdRef : ''),
      tenantName: rawInput.tenantName,
      tenantPhone: rawInput.tenantPhone,
      tenantId: rawInput.tenantId,
      tenantEmail: rawInput.tenantEmail,
      monthlyRent: rawInput.monthlyRent,
      defaultServices: rawInput.defaultServices,
      dueDay: rawInput.dueDay,
      contractStart: rawInput.contractStart,
      contractDurationMonths: rawInput.contractDurationMonths,
      contractEnd: rawInput.contractEnd,
      increaseFrequencyMonths: rawInput.increaseFrequencyMonths,
      nextIncreaseDate: rawInput.nextIncreaseDate,
      increasePercent: rawInput.increasePercent,
      adjustmentNotes: rawInput.adjustmentNotes,
      notes: rawInput.notes,
      guarantors: rawInput.guarantors !== undefined ? rawInput.guarantors : (existing ? existing.guarantors : []),
      contractAttachments: rawInput.contractAttachments !== undefined
        ? rawInput.contractAttachments
        : (existing ? existing.contractAttachments : []),
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now
    });

    if (existing) {
      state.properties = state.properties.map(function (p) {
        return p.id === normalized.id ? normalized : p;
      });
    } else {
      state.properties.push(normalized);
    }

    return normalized;
  }

  function deleteProperty(state, propertyId) {
    state.properties = state.properties.filter(function (p) {
      return p.id !== propertyId;
    });
  }

  function getPropertyAttachmentCount(property) {
    if (!property) return 0;
    var count = Array.isArray(property.contractAttachments) ? property.contractAttachments.length : 0;
    if (Array.isArray(property.guarantors)) {
      property.guarantors.forEach(function (g) {
        if (g && Array.isArray(g.attachments)) count += g.attachments.length;
      });
    }
    return count;
  }

  function resetPropertyData(state, propertyId, mode, options) {
    var prop = getPropertyById(state, propertyId);
    if (!prop) return { ok: false, removedPaymentsCount: 0 };

    var resetMode = mode || 'payments_and_contract';
    var opts = options || {};
    var clearGuarantorsAndFiles = opts.clearGuarantorsAndAttachments !== undefined
      ? Boolean(opts.clearGuarantorsAndAttachments)
      : (resetMode === 'full_vacant');

    var beforePayments = Array.isArray(state.payments) ? state.payments.length : 0;
    state.payments = (state.payments || []).filter(function (pay) {
      return pay.propertyId !== propertyId;
    });
    var removedPaymentsCount = beforePayments - state.payments.length;

    var now = new Date().toISOString();
    var updated = Object.assign({}, prop, { updatedAt: now });

    if (resetMode === 'payments_and_contract' || resetMode === 'full_vacant') {
      updated.dueDay = 0;
      updated.contractStart = '';
      updated.contractDurationMonths = 0;
      updated.contractEnd = '';
      updated.increaseFrequencyMonths = 0;
      updated.nextIncreaseDate = '';
      updated.increasePercent = 0;
      updated.adjustmentNotes = '';
    }

    if (resetMode === 'full_vacant') {
      updated.status = 'vacant';
      updated.tenantIdRef = '';
      updated.tenantName = '';
      updated.tenantPhone = '';
      updated.tenantId = '';
      updated.tenantEmail = '';
    }

    if (clearGuarantorsAndFiles) {
      updated.guarantors = [];
      updated.contractAttachments = [];
    }

    var normalized = global.StorageManager.normalizeProperty(updated);
    state.properties = state.properties.map(function (p) {
      return p.id === propertyId ? normalized : p;
    });

    return {
      ok: true,
      mode: resetMode,
      clearedGuarantorsAndFiles: clearGuarantorsAndFiles,
      removedPaymentsCount: removedPaymentsCount,
      property: normalized
    };
  }

  function getTenantById(state, tenantId) {
    if (!state || !Array.isArray(state.tenants) || !tenantId) return null;
    for (var i = 0; i < state.tenants.length; i++) {
      if (state.tenants[i].id === tenantId) return state.tenants[i];
    }
    return null;
  }

  function getPropertiesByTenant(state, tenantId) {
    if (!state || !Array.isArray(state.properties) || !tenantId) return [];
    return state.properties.filter(function (p) {
      return p.tenantIdRef === tenantId;
    });
  }

  function upsertTenant(state, rawInput) {
    if (!Array.isArray(state.tenants)) state.tenants = [];
    var now = new Date().toISOString();
    var existing = rawInput.id ? getTenantById(state, rawInput.id) : null;

    var normalized = global.StorageManager.normalizeTenant({
      id: existing ? existing.id : global.StorageManager.generateId('ten'),
      name: rawInput.name,
      idNumber: rawInput.idNumber,
      phone: rawInput.phone,
      email: rawInput.email,
      emergencyContact: rawInput.emergencyContact,
      notes: rawInput.notes,
      attachments: rawInput.attachments !== undefined
        ? rawInput.attachments
        : (existing ? existing.attachments : []),
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now
    });

    if (existing) {
      state.tenants = state.tenants.map(function (t) {
        return t.id === normalized.id ? normalized : t;
      });
    } else {
      state.tenants.push(normalized);
    }

    // Sincronizar datos del inquilino en propiedades vinculadas
    state.properties = (state.properties || []).map(function (prop) {
      if (prop.tenantIdRef === normalized.id) {
        return global.StorageManager.normalizeProperty(Object.assign({}, prop, {
          tenantName: normalized.name,
          tenantId: normalized.idNumber,
          tenantPhone: normalized.phone,
          tenantEmail: normalized.email,
          updatedAt: now
        }));
      }
      return prop;
    });

    // Opcionalmente asignar/vincular a una propiedad específica desde el formulario de inquilino
    if (rawInput.assignPropertyId) {
      state.properties = (state.properties || []).map(function (prop) {
        if (prop.id === rawInput.assignPropertyId) {
          return global.StorageManager.normalizeProperty(Object.assign({}, prop, {
            tenantIdRef: normalized.id,
            tenantName: normalized.name,
            tenantId: normalized.idNumber,
            tenantPhone: normalized.phone,
            tenantEmail: normalized.email,
            updatedAt: now
          }));
        }
        return prop;
      });
    }

    return normalized;
  }

  function deleteTenant(state, tenantId) {
    var linked = getPropertiesByTenant(state, tenantId);
    var now = new Date().toISOString();

    state.tenants = (state.tenants || []).filter(function (t) {
      return t.id !== tenantId;
    });

    // Desvincular de las propiedades asignadas sin afectar recibos históricos
    state.properties = (state.properties || []).map(function (prop) {
      if (prop.tenantIdRef === tenantId) {
        return global.StorageManager.normalizeProperty(Object.assign({}, prop, {
          tenantIdRef: '',
          tenantName: '',
          tenantId: '',
          tenantPhone: '',
          tenantEmail: '',
          updatedAt: now
        }));
      }
      return prop;
    });

    return {
      ok: true,
      unlinkedPropertiesCount: linked.length
    };
  }

  function getPropertyPaymentsForPeriod(payments, propertyId, period) {
    if (!Array.isArray(payments)) return [];
    return payments.filter(function (pay) {
      return pay.propertyId === propertyId && pay.period === period;
    }).sort(function (a, b) {
      return String(b.paymentDate || '').localeCompare(String(a.paymentDate || ''));
    });
  }

  function getPropertyStatusMeta(status) {
    if (status === 'vacant') {
      return { code: 'vacant', cssClass: 'prop-status-available', label: 'Disponible' };
    }
    if (status === 'inactive') {
      return { code: 'inactive', cssClass: 'prop-status-renovation', label: 'En refacción' };
    }
    return { code: 'active', cssClass: 'prop-status-rented', label: 'Alquilado' };
  }

  function getPropertyPeriodStatus(property, allPayments, period) {
    var periodPayments = getPropertyPaymentsForPeriod(allPayments, property.id, period);
    var paidRent = 0;
    var paidServices = 0;
    var paidOther = 0;
    var paidTotal = 0;

    periodPayments.forEach(function (pay) {
      paidRent += Number(pay.rentAmount) || 0;
      paidServices += Number(pay.servicesAmount) || 0;
      paidOther += Number(pay.otherAmount) || 0;
      paidTotal += Number(pay.totalAmount) || 0;
    });

    if (property.status === 'vacant') {
      return {
        code: 'vacant',
        label: 'Disponible',
        paidRent: paidRent,
        paidServices: paidServices,
        paidOther: paidOther,
        paidTotal: paidTotal,
        remainingRent: 0,
        payments: periodPayments
      };
    }

    if (property.status === 'inactive') {
      return {
        code: 'inactive',
        label: 'En refacción',
        paidRent: paidRent,
        paidServices: paidServices,
        paidOther: paidOther,
        paidTotal: paidTotal,
        remainingRent: 0,
        payments: periodPayments
      };
    }

    var expectedRent = Number(property.monthlyRent) || 0;
    var remainingRent = Math.max(0, expectedRent - paidRent);

    if (periodPayments.length > 0 && remainingRent <= 0.009) {
      return {
        code: 'paid',
        label: 'Pagado',
        paidRent: paidRent,
        paidServices: paidServices,
        paidOther: paidOther,
        paidTotal: paidTotal,
        remainingRent: 0,
        payments: periodPayments
      };
    }

    if (periodPayments.length > 0 && paidRent > 0) {
      return {
        code: 'partial',
        label: 'Pago parcial',
        paidRent: paidRent,
        paidServices: paidServices,
        paidOther: paidOther,
        paidTotal: paidTotal,
        remainingRent: remainingRent,
        payments: periodPayments
      };
    }

    // Sin pagos registrados en el período: verificar vencimiento
    var currentPeriod = getCurrentPeriod();
    var todayDay = new Date().getDate();
    var dueDayNum = Number(property.dueDay) || 0;
    var isOverdue = false;

    if (period < currentPeriod) {
      isOverdue = true;
    } else if (period === currentPeriod && dueDayNum > 0 && todayDay > dueDayNum) {
      isOverdue = true;
    }

    return {
      code: isOverdue ? 'overdue' : 'pending',
      label: isOverdue ? 'Vencido' : 'Pendiente',
      paidRent: 0,
      paidServices: 0,
      paidOther: 0,
      paidTotal: 0,
      remainingRent: expectedRent,
      payments: []
    };
  }

  function getMonthlySummary(state, period, propertyFilterId) {
    var allProps = Array.isArray(state.properties) ? state.properties : [];
    var allPayments = Array.isArray(state.payments) ? state.payments : [];

    var filteredProps = (propertyFilterId && propertyFilterId !== 'all')
      ? allProps.filter(function (p) { return p.id === propertyFilterId; })
      : allProps;

    var propIdSet = {};
    filteredProps.forEach(function (p) {
      propIdSet[p.id] = true;
    });

    var activeProperties = 0;
    var availableProperties = 0;
    var renovationProperties = 0;
    var expectedRent = 0;
    var pendingRent = 0;
    var paidCount = 0;
    var partialCount = 0;
    var pendingCount = 0;
    var overdueCount = 0;

    filteredProps.forEach(function (prop) {
      var st = getPropertyPeriodStatus(prop, allPayments, period);
      if (prop.status === 'active') {
        activeProperties += 1;
        expectedRent += Number(prop.monthlyRent) || 0;
        pendingRent += st.remainingRent;

        if (st.code === 'paid') paidCount += 1;
        else if (st.code === 'partial') partialCount += 1;
        else if (st.code === 'overdue') overdueCount += 1;
        else pendingCount += 1;
      } else if (prop.status === 'inactive') {
        renovationProperties += 1;
      } else {
        availableProperties += 1;
      }
    });

    var periodPayments = allPayments.filter(function (pay) {
      if (pay.period !== period) return false;
      if (propertyFilterId && propertyFilterId !== 'all') {
        return pay.propertyId === propertyFilterId;
      }
      return true;
    });

    var collectedRent = 0;
    var collectedServicesAndOther = 0;
    var collectedTotal = 0;

    periodPayments.forEach(function (pay) {
      collectedRent += Number(pay.rentAmount) || 0;
      collectedServicesAndOther += (Number(pay.servicesAmount) || 0) + (Number(pay.otherAmount) || 0);
      collectedTotal += Number(pay.totalAmount) || 0;
    });

    var collectionPercent = expectedRent > 0
      ? Math.round((collectedRent / expectedRent) * 100)
      : (collectedTotal > 0 ? 100 : 0);

    return {
      totalProperties: filteredProps.length,
      activeProperties: activeProperties,
      availableProperties: availableProperties,
      renovationProperties: renovationProperties,
      vacantProperties: availableProperties + renovationProperties,
      expectedRent: expectedRent,
      collectedRent: collectedRent,
      collectedServices: collectedServicesAndOther,
      collectedTotal: collectedTotal,
      pendingRent: pendingRent,
      collectionPercent: collectionPercent,
      paidCount: paidCount,
      partialCount: partialCount,
      pendingCount: pendingCount,
      overdueCount: overdueCount,
      unpaidActiveCount: partialCount + pendingCount + overdueCount
    };
  }

  function getPropertyIncreaseDatesInRange(property, rangeStartISO, rangeEndISO) {
    if (!property || property.status !== 'active') return [];
    var freq = Math.max(0, Math.round(Number(property.increaseFrequencyMonths) || 0));
    var range = getContractRange(property);
    var explicitNext = isValidISO(property.nextIncreaseDate) ? property.nextIncreaseDate : '';
    var datesMap = {};

    if (explicitNext) {
      if (explicitNext >= rangeStartISO && explicitNext <= rangeEndISO) {
        datesMap[explicitNext] = true;
      }
      if (freq > 0) {
        // Proyectar hacia adelante y atrás desde la próxima fecha de aumento
        for (var stepFwd = 1; stepFwd <= 60; stepFwd++) {
          var fwd = addMonthsClamped(explicitNext, stepFwd * freq);
          if (!fwd || fwd > rangeEndISO) break;
          if (range.end && fwd > range.end) break;
          if (fwd >= rangeStartISO) datesMap[fwd] = true;
        }
        for (var stepBack = 1; stepBack <= 60; stepBack++) {
          var back = addMonthsClamped(explicitNext, -stepBack * freq);
          if (!back || back < rangeStartISO) break;
          if (range.start && back <= range.start) break;
          if (back <= rangeEndISO) datesMap[back] = true;
        }
      }
    } else if (freq > 0 && range.start) {
      for (var k = 1; k <= 120; k++) {
        var candidate = addMonthsClamped(range.start, k * freq);
        if (!candidate || candidate > rangeEndISO) break;
        if (range.end && candidate > range.end) break;
        if (candidate >= rangeStartISO) datesMap[candidate] = true;
      }
    }

    return Object.keys(datesMap).sort();
  }

  function getUpcomingAlerts(state, propertyFilterId, daysAhead) {
    var horizon = Number(daysAhead) > 0 ? Number(daysAhead) : 60;
    var todayISO = getTodayISO();
    var endDate = parseISODate(todayISO);
    endDate.setDate(endDate.getDate() + horizon);
    var endISO = toISODate(endDate);

    var allProps = Array.isArray(state.properties) ? state.properties : [];
    var filtered = (propertyFilterId && propertyFilterId !== 'all')
      ? allProps.filter(function (p) { return p.id === propertyFilterId; })
      : allProps;

    var alerts = [];

    filtered.forEach(function (prop) {
      if (prop.status !== 'active') return;
      var range = getContractRange(prop);

      var incDates = getPropertyIncreaseDatesInRange(prop, todayISO, endISO);
      if (incDates.length > 0) {
        var nextDate = incDates[0];
        var pct = Number(prop.increasePercent) || 0;
        var currentRent = Number(prop.monthlyRent) || 0;
        var projectedRent = pct > 0 ? Math.round(currentRent * (1 + pct / 100)) : currentRent;
        alerts.push({
          type: 'increase',
          date: nextDate,
          daysUntil: diffDaysISO(todayISO, nextDate),
          propertyId: prop.id,
          propertyName: prop.name,
          tenantName: prop.tenantName,
          increasePercent: pct,
          currentRent: currentRent,
          projectedRent: projectedRent,
          frequencyMonths: Number(prop.increaseFrequencyMonths) || 0
        });
      }

      if (range.end && range.end >= todayISO && range.end <= endISO) {
        alerts.push({
          type: 'lease_end',
          date: range.end,
          daysUntil: diffDaysISO(todayISO, range.end),
          propertyId: prop.id,
          propertyName: prop.name,
          tenantName: prop.tenantName
        });
      }
    });

    alerts.sort(function (a, b) {
      return String(a.date).localeCompare(String(b.date));
    });

    return alerts;
  }

  function buildMonthCalendarData(state, period, propertyFilterId) {
    if (!/^\d{4}-\d{2}$/.test(period || '')) {
      period = getCurrentPeriod();
    }
    var parts = period.split('-');
    var year = parseInt(parts[0], 10);
    var monthIndex = parseInt(parts[1], 10) - 1;
    var firstOfMonth = new Date(year, monthIndex, 1);
    var totalMonthDays = daysInMonth(year, monthIndex);

    // Semana lunes (0) .. domingo (6)
    var startOffset = (firstOfMonth.getDay() + 6) % 7;
    var totalCells = Math.ceil((startOffset + totalMonthDays) / 7) * 7;

    var gridStart = new Date(year, monthIndex, 1 - startOffset);
    var gridEnd = new Date(year, monthIndex, 1 - startOffset + totalCells - 1);
    var gridStartISO = toISODate(gridStart);
    var gridEndISO = toISODate(gridEnd);
    var monthStartISO = toISODate(firstOfMonth);
    var monthEndISO = toISODate(new Date(year, monthIndex, totalMonthDays));
    var todayISO = getTodayISO();

    var allProps = Array.isArray(state.properties) ? state.properties : [];
    var allPayments = Array.isArray(state.payments) ? state.payments : [];
    var filteredProps = (propertyFilterId && propertyFilterId !== 'all')
      ? allProps.filter(function (p) { return p.id === propertyFilterId; })
      : allProps;

    var filteredPayments = allPayments.filter(function (pay) {
      if (propertyFilterId && propertyFilterId !== 'all' && pay.propertyId !== propertyFilterId) {
        return false;
      }
      return isValidISO(pay.paymentDate) && pay.paymentDate >= gridStartISO && pay.paymentDate <= gridEndISO;
    });

    // Mapa de eventos por fecha YYYY-MM-DD
    var eventsByDate = {};
    function pushEvent(iso, ev) {
      if (!eventsByDate[iso]) eventsByDate[iso] = [];
      eventsByDate[iso].push(ev);
    }

    var propRanges = {};
    var activeLeasesInMonth = 0;

    filteredProps.forEach(function (prop) {
      var range = getContractRange(prop);
      propRanges[prop.id] = range;

      if (prop.status === 'active' && (range.start || range.end)) {
        var overlapsMonth = true;
        if (range.start && range.start > monthEndISO) overlapsMonth = false;
        if (range.end && range.end < monthStartISO) overlapsMonth = false;
        if (overlapsMonth) activeLeasesInMonth += 1;
      }

      // Inicio y fin de contrato
      if (range.start && range.start >= gridStartISO && range.start <= gridEndISO) {
        pushEvent(range.start, {
          type: 'lease_start',
          propertyId: prop.id,
          propertyName: prop.name,
          tenantName: prop.tenantName,
          date: range.start,
          durationMonths: range.durationMonths,
          contractEnd: range.end
        });
      }

      if (range.end && range.end >= gridStartISO && range.end <= gridEndISO) {
        pushEvent(range.end, {
          type: 'lease_end',
          propertyId: prop.id,
          propertyName: prop.name,
          tenantName: prop.tenantName,
          date: range.end,
          contractStart: range.start
        });
      }

      // Vencimientos mensuales (para el mes visible y meses adyacentes en la grilla)
      if (prop.status === 'active' && Number(prop.dueDay) > 0) {
        var seenMonths = {};
        for (var idx = 0; idx < totalCells; idx++) {
          var cellDate = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + idx);
          var cYear = cellDate.getFullYear();
          var cMonth = cellDate.getMonth();
          var cPeriod = cYear + '-' + String(cMonth + 1).padStart(2, '0');
          if (seenMonths[cPeriod]) continue;
          seenMonths[cPeriod] = true;

          var cMonthStart = toISODate(new Date(cYear, cMonth, 1));
          var cMonthEnd = toISODate(new Date(cYear, cMonth, daysInMonth(cYear, cMonth)));
          if (range.start && range.start > cMonthEnd) continue;
          if (range.end && range.end < cMonthStart) continue;

          var dueDayClamped = Math.min(Number(prop.dueDay), daysInMonth(cYear, cMonth));
          var dueISO = toISODate(new Date(cYear, cMonth, dueDayClamped));
          if (dueISO < gridStartISO || dueISO > gridEndISO) continue;

          var periodStatus = getPropertyPeriodStatus(prop, allPayments, cPeriod);
          pushEvent(dueISO, {
            type: 'due',
            propertyId: prop.id,
            propertyName: prop.name,
            tenantName: prop.tenantName,
            date: dueISO,
            period: cPeriod,
            monthlyRent: prop.monthlyRent,
            statusCode: periodStatus.code,
            statusLabel: periodStatus.label,
            remainingRent: periodStatus.remainingRent,
            latestPaymentId: periodStatus.payments.length > 0 ? periodStatus.payments[0].id : null
          });
        }
      }

      // Aumentos programados
      var incDates = getPropertyIncreaseDatesInRange(prop, gridStartISO, gridEndISO);
      incDates.forEach(function (incISO) {
        var pct = Number(prop.increasePercent) || 0;
        var currentRent = Number(prop.monthlyRent) || 0;
        var projectedRent = pct > 0 ? Math.round(currentRent * (1 + pct / 100)) : currentRent;
        pushEvent(incISO, {
          type: 'increase',
          propertyId: prop.id,
          propertyName: prop.name,
          tenantName: prop.tenantName,
          date: incISO,
          increasePercent: pct,
          currentRent: currentRent,
          projectedRent: projectedRent,
          frequencyMonths: Number(prop.increaseFrequencyMonths) || 0,
          adjustmentNotes: prop.adjustmentNotes
        });
      });
    });

    // Pagos registrados
    filteredPayments.forEach(function (pay) {
      pushEvent(pay.paymentDate, {
        type: 'payment',
        paymentId: pay.id,
        receiptNumber: pay.receiptNumber,
        propertyId: pay.propertyId,
        propertyName: pay.propertyNameSnapshot || 'Propiedad',
        tenantName: pay.tenantNameSnapshot || '',
        date: pay.paymentDate,
        period: pay.period,
        totalAmount: pay.totalAmount,
        paymentMethod: pay.paymentMethod
      });
    });

    // Orden de prioridad dentro de cada día
    var typeOrder = {
      increase: 1,
      payment: 2,
      due: 3,
      lease_start: 4,
      lease_end: 5
    };

    var days = [];
    var dueCount = 0;
    var paymentCount = 0;
    var increaseCount = 0;
    var leaseMilestonesCount = 0;

    for (var i = 0; i < totalCells; i++) {
      var d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      var iso = toISODate(d);
      var isCurrentMonth = d.getMonth() === monthIndex && d.getFullYear() === year;

      var activeLeases = [];
      filteredProps.forEach(function (prop) {
        if (prop.status !== 'active') return;
        var r = propRanges[prop.id];
        if (!r.start && !r.end) return;
        var afterStart = !r.start || iso >= r.start;
        var beforeEnd = !r.end || iso <= r.end;
        if (afterStart && beforeEnd) {
          activeLeases.push({
            propertyId: prop.id,
            propertyName: prop.name,
            tenantName: prop.tenantName,
            start: r.start,
            end: r.end,
            durationMonths: r.durationMonths
          });
        }
      });

      var dayEvents = (eventsByDate[iso] || []).slice().sort(function (a, b) {
        return (typeOrder[a.type] || 9) - (typeOrder[b.type] || 9);
      });

      if (isCurrentMonth) {
        dayEvents.forEach(function (ev) {
          if (ev.type === 'due') dueCount += 1;
          else if (ev.type === 'payment') paymentCount += 1;
          else if (ev.type === 'increase') increaseCount += 1;
          else if (ev.type === 'lease_start' || ev.type === 'lease_end') leaseMilestonesCount += 1;
        });
      }

      days.push({
        isoDate: iso,
        dayNumber: d.getDate(),
        isCurrentMonth: isCurrentMonth,
        isToday: iso === todayISO,
        activeLeases: activeLeases,
        events: dayEvents
      });
    }

    return {
      period: period,
      periodLabel: formatPeriodLabel(period),
      days: days,
      stats: {
        activeLeasesInMonth: activeLeasesInMonth,
        dueCount: dueCount,
        paymentCount: paymentCount,
        increaseCount: increaseCount,
        leaseMilestonesCount: leaseMilestonesCount,
        totalEvents: dueCount + paymentCount + increaseCount + leaseMilestonesCount
      }
    };
  }

  global.PropertiesManager = {
    getCurrentPeriod: getCurrentPeriod,
    getTodayISO: getTodayISO,
    shiftPeriod: shiftPeriod,
    formatPeriodLabel: formatPeriodLabel,
    formatDateDisplay: formatDateDisplay,
    formatLongDateDisplay: formatLongDateDisplay,
    formatMoney: formatMoney,
    addMonthsClamped: addMonthsClamped,
    computeContractEndDate: computeContractEndDate,
    getContractRange: getContractRange,
    diffDaysISO: diffDaysISO,
    getPropertyById: getPropertyById,
    getPropertyStatusMeta: getPropertyStatusMeta,
    getPropertyAttachmentCount: getPropertyAttachmentCount,
    upsertProperty: upsertProperty,
    deleteProperty: deleteProperty,
    resetPropertyData: resetPropertyData,
    getTenantById: getTenantById,
    getPropertiesByTenant: getPropertiesByTenant,
    upsertTenant: upsertTenant,
    deleteTenant: deleteTenant,
    getPropertyPaymentsForPeriod: getPropertyPaymentsForPeriod,
    getPropertyPeriodStatus: getPropertyPeriodStatus,
    getMonthlySummary: getMonthlySummary,
    getPropertyIncreaseDatesInRange: getPropertyIncreaseDatesInRange,
    getUpcomingAlerts: getUpcomingAlerts,
    buildMonthCalendarData: buildMonthCalendarData
  };
})(window);
