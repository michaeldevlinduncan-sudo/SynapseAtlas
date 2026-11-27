import { useState } from 'react';
import { ArrowLeft, Copy, KeyRound, Trash2, UserMinus, Users } from 'lucide-react';
import type { Cohort, CohortInvite, CohortMember } from '../../types/projectStudio';
import { formatIsoShortDate } from '../../lib/projectStudioUtils';

interface CohortMembersViewProps {
  cohort: Cohort;
  members: CohortMember[];
  invites: CohortInvite[];
  displayNames: Record<string, string>;
  currentUserUid: string;
  onBackToBoard: () => void;
  onRemoveMember: (uid: string) => Promise<void>;
  onCreateInvite: (role: 'student' | 'supervisor', expiryDays: number, label: string) => Promise<CohortInvite>;
  onRevokeInvite: (code: string) => Promise<void>;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function CohortMembersView({
  cohort,
  members,
  invites,
  displayNames,
  currentUserUid,
  onBackToBoard,
  onRemoveMember,
  onCreateInvite,
  onRevokeInvite,
  onNotify,
}: CohortMembersViewProps) {
  const [role, setRole] = useState<'student' | 'supervisor'>('student');
  const [expiryDays, setExpiryDays] = useState<number>(14);
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [latestInvite, setLatestInvite] = useState<CohortInvite | null>(null);

  const buildJoinUrl = (code: string) => {
    const origin = window.location.origin;
    return `${origin}/collaborate/projects/join?c=${encodeURIComponent(cohort.id)}&code=${encodeURIComponent(code)}`;
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const created = await onCreateInvite(role, expiryDays, label);
      setLatestInvite(created);
      setLabel('');
      onNotify(`Created ${role} invite code (expires in ${expiryDays} days).`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to create invite code.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const copyText = async (text: string, msg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(msg, 'success');
    } catch {
      onNotify('Unable to copy to clipboard.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div>
          <button
            type="button"
            onClick={onBackToBoard}
            className="inline-flex items-center gap-1.5 text-xs text-blue-600 hover:underline cursor-pointer mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to {cohort.name} board
          </button>
          <h2 className="text-lg font-semibold text-slate-900">Members and invite codes</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {cohort.name}
            {cohort.institution ? ` · ${cohort.institution}` : ''} · {members.length} members
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Members Table */}
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
              <Users className="w-3.5 h-3.5 text-slate-500" />
              Cohort members
            </span>
            <span className="font-mono tabular-nums text-slate-500">{members.length}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 bg-white">
                  <th className="py-2.5 pl-4 pr-3">Name</th>
                  <th className="py-2.5 px-3">Role</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Joined</th>
                  <th className="py-2.5 pl-3 pr-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {members.map((m) => (
                  <tr key={m.uid}>
                    <td className="py-2.5 pl-4 pr-3 font-medium text-slate-900 whitespace-nowrap">
                      {displayNames[m.uid] || `Member ${m.uid.slice(0, 6)}`}
                      {m.uid === currentUserUid ? ' (you)' : ''}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 capitalize whitespace-nowrap">{m.role}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {formatIsoShortDate(m.addedAtMs)}
                    </td>
                    <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                      {m.uid !== currentUserUid && (
                        <button
                          type="button"
                          onClick={() => void onRemoveMember(m.uid)}
                          className="inline-flex items-center gap-1 text-xs text-rose-700 hover:underline cursor-pointer"
                        >
                          <UserMinus className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Create & Manage Invite Codes */}
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-slate-500" />
              Create invite code
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Codes use at least 12 random characters from <span className="font-mono">crypto.getRandomValues</span>. Revoke any code at any time by deleting it.
            </p>
          </div>

          <form onSubmit={(e) => void handleCreateInvite(e)} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="inv-role" className="block font-medium text-slate-700 mb-1">
                  Role
                </label>
                <select
                  id="inv-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as 'student' | 'supervisor')}
                  className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-md"
                >
                  <option value="student">Student</option>
                  <option value="supervisor">Supervisor</option>
                </select>
              </div>
              <div>
                <label htmlFor="inv-exp" className="block font-medium text-slate-700 mb-1">
                  Expires in (days)
                </label>
                <input
                  id="inv-exp"
                  type="number"
                  min={1}
                  max={90}
                  value={expiryDays}
                  onChange={(e) => setExpiryDays(Number(e.target.value))}
                  className="w-full px-2.5 py-2 font-mono bg-white border border-slate-200 rounded-md"
                />
              </div>
            </div>

            <div>
              <label htmlFor="inv-label" className="block font-medium text-slate-700 mb-1">
                Label (optional)
              </label>
              <input
                id="inv-label"
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g., Fall 2026 Neuro Lab intake"
                maxLength={80}
                className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-md"
              />
            </div>

            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md cursor-pointer"
            >
              {creating ? 'Generating...' : 'Generate invite code'}
            </button>
          </form>

          {latestInvite && (
            <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 space-y-2 text-xs">
              <div className="font-semibold text-slate-900">
                New {latestInvite.role} invite ready
              </div>
              <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded px-2.5 py-1.5">
                <code className="font-mono text-slate-900 break-all">{latestInvite.code}</code>
                <button
                  type="button"
                  onClick={() => void copyText(latestInvite.code, 'Copied invite code.')}
                  className="inline-flex items-center gap-1 text-blue-600 hover:underline shrink-0 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy code
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded px-2.5 py-1.5">
                <code className="font-mono text-[11px] text-slate-700 break-all">
                  {buildJoinUrl(latestInvite.code)}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText(buildJoinUrl(latestInvite.code), 'Copied join link.')}
                  className="inline-flex items-center gap-1 text-blue-600 hover:underline shrink-0 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy link
                </button>
              </div>
            </div>
          )}

          {/* Existing Invites */}
          <div className="pt-3 border-t border-slate-200 space-y-2">
            <div className="text-xs font-semibold text-slate-800">Active invite codes ({invites.length})</div>
            {invites.length === 0 ? (
              <p className="text-xs text-slate-500">No invite codes issued for this cohort yet.</p>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                      <th className="py-2 px-3">Code</th>
                      <th className="py-2 px-3">Role</th>
                      <th className="py-2 px-3 whitespace-nowrap">Expires</th>
                      <th className="py-2 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {invites.map((inv) => {
                      const expired = inv.expiresAtMs <= Date.now();
                      return (
                        <tr key={inv.code}>
                          <td className="py-2 px-3 font-mono text-slate-900 whitespace-nowrap">
                            {inv.code}
                            {inv.label && <div className="font-sans text-[11px] text-slate-500">{inv.label}</div>}
                          </td>
                          <td className="py-2 px-3 capitalize text-slate-700 whitespace-nowrap">{inv.role}</td>
                          <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap">
                            <span className={expired ? 'text-rose-700' : 'text-slate-600'}>
                              {expired ? 'Expired' : formatIsoShortDate(inv.expiresAtMs)}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap space-x-2">
                            <button
                              type="button"
                              onClick={() => void copyText(buildJoinUrl(inv.code), 'Copied join link.')}
                              className="text-blue-600 hover:underline cursor-pointer"
                            >
                              Copy link
                            </button>
                            <button
                              type="button"
                              onClick={() => void onRevokeInvite(inv.code)}
                              className="text-rose-700 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Revoke
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
