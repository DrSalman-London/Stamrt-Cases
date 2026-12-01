<script lang="ts">
  import SubmitBar from "./SubmitBar.svelte";
  let { c, submit, preview }: { c: any; submit?: (s: unknown) => Promise<void>; preview: boolean } = $props();
  const p = $derived(c.payload);
  let predictions = $state<Record<string, Record<string, string>>>({});
  let analysis = $state("");
  $effect.pre(() => {
    for (const s of p.strategies) predictions[s.id] ??= {};
  });
  const filled = $derived(p.strategies.every((s: any) => p.regions.every((r: any) => predictions[s.id]?.[r.id])));
  const ready = $derived(filled && analysis.trim().length >= 40);
</script>

<section class="card">
  {#each p.intro as para}<p>{para}</p>{/each}
</section>

<section class="card" aria-labelledby="cmp-h">
  <h2 id="cmp-h">Institutional profiles</h2>
  <div class="table-scroll">
    <table class="compare">
      <thead><tr><th scope="col">Dimension</th>{#each p.regions as r}<th scope="col">{r.label}</th>{/each}</tr></thead>
      <tbody>
        {#each p.rows as row (row.id)}
          <tr><th scope="row">{row.dimension}</th>{#each p.regions as r}<td>{row.values[r.id]}</td>{/each}</tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if p.formula}<p class="muted" style="margin-top:.75rem"><strong>Cost structure for your analysis:</strong> {p.formula}</p>{/if}
</section>

<section class="card" aria-labelledby="pred-h">
  <h2 id="pred-h">Predict the outcome of each strategy</h2>
  {#each p.strategies as s (s.id)}
    <fieldset>
      <legend>{s.label}</legend>
      <p class="muted">{s.description}</p>
      <div class="grid2">
        {#each p.regions as r (r.id)}
          <div class="badge-cell" role="radiogroup" aria-label="{s.label} in {r.label}">
            <strong>{r.label}</strong>
            {#each p.badges as b}
              <label class="radio"><input type="radio" name="{s.id}-{r.id}" value={b.id} bind:group={predictions[s.id][r.id]} /> {b.label}</label>
            {/each}
          </div>
        {/each}
      </div>
    </fieldset>
  {/each}
</section>

<section class="card">
  <label for="twin-an">Comparative analysis: how do governance, funding and language change implementation in each region? Use the cost formula with your own stated inputs, and name the evidence still missing.</label>
  <textarea id="twin-an" style="min-height:10rem" bind:value={analysis} maxlength={p.analysis_max_chars}></textarea>
  <small class="muted">{analysis.length} / {p.analysis_max_chars}</small>
</section>

<SubmitBar {ready} {preview} hint={!filled ? "Choose an outcome for every strategy in both regions." : ready ? "Ready to submit." : "Write your analysis (at least a few sentences)."}
  onsubmit={() => submit!({ predictions: $state.snapshot(predictions), analysis })} />
