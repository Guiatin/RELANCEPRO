import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/config/db.js';
import { runMigrations } from '../src/db/migrate.js';
import {
  create as createInvoiceRecord,
  findById,
  issue as issueInvoiceRecord,
  lockById,
  replaceItems,
  softDelete,
  updateHeader,
} from '../src/repositories/invoices.js';
import { deleteInvoice, issueInvoice, updateInvoice } from '../src/services/invoices.js';

const ITEM = {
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
};

const NEW_ITEM = {
  ...ITEM,
  description: 'Nouvelle ligne',
  quantity: '1.00',
  unitPrice: 1000,
  lineSubtotal: 1000,
  lineTax: 180,
  lineTotal: 1180,
};

const NEW_ITEM_PAYLOAD = {
  description: 'Nouvelle ligne',
  quantity: '1',
  unit_price: 1000,
  tax_rate: '18',
};

function context(companyId, userId) {
  return { user: { id: userId, companyId }, ip: null };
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

async function seed({ notes = null } = {}) {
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
  const clientId = String(client.insertId);
  const invoiceId = await createInvoiceRecord(pool, companyId, userId, {
    clientId,
    notes,
    subtotal: 2000,
    discountTotal: 0,
    taxTotal: 360,
    total: 2360,
  });

  await replaceItems(pool, companyId, invoiceId, [ITEM]);

  return { companyId, userId, clientId, invoiceId };
}

function issueDraft(conn, companyId, invoiceId) {
  return issueInvoiceRecord(conn, companyId, invoiceId, {
    number: 'FAC-2026-0001',
    issueDate: '2026-11-26',
    dueDate: '2026-12-26',
    clientSnapshot: { name: 'Awa' },
    issuerSnapshot: { name: 'Alpha' },
  });
}

async function release(conn) {
  try {
    await conn.rollback();
  } catch {
    // transaction déjà terminée
  }

  conn.release();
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

describe('Concurrence factures', () => {
  it('ne remplace pas les lignes si une émission gagne la course', async () => {
    const { companyId, userId, invoiceId } = await seed();
    const lockConn = await pool.getConnection();

    try {
      await lockConn.beginTransaction();
      expect(await lockById(lockConn, companyId, invoiceId)).toMatchObject({ status: 'draft' });
      expect(await issueDraft(lockConn, companyId, invoiceId)).toBe(true);

      const pending = updateInvoice(
        invoiceId,
        { items: [NEW_ITEM_PAYLOAD] },
        context(companyId, userId),
      );

      await lockConn.commit();
      await expect(pending).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

      const invoice = await findById(pool, companyId, invoiceId);
      expect(invoice).toMatchObject({
        status: 'issued',
        number: 'FAC-2026-0001',
        total: 2360,
      });
      expect(invoice.items).toHaveLength(1);
      expect(invoice.items[0]).toMatchObject({ description: 'Prestation', lineTotal: 2360 });
    } finally {
      await release(lockConn);
    }
  });

  it('ne supprime pas la facture si une émission gagne la course', async () => {
    const { companyId, userId, invoiceId } = await seed();
    const lockConn = await pool.getConnection();

    try {
      await lockConn.beginTransaction();
      expect(await lockById(lockConn, companyId, invoiceId)).toMatchObject({ status: 'draft' });
      expect(await issueDraft(lockConn, companyId, invoiceId)).toBe(true);

      const pending = deleteInvoice(invoiceId, context(companyId, userId));

      await lockConn.commit();
      await expect(pending).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

      const invoice = await findById(pool, companyId, invoiceId);
      expect(invoice).toMatchObject({ status: 'issued', deletedAt: null });
      expect(invoice.items).toHaveLength(1);

      const [[audit]] = await pool.execute(
        `SELECT COUNT(*) AS total FROM audit_logs
         WHERE company_id = ? AND action = 'invoice.delete' AND entity_id = ?`,
        [companyId, invoiceId],
      );
      expect(Number(audit.total)).toBe(0);
    } finally {
      await release(lockConn);
    }
  });

  it('refuse de modifier une facture déjà émise et conserve ses lignes', async () => {
    const { companyId, userId, invoiceId } = await seed();
    expect(await issueDraft(pool, companyId, invoiceId)).toBe(true);

    await expect(
      updateInvoice(invoiceId, { items: [NEW_ITEM_PAYLOAD] }, context(companyId, userId)),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

    expect(await replaceItems(pool, companyId, invoiceId, [NEW_ITEM])).toBe(false);

    const invoice = await findById(pool, companyId, invoiceId);
    expect(invoice).toMatchObject({ status: 'issued', total: 2360 });
    expect(invoice.items).toHaveLength(1);
    expect(invoice.items[0]).toMatchObject({ description: 'Prestation', lineTotal: 2360 });
  });

  it('refuse de supprimer une facture déjà émise', async () => {
    const { companyId, userId, invoiceId } = await seed();
    expect(await issueDraft(pool, companyId, invoiceId)).toBe(true);

    await expect(deleteInvoice(invoiceId, context(companyId, userId))).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });

    expect(await softDelete(pool, companyId, invoiceId)).toBe(false);

    const invoice = await findById(pool, companyId, invoiceId);
    expect(invoice).toMatchObject({ status: 'issued', deletedAt: null });
  });

  it('émet une facture cohérente si la modification gagne la course', async () => {
    const { companyId, userId, invoiceId } = await seed();
    const lockConn = await pool.getConnection();

    try {
      await lockConn.beginTransaction();
      expect(await lockById(lockConn, companyId, invoiceId)).toMatchObject({ status: 'draft' });
      expect(
        await updateHeader(lockConn, companyId, invoiceId, {
          notes: 'Mise à jour',
          subtotal: 1000,
          discountTotal: 0,
          taxTotal: 180,
          total: 1180,
        }),
      ).toBe(1);
      expect(await replaceItems(lockConn, companyId, invoiceId, [NEW_ITEM])).toBe(true);

      const pending = issueInvoice(invoiceId, context(companyId, userId));

      await lockConn.commit();

      const issued = await pending;
      expect(issued).toMatchObject({
        status: 'issued',
        notes: 'Mise à jour',
        subtotal: 1000,
        taxTotal: 180,
        total: 1180,
      });
      expect(issued.number).toMatch(/^FAC-\d{4}-\d{4}$/);
      expect(issued.items).toHaveLength(1);
      expect(issued.items[0]).toMatchObject({ description: 'Nouvelle ligne', lineTotal: 1180 });
    } finally {
      await release(lockConn);
    }
  });
});
