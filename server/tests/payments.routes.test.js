import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { pool } from '../src/config/db.js';
import { runMigrations } from '../src/db/migrate.js';

const INVOICES = '/api/v1/invoices';
const PAYMENTS = '/api/v1/payments';
const CLIENTS = '/api/v1/clients';
const PASSWORD = 'MotDePasse!42';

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

  return { agent, csrf: cookieValue(response, 'csrf_token') };
}

async function createClient(agent, csrf, name = 'Awa') {
  const response = await agent.post(CLIENTS).set('X-CSRF-Token', csrf).send({ name });

  return response.body.data.id;
}

const ITEM = {
  description: 'Prestation',
  quantity: '2',
  unit_price: 1000,
  tax_rate: '18',
};

async function createIssuedInvoice(agent, csrf) {
  const clientId = await createClient(agent, csrf);
  const created = await agent
    .post(INVOICES)
    .set('X-CSRF-Token', csrf)
    .send({ client_id: clientId, items: [ITEM] });
  const id = created.body.data.id;

  await agent.post(`${INVOICES}/${id}/issue`).set('X-CSRF-Token', csrf);

  return { id, clientId };
}

function pay(agent, csrf, invoiceId, body) {
  return agent.post(`${INVOICES}/${invoiceId}/payments`).set('X-CSRF-Token', csrf).send(body);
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

describe('Enregistrement et solde', () => {
  it('enregistre des paiements partiels puis soldé et met à jour les statuts', async () => {
    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });
    const { id } = await createIssuedInvoice(agent, csrf);

    const first = await pay(agent, csrf, id, { amount: 1000, method: 'cash' });

    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({
      invoiceId: id,
      amount: 1000,
      method: 'cash',
      status: 'recorded',
    });

    const partial = await agent.get(`${INVOICES}/${id}`);
    expect(partial.body.data).toMatchObject({
      paidTotal: 1000,
      balanceDue: 1360,
      paymentStatus: 'partial',
    });

    const second = await pay(agent, csrf, id, {
      amount: 1360,
      method: 'mobile_money',
      reference: 'MOMO-1',
    });
    expect(second.status).toBe(201);

    const paid = await agent.get(`${INVOICES}/${id}`);
    expect(paid.body.data).toMatchObject({
      paidTotal: 2360,
      balanceDue: 0,
      paymentStatus: 'paid',
    });

    const list = await agent.get(`${PAYMENTS}?invoice_id=${id}`);
    expect(list.status).toBe(200);
    expect(list.body.meta.total).toBe(2);
    expect(list.body.data[0].invoiceId).toBe(id);
  });

  it('refuse un montant supérieur au solde restant', async () => {
    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });
    const { id } = await createIssuedInvoice(agent, csrf);

    await pay(agent, csrf, id, { amount: 2000, method: 'cash' });

    const response = await pay(agent, csrf, id, { amount: 400, method: 'cash' });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('CONFLICT');
  });

  it('refuse un paiement sur une facture brouillon ou annulée', async () => {
    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });
    const clientId = await createClient(agent, csrf);
    const draft = await agent
      .post(INVOICES)
      .set('X-CSRF-Token', csrf)
      .send({ client_id: clientId, items: [ITEM] });

    const onDraft = await pay(agent, csrf, draft.body.data.id, { amount: 100, method: 'cash' });
    expect(onDraft.status).toBe(409);

    const { id } = await createIssuedInvoice(agent, csrf);
    await agent.post(`${INVOICES}/${id}/cancel`).set('X-CSRF-Token', csrf).send({ reason: 'Erreur' });

    const onCancelled = await pay(agent, csrf, id, { amount: 100, method: 'cash' });
    expect(onCancelled.status).toBe(409);
  });

  it('refuse un montant nul et un moyen inconnu', async () => {
    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });
    const { id } = await createIssuedInvoice(agent, csrf);

    expect((await pay(agent, csrf, id, { amount: 0, method: 'cash' })).status).toBe(422);
    expect((await pay(agent, csrf, id, { amount: 100, method: 'bitcoin' })).status).toBe(422);
  });
});

describe('Annulation et recalcul', () => {
  it('annule un paiement motivé et recalcule le solde', async () => {
    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });
    const { id } = await createIssuedInvoice(agent, csrf);
    const created = await pay(agent, csrf, id, { amount: 1000, method: 'cash' });
    const paymentId = created.body.data.id;

    const noReason = await agent
      .post(`${PAYMENTS}/${paymentId}/void`)
      .set('X-CSRF-Token', csrf)
      .send({});
    expect(noReason.status).toBe(422);

    const cancelled = await agent
      .post(`${PAYMENTS}/${paymentId}/void`)
      .set('X-CSRF-Token', csrf)
      .send({ reason: 'Erreur de saisie' });

    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data).toMatchObject({
      status: 'voided',
      voidReason: 'Erreur de saisie',
    });

    const detail = await agent.get(`${INVOICES}/${id}`);
    expect(detail.body.data).toMatchObject({
      paidTotal: 0,
      balanceDue: 2360,
      paymentStatus: 'pending',
    });

    const again = await agent
      .post(`${PAYMENTS}/${paymentId}/void`)
      .set('X-CSRF-Token', csrf)
      .send({ reason: 'Encore' });
    expect(again.status).toBe(409);
  });
});

describe('Filtre payment_status', () => {
  it('filtre les factures selon leur état de paiement', async () => {
    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });
    const { id } = await createIssuedInvoice(agent, csrf);

    expect((await agent.get(`${INVOICES}?payment_status=pending`)).body.meta.total).toBe(1);
    expect((await agent.get(`${INVOICES}?payment_status=paid`)).body.meta.total).toBe(0);

    await pay(agent, csrf, id, { amount: 1000, method: 'cash' });

    expect((await agent.get(`${INVOICES}?payment_status=partial`)).body.meta.total).toBe(1);
    expect((await agent.get(`${INVOICES}?payment_status=unpaid`)).body.meta.total).toBe(0);
    expect((await agent.get(`${INVOICES}?payment_status=invalid`)).status).toBe(422);
  });
});

describe('Isolation multi-tenant', () => {
  it('interdit à une entreprise de payer ou d’annuler chez une autre', async () => {
    const a = await register({ email: 'a@example.com', company: 'Alpha' });
    const b = await register({ email: 'b@example.com', company: 'Beta' });
    const { id } = await createIssuedInvoice(a.agent, a.csrf);
    const payment = await pay(a.agent, a.csrf, id, { amount: 1000, method: 'cash' });
    const paymentId = payment.body.data.id;

    expect((await pay(b.agent, b.csrf, id, { amount: 100, method: 'cash' })).status).toBe(404);
    expect(
      (
        await b.agent
          .post(`${PAYMENTS}/${paymentId}/void`)
          .set('X-CSRF-Token', b.csrf)
          .send({ reason: 'vol' })
      ).status,
    ).toBe(404);
    expect((await b.agent.get(PAYMENTS)).body.meta.total).toBe(0);
    expect((await a.agent.get(`${INVOICES}/${id}`)).body.data.paidTotal).toBe(1000);
  });
});

describe('Authentification et CSRF', () => {
  it('refuse l’accès sans authentification et sans CSRF', async () => {
    expect((await request(app).get(PAYMENTS)).status).toBe(401);
    expect(
      (await request(app).post(`${INVOICES}/1/payments`).send({ amount: 1, method: 'cash' }))
        .status,
    ).toBe(401);
    expect(
      (await request(app).post(`${PAYMENTS}/1/void`).send({ reason: 'x' })).status,
    ).toBe(401);

    const { agent, csrf } = await register({ email: 'a@example.com', company: 'Alpha' });
    const { id } = await createIssuedInvoice(agent, csrf);

    const noCsrf = await agent
      .post(`${INVOICES}/${id}/payments`)
      .send({ amount: 100, method: 'cash' });
    expect(noCsrf.status).toBe(403);
  });
});
