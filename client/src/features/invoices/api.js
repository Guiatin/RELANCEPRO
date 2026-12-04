import { api } from '../../lib/http.js';

export async function listInvoices(params = {}) {
  const response = await api.get('/invoices', { params });

  return response.data;
}

export async function getInvoice(id) {
  const response = await api.get(`/invoices/${id}`);

  return response.data.data;
}

export async function createInvoice(payload) {
  const response = await api.post('/invoices', payload);

  return response.data.data;
}

export async function updateInvoice(id, payload) {
  const response = await api.patch(`/invoices/${id}`, payload);

  return response.data.data;
}

export async function deleteInvoice(id) {
  await api.delete(`/invoices/${id}`);
}

export async function issueInvoice(id) {
  const response = await api.post(`/invoices/${id}/issue`);

  return response.data.data;
}

export async function cancelInvoice(id, reason) {
  const response = await api.post(`/invoices/${id}/cancel`, { reason });

  return response.data.data;
}
