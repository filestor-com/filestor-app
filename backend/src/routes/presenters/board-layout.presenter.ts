// Pure board layout → DTO mapper (docs/design/board-custom-states.md § API).
import type { BoardDefaultViewFilters, BoardLayout } from "@filestor/shared/boards";
import type { BoardLayoutResult } from "../../services/board-layout.service";

function filtersDto(filters: BoardDefaultViewFilters): BoardDefaultViewFilters {
  const dto: BoardDefaultViewFilters = { ...filters };
  if (filters.stateIds) dto.stateIds = [...filters.stateIds];
  if (filters.priorities) dto.priorities = [...filters.priorities];
  return dto;
}

export function toBoardLayoutDto(result: BoardLayoutResult): BoardLayout {
  return {
    rev: result.layout.rev.toString(),
    states: result.layout.states.map((s) => ({ id: s.id, name: s.name, category: s.category, issueCount: s.issueCount })),
    defaultView: { sort: result.defaultView.sort, filters: filtersDto(result.defaultView.filters) },
  };
}
