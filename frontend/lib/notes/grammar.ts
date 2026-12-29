/** Shared regex sources for the client-side note parser, editor hit-testing,
 * and remark renderer. Consumers choose their own flags because parsing the
 * complete document needs multiline matching while line-local consumers do
 * not. */
export { TAG_PATTERN, WIKILINK_PATTERN } from "@filestor/shared/notes";
