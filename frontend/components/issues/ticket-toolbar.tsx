"use client";

import { useState } from "react";
import { ChevronDown, ChevronsDownUp, ChevronsUpDown, List, ListTree, Search, SlidersHorizontal, X } from "lucide-react";
import { BOARD_SEARCH_MAX } from "@filestor/shared/boards";
import type { TicketLayout } from "@filestor/shared/issues";
import { useMediaQuery } from "@/lib/use-media-query";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { Menu, MenuCheckboxItem, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuSub } from "@/components/ui/menu";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { cx, fieldClasses, focusRing } from "@/components/ui/styles";
import type { TicketTreeModel } from "./use-ticket-tree";

type Props = { tree: TicketTreeModel; layout: TicketLayout };
const layouts = [
  { value: "flat", label: "Flat", icon: <List size={14} /> },
  { value: "tree", label: "Hierarchy", icon: <ListTree size={14} /> },
] as const;
const assignees = [
  { value: "", label: "Any assignee" },
  { value: "me", label: "Assigned to me" },
  { value: "unassigned", label: "Unassigned" },
];

function Filters({ tree, layout }: Props) {
  const { filters, filter, menuCount, toggleState } = tree;
  const states = filters.stateIds ?? [];
  const narrow = useMediaQuery("(max-width: 767px)");
  const [open, setOpen] = useState(false);
  const label = <><SlidersHorizontal size={14} aria-hidden />{menuCount ? `Filters · ${menuCount}` : "Filters"}</>;
  const flags = [
    { key: "closed", label: "Closed" },
    { key: "archived", label: "Show archived" },
  ] as const;
  if (narrow) return <>
    <Button size="sm" onClick={() => setOpen(true)}>{label}</Button>
    {open && <Dialog open onClose={() => setOpen(false)} title="Filters" restoreFocus containKeys>
      <div className="max-h-[65vh] space-y-3 overflow-auto">
        <fieldset>
          <legend className="font-medium">Status</legend>
          {layout.states.map(state => <label key={state.id} className="flex min-h-11 items-center gap-2 break-all">
            <input type="checkbox" checked={states.includes(state.id)} onChange={() => toggleState(state.id)} />{state.name}
          </label>)}
        </fieldset>
        <label className="block">Assignee
          <select className={cx(fieldClasses, "mt-1 block w-full")} value={filters.assignee ?? ""}
            onChange={e => filter({ assignee: e.target.value })}>
            {assignees.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        {flags.map(flag => <label key={flag.key} className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={!!filters[flag.key]} onChange={e => filter({ [flag.key]: e.target.checked })} />{flag.label}
        </label>)}
      </div>
      <div className="mt-3 flex justify-between gap-2 border-t border-border-subtle pt-3">
        <Button variant="ghost" onClick={tree.clear}>Clear all</Button>
        <Button variant="primary" onClick={() => setOpen(false)}>Done</Button>
      </div>
    </Dialog>}
  </>;
  return <Menu trigger={<Button size="sm">{label}<ChevronDown size={14} aria-hidden /></Button>}>
    <MenuSub label={states.length ? `Status · ${states.length}` : "Status"}>
      {layout.states.map(state => <MenuCheckboxItem key={state.id} checked={states.includes(state.id)}
        onCheckedChange={() => toggleState(state.id)}>{state.name}</MenuCheckboxItem>)}
    </MenuSub>
    <MenuSub label={filters.assignee ? "Assignee · 1" : "Assignee"}>
      <MenuRadioGroup aria-label="Assignee" value={filters.assignee ?? ""} onValueChange={assignee => filter({ assignee })}>
        {assignees.map(option => <MenuRadioItem key={option.value} value={option.value}>{option.label}</MenuRadioItem>)}
      </MenuRadioGroup>
    </MenuSub>
    <MenuSeparator />
    {flags.map(flag => <MenuCheckboxItem key={flag.key} checked={!!filters[flag.key]}
      onCheckedChange={on => filter({ [flag.key]: on })}>{flag.label}</MenuCheckboxItem>)}
  </Menu>;
}

export function TicketToolbar({ tree, layout }: Props) {
  return <div className="flex w-full min-w-0 flex-col gap-2">
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap items-center gap-1">
        <SegmentedControl aria-label="Layout" options={layouts} value={tree.flat ? "flat" : "tree"}
          onChange={mode => tree.setFlat(mode === "flat")} />
        {!tree.flat && <>
          <IconButton aria-label="Expand all" icon={<ChevronsUpDown size={16} />} onClick={() => tree.all(false)} />
          <IconButton aria-label="Collapse all" icon={<ChevronsDownUp size={16} />} onClick={() => tree.all(true)} />
        </>}
      </div>
      <div className="flex min-w-0 flex-auto flex-wrap items-center justify-end gap-2" role="group" aria-label="Filters">
        <div className="relative min-w-0 grow basis-48 sm:max-w-64">
          <Search size={14} aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
          <input type="search" aria-label="Search issues" placeholder="Search by key or title"
            value={tree.filters.search ?? ""} maxLength={BOARD_SEARCH_MAX}
            onChange={e => tree.filter({ search: e.target.value })} className={cx(fieldClasses, "h-8 w-full pl-8")} />
        </div>
        <Filters tree={tree} layout={layout} />
        <Menu trigger={<Button size="sm">Sort · {tree.sort === "key" ? "Issue key" : "Recently updated"} <ChevronDown size={14} aria-hidden /></Button>}>
          <MenuRadioGroup aria-label="Sort" value={tree.sort} onValueChange={tree.setSort}>
            <MenuRadioItem value="key">Issue key</MenuRadioItem>
            <MenuRadioItem value="updated">Recently updated</MenuRadioItem>
          </MenuRadioGroup>
        </Menu>
      </div>
    </div>
    {tree.filtered && <ul aria-label="Active filters" className="flex flex-wrap items-center gap-1.5">
      {tree.chips.map(chip => <li key={chip.key} className="flex min-w-0 items-center gap-1 rounded-full border border-border-subtle bg-bg-secondary py-0.5 pl-2.5 pr-1 text-meta text-text-secondary">
        <span className="truncate">{chip.label}</span>
        <button type="button" aria-label={`Remove filter ${chip.label}`} onClick={chip.remove}
          className={cx("inline-flex size-5 shrink-0 items-center justify-center rounded-full hover:bg-bg-hover max-md:size-7", focusRing)}>
          <X size={12} aria-hidden />
        </button>
      </li>)}
      <li><Button size="sm" variant="ghost" onClick={tree.clear}>Clear all</Button></li>
    </ul>}
  </div>;
}
