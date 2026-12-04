import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/config/db.js';
import { runMigrations } from '../src/db/migrate.js';
import { formatDocumentNumber, nextSequenceValue } from '../src/repositories/documentSequences.js';
import {
  cancel,
  create,
  findAllByCompany,
  findById,
  findByQuoteId,
  issue,
  replaceItems,
  softDelete,
  updateHeader,
} from '../src/repositories/invoices.js';
import { create as createQuote } from '../src/repositories/quotes.js';

async function createCompany(name) {
  const [result] = await pool.execute('INSERT INTO companies (name) VALUES (?)', [name]);

  return String(result.insertId);
}

async function createUser(companyId, email) {
  const [result] = await pool.execute(
    'INSERT INTO users (company_id, full_name, email, password_hash) VALUES (?, ?, ?, ?)',
    [companyId, 'Test User', email, 'hash'],
  );

  return String(result.insertId);
}

async function createClient(companyId, userId, name) {
  const [result] = await pool.execute(
    'INSERT INTO clients (company_id, name, created_by) VALUES (?, ?, ?)',
    [companyId, name, userId],
  );

  return String(result.insertId);
}

async function cleanDatabase() {
  await pool.query('DELETE FROM invoice_items');
  await pool.query('DELETE FROM invoices');
  await pool.query('DELETE FROM quote_items');
  await pool.query('DELETE FROM quotes');
  await pool.query('DELETE FROM document_sequences');
  await pool.query('UPDATE sessions SET replaced_by_id = NULL');
  await pool.query('DELETE FROM products');
  await pool.query('DELETE FROM clients');
  await pool.query('DELETE FROM audit_logs');
  await pool.query('DELETE FROM sessions');
  await pool.query('DELETE FROM recovery_codes');
  await pool.query('DELETE FROM users');
  await pool.query('DELETE FROM companies');
}

const ITEMS = [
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
];

const TOTALS = { subtotal: 2000, discountTotal: 0, taxTotal: 360, total: 2360 };

beforeAll(async () => {
  await runMigrations();
});

beforeEach(async () => {
  await cleanDatabase();
});

afterAll(async () => {
  await cleanDatabase();
  await pool.end();
});

describe('CRUD factures', () => {
  it('crée, lit, modifie puis supprime logiquement un brouillon', async () => {
    const companyId = await createCompany('Alpha');
    const userId = await createUser(companyId, 'a@example.com');
    const clientId = await createClient(companyId, userId, 'Awa');

    const invoiceId = await create(pool, companyId, userId, {
      clientId,
      clientReference: 'PO-1',
      dueDate: '2026-12-31',
      ...TOTALS,
    });
    await replaceItems(pool, companyId, invoiceId, ITEMS);

    const invoice = await findById(pool, companyId, invoiceId);
    expect(invoice).toMatchObject({
      id: invoiceId,
      companyId,
      clientId,
      clientName: 'Awa',
      quoteId: null,
      status: 'draft',
      number: null,
      issueDate: null,
      dueDate: '2026-12-31',
      subtotal: 2000,
      taxTotal: 360,
      total: 2360,
      clientReference: 'PO-1',
    });
    expect(invoice.items).toHaveLength(1);
    expect(invoice.items[0]).toMatchObject({
      description: 'Prestation',
      quantity: '2.00',
      unitPrice: 1000,
      lineTotal: 2360,
    });

    expect(await updateHeader(pool, companyId, invoiceId, { notes: 'Note' })).toBe(1);

    const list = await findAllByCompany(pool, companyId);
    expect(list.total).toBe(1);
    expect(list.data[0].clientName).toBe('Awa');
    expect(list.data[0].itemCount).toBe(1);

    expect(await softDelete(pool, companyId, invoiceId)).toBe(true);
    expect(await findById(pool, companyId, invoiceId)).toBeNull();
    expect((await findAllByCompany(pool, companyId)).total).toBe(0);
  });

  it('filtre par statut, client et référence', async () => {
    const companyId = await createCompany('Alpha');
    const userId = await createUser(companyId, 'a@example.com');
    const clientId = await createClient(companyId, userId, 'Awa');

    const first = await create(pool, companyId, userId, {
      clientId,
      clientReference: 'PO-ALPHA',
      ...TOTALS,
    });
    await create(pool, companyId, userId, { clientId, ...TOTALS });

    expect((await findAllByCompany(pool, companyId, { status: 'draft' })).total).toBe(2);
    expect((await findAllByCompany(pool, companyId, { status: 'issued' })).total).toBe(0);
    expect((await findAllByCompany(pool, companyId, { client_id: clientId })).total).toBe(2);
    expect((await findAllByCompany(pool, companyId, { reference: 'PO-ALPHA' })).total).toBe(1);

    await issue(pool, companyId, first, {
      number: 'FAC-2026-0001',
      issueDate: '2026-11-26',
      dueDate: '2026-12-26',
      clientSnapshot: { name: 'Awa' },
      issuerSnapshot: { name: 'Alpha' },
    });

    expect((await findAllByCompany(pool, companyId, { status: 'issued' })).total).toBe(1);
    expect(
      (await findAllByCompany(pool, companyId, { from: '2026-11-26', to: '2026-11-26' })).total,
    ).toBe(1);
  });
});

describe('Émission, annulation et numérotation', () => {
  it('attribue un numéro et fige les instantanés', async () => {
    const companyId = await createCompany('Alpha');
    const userId = await createUser(companyId, 'a@example.com');
    const clientId = await createClient(companyId, userId, 'Awa');
    const invoiceId = await create(pool, companyId, userId, { clientId, ...TOTALS });

    const sequence = await nextSequenceValue(pool, companyId, 'invoice', 2026);
    expect(sequence).toBe(1);
    expect(formatDocumentNumber('FAC', 2026, sequence)).toBe('FAC-2026-0001');

    const updated = await issue(pool, companyId, invoiceId, {
      number: 'FAC-2026-0001',
      issueDate: '2026-11-26',
      dueDate: '2026-12-26',
      clientSnapshot: { name: 'Awa' },
      issuerSnapshot: { name: 'Alpha' },
    });
    expect(updated).toBe(true);

    const invoice = await findById(pool, companyId, invoiceId);
    expect(invoice).toMatchObject({
      status: 'issued',
      number: 'FAC-2026-0001',
      issueDate: '2026-11-26',
      dueDate: '2026-12-26',
      clientSnapshot: { name: 'Awa' },
      issuerSnapshot: { name: 'Alpha' },
    });
    expect(invoice.issuedAt).not.toBeNull();

    expect(
      await issue(pool, companyId, invoiceId, {
        number: 'FAC-2026-0002',
        issueDate: '2026-11-26',
        dueDate: '2026-12-26',
        clientSnapshot: {},
        issuerSnapshot: {},
      }),
    ).toBe(false);

    expect(await updateHeader(pool, companyId, invoiceId, { notes: 'x' })).toBe(0);
    expect(await softDelete(pool, companyId, invoiceId)).toBe(false);
  });

  it('annule une facture émise en conservant le numéro', async () => {
    const companyId = await createCompany('Alpha');
    const userId = await createUser(companyId, 'a@example.com');
    const clientId = await createClient(companyId, userId, 'Awa');
    const invoiceId = await create(pool, companyId, userId, { clientId, ...TOTALS });

    await issue(pool, companyId, invoiceId, {
      number: 'FAC-2026-0001',
      issueDate: '2026-11-26',
      dueDate: '2026-12-26',
      clientSnapshot: {},
      issuerSnapshot: {},
    });

    expect(await cancel(pool, companyId, invoiceId, { reason: 'Erreur' })).toBe(true);
    expect(await cancel(pool, companyId, invoiceId, { reason: 'Encore' })).toBe(false);

    const invoice = await findById(pool, companyId, invoiceId);
    expect(invoice.status).toBe('cancelled');
    expect(invoice.number).toBe('FAC-2026-0001');
    expect(invoice.cancelReason).toBe('Erreur');
    expect(invoice.cancelledAt).not.toBeNull();
  });
});

describe('Conversion de devis', () => {
  it('crée une facture brouillon liée à un devis', async () => {
    const companyId = await createCompany('Alpha');
    const userId = await createUser(companyId, 'a@example.com');
    const clientId = await createClient(companyId, userId, 'Awa');
    const quoteId = await createQuote(pool, companyId, userId, { clientId, ...TOTALS });

    const invoiceId = await create(pool, companyId, userId, {
      clientId,
      quoteId,
      ...TOTALS,
    });

    const invoice = await findByQuoteId(pool, companyId, quoteId);
    expect(invoice).toMatchObject({
      id: invoiceId,
      quoteId,
      status: 'draft',
      number: null,
    });
  });
});

describe('Isolation multi-tenant', () => {
  it('interdit de lire ou modifier la facture d’une autre entreprise', async () => {
    const alpha = await createCompany('Alpha');
    const alphaUser = await createUser(alpha, 'a@example.com');
    const alphaClient = await createClient(alpha, alphaUser, 'Awa');

    const beta = await createCompany('Beta');
    await createUser(beta, 'b@example.com');

    const invoiceId = await create(pool, alpha, alphaUser, {
      clientId: alphaClient,
      ...TOTALS,
    });

    expect(await findById(pool, beta, invoiceId)).toBeNull();
    expect((await findAllByCompany(pool, beta)).total).toBe(0);
    expect(await updateHeader(pool, beta, invoiceId, { notes: 'vol' })).toBe(0);
    expect(await softDelete(pool, beta, invoiceId)).toBe(false);
    expect((await findById(pool, alpha, invoiceId)).notes).toBeNull();
    expect((await findAllByCompany(pool, alpha)).total).toBe(1);
  });
});
