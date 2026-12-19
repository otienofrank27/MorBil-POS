import React, { useCallback, useEffect, useState } from 'react';
import {
  Clock,
  KeyRound,
  MonitorCheck,
  Plus,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  AuditLogRecord,
  BusinessMemberRecord,
  CashRegisterRecord,
  EmployeeAttendanceRecord,
  RoleRecord,
  UserBusinessMembership,
} from '../../types/pos';
import { apiClient } from '../../services/apiClient';
import { CreateStoreAccountForm } from '../business/CreateStoreAccountForm';
import { TerminalPairingCard } from './TerminalPairingCard';

interface EmployeesAccessViewProps {
  activeBusiness: UserBusinessMembership;
  currentUserId: string;
}

type StaffTab = 'directory' | 'attendance' | 'registers' | 'create_account';

export const EmployeesAccessView: React.FC<EmployeesAccessViewProps> = ({
  activeBusiness,
  currentUserId,
}) => {
  const canManageStaff = activeBusiness.permissions.includes('manage_employees');
  const isOwnerOrAdmin = ['business_owner', 'business_administrator'].includes(activeBusiness.roleSlug);
  const canViewAudit = activeBusiness.permissions.includes('view_reports');

  const [tab, setTab] = useState<StaffTab>('directory');
  const [members, setMembers] = useState<BusinessMemberRecord[]>([]);
  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [attendance, setAttendance] = useState<EmployeeAttendanceRecord[]>([]);
  const [registers, setRegisters] = useState<CashRegisterRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [roleId, setRoleId] = useState('role_cashier');
  const [staffStatus, setStaffStatus] = useState<'active' | 'suspended'>('active');
  const [branchId, setBranchId] = useState(activeBusiness.branches[0]?.id ?? '');

  const [resetTarget, setResetTarget] = useState<BusinessMemberRecord | null>(null);
  const [newStaffPassword, setNewStaffPassword] = useState('');
  const [editTarget, setEditTarget] = useState<BusinessMemberRecord | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [pinResetTarget, setPinResetTarget] = useState<BusinessMemberRecord | null>(null);
  const [newStaffPin, setNewStaffPin] = useState('');
  const [resettingPwd, setResettingPwd] = useState(false);

  const [attBranchId, setAttBranchId] = useState(
    activeBusiness.branchId ?? activeBusiness.branches[0]?.id ?? ''
  );
  const [attMemberId, setAttMemberId] = useState('');
  const [attNotes, setAttNotes] = useState('');

  const [regBranchId, setRegBranchId] = useState(
    activeBusiness.branchId ?? activeBusiness.branches[0]?.id ?? ''
  );
  const [regName, setRegName] = useState('');
  const [regCode, setRegCode] = useState('');
  const [regUserId, setRegUserId] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [membersRes, rolesRes, logsRes, attRes, regRes] = await Promise.all([
        apiClient.getMembers(activeBusiness.businessId),
        apiClient.getRoles(activeBusiness.businessId),
        canViewAudit
          ? apiClient.getAuditLogs(activeBusiness.businessId)
          : Promise.resolve({ logs: [] }),
        apiClient.getAttendance(activeBusiness.businessId).catch(() => ({ records: [] })),
        apiClient.getCashRegisters(activeBusiness.businessId).catch(() => ({ registers: [] })),
      ]);
      setMembers(membersRes.members);
      setRoles(rolesRes.roles);
      setLogs(logsRes.logs);
      setAttendance(attRes.records);
      setRegisters(regRes.registers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load staff and audit data.');
    } finally {
      setLoading(false);
    }
  }, [activeBusiness.businessId, canViewAudit]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleAddMember = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiClient.addMember(activeBusiness.businessId, {
        fullName,
        email,
        username: username || email,
        password,
        pin,
        roleId,
        branchId: branchId || null,
        status: staffStatus,
      });
      setFullName('');
      setEmail('');
      setUsername('');
      setPassword('');
      setPin('');
      setStaffStatus('active');
      setNotice('Staff member added to business.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add staff member.');
    }
  };

  const handleUpdateMember = async (
    member: BusinessMemberRecord,
    patch: { roleId?: string; branchId?: string | null; status?: 'active' | 'suspended' }
  ) => {
    setError(null);
    setNotice(null);
    try {
      await apiClient.updateMember(activeBusiness.businessId, member.memberId, patch);
      setNotice(`Updated access for ${member.fullName}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update staff member.');
    }
  };

  const handleResetPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!resetTarget) return;
    setResettingPwd(true);
    setError(null);
    setNotice(null);
    try {
      await apiClient.resetMemberPassword(
        activeBusiness.businessId,
        resetTarget.memberId,
        newStaffPassword
      );
      setNotice(
        `Password reset for ${resetTarget.fullName} and existing sessions revoked.`
      );
      setResetTarget(null);
      setNewStaffPassword('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset staff password.');
    } finally {
      setResettingPwd(false);
    }
  };

  const handleResetPin = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!pinResetTarget) return;
    setError(null);
    setNotice(null);
    try {
      await apiClient.updateMember(activeBusiness.businessId, pinResetTarget.memberId, {
        pin: newStaffPin,
      });
      setNotice(`PIN reset for ${pinResetTarget.fullName}.`);
      setPinResetTarget(null);
      setNewStaffPin('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset staff PIN.');
    }
  };

  const handleSaveAccountEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editTarget) return;
    setError(null);
    setNotice(null);
    try {
      await apiClient.updateMember(activeBusiness.businessId, editTarget.memberId, {
        fullName: editFullName,
        email: editEmail,
        username: editUsername,
      });
      setNotice(`Account details updated for ${editFullName}.`);
      setEditTarget(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to edit staff account.');
    }
  };

  const handleClockIn = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!attBranchId) return;
    setError(null);
    setNotice(null);
    try {
      await apiClient.clockInEmployee(activeBusiness.businessId, {
        branchId: attBranchId,
        memberId: attMemberId || undefined,
        notes: attNotes.trim() || undefined,
      });
      setAttNotes('');
      setNotice('Employee clocked in.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to clock in.');
    }
  };

  const handleClockOut = async (attendanceId: string) => {
    setError(null);
    setNotice(null);
    try {
      await apiClient.clockOutEmployee(activeBusiness.businessId, attendanceId);
      setNotice('Employee clocked out.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to clock out.');
    }
  };

  const handleCreateRegister = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!regBranchId || regName.trim().length < 2) return;
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.createCashRegister(activeBusiness.businessId, {
        branchId: regBranchId,
        registerName: regName.trim(),
        registerCode: regCode.trim() || undefined,
        assignedUserId: regUserId || null,
      });
      setRegName('');
      setRegCode('');
      setRegUserId('');
      setNotice(`Cash register ${res.registerCode} created.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create cash register.');
    }
  };

  const activeMembers = members.filter((m) => m.status === 'active');

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 border-b border-slate-200 pb-5 sm:flex-row sm:items-center dark:border-slate-800">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-50">
            Team Members, Attendance &amp; Registers
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Manage employee accounts, branch assignments, password resets, shift attendance, cash register terminals, and security audit logs for{' '}
            {activeBusiness.businessName}.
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

      {canManageStaff && (
        <TerminalPairingCard
          businessId={activeBusiness.businessId}
          branches={activeBusiness.branches.map((branch) => ({
            id: branch.id,
            branchName: branch.branchName,
          }))}
        />
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 dark:border-slate-800">
        {[
          { id: 'directory', label: `Staff Directory & Access (${members.length})`, icon: UserCheck },
          { id: 'attendance', label: `Shift Attendance (${attendance.filter((a) => a.status === 'clocked_in').length} on duty)`, icon: Clock },
          { id: 'registers', label: `Cash Registers (${registers.length})`, icon: MonitorCheck },
          ...(isOwnerOrAdmin
            ? [{ id: 'create_account', label: 'Create Store Account', icon: UserPlus }]
            : []),
        ].map((item) => {
          const Icon = item.icon;
          const isActive = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as StaffTab)}
              className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                isActive
                  ? 'border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-300'
                  : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'create_account' && isOwnerOrAdmin && <CreateStoreAccountForm />}

      {tab === 'directory' && (
        <div className="space-y-6">
          {canManageStaff && (
            <form
              onSubmit={handleAddMember}
              className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-center gap-2 border-b border-slate-200 pb-4 dark:border-slate-800">
                <UserPlus className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Register Staff Member
                </h3>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6">
                <div>
                  <label
                    htmlFor="staff-name"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Full Name
                  </label>
                  <input
                    id="staff-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Full name"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="staff-username"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Username (optional)
                  </label>
                  <input
                    id="staff-username"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="cashier01"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="staff-email"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Email
                  </label>
                  <input
                    id="staff-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="cashier@company.com"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="staff-password"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Initial Password
                  </label>
                  <input
                    id="staff-password"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min 8 chars + number"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="staff-role"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Role
                  </label>
                  <select
                    id="staff-role"
                    value={roleId}
                    onChange={(e) => setRoleId(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {roles.filter((r) => ['business_administrator', 'cashier'].includes(r.slug)).map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="staff-pin"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Unique 4-Digit PIN
                  </label>
                  <input
                    id="staff-pin"
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    pattern="[0-9]{4}"
                    required
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="••••"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tracking-[0.4em] text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="staff-status"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Account Status
                  </label>
                  <select
                    id="staff-status"
                    value={staffStatus}
                    onChange={(e) => setStaffStatus(e.target.value as 'active' | 'suspended')}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="active">Active</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="staff-branch"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Branch
                  </label>
                  <select
                    id="staff-branch"
                    value={branchId}
                    onChange={(e) => setBranchId(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {activeBusiness.branches.map((br) => (
                      <option key={br.id} value={br.id}>
                        {br.branchName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="mt-5 flex justify-end">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                >
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add Staff Member</span>
                </button>
              </div>
            </form>
          )}

          <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Business Staff Directory
            </h3>

            {loading ? (
              <p className="mt-4 text-xs text-slate-500">Loading staff...</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                      <th className="py-2.5 pr-4 font-medium">Employee</th>
                      <th className="px-4 py-2.5 font-medium">Branch</th>
                      <th className="px-4 py-2.5 font-medium">Role</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="py-2.5 pl-4 text-right font-medium">Access Control</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {members.map((member) => {
                      const isSelf = member.userId === currentUserId;
                      return (
                        <tr key={member.memberId} className="h-12 text-slate-700 dark:text-slate-300">
                          <td className="py-2.5 pr-4">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {member.fullName}
                            </div>
                            <div className="text-slate-500 dark:text-slate-400">{member.email}</div>
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            {canManageStaff ? (
                              <select
                                aria-label={`Branch for ${member.fullName}`}
                                value={member.branchId ?? ''}
                                onChange={(e) =>
                                  void handleUpdateMember(member, {
                                    branchId: e.target.value || null,
                                  })
                                }
                                className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                              >
                                <option value="">All / Unassigned</option>
                                {activeBusiness.branches.map((br) => (
                                  <option key={br.id} value={br.id}>
                                    {br.branchName}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              member.branchName
                            )}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            {canManageStaff && !isSelf ? (
                              <select
                                aria-label={`Role for ${member.fullName}`}
                                value={member.roleId}
                                onChange={(e) =>
                                  void handleUpdateMember(member, { roleId: e.target.value })
                                }
                                className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                              >
                                {roles.filter((r) => ['business_administrator', 'cashier'].includes(r.slug)).map((r) => (
                                  <option key={r.id} value={r.id}>
                                    {r.name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              member.roleName
                            )}
                          </td>
                          <td className="px-4 py-2.5 capitalize whitespace-nowrap">
                            <span
                              className={
                                member.status === 'active'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-red-600 dark:text-red-400'
                              }
                            >
                              {member.status}
                            </span>
                          </td>
                          <td className="py-2.5 pl-4 text-right whitespace-nowrap">
                            {canManageStaff && !isSelf ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditTarget(member);
                                    setEditFullName(member.fullName);
                                    setEditEmail(member.email);
                                    setEditUsername(member.username ?? member.email);
                                  }}
                                  className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResetTarget(member);
                                    setNewStaffPassword('');
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                                >
                                  <KeyRound className="h-3 w-3" aria-hidden="true" />
                                  <span>Reset Password</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPinResetTarget(member);
                                    setNewStaffPin('');
                                  }}
                                  className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                                >
                                  Reset PIN
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleUpdateMember(member, {
                                      status: member.status === 'active' ? 'suspended' : 'active',
                                    })
                                  }
                                  className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                                >
                                  {member.status === 'active' ? 'Suspend' : 'Activate'}
                                </button>
                              </div>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-600">
                                {isSelf ? 'Current user' : '—'}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'attendance' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form
            onSubmit={handleClockIn}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Clock In Employee Shift
            </h3>
            <div>
              <label htmlFor="att-branch" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Branch
              </label>
              <select
                id="att-branch"
                value={attBranchId}
                onChange={(e) => setAttBranchId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {activeBusiness.branches.map((br) => (
                  <option key={br.id} value={br.id}>
                    {br.branchName}
                  </option>
                ))}
              </select>
            </div>

            {canManageStaff && (
              <div>
                <label htmlFor="att-member" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Staff Member (Defaults to you)
                </label>
                <select
                  id="att-member"
                  value={attMemberId}
                  onChange={(e) => setAttMemberId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="">Myself</option>
                  {activeMembers.map((m) => (
                    <option key={m.memberId} value={m.memberId}>
                      {m.fullName} ({m.roleName})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <input
              type="text"
              aria-label="Shift note"
              value={attNotes}
              onChange={(e) => setAttNotes(e.target.value)}
              placeholder="Optional shift note"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <button
              type="submit"
              className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              Clock In Now
            </button>
          </form>

          <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-8 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Attendance Log ({attendance.length})
            </h3>
            {attendance.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">
                No clock-in records logged yet.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                      <th className="py-2 pr-3 font-medium">Employee</th>
                      <th className="px-3 py-2 font-medium">Branch</th>
                      <th className="px-3 py-2 font-medium">Clock In</th>
                      <th className="px-3 py-2 font-medium">Clock Out</th>
                      <th className="py-2 pl-3 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {attendance.map((rec) => (
                      <tr key={rec.id}>
                        <td className="py-2.5 pr-3 font-medium">{rec.employeeName}</td>
                        <td className="px-3 py-2.5">{rec.branchName}</td>
                        <td className="px-3 py-2.5 font-mono text-[11px]">
                          {new Date(rec.clockInAt).toLocaleString()}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px]">
                          {rec.clockOutAt ? new Date(rec.clockOutAt).toLocaleString() : 'Active Shift'}
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          {rec.status === 'clocked_in' &&
                            (rec.userId === currentUserId || canManageStaff) && (
                              <button
                                type="button"
                                onClick={() => void handleClockOut(rec.id)}
                                className="rounded bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 dark:bg-emerald-600"
                              >
                                Clock Out
                              </button>
                            )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'registers' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {canManageStaff && (
            <form
              onSubmit={handleCreateRegister}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4 dark:border-slate-800 dark:bg-slate-900"
            >
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Create Cash Register Terminal
              </h3>
              <select
                aria-label="Register branch"
                value={regBranchId}
                onChange={(e) => setRegBranchId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {activeBusiness.branches.map((br) => (
                  <option key={br.id} value={br.id}>
                    {br.branchName}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                aria-label="Register name"
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                placeholder="Till #1 / Main Counter *"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <input
                type="text"
                aria-label="Register code"
                value={regCode}
                onChange={(e) => setRegCode(e.target.value)}
                placeholder="Code (auto if blank)"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <select
                aria-label="Assigned cashier"
                value={regUserId}
                onChange={(e) => setRegUserId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="">Unassigned Cashier</option>
                {activeMembers.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.fullName} ({m.roleName})
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Cash Register</span>
              </button>
            </form>
          )}

          <section
            className={`rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 ${
              canManageStaff ? 'lg:col-span-8' : 'lg:col-span-12'
            }`}
          >
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Assigned POS Cash Registers ({registers.length})
            </h3>
            {registers.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">
                No named cash registers created yet.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                      <th className="py-2 pr-3 font-medium">Code</th>
                      <th className="px-3 py-2 font-medium">Register</th>
                      <th className="px-3 py-2 font-medium">Branch</th>
                      <th className="px-3 py-2 font-medium">Assigned Cashier</th>
                      <th className="py-2 pl-3 text-right font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {registers.map((reg) => (
                      <tr key={reg.id}>
                        <td className="py-2.5 pr-3 font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                          {reg.registerCode}
                        </td>
                        <td className="px-3 py-2.5 font-medium">{reg.registerName}</td>
                        <td className="px-3 py-2.5">{reg.branchName}</td>
                        <td className="px-3 py-2.5">
                          {canManageStaff ? (
                            <select
                              aria-label={`Assign cashier for ${reg.registerName}`}
                              value={reg.assignedUserId ?? ''}
                              onChange={(e) =>
                                void apiClient
                                  .updateCashRegister(activeBusiness.businessId, reg.id, {
                                    assignedUserId: e.target.value || null,
                                  })
                                  .then(loadData)
                                  .catch((err) =>
                                    setError(
                                      err instanceof Error
                                        ? err.message
                                        : 'Unable to update cash register assignment.'
                                    )
                                  )
                              }
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950"
                            >
                              <option value="">Unassigned</option>
                              {activeMembers.map((m) => (
                                <option key={m.userId} value={m.userId}>
                                  {m.fullName}
                                </option>
                              ))}
                            </select>
                          ) : (
                            reg.assignedUserName
                          )}
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          {canManageStaff ? (
                            <button
                              type="button"
                              onClick={() =>
                                void apiClient
                                  .updateCashRegister(activeBusiness.businessId, reg.id, {
                                    isActive: !reg.isActive,
                                  })
                                  .then(loadData)
                                  .catch((err) =>
                                    setError(
                                      err instanceof Error
                                        ? err.message
                                        : 'Unable to update cash register status.'
                                    )
                                  )
                              }
                              className="rounded border border-slate-200 px-2.5 py-1 text-[11px] dark:border-slate-700"
                            >
                              {reg.isActive ? 'Active' : 'Inactive'}
                            </button>
                          ) : reg.isActive ? (
                            'Active'
                          ) : (
                            'Inactive'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {canViewAudit && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Business Security & Activity Audit Log
          </h3>
          {logs.length === 0 ? (
            <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
              No activity entries recorded yet.
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="py-2.5 pr-4 font-medium">Action</th>
                    <th className="px-4 py-2.5 font-medium">Actor</th>
                    <th className="px-4 py-2.5 font-medium">Entity</th>
                    <th className="py-2.5 pl-4 text-right font-medium">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {logs.map((log) => (
                    <tr key={log.id} className="h-10 text-slate-700 dark:text-slate-300">
                      <td className="py-2.5 pr-4 font-mono font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{log.actorEmail}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{log.entityType}</td>
                      <td className="py-2.5 pl-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {editTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-staff-title"
        >
          <form
            onSubmit={handleSaveAccountEdit}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 id="edit-staff-title" className="font-display text-base font-semibold">
                Edit Staff Account
              </h3>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                aria-label="Close staff account editor"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <label className="block text-xs font-medium">
                Full Name
                <input
                  type="text"
                  required
                  minLength={2}
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="block text-xs font-medium">
                Email
                <input
                  type="email"
                  required
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="block text-xs font-medium">
                Username
                <input
                  type="text"
                  required
                  minLength={3}
                  value={editUsername}
                  onChange={(e) => setEditUsername(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Save Account
              </button>
            </div>
          </form>
        </div>
      )}

      {resetTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-pwd-title"
        >
          <form
            onSubmit={handleResetPassword}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3
                id="reset-pwd-title"
                className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                Reset Staff Password — {resetTarget.fullName}
              </h3>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                aria-label="Close password reset modal"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p className="mt-3 text-xs text-slate-500">
              Setting a new password immediately revokes any active login sessions for{' '}
              <span className="font-mono">{resetTarget.email}</span>.
            </p>

            <div className="mt-4">
              <label
                htmlFor="reset-staff-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                New Password (min 8 characters + number)
              </label>
              <input
                id="reset-staff-password"
                type="password"
                required
                value={newStaffPassword}
                onChange={(e) => setNewStaffPassword(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={resettingPwd}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {resettingPwd ? 'Resetting...' : 'Reset Password'}
              </button>
            </div>
          </form>
        </div>
      )}

      {pinResetTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-pin-title"
        >
          <form
            onSubmit={handleResetPin}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3
                id="reset-pin-title"
                className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                Reset Staff PIN — {pinResetTarget.fullName}
              </h3>
              <button
                type="button"
                onClick={() => setPinResetTarget(null)}
                aria-label="Close PIN reset modal"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-4">
              <label
                htmlFor="reset-staff-pin"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                New 4-digit PIN
              </label>
              <input
                id="reset-staff-pin"
                type="password"
                inputMode="numeric"
                maxLength={4}
                pattern="[0-9]{4}"
                required
                value={newStaffPin}
                onChange={(e) => setNewStaffPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tracking-[0.5em] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPinResetTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Reset PIN
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
