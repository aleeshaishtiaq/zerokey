import { api } from './api.js';

export const state = {
  me: null,
  lookups: null,
};

export async function loadLookups() {
  state.lookups = await api.get('/lookups');
  return state.lookups;
}

export function can(area) {
  return Boolean(state.me?.permissions?.[area]);
}

export function options(list, label = 'name') {
  return (list || []).map((item) => ({ value: item.id, label: typeof label === 'function' ? label(item) : item[label] }));
}

export function enumOptions(key) {
  return (state.lookups?.enums?.[key] || []).map((value) => ({
    value,
    label: value.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()),
  }));
}

export function areaOptions(city) {
  return (state.lookups?.areas || [])
    .filter((area) => !city || area.city === city)
    .map((area) => ({ value: area.id, label: city ? area.name : `${area.name}, ${area.city}` }));
}

export function applyPermissions(root = document) {
  root.querySelectorAll('[data-perm]').forEach((element) => {
    element.classList.toggle('no-perm', !can(element.dataset.perm));
  });
}

const ROLE_LABELS = {
  super_admin: 'Super admin',
  billing: 'Billing',
  support: 'Customer service',
  noc: 'Network (NOC)',
  viewer: 'Viewer',
};

export function roleLabel(role) {
  return ROLE_LABELS[role] || role;
}
