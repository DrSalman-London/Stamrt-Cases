<script lang="ts">
  import { api, FORMAT_NAMES } from "../lib/api";
  import CaseHeader from "./CaseHeader.svelte";
  import Player from "../formats/Player.svelte";

  let token = $state("");
  let authed = $state(false);
  let queue = $state<any[]>([]);
  let item = $state<any>(null);
  let note = $state("");
  let msg = $state<{ kind: string; text: string } | null>(null);
  const h = () => ({ "x-editor-token": token });

  async function signIn(keepMessage = false) {
    try {
      queue = await api("/api/editor/queue", { headers: h() });
      authed = true;
      if (!keepMessage) msg = null;
    } catch (e) {
      msg = { kind: "error", text: (e as Error).message };
    }
  }
  async function open(id: string) {
    item = await api(`/api/editor/cases/${id}`, { headers: h() });
    note = item.review_note ?? "";
  }
  async function decide(action: "approve" | "reject") {
    try {
      await api(`/api/editor/cases/${item.id}/${action}`, { method: "POST", headers: h(), body: { note } });
      msg = { kind: "good", text: action === "approve" ? "Approved and published to the licensed catalogue." : "Returned to the author with your note." };
      item = null;
      await signIn(true);
    } catch (e) {
      msg = { kind: "error", text: (e as Error).message };
    }
  }
</script>

<section class="card">
  <h1>Editorial board</h1>
  <p class="muted">SmartCase editors verify the evidence, licences and teaching design of faculty submitted cases before publication.</p>
  {#if msg}<div class="notice {msg.kind}" role="status">{msg.text}</div>{/if}
  {#if !authed}
    <form onsubmit={(e) => { e.preventDefault(); signIn(); }} style="max-width:24rem">
      <label for="tok">Editor access token</label>
      <input id="tok" type="password" bind:value={token} autocomplete="off" />
      <div class="actions"><button class="primary" type="submit">Sign in</button></div>
    </form>
  {:else}
    <div class="table-scroll"><table>
      <thead><tr><th>Case</th><th>Institution</th><th>Format</th><th>Status</th><th></th></tr></thead>
      <tbody>{#each queue as q (q.id)}<tr>
        <td><strong>{q.title}</strong><br /><code>{q.case_id} v{q.case_version}</code></td>
        <td>{q.institution}</td><td>{FORMAT_NAMES[q.format]}</td>
        <td><span class="chip {q.status === 'submitted' ? 'accent' : q.status === 'approved' ? 'good' : 'bad'}">{q.status}</span></td>
        <td><button onclick={() => open(q.id)}>Review</button></td>
      </tr>{:else}<tr><td colspan="5" class="muted">Nothing awaiting review.</td></tr>{/each}</tbody>
    </table></div>
  {/if}
</section>

{#if item}
  {#if item.preview}
    <CaseHeader c={item.preview} />
    <Player c={item.preview} preview={true} />
  {/if}
  <section class="card">
    <details><summary>Full source including the faculty key</summary><pre class="receipt" style="max-height:30rem;white-space:pre-wrap">{item.source_yaml}</pre></details>
    {#if item.status === "submitted"}
      <label for="note" style="display:block;margin-top:1rem">Editorial note to the author</label>
      <textarea id="note" bind:value={note}></textarea>
      <div class="actions">
        <button class="primary" onclick={() => decide("approve")}>Approve and publish</button>
        <button onclick={() => decide("reject")}>Return for revision</button>
      </div>
    {/if}
  </section>
{/if}
