"use client";

import React, { useState } from "react";
import { ShieldCheck, UserPlus, X } from "lucide-react";

interface EnrollModalProps {
  open: boolean;
  previewAvatar: string | null;
  hasDescriptor: boolean;
  onClose: () => void;
  onSave: (payload: { name: string; organization: string; role_hint: string }) => Promise<void>;
}

export function EnrollModal({
  open,
  previewAvatar,
  hasDescriptor,
  onClose,
  onSave,
}: EnrollModalProps) {
  const [name, setName] = useState("");
  const [organization, setOrganization] = useState("");
  const [roleHint, setRoleHint] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setErr("Target name is required.");
      return;
    }
    setErr(null);
    setSaving(true);
    try {
      await onSave({
        name: name.trim(),
        organization: organization.trim(),
        role_hint: roleHint.trim(),
      });
      setName("");
      setOrganization("");
      setRoleHint("");
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Failed to enroll target");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="hud-glass relative w-full max-w-md rounded-xl p-5 text-slate-100">
        <button
          onClick={onClose}
          className="absolute right-3 top-3 rounded-md p-1 text-slate-400 hover:bg-cyan-500/10 hover:text-cyan-300"
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="mb-4 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-cyan-400/40 bg-cyan-500/10 text-cyan-300">
            <UserPlus className="h-4 w-4" />
          </div>
          <div>
            <h2 className="font-mono text-sm font-semibold tracking-wider text-cyan-300">
              OPT-IN BIOMETRIC ENROLLMENT
            </h2>
            <p className="text-xs text-slate-400">
              128-D face signature stays local in browser + SQLite.
            </p>
          </div>
        </div>

        <div className="mb-4 flex items-center gap-3 rounded-lg border border-slate-700/80 bg-slate-950/60 p-3">
          {previewAvatar ? (
            <img
              src={previewAvatar}
              alt="Captured face"
              className="h-14 w-14 rounded-lg border border-cyan-400/40 object-cover"
            />
          ) : (
            <div className="flex h-14 w-14 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 font-mono text-[10px] text-slate-500">
              NO CAM
            </div>
          )}
          <div className="text-xs">
            <div className="flex items-center gap-1.5 font-mono text-cyan-300">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              {hasDescriptor ? "128-D Descriptor Captured" : "Metadata Target Only"}
            </div>
            <p className="mt-0.5 text-slate-400">
              {hasDescriptor
                ? "Walking into frame will now auto-lock & trigger You.com scan."
                : "No live face detected in frame; saved as instant preset."}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-slate-400">
              Full Name *
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Abhishek Anand"
              className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-slate-400">
              Company / Affiliation
            </label>
            <input
              value={organization}
              onChange={(e) => setOrganization(e.target.value)}
              placeholder="e.g. You.com, NVIDIA, IIT..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-slate-400">
              Role / Context Hint
            </label>
            <input
              value={roleHint}
              onChange={(e) => setRoleHint(e.target.value)}
              placeholder="e.g. Judge / Founder / AI Researcher"
              className="w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
            />
          </div>
          {err && <p className="text-xs text-rose-400">{err}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-3 py-1.5 font-mono text-xs text-slate-300 hover:bg-slate-800"
            >
              CANCEL
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-cyan-400 px-4 py-1.5 font-mono text-xs font-semibold text-slate-950 hover:bg-cyan-300 disabled:opacity-50"
            >
              {saving ? "STORING..." : "SAVE TO REGISTRY"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
