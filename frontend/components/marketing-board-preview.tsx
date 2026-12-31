"use client";

import { useState, type ReactNode } from "react";
import {
  ArrowUpRight, Building2, ChevronDown, Ellipsis, Funnel, GitMerge,
  GitPullRequest, House, Link, Settings, Sparkle, Sparkles, Upload,
} from "lucide-react";
import { SidebarSectionIcon } from "@/components/shell/sidebar-section-icon";
import { Dialog } from "@/components/ui/dialog";

const sections = ["Home", "Notes", "Files", "Issues", "Boards", "Agents"] as const;

function WorkspaceSidebar() {
  return (
    <div aria-hidden="true" className="hidden w-[17.5%] shrink-0 flex-col gap-1 rounded-l-2xl border-r border-accent/25 bg-accent/[0.025] p-3 font-medium lg:flex xl:text-base">
      <div className="mb-3 flex items-center gap-1.5 rounded-lg border border-accent/20 bg-bg-primary px-1.5 py-2 xl:gap-2 xl:px-2">
        <Building2 size={16} /> Studio North <ChevronDown size={16} className="ml-auto" />
      </div>
      {sections.map(label => (
        <div key={label} className={`flex items-center gap-3 rounded-lg p-2 ${label === "Boards" ? "bg-accent/15 font-semibold" : ""}`}>
          {label === "Home" ? <House size={16} /> : <SidebarSectionIcon section={label} />}
          {label}
        </div>
      ))}
      <div className="mt-auto flex items-center gap-3 border-t border-accent/15 px-2 pt-4 pb-2">
        <Settings size={16} /> Settings
      </div>
    </div>
  );
}

const details = {
  issue: {
    title: "Sample issue BUG-17",
    description: "On mobile, the navigation menu stays open after someone chooses a page. Close the menu when a link is selected.",
  },
  pullRequest: {
    title: "Sample pull request #43",
    description: "Codex fixed BUG-17 by closing the mobile menu on link selection. The regression test passed and the change is ready for review.",
  },
};

function LinkedWork() {
  const [selected, setSelected] = useState<keyof typeof details | null>(null);
  const close = () => setSelected(null);
  const link = "inline-flex min-h-6 cursor-pointer items-center text-accent underline underline-offset-4 hover:text-accent-hover";
  return (
    <>
      <div className="mt-3 flex flex-wrap items-center gap-x-2 font-semibold xl:gap-x-3">
        <Link aria-hidden="true" size={20} className="text-accent" />
        Linked issue
        <button type="button" className={`gap-1 ${link}`} aria-haspopup="dialog" onClick={() => setSelected("issue")}>
          BUG-17 <ArrowUpRight aria-hidden="true" size={18} />
        </button>
      </div>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setSelected("pullRequest")}
        className={`mt-2 gap-2 text-left xl:gap-3 font-semibold ${link}`}
      >
        <GitPullRequest aria-hidden="true" size={20} /> PR #43 ready for review
      </button>
      {selected && (
        <Dialog open title={details[selected].title} onClose={close} restoreFocus>
          <p className="leading-relaxed">{details[selected].description}</p>
          <button type="button" onClick={close} className="mt-5 rounded-lg bg-accent px-4 py-2 font-medium text-text-on-accent">
            Close
          </button>
        </Dialog>
      )}
    </>
  );
}

function BoardColumn({ status, id, title, children }: {
  status: "To do" | "In progress" | "Done";
  id: string;
  title: string;
  children: ReactNode;
}) {
  const active = status === "In progress";
  const dot = active ? "bg-accent" : status === "Done" ? "bg-success" : "bg-text-muted/50";
  return (
    <div className={`flex min-w-0 flex-col rounded-xl border border-accent/15 bg-accent/[0.025] p-2.5 xl:p-3 ${active ? "max-md:order-first" : ""}`}>
      <h3 className="mb-3 flex items-center gap-3 px-1.5 text-lg font-bold xl:mb-5 xl:text-xl">
        <span className={`size-3.5 rounded-full ${dot}`} />{status}
      </h3>
      <div className={`flex-1 rounded-lg border bg-bg-primary p-3 xl:p-4 ${active ? "border-accent ring-2 ring-accent" : "border-accent/30"}`}>
        <p className="text-sm font-semibold text-text-muted xl:text-base">{id}</p>
        <h4 className="mt-1 mb-4 text-lg leading-tight font-bold tracking-tight xl:text-2xl">{title}</h4>
        {children}
      </div>
    </div>
  );
}

export function MarketingBoardPreview() {
  return (
    <figure aria-label="Sample Website launch board" className="flex rounded-2xl border border-accent/20 bg-bg-primary tracking-tight shadow-md">
      <WorkspaceSidebar />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-accent/20 px-4 py-3">
          <h2 className="text-xl font-bold tracking-tight xl:text-2xl">Website launch</h2>
          <div className="order-last w-full text-sm md:order-none md:w-auto md:border-l md:border-accent/20 md:pl-5">
            <p className="flex items-center gap-1.5 font-semibold text-accent">
              <SidebarSectionIcon section="Agents" /> Agents <span aria-hidden="true" className="text-accent/50">/</span> Your Context
            </p>
            <p className="text-text-secondary">Link each pull request to its issue.</p>
          </div>
          <div aria-hidden="true" className="ml-auto flex items-center gap-4 font-medium">
            <span className="hidden rounded-lg border border-accent/25 px-3 py-2 sm:block"><Funnel size={18} /></span>
            <span className="hidden items-center gap-2 rounded-lg border border-accent/25 px-3 py-2 sm:flex"><Upload size={18} /> Share</span>
            <Ellipsis />
          </div>
        </div>
        <div className="grid gap-3 p-3 md:grid-cols-[1fr_1.18fr_1fr] min-[55rem]:grid-cols-3 lg:py-5 xl:gap-4 xl:px-4 xl:text-lg">
          <BoardColumn status="To do" id="WEB-24" title="Review launch copy">
            <div className="flex items-center gap-3 font-medium md:mt-8">
              <span aria-hidden="true" className="grid size-9 place-items-center rounded-full bg-rose-100 font-semibold text-rose-900">M</span>
              Maya
            </div>
          </BoardColumn>
          <BoardColumn status="In progress" id="WEB-23" title="Fix mobile navigation">
            <div className="-mx-1.5 flex items-center gap-2 rounded-lg bg-bg-secondary p-2">
              <Sparkle aria-hidden="true" className="size-8 shrink-0 rounded-lg bg-accent fill-current p-1.5 text-text-on-accent" />
              <div>
                <p className="font-semibold">via Codex</p>
                <p className="text-xs font-medium text-text-secondary xl:text-sm">Fixed the menu. Tests passed.</p>
              </div>
            </div>
            <LinkedWork />
          </BoardColumn>
          <BoardColumn status="Done" id="WEB-22" title="Optimize images">
            <div className="-mx-1.5 flex items-center gap-2 rounded-lg bg-bg-secondary p-2 font-semibold xl:py-4">
              <Sparkles aria-hidden="true" className="size-8 rounded-lg bg-orange-400 fill-current p-1.5 text-white" />
              via Claude Code
            </div>
            <p className="mt-3 flex items-center gap-2 font-semibold">
              <GitMerge aria-hidden="true" size={20} className="text-success" /> PR #42 merged
            </p>
          </BoardColumn>
        </div>
      </div>
    </figure>
  );
}
