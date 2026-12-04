import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Ban,
  FileDown,
  FileText,
  Loader2,
  Pencil,
  RefreshCw,
  Send,
  Trash2,
  Wallet,
} from 'lucide-react';
import Alert from '../../components/ui/Alert.jsx';
import Badge from '../../components/ui/Badge.jsx';
import Button from '../../components/ui/Button.jsx';
import Card from '../../components/ui/Card.jsx';
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx';
import Textarea from '../../components/ui/Textarea.jsx';
import { apiErrorMessage } from '../../lib/errors.js';
import { formatAmount, formatDate, formatDateTime, formatTaxRate } from '../../lib/format.js';
import { listPayments } from '../payments/api.js';
import RecordPaymentDialog from '../payments/RecordPaymentDialog.jsx';
import VoidPaymentDialog from '../payments/VoidPaymentDialog.jsx';
import {
  INVOICE_PAYMENT_STATUS_LABELS,
  INVOICE_PAYMENT_STATUS_VARIANTS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  PAYMENT_STATUS_VARIANTS,
} from '../payments/schemas.js';
import { cancelInvoice, deleteInvoice, getInvoice, issueInvoice } from './api.js';
import {
  EXEMPTION_CODE_LABELS,
  INVOICE_STATUS_LABELS,
  INVOICE_STATUS_VARIANTS,
  isInvoiceOverdue,
} from './schemas.js';

function DetailRow({ label, children }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-1 text-sm text-navy">{children || '—'}</dd>
    </div>
  );
}

function StatusBadges({ invoice }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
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

function TaxCell({ item }) {
  if (Number(item.taxRate) === 0) {
    const label = EXEMPTION_CODE_LABELS[item.taxExemptionCode] ?? 'Exonéré';

    return (
      <span className="text-xs text-muted">
        {label}
        {item.taxExemptionCode === 'other' && item.taxExemptionReason
          ? ` — ${item.taxExemptionReason}`
          : ''}
      </span>
    );
  }

  return <span className="tabular-nums text-muted">{formatTaxRate(item.taxRate)}</span>;
}

export default function InvoiceDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [request, setRequest] = useState({
    key: null,
    status: 'loading',
    error: '',
    invoice: null,
  });
  const [reloadKey, setReloadKey] = useState(0);
  const [flash, setFlash] = useState(location.state?.flash ?? '');
  const [pendingDelete, setPendingDelete] = useState(false);
  const [pendingIssue, setPendingIssue] = useState(false);
  const [pendingCancel, setPendingCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [busy, setBusy] = useState('');
  const [actionError, setActionError] = useState('');
  const [payments, setPayments] = useState([]);
  const [paymentsError, setPaymentsError] = useState('');
  const [pendingPayment, setPendingPayment] = useState(false);
  const [pendingVoidPayment, setPendingVoidPayment] = useState(null);
  const requestKey = `${id}:${reloadKey}`;
  const loading = request.key !== requestKey;
  const error = request.key === requestKey ? request.error : '';
  const invoice = request.key === requestKey ? request.invoice : null;

  useEffect(() => {
    if (!flash) return undefined;

    const timer = setTimeout(() => setFlash(''), 4500);
    return () => clearTimeout(timer);
  }, [flash]);

  useEffect(() => {
    let active = true;

    getInvoice(id)
      .then((data) => {
        if (!active) return;

        setRequest({ key: requestKey, status: 'success', error: '', invoice: data });
      })
      .catch((requestError) => {
        if (!active) return;

        setRequest({
          key: requestKey,
          status: 'error',
          error: apiErrorMessage(requestError, 'Impossible de charger cette facture.'),
          invoice: null,
        });
      });

    return () => {
      active = false;
    };
  }, [id, requestKey]);

  useEffect(() => {
    let active = true;

    listPayments({ invoice_id: id, limit: 100 })
      .then((payload) => {
        if (!active) return;

        setPayments(payload.data);
        setPaymentsError('');
      })
      .catch((requestError) => {
        if (!active) return;

        setPaymentsError(
          apiErrorMessage(requestError, 'Impossible de charger les paiements de cette facture.'),
        );
      });

    return () => {
      active = false;
    };
  }, [id, reloadKey]);

  function replaceInvoice(data) {
    setRequest({ key: requestKey, status: 'success', error: '', invoice: data });
  }

  function refreshAfterPayment(message) {
    setPendingPayment(false);
    setPendingVoidPayment(null);
    setFlash(message);
    setReloadKey((key) => key + 1);
  }

  async function issue() {
    setBusy('issue');
    setActionError('');

    try {
      const data = await issueInvoice(id);
      replaceInvoice(data);
      setPendingIssue(false);
      setFlash(`Facture émise sous le numéro ${data.number}.`);
    } catch (requestError) {
      setActionError(apiErrorMessage(requestError, 'Impossible d’émettre cette facture.'));
    } finally {
      setBusy('');
    }
  }

  async function cancel() {
    if (!cancelReason.trim()) {
      setActionError("Le motif d'annulation est requis.");
      return;
    }

    setBusy('cancel');
    setActionError('');

    try {
      const data = await cancelInvoice(id, cancelReason.trim());
      replaceInvoice(data);
      setPendingCancel(false);
      setCancelReason('');
      setFlash('Facture annulée.');
    } catch (requestError) {
      setActionError(apiErrorMessage(requestError, 'Impossible d’annuler cette facture.'));
    } finally {
      setBusy('');
    }
  }

  async function confirmDelete() {
    setBusy('delete');
    setActionError('');

    try {
      await deleteInvoice(id);
      navigate('/app/invoices', { replace: true, state: { flash: 'Facture supprimée.' } });
    } catch (requestError) {
      setActionError(apiErrorMessage(requestError, 'Impossible de supprimer cette facture.'));
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="space-y-6">
      <Link
        to="/app/invoices"
        className="inline-flex items-center gap-2 text-sm font-semibold text-muted transition hover:text-navy"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Retour aux factures
      </Link>

      {loading && (
        <Card className="flex items-center gap-3 text-sm text-muted">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Chargement de la facture…
        </Card>
      )}

      {error && (
        <Alert variant="error" title="Chargement impossible">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span>{error}</span>
            <Button variant="secondary" onClick={() => setReloadKey((key) => key + 1)}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Réessayer
            </Button>
          </div>
        </Alert>
      )}

      {invoice && !loading && !error && (
        <>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-blue">
                {invoice.number ?? 'Facture brouillon'}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <h1 className="text-2xl font-bold tracking-tight text-navy sm:text-3xl">
                  {invoice.clientName}
                </h1>
                <StatusBadges invoice={invoice} />
              </div>
              <p className="mt-2 text-sm text-muted">
                {invoice.status === 'draft'
                  ? 'Brouillon modifiable. Le numéro sera attribué à l’émission.'
                  : invoice.status === 'issued'
                    ? 'Document numéroté et figé. Il ne peut plus être modifié.'
                    : 'Facture annulée. Le numéro est conservé pour l’historique.'}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <a
                href={`/api/v1/invoices/${invoice.id}/pdf`}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line bg-white px-4 text-sm font-semibold text-navy transition hover:bg-app focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2"
              >
                <FileDown className="size-4" aria-hidden="true" />
                PDF
              </a>

              {invoice.status === 'draft' && (
                <>
                  <Link
                    to={`/app/invoices/${invoice.id}/modifier`}
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-line bg-white px-4 text-sm font-semibold text-navy transition hover:bg-app focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2"
                  >
                    <Pencil className="size-4" aria-hidden="true" />
                    Modifier
                  </Link>
                  <Button onClick={() => setPendingIssue(true)}>
                    <Send className="size-4" aria-hidden="true" />
                    Émettre
                  </Button>
                  <Button variant="danger" onClick={() => setPendingDelete(true)}>
                    <Trash2 className="size-4" aria-hidden="true" />
                    Supprimer
                  </Button>
                </>
              )}

              {invoice.status === 'issued' && (
                <>
                  {invoice.balanceDue > 0 && (
                    <Button onClick={() => setPendingPayment(true)}>
                      <Wallet className="size-4" aria-hidden="true" />
                      Enregistrer un paiement
                    </Button>
                  )}
                  <Button variant="danger" onClick={() => setPendingCancel(true)}>
                    <Ban className="size-4" aria-hidden="true" />
                    Annuler
                  </Button>
                </>
              )}
            </div>
          </div>

          {flash && <Alert variant="success">{flash}</Alert>}
          {actionError && !pendingCancel && <Alert variant="error">{actionError}</Alert>}

          {invoice.quoteId && (
            <Alert variant="info">
              <Link
                to={`/app/quotes/${invoice.quoteId}`}
                className="inline-flex items-center gap-2 font-semibold text-navy hover:text-brand-blue"
              >
                <FileText className="size-4" aria-hidden="true" />
                Voir le devis d’origine
              </Link>
            </Alert>
          )}

          <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Card>
              <h2 className="text-lg font-bold text-navy">Détails</h2>
              <dl className="mt-4 grid gap-4 sm:grid-cols-2">
                <DetailRow label="Client">{invoice.clientName}</DetailRow>
                <DetailRow label="Référence client">{invoice.clientReference}</DetailRow>
                <DetailRow label="Date d’émission">{formatDate(invoice.issueDate)}</DetailRow>
                <DetailRow label="Échéance">{formatDate(invoice.dueDate)}</DetailRow>
                <DetailRow label="Émise le">{formatDateTime(invoice.issuedAt)}</DetailRow>
                <DetailRow label="Annulée le">{formatDateTime(invoice.cancelledAt)}</DetailRow>
                {invoice.cancelReason && (
                  <div className="sm:col-span-2">
                    <DetailRow label="Motif d’annulation">{invoice.cancelReason}</DetailRow>
                  </div>
                )}
              </dl>
            </Card>

            <Card>
              <h2 className="text-lg font-bold text-navy">Totaux</h2>
              <dl className="mt-4 space-y-2 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Sous-total</dt>
                  <dd className="tabular-nums text-navy">{formatAmount(invoice.subtotal)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Remises</dt>
                  <dd className="tabular-nums text-navy">
                    − {formatAmount(invoice.discountTotal)}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">TVA</dt>
                  <dd className="tabular-nums text-navy">{formatAmount(invoice.taxTotal)}</dd>
                </div>
                <div className="flex justify-between gap-3 border-t border-line pt-2 text-base font-bold">
                  <dt className="text-navy">Total</dt>
                  <dd className="tabular-nums text-navy">{formatAmount(invoice.total)}</dd>
                </div>
                {invoice.status !== 'draft' && (
                  <>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">Payé</dt>
                      <dd className="tabular-nums text-success">{formatAmount(invoice.paidTotal)}</dd>
                    </div>
                    <div className="flex justify-between gap-3 border-t border-line pt-2 font-semibold">
                      <dt className="text-navy">Solde restant</dt>
                      <dd className="tabular-nums text-navy">{formatAmount(invoice.balanceDue)}</dd>
                    </div>
                  </>
                )}
              </dl>
            </Card>
          </div>

          <Card className="overflow-hidden p-0">
            <div className="border-b border-line px-5 py-4">
              <h2 className="text-lg font-bold text-navy">Lignes</h2>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <caption className="sr-only">Lignes de la facture</caption>
                <thead className="bg-app text-xs font-semibold uppercase tracking-wide text-muted">
                  <tr>
                    <th scope="col" className="px-4 py-3">
                      Description
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Qté
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Prix unitaire
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Remise
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      TVA
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {invoice.items.map((item) => (
                    <tr key={item.id}>
                      <td className="px-4 py-3">
                        <p className="font-medium text-navy">{item.description}</p>
                        {item.unit && <p className="text-xs text-muted">{item.unit}</p>}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-navy">
                        {Number(item.quantity)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-navy">
                        {formatAmount(item.unitPrice)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-muted">
                        {formatTaxRate(item.discountRate)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <TaxCell item={item} />
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-navy">
                        {formatAmount(item.lineTotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="overflow-hidden p-0">
            <div className="border-b border-line px-5 py-4">
              <h2 className="text-lg font-bold text-navy">Paiements</h2>
            </div>

            {paymentsError && (
              <div className="px-5 py-4">
                <Alert variant="error">{paymentsError}</Alert>
              </div>
            )}

            {!paymentsError && payments.length === 0 && (
              <p className="px-5 py-6 text-sm text-muted">Aucun paiement enregistré.</p>
            )}

            {!paymentsError && payments.length > 0 && (
              <div className="overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <caption className="sr-only">Paiements de la facture</caption>
                  <thead className="bg-app text-xs font-semibold uppercase tracking-wide text-muted">
                    <tr>
                      <th scope="col" className="px-4 py-3">
                        Date
                      </th>
                      <th scope="col" className="px-4 py-3">
                        Moyen
                      </th>
                      <th scope="col" className="px-4 py-3">
                        Référence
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
                      <tr key={payment.id}>
                        <td className="px-4 py-3 text-muted">{formatDateTime(payment.paidAt)}</td>
                        <td className="px-4 py-3 text-navy">
                          {PAYMENT_METHOD_LABELS[payment.method] ?? payment.method}
                        </td>
                        <td className="px-4 py-3 text-muted">{payment.reference ?? '—'}</td>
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
                            {payment.status === 'recorded' && invoice.status === 'issued' ? (
                              <button
                                type="button"
                                onClick={() => setPendingVoidPayment(payment)}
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
              </div>
            )}
          </Card>

          {(invoice.notes || invoice.terms) && (
            <div className="grid gap-6 md:grid-cols-2">
              {invoice.notes && (
                <Card>
                  <h2 className="text-lg font-bold text-navy">Notes</h2>
                  <p className="mt-3 whitespace-pre-line text-sm leading-6 text-slate-700">
                    {invoice.notes}
                  </p>
                </Card>
              )}
              {invoice.terms && (
                <Card>
                  <h2 className="text-lg font-bold text-navy">Conditions</h2>
                  <p className="mt-3 whitespace-pre-line text-sm leading-6 text-slate-700">
                    {invoice.terms}
                  </p>
                </Card>
              )}
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={pendingIssue}
        title="Émettre cette facture ?"
        description="Un numéro définitif sera attribué et la facture ne sera plus modifiable."
        confirmLabel="Émettre"
        isLoading={busy === 'issue'}
        error={actionError}
        onConfirm={issue}
        onCancel={() => {
          setPendingIssue(false);
          setActionError('');
        }}
      />

      <ConfirmDialog
        open={pendingCancel}
        title="Annuler cette facture ?"
        description="Le numéro est conservé et la facture sera exclue des totaux. Un motif est requis."
        confirmLabel="Annuler la facture"
        isLoading={busy === 'cancel'}
        error={actionError}
        onConfirm={cancel}
        onCancel={() => {
          setPendingCancel(false);
          setCancelReason('');
          setActionError('');
        }}
      >
        <Textarea
          id="cancel-reason"
          label="Motif d’annulation *"
          value={cancelReason}
          onChange={(event) => setCancelReason(event.target.value)}
          rows={3}
        />
      </ConfirmDialog>

      <ConfirmDialog
        open={pendingDelete}
        title="Supprimer cette facture ?"
        description="Ce brouillon sera supprimé définitivement."
        confirmLabel="Supprimer"
        isLoading={busy === 'delete'}
        error={actionError}
        onConfirm={confirmDelete}
        onCancel={() => {
          setPendingDelete(false);
          setActionError('');
        }}
      />

      <RecordPaymentDialog
        key={pendingPayment ? 'payment-open' : 'payment-closed'}
        open={pendingPayment}
        invoice={invoice}
        onClose={() => setPendingPayment(false)}
        onRecorded={() => refreshAfterPayment('Paiement enregistré.')}
      />

      <VoidPaymentDialog
        key={pendingVoidPayment?.id ?? 'void-closed'}
        open={Boolean(pendingVoidPayment)}
        payment={pendingVoidPayment}
        onClose={() => setPendingVoidPayment(null)}
        onVoided={() => refreshAfterPayment('Paiement annulé.')}
      />
    </div>
  );
}
