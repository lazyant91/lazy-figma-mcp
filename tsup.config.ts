import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    server: 'src/mcp_server/server.ts',
    'relay-daemon': 'src/relay-daemon.ts',
    'remote-figma-client': 'src/remote-client/main.ts',
  },
  format: ['cjs', 'esm'],
  dts: true,
  clean: true,
  outDir: 'dist',
  target: 'node18',
  sourcemap: true,
  minify: false,
  splitting: false,
  bundle: true,
});
