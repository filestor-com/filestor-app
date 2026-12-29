/** Shared note grammar used by both the server indexer and client renderer. */
export {
  extractAssetRefs,
  extractTags,
  extractWikiLinks,
  isExternalAsset,
  maskNonText,
  parseFrontmatter,
  splitLines,
  stripFrontmatter,
  type ParsedFrontmatter,
  type WikiLink,
} from "@filestor/shared/notes";
