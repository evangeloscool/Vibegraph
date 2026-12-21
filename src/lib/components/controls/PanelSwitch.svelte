<script lang="ts" generics="T extends string | number">
  let {
    label,
    options,
    value,
    choose,
    disabled,
  }: {
    label: string;
    options: ReadonlyArray<readonly [T, string, string?]>;
    value: T;
    disabled?: (value: T) => boolean;
    choose: (value: T) => void;
  } = $props();
  const index = $derived(options.findIndex(([id]) => id === value));
</script>

<div class="switch" role="group" aria-label={label} style:--n={options.length}>
  <span aria-hidden="true" style:transform={'translateX(' + index * 100 + '%)'}></span>
  {#each options as [id, text, hint] (id)}
    <button type="button" aria-pressed={id === value} title={hint} disabled={disabled?.(id)} onclick={() => choose(id)}>
      {text}
    </button>
  {/each}
</div>

<style>
  .switch {
    position: relative;
    display: grid;
    grid-template-columns: repeat(var(--n), minmax(0, 1fr));
    background: #101012;
    border: 1px solid #28282d;
  }
  span {
    position: absolute;
    inset: 0 auto 0 0;
    width: calc(100% / var(--n));
    background: #1a304a;
    transition: transform 420ms ease-in-out;
    pointer-events: none;
  }
  button {
    position: relative;
    background: transparent;
    padding: 5px 2px;
    font-size: 11px;
    line-height: 16px;
    cursor: pointer;
    color: #ababb6;
    transition:
      color 0.16s,
      transform 0.12s;
  }
  button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  button:hover:not(:disabled),
  button[aria-pressed='true'] {
    color: white;
  }
  button[aria-pressed='true'] {
    font-weight: 600;
  }
  button:active {
    transform: scale(0.96);
  }
  button:focus-visible {
    outline: 1px solid #2680eb;
    outline-offset: -1px;
  }
</style>
