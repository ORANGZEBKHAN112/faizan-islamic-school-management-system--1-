import type { ReactNode } from 'react';

export default function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="block text-[11px] font-bold text-slate-500">{label}</span>
      {children}
      {hint ? <span className="block text-[11px] leading-snug text-slate-400">{hint}</span> : null}
    </label>
  );
}
