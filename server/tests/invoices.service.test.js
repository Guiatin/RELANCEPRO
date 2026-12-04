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

vi.mock('../src/repositories/invoices.js', () => ({
  cancel: vi.fn(),
  create: vi.fn(),
  findAllByCompany: vi.fn(),
  findById: vi.fn(),
  findByQuoteId: vi.fn(),
  issue: vi.fn(),
  lockById: vi.fn(),
  replaceItems: vi.fn(),
  softDelete: vi.fn(),
  updateHeader: vi.fn(),
}));

vi.mock('../src/repositories/quotes.js', () => ({
  findById: vi.fn(),
  markConverted: vi.fn(),
}));

vi.mock('../src/repositories/clients.js', () => ({ findById: vi.fn() }));
vi.mock('../src/repositories/companies.js', () => ({ findSettingsById: vi.fn() }));
vi.mock('../src/repositories/documentSequences.js', () => ({
  nextSequenceValue: vi.fn(),
  formatDocumentNumber: vi.fn(),
}));
vi.mock('../src/repositories/products.js', () => ({ findExistingIds: vi.fn() }));
vi.mock('../src/repositories/auditLogs.js', () => ({ createAuditLog: vi.fn() }));

import { pool } from '../src/config/db.js';
import { createAuditLog } from '../src/repositories/auditLogs.js';
import { findById as findClientById } from '../src/repositories/clients.js';
import { findSettingsById } from '../src/repositories/companies.js';
import { formatDocumentNumber, nextSequenceValue } from '../src/repositories/documentSequences.js';
import * as invoicesRepository from '../src/repositories/invoices.js';
import { findExistingIds as findExistingProductIds } from '../src/repositories/products.js';
import * as quotesRepository from '../src/repositories/quotes.js';
import {
  cancelInvoice,
  convertQuote,
  createInvoice,
  deleteInvoice,
  getInvoice,
  issueInvoice,
  listInvoices,
  updateInvoice,
} from '../src/services/invoices.js';

const CONTEXT = { user: { id: '7', companyId: '3' }, ip: '127.0.0.1' };

const CLIENT = {
  id: '5',
  name: 'Awa',
  contactName: null,
  email: null,
  phone: null,
  whatsapp: null,
  address: null,
  city: null,
};

const COMPANY = {
  id: '3',
  name: 'Alpha',
  legalName: null,
  taxId: null,
  tradeRegister: null,
  email: null,
  phone: null,
  address: null,
  city: null,
  country: 'BF',
  currency: 'XOF',
  logoPath: null,
  invoicePrefix: 'FAC',
  paymentTermsDays: 30,
  taxExemptionMention: null,
  documentFooter: null,
};

const INVOICE = {
  id: '42',
  companyId: '3',
  clientId: '5',
  clientName: 'Awa',
  quoteId: null,
  status: 'draft',
  number: null,
  dueDate: null,
  items: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  pool.getConnection.mockResolvedValue(conn);
  invoicesRepository.lockById.mockResolvedValue({ id: '42', status: 'draft' });
  invoicesRepository.replaceItems.mockResolvedValue(true);
  invoicesRepository.updateHeader.mockResolvedValue(0);
  invoicesRepository.softDelete.mockResolvedValue(true);
});

describe('listInvoices / getInvoice', () => {
  it('transmet le companyId du contexte', async () => {
    const result = { data: [INVOICE], total: 1 };
    invoicesRepository.findAllByCompany.mockResolvedValue(result);

    expect(await listInvoices({ status: 'draft' }, CONTEXT)).toBe(result);
    expect(invoicesRepository.findAllByCompany).toHaveBeenCalledWith(pool, '3', {
      status: 'draft',
    });
  });

  it('renvoie 404 si la facture est introuvable', async () => {
    invoicesRepository.findById.mockResolvedValue(null);

    await expect(getInvoice('42', CONTEXT)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });
});

describe('createInvoice', () => {
  it('crée un brouillon, calcule les totaux et journalise', async () => {
    findClientById.mockResolvedValue(CLIENT);
    invoicesRepository.create.mockResolvedValue('42');
    invoicesRepository.findById.mockResolvedValue({ ...INVOICE, items: [] });

    await createInvoice(
      {
        client_id: '5',
        items: [
          {
            description: 'Prestation',
            quantity: '2',
            unit_price: 1000,
            tax_rate: '18',
          },
        ],
      },
      CONTEXT,
    );

    expect(invoicesRepository.create).toHaveBeenCalledWith(
      conn,
      '3',
      '7',
      expect.objectContaining({
        clientId: '5',
        subtotal: 2000,
        discountTotal: 0,
        taxTotal: 360,
        total: 2360,
      }),
    );
    expect(invoicesRepository.replaceItems).toHaveBeenCalledWith(conn, '3', '42', [
      expect.objectContaining({ lineSubtotal: 2000, lineTax: 360, lineTotal: 2360 }),
    ]);
    expect(createAuditLog).toHaveBeenCalledWith(
      conn,
      expect.objectContaining({ action: 'invoice.create', entityId: '42' }),
    );
    expect(conn.commit).toHaveBeenCalled();
  });

  it('refuse un client d’une autre entreprise', async () => {
    findClientById.mockResolvedValue(null);

    await expect(createInvoice({ client_id: '5', items: [] }, CONTEXT)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });

    expect(invoicesRepository.create).not.toHaveBeenCalled();
    expect(conn.rollback).toHaveBeenCalled();
  });

  it('refuse un produit introuvable', async () => {
    findClientById.mockResolvedValue(CLIENT);
    findExistingProductIds.mockResolvedValue(new Set());

    await expect(
      createInvoice(
        {
          client_id: '5',
          items: [
            {
              product_id: '99',
              description: 'Prestation',
              quantity: 1,
              unit_price: 1000,
              tax_rate: '18',
            },
          ],
        },
        CONTEXT,
      ),
    ).rejects.toMatchObject({
      status: 422,
      details: expect.arrayContaining([expect.objectContaining({ field: 'items.0.product_id' })]),
    });
  });
});

describe('updateInvoice', () => {
  it('accepte une modification sans changement réel', async () => {
    invoicesRepository.findById.mockResolvedValue({ ...INVOICE, notes: 'Merci' });

    const result = await updateInvoice('42', { notes: 'Merci' }, CONTEXT);

    expect(result).toMatchObject({ id: '42', notes: 'Merci' });
    expect(invoicesRepository.updateHeader).toHaveBeenCalledWith(conn, '3', '42', {
      notes: 'Merci',
    });
    expect(conn.commit).toHaveBeenCalled();
  });

  it('refuse de modifier une facture non brouillon', async () => {
    invoicesRepository.lockById.mockResolvedValue({ id: '42', status: 'issued' });

    await expect(updateInvoice('42', { notes: 'x' }, CONTEXT)).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });

    expect(invoicesRepository.updateHeader).not.toHaveBeenCalled();
    expect(conn.rollback).toHaveBeenCalled();
  });

  it('échoue si les lignes ne peuvent pas être remplacées', async () => {
    invoicesRepository.replaceItems.mockResolvedValue(false);

    await expect(
      updateInvoice(
        '42',
        {
          items: [{ description: 'Prestation', quantity: '1', unit_price: 1000, tax_rate: '18' }],
        },
        CONTEXT,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

    expect(createAuditLog).not.toHaveBeenCalled();
    expect(conn.rollback).toHaveBeenCalled();
  });
});

describe('deleteInvoice', () => {
  it('supprime un brouillon', async () => {
    await deleteInvoice('42', CONTEXT);

    expect(invoicesRepository.softDelete).toHaveBeenCalledWith(conn, '3', '42');
    expect(createAuditLog).toHaveBeenCalledWith(
      conn,
      expect.objectContaining({ action: 'invoice.delete', entityId: '42' }),
    );
    expect(conn.commit).toHaveBeenCalled();
  });

  it('refuse de supprimer une facture non brouillon', async () => {
    invoicesRepository.lockById.mockResolvedValue({ id: '42', status: 'issued' });

    await expect(deleteInvoice('42', CONTEXT)).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });

    expect(invoicesRepository.softDelete).not.toHaveBeenCalled();
    expect(conn.rollback).toHaveBeenCalled();
  });

  it('échoue si la suppression n’a pas eu lieu', async () => {
    invoicesRepository.softDelete.mockResolvedValue(false);

    await expect(deleteInvoice('42', CONTEXT)).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });

    expect(createAuditLog).not.toHaveBeenCalled();
    expect(conn.rollback).toHaveBeenCalled();
  });
});

describe('issueInvoice', () => {
  it('attribue un numéro, calcule l’échéance et fige les instantanés', async () => {
    invoicesRepository.findById.mockResolvedValue({
      ...INVOICE,
      items: [{ id: '1', description: 'Prestation' }],
    });
    findSettingsById.mockResolvedValue(COMPANY);
    findClientById.mockResolvedValue(CLIENT);
    nextSequenceValue.mockResolvedValue(1);
    formatDocumentNumber.mockReturnValue('FAC-2026-0001');
    invoicesRepository.issue.mockResolvedValue(true);

    await issueInvoice('42', CONTEXT);

    expect(nextSequenceValue).toHaveBeenCalledWith(conn, '3', 'invoice', expect.any(Number));
    expect(invoicesRepository.issue).toHaveBeenCalledWith(
      conn,
      '3',
      '42',
      expect.objectContaining({
        number: 'FAC-2026-0001',
        issueDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        dueDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        clientSnapshot: expect.objectContaining({ name: 'Awa' }),
        issuerSnapshot: expect.objectContaining({ name: 'Alpha' }),
      }),
    );
    expect(conn.commit).toHaveBeenCalled();
  });

  it('refuse une facture sans ligne', async () => {
    invoicesRepository.findById.mockResolvedValue({ ...INVOICE, items: [] });

    await expect(issueInvoice('42', CONTEXT)).rejects.toMatchObject({
      status: 422,
      code: 'VALIDATION_ERROR',
    });
    expect(invoicesRepository.issue).not.toHaveBeenCalled();
  });

  it('refuse une facture déjà émise', async () => {
    invoicesRepository.lockById.mockResolvedValue({ id: '42', status: 'issued' });

    await expect(issueInvoice('42', CONTEXT)).rejects.toMatchObject({ status: 409 });
  });

  it('refuse une échéance antérieure à la date d’émission', async () => {
    invoicesRepository.findById.mockResolvedValue({
      ...INVOICE,
      dueDate: '2000-01-01',
      items: [{}],
    });
    findSettingsById.mockResolvedValue(COMPANY);
    findClientById.mockResolvedValue(CLIENT);

    await expect(issueInvoice('42', CONTEXT)).rejects.toMatchObject({
      status: 422,
      details: expect.arrayContaining([expect.objectContaining({ field: 'due_date' })]),
    });
  });
});

describe('cancelInvoice', () => {
  it('annule une facture émise', async () => {
    invoicesRepository.findById.mockResolvedValue({ ...INVOICE, status: 'issued' });
    invoicesRepository.cancel.mockResolvedValue(true);

    await cancelInvoice('42', { reason: 'Erreur de saisie' }, CONTEXT);

    expect(invoicesRepository.cancel).toHaveBeenCalledWith(conn, '3', '42', {
      reason: 'Erreur de saisie',
    });
    expect(createAuditLog).toHaveBeenCalledWith(
      conn,
      expect.objectContaining({ action: 'invoice.cancel' }),
    );
    expect(conn.commit).toHaveBeenCalled();
  });

  it('refuse d’annuler un brouillon', async () => {
    invoicesRepository.findById.mockResolvedValue({ ...INVOICE, status: 'draft' });

    await expect(cancelInvoice('42', { reason: 'Erreur' }, CONTEXT)).rejects.toMatchObject({
      status: 409,
    });
  });
});

describe('convertQuote', () => {
  it('crée une facture brouillon et marque le devis converti', async () => {
    quotesRepository.findById.mockResolvedValue({
      ...INVOICE,
      id: '8',
      status: 'sent',
      notes: 'Merci',
      terms: null,
      clientReference: 'PO-1',
      items: [
        {
          productId: null,
          description: 'Prestation',
          quantity: '2.00',
          unit: 'heure',
          unitPrice: 1000,
          discountRate: '0.00',
          taxRate: '18.00',
          taxExemptionCode: null,
          taxExemptionReason: null,
          lineSubtotal: 2000,
          lineDiscount: 0,
          lineTax: 360,
          lineTotal: 2360,
        },
      ],
    });
    invoicesRepository.findByQuoteId.mockResolvedValue(null);
    invoicesRepository.create.mockResolvedValue('42');
    quotesRepository.markConverted.mockResolvedValue(true);
    invoicesRepository.findById.mockResolvedValue({ ...INVOICE, quoteId: '8' });

    const result = await convertQuote('8', CONTEXT);

    expect(invoicesRepository.create).toHaveBeenCalledWith(
      conn,
      '3',
      '7',
      expect.objectContaining({
        clientId: '5',
        quoteId: '8',
        clientReference: 'PO-1',
        total: 2360,
      }),
    );
    expect(quotesRepository.markConverted).toHaveBeenCalledWith(conn, '3', '8');
    expect(result.quoteId).toBe('8');
    expect(conn.commit).toHaveBeenCalled();
  });

  it('refuse un devis brouillon', async () => {
    quotesRepository.findById.mockResolvedValue({ ...INVOICE, status: 'draft', items: [] });

    await expect(convertQuote('8', CONTEXT)).rejects.toMatchObject({ status: 409 });
  });

  it('refuse un devis déjà converti', async () => {
    quotesRepository.findById.mockResolvedValue({ ...INVOICE, status: 'converted', items: [] });

    await expect(convertQuote('8', CONTEXT)).rejects.toMatchObject({ status: 409 });
  });

  it('refuse un devis refusé', async () => {
    quotesRepository.findById.mockResolvedValue({ ...INVOICE, status: 'refused', items: [] });

    await expect(convertQuote('8', CONTEXT)).rejects.toMatchObject({ status: 409 });
  });

  it('refuse si une facture existe déjà pour ce devis', async () => {
    quotesRepository.findById.mockResolvedValue({ ...INVOICE, status: 'sent', items: [] });
    invoicesRepository.findByQuoteId.mockResolvedValue({ id: '99' });

    await expect(convertQuote('8', CONTEXT)).rejects.toMatchObject({ status: 409 });
  });
});
