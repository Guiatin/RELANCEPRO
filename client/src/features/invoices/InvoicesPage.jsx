import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Eye, Pencil, Plus, ReceiptText, RefreshCw, Search, Trash2 } from 'lucide-react';
import Alert from '../../components/ui/Alert.jsx';
import Badge from '../../components/ui/Badge.jsx';
import Button from '../../components/ui/Button.jsx';
import Card from '../../components/ui/Card.jsx';
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx';
import Select from '../../components/ui/Select.jsx';
import { apiErrorMessage } from '../../lib/errors.js';
import { formatAmount, formatDate } from '../../lib/format.js';
import {
  INVOICE_PAYMENT_STATUS_FILTER_OPTIONS,
  INVOICE_PAYMENT_STATUS_LABELS,
  INVOICE_PAYMENT_STATUS_VARIANTS,
} from '../payments/schemas.js';
import { deleteInvoice, listInvoices } from './api.js';
import {
  INVOICE_STATUS_LABELS,
  INVOICE_STATUS_OPTIONS,
  INVOICE_STATUS_VARIANTS,
  isInvoiceOverdue,
} from './schemas.js';

const PAGE_SIZE = 20;
const INITIAL_FILTERS = { reference: '', status: '', payment_status: '', page: 1 };

function InvoiceStatus({ invoice }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge variant={INVOICE_STATUS_VARIANTS[invoice.status] ?? 'neutral'}>
        {INVOICE_STATUS_LABELS[invoice.status] ?? invoice.status}
      </Badge>
      {isInvoiceOverdue(invoice) && <Badge variant="danger">En retard</Badge>}
      {invoice.status === 'issued' && invoice.paymentStatus && (
        <Badge variant={INVOICE_PAYMENT_STATUS_VARIANTS[invoice.paymentStatus] ?? 'neutral'}>
          {INVOICE_PAYMENT_STATUS_LABELS[invoice.paymentStatus] ?? invoice.paymentStatus}
        </Badge>
      )}
    </span>
  );
}

function InvoiceActions({ invoice, onDelete }) {
  return (
    <div className="flex items-center gap-1">
      <Link
        to={`/app/invoices/${invoice.id}`}
        aria-label={`Consulter la facture ${invoice.number ?? invoice.id}`}
        title="Consulter"
        className="grid size-11 place-items-center rounded-lg text-muted transition hover:bg-app hover:text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
      >
        <Eye className="size-4" aria-hidden="true" />
      </Link>

      {invoice.status === 'draft' && (
        <>
          <Link
            to={`/app/invoices/${invoice.id}/modifier`}
            aria-label={`Modifier la facture ${invoice.number ?? invoice.id}`}
            title="Modifier"
            className="grid size-11 place-items-center rounded-lg text-muted transition hover:bg-app hover:text-navy focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
          >
            <Pencil className="size-4" aria-hidden="true" />
          </Link>
          <button
            type="button"
            onClick={() => onDelete(invoice)}
            aria-label={`Supprimer la facture ${invoice.number ?? invoice.id}`}
            title="Supprimer"
            className="grid size-11 place-items-center rounded-lg text-muted transition hover:bg-red-50 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
          >
            <Trash2 className="size-4" aria-hidden="true" />
          </button>
        </>
      )}
    </div>
  );
}

function TableSkeleton() {
  return Array.from({ length: 5 }, (_, row) => (
    <tr key={row}>
      {Array.from({ length: 6 }, (_, cell) => (
        <td key={cell} className="px-4 py-4">
          <span className="block h-3 w-24 animate-pulse rounded bg-slate-200" />
        </td>
      ))}
    </tr>
  ));
}

export default function InvoicesPage() {
  const location = useLocation();
  const [referenceInput, setReferenceInput] = useState('');
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [invoices, setInvoices] = useState([]);
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [flash, setFlash] = useState(location.state?.flash ?? '');
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  useEffect(() => {
    if (!flash) return undefined;

    const timer = setTimeout(() => setFlash(''), 4500);
    return () => clearTimeout(timer);
  }, [flash]);

  const filtersRef = useRef(filters);

  useEffect(() => {
    filtersRef.current = filters;
  }, [filters]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const reference = referenceInput.trim();

      if (filtersRef.current.reference === reference) return;

      setLoading(true);
      setError('');
      setFilters((current) => ({ ...current, reference, page: 1 }));
    }, 300);

    return () => clearTimeout(timer);
  }, [referenceInput]);

  useEffect(() => {
    let active = true;

    const params = { page: filters.page, limit: PAGE_SIZE };
    if (filters.reference) params.reference = filters.reference;
    if (filters.status) params.status = filters.status;
    if (filters.payment_status) params.payment_status = filters.payment_status;

    listInvoices(params)
      .then((payload) => {
        if (!active) return;

        setInvoices(payload.data);
        setMeta(payload.meta);
      })
      .catch((requestError) => {
        if (!active) return;

        setError(apiErrorMessage(requestError, 'Impossible de charger les factures.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [filters, reloadKey]);

  const total = meta?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasFilters = Boolean(filters.reference || filters.status || filters.payment_status);

  function applyFilter(field, value) {
    setLoading(true);
    setError('');
    setFilters((current) => ({ ...current, [field]: value, page: 1 }));
  }

  function resetFilters() {
    setLoading(true);
    setError('');
    setReferenceInput('');
    setFilters(INITIAL_FILTERS);
  }

  function retry() {
    setLoading(true);
    setError('');
    setReloadKey((key) => key + 1);
  }

  function changePage(page) {
    setLoading(true);
    setFilters((current) => ({ ...current, page }));
  }

  async function confirmDelete() {
    if (!pendingDelete) return;

    setDeleting(true);
    setDeleteError('');

    try {
      await deleteInvoice(pendingDelete.id);
      setPendingDelete(null);
      setFlash('Facture supprimée.');
      setLoading(true);
      setError('');

      if (invoices.length === 1 && filters.page > 1) {
        setFilters((current) => ({ ...current, page: current.page - 1 }));
      } else {
        setReloadKey((key) => key + 1);
      }
    } catch (requestError) {
      setDeleteError(apiErrorMessage(requestError, 'Impossible de supprimer cette facture.'));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-blue">
            Commercial
          </p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-navy sm:text-3xl">Factures</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
            Préparez vos factures en brouillon, émettez-les pour leur attribuer un numéro, puis
            suivez leurs échéances.
          </p>
        </div>

        <Link
          to="/app/invoices/nouveau"
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-navy px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-navy-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy focus-visible:ring-offset-2"
        >
          <Plus className="size-4" aria-hidden="true" />
          Nouvelle facture
        </Link>
      </div>

      {flash && <Alert variant="success">{flash}</Alert>}

      <Card className="space-y-4">
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_220px_260px]">
          <div className="space-y-1.5">
            <label htmlFor="invoice-reference" className="block text-sm font-medium text-navy">
              Référence client
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
              <input
                id="invoice-reference"
                type="search"
                value={referenceInput}
                onChange={(event) => setReferenceInput(event.target.value)}
                placeholder="PO-2026-001…"
                autoComplete="off"
                className="h-11 w-full rounded-xl border border-line bg-white pl-10 pr-3.5 text-sm text-navy outline-none transition placeholder:text-slate-400 focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30"
              />
            </div>
          </div>

          <Select
            id="invoice-status-filter"
            label="Statut"
            options={INVOICE_STATUS_OPTIONS}
            value={filters.status}
            onChange={(event) => applyFilter('status', event.target.value)}
          />

          <Select
            id="invoice-payment-status-filter"
            label="Paiement"
            options={INVOICE_PAYMENT_STATUS_FILTER_OPTIONS}
            value={filters.payment_status}
            onChange={(event) => applyFilter('payment_status', event.target.value)}
          />
        </div>

        <p className="text-sm text-muted" role="status">
          {loading
            ? 'Chargement des factures…'
            : `${total} facture${total > 1 ? 's' : ''}${
                hasFilters ? ' correspondant aux filtres' : ''
              }`}
        </p>
      </Card>

      {error && (
        <Alert variant="error" title="Chargement impossible">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span>{error}</span>
            <Button variant="secondary" onClick={retry}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Réessayer
            </Button>
          </div>
        </Alert>
      )}

      {!error && loading && invoices.length === 0 && (
        <Card className="overflow-hidden p-0">
          <table className="min-w-full text-left text-sm" aria-busy="true">
            <caption className="sr-only">Chargement de la liste des factures</caption>
            <tbody>
              <TableSkeleton />
            </tbody>
          </table>
        </Card>
      )}

      {!error && !loading && invoices.length === 0 && (
        <Card className="flex flex-col items-center gap-3 py-12 text-center">
          <span className="grid size-12 place-items-center rounded-2xl bg-brand-soft text-brand-blue">
            <ReceiptText className="size-6" aria-hidden="true" />
          </span>
          <h2 className="text-lg font-bold text-navy">
            {hasFilters ? 'Aucune facture ne correspond' : 'Aucune facture pour le moment'}
          </h2>
          <p className="max-w-md text-sm leading-6 text-muted">
            {hasFilters
              ? 'Modifiez votre recherche ou réinitialisez les filtres.'
              : 'Créez votre première facture ou convertissez un devis accepté.'}
          </p>
          {hasFilters ? (
            <Button variant="secondary" onClick={resetFilters}>
              Réinitialiser les filtres
            </Button>
          ) : (
            <Link
              to="/app/invoices/nouveau"
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-navy px-4 text-sm font-semibold text-white transition hover:bg-navy-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy focus-visible:ring-offset-2"
            >
              <Plus className="size-4" aria-hidden="true" />
              Nouvelle facture
            </Link>
          )}
        </Card>
      )}

      {!error && invoices.length > 0 && (
        <div className="space-y-4">
          <Card className="hidden overflow-hidden p-0 md:block">
            <table className="min-w-full text-left text-sm">
              <caption className="sr-only">Liste des factures</caption>
              <thead className="bg-app text-xs font-semibold uppercase tracking-wide text-muted">
                <tr>
                  <th scope="col" className="px-4 py-3">
                    Numéro
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Client
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Statut
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Échéance
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Total
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {invoices.map((invoice) => (
                  <tr key={invoice.id} className="transition hover:bg-app/60">
                    <td className="px-4 py-3">
                      <Link
                        to={`/app/invoices/${invoice.id}`}
                        className="font-semibold text-navy hover:text-brand-blue"
                      >
                        {invoice.number ?? 'Brouillon'}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-navy">{invoice.clientName}</td>
                    <td className="px-4 py-3">
                      <InvoiceStatus invoice={invoice} />
                    </td>
                    <td className="px-4 py-3 text-muted">
                      {formatDate(invoice.dueDate ?? invoice.issueDate ?? invoice.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums text-navy">
                      {formatAmount(invoice.total)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end">
                        <InvoiceActions invoice={invoice} onDelete={setPendingDelete} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <ul className="space-y-3 md:hidden">
            {invoices.map((invoice) => (
              <li key={invoice.id}>
                <Card className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link
                        to={`/app/invoices/${invoice.id}`}
                        className="block truncate text-base font-bold text-navy hover:text-brand-blue"
                      >
                        {invoice.number ?? 'Brouillon'}
                      </Link>
                      <p className="mt-1 truncate text-sm text-muted">{invoice.clientName}</p>
                    </div>
                    <InvoiceStatus invoice={invoice} />
                  </div>

                  <dl className="flex items-center justify-between gap-3 text-sm">
                    <div>
                      <dt className="sr-only">Échéance</dt>
                      <dd className="text-muted">
                        {formatDate(invoice.dueDate ?? invoice.issueDate ?? invoice.createdAt)}
                      </dd>
                    </div>
                    <div>
                      <dt className="sr-only">Total</dt>
                      <dd className="font-semibold tabular-nums text-navy">
                        {formatAmount(invoice.total)}
                      </dd>
                    </div>
                  </dl>

                  <div className="flex justify-end border-t border-line pt-1">
                    <InvoiceActions invoice={invoice} onDelete={setPendingDelete} />
                  </div>
                </Card>
              </li>
            ))}
          </ul>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted">
              Page {filters.page} sur {totalPages}
            </p>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                onClick={() => changePage(filters.page - 1)}
                disabled={filters.page <= 1 || loading}
              >
                Précédent
              </Button>
              <Button
                variant="secondary"
                onClick={() => changePage(filters.page + 1)}
                disabled={filters.page >= totalPages || loading}
              >
                Suivant
              </Button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Supprimer cette facture ?"
        description={
          pendingDelete
            ? `La facture ${pendingDelete.number ?? 'brouillon'} de ${pendingDelete.clientName} sera supprimée.`
            : ''
        }
        confirmLabel="Supprimer"
        isLoading={deleting}
        error={deleteError}
        onConfirm={confirmDelete}
        onCancel={() => {
          setPendingDelete(null);
          setDeleteError('');
        }}
      />
    </div>
  );
}
