import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAccount } from "wagmi";
import { useState } from "react";
import { toast } from "sonner";
import { castConfidentialVote } from "@/lib/web3";
import { getMyProfile } from "@/lib/anon-auth";
import { Vote, Loader2, ThumbsUp, ThumbsDown, Plus, X, ShieldCheck, AlertTriangle, Beaker } from "lucide-react";
import { PageHeader } from "./feed";
import { formatDistanceToNow } from "date-fns";
import { useDemoMode } from "@/hooks/use-demo-mode";
import { DEMO_PROPOSAL_DEFAULTS } from "@/components/DemoMode";

export const Route = createFileRoute("/governance")({
  head: () => ({
    meta: [
      { title: "Governance — VOID MARKET" },
      {
        name: "description",
        content:
          "DAO confirms slashing and trader promotion. Auto-flag engine surfaces risky traders. Vote weight = reputation + staked VMT.",
      },
    ],
  }),
  component: GovPage,
});

function GovPage() {
  const [composing, setComposing] = useState(false);
  const { isDemo } = useDemoMode();
  const qc = useQueryClient();

  const { data: proposals } = useQuery({
    queryKey: ["proposals"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("proposals")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  // Auto-flag engine: surface traders who tripped winrate<30% or drawdown>40%
  const { data: flagged } = useQuery({
    queryKey: ["auto-flagged"],
    queryFn: async () => {
      const { data } = await supabase
        .from("profiles")
        .select("id, handle, winrate, max_drawdown, total_trades, badge, score")
        .gte("total_trades", 10)
        .or("winrate.lt.0.3,max_drawdown.gt.0.4")
        .limit(8);
      return data ?? [];
    },
    refetchInterval: 30_000,
  });

  const { data: myVotes } = useQuery({
    queryKey: ["my-votes"],
    queryFn: async () => {
      const profile = await getMyProfile();
      if (!profile) return new Map<string, boolean>();
      const { data } = await supabase
        .from("votes")
        .select("proposal_id, support")
        .eq("voter_id", profile.id);
      const m = new Map<string, boolean>();
      (data ?? []).forEach((v) => m.set(v.proposal_id, v.support));
      return m;
    },
  });

  return (
    <div className="mx-auto max-w-[1600px] px-4 py-8 lg:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageHeader
          eyebrow="// dao_chamber"
          title="GOVERNANCE"
          sub="vote weight = reputation + staked VMT · auto-flag engine"
        />
        <button
          onClick={() => setComposing(true)}
          className={`mb-6 inline-flex items-center gap-2 border px-4 py-2.5 font-mono text-xs font-semibold uppercase tracking-widest ${isDemo ? "border-amber bg-amber/10 text-amber hover:bg-amber hover:text-primary-foreground" : "border-neon bg-neon/10 text-neon hover:bg-neon hover:text-primary-foreground"}`}
        >
          {isDemo ? <Beaker className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {isDemo ? "demo proposal" : "new proposal"}
        </button>
      </div>

      {flagged && flagged.length > 0 && (
        <div className="mb-6 border border-bear/30 bg-bear/5 p-4">
          <div className="mb-3 flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-bear">
            <AlertTriangle className="h-3.5 w-3.5" /> auto_flag_engine · risky traders surfaced
          </div>
          <div className="grid gap-px bg-border sm:grid-cols-2 lg:grid-cols-4">
            {flagged.map((p: any) => (
              <div key={p.id} className="bg-background p-3">
                <div className="font-mono text-xs font-semibold text-foreground">{p.handle}</div>
                <div className="mt-1 grid grid-cols-2 gap-1 font-mono text-[10px] text-muted-foreground">
                  <span>winrate</span>
                  <span className="text-bear">{(Number(p.winrate) * 100).toFixed(1)}%</span>
                  <span>drawdown</span>
                  <span className="text-bear">{(Number(p.max_drawdown) * 100).toFixed(1)}%</span>
                  <span>trades</span>
                  <span className="text-foreground">{p.total_trades}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-px bg-border">
        {(proposals ?? []).map((p) => (
          <ProposalRow key={p.id} p={p} myVote={myVotes?.get(p.id)} />
        ))}
      </div>

      {composing && <ProposeModal demoMode={isDemo} onClose={() => setComposing(false)} onCreated={() => { qc.invalidateQueries({ queryKey: ["proposals"] }); setComposing(false); }} />}
    </div>
  );
}

function ProposalRow({ p, myVote }: { p: any; myVote?: boolean }) {
  const { isConnected } = useAccount();
  const [busy, setBusy] = useState<"for" | "against" | null>(null);
  const qc = useQueryClient();
  const total = p.votes_for + p.votes_against;
  const forPct = total > 0 ? (p.votes_for / total) * 100 : 50;

  const cast = async (support: boolean) => {
    if (!isConnected) return toast.error("connect wallet first");
    if (myVote !== undefined) return toast.error("already voted on this proposal");
    setBusy(support ? "for" : "against");
    try {
      const profile = await getMyProfile();
      if (!profile) throw new Error("no profile");
      // weight = reputation + staked VMT (anti-sybil)
      const weight = Math.max(1, Math.floor((Number(profile.reputation) || 1) + Number(profile.total_staked_vmt ?? 0) / 100));
      toast.loading("submitting confidential ballot...", { id: "vote" });
      const tx = await castConfidentialVote(p.id, support);
      const { error } = await supabase.from("votes").insert({
        proposal_id: p.id,
        voter_id: profile.id,
        support,
        weight,
      });
      if (error) throw error;
      toast.success(`vote sealed · weight ${weight} · tx ${tx.hash.slice(0, 10)}…`, { id: "vote" });
      qc.invalidateQueries({ queryKey: ["proposals"] });
      qc.invalidateQueries({ queryKey: ["my-votes"] });
    } catch (e: any) {
      toast.error(e.message || "vote failed", { id: "vote" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="bg-background p-6">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="border border-neon/40 bg-neon/5 px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-neon">
          {p.status.toLowerCase()}
        </span>
        <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
          // candidate: {p.candidate_handle}
        </span>
        <span className="ml-auto font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
          ends {formatDistanceToNow(new Date(p.ends_at), { addSuffix: true })}
        </span>
      </div>

      <h3 className="mb-2 font-mono text-lg font-bold text-foreground">{p.title}</h3>
      <p className="mb-4 font-mono text-xs leading-relaxed text-muted-foreground">{p.description}</p>

      <div className="mb-4">
        <div className="mb-1 flex justify-between font-mono text-[10px] uppercase tracking-widest">
          <span className="text-bull">FOR · {p.votes_for}</span>
          <span className="text-bear">AGAINST · {p.votes_against}</span>
        </div>
        <div className="flex h-2 overflow-hidden bg-surface-2">
          <div className="bg-bull" style={{ width: `${forPct}%`, boxShadow: "0 0 8px var(--bull)" }} />
          <div className="bg-bear" style={{ width: `${100 - forPct}%` }} />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
          {myVote !== undefined ? (
            <span className="inline-flex items-center gap-1 text-neon">
              <ShieldCheck className="h-3 w-3" /> you voted {myVote ? "FOR" : "AGAINST"}
            </span>
          ) : (
            <span>// weight = reputation + staked VMT</span>
          )}
        </div>
        <div className="flex gap-2">
          <button
            disabled={busy !== null || myVote !== undefined}
            onClick={() => cast(true)}
            className="inline-flex items-center gap-1.5 border border-bull/50 bg-bull/10 px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-widest text-bull hover:bg-bull hover:text-background disabled:opacity-40"
          >
            {busy === "for" ? <Loader2 className="h-3 w-3 animate-spin" /> : <ThumbsUp className="h-3 w-3" />}
            for
          </button>
          <button
            disabled={busy !== null || myVote !== undefined}
            onClick={() => cast(false)}
            className="inline-flex items-center gap-1.5 border border-bear/50 bg-bear/10 px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-widest text-bear hover:bg-bear hover:text-background disabled:opacity-40"
          >
            {busy === "against" ? <Loader2 className="h-3 w-3 animate-spin" /> : <ThumbsDown className="h-3 w-3" />}
            against
          </button>
        </div>
      </div>
    </div>
  );
}

function ProposeModal({ onClose, onCreated, demoMode }: { onClose: () => void; onCreated: () => void; demoMode?: boolean }) {
  const defaults = demoMode ? DEMO_PROPOSAL_DEFAULTS : null;
  const [form, setForm] = useState({ title: defaults?.title ?? "", description: defaults?.description ?? "", candidate_handle: defaults?.candidate_handle ?? "" });
  const create = useMutation({
    mutationFn: async () => {
      if (!form.title || !form.description || !form.candidate_handle) throw new Error("fill all fields");
      const profile = await getMyProfile();
      const { error } = await supabase.from("proposals").insert({
        title: form.title,
        description: form.description,
        candidate_handle: form.candidate_handle,
        proposer_id: profile?.id,
      });
      if (error) throw error;
      toast.success("proposal submitted");
    },
    onSuccess: onCreated,
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-background/80 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="terminal-frame neon-glow w-[min(560px,100%)] my-10" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-border p-5">
          <div>
            <div className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">new_proposal</div>
            <div className="neon-text font-mono text-base">SUBMIT TO DAO</div>
          </div>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 p-5">
          <label className="block">
            <div className="mb-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">title</div>
            <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full border border-border bg-surface-2 px-3 py-2 font-mono text-xs text-foreground focus:border-neon focus:outline-none" placeholder="Slash anon_xxxx · winrate breach" />
          </label>
          <label className="block">
            <div className="mb-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">candidate handle</div>
            <input value={form.candidate_handle} onChange={(e) => setForm({ ...form, candidate_handle: e.target.value })} className="w-full border border-border bg-surface-2 px-3 py-2 font-mono text-xs text-foreground focus:border-neon focus:outline-none" placeholder="anon_a1b2c3d4" />
          </label>
          <label className="block">
            <div className="mb-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">description</div>
            <textarea rows={5} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full border border-border bg-surface-2 px-3 py-2 font-mono text-xs text-foreground focus:border-neon focus:outline-none" placeholder="evidence, metrics, recommended action..." />
          </label>
        </div>
        <div className="flex justify-end border-t border-border p-5">
          <button disabled={create.isPending} onClick={() => create.mutate()} className="inline-flex items-center gap-2 border border-neon bg-neon px-5 py-2 font-mono text-xs font-semibold uppercase tracking-widest text-primary-foreground hover:bg-transparent hover:text-neon disabled:opacity-50">
            {create.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Vote className="h-3.5 w-3.5" />}
            submit
          </button>
        </div>
      </div>
    </div>
  );
}
