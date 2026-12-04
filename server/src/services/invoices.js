import { pool } from '../config/db.js';
import { createAuditLog } from '../repositories/auditLogs.js';
import { findById as findClientById } from '../repositories/clients.js';
import { findSettingsById } from '../repositories/companies.js';
import { formatDocumentNumber, nextSequenceValue } from '../repositories/documentSequences.js';
import {
  cancel as cancelInvoiceRecord,
  create as insertInvoice,
  findAllByCompany,
  findById,
  findByQuoteId,
  issue as issueInvoiceRecord,
  lockById,
  replaceItems,
  softDelete,
  updateHeader,
} from '../repositories/invoices.js';
import { findExistingIds as findExistingProductIds } from '../repositories/products.js';
import {
  findById as findQuoteById,
  markConverted as markQuoteConverted,
} from '../repositories/quotes.js';
import { buildInvoicePdf } from '../templates/invoicePdf.js';
import { addDays, todayInOuagadougou } from '../utils/dates.js';
import { AppError, conflict, validationError } from '../utils/errors.js';
import { MAX_AMOUNT, computeLine, computeTotals } from '../utils/money.js';
import { storage } from '../utils/storage/index.js';
import {
  parseCancelInvoice,
  parseCreateInvoice,
  parseUpdateInvoice,
} from '../validators/invoices.js';

function tenant(context) {
  return {
    companyId: context.user.companyId,
    userId: context.user.id,
    ip: context.ip ?? null,
  };
}

function invoiceNotFound() {
  return new AppError(404, 'NOT_FOUND', 'Facture introuvable.');
}

function quoteNotFound() {
  return new AppError(404, 'NOT_FOUND', 'Devis introuvable.');
}

function clientNotFound() {
  return new AppError(404, 'NOT_FOUND', 'Client introuvable.');
}

function assertTotalsWithinBounds(totals) {
  const values = [totals.subtotal, totals.discountTotal, totals.taxTotal, totals.total];

  if (values.some((value) => value > MAX_AMOUNT)) {
    throw validationError([
      {
        field: 'items',
        message: 'Le total de la facture ne doit pas dépasser 999 999 999 999 FCFA.',
      },
    ]);
  }
}

function buildItems(rawItems) {
  return rawItems.map((item) => {
    const line = computeLine({
      quantity: item.quantity,
      unitPrice: item.unit_price,
      discountRate: item.discount_rate,
      taxRate: item.tax_rate,
    });

    return {
      productId: item.product_id ?? null,
      description: item.description,
      quantity: item.quantity,
      unit: item.unit ?? null,
      unitPrice: item.unit_price,
      discountRate: item.discount_rate,
      taxRate: item.tax_rate,
      taxExemptionCode: item.tax_exemption_code ?? null,
      taxExemptionReason: item.tax_exemption_reason ?? null,
      ...line,
    };
  });
}

async function assertProductsExist(conn, companyId, items) {
  const productIds = [...new Set(items.map((item) => item.productId).filter(Boolean))];

  if (productIds.length === 0) return;

  const existing = await findExistingProductIds(conn, companyId, productIds);

  items.forEach((item, index) => {
    if (item.productId && !existing.has(item.productId)) {
      throw validationError([
        { field: `items.${index}.product_id`, message: 'Produit introuvable.' },
      ]);
    }
  });
}

function buildClientSnapshot(client) {
  return {
    name: client.name,
    contactName: client.contactName,
    email: client.email,
    phone: client.phone,
    whatsapp: client.whatsapp,
    address: client.address,
    city: client.city,
  };
}

function buildIssuerSnapshot(company) {
  return {
    name: company.name,
    legalName: company.legalName,
    taxId: company.taxId,
    tradeRegister: company.tradeRegister,
    email: company.email,
    phone: company.phone,
    address: company.address,
    city: company.city,
    country: company.country,
    currency: company.currency,
    logoPath: company.logoPath,
    taxExemptionMention: company.taxExemptionMention,
    documentFooter: company.documentFooter,
  };
}

async function loadLogo(logoPath) {
  if (!logoPath) return null;

  try {
    return await storage.get(logoPath);
  } catch {
    return null;
  }
}

export async function listInvoices(filters, context) {
  return findAllByCompany(pool, tenant(context).companyId, filters);
}

export async function getInvoice(invoiceId, context) {
  const invoice = await findById(pool, tenant(context).companyId, invoiceId);

  if (!invoice) throw invoiceNotFound();

  return invoice;
}

export async function getInvoicePdf(invoiceId, context) {
  const { companyId } = tenant(context);
  const invoice = await findById(pool, companyId, invoiceId);

  if (!invoice) throw invoiceNotFound();

  const company = await findSettingsById(pool, companyId);
  if (!company) {
    throw new AppError(404, 'NOT_FOUND', 'Entreprise introuvable.');
  }

  const issuer = invoice.issuerSnapshot ?? buildIssuerSnapshot(company);
  const client =
    invoice.clientSnapshot ?? (await findClientById(pool, companyId, invoice.clientId));

  if (!client) throw clientNotFound();

  const logo = await loadLogo(issuer.logoPath);

  return { invoice, doc: buildInvoicePdf({ invoice, client, issuer, logo }) };
}

export async function createInvoice(data, context) {
  const payload = parseCreateInvoice(data);
  const { companyId, userId, ip } = tenant(context);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const client = await findClientById(conn, companyId, payload.client_id);
    if (!client) throw clientNotFound();

    const items = buildItems(payload.items ?? []);
    await assertProductsExist(conn, companyId, items);

    const totals = computeTotals(items);
    assertTotalsWithinBounds(totals);

    const invoiceId = await insertInvoice(conn, companyId, userId, {
      clientId: payload.client_id,
      notes: payload.notes ?? null,
      terms: payload.terms ?? null,
      clientReference: payload.client_reference ?? null,
      dueDate: payload.due_date ?? null,
      ...totals,
    });

    if (items.length > 0) {
      const replaced = await replaceItems(conn, companyId, invoiceId, items);
      if (!replaced) {
        throw conflict('La facture a été modifiée entre-temps.');
      }
    }

    await createAuditLog(conn, {
      companyId,
      userId,
      action: 'invoice.create',
      entityType: 'invoice',
      entityId: invoiceId,
      metadata: { clientId: payload.client_id },
      ip,
    });

    await conn.commit();

    return findById(pool, companyId, invoiceId);
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function updateInvoice(invoiceId, data, context) {
  const payload = parseUpdateInvoice(data);
  const { companyId, userId, ip } = tenant(context);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const locked = await lockById(conn, companyId, invoiceId);
    if (!locked) throw invoiceNotFound();
    if (locked.status !== 'draft') {
      throw conflict('Seule une facture en brouillon peut être modifiée.');
    }

    if (payload.client_id !== undefined) {
      const client = await findClientById(conn, companyId, payload.client_id);
      if (!client) throw clientNotFound();
    }

    const header = {};

    if (payload.client_id !== undefined) header.clientId = payload.client_id;
    if (payload.notes !== undefined) header.notes = payload.notes;
    if (payload.terms !== undefined) header.terms = payload.terms;
    if (payload.client_reference !== undefined) {
      header.clientReference = payload.client_reference;
    }
    if (payload.due_date !== undefined) header.dueDate = payload.due_date;

    let items = null;

    if (payload.items !== undefined) {
      items = buildItems(payload.items);
      await assertProductsExist(conn, companyId, items);

      const totals = computeTotals(items);
      assertTotalsWithinBounds(totals);
      Object.assign(header, totals);
    }

    await updateHeader(conn, companyId, invoiceId, header);

    if (items !== null) {
      const replaced = await replaceItems(conn, companyId, invoiceId, items);
      if (!replaced) {
        throw conflict('La facture a été modifiée entre-temps.');
      }
    }

    await createAuditLog(conn, {
      companyId,
      userId,
      action: 'invoice.update',
      entityType: 'invoice',
      entityId: invoiceId,
      ip,
    });

    await conn.commit();

    return findById(pool, companyId, invoiceId);
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function deleteInvoice(invoiceId, context) {
  const { companyId, userId, ip } = tenant(context);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const locked = await lockById(conn, companyId, invoiceId);
    if (!locked) throw invoiceNotFound();
    if (locked.status !== 'draft') {
      throw conflict('Seule une facture en brouillon peut être supprimée.');
    }

    const deleted = await softDelete(conn, companyId, invoiceId);
    if (!deleted) {
      throw conflict('La facture a été modifiée entre-temps.');
    }

    await createAuditLog(conn, {
      companyId,
      userId,
      action: 'invoice.delete',
      entityType: 'invoice',
      entityId: invoiceId,
      ip,
    });

    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function issueInvoice(invoiceId, context) {
  const { companyId, userId, ip } = tenant(context);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const locked = await lockById(conn, companyId, invoiceId);
    if (!locked) throw invoiceNotFound();
    if (locked.status !== 'draft') {
      throw conflict('Seule une facture en brouillon peut être émise.');
    }

    const invoice = await findById(conn, companyId, invoiceId);
    if (!invoice) throw invoiceNotFound();
    if (invoice.items.length === 0) {
      throw validationError([
        { field: 'items', message: 'Au moins une ligne est requise pour émettre la facture.' },
      ]);
    }

    const company = await findSettingsById(conn, companyId);
    if (!company) {
      throw new AppError(404, 'NOT_FOUND', 'Entreprise introuvable.');
    }

    const client = await findClientById(conn, companyId, invoice.clientId);
    if (!client) throw clientNotFound();

    const issueDate = todayInOuagadougou();

    if (invoice.dueDate && invoice.dueDate < issueDate) {
      throw validationError([
        {
          field: 'due_date',
          message: "L'échéance ne peut pas précéder la date d'émission.",
        },
      ]);
    }

    const dueDate = invoice.dueDate ?? addDays(issueDate, company.paymentTermsDays);
    const period = Number(issueDate.slice(0, 4));
    const sequence = await nextSequenceValue(conn, companyId, 'invoice', period);
    const number = formatDocumentNumber(company.invoicePrefix, period, sequence);

    const updated = await issueInvoiceRecord(conn, companyId, invoiceId, {
      number,
      issueDate,
      dueDate,
      clientSnapshot: buildClientSnapshot(client),
      issuerSnapshot: buildIssuerSnapshot(company),
    });

    if (!updated) {
      throw conflict('La facture a été modifiée entre-temps.');
    }

    await createAuditLog(conn, {
      companyId,
      userId,
      action: 'invoice.issue',
      entityType: 'invoice',
      entityId: invoiceId,
      metadata: { number },
      ip,
    });

    await conn.commit();

    return findById(pool, companyId, invoiceId);
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function cancelInvoice(invoiceId, data, context) {
  const payload = parseCancelInvoice(data);
  const { companyId, userId, ip } = tenant(context);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const invoice = await findById(conn, companyId, invoiceId);
    if (!invoice) throw invoiceNotFound();
    if (invoice.status !== 'issued') {
      throw conflict('Seule une facture émise peut être annulée.');
    }

    const cancelled = await cancelInvoiceRecord(conn, companyId, invoiceId, {
      reason: payload.reason,
    });

    if (!cancelled) {
      throw conflict('La facture a été modifiée entre-temps.');
    }

    await createAuditLog(conn, {
      companyId,
      userId,
      action: 'invoice.cancel',
      entityType: 'invoice',
      entityId: invoiceId,
      metadata: { reason: payload.reason },
      ip,
    });

    await conn.commit();

    return findById(pool, companyId, invoiceId);
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function convertQuote(quoteId, context) {
  const { companyId, userId, ip } = tenant(context);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const quote = await findQuoteById(conn, companyId, quoteId);
    if (!quote) throw quoteNotFound();

    if (quote.status === 'draft') {
      throw conflict('Seul un devis envoyé ou accepté peut être converti en facture.');
    }
    if (quote.status === 'refused') {
      throw conflict('Un devis refusé ne peut pas être converti.');
    }
    if (quote.status === 'converted') {
      throw conflict('Ce devis a déjà été converti.');
    }

    const existing = await findByQuoteId(conn, companyId, quoteId);
    if (existing) {
      throw conflict('Ce devis a déjà une facture associée.');
    }

    const items = quote.items.map((item) => ({
      productId: item.productId,
      description: item.description,
      quantity: item.quantity,
      unit: item.unit,
      unitPrice: item.unitPrice,
      discountRate: item.discountRate,
      taxRate: item.taxRate,
      taxExemptionCode: item.taxExemptionCode,
      taxExemptionReason: item.taxExemptionReason,
      lineSubtotal: item.lineSubtotal,
      lineDiscount: item.lineDiscount,
      lineTax: item.lineTax,
      lineTotal: item.lineTotal,
    }));

    const totals = computeTotals(items);
    assertTotalsWithinBounds(totals);

    const invoiceId = await insertInvoice(conn, companyId, userId, {
      clientId: quote.clientId,
      quoteId,
      notes: quote.notes,
      terms: quote.terms,
      clientReference: quote.clientReference,
      ...totals,
    });

    if (items.length > 0) {
      const replaced = await replaceItems(conn, companyId, invoiceId, items);
      if (!replaced) {
        throw conflict('La facture a été modifiée entre-temps.');
      }
    }

    const converted = await markQuoteConverted(conn, companyId, quoteId);
    if (!converted) {
      throw conflict('Le devis a été modifié entre-temps.');
    }

    await createAuditLog(conn, {
      companyId,
      userId,
      action: 'quote.convert',
      entityType: 'quote',
      entityId: quoteId,
      metadata: { invoiceId },
      ip,
    });

    await conn.commit();

    return findById(pool, companyId, invoiceId);
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}
