#!/usr/bin/env node
// jarvis-channel (Section 7.1): Claude Code starts this as a stdio MCP server named `jarvis`.
// stdout carries MCP, so everything else goes to stderr.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { startChannel } from './channel.js';
import { readEnv } from './config.js';

export const CHANNEL_NAME = 'jarvis';

const env = readEnv(process.env);
if (!env.ok) {
  process.stderr.write(`[jarvis-channel] ${env.error}\n`);
  process.exit(1);
}

const channel = await startChannel(env.config, new StdioServerTransport());
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  void channel.close().finally(() => process.exit(0));
};
channel.mcp.onclose = stop;
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.stdin.on('end', stop);
