import type { TokenPresetId, TokenPresetOption } from "@/lib/api-token-ui";

/**
 * Starting selections for common jobs (docs/design/api-token-creation-simplified.md
 * § 6, T2). Choosing one replaces the permissions below, which stay
 * editable; "Custom" is checked whenever the selection matches no preset.
 * A preset the role or server can't grant is disabled with the reason.
 */
export function ApiTokenPresets({ presets, onChoose }: { presets: readonly TokenPresetOption[]; onChoose: (id: TokenPresetId) => void }) {
  const custom = !presets.some(preset => preset.selected);
  return <fieldset className="grid gap-2 rounded-[var(--radius-input)] border border-border-subtle p-4 text-sm">
    <legend className="px-1 font-medium">Start from a preset</legend>
    <p className="text-text-secondary">A preset fills the permissions below. You can still change them.</p>
    <div className="grid gap-2 sm:grid-cols-2">
      {presets.map(preset => {
        const id = `token-preset-${preset.id}`;
        return <label key={preset.id} className="flex min-w-0 items-start gap-2">
          <input type="radio" name="token-preset" checked={preset.selected} disabled={!preset.selectable} onChange={() => onChoose(preset.id)}
            aria-describedby={`${id}-description`} className="mt-1 accent-accent" />
          <span className="min-w-0"><span className="font-medium">{preset.label}</span>
            <span id={`${id}-description`} className="block text-text-secondary">
              {preset.description} <span className="break-words text-xs text-text-muted">{preset.scopes.join(", ")}</span>
              {preset.reason && <span className="mt-1 block text-xs">{preset.reason}</span>}
            </span></span>
        </label>;
      })}
      <label className="flex min-w-0 items-start gap-2">
        <input type="radio" name="token-preset" checked={custom} readOnly aria-describedby="token-preset-custom-description" className="mt-1 accent-accent" />
        <span className="min-w-0"><span className="font-medium">Custom</span>
          <span id="token-preset-custom-description" className="block text-text-secondary">Choose permissions yourself below.</span></span>
      </label>
    </div>
  </fieldset>;
}
