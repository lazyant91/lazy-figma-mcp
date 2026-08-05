import { z } from "zod";

export const pageIdField = z
  .string()
  .min(1)
  .describe("Figma page ID from get_document_info");

export const pageIdsField = z
  .array(pageIdField)
  .min(1)
  .optional()
  .describe("Specific Figma page IDs to scan");

export const documentInfoShape = {
  refresh: z
    .boolean()
    .optional()
    .describe("Rebuild the page metadata index before returning it"),
};

export const pageIdShape = {
  pageId: pageIdField,
};

export const pageScopeShape = {
  pageId: pageIdField.optional().describe("Scan only this Figma page"),
  pageIds: pageIdsField,
};

export function assertExclusivePageScope(input: {
  pageId?: string;
  pageIds?: string[];
}): void {
  if (input.pageId && Array.isArray(input.pageIds)) {
    throw new Error("pageId and pageIds cannot be used together");
  }
}
