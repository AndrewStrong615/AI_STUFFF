import { z } from 'zod';

/**
 * Mirror of the /hub half of server/src/protocol.ts (Section 9). Kept as a copy on purpose:
 * channel/dist is copied to other computers (Section 7.3) and must not depend on server/.
 */
export type Role = 'brain' | 'worker' | 'attached';
export const ROLES: readonly Role[] = ['brain', 'worker', 'attached'];

/** What the channel sends to the hub. */
export type HubIn =
  | { type: 'hello'; role: Role; session: string; device?: string; cwd?: string }
  | { type: 'tool_call'; name: string; args: Record<string, unknown>; call_id: string }
  | { type: 'permission_request'; request_id: string; tool_name: string; description: string; input_preview?: string };

/** What the hub sends to the channel. Validated, since it arrives over the network. */
export const HubOut = z.discriminatedUnion('type', [
  z.object({ type: z.literal('message'), id: z.string(), kind: z.string(), text: z.string() }),
  z.object({ type: z.literal('tool_result'), call_id: z.string(), result: z.unknown() }),
  z.object({ type: z.literal('verdict'), request_id: z.string(), behavior: z.enum(['allow', 'deny']) }),
]);
export type HubOut = z.infer<typeof HubOut>;
