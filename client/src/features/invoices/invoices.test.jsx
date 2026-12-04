import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import InvoiceDetailPage from './InvoiceDetailPage.jsx';
import InvoiceFormPage from './InvoiceFormPage.jsx';
import InvoicesPage from './InvoicesPage.jsx';
import {
  cancelInvoice,
  createInvoice,
  deleteInvoice,
  getInvoice,
  issueInvoice,
  listInvoices,
} from './api.js';
import { listClients } from '../clients/api.js';
import { listPayments } from '../payments/api.js';
import { listProducts } from '../products/api.js';

vi.mock('./api.js', () => ({
  listInvoices: vi.fn(),
  getInvoice: vi.fn(),
  createInvoice: vi.fn(),
  updateInvoice: vi.fn(),
  deleteInvoice: vi.fn(),
  issueInvoice: vi.fn(),
  cancelInvoice: vi.fn(),
}));

vi.mock('../clients/api.js', () => ({ listClients: vi.fn() }));
vi.mock('../products/api.js', () => ({ listProducts: vi.fn() }));
vi.mock('../payments/api.js', () => ({
  listPayments: vi.fn(),
  createPayment: vi.fn(),
  voidPayment: vi.fn(),
}));

const ITEM = {
  id: '1',
  companyId: '3',
  invoiceId: '8',
  productId: null,
  position: 0,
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

const INVOICE = {
  id: '8',
  companyId: '3',
  clientId: '5',
  clientName: 'Awa',
  quoteId: null,
  number: 'FAC-2026-0001',
  status: 'issued',
  issueDate: '2026-11-26',
  dueDate: '2026-12-26',
  subtotal: 2000,
  discountTotal: 0,
  taxTotal: 360,
  total: 2360,
  notes: null,
  terms: null,
  clientReference: 'PO-1',
  issuedAt: '2026-11-26T10:00:00.000Z',
  cancelledAt: null,
  cancelReason: null,
  createdAt: '2026-11-26T10:00:00.000Z',
  updatedAt: '2026-11-26T10:00:00.000Z',
  itemCount: 1,
  items: [ITEM],
  paymentStatus: 'pending',
  paidTotal: 0,
  balanceDue: 2360,
};

const DRAFT = {
  ...INVOICE,
  number: null,
  status: 'draft',
  issueDate: null,
  issuedAt: null,
};

function renderList() {
  render(
    <MemoryRouter initialEntries={['/app/invoices']}>
      <Routes>
        <Route path="/app/invoices" element={<InvoicesPage />} />
        <Route path="/app/invoices/nouveau" element={<p>Nouvelle facture</p>} />
        <Route path="/app/invoices/:id" element={<p>Fiche facture</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

function renderCreateForm() {
  render(
    <MemoryRouter initialEntries={['/app/invoices/nouveau']}>
      <Routes>
        <Route path="/app/invoices/nouveau" element={<InvoiceFormPage />} />
        <Route path="/app/invoices/:id" element={<p>Fiche créée</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

function renderDetail() {
  render(
    <MemoryRouter initialEntries={['/app/invoices/8']}>
      <Routes>
        <Route path="/app/invoices" element={<p>Liste factures</p>} />
        <Route path="/app/invoices/:id" element={<InvoiceDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  listClients.mockResolvedValue({ data: [{ id: '5', name: 'Awa' }], meta: { total: 1 } });
  listProducts.mockResolvedValue({ data: [], meta: { total: 0 } });
  listPayments.mockResolvedValue({ data: [], meta: { page: 1, limit: 100, total: 0 } });
});

describe('InvoicesPage', () => {
  it('affiche les factures avec leur numéro, statut et total', async () => {
    listInvoices.mockResolvedValue({ data: [INVOICE], meta: { page: 1, limit: 20, total: 1 } });

    renderList();

    expect((await screen.findAllByText('FAC-2026-0001')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Awa').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Émise').length).toBeGreaterThan(0);
    expect(screen.getAllByText('2 360 FCFA').length).toBeGreaterThan(0);
  });

  it('affiche un état vide et permet de créer une facture', async () => {
    listInvoices.mockResolvedValue({ data: [], meta: { page: 1, limit: 20, total: 0 } });

    renderList();

    expect(await screen.findByText('Aucune facture pour le moment')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /nouvelle facture/i }).length).toBeGreaterThan(0);
  });

  it('supprime un brouillon après confirmation', async () => {
    listInvoices.mockResolvedValue({ data: [DRAFT], meta: { page: 1, limit: 20, total: 1 } });
    deleteInvoice.mockResolvedValue(undefined);
    const user = userEvent.setup();

    renderList();
    await screen.findByText('Brouillon');

    await user.click(screen.getAllByRole('button', { name: 'Supprimer la facture 8' })[0]);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Supprimer' }));

    await waitFor(() => expect(deleteInvoice).toHaveBeenCalledWith('8'));
    expect(await screen.findByText('Facture supprimée.')).toBeInTheDocument();
  });
});

describe('InvoiceFormPage', () => {
  it('valide le client puis crée une facture avec une ligne', async () => {
    createInvoice.mockResolvedValue({ id: '9' });
    const user = userEvent.setup();

    renderCreateForm();

    await user.click(screen.getByRole('button', { name: /créer la facture/i }));
    expect(await screen.findByText('Sélectionnez un client.')).toBeInTheDocument();
    expect(createInvoice).not.toHaveBeenCalled();

    await screen.findByRole('option', { name: 'Awa' });
    await user.selectOptions(screen.getByLabelText('Client *'), '5');

    await user.click(screen.getByRole('button', { name: /ajouter une ligne/i }));
    await user.type(screen.getByLabelText('Description *'), 'Prestation');
    await user.type(screen.getByLabelText('Prix unitaire (FCFA) *'), '1500');

    await user.click(screen.getByRole('button', { name: /créer la facture/i }));

    await waitFor(() =>
      expect(createInvoice).toHaveBeenCalledWith(
        expect.objectContaining({
          client_id: '5',
          client_reference: null,
          due_date: null,
          items: [
            expect.objectContaining({
              product_id: null,
              description: 'Prestation',
              quantity: '1',
              unit_price: 1500,
              discount_rate: '0',
              tax_rate: '18',
            }),
          ],
        }),
      ),
    );
    expect(await screen.findByText('Fiche créée')).toBeInTheDocument();
  });
});

describe('InvoiceDetailPage', () => {
  it('émet un brouillon et affiche le numéro attribué', async () => {
    getInvoice.mockResolvedValue(DRAFT);
    issueInvoice.mockResolvedValue({ ...DRAFT, status: 'issued', number: 'FAC-2026-0001' });
    const user = userEvent.setup();

    renderDetail();

    expect(await screen.findByRole('heading', { name: 'Awa' })).toBeInTheDocument();
    expect(screen.getByText('Prestation')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /émettre/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Émettre' }));

    await waitFor(() => expect(issueInvoice).toHaveBeenCalledWith('8'));
    expect(
      await screen.findByText('Facture émise sous le numéro FAC-2026-0001.'),
    ).toBeInTheDocument();
  });

  it('annule une facture émise avec un motif obligatoire', async () => {
    getInvoice.mockResolvedValue(INVOICE);
    cancelInvoice.mockResolvedValue({ ...INVOICE, status: 'cancelled', cancelReason: 'Erreur' });
    const user = userEvent.setup();

    renderDetail();

    await screen.findByRole('heading', { name: 'Awa' });

    await user.click(screen.getByRole('button', { name: /^annuler$/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Annuler la facture' }));

    expect(
      await within(dialog).findByText("Le motif d'annulation est requis."),
    ).toBeInTheDocument();
    expect(cancelInvoice).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText('Motif d’annulation *'), 'Erreur');
    await user.click(within(dialog).getByRole('button', { name: 'Annuler la facture' }));

    await waitFor(() => expect(cancelInvoice).toHaveBeenCalledWith('8', 'Erreur'));
    expect(await screen.findByText('Facture annulée.')).toBeInTheDocument();
  });
});
