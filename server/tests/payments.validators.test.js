import { describe, expect, it } from 'vitest';
import {
  createPaymentSchema,
  listPaymentsQuerySchema,
  parseCreatePayment,
  paymentIdParamSchema,
  voidPaymentSchema,
} from '../src/validators/payments.js';

function fields(schema, value) {
  const result = schema.safeParse(value);

  if (result.success) return [];

  return result.error.issues.flatMap((issue) =>
    issue.code === 'unrecognized_keys' && Array.isArray(issue.keys)
      ? issue.keys
      : [issue.path.join('.')],
  );
}

describe('createPaymentSchema', () => {
  it('accepte un paiement valide', () => {
    expect(
      createPaymentSchema.safeParse({
        amount: 1000,
        method: 'cash',
        reference: 'C-1',
        paid_at: '2026-11-26',
        notes: 'Merci',
      }).success,
    ).toBe(true);
  });

  it('rejette les montants non entiers, nuls ou hors bornes', () => {
    expect(fields(createPaymentSchema, { amount: 12.5, method: 'cash' })).toContain('amount');
    expect(fields(createPaymentSchema, { amount: 0, method: 'cash' })).toContain('amount');
    expect(fields(createPaymentSchema, { amount: -5, method: 'cash' })).toContain('amount');
    expect(fields(createPaymentSchema, { amount: 1000000000000, method: 'cash' })).toContain(
      'amount',
    );
  });

  it('rejette un moyen de paiement inconnu et un champ non autorisé', () => {
    expect(fields(createPaymentSchema, { amount: 10, method: 'bitcoin' })).toContain('method');
    expect(
      fields(createPaymentSchema, { amount: 10, method: 'cash', company_id: '9' }),
    ).toContain('company_id');
  });

  it('rejette une date de paiement invalide', () => {
    expect(
      fields(createPaymentSchema, { amount: 10, method: 'cash', paid_at: '2026-13-01' }),
    ).toContain('paid_at');
  });
});

describe('voidPaymentSchema', () => {
  it('exige un motif non vide', () => {
    expect(voidPaymentSchema.safeParse({ reason: 'Erreur' }).success).toBe(true);
    expect(fields(voidPaymentSchema, { reason: '   ' })).toContain('reason');
    expect(fields(voidPaymentSchema, {})).toContain('reason');
    expect(fields(voidPaymentSchema, { reason: 'x', extra: 'y' })).toContain('extra');
  });
});

describe('listPaymentsQuerySchema', () => {
  it('accepte des filtres valides', () => {
    expect(
      listPaymentsQuerySchema.safeParse({
        invoice_id: '12',
        method: 'mobile_money',
        status: 'recorded',
        from: '2026-01-01',
        to: '2026-12-31',
        page: '2',
        limit: '50',
      }).success,
    ).toBe(true);
  });

  it('rejette méthode, statut, date et limite invalides', () => {
    expect(fields(listPaymentsQuerySchema, { method: 'bitcoin' })).toContain('method');
    expect(fields(listPaymentsQuerySchema, { status: 'paid' })).toContain('status');
    expect(fields(listPaymentsQuerySchema, { from: '2026-13-01' })).toContain('from');
    expect(fields(listPaymentsQuerySchema, { limit: '500' })).toContain('limit');
  });
});

describe('paymentIdParamSchema', () => {
  it('accepte un identifiant BIGINT positif et rejette les autres', () => {
    expect(paymentIdParamSchema.safeParse({ id: '9007199254740993' }).success).toBe(true);
    expect(paymentIdParamSchema.safeParse({ id: '0' }).success).toBe(false);
    expect(paymentIdParamSchema.safeParse({ id: 'abc' }).success).toBe(false);
  });
});

describe('parseCreatePayment', () => {
  it('lève une erreur 422 détaillée pour un corps invalide', () => {
    expect(() => parseCreatePayment({ amount: 0, method: 'cash' })).toThrowError(
      expect.objectContaining({ status: 422, code: 'VALIDATION_ERROR' }),
    );
  });
});
