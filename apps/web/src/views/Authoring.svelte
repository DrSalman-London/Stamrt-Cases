<script lang="ts">
  import { onMount } from "svelte";
  import { api, FORMAT_NAMES } from "../lib/api";
  import Player from "../formats/Player.svelte";
  import CaseHeader from "./CaseHeader.svelte";

  let drafts = $state<any[]>([]);
  let yaml = $state("");
  let editing = $state<string | null>(null);
  let errors = $state<string[]>([]);
  let preview = $state<any>(null);
  let msg = $state<{ kind: string; text: string } | null>(null);
  let fmt = $state("ai_audit");

  const load = async () => (drafts = await api("/api/author/cases"));
  onMount(load);

  async function startNew() {
    yaml = (await api(`/api/author/template?format=${fmt}`)).yaml;
    editing = "new";
    errors = [];
    preview = null;
    msg = { kind: "", text: "Template loaded from a verified case. Replace case_id, the content and every evidence entry, then validate." };
  }
  async function openDraft(id: string) {
    const d = await api(`/api/author/cases/${id}`);
    yaml = d.source_yaml;
    editing = id;
    msg = d.review_note ? { kind: "warn", text: `Editorial note: ${d.review_note}` } : null;
    await validate();
  }
  async function validate() {
    const r = await api("/api/author/validate", { method: "POST", body: { yaml } });
    errors = r.errors ?? [];
    preview = r.preview ?? null;
    return r.ok;
  }
  async function save() {
    try {
      const r = await api("/api/author/cases", { method: "POST", body: { yaml } });
      editing = r.id;
      msg = { kind: "good", text: "Draft saved." };
      await load();
    } catch (e: any) {
      errors = e.body?.errors ?? [];
      msg = { kind: "error", text: e.message };
    }
  }
  async function submitForReview() {
    if (!editing || editing === "new") return;
    try {
      await api(`/api/author/cases/${editing}/submit`, { method: "POST", body: {} });
      msg = { kind: "good", text: "Submitted to the SmartCase editorial board. You will see its decision here." };
      await load();
    } catch (e) {
      msg = { kind: "error", text: (e as Error).message };
    }
  }
  const statusChip: Record<string, string> = { draft: "", submitted: "accent", approved: "good", rejected: "bad" };
  const current = $derived(drafts.find((d) => d.id === editing));
</script>

<section class="card">
  <h2>Author a case</h2>
  <p class="muted">Faculty write cases in the same structured format as the SmartCase catalogue. Each case passes schema validation here and editorial verification of its evidence and rights before it joins the licensed catalogue.</p>
  <div class="actions">
    <select bind:value={fmt} style="max-width:16rem" aria-label="Format for a new case">
      {#each Object.entries(FORMAT_NAMES) as [k, v]}<option value={k}>{v}</option>{/each}
    </select>
    <button class="primary" onclick={startNew}>Start a new case</button>
  </div>
  {#if drafts.length}
    <div class="table-scroll" style="margin-top:1rem"><table>
      <thead><tr><th>Case</th><th>Format</th><th>Status</th><th>Updated</th><th></th></tr></thead>
      <tbody>{#each drafts as d (d.id)}<tr>
        <td><strong>{d.title}</strong><br /><code>{d.case_id} v{d.case_version}</code></td>
        <td>{FORMAT_NAMES[d.format]}</td>
        <td><span class="chip {statusChip[d.status]}">{d.status}</span></td>
        <td>{new Date(d.updated_at).toLocaleDateString("en-GB")}</td>
        <td><button onclick={() => openDraft(d.id)}>Open</button></td>
      </tr>{/each}</tbody>
    </table></div>
  {/if}
</section>

{#if editing}
  {#if msg}<div class="notice {msg.kind}" role="status">{msg.text}</div>{/if}
  <div class="grid2">
    <section class="card">
      <label for="yaml">Case source (YAML)</label>
      <textarea id="yaml" class="code" bind:value={yaml} spellcheck="false"></textarea>
      <div class="actions">
        <button onclick={validate}>Validate and preview</button>
        <button class="primary" onclick={save}>Save draft</button>
        <button onclick={submitForReview} disabled={!current || !["draft", "rejected"].includes(current.status)}>Submit for editorial review</button>
      </div>
      {#if errors.length}
        <div class="notice error" role="alert"><strong>{errors.length} issue{errors.length > 1 ? "s" : ""} to fix</strong><ul>{#each errors as e}<li><code>{e}</code></li>{/each}</ul></div>
      {:else if preview}
        <div class="notice good">The case validates, and its learner version contains no answer keys.</div>
      {/if}
    </section>
    <section>
      {#if preview}
        <CaseHeader c={preview} />
        <Player c={preview} preview={true} />
      {:else}
        <div class="card"><p class="muted">Validate to see the learner preview.</p></div>
      {/if}
    </section>
  </div>
{/if}
