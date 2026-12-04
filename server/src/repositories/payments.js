const PAYMENT_SELECT = `
  SELECT p.id, p.company_id, p.invoice_id, p.amount, p.method, p.reference, p.paid_at,
         p.notes, p.status, p.voided_at, p.voided_by, p.void_reason, p.recorded_by,
         p.created_at, p.updated_at,
         i.number AS invoice_number, i.client_id, c.name AS client_name
  FROM payments p
  JOIN invoices i ON i.company_id = p.company_id AND i.id = p.invoice_id
  JOIN clients c ON c.company_id = i.company_id AND c.id = i.client_id
`;

function mapPayment(row) {
  return {
    id: String(row.id),
    companyId: String(row.company_id),
    invoiceId: String(row.invoice_id),
    invoiceNumber: row.invoice_number ?? null,
    clientId: String(row.client_id),
    clientName: row.client_name ?? null,
    amount: Number(row.amount),
    method: row.method,
    reference: row.reference ?? null,
    paidAt: row.paid_at,
    notes: row.notes ?? null,
    status: row.status,
    voidedAt: row.voided_at ?? null,
    voidedBy: row.voided_by === null ? null : String(row.voided_by),
    voidReason: row.void_reason ?? null,
    recordedBy: row.recorded_by === null ? null : String(row.recorded_by),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toDateOnly(value) {
  return typeof value === 'string' ? value.slice(0, 10) : value;
}

export async function findAllByCompany(conn, companyId, filters = {}) {
  const page = Math.max(1, Math.floor(Number(filters.page)) || 1);
  const limit = Math.min(100, Math.max(1, Math.floor(Number(filters.limit)) || 20));
  const offset = (page - 1) * limit;

  const conditions = ['p.company_id = ?'];
  const params = [companyId];

  if (typeof filters.invoice_id === 'string' && filters.invoice_id) {
    conditions.push('p.invoice_id = ?');
    params.push(filters.invoice_id);
  }

  if (typeof filters.method === 'string' && filters.method) {
    conditions.push('p.method = ?');
    params.push(filters.method);
  }

  if (typeof filters.status === 'string' && filters.status) {
    conditions.push('p.status = ?');
    params.push(filters.status);
  }

  if (filters.from) {
    conditions.push('DATE(p.paid_at) >= ?');
    params.push(toDateOnly(filters.from));
  }

  if (filters.to) {
    conditions.push('DATE(p.paid_at) <= ?');
    params.push(toDateOnly(filters.to));
  }

  const where = conditions.join(' AND ');

  const [countRows] = await conn.execute(
    `SELECT COUNT(*) AS total FROM payments p WHERE ${where}`,
    params,
  );

  const [rows] = await conn.execute(
    `${PAYMENT_SELECT} WHERE ${where}
     ORDER BY p.paid_at DESC, p.id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );

  return { data: rows.map(mapPayment), total: Number(countRows[0].total) };
}

export async function findByInvoiceId(conn, companyId, invoiceId) {
  const [rows] = await conn.execute(
    `${PAYMENT_SELECT}
     WHERE p.company_id = ? AND p.invoice_id = ?
     ORDER BY p.paid_at DESC, p.id DESC`,
    [companyId, invoiceId],
  );

  return rows.map(mapPayment);
}

export async function findById(conn, companyId, paymentId) {
  const [rows] = await conn.execute(
    `${PAYMENT_SELECT} WHERE p.company_id = ? AND p.id = ? LIMIT 1`,
    [companyId, paymentId],
  );

  return rows[0] ? mapPayment(rows[0]) : null;
}

export async function lockById(conn, companyId, paymentId) {
  const [rows] = await conn.execute(
    `SELECT id, status FROM payments WHERE company_id = ? AND id = ? FOR UPDATE`,
    [companyId, paymentId],
  );

  return rows[0] ? { id: String(rows[0].id), status: rows[0].status } : null;
}

export async function sumRecordedByInvoice(conn, companyId, invoiceId) {
  const [rows] = await conn.execute(
    `SELECT COALESCE(SUM(amount), 0) AS paid_total FROM payments
     WHERE company_id = ? AND invoice_id = ? AND status = 'recorded'`,
    [companyId, invoiceId],
  );

  return Number(rows[0].paid_total);
}

export async function create(conn, companyId, invoiceId, userId, data) {
  const [result] = await conn.execute(
    `INSERT INTO payments
       (company_id, invoice_id, amount, method, reference, paid_at, notes, status,
        recorded_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'recorded', ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())`,
    [
      companyId,
      invoiceId,
      data.amount,
      data.method,
      data.reference ?? null,
      data.paidAt,
      data.notes ?? null,
      userId,
    ],
  );

  return String(result.insertId);
}

export async function voidPayment(conn, companyId, paymentId, { userId, reason }) {
  const [result] = await conn.execute(
    `UPDATE payments
     SET status = 'voided', voided_at = UTC_TIMESTAMP(), voided_by = ?, void_reason = ?,
         updated_at = UTC_TIMESTAMP()
     WHERE company_id = ? AND id = ? AND status = 'recorded'`,
    [userId, reason, companyId, paymentId],
  );

  return result.affectedRows > 0;
}
