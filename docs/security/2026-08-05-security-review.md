# Security Review: Local Figma MCP Transport

Date: 2026-08-05
Repository: `lazyant91/lazy-figma-mcp`
Reviewed baseline: `8d8ee6b05615e6cbc6ee15177f7577fd19fac009`
Security branch: `security/page-context-hardening`

## Scope

The review covered the local MCP server, Bun WebSocket relay, Figma plugin UI and main code, image ingestion, dependency manifests and lockfiles, Docker/setup configuration, and checked-in MCP templates.

The primary trust boundary is:

```text
MCP client -> local stdio MCP server -> WebSocket relay -> Figma plugin -> open Figma file
```

The review considered malicious or malformed MCP input, another local process or browser attempting to join the relay, accidental remote relay exposure, untrusted image URLs/files, dependency compromise, sensitive logging, and denial-of-service conditions.

## Findings and Remediation

### High: vulnerable runtime dependencies

**Status:** Remediated.

The root and nested MCP package manifests contained versions covered by published security advisories, including the MCP SDK, WebSocket, UUID, and transitive parser/build dependencies.

Changes:

- Updated and pinned the MCP SDK, `ws`, Zod, TypeScript and build dependencies.
- Replaced `uuid` with `node:crypto.randomUUID()`.
- Added safe transitive dependency overrides where parent ranges otherwise retained vulnerable versions.
- Updated both lockfiles.
- Added `security:audit` and `security:check` scripts.

Verification: root and nested `bun audit --json` return no advisories.

### High: relay exposure and weak channel isolation

**Status:** Remediated for local operation; explicit remote mode remains a documented risk.

The original relay did not specify a loopback hostname, accepted arbitrary channel names, allowed unlimited peers in a channel, and had no connection, channel, message-rate, payload-size, or backpressure limits. The plugin generated an eight-character channel with `Math.random()`.

Changes:

- Bind to `127.0.0.1` by default.
- Require `FIGMA_MCP_ALLOW_REMOTE=1` for non-loopback binding.
- Generate a 16-character channel with `crypto.getRandomValues()`.
- Validate channel names as 8-64 characters using letters, numbers, `_`, or `-`.
- Permit at most two peers per channel and one channel per socket.
- Limit active connections, active channels, message rate, WebSocket payload size and backpressure.
- Reject malformed relay envelopes before forwarding.
- Restrict the Figma manifest to the localhost relay domain.

### High: server-side request forgery through image URLs

**Status:** Substantially remediated; DNS rebinding remains a residual risk.

The image tool previously fetched arbitrary URLs, followed redirects automatically, accepted non-image bodies and read the full response into memory.

Changes:

- Permit only HTTP and HTTPS URLs without embedded credentials.
- Reject localhost, `.local`, private, link-local, multicast and reserved IP ranges.
- Resolve hostnames and reject any private/reserved result.
- Revalidate every redirect and limit redirects to three.
- Apply a 10-second request timeout.
- Require an image content type and a PNG, JPEG, GIF or WebP signature.
- Stream responses with a 9MB binary limit.

### Medium: unrestricted image memory use and file handling

**Status:** Remediated within the intended local-file feature.

The tool previously read a full local file before applying the base64 frame-size check and did not validate file type.

Changes:

- Require an absolute path to a regular file.
- Check file size before reading.
- Limit binary image data to 9MB.
- Validate base64 syntax and supported image signatures.

### Medium: sensitive telemetry and logs

**Status:** Remediated.

The plugin sent analytics events to Google Analytics and stored an analytics client identifier. Relay, MCP server and plugin logs could serialize channel names, complete command envelopes, image payloads, design text, annotation bodies and component override objects.

Changes:

- Removed Google Analytics code, identifier storage and external manifest permission.
- Removed full request/response and design-content logs.
- Mask channel values in relay/MCP summaries.
- Gate MCP debug logs behind `FIGMA_MCP_DEBUG=1` while still excluding payload serialization.
- Render relay status with `textContent` instead of `innerHTML`.

### Medium: denial of service through relay resources

**Status:** Remediated with bounded defaults.

Changes:

- Maximum WebSocket payload: 14MB.
- Maximum channel peers: 2.
- Maximum active relay connections: 8.
- Maximum active channels: 4.
- Default rate limit: 120 messages per 10 seconds per connection.
- Backpressure limit: 1MB with automatic close.
- Idle timeout: 120 seconds.

### Medium: unpinned execution and build inputs

**Status:** Remediated for checked-in local workflows.

The Dockerfile used a floating Bun image and setup/templates could execute an `@latest` remote package instead of the reviewed checkout.

Changes:

- Pin the Docker image to Bun 1.3.14.
- Install with `bun install --frozen-lockfile`.
- Build and execute the checked-out `dist/server.js`.
- Run the container as the non-root `bun` user.
- Update setup and MCP templates to use the local build.

## Residual Risks

1. **Explicit remote relay mode has no TLS or independent authentication.** The channel remains the shared secret. Remote mode must be protected by a trusted network and host firewall.
2. **DNS rebinding is reduced but not eliminated.** Hostnames are validated before fetch, but the runtime performs its own connection-time DNS resolution. A hostile authoritative DNS service could theoretically change the answer between checks.
3. **Local image paths are intentionally powerful.** The MCP process may read any valid supported image file that its operating-system account can access. Tool approval and least-privilege execution remain important.
4. **The MCP exposes destructive design tools.** Delete, move, rename and overwrite operations depend on the MCP client's tool-consent model and user review.
5. **Not every command has a command-specific semantic size limit.** The relay-level payload cap and rate limits bound transport abuse, but very large valid arrays may still consume Figma plugin processing time.
6. **Operational logs still contain some node IDs, names and error messages.** Design text, annotations, override payloads, channels and full envelopes are no longer logged, but node metadata may still be visible in the local developer console.

## Verification Requirements

Run from the repository root:

```bash
bun run security:check
```

Also verify the nested package directly when changing its manifest:

```bash
cd src/talk_to_figma_mcp
bun audit
bun run build
```

Runtime security changes require a new manual Figma Desktop check because the hardened plugin generates a longer channel and the relay now enforces two peers per channel and loopback binding.
