import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/config/db.js';
import { runMigrations } from '../src/db/migrate.js';
import { create as createInvoice } from '../src/repositories/invoices.js';
import {
  create,
  findAllByCompany,
  findById,
  findByInvoiceId,
  lockById,
  sumRecordedByInvoice,
  voidPayment,
} from '../src/repositories/payments.js';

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

async function createDraftInvoice(companyId, userId, clientId) {
  return createInvoice(pool, companyId, userId, {
    clientId,
    subtotal: 2360,
    discountTotal: 0,
    taxTotal: 360,
    total: 2360,
  });
}

async function cleanDatabase() {
  await pool.query('DELETE FROM payments');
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

describe('CRUD paiements', () => {
  it('crée, lit, liste et calcule le total encaissé', async () => {
    const companyId = await createCompany('Alpha');
    const userId = await createUser(companyId, 'a@example.com');
    const clientId = await createClient(companyId, userId, 'Awa');
    const invoiceId = await createDraftInvoice(companyId, userId, clientId);

    const first = await create(pool, companyId, invoiceId, userId, {
      amount: 1000,
      method: 'cash',
      paidAt: '2026-11-26',
      reference: 'C-1',
    });
    await create(pool, companyId, invoiceId, userId, {
      amount: 1360,
      method: 'mobile_money',
      paidAt: '2026-11-27',
    });

    const payment = await findById(pool, companyId, first);
    expect(payment).toMatchObject({
      id: first,
      companyId,
      invoiceId,
      invoiceNumber: null,
      clientId,
      clientName: 'Awa',
      amount: 1000,
      method: 'cash',
      reference: 'C-1',
      status: 'recorded',
      recordedBy: userId,
      voidReason: null,
    });
    expect(payment.paidAt).toBeTruthy();

    expect(await sumRecordedByInvoice(pool, companyId, invoiceId)).toBe(2360);
    expect((await findByInvoiceId(pool, companyId, invoiceId)).length).toBe(2);

    const list = await findAllByCompany(pool, companyId);
    expect(list.total).toBe(2);
    expect(list.data[0].clientName).toBe('Awa');
  });

  it('filtre par facture, méthode et période', async () => {
    const companyId = await createCompany('Alpha');
    const userId = await createUser(companyId, 'a@example.com');
    const clientId = await createClient(companyId, userId, 'Awa');
    const invoiceId = await createDraftInvoice(companyId, userId, clientId);
    const otherInvoice = await createDraftInvoice(companyId, userId, clientId);

    await create(pool, companyId, invoiceId, userId, {
      amount: 500,
      method: 'cash',
      paidAt: '2026-11-26',
    });
    await create(pool, companyId, otherInvoice, userId, {
      amount: 700,
      method: 'bank_transfer',
      paidAt: '2026-12-01',
    });

    expect((await findAllByCompany(pool, companyId, { invoice_id: invoiceId })).total).toBe(1);
    expect((await findAllByCompany(pool, companyId, { method: 'bank_transfer' })).total).toBe(1);
    expect(
      (await findAllByCompany(pool, companyId, { from: '2026-11-26', to: '2026-11-30' })).total,
    ).toBe(1);
  });
});

describe('Annulation', () => {
  it('annule un paiement motivé et l’exclut du total', async () => {
    const companyId = await createCompany('Alpha');
    const userId = await createUser(companyId, 'a@example.com');
    const clientId = await createClient(companyId, userId, 'Awa');
    const invoiceId = await createDraftInvoice(companyId, userId, clientId);
    const paymentId = await create(pool, companyId, invoiceId, userId, {
      amount: 1000,
      method: 'cash',
      paidAt: '2026-11-26',
    });

    expect(await lockById(pool, companyId, paymentId)).toEqual({
      id: paymentId,
      status: 'recorded',
    });

    expect(await voidPayment(pool, companyId, paymentId, { userId, reason: 'Erreur' })).toBe(true);
    expect(await voidPayment(pool, companyId, paymentId, { userId, reason: 'Encore' })).toBe(false);

    const payment = await findById(pool, companyId, paymentId);
    expect(payment.status).toBe('voided');
    expect(payment.voidReason).toBe('Erreur');
    expect(payment.voidedBy).toBe(userId);
    expect(payment.voidedAt).toBeTruthy();
    expect(await sumRecordedByInvoice(pool, companyId, invoiceId)).toBe(0);
  });
});

describe('Isolation multi-tenant', () => {
  it('interdit de lire, lister ou annuler le paiement d’une autre entreprise', async () => {
    const alpha = await createCompany('Alpha');
    const alphaUser = await createUser(alpha, 'a@example.com');
    const alphaClient = await createClient(alpha, alphaUser, 'Awa');
    const invoiceId = await createDraftInvoice(alpha, alphaUser, alphaClient);
    const paymentId = await create(pool, alpha, invoiceId, alphaUser, {
      amount: 1000,
      method: 'cash',
      paidAt: '2026-11-26',
    });

    const beta = await createCompany('Beta');
    const betaUser = await createUser(beta, 'b@example.com');

    expect(await findById(pool, beta, paymentId)).toBeNull();
    expect(await lockById(pool, beta, paymentId)).toBeNull();
    expect((await findAllByCompany(pool, beta)).total).toBe(0);
    expect(await voidPayment(pool, beta, paymentId, { userId: betaUser, reason: 'vol' })).toBe(
      false,
    );
    expect((await findById(pool, alpha, paymentId)).status).toBe('recorded');
  });
});
