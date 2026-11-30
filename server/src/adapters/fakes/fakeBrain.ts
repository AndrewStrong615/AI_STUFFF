import type { BrainPort, BrainRequest } from '../../brain.js';

/** In-process fake brain: counts calls and answers with canned text. Zero Claude usage. */
export class FakeBrain implements BrainPort {
  readonly requests: BrainRequest[] = [];
  reply?: (msgId: string, text: string) => void;
  answer: (req: BrainRequest) => string = (req) => `Fake brain answer to: ${req.text}`;

  get calls(): number {
    return this.requests.length;
  }
  async ask(req: BrainRequest): Promise<void> {
    this.requests.push(req);
    setImmediate(() => this.reply?.(req.msg_id, this.answer(req)));
  }
  connected(): boolean {
    return true;
  }
}
