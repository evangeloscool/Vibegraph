<script lang="ts">
  type Tool = { label: string; hint: string; icon: string; on?: () => boolean; run: () => void };
  let {
    label,
    tools,
    columns,
    disabled = false,
  }: { label: string; tools: Tool[]; columns: number; disabled?: boolean } = $props();
  const index = $derived(tools.findIndex((t) => t.on?.()));
</script>

<div role="group" aria-label={label} style:--cols={columns}>
  <span
    aria-hidden="true"
    style:opacity={index < 0 ? 0 : 1}
    style:transform={'translate(' +
      (Math.max(0, index) % columns) * 100 +
      '%, ' +
      Math.floor(Math.max(0, index) / columns) * 100 +
      '%)'}
  ></span>
  {#each tools as tool, i (tool.label)}
    <button
      type="button"
      title={tool.hint}
      aria-pressed={tool.on ? index === i : undefined}
      {disabled}
      onclick={tool.run}
    >
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        stroke-width="1.45"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d={tool.icon} />
      </svg>
      {tool.label}
    </button>
  {/each}
</div>

<style>
  div {
    display: grid;
    grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
    position: relative;
    background: #121215;
    border: 1px solid #28282d;
  }
  span {
    position: absolute;
    width: calc(100% / var(--cols));
    height: 44px;
    background: #1a304a;
    pointer-events: none;
    transition:
      transform 300ms ease-in-out,
      opacity 140ms;
  }
  button {
    position: relative;
    height: 44px;
    font-size: 10.5px;
    line-height: 14px;
    cursor: pointer;
    color: #afafb9;
    display: grid;
    place-items: center;
    align-content: center;
    gap: 3px;
    transition: color 0.16s;
  }
  svg {
    height: 16px;
    width: 16px;
    transition:
      transform 0.15s,
      color 0.15s;
  }
  button:hover,
  button[aria-pressed='true'] {
    color: white;
  }
  button[aria-pressed='true'] svg {
    color: #8ac2ff;
  }
  button:hover svg {
    transform: translateY(-1px);
  }
  button:active svg {
    transform: scale(0.9);
  }
  button:disabled {
    opacity: 0.45;
    cursor: default;
  }
  button:focus-visible {
    outline: 1px solid #2680eb;
    outline-offset: -1px;
  }
</style>
