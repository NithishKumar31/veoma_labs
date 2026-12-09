import React, { useState, useEffect } from 'react';
import { ShieldCheck, Plus, Check, X, Lock, Key, UserCheck, AlertCircle, Trash2, Eye, EyeOff, RefreshCw } from 'lucide-react';
import { apiClient } from '../services/api';
import { User } from '../types';
import { formatDate } from '../utils/formatters';

export const UserManagementView: React.FC = () => {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [editUser, setEditUser] = useState<User | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  // Form State
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<'SUPER_ADMIN' | 'SUB_ADMIN'>('SUB_ADMIN');
  const [password, setPassword] = useState('');
  const [permissions, setPermissions] = useState<Record<string, boolean>>({
    can_view_profits: false,
    can_view_salaries: false,
    can_view_gst: false,
    can_manage_inventory: true,
    can_manage_workshops: true,
    can_backup_database: false
  });

  const fetchUsers = async () => {
    setLoading(true);
    try {
      const data = await apiClient.listUsers();
      setUsers(data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
  }, []);

  const openCreateModal = () => {
    setUsername('');
    setEmail('');
    setFullName('');
    setPassword('');
    setRole('SUB_ADMIN');
    setFormError(null);
    setShowPassword(false);
    setCreateModalOpen(true);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanUsername = username.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanFullName = fullName.trim();

    if (!cleanUsername) {
      setFormError('Please enter a unique username.');
      return;
    }
    if (users.some((u) => u.username.toLowerCase() === cleanUsername.toLowerCase())) {
      setFormError(`Username "${cleanUsername}" is already registered. Please choose a different username (e.g. "${cleanFullName ? cleanFullName.toLowerCase().replace(/\s+/g, '') : 'subadmin1'}").`);
      return;
    }
    if (users.some((u) => u.email.toLowerCase() === cleanEmail)) {
      setFormError(`Email "${cleanEmail}" is already registered.`);
      return;
    }
    if (password.length < 6) {
      setFormError('Password must be at least 6 characters.');
      return;
    }

    setSubmitting(true);
    try {
      await apiClient.createUser({
        username: cleanUsername,
        email: cleanEmail,
        full_name: cleanFullName,
        role,
        password,
        permissions
      });
      setCreateModalOpen(false);
      setUsername('');
      setEmail('');
      setFullName('');
      setPassword('');
      fetchUsers();
    } catch (err: any) {
      const detail = err?.response?.data?.detail;
      const msg = Array.isArray(detail)
        ? detail.map((d: any) => d.msg).join(', ')
        : detail || err?.message || 'Failed to create user';
      setFormError(String(msg));
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdatePermissions = async (user: User, key: string, val: boolean) => {
    const updated = { ...(user.permissions || {}), [key]: val };
    try {
      await apiClient.updateUser(user.id, { permissions: updated });
      fetchUsers();
    } catch (err) {
      console.error(err);
    }
  };

  const handleToggleActive = async (user: User) => {
    try {
      await apiClient.updateUser(user.id, { is_active: !user.is_active });
      fetchUsers();
    } catch (err) {
      console.error(err);
    }
  };

  const handleDeleteUser = async (u: User) => {
    if (u.username === 'admin') {
      alert('The primary Super Admin account cannot be deleted.');
      return;
    }
    try {
      await apiClient.deleteUser(u.id);
      setUsers((prev) => prev.filter((usr) => usr.id !== u.id));
      fetchUsers();
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to delete user');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between">
        <div>
          <h3 className="text-sm font-bold text-slate-800">User Administration & Granular Permissions</h3>
          <p className="text-xs text-slate-400">
            Control module access, financial report visibility, and operations authorization for Sub Admins
          </p>
        </div>

        <div className="flex items-center space-x-2">
          <button
            type="button"
            onClick={fetchUsers}
            disabled={loading}
            title="Refresh Users"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 border border-slate-200 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin text-blue-600' : ''} />
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold flex items-center space-x-1.5 shadow-xs cursor-pointer"
          >
            <Plus size={15} />
            <span>Add User Account</span>
          </button>
        </div>
      </div>

      {/* Users Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-semibold">
              <tr>
                <th className="px-4 py-3">Username & Name</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">P&L Profit Visibility</th>
                <th className="px-4 py-3">Salaries Access</th>
                <th className="px-4 py-3">GST Register</th>
                <th className="px-4 py-3">Inventory Adjust</th>
                <th className="px-4 py-3">Workshops Manage</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {users.map((u) => {
                const isSuper = u.role === 'SUPER_ADMIN';
                const p = u.permissions || {};

                return (
                  <tr key={u.id} className="hover:bg-slate-50 transition">
                    <td className="px-4 py-3">
                      <div className="font-bold text-slate-900">{u.username}</div>
                      <div className="text-[10px] text-slate-400">{u.full_name}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{u.email}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          isSuper ? 'bg-cyan-50 text-cyan-700 border border-cyan-200' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {isSuper ? 'Super Admin' : 'Sub Admin'}
                      </span>
                    </td>

                    {/* Permission Toggles */}
                    <td className="px-4 py-3">
                      {isSuper ? (
                        <span className="text-emerald-600 font-bold">✓ Full</span>
                      ) : (
                        <input
                          type="checkbox"
                          checked={p.can_view_profits || false}
                          onChange={(e) => handleUpdatePermissions(u, 'can_view_profits', e.target.checked)}
                          className="rounded text-blue-600 cursor-pointer"
                        />
                      )}
                    </td>

                    <td className="px-4 py-3">
                      {isSuper ? (
                        <span className="text-emerald-600 font-bold">✓ Full</span>
                      ) : (
                        <input
                          type="checkbox"
                          checked={p.can_view_salaries || false}
                          onChange={(e) => handleUpdatePermissions(u, 'can_view_salaries', e.target.checked)}
                          className="rounded text-blue-600 cursor-pointer"
                        />
                      )}
                    </td>

                    <td className="px-4 py-3">
                      {isSuper ? (
                        <span className="text-emerald-600 font-bold">✓ Full</span>
                      ) : (
                        <input
                          type="checkbox"
                          checked={p.can_view_gst || false}
                          onChange={(e) => handleUpdatePermissions(u, 'can_view_gst', e.target.checked)}
                          className="rounded text-blue-600 cursor-pointer"
                        />
                      )}
                    </td>

                    <td className="px-4 py-3">
                      {isSuper ? (
                        <span className="text-emerald-600 font-bold">✓ Full</span>
                      ) : (
                        <input
                          type="checkbox"
                          checked={p.can_manage_inventory || false}
                          onChange={(e) => handleUpdatePermissions(u, 'can_manage_inventory', e.target.checked)}
                          className="rounded text-blue-600 cursor-pointer"
                        />
                      )}
                    </td>

                    <td className="px-4 py-3">
                      {isSuper ? (
                        <span className="text-emerald-600 font-bold">✓ Full</span>
                      ) : (
                        <input
                          type="checkbox"
                          checked={p.can_manage_workshops || false}
                          onChange={(e) => handleUpdatePermissions(u, 'can_manage_workshops', e.target.checked)}
                          className="rounded text-blue-600 cursor-pointer"
                        />
                      )}
                    </td>

                    <td className="px-4 py-3">
                      <button
                        onClick={() => handleToggleActive(u)}
                        disabled={u.username === 'admin'}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase transition ${
                          u.is_active
                            ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                        }`}
                      >
                        {u.is_active ? 'Active' : 'Disabled'}
                      </button>
                    </td>

                    <td className="px-4 py-3 text-right">
                      {u.username !== 'admin' && (
                        <button
                          onClick={() => handleDeleteUser(u)}
                          className="p-1.5 rounded text-rose-500 hover:text-rose-700 hover:bg-rose-50 transition cursor-pointer"
                          title="Delete User"
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add User Modal */}
      {createModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="text-sm font-bold">Create New User Account</h3>
              <button onClick={() => setCreateModalOpen(false)} className="text-slate-400 hover:text-white">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateUser} autoComplete="off" className="p-5 space-y-3 text-xs">
              {formError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg flex items-start space-x-2">
                  <AlertCircle size={15} className="shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Username *</label>
                <input
                  type="text"
                  name="new-user-handle"
                  autoComplete="off"
                  required
                  placeholder="e.g. nithish or subadmin1"
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  className="w-full p-2 border border-slate-300 rounded-lg"
                />
                {username.trim() && users.some((u) => u.username.toLowerCase() === username.trim().toLowerCase()) && (
                  <p className="text-[11px] text-rose-600 mt-1 font-medium">
                    "{username.trim()}" is already taken — please choose a unique username.
                  </p>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Full Name *</label>
                <input
                  type="text"
                  name="new-user-fullname"
                  autoComplete="off"
                  required
                  placeholder="e.g. Vignesh R"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Email Address * <span className="text-[10px] font-normal text-blue-600">(Used for login)</span>
                </label>
                <input
                  type="email"
                  name="new-user-email"
                  autoComplete="off"
                  required
                  placeholder="e.g. vignesh@veomalabs.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">User Role</label>
                  <select
                    value={role}
                    onChange={(e: any) => setRole(e.target.value)}
                    className="w-full p-2 border border-slate-300 rounded-lg font-medium"
                  >
                    <option value="SUB_ADMIN">Sub Admin</option>
                    <option value="SUPER_ADMIN">Super Admin</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Password *</label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      name="new-user-secret"
                      autoComplete="new-password"
                      required
                      minLength={6}
                      placeholder="Min 6 characters"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full p-2 pr-8 border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      title={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </div>
              </div>

              {role === 'SUB_ADMIN' && (
                <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-2">
                  <span className="font-bold text-slate-700 uppercase tracking-wide text-[10px] block">
                    Initial Sub Admin Permissions
                  </span>
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <label className="flex items-center space-x-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={permissions.can_view_profits}
                        onChange={(e) => setPermissions({ ...permissions, can_view_profits: e.target.checked })}
                      />
                      <span>View Profit Reports</span>
                    </label>
                    <label className="flex items-center space-x-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={permissions.can_view_salaries}
                        onChange={(e) => setPermissions({ ...permissions, can_view_salaries: e.target.checked })}
                      />
                      <span>View Salaries</span>
                    </label>
                    <label className="flex items-center space-x-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={permissions.can_view_gst}
                        onChange={(e) => setPermissions({ ...permissions, can_view_gst: e.target.checked })}
                      />
                      <span>View GST Register</span>
                    </label>
                    <label className="flex items-center space-x-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={permissions.can_manage_inventory}
                        onChange={(e) => setPermissions({ ...permissions, can_manage_inventory: e.target.checked })}
                      />
                      <span>Manage Inventory</span>
                    </label>
                    <label className="flex items-center space-x-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={permissions.can_manage_workshops}
                        onChange={(e) => setPermissions({ ...permissions, can_manage_workshops: e.target.checked })}
                      />
                      <span>Manage Workshops</span>
                    </label>
                  </div>
                </div>
              )}

              <div className="pt-2 flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 text-slate-700 rounded-lg font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg font-semibold shadow-sm cursor-pointer"
                >
                  {submitting ? 'Saving...' : 'Save User Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
