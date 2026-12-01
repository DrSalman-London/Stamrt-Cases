<script lang="ts">
  import { onMount } from "svelte";
  import { api, ApiError } from "./lib/api";
  import LearnerView from "./views/LearnerView.svelte";
  import InstructorView from "./views/InstructorView.svelte";
  import CasePicker from "./views/CasePicker.svelte";
  import Verify from "./views/Verify.svelte";
  import Editor from "./views/Editor.svelte";

  let route = $state(location.hash.replace(/^#\/?/, ""));
  let me = $state<any>(null);
  let error = $state<string | null>(null);
  let loading = $state(true);

  onMount(() => {
    const onHash = () => (route = location.hash.replace(/^#\/?/, ""));
    window.addEventListener("hashchange", onHash);
    load();
    return () => window.removeEventListener("hashchange", onHash);
  });

  async function load() {
    loading = true;
    error = null;
    if (route === "verify" || route === "editor") {
      loading = false;
      return;
    }
    try {
      me = await api("/api/me");
    } catch (e) {
      error = e instanceof ApiError ? e.message : "SmartCase could not be reached.";
    } finally {
      loading = false;
    }
  }

  const tierName: Record<string, string> = {
    evaluation: "Evaluation licence",
    module: "Module licence",
    department: "Department licence",
    institution: "Institution licence",
  };
</script>

<header class="topbar">
  <div class="brand">Smart<span>Case</span></div>
  {#if me && route !== "verify" && route !== "editor"}
    <div class="context">
      {me.course} &middot; {me.tenant} &middot; {tierName[me.licence_tier] ?? me.licence_tier}
      &middot; {me.role === "instructor" ? "Instructor" : "Learner"}
    </div>
  {/if}
</header>

<main class="wrap">
  {#if route === "verify"}
    <Verify />
  {:else if route === "editor"}
    <Editor />
  {:else if loading}
    <p class="muted">Loading&hellip;</p>
  {:else if error}
    <div class="card narrow">
      <h1>SmartCase</h1>
      <p>{error}</p>
      <p class="muted">SmartCase is licensed to institutions and opens from your course page in Moodle, Canvas or Blackboard.</p>
      <p><a href="#/verify">Verify a SmartCase receipt</a></p>
    </div>
  {:else if me.mode === "deep_link"}
    <CasePicker mode="deep_link" />
  {:else if me.mode === "unconfigured"}
    {#if me.role === "instructor"}
      <CasePicker mode="assign" onassigned={load} />
    {:else}
      <div class="card narrow"><h1>Not ready yet</h1><p>Your lecturer has not yet chosen a case for this activity.</p></div>
    {/if}
  {:else if me.role === "instructor"}
    <InstructorView {me} />
  {:else}
    <LearnerView {me} />
  {/if}
</main>
