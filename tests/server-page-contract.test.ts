import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  assertExclusivePageScope,
  documentInfoShape,
  pageIdShape,
  pageScopeShape,
} from "../src/talk_to_figma_mcp/page-contract";

describe("server page contract", () => {
  test("accepts optional document refresh", () => {
    expect(z.object(documentInfoShape).parse({ refresh: true })).toEqual({
      refresh: true,
    });
    expect(z.object(documentInfoShape).parse({})).toEqual({});
  });

  test("requires a non-empty page id", () => {
    expect(z.object(pageIdShape).parse({ pageId: "2:1" })).toEqual({
      pageId: "2:1",
    });
    expect(() => z.object(pageIdShape).parse({ pageId: "" })).toThrow();
  });

  test("accepts an optional single or multiple page scope", () => {
    expect(z.object(pageScopeShape).parse({ pageId: "2:1" })).toEqual({
      pageId: "2:1",
    });
    expect(
      z.object(pageScopeShape).parse({ pageIds: ["2:1", "3:1"] })
    ).toEqual({ pageIds: ["2:1", "3:1"] });
  });

  test("rejects simultaneous pageId and pageIds", () => {
    expect(() =>
      assertExclusivePageScope({ pageId: "1:1", pageIds: ["2:1"] })
    ).toThrow("pageId and pageIds cannot be used together");
  });
});
