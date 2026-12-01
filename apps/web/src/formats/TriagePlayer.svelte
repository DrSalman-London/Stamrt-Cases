<script lang="ts">
  import { onDestroy } from "svelte";
  import SubmitBar from "./SubmitBar.svelte";
  let { c, submit, preview }: { c: any; submit?: (s: unknown) => Promise<void>; preview: boolean } = $props();
  const p = $derived(c.payload);
  let placements = $state<Record<string, string>>({});
  let allocation = $state<Record<string, number>>({});
  let justification = $state("");
  let timerOn = $state(true);
  let left = $state(0);
  $effect.pre(() => {
    if (!Object.keys(allocation).length) {
      const n = p.options.length;
      p.options.forEach((o: any, i: number) => (allocation[o.id] = i === 0 ? 100 - Math.floor(100 / n) * (n - 1) : Math.floor(100 / n)));
      left = (p.timer_minutes ?? 0) * 60;
    }
  });
  const tick = setInterval(() => { if (timerOn && left > 0) left -= 1; }, 1000);
  onDestroy(() => clearInterval(tick));

  const sorted = $derived(p.cards.filter((k: any) => placements[k.id]).length);
  const total = $derived(Object.values(allocation).reduce((a: number, b: any) => a + Number(b), 0));
  const allSorted = $derived(sorted === p.cards.length);
  const ready = $derived(allSorted && total === 100 && justification.trim().length >= 20);
  const money = (pc: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: p.budget_currency, maximumFractionDigits: 0 }).format((p.budget_total * pc) / 100);
  const counts = $derived(Object.fromEntries(p.trays.map((t: any) => [t.id, Object.values(placements).filter((v) => v === t.id).length])));
  const mmss = $derived(`${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`);
</script>

<section class="card">
  <h2>The dilemma</h2>
  {#each p.dilemma as para}<p>{para}</p>{/each}
  {#if p.timer_minutes}
    <p class="muted">Suggested time: <strong>{timerOn ? mmss : "timer off"}</strong>
      <button class="ghost" onclick={() => (timerOn = !timerOn)}>{timerOn ? "Turn the timer off" : "Turn the timer on"}</button>
      <small>The timer is a guide only and never ends the activity.</small></p>
  {/if}
  <div class="chips">
    {#each p.trays as t}<span class="chip" title={t.description}>{t.label}: {counts[t.id]}</span>{/each}
    <span class="chip accent">{sorted} of {p.cards.length} sorted</span>
  </div>
</section>

<div class="cards">
  {#each p.cards as k (k.id)}
    <article class="ecard" aria-labelledby="card-{k.id}">
      <h3 id="card-{k.id}">{k.id}. {k.title}</h3>
      <p>{k.body}</p>
      {#if k.source}<div class="src">{k.source}</div>{/if}
      <div class="trayset" role="group" aria-label="Classify card {k.id}">
        {#each p.trays as t}
          <button aria-pressed={placements[k.id] === t.id} onclick={() => (placements[k.id] = t.id)}>{t.label}</button>
        {/each}
      </div>
    </article>
  {/each}
</div>

<section class="card" style="margin-top:1rem" aria-labelledby="alloc-h">
  <h2 id="alloc-h">Allocate the budget</h2>
  {#if !allSorted}<p class="muted">Sort all {p.cards.length} cards to unlock the allocation.</p>{/if}
  {#each p.options as o (o.id)}
    <div class="slider-row">
      <label for="al-{o.id}">Option {o.id}: {o.label}</label>
      <span><strong>{allocation[o.id]}%</strong> <small class="muted">{money(allocation[o.id] ?? 0)}</small></span>
      <input id="al-{o.id}" type="range" min="0" max="100" step="5" bind:value={allocation[o.id]} disabled={!allSorted} />
    </div>
  {/each}
  <p class={total === 100 ? "ok" : "no"} aria-live="polite">Total {total}%{total !== 100 ? ", which must equal 100%" : ""}</p>
  <label for="tri-just">Justify your allocation and state the assumptions it relies on</label>
  <textarea id="tri-just" bind:value={justification} maxlength={p.justification_max_chars} disabled={!allSorted}></textarea>
  <small class="muted">{justification.length} / {p.justification_max_chars}</small>
</section>

<SubmitBar {ready} {preview}
  hint={!allSorted ? "Sort every card first." : total !== 100 ? "Make the allocation total 100%." : ready ? "Ready to submit." : "Add your justification."}
  onsubmit={() => submit!({ placements: $state.snapshot(placements), allocation: Object.fromEntries(Object.entries(allocation).map(([k, v]) => [k, Number(v)])), justification })} />
