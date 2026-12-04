import { pool } from '../config/db.js';
import { createAuditLog } from '../repositories/auditLogs.js';
import { findById as findInvoiceById, lockById as lockInvoiceById } from '../repositories/invoices.js';
import {
  create as insertPayment,
  findAllByCompany,
  findById,
  findByInvoiceId,
  lockById,
  sumRecordedByInvoice,
  voidPayment as voidPaymentRecord,
} from '../repositories/payments.js';
import { todayInOuagadougou } from '../utils/dates.js';
import { AppError, conflict } from '../utils/errors.js';
import { parseCreatePayment, parseVoidPayment } from '../validators/payments.js';

function tenant(context) {
  return {
    companyId: context.user.companyId,
    userId: context.user.id,
    ip: context.ip ?? null,
  };
}

function paymentNotFound() {
  return new AppError(404, 'NOT_FOUND', 'Paiement introuvable.');
}

function invoiceNotFound() {
  return new AppError(404, 'NOT_FOUND', 'Facture introuvable.');
}

export async function listPayments(filters, context) {
  return findAllByCompany(pool, tenant(context).companyId, filters);
}

export async function getInvoicePayments(invoiceId, context) {
  const { companyId } = tenant(context);
  const invoice = await findInvoiceById(pool, companyId, invoiceId);

  if (!invoice) throw invoiceNotFound();

  return findByInvoiceId(pool, companyId, invoiceId);
}

export async function recordPayment(invoiceId, data, context) {
  const payload = parseCreatePayment(data);
  const { companyId, userId, ip } = tenant(context);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const invoice = await lockInvoiceById(conn, companyId, invoiceId);
    if (!invoice) throw invoiceNotFound();

    if (invoice.status !== 'issued') {
      throw conflict('Seule une facture émise peut recevoir un paiement.');
    }

    const paidTotal = await sumRecordedByInvoice(conn, companyId, invoiceId);
    const amount = BigInt(payload.amount);

    if (BigInt(paidTotal) + amount > BigInt(invoice.total)) {
      throw conflict('Le montant dépasse le solde restant de la facture.');
    }

    const paymentId = await insertPayment(conn, companyId, invoiceId, userId, {
      amount: payload.amount,
      method: payload.method,
      reference: payload.reference ?? null,
      paidAt: payload.paid_at ?? todayInOuagadougou(),
      notes: payload.notes ?? null,
    });

    await createAuditLog(conn, {
      companyId,
      userId,
      action: 'payment.record',
      entityType: 'payment',
      entityId: paymentId,
      metadata: { invoiceId, amount: payload.amount, method: payload.method },
      ip,
    });

    await conn.commit();

    return findById(pool, companyId, paymentId);
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function voidPayment(paymentId, data, context) {
  const payload = parseVoidPayment(data);
  const { companyId, userId, ip } = tenant(context);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const locked = await lockById(conn, companyId, paymentId);
    if (!locked) throw paymentNotFound();
    if (locked.status !== 'recorded') {
      throw conflict('Ce paiement est déjà annulé.');
    }

    const updated = await voidPaymentRecord(conn, companyId, paymentId, {
      userId,
      reason: payload.reason,
    });
    if (!updated) {
      throw conflict('Le paiement a été modifié entre-temps.');
    }

    await createAuditLog(conn, {
      companyId,
      userId,
      action: 'payment.void',
      entityType: 'payment',
      entityId: paymentId,
      metadata: { reason: payload.reason },
      ip,
    });

    await conn.commit();

    return findById(pool, companyId, paymentId);
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}
