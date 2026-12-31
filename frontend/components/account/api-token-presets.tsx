import type { TokenPresetId, TokenPresetOption } from "@/lib/api-token-ui";

/** Template eligibility and selection come from the same grants as the detailed editor. */
export function ApiTokenPresets({ presets, onChoose }: { presets: readonly TokenPresetOption[]; onChoose: (id: TokenPresetId) => void }) {
  const current = presets.find(preset => preset.selected);
  return <div className="grid min-w-0 gap-1 text-sm">
    <label htmlFor="token-template" className="font-medium">Template</label>
    <select id="token-template" aria-describedby="token-template-summary" value={current?.id ?? ""}
      className="w-full min-w-0 rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2"
      onChange={event => {
        const option = presets.find(preset => preset.id === event.target.value);
        if (option) onChoose(option.id);
      }}>
      {!current && <option value="" disabled>Custom permissions</option>}
      {presets.map(preset => <option key={preset.id} value={preset.id} disabled={!preset.selectable}>
        {preset.label}{preset.reason && ` — ${preset.reason}`}
      </option>)}
    </select>
    <p id="token-template-summary" className="text-text-secondary">
      {current ? `${current.description} Includes the list of storage volumes.`
        : "You chose individual permissions. Selecting a template replaces them."}
    </p>
  </div>;
}
