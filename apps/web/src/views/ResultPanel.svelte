<script lang="ts">
  let { attempt: a, c }: { attempt: any; c: any } = $props();
  let copied = $state(false);
  const optionLabel = (stage: string, opt: string) =>
    c.payload.stages?.find((s: any) => s.id === stage)?.options.find((o: any) => o.id === opt)?.label ?? opt;
  const trayLabel = (id: string) => c.payload.trays?.find((t: any) => t.id === id)?.label ?? id;
  const badgeLabel = (id: string) => c.payload.badges?.find((b: any) => b.id === id)?.label ?? id;
  const catLabel = (id: string) => c.payload.categories?.find((k: any) => k.id === id)?.label ?? id;
  async function copy() {
    await navigator.clipboard.writeText(a.receipt);
    copied = true;
  }
  const total = $derived(a.manual_score == null ? null : a.auto_score + a.manual_score);
</script>

<section class="card" aria-labelledby="res-{a.reference}">
  <h2 id="res-{a.reference}">Your submission has been recorded</h2>
  <div class="grid2">
    <div>
      <p class="muted">Attempt reference</p>
      <p class="ref">{a.reference}</p>
      <p class="muted"><small>Submitted {new Date(a.submitted_at).toLocaleString("en-GB")}</small></p>
    </div>
    <div>
      {#if total != null}
        <p class="muted">Final mark</p>
        <p class="score">{total} / {a.auto_max + a.manual_max}</p>
        <p><small>Objective {a.auto_score}/{a.auto_max}, lecturer {a.manual_score}/{a.manual_max}</small></p>
      {:else}
        <p class="muted">Provisional objective score</p>
        <p class="score">{a.auto_score} / {a.auto_max}</p>
        <p><small>A further {a.manual_max} marks are awarded by your lecturer for your written work.</small></p>
      {/if}
    </div>
  </div>

  {#if a.feedback}
    <div class="notice good"><strong>Lecturer feedback.</strong> {a.feedback}</div>
  {/if}

  {#if a.released && a.result}
    {#if a.result.format === "decision_sprint"}
      <div class="notice {a.result.ending.endsWith('intervention') ? 'error' : a.result.ending === 'resilient' ? 'good' : 'warn'}">
        <strong>Outcome: {a.result.ending_label}.</strong>
        Budget {a.result.final.budget} units, velocity {a.result.final.velocity}, trust {a.result.final.trust}.
      </div>
      <ol>{#each a.result.steps as s}<li>{optionLabel(s.stage, s.option)}</li>{/each}</ol>
    {:else if a.result.format === "ai_audit"}
      <ul>
        {#each a.result.spans as s}
          <li>Passage {s.span}, {catLabel(s.category)}:
            <span class={s.located ? "ok" : "no"}>{s.located ? "a flawed passage" : "not one of the flawed passages"}</span>{#if s.located}, <span class={s.category_correct ? "ok" : "no"}>{s.category_correct ? "category correct" : "different category expected"}</span>{/if}
          </li>
        {/each}
      </ul>
    {:else if a.result.format === "evidence_triage"}
      <p>{a.result.cards.filter((k: any) => k.correct).length} of {a.result.cards.length} cards classified as the faculty key expects.</p>
      <ul>
        {#each a.result.cards.filter((k: any) => !k.correct) as k}
          <li>Card {k.card}: you chose {trayLabel(k.placed)}; the key places it under {trayLabel(k.expected)}.</li>
        {/each}
      </ul>
      <p class="muted">Discussion benchmark allocation: {Object.entries(a.result.benchmark_allocation).map(([k, v]) => `${k} ${v}%`).join(", ")}. Yours: {Object.entries(a.result.allocation).map(([k, v]) => `${k} ${v}%`).join(", ")}.</p>
    {:else if a.result.format === "twin_region"}
      <ul>
        {#each a.result.predictions as p}
          <li><span class={p.correct ? "ok" : "no"}>{p.correct ? "Matches" : "Differs"}</span>: {p.strategy.toUpperCase()} in {c.payload.regions.find((r: any) => r.id === p.region)?.label}, expected {badgeLabel(p.expected)}. {p.rationale}</li>
        {/each}
      </ul>
    {/if}
  {:else if !a.released}
    <p class="muted">Detailed feedback is released when your lecturer has marked the activity.</p>
  {/if}

  {#if a.receipt}
    <details>
      <summary>Signed receipt</summary>
      <p class="muted"><small>This receipt is signed by SmartCase. Paste it into your module's reflection log if your lecturer asks; anyone can check it at the verification page. It confirms what SmartCase recorded, not who made the decisions.</small></p>
      <div class="receipt">{a.receipt}</div>
      <div class="actions"><button onclick={copy}>{copied ? "Copied" : "Copy receipt"}</button><a class="btn" href="#/verify" target="_blank">Open verification page</a></div>
    </details>
  {/if}
</section>
