<script lang="ts">
  import { onMount } from "svelte";
  import { api, FORMAT_NAMES } from "../lib/api";
  let { mode, onassigned }: { mode: "deep_link" | "assign"; onassigned?: () => void } = $props();
  let cases = $state<any[]>([]);
  let filter = $state("all");
  let busy = $state(false);
  let error = $state<string | null>(null);
  onMount(async () => (cases = await api("/api/instructor/catalogue")));
  const shown = $derived(filter === "all" ? cases : cases.filter((c) => c.format === filter));

  async function choose(id: string) {
    busy = true;
    error = null;
    try {
      if (mode === "deep_link") {
        const { return_url, jwt } = await api("/api/instructor/deep-link", { method: "POST", body: { case_id: id } });
        const f = document.createElement("form");
        f.method = "post";
        f.action = return_url;
        const i = document.createElement("input");
        i.type = "hidden"; i.name = "JWT"; i.value = jwt;
        f.appendChild(i);
        document.body.appendChild(f);
        f.submit();
      } else {
        await api("/api/instructor/assignment", { method: "POST", body: { case_id: id } });
        onassigned?.();
      }
    } catch (e) {
      error = (e as Error).message;
      busy = false;
    }
  }
</script>

<section class="card">
  <h1>{mode === "deep_link" ? "Add a SmartCase activity" : "Choose a case for this activity"}</h1>
  <p class="muted">Every case in the licensed catalogue has passed editorial verification of its sources and rights.</p>
  <label for="fmt">Format</label>
  <select id="fmt" bind:value={filter} style="max-width:20rem">
    <option value="all">All formats</option>
    {#each Object.entries(FORMAT_NAMES) as [k, v]}<option value={k}>{v}</option>{/each}
  </select>
</section>
{#if error}<div class="notice error">{error}</div>{/if}
<div class="cards">
  {#each shown as c (c.case_id)}
    <article class="ecard">
      <div class="chips"><span class="chip accent">{FORMAT_NAMES[c.format]}</span><span class="chip">{c.duration_minutes} min</span></div>
      <h3>{c.title}</h3>
      <p class="muted">{c.module} &middot; {c.level} &middot; {c.geography}</p>
      <button class="primary" disabled={busy} onclick={() => choose(c.case_id)}>Use this case</button>
    </article>
  {/each}
</div>
