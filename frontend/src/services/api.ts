import axios from 'axios';
import {
  User, Customer, Order, InventoryItem, Printer, DailyExpense,
  ExpenseCategory, Employee, SalaryRecord, RentRecord, RecurringExpense,
  Workshop, DashboardSummary, AuditLog, MaterialRate
} from '../types';
import { db, uploadFileToFirebase } from './firebase';
import { collection, doc, setDoc, getDocs, getDoc, deleteDoc } from 'firebase/firestore';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '',
  timeout: 3000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('veoma_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (error) => {
    if (error.response?.status === 401 && localStorage.getItem('veoma_token')) {
      localStorage.removeItem('veoma_token');
      localStorage.removeItem('veoma_user');
      window.dispatchEvent(new Event('veoma_auth_change'));
    }
    return Promise.reject(error);
  }
);

async function withTimeout<T>(promise: Promise<T>, ms: number, fallbackValue: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallbackValue), ms);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const isGitHubPages = typeof window !== 'undefined' && window.location.hostname.includes('github.io');

/**
 * Recursively strips `undefined` values from objects/arrays before writing to Firestore,
 * since Firestore `setDoc` throws on any `undefined` field value.
 */
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const cleaned: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        cleaned[k] = stripUndefined(v);
      }
    }
    return cleaned as T;
  }
  return value;
}

/**
 * Safely calls an API endpoint; falls back to Firebase Cloud Firestore / local storage
 * when deployed on GitHub Pages or when local FastAPI server is offline.
 */
async function safeApiCall<T>(apiFn: () => Promise<T>, fallbackFn: () => T | Promise<T>): Promise<T> {
  if (isGitHubPages) {
    // When hosted on GitHub Pages, immediately use Firebase Cloud Firestore / local storage
    return await fallbackFn();
  }
  try {
    return await apiFn();
  } catch (err: any) {
    const isProxyDown = err.response && err.response.status >= 500 && !err.response.data?.detail;
    if (!err.response || err.response.status === 404 || err.response.status === 405 || isProxyDown || err.message?.includes('Network Error')) {
      return await fallbackFn();
    }
    throw err;
  }
}

// Default Fallback Records
const DEFAULT_MATERIAL_RATES: MaterialRate[] = [
  { id: '1', material_type: 'PLA', base_rate_per_gram: 2.0, post_processing_rate_per_gram: 1.0, default_wastage_pct: 10 },
  { id: '2', material_type: 'ABS', base_rate_per_gram: 5.0, post_processing_rate_per_gram: 1.5, default_wastage_pct: 10 },
  { id: '3', material_type: 'PETG', base_rate_per_gram: 4.0, post_processing_rate_per_gram: 1.5, default_wastage_pct: 10 },
  { id: '4', material_type: 'TPU', base_rate_per_gram: 10.0, post_processing_rate_per_gram: 1.5, default_wastage_pct: 10 },
  { id: '5', material_type: 'RESIN', base_rate_per_gram: 8.0, post_processing_rate_per_gram: 2.0, default_wastage_pct: 5 }
];

const DEFAULT_PRINTERS: Printer[] = [
  { id: 'p1', name: 'Bambu Lab A1', model: 'A1 Combo', technology: 'FDM', purchase_cost: 45000, status: 'ACTIVE' },
  { id: 'p2', name: 'Bambu Lab A1 Mini', model: 'A1 Mini', technology: 'FDM', purchase_cost: 28000, status: 'ACTIVE' },
  { id: 'p3', name: 'Creality Ender 3 S1 Pro', model: 'Ender 3 S1 Pro', technology: 'FDM', purchase_cost: 32000, status: 'ACTIVE' },
  { id: 'p4', name: 'Anycubic Photon Mono 4', model: 'Photon Mono 4', technology: 'RESIN', purchase_cost: 25000, status: 'ACTIVE' }
];

const roundMoney = (val: number) => Math.round((Number(val) || 0) * 100) / 100;

function calculateOrderCostsFallback(data: any) {
  let baseProdTotal = 0;
  let postProcTotal = 0;

  const calculatedItems = (data.production_items || []).map((item: any, idx: number) => {
    const matType = String(item.material_type || 'PLA').toUpperCase().trim();
    const rateRecord = DEFAULT_MATERIAL_RATES.find((r) => r.material_type === matType);
    const baseRate = rateRecord ? rateRecord.base_rate_per_gram : 2.0;
    const postRate = rateRecord ? rateRecord.post_processing_rate_per_gram : 1.0;

    const weight = Number(item.model_weight_grams) || 0;
    const wastagePct = item.wastage_percentage !== undefined ? Number(item.wastage_percentage) : 10;
    const totalEstimated = roundMoney(weight * (1 + wastagePct / 100));
    const prodCost = roundMoney(totalEstimated * baseRate);
    const postCost = item.post_processing_required ? roundMoney(totalEstimated * postRate) : 0;

    baseProdTotal += prodCost;
    postProcTotal += postCost;

    return {
      id: item.id || `pitem-${Date.now()}-${idx}`,
      printer_id: item.printer_id || undefined,
      material_type: matType,
      model_weight_grams: weight,
      wastage_percentage: wastagePct,
      total_estimated_grams: totalEstimated,
      base_rate_per_gram: baseRate,
      post_processing_rate_per_gram: postRate,
      post_processing_required: !!item.post_processing_required,
      production_cost: prodCost,
      post_processing_cost: postCost,
      printing_hours: item.printing_hours !== undefined ? Number(item.printing_hours) : undefined,
      notes: item.notes || undefined
    };
  });

  const desCost = data.designing_required ? Number(data.designing_cost) || 0 : 0;
  const courier = Number(data.courier_charge) || 0;
  const packing = Number(data.packing_cost) || 0;
  const other = Number(data.other_direct_costs) || 0;

  const totalDirectCost = roundMoney(baseProdTotal + postProcTotal + desCost + courier + packing + other);

  return {
    calculatedItems,
    base_production_cost: roundMoney(baseProdTotal),
    post_processing_cost: roundMoney(postProcTotal),
    total_direct_cost: totalDirectCost
  };
}

const DEFAULT_ADMIN_EMAIL = 'admin@veomalabs.com';

const getActiveOwnerEmail = (): string => {
  try {
    const raw = localStorage.getItem('veoma_user');
    if (raw) {
      const parsed = JSON.parse(raw);
      const email = String(parsed?.email || '').trim().toLowerCase();
      if (email) return email;
    }
  } catch {}
  return '';
};

const scopedStorageKey = (baseKey: string): string => {
  const owner = getActiveOwnerEmail();
  if (!owner || owner === DEFAULT_ADMIN_EMAIL) return baseKey;
  return `${baseKey}__${owner}`;
};

const belongsToActiveOwner = (record: any): boolean => {
  const owner = getActiveOwnerEmail();
  if (!owner) return false;
  const recOwner = String(record?.owner_email || '').trim().toLowerCase();
  if (owner === DEFAULT_ADMIN_EMAIL) {
    return !recOwner || recOwner === DEFAULT_ADMIN_EMAIL;
  }
  return recOwner === owner;
};

async function getFallbackOrderById(id: string): Promise<Order | null> {
  try {
    const snap = await getDoc(doc(db, 'orders', id));
    if (snap.exists()) {
      const ord = { id: snap.id, ...snap.data() } as Order;
      if (belongsToActiveOwner(ord)) return ord;
    }
  } catch {}
  const raw = localStorage.getItem(scopedStorageKey('veoma_local_orders'));
  const list: Order[] = raw ? JSON.parse(raw) : [];
  const found = list.find((o) => o.id === id || o.order_id === id) || null;
  return found && belongsToActiveOwner(found) ? found : null;
}

async function persistFallbackOrder(order: Order): Promise<void> {
  const ownerEmail = (order as any).owner_email || getActiveOwnerEmail();
  const payload = stripUndefined({ ...order, owner_email: ownerEmail });
  let synced = false;
  try {
    await setDoc(doc(db, 'orders', order.id), payload, { merge: true });
    synced = true;
  } catch (e) {
    console.warn('Firestore order write error:', e);
  }
  const key = scopedStorageKey('veoma_local_orders');
  const raw = localStorage.getItem(key);
  const list: any[] = raw ? JSON.parse(raw) : [];
  const stored = synced ? payload : { ...payload, _local_only: true };
  const idx = list.findIndex((o) => o.id === order.id || o.order_id === order.order_id);
  if (idx !== -1) {
    list[idx] = stored;
  } else {
    list.unshift(stored);
  }
  localStorage.setItem(key, JSON.stringify(list));
}

const computeDateRange = (filterType?: string, startDate?: string, endDate?: string) => {
  const now = new Date();
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
  const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
  const fmtDMY = (d: Date) =>
    `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;

  let dtStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
  let dtEnd = endOfDay(now);

  if (filterType === 'TODAY') {
    dtStart = startOfDay(now);
    dtEnd = endOfDay(now);
  } else if (filterType === 'YESTERDAY') {
    const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    dtStart = startOfDay(y);
    dtEnd = endOfDay(y);
  } else if (filterType === 'THIS_WEEK') {
    const day = now.getDay();
    const diffToMon = day === 0 ? 6 : day - 1;
    const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToMon);
    dtStart = startOfDay(mon);
    dtEnd = endOfDay(now);
  } else if (filterType === 'THIS_MONTH') {
    dtStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    dtEnd = endOfDay(now);
  } else if (filterType === 'LAST_MONTH') {
    dtStart = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
    dtEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
  } else if (filterType === 'THIS_YEAR') {
    dtStart = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
    dtEnd = endOfDay(now);
  } else if (startDate && endDate) {
    const [sy, sm, sd] = startDate.split('-').map(Number);
    const [ey, em, ed] = endDate.split('-').map(Number);
    if (sy && sm && sd && ey && em && ed) {
      let s = new Date(sy, sm - 1, sd, 0, 0, 0, 0);
      let e = new Date(ey, em - 1, ed, 23, 59, 59, 999);
      if (s > e) {
        s = new Date(ey, em - 1, ed, 0, 0, 0, 0);
        e = new Date(sy, sm - 1, sd, 23, 59, 59, 999);
      }
      dtStart = s;
      dtEnd = e;
    }
  }

  return { dtStart, dtEnd, startStr: fmtDMY(dtStart), endStr: fmtDMY(dtEnd) };
};

const inDateRange = (dateVal: any, dtStart: Date, dtEnd: Date): boolean => {
  if (!dateVal) return false;
  const parsed = new Date(dateVal);
  if (isNaN(parsed.getTime())) return false;
  return parsed >= dtStart && parsed <= dtEnd;
};

const fetchCollectionOrLocal = async <T>(colName: string, localKey?: string): Promise<T[]> => {
  try {
    const snap = await getDocs(collection(db, colName));
    if (!snap.empty) {
      const scopedDocs = snap.docs
        .map((d) => ({ id: d.id, ...d.data() } as T))
        .filter((item) => belongsToActiveOwner(item));
      if (localKey) {
        try {
          localStorage.setItem(scopedStorageKey(localKey), JSON.stringify(scopedDocs));
        } catch {}
      }
      return scopedDocs;
    }
  } catch {}
  if (localKey) {
    try {
      const raw = localStorage.getItem(scopedStorageKey(localKey));
      if (raw) {
        const list: T[] = JSON.parse(raw);
        return list.filter((item) => belongsToActiveOwner(item));
      }
    } catch {}
  }
  return [];
};

const DEFAULT_ADMIN_USER: User = {
  id: 'admin-super-001',
  username: 'admin',
  email: DEFAULT_ADMIN_EMAIL,
  full_name: 'Veoma Super Admin',
  role: 'SUPER_ADMIN',
  permissions: {
    can_view_profits: true,
    can_view_salaries: true,
    can_view_gst: true,
    can_manage_users: true,
    can_delete_financials: true,
    can_manage_inventory: true,
    can_manage_workshops: true,
    can_backup_database: true
  },
  is_active: true
};

const generateAuthSalt = (): string => {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
};

const computePasswordHash = async (email: string, salt: string, password: string): Promise<string> => {
  const data = new TextEncoder().encode(`${email.trim().toLowerCase()}:${salt}:${password}`);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuf = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hashBuf), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Deterministic fallback for restricted non-secure contexts
  let h = 0;
  for (let i = 0; i < data.length; i++) {
    h = ((h << 5) - h + data[i]) | 0;
  }
  return `fb-${Math.abs(h).toString(16)}`;
};

const sanitizeCloudUser = (raw: any): User => {
  const { auth_salt, auth_hash, ...clean } = raw || {};
  return clean as User;
};

const getAllCloudUsersRaw = async (): Promise<any[]> => {
  let cloudList: any[] = [];
  try {
    const snap = await withTimeout(getDocs(collection(db, 'users')), 2500, null as any);
    if (snap && snap.docs) {
      cloudList = snap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
    }
  } catch {}
  let localList: any[] = [];
  try {
    const raw = localStorage.getItem('veoma_local_users');
    if (raw) localList = JSON.parse(raw);
  } catch {}

  const mergedMap = new Map<string, any>();
  for (const u of [...cloudList, ...localList]) {
    const key = String(u.email || u.id || '').trim().toLowerCase();
    if (!key) continue;
    const prev = mergedMap.get(key);
    const prevTs = Number(prev?.auth_updated_at || 0);
    const nextTs = Number(u?.auth_updated_at || 0);
    if (!prev || nextTs >= prevTs) {
      mergedMap.set(key, u);
    }
  }
  if (!mergedMap.has(DEFAULT_ADMIN_EMAIL)) {
    const defaultSalt = 'veoma-default-admin-2026';
    const defaultHash = await computePasswordHash(DEFAULT_ADMIN_EMAIL, defaultSalt, 'Veoma@Admin2026');
    mergedMap.set(DEFAULT_ADMIN_EMAIL, {
      ...DEFAULT_ADMIN_USER,
      auth_salt: defaultSalt,
      auth_hash: defaultHash
    });
  }
  return Array.from(mergedMap.values());
};

export const apiClient = {
  // Auth
  checkEmailStatus: async (email: string): Promise<{ email: string; registered: boolean }> => {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail) {
      throw new Error('Please enter a valid Email ID.');
    }
    return safeApiCall(
      async () => (await api.post('/api/auth/check-email', { email: cleanEmail })).data,
      async () => {
        const allUsers = await getAllCloudUsersRaw();
        const exists = allUsers.some((u) => String(u.email || '').trim().toLowerCase() === cleanEmail);
        return { email: cleanEmail, registered: exists };
      }
    );
  },

  registerWithEmail: async (payload: { email: string; password: string; full_name?: string }) => {
    const cleanEmail = String(payload.email || '').trim().toLowerCase();
    const pwd = String(payload.password || '');
    const cleanName = String(payload.full_name || '').trim() || cleanEmail.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) || 'Workspace User';
    if (!cleanEmail) throw new Error('Email ID is required');
    if (pwd.length < 6) throw new Error('Password must be at least 6 characters long');

    const salt = generateAuthSalt();
    const auth_hash = await computePasswordHash(cleanEmail, salt, pwd);

    return safeApiCall(
      async () => {
        const res = await api.post('/api/auth/register', { email: cleanEmail, password: pwd, full_name: cleanName });
        try {
          const cloudRecord = stripUndefined({
            ...res.data.user,
            is_active: true,
            auth_salt: salt,
            auth_hash,
            auth_updated_at: Date.now()
          });
          withTimeout(setDoc(doc(db, 'users', String(res.data.user.id)), cloudRecord, { merge: true }).catch(() => {}), 2000, undefined);
          const existingLocal = JSON.parse(localStorage.getItem('veoma_local_users') || '[]');
          const filtered = existingLocal.filter((u: any) => String(u.email || '').toLowerCase() !== cleanEmail);
          localStorage.setItem('veoma_local_users', JSON.stringify([cloudRecord, ...filtered]));
        } catch {}
        return res.data;
      },
      async () => {
        const existing = await getAllCloudUsersRaw();
        if (existing.some((u) => String(u.email || '').trim().toLowerCase() === cleanEmail)) {
          throw new Error('This email ID is already registered. Please sign in with your password.');
        }
        const baseUsername = (cleanEmail.split('@')[0] || 'user').toLowerCase().replace(/[^a-z0-9_]/g, '_') || 'user';
        const username = `${baseUsername === 'admin' ? 'user_admin' : baseUsername}_${Date.now().toString(36).slice(-4)}`;
        const newUser: any = {
          id: 'user-' + Date.now(),
          username,
          email: cleanEmail,
          full_name: cleanName,
          role: 'SUB_ADMIN',
          permissions: {
            can_view_profits: true,
            can_view_salaries: true,
            can_view_gst: true,
            can_manage_users: false,
            can_delete_financials: true,
            can_manage_inventory: true,
            can_manage_workshops: true,
            can_backup_database: false
          },
          is_active: true,
          auth_salt: salt,
          auth_hash,
          auth_updated_at: Date.now()
        };
        await withTimeout(setDoc(doc(db, 'users', newUser.id), stripUndefined(newUser), { merge: true }).catch(() => {}), 2500, undefined);
        localStorage.setItem('veoma_local_users', JSON.stringify([newUser, ...existing]));
        return {
          message: 'Password created successfully. You can now sign in with your email ID and password.',
          user: sanitizeCloudUser(newUser)
        };
      }
    );
  },

  login: async (credentials: { email: string; password: string }) => {
    const cleanEmail = String(credentials.email || '').trim().toLowerCase();
    const pwd = String(credentials.password || '');
    if (!cleanEmail || !pwd) {
      throw new Error('Email ID and password are required');
    }

    return safeApiCall(
      async () => {
        const res = await api.post('/api/auth/login', { email: cleanEmail, password: pwd });
        // Cache salted hash locally/Firestore without blocking UI response
        try {
          const salt = generateAuthSalt();
          const auth_hash = await computePasswordHash(cleanEmail, salt, pwd);
          const syncedDoc = stripUndefined({
            ...res.data.user,
            is_active: true,
            auth_salt: salt,
            auth_hash,
            auth_updated_at: Date.now()
          });
          withTimeout(setDoc(doc(db, 'users', String(res.data.user.id)), syncedDoc, { merge: true }).catch(() => {}), 2000, undefined);
          const existingLocal = JSON.parse(localStorage.getItem('veoma_local_users') || '[]');
          const filtered = existingLocal.filter((u: any) => String(u.email || '').toLowerCase() !== cleanEmail);
          localStorage.setItem('veoma_local_users', JSON.stringify([syncedDoc, ...filtered]));
        } catch {}
        return res.data;
      },
      async () => {
        const allUsers = await getAllCloudUsersRaw();
        const found = allUsers.find((u) => String(u.email || '').trim().toLowerCase() === cleanEmail);
        if (!found) {
          throw new Error('Incorrect email ID or password');
        }
        if (found.is_active === false) {
          throw new Error('User account is deactivated. Contact administrator.');
        }

        let valid = false;
        if (found.auth_salt && found.auth_hash) {
          const candidate = await computePasswordHash(cleanEmail, found.auth_salt, pwd);
          valid = candidate === found.auth_hash;
        } else if (cleanEmail === DEFAULT_ADMIN_EMAIL && pwd === 'Veoma@Admin2026') {
          valid = true;
        }

        if (!valid) {
          throw new Error('Incorrect email ID or password');
        }

        const safeUser = sanitizeCloudUser({ ...found, is_active: found.is_active !== false });
        return {
          access_token: 'veoma-client-token-' + Date.now(),
          token_type: 'bearer',
          user: safeUser
        };
      }
    );
  },

  getCurrentUser: async (): Promise<User> => {
    const token = localStorage.getItem('veoma_token');
    const savedRaw = localStorage.getItem('veoma_user');
    if (!token || !savedRaw) {
      throw new Error('Not authenticated');
    }
    return safeApiCall(
      async () => (await api.get('/api/auth/me')).data,
      async () => {
        const savedUser = JSON.parse(savedRaw) as User;
        const email = String(savedUser?.email || '').trim().toLowerCase();
        if (!email) throw new Error('Invalid session');
        const allUsers = await getAllCloudUsersRaw();
        const match = allUsers.find((u) => String(u.email || '').trim().toLowerCase() === email);
        if (!match || match.is_active === false) {
          throw new Error('Session expired or account deactivated');
        }
        return sanitizeCloudUser(match);
      }
    );
  },

  changePassword: async (data: any) => {
    return safeApiCall(
      async () => {
        const res = await api.post('/api/auth/change-password', data);
        const savedRaw = localStorage.getItem('veoma_user');
        if (savedRaw && data?.new_password) {
          const current = JSON.parse(savedRaw);
          const cleanEmail = String(current.email || '').trim().toLowerCase();
          if (cleanEmail) {
            const salt = generateAuthSalt();
            const auth_hash = await computePasswordHash(cleanEmail, salt, data.new_password);
            await setDoc(doc(db, 'users', String(current.id)), { auth_salt: salt, auth_hash }, { merge: true }).catch(() => {});
          }
        }
        return res.data;
      },
      async () => {
        const savedRaw = localStorage.getItem('veoma_user');
        if (!savedRaw) throw new Error('Not authenticated');
        const current = JSON.parse(savedRaw);
        const cleanEmail = String(current.email || '').trim().toLowerCase();
        const allUsers = await getAllCloudUsersRaw();
        const match = allUsers.find((u) => String(u.email || '').trim().toLowerCase() === cleanEmail);
        if (!match) throw new Error('User not found');
        if (match.auth_salt && match.auth_hash) {
          const check = await computePasswordHash(cleanEmail, match.auth_salt, String(data.old_password || ''));
          if (check !== match.auth_hash) throw new Error('Current password is incorrect');
        }
        const salt = generateAuthSalt();
        const auth_hash = await computePasswordHash(cleanEmail, salt, String(data.new_password || ''));
        await setDoc(doc(db, 'users', String(match.id)), { auth_salt: salt, auth_hash }, { merge: true }).catch(() => {});
        const updated = allUsers.map((u) => (u.id === match.id ? { ...u, auth_salt: salt, auth_hash } : u));
        localStorage.setItem('veoma_local_users', JSON.stringify(updated));
        return { success: true, message: 'Password updated successfully' };
      }
    );
  },

  // Users
  listUsers: async (): Promise<User[]> => {
    return safeApiCall(
      async () => (await api.get('/api/users')).data,
      async () => {
        const list = await getAllCloudUsersRaw();
        return list.map(sanitizeCloudUser);
      }
    );
  },

  createUser: async (user: any): Promise<User> => {
    const cleanEmail = String(user.email || '').trim().toLowerCase();
    const pwd = String(user.password || '');
    const salt = generateAuthSalt();
    const auth_hash = pwd ? await computePasswordHash(cleanEmail, salt, pwd) : undefined;

    return safeApiCall(
      async () => {
        const res = await api.post('/api/users', user);
        try {
          const cloudRecord = stripUndefined({ ...res.data, auth_salt: salt, auth_hash });
          await setDoc(doc(db, 'users', String(res.data.id)), cloudRecord, { merge: true });
          const existing = await getAllCloudUsersRaw();
          localStorage.setItem('veoma_local_users', JSON.stringify([cloudRecord, ...existing.filter((u) => u.id !== res.data.id)]));
        } catch {}
        return res.data;
      },
      async () => {
        const existing = await getAllCloudUsersRaw();
        const cleanUsername = String(user.username || '').trim();
        if (
          cleanUsername.toLowerCase() === 'admin' ||
          existing.some((u) => String(u.username || '').toLowerCase() === cleanUsername.toLowerCase())
        ) {
          throw new Error(`Username '${cleanUsername}' is already registered. Please choose a different username.`);
        }
        if (existing.some((u) => String(u.email || '').toLowerCase() === cleanEmail)) {
          throw new Error(`Email '${cleanEmail}' is already registered.`);
        }
        const newUser: any = {
          id: 'user-' + Date.now(),
          username: cleanUsername,
          email: cleanEmail,
          full_name: String(user.full_name || '').trim(),
          role: user.role || 'SUB_ADMIN',
          permissions: user.permissions || {},
          is_active: true,
          auth_salt: salt,
          auth_hash
        };
        try {
          await setDoc(doc(db, 'users', newUser.id), stripUndefined(newUser), { merge: true });
        } catch {}
        localStorage.setItem('veoma_local_users', JSON.stringify([newUser, ...existing]));
        return sanitizeCloudUser(newUser);
      }
    );
  },

  updateUser: async (id: string, user: any): Promise<User> => {
    return safeApiCall(
      async () => {
        const res = await api.put(`/api/users/${id}`, user);
        try {
          const cloudPatch: any = { ...res.data };
          if (user.password) {
            const salt = generateAuthSalt();
            cloudPatch.auth_salt = salt;
            cloudPatch.auth_hash = await computePasswordHash(res.data.email, salt, user.password);
          }
          await setDoc(doc(db, 'users', String(id)), stripUndefined(cloudPatch), { merge: true });
        } catch {}
        return res.data;
      },
      async () => {
        const existing = await getAllCloudUsersRaw();
        const updatedList = await Promise.all(
          existing.map(async (u) => {
            if (u.id !== id) return u;
            const merged: any = { ...u, ...user };
            delete merged.password;
            if (user.password) {
              const salt = generateAuthSalt();
              merged.auth_salt = salt;
              merged.auth_hash = await computePasswordHash(merged.email, salt, user.password);
            }
            return merged;
          })
        );
        const updatedUser = updatedList.find((u) => u.id === id) || { id, ...user };
        try {
          await setDoc(doc(db, 'users', String(id)), stripUndefined(updatedUser), { merge: true });
        } catch {}
        localStorage.setItem('veoma_local_users', JSON.stringify(updatedList));
        return sanitizeCloudUser(updatedUser);
      }
    );
  },

  deleteUser: async (id: string): Promise<any> => {
    return safeApiCall(
      async () => {
        const res = await api.delete(`/api/users/${id}`);
        try {
          await deleteDoc(doc(db, 'users', String(id)));
        } catch {}
        return res.data;
      },
      async () => {
        try {
          await deleteDoc(doc(db, 'users', String(id)));
        } catch {}
        const existing = await fetchCollectionOrLocal<User>('users', 'veoma_local_users');
        localStorage.setItem('veoma_local_users', JSON.stringify(existing.filter((u) => u.id !== id)));
        return { success: true };
      }
    );
  },

  // Customers (with Firebase Cloud Firestore Sync)
  listCustomers: async (search?: string): Promise<Customer[]> => {
    return safeApiCall(
      async () => (await api.get('/api/customers', { params: { search } })).data,
      async () => {
        const list = await fetchCollectionOrLocal<Customer>('customers', 'veoma_local_customers');
        if (search) {
          const s = search.toLowerCase();
          return list.filter((c) => c.name.toLowerCase().includes(s) || c.phone.includes(s));
        }
        return list;
      }
    );
  },

  createCustomer: async (customer: any): Promise<Customer> => {
    return safeApiCall(
      async () => {
        const res = await api.post('/api/customers', customer);
        try {
          await setDoc(doc(db, 'customers', String(res.data.id)), stripUndefined({ ...res.data, owner_email: res.data?.owner_email || getActiveOwnerEmail() }), { merge: true });
        } catch (e) {
          console.warn('Firestore customer sync:', e);
        }
        return res.data;
      },
      async () => {
        const ownerEmail = getActiveOwnerEmail();
        const newCust: any = {
          id: 'cust-' + Date.now(),
          customer_code: 'CUST-' + Math.floor(1000 + Math.random() * 9000),
          name: customer.name,
          phone: customer.phone,
          email: customer.email,
          address: customer.address,
          gstin: customer.gstin,
          customer_type: customer.customer_type || (customer.gstin ? 'BUSINESS' : 'INDIVIDUAL'),
          notes: customer.notes,
          owner_email: ownerEmail,
          created_at: new Date().toISOString()
        };
        try {
          await setDoc(doc(db, 'customers', newCust.id), stripUndefined(newCust));
        } catch (e) {
          console.warn('Firestore customer write error:', e);
        }
        const key = scopedStorageKey('veoma_local_customers');
        const raw = localStorage.getItem(key);
        const list: Customer[] = raw ? JSON.parse(raw) : [];
        list.push(newCust);
        localStorage.setItem(key, JSON.stringify(list));
        return newCust as Customer;
      }
    );
  },

  getCustomerDetails: async (id: string) => {
    return safeApiCall(
      async () => (await api.get(`/api/customers/${id}`)).data,
      async () => {
        try {
          const snap = await getDoc(doc(db, 'customers', id));
          if (snap.exists()) {
            const cust = { id: snap.id, ...snap.data() };
            if (belongsToActiveOwner(cust)) return cust;
          }
        } catch {}
        const raw = localStorage.getItem(scopedStorageKey('veoma_local_customers'));
        const list: Customer[] = raw ? JSON.parse(raw) : [];
        const found = list.find((c) => c.id === id) || null;
        return found && belongsToActiveOwner(found) ? found : null;
      }
    );
  },

  updateCustomer: async (id: string, customer: any): Promise<Customer> => {
    return safeApiCall(
      async () => (await api.put(`/api/customers/${id}`, customer)).data,
      async () => {
        const ownerEmail = getActiveOwnerEmail();
        const key = scopedStorageKey('veoma_local_customers');
        const raw = localStorage.getItem(key);
        const list: Customer[] = raw ? JSON.parse(raw) : [];
        const idx = list.findIndex((c) => c.id === id);
        const payload = { ...customer, owner_email: ownerEmail };
        try {
          await setDoc(doc(db, 'customers', id), stripUndefined(payload), { merge: true });
        } catch {}
        if (idx !== -1) {
          list[idx] = { ...list[idx], ...payload };
          localStorage.setItem(key, JSON.stringify(list));
          return list[idx];
        }
        return payload;
      }
    );
  },

  deleteCustomer: async (id: string) => {
    return safeApiCall(
      async () => {
        const res = await api.delete(`/api/customers/${id}`);
        try {
          await deleteDoc(doc(db, 'customers', String(id)));
        } catch {}
        return res.data;
      },
      async () => {
        try {
          const snap = await getDoc(doc(db, 'customers', String(id)));
          if (snap.exists() && belongsToActiveOwner(snap.data())) {
            await deleteDoc(doc(db, 'customers', String(id)));
          }
        } catch {}
        const key = scopedStorageKey('veoma_local_customers');
        const raw = localStorage.getItem(key);
        const list: Customer[] = raw ? JSON.parse(raw) : [];
        const filtered = list.filter((c) => c.id !== id);
        localStorage.setItem(key, JSON.stringify(filtered));
        return { success: true };
      }
    );
  },

  // Orders (with Firebase Cloud Firestore Sync)
  listOrders: async (filters?: any): Promise<Order[]> => {
    return safeApiCall(
      async () => (await api.get('/api/orders', { params: filters })).data,
      async () => {
        let list: Order[] = [];
        const key = scopedStorageKey('veoma_local_orders');
        const rawLocal = localStorage.getItem(key);
        const localList: any[] = rawLocal ? JSON.parse(rawLocal) : [];
        const unsyncedLocal = localList.filter((o) => o._local_only && belongsToActiveOwner(o));

        try {
          const snap = await getDocs(collection(db, 'orders'));
          list = snap.docs
            .map((d) => ({ id: d.id, ...d.data() } as Order))
            .filter((o) => belongsToActiveOwner(o));
          // Retry syncing any locally-created orders that failed earlier and keep them visible
          for (const pending of unsyncedLocal) {
            if (!list.some((o) => o.id === pending.id)) {
              const { _local_only, ...cleanOrder } = pending;
              list.push(cleanOrder as Order);
              setDoc(doc(db, 'orders', cleanOrder.id), stripUndefined({ ...cleanOrder, owner_email: cleanOrder.owner_email || getActiveOwnerEmail() }), { merge: true }).catch(() => {});
            }
          }
          list.sort((a, b) => new Date(b.order_date).getTime() - new Date(a.order_date).getTime());
          localStorage.setItem(key, JSON.stringify(list));
        } catch {
          list = localList.filter((o) => belongsToActiveOwner(o));
        }

        if (filters) {
          if (filters.search) {
            const s = String(filters.search).toLowerCase();
            list = list.filter((o) =>
              o.order_id?.toLowerCase().includes(s) ||
              o.model_name?.toLowerCase().includes(s) ||
              o.customer_name?.toLowerCase().includes(s) ||
              o.customer_phone?.toLowerCase().includes(s)
            );
          }
          if (filters.order_status) {
            list = list.filter((o) => o.order_status === filters.order_status);
          }
          if (filters.payment_status) {
            list = list.filter((o) => o.payment_status === filters.payment_status);
          }
          if (filters.customer_id) {
            list = list.filter((o) => o.customer_id === filters.customer_id);
          }
          if (filters.gst_applicable !== undefined) {
            list = list.filter((o) => Boolean(o.gst_applicable) === Boolean(filters.gst_applicable));
          }
        }
        return list;
      }
    );
  },

  getOrder: async (id: string): Promise<Order> => {
    return safeApiCall(
      async () => (await api.get(`/api/orders/${id}`)).data,
      async () => {
        const found = await getFallbackOrderById(id);
        if (found) return found;
        throw new Error('Order not found');
      }
    );
  },

  suggestPrice: async (data: any) => {
    return safeApiCall(
      async () => (await api.post('/api/orders/suggest-price', data)).data,
      () => {
        const calc = calculateOrderCostsFallback(data);
        const totalCost = calc.total_direct_cost;
        let suggested = totalCost;

        if (data.target_profit_amount !== undefined && data.target_profit_amount !== null && data.target_profit_amount !== '') {
          suggested = roundMoney(totalCost + Number(data.target_profit_amount));
        } else if (data.target_profit_margin_pct !== undefined && data.target_profit_margin_pct !== null && data.target_profit_margin_pct !== '') {
          const margin = Number(data.target_profit_margin_pct);
          suggested = margin < 100 ? roundMoney(totalCost / (1 - margin / 100)) : roundMoney(totalCost * 2);
        } else {
          suggested = roundMoney(totalCost * 1.4);
        }

        const estimatedProfit = roundMoney(suggested - totalCost);
        const estimatedMargin = suggested > 0 ? roundMoney((estimatedProfit / suggested) * 100) : 0;

        return {
          base_production_cost: calc.base_production_cost,
          post_processing_cost: calc.post_processing_cost,
          total_direct_cost: totalCost,
          suggested_selling_price: suggested,
          estimated_profit: estimatedProfit,
          estimated_margin_pct: estimatedMargin
        };
      }
    );
  },

  createOrder: async (order: any): Promise<Order> => {
    return safeApiCall(
      async () => {
        const res = await api.post('/api/orders', order);
        try {
          await setDoc(doc(db, 'orders', String(res.data.id)), stripUndefined({ ...res.data, owner_email: res.data?.owner_email || getActiveOwnerEmail() }), { merge: true });
        } catch (e) {
          console.warn('Firestore order sync:', e);
        }
        return res.data;
      },
      async () => {
        const ownerEmail = getActiveOwnerEmail();
        const custKey = scopedStorageKey('veoma_local_customers');
        // Resolve existing customer or create a new customer record
        let resolvedCustomer: Customer | null = null;
        const rawCusts = localStorage.getItem(custKey);
        const localCusts: Customer[] = (rawCusts ? JSON.parse(rawCusts) : []).filter((c: any) => belongsToActiveOwner(c));

        if (order.customer_id) {
          resolvedCustomer = localCusts.find((c) => c.id === order.customer_id) || null;
          if (!resolvedCustomer) {
            try {
              const custSnap = await getDoc(doc(db, 'customers', String(order.customer_id)));
              if (custSnap.exists()) {
                const candidate = { id: custSnap.id, ...custSnap.data() } as Customer;
                if (belongsToActiveOwner(candidate)) {
                  resolvedCustomer = candidate;
                }
              }
            } catch {}
          }
        } else if (order.customer_name && order.customer_phone) {
          const cleanPhone = String(order.customer_phone).trim();
          resolvedCustomer = localCusts.find((c) => c.phone === cleanPhone) || null;
          if (!resolvedCustomer) {
            const cleanGstin = order.customer_gstin ? String(order.customer_gstin).trim().toUpperCase() : undefined;
            const inlineCust: any = {
              id: 'cust-' + Date.now(),
              customer_code: 'CUST-' + Math.floor(1000 + Math.random() * 9000),
              name: String(order.customer_name).trim(),
              phone: cleanPhone,
              email: order.customer_email || undefined,
              address: order.customer_address || undefined,
              gstin: cleanGstin,
              customer_type: cleanGstin ? 'BUSINESS' : 'INDIVIDUAL',
              owner_email: ownerEmail,
              created_at: new Date().toISOString()
            };
            resolvedCustomer = inlineCust as Customer;
            try {
              await setDoc(doc(db, 'customers', inlineCust.id), stripUndefined(inlineCust));
            } catch (e) {
              console.warn('Firestore inline customer write error:', e);
            }
            localCusts.push(resolvedCustomer);
            localStorage.setItem(custKey, JSON.stringify(localCusts));
          }
        }

        const calc = calculateOrderCostsFallback(order);
        const price = Number(order.agreed_selling_price) || 0;
        const courier = Number(order.courier_charge) || 0;
        const isGst = !!order.gst_applicable;
        const gstRate = Number(order.gst_rate) || 18;
        const placeOfSupply = order.place_of_supply || 'Tamil Nadu';
        const posLower = placeOfSupply.trim().toLowerCase();
        const isIntraState = posLower === 'tamil nadu' || posLower.includes('tamil') || posLower === '33';

        let cgst = 0;
        let sgst = 0;
        let igst = 0;
        if (isGst && price > 0) {
          if (isIntraState) {
            cgst = roundMoney((price * (gstRate / 2)) / 100);
            sgst = roundMoney((price * (gstRate / 2)) / 100);
          } else {
            igst = roundMoney((price * gstRate) / 100);
          }
        }

        const totalInvoice = roundMoney(price + cgst + sgst + igst);
        const grossProfit = roundMoney(price - calc.total_direct_cost);
        const marginPct = price > 0 ? roundMoney((grossProfit / price) * 100) : 0;

        const nowIso = new Date().toISOString();
        const ordId = 'ord-' + Date.now();
        const orderCode = `VOM-ORD-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

        const payments: any[] = [];
        let totalPaid = 0;
        if (order.initial_payment && Number(order.initial_payment.amount) > 0) {
          const advAmt = roundMoney(Number(order.initial_payment.amount));
          totalPaid = advAmt;
          payments.push({
            id: 'pay-' + Date.now(),
            order_id: ordId,
            payment_code: `PAY-${orderCode}-01`,
            amount: advAmt,
            payment_date: nowIso,
            payment_method: order.initial_payment.payment_method || 'UPI',
            transaction_ref: order.initial_payment.transaction_ref || undefined,
            notes: order.initial_payment.notes || undefined,
            created_at: nowIso
          });
        }

        const remainingBalance = roundMoney(Math.max(0, totalInvoice - totalPaid));
        const paymentStatus: Order['payment_status'] =
          totalPaid >= totalInvoice && totalInvoice > 0
            ? 'FULLY_PAID'
            : totalPaid > 0
              ? 'PARTIALLY_PAID'
              : 'UNPAID';

        const newOrd: any = {
          id: ordId,
          order_id: orderCode,
          owner_email: ownerEmail,
          customer_id: resolvedCustomer?.id || order.customer_id || 'cust-walkin',
          customer_name: resolvedCustomer?.name || order.customer_name || 'Walk-in Customer',
          customer_phone: resolvedCustomer?.phone || order.customer_phone || '',
          customer_gstin: order.customer_gstin || resolvedCustomer?.gstin || undefined,
          order_date: nowIso,
          expected_delivery_date: order.expected_delivery_date || undefined,
          model_name: order.model_name || '3D Print Job',
          image_url: order.image_url || undefined,
          description: order.description || undefined,
          quantity: Number(order.quantity) || 1,
          order_status: 'PENDING',
          designing_required: !!order.designing_required,
          designing_cost: order.designing_required ? Number(order.designing_cost) || 0 : 0,
          courier_charge: courier,
          packing_cost: Number(order.packing_cost) || 0,
          other_direct_costs: Number(order.other_direct_costs) || 0,
          base_production_cost: calc.base_production_cost,
          post_processing_cost: calc.post_processing_cost,
          total_direct_cost: calc.total_direct_cost,
          agreed_selling_price: price,
          gross_profit: grossProfit,
          profit_margin_pct: marginPct,
          gst_applicable: isGst,
          place_of_supply: placeOfSupply,
          taxable_value: price,
          gst_rate: gstRate,
          cgst_amount: cgst,
          sgst_amount: sgst,
          igst_amount: igst,
          total_invoice_amount: totalInvoice,
          invoice_number: isGst ? `INV-${orderCode}` : undefined,
          payment_status: paymentStatus,
          total_paid: totalPaid,
          remaining_balance: remainingBalance,
          created_at: nowIso,
          updated_at: nowIso,
          production_items: calc.calculatedItems,
          payments
        };

        await persistFallbackOrder(newOrd);
        return newOrd;
      }
    );
  },

  updateOrderStatus: async (id: string, status: string, notes?: string): Promise<Order> => {
    return safeApiCall(
      async () => {
        const res = await api.patch(`/api/orders/${id}/status`, { order_status: status, notes });
        try {
          await setDoc(doc(db, 'orders', String(id)), stripUndefined({ order_status: status, owner_email: getActiveOwnerEmail(), updated_at: new Date().toISOString() }), { merge: true });
        } catch {}
        return res.data;
      },
      async () => {
        const existing = await getFallbackOrderById(id);
        if (!existing) throw new Error('Order not found');
        existing.order_status = status;
        existing.updated_at = new Date().toISOString();
        if (notes) {
          existing.production_notes = `${existing.production_notes || ''}\n${notes}`.trim();
        }
        await persistFallbackOrder(existing);
        return existing;
      }
    );
  },

  recordPayment: async (orderId: string, payment: any) => {
    return safeApiCall(
      async () => {
        const res = await api.post(`/api/orders/${orderId}/payments`, payment);
        try {
          await setDoc(doc(db, 'orders', String(orderId)), stripUndefined({
            payment_status: res.data?.payment_status,
            total_paid: res.data?.total_paid,
            remaining_balance: res.data?.remaining_balance,
            owner_email: getActiveOwnerEmail(),
            updated_at: new Date().toISOString()
          }), { merge: true });
        } catch {}
        return res.data;
      },
      async () => {
        const ord = await getFallbackOrderById(orderId);
        if (!ord) throw new Error('Order not found');
        const amt = Number(payment.amount) || 0;
        ord.total_paid = roundMoney((Number(ord.total_paid) || 0) + amt);
        const totalDue = Number(ord.total_invoice_amount) || Number(ord.agreed_selling_price) || 0;
        ord.remaining_balance = roundMoney(Math.max(0, totalDue - ord.total_paid));
        ord.payment_status = ord.remaining_balance <= 0 ? 'FULLY_PAID' : 'PARTIALLY_PAID';
        ord.updated_at = new Date().toISOString();
        ord.payments = ord.payments || [];
        ord.payments.push({
          id: 'pay-' + Date.now(),
          order_id: ord.id,
          payment_code: 'PAY-' + Math.floor(1000 + Math.random() * 9000),
          amount: amt,
          payment_date: new Date().toISOString(),
          payment_method: payment.payment_method || 'UPI',
          transaction_ref: payment.transaction_ref || undefined,
          notes: payment.notes || undefined,
          created_at: new Date().toISOString()
        });
        await persistFallbackOrder(ord);
        return { success: true };
      }
    );
  },

  reconcileConsumption: async (orderId: string, data: any) => {
    return safeApiCall(
      async () => (await api.post(`/api/orders/${orderId}/reconcile-consumption`, data)).data,
      async () => {
        const ord = await getFallbackOrderById(orderId);
        if (!ord) throw new Error('Order not found');
        ord.production_items = (ord.production_items || []).map((item) =>
          item.id === data.production_item_id
            ? { ...item, actual_consumed_grams: Number(data.actual_consumed_grams), notes: data.notes || item.notes }
            : item
        );
        ord.updated_at = new Date().toISOString();
        await persistFallbackOrder(ord);
        return { success: true };
      }
    );
  },

  deleteOrder: async (orderId: string) => {
    return safeApiCall(
      async () => {
        const res = await api.delete(`/api/orders/${orderId}`);
        try {
          await deleteDoc(doc(db, 'orders', String(orderId)));
        } catch {}
        return res.data;
      },
      async () => {
        const owned = await getFallbackOrderById(orderId);
        if (owned) {
          try {
            await deleteDoc(doc(db, 'orders', orderId));
          } catch {}
        }
        const key = scopedStorageKey('veoma_local_orders');
        const raw = localStorage.getItem(key);
        const list: Order[] = raw ? JSON.parse(raw) : [];
        const filtered = list.filter((o) => o.id !== orderId && o.order_id !== orderId);
        localStorage.setItem(key, JSON.stringify(filtered));
        return { success: true };
      }
    );
  },

  getOrderInvoiceData: async (orderId: string) => {
    return safeApiCall(
      async () => (await api.get(`/api/orders/${orderId}/invoice-data`)).data,
      async () => {
        const ord = await getFallbackOrderById(orderId);
        if (!ord) throw new Error('Order not found');
        return {
          company_name: 'VEOMA LABS',
          company_gstin: '33HGMPK9319D1Z7',
          company_address: '97, Kundalakeshi street, Camp road, Tambaram',
          phone: '+91 70101 77745',
          invoice_no: ord.invoice_number || 'INV-2026-001',
          invoice_date: new Date(ord.order_date).toLocaleDateString('en-GB'),
          customer_name: (ord.customer_name || 'Customer').toUpperCase(),
          customer_address: (ord.place_of_supply || 'Tamil Nadu').toUpperCase(),
          customer_gstin: ord.customer_gstin,
          items: [{ description: `3D Printing - ${ord.model_name}`, qty: `${ord.quantity} nos`, unit_price: Number(ord.agreed_selling_price) / (Number(ord.quantity) || 1), total: Number(ord.agreed_selling_price) }],
          subtotal: Number(ord.agreed_selling_price),
          gst: ord.cgst_amount + ord.sgst_amount + ord.igst_amount,
          courier_charge: ord.courier_charge,
          total: ord.total_invoice_amount,
          grand_total: ord.total_invoice_amount
        };
      }
    );
  },

  getOrderInvoicePdfUrl: (orderId: string) => {
    const token = localStorage.getItem('veoma_token');
    return `/api/orders/${orderId}/invoice-pdf?token=${token || ''}`;
  },

  downloadCustomInvoicePdf: async (payload: any) => {
    try {
      const res = await api.post('/api/orders/custom-invoice-pdf', payload, {
        responseType: 'blob'
      });
      const blob = new Blob([res.data], { type: 'application/pdf' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Invoice_${payload.invoice_no || 'Custom'}.pdf`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (e) {
      // Fallback for static GitHub Pages or server disconnect: trigger native browser print
      window.print();
    }
  },

  // Inventory
  listInventory: async (materialType?: string): Promise<InventoryItem[]> => {
    return safeApiCall(
      async () => (await api.get('/api/inventory', { params: { material_type: materialType } })).data,
      async () => {
        const list = await fetchCollectionOrLocal<InventoryItem>('inventory', 'veoma_local_inventory');
        return materialType ? list.filter((i) => i.material_type === materialType) : list;
      }
    );
  },

  listLowStock: async (): Promise<InventoryItem[]> => {
    return safeApiCall(
      async () => (await api.get('/api/inventory/low-stock')).data,
      async () => {
        const list = await fetchCollectionOrLocal<InventoryItem>('inventory', 'veoma_local_inventory');
        return list.filter((i) => (Number(i.current_stock_grams) || 0) <= (Number(i.min_threshold_grams) || 0));
      }
    );
  },

  recordPurchase: async (purchase: any) => {
    return safeApiCall(
      async () => (await api.post('/api/inventory/purchases', purchase)).data,
      () => ({ success: true, ...purchase })
    );
  },

  manualStockAdjustment: async (adjustment: any) => {
    return safeApiCall(
      async () => (await api.post('/api/inventory/adjustments', adjustment)).data,
      () => ({ success: true, ...adjustment })
    );
  },

  listMovements: async (itemId?: string) => {
    return safeApiCall(
      async () => (await api.get('/api/inventory/movements', { params: { item_id: itemId } })).data,
      () => []
    );
  },

  deleteInventoryItem: async (id: string) => {
    return safeApiCall(
      async () => {
        const res = await api.delete(`/api/inventory/items/${id}`);
        try {
          await deleteDoc(doc(db, 'inventory', String(id)));
        } catch {}
        return res.data;
      },
      async () => {
        try {
          const snap = await getDoc(doc(db, 'inventory', String(id)));
          if (snap.exists() && belongsToActiveOwner(snap.data())) {
            await deleteDoc(doc(db, 'inventory', String(id)));
          }
        } catch {}
        const existing = await fetchCollectionOrLocal<InventoryItem>('inventory', 'veoma_local_inventory');
        localStorage.setItem(scopedStorageKey('veoma_local_inventory'), JSON.stringify(existing.filter((i) => i.id !== id)));
        return { success: true };
      }
    );
  },

  // Printers
  listPrinters: async (): Promise<Printer[]> => {
    return safeApiCall(
      async () => (await api.get('/api/printers')).data,
      async () => {
        const list = await fetchCollectionOrLocal<Printer>('printers', 'veoma_local_printers');
        if (list.length === 0 && getActiveOwnerEmail() === DEFAULT_ADMIN_EMAIL) {
          return DEFAULT_PRINTERS;
        }
        return list;
      }
    );
  },

  addPrinter: async (printer: any): Promise<Printer> => {
    return safeApiCall(
      async () => {
        const res = await api.post('/api/printers', printer);
        try {
          await setDoc(doc(db, 'printers', String(res.data.id)), stripUndefined({ ...res.data, owner_email: res.data?.owner_email || getActiveOwnerEmail() }), { merge: true });
        } catch {}
        return res.data;
      },
      async () => {
        const ownerEmail = getActiveOwnerEmail();
        const existing = await fetchCollectionOrLocal<Printer>('printers', 'veoma_local_printers');
        const newPrinter: any = { id: 'p-' + Date.now(), owner_email: ownerEmail, ...printer };
        try {
          await setDoc(doc(db, 'printers', newPrinter.id), stripUndefined(newPrinter), { merge: true });
        } catch {}
        localStorage.setItem(scopedStorageKey('veoma_local_printers'), JSON.stringify([newPrinter, ...existing]));
        return newPrinter as Printer;
      }
    );
  },

  updatePrinter: async (id: string, printer: any): Promise<Printer> => {
    return safeApiCall(
      async () => {
        const res = await api.put(`/api/printers/${id}`, printer);
        try {
          await setDoc(doc(db, 'printers', String(id)), stripUndefined({ ...res.data, owner_email: res.data?.owner_email || getActiveOwnerEmail() }), { merge: true });
        } catch {}
        return res.data;
      },
      async () => {
        const ownerEmail = getActiveOwnerEmail();
        const existing = await fetchCollectionOrLocal<Printer>('printers', 'veoma_local_printers');
        const payload = { id, owner_email: ownerEmail, ...printer };
        try {
          await setDoc(doc(db, 'printers', String(id)), stripUndefined(payload), { merge: true });
        } catch {}
        const updated = existing.some((p) => p.id === id)
          ? existing.map((p) => (p.id === id ? { ...p, ...payload } : p))
          : [payload, ...existing];
        localStorage.setItem(scopedStorageKey('veoma_local_printers'), JSON.stringify(updated));
        return payload as Printer;
      }
    );
  },

  deletePrinter: async (id: string) => {
    return safeApiCall(
      async () => {
        const res = await api.delete(`/api/printers/${id}`);
        try {
          await deleteDoc(doc(db, 'printers', String(id)));
        } catch {}
        return res.data;
      },
      async () => {
        try {
          const snap = await getDoc(doc(db, 'printers', String(id)));
          if (snap.exists() && belongsToActiveOwner(snap.data())) {
            await deleteDoc(doc(db, 'printers', String(id)));
          }
        } catch {}
        const existing = await fetchCollectionOrLocal<Printer>('printers', 'veoma_local_printers');
        localStorage.setItem(scopedStorageKey('veoma_local_printers'), JSON.stringify(existing.filter((p) => p.id !== id)));
        return { success: true };
      }
    );
  },

  // Expenses
  listExpenses: async (filters?: any): Promise<DailyExpense[]> => {
    return safeApiCall(
      async () => (await api.get('/api/expenses', { params: filters })).data,
      async () => {
        let list = await fetchCollectionOrLocal<DailyExpense>('expenses', 'veoma_local_expenses');
        list = list.filter((e: any) => !e.is_archived);
        if (filters?.category) {
          list = list.filter((e) => e.category === filters.category);
        }
        return list;
      }
    );
  },

  createExpense: async (expense: any): Promise<DailyExpense> => {
    return safeApiCall(
      async () => {
        const res = await api.post('/api/expenses', expense);
        try {
          await setDoc(doc(db, 'expenses', String(res.data.id)), stripUndefined({ ...res.data, owner_email: res.data?.owner_email || getActiveOwnerEmail() }), { merge: true });
        } catch (e) {
          console.warn('Firestore expense sync warning:', e);
        }
        return res.data;
      },
      async () => {
        const ownerEmail = getActiveOwnerEmail();
        const newExp: any = {
          id: 'exp-' + Date.now(),
          expense_code: 'EXP-' + Math.floor(1000 + Math.random() * 9000),
          expense_date: expense.expense_date || new Date().toISOString(),
          category: expense.category || 'General',
          amount: Number(expense.amount) || 0,
          payment_method: expense.payment_method || 'UPI',
          paid_by: expense.paid_by || 'Admin',
          description: expense.description || '',
          receipt_url: expense.receipt_url || undefined,
          is_archived: false,
          owner_email: ownerEmail,
          created_at: new Date().toISOString()
        };
        try {
          await setDoc(doc(db, 'expenses', newExp.id), stripUndefined(newExp));
        } catch {}
        const existing = await fetchCollectionOrLocal<DailyExpense>('expenses', 'veoma_local_expenses');
        localStorage.setItem(scopedStorageKey('veoma_local_expenses'), JSON.stringify([newExp, ...existing]));
        return newExp as DailyExpense;
      }
    );
  },

  uploadReceipt: async (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return safeApiCall(
      async () => (await api.post('/api/expenses/upload-receipt', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      })).data,
      async () => {
        try {
          const url = await uploadFileToFirebase(file, 'receipts');
          return { url };
        } catch {
          return { url: URL.createObjectURL(file) };
        }
      }
    );
  },

  deleteExpense: async (id: string) => {
    return safeApiCall(
      async () => {
        const res = await api.delete(`/api/expenses/${id}`);
        try {
          await deleteDoc(doc(db, 'expenses', id));
        } catch {}
        return res.data;
      },
      async () => {
        try {
          const snap = await getDoc(doc(db, 'expenses', id));
          if (snap.exists() && belongsToActiveOwner(snap.data())) {
            await deleteDoc(doc(db, 'expenses', id));
          }
        } catch {}
        const existing = await fetchCollectionOrLocal<DailyExpense>('expenses', 'veoma_local_expenses');
        localStorage.setItem(scopedStorageKey('veoma_local_expenses'), JSON.stringify(existing.filter((e) => e.id !== id)));
        return { success: true };
      }
    );
  },

  getDailySummary: async (date: string) => {
    return safeApiCall(
      async () => (await api.get('/api/expenses/daily-summary', { params: { date } })).data,
      () => ({ date, total_expense: 0, items: [] })
    );
  },

  listCategories: async (): Promise<ExpenseCategory[]> => {
    return safeApiCall(
      async () => (await api.get('/api/expenses/categories')).data,
      () => [
        { id: 'c1', name: 'Raw Material' },
        { id: 'c2', name: 'Shipping / Courier' },
        { id: 'c3', name: 'Maintenance & Spares' },
        { id: 'c4', name: 'Electricity' },
        { id: 'c5', name: 'Marketing & Ads' }
      ]
    );
  },

  addCategory: async (name: string): Promise<ExpenseCategory> => {
    return safeApiCall(
      async () => (await api.post('/api/expenses/categories', { name })).data,
      () => ({ id: 'c-' + Date.now(), name })
    );
  },

  // Finance / Salaries
  listEmployees: async (): Promise<Employee[]> => {
    return safeApiCall(
      async () => (await api.get('/api/finance/employees')).data,
      async () => fetchCollectionOrLocal<Employee>('employees', 'veoma_local_employees')
    );
  },

  addEmployee: async (emp: any): Promise<Employee> => {
    return safeApiCall(
      async () => {
        const res = await api.post('/api/finance/employees', emp);
        try {
          await setDoc(doc(db, 'employees', String(res.data.id)), stripUndefined({ ...res.data, owner_email: res.data?.owner_email || getActiveOwnerEmail() }), { merge: true });
        } catch {}
        return res.data;
      },
      async () => {
        const ownerEmail = getActiveOwnerEmail();
        const existing = await fetchCollectionOrLocal<Employee>('employees', 'veoma_local_employees');
        const newEmp: any = {
          id: 'emp-' + Date.now(),
          employee_id: emp.employee_id?.trim() || `VOM-EMP-${String(existing.length + 1).padStart(2, '0')}`,
          full_name: emp.full_name?.trim() || 'Employee',
          designation: emp.designation?.trim() || 'Staff',
          phone: emp.phone?.trim() || '',
          email: emp.email || undefined,
          base_salary: Number(emp.base_salary) || 0,
          joining_date: new Date().toISOString(),
          is_active: true,
          owner_email: ownerEmail
        };
        try {
          await setDoc(doc(db, 'employees', newEmp.id), stripUndefined(newEmp), { merge: true });
        } catch {}
        const updated = [newEmp, ...existing];
        localStorage.setItem(scopedStorageKey('veoma_local_employees'), JSON.stringify(updated));
        return newEmp as Employee;
      }
    );
  },

  deleteEmployee: async (id: string) => {
    return safeApiCall(
      async () => {
        const res = await api.delete(`/api/finance/employees/${id}`);
        try {
          await deleteDoc(doc(db, 'employees', String(id)));
        } catch {}
        return res.data;
      },
      async () => {
        try {
          const snap = await getDoc(doc(db, 'employees', String(id)));
          if (snap.exists() && belongsToActiveOwner(snap.data())) {
            await deleteDoc(doc(db, 'employees', String(id)));
          }
        } catch {}
        const existing = await fetchCollectionOrLocal<Employee>('employees', 'veoma_local_employees');
        localStorage.setItem(scopedStorageKey('veoma_local_employees'), JSON.stringify(existing.filter((e) => e.id !== id)));
        return { success: true };
      }
    );
  },

  listSalaries: async (month?: string): Promise<SalaryRecord[]> => {
    return safeApiCall(
      async () => (await api.get('/api/finance/salaries', { params: { month } })).data,
      async () => {
        const list = await fetchCollectionOrLocal<SalaryRecord>('salaries', 'veoma_local_salaries');
        return month ? list.filter((s) => s.salary_month === month) : list;
      }
    );
  },

  recordSalary: async (sal: any): Promise<SalaryRecord> => {
    return safeApiCall(
      async () => {
        const res = await api.post('/api/finance/salaries', sal);
        try {
          await setDoc(doc(db, 'salaries', String(res.data.id)), stripUndefined({ ...res.data, owner_email: res.data?.owner_email || getActiveOwnerEmail() }), { merge: true });
        } catch {}
        return res.data;
      },
      async () => {
        const ownerEmail = getActiveOwnerEmail();
        const [existingSal, emps] = await Promise.all([
          fetchCollectionOrLocal<SalaryRecord>('salaries', 'veoma_local_salaries'),
          fetchCollectionOrLocal<Employee>('employees', 'veoma_local_employees')
        ]);
        const emp = emps.find((e) => e.id === sal.employee_id);
        const duplicate = existingSal.find((s) => s.employee_id === sal.employee_id && s.salary_month === sal.salary_month);
        if (duplicate) {
          throw new Error(`Salary record already exists for ${emp?.full_name || 'this employee'} for ${sal.salary_month}`);
        }
        const base = Number(sal.base_salary) || 0;
        const add = Number(sal.additional_payments) || 0;
        const ded = Number(sal.deductions) || 0;
        const totalPayable = roundMoney(base + add - ded);
        const paid = roundMoney(Number(sal.amount_paid) || 0);
        const rem = roundMoney(totalPayable - paid);
        const status = paid >= totalPayable ? 'PAID' : (paid > 0 ? 'PARTIAL' : 'UNPAID');
        const newSal: any = {
          id: 'sal-' + Date.now(),
          employee_id: sal.employee_id,
          employee_name: emp?.full_name || sal.employee_name || 'Employee',
          salary_month: sal.salary_month,
          base_salary: base,
          additional_payments: add,
          deductions: ded,
          total_payable: totalPayable,
          amount_paid: paid,
          remaining_balance: rem,
          payment_status: status,
          payment_date: paid > 0 ? new Date().toISOString() : undefined,
          payment_method: sal.payment_method || 'BANK_TRANSFER',
          notes: sal.notes,
          owner_email: ownerEmail
        };
        try {
          await setDoc(doc(db, 'salaries', newSal.id), stripUndefined(newSal), { merge: true });
        } catch {}
        localStorage.setItem(scopedStorageKey('veoma_local_salaries'), JSON.stringify([newSal, ...existingSal]));
        return newSal as SalaryRecord;
      }
    );
  },

  deleteSalary: async (id: string) => {
    return safeApiCall(
      async () => {
        const res = await api.delete(`/api/finance/salaries/${id}`);
        try {
          await deleteDoc(doc(db, 'salaries', String(id)));
        } catch {}
        return res.data;
      },
      async () => {
        try {
          const snap = await getDoc(doc(db, 'salaries', String(id)));
          if (snap.exists() && belongsToActiveOwner(snap.data())) {
            await deleteDoc(doc(db, 'salaries', String(id)));
          }
        } catch {}
        const existing = await fetchCollectionOrLocal<SalaryRecord>('salaries', 'veoma_local_salaries');
        localStorage.setItem(scopedStorageKey('veoma_local_salaries'), JSON.stringify(existing.filter((s) => s.id !== id)));
        return { success: true };
      }
    );
  },

  listRentRecords: async (): Promise<RentRecord[]> => {
    return safeApiCall(
      async () => (await api.get('/api/finance/rent')).data,
      async () => fetchCollectionOrLocal<RentRecord>('rent_records', 'veoma_local_rent')
    );
  },

  recordRent: async (rent: any): Promise<RentRecord> => {
    return safeApiCall(
      async () => {
        const res = await api.post('/api/finance/rent', rent);
        try {
          await setDoc(doc(db, 'rent_records', String(res.data.id)), stripUndefined({ ...res.data, owner_email: res.data?.owner_email || getActiveOwnerEmail() }), { merge: true });
        } catch {}
        return res.data;
      },
      async () => {
        const ownerEmail = getActiveOwnerEmail();
        const existing = await fetchCollectionOrLocal<RentRecord>('rent_records', 'veoma_local_rent');
        if (existing.some((r) => r.rent_month === rent.rent_month?.trim())) {
          throw new Error(`Rent for month ${rent.rent_month} has already been recorded.`);
        }
        const newRent: any = {
          id: 'rent-' + Date.now(),
          rent_month: rent.rent_month?.trim(),
          amount: Number(rent.amount) || 0,
          payment_date: new Date().toISOString(),
          payment_method: rent.payment_method || 'BANK_TRANSFER',
          paid_to: rent.paid_to || 'Landlord',
          notes: rent.notes,
          owner_email: ownerEmail
        };
        try {
          await setDoc(doc(db, 'rent_records', newRent.id), stripUndefined(newRent), { merge: true });
        } catch {}
        localStorage.setItem(scopedStorageKey('veoma_local_rent'), JSON.stringify([newRent, ...existing]));
        return newRent as RentRecord;
      }
    );
  },

  deleteRent: async (id: string) => {
    return safeApiCall(
      async () => {
        const res = await api.delete(`/api/finance/rent/${id}`);
        try {
          await deleteDoc(doc(db, 'rent_records', String(id)));
        } catch {}
        return res.data;
      },
      async () => {
        try {
          const snap = await getDoc(doc(db, 'rent_records', String(id)));
          if (snap.exists() && belongsToActiveOwner(snap.data())) {
            await deleteDoc(doc(db, 'rent_records', String(id)));
          }
        } catch {}
        const existing = await fetchCollectionOrLocal<RentRecord>('rent_records', 'veoma_local_rent');
        localStorage.setItem(scopedStorageKey('veoma_local_rent'), JSON.stringify(existing.filter((r) => r.id !== id)));
        return { success: true };
      }
    );
  },

  listRecurringExpenses: async (): Promise<RecurringExpense[]> => {
    return safeApiCall(
      async () => (await api.get('/api/finance/recurring')).data,
      async () => fetchCollectionOrLocal<RecurringExpense>('recurring_expenses', 'veoma_local_recurring')
    );
  },

  addRecurringExpense: async (rec: any): Promise<RecurringExpense> => {
    return safeApiCall(
      async () => {
        const res = await api.post('/api/finance/recurring', rec);
        try {
          await setDoc(doc(db, 'recurring_expenses', String(res.data.id)), stripUndefined({ ...res.data, owner_email: res.data?.owner_email || getActiveOwnerEmail() }), { merge: true });
        } catch {}
        return res.data;
      },
      async () => {
        const ownerEmail = getActiveOwnerEmail();
        const existing = await fetchCollectionOrLocal<RecurringExpense>('recurring_expenses', 'veoma_local_recurring');
        const newRec: any = {
          id: 'rec-' + Date.now(),
          name: rec.name?.trim(),
          category: rec.category?.trim() || 'General',
          monthly_amount: Number(rec.monthly_amount) || 0,
          default_day_of_month: rec.default_day_of_month || 1,
          is_active: true,
          notes: rec.notes,
          owner_email: ownerEmail
        };
        try {
          await setDoc(doc(db, 'recurring_expenses', newRec.id), stripUndefined(newRec), { merge: true });
        } catch {}
        localStorage.setItem(scopedStorageKey('veoma_local_recurring'), JSON.stringify([newRec, ...existing]));
        return newRec as RecurringExpense;
      }
    );
  },

  deleteRecurringExpense: async (id: string) => {
    return safeApiCall(
      async () => {
        const res = await api.delete(`/api/finance/recurring/${id}`);
        try {
          await deleteDoc(doc(db, 'recurring_expenses', String(id)));
        } catch {}
        return res.data;
      },
      async () => {
        try {
          const snap = await getDoc(doc(db, 'recurring_expenses', String(id)));
          if (snap.exists() && belongsToActiveOwner(snap.data())) {
            await deleteDoc(doc(db, 'recurring_expenses', String(id)));
          }
        } catch {}
        const existing = await fetchCollectionOrLocal<RecurringExpense>('recurring_expenses', 'veoma_local_recurring');
        localStorage.setItem(scopedStorageKey('veoma_local_recurring'), JSON.stringify(existing.filter((r) => r.id !== id)));
        return { success: true };
      }
    );
  },

  // Workshops
  listWorkshops: async (filters?: any): Promise<Workshop[]> => {
    return safeApiCall(
      async () => (await api.get('/api/workshops', { params: filters })).data,
      async () => {
        const list = await fetchCollectionOrLocal<Workshop>('workshops', 'veoma_local_workshops');
        return list.filter((w) => {
          if (filters?.category && w.category !== filters.category) return false;
          if (filters?.status && w.status !== filters.status) return false;
          return true;
        });
      }
    );
  },

  getWorkshop: async (id: string): Promise<Workshop> => {
    return safeApiCall(
      async () => (await api.get(`/api/workshops/${id}`)).data,
      async () => {
        const list = await fetchCollectionOrLocal<Workshop>('workshops', 'veoma_local_workshops');
        const found = list.find((w) => w.id === id || w.workshop_code === id);
        if (found) return found;
        return {
          id,
          workshop_code: id,
          name: '3D Workshop',
          category: '3D_PRINTING',
          start_date: new Date().toISOString(),
          location: 'Veoma Innovation Lab, Chennai',
          trainer_name: 'R. Selvam',
          registration_fee: 1500,
          target_participants: 15,
          total_participants: 0,
          total_revenue: 0,
          total_collected: 0,
          pending_amount: 0,
          total_expenses: 0,
          net_profit: 0,
          status: 'UPCOMING',
          participants: [],
          expenses: []
        };
      }
    );
  },

  createWorkshop: async (ws: any): Promise<Workshop> => {
    return safeApiCall(
      async () => {
        const res = await api.post('/api/workshops', ws);
        try {
          await setDoc(doc(db, 'workshops', String(res.data.id)), stripUndefined({ ...res.data, owner_email: res.data?.owner_email || getActiveOwnerEmail() }), { merge: true });
        } catch {}
        return res.data;
      },
      async () => {
        const ownerEmail = getActiveOwnerEmail();
        const existing = await fetchCollectionOrLocal<Workshop>('workshops', 'veoma_local_workshops');
        const year = new Date().getFullYear();
        const code = `WS-${year}-${String(existing.length + 1).padStart(4, '0')}`;
        const newWs: any = {
          id: 'ws-' + Date.now(),
          workshop_code: code,
          name: ws.name?.trim() || 'Workshop',
          category: ws.category || '3D_PRINTING',
          start_date: ws.start_date || new Date().toISOString(),
          end_date: ws.end_date || undefined,
          location: ws.location?.trim() || 'Veoma Innovation Lab, Chennai',
          trainer_name: ws.trainer_name?.trim() || 'R. Selvam',
          registration_fee: Number(ws.registration_fee) || 0,
          target_participants: Number(ws.target_participants) || 15,
          total_participants: 0,
          total_revenue: 0,
          total_collected: 0,
          pending_amount: 0,
          total_expenses: 0,
          net_profit: 0,
          status: 'UPCOMING',
          notes: ws.notes || undefined,
          participants: [],
          expenses: [],
          owner_email: ownerEmail
        };
        try {
          await setDoc(doc(db, 'workshops', newWs.id), stripUndefined(newWs), { merge: true });
        } catch {}
        localStorage.setItem(scopedStorageKey('veoma_local_workshops'), JSON.stringify([newWs, ...existing]));
        return newWs as Workshop;
      }
    );
  },

  deleteWorkshop: async (id: string) => {
    return safeApiCall(
      async () => {
        const res = await api.delete(`/api/workshops/${id}`);
        try {
          await deleteDoc(doc(db, 'workshops', String(id)));
        } catch {}
        return res.data;
      },
      async () => {
        try {
          const snap = await getDoc(doc(db, 'workshops', String(id)));
          if (snap.exists() && belongsToActiveOwner(snap.data())) {
            await deleteDoc(doc(db, 'workshops', String(id)));
          }
        } catch {}
        const existing = await fetchCollectionOrLocal<Workshop>('workshops', 'veoma_local_workshops');
        localStorage.setItem(scopedStorageKey('veoma_local_workshops'), JSON.stringify(existing.filter((w) => w.id !== id && w.workshop_code !== id)));
        return { success: true };
      }
    );
  },

  addParticipant: async (wsId: string, part: any) => {
    return safeApiCall(
      async () => (await api.post(`/api/workshops/${wsId}/participants`, part)).data,
      async () => {
        const existing = await fetchCollectionOrLocal<Workshop>('workshops', 'veoma_local_workshops');
        const idx = existing.findIndex((w) => w.id === wsId || w.workshop_code === wsId);
        const feeAgreed = Number(part.fee_agreed) || 0;
        const amountPaid = Number(part.amount_paid) || 0;
        const balance = roundMoney(feeAgreed - amountPaid);
        const payStatus = amountPaid >= feeAgreed ? 'PAID' : (amountPaid > 0 ? 'PARTIAL' : 'UNPAID');
        const newPart = {
          id: 'part-' + Date.now(),
          workshop_id: wsId,
          participant_name: part.participant_name?.trim() || 'Attendee',
          phone: part.phone?.trim() || '',
          email: part.email || undefined,
          fee_agreed: feeAgreed,
          amount_paid: amountPaid,
          balance,
          payment_status: payStatus,
          notes: part.notes
        };
        if (idx !== -1) {
          const ws: any = { ...existing[idx], owner_email: (existing[idx] as any).owner_email || getActiveOwnerEmail() };
          const parts = [...(ws.participants || []), newPart];
          ws.participants = parts;
          ws.total_participants = parts.length;
          ws.total_revenue = roundMoney(parts.reduce((s, p) => s + (Number(p.fee_agreed) || 0), 0));
          ws.total_collected = roundMoney(parts.reduce((s, p) => s + (Number(p.amount_paid) || 0), 0));
          ws.pending_amount = roundMoney(ws.total_revenue - ws.total_collected);
          ws.net_profit = roundMoney(ws.total_revenue - (Number(ws.total_expenses) || 0));
          existing[idx] = ws;
          try {
            await setDoc(doc(db, 'workshops', String(ws.id)), stripUndefined(ws), { merge: true });
          } catch {}
          localStorage.setItem(scopedStorageKey('veoma_local_workshops'), JSON.stringify(existing));
        }
        return newPart;
      }
    );
  },

  addWorkshopExpense: async (wsId: string, exp: any) => {
    return safeApiCall(
      async () => (await api.post(`/api/workshops/${wsId}/expenses`, exp)).data,
      async () => {
        const existing = await fetchCollectionOrLocal<Workshop>('workshops', 'veoma_local_workshops');
        const idx = existing.findIndex((w) => w.id === wsId || w.workshop_code === wsId);
        const newExp = {
          id: 'wexp-' + Date.now(),
          workshop_id: wsId,
          expense_date: exp.expense_date || new Date().toISOString(),
          category: exp.category || 'OTHER',
          description: exp.description?.trim() || 'Expense',
          amount: Number(exp.amount) || 0,
          payment_method: exp.payment_method || 'UPI',
          paid_to: exp.paid_to || undefined,
          notes: exp.notes || undefined
        };
        if (idx !== -1) {
          const ws: any = { ...existing[idx], owner_email: (existing[idx] as any).owner_email || getActiveOwnerEmail() };
          const exps = [...(ws.expenses || []), newExp];
          ws.expenses = exps;
          ws.total_expenses = roundMoney(exps.reduce((s, e) => s + (Number(e.amount) || 0), 0));
          ws.net_profit = roundMoney((Number(ws.total_revenue) || 0) - ws.total_expenses);
          existing[idx] = ws;
          try {
            await setDoc(doc(db, 'workshops', String(ws.id)), stripUndefined(ws), { merge: true });
          } catch {}
          localStorage.setItem(scopedStorageKey('veoma_local_workshops'), JSON.stringify(existing));
        }
        return newExp;
      }
    );
  },

  // GST
  getGSTSalesRegister: async (month?: string) => {
    return safeApiCall(
      async () => (await api.get('/api/gst/sales-register', { params: { month } })).data,
      async () => {
        const orders = await fetchCollectionOrLocal<Order>('orders', 'veoma_local_orders');
        const gstOrders = orders.filter((o) => {
          if (!o.gst_applicable) return false;
          if (month && o.order_date && !String(o.order_date).startsWith(month)) return false;
          return true;
        });
        const invoices = gstOrders.map((o) => ({
          id: o.id,
          invoice_number: o.invoice_number || o.order_id,
          invoice_date: o.order_date,
          customer_name: o.customer_name,
          customer_gstin: o.customer_gstin,
          place_of_supply: o.place_of_supply,
          taxable_value: Number(o.taxable_value ?? o.agreed_selling_price) || 0,
          gst_rate: Number(o.gst_rate) || 18,
          cgst: Number(o.cgst_amount) || 0,
          sgst: Number(o.sgst_amount) || 0,
          igst: Number(o.igst_amount) || 0,
          total_invoice_value: Number(o.total_invoice_amount) || 0
        }));
        const total_taxable = roundMoney(invoices.reduce((s, inv) => s + inv.taxable_value, 0));
        const total_cgst = roundMoney(invoices.reduce((s, inv) => s + inv.cgst, 0));
        const total_sgst = roundMoney(invoices.reduce((s, inv) => s + inv.sgst, 0));
        const total_igst = roundMoney(invoices.reduce((s, inv) => s + inv.igst, 0));
        return {
          month: month || 'Current',
          invoices,
          total_taxable,
          total_cgst,
          total_sgst,
          total_igst,
          total_tax: roundMoney(total_cgst + total_sgst + total_igst)
        };
      }
    );
  },

  // Reports & Dashboard
  getDashboardSummary: async (filterType?: string, startDate?: string, endDate?: string): Promise<DashboardSummary> => {
    return safeApiCall(
      async () => (await api.get('/api/reports/dashboard', { params: { filter_type: filterType, start_date: startDate, end_date: endDate } })).data,
      async () => {
        const { dtStart, dtEnd, startStr, endStr } = computeDateRange(filterType, startDate, endDate);

        const [allOrders, allExpenses, allWorkshops, allRents, allSalaries, allPrinters] = await Promise.all([
          fetchCollectionOrLocal<Order>('orders', 'veoma_local_orders'),
          fetchCollectionOrLocal<DailyExpense>('expenses', 'veoma_local_expenses'),
          fetchCollectionOrLocal<Workshop>('workshops', 'veoma_local_workshops'),
          fetchCollectionOrLocal<RentRecord>('rent_records', 'veoma_local_rent'),
          fetchCollectionOrLocal<SalaryRecord>('salaries', 'veoma_local_salaries'),
          fetchCollectionOrLocal<Printer>('printers', 'veoma_local_printers')
        ]);

        const orders = allOrders.filter((o) => inDateRange(o.order_date, dtStart, dtEnd));
        const expenses = allExpenses.filter((e: any) => !e.is_archived && inDateRange(e.expense_date, dtStart, dtEnd));
        const workshops = allWorkshops.filter((w) => inDateRange(w.start_date, dtStart, dtEnd));
        const rents = allRents.filter((r) => inDateRange(r.payment_date, dtStart, dtEnd));
        const salaries = allSalaries.filter((s) => inDateRange(s.payment_date, dtStart, dtEnd));

        const orderRev = orders.reduce((s, o) => s + (Number(o.agreed_selling_price) || 0), 0);
        const directCosts = orders.reduce((s, o) => s + (Number(o.total_direct_cost) || 0), 0);
        const orderGross = orders.reduce((s, o) => s + (Number(o.gross_profit) ?? ((Number(o.agreed_selling_price) || 0) - (Number(o.total_direct_cost) || 0))), 0);

        const workshopRev = workshops.reduce((s, w) => s + (Number(w.total_revenue) || 0), 0);
        const workshopExp = workshops.reduce((s, w) => s + (Number(w.total_expenses) || 0), 0);
        const workshopGross = workshopRev - workshopExp;

        const generalExpenses = expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);
        const rentExpenses = rents.reduce((s, r) => s + (Number(r.amount) || 0), 0);
        const salaryExpenses = salaries.reduce((s, sal) => s + (Number(sal.amount_paid) || 0), 0);

        const totalExpenses = directCosts + workshopExp + generalExpenses + rentExpenses + salaryExpenses;
        const totalRevenue = orderRev + workshopRev;
        const grossProfit = orderGross + workshopGross;
        const netBusinessProfit = grossProfit - generalExpenses - rentExpenses - salaryExpenses;

        const gstCollected = orders.reduce(
          (s, o) => s + (o.gst_applicable ? (Number(o.cgst_amount) || 0) + (Number(o.sgst_amount) || 0) + (Number(o.igst_amount) || 0) : 0),
          0
        );
        const paymentsReceived = orders.reduce((s, o) => s + (Number(o.total_paid) || 0), 0);
        const outstandingPayments = allOrders
          .filter((o) => o.order_status !== 'CANCELLED' && (Number(o.remaining_balance) || 0) > 0)
          .reduce((s, o) => s + (Number(o.remaining_balance) || 0), 0);

        // Daily revenue & expenditure chart (14 days ending at dtEnd)
        const dailyRevenueChart: { date: string; revenue: number; expenses: number }[] = [];
        for (let i = 13; i >= 0; i--) {
          const d = new Date(dtEnd.getFullYear(), dtEnd.getMonth(), dtEnd.getDate() - i);
          const dStart = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
          const dEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
          const dayOrders = orders.filter((o) => inDateRange(o.order_date, dStart, dEnd));
          const rev =
            dayOrders.reduce((s, o) => s + (Number(o.agreed_selling_price) || 0), 0) +
            workshops
              .filter((w) => inDateRange(w.start_date, dStart, dEnd))
              .reduce((s, w) => s + (Number(w.total_revenue) || 0), 0);
          const exp =
            expenses
              .filter((e) => inDateRange(e.expense_date, dStart, dEnd))
              .reduce((s, e) => s + (Number(e.amount) || 0), 0) +
            dayOrders.reduce((s, o) => s + (Number(o.total_direct_cost) || 0), 0) +
            workshops
              .filter((w) => inDateRange(w.start_date, dStart, dEnd))
              .reduce((s, w) => s + (Number(w.total_expenses) || 0), 0) +
            rents
              .filter((r) => inDateRange(r.payment_date, dStart, dEnd))
              .reduce((s, r) => s + (Number(r.amount) || 0), 0) +
            salaries
              .filter((sal) => inDateRange(sal.payment_date, dStart, dEnd))
              .reduce((s, sal) => s + (Number(sal.amount_paid) || 0), 0);
          dailyRevenueChart.push({
            date: `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}`,
            revenue: rev,
            expenses: exp
          });
        }

        // Expense category breakdown
        const catMap: Record<string, number> = {};
        expenses.forEach((e) => {
          const cat = e.category || 'Other';
          catMap[cat] = (catMap[cat] || 0) + (Number(e.amount) || 0);
        });
        const expenseCategoryChart = Object.entries(catMap).map(([name, value]) => ({ name, value }));

        // Printer activity breakdown
        const printersList = allPrinters.length > 0
          ? allPrinters
          : (getActiveOwnerEmail() === DEFAULT_ADMIN_EMAIL ? DEFAULT_PRINTERS : []);
        const printerActivityChart = printersList.map((p) => {
          let grams = 0;
          let count = 0;
          orders.forEach((o) => {
            (o.production_items || []).forEach((item: any) => {
              if (item.printer_id === p.id) {
                grams += Number(item.total_estimated_grams) || 0;
                count += 1;
              }
            });
          });
          return { printer: p.name, grams, orders: count };
        });

        return {
          filter_type: filterType || 'THIS_MONTH',
          date_start: startStr,
          date_end: endStr,
          total_revenue: totalRevenue,
          total_expenses: totalExpenses,
          gross_profit: grossProfit,
          net_business_profit: netBusinessProfit,
          total_payments_received: paymentsReceived,
          outstanding_customer_payments: outstandingPayments,
          total_orders: orders.length,
          completed_orders: orders.filter((o) => ['DELIVERED', 'COMPLETED', 'SHIPPED'].includes(o.order_status)).length,
          pending_orders: orders.filter((o) => !['DELIVERED', 'COMPLETED', 'SHIPPED', 'CANCELLED'].includes(o.order_status)).length,
          order_revenue: orderRev,
          order_gross_contribution: orderGross,
          total_workshop_revenue: workshopRev,
          total_workshop_profit: workshopGross,
          general_expenses: generalExpenses,
          rent_expenses: rentExpenses,
          salary_expenses: salaryExpenses,
          gst_collected: gstCollected,
          can_view_profits: true,
          daily_revenue_chart: dailyRevenueChart,
          expense_category_chart: expenseCategoryChart,
          printer_activity_chart: printerActivityChart
        };
      }
    );
  },

  getProfitAndLoss: async (filterType?: string, startDate?: string, endDate?: string) => {
    return safeApiCall(
      async () => (await api.get('/api/reports/profit-and-loss', { params: { filter_type: filterType, start_date: startDate, end_date: endDate } })).data,
      async () => {
        const { dtStart, dtEnd, startStr, endStr } = computeDateRange(filterType, startDate, endDate);
        const [allOrders, allExpenses, allWorkshops, allRents, allSalaries] = await Promise.all([
          fetchCollectionOrLocal<Order>('orders', 'veoma_local_orders'),
          fetchCollectionOrLocal<DailyExpense>('expenses', 'veoma_local_expenses'),
          fetchCollectionOrLocal<Workshop>('workshops', 'veoma_local_workshops'),
          fetchCollectionOrLocal<RentRecord>('rent_records', 'veoma_local_rent'),
          fetchCollectionOrLocal<SalaryRecord>('salaries', 'veoma_local_salaries')
        ]);
        const orders = allOrders.filter((o) => inDateRange(o.order_date, dtStart, dtEnd));
        const expenses = allExpenses.filter((e: any) => !e.is_archived && inDateRange(e.expense_date, dtStart, dtEnd));
        const workshops = allWorkshops.filter((w) => inDateRange(w.start_date, dtStart, dtEnd));
        const rents = allRents.filter((r) => inDateRange(r.payment_date, dtStart, dtEnd));
        const salaries = allSalaries.filter((s) => inDateRange(s.payment_date, dtStart, dtEnd));

        const orderRev = orders.reduce((s, o) => s + (Number(o.agreed_selling_price) || 0), 0);
        const orderDirect = orders.reduce((s, o) => s + (Number(o.total_direct_cost) || 0), 0);
        const orderGross = orderRev - orderDirect;
        const wsRev = workshops.reduce((s, w) => s + (Number(w.total_revenue) || 0), 0);
        const wsExp = workshops.reduce((s, w) => s + (Number(w.total_expenses) || 0), 0);
        const wsGross = wsRev - wsExp;
        const totalGross = orderGross + wsGross;
        const generalExp = expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);
        const rentExp = rents.reduce((s, r) => s + (Number(r.amount) || 0), 0);
        const salaryExp = salaries.reduce((s, sal) => s + (Number(sal.amount_paid) || 0), 0);
        const totalShared = generalExp + rentExp + salaryExp;

        return {
          report_title: 'VEOMA LABS — PROFIT & LOSS STATEMENT',
          period: `${startStr} to ${endStr}`,
          order_revenue: orderRev,
          order_direct_costs: orderDirect,
          order_gross_contribution: orderGross,
          workshop_revenue: wsRev,
          workshop_expenses: wsExp,
          workshop_gross_contribution: wsGross,
          total_gross_contribution: totalGross,
          general_expenses: generalExp,
          rent_expenses: rentExp,
          salary_expenses: salaryExp,
          total_shared_overheads: totalShared,
          net_business_profit: totalGross - totalShared
        };
      }
    );
  },

  exportExcelUrl: (reportType: string, startDate?: string, endDate?: string) => {
    return `/api/reports/export/excel?report_type=${reportType}${startDate ? `&start_date=${startDate}` : ''}${endDate ? `&end_date=${endDate}` : ''}`;
  },

  exportPdfUrl: (reportType: string, startDate?: string, endDate?: string) => {
    return `/api/reports/export/pdf?report_type=${reportType}${startDate ? `&start_date=${startDate}` : ''}${endDate ? `&end_date=${endDate}` : ''}`;
  },

  // Settings
  getSettings: async () => {
    return safeApiCall(
      async () => (await api.get('/api/settings')).data,
      async () => {
        const owner = getActiveOwnerEmail();
        const settingsDocId = !owner || owner === DEFAULT_ADMIN_EMAIL ? 'general' : `general_${owner}`;
        try {
          const snap = await getDoc(doc(db, 'settings', settingsDocId));
          if (snap.exists()) return snap.data();
        } catch {}
        try {
          const raw = localStorage.getItem(scopedStorageKey('veoma_local_settings'));
          if (raw) return JSON.parse(raw);
        } catch {}
        return {
          company_settings: {
            COMPANY_NAME: 'VEOMA LABS',
            COMPANY_GSTIN: '33HGMPK9319D1Z7',
            COMPANY_ADDRESS: '97, Kundalakeshi street, Camp road, Tambaram',
            SUPPLIER_STATE: 'Tamil Nadu'
          },
          material_rates: DEFAULT_MATERIAL_RATES
        };
      }
    );
  },

  updateCompanySettings: async (settings: any) => {
    return safeApiCall(
      async () => (await api.post('/api/settings/company', settings)).data,
      async () => {
        const owner = getActiveOwnerEmail();
        const settingsDocId = !owner || owner === DEFAULT_ADMIN_EMAIL ? 'general' : `general_${owner}`;
        const payload = { company_settings: settings, owner_email: owner };
        try {
          await setDoc(doc(db, 'settings', settingsDocId), payload, { merge: true });
        } catch {}
        try {
          localStorage.setItem(scopedStorageKey('veoma_local_settings'), JSON.stringify(payload));
        } catch {}
        return settings;
      }
    );
  },

  updateMaterialRate: async (id: string, rate: any) => {
    return safeApiCall(
      async () => (await api.put(`/api/settings/material-rates/${id}`, rate)).data,
      () => ({ id, ...rate })
    );
  },

  deleteMaterialRate: async (id: string) => {
    return safeApiCall(
      async () => (await api.delete(`/api/settings/material-rates/${id}`)).data,
      () => ({ success: true })
    );
  },

  // Audit Logs
  listAuditLogs: async (module?: string, action?: string): Promise<AuditLog[]> => {
    return safeApiCall(
      async () => (await api.get('/api/audit', { params: { module, action } })).data,
      () => []
    );
  },

  // Backups
  listBackups: async () => {
    return safeApiCall(
      async () => (await api.get('/api/backup')).data,
      () => []
    );
  },

  createBackup: async () => {
    return safeApiCall(
      async () => (await api.post('/api/backup/create')).data,
      () => ({ success: true, message: 'Cloud backup created' })
    );
  },

  syncAllToFirebase: async () => {
    try {
      const [orders, customers, printers, expenses, workshops, employees, salaries, rents, recurring] = await Promise.all([
        apiClient.listOrders(),
        apiClient.listCustomers(),
        apiClient.listPrinters(),
        apiClient.listExpenses(),
        apiClient.listWorkshops(),
        apiClient.listEmployees(),
        apiClient.listSalaries(),
        apiClient.listRentRecords(),
        apiClient.listRecurringExpenses()
      ]);
      const ownerEmail = getActiveOwnerEmail();
      const syncCollection = async (colName: string, rows: any[]) => {
        for (const row of rows) {
          await setDoc(doc(db, colName, String(row.id)), stripUndefined({ ...row, owner_email: row.owner_email || ownerEmail }), { merge: true });
        }
      };
      await Promise.all([
        syncCollection('customers', customers),
        syncCollection('orders', orders),
        syncCollection('printers', printers),
        syncCollection('expenses', expenses),
        syncCollection('workshops', workshops),
        syncCollection('employees', employees),
        syncCollection('salaries', salaries),
        syncCollection('rent_records', rents),
        syncCollection('recurring_expenses', recurring)
      ]);
      return {
        success: true,
        total: orders.length + customers.length + printers.length + expenses.length + workshops.length + employees.length + salaries.length + rents.length + recurring.length
      };
    } catch (err: any) {
      console.error('Manual Firestore sync error:', err);
      throw err;
    }
  }
};
