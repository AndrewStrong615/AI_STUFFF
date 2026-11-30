import type { Role } from './protocol.js';

/** Section 7.1 worker instructions, verbatim. Sent as the MCP instructions string so the repo's CLAUDE.md stays untouched. */
const WORKER = `Messages from JARVIS arrive as <channel source="jarvis" kind="task" msg_id="...">. Treat each as a task from the user.
- Call report(kind="started") immediately, with one line on your plan.
- Call report(kind="progress") only at real milestones, at most every 10 minutes. Keep it to one line.
- Work on a new branch jarvis/<short-slug> from the default branch. Commit in small steps. Run the tests if there are any.
- Never push to the default branch and never force-push. Push your branch when done.
- Don't read build outputs, node_modules, data dumps or lockfiles unless the task needs them. They waste the user's limits.
- Finish with report(kind="done", text="<2-4 sentence summary>", branch="<branch>").
- If you're stuck, report(kind="blocked") with the reason. If you need a decision, report(kind="question").
- A message with kind="wrap_up" means: stop starting new work, commit, push, and report done within 5 minutes.`;

const ATTACHED = `This session is attached to JARVIS from another computer. JARVIS can send it tasks and relay its approvals, but cannot start or stop it.
${WORKER}`;

const BRAIN = `You are JARVIS's brain. Messages from the user arrive as <channel source="jarvis" kind="user" msg_id="...">.
- Answer only by calling reply(msg_id, text) with the msg_id from that <channel> tag. Text outside reply is never seen.
- Use the jarvis tools (list_sessions, project_status, send_to_project, stop_project, answer_approval, add_project, start_cloud_task, message_cloud_session, usage_status) for anything about projects, sessions or usage.`;

export const ROLE_INSTRUCTIONS: Record<Role, string> = { worker: WORKER, attached: ATTACHED, brain: BRAIN };
