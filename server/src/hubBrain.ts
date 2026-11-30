import type { BrainPort, BrainRequest } from './brain.js';
import { formatBrainMessage } from './brain.js';
import type { Hub } from './hub.js';

/** BrainPort backed by the brain session's jarvis-channel (Section 6 "Messages in"). */
export class HubBrain implements BrainPort {
  constructor(private readonly hub: Hub) {}
  async ask(req: BrainRequest): Promise<void> {
    const ok = this.hub.sendMessage('brain', { id: req.msg_id, kind: 'user', text: formatBrainMessage(req) });
    if (!ok) throw new Error('brain_not_connected');
  }
  connected(): boolean {
    return this.hub.isConnected('brain');
  }
}
