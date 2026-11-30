import { EventEmitter } from 'node:events';

/** In-process event bus (Section 8). Events fan out to browser sockets and notifiers. */
export interface BusEvents {
  update: [UpdateRow & { speak?: boolean; say?: string; noPush?: boolean }];
  assistant_text: [{ text: string; speak: boolean; handled_by: 'router' | 'brain'; pending?: boolean }];
  usage: [{ five_hour_pct: number | null; seven_day_pct: number | null; mode: string }];
  state: [];
}

export interface UpdateRow {
  id: number;
  session_id: string | null;
  task_id: string | null;
  kind: string;
  priority: string;
  text: string;
  created_at: string;
}

export class Bus extends EventEmitter<BusEvents> {}
