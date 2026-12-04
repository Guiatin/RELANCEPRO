import { todayInOuagadougou } from '../utils/dates.js';

const PAID_TOTAL_EXPR = `(SELECT COALESCE(SUM(p.amount), 0) FROM payments p
  WHERE p.company_id = i.company_id AND p.invoice_id = i.id AND p.status = 'recorded')`;

const INVOICE_SELECT = `
  SELECT i.id, i.company_id, i.client_id, i.quote_id, i.number, i.status, i.issue_date,
         i.due_date, i.subtotal, i.discount_total, i.tax_total, i.total, i.notes, i.terms,
         i.client_reference, i.client_snapshot, i.issuer_snapshot, i.created_by,
         i.issued_at, i.cancelled_at, i.cancel_reason, i.created_at, i.updated_at, i.deleted_at,
         c.name AS client_name,
         (SELECT COUNT(*) FROM invoice_items ii
           WHERE ii.company_id = i.company_id AND ii.invoice_id = i.id) AS item_count,
         ${PAID_TOTAL_EXPR} AS paid_total
  FROM invoices i
  JOIN clients c ON c.company_id = i.company_id AND c.id = i.client_id
`;

const ITEM_COLUMNS = `
  id, company_id, invoice_id, product_id, position, description, quantity, unit,
  unit_price, discount_rate, tax_rate, tax_exemption_code, tax_exemption_reason,
  line_subtotal, line_discount, line_tax, line_total, created_at, updated_at
`;

const HEADER_COLUMNS = {
  clientId: 'client_id',
  notes: 'notes',
  terms: 'terms',
  clientReference: 'client_reference',
  dueDate: 'due_date',
  subtotal: 'subtotal',
  discountTotal: 'discount_total',
  taxTotal: 'tax_total',
  total: 'total',
};

function toDateString(value) {
  if (!value) return null;
  if (typeof value === 'string') return value.slice(0, 10);

  return value.toISOString().slice(0, 10);
}

function parseJson(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return value;

  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function derivePaymentStatus(status, total, paidTotal, dueDate) {
  if (status === 'draft') return 'draft';
  if (status === 'cancelled') return 'cancelled';

  const balanceDue = total - paidTotal;

  if (balanceDue <= 0) return 'paid';
  if (dueDate && dueDate < todayInOuagadougou()) return 'overdue';
  if (paidTotal > 0) return 'partial';

  return 'pending';
}

function mapInvoice(row) {
  const total = Number(row.total);
  const paidTotal = Number(row.paid_total ?? 0);
  const dueDate = toDateString(row.due_date);

  return {
    id: String(row.id),
    companyId: String(row.company_id),
    clientId: String(row.client_id),
    clientName: row.client_name ?? null,
    quoteId: row.quote_id === null ? null : String(row.quote_id),
    number: row.number ?? null,
    status: row.status,
    paymentStatus: derivePaymentStatus(row.status, total, paidTotal, dueDate),
    issueDate: toDateString(row.issue_date),
    dueDate,
    subtotal: Number(row.subtotal),
    discountTotal: Number(row.discount_total),
    taxTotal: Number(row.tax_total),
    total,
    paidTotal,
    balanceDue: total - paidTotal,
    notes: row.notes ?? null,
    terms: row.terms ?? null,
    clientReference: row.client_reference ?? null,
    clientSnapshot: parseJson(row.client_snapshot),
    issuerSnapshot: parseJson(row.issuer_snapshot),
    createdBy: row.created_by === null ? null : String(row.created_by),
    issuedAt: row.issued_at ?? null,
    cancelledAt: row.cancelled_at ?? null,
    cancelReason: row.cancel_reason ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at ?? null,
    itemCount: row.item_count === undefined ? undefined : Number(row.item_count),
  };
}

function mapItem(row) {
  return {
    id: String(row.id),
    companyId: String(row.company_id),
    invoiceId: String(row.invoice_id),
    productId: row.product_id === null ? null : String(row.product_id),
    position: Number(row.position),
    description: row.description,
    quantity: row.quantity,
    unit: row.unit ?? null,
    unitPrice: Number(row.unit_price),
    discountRate: row.discount_rate,
    taxRate: row.tax_rate,
    taxExemptionCode: row.tax_exemption_code ?? null,
    taxExemptionReason: row.tax_exemption_reason ?? null,
    lineSubtotal: Number(row.line_subtotal),
    lineDiscount: Number(row.line_discount),
    lineTax: Number(row.line_tax),
    lineTotal: Number(row.line_total),
  };
}

function escapeLike(value) {
  return value.replace(/[!%_]/g, '!$&');
}

function toDateOnly(value) {
  return typeof value === 'string' ? value.slice(0, 10) : value;
}

export async function findAllByCompany(conn, companyId, filters = {}) {
  const page = Math.max(1, Math.floor(Number(filters.page)) || 1);
  const limit = Math.min(100, Math.max(1, Math.floor(Number(filters.limit)) || 20));
  const offset = (page - 1) * limit;

  const conditions = ['i.company_id = ?', 'i.deleted_at IS NULL'];
  const params = [companyId];

  if (typeof filters.status === 'string' && filters.status) {
    conditions.push('i.status = ?');
    params.push(filters.status);
  }

  if (typeof filters.client_id === 'string' && filters.client_id) {
    conditions.push('i.client_id = ?');
    params.push(filters.client_id);
  }

  const reference = typeof filters.reference === 'string' ? filters.reference.trim() : '';
  if (reference) {
    conditions.push(`i.client_reference LIKE ? ESCAPE '!'`);
    params.push(`%${escapeLike(reference)}%`);
  }

  if (filters.from) {
    conditions.push('i.issue_date >= ?');
    params.push(toDateOnly(filters.from));
  }

  if (filters.to) {
    conditions.push('i.issue_date <= ?');
    params.push(toDateOnly(filters.to));
  }

  if (filters.overdue === true || filters.overdue === 'true') {
    conditions.push(
      `i.status = 'issued' AND i.due_date < UTC_DATE() AND ${PAID_TOTAL_EXPR} < i.total`,
    );
  }

  const paymentStatus =
    filters.payment_status === 'unpaid' ? 'pending' : filters.payment_status;

  if (paymentStatus === 'paid') {
    conditions.push(`i.status = 'issued' AND ${PAID_TOTAL_EXPR} >= i.total`);
  } else if (paymentStatus === 'partial') {
    conditions.push(
      `i.status = 'issued' AND ${PAID_TOTAL_EXPR} > 0 AND ${PAID_TOTAL_EXPR} < i.total`,
    );
  } else if (paymentStatus === 'pending') {
    conditions.push(
      `i.status = 'issued' AND ${PAID_TOTAL_EXPR} = 0
       AND (i.due_date IS NULL OR i.due_date >= UTC_DATE())`,
    );
  } else if (paymentStatus === 'overdue') {
    conditions.push(
      `i.status = 'issued' AND ${PAID_TOTAL_EXPR} < i.total AND i.due_date < UTC_DATE()`,
    );
  }

  const where = conditions.join(' AND ');

  const [countRows] = await conn.execute(
    `SELECT COUNT(*) AS total FROM invoices i WHERE ${where}`,
    params,
  );

  const [rows] = await conn.execute(
    `${INVOICE_SELECT} WHERE ${where}
     ORDER BY i.created_at DESC, i.id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );

  return { data: rows.map(mapInvoice), total: Number(countRows[0].total) };
}

export async function findById(conn, companyId, invoiceId) {
  const [rows] = await conn.execute(
    `${INVOICE_SELECT} WHERE i.company_id = ? AND i.id = ? AND i.deleted_at IS NULL LIMIT 1`,
    [companyId, invoiceId],
  );

  if (!rows[0]) return null;

  const [itemRows] = await conn.execute(
    `SELECT ${ITEM_COLUMNS} FROM invoice_items
     WHERE company_id = ? AND invoice_id = ?
     ORDER BY position ASC, id ASC`,
    [companyId, invoiceId],
  );

  return { ...mapInvoice(rows[0]), items: itemRows.map(mapItem) };
}

export async function lockById(conn, companyId, invoiceId) {
  const [rows] = await conn.execute(
    `SELECT id, status, total FROM invoices
     WHERE company_id = ? AND id = ? AND deleted_at IS NULL
     FOR UPDATE`,
    [companyId, invoiceId],
  );

  return rows[0]
    ? { id: String(rows[0].id), status: rows[0].status, total: Number(rows[0].total) }
    : null;
}

export async function findByQuoteId(conn, companyId, quoteId) {
  const [rows] = await conn.execute(
    `${INVOICE_SELECT}
     WHERE i.company_id = ? AND i.quote_id = ? AND i.deleted_at IS NULL LIMIT 1`,
    [companyId, quoteId],
  );

  return rows[0] ? mapInvoice(rows[0]) : null;
}

export async function create(conn, companyId, userId, data) {
  const [result] = await conn.execute(
    `INSERT INTO invoices
       (company_id, client_id, quote_id, status, due_date, subtotal, discount_total, tax_total,
        total, notes, terms, client_reference, created_by, created_at, updated_at)
     VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
    [
      companyId,
      data.clientId,
      data.quoteId ?? null,
      data.dueDate ?? null,
      data.subtotal,
      data.discountTotal,
      data.taxTotal,
      data.total,
      data.notes ?? null,
      data.terms ?? null,
      data.clientReference ?? null,
      userId,
    ],
  );

  return String(result.insertId);
}

export async function replaceItems(conn, companyId, invoiceId, items) {
  const [rows] = await conn.execute(
    `SELECT status FROM invoices
     WHERE company_id = ? AND id = ? AND deleted_at IS NULL
     FOR UPDATE`,
    [companyId, invoiceId],
  );

  if (!rows[0] || rows[0].status !== 'draft') return false;

  await conn.execute('DELETE FROM invoice_items WHERE company_id = ? AND invoice_id = ?', [
    companyId,
    invoiceId,
  ]);

  for (const [index, item] of items.entries()) {
    await conn.execute(
      `INSERT INTO invoice_items
         (company_id, invoice_id, product_id, position, description, quantity, unit, unit_price,
          discount_rate, tax_rate, tax_exemption_code, tax_exemption_reason,
          line_subtotal, line_discount, line_tax, line_total, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
      [
        companyId,
        invoiceId,
        item.productId ?? null,
        index,
        item.description,
        item.quantity,
        item.unit ?? null,
        item.unitPrice,
        item.discountRate,
        item.taxRate,
        item.taxExemptionCode ?? null,
        item.taxExemptionReason ?? null,
        item.lineSubtotal,
        item.lineDiscount,
        item.lineTax,
        item.lineTotal,
      ],
    );
  }

  return true;
}

export async function updateHeader(conn, companyId, invoiceId, data) {
  const sets = [];
  const params = [];

  for (const [key, column] of Object.entries(HEADER_COLUMNS)) {
    if (data[key] === undefined) continue;
    sets.push(`\`${column}\` = ?`);
    params.push(data[key]);
  }

  if (sets.length === 0) return 0;

  const [result] = await conn.execute(
    `UPDATE invoices SET ${sets.join(', ')}, updated_at = UTC_TIMESTAMP()
     WHERE company_id = ? AND id = ? AND status = 'draft' AND deleted_at IS NULL`,
    [...params, companyId, invoiceId],
  );

  return result.affectedRows;
}

export async function softDelete(conn, companyId, invoiceId) {
  const [result] = await conn.execute(
    `UPDATE invoices SET deleted_at = UTC_TIMESTAMP(), updated_at = UTC_TIMESTAMP()
     WHERE company_id = ? AND id = ? AND status = 'draft' AND deleted_at IS NULL`,
    [companyId, invoiceId],
  );

  return result.affectedRows > 0;
}

export async function issue(
  conn,
  companyId,
  invoiceId,
  { number, issueDate, dueDate, clientSnapshot, issuerSnapshot },
) {
  const [result] = await conn.execute(
    `UPDATE invoices
     SET number = ?, status = 'issued', issue_date = ?, due_date = ?, issued_at = UTC_TIMESTAMP(),
         client_snapshot = ?, issuer_snapshot = ?, updated_at = UTC_TIMESTAMP()
     WHERE company_id = ? AND id = ? AND status = 'draft' AND deleted_at IS NULL`,
    [
      number,
      issueDate,
      dueDate,
      JSON.stringify(clientSnapshot),
      JSON.stringify(issuerSnapshot),
      companyId,
      invoiceId,
    ],
  );

  return result.affectedRows > 0;
}

export async function cancel(conn, companyId, invoiceId, { reason }) {
  const [result] = await conn.execute(
    `UPDATE invoices
     SET status = 'cancelled', cancelled_at = UTC_TIMESTAMP(), cancel_reason = ?,
         updated_at = UTC_TIMESTAMP()
     WHERE company_id = ? AND id = ? AND status = 'issued' AND deleted_at IS NULL`,
    [reason, companyId, invoiceId],
  );

  return result.affectedRows > 0;
}
