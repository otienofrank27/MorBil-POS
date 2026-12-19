import React, { useCallback, useEffect, useState } from 'react';
import { Plus, ShieldCheck, Trash2 } from 'lucide-react';
import type {
  PermissionDefinition,
  PermissionKey,
  RoleRecord,
  UserBusinessMembership,
} from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';

interface RolesPermissionsViewProps {
  activeBusiness: UserBusinessMembership;
}

export const RolesPermissionsView: React.FC<RolesPermissionsViewProps> = ({
  activeBusiness,
}) => {
  const canManageRoles = activeBusiness.permissions.includes('manage_employees');
  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [permissions, setPermissions] = useState<PermissionDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [roleName, setRoleName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [selectedPerms, setSelectedPerms] = useState<PermissionKey[]>(['view_records']);
  const [deleteTarget, setDeleteTarget] = useState<RoleRecord | null>(null);

  const loadRoles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getRoles(activeBusiness.businessId);
      setRoles(res.roles);
      setPermissions(res.availablePermissions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load roles.');
    } finally {
      setLoading(false);
    }
  }, [activeBusiness.businessId]);

  useEffect(() => {
    void loadRoles();
  }, [loadRoles]);

  const togglePerm = (key: PermissionKey) => {
    setSelectedPerms((prev) =>
      prev.includes(key) ? prev.filter((p) => p !== key) : [...prev, key]
    );
  };

  const handleCreateCustomRole = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.createCustomRole(activeBusiness.businessId, {
        name: roleName,
        description: roleDesc,
        permissions: selectedPerms,
      });
      setRoles((prev) => [...prev, res.role]);
      setRoleName('');
      setRoleDesc('');
      setSelectedPerms(['view_records']);
      setNotice(`Custom role "${res.role.name}" created.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create custom role.');
    }
  };

  const handleDeleteRole = async () => {
    if (!deleteTarget) return;
    setError(null);
    setNotice(null);
    try {
      await apiClient.deleteCustomRole(activeBusiness.businessId, deleteTarget.id);
      setRoles((prev) => prev.filter((r) => r.id !== deleteTarget.id));
      setNotice(`Deleted custom role "${deleteTarget.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete custom role.');
    } finally {
      setDeleteTarget(null);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-3 border-b border-slate-200 pb-5 sm:flex-row sm:items-center dark:border-slate-800">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50">
            Roles & Permissions
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            View built-in roles and create custom roles for {activeBusiness.businessName}.
          </p>
        </div>
        {notice && (
          <div
            role="status"
            className="shrink-0 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300"
          >
            {notice}
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {canManageRoles && (
        <form
          onSubmit={handleCreateCustomRole}
          className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-center gap-2 border-b border-slate-200 pb-4 dark:border-slate-800">
            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Create Custom Role
            </h3>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="custom-role-name"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Role Name
              </label>
              <input
                id="custom-role-name"
                type="text"
                required
                value={roleName}
                onChange={(e) => setRoleName(e.target.value)}
                placeholder="Role name"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="custom-role-desc"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Description
              </label>
              <input
                id="custom-role-desc"
                type="text"
                value={roleDesc}
                onChange={(e) => setRoleDesc(e.target.value)}
                placeholder="Role responsibilities"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="mt-5">
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Assigned Permissions
            </div>
            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {permissions.map((perm) => (
                <label
                  key={perm.key}
                  className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800/40"
                >
                  <input
                    type="checkbox"
                    checked={selectedPerms.includes(perm.key)}
                    onChange={() => togglePerm(perm.key)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                  />
                  <span>
                    <span className="block font-medium text-slate-900 dark:text-slate-100">
                      {perm.label}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">{perm.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="mt-5 flex justify-end">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Create Custom Role</span>
            </button>
          </div>
        </form>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
          Active Role Directory
        </h3>

        {loading ? (
          <p className="mt-4 text-xs text-slate-500">Loading roles...</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-2.5 pr-4 font-medium">Role</th>
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  <th className="px-4 py-2.5 font-medium">Granted Permissions</th>
                  <th className="py-2.5 pl-4 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {roles.map((role) => (
                  <tr key={role.id} className="text-slate-700 dark:text-slate-300">
                    <td className="py-3 pr-4 align-top">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {role.name}
                      </div>
                      <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                        {role.description || 'Custom business role'}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top whitespace-nowrap">
                      {role.isSystem ? 'System' : 'Custom'}
                    </td>
                    <td className="px-4 py-3 align-top text-slate-600 dark:text-slate-400">
                      {role.permissions.join(' · ')}
                    </td>
                    <td className="py-3 pl-4 text-right align-top whitespace-nowrap">
                      {!role.isSystem && canManageRoles ? (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(role)}
                          aria-label={`Delete role ${role.name}`}
                          className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-600">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete custom role?"
        description={`Remove "${deleteTarget?.name ?? ''}" from ${activeBusiness.businessName}. Roles currently assigned to employees cannot be deleted.`}
        confirmLabel="Delete Role"
        destructive
        onConfirm={() => void handleDeleteRole()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
