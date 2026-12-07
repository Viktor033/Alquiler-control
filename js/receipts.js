/* ==========================================================================
   receipts.js — Pagos, numeración de recibos, impresión/PDF y enlace WhatsApp
   ========================================================================== */

(function (global) {
  'use strict';

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatReceiptNumber(prefix, seqNumber) {
    var cleanPrefix = String(prefix || 'REC').trim().toUpperCase() || 'REC';
    var num = Math.max(1, Math.round(Number(seqNumber) || 1));
    return cleanPrefix + '-' + String(num).padStart(4, '0');
  }

  function getPaymentById(state, paymentId) {
    if (!state || !Array.isArray(state.payments)) return null;
    for (var i = 0; i < state.payments.length; i++) {
      if (state.payments[i].id === paymentId) return state.payments[i];
    }
    return null;
  }

  function upsertPayment(state, rawInput) {
    var now = new Date().toISOString();
    var existing = rawInput.id ? getPaymentById(state, rawInput.id) : null;
    var property = global.PropertiesManager.getPropertyById(state, rawInput.propertyId);

    var rentAmount = Math.max(0, Number(rawInput.rentAmount) || 0);
    var servicesAmount = Math.max(0, Number(rawInput.servicesAmount) || 0);
    var otherAmount = Number(rawInput.otherAmount) || 0;
    var totalAmount = Math.max(0, rentAmount + servicesAmount + otherAmount);

    var receiptNumber;
    if (existing) {
      receiptNumber = existing.receiptNumber;
    } else {
      receiptNumber = formatReceiptNumber(
        state.settings.receiptPrefix,
        state.settings.nextReceiptNumber
      );
      state.settings.nextReceiptNumber = (Number(state.settings.nextReceiptNumber) || 1) + 1;
    }

    var normalized = global.StorageManager.normalizePayment({
      id: existing ? existing.id : global.StorageManager.generateId('pay'),
      receiptNumber: receiptNumber,
      propertyId: rawInput.propertyId,
      period: rawInput.period,
      paymentDate: rawInput.paymentDate,
      rentAmount: rentAmount,
      servicesAmount: servicesAmount,
      servicesDetail: rawInput.servicesDetail,
      otherAmount: otherAmount,
      otherDetail: rawInput.otherDetail,
      totalAmount: totalAmount,
      paymentMethod: rawInput.paymentMethod,
      reference: rawInput.reference,
      notes: rawInput.notes,
      propertyNameSnapshot: property
        ? property.name
        : (existing ? existing.propertyNameSnapshot : 'Propiedad eliminada'),
      propertyAddressSnapshot: property
        ? property.address
        : (existing ? existing.propertyAddressSnapshot : ''),
      tenantNameSnapshot: property && property.tenantName
        ? property.tenantName
        : (existing ? existing.tenantNameSnapshot : 'Sin inquilino asignado'),
      tenantPhoneSnapshot: property && property.tenantPhone
        ? property.tenantPhone
        : (existing ? existing.tenantPhoneSnapshot : ''),
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now
    });

    if (existing) {
      state.payments = state.payments.map(function (p) {
        return p.id === normalized.id ? normalized : p;
      });
    } else {
      state.payments.push(normalized);
    }

    return normalized;
  }

  function deletePayment(state, paymentId) {
    state.payments = state.payments.filter(function (p) {
      return p.id !== paymentId;
    });
  }

  function resolveReceiptContext(state, payment) {
    var property = global.PropertiesManager.getPropertyById(state, payment.propertyId);
    var settings = state.settings || {};

    return {
      receiptNumber: payment.receiptNumber || 'REC-0001',
      period: payment.period || '',
      periodLabel: global.PropertiesManager.formatPeriodLabel(payment.period),
      paymentDate: global.PropertiesManager.formatDateDisplay(payment.paymentDate),
      propertyName: payment.propertyNameSnapshot || (property ? property.name : 'Propiedad'),
      propertyAddress: payment.propertyAddressSnapshot || (property ? property.address : ''),
      tenantName: payment.tenantNameSnapshot || (property ? property.tenantName : 'Inquilino'),
      tenantPhone: (property && property.tenantPhone) || payment.tenantPhoneSnapshot || '',
      tenantId: property ? property.tenantId : '',
      landlordName: settings.landlordName || 'Administración de Alquileres',
      landlordId: settings.landlordId || '',
      landlordPhone: settings.landlordPhone || '',
      settings: settings
    };
  }

  function buildReceiptHtml(state, payment) {
    var ctx = resolveReceiptContext(state, payment);
    var fmt = function (val) {
      return global.PropertiesManager.formatMoney(val, ctx.settings);
    };

    var rowsHtml = '';
    rowsHtml +=
      '<tr>' +
        '<td><strong>Alquiler mensual</strong> — Período ' + escapeHtml(ctx.periodLabel) + ' (' + escapeHtml(ctx.period) + ')</td>' +
        '<td class="text-right tabular">' + escapeHtml(fmt(payment.rentAmount)) + '</td>' +
      '</tr>';

    if (Number(payment.servicesAmount) > 0) {
      var svcDesc = payment.servicesDetail
        ? 'Servicios / Expensas (' + escapeHtml(payment.servicesDetail) + ')'
        : 'Servicios / Expensas';
      rowsHtml +=
        '<tr>' +
          '<td>' + svcDesc + '</td>' +
          '<td class="text-right tabular">' + escapeHtml(fmt(payment.servicesAmount)) + '</td>' +
        '</tr>';
    }

    if (Number(payment.otherAmount) !== 0) {
      var isDiscount = Number(payment.otherAmount) < 0;
      var otherLabel = payment.otherDetail
        ? escapeHtml(payment.otherDetail)
        : (isDiscount ? 'Descuento / Bonificación' : 'Otros cargos');
      rowsHtml +=
        '<tr>' +
          '<td>' + otherLabel + '</td>' +
          '<td class="text-right tabular">' + escapeHtml(fmt(payment.otherAmount)) + '</td>' +
        '</tr>';
    }

    rowsHtml +=
      '<tr class="receipt-total-row">' +
        '<td>TOTAL RECIBIDO</td>' +
        '<td class="text-right tabular">' + escapeHtml(fmt(payment.totalAmount)) + '</td>' +
      '</tr>';

    var landlordDetails = [];
    if (ctx.landlordId) landlordDetails.push('Doc/CUIT: ' + escapeHtml(ctx.landlordId));
    if (ctx.landlordPhone) landlordDetails.push('Tel: ' + escapeHtml(ctx.landlordPhone));

    var notesHtml = payment.notes
      ? '<div class="receipt-notes-box"><strong>Observaciones:</strong> ' + escapeHtml(payment.notes) + '</div>'
      : '';

    return (
      '<article class="receipt-paper">' +
        '<header class="receipt-header">' +
          '<div>' +
            '<h3 class="receipt-title">RECIBO DE ALQUILER</h3>' +
            '<p class="receipt-landlord"><strong>' + escapeHtml(ctx.landlordName) + '</strong></p>' +
            (landlordDetails.length
              ? '<p class="receipt-landlord">' + landlordDetails.join(' · ') + '</p>'
              : '') +
          '</div>' +
          '<div class="receipt-meta-box">' +
            '<div class="receipt-number">N° ' + escapeHtml(ctx.receiptNumber) + '</div>' +
            '<div class="receipt-date">Fecha de pago: <strong>' + escapeHtml(ctx.paymentDate) + '</strong></div>' +
            '<div class="receipt-date">Período: <strong>' + escapeHtml(ctx.periodLabel) + '</strong></div>' +
          '</div>' +
        '</header>' +

        '<section class="receipt-info-grid">' +
          '<div class="receipt-info-block">' +
            '<h4>Propiedad</h4>' +
            '<p><strong>' + escapeHtml(ctx.propertyName) + '</strong></p>' +
            (ctx.propertyAddress ? '<p>' + escapeHtml(ctx.propertyAddress) + '</p>' : '') +
          '</div>' +
          '<div class="receipt-info-block">' +
            '<h4>Inquilino y medio de pago</h4>' +
            '<p><strong>' + escapeHtml(ctx.tenantName || 'Sin especificar') + '</strong>' +
              (ctx.tenantId ? ' · Doc: ' + escapeHtml(ctx.tenantId) : '') +
            '</p>' +
            '<p>Medio: <strong>' + escapeHtml(payment.paymentMethod) + '</strong>' +
              (payment.reference ? ' · Ref: ' + escapeHtml(payment.reference) : '') +
            '</p>' +
          '</div>' +
        '</section>' +

        '<table class="receipt-table">' +
          '<thead>' +
            '<tr>' +
              '<th>Concepto</th>' +
              '<th class="text-right">Importe</th>' +
            '</tr>' +
          '</thead>' +
          '<tbody>' + rowsHtml + '</tbody>' +
        '</table>' +

        notesHtml +

        '<footer class="receipt-footer-sign">' +
          '<div class="receipt-disclaimer">' +
            'Recibí conforme la suma detallada en concepto de alquiler y/o servicios correspondientes al período indicado.' +
          '</div>' +
          '<div class="receipt-signature-line">' +
            'Firma y aclaración · ' + escapeHtml(ctx.landlordName) +
          '</div>' +
        '</footer>' +
      '</article>'
    );
  }

  function buildWhatsAppMessage(state, payment) {
    var ctx = resolveReceiptContext(state, payment);
    var fmt = function (val) {
      return global.PropertiesManager.formatMoney(val, ctx.settings);
    };

    var lines = [
      '*RECIBO DE ALQUILER — N° ' + ctx.receiptNumber + '*',
      '────────────────────',
      '*Propiedad:* ' + ctx.propertyName + (ctx.propertyAddress ? ' (' + ctx.propertyAddress + ')' : ''),
      '*Inquilino:* ' + (ctx.tenantName || 'Sin especificar'),
      '*Período:* ' + ctx.periodLabel + ' (' + ctx.period + ')',
      '*Fecha de pago:* ' + ctx.paymentDate,
      '',
      '*Detalle:*',
      '• Alquiler mensual: ' + fmt(payment.rentAmount)
    ];

    if (Number(payment.servicesAmount) > 0) {
      var svcLine = '• Servicios / Expensas';
      if (payment.servicesDetail) svcLine += ' (' + payment.servicesDetail + ')';
      svcLine += ': ' + fmt(payment.servicesAmount);
      lines.push(svcLine);
    }

    if (Number(payment.otherAmount) !== 0) {
      var otherLabel = payment.otherDetail || (Number(payment.otherAmount) < 0 ? 'Descuento' : 'Otros cargos');
      lines.push('• ' + otherLabel + ': ' + fmt(payment.otherAmount));
    }

    lines.push('');
    lines.push('*TOTAL ABONADO: ' + fmt(payment.totalAmount) + '*');
    lines.push('*Medio de pago:* ' + payment.paymentMethod + (payment.reference ? ' (Ref: ' + payment.reference + ')' : ''));

    if (payment.notes) {
      lines.push('*Notas:* ' + payment.notes);
    }

    lines.push('');
    lines.push('Gracias por tu pago. — ' + ctx.landlordName);

    return lines.join('\n');
  }

  function sanitizePhoneForWhatsApp(phone) {
    return String(phone || '').replace(/[^\d]/g, '');
  }

  function buildWhatsAppUrl(state, payment) {
    var ctx = resolveReceiptContext(state, payment);
    var message = buildWhatsAppMessage(state, payment);
    var digits = sanitizePhoneForWhatsApp(ctx.tenantPhone);
    var encoded = encodeURIComponent(message);

    if (digits.length >= 6) {
      return 'https://wa.me/' + digits + '?text=' + encoded;
    }
    return 'https://wa.me/?text=' + encoded;
  }

  function printReceipt(state, payment) {
    var printArea = document.getElementById('print-receipt-area');
    if (!printArea) return;

    printArea.innerHTML = buildReceiptHtml(state, payment);

    var previousTitle = document.title;
    var safeNum = String(payment.receiptNumber || 'recibo').replace(/[^\w-]/g, '_');
    var safePeriod = String(payment.period || '').replace(/[^\w-]/g, '_');
    document.title = 'Recibo_' + safeNum + (safePeriod ? '_' + safePeriod : '');

    window.print();

    setTimeout(function () {
      document.title = previousTitle;
    }, 500);
  }

  global.ReceiptsManager = {
    escapeHtml: escapeHtml,
    formatReceiptNumber: formatReceiptNumber,
    getPaymentById: getPaymentById,
    upsertPayment: upsertPayment,
    deletePayment: deletePayment,
    resolveReceiptContext: resolveReceiptContext,
    buildReceiptHtml: buildReceiptHtml,
    buildWhatsAppMessage: buildWhatsAppMessage,
    buildWhatsAppUrl: buildWhatsAppUrl,
    printReceipt: printReceipt
  };
})(window);
