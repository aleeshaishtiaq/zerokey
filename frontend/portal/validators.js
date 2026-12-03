export const PATTERNS = {
  cnic: { regex: /^\d{5}-\d{7}-\d$/, message: 'CNIC must look like 12345-1234567-1' },
  mobile: { regex: /^03\d{2}-\d{7}$/, message: 'Mobile number must look like 0300-1234567' },
  email: {
    regex: /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}$/,
    message: 'Enter a valid email address',
  },
  ipv4: {
    regex: /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/,
    message: 'Enter a valid IPv4 address, for example 10.20.0.15',
  },
  cidr: {
    regex: /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}\/(1[6-9]|2\d|30)$/,
    message: 'Enter a CIDR block between /16 and /30, for example 10.20.0.0/24',
  },
  mac: {
    regex: /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/,
    message: 'MAC address must look like AA:BB:CC:DD:EE:FF',
  },
  pppoe: {
    regex: /^[a-z0-9._-]{4,40}$/,
    message: 'Use 4-40 lowercase letters, digits, dot, dash or underscore',
  },
  https: { regex: /^https:\/\/\S+$/, message: 'The address must start with https://' },
  prefix: { regex: /^[A-Z]{2,6}$/, message: 'Use 2-6 capital letters' },
};

function digits(value, max) {
  return value.replace(/\D/g, '').slice(0, max);
}

export const MASKS = {
  cnic(value) {
    const d = digits(value, 13);
    if (d.length <= 5) return d;
    if (d.length <= 12) return `${d.slice(0, 5)}-${d.slice(5)}`;
    return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`;
  },
  mobile(value) {
    const d = digits(value, 11);
    return d.length <= 4 ? d : `${d.slice(0, 4)}-${d.slice(4)}`;
  },
  mac(value) {
    const h = value.toUpperCase().replace(/[^0-9A-F]/g, '').slice(0, 12);
    return h.match(/.{1,2}/g)?.join(':') ?? '';
  },
  lower(value) {
    return value.toLowerCase();
  },
};

/** Return an error message for one field, or '' when the value is fine. */
export function validateField(field, rawValue) {
  const value = typeof rawValue === 'string' ? rawValue.trim() : rawValue;
  const empty = value === '' || value === null || value === undefined || value === false;
  if (field.type === 'checkbox') return '';
  if (empty) {
    return field.required ? `${field.label} is required` : '';
  }
  if (field.minLength && String(value).length < field.minLength) {
    return `${field.label} needs at least ${field.minLength} characters`;
  }
  if (field.maxLength && String(value).length > field.maxLength) {
    return `${field.label} can be at most ${field.maxLength} characters`;
  }
  if (field.pattern) {
    const rule = PATTERNS[field.pattern];
    if (rule && !rule.regex.test(String(value))) return rule.message;
  }
  if (field.type === 'number' || field.type === 'money') {
    const number = Number(value);
    if (!Number.isFinite(number)) return `${field.label} must be a number`;
    if (field.type === 'money') {
      if (number <= 0) return `${field.label} must be more than 0`;
      if (number > 10_000_000) return `${field.label} cannot be more than PKR 10,000,000`;
      if (!/^\d+(\.\d{1,2})?$/.test(String(value))) return 'Use at most two decimal places';
    }
    if (field.integer && !Number.isInteger(number)) return `${field.label} must be a whole number`;
    if (field.min !== undefined && number < field.min) return `${field.label} must be at least ${field.min}`;
    if (field.max !== undefined && number > field.max) return `${field.label} must be at most ${field.max}`;
  }
  return '';
}
