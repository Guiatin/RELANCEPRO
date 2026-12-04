import { describe, expect, it } from 'vitest';
import { previewLine as invoicePreviewLine } from '../invoices/schemas.js';
import { previewLine } from './schemas.js';

describe('previewLine', () => {
  it('applique le même arrondi demi-supérieur que le serveur', () => {
    expect(
      previewLine({ quantity: '2.30', unit_price: '12345', discount_rate: '0', tax_rate: '0' }),
    ).toEqual({ subtotal: 28394, discount: 0, tax: 0, total: 28394 });
  });

  it('applique remise et TVA sans calcul flottant', () => {
    expect(
      previewLine({ quantity: '2.30', unit_price: '12345', discount_rate: '5', tax_rate: '18' }),
    ).toEqual({ subtotal: 28394, discount: 1420, tax: 4855, total: 31829 });
  });

  it('est partagé avec le formulaire de facture', () => {
    expect(invoicePreviewLine).toBe(previewLine);
  });
});
