<script lang="ts">
  import { onMount } from "svelte";
  import { api } from "../lib/api";
  let { reference, c, onclose }: { reference: string; c: any; onclose: () => void } = $props();
  let a = $state<any>(null);
  let score = $state<number | null>(null);
  let feedback = $state("");
  let msg = $state<{ kind: string; text: string } | null>(null);
  onMount(async () => {
    a = await api(`/api/instructor/attempts/${reference}`);
    score = a.manual_score == null ? null : Number(a.manual_score);
    feedback = a.manual_feedback ?? "";
  });
  async function save() {
    try {
      await api(`/api/instructor/attempts/${reference}/mark`, { method: "POST", body: { manual_score: Number(score), feedback } });
      msg = { kind: "good", text: "Mark saved and feedback released to the learner." };
    } catch (e) {
      msg = { kind: "error", text: (e as Error).message };
    }
  }
  const label = (list: any[], id: string) => list?.find((x: any) => x.id === id)?.label ?? id;
</script>

<section class="card">
  <div class="actions" style="justify-content:space-between;margin-top:0">
    <h2 style="margin:0">Attempt <code>{reference}</code></h2>
    <button onclick={onclose}>Back to all attempts</button>
  </div>
  {#if a}
    <dl class="kv" style="margin:1rem 0">
      <dt>Submitted</dt><dd>{new Date(a.submitted_at).toLocaleString("en-GB")}</dd>
      <dt>Case version</dt><dd>{a.case_id} v{a.case_version}, scoring {a.scoring_version}</dd>
      <dt>Objective score</dt><dd>{Number(a.auto_score)} / {Number(a.auto_max)}</dd>
    </dl>

    {#if a.result.format === "ai_audit"}
      <h3>Flagged passages and corrections</h3>
      {#each a.result.spans as s}
        <div class="card tight">
          <p><strong>Passage {s.span}</strong> &middot; {label(c.payload.categories, s.category)} &middot;
            <span class={s.located ? "ok" : "no"}>{s.located ? "flawed passage found" : "sound passage"}</span>{#if s.located} &middot; <span class={s.category_correct ? "ok" : "no"}>{s.category_correct ? "category correct" : "category differs"}</span>{/if}
            &middot; {s.points} points</p>
          <p class="muted"><em>{c.payload.spans.find((x: any) => x.id === s.span)?.text}</em></p>
          <p><strong>Correction:</strong> {s.correction}</p>
          {#if s.located}<p class="muted"><small>Key: {c.assessment.key.find((k: any) => k.span === s.span)?.note}</small></p>{/if}
        </div>
      {/each}
    {:else if a.result.format === "decision_sprint"}
      <p><strong>Outcome:</strong> {a.result.ending_label}. Final budget {a.result.final.budget}, velocity {a.result.final.velocity}, trust {a.result.final.trust}.</p>
      <ol>{#each a.result.steps as s, i}<li>{c.payload.stages[i].options.find((o: any) => o.id === s.option)?.label}</li>{/each}</ol>
      <h3>Justification</h3><p>{a.submission.justification}</p>
    {:else if a.result.format === "evidence_triage"}
      <div class="table-scroll"><table>
        <thead><tr><th>Card</th><th>Learner</th><th>Key</th></tr></thead>
        <tbody>{#each a.result.cards as k}<tr><td>{k.card}</td><td class={k.correct ? "ok" : "no"}>{label(c.payload.trays, k.placed)}</td><td>{label(c.payload.trays, k.expected)}</td></tr>{/each}</tbody>
      </table></div>
      <p style="margin-top:.75rem"><strong>Allocation:</strong> {Object.entries(a.result.allocation).map(([k, v]) => `${k} ${v}%`).join(", ")} (benchmark {Object.entries(a.result.benchmark_allocation).map(([k, v]) => `${k} ${v}%`).join(", ")})</p>
      <h3>Justification</h3><p>{a.submission.justification}</p>
    {:else if a.result.format === "twin_region"}
      <ul>{#each a.result.predictions as p}<li class={p.correct ? "ok" : "no"}>{label(c.payload.strategies, p.strategy)}, {label(c.payload.regions, p.region)}: {label(c.payload.badges, p.predicted)}{p.correct ? "" : ` (key: ${label(c.payload.badges, p.expected)})`}</li>{/each}</ul>
      <h3>Comparative analysis</h3><p style="white-space:pre-wrap">{a.submission.analysis}</p>
    {/if}

    <form class="card tight" onsubmit={(e) => { e.preventDefault(); save(); }}>
      <h3>Lecturer mark</h3>
      {#if msg}<div class="notice {msg.kind}" role="status">{msg.text}</div>{/if}
      <label for="m-score">Mark out of {Number(a.manual_max)}</label>
      <input id="m-score" type="number" min="0" max={Number(a.manual_max)} step="0.5" bind:value={score} required style="max-width:10rem" />
      <label for="m-fb" style="display:block;margin-top:.5rem">Feedback to the learner</label>
      <textarea id="m-fb" bind:value={feedback}></textarea>
      <div class="actions"><button class="primary" type="submit" disabled={score == null}>Save mark and release feedback</button></div>
    </form>
  {:else}
    <p class="muted">Loading&hellip;</p>
  {/if}
</section>
