import { ORGANIZATION_MEMBER_FIELDS, ORGANIZATION_MEMBER_FILTER_OPERATORS,
  type OrganizationMemberField, type OrganizationMemberFilterOperator } from '@filestor/shared/organization-reads';
import type { OrganizationInvitationQuery, OrganizationMemberFilter, OrganizationMemberQuery } from '../services/organization-read-ports';
import { ReadInputError } from './principal-read-auth';

const KEYS = new Set(['limit', 'offset', 'sortBy', 'sortDirection', 'filterField', 'filterOperator', 'filterValue']);
const invalid = (): never => { throw new ReadInputError('INVALID_QUERY'); };
const boundedString = (value: unknown): value is string => typeof value === 'string' && !value.includes('\0') && [...value].length <= 256;

/** Validate calendar/time components BEFORE conversion: Date.parse alone
 * silently rolls February 30 into March. Only timezone-qualified millisecond
 * precision is supported, with no ambient-local-time interpretation. */
function timestamp(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?([Zz]|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return invalid();
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1]!
    || Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6]) > 59) return invalid();
  const zone = match[8]!;
  if (zone.length !== 1 && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4, 6)) > 59)) return invalid();
  const result = new Date(value);
  if (!Number.isFinite(result.getTime())) return invalid();
  return result;
}

export function readOrganizationMemberQuery(request: Request): OrganizationMemberQuery {
  const query = new URL(request.url).searchParams;
  const seen = new Set<string>();
  for (const [key] of query) {
    if (!KEYS.has(key) || seen.has(key)) return invalid();
    seen.add(key);
  }
  const integer = (key: string, fallback: number, min: number, max: number) => {
    const value = query.get(key);
    if (value === null) return fallback;
    if (!/^\d+$/.test(value)) return invalid();
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < min || number > max) return invalid();
    return number;
  };
  const limit = integer('limit', 100, 1, 100), offset = integer('offset', 0, 0, 2147483647);
  const sortBy = query.get('sortBy') ?? 'createdAt', sortDirection = query.get('sortDirection') ?? 'asc';
  if (!ORGANIZATION_MEMBER_FIELDS.includes(sortBy as OrganizationMemberField) || !['asc', 'desc'].includes(sortDirection)) return invalid();
  const count = ['filterField', 'filterOperator', 'filterValue'].filter(key => query.has(key)).length;
  let filter: OrganizationMemberFilter | undefined;
  if (count !== 0) {
    if (count !== 3) return invalid();
    const field = query.get('filterField') as OrganizationMemberField, operator = query.get('filterOperator') as OrganizationMemberFilterOperator;
    if (!ORGANIZATION_MEMBER_FIELDS.includes(field) || !ORGANIZATION_MEMBER_FILTER_OPERATORS.includes(operator)) return invalid();
    let value: unknown;
    try { value = JSON.parse(query.get('filterValue')!); } catch { return invalid(); }
    if (operator === 'in' || operator === 'not_in') {
      if (!Array.isArray(value) || value.length < 1 || value.length > 100 || !value.every(boundedString)) return invalid();
      filter = field === 'createdAt'
        ? { field, operator, value: Object.freeze(value.map(timestamp)) }
        : { field, operator, value: Object.freeze([...value]) };
    } else {
      if (!boundedString(value)) return invalid();
      if (field === 'createdAt') {
        if (operator === 'contains' || operator === 'starts_with' || operator === 'ends_with') return invalid();
        filter = { field, operator, value: timestamp(value) };
      } else filter = { field, operator, value };
    }
  }
  return Object.freeze({ limit, offset, sortBy: sortBy as OrganizationMemberField, sortDirection: sortDirection as 'asc' | 'desc',
    ...(filter ? { filter: Object.freeze(filter) } : {}) });
}

export function readOrganizationMemberTarget(userId: string): string {
  if (!boundedString(userId) || !userId) return invalid();
  return userId;
}

/** G/1 §3: only `limit` (1–100, default 100) and `offset` (0–2147483647,
 *  default 0), decimal digits, each at most once: F/1's member-list bounds. */
export function readOrganizationInvitationQuery(request: Request): OrganizationInvitationQuery {
  const query = new URL(request.url).searchParams;
  const seen = new Set<string>();
  for (const [key] of query) {
    if ((key !== 'limit' && key !== 'offset') || seen.has(key)) return invalid();
    seen.add(key);
  }
  const integer = (key: string, fallback: number, min: number, max: number) => {
    const value = query.get(key);
    if (value === null) return fallback;
    if (!/^\d+$/.test(value)) return invalid();
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < min || number > max) return invalid();
    return number;
  };
  return Object.freeze({ limit: integer('limit', 100, 1, 100), offset: integer('offset', 0, 0, 2147483647) });
}
