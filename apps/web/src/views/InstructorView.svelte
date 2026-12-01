<script lang="ts">
  import { onMount } from "svelte";
  import { api, download } from "../lib/api";
  import CaseHeader from "./CaseHeader.svelte";
  import Player from "../formats/Player.svelte";
  import AttemptDetail from "./AttemptDetail.svelte";
  import Authoring from "./Authoring.svelte";

  let { me }: { me: any } = $props();
  let tab = $state<"attempts" | "guide" | "preview" | "author">("attempts");
  let full = $state<any>(null);
  let learner = $state<any>(null);
  let attempts = $state<any[]>([]);
  let open = $state<string | null>(null);
  let error = $state<string | null>(null);

  async function refresh() {
    attempts = await api("/api/instructor/attempts");
  }
  onMount(async () => {
    try {
      [full, learner] = await Promise.all([api("/api/instructor/case"), api("/api/case")]);
      await refresh();
    } catch (e) {
      error = (e as Error).message;
    }
  });
  const marked = $derived(attempts.filter((a) => a.status === "marked").length);
  const mean = $derived(attempts.length ? (attempts.reduce((t, a) => t + Number(a.auto_score), 0) / attempts.length).toFixed(1) : "0");
</script>

{#if error}<div class="notice error">{error}</div>{/if}
{#if full}
  <CaseHeader c={full} />
  <div class="tabs" role="tablist">
    <button role="tab" aria-selected={tab === "attempts"} onclick={() => (tab = "attempts")}>Attempts and marking</button>
    <button role="tab" aria-selected={tab === "guide"} onclick={() => (tab = "guide")}>Teaching notes and key</button>
    <button role="tab" aria-selected={tab === "preview"} onclick={() => (tab = "preview")}>Preview as learner</button>
    <button role="tab" aria-selected={tab === "author"} onclick={() => (tab = "author")}>Author a case</button>
  </div>

  {#if tab === "attempts"}
    {#if open}
      <AttemptDetail reference={open} c={full} onclose={() => { open = null; refresh(); }} />
    {:else}
      <section class="card">
        <div class="actions" style="justify-content:space-between;margin-top:0">
          <div class="chips">
            <span class="chip accent">{attempts.length} submitted</span>
            <span class="chip good">{marked} marked</span>
            <span class="chip">Mean objective score {mean}</span>
          </div>
          <div class="actions" style="margin-top:0">
            <button onclick={refresh}>Refresh</button>
            <button onclick={() => download("/api/instructor/export.csv", `smartcase-${full.case_id}.csv`)}>Export CSV</button>
          </div>
        </div>
        {#if attempts.length === 0}
          <p class="muted">No attempts yet. Learners open this activity from the course page; results appear here as they submit.</p>
        {:else}
          <div class="table-scroll">
            <table>
              <thead><tr><th>Reference</th><th>Submitted</th><th>Objective</th><th>Lecturer</th>{#if full.format === "decision_sprint"}<th>Outcome</th>{/if}<th>Status</th><th></th></tr></thead>
              <tbody>
                {#each attempts as a (a.reference)}
                  <tr>
                    <td><code>{a.reference}</code></td>
                    <td>{new Date(a.submitted_at).toLocaleString("en-GB")}</td>
                    <td>{Number(a.auto_score)} / {Number(a.auto_max)}</td>
                    <td>{a.manual_score == null ? "" : `${Number(a.manual_score)} / ${Number(a.manual_max)}`}</td>
                    {#if full.format === "decision_sprint"}<td>{a.ending_label}</td>{/if}
                    <td><span class="chip {a.status === 'marked' ? 'good' : 'warn'}">{a.status === "marked" ? "Marked" : "To mark"}</span></td>
                    <td><button onclick={() => (open = a.reference)}>{a.status === "marked" ? "Review" : "Mark"}</button></td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
          <p class="muted"><small>Learners are identified only by a pseudonymous reference. Match a reference to a learner through the receipt or reflection they post in your LMS.</small></p>
        {/if}
      </section>
    {/if}
  {:else if tab === "guide"}
    <section class="card">
      <h2>Teaching notes</h2>
      <ul>{#each full.faculty_notes as n}<li>{n}</li>{/each}</ul>
      <h2>Faculty key</h2>
      {#if full.format === "ai_audit"}
        <ul>{#each full.assessment.key as k}<li><strong>Passage {k.span}</strong>, {full.payload.categories.find((x: any) => x.id === k.category)?.label}: {k.note}</li>{/each}</ul>
      {:else if full.format === "decision_sprint"}
        <p>Endings: {Object.entries(full.assessment.ending_labels).map(([k, v]) => `${v} (${full.assessment.ending_points[k]} points)`).join("; ")}.</p>
        <p>Resilient requires budget at least {full.assessment.endings.resilient.min_budget}, velocity and trust at least {full.assessment.endings.resilient.min_velocity}; fragile when velocity or trust is below {full.assessment.endings.fragile_below}.</p>
      {:else if full.format === "evidence_triage"}
        <ul>{#each full.payload.cards as k}<li>Card {k.id}, {k.title}: <strong>{full.payload.trays.find((t: any) => t.id === full.assessment.key[k.id])?.label}</strong></li>{/each}</ul>
        <p>Benchmark allocation: {Object.entries(full.assessment.benchmark_allocation).map(([k, v]) => `${k} ${v}%`).join(", ")}.</p>
      {:else if full.format === "twin_region"}
        <ul>
          {#each full.payload.strategies as s}
            {#each full.payload.regions as r}
              <li><strong>{s.label}, {r.label}:</strong> {full.payload.badges.find((b: any) => b.id === full.assessment.key[s.id][r.id])?.label}. {full.assessment.rationale[s.id][r.id]}</li>
            {/each}
          {/each}
        </ul>
      {/if}
      <p class="muted"><small>Scoring version {full.assessment.scoring_version}. Objective marks are computed on the server from this key; learners never receive it.</small></p>
    </section>
  {:else if tab === "preview"}
    <Player c={learner} preview={true} />
  {:else}
    <Authoring />
  {/if}
{/if}
