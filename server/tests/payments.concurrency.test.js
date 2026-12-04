import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/config/db.js';
import { runMigrations } from '../src/db/migrate.js';
import { create as createInvoice, findById, issue } from '../src/repositories/invoices.js';
import { sumRecordedByInvoice } from '../src/repositories/payments.js';
import { recordPayment } from '../src/services/payments.js';

const TOTAL = 2360;

function context(companyId, userId) {
  return { user: { id: userId, companyId }, ip: null };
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

async function seed() {
  const [company] = await pool.execute('INSERT INTO companies (name) VALUES (?)', ['Alpha']);
  const companyId = String(company.insertId);
  const [user] = await pool.execute(
    'INSERT INTO users (company_id, full_name, email, password_hash) VALUES (?, ?, ?, ?)',
    [companyId, 'Test User', `user-${companyId}@test.local`, 'hash'],
  );
  const userId = String(user.insertId);
  const [client] = await pool.execute(
    'INSERT INTO clients (company_id, name, created_by) VALUES (?, ?, ?)',
    [companyId, 'Awa', userId],
  );
  const invoiceId = await createInvoice(pool, companyId, userId, {
    clientId: String(client.insertId),
    subtotal: TOTAL,
    discountTotal: 0,
    taxTotal: 0,
    total: TOTAL,
  });

  await issue(pool, companyId, invoiceId, {
    number: 'FAC-2026-0001',
    issueDate: '2026-11-26',
    dueDate: '2026-12-26',
    clientSnapshot: { name: 'Awa' },
    issuerSnapshot: { name: 'Alpha' },
  });

  return { companyId, userId, invoiceId };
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

describe('Concurrence paiements', () => {
  it('ne dépasse jamais le total si deux paiements arrivent en même temps', async () => {
    const { companyId, userId, invoiceId } = await seed();

    const results = await Promise.allSettled([
      recordPayment(invoiceId, { amount: 2000, method: 'cash' }, context(companyId, userId)),
      recordPayment(invoiceId, { amount: 2000, method: 'mobile_money' }, context(companyId, userId)),
    ]);

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ status: 409, code: 'CONFLICT' });

    expect(await sumRecordedByInvoice(pool, companyId, invoiceId)).toBe(2000);

    const invoice = await findById(pool, companyId, invoiceId);
    expect(invoice.balanceDue).toBe(360);
    expect(invoice.paymentStatus).toBe('partial');
  });

  it('accepte deux paiements simultanés dont la somme solde la facture', async () => {
    const { companyId, userId, invoiceId } = await seed();

    const results = await Promise.allSettled([
      recordPayment(invoiceId, { amount: 1180, method: 'cash' }, context(companyId, userId)),
      recordPayment(invoiceId, { amount: 1180, method: 'cash' }, context(companyId, userId)),
    ]);

    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
    expect(await sumRecordedByInvoice(pool, companyId, invoiceId)).toBe(TOTAL);

    const invoice = await findById(pool, companyId, invoiceId);
    expect(invoice.balanceDue).toBe(0);
    expect(invoice.paymentStatus).toBe('paid');
  });
});
