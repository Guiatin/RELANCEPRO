import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { runMigrations } from '../src/db/migrate.js';

const BASE = '/api/v1/invoices';
const QUOTES = '/api/v1/quotes';
const CLIENTS = '/api/v1/clients';
const PASSWORD = 'MotDePasse!42';

function binaryParser(res, callback) {
  res.setEncoding('binary');
  res.data = '';
  res.on('data', (chunk) => {
    res.data += chunk;
  });
  res.on('end', () => callback(null, Buffer.from(res.data, 'binary')));
}

function cookieValue(response, name) {
  const cookies = response.headers['set-cookie'] ?? [];
  const cookie = cookies.find((value) => value.startsWith(`${name}=`));

  return cookie ? cookie.slice(name.length + 1).split(';')[0] : null;
}

async function register({ email, company }) {
  const agent = request.agent(app);
  const response = await agent.post('/api/v1/auth/register').send({
    company_name: company,
    full_name: 'Test User',
    email,
    password: PASSWORD,
  });

  return { agent, response, csrf: cookieValue(response, 'csrf_token') };
}

async function createClient(agent, csrf, name = 'Awa') {
  const response = await agent.post(CLIENTS).set('X-CSRF-Token', csrf).send({ name });

  return response.body.data.id;
}

function createInvoice(agent, csrf, body) {
  return agent.post(BASE).set('X-CSRF-Token', csrf).send(body);
}

const ITEM = {
  description: 'Prestation',
  quantity: '2',
  unit_price: 1000,
  tax_rate: '18',
};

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
  it('crée, liste, lit, modifie puis supprime un brouillon', async () => {
    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });
    const clientId = await createClient(agent, csrf);

    const created = await createInvoice(agent, csrf, {
      client_id: clientId,
      client_reference: 'PO-1',
      due_date: '2026-12-31',
      items: [ITEM],
    });

    expect(created.status).toBe(201);
    expect(typeof created.body.data.id).toBe('string');
    expect(created.body.data).toMatchObject({
      clientId,
      clientName: 'Awa',
      quoteId: null,
      status: 'draft',
      number: null,
      clientReference: 'PO-1',
      dueDate: '2026-12-31',
      subtotal: 2000,
      discountTotal: 0,
      taxTotal: 360,
      total: 2360,
    });
    expect(created.body.data.items[0]).toMatchObject({
      description: 'Prestation',
      quantity: '2.00',
      unitPrice: 1000,
      lineSubtotal: 2000,
      lineTax: 360,
      lineTotal: 2360,
    });

    const id = created.body.data.id;

    const list = await agent.get(BASE);
    expect(list.status).toBe(200);
    expect(list.body.meta).toEqual({ page: 1, limit: 20, total: 1 });
    expect(list.body.data[0]).toMatchObject({ id, clientName: 'Awa', itemCount: 1 });

    const detail = await agent.get(`${BASE}/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.items).toHaveLength(1);

    const updated = await agent
      .patch(`${BASE}/${id}`)
      .set('X-CSRF-Token', csrf)
      .send({ notes: 'Merci', items: [{ ...ITEM, quantity: '3' }] });

    expect(updated.status).toBe(200);
    expect(updated.body.data.notes).toBe('Merci');
    expect(updated.body.data.subtotal).toBe(3000);
    expect(updated.body.data.total).toBe(3540);

    const removed = await agent.delete(`${BASE}/${id}`).set('X-CSRF-Token', csrf);
    expect(removed.status).toBe(204);
    expect((await agent.get(`${BASE}/${id}`)).status).toBe(404);
    expect((await agent.get(BASE)).body.meta.total).toBe(0);
  });

  it('filtre par statut et référence', async () => {
    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });
    const clientId = await createClient(agent, csrf);

    await createInvoice(agent, csrf, {
      client_id: clientId,
      client_reference: 'PO-ALPHA',
      items: [],
    });
    await createInvoice(agent, csrf, { client_id: clientId, items: [] });

    expect((await agent.get(`${BASE}?status=draft`)).body.meta.total).toBe(2);
    expect((await agent.get(`${BASE}?status=issued`)).body.meta.total).toBe(0);
    expect((await agent.get(`${BASE}?reference=PO-ALPHA`)).body.meta.total).toBe(1);
    expect((await agent.get(`${BASE}?client_id=${clientId}`)).body.meta.total).toBe(2);
  });
});

describe('Validation', () => {
  it('rejette les lignes et exonérations invalides', async () => {
    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });
    const clientId = await createClient(agent, csrf);

    const noCode = await createInvoice(agent, csrf, {
      client_id: clientId,
      items: [{ ...ITEM, tax_rate: '0' }],
    });
    expect(noCode.status).toBe(422);
    expect(noCode.body.error.code).toBe('VALIDATION_ERROR');

    const decimalPrice = await createInvoice(agent, csrf, {
      client_id: clientId,
      items: [{ ...ITEM, unit_price: 12.5 }],
    });
    expect(decimalPrice.status).toBe(422);

    const massAssignment = await createInvoice(agent, csrf, {
      client_id: clientId,
      company_id: '9',
      items: [],
    });
    expect(massAssignment.status).toBe(422);

    const quoteId = await createInvoice(agent, csrf, {
      client_id: clientId,
      quote_id: '9',
      items: [],
    });
    expect(quoteId.status).toBe(422);

    const badStatus = await agent.get(`${BASE}?status=paid`);
    expect(badStatus.status).toBe(422);
  });

  it('refuse un client inexistant', async () => {
    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });

    const response = await createInvoice(agent, csrf, { client_id: '999999', items: [] });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });
});

describe('Émission et annulation', () => {
  it('attribue un numéro à l’émission, fige la facture puis l’annule', async () => {
    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });
    const clientId = await createClient(agent, csrf);
    const created = await createInvoice(agent, csrf, { client_id: clientId, items: [ITEM] });
    const id = created.body.data.id;

    const issued = await agent.post(`${BASE}/${id}/issue`).set('X-CSRF-Token', csrf);

    expect(issued.status).toBe(200);
    expect(issued.body.data.status).toBe('issued');
    expect(issued.body.data.number).toMatch(/^FAC-\d{4}-\d{4}$/);
    expect(issued.body.data.issueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(issued.body.data.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(issued.body.data.clientSnapshot).toMatchObject({ name: 'Awa' });
    expect(issued.body.data.issuerSnapshot).toMatchObject({ name: 'Alpha' });

    const patch = await agent
      .patch(`${BASE}/${id}`)
      .set('X-CSRF-Token', csrf)
      .send({ notes: 'Interdit' });
    expect(patch.status).toBe(409);

    const remove = await agent.delete(`${BASE}/${id}`).set('X-CSRF-Token', csrf);
    expect(remove.status).toBe(409);

    const again = await agent.post(`${BASE}/${id}/issue`).set('X-CSRF-Token', csrf);
    expect(again.status).toBe(409);

    const noReason = await agent.post(`${BASE}/${id}/cancel`).set('X-CSRF-Token', csrf).send({});
    expect(noReason.status).toBe(422);

    const cancelled = await agent
      .post(`${BASE}/${id}/cancel`)
      .set('X-CSRF-Token', csrf)
      .send({ reason: 'Erreur de saisie' });

    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data).toMatchObject({
      status: 'cancelled',
      number: issued.body.data.number,
      cancelReason: 'Erreur de saisie',
    });

    const secondCancel = await agent
      .post(`${BASE}/${id}/cancel`)
      .set('X-CSRF-Token', csrf)
      .send({ reason: 'Encore' });
    expect(secondCancel.status).toBe(409);
  });

  it('refuse l’émission d’une facture sans ligne', async () => {
    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });
    const clientId = await createClient(agent, csrf);
    const created = await createInvoice(agent, csrf, { client_id: clientId, items: [] });

    const issued = await agent
      .post(`${BASE}/${created.body.data.id}/issue`)
      .set('X-CSRF-Token', csrf);

    expect(issued.status).toBe(422);
  });
});

describe('Conversion de devis', () => {
  it('convertit un devis envoyé en facture brouillon éditable', async () => {
    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });
    const clientId = await createClient(agent, csrf);

    const quote = await agent
      .post(QUOTES)
      .set('X-CSRF-Token', csrf)
      .send({ client_id: clientId, client_reference: 'PO-1', items: [ITEM] });
    const quoteId = quote.body.data.id;

    await agent.post(`${QUOTES}/${quoteId}/mark-sent`).set('X-CSRF-Token', csrf);

    const converted = await agent.post(`${QUOTES}/${quoteId}/convert`).set('X-CSRF-Token', csrf);

    expect(converted.status).toBe(201);
    expect(converted.body.data).toMatchObject({
      clientId,
      quoteId,
      status: 'draft',
      number: null,
      clientReference: 'PO-1',
      total: 2360,
    });
    expect(converted.body.data.items).toHaveLength(1);

    const invoiceId = converted.body.data.id;
    expect((await agent.get(`${BASE}/${invoiceId}`)).status).toBe(200);

    const quoteAfter = await agent.get(`${QUOTES}/${quoteId}`);
    expect(quoteAfter.body.data.status).toBe('converted');

    const again = await agent.post(`${QUOTES}/${quoteId}/convert`).set('X-CSRF-Token', csrf);
    expect(again.status).toBe(409);

    const edited = await agent
      .patch(`${BASE}/${invoiceId}`)
      .set('X-CSRF-Token', csrf)
      .send({ items: [{ ...ITEM, quantity: '1' }] });
    expect(edited.status).toBe(200);
    expect(edited.body.data.total).toBe(1180);

    const issued = await agent.post(`${BASE}/${invoiceId}/issue`).set('X-CSRF-Token', csrf);
    expect(issued.status).toBe(200);
    expect(issued.body.data.number).toMatch(/^FAC-\d{4}-\d{4}$/);
  });

  it('refuse de convertir un devis brouillon', async () => {
    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });
    const clientId = await createClient(agent, csrf);
    const quote = await agent
      .post(QUOTES)
      .set('X-CSRF-Token', csrf)
      .send({ client_id: clientId, items: [ITEM] });

    const converted = await agent
      .post(`${QUOTES}/${quote.body.data.id}/convert`)
      .set('X-CSRF-Token', csrf);

    expect(converted.status).toBe(409);
  });
});

describe('PDF facture', () => {
  it('génère un PDF pour un brouillon, une facture émise puis annulée', async () => {
    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });
    const clientId = await createClient(agent, csrf);
    const created = await createInvoice(agent, csrf, {
      client_id: clientId,
      items: [ITEM],
      notes: 'Merci',
      terms: 'Paiement à 30 jours.',
    });
    const id = created.body.data.id;

    const draft = await agent.get(`${BASE}/${id}/pdf`).buffer(true).parse(binaryParser);

    expect(draft.status).toBe(200);
    expect(draft.headers['content-type']).toContain('application/pdf');
    expect(draft.headers['content-disposition']).toContain('facture-brouillon.pdf');
    expect(Buffer.isBuffer(draft.body)).toBe(true);
    expect(draft.body.subarray(0, 5).toString()).toBe('%PDF-');

    await agent.post(`${BASE}/${id}/issue`).set('X-CSRF-Token', csrf);

    const issued = await agent.get(`${BASE}/${id}/pdf`).buffer(true).parse(binaryParser);

    expect(issued.status).toBe(200);
    expect(issued.headers['content-disposition']).toMatch(/FAC-\d{4}-\d{4}\.pdf/);
    expect(issued.body.subarray(0, 5).toString()).toBe('%PDF-');

    await agent.post(`${BASE}/${id}/cancel`).set('X-CSRF-Token', csrf).send({ reason: 'Erreur' });

    const cancelled = await agent.get(`${BASE}/${id}/pdf`).buffer(true).parse(binaryParser);

    expect(cancelled.status).toBe(200);
    expect(cancelled.body.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('interdit le PDF d’une facture d’une autre entreprise', async () => {
    const a = await register({ email: 'a@example.com', company: 'Alpha' });
    const b = await register({ email: 'b@example.com', company: 'Beta' });
    const clientId = await createClient(a.agent, a.csrf);
    const created = await createInvoice(a.agent, a.csrf, { client_id: clientId, items: [ITEM] });

    const response = await b.agent.get(`${BASE}/${created.body.data.id}/pdf`);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });
});

describe('Authentification et CSRF', () => {
  it('refuse l’accès sans authentification', async () => {
    const responses = [
      await request(app).get(BASE),
      await request(app).get(`${BASE}/1`),
      await request(app).post(BASE).send({ client_id: '1', items: [] }),
      await request(app).patch(`${BASE}/1`).send({ notes: 'x' }),
      await request(app).delete(`${BASE}/1`),
      await request(app).post(`${BASE}/1/issue`),
      await request(app).post(`${BASE}/1/cancel`).send({ reason: 'x' }),
      await request(app).get(`${BASE}/1/pdf`),
    ];

    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHENTICATED');
    }
  });

  it('refuse les écritures sans jeton CSRF valide', async () => {
    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });
    const clientId = await createClient(agent, csrf);

    const noHeader = await agent.post(BASE).send({ client_id: clientId, items: [] });
    expect(noHeader.status).toBe(403);
    expect(noHeader.body.error.code).toBe('FORBIDDEN');
  });
});

describe('Isolation multi-tenant', () => {
  it('interdit à une entreprise de voir ou modifier les factures d’une autre', async () => {
    const a = await register({ email: 'a@example.com', company: 'Alpha' });
    const b = await register({ email: 'b@example.com', company: 'Beta' });
    const clientId = await createClient(a.agent, a.csrf);

    const created = await createInvoice(a.agent, a.csrf, { client_id: clientId, items: [ITEM] });
    const id = created.body.data.id;

    expect((await b.agent.get(BASE)).body.meta.total).toBe(0);
    expect((await b.agent.get(`${BASE}/${id}`)).status).toBe(404);

    const patch = await b.agent
      .patch(`${BASE}/${id}`)
      .set('X-CSRF-Token', b.csrf)
      .send({ notes: 'Vol' });
    expect(patch.status).toBe(404);

    const removed = await b.agent.delete(`${BASE}/${id}`).set('X-CSRF-Token', b.csrf);
    expect(removed.status).toBe(404);

    expect((await a.agent.get(`${BASE}/${id}`)).status).toBe(200);
  });
});
