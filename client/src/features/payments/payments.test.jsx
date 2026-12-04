import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PaymentsPage from './PaymentsPage.jsx';
import RecordPaymentDialog from './RecordPaymentDialog.jsx';
import { createPayment, listPayments, voidPayment } from './api.js';
import { paymentFormSchema, toPaymentPayload, voidPaymentFormSchema } from './schemas.js';

vi.mock('./api.js', () => ({
  listPayments: vi.fn(),
  createPayment: vi.fn(),
  voidPayment: vi.fn(),
}));

const PAYMENT = {
  id: '1',
  invoiceId: '8',
  invoiceNumber: 'FAC-2026-0001',
  clientName: 'Awa',
  amount: 1000,
  method: 'cash',
  reference: null,
  paidAt: '2026-11-26T10:00:00.000Z',
  status: 'recorded',
};

const VOIDED = {
  ...PAYMENT,
  id: '2',
  amount: 500,
  status: 'voided',
  voidReason: 'Erreur',
};

const INVOICE = {
  id: '8',
  number: 'FAC-2026-0001',
  balanceDue: 2360,
};

beforeEach(() => {
  vi.clearAllMocks();
  listPayments.mockResolvedValue({
    data: [PAYMENT, VOIDED],
    meta: { page: 1, limit: 20, total: 2 },
  });
});

describe('PaymentsPage', () => {
  it('affiche les paiements et annule un paiement motivé', async () => {
    voidPayment.mockResolvedValue({ ...PAYMENT, status: 'voided', voidReason: 'Doublon' });
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <PaymentsPage />
      </MemoryRouter>,
    );

    expect((await screen.findAllByText('FAC-2026-0001')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Awa').length).toBeGreaterThan(0);
    expect(screen.getAllByText('1 000 FCFA').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Espèces').length).toBeGreaterThan(0);
    expect(screen.getByText('Annulé')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^annuler le paiement de/i }));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Annuler le paiement' }));
    expect(
      await within(dialog).findByText("Le motif d'annulation est requis."),
    ).toBeInTheDocument();
    expect(voidPayment).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText('Motif de l’annulation'), 'Doublon');
    await user.click(within(dialog).getByRole('button', { name: 'Annuler le paiement' }));

    await waitFor(() => expect(voidPayment).toHaveBeenCalledWith('1', 'Doublon'));
    expect(await screen.findByText('Paiement annulé.')).toBeInTheDocument();
  });
});

describe('RecordPaymentDialog', () => {
  it('valide puis enregistre un paiement', async () => {
    createPayment.mockResolvedValue({ id: '3', amount: 1000 });
    const onRecorded = vi.fn();
    const user = userEvent.setup();

    render(
      <RecordPaymentDialog open invoice={INVOICE} onClose={vi.fn()} onRecorded={onRecorded} />,
    );

    const amount = screen.getByLabelText('Montant (FCFA)');
    expect(amount).toHaveValue(2360);

    await user.clear(amount);
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Le montant est requis.')).toBeInTheDocument();
    expect(createPayment).not.toHaveBeenCalled();

    await user.type(amount, '1000');
    await user.selectOptions(screen.getByLabelText('Moyen de paiement'), 'mobile_money');
    await user.type(screen.getByLabelText('Référence (optionnel)'), 'MOMO-1');
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() =>
      expect(createPayment).toHaveBeenCalledWith('8', {
        amount: 1000,
        method: 'mobile_money',
        paid_at: null,
        reference: 'MOMO-1',
        notes: null,
      }),
    );
    expect(onRecorded).toHaveBeenCalledWith({ id: '3', amount: 1000 });
  });
});

describe('Validateurs paiement', () => {
  it('accepte un montant entier positif et rejette les décimales', () => {
    expect(
      paymentFormSchema.safeParse({
        amount: '1500',
        method: 'cash',
        paid_at: '',
        reference: '',
        notes: '',
      }).success,
    ).toBe(true);

    expect(
      paymentFormSchema.safeParse({
        amount: '15.5',
        method: 'cash',
        paid_at: '',
        reference: '',
        notes: '',
      }).success,
    ).toBe(false);
  });

  it('convertit le formulaire en charge utile API', () => {
    expect(
      toPaymentPayload({
        amount: '1500',
        method: 'bank_transfer',
        paid_at: '2026-12-01',
        reference: '  VIR-1 ',
        notes: '  ',
      }),
    ).toEqual({
      amount: 1500,
      method: 'bank_transfer',
      paid_at: '2026-12-01',
      reference: 'VIR-1',
      notes: null,
    });
  });

  it('exige un motif d’annulation', () => {
    expect(voidPaymentFormSchema.safeParse({ reason: '   ' }).success).toBe(false);
    expect(voidPaymentFormSchema.safeParse({ reason: 'Erreur' }).success).toBe(true);
  });
});
