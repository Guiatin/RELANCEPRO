import { beforeEach, describe, expect, it, vi } from 'vitest';

const conn = {
  beginTransaction: vi.fn(),
  commit: vi.fn(),
  rollback: vi.fn(),
  release: vi.fn(),
};

vi.mock('../src/config/db.js', () => ({
  pool: { getConnection: vi.fn(), execute: vi.fn() },
}));

vi.mock('../src/repositories/payments.js', () => ({
  create: vi.fn(),
  findAllByCompany: vi.fn(),
  findById: vi.fn(),
  findByInvoiceId: vi.fn(),
  lockById: vi.fn(),
  sumRecordedByInvoice: vi.fn(),
  voidPayment: vi.fn(),
}));

vi.mock('../src/repositories/invoices.js', () => ({
  findById: vi.fn(),
  lockById: vi.fn(),
}));

vi.mock('../src/repositories/auditLogs.js', () => ({ createAuditLog: vi.fn() }));

import { pool } from '../src/config/db.js';
import { createAuditLog } from '../src/repositories/auditLogs.js';
import * as invoicesRepository from '../src/repositories/invoices.js';
import * as paymentsRepository from '../src/repositories/payments.js';
import {
  getInvoicePayments,
  listPayments,
  recordPayment,
  voidPayment,
} from '../src/services/payments.js';

const CONTEXT = { user: { id: '7', companyId: '3' }, ip: '127.0.0.1' };

const INVOICE = { id: '42', status: 'issued', total: 2360 };

const PAYMENT = {
  id: '9',
  companyId: '3',
  invoiceId: '42',
  amount: 1000,
  method: 'cash',
  status: 'recorded',
};

beforeEach(() => {
  vi.clearAllMocks();
  pool.getConnection.mockResolvedValue(conn);
  invoicesRepository.lockById.mockResolvedValue(INVOICE);
  paymentsRepository.sumRecordedByInvoice.mockResolvedValue(0);
  paymentsRepository.create.mockResolvedValue('9');
  paymentsRepository.findById.mockResolvedValue(PAYMENT);
  paymentsRepository.lockById.mockResolvedValue({ id: '9', status: 'recorded' });
  paymentsRepository.voidPayment.mockResolvedValue(true);
});

describe('listPayments / getInvoicePayments', () => {
  it('transmet le companyId du contexte', async () => {
    const result = { data: [PAYMENT], total: 1 };
    paymentsRepository.findAllByCompany.mockResolvedValue(result);

    expect(await listPayments({ method: 'cash' }, CONTEXT)).toBe(result);
    expect(paymentsRepository.findAllByCompany).toHaveBeenCalledWith(pool, '3', {
      method: 'cash',
    });
  });

  it('renvoie 404 si la facture est introuvable', async () => {
    invoicesRepository.findById.mockResolvedValue(null);

    await expect(getInvoicePayments('42', CONTEXT)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });
});

describe('recordPayment', () => {
  it('enregistre un paiement et journalise', async () => {
    const result = await recordPayment('42', { amount: 1000, method: 'cash' }, CONTEXT);

    expect(result).toBe(PAYMENT);
    expect(paymentsRepository.create).toHaveBeenCalledWith(
      conn,
      '3',
      '42',
      '7',
      expect.objectContaining({ amount: 1000, method: 'cash' }),
    );
    expect(paymentsRepository.create.mock.calls[0][4].paidAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(createAuditLog).toHaveBeenCalledWith(
      conn,
      expect.objectContaining({ action: 'payment.record', entityId: '9' }),
    );
    expect(conn.commit).toHaveBeenCalled();
  });

  it('accepte un paiement qui solde exactement la facture', async () => {
    paymentsRepository.sumRecordedByInvoice.mockResolvedValue(1360);

    await recordPayment('42', { amount: 1000, method: 'cash' }, CONTEXT);

    expect(paymentsRepository.create).toHaveBeenCalled();
  });

  it('refuse un paiement qui dépasse le solde restant', async () => {
    paymentsRepository.sumRecordedByInvoice.mockResolvedValue(2000);

    await expect(
      recordPayment('42', { amount: 400, method: 'cash' }, CONTEXT),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

    expect(paymentsRepository.create).not.toHaveBeenCalled();
    expect(conn.rollback).toHaveBeenCalled();
  });

  it('refuse un paiement sur une facture brouillon ou annulée', async () => {
    invoicesRepository.lockById.mockResolvedValue({ ...INVOICE, status: 'draft' });

    await expect(
      recordPayment('42', { amount: 1000, method: 'cash' }, CONTEXT),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

    invoicesRepository.lockById.mockResolvedValue({ ...INVOICE, status: 'cancelled' });

    await expect(
      recordPayment('42', { amount: 1000, method: 'cash' }, CONTEXT),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
  });

  it('refuse un montant nul ou négatif', async () => {
    await expect(
      recordPayment('42', { amount: 0, method: 'cash' }, CONTEXT),
    ).rejects.toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });

    expect(invoicesRepository.lockById).not.toHaveBeenCalled();
  });

  it('refuse un moyen de paiement inconnu', async () => {
    await expect(
      recordPayment('42', { amount: 1000, method: 'bitcoin' }, CONTEXT),
    ).rejects.toMatchObject({ status: 422 });
  });
});

describe('voidPayment', () => {
  it('annule un paiement motivé et journalise', async () => {
    const result = await voidPayment('9', { reason: 'Erreur de saisie' }, CONTEXT);

    expect(result).toBe(PAYMENT);
    expect(paymentsRepository.voidPayment).toHaveBeenCalledWith(conn, '3', '9', {
      userId: '7',
      reason: 'Erreur de saisie',
    });
    expect(createAuditLog).toHaveBeenCalledWith(
      conn,
      expect.objectContaining({ action: 'payment.void' }),
    );
    expect(conn.commit).toHaveBeenCalled();
  });

  it('refuse un paiement déjà annulé', async () => {
    paymentsRepository.lockById.mockResolvedValue({ id: '9', status: 'voided' });

    await expect(voidPayment('9', { reason: 'Encore' }, CONTEXT)).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });

    expect(paymentsRepository.voidPayment).not.toHaveBeenCalled();
  });

  it('renvoie 404 si le paiement est introuvable', async () => {
    paymentsRepository.lockById.mockResolvedValue(null);

    await expect(voidPayment('9', { reason: 'Erreur' }, CONTEXT)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('exige un motif', async () => {
    await expect(voidPayment('9', { reason: '   ' }, CONTEXT)).rejects.toMatchObject({
      status: 422,
    });

    expect(paymentsRepository.lockById).not.toHaveBeenCalled();
  });
});
