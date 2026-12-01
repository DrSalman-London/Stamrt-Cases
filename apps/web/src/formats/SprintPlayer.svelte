<script lang="ts">
  import SubmitBar from "./SubmitBar.svelte";
  let { c, submit, preview }: { c: any; submit?: (s: unknown) => Promise<void>; preview: boolean } = $props();
  const p = $derived(c.payload);
  const rules = $derived(c.display_rules);
  let path = $state<string[]>([]);
  let justification = $state("");
  let started = $state(false);

  // Provisional display only; the official outcome is computed by the server.
  const sim = $derived.by(() => {
    let m = { ...p.initial };
    let failed: string | null = null;
    const deltas: any[] = [];
    path.forEach((id, i) => {
      const o = p.stages[i].options.find((x: any) => x.id === id);
      const raw: Record<string, number> = { budget: +(m.budget + o.effects.budget).toFixed(2), velocity: m.velocity + o.effects.velocity, trust: m.trust + o.effects.trust };
      for (const k of rules.failure_priority) if (!failed && raw[k] <= 0) failed = k;
      m = { budget: raw.budget, velocity: Math.min(raw.velocity, rules.cap.velocity), trust: Math.min(raw.trust, rules.cap.trust) };
      deltas.push(o.effects);
    });
    return { m, failed, last: deltas.at(-1) };
  });
  const done = $derived(sim.failed !== null || path.length === p.stages.length);
  const stage = $derived(done ? null : p.stages[path.length]);
  const ready = $derived(done && justification.trim().length >= 20);
  const fmt = (n: number) => (n > 0 ? `+${n}` : `${n}`);
  const pct = (v: number, max: number) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`;
</script>

{#if !started}
  <section class="card">
    <h2>Briefing</h2>
    {#each p.intro as para}<p>{para}</p>{/each}
    <p class="muted">{p.metric_notes}</p>
    <div class="actions"><button class="primary" onclick={() => (started = true)}>Begin the sprint</button></div>
  </section>
{:else}
  <div class="hud" role="status" aria-live="polite" aria-label="Current indices">
    {#each ["budget", "velocity", "trust"] as k}
      {@const v = sim.m[k]}
      {@const d = sim.last?.[k]}
      <div class="meter">
        <div>{p.metric_labels[k]}</div>
        <div class="val">{v}{#if d}<span class="delta {d > 0 ? 'up' : 'down'}"> {fmt(d)}</span>{/if}</div>
        <div class="bar" aria-hidden="true"><i class:low={v <= (k === "budget" ? 3 : 25)} style="width:{pct(v, k === 'budget' ? p.initial.budget : 100)}"></i></div>
      </div>
    {/each}
  </div>

  {#if stage}
    <section class="card" aria-labelledby="stage-h">
      <p class="muted">Decision {path.length + 1} of {p.stages.length}</p>
      <h2 id="stage-h">{stage.title}</h2>
      <p>{stage.narrative}</p>
      {#each stage.options as o (o.id)}
        <button class="option" onclick={() => path.push(o.id)}><strong>{o.id.slice(-1)}</strong> {o.label}</button>
      {/each}
      {#if path.length}<button class="ghost" onclick={() => path.pop()}>Undo last decision</button>{/if}
    </section>
  {:else}
    <section class="card">
      {#if sim.failed}
        <div class="notice error"><strong>Board intervention.</strong> {p.metric_labels[sim.failed]} fell to zero or below. The sprint ends here.</div>
      {:else}
        <div class="notice good"><strong>Sprint complete.</strong> The board will review your programme.</div>
      {/if}
      <p>Your decisions:</p>
      <ol>{#each path as id, i}<li>{p.stages[i].options.find((o: any) => o.id === id).label}</li>{/each}</ol>
      <label for="just">Justify your strategy. Which trade off mattered most, and what evidence would change your mind?</label>
      <textarea id="just" bind:value={justification} maxlength={p.justification_max_chars}></textarea>
      <small class="muted">{justification.length} / {p.justification_max_chars}</small>
      <div class="actions"><button class="ghost" onclick={() => path.pop()}>Undo last decision</button></div>
    </section>
    <SubmitBar {ready} {preview} hint={ready ? "Ready to submit." : "Write at least a sentence of justification."}
      onsubmit={() => submit!({ path: $state.snapshot(path), justification })} />
  {/if}
{/if}
