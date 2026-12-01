<script lang="ts">
  import { FORMAT_NAMES, LABELS } from "../lib/api";
  let { c, showEvidence = true }: { c: any; showEvidence?: boolean } = $props();
</script>

<section class="card">
  <div class="chips">
    <span class="chip accent">{FORMAT_NAMES[c.format]}</span>
    <span class="chip">{c.metadata.module}</span>
    <span class="chip">{c.metadata.level}</span>
    <span class="chip">About {c.metadata.duration_minutes} minutes</span>
    <span class="chip">{c.case_id} v{c.case_version}</span>
  </div>
  <h1>{c.metadata.title}</h1>
  <p class="muted">{c.metadata.geography} &middot; Lenses: {c.metadata.theory_lenses.join("; ")}</p>
  <details>
    <summary>Learning outcomes</summary>
    <ul>{#each c.metadata.learning_outcomes as o}<li>{o}</li>{/each}</ul>
  </details>
  {#if showEvidence}
    <details>
      <summary>Evidence and assumptions behind this case ({c.evidence.length + c.assumptions.length})</summary>
      <p class="muted">Every figure is labelled as a published observation, a derived calculation, a scenario assumption or a simulation output. Companies are fictional teaching firms.</p>
      <ul>
        {#each c.evidence as e}
          <li>
            <span class="chip {e.label === 'published_observation' ? 'good' : e.label === 'scenario_assumption' ? 'warn' : ''}">{LABELS[e.label]}</span>
            {e.statement}
            {#if e.source}<small> Source: {#if e.url}<a href={e.url} target="_blank" rel="noopener">{e.source}</a>{:else}{e.source}{/if}{#if e.locator}, {e.locator}{/if}{#if e.licence}. Licence: {e.licence}{/if}.</small>{/if}
            {#if e.formula}<small> Formula: <code>{e.formula}</code></small>{/if}
          </li>
        {/each}
        {#each c.assumptions as a}
          <li><span class="chip warn">Scenario assumption</span> {a.statement}</li>
        {/each}
      </ul>
      <p class="muted"><small>{c.publication.rights_statement}</small></p>
    </details>
  {/if}
</section>
