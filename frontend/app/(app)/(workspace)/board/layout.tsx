/** The shell's main area does not scroll: Board pages scroll here, as Home
 *  does, so long directories and lists stay reachable. */
export default function BoardRouteLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-0 flex-1 overflow-auto">{children}</div>;
}
