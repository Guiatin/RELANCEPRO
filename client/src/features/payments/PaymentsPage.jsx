import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Ban, RefreshCw, Wallet } from 'lucide-react';
import Alert from '../../components/ui/Alert.jsx';
import Badge from '../../components/ui/Badge.jsx';
import Button from '../../components/ui/Button.jsx';
import Card from '../../components/ui/Card.jsx';
import Input from '../../components/ui/Input.jsx';
import Select from '../../components/ui/Select.jsx';
import { apiErrorMessage } from '../../lib/errors.js';
import { formatAmount, formatDateTime } from '../../lib/format.js';
import { listPayments } from './api.js';
import VoidPaymentDialog from './VoidPaymentDialog.jsx';
import {
  PAYMENT_FILTER_OPTIONS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  PAYMENT_STATUS_VARIANTS,
} from './schemas.js';

const PAGE_SIZE = 20;
const INITIAL_FILTERS = { method: '', from: '', to: '', page: 1 };

export default function PaymentsPage() {
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [payments, setPayments] = useState([]);
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [flash, setFlash] = useState('');
  const [pendingVoid, setPendingVoid] = useState(null);

  useEffect(() => {
    let active = true;

    const params = { page: filters.page, limit: PAGE_SIZE };
    if (filters.method) params.method = filters.method;
    if (filters.from) params.from = filters.from;
    if (filters.to) params.to = filters.to;

    listPayments(params)
      .then((payload) => {
        if (!active) return;

        setPayments(payload.data);
        setMeta(payload.meta);
      })
      .catch((requestError) => {
        if (!active) return;

        setError(apiErrorMessage(requestError, 'Impossible de charger les paiements.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [filters, reloadKey]);

  useEffect(() => {
    if (!flash) return undefined;

    const timer = setTimeout(() => setFlash(''), 4500);
    return () => clearTimeout(timer);
  }, [flash]);

  const total = meta?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasFilters = Boolean(filters.method || filters.from || filters.to);

  function applyFilter(field, value) {
    setLoading(true);
    setError('');
    setFilters((current) => ({ ...current, [field]: value, page: 1 }));
  }

  function resetFilters() {
    setLoading(true);
    setError('');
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

  function handleVoided() {
    setPendingVoid(null);
    setFlash('Paiement annulé.');
    setLoading(true);
    setError('');
    setReloadKey((key) => key + 1);
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-blue">
          Commercial
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-navy sm:text-3xl">Paiements</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
          Suivez les encaissements de vos factures, leur moyen de paiement et les annulations.
        </p>
      </div>

      {flash && <Alert variant="success">{flash}</Alert>}

      <Card className="space-y-4">
        <div className="grid gap-4 md:grid-cols-3">
          <Select
            id="payment-method-filter"
            label="Moyen de paiement"
            options={PAYMENT_FILTER_OPTIONS}
            value={filters.method}
            onChange={(event) => applyFilter('method', event.target.value)}
          />
          <Input
            label="Du"
            type="date"
            value={filters.from}
            onChange={(event) => applyFilter('from', event.target.value)}
          />
          <Input
            label="Au"
            type="date"
            value={filters.to}
            onChange={(event) => applyFilter('to', event.target.value)}
          />
        </div>

        <p className="text-sm text-muted" role="status">
          {loading
            ? 'Chargement des paiements…'
            : `${total} paiement${total > 1 ? 's' : ''}${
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

      {!error && !loading && payments.length === 0 && (
        <Card className="flex flex-col items-center gap-3 py-12 text-center">
          <span className="grid size-12 place-items-center rounded-2xl bg-brand-soft text-brand-blue">
            <Wallet className="size-6" aria-hidden="true" />
          </span>
          <h2 className="text-lg font-bold text-navy">
            {hasFilters ? 'Aucun paiement ne correspond' : 'Aucun paiement pour le moment'}
          </h2>
          <p className="max-w-md text-sm leading-6 text-muted">
            {hasFilters
              ? 'Modifiez votre recherche ou réinitialisez les filtres.'
              : 'Enregistrez un paiement depuis le détail d’une facture émise.'}
          </p>
          {hasFilters && (
            <Button variant="secondary" onClick={resetFilters}>
              Réinitialiser les filtres
            </Button>
          )}
        </Card>
      )}

      {!error && payments.length > 0 && (
        <div className="space-y-4">
          <Card className="overflow-hidden p-0">
            <table className="min-w-full text-left text-sm">
              <caption className="sr-only">Liste des paiements</caption>
              <thead className="bg-app text-xs font-semibold uppercase tracking-wide text-muted">
                <tr>
                  <th scope="col" className="px-4 py-3">
                    Date
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Facture
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Client
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Moyen
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Montant
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Statut
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {payments.map((payment) => (
                  <tr key={payment.id} className="transition hover:bg-app/60">
                    <td className="px-4 py-3 text-muted">{formatDateTime(payment.paidAt)}</td>
                    <td className="px-4 py-3">
                      <Link
                        to={`/app/invoices/${payment.invoiceId}`}
                        className="font-semibold text-navy hover:text-brand-blue"
                      >
                        {payment.invoiceNumber ?? '—'}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-navy">{payment.clientName ?? '—'}</td>
                    <td className="px-4 py-3 text-muted">
                      {PAYMENT_METHOD_LABELS[payment.method] ?? payment.method}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums text-navy">
                      {formatAmount(payment.amount)}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={PAYMENT_STATUS_VARIANTS[payment.status] ?? 'neutral'}>
                        {PAYMENT_STATUS_LABELS[payment.status] ?? payment.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end">
                        {payment.status === 'recorded' ? (
                          <button
                            type="button"
                            onClick={() => setPendingVoid(payment)}
                            aria-label={`Annuler le paiement de ${formatAmount(payment.amount)}`}
                            title="Annuler le paiement"
                            className="grid size-11 place-items-center rounded-lg text-muted transition hover:bg-red-50 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
                          >
                            <Ban className="size-4" aria-hidden="true" />
                          </button>
                        ) : (
                          <span className="text-xs text-muted">—</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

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

      <VoidPaymentDialog
        key={pendingVoid?.id ?? 'void-closed'}
        open={Boolean(pendingVoid)}
        payment={pendingVoid}
        onClose={() => setPendingVoid(null)}
        onVoided={handleVoided}
      />
    </div>
  );
}
