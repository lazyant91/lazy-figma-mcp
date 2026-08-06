import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const rootPath = fileURLToPath(root);
const decoder = new TextDecoder("utf-8", { fatal: false });

function trackedFiles(): string[] {
  const result = Bun.spawnSync(["git", "ls-files", "-z"], {
    cwd: rootPath,
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(result.exitCode).toBe(0);
  return decoder.decode(result.stdout).split("\0").filter(Boolean);
}

function canonicalize(text: string): string {
  let result = text.replaceAll("/", "\\");
  while (result.includes("\\\\")) {
    result = result.replaceAll("\\\\", "\\");
  }
  return result;
}

function removeAllowedFixtures(path: string, text: string): string {
  if (path !== "tests/relay-runtime.test.ts") return text;
  const syntheticPrefix = ["C:", "Users", "tester", "AppData", "Local"].join(
    "\\",
  );
  return text.replaceAll(syntheticPrefix, "<synthetic-profile>");
}

const policies = [
  {
    label: "concrete user profile",
    pattern:
      /(?:[A-Za-z]:)?\\(?:Users|home)\\[^\\\s"'`<>]+(?:\\|(?=[\s"'`<>]|$))/g,
  },
  {
    label: "concrete repository checkout",
    pattern:
      /(?<![A-Za-z0-9])[A-Za-z]:\\(?!path\\to\\)(?:[^\\\r\n"'`<>]+\\)*lazy-figma-mcp(?:\\|(?=[\s"'`<>]))/gi,
  },
];

describe("public repository path safety", () => {
  test("detects a concrete user profile root without a child path", () => {
    const profileRoot = ["C:", "Users", "example-user"].join("\\");
    const profilePolicy = policies.find(
      ({ label }) => label === "concrete user profile",
    );

    expect(profilePolicy).toBeDefined();
    profilePolicy!.pattern.lastIndex = 0;
    expect(profilePolicy!.pattern.test(profileRoot)).toBe(true);
  });

  test("tracked text files do not expose concrete personal paths", async () => {
    const violations: string[] = [];

    for (const path of trackedFiles()) {
      const bytes = new Uint8Array(
        await Bun.file(new URL(path, root)).arrayBuffer(),
      );
      if (bytes.includes(0)) continue;

      const content = removeAllowedFixtures(
        path,
        canonicalize(decoder.decode(bytes)),
      );
      for (const { label, pattern } of policies) {
        pattern.lastIndex = 0;
        for (const match of content.matchAll(pattern)) {
          violations.push(`${path}: ${label}: ${match[0]}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
