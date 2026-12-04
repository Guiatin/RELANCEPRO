import { describe, expect, it } from 'vitest';
import {
  cancelInvoiceSchema,
  createInvoiceSchema,
  invoiceIdParamSchema,
  listInvoicesQuerySchema,
  parseCreateInvoice,
  updateInvoiceSchema,
} from '../src/validators/invoices.js';

const ITEM = {
  description: 'Prestation',
  quantity: '2',
  unit_price: 1000,
  tax_rate: '18',
};

function issues(schema, value) {
  const result = schema.safeParse(value);

  return result.success ? [] : result.error.issues;
}

function fields(schema, value) {
  return issues(schema, value).flatMap((issue) =>
    issue.code === 'unrecognized_keys' && Array.isArray(issue.keys)
      ? issue.keys
      : [issue.path.join('.')],
  );
}

describe('createInvoiceSchema', () => {
  it('accepte une facture valide et normalise les décimales', () => {
    const result = createInvoiceSchema.safeParse({
      client_id: '1',
      due_date: '2026-12-31',
      notes: 'Merci',
      items: [ITEM],
    });

    expect(result.success).toBe(true);
    expect(result.data.items[0]).toMatchObject({
      description: 'Prestation',
      quantity: '2.00',
      unit_price: 1000,
      discount_rate: '0.00',
      tax_rate: '18.00',
    });
  });

  it('accepte un brouillon sans ligne', () => {
    expect(createInvoiceSchema.safeParse({ client_id: '1', items: [] }).success).toBe(true);
  });

  it('rejette un client manquant, un champ inconnu ou un quote_id fourni', () => {
    expect(fields(createInvoiceSchema, { items: [] })).toContain('client_id');
    expect(fields(createInvoiceSchema, { client_id: '1', company_id: '9' })).toContain(
      'company_id',
    );
    expect(fields(createInvoiceSchema, { client_id: '1', quote_id: '9' })).toContain('quote_id');
    expect(fields(createInvoiceSchema, { client_id: '1', id: '9' })).toContain('id');
  });

  it('rejette une échéance invalide', () => {
    expect(fields(createInvoiceSchema, { client_id: '1', due_date: '2026-13-01' })).toContain(
      'due_date',
    );
  });

  it('rejette les quantités, prix et taux hors bornes', () => {
    expect(
      fields(createInvoiceSchema, { client_id: '1', items: [{ ...ITEM, quantity: 0 }] }),
    ).toContain('items.0.quantity');
    expect(
      fields(createInvoiceSchema, { client_id: '1', items: [{ ...ITEM, unit_price: 12.5 }] }),
    ).toContain('items.0.unit_price');
    expect(
      fields(createInvoiceSchema, { client_id: '1', items: [{ ...ITEM, tax_rate: '0' }] }),
    ).toContain('items.0.tax_exemption_code');
  });
});

describe('updateInvoiceSchema', () => {
  it('accepte une modification partielle', () => {
    expect(updateInvoiceSchema.safeParse({ notes: 'Nouvelle note' }).success).toBe(true);
    expect(updateInvoiceSchema.safeParse({ items: [] }).success).toBe(true);
  });

  it('rejette une modification vide ou un champ inconnu', () => {
    expect(fields(updateInvoiceSchema, {})).toContain('');
    expect(fields(updateInvoiceSchema, { company_id: '9' })).toContain('company_id');
  });
});

describe('cancelInvoiceSchema', () => {
  it('exige un motif non vide', () => {
    expect(cancelInvoiceSchema.safeParse({ reason: 'Erreur de saisie' }).success).toBe(true);
    expect(fields(cancelInvoiceSchema, { reason: '   ' })).toContain('reason');
    expect(fields(cancelInvoiceSchema, {})).toContain('reason');
    expect(fields(cancelInvoiceSchema, { reason: 'x', extra: 'y' })).toContain('extra');
  });
});

describe('listInvoicesQuerySchema', () => {
  it('accepte des filtres valides', () => {
    expect(
      listInvoicesQuerySchema.safeParse({
        status: 'issued',
        client_id: '12',
        reference: 'PO-1',
        from: '2026-01-01',
        to: '2026-12-31',
        overdue: 'true',
        page: '2',
        limit: '50',
      }).success,
    ).toBe(true);
  });

  it('rejette un statut, une date ou une limite invalide', () => {
    expect(fields(listInvoicesQuerySchema, { status: 'paid' })).toContain('status');
    expect(fields(listInvoicesQuerySchema, { from: '2026-13-01' })).toContain('from');
    expect(fields(listInvoicesQuerySchema, { limit: '500' })).toContain('limit');
    expect(fields(listInvoicesQuerySchema, { overdue: 'yes' })).toContain('overdue');
  });
});

describe('invoiceIdParamSchema', () => {
  it('accepte un identifiant BIGINT positif et rejette les autres', () => {
    expect(invoiceIdParamSchema.safeParse({ id: '9007199254740993' }).success).toBe(true);
    expect(invoiceIdParamSchema.safeParse({ id: '0' }).success).toBe(false);
    expect(invoiceIdParamSchema.safeParse({ id: 'abc' }).success).toBe(false);
  });
});

describe('parseCreateInvoice', () => {
  it('lève une erreur 422 détaillée pour un corps invalide', () => {
    expect(() => parseCreateInvoice({ items: [] })).toThrowError(
      expect.objectContaining({ status: 422, code: 'VALIDATION_ERROR' }),
    );
  });
});
