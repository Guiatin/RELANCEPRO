import mysql from 'mysql2/promise';
import { env } from './src/config/env.js';

const conn = await mysql.createConnection({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  charset: 'utf8mb4',
  timezone: 'Z',
});

let failures = 0;

function ok(label) {
  console.log(`OK  ${label}`);
}

function fail(label, detail) {
  failures += 1;
  console.log(`FAIL ${label} :: ${detail}`);
}

async function expectError(label, sql, params, errno) {
  try {
    await conn.execute(sql, params);
    fail(label, 'no error raised');
  } catch (error) {
    if (error.errno === errno) ok(label);
    else fail(label, `errno ${error.errno} (${error.code})`);
  }
}

async function insert(sql, params) {
  const [result] = await conn.execute(sql, params);
  return String(result.insertId);
}

async function clean() {
  await conn.query('DELETE FROM payments');
  await conn.query('DELETE FROM invoice_items');
  await conn.query('DELETE FROM invoices');
  await conn.query('DELETE FROM quote_items');
  await conn.query('DELETE FROM quotes');
  await conn.query('DELETE FROM document_sequences');
  await conn.query('DELETE FROM products');
  await conn.query('DELETE FROM clients');
  await conn.query('DELETE FROM users');
  await conn.query('DELETE FROM companies');
}

try {
  await clean();

  const companyA = await insert('INSERT INTO companies (name) VALUES (?)', ['Alpha']);
  const companyB = await insert('INSERT INTO companies (name) VALUES (?)', ['Beta']);
  const userA = await insert(
    'INSERT INTO users (company_id, full_name, email, password_hash) VALUES (?, ?, ?, ?)',
    [companyA, 'User A', 'a@test.local', 'hash'],
  );
  const userB = await insert(
    'INSERT INTO users (company_id, full_name, email, password_hash) VALUES (?, ?, ?, ?)',
    [companyB, 'User B', 'b@test.local', 'hash'],
  );
  const clientA = await insert('INSERT INTO clients (company_id, name) VALUES (?, ?)', [
    companyA,
    'Client A',
  ]);
  const clientB = await insert('INSERT INTO clients (company_id, name) VALUES (?, ?)', [
    companyB,
    'Client B',
  ]);
  const productA = await insert('INSERT INTO products (company_id, type, name) VALUES (?, ?, ?)', [
    companyA,
    'service',
    'Produit A',
  ]);
  const productB = await insert('INSERT INTO products (company_id, type, name) VALUES (?, ?, ?)', [
    companyB,
    'service',
    'Produit B',
  ]);
  const quoteA = await insert('INSERT INTO quotes (company_id, client_id) VALUES (?, ?)', [
    companyA,
    clientA,
  ]);
  const quoteB = await insert('INSERT INTO quotes (company_id, client_id) VALUES (?, ?)', [
    companyB,
    clientB,
  ]);

  const invoiceA = await insert(
    'INSERT INTO invoices (company_id, client_id, quote_id, created_by) VALUES (?, ?, ?, ?)',
    [companyA, clientA, quoteA, userA],
  );
  ok('draft invoice created without number');

  await expectError(
    'cross-tenant client rejected',
    'INSERT INTO invoices (company_id, client_id) VALUES (?, ?)',
    [companyA, clientB],
    1452,
  );

  await expectError(
    'cross-tenant quote rejected',
    'INSERT INTO invoices (company_id, client_id, quote_id) VALUES (?, ?, ?)',
    [companyA, clientA, quoteB],
    1452,
  );

  await expectError(
    'cross-tenant created_by rejected',
    'INSERT INTO invoices (company_id, client_id, created_by) VALUES (?, ?, ?)',
    [companyA, clientA, userB],
    1452,
  );

  await expectError(
    'one invoice per quote',
    'INSERT INTO invoices (company_id, client_id, quote_id) VALUES (?, ?, ?)',
    [companyA, clientA, quoteA],
    1062,
  );

  await insert(
    "INSERT INTO invoices (company_id, client_id, number, status, issue_date, issued_at) VALUES (?, ?, ?, 'issued', '2026-11-26', UTC_TIMESTAMP())",
    [companyA, clientA, 'FAC-2026-0001'],
  );
  ok('issued invoice with number created');

  await expectError(
    'duplicate number in same company rejected',
    "INSERT INTO invoices (company_id, client_id, number, status) VALUES (?, ?, ?, 'issued')",
    [companyA, clientA, 'FAC-2026-0001'],
    1062,
  );

  await insert(
    "INSERT INTO invoices (company_id, client_id, number, status) VALUES (?, ?, ?, 'issued')",
    [companyB, clientB, 'FAC-2026-0001'],
  );
  ok('same number allowed in another company');

  await insert('INSERT INTO invoices (company_id, client_id) VALUES (?, ?)', [companyA, clientA]);
  ok('multiple draft invoices without number allowed');

  await insert(
    'INSERT INTO invoice_items (company_id, invoice_id, product_id, description) VALUES (?, ?, ?, ?)',
    [companyA, invoiceA, productA, 'Ligne A'],
  );
  ok('invoice item with same-company product created');

  await expectError(
    'cross-tenant product on invoice item rejected',
    'INSERT INTO invoice_items (company_id, invoice_id, product_id, description) VALUES (?, ?, ?, ?)',
    [companyA, invoiceA, productB, 'Ligne B'],
    1452,
  );

  await expectError(
    'cross-tenant invoice on invoice item rejected',
    'INSERT INTO invoice_items (company_id, invoice_id, description) VALUES (?, ?, ?)',
    [companyB, invoiceA, 'Ligne C'],
    1452,
  );

  const [[{ items }]] = await conn.query(
    'SELECT COUNT(*) AS items FROM invoice_items WHERE invoice_id = ?',
    [invoiceA],
  );
  await conn.execute('DELETE FROM invoices WHERE id = ?', [invoiceA]);
  const [[{ itemsAfter }]] = await conn.query(
    'SELECT COUNT(*) AS itemsAfter FROM invoice_items WHERE invoice_id = ?',
    [invoiceA],
  );
  if (Number(items) === 1 && Number(itemsAfter) === 0)
    ok('invoice items cascade on invoice delete');
  else fail('invoice items cascade on invoice delete', `${items} -> ${itemsAfter}`);

  const paymentInvoice = await insert(
    'INSERT INTO invoices (company_id, client_id) VALUES (?, ?)',
    [companyA, clientA],
  );
  await insert(
    'INSERT INTO payments (company_id, invoice_id, amount, method, paid_at, recorded_by) VALUES (?, ?, ?, ?, UTC_TIMESTAMP(), ?)',
    [companyA, paymentInvoice, 1000, 'cash', userA],
  );
  ok('payment created for same-company invoice');

  await expectError(
    'cross-tenant invoice on payment rejected',
    'INSERT INTO payments (company_id, invoice_id, amount, method, paid_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP())',
    [companyB, paymentInvoice, 1000, 'cash'],
    1452,
  );

  await expectError(
    'cross-tenant recorded_by on payment rejected',
    'INSERT INTO payments (company_id, invoice_id, amount, method, paid_at, recorded_by) VALUES (?, ?, ?, ?, UTC_TIMESTAMP(), ?)',
    [companyA, paymentInvoice, 1000, 'cash', userB],
    1452,
  );

  const [columns] = await conn.query(
    "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'invoices'",
    [env.DB_NAME],
  );
  const names = new Set(columns.map((row) => row.COLUMN_NAME));
  const forbidden = ['amount_paid', 'paid_total', 'balance_due', 'payment_status'];
  if (forbidden.every((name) => !names.has(name))) ok('no duplicated payment totals in invoices');
  else
    fail(
      'no duplicated payment totals in invoices',
      forbidden.filter((n) => names.has(n)).join(','),
    );

  const [sequenceColumns] = await conn.query(
    "SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'document_sequences' AND COLUMN_NAME = 'doc_type'",
    [env.DB_NAME],
  );
  if (sequenceColumns[0]?.COLUMN_TYPE.includes("'invoice'"))
    ok('document_sequences supports invoice');
  else fail('document_sequences supports invoice', sequenceColumns[0]?.COLUMN_TYPE ?? 'missing');
} finally {
  await clean();
  await conn.end();
  console.log(failures === 0 ? 'SCHEMA CHECK PASSED' : `SCHEMA CHECK FAILED (${failures})`);
  process.exitCode = failures === 0 ? 0 : 1;
}
