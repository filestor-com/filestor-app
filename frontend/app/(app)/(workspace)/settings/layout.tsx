import { SettingsFrame } from "@/components/settings/settings-frame";

/** Settings area (docs/design/ui-refresh.md § 5.7): one frame with its own
 *  section navigation around the section pages, inside the workspace shell
 *  (which also mounts the search palette; opened from Settings, New note
 *  asks for a vault and Upload is left out, § 5.5). */
export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return <SettingsFrame>{children}</SettingsFrame>;
}
